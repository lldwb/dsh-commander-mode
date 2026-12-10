/**
 * 「工作流编排」的**共享契约**（阶段 1，唯一事实源）。
 *
 * ## 这一层负责什么
 *
 * 只放**不依赖 IO、不依赖时间、不依赖 Cordis** 的东西：
 *
 * 1. 与磁盘 / 模型 / 看板三方共享的**名词**（节点状态、运行状态、模式、回报状态）；
 * 2. 各处共用的**上限**（`LIMITS`）——避免同一个数字在多处手抄（工作区约定 §14.1）；
 * 3. **清洗与视图**：把外部/磁盘上的原始 JSON 归一成合法记录（`sanitizeRun` /
 *    `sanitizeNode` / `sanitizeReport`），以及交给工具/看板的 JSON-lossless 视图
 *    （`nodeView` / `runView`）。
 *
 * ## 三条硬约束
 *
 * 1. **JSON-lossless**：视图与落盘记录里**禁止 undefined**（空值一律 `null`），禁止函数与环。
 *    工具返回值要过 dsh-tools 的 `snapshotJsonValue` 校验，一个 undefined 就会整次调用失败。
 * 2. **纯函数**：不读文件、不取时间。时间一律由调用方传入（`at` / `now`）。
 * 3. **不修改入参**：所有 `sanitize*` / `*View` 返回新对象。
 *
 * ## 为什么状态里没有 `blocked`
 *
 * 「被依赖阻塞」是**派生事实**（依赖没完成），不是节点自己的状态。把它落盘会产生第二份
 * 真相：依赖一完成就要回头改节点状态，任何一次漏改都会让看板显示"卡住"而实际可跑。
 * 所以它由 `lib/workflow-graph.js` 的 `blockedNodes()` 现算，节点状态只保留
 * 「它自己经历了什么」。
 *
 * @module dsh-commander-mode/lib/workflow-contract
 */

// ------------------------------------------------------------ 路径 / 文件 ---

/** 工作区内的记录目录名（相对工作区根）。 */
export const WORKFLOW_DIR = '.commander';

/** 当前记录 schema 版本（升级时负责迁移的是 store 层）。 */
export const WORKFLOW_SCHEMA_VERSION = 1;

/** 当前运行的主记录文件名。 */
export const RUN_FILE = 'run.json';

/** 历史运行目录名（每次归档一份 `<runId>.json`）。 */
export const RUNS_DIR = 'runs';

/** 节点目录名。 */
export const NODES_DIR = 'nodes';

/** 节点任务书文件名（派发时交给执行会话的冻结正文）。 */
export const BRIEF_FILE = 'brief.md';

/** 节点交票文件名（**完成判据**：这个文件存在且合法才算做完）。 */
export const REPORT_FILE = 'report.json';

/** ��进程写锁文件名。 */
export const LOCK_FILE = 'run.lock';

// ------------------------------------------------------------ 状态枚举 ---

/**
 * 节点状态（**只有它自己经历过的事**；"被依赖阻塞"是派生事实，不在这里）。
 *
 * ```
 * todo ──dispatch──> running ──report(completed)──> done
 *   ^                  │
 *   │                  ├──report(failed)────────> failed ──retry──> todo
 *   │                  ├──report(blocked)───────> needs_attention
 *   │                  ├──turn/end 但无交票─────> needs_attention
 *   │                  └──reconcile 会话没了────> interrupted ──retry──> todo
 *   └──retry───────────┘
 * 任意未结束状态 ──cancel──> cancelled
 * ```
 */
export const NODE_STATE = Object.freeze({
  /** 待派发（或已重试回队）。 */
  TODO: 'todo',
  /** 已派发，执行会话在跑。 */
  RUNNING: 'running',
  /** 回合结束了但没有合法交票，或交票说 blocked：需要人或编排器介入。 */
  NEEDS_ATTENTION: 'needs_attention',
  /** 交票说 failed。 */
  FAILED: 'failed',
  /** 重启对账发现执行会话已不存在（进程没了 / 会话被删）。 */
  INTERRUPTED: 'interrupted',
  /** 交票说 completed，且票据合法。 */
  DONE: 'done',
  /** 人工取消 / 跳过。 */
  CANCELLED: 'cancelled',
});

/** 节点终态（不可再迁移）。 */
export const TERMINAL_NODE_STATES = Object.freeze([NODE_STATE.DONE, NODE_STATE.CANCELLED]);

/** 节点未结束状态。 */
export const OPEN_NODE_STATES = Object.freeze([
  NODE_STATE.TODO,
  NODE_STATE.RUNNING,
  NODE_STATE.NEEDS_ATTENTION,
  NODE_STATE.FAILED,
  NODE_STATE.INTERRUPTED,
]);

/**
 * 允许的状态迁移（`applyTransition` 只认这张表）。
 *
 * `done` / `cancelled` 是终态：想重跑一个已完成的节点，要新建节点（或先 `reopen`，
 * 但那会丢掉"它曾经完成过"这个事实——本轮不提供 reopen）。
 */
export const NODE_TRANSITIONS = Object.freeze({
  [NODE_STATE.TODO]: Object.freeze([NODE_STATE.RUNNING, NODE_STATE.CANCELLED]),
  [NODE_STATE.RUNNING]: Object.freeze([
    NODE_STATE.DONE,
    NODE_STATE.FAILED,
    NODE_STATE.NEEDS_ATTENTION,
    NODE_STATE.INTERRUPTED,
    NODE_STATE.CANCELLED,
  ]),
  [NODE_STATE.NEEDS_ATTENTION]: Object.freeze([NODE_STATE.TODO, NODE_STATE.CANCELLED]),
  [NODE_STATE.FAILED]: Object.freeze([NODE_STATE.TODO, NODE_STATE.CANCELLED]),
  [NODE_STATE.INTERRUPTED]: Object.freeze([NODE_STATE.TODO, NODE_STATE.CANCELLED]),
  [NODE_STATE.DONE]: Object.freeze([]),
  [NODE_STATE.CANCELLED]: Object.freeze([]),
});

/** 运行状态（派生态，`run.summary` 里现算；这里只给看板/工具文案用）。 */
export const RUN_STATUS = Object.freeze({
  /** 没有运行记录。 */
  IDLE: 'idle',
  /** 有待派发或正在跑的节点。 */
  RUNNING: 'running',
  /** 用户暂停（不再自动派发，已派发的不动）。 */
  PAUSED: 'paused',
  /** 全部节点终态且至少一个 done。 */
  DONE: 'done',
  /** 全部节点终态且没有 done（全取消）。 */
  CANCELLED: 'cancelled',
  /** 没有 running、没有可派发、但还有未结束节点 = 依赖断链/等人工。 */
  BLOCKED: 'blocked',
});

/** 运行模式（决定"跑完一个节点后要不要自动继续"）。 */
export const RUN_MODE = Object.freeze({
  /** 每次推进都要人/模型显式调 `advance`。 */
  MANUAL: 'manual',
  /** 自动推进到"全部终态"，但节点交票为 needs_attention 时停下等人。 */
  CHECKPOINT: 'checkpoint',
  /** 全自动推进（needs_attention 也继续推进其它可跑节点）。 */
  AUTO: 'auto',
});

/** 交票状态（执行会话写进 `report.json` 的 `status`）。 */
export const REPORT_STATUS = Object.freeze({
  COMPLETED: 'completed',
  FAILED: 'failed',
  BLOCKED: 'blocked',
});

/** 交票状态 → 节点状态（**唯一映射表**）。 */
export const REPORT_NODE_STATE = Object.freeze({
  [REPORT_STATUS.COMPLETED]: NODE_STATE.DONE,
  [REPORT_STATUS.FAILED]: NODE_STATE.FAILED,
  [REPORT_STATUS.BLOCKED]: NODE_STATE.NEEDS_ATTENTION,
});

/** 编排器的一条指令（`nextAction` 的返回值，`action` 只在这几个里）。 */
export const PLAN_ACTION = Object.freeze({
  /** 还没有运行记录：空闲，不是"阻塞"。 */
  IDLE: 'idle',
  /** 派发 `nodeIds`（已按并发上限截断）。 */
  DISPATCH: 'dispatch',
  /** 有节点在跑：等事件，不派发。 */
  WAIT: 'wait',
  /** 没有 running、没有可派发、仍有未结束节点：依赖断链或等人。 */
  BLOCKED: 'blocked',
  /** 全部节点终态。 */
  FINISH: 'finish',
  /** 用户暂停：不派发。 */
  PAUSED: 'paused',
});

/** `commander_workflow` 的动词白名单（工具层 `enum` 与实现共用一份）。 */
export const WORKFLOW_VERBS = Object.freeze([
  'plan',
  'start',
  'advance',
  'pause',
  'resume',
  'cancel',
  'status',
  'node',
  'attach',
]);

// ------------------------------------------------------------ 上限 ---

/**
 * 全部上限集中在这里（单一来源）。
 *
 * 这些数字会被工具 schema 描述、引擎校验、看板展示同时引用；写死多处必然漂移。
 */
export const LIMITS = Object.freeze({
  /** 一个运行最多多少节点（建太多意味着拆分粒度不对或看板失去可读性）。 */
  MAX_NODES: 200,
  /** 单节点最多多少条依赖。 */
  MAX_DEPS: 20,
  /** 标题上限。 */
  MAX_TITLE: 200,
  /** objective 上限。 */
  MAX_OBJECTIVE: 4000,
  /** 验收判据条数上限。 */
  MAX_ACCEPTANCE: 20,
  /** 单条验收判据字符上限。 */
  MAX_ACCEPTANCE_ITEM: 500,
  /** 写作用域条目上限。 */
  MAX_SCOPE: 20,
  /** 单条写作用域字符上限。 */
  MAX_SCOPE_ITEM: 300,
  /** 单节点历史条目上限。 */
  MAX_HISTORY: 30,
  /** 并发上限（`policies.parallel` 的夹取上界）。 */
  MAX_PARALLEL: 16,
  /** 并发默认值。 */
  DEFAULT_PARALLEL: 3,
  /** 交票摘要上限。 */
  MAX_SUMMARY: 4000,
  /** 交票 outputs 的键数上限。 */
  MAX_OUTPUT_KEYS: 40,
  /** 历史运行保留份数。 */
  MAX_ARCHIVED_RUNS: 20,
  /** 写锁超过多久算陈旧（可被抢占）。 */
  LOCK_STALE_MS: 60_000,
  /** 取锁的默认等待上限。 */
  LOCK_TIMEOUT_MS: 10_000,
  /** 任务书正文上限（字符）。 */
  MAX_BRIEF: 100_000,
});

/** 节点 id 的合法形状：可安全用作目录名。 */
const NODE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/u;

// ------------------------------------------------------------ 小工具 ---

/**
 * 夹取一个整数到 [min, max]。
 *
 * @param {unknown} value - 原始值。
 * @param {number} fallback - 不是有限数时的回退值。
 * @param {number} min - 下界（含）。
 * @param {number} max - 上界（含）。
 * @returns {number} 合法整数。
 */
export function clampInt(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  const rounded = Math.trunc(number);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

/**
 * 截断字符串到指定长度（非字符串返回 `''`）。
 *
 * @param {unknown} value - 原始值。
 * @param {number} max - 上限。
 * @returns {string} 截断后的字符串。
 */
export function clipText(value, max) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/**
 * 归一成字符串数组（去空、去重、逐项截断、限制条数）。
 *
 * @param {unknown} value - 原始值（数组或单字符串）。
 * @param {object} options - 选项。
 * @param {number} options.maxItems - 条数上限。
 * @param {number} options.maxItemLength - 单项字符上限。
 * @returns {string[]} 归一后的数组。
 */
export function toStringList(value, { maxItems, maxItemLength }) {
  const rows = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const out = [];
  for (const row of rows) {
    const text = clipText(row, maxItemLength);
    if (text === '') continue;
    if (out.includes(text)) continue;
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * 判断节点 id 是否合法（可用作目录名）。
 *
 * @param {unknown} value - 待判定值。
 * @returns {boolean} 是否合法。
 */
export function isNodeId(value) {
  return typeof value === 'string' && NODE_ID_PATTERN.test(value);
}

/**
 * 断言节点 id 合法，否则抛出可执行错误。
 *
 * @param {unknown} value - 待断言值。
 * @returns {string} 合法 id。
 * @throws {Error} 非法时抛出（消息说明合法形状）。
 */
export function requireNodeId(value) {
  if (!isNodeId(value)) {
    throw new Error(
      `节点 id 不合法：${JSON.stringify(value)}。`
        + '要求 1–48 个字符，以字母或数字开头，只含字母、数字、"."、"_"、"-"（它会成为目录名）。',
    );
  }
  return value;
}

/** 是否终态节点。 */
export function isTerminalNode(node) {
  return TERMINAL_NODE_STATES.includes(node?.state);
}

/** 是否未结束节点。 */
export function isOpenNode(node) {
  return OPEN_NODE_STATES.includes(node?.state);
}

/**
 * 深拷贝节点（只复制契约内的字段）。
 *
 * @param {object} node - 节点记录。
 * @returns {object} 新节点。
 */
export function cloneNode(node) {
  return {
    id: node.id,
    title: node.title,
    objective: node.objective,
    acceptance: [...node.acceptance],
    scope: [...node.scope],
    deps: [...node.deps],
    state: node.state,
    sessionId: node.sessionId ?? null,
    attempts: node.attempts,
    dispatchedAt: node.dispatchedAt ?? null,
    endedAt: node.endedAt ?? null,
    report: node.report === null || node.report === undefined ? null : { ...node.report, outputs: { ...node.report.outputs } },
    history: node.history.map((entry) => ({ ...entry })),
  };
}

// ------------------------------------------------------------ 清洗 ---

/**
 * 清洗一条历史记录。
 *
 * @param {unknown} raw - 原始值。
 * @returns {object | null} 合法记录或 null。
 */
function sanitizeHistoryEntry(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  const from = typeof raw.from === 'string' ? raw.from : '';
  const to = typeof raw.to === 'string' ? raw.to : '';
  if (from === '' || to === '') return null;
  const at = Number.isFinite(raw.at) ? Math.trunc(raw.at) : 0;
  return { from, to, reason: clipText(raw.reason, 200), at };
}

/**
 * 清洗交票记录。
 *
 * **合法交票**要求 `status` 在 `REPORT_STATUS` 里、`summary` 非空 —— 否则视为"没有交票"，
 * 返回 null（引擎据此判 `needs_attention`，而不是把一张空票当成完成）。
 *
 * @param {unknown} raw - 原始值（`report.json` 解析结果）。
 * @returns {object | null} 合法交票或 null。
 */
export function sanitizeReport(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  const status = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : '';
  if (!Object.values(REPORT_STATUS).includes(status)) return null;
  const summary = clipText(raw.summary, LIMITS.MAX_SUMMARY);
  if (summary === '') return null;
  const outputs = {};
  const source = raw.outputs !== null && typeof raw.outputs === 'object' && !Array.isArray(raw.outputs) ? raw.outputs : {};
  let keys = 0;
  for (const [key, value] of Object.entries(source)) {
    if (keys >= LIMITS.MAX_OUTPUT_KEYS) break;
    if (typeof key !== 'string' || key === '') continue;
    outputs[key] = sanitizeFlatValue(value);
    keys += 1;
  }
  const at = Number.isFinite(raw.at) ? Math.trunc(raw.at) : 0;
  return { status, summary, outputs, at };
}

/**
 * 把交票 outputs 的值压成可 JSON 落盘的标量/短数组（过深结构直接转字符串）。
 *
 * @param {unknown} value - 原始值。
 * @returns {unknown} 可落盘值。
 */
function sanitizeFlatValue(value) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return clipText(value, 2000);
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => (typeof item === 'string' ? clipText(item, 500) : sanitizeFlatValue(item)));
  }
  if (typeof value === 'object') {
    try {
      return clipText(JSON.stringify(value), 2000);
    } catch {
      return '';
    }
  }
  return null;
}

/**
 * 清洗一个节点记录。
 *
 * @param {unknown} raw - 磁盘上的原始值。
 * @returns {{node: object | null, warning: string | null}} 清洗结果。
 */
export function sanitizeNode(raw) {
  if (raw === null || typeof raw !== 'object') return { node: null, warning: '节点不是对象' };
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!isNodeId(id)) return { node: null, warning: `节点 id 不合法：${JSON.stringify(raw.id)}` };
  const state = typeof raw.state === 'string' ? raw.state : '';
  if (!Object.values(NODE_STATE).includes(state)) {
    return { node: null, warning: `节点 ${id} 的状态不合法：${JSON.stringify(raw.state)}` };
  }
  const deps = toStringList(raw.deps, { maxItems: LIMITS.MAX_DEPS, maxItemLength: 48 }).filter((dep) => isNodeId(dep));
  const node = {
    id,
    title: clipText(raw.title, LIMITS.MAX_TITLE) || id,
    objective: clipText(raw.objective, LIMITS.MAX_OBJECTIVE),
    acceptance: toStringList(raw.acceptance, { maxItems: LIMITS.MAX_ACCEPTANCE, maxItemLength: LIMITS.MAX_ACCEPTANCE_ITEM }),
    scope: toStringList(raw.scope, { maxItems: LIMITS.MAX_SCOPE, maxItemLength: LIMITS.MAX_SCOPE_ITEM }),
    deps,
    state,
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId !== '' ? raw.sessionId : null,
    attempts: clampInt(raw.attempts, 0, 0, 1000),
    dispatchedAt: Number.isFinite(raw.dispatchedAt) ? Math.trunc(raw.dispatchedAt) : null,
    endedAt: Number.isFinite(raw.endedAt) ? Math.trunc(raw.endedAt) : null,
    report: sanitizeReport(raw.report),
    history: (Array.isArray(raw.history) ? raw.history : [])
      .map(sanitizeHistoryEntry)
      .filter((entry) => entry !== null)
      .slice(-LIMITS.MAX_HISTORY),
  };
  // 自依赖是非法的；清洗阶段直接丢掉（graph 的校验会拦新输入）。
  node.deps = node.deps.filter((dep) => dep !== id);
  return { node, warning: null };
}

/**
 * 清洗整份运行记录。
 *
 * 任一字段坏掉只丢该字段/该节点并给一条 warning，**不让整份运行消失**（与 `lib/ledger.js`
 * 的"损坏可恢复"口径一致）。
 *
 * @param {unknown} raw - 磁盘上的原始值。
 * @returns {{run: object | null, warnings: string[], foreignSchema: boolean}} 清洗结果。
 *   `foreignSchema` 为真表示磁盘记录的版本**高于**本插件支持的版本——调用方必须进入
 *   写保护（只读），否则会把更高版本的记录降级覆盖掉。
 */
export function sanitizeRun(raw) {
  const warnings = [];
  if (raw === null || typeof raw !== 'object') return { run: null, warnings: ['运行记录不是对象'], foreignSchema: false };
  const schemaVersion = clampInt(raw.schemaVersion, WORKFLOW_SCHEMA_VERSION, 1, 99);
  const foreignSchema = schemaVersion > WORKFLOW_SCHEMA_VERSION;
  if (foreignSchema) {
    warnings.push(
      `运行记录的 schemaVersion=${schemaVersion} 高于本插件支持的 ${WORKFLOW_SCHEMA_VERSION}：`
        + '按只读处理，本次运行不会写回（避免把更高版本的记录降级覆盖）。',
    );
  }
  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const nodes = [];
  const seen = new Set();
  for (const row of rawNodes) {
    const { node, warning } = sanitizeNode(row);
    if (node === null) {
      warnings.push(`丢弃一个节点：${warning}`);
      continue;
    }
    if (seen.has(node.id)) {
      warnings.push(`丢弃重复节点 id：${node.id}`);
      continue;
    }
    seen.add(node.id);
    nodes.push(node);
    if (nodes.length >= LIMITS.MAX_NODES) {
      warnings.push(`节点数超过上限 ${LIMITS.MAX_NODES}，其余已丢弃`);
      break;
    }
  }
  // 依赖指向不存在的节点 → 丢掉该依赖（依赖断链由 graph 的 blockedNodes 表达，不在清洗阶段报错）。
  for (const node of nodes) {
    const kept = node.deps.filter((dep) => seen.has(dep));
    if (kept.length !== node.deps.length) {
      const missing = node.deps.filter((dep) => !seen.has(dep));
      warnings.push(`节点 ${node.id} 的依赖不存在，已忽略：${missing.join(', ')}`);
      node.deps = kept;
    }
  }
  const runId = typeof raw.runId === 'string' && raw.runId !== '' ? raw.runId : '';
  if (runId === '') return { run: null, warnings: [...warnings, '运行记录缺 runId'], foreignSchema };
  const mode = Object.values(RUN_MODE).includes(raw.mode) ? raw.mode : RUN_MODE.CHECKPOINT;
  const rawPolicies = raw.policies !== null && typeof raw.policies === 'object' ? raw.policies : {};
  const run = {
    schemaVersion: Math.min(schemaVersion, WORKFLOW_SCHEMA_VERSION),
    runId,
    title: clipText(raw.title, LIMITS.MAX_TITLE) || runId,
    workspace: clipText(raw.workspace, 1000),
    mode,
    paused: raw.paused === true,
    cancelled: raw.cancelled === true,
    policies: {
      parallel: clampInt(rawPolicies.parallel, LIMITS.DEFAULT_PARALLEL, 0, LIMITS.MAX_PARALLEL),
    },
    createdAt: Number.isFinite(raw.createdAt) ? Math.trunc(raw.createdAt) : 0,
    updatedAt: Number.isFinite(raw.updatedAt) ? Math.trunc(raw.updatedAt) : 0,
    nodes,
  };
  return { run, warnings, foreignSchema };
}

// ------------------------------------------------------------ 视图 ---

/**
 * 节点视图（JSON-lossless）。
 *
 * @param {object} node - 节点记录。
 * @returns {object} 视图。
 */
export function nodeView(node) {
  return {
    id: node.id,
    title: node.title,
    objective: clipText(node.objective, LIMITS.MAX_OBJECTIVE),
    state: node.state,
    deps: [...node.deps],
    acceptance: [...node.acceptance],
    scope: [...node.scope],
    sessionId: node.sessionId ?? null,
    attempts: node.attempts,
    dispatchedAt: node.dispatchedAt ?? null,
    endedAt: node.endedAt ?? null,
    report: node.report === null || node.report === undefined
      ? null
      : {
        status: node.report.status,
        summary: clipText(node.report.summary, LIMITS.MAX_SUMMARY),
        outputs: { ...node.report.outputs },
        at: Number.isFinite(node.report.at) ? node.report.at : 0,
      },
  };
}

/**
 * 运行视图（JSON-lossless；不含派生统计，统计见 graph 的 `runSummary`）。
 *
 * @param {object} run - 运行记录。
 * @returns {object} 视图。
 */
export function runView(run) {
  return {
    runId: run.runId,
    title: run.title,
    workspace: run.workspace,
    mode: run.mode,
    paused: run.paused === true,
    cancelled: run.cancelled === true,
    policies: { parallel: run.policies.parallel },
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    nodes: run.nodes.map(nodeView),
  };
}

/**
 * 构造一条空运行记录。
 *
 * @param {object} input - 输入。
 * @param {string} input.runId - 运行 id。
 * @param {string} input.title - 标题。
 * @param {string} input.workspace - 工作区绝对路径。
 * @param {string} [input.mode] - 运行模式。
 * @param {number} [input.parallel] - 并发上限。
 * @param {number} input.now - 当前时间（ms）。
 * @returns {object} 运行记录。
 */
export function createRun({ runId, title, workspace, mode, parallel, now }) {
  return {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    runId,
    title: clipText(title, LIMITS.MAX_TITLE) || runId,
    workspace: clipText(workspace, 1000),
    mode: Object.values(RUN_MODE).includes(mode) ? mode : RUN_MODE.CHECKPOINT,
    paused: false,
    cancelled: false,
    policies: { parallel: clampInt(parallel, LIMITS.DEFAULT_PARALLEL, 0, LIMITS.MAX_PARALLEL) },
    createdAt: now,
    updatedAt: now,
    nodes: [],
  };
}

/**
 * 生成一个可读的运行 id（时间戳 + 短随机，避免两次规划撞名）。
 *
 * @param {number} now - 当前时间（ms）。
 * @param {() => number} [random] - 随机源（测试可注入）。
 * @returns {string} 形如 `r-20261210-130500-4f2`。
 */
export function mintRunId(now, random = Math.random) {
  const date = new Date(now);
  const pad = (value) => String(value).padStart(2, '0');
  const stamp = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`
    + `-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
  const suffix = Math.floor(random() * 0xfff).toString(16).padStart(3, '0');
  return `r-${stamp}-${suffix}`;
}
