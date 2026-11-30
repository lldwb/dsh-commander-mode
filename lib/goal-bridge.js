/**
 * **目标桥**：只读地读一次 goal 的当前状态，供监督器给建议。
 *
 * ## 为什么只读
 *
 * goal（目标）属于宿主/模型自己的状态机，写入入口是 `update_goal`。插件替模型改 goal
 * 会绕过模型的判断（它可能知道一些插件看不到的上下文），而且 goal 的 `blocked` 语义要求
 * 模型自己写清阻塞原因。所以这里**只读**：读出 `{ phase, roundsStarted, ... }`，
 * 由监督器以 `context` 动作给出"建议标 blocked / complete"，实际写不写由模型决定。
 *
 * ## 降级
 *
 * 没有 `goals` 服务（精简部署 / 非 goal 会话）时 `readGoal()` 返回 `undefined`，
 * 整条链（规则 9/10）自然跳过——绝不因为读不到 goal 让监督器报错。
 *
 * @module dsh-commander-mode/lib/goal-bridge
 */

import { minTaskStateSet } from './supervisor-rules.js';

/**
 * 读并归一化当前的 goal。
 *
 * 调用签名固定为 `{ getService, agent }`（`lib/task-sources.js` 的 `collectSources` 也这样调）：
 * `getService('goals')` 返回服务实例（可能 `undefined`），`agent` 是当前 agent。
 *
 * @param {object} [input] - 输入。
 * @param {(name: string) => object | undefined} [input.getService] - 服务读取器。
 * @param {unknown} [input.agent] - 当前 agent（goal 按 agent 归属）。
 * @returns {object | undefined} 归一化的 GoalView；读不到返回 `undefined`。
 */
export function readGoal({ getService, agent } = {}) {
  try {
    if (typeof getService !== 'function') return undefined;
    const service = getService('goals');
    if (service === null || service === undefined) return undefined;
    if (typeof service.get !== 'function') return undefined;
    const raw = service.get(agent);
    if (raw === null || raw === undefined || typeof raw !== 'object') return undefined;
    return normalizeGoal(raw);
  } catch {
    return undefined;
  }
}

/**
 * 把运行时的 goal 记录归一化成监督器用的形状。
 *
 * 运行时的字段名在不同版本里略有差异（`phase` / `status`、`roundsStarted` / `rounds`），
 * 这里做一次**只读归一**：两个名字都认，认不出就留 `null`——不猜、不编。
 *
 * @param {object} raw - 原始 goal。
 * @returns {object} 归一化 GoalView。
 */
function normalizeGoal(raw) {
  const phase = typeof raw.phase === 'string' ? raw.phase : (typeof raw.status === 'string' ? raw.status : null);
  const roundsStarted = Number.isFinite(raw.roundsStarted)
    ? raw.roundsStarted
    : (Number.isFinite(raw.rounds) ? raw.rounds : 0);
  return {
    id: typeof raw.id === 'string' ? raw.id : null,
    revision: Number.isFinite(raw.revision) ? raw.revision : 0,
    objective: typeof raw.objective === 'string' ? raw.objective : '',
    phase,
    roundsStarted,
    maxGoalRounds: Number.isFinite(raw.maxGoalRounds) ? raw.maxGoalRounds : null,
    activation: typeof raw.activation === 'string' ? raw.activation : null,
    blockedReason: typeof raw.blockedReason === 'string' ? raw.blockedReason : null,
  };
}

/**
 * 渲染一行目标状态。
 *
 * @param {object | undefined} goal - 归一化 GoalView。
 * @returns {string} 一行文本；没有 goal 时 `''`。
 */
export function renderGoalLine(goal) {
  try {
    if (goal === null || goal === undefined || typeof goal !== 'object') return '';
    const objective = clipText(typeof goal.objective === 'string' ? goal.objective.trim() : '', 60);
    const phase = typeof goal.phase === 'string' && goal.phase !== '' ? goal.phase : 'unknown';
    const rounds = Number.isFinite(goal.roundsStarted) ? goal.roundsStarted : 0;
    const limit = Number.isFinite(goal.maxGoalRounds) ? `/${goal.maxGoalRounds}` : '';
    return `目标：${objective === '' ? '（没有描述）' : objective}（${phase}，第 ${rounds}${limit} 轮）`;
  } catch {
    return '';
  }
}

/**
 * 根据 goal + 任务登记册给出建议（`goal-progress-stalled` / `goal-completable`）。
 *
 * 只产出建议对象，**不写 goal**：写入由模型自己用 `update_goal` 完成。
 *
 * @param {object} [input] - 输入。
 * @param {object | undefined} [input.goal] - 归一化 GoalView。
 * @param {object[]} [input.tasks] - 任务登记册快照。
 * @param {object | null | undefined} [input.monitor] - `goalMonitor` 快照。
 * @param {number} [input.now] - 当前时间戳（保留，便于将来做时间窗口；当前不参与判定）。
 * @returns {Array<{ code: string, detail: string }>} 建议列表（可能为空）。
 */
export function goalSuggestions({ goal, tasks, monitor, now } = {}) {
  try {
    if (goal === null || goal === undefined || typeof goal !== 'object') return [];
    if (goal.phase !== 'active') return [];
    const rows = Array.isArray(tasks) ? tasks.filter((task) => task !== null && typeof task === 'object') : [];
    const suggestions = [];

    const unchangedRounds = Number.isFinite(monitor?.unchangedRounds) ? monitor.unchangedRounds : 0;
    if (unchangedRounds >= 3) {
      suggestions.push({
        code: 'goal-progress-stalled',
        detail: `目标连续 ${unchangedRounds} 轮没有进展：如果确实被外部条件卡住，建议调用 \`update_goal\` 标 \`blocked\` 并写明阻塞原因。`,
      });
    }
    if (rows.length > 0 && minTaskStateSet(rows)) {
      suggestions.push({
        code: 'goal-completable',
        detail: `目标下的 ${rows.length} 项任务都已是终态、done 的验收与证据齐：建议调用 \`update_goal\` 标 \`complete\`。`,
      });
    }
    void now;
    return suggestions;
  } catch {
    return [];
  }
}

/**
 * 推进 goal 监视器（每个 tick 一次）。
 *
 * `signature` = 任务 `id:state` 序列的稳定摘要；与上一份相同则 `unchangedRounds + 1`，
 * 不同则清零。`rounds` 只增不清（表示"这个 goal 被看了多少轮"）。
 *
 * @param {object} [input] - 输入。
 * @param {object | null | undefined} [input.monitor] - 上一份监视器。
 * @param {object | undefined} [input.goal] - 归一化 GoalView（可能读不到）。
 * @param {object[]} [input.tasks] - 任务登记册快照。
 * @param {number} [input.now] - 当前时间戳。
 * @returns {{ goalId: string|null, revision: number, rounds: number, signature: string, unchangedRounds: number, at: number }} 新监视器。
 */
export function nextGoalMonitor({ monitor, goal, tasks, now } = {}) {
  const at = Number.isFinite(now) ? now : 0;
  const rows = Array.isArray(tasks) ? tasks.filter((task) => task !== null && typeof task === 'object' && typeof task.id === 'string') : [];
  const signature = taskSignature(rows);
  const previous = monitor !== null && typeof monitor === 'object' ? monitor : undefined;
  const previousRounds = Number.isFinite(previous?.rounds) ? previous.rounds : 0;
  const rounds = previousRounds + 1;

  if (goal === null || goal === undefined || typeof goal !== 'object') {
    return { goalId: null, revision: 0, rounds, signature, unchangedRounds: 0, at };
  }

  const goalId = typeof goal.id === 'string' ? goal.id : null;
  const revision = Number.isFinite(goal.revision) ? goal.revision : 0;
  const sameGoal = previous !== undefined && previous.goalId === goalId && goalId !== null;
  const sameSignature = sameGoal && typeof previous?.signature === 'string' && previous.signature === signature;
  const unchangedRounds = sameSignature && Number.isFinite(previous?.unchangedRounds) ? previous.unchangedRounds + 1 : 0;
  return { goalId, revision, rounds, signature, unchangedRounds, at };
}

/**
 * 任务快照的稳定摘要（`id:state` 序列 → 长度 + FNV-1a 哈希）。
 *
 * 为什么用摘要而不是整串：任务可能有上百个，整串比一次就会让监视器快照变得很大；
 * 而这里只需要回答"变没变"，哈希足够。用 FNV-1a 是为了**跨进程稳定**（普通对象哈希不稳定）。
 *
 * @param {object[]} tasks - 任务数组。
 * @returns {string} 摘要。
 */
function taskSignature(tasks) {
  const text = tasks
    .map((task) => `${task.id}:${typeof task.state === 'string' ? task.state : ''}`)
    .sort()
    .join('|');
  return `${text.length}:${fnv1a(text).toString(16)}`;
}

/**
 * FNV-1a 32 位哈希（稳定、无依赖）。
 *
 * @param {string} text - 输入。
 * @returns {number} 哈希值。
 */
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** 截断文本并加省略号。 */
function clipText(text, max) {
  const value = typeof text === 'string' ? text : '';
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}
