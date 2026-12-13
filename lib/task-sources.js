/**
 * 事实源采集与对账（9.0.0；计划来源 2.1.0 改为时间线）。
 *
 * ## 为什么需要它
 *
 * 任务登记册是权威，但**世界上的事实**不只在登记册里：共享任务板（Agent Teams）、目标
 * （goals）、成员活跃度（subagents）、**计划与进度（时间线）** 都在别处。监督器的每一条
 * 规则都要拿这些事实来判断"是不是卡住了、是不是该续跑"。
 *
 * 这一层负责：
 *
 * 1. `collectSources()` —— **并发读**四类事实源，每类独立 try/catch 降级；
 * 2. `reconcileWithBoard()` —— 任务板 ↔ 登记册对账（板是权威，但只回写"板能表达的字段"）；
 * 3. `attachTaskIdsFromBoard()` —— 老任务没有投影映射时，按描述里的 `[commander:ticket=t-N]` 回填；
 * 4. `checkEvidence()` —— 证据可回查性（commit / 文件 / 报告类）。
 *
 * ## 2.1.0：`plan` 取代 `todo`
 *
 * 计划与进度的主账本从 `todo_write` 快照换成**时间线**（`ctx.timeline.stateOf()`）。
 * 时间线的状态落在 Session 日志里，跨回合 / 压缩 / 重启都在；`todo` 只在时间线不可用时
 * 作为**退回路径**保留（见 `lib/timeline-source.js` 的 `planFromTodo`）。两者归一化成
 * **同一个 `plan` 形状**，所以消费方只有一套读取代码。
 *
 * ## 三条硬约束
 *
 * - **绝不抛错**：任何来源读不到都只是 `undefined` + 进 `missing`，围观代码不会因为"没有
 *   任务板服务"而崩掉整套监督器。
 * - **不写别人的服务**：这里只读 `agentTeams` / `goals` / `subagents` / `sessionQuery`；
 *   要改变状态一律回到 `ledger.*`。
 * - **goal 归一化交给 `lib/goal-bridge.js` 的 `readGoal()`**（只读桥；缺失时降级为 missing）。
 *   不在本文件里复制一份 goal 读取逻辑——那是 goal-bridge 的职责，复制就会漂移。
 *
 * @module dsh-commander-mode/lib/task-sources
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { emptyPlan, planFromTodo } from './timeline-source.js';
import { LIST_DESCENDANTS_TIMEOUT_MS, isSlowSession, markSlowSession, withTimeout } from './with-timeout.js';

/** 默认缓存 TTL（45 秒；成员名册这类"两轮之内不会变"的事实源用）。 */
export const DEFAULT_SOURCE_TTL_MS = 45_000;

/** 投影标记（与 `lib/team-board-bridge.js` 的 PROJECTION_PREFIX 同一约定）。 */
const PROJECTION_RE = /\[commander:ticket=(t-\d+)\]/u;

/**
 * 建一个带 TTL 的来源缓存。
 *
 * @param {object} [options] - 选项。
 * @param {number} [options.ttlMs] - 默认 TTL（ms）。
 * @returns {{ get: Function, set: Function, fresh: Function, invalidate: Function }} 缓存 API。
 */
export function createSourceCache({ ttlMs = DEFAULT_SOURCE_TTL_MS } = {}) {
  const rows = new Map();
  /** 读一个值（不存在返回 undefined）。 */
  const get = (key) => rows.get(key)?.value;
  /**
   * 写一个值。
   *
   * @param {string} key - 键。
   * @param {unknown} value - 值。
   * @param {number} [customTtl] - 本次的 TTL（ms）。
   * @returns {void}
   */
  const set = (key, value, customTtl) => {
    rows.set(key, { value, at: Date.now(), ttlMs: Number.isFinite(customTtl) ? customTtl : ttlMs });
  };
  /**
   * 某个键在 `now` 时刻是否仍有新鲜值。
   *
   * @param {string} key - 键。
   * @param {number} [now] - 当前时间。
   * @returns {boolean} 是否新鲜。
   */
  const fresh = (key, now = Date.now()) => {
    const entry = rows.get(key);
    if (entry === undefined) return false;
    const ttl = Number.isFinite(entry.ttlMs) ? entry.ttlMs : ttlMs;
    return now - entry.at < ttl;
  };
  /**
   * 失效一个键。
   *
   * @param {string} key - 键。
   * @returns {void}
   */
  const invalidate = (key) => {
    rows.delete(key);
  };
  return { get, set, fresh, invalidate, size: () => rows.size };
}

/**
 * 采集全部事实源（每个来源独立降级，绝不抛错）。
 *
 * @param {object} input - 参数。
 * @param {object} [input.services] - `{ agentTeams?, goals?, subagents?, sessionQuery? }`。
 * @param {object} [input.agent] - 当前 agent（读任务板 / 目标用）。
 * @param {object} [input.session] - 当前会话（读时间线计划用；缺省取 `agent.session`）。
 * @param {object} [input.planSource] - `createTimelineSource()`；缺省只用 todo 退回路径。
 * @param {object} [input.plan] - 已经读好的计划快照（监督器本轮已读过时传进来，避免重复读）。
 * @param {string} [input.sessionId] - 当前会话 id（读成员用）。
 * @param {object} [input.cache] - `createSourceCache()`；缺省用一次性缓存。
 * @param {number} [input.now] - 当前时间（ms），默认 `Date.now()`。
 * @param {object[]} [input.tasks] - 登记册快照；未传时回退 `cache.get('tasks')`，再没有 `[]`。
 * @param {boolean} [input.includeEvidence] - 是否顺带做证据可回查性检查。
 * @returns {Promise<object>} 来源快照（见模块注释 / 契约 §4）。
 */
export async function collectSources({
  services,
  agent,
  session,
  planSource,
  plan,
  sessionId,
  cache,
  now = Date.now(),
  tasks,
  includeEvidence = false,
} = {}) {
  const at = Number.isFinite(now) ? now : Date.now();
  const store = cache !== null && typeof cache === 'object' ? cache : createSourceCache();
  const missing = [];
  const available = services !== null && typeof services === 'object' ? services : {};

  const board = await readBoard(available, agent, missing);
  const goal = await readGoalSource(available, agent, missing);
  const members = await readMembers(available, sessionId, missing);
  // 计划：优先用调用方已读好的快照 → 时间线 → todo 快照（旧口径）→ 空。
  const resolvedSession = session !== null && typeof session === 'object' ? session : agent?.session;
  const planSnapshot = resolvePlan({ plan, planSource, store, session: resolvedSession, sessionId, at, missing });

  const register = Array.isArray(tasks)
    ? tasks
    : (typeof store.get === 'function' ? store.get('tasks') : undefined);
  const taskList = Array.isArray(register) ? register : [];
  if (Array.isArray(tasks) && typeof store.set === 'function') store.set('tasks', tasks);

  const result = {
    board,
    goal,
    members,
    todo: readTodo(store, at),
    plan: planSnapshot,
    tasks: taskList,
    collectedAt: at,
    missing,
  };
  if (includeEvidence) result.evidenceChecks = collectEvidenceChecks(taskList);
  return result;
}

/**
 * 解析本轮的**计划快照**（时间线优先，todo 退回）。
 *
 * 顺序固定：调用方已读好的 `plan`（保证同一轮上下文与规则看到同一份）→ `planSource.read()`
 * → 旧 todo 快照 → 空快照。时间线可用时**绝不用 todo**：两套账本并存正是 2.1.0 要消灭的问题。
 *
 * @param {object} input - 参数。
 * @param {object} [input.plan] - 已读好的计划快照。
 * @param {object} [input.planSource] - `createTimelineSource()` 实例。
 * @param {object} [input.store] - 事实源缓存（读 `todo` 用）。
 * @param {object} [input.session] - 会话对象。
 * @param {string} [input.sessionId] - 会话 id。
 * @param {number} input.at - 当前时间。
 * @param {string[]} input.missing - 缺失来源收集器。
 * @returns {object} 计划快照。
 */
function resolvePlan({ plan, planSource, store, session, sessionId, at, missing }) {
  if (plan !== null && typeof plan === 'object') return plan;
  if (planSource !== null && typeof planSource === 'object' && typeof planSource.read === 'function') {
    try {
      const snapshot = planSource.read(session);
      if (snapshot !== null && typeof snapshot === 'object' && snapshot.available === true) return snapshot;
      // 时间线不可用 → 退回旧 todo 快照（只有用户把 tool-todo 手动加回 preset 时才会有内容）。
      const todo = typeof store.get === 'function' ? store.get('todo') : undefined;
      const fallback = planFromTodo(todo, { sessionId: sessionId ?? '', at });
      if (fallback.hasPlan === true) return fallback;
      return snapshot ?? fallback;
    } catch {
      missing.push('plan');
      return emptyPlan({ reason: 'plan-source-failed', sessionId: sessionId ?? '', at });
    }
  }
  const todo = typeof store.get === 'function' ? store.get('todo') : undefined;
  return planFromTodo(todo, { sessionId: sessionId ?? '', at });
}

/**
 * 读共享任务板。
 *
 * @param {object} services - 服务集合。
 * @param {object} agent - 当前 agent。
 * @param {string[]} missing - 缺失来源收集器。
 * @returns {Promise<{ tasks: object[], revision: number } | undefined>} 任务板快照。
 */
async function readBoard(services, agent, missing) {
  const service = services.agentTeams;
  if (service === null || service === undefined || typeof service.listTasks !== 'function') {
    missing.push('board');
    return undefined;
  }
  let rows;
  try {
    rows = await service.listTasks(agent);
  } catch {
    // 有的实现签名是 listTasks(sessionId)：再试一次，仍失败就按缺失处理。
    try {
      rows = await service.listTasks(agent?.session?.id);
    } catch {
      missing.push('board');
      return undefined;
    }
  }
  if (!Array.isArray(rows)) {
    missing.push('board');
    return undefined;
  }
  let revision = 0;
  const tasks = [];
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    const id = typeof row.id === 'string' ? row.id : '';
    if (id === '') continue;
    const taskRevision = Number(row.revision);
    if (Number.isFinite(taskRevision) && taskRevision > revision) revision = taskRevision;
    tasks.push({
      id,
      subject: typeof row.subject === 'string' ? row.subject : '',
      description: typeof row.description === 'string' ? row.description : '',
      status: typeof row.status === 'string' ? row.status : '',
      ownerName: typeof row.ownerName === 'string' ? row.ownerName : null,
      writeScopes: Array.isArray(row.writeScopes) ? row.writeScopes.map(String) : [],
      revision: Number.isFinite(taskRevision) ? taskRevision : 0,
    });
  }
  return { tasks, revision };
}

/**
 * 读 goal（归一化交给 `lib/goal-bridge.js` 的 `readGoal()`）。
 *
 * 模块是**懒加载**的：`goal-bridge.js` 与监督器同期落地，登记册侧不硬依赖它；模块不在时
 * 按"读不到 goal"降级（进 `missing`），而不是让整个 `collectSources` 失败。
 *
 * @param {object} services - 服务集合。
 * @param {object} agent - 当前 agent。
 * @param {string[]} missing - 缺失来源收集器。
 * @returns {Promise<object | undefined>} 归一化 goal。
 */
async function readGoalSource(services, agent, missing) {
  // 服务本身不在 → 这个来源不可读（与 goal-bridge 是否已落地无关，行为保持确定）。
  if (services.goals === null || services.goals === undefined) {
    missing.push('goal');
    return undefined;
  }
  let bridge;
  try {
    bridge = await import('./goal-bridge.js');
  } catch {
    missing.push('goal');
    return undefined;
  }
  if (bridge === null || typeof bridge.readGoal !== 'function') {
    missing.push('goal');
    return undefined;
  }
  try {
    const goal = await bridge.readGoal({ getService: (name) => services?.[name], agent });
    if (goal === undefined || goal === null || typeof goal !== 'object') {
      // 没有 goal 是**正常状态**（用户没开目标），不算缺失来源。
      return undefined;
    }
    return goal;
  } catch {
    missing.push('goal');
    return undefined;
  }
}

/**
 * 读成员名册（`subagents.listDescendants`）。
 *
 * @param {object} services - 服务集合。
 * @param {string} sessionId - 会话 id。
 * @param {string[]} missing - 缺失来源收集器。
 * @returns {Promise<object[] | undefined>} 成员数组。
 */
async function readMembers(services, sessionId, missing) {
  const service = services.subagents;
  if (service === null || service === undefined || typeof service.listDescendants !== 'function') {
    missing.push('members');
    return undefined;
  }
  if (typeof sessionId !== 'string' || sessionId === '') {
    missing.push('members');
    return undefined;
  }
  let rows;
  try {
    // 同 guard.js：冷子会话整读日志可能几十秒；超时降级为「缺失来源」，并在冷却期内跳过。
    if (isSlowSession(sessionId)) {
      missing.push('members');
      return undefined;
    }
    rows = await withTimeout(
      service.listDescendants(sessionId),
      LIST_DESCENDANTS_TIMEOUT_MS,
      null,
    );
  } catch {
    missing.push('members');
    return undefined;
  }
  if (!Array.isArray(rows)) {
    markSlowSession(sessionId);
    missing.push('members');
    return undefined;
  }
  const members = [];
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    if (row.kind !== undefined && row.kind !== 'child') continue;
    const id = typeof row.id === 'string' ? row.id : (typeof row.sessionId === 'string' ? row.sessionId : '');
    if (id === '') continue;
    members.push({
      id,
      path: typeof row.path === 'string' && row.path !== '' ? row.path : id,
      depth: Number.isFinite(Number(row.depth)) ? Number(row.depth) : 1,
      activity: typeof row.activity === 'string' ? row.activity : '',
      kind: typeof row.kind === 'string' ? row.kind : 'child',
    });
  }
  return members;
}

/**
 * 读最近一次 `todo_write` 快照（由调用方塞进 cache）。
 *
 * 2.1.0 起这是**退回路径**：计划事实源是时间线（`plan`）。只有用户把 `tool-todo` 手动加回
 * preset（或时间线服务缺失）时，这里才可能有内容；保留它是因为"时间线不可用就完全没有
 * 计划事实源"比"留一条旧路径"更糟。
 *
 * @param {object} store - 来源缓存。
 * @param {number} at - 当前时间。
 * @returns {{ items: { content: string, status: string }[], at: number } | undefined} 待办快照。
 */
function readTodo(store, at) {
  const raw = typeof store.get === 'function' ? store.get('todo') : undefined;
  if (raw === null || raw === undefined) return undefined;
  const items = Array.isArray(raw.items) ? raw.items : (Array.isArray(raw.todos) ? raw.todos : []);
  const normalized = [];
  for (const item of items) {
    if (item === null || typeof item !== 'object') continue;
    const content = typeof item.content === 'string' ? item.content : (typeof item.text === 'string' ? item.text : '');
    if (content.trim() === '') continue;
    normalized.push({ content: content.trim().slice(0, 500), status: typeof item.status === 'string' ? item.status : 'pending' });
  }
  return { items: normalized, at: Number.isFinite(raw.at) ? raw.at : at };
}

/**
 * 逐条检查任务证据的可回查性（`includeEvidence` 时用）。
 *
 * @param {object[]} tasks - 任务数组。
 * @returns {object[]} `{ taskId, results: [{ kind, ref, ok, reason }] }[]`。
 */
function collectEvidenceChecks(tasks) {
  const out = [];
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (task === null || typeof task !== 'object') continue;
    const evidence = Array.isArray(task.evidence) ? task.evidence : [];
    if (evidence.length === 0) continue;
    out.push({
      taskId: String(task.id ?? ''),
      results: evidence.map((entry) => ({
        kind: String(entry?.kind ?? ''),
        ref: String(entry?.ref ?? ''),
        ...checkEvidence({ evidence: entry, cwd: process.cwd() }),
      })),
    });
  }
  return out;
}

/**
 * 任务板 → 登记册对账（板是权威，但只回写"板能表达的字段"）。
 *
 * 规则（契约 §4）：
 * - 板上任务 `deleted` → 本地非终态则 patch `cancelled`；
 * - 板上任务 `completed` → 本地非终态则 patch `done`；
 * - 板上 `in_progress` 且本地 `queued` → patch `working`（细分态不回退，只记 drift）；
 * - owner 名字变了 → patch owner（`alive` 置 null，由成员快照补）；
 * - 本地已 `done` 但板上没完成 → **不回退**，记 drift；
 * - 本地有 `boardTaskId` 但板上找不到 → 不改，记 drift。
 *
 * @param {object} input - 参数。
 * @param {object[]} input.tasks - 任务数组。
 * @param {object} input.board - `collectSources().board`。
 * @param {number} [input.now] - 当前时间（ms，保留参数：本函数不做时间判定）。
 * @returns {{ patches: { taskId: string, patch: object }[], drift: object[] }} 对账结果。
 */
export function reconcileWithBoard({ tasks, board, now } = {}) {
  void now;
  const rows = Array.isArray(tasks) ? tasks : [];
  const boardTasks = Array.isArray(board?.tasks) ? board.tasks : [];
  const byId = new Map(boardTasks.map((row) => [row.id, row]));
  const patches = [];
  const drift = [];
  /** 记一条 drift。 */
  const noteDrift = (taskId, field, local, remote, kind) => {
    drift.push({ taskId, field, local, board: remote, ...(kind === undefined ? {} : { kind }) });
  };
  for (const task of rows) {
    if (task === null || typeof task !== 'object') continue;
    const boardTaskId = task.sources?.boardTaskId;
    if (typeof boardTaskId !== 'string' || boardTaskId === '') continue;
    const remote = byId.get(boardTaskId);
    const terminal = task.state === 'done' || task.state === 'cancelled';
    if (remote === undefined) {
      noteDrift(task.id, 'boardTaskId', boardTaskId, null, 'board-task-missing');
      continue;
    }
    if (remote.status === 'deleted') {
      if (!terminal) patches.push({ taskId: task.id, patch: { state: 'cancelled', endReason: 'board-deleted' } });
      continue;
    }
    if (remote.status === 'completed') {
      if (!terminal) patches.push({ taskId: task.id, patch: { state: 'done', endReason: 'board-completed' } });
      continue;
    }
    // 板是 pending / in_progress：只能表达"没开始 / 在做"，表达不了等验收、受阻、失败。
    if (remote.status === 'in_progress' && task.state === 'queued') {
      patches.push({ taskId: task.id, patch: { state: 'working' } });
    } else if (remote.status === 'pending' && (task.state === 'working' || task.state === 'queued')) {
      if (task.state === 'working') noteDrift(task.id, 'state', task.state, remote.status, 'board-pending-local-working');
    }
    if (task.state === 'done') {
      noteDrift(task.id, 'state', 'done', remote.status, 'local-done-board-open');
    }
    const ownerName = typeof remote.ownerName === 'string' ? remote.ownerName.trim() : '';
    const localOwnerName = typeof task.owner?.name === 'string' ? task.owner.name : null;
    if (ownerName !== '' && ownerName !== localOwnerName) {
      patches.push({ taskId: task.id, patch: { owner: { sessionId: task.owner?.sessionId ?? null, name: ownerName, alive: null } } });
    }
  }
  return { patches, drift };
}

/**
 * 按任务板描述里的 `[commander:ticket=t-N]` 回填老任务的投影映射。
 *
 * @param {object} input - 参数。
 * @param {object} input.board - `collectSources().board`。
 * @param {object[]} input.tasks - 任务数组。
 * @returns {{ patches: { taskId: string, boardTaskId: string, boardRevision: number }[] }} 回填补丁。
 */
export function attachTaskIdsFromBoard({ board, tasks } = {}) {
  const rows = Array.isArray(tasks) ? tasks : [];
  const boardTasks = Array.isArray(board?.tasks) ? board.tasks : [];
  const patches = [];
  for (const task of rows) {
    if (task === null || typeof task !== 'object') continue;
    if (typeof task.sources?.boardTaskId === 'string' && task.sources.boardTaskId !== '') continue;
    const taskId = typeof task.id === 'string' ? task.id : '';
    if (taskId === '') continue;
    for (const remote of boardTasks) {
      const haystack = `${remote?.subject ?? ''}\n${remote?.description ?? ''}`;
      const match = PROJECTION_RE.exec(haystack);
      if (match === null || match[1] !== taskId) continue;
      patches.push({
        taskId,
        boardTaskId: remote.id,
        boardRevision: Number.isFinite(Number(remote.revision)) ? Number(remote.revision) : 0,
      });
      break;
    }
  }
  return { patches };
}

/**
 * 证据可回查性检查（尽力而为）。
 *
 * - `commit`：在 `cwd` 所属 git 仓库的 refs / packed-refs 里找该 ref（不调 shell）；
 *   读不到仓库 → `ok: null`（未知，不算失败）；仓库在但 ref 不在 → `ok: false`。
 * - `test` / `review` / `legacy-ticket`：ref 非空即可回查（内容存在会话日志里）。
 * - `file`：`ref` 形如 `path[:line]`，`cwd` 下文件存在才算。
 * - `note`：不可回查（`ok: false`）。
 *
 * @param {object} input - 参数。
 * @param {object | object[]} input.evidence - 单条证据，或证据数组。
 * @param {string} [input.cwd] - 工作目录（默认 `process.cwd()`）。
 * @param {object} [input.sessionQuery] - 会话查询服务（保留参数：报告类证据的内容校验在 supervisor 侧）。
 * @param {string} [input.sessionId] - 会话 id（保留参数，同上）。
 * @returns {{ ok: boolean | null, reason: string, items?: object[] }} 检查结果（数组输入时附 `items`）。
 */
export function checkEvidence({ evidence, cwd = process.cwd(), sessionQuery, sessionId } = {}) {
  void sessionQuery;
  void sessionId;
  if (Array.isArray(evidence)) {
    const items = evidence.map((entry) => ({ kind: entry?.kind ?? '', ref: entry?.ref ?? '', ...checkOne(entry, cwd) }));
    const failed = items.filter((item) => item.ok === false);
    if (failed.length > 0) {
      return { ok: false, reason: failed.map((item) => `${item.kind}:${item.ref} —— ${item.reason}`).join('；'), items };
    }
    const unknown = items.filter((item) => item.ok === null);
    if (unknown.length > 0) {
      return { ok: null, reason: unknown.map((item) => `${item.kind}:${item.ref} —— ${item.reason}`).join('；'), items };
    }
    return { ok: items.length > 0 ? true : null, reason: '', items };
  }
  return checkOne(evidence, cwd);
}

/**
 * 检查单条证据。
 *
 * @param {unknown} entry - 证据条目。
 * @param {string} cwd - 工作目录。
 * @returns {{ ok: boolean | null, reason: string }} 结果。
 */
function checkOne(entry, cwd) {
  if (entry === null || entry === undefined || typeof entry !== 'object') {
    return { ok: false, reason: '证据条目不是对象' };
  }
  const kind = typeof entry.kind === 'string' ? entry.kind : '';
  const ref = typeof entry.ref === 'string' ? entry.ref.trim() : '';
  if (kind === 'commit') {
    if (ref === '') return { ok: false, reason: 'commit 证据缺 ref' };
    const repository = findGitDir(cwd);
    if (repository === null) return { ok: null, reason: '读不到 git 仓库（无法判定）' };
    return repositoryHasRef(repository, ref)
      ? { ok: true, reason: '' }
      : { ok: false, reason: `仓库里找不到 ref ${ref}` };
  }
  if (kind === 'test' || kind === 'review' || kind === 'legacy-ticket') {
    return ref === ''
      ? { ok: false, reason: `${kind} 证据缺 ref（写成"测试命令 / 评审结论摘要 / 旧工单 id"）` }
      : { ok: true, reason: '' };
  }
  if (kind === 'file') {
    if (ref === '') return { ok: false, reason: 'file 证据缺 ref（写成 path[:line]）' };
    const path = ref.replace(/:\d+$/u, '');
    const absolute = isAbsolute(path) ? path : resolve(cwd, path);
    try {
      if (existsSync(absolute) && statSync(absolute).isFile()) return { ok: true, reason: '' };
      return { ok: false, reason: `文件不存在：${path}` };
    } catch {
      return { ok: null, reason: `读不到文件：${path}` };
    }
  }
  if (kind === 'note') return { ok: false, reason: 'note 不可回查（换成 commit / test / file / review 证据）' };
  return { ok: false, reason: `未知证据种类：${kind === '' ? '(空)' : kind}` };
}

/**
 * 从 `cwd` 向上找 git 仓库目录。
 *
 * @param {string} cwd - 起点目录。
 * @returns {string | null} `.git` 目录的绝对路径（worktree 的 `.git` 文件解析到 gitdir）。
 */
function findGitDir(cwd) {
  let current = resolve(cwd);
  for (let depth = 0; depth < 40; depth += 1) {
    const candidate = join(current, '.git');
    try {
      if (existsSync(candidate)) {
        const info = statSync(candidate);
        if (info.isDirectory()) return candidate;
        if (info.isFile()) {
          // worktree：`.git` 是文件，内容是 `gitdir: <path>`。
          const text = readFileSync(candidate, 'utf8');
          const match = /gitdir:\s*(.+)/u.exec(text);
          if (match !== null) {
            const target = match[1].trim();
            return isAbsolute(target) ? target : resolve(current, target);
          }
          return null;
        }
      }
    } catch {
      return null;
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return null;
}

/**
 * 仓库里是否有这个 ref（ref 名 / 短名 / SHA 前缀）。
 *
 * @param {string} gitDir - `.git` 目录。
 * @param {string} ref - ref 名或 SHA。
 * @returns {boolean} 是否存在。
 */
function repositoryHasRef(gitDir, ref) {
  const candidates = new Set();
  const addRefs = (base, prefix) => {
    let names;
    try {
      names = readdirSync(base, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of names) {
      const name = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        addRefs(join(base, entry.name), name);
        continue;
      }
      candidates.add(name);
      candidates.add(name.split('/').pop());
      try {
        const value = readFileSync(join(base, entry.name), 'utf8').trim();
        candidates.add(value);
        candidates.add(value.split(/\s+/u)[0]);
      } catch {
        // 单个 ref 读不到不影响其它 ref。
      }
    }
  };
  addRefs(join(gitDir, 'refs'), 'refs');
  try {
    const packed = readFileSync(join(gitDir, 'packed-refs'), 'utf8');
    for (const line of packed.split('\n')) {
      if (line === '' || line.startsWith('#')) continue;
      const [sha, name] = line.trim().split(/\s+/u);
      if (sha !== undefined) candidates.add(sha);
      if (name !== undefined) {
        candidates.add(name);
        candidates.add(name.split('/').pop());
      }
    }
  } catch {
    // 没有 packed-refs 是正常情况。
  }
  try {
    const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
    const value = head.startsWith('ref: ') ? head.slice(5).trim() : head;
    candidates.add(value);
    candidates.add(value.split('/').pop());
  } catch {
    // HEAD 读不到不影响判定。
  }
  for (const candidate of candidates) {
    if (candidate === ref) return true;
    if (candidate.startsWith(ref) && ref.length >= 7 && /^[0-9a-f]+$/iu.test(ref)) return true;
    if (candidate.endsWith(`/${ref}`)) return true;
  }
  return false;
}
