/**
 * 4.0.0：活跃团队 / 任务预算与消息去重（纯函数）。
 *
 * 与 `maxTeammates` / `maxFanoutPerLead`（累计创建上限）互补：
 * - active leads：当前正在运行（`agent.status === 'running'`）的直属小组长；
 * - open timeline leaves：尚未 done/retired 的叶子任务；
 * - open board tasks：pending / in_progress 的团队任务板条目。
 */

export function isLeafTask(task, tasks) {
  return !tasks.some((child) => child !== task && child.parent === task.id && child.status !== 'retired');
}

/** 统计所有树里未完成叶子数（空树不计）。 */
export function countOpenTimelineLeaves(state) {
  const trees = Array.isArray(state?.view?.trees) ? state.view.trees : [];
  let count = 0;
  for (const tree of trees) {
    const tasks = Array.isArray(tree?.tasks) ? tree.tasks : [];
    for (const task of tasks) {
      if (!isLeafTask(task, tasks)) continue;
      if (!['done', 'retired'].includes(task.status)) count += 1;
    }
  }
  return count;
}

/**
 * 这批 `timeline_tasks` 参数是否新增/重新打开未完成叶子。
 * @param {object} state - timeline.stateOf(session)。
 * @param {object} args - 工具参数。
 * @returns {boolean} 是否增加未完成叶子。
 */
export function timelineArgsAddOpenLeaf(state, args) {
  const patches = Array.isArray(args?.tasks) ? args.tasks : [];
  if (patches.length === 0) return false;
  const trees = Array.isArray(state?.view?.trees) ? state.view.trees : [];
  const existing = new Map();
  for (const tree of trees) {
    for (const task of Array.isArray(tree?.tasks) ? tree.tasks : []) existing.set(task.id, task);
  }
  for (const patch of patches) {
    if (patch === null || typeof patch !== 'object') continue;
    const id = typeof patch.id === 'string' ? patch.id : '';
    if (id === '') continue;
    const before = existing.get(id);
    if (before === undefined) {
      // 新任务：只有在显式 retired/done 时不算未完成叶子（没有子任务时默认是叶子）。
      if (patch.status === 'retired' || patch.status === 'done') continue;
      // 未给 title 的更新是无效调用，交给运行时校验；这里不额外拦截。
      if (typeof patch.title === 'string' && patch.title.trim() !== '') return true;
      if (patch.parent !== undefined || patch.description !== undefined || patch.status !== undefined) return true;
      continue;
    }
    if (before.status === 'retired' && patch.status !== undefined && patch.status !== 'retired') return true;
  }
  return false;
}

/** 统计未关闭（pending / in_progress）的任务板条目。 */
export function countOpenBoardTasks(tasks) {
  const list = Array.isArray(tasks) ? tasks : [];
  return list.filter((task) => task?.status === 'pending' || task?.status === 'in_progress').length;
}

/**
 * 统计当前活跃小组长：**正在运行**的直属下级。
 *
 * 5.7.0：旧口径把 `agents.list()` 里所有直属下级（含已 idle / 已退出的历史小组长）都算活跃，
 * 长会话建到上限后永久不能新建小组长，迫使指挥官把新独立线塞进现有小组长的串行队列——
 * 这是「任务不会主动并发」的机械原因之一（现场：已退出的 doc-publisher 仍占活跃名额）。
 * 空闲小组长随时可用 `send_message` 复用，不需要占活跃名额；并发真正的约束是宿主
 * `maxActiveSubagents` 与当前正在跑的回合数。
 */
export function collectActiveLeadIds({ agents = [], parentSessionId } = {}) {
  const active = new Set();
  for (const agent of Array.isArray(agents) ? agents : []) {
    const header = agent?.session?.header;
    if (header?.parentSession !== parentSessionId) continue;
    if (typeof agent?.id !== 'string' || agent.id === '') continue;
    if (agent?.status !== 'running' && agent?.activity !== 'running') continue;
    active.add(agent.id);
  }
  return active;
}

export function buildOpenTaskBudgetDenial({ limit, current, tool }) {
  return {
    kind: 'deny',
    reason: [
      `**活跃任务预算已满**：当前有 ${current} 个打开任务，上限 ${limit}（由 \`maxOpenTasks\` / \`maxOpenBoardTasks\` 控制）。`,
      `不能继续用 \`${tool}\` 新增工作。`,
      '下一步：收口并关闭已完成/过期任务（超期任务会由清理器自动归档），或复用现有小组长/现有任务；确需更多并行时请用户调大配置。',
    ].join('\n'),
  };
}

export function buildActiveLeadBudgetDenial({ limit, current, activeIds = [], tool }) {
  return {
    kind: 'deny',
    reason: [
      `**活跃小组长预算已满**：当前正在运行 ${current} 位，上限 ${limit}（\`maxActiveLeads\`；只统计正在运行的小组长，已空闲的不占名额）。`,
      `不能再通过 \`${tool}\` 新建小组长。`,
      activeIds.length > 0 ? `当前在跑名单：${activeIds.slice(0, 8).join('、')}${activeIds.length > 8 ? '…' : ''}。` : '',
      '下一步：先把新独立线建好任务并等待在跑小组长结算（结算通知会唤醒你，不要轮询）；已有空闲小组长可直接 `send_message` 复用；或请用户在设置里调大 `maxActiveLeads`。',
    ].filter(Boolean).join('\n'),
  };
}

/** 单个回合允许的主动派发消息上限（防一台回合里无限催办/分派）。 */
// 5.7.0：12 → 24。多线并行时一回合里要向 5–6 位小组长分别派活/补充约束，12 条会被打断
// （现场 session-63e55a6e 连续 5 次被拒，模型误以为新回合会重置）。
export const MAX_DISPATCH_MESSAGES_PER_TURN = 24;

export function buildMessageBudgetDenial({ count, limit = MAX_DISPATCH_MESSAGES_PER_TURN }) {
  return {
    kind: 'deny',
    reason: [
      `**本回合派发消息已达上限**：已发 ${count} 条 \`send_message\`，上限 ${limit}。`,
      '先等下级结算或把剩余工作合并成一次派发；不要用重复催办代替等待，也不要拆成刷屏消息。',
      '确需提高预算时由用户调整配置或拆成下一回合。',
    ].join('\n'),
  };
}
