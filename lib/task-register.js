/**
 * 任务登记册 v2 —— **纯函数内核**（9.0.0）。
 *
 * ## 它是什么
 *
 * 一张「任务」的规范化形状、状态机与全部纯函数变换。登记册取代 8.x 的「工单看板 +
 * 计划清单镜像 + 停滞看门狗」：任务状态、owner、证据、下一步、依赖都落盘（跨回合 /
 * 压缩 / 重启仍在），并且**只由确定性函数推导**，不依赖模型记忆。
 *
 * ## 三条设计约束
 *
 * 1. **纯函数**：不读文件、不取时间（时间一律由调用方传入 `at` / `now`）。这样单测可以
 *    钉住每一条状态迁移与每一条规则判据。
 * 2. **不修改入参**：所有 `apply*` 返回新对象（`cloneTask` 深拷贝嵌套结构），历史只追加
 *    有界条目（`MAX_HISTORY`）。
 * 3. **JSON-lossless**：`taskView()` 的产物会被 dsh-tools 的 `snapshotJsonValue` 校验，
 *    **禁止 undefined**（空值一律 null），禁止函数与环，长字段按 2000 字符截断。
 *
 * ## 七态与六态回报
 *
 * `queued / working / waiting_person / blocked / failed / done / cancelled` 七态；
 * 执行者只回六态（`progress / waiting / ready / blocked / failed / dropped`），
 * 由 `REPORT_STATES` 确定性映射到七态。`ready` 与 `waiting` 都落到 `waiting_person`，
 * 用 `assignment.report === 'ready'` 区分「可验收」与「等外部输入」。
 *
 * @module dsh-commander-mode/lib/task-register
 */

/** 任务状态（七态）。 */
export const TASK_STATE = Object.freeze({
  QUEUED: 'queued',
  WORKING: 'working',
  WAITING_PERSON: 'waiting_person',
  BLOCKED: 'blocked',
  FAILED: 'failed',
  DONE: 'done',
  CANCELLED: 'cancelled',
});

/** 未结束状态（仍可推进）。 */
export const OPEN_STATES = Object.freeze([
  TASK_STATE.QUEUED,
  TASK_STATE.WORKING,
  TASK_STATE.WAITING_PERSON,
  TASK_STATE.BLOCKED,
  TASK_STATE.FAILED,
]);

/** 终态（不可回退）。 */
export const TERMINAL_STATES = Object.freeze([TASK_STATE.DONE, TASK_STATE.CANCELLED]);

/**
 * 执行者六态回报 → 任务状态。
 *
 * `ready`（可验收）与 `waiting`（等外部输入）都落在 `waiting_person` —— 都是"等人"，
 * 但前者由 `assignment.report === 'ready'` 标记为可验收，`task-ready-unverified` 规则据此
 * 要求补证。这样不必为了"待验收"新增第八个状态。
 */
export const REPORT_STATES = Object.freeze({
  progress: TASK_STATE.WORKING,
  waiting: TASK_STATE.WAITING_PERSON,
  ready: TASK_STATE.WAITING_PERSON,
  blocked: TASK_STATE.BLOCKED,
  failed: TASK_STATE.FAILED,
  dropped: TASK_STATE.CANCELLED,
});

/** 证据种类。 */
export const EVIDENCE_KINDS = Object.freeze(['commit', 'test', 'file', 'review', 'legacy-ticket', 'note']);

/**
 * 可回查的证据种类。
 *
 * `note` 不在其中：一句"我做了"没法回查，不能拿来当完成证据。
 */
export const VERIFIABLE_EVIDENCE_KINDS = Object.freeze(['commit', 'test', 'file', 'review', 'legacy-ticket']);

/** 优先级。 */
export const PRIORITIES = Object.freeze(['high', 'normal', 'low']);

/** 登记册上限（集中在一处，便于调用方与测试引用）。 */
export const TASK_LIMITS = Object.freeze({
  /** 账本里最多保留多少任务（prune 后）。 */
  MAX_TASKS: 500,
  /** 同一会话同时可推进的任务上限（超了建单报错，而不是静默丢弃）。 */
  MAX_ACTIVE_TASKS: 100,
  /** 已结束任务保留多久（14 天），超期由 pruneTasks 裁掉。 */
  DONE_RETENTION_MS: 14 * 24 * 60 * 60 * 1000,
  /** 每个任务最多保留多少条历史。 */
  MAX_HISTORY: 20,
  /** 每个任务最多保留多少条证据。 */
  MAX_EVIDENCE: 40,
  /** 最多多少条验收判据。 */
  MAX_ACCEPTANCE: 40,
  /** 最多多少个依赖。 */
  MAX_DEPS: 20,
});

/** 单字段最长字符数（taskView 输出用）。 */
const VIEW_TEXT_MAX = 2000;

/** 标题上限。 */
const TITLE_MAX = 200;

/** 目标上限。 */
const OBJECTIVE_MAX = 4000;

/** 下一步动作上限。 */
const NEXT_ACTION_MAX = 500;

/** 证据摘要上限。 */
const EVIDENCE_SUMMARY_MAX = 500;

/** 历史摘要上限。 */
const HISTORY_SUMMARY_MAX = 200;

/** 回报摘要 / 问题上限。 */
const REPORT_TEXT_MAX = 2000;

/** 阻塞码上限。 */
const BLOCKER_CODE_MAX = 60;

/** 阻塞说明上限。 */
const BLOCKER_MESSAGE_MAX = 1000;

/** 证据去重时用于拼接的不可见分隔符。 */
const DEDUPE_SEP = '\u0000';

// ------------------------------------------------------------ 判据 ---

/**
 * 是否终态。
 *
 * @param {unknown} task - 任务记录。
 * @returns {boolean} 是否已结束。
 */
export function isTerminalTask(task) {
  return task !== null && typeof task === 'object' && TERMINAL_STATES.includes(task.state);
}

/**
 * 是否未结束。
 *
 * @param {unknown} task - 任务记录。
 * @returns {boolean} 是否可推进。
 */
export function isOpenTask(task) {
  return task !== null && typeof task === 'object' && OPEN_STATES.includes(task.state);
}

/**
 * 这条证据是否可回查。
 *
 * @param {unknown} entry - 证据条目。
 * @returns {boolean} kind 在可验证集合且 ref 非空。
 */
export function isVerifiableEvidence(entry) {
  if (entry === null || entry === undefined || typeof entry !== 'object') return false;
  if (!VERIFIABLE_EVIDENCE_KINDS.includes(entry.kind)) return false;
  return typeof entry.ref === 'string' && entry.ref.trim() !== '';
}

/**
 * 这个任务是否需要人做决定。
 *
 * `waiting_person`（等验收 / 等回答 / 等外部输入）、`blocked`（受阻）、`failed`（失败可重派）
 * 都需要人给一个决定；`queued` / `working` 不需要。
 *
 * ⚠️ legacy 任务**也**算"需要人"：它不参与自动唤醒，但必须在 attention / Resume Brief 里
 * 出现（"旧任务待确认"），否则迁移来的任务会静默消失。
 *
 * @param {unknown} task - 任务记录。
 * @returns {boolean} 是否需要人。
 */
export function needsPerson(task) {
  if (task === null || typeof task !== 'object') return false;
  return [
    TASK_STATE.WAITING_PERSON,
    TASK_STATE.BLOCKED,
    TASK_STATE.FAILED,
  ].includes(task.state);
}

/**
 * 任务是否停滞：`working` 且距最后一次活动超过阈值。
 *
 * 这是**代理指标**（"派出去之后没有任何新动静"），不是"任务真的没进展"——规则只在
 * 超过 `taskStaleMs` 时定向催办一次，不据此自动重派或结算。
 *
 * @param {object} task - 任务记录。
 * @param {number} now - 当前时间（ms）。
 * @param {number} staleMs - 停滞阈值（ms）。
 * @returns {boolean} 是否疑似停滞。
 */
export function isStalled(task, now, staleMs) {
  if (task === null || typeof task !== 'object') return false;
  if (!isOpenTask(task) || task.state !== TASK_STATE.WORKING) return false;
  if (typeof now !== 'number' || typeof staleMs !== 'number' || staleMs <= 0) return false;
  const assignment = task.assignment ?? {};
  // 停滞判据的历史沿革（**两个方向的误判都发生过，所以现在是"两条证据取较大"**）：
  //
  // - 旧判据只看 `lastActivityAt`：现场（Boardmate t-978）owner 改完代码后仍零碎调工具
  //   （活动一直被刷新）→ 永远不算停滞，指挥官只能手工催。9.2.0 因此改成"只看回报"。
  // - 9.2.0 只看 `lastReportAt`：现场（session-226682a2 的 build-lead）组长**真在推进**
  //   （写文档、跑构建、装机成功），但没调交票工具 → 被判"失联 14 分钟"、被催 23 次，
  //   而它的会话轨迹一直是活的。用户当场质疑：「这个小组长没有堵塞啊，看轨迹没问题」。
  //
  // 结论：单看任何一条都会误判。正确口径是——
  //   **回报 = 有可验收进展；owner 会话轨迹 = 它还在动。两者取较大值。**
  //   `lastOwnerEventAt` 由父行在 `session/event` 里按 `owner.sessionId` 刷新（任何事件都算，
  //   因为"卡死"的特征就是**没有事件**；"活动但不产出"的问题由交票/验收门禁负责，
  //   不归停滞判据管）。
  const lastReport = Number(assignment.lastReportAt ?? 0);
  const lastOwnerEvent = Number(assignment.lastOwnerEventAt ?? 0);
  // ⚠️ `lastActivityAt` **故意不参与**：它是"零碎活动"（如反复 read/grep），9.2.0 的现场
  // 就是它一直被刷新导致永远不算停滞（Boardmate t-978）。这条语义要保留。
  //
  // 参与的是 `lastOwnerEventAt`：**owner 会话的轨迹事件**——它只在有真实会话事件时前进，
  // 且由父行按 `owner.sessionId` 写入（见 lib/ledger-service.js 的 touchOwnerActivity）。
  // 两者区别：`lastActivityAt` 是"折腾"，`lastOwnerEventAt` 是"活着"。
  const candidates = [lastReport, lastOwnerEvent].filter((value) => Number.isFinite(value) && value > 0);
  // 两条"强证据"都没有时，退回旧的兜底（活动时间 / 派发时间），保持 9.2.0 之前的兼容行为。
  const fallback = Number(assignment.lastActivityAt ?? assignment.dispatchedAt ?? 0);
  const signal = candidates.length > 0 ? Math.max(...candidates) : (fallback > 0 ? fallback : null);
  if (signal === null) return false;
  return now - signal >= staleMs;
}

// ------------------------------------------------------------ 规范化 ---

/**
 * 把任意输入变成一段无 undefined 的字符串。
 *
 * @param {unknown} value - 任意值。
 * @param {number} max - 最大长度。
 * @returns {string} 规整后的字符串。
 */
function text(value, max) {
  if (value === null || value === undefined) return '';
  const raw = typeof value === 'string' ? value.trim() : String(value).trim();
  return raw.length <= max ? raw : `${raw.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * 把任意输入变成"字符串或 null"。
 *
 * @param {unknown} value - 任意值。
 * @param {number} max - 最大长度。
 * @returns {string | null} 规整后的字符串或 null。
 */
function nullableText(value, max) {
  const normalized = text(value, max);
  return normalized === '' ? null : normalized;
}

/**
 * 把任意输入变成有限数字。
 *
 * @param {unknown} value - 任意值。
 * @param {number} fallback - 兜底值。
 * @returns {number} 有限数字。
 */
function number(value, fallback = 0) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * 把任意输入变成"有限数字或 null"。
 *
 * @param {unknown} value - 任意值。
 * @returns {number | null} 有限数字或 null。
 */
function nullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 把任意输入变成"布尔值或 null"（null = 未知）。
 *
 * @param {unknown} value - 任意值。
 * @returns {boolean | null} 布尔值或 null。
 */
function nullableBoolean(value) {
  return typeof value === 'boolean' ? value : null;
}

/**
 * 归一化字符串数组（去空、去重、有界）。
 *
 * @param {unknown} input - 任意输入。
 * @param {number} max - 最多保留多少条。
 * @returns {string[]} 字符串数组。
 */
function stringList(input, max) {
  const out = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const value = text(raw, 500);
    if (value === '' || out.includes(value)) continue;
    out.push(value);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * 归一化一条验收判据的文本。
 *
 * @param {unknown} item - 字符串或 `{ text, state }`。
 * @returns {{ text: string, state: string }} 文本与状态。
 */
function acceptanceItem(item) {
  if (item !== null && typeof item === 'object') {
    const state = ['pending', 'pass', 'fail'].includes(item.state) ? item.state : 'pending';
    return { text: text(item.text ?? item.content ?? '', 500), state };
  }
  return { text: text(item, 500), state: 'pending' };
}

/**
 * 归一化验收判据列表：`string[] | {text,state}[]` → 对象数组（id = `ac-N`）。
 *
 * @param {unknown} input - 任意输入。
 * @param {object} [options] - 选项。
 * @param {number} [options.at] - 创建时间（保留参数：判据本身不带时间戳）。
 * @returns {object[]} `{ id, text, state, evidenceRefs }[]`。
 */
export function normalizeAcceptance(input, { at } = {}) {
  void at; // 判据不带时间戳；参数保留是为了契约签名一致。
  const out = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const item = acceptanceItem(raw);
    if (item.text === '') continue;
    out.push({
      id: `ac-${out.length + 1}`,
      text: item.text,
      state: item.state,
      evidenceRefs: [],
    });
    if (out.length >= TASK_LIMITS.MAX_ACCEPTANCE) break;
  }
  return out;
}

/**
 * 归一化用户原话（迁移时置空）。
 *
 * @param {unknown} origin - 任意输入。
 * @param {number} at - 兜底时间。
 * @param {string} sessionId - 兜底会话。
 * @returns {{ userQuote: string, at: number, sessionId: string }} 原话记录。
 */
function normalizeOrigin(origin, at, sessionId) {
  const source = origin !== null && typeof origin === 'object' ? origin : {};
  return {
    userQuote: text(source.userQuote, 2000),
    at: Number.isFinite(Number(source.at)) ? number(source.at) : at,
    sessionId: text(source.sessionId ?? sessionId, 200),
  };
}

/**
 * 空 owner。
 *
 * @returns {{ sessionId: null, name: null, alive: null }} owner 记录。
 */
function emptyOwner() {
  return { sessionId: null, name: null, alive: null };
}

/**
 * 空派发记录。
 *
 * @returns {object} assignment 记录。
 */
function emptyAssignment() {
  return {
    dispatchedAt: null,
    lastReportAt: null,
    lastActivityAt: null,
    lastOwnerEventAt: null,
    // 1.99.16：与 sanitizeAssignment 的名单**逐项一致**（缺键会让同一份记录出现两套形状）。
    // 注意：堵塞状态**不在这里**——它的唯一真相是 lib/blocked-leads.js 的台账。
    attempts: 0,
    retryOf: null,
    report: null,
    reportSummary: '',
    question: '',
    channel: null,
    toolName: null,
    ref: null,
  };
}

/**
 * 归一化派发记录。
 *
 * @param {unknown} input - 任意输入。
 * @returns {object} assignment 记录。
 */
function sanitizeAssignment(input) {
  const base = emptyAssignment();
  const source = input !== null && typeof input === 'object' ? input : {};
  return {
    dispatchedAt: nullableNumber(source.dispatchedAt),
    lastReportAt: nullableNumber(source.lastReportAt),
    lastActivityAt: nullableNumber(source.lastActivityAt),
    // 1.99.14：owner 会话的轨迹活动（停滞判据的第二条证据，见 isStalled）。
    lastOwnerEventAt: nullableNumber(source.lastOwnerEventAt),
    // 1.99.16：这里**不再**放 blockedAt / blockedReason。
    // 「谁被标记为堵塞」的唯一真相是 lib/blocked-leads.js 的台账（按会话 id 索引、可消费）；
    // 在 assignment 里再存一份就是同一事实两处副本（§14.1），而且没有任何读取方——
    // 本文件的一致性门禁（test/31）会直接判它"死字段"。
    attempts: Math.max(0, Math.trunc(number(source.attempts, 0))),
    retryOf: nullableText(source.retryOf, 200),
    report: Object.hasOwn(REPORT_STATES, source.report) ? source.report : null,
    reportSummary: text(source.reportSummary, REPORT_TEXT_MAX),
    question: text(source.question, REPORT_TEXT_MAX),
    channel: nullableText(source.channel, 60),
    toolName: nullableText(source.toolName, 120),
    ref: nullableText(source.ref, 200),
  };
}

/**
 * 归一化 owner 记录。
 *
 * @param {unknown} input - 任意输入。
 * @param {object} [fallback] - 缺字段时的兜底。
 * @returns {{ sessionId: string | null, name: string | null, alive: boolean | null }} owner。
 */
function sanitizeOwner(input, fallback = emptyOwner()) {
  const source = input !== null && typeof input === 'object' ? input : {};
  return {
    sessionId: nullableText(source.sessionId ?? fallback.sessionId, 200),
    name: nullableText(source.name ?? fallback.name, 200),
    alive: source.alive === undefined ? (fallback.alive ?? null) : nullableBoolean(source.alive),
  };
}

/**
 * 归一化证据条目列表（去重 kind+ref、有界）。
 *
 * 去重键：`kind` + `ref`；`note` 类证据没有 ref，用摘要当键（否则多条 note 会被并成一条）。
 *
 * @param {unknown} input - 任意输入。
 * @param {number} at - 兜底时间。
 * @returns {object[]} 证据数组。
 */
function sanitizeEvidence(input, at = 0) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(input) ? input : []) {
    if (raw === null || typeof raw !== 'object') continue;
    if (!EVIDENCE_KINDS.includes(raw.kind)) continue;
    const ref = text(raw.ref, 500);
    const summary = text(raw.summary, EVIDENCE_SUMMARY_MAX);
    const key = `${raw.kind}${DEDUPE_SEP}${ref === '' ? `summary:${summary}` : ref}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: raw.kind, ref, summary, at: number(raw.at, at) });
  }
  return out.length <= TASK_LIMITS.MAX_EVIDENCE ? out : out.slice(-TASK_LIMITS.MAX_EVIDENCE);
}

/**
 * 归一化历史条目（有界，保留最近 MAX_HISTORY 条）。
 *
 * @param {unknown} input - 任意输入。
 * @returns {object[]} 历史数组。
 */
function sanitizeHistory(input) {
  const out = [];
  for (const raw of Array.isArray(input) ? input : []) {
    if (raw === null || typeof raw !== 'object') continue;
    const kind = typeof raw.kind === 'string' && raw.kind !== '' ? raw.kind.slice(0, 40) : 'note';
    out.push({
      at: number(raw.at, 0),
      kind,
      from: text(raw.from, 40),
      to: text(raw.to, 40),
      summary: text(raw.summary, HISTORY_SUMMARY_MAX),
      by: text(raw.by, 200),
    });
  }
  return out.length <= TASK_LIMITS.MAX_HISTORY ? out : out.slice(-TASK_LIMITS.MAX_HISTORY);
}

/**
 * 归一化来源映射。
 *
 * @param {unknown} input - 任意输入。
 * @returns {{ boardTaskId: string | null, boardRevision: number, goalRev: number }} 来源。
 */
function sanitizeSources(input) {
  const source = input !== null && typeof input === 'object' ? input : {};
  const boardTaskId = typeof source.boardTaskId === 'string' && /^task-\d+$/u.test(source.boardTaskId)
    ? source.boardTaskId
    : null;
  return {
    boardTaskId,
    boardRevision: Math.max(0, Math.trunc(number(source.boardRevision, 0))),
    goalRev: Math.max(0, Math.trunc(number(source.goalRev, 0))),
  };
}

/**
 * 归一化依赖列表（只保留 `t-N` 形状、去重、有界；环与存在性由 `applyDependencies` 校验）。
 *
 * @param {unknown} input - 任意输入。
 * @returns {string[]} 依赖 id 数组。
 */
function sanitizeDeps(input) {
  const out = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const id = text(raw, 40);
    if (!/^t-\d+$/u.test(id) || out.includes(id)) continue;
    out.push(id);
    if (out.length >= TASK_LIMITS.MAX_DEPS) break;
  }
  return out;
}

/**
 * 归一化阻塞记录。
 *
 * @param {unknown} input - 任意输入。
 * @param {number} at - 兜底时间。
 * @returns {{ code: string, message: string, since: number } | null} 阻塞记录。
 */
function sanitizeBlocker(input, at = 0) {
  if (input === null || input === undefined || typeof input !== 'object') return null;
  const code = text(input.code, BLOCKER_CODE_MAX);
  const message = text(input.message, BLOCKER_MESSAGE_MAX);
  if (code === '' && message === '') return null;
  return { code: code === '' ? 'blocked' : code, message, since: number(input.since, at) };
}

// ------------------------------------------------------------ 创建 / 清洗 ---

/**
 * 创建一个新任务记录（不校验会话与上限，由账本服务负责）。
 *
 * @param {object} input - 创建参数。
 * @param {string} input.id - 任务 id（`t-N`，账本分配）。
 * @param {string} input.sessionId - 所属会话。
 * @param {string} input.title - 一句话交付物（≤200）。
 * @param {string} [input.objective] - 目标与背景（≤4000）。
 * @param {unknown} [input.acceptance] - 验收判据（`string[]` 或 `{text,state}[]`）。
 * @param {unknown} [input.scope] - 写作用域。
 * @param {unknown} [input.origin] - 用户原话。
 * @param {string} [input.priority] - 优先级。
 * @param {unknown} [input.deps] - 依赖 id。
 * @param {number} input.at - 创建时间（ms）。
 * @returns {object} 任务记录。
 */
export function createTaskRecord({ id, sessionId, title, objective = '', acceptance = [], scope = [], origin, priority, deps, at }) {
  const created = number(at, 0);
  return {
    id: String(id),
    sessionId: String(sessionId),
    title: text(title, TITLE_MAX),
    objective: text(objective, OBJECTIVE_MAX),
    origin: normalizeOrigin(origin, created, String(sessionId)),
    acceptance: normalizeAcceptance(acceptance, { at: created }),
    state: TASK_STATE.QUEUED,
    owner: emptyOwner(),
    assignment: emptyAssignment(),
    deps: sanitizeDeps(deps),
    writeScopes: stringList(scope, TASK_LIMITS.MAX_ACCEPTANCE),
    priority: PRIORITIES.includes(priority) ? priority : 'normal',
    evidence: [],
    nextAction: '',
    blocker: null,
    sources: { boardTaskId: null, boardRevision: 0, goalRev: 0 },
    history: [{ at: created, kind: 'created', from: '', to: TASK_STATE.QUEUED, summary: '', by: '' }],
    legacy: false,
    requires_human_confirm: false,
    createdAt: created,
    updatedAt: created,
    endedAt: null,
    endReason: null,
  };
}

/**
 * 清洗任意输入 → 合法任务记录（非法返回 null）。
 *
 * 判据：`id` / `sessionId` / `title` 必须是非空字符串；其余字段一律补默认值。
 * 非法 `state` 回退 `queued`（不丢任务，只丢状态猜测）。
 *
 * @param {unknown} raw - 任意输入（账本文件里的记录）。
 * @returns {object | null} 合法任务记录或 null。
 */
export function sanitizeTaskRecord(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const id = text(raw.id, 40);
  const sessionId = text(raw.sessionId, 200);
  const title = text(raw.title, TITLE_MAX);
  if (id === '' || sessionId === '' || title === '') return null;
  const createdAt = number(raw.createdAt, 0);
  const updatedAt = number(raw.updatedAt, createdAt);
  const state = Object.values(TASK_STATE).includes(raw.state) ? raw.state : TASK_STATE.QUEUED;
  const endedAt = nullableNumber(raw.endedAt);
  const terminal = TERMINAL_STATES.includes(state);
  return {
    id,
    sessionId,
    title,
    objective: text(raw.objective, OBJECTIVE_MAX),
    origin: normalizeOrigin(raw.origin, createdAt, sessionId),
    acceptance: normalizeAcceptance(raw.acceptance, { at: createdAt }),
    state,
    owner: sanitizeOwner(raw.owner),
    assignment: sanitizeAssignment(raw.assignment),
    deps: sanitizeDeps(raw.deps),
    writeScopes: stringList(raw.writeScopes ?? raw.scope, TASK_LIMITS.MAX_ACCEPTANCE),
    priority: PRIORITIES.includes(raw.priority) ? raw.priority : 'normal',
    evidence: sanitizeEvidence(raw.evidence, createdAt),
    nextAction: text(raw.nextAction, NEXT_ACTION_MAX),
    blocker: sanitizeBlocker(raw.blocker, updatedAt),
    sources: sanitizeSources(raw.sources),
    history: sanitizeHistory(raw.history),
    legacy: raw.legacy === true,
    requires_human_confirm: raw.requires_human_confirm === true,
    createdAt,
    updatedAt,
    endedAt: terminal ? (endedAt ?? updatedAt) : null,
    endReason: terminal ? nullableText(raw.endReason, 200) : null,
  };
}

/**
 * 深拷贝任务（嵌套字段手工复制；产物可直接写历史 / 返回视图）。
 *
 * @param {object} task - 任务记录。
 * @returns {object} 新任务记录。
 */
function cloneTask(task) {
  const source = task !== null && typeof task === 'object' ? task : {};
  return {
    ...source,
    origin: { ...(source.origin ?? { userQuote: '', at: 0, sessionId: '' }) },
    acceptance: (source.acceptance ?? []).map((item) => ({ ...item, evidenceRefs: [...(item.evidenceRefs ?? [])] })),
    owner: { ...(source.owner ?? emptyOwner()) },
    assignment: { ...(source.assignment ?? emptyAssignment()) },
    deps: [...(source.deps ?? [])],
    writeScopes: [...(source.writeScopes ?? [])],
    evidence: (source.evidence ?? []).map((entry) => ({ ...entry })),
    blocker: source.blocker === null || source.blocker === undefined ? null : { ...source.blocker },
    sources: { ...(source.sources ?? { boardTaskId: null, boardRevision: 0, goalRev: 0 }) },
    history: (source.history ?? []).map((entry) => ({ ...entry })),
  };
}

/**
 * 追加一条历史（有界）。
 *
 * @param {object} task - 任务记录（会被修改）。
 * @param {object} entry - 历史条目。
 * @returns {void}
 */
function pushHistory(task, entry) {
  const history = Array.isArray(task.history) ? task.history : [];
  history.push({
    at: number(entry.at, task.updatedAt ?? 0),
    kind: typeof entry.kind === 'string' && entry.kind !== '' ? entry.kind.slice(0, 40) : 'note',
    from: text(entry.from, 40),
    to: text(entry.to, 40),
    summary: text(entry.summary, HISTORY_SUMMARY_MAX),
    by: text(entry.by, 200),
  });
  task.history = history.length <= TASK_LIMITS.MAX_HISTORY ? history : history.slice(-TASK_LIMITS.MAX_HISTORY);
}

// ------------------------------------------------------------ 状态机 ---

/**
 * 状态迁移是否合法。
 *
 * 规则（§3.2）：任意非终态 → 任意非终态；非终态 → done / cancelled；终态不可再改。
 *
 * @param {string} from - 当前状态。
 * @param {string} to - 目标状态。
 * @returns {boolean} 是否合法。
 */
export function isValidTransition(from, to) {
  if (!Object.values(TASK_STATE).includes(from) || !Object.values(TASK_STATE).includes(to)) return false;
  if (TERMINAL_STATES.includes(from)) return false;
  return true;
}

/**
 * 应用一次状态迁移（返回新对象）。
 *
 * @param {object} task - 任务记录。
 * @param {string} state - 目标状态。
 * @param {object} [options] - 选项。
 * @param {string} [options.reason] - 结束原因（终态用）。
 * @param {string} [options.summary] - 摘要（写进历史）。
 * @param {number} options.at - 时间（ms）。
 * @returns {object} 新任务。
 * @throws {Error} 目标状态非法或当前已终态时抛出可执行错误。
 */
export function applyState(task, state, { reason = '', summary = '', at } = {}) {
  const from = task?.state;
  const to = typeof state === 'string' ? state.toLowerCase() : '';
  if (!Object.values(TASK_STATE).includes(to)) {
    throw new Error(
      `未知任务状态：${String(state)}（允许：${Object.values(TASK_STATE).join(' / ')}）。`
        + '六态回报用 progress / waiting / ready / blocked / failed / dropped。',
    );
  }
  if (TERMINAL_STATES.includes(from)) {
    throw new Error(
      `任务 ${task.id} 已结束（state=${from}），不能再改状态。`
        + '要接着做就新建一个任务（并在 objective 里说明它是续做），不要复活已结束的任务。',
    );
  }
  if (!isValidTransition(from, to)) {
    throw new Error(`任务 ${task.id} 不能从 ${from} 变成 ${to}（终态不可回退）。`);
  }
  const next = cloneTask(task);
  next.state = to;
  next.updatedAt = number(at, task.updatedAt ?? 0);
  if (TERMINAL_STATES.includes(to)) {
    next.endedAt = next.updatedAt;
    next.endReason = text(reason, 200) === '' ? to : text(reason, 200);
    next.blocker = null;
  } else {
    next.endedAt = null;
    next.endReason = null;
  }
  pushHistory(next, { at: next.updatedAt, kind: 'state', from, to, summary });
  return next;
}

/**
 * 应用一次结构化回报（六态 → 七态映射）。
 *
 * @param {object} task - 任务记录。
 * @param {object} report - 回报。
 * @param {string} report.status - 六态之一。
 * @param {string} [report.summary] - 发生了什么。
 * @param {string} [report.question] - 需要人回答什么。
 * @param {number} report.at - 时间（ms）。
 * @returns {object} 新任务。
 * @throws {Error} 回报状态非法时抛出可执行错误。
 */
export function applyReport(task, { status, summary = '', question = '', at } = {}) {
  const reportStatus = typeof status === 'string' ? status.toLowerCase() : '';
  if (!Object.hasOwn(REPORT_STATES, reportStatus)) {
    throw new Error(
      `未知的回报状态：${String(status)}（允许：${Object.keys(REPORT_STATES).join(' / ')}）。`
        + '执行者应当在最终答复里写 `STATUS: <六态>` 行，指挥者核对后再回报。',
    );
  }
  const at2 = number(at, task.updatedAt ?? 0);
  const next = cloneTask(task);
  next.assignment = {
    ...next.assignment,
    lastReportAt: at2,
    lastActivityAt: at2,
    report: reportStatus,
    reportSummary: text(summary, REPORT_TEXT_MAX),
    question: text(question, REPORT_TEXT_MAX),
  };
  const from = next.state;
  if (!TERMINAL_STATES.includes(from)) {
    const target = REPORT_STATES[reportStatus];
    next.state = target;
    if (TERMINAL_STATES.includes(target)) {
      next.endedAt = at2;
      next.endReason = reportStatus;
      next.blocker = null;
    }
  }
  next.updatedAt = at2;
  pushHistory(next, { at: at2, kind: 'report', from, to: next.state, summary: text(summary, HISTORY_SUMMARY_MAX) });
  return next;
}

/**
 * 记录一次派发（返回新对象）。
 *
 * `attempts` 自增；`retryOf` 指向上一次的执行者引用（重派时能看出"这是第几次、上次是谁"）。
 * 非终态任务一律进入 `working`；同时把上一轮的 `report` 清空（新一次尝试刚开始）。
 *
 * @param {object} task - 任务记录。
 * @param {object} input - 派发参数。
 * @param {string} [input.channel] - 通道（team / specialist / one-shot）。
 * @param {string} [input.toolName] - 实际调用的工具名。
 * @param {string} [input.ref] - 执行者引用（子会话 id / 小组长名），可后补。
 * @param {number} input.at - 时间（ms）。
 * @returns {object} 新任务。
 */
export function applyAssignment(task, { channel, toolName, ref, at } = {}) {
  const at2 = number(at, task.updatedAt ?? 0);
  const next = cloneTask(task);
  const previous = next.assignment ?? emptyAssignment();
  const hasPrevious = previous.dispatchedAt !== null && previous.dispatchedAt !== undefined;
  next.assignment = {
    dispatchedAt: at2,
    lastReportAt: hasPrevious ? previous.lastReportAt ?? null : null,
    lastActivityAt: at2,
    attempts: Math.max(0, Math.trunc(number(previous.attempts, 0))) + 1,
    retryOf: hasPrevious ? (previous.ref ?? null) : null,
    report: null,
    reportSummary: '',
    question: '',
    channel: nullableText(channel, 60),
    toolName: nullableText(toolName, 120),
    ref: nullableText(ref, 200),
  };
  if (!TERMINAL_STATES.includes(next.state)) next.state = TASK_STATE.WORKING;
  next.updatedAt = at2;
  pushHistory(next, {
    at: at2,
    kind: 'assignment',
    from: previous.ref ?? '',
    to: next.assignment.ref ?? '',
    summary: text([channel, toolName].filter((item) => typeof item === 'string' && item !== '').join('/'), HISTORY_SUMMARY_MAX),
  });
  return next;
}

/**
 * 结算最后一次派发（补写执行者引用与最后活动时间；不改状态）。
 *
 * @param {object} task - 任务记录。
 * @param {number} at - 结算时间（ms）。
 * @param {string} [ref] - 补写的执行者引用（已有 ref 时不覆盖）。
 * @returns {object} 新任务。
 */
export function settleAssignment(task, at, ref) {
  const at2 = number(at, task.updatedAt ?? 0);
  const next = cloneTask(task);
  const assignment = next.assignment ?? emptyAssignment();
  next.assignment = {
    ...assignment,
    lastActivityAt: at2,
    ref: assignment.ref ?? nullableText(ref, 200),
  };
  next.updatedAt = at2;
  return next;
}

/**
 * 应用验收判据结果（`[{ id, state }]`）。
 *
 * @param {object} task - 任务记录。
 * @param {unknown} results - `[{ id, state }]`（state ∈ pending / pass / fail）。
 * @param {number} at - 时间（ms）。
 * @returns {object} 新任务。
 * @throws {Error} 判据 id 不存在或状态非法时抛出可执行错误。
 */
export function applyAcceptanceResults(task, results, at) {
  const rows = Array.isArray(results) ? results : [];
  const next = cloneTask(task);
  const validIds = next.acceptance.map((item) => item.id);
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    const id = text(row.id, 40);
    const state = typeof row.state === 'string' ? row.state.toLowerCase() : '';
    if (!['pending', 'pass', 'fail'].includes(state)) {
      throw new Error(
        `验收判据 ${id === '' ? '(空)' : id} 的状态非法：${String(row.state)}（允许：pending / pass / fail）。`,
      );
    }
    const index = next.acceptance.findIndex((item) => item.id === id);
    if (index === -1) {
      throw new Error(
        `找不到验收判据 ${id === '' ? '(空)' : id}；这张任务的判据是：${validIds.join('、') || '(无)'}。`
          + '先用 commander_tickets 看当前任务的 acceptance，再传正确的 id（ac-1、ac-2…）。',
      );
    }
    next.acceptance[index] = { ...next.acceptance[index], state };
  }
  next.updatedAt = number(at, task.updatedAt ?? 0);
  pushHistory(next, { at: next.updatedAt, kind: 'note', summary: text(`验收判据更新 ${rows.length} 条`, HISTORY_SUMMARY_MAX) });
  return next;
}

/**
 * 追加证据（按 kind+ref 去重、有界）。
 *
 * @param {object} task - 任务记录。
 * @param {unknown} entries - 证据条目（`[{kind, ref, summary?}]`）。
 * @param {number} at - 时间（ms）。
 * @returns {object} 新任务。
 */
export function addEvidence(task, entries, at) {
  const at2 = number(at, task.updatedAt ?? 0);
  const next = cloneTask(task);
  const existing = new Set((next.evidence ?? []).map((entry) => `${entry.kind}${DEDUPE_SEP}${entry.ref === '' ? `summary:${entry.summary}` : entry.ref}`));
  let added = 0;
  for (const raw of Array.isArray(entries) ? entries : []) {
    if (raw === null || typeof raw !== 'object') continue;
    if (!EVIDENCE_KINDS.includes(raw.kind)) continue;
    const ref = text(raw.ref, 500);
    const summary = text(raw.summary, EVIDENCE_SUMMARY_MAX);
    const key = `${raw.kind}${DEDUPE_SEP}${ref === '' ? `summary:${summary}` : ref}`;
    if (existing.has(key)) continue;
    existing.add(key);
    next.evidence.push({ kind: raw.kind, ref, summary, at: at2 });
    added += 1;
  }
  if (next.evidence.length > TASK_LIMITS.MAX_EVIDENCE) next.evidence = next.evidence.slice(-TASK_LIMITS.MAX_EVIDENCE);
  next.updatedAt = at2;
  if (added > 0) pushHistory(next, { at: at2, kind: 'evidence', summary: text(`新增证据 ${added} 条`, HISTORY_SUMMARY_MAX) });
  return next;
}

/**
 * 设置下一步动作（≤500 字符）。
 *
 * @param {object} task - 任务记录。
 * @param {string} value - 一句话下一步。
 * @returns {object} 新任务。
 */
export function setNextAction(task, value) {
  const next = cloneTask(task);
  next.nextAction = text(value, NEXT_ACTION_MAX);
  return next;
}

/**
 * 设置 owner（`alive` 由成员快照补；null = 未知）。
 *
 * @param {object} task - 任务记录。
 * @param {unknown} owner - `{ sessionId, name, alive }`。
 * @returns {object} 新任务。
 */
export function setOwner(task, owner) {
  const next = cloneTask(task);
  next.owner = sanitizeOwner(owner, next.owner);
  return next;
}

/**
 * 绑定共享任务板投影。
 *
 * @param {object} task - 任务记录。
 * @param {object} input - 投影信息。
 * @param {string} input.boardTaskId - `task-N`（非法值写成 null）。
 * @param {number} [input.boardRevision] - 板上 revision。
 * @returns {object} 新任务。
 */
export function attachBoardSource(task, { boardTaskId, boardRevision } = {}) {
  const next = cloneTask(task);
  next.sources = {
    ...next.sources,
    boardTaskId: typeof boardTaskId === 'string' && /^task-\d+$/u.test(boardTaskId) ? boardTaskId : null,
    boardRevision: Math.max(0, Math.trunc(number(boardRevision, 0))),
  };
  return next;
}

/**
 * 标记「用户确认继续」（legacy 任务的解锁条件）。
 *
 * @param {object} task - 任务记录。
 * @param {number} at - 时间（ms）。
 * @returns {object} 新任务。
 */
export function markConfirmed(task, at) {
  const next = cloneTask(task);
  next.requires_human_confirm = false;
  next.updatedAt = number(at, task.updatedAt ?? 0);
  pushHistory(next, { at: next.updatedAt, kind: 'note', summary: '用户确认继续', by: 'user' });
  return next;
}

/**
 * 设置阻塞记录。
 *
 * @param {object} task - 任务记录。
 * @param {unknown} blocker - `{ code, message, since? }`。
 * @param {number} at - 时间（ms）。
 * @returns {object} 新任务。
 */
export function setBlocker(task, blocker, at) {
  const next = cloneTask(task);
  const at2 = number(at, task.updatedAt ?? 0);
  const previous = next.blocker;
  const parsed = sanitizeBlocker(blocker, at2);
  // 同一个阻塞码延续时保留原始 since（`orphan-attention` 要按"跨了几轮没变"判）。
  if (parsed !== null && previous !== null && previous.code === parsed.code && parsed.since === at2) {
    parsed.since = previous.since;
  }
  next.blocker = parsed;
  next.updatedAt = at2;
  return next;
}

/**
 * 清除阻塞记录。
 *
 * @param {object} task - 任务记录。
 * @returns {object} 新任务。
 */
export function clearBlocker(task) {
  const next = cloneTask(task);
  next.blocker = null;
  return next;
}

/**
 * 校验并应用依赖列表（存在性 / 去重 / 环 / 自依赖）。
 *
 * @param {object} task - 任务记录。
 * @param {unknown} deps - 依赖 id 数组。
 * @param {object[]} allTasks - 全部任务（用于存在性与环检测）。
 * @returns {object} 新任务。
 * @throws {Error} 依赖不存在 / 自依赖 / 成环时抛出可执行错误。
 */
export function applyDependencies(task, deps, allTasks) {
  const rows = Array.isArray(allTasks) ? allTasks : [];
  const next = sanitizeDeps(deps);
  if (next.length > TASK_LIMITS.MAX_DEPS) {
    throw new Error(`依赖过多（${next.length} > ${TASK_LIMITS.MAX_DEPS}）：把任务拆细，或只保留真正的阻塞依赖。`);
  }
  if (next.includes(task.id)) {
    throw new Error(`任务 ${task.id} 不能依赖自己。`);
  }
  for (const id of next) {
    if (!rows.some((row) => row?.id === id)) {
      throw new Error(
        `依赖 ${id} 不存在：先用 commander_tickets 看现有任务 id，或先建那个任务再挂依赖。`,
      );
    }
  }
  // 环检测：从每个依赖出发沿 deps 走。两类环都要拦：
  // ① 走回本任务（新依赖把本任务接进了环）；② 依赖子图内部本来就有环（等不到头的依赖）。
  const byId = new Map(rows.map((row) => [row.id, row]));
  const visit = (id, stack) => {
    if (id === task.id) return true;
    const row = byId.get(id);
    if (row === undefined) return false;
    if (stack.has(id)) return true;
    stack.add(id);
    for (const child of Array.isArray(row.deps) ? row.deps : []) {
      if (visit(child, stack)) return true;
    }
    stack.delete(id);
    return false;
  };
  for (const id of next) {
    if (visit(id, new Set())) {
      throw new Error(`依赖成环：${task.id} → ${id} → … → ${task.id}。先把依赖关系理成有向无环图。`);
    }
  }
  const cloned = cloneTask(task);
  cloned.deps = next;
  return cloned;
}

// ------------------------------------------------------------ 查询 ---

/**
 * 按 id 找任务。
 *
 * @param {object[]} tasks - 任务列表。
 * @param {string} id - 任务 id。
 * @returns {object | null} 任务或 null。
 */
export function findTask(tasks, id) {
  const target = typeof id === 'string' ? id.trim() : '';
  if (target === '') return null;
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (task?.id === target) return task;
  }
  return null;
}

/**
 * 某会话的任务列表（按 createdAt 升序，同刻按 id 数字）。
 *
 * @param {object[]} tasks - 任务列表。
 * @param {string} sessionId - 会话 id。
 * @param {object} [options] - 选项。
 * @param {boolean} [options.includeEnded] - 是否包含终态。
 * @returns {object[]} 任务数组。
 */
export function tasksOfSession(tasks, sessionId, { includeEnded = false } = {}) {
  const session = String(sessionId ?? '');
  if (session === '') return [];
  return (Array.isArray(tasks) ? tasks : [])
    .filter((task) => task?.sessionId === session && (includeEnded || !isTerminalTask(task)))
    .sort((a, b) => {
      const delta = number(a.createdAt, 0) - number(b.createdAt, 0);
      if (delta !== 0) return delta;
      return number(String(a.id).replace(/^t-/u, ''), 0) - number(String(b.id).replace(/^t-/u, ''), 0);
    });
}

/**
 * 某会话的活跃任务数（未结束）。
 *
 * @param {object[]} tasks - 任务列表。
 * @param {string} sessionId - 会话 id。
 * @returns {number} 活跃任务数。
 */
export function activeTaskCount(tasks, sessionId) {
  return tasksOfSession(tasks, sessionId).length;
}

/**
 * 裁剪任务列表：保留全部未结束 + 已结束里 14 天内的，且总数 ≤ maxTasks。
 *
 * @param {object[]} tasks - 任务列表。
 * @param {object} options - 选项。
 * @param {number} options.maxTasks - 总数上限。
 * @param {number} options.now - 当前时间（ms）。
 * @returns {object[]} 裁剪后的任务数组（不修改入参）。
 */
export function pruneTasks(tasks, { maxTasks, now } = {}) {
  const rows = Array.isArray(tasks) ? tasks : [];
  const limit = Number.isSafeInteger(maxTasks) && maxTasks >= 1 ? maxTasks : TASK_LIMITS.MAX_TASKS;
  const current = Number.isFinite(now) ? now : 0;
  const open = rows.filter((task) => !isTerminalTask(task));
  const ended = rows
    .filter(isTerminalTask)
    .sort((a, b) => number(b.endedAt ?? b.updatedAt, 0) - number(a.endedAt ?? a.updatedAt, 0));
  const fresh = ended.filter((task) => current - number(task.endedAt ?? task.updatedAt, 0) <= TASK_LIMITS.DONE_RETENTION_MS);
  const budget = Math.max(0, limit - open.length);
  const keepEnded = new Set(fresh.slice(0, budget).map((task) => task.id));
  const kept = rows.filter((task) => !isTerminalTask(task) || keepEnded.has(task.id));
  return kept;
}

/**
 * 未完成的依赖（deps 里 state !== 'done' 的）。
 *
 * @param {object} task - 任务记录。
 * @param {object[]} tasks - 全部任务。
 * @returns {{ id: string, state: string }[]} 未完成依赖（不存在的记 `missing`）。
 */
export function unmetDependencies(task, tasks) {
  const rows = Array.isArray(tasks) ? tasks : [];
  const out = [];
  for (const id of Array.isArray(task?.deps) ? task.deps : []) {
    const dependency = rows.find((row) => row?.id === id);
    if (dependency === undefined) {
      out.push({ id, state: 'missing' });
      continue;
    }
    if (dependency.state !== TASK_STATE.DONE) out.push({ id, state: dependency.state });
  }
  return out;
}

/**
 * 未通过的验收判据。
 *
 * @param {object} task - 任务记录。
 * @returns {object[]} `state !== 'pass'` 的判据。
 */
export function missingAcceptance(task) {
  const acceptance = Array.isArray(task?.acceptance) ? task.acceptance : [];
  return acceptance.filter((item) => item.state !== 'pass');
}

/**
 * 是否有可回查证据。
 *
 * @param {object} task - 任务记录。
 * @returns {boolean} 是否至少一条可回查证据。
 */
export function hasVerifiableEvidence(task) {
  const evidence = Array.isArray(task?.evidence) ? task.evidence : [];
  return evidence.some(isVerifiableEvidence);
}

// ------------------------------------------------------------ 视图 ---

/**
 * 任务视图（JSON-lossless：禁止 undefined，长字段截断）。
 *
 * @param {object} task - 任务记录。
 * @returns {object} 视图。
 */
export function taskView(task) {
  const source = task !== null && typeof task === 'object' ? task : {};
  const acceptance = Array.isArray(source.acceptance) ? source.acceptance : [];
  const evidence = Array.isArray(source.evidence) ? source.evidence : [];
  const assignment = source.assignment ?? emptyAssignment();
  const owner = source.owner ?? emptyOwner();
  const origin = source.origin ?? { userQuote: '', at: 0, sessionId: '' };
  const sources = source.sources ?? { boardTaskId: null, boardRevision: 0, goalRev: 0 };
  const blocker = source.blocker ?? null;
  return {
    id: text(source.id, 40),
    session_id: text(source.sessionId, 200),
    title: text(source.title, VIEW_TEXT_MAX),
    objective: text(source.objective, VIEW_TEXT_MAX),
    origin: {
      user_quote: text(origin.userQuote, VIEW_TEXT_MAX),
      at: number(origin.at, 0),
      session_id: text(origin.sessionId, 200),
    },
    acceptance: acceptance.map((item) => ({
      id: text(item.id, 40),
      text: text(item.text, VIEW_TEXT_MAX),
      state: typeof item.state === 'string' ? item.state : 'pending',
    })),
    state: typeof source.state === 'string' ? source.state : TASK_STATE.QUEUED,
    owner: {
      session_id: owner.sessionId ?? null,
      name: owner.name ?? null,
      alive: typeof owner.alive === 'boolean' ? owner.alive : null,
    },
    assignment: {
      dispatched_at: assignment.dispatchedAt ?? null,
      last_report_at: assignment.lastReportAt ?? null,
      last_activity_at: assignment.lastActivityAt ?? null,
      attempts: Math.max(0, Math.trunc(number(assignment.attempts, 0))),
      retry_of: assignment.retryOf ?? null,
      report: assignment.report ?? null,
      report_summary: text(assignment.reportSummary, VIEW_TEXT_MAX),
      question: text(assignment.question, VIEW_TEXT_MAX),
      channel: assignment.channel ?? null,
      tool_name: assignment.toolName ?? null,
      ref: assignment.ref ?? null,
    },
    deps: (Array.isArray(source.deps) ? source.deps : []).map((id) => text(id, 40)).filter((id) => id !== ''),
    write_scopes: (Array.isArray(source.writeScopes) ? source.writeScopes : []).map((scope) => text(scope, VIEW_TEXT_MAX)),
    priority: PRIORITIES.includes(source.priority) ? source.priority : 'normal',
    evidence: evidence.map((entry) => ({
      kind: text(entry.kind, 40),
      ref: text(entry.ref, 500),
      summary: text(entry.summary, EVIDENCE_SUMMARY_MAX),
      at: number(entry.at, 0),
    })),
    next_action: text(source.nextAction, NEXT_ACTION_MAX),
    blocker: blocker === null
      ? null
      : {
        code: text(blocker.code, BLOCKER_CODE_MAX),
        message: text(blocker.message, BLOCKER_MESSAGE_MAX),
        since: number(blocker.since, 0),
      },
    sources: {
      board_task_id: sources.boardTaskId ?? null,
      board_revision: Math.max(0, Math.trunc(number(sources.boardRevision, 0))),
      goal_rev: Math.max(0, Math.trunc(number(sources.goalRev, 0))),
    },
    history: (Array.isArray(source.history) ? source.history : []).map((entry) => ({
      at: number(entry.at, 0),
      kind: text(entry.kind, 40),
      from: text(entry.from, 40),
      to: text(entry.to, 40),
      summary: text(entry.summary, HISTORY_SUMMARY_MAX),
      by: text(entry.by, 200),
    })),
    legacy: source.legacy === true,
    requires_human_confirm: source.requires_human_confirm === true,
    created_at: number(source.createdAt, 0),
    updated_at: number(source.updatedAt, 0),
    ended_at: nullableNumber(source.endedAt),
    end_reason: nullableText(source.endReason, 200),
  };
}

/**
 * 批量转视图。
 *
 * @param {object[]} tasks - 任务列表。
 * @returns {object[]} 视图数组。
 */
export function taskViews(tasks) {
  return (Array.isArray(tasks) ? tasks : []).filter((task) => task !== null && typeof task === 'object').map(taskView);
}

/**
 * 登记册汇总。
 *
 * @param {object[]} tasks - 任务列表。
 * @returns {{ total: number, open: number, counts: object, legacy: number }} 汇总。
 */
export function taskSummary(tasks) {
  const rows = Array.isArray(tasks) ? tasks.filter((task) => task !== null && typeof task === 'object') : [];
  const counts = {};
  for (const task of rows) {
    const state = typeof task.state === 'string' ? task.state : TASK_STATE.QUEUED;
    counts[state] = (counts[state] ?? 0) + 1;
  }
  return {
    total: rows.length,
    open: rows.filter(isOpenTask).length,
    counts,
    legacy: rows.filter((task) => task.legacy === true).length,
  };
}

/**
 * 把写作用域清洗成路径段数组。
 *
 * 去掉空段、`.`、`..` 与绝对路径前缀；统一分隔符为 `/`。返回段数组（空数组表示无效作用域）。
 *
 * @param {string} scope - 一条写作用域（文件或目录路径）。
 * @returns {string[]} 路径段。
 */
export function scopeSegments(scope) {
  if (typeof scope !== 'string') return [];
  const normalized = scope.trim().replace(/\\/gu, '/').replace(/^[A-Za-z]:/u, '').replace(/^\/+/u, '');
  if (normalized === '') return [];
  const segments = [];
  for (const raw of normalized.split('/')) {
    const part = raw.trim();
    if (part === '' || part === '.' || part === '..') continue;
    segments.push(part);
  }
  return segments;
}

/**
 * 两张任务的写作用域是否落在**同一个工作区域**（用于「同区域并行会互相覆盖」的确定性门禁）。
 *
 * 判据（简单、可解释、不依赖文件系统）：
 * - 两条 scope 的公共目录前缀达到 `areaDepth` 段（默认 2 段，如 `应用/runs`）→ 同区域；
 * - 一条是另一条的祖先目录（`a/b/` 与 `a/b/c.py`）→ 也算同区域；
 * - 公共前缀只有 1 段（如 `应用`）→ 太宽，不算（否则每个任务都同区域，门禁变成噪音）。
 *
 * @param {string[]} leftScopes - 左边任务的写作用域。
 * @param {string[]} rightScopes - 右边任务的写作用域。
 * @param {{ areaDepth?: number }} [options] - 公共前缀至少几段才算同区域。
 * @returns {string} 共同区域（形如 `a/b`）；不同区域返回 `''`。
 */
export function sharedWriteArea(leftScopes, rightScopes, { areaDepth = 2 } = {}) {
  try {
    const depth = Number.isFinite(areaDepth) && areaDepth >= 1 ? Math.floor(areaDepth) : 2;
    const left = (Array.isArray(leftScopes) ? leftScopes : []).map(scopeSegments).filter((rows) => rows.length > 0);
    const right = (Array.isArray(rightScopes) ? rightScopes : []).map(scopeSegments).filter((rows) => rows.length > 0);
    let best = '';
    for (const a of left) {
      for (const b of right) {
        const limit = Math.min(a.length, b.length);
        let shared = 0;
        while (shared < limit && a[shared] === b[shared]) shared += 1;
        if (shared === 0) continue;
        const equal = shared === limit;
        if (!equal && shared < depth) continue;
        if (shared < depth) continue;
        const area = a.slice(0, shared).join('/');
        if (area.length > best.length) best = area;
      }
    }
    return best;
  } catch {
    return '';
  }
}
