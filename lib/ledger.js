/**
 * 任务登记册的持久化原语 —— schemaVersion 2 的存储层（9.0.0）。
 *
 * ## 存哪、存什么
 *
 * 每个 profile 一个 JSON 文件，默认 `<DSH_HOME>/commander/<profile>.json`（可用配置
 * `stateDir` 覆盖）。只存**任务 / 授权 / 会话运行时 / 迁移状态 / 待投递通知**这类状态事实；
 * **不存**会话内容、计划正文、子代理输出 —— 那些以 DSH 的会话日志为准
 * （model-visible means logged）。
 *
 * ## 三条硬要求
 *
 * 1. **原子写**：先写同目录临时文件，再 `rename` 覆盖。避免进程在写一半时被杀导致
 *    JSON 截断；Windows 上 `rename` 覆盖已存在文件是允许的。
 * 2. **损坏可恢复**：解析失败时把原文件改名成 `*.corrupt-<时间戳>` 备份，然后从空账本启动。
 *    绝不因为账本坏了让整个模式起不来。
 * 3. **schema 校验**：外部文件可能被手改过。载入时逐条清洗，丢弃非法记录并给 warning，
 *    但保留其余合法数据。
 *
 * ## v1 账本**绝不自行改写**
 *
 * `schemaVersion: 1` 是 8.x 的工单账本。这里只报告 `foreignSchema: 1` 让调用方进入写保护，
 * 由 `lib/ledger-migrate.js` 负责备份 + 迁移。**读到这里就改写文件**会造成两件事：
 * 用户失去原始数据、迁移脚本再也看不到可迁移的输入。
 *
 * @module dsh-commander-mode/lib/ledger
 */

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

import { sanitizeTaskRecord } from './task-register.js';

/** 当前账本 schema 版本。 */
export const LEDGER_SCHEMA_VERSION = 2;

/** 账本文件名（stateDir 指向目录时使用）。 */
export const LEDGER_FILE_NAME = 'ledger.json';

/** 一个会话的运行时记录最多保留多少条（按 updatedAt 最近的）。 */
export const MAX_SESSION_RUNTIME = 20;

/** 待投递结算通知最多保留多少条（全会话合计）。 */
export const MAX_PENDING_NOTICES_TOTAL = 100;

/** 迁移报告里 `dropped.fields` 的既定清单（v1 里被丢弃的字段名）。 */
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
 * 空账本。
 *
 * @returns {object} 空状态。
 */
export function emptyLedger() {
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    nextTask: 1,
    nextMandate: 1,
    nextAssignment: 1,
    mandates: [],
    tasks: [],
    /** 会话运行时（9.0.0）：`leadRoles` / `dispatchTargets` / `turns` / 各种去重时间戳。 */
    sessionRuntime: [],
    /** 自动迁移报告（`lib/ledger-migrate.js` 写入）；未迁移过为 null。 */
    migration: null,
    /** 已经提示过"旧任务已迁移"的会话（幂等消费）。 */
    notifiedSessions: [],
    /** 待投递的子智能体结算通知（按会话）。 */
    pendingNotices: [],
    updatedAt: 0,
  };
}

/**
 * 解析账本文件位置。
 *
 * 优先级：显式 `stateDir`（绝对路径，或以 `DSH_HOME`/用户目录为基准的相对路径）>
 * `<DSH_HOME>/commander/<profile>.json`。
 *
 * @param {object} input - 解析参数。
 * @param {string} [input.stateDir] - 配置里的 stateDir。
 * @param {NodeJS.ProcessEnv} [input.env] - 环境变量（默认 `process.env`）。
 * @param {string} [input.home] - 用户目录（默认 `os.homedir()`）。
 * @returns {string} 账本文件绝对路径。
 */
export function resolveLedgerFile({ stateDir, env = process.env, home = homedir() } = {}) {
  const dshHome = typeof env?.DSH_HOME === 'string' && env.DSH_HOME.trim() !== '' ? env.DSH_HOME : join(home, '.dsh');
  const profile = typeof env?.DSH_PROFILE === 'string' && env.DSH_PROFILE.trim() !== '' ? env.DSH_PROFILE : 'default';
  const base = typeof stateDir === 'string' ? stateDir.trim() : '';
  if (base === '') return join(dshHome, 'commander', `${safeSegment(profile)}.json`);
  const resolved = isAbsolute(base) ? base : join(dshHome, base);
  // 以 `.json` 结尾视为文件；否则视为目录，里面放 ledger.json。
  return /\.json$/i.test(resolved) ? resolved : join(resolved, LEDGER_FILE_NAME);
}

/**
 * 载入账本文件。
 *
 * @param {object} input - 载入参数。
 * @param {string} input.file - 账本路径。
 * @param {object} [input.logger] - Cordis logger（可选）。
 * @param {number} [input.now] - 当前时间（ms）。
 * @param {boolean} [input.backupCorrupt] - 损坏时是否备份原文件（默认 true；只读巡检传 false）。
 * @returns {{ state: object, warning: string | undefined, foreignSchema: number | null }} 清洗后的状态、
 *   warning 与"读到的非 v2 版本号"（v2 或无文件时 null）。
 */
export function loadLedgerFile({ file, logger, now = Date.now(), backupCorrupt = true } = {}) {
  if (typeof file !== 'string' || file.trim() === '') {
    return { state: emptyLedger(), warning: '账本路径为空，已用空账本启动', foreignSchema: null };
  }
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { state: emptyLedger(), warning: undefined, foreignSchema: null };
    logger?.warn?.('commander-mode: 读取任务登记册失败（%s），已用空账本启动：%o', file, error);
    return { state: emptyLedger(), warning: `账本读取失败：${String(error?.message ?? error)}`, foreignSchema: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    if (backupCorrupt) {
      const backup = backupCorruptFile(file, now);
      logger?.warn?.('commander-mode: 任务登记册 JSON 损坏，已备份到 %s，用空账本启动', backup);
      return { state: emptyLedger(), warning: `账本 JSON 损坏，已备份到 ${backup}`, foreignSchema: null };
    }
    return { state: emptyLedger(), warning: '账本 JSON 损坏（未备份：只读巡检）', foreignSchema: null };
  }
  const version = parsed !== null && typeof parsed === 'object' ? Number(parsed.schemaVersion) : Number.NaN;
  if (version === 1) {
    // 8.x 工单账本：**只报告、不改写**。调用方据此进入写保护并提示跑迁移 CLI。
    return {
      state: emptyLedger(),
      warning: '账本 schemaVersion=1 需要迁移：运行 `node bin/commander-migrate.mjs --apply`（会先备份）后重启 DSH。本次运行不落盘。',
      foreignSchema: 1,
    };
  }
  const sanitized = sanitizeLedger(parsed);
  if (sanitized.warning !== undefined) {
    logger?.warn?.('commander-mode: 任务登记册有无效记录：%s', sanitized.warning);
  }
  return {
    state: sanitized.state,
    warning: sanitized.warning,
    foreignSchema: version === LEDGER_SCHEMA_VERSION ? null : (Number.isFinite(version) ? version : null),
  };
}

/**
 * 原子写账本文件。
 *
 * @param {object} input - 写入参数。
 * @param {string} input.file - 目标路径。
 * @param {object} input.state - 账本状态。
 * @param {object} [input.logger] - Cordis logger（可选）。
 * @throws {Error} 写盘失败时抛出（由服务层决定降级还是上报）。
 */
export function saveLedgerFile({ file, state, logger }) {
  if (typeof file !== 'string' || file.trim() === '') throw new Error('账本路径为空，无法保存');
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
  const text = `${JSON.stringify({ ...state, updatedAt: Date.now() }, null, 2)}\n`;
  let fd;
  try {
    fd = openSync(temporary, 'w');
    writeSync(fd, text, null, 'utf8');
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, file);
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // 关闭失败不掩盖原始错误。
      }
    }
    logger?.warn?.('commander-mode: 保存任务登记册失败（%s）：%o', file, error);
    throw error;
  }
}

/**
 * 清洗外部账本：只接受 schemaVersion 2，丢弃非法任务/授权并补齐计数器。
 *
 * @param {unknown} raw - 解析后的 JSON。
 * @returns {{ state: object, warning: string | undefined }} 清洗结果。
 */
export function sanitizeLedger(raw) {
  const warnings = [];
  const source = raw !== null && typeof raw === 'object' ? raw : {};
  const version = Number(source.schemaVersion);
  if (version !== LEDGER_SCHEMA_VERSION) {
    return {
      state: emptyLedger(),
      warning: `账本 schemaVersion=${String(source.schemaVersion)} 不受支持（当前 ${LEDGER_SCHEMA_VERSION}）`,
    };
  }
  const state = emptyLedger();

  // 授权：与 8.x 相同（id/sessionId/planHash 齐全才保留）。
  const mandates = Array.isArray(source.mandates) ? source.mandates : [];
  for (const mandate of mandates) {
    if (mandate === null || typeof mandate !== 'object') {
      warnings.push('丢弃 1 条非法授权（不是对象）');
      continue;
    }
    if (typeof mandate.id !== 'string' || typeof mandate.sessionId !== 'string' || typeof mandate.planHash !== 'string') {
      warnings.push('丢弃 1 条缺少 id/sessionId/planHash 的授权');
      continue;
    }
    state.mandates.push({
      id: mandate.id,
      sessionId: mandate.sessionId,
      planHash: mandate.planHash,
      planSummary: typeof mandate.planSummary === 'string' ? mandate.planSummary.slice(0, 4000) : '',
      confirmedAt: Number(mandate.confirmedAt) || 0,
      status: ['active', 'superseded', 'revoked'].includes(mandate.status) ? mandate.status : 'superseded',
      ...(mandate.revokedAt === undefined ? {} : { revokedAt: Number(mandate.revokedAt) || 0 }),
    });
  }

  // 任务：逐条用 task-register 的清洗器，非法项计入 warning。
  let droppedTasks = 0;
  for (const task of Array.isArray(source.tasks) ? source.tasks : []) {
    const clean = sanitizeTaskRecord(task);
    if (clean === null) {
      droppedTasks += 1;
      continue;
    }
    state.tasks.push(clean);
  }
  if (droppedTasks > 0) warnings.push(`丢弃 ${droppedTasks} 条非法任务（缺少 id/sessionId/title）`);

  // 会话运行时：按 updatedAt 保留最近 MAX_SESSION_RUNTIME 条。
  for (const entry of Array.isArray(source.sessionRuntime) ? source.sessionRuntime : []) {
    const clean = sanitizeSessionRuntime(entry);
    if (clean === null) continue;
    state.sessionRuntime.push(clean);
  }
  if (state.sessionRuntime.length > MAX_SESSION_RUNTIME) {
    state.sessionRuntime = state.sessionRuntime
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(-MAX_SESSION_RUNTIME);
  }

  // 迁移报告：形状校验后保留（语义由 ledger-migrate 负责）。
  state.migration = sanitizeMigration(source.migration);

  // 已提示过迁移的会话（去重、只留字符串）。
  const notified = Array.isArray(source.notifiedSessions) ? source.notifiedSessions : [];
  const seen = new Set();
  for (const sessionId of notified) {
    if (typeof sessionId !== 'string' || sessionId === '' || seen.has(sessionId)) continue;
    seen.add(sessionId);
    state.notifiedSessions.push(sessionId);
  }

  // 待投递结算通知（按会话）。
  for (const notice of Array.isArray(source.pendingNotices) ? source.pendingNotices : []) {
    if (notice === null || typeof notice !== 'object') continue;
    if (typeof notice.sessionId !== 'string' || notice.sessionId === '') continue;
    if (typeof notice.childId !== 'string' || notice.childId === '') continue;
    state.pendingNotices.push({
      sessionId: notice.sessionId,
      childId: notice.childId,
      name: typeof notice.name === 'string' ? notice.name.slice(0, 120) : '',
      stopReason: typeof notice.stopReason === 'string' ? notice.stopReason.slice(0, 40) : '',
      at: Number(notice.at) || 0,
    });
  }
  if (state.pendingNotices.length > MAX_PENDING_NOTICES_TOTAL) {
    state.pendingNotices = state.pendingNotices.sort((a, b) => a.at - b.at).slice(-MAX_PENDING_NOTICES_TOTAL);
  }

  // 计数器：不低于文件记录值，按已有 id 推。
  state.nextTask = nextCounter(source.nextTask, state.tasks, 't-');
  state.nextMandate = nextCounter(source.nextMandate, state.mandates, 'm-');
  // v2 不再单独分配 assignment id，这个计数器只作为历史兼容保留。
  state.nextAssignment = Math.max(1, Number(source.nextAssignment) || 1);
  state.updatedAt = Number(source.updatedAt) || 0;
  return { state, warning: warnings.length > 0 ? warnings.join('；') : undefined };
}

/**
 * 清洗一条会话运行时记录。
 *
 * @param {unknown} raw - 任意输入。
 * @returns {object | null} 运行时记录或 null。
 */
function sanitizeSessionRuntime(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  if (typeof raw.sessionId !== 'string' || raw.sessionId === '') return null;
  return {
    sessionId: raw.sessionId,
    leadRoles: stringMap(raw.leadRoles),
    dispatchTargets: numberMap(raw.dispatchTargets),
    turns: Math.max(0, Math.trunc(Number(raw.turns) || 0)),
    resumeBriefAt: Number(raw.resumeBriefAt) || 0,
    lastAttentionDigestAt: Number(raw.lastAttentionDigestAt) || 0,
    goalMonitor: raw.goalMonitor === null || raw.goalMonitor === undefined ? null : raw.goalMonitor,
    updatedAt: Number(raw.updatedAt) || 0,
  };
}

/**
 * 清洗迁移报告。
 *
 * @param {unknown} raw - 任意输入。
 * @returns {object | null} 迁移报告或 null。
 */
function sanitizeMigration(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const sessions = [];
  for (const entry of Array.isArray(raw.sessions) ? raw.sessions : []) {
    if (entry === null || typeof entry !== 'object') continue;
    if (typeof entry.sessionId !== 'string' || entry.sessionId === '') continue;
    sessions.push({
      sessionId: entry.sessionId,
      tickets: Math.max(0, Math.trunc(Number(entry.tickets) || 0)),
      planItems: Math.max(0, Math.trunc(Number(entry.planItems) || 0)),
    });
  }
  const droppedRaw = raw.dropped !== null && typeof raw.dropped === 'object' ? raw.dropped : {};
  const fields = Array.isArray(droppedRaw.fields)
    ? droppedRaw.fields.filter((field) => typeof field === 'string')
    : [];
  return {
    from: Number(raw.from) || 1,
    at: Number(raw.at) || 0,
    backupFile: typeof raw.backupFile === 'string' ? raw.backupFile : '',
    tasks: Math.max(0, Math.trunc(Number(raw.tasks) || 0)),
    planTasks: Math.max(0, Math.trunc(Number(raw.planTasks) || 0)),
    sessions,
    dropped: {
      syncSnapshots: Math.max(0, Math.trunc(Number(droppedRaw.syncSnapshots) || 0)),
      mandateIds: Math.max(0, Math.trunc(Number(droppedRaw.mandateIds) || 0)),
      executions: Math.max(0, Math.trunc(Number(droppedRaw.executions) || 0)),
      fields: fields.length > 0 ? fields : [...DROPPED_FIELDS],
    },
    warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((item) => typeof item === 'string') : [],
  };
}

/**
 * 字符串 → 字符串映射（去非法值）。
 *
 * @param {unknown} raw - 任意输入。
 * @returns {object} 普通对象映射。
 */
function stringMap(raw) {
  const out = {};
  if (raw === null || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== 'string' || key === '') continue;
    if (typeof value !== 'string' || value === '') continue;
    out[key] = value.slice(0, 200);
  }
  return out;
}

/**
 * 字符串 → 数字映射（去非法值）。
 *
 * @param {unknown} raw - 任意输入。
 * @returns {object} 普通对象映射。
 */
function numberMap(raw) {
  const out = {};
  if (raw === null || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== 'string' || key === '') continue;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) continue;
    out[key] = Math.max(0, Math.trunc(parsed));
  }
  return out;
}

/** 从 `t-12` 这类 id 推下一个计数器，且不低于文件里记录的值。 */
function nextCounter(recorded, rows, prefix) {
  let max = Number(recorded) || 1;
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = typeof row === 'string' ? row : row?.id;
    if (typeof id !== 'string' || !id.startsWith(prefix)) continue;
    const value = Number.parseInt(id.slice(prefix.length), 10);
    if (Number.isFinite(value) && value >= max) max = value + 1;
  }
  return max;
}

/** 备份损坏文件（失败只记日志，不阻断）。 */
function backupCorruptFile(file, now) {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  const target = `${file}.corrupt-${stamp}`;
  try {
    if (existsSync(file)) renameSync(file, target);
  } catch {
    return target;
  }
  return target;
}

/** 把任意字符串变成安全的文件名片段。 */
function safeSegment(value) {
  return String(value).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80) || 'default';
}
