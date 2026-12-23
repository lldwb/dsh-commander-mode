/**
 * 指挥官（非委派根 agent）的**工具允许清单**。
 *
 * 4.0.0：边界从「黑名单 + 启动时一次 restrict 快照」改为**每次调用前的 allow-list**。
 * 不在清单里的工具（包括 skill 动态带出的执行工具、cua_run_code、office/ssh 等）在
 * `tools/pre-execute` 直接拒绝。清单只包含「安排任务、读状态、派发/沟通」需要的工具。
 *
 * @module dsh-commander-mode/lib/commander-allowlist
 */

export const COMMANDER_ALLOWED_TOOLS = Object.freeze([
  // 与用户交互 / 方法手册
  'skill',
  'ask_user_question',
  // 计划与进度唯一账本（官方 Timeline）
  'timeline_tree',
  'timeline_tasks',
  'timeline_pull',
  'timeline_read',
  'timeline_reply',
  // 团队任务板：只作为协作/派发视图（写 claim/complete 仍受 evaluateBoardWrite 限制）
  'team_task_create',
  'team_task_list',
  'team_task_get',
  'team_task_update',
  // 派发与沟通
  'subagent',
  'subagent_fork',
  'send_message',
  'list_agents',
  'interrupt_agent',
  'list_subagent_models',
]);

/**
 * 判断工具名是否在指挥官允许清单内。
 * @param {unknown} name - 工具名。
 * @returns {boolean} 是否允许。
 */
export function isCommanderToolAllowed(name) {
  return typeof name === 'string' && COMMANDER_ALLOWED_TOOLS.includes(name);
}

/**
 * 生成拒绝文案：让模型知道能做什么、去哪做。
 * @param {string} name - 被拒绝的工具名。
 * @returns {{ kind: 'deny', reason: string }} 拒绝决策。
 */
export function commanderAllowDenial(name) {
  return {
    kind: 'deny',
    reason: [
      `指挥官只负责安排任务，不能调用 \`${name}\`。`,
      '你的职责是：明确目标与验收 → 用 `timeline_*` 建计划 → **直接**用 `subagent` / `send_message` 派给小组长（不要请用户确认计划）→ 读状态与验收结论。',
      '具体方案、源码核对、命令执行、文件修改和工具调用全部交给小组长；不要在指挥官会话里亲自执行。',
      '不要换通道：需要小组长就用 `subagent` / `send_message`；一次性专家与 workflow 只给小组长用。',
      `允许的工具：${COMMANDER_ALLOWED_TOOLS.join('、')}。`,
    ].join('\n'),
  };
}
