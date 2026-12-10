/**
 * 工作流编排的**图与状态机内核**（阶段 1，纯函数）。
 *
 * ## 它负责什么
 *
 * 「拆解出来的图对不对」「下一步该派谁」「这个节点能不能迁到那个状态」——全部在这里
 * 用确定性函数回答，**不读文件、不取时间、不碰 Cordis**。`lib/workflow-engine.js` 只做
 * "把结论落盘 + 调派发通道"，`lib/workflow-tool.js` 只做"把结论渲染给模型"。
 *
 * 这样切分是为了让**每一条门禁都能被单测证伪**：依赖没完成时 `nextAction` 返回什么、
 * 并发上限怎么截断、没有交票能不能标完成，都能在不启动宿主的前提下钉住。
 *
 * ## 三道硬门禁（都在 `validateNodes`）
 *
 * 1. **形状**：id 唯一且可作目录名、标题非空、必须有验收判据、依赖不存在的直接拒；
 * 2. **无环**：成环的图永远跑不完，必须在落盘前拒（错误里带出环路径）；
 * 3. **同写作用域必须有序**：两个节点的写作用域落在同一区域（复用
 *    `task-register.js` 的 `sharedWriteArea`）却**没有先后依赖**时拒绝——并行改同一批文件
 *    必然互相覆盖。想并行就换不重叠的作用域，想改同一批文件就连一条先后边。
 *
 * 三条都是**整批拒绝**（一个节点都不写），而不是"跳过坏的那条"：图是整体，局部合法没有意义。
 *
 * ## `blocked` 是派生事实
 *
 * 节点状态里没有 `blocked`（见 `workflow-contract.js` 的模块头）。"被依赖阻塞"由
 * `blockedNodes()` 现算：那些 `todo` 但依赖永远不会完成的节点（依赖 failed/cancelled/断链）。
 * 只要依赖还会完成，它就只是"还没轮到"，不算阻塞。
 *
 * @module dsh-commander-mode/lib/workflow-graph
 */

import { sharedWriteArea } from './task-register.js';
import {
  LIMITS,
  NODE_STATE,
  NODE_TRANSITIONS,
  PLAN_ACTION,
  REPORT_NODE_STATE,
  RUN_MODE,
  RUN_STATUS,
  clampInt,
  cloneNode,
  isNodeId,
  isOpenNode,
  isTerminalNode,
  requireNodeId,
  toStringList,
} from './workflow-contract.js';

/** 图校验失败（消息面向模型，必须说明"下一步怎么改"）。 */
export class WorkflowPlanError extends Error {
  /**
   * @param {string} message - 可执行错误消息。
   * @param {object} [details] - 机器可读细节（工具层可透出）。
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'WorkflowPlanError';
    this.details = details;
  }
}

// ------------------------------------------------------------ 查询 ---

/**
 * 未完成的依赖。
 *
 * @param {object} node - 节点。
 * @param {object[]} nodes - 全部节点。
 * @returns {{id: string, state: string}[]} 未完成依赖（不存在的记 `missing`）。
 */
export function unmetDeps(node, nodes) {
  const rows = Array.isArray(nodes) ? nodes : [];
  const out = [];
  for (const dep of Array.isArray(node?.deps) ? node.deps : []) {
    const found = rows.find((row) => row?.id === dep);
    if (found === undefined) {
      out.push({ id: dep, state: 'missing' });
      continue;
    }
    if (found.state !== NODE_STATE.DONE) out.push({ id: dep, state: found.state });
  }
  return out;
}

/**
 * 可以立刻派发的节点（`todo` 且全部依赖 `done`）。
 *
 * 顺序 = 节点在 `run.nodes` 里的顺序（提交顺序），保证同一份图每次得到同一批 id。
 *
 * @param {object} run - 运行记录。
 * @returns {object[]} 可派发节点。
 */
export function readyNodes(run) {
  const nodes = Array.isArray(run?.nodes) ? run.nodes : [];
  return nodes.filter((node) => node.state === NODE_STATE.TODO && unmetDeps(node, nodes).length === 0);
}

/**
 * 正在跑的节点。
 *
 * @param {object} run - 运行记录。
 * @returns {object[]} `running` 节点。
 */
export function runningNodes(run) {
  return (Array.isArray(run?.nodes) ? run.nodes : []).filter((node) => node.state === NODE_STATE.RUNNING);
}

/**
 * 被阻塞的节点：`todo`，且至少一个依赖**永远不会完成**（failed / cancelled / 缺失）。
 *
 * 与"还没轮到"的区别：依赖是 `todo` / `running` / `needs_attention` 时只是等待，不算阻塞。
 *
 * @param {object} run - 运行记录。
 * @returns {{node: object, blockers: {id: string, state: string}[]}[]} 阻塞项。
 */
export function blockedNodes(run) {
  const nodes = Array.isArray(run?.nodes) ? run.nodes : [];
  const dead = new Set([NODE_STATE.FAILED, NODE_STATE.CANCELLED]);
  const out = [];
  for (const node of nodes) {
    if (node.state !== NODE_STATE.TODO) continue;
    const blockers = unmetDeps(node, nodes).filter((dep) => dep.state === 'missing' || dead.has(dep.state));
    if (blockers.length > 0) out.push({ node, blockers });
  }
  return out;
}

/**
 * 运行统计（看板与工具都用它，避免两处各数一遍）。
 *
 * @param {object} run - 运行记录。
 * @returns {object} 统计（JSON-lossless）。
 */
export function runSummary(run) {
  const nodes = Array.isArray(run?.nodes) ? run.nodes : [];
  const counts = {
    total: nodes.length,
    todo: 0,
    running: 0,
    needsAttention: 0,
    failed: 0,
    interrupted: 0,
    done: 0,
    cancelled: 0,
    blocked: 0,
  };
  for (const node of nodes) {
    switch (node.state) {
      case NODE_STATE.TODO: counts.todo += 1; break;
      case NODE_STATE.RUNNING: counts.running += 1; break;
      case NODE_STATE.NEEDS_ATTENTION: counts.needsAttention += 1; break;
      case NODE_STATE.FAILED: counts.failed += 1; break;
      case NODE_STATE.INTERRUPTED: counts.interrupted += 1; break;
      case NODE_STATE.DONE: counts.done += 1; break;
      case NODE_STATE.CANCELLED: counts.cancelled += 1; break;
      default: break;
    }
  }
  counts.blocked = blockedNodes(run).length;
  const percent = counts.total === 0 ? 0 : Math.round((counts.done / counts.total) * 100);
  return { ...counts, percent };
}

/**
 * 运行状态（派生态）。
 *
 * @param {object} run - 运行记录。
 * @returns {string} `RUN_STATUS` 之一。
 */
export function statusOf(run) {
  if (run === null || run === undefined) return RUN_STATUS.IDLE;
  if (run.cancelled === true) return RUN_STATUS.CANCELLED;
  if (run.paused === true) return RUN_STATUS.PAUSED;
  const nodes = Array.isArray(run.nodes) ? run.nodes : [];
  if (nodes.length > 0 && nodes.every(isTerminalNode)) {
    return nodes.some((node) => node.state === NODE_STATE.DONE) ? RUN_STATUS.DONE : RUN_STATUS.CANCELLED;
  }
  const summary = runSummary(run);
  if (summary.running > 0) return RUN_STATUS.RUNNING;
  if (readyNodes(run).length > 0) return RUN_STATUS.RUNNING;
  return RUN_STATUS.BLOCKED;
}

/**
 * 计算**下一步该做什么**（编排器的唯一决策入口）。
 *
 * 判定顺序（顺序本身就是规则）：
 * 1. 取消 → 结束；暂停 → 不派发；
 * 2. 全部终态 → 结束；
 * 3. 有可派发节点且还有并发名额 → 派发（按 `run.nodes` 顺序截断到名额）；
 * 4. 有节点在跑 → 等；
 * 5. 没有在跑、没有可派发、仍有未结束节点 → 阻塞（依赖断链 / 等人）。
 *
 * `slots` 是**当前剩余名额**（引擎按 `parallel - running` 算好传进来；`parallel = 0` 表示
 * 不限，由引擎展开成 `LIMITS.MAX_PARALLEL`）。
 *
 * @param {object} run - 运行记录。
 * @param {{ slots?: number }} [options] - 选项。
 * @returns {{action: string, nodeIds: string[], reason: string}} 决策（`nodeIds` 仅派发时有值）。
 */
export function nextAction(run, { slots } = {}) {
  const free = clampInt(slots, LIMITS.MAX_PARALLEL, 0, LIMITS.MAX_PARALLEL);
  if (run === null || run === undefined) {
    return { action: PLAN_ACTION.IDLE, nodeIds: [], reason: '还没有工作流运行：先用 verb=plan 提交节点表' };
  }
  if (run.cancelled === true) return { action: PLAN_ACTION.FINISH, nodeIds: [], reason: '运行已取消' };
  if (run.nodes.length === 0) {
    return { action: PLAN_ACTION.BLOCKED, nodeIds: [], reason: '运行里没有任何节点：先用 verb=plan 提交节点表' };
  }
  if (run.paused === true) return { action: PLAN_ACTION.PAUSED, nodeIds: [], reason: '运行已暂停：verb=resume 继续' };
  if (run.nodes.every(isTerminalNode)) {
    return { action: PLAN_ACTION.FINISH, nodeIds: [], reason: '全部节点已结束' };
  }
  const ready = readyNodes(run);
  if (ready.length > 0 && free > 0) {
    return {
      action: PLAN_ACTION.DISPATCH,
      nodeIds: ready.slice(0, free).map((node) => node.id),
      reason: `可派发 ${ready.length} 个，剩余名额 ${free}`,
    };
  }
  if (ready.length > 0) {
    // 有活但没名额：这是"等"，不是"阻塞"——阻塞专指依赖断链/等人。
    return { action: PLAN_ACTION.WAIT, nodeIds: [], reason: `可派发 ${ready.length} 个，但并发名额已满` };
  }
  if (runningNodes(run).length > 0) {
    return { action: PLAN_ACTION.WAIT, nodeIds: [], reason: '有节点在跑，等它交票' };
  }
  const blocked = blockedNodes(run);
  const waiting = blocked.length > 0
    ? `依赖已经失败/取消/不存在：${blocked.map((item) => `${item.node.id}←${item.blockers.map((b) => `${b.id}(${b.state})`).join('+')}`).join('，')}`
    : '没有可派发节点，也没有节点在跑：检查依赖是否成环、或先把 failed/needs_attention 的节点 retry';
  return { action: PLAN_ACTION.BLOCKED, nodeIds: [], reason: waiting };
}

// ------------------------------------------------------------ 校验 ---

/**
 * 校验并归一一批节点输入（**整批拒绝**语义）。
 *
 * @param {unknown} input - 模型给的 nodes（数组）。
 * @returns {{nodes: object[], warnings: string[]}} 归一后的节点（全部 `todo`）与警告。
 * @throws {WorkflowPlanError} 任一节点不合法 / 依赖不存在 / 成环 / 同作用域未排序时。
 */
export function validateNodes(input) {
  if (!Array.isArray(input) || input.length === 0) {
    throw new WorkflowPlanError('nodes 必须是非空数组：每个元素是一个节点 { id, title, acceptance, scope, deps }。');
  }
  if (input.length > LIMITS.MAX_NODES) {
    throw new WorkflowPlanError(
      `节点太多（${input.length} > ${LIMITS.MAX_NODES}）：先合并粒度；一个节点应当能独立验收。`,
    );
  }
  const nodes = [];
  const seen = new Set();
  for (const raw of input) {
    if (raw === null || typeof raw !== 'object') {
      throw new WorkflowPlanError('nodes 里每个元素都必须是对象。');
    }
    const id = requireNodeId(raw.id);
    if (seen.has(id)) {
      throw new WorkflowPlanError(`节点 id 重复：${id}。每个节点必须有唯一 id。`);
    }
    seen.add(id);
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (title === '') throw new WorkflowPlanError(`节点 ${id} 缺 title：一句话说清它交付什么。`);
    const acceptance = toStringList(raw.acceptance, {
      maxItems: LIMITS.MAX_ACCEPTANCE,
      maxItemLength: LIMITS.MAX_ACCEPTANCE_ITEM,
    });
    if (acceptance.length === 0) {
      throw new WorkflowPlanError(
        `节点 ${id} 缺验收判据（acceptance）：没有判据就无法判断它做完了没有，`
          + '派发门禁与完成判据都依赖它。补法：acceptance: ["可验证的判据 1", "判据 2"]。',
      );
    }
    const scope = toStringList(raw.scope, { maxItems: LIMITS.MAX_SCOPE, maxItemLength: LIMITS.MAX_SCOPE_ITEM });
    const deps = toStringList(raw.deps, { maxItems: LIMITS.MAX_DEPS, maxItemLength: 48 });
    if (deps.includes(id)) throw new WorkflowPlanError(`节点 ${id} 不能依赖自己。`);
    nodes.push({
      id,
      title: title.slice(0, LIMITS.MAX_TITLE),
      objective: typeof raw.objective === 'string' ? raw.objective.trim().slice(0, LIMITS.MAX_OBJECTIVE) : '',
      acceptance,
      scope,
      deps,
      state: NODE_STATE.TODO,
      sessionId: null,
      attempts: 0,
      dispatchedAt: null,
      endedAt: null,
      report: null,
      history: [],
    });
  }
  // 依赖存在性。
  for (const node of nodes) {
    const missing = node.deps.filter((dep) => !seen.has(dep));
    if (missing.length > 0) {
      throw new WorkflowPlanError(
        `节点 ${node.id} 依赖不存在的节点：${missing.join(', ')}。`
          + '依赖只能指向本次 nodes 里出现过的 id（先建那个节点，或去掉这条依赖）。',
      );
    }
  }
  assertAcyclic(nodes);
  const warnings = assertScopesOrdered(nodes);
  return { nodes, warnings };
}

/**
 * 环检测（DFS 三色）。
 *
 * @param {object[]} nodes - 节点列表。
 * @returns {void}
 * @throws {WorkflowPlanError} 成环时（消息带环路径）。
 */
function assertAcyclic(nodes) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  /** 0=未访问 1=在栈上 2=已完成 */
  const color = new Map(nodes.map((node) => [node.id, 0]));
  const stack = [];
  const visit = (id) => {
    const current = color.get(id);
    if (current === 1) {
      const start = stack.indexOf(id);
      const cycle = [...stack.slice(start), id].join(' → ');
      throw new WorkflowPlanError(
        `依赖成环：${cycle}。成环的图永远跑不完——把环上某条边去掉，或把这两个节点合并成一个。`,
      );
    }
    if (current === 2) return;
    color.set(id, 1);
    stack.push(id);
    const node = byId.get(id);
    for (const dep of node === undefined ? [] : node.deps) visit(dep);
    stack.pop();
    color.set(id, 2);
  };
  for (const node of nodes) visit(node.id);
}

/**
 * 同写作用域必须有序：两个节点改同一区域，却没有先后依赖路径 → 拒绝。
 *
 * 判据复用 `task-register.js` 的 `sharedWriteArea`（同区域 = 公共目录前缀 ≥2 段或祖先关系）。
 * 依赖方向不要求"谁先"，只要**两者可比**（一个能走到另一个）。
 *
 * @param {object[]} nodes - 节点列表。
 * @returns {string[]} 警告（无法判定时只警告，不拒绝）。
 * @throws {WorkflowPlanError} 发现同作用域且无先后关系时。
 */
function assertScopesOrdered(nodes) {
  const warnings = [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const descendants = new Map();
  const collect = (id, guard = new Set()) => {
    if (descendants.has(id)) return descendants.get(id);
    if (guard.has(id)) return new Set();
    guard.add(id);
    const out = new Set();
    const node = byId.get(id);
    for (const dep of node === undefined ? [] : node.deps) {
      out.add(dep);
      for (const further of collect(dep, guard)) out.add(further);
    }
    descendants.set(id, out);
    return out;
  };
  const scoped = nodes.filter((node) => node.scope.length > 0);
  for (let left = 0; left < scoped.length; left += 1) {
    for (let right = left + 1; right < scoped.length; right += 1) {
      const a = scoped[left];
      const b = scoped[right];
      const area = sharedWriteArea(a.scope, b.scope);
      if (area === '') continue;
      const aBeforeB = collect(a.id).has(b.id);
      const bBeforeA = collect(b.id).has(a.id);
      if (aBeforeB || bBeforeA) continue;
      throw new WorkflowPlanError(
        `节点 ${a.id} 与 ${b.id} 的写作用域重叠（同一区域：${area}），但它们之间没有先后依赖——`
          + '并行改同一批文件会互相覆盖。二选一：给其中一个加 deps 指向另一个（串行），或把作用域改成不重叠。',
      );
    }
  }
  if (nodes.some((node) => node.scope.length === 0)) {
    warnings.push('有节点没写 scope：编排器无法判断并行冲突，请确认它们确实不写同一批文件。');
  }
  return warnings;
}

// ------------------------------------------------------------ 规划 ---

/**
 * 把一批节点合并进运行记录（保留已有节点的状态）。
 *
 * 规则：
 * - 同 id 的节点**保留状态 / sessionId / attempts / 交票 / 历史**，只更新标题、目标、验收判据、
 *   写作用域与依赖（改依赖会重算，依赖指向必须在本次 nodes 里）；
 * - 新 id 的节点从 `todo` 开始；
 * - **已开始过的节点（attempts > 0 或状态不是 todo）不允许从计划里消失** ——
 *   静默丢掉会让"做过的活"凭空消失。要先 `verb=node` + `reason=cancel` 显式取消。
 *
 * @param {object} run - 现有运行记录。
 * @param {object[]} nodesInput - 已通过 `validateNodes` 的节点。
 * @param {{ now: number }} options - 时间。
 * @returns {{run: object, warnings: string[], added: string[], updated: string[]}} 新运行与变化。
 * @throws {WorkflowPlanError} 试图丢弃已开始的节点时。
 */
export function mergePlan(run, nodesInput, { now }) {
  const existing = new Map((Array.isArray(run.nodes) ? run.nodes : []).map((node) => [node.id, node]));
  const incoming = new Map(nodesInput.map((node) => [node.id, node]));
  const dropped = [];
  for (const node of existing.values()) {
    if (incoming.has(node.id)) continue;
    if (node.attempts > 0 || node.state !== NODE_STATE.TODO) dropped.push(node.id);
  }
  if (dropped.length > 0) {
    throw new WorkflowPlanError(
      `这次计划里少了已经开始过的节点：${dropped.join(', ')}。`
        + '已经派发过的节点不能从计划里静默消失（那会让做过的活凭空消失）：'
        + '要么把它们保留在 nodes 里，要么先用 verb=node + reason=cancel 显式取消。',
    );
  }
  const warnings = [];
  const added = [];
  const updated = [];
  const nextNodes = [];
  for (const node of nodesInput) {
    const previous = existing.get(node.id);
    if (previous === undefined) {
      added.push(node.id);
      nextNodes.push(node);
      continue;
    }
    updated.push(node.id);
    const merged = cloneNode(previous);
    merged.title = node.title;
    merged.objective = node.objective;
    merged.acceptance = node.acceptance;
    merged.scope = node.scope;
    // 已经派发过的节点：描述性字段的改动**不会**影响已经在跑的那一轮，必须说清楚，
    // 否则模型会以为"我改了验收判据"，而执行会话手里还是旧任务书。
    const started = previous.attempts > 0 || previous.state !== NODE_STATE.TODO;
    if (started) {
      const changedAcceptance = JSON.stringify(previous.acceptance) !== JSON.stringify(node.acceptance);
      const changedScope = JSON.stringify(previous.scope) !== JSON.stringify(node.scope);
      const changedObjective = previous.objective !== node.objective;
      if (changedAcceptance || changedScope || changedObjective) {
        warnings.push(
          `节点 ${node.id} 已经派发过（第 ${previous.attempts} 次，状态 ${previous.state}）：`
            + '这次改的验收判据 / 写作用域 / 目标不会影响已经在跑的那一轮（执行会话手里的任务书是旧的）。'
            + '要让新判据生效，先 verb=node + reason=cancel 再重试。',
        );
      }
    }
    if (previous.state === NODE_STATE.RUNNING && JSON.stringify(previous.deps) !== JSON.stringify(node.deps)) {
      warnings.push(`节点 ${node.id} 正在跑，依赖改动不会影响已派发的那一轮。`);
    }
    merged.deps = node.deps;
    nextNodes.push(merged);
  }
  // 保持提交顺序（同 id 保留原位会更好读，但节点表顺序本身不重要；用提交顺序最可预期）。
  return {
    run: { ...run, nodes: nextNodes, updatedAt: now },
    warnings,
    added,
    updated,
  };
}

// ------------------------------------------------------------ 迁移 ---

/**
 * 执行一次合法状态迁移（**唯一入口**）。
 *
 * @param {object} node - 节点。
 * @param {string} to - 目标状态。
 * @param {{ reason?: string, at: number }} options - 原因与时间。
 * @returns {object} 新节点（不改入参）。
 * @throws {Error} 迁移不在 `NODE_TRANSITIONS` 里时（消息说明当前状态与合法下一步）。
 */
export function applyTransition(node, to, { reason = '', at }) {
  const allowed = NODE_TRANSITIONS[node.state] ?? [];
  if (!allowed.includes(to)) {
    throw new Error(
      `节点 ${node.id} 不能从 ${node.state} 迁到 ${to}：合法下一步是 ${allowed.length === 0 ? '（终态，无）' : allowed.join(' / ')}。`,
    );
  }
  const next = cloneNode(node);
  next.state = to;
  next.history = [
    ...next.history,
    { from: node.state, to, reason: String(reason ?? '').slice(0, 200), at },
  ].slice(-LIMITS.MAX_HISTORY);
  if (to === NODE_STATE.DONE || to === NODE_STATE.FAILED || to === NODE_STATE.CANCELLED) {
    next.endedAt = at;
  }
  return next;
}

/**
 * 派发：`todo → running`，记 sessionId、次数 +1。
 *
 * @param {object} node - 节点。
 * @param {{ sessionId: string, at: number, reason?: string }} options - 派发结果。
 * @returns {object} 新节点。
 */
export function applyDispatch(node, { sessionId, at, reason = 'dispatch' }) {
  const next = applyTransition(node, NODE_STATE.RUNNING, { reason, at });
  next.sessionId = typeof sessionId === 'string' && sessionId !== '' ? sessionId : null;
  next.attempts = node.attempts + 1;
  next.dispatchedAt = at;
  next.endedAt = null;
  return next;
}

/**
 * 交票：按 `report.status` 迁移（completed→done / failed→failed / blocked→needs_attention）。
 *
 * **这是唯一的"完成"通道**：回合结束本身不产生完成。
 *
 * @param {object} node - 节点（必须处于 running）。
 * @param {object} report - 已清洗的交票（`sanitizeReport` 的产物）。
 * @param {{ at: number }} options - 时间。
 * @returns {object} 新节点。
 */
export function applyReport(node, report, { at }) {
  const to = REPORT_NODE_STATE[report.status];
  if (to === undefined) {
    throw new Error(`未知的交票状态：${String(report?.status)}（合法值：completed / failed / blocked）。`);
  }
  const next = applyTransition(node, to, { reason: `report:${report.status}`, at });
  next.report = { ...report, outputs: { ...report.outputs } };
  return next;
}

/**
 * 重试：failed / needs_attention / interrupted → todo（清空本次交票与会话绑定）。
 *
 * @param {object} node - 节点。
 * @param {{ at: number, reason?: string }} options - 时间与原因。
 * @returns {object} 新节点。
 */
export function applyRetry(node, { at, reason = 'retry' }) {
  const next = applyTransition(node, NODE_STATE.TODO, { reason, at });
  next.report = null;
  next.sessionId = null;
  next.dispatchedAt = null;
  next.endedAt = null;
  return next;
}

/**
 * 取消一个未结束节点。
 *
 * @param {object} node - 节点。
 * @param {{ at: number, reason?: string }} options - 时间与原因。
 * @returns {object} 新节点。
 * @throws {Error} 节点已是终态时。
 */
export function applyCancel(node, { at, reason = 'cancel' }) {
  if (isTerminalNode(node)) {
    throw new Error(`节点 ${node.id} 已经结束（${node.state}），无法取消。`);
  }
  return applyTransition(node, NODE_STATE.CANCELLED, { reason, at });
}

/**
 * 对账：把"running 但执行会话已不在"的节点标成 interrupted。
 *
 * @param {object} node - 节点。
 * @param {{ at: number, reason?: string }} options - 时间与原因。
 * @returns {object} 新节点。
 */
export function applyInterrupted(node, { at, reason = 'session gone' }) {
  const next = applyTransition(node, NODE_STATE.INTERRUPTED, { reason, at });
  next.endedAt = at;
  return next;
}

/**
 * 需要人看一眼（`running → needs_attention`）。
 *
 * 用在**回合结束了但没有合法交票**时：它既不是完成，也不一定是失败，所以单独一个状态，
 * 由人/编排器决定 `retry` 还是 `cancel`。
 *
 * @param {object} node - 节点。
 * @param {{ at: number, reason?: string }} options - 时间与原因。
 * @returns {object} 新节点。
 */
export function applyAttention(node, { at, reason = 'turn/end without a valid report' }) {
  const next = applyTransition(node, NODE_STATE.NEEDS_ATTENTION, { reason, at });
  next.endedAt = at;
  return next;
}

/**
 * 替换运行里的一个节点。
 *
 * @param {object} run - 运行记录。
 * @param {object} node - 新节点。
 * @param {number} now - 时间。
 * @returns {object} 新运行。
 * @throws {Error} 节点不存在时。
 */
export function replaceNode(run, node, now) {
  const index = run.nodes.findIndex((row) => row.id === node.id);
  if (index < 0) throw new Error(`节点不存在：${node.id}`);
  const nodes = [...run.nodes];
  nodes[index] = node;
  return { ...run, nodes, updatedAt: now };
}

/**
 * 按 id 找节点。
 *
 * @param {object} run - 运行记录。
 * @param {string} id - 节点 id。
 * @returns {object | null} 节点或 null。
 */
export function findNode(run, id) {
  if (typeof id !== 'string' || id === '') return null;
  return (Array.isArray(run?.nodes) ? run.nodes : []).find((node) => node.id === id) ?? null;
}

/**
 * 按 id 找节点并断言存在。
 *
 * @param {object} run - 运行记录。
 * @param {unknown} id - 节点 id。
 * @returns {object} 节点。
 * @throws {Error} 不存在时（消息列出可用 id）。
 */
export function requireNode(run, id) {
  const node = findNode(run, isNodeId(id) ? id : '');
  if (node === null) {
    const available = (Array.isArray(run?.nodes) ? run.nodes : []).map((row) => row.id).slice(0, 20);
    throw new Error(`节点不存在：${String(id)}。当前运行里的节点：${available.length === 0 ? '（空）' : available.join(', ')}。`);
  }
  return node;
}

/**
 * 运行是否还有未结束节点。
 *
 * @param {object} run - 运行记录。
 * @returns {boolean} 是否还有未结束节点。
 */
export function hasOpenNodes(run) {
  return (Array.isArray(run?.nodes) ? run.nodes : []).some(isOpenNode);
}

/**
 * 当前模式是否允许"收到事件后自动推进"。
 *
 * @param {object} run - 运行记录。
 * @returns {boolean} 是否自动推进。
 */
export function autoAdvances(run) {
  return run?.mode === RUN_MODE.AUTO || run?.mode === RUN_MODE.CHECKPOINT;
}
