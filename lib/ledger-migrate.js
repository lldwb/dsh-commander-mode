/**
 * 账本迁移：8.x 工单账本（schemaVersion 1）→ 9.0.0 任务登记册（schemaVersion 2）。
 *
 * ## 为什么必须自动迁移
 *
 * v1 的 `tickets[]` 是用户真实干过的活（100 张工单 / 16 个会话 / 11 份同步快照是实测规模）。
 * 让 v2 服务读到 v1 文件只有两种结局：当成损坏备份掉，或用空账本覆盖原文件 —— 都是数据
 * 丢失。所以启动时先迁移（**先备份再写**），迁移失败就进入写保护（内存继续、绝不落盘）。
 *
 * ## 迁移的口径（只迁"事实"，不伪造"证据"）
 *
 * - 工单 → 任务：id/标题/验收/作用域/时间/状态一一对应，`intent` → `objective`，
 *   最后一次派发 → `owner` + `assignment`，`lastReport` → `history` 一条 + `nextAction`；
 * - **证据不伪造**：8.x 没有结构化证据，所以 `done` 任务只写一条
 *   `kind='legacy-ticket'` 的占位证据并标 `legacy: true`；未完成的 legacy 任务再标
 *   `requires_human_confirm: true`（不自动推进，等用户确认）；
 * - 同步快照里"没有对应工单"的计划项 → 新任务（`legacy: true`，同样不伪造证据）；
 * - 其余字段（plan / tasks / epoch / leadRoles / dispatchTargets …）**丢弃并计数**，
 *   不假装迁移成功。
 *
 * ## 三条安全边界
 *
 * 1. **不覆盖损坏文件**：解析失败 → `status: 'error'`，原文件一个字节都不动；
 * 2. **先备份再写**：默认 `<file>.bak-YYYYMMDD-HHmmss`，已存在则加 `-1` / `-2`；
 * 3. **写后回读校验**：`schemaVersion === 2` 且 `tasks.length === report.tasks + report.planTasks`，
 *    不通过就报错（临时文件 + rename 保证不会留下半写文件）。
 *
 * @module dsh-commander-mode/lib/ledger-migrate
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  LEDGER_SCHEMA_VERSION,
  emptyLedger,
  sanitizeLedger,
  saveLedgerFile,
} from './ledger.js';
import {
  normalizeAcceptance,
  sanitizeTaskRecord,
} from './task-register.js';

/** v1 工单状态 → v2 任务状态。 */
const STATUS_MAP = Object.freeze({
  open: 'queued',
  working: 'working',
  waiting: 'waiting_person',
  review: 'waiting_person',
  blocked: 'blocked',
  failed: 'failed',
  done: 'done',
  cancelled: 'cancelled',
});

/** v1 里被丢弃的字段（迁移报告里点名，便于用户知道"哪些东西没跟过来"）。 */
const DROPPED_FIELDS = Object.freeze([
  'plan',
  'staleNudged',
  'scopeConflictReported',
  'leadRoles',
  'dispatchTargets',
  'tasks',
  'turns',
]);

/**
 * 识别账本 schema 版本。
 *
 * @param {unknown} raw - 已解析的 JSON（`undefined` = 文件不存在 / 未读到）。
 * @returns {1 | 2 | 0 | null} 1 / 2 = 对应版本；0 = 文件不存在；null = 无法识别。
 */
export function detectSchema(raw) {
  if (raw === undefined) return 0;
  if (raw === null || typeof raw !== 'object') return null;
  const version = Number(raw.schemaVersion);
  if (version === 2) return 2;
  if (version === 1) return 1;
  return null;
}

/**
 * 把 v1 账本状态迁移成 v2 状态（纯函数，不碰磁盘）。
 *
 * @param {unknown} oldState - v1 解析后的 JSON。
 * @param {object} [options] - 选项。
 * @param {number} [options.now] - 当前时间（ms，用于占位证据的时间戳）。
 * @returns {{ state: object, report: object }} 新状态与迁移报告。
 */
export function migrateLedgerState(oldState, { now = Date.now() } = {}) {
  const source = oldState !== null && typeof oldState === 'object' ? oldState : {};
  const warnings = [];
  const dropped = { syncSnapshots: 0, mandateIds: 0, executions: 0, fields: [...DROPPED_FIELDS] };
  const state = emptyLedger();
  /** sessionId → { tickets, planItems } */
  const sessions = new Map();
  /** 记一个会话的迁移计数。 */
  const bump = (sessionId, key) => {
    const id = String(sessionId ?? '');
    if (id === '') return;
    const entry = sessions.get(id) ?? { sessionId: id, tickets: 0, planItems: 0 };
    entry[key] += 1;
    sessions.set(id, entry);
  };

  // ---------------------------------------------------------- 工单 → 任务 ---
  let maxTaskId = 0;
  const ticketRows = Array.isArray(source.tickets) ? source.tickets : [];
  for (const ticket of ticketRows) {
    if (ticket === null || typeof ticket !== 'object') {
      warnings.push('跳过 1 条非对象工单');
      continue;
    }
    const id = typeof ticket.id === 'string' ? ticket.id : '';
    const sessionId = typeof ticket.sessionId === 'string' ? ticket.sessionId : '';
    const title = typeof ticket.title === 'string' ? ticket.title.trim() : '';
    if (id === '' || sessionId === '' || title === '') {
      warnings.push('跳过 1 条缺少 id/sessionId/title 的工单');
      continue;
    }
    if (ticket.mandateId !== undefined && ticket.mandateId !== null) dropped.mandateIds += 1;
    if (ticket.execution !== undefined && ticket.execution !== null) dropped.executions += 1;

    const createdAt = Number(ticket.createdAt) || now;
    const updatedAt = Number(ticket.updatedAt) || createdAt;
    const status = typeof ticket.status === 'string' ? ticket.status : 'open';
    const taskState = STATUS_MAP[status] ?? 'queued';
    const terminal = taskState === 'done' || taskState === 'cancelled';
    const assignments = Array.isArray(ticket.assignments) ? ticket.assignments.filter((item) => item !== null && typeof item === 'object') : [];
    const lastAssignment = assignments[assignments.length - 1];
    const previousAssignment = assignments.length > 1 ? assignments[assignments.length - 2] : undefined;
    const lastReport = ticket.lastReport !== null && typeof ticket.lastReport === 'object' ? ticket.lastReport : null;
    const reportStatus = typeof lastReport?.status === 'string' ? lastReport.status : null;
    const teamTaskId = typeof ticket.teamTaskId === 'string' && /^task-\d+$/u.test(ticket.teamTaskId) ? ticket.teamTaskId : null;

    /** 迁移出的任务（先建再补历史与证据）。 */
    const record = sanitizeTaskRecord({
      id,
      sessionId,
      title,
      objective: typeof ticket.intent === 'string' ? ticket.intent : '',
      origin: { userQuote: '', at: createdAt, sessionId },
      acceptance: normalizeAcceptance(ticket.acceptance, { at: createdAt }),
      state: taskState,
      owner: { sessionId: null, name: typeof lastAssignment?.ref === 'string' ? lastAssignment.ref : null, alive: null },
      assignment: {
        dispatchedAt: Number.isFinite(Number(lastAssignment?.startedAt)) ? Number(lastAssignment.startedAt) : null,
        lastReportAt: Number.isFinite(Number(lastReport?.at)) ? Number(lastReport.at) : null,
        lastActivityAt: Number.isFinite(Number(lastReport?.at))
          ? Number(lastReport.at)
          : (Number.isFinite(Number(lastAssignment?.endedAt)) ? Number(lastAssignment.endedAt) : null),
        attempts: assignments.length,
        retryOf: assignments.length > 1 && typeof previousAssignment?.ref === 'string' ? previousAssignment.ref : null,
        report: reportStatus,
        reportSummary: typeof lastReport?.summary === 'string' ? lastReport.summary : '',
        question: typeof lastReport?.question === 'string' ? lastReport.question : '',
        channel: typeof lastAssignment?.channel === 'string' ? lastAssignment.channel : null,
        toolName: typeof lastAssignment?.toolName === 'string' ? lastAssignment.toolName : null,
        ref: typeof lastAssignment?.ref === 'string' ? lastAssignment.ref : null,
      },
      deps: [],
      writeScopes: Array.isArray(ticket.scope) ? ticket.scope : [],
      priority: 'normal',
      evidence: [],
      nextAction: typeof lastReport?.question === 'string' && lastReport.question !== ''
        ? lastReport.question
        : (typeof lastReport?.summary === 'string' ? lastReport.summary.slice(0, 200) : ''),
      sources: { boardTaskId: teamTaskId, boardRevision: 0, goalRev: 0 },
      history: [],
      legacy: true,
      requires_human_confirm: !terminal && taskState !== 'cancelled',
      createdAt,
      updatedAt,
      endedAt: terminal ? (Number(ticket.endedAt) || updatedAt) : null,
      endReason: terminal ? (typeof ticket.endReason === 'string' ? ticket.endReason : null) : null,
    });
    if (record === null) {
      warnings.push(`跳过 1 条无法清洗的工单 ${id}`);
      continue;
    }
    if (lastReport !== null) {
      record.history.push({
        at: Number(lastReport.at) || updatedAt,
        kind: 'report',
        from: '',
        to: reportStatus ?? '',
        summary: typeof lastReport.summary === 'string' ? lastReport.summary.slice(0, 200) : '',
        by: '',
      });
      if (record.history.length > 20) record.history = record.history.slice(-20);
    }
    if (taskState === 'done') {
      record.evidence = [{
        kind: 'legacy-ticket',
        ref: id,
        summary: '8.x 迁移：无原始证据',
        at: now,
      }];
    }
    state.tasks.push(record);
    bump(sessionId, 'tickets');
    const numeric = Number.parseInt(id.replace(/^t-/u, ''), 10);
    if (Number.isFinite(numeric) && numeric > maxTaskId) maxTaskId = numeric;
  }
  const migratedTickets = state.tasks.length;

  // -------------------------------------------------- 同步快照的 plan items ---
  /** sessionId → 已覆盖的文本（迁移来的工单 + 已建的计划任务）。 */
  const covered = new Map();
  /** 归一化文本（trim + 折叠空白 + 小写）。 */
  const normalizeText = (value) => String(value ?? '').trim().replace(/\s+/gu, ' ').toLowerCase();
  /** 某段文本是否已被同会话的任务覆盖（互相包含即视为覆盖）。 */
  const isCovered = (sessionId, content) => {
    const needle = normalizeText(content);
    if (needle === '') return true;
    for (const text of covered.get(sessionId) ?? []) {
      if (text === '' ) continue;
      if (text.includes(needle) || needle.includes(text)) return true;
    }
    return false;
  };
  /** 记一段已覆盖文本。 */
  const markCovered = (sessionId, ...texts) => {
    const rows = covered.get(sessionId) ?? [];
    for (const text of texts) {
      const normalized = normalizeText(text);
      if (normalized !== '') rows.push(normalized);
    }
    covered.set(sessionId, rows);
  };
  for (const task of state.tasks) markCovered(task.sessionId, task.title, task.objective);

  let planTasks = 0;
  const snapshots = Array.isArray(source.syncSnapshots) ? source.syncSnapshots : [];
  for (const entry of snapshots) {
    if (entry === null || typeof entry !== 'object') continue;
    const sessionId = typeof entry.sessionId === 'string' ? entry.sessionId : '';
    const snapshot = entry.snapshot !== null && typeof entry.snapshot === 'object' ? entry.snapshot : null;
    const items = Array.isArray(snapshot?.plan?.items) ? snapshot.plan.items : [];
    let used = false;
    for (const item of items) {
      if (item === null || typeof item !== 'object') continue;
      const content = typeof item.content === 'string' ? item.content.trim() : '';
      if (content === '' || sessionId === '') continue;
      if (isCovered(sessionId, content)) continue;
      used = true;
      planTasks += 1;
      const at = Number(entry.savedAt) || now;
      const completed = item.status === 'completed';
      const record = sanitizeTaskRecord({
        id: `t-${nextPlanTaskId(maxTaskId, state.tasks)}`,
        sessionId,
        title: content.slice(0, 200),
        objective: '（8.x 计划清单迁移）',
        origin: { userQuote: '', at, sessionId },
        acceptance: [],
        state: completed ? 'done' : 'queued',
        owner: { sessionId: null, name: null, alive: null },
        assignment: {},
        deps: [],
        writeScopes: [],
        priority: 'normal',
        evidence: completed ? [{
          kind: 'legacy-ticket',
          ref: `plan:${sessionId}`,
          summary: '8.x 计划清单迁移：无原始证据',
          at: now,
        }] : [],
        nextAction: '',
        sources: { boardTaskId: null, boardRevision: 0, goalRev: 0 },
        history: [{ at, kind: 'created', from: '', to: completed ? 'done' : 'queued', summary: '8.x 计划清单迁移', by: '' }],
        legacy: true,
        requires_human_confirm: !completed,
        createdAt: at,
        updatedAt: at,
        endedAt: completed ? at : null,
        endReason: completed ? 'plan-migrated' : null,
      });
      if (record === null) continue;
      state.tasks.push(record);
      maxTaskId = Math.max(maxTaskId, Number.parseInt(record.id.replace(/^t-/u, ''), 10) || 0);
      markCovered(sessionId, content);
      bump(sessionId, 'planItems');
    }
    if (!used) dropped.syncSnapshots += 1;
  }

  // ---------------------------------------------------------- 其余字段 ---
  state.nextTask = Math.max(Number(source.nextTicket) || 1, maxTaskId + 1);
  state.nextMandate = Math.max(1, Number(source.nextMandate) || 1);
  state.nextAssignment = Math.max(1, Number(source.nextAssignment) || 1);
  state.mandates = cloneArray(source.mandates);
  state.pendingNotices = cloneArray(source.pendingNotices);
  state.updatedAt = Number(source.updatedAt) || now;

  const report = {
    from: 1,
    at: now,
    backupFile: '',
    tasks: migratedTickets,
    planTasks,
    sessions: [...sessions.values()].sort((a, b) => a.sessionId.localeCompare(b.sessionId)),
    dropped,
    warnings,
  };
  state.migration = report;

  // 最后统一过一遍清洗（授权/通知/计数器形状校验），并保留我们构造的 migration 报告。
  const sanitized = sanitizeLedger(state);
  const finalState = sanitized.state;
  finalState.migration = report;
  if (sanitized.warning !== undefined) {
    report.warnings.push(sanitized.warning);
  }
  // 回读校验不变量：任务总数 == 工单迁移数 + 计划迁移数。
  if (finalState.tasks.length !== report.tasks + report.planTasks) {
    report.warnings.push(
      `迁移计数不一致：tasks=${finalState.tasks.length}，tickets=${report.tasks}，planTasks=${report.planTasks}（已按实际任务数修正）`,
    );
  }
  return { state: finalState, report };
}

/**
 * 计算下一个计划任务 id（接收已用的最大序号 + 当前任务表）。
 *
 * @param {number} seed - 调用方已知的最大序号。
 * @param {object[]} tasks - 已生成的任务。
 * @returns {number} 下一个可用序号。
 */
function nextPlanTaskId(seed, tasks) {
  let max = Number.isFinite(seed) ? seed : 0;
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const value = Number.parseInt(String(task?.id ?? '').replace(/^t-/u, ''), 10);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return max + 1;
}

/**
 * 复制一个数组（不深度重写元素：授权/通知的形状由 `sanitizeLedger` 统一校验）。
 *
 * @param {unknown} value - 任意输入。
 * @returns {object[]} 数组副本。
 */
function cloneArray(value) {
  return Array.isArray(value) ? value.filter((item) => item !== null && typeof item === 'object').map((item) => ({ ...item })) : [];
}

/**
 * 读账本文件并解析。
 *
 * @param {string} file - 账本路径。
 * @returns {{ raw: unknown, text: string }} 解析结果；文件不存在时 `raw: undefined`。
 * @throws {Error} JSON 损坏时抛出（消息以「账本 JSON 损坏」开头）。
 */
export function readLedgerJson(file) {
  const absolute = resolve(String(file ?? ''));
  let text;
  try {
    text = readFileSync(absolute, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { raw: undefined, text: '' };
    throw new Error(`账本读取失败：${String(error?.message ?? error)}`);
  }
  try {
    return { raw: JSON.parse(text), text };
  } catch (error) {
    throw new Error(`账本 JSON 损坏：${String(error?.message ?? error)}`);
  }
}

/**
 * 备份账本文件。
 *
 * @param {string} file - 账本路径。
 * @param {number} [now] - 时间戳（默认 `Date.now()`）。
 * @returns {string} 备份文件路径（`<file>.bak-YYYYMMDD-HHmmss`，已存在则加 `-1` / `-2`）。
 * @throws {Error} 备份失败时抛出。
 */
export function backupLedgerFile(file, now = Date.now()) {
  const absolute = resolve(String(file ?? ''));
  const stamp = timestampOf(now);
  let target = `${absolute}.bak-${stamp}`;
  for (let index = 1; existsSync(target); index += 1) {
    target = `${absolute}.bak-${stamp}-${index}`;
  }
  try {
    // 用复制而不是 rename：备份后原文件仍在（迁移成功才由原子写覆盖它）。
    writeCopy(absolute, target);
  } catch (error) {
    throw new Error(`备份账本失败（不会继续迁移）：${String(error?.message ?? error)}`);
  }
  return target;
}

/**
 * 原子写账本文件（与 `saveLedgerFile` 同语义：fsync + rename）。
 *
 * @param {string} file - 目标路径。
 * @param {object} state - 状态。
 * @returns {void}
 * @throws {Error} 写盘失败时抛出。
 */
export function writeLedgerFileAtomic(file, state) {
  saveLedgerFile({ file, state });
}

/**
 * 迁移账本文件（默认 dry-run）。
 *
 * @param {object} input - 参数。
 * @param {string} input.file - 账本路径。
 * @param {boolean} [input.dryRun] - 是否只试算（默认 true）。
 * @param {number} [input.now] - 当前时间（ms）。
 * @param {object} [input.logger] - Cordis logger。
 * @param {boolean} [input.backup] - apply 时是否备份（默认 true）。
 * @returns {{ status: string, report?: object, backupFile?: string, warning?: string }} 迁移结果。
 */
export function migrateLedgerFile({ file, dryRun = true, now = Date.now(), logger, backup = true } = {}) {
  try {
    let parsed;
    try {
      parsed = readLedgerJson(file);
    } catch (error) {
      return { status: 'error', warning: String(error?.message ?? error) };
    }
    const schema = detectSchema(parsed.raw);
    if (schema === 0) return { status: 'absent' };
    if (schema === 2) return { status: 'current' };
    if (schema !== 1) {
      return { status: 'error', warning: '账本 schemaVersion 无法识别（不是 1 或 2），已停止迁移、不覆盖原文件' };
    }

    const { state, report } = migrateLedgerState(parsed.raw, { now });
    if (dryRun) {
      return { status: 'dry-run', report };
    }

    let backupFile = '';
    if (backup) {
      try {
        backupFile = backupLedgerFile(file, now);
      } catch (error) {
        return { status: 'error', warning: String(error?.message ?? error) };
      }
      report.backupFile = backupFile;
      state.migration = report;
    }
    try {
      writeLedgerFileAtomic(file, state);
    } catch (error) {
      return { status: 'error', warning: `写盘失败（原文件未被替换）：${String(error?.message ?? error)}`, backupFile };
    }

    // 回读校验：schemaVersion 与任务计数必须对得上，否则报错（但文件已是新内容，备份仍在）。
    let verify;
    try {
      verify = readLedgerJson(file);
    } catch (error) {
      return { status: 'error', warning: `回读校验失败：${String(error?.message ?? error)}`, report, backupFile };
    }
    const verified = verify.raw;
    const verifiedTasks = Array.isArray(verified?.tasks) ? verified.tasks.length : -1;
    if (Number(verified?.schemaVersion) !== LEDGER_SCHEMA_VERSION) {
      return { status: 'error', warning: '回读校验失败：写回后 schemaVersion 不是 2', report, backupFile };
    }
    if (verifiedTasks !== report.tasks + report.planTasks) {
      return {
        status: 'error',
        warning: `回读校验失败：tasks=${verifiedTasks}，期望 ${report.tasks + report.planTasks}`,
        report,
        backupFile,
      };
    }
    logger?.info?.('commander-mode: 账本迁移完成（%d 张工单 → %d 个任务，%d 项计划，备份 %s）',
      report.tasks, verifiedTasks, report.planTasks, backupFile === '' ? '(无)' : backupFile);
    return { status: 'migrated', report, backupFile };
  } catch (error) {
    return { status: 'error', warning: `迁移异常：${String(error?.message ?? error)}` };
  }
}

/**
 * 启动时自动迁移（绝不抛错；失败由调用方进入写保护）。
 *
 * @param {object} input - 参数。
 * @param {string} input.file - 账本路径。
 * @param {boolean} [input.enabled] - 是否允许自动迁移（`autoMigrate:false` 时传 false）。
 * @param {number} [input.now] - 当前时间（ms）。
 * @param {object} [input.logger] - Cordis logger。
 * @returns {{ status: string, report?: object, backupFile?: string, warning?: string }} 结果。
 */
export function autoMigrateLedger({ file, enabled = true, now = Date.now(), logger } = {}) {
  try {
    let parsed;
    try {
      parsed = readLedgerJson(file);
    } catch (error) {
      return { status: 'blocked', warning: String(error?.message ?? error) };
    }
    const schema = detectSchema(parsed.raw);
    if (schema === 0) return { status: 'absent' };
    if (schema === 2) return { status: 'current' };
    if (schema !== 1) {
      return { status: 'blocked', warning: '账本 schemaVersion 无法识别（不是 1 或 2）：本次运行不落盘，请先备份后手动处理' };
    }
    if (enabled === false) {
      return {
        status: 'disabled',
        warning: '自动迁移已关闭（autoMigrate:false）：旧账本未迁移，本次运行不落盘。运行 `node bin/commander-migrate.mjs --apply` 后重启。',
      };
    }
    const result = migrateLedgerFile({ file, dryRun: false, now, logger });
    if (result.status === 'migrated') {
      return { status: 'migrated', report: result.report, backupFile: result.backupFile };
    }
    return {
      status: 'blocked',
      warning: result.warning ?? `自动迁移失败（status=${result.status}）：本次运行不落盘`,
    };
  } catch (error) {
    return { status: 'blocked', warning: `自动迁移异常：${String(error?.message ?? error)}` };
  }
}

/**
 * 生成 `YYYYMMDD-HHmmss` 时间戳（本地时区）。
 *
 * @param {number} now - 时间（ms）。
 * @returns {string} 时间戳。
 */
function timestampOf(now) {
  const date = new Date(now);
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

/**
 * 复制文件（按字节复制：账本是纯文本，但用 buffer 更保险，不经过编码转换）。
 *
 * @param {string} from - 源路径。
 * @param {string} to - 目标路径。
 * @returns {void}
 */
function writeCopy(from, to) {
  writeFileSync(to, readFileSync(from));
}
