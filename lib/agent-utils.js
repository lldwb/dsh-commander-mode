/**
 * 模式行通用的小工具（3.0.0）。
 *
 * 这两个函数原来分别住在 `lib/dispatch-gate.js`（已随自建任务跟进系统一起删除）。
 * 它们是**与工单无关**的纯谓词，所以挪到这里保留：
 *
 * - {@link sessionIdOf}：从 agent 上读会话 id（到处在用）；
 * - {@link isNewWorkTool} / {@link NEW_WORK_TOOLS}：判断一次工具调用是不是「要新建工作」，
 *   供「派活前先建树」的时间线提醒使用。
 *
 * @module dsh-commander-mode/lib/agent-utils
 */

/**
 * 「新建工作」的派发工具（不含 `send_message`：那是给已有下级派活/续做，不是新建）。
 *
 * `subagent_<id>`（名册生成的一次性专家）按前缀识别。`subagent` / `subagent_fork` 是
 * 仅有的两个具名建人工具；官方不再提供一次性扇出工具。
 */
export const NEW_WORK_TOOLS = Object.freeze(['subagent', 'subagent_fork']);

/**
 * 读 agent 的会话 id。
 *
 * @param {unknown} agent - 任意 agent。
 * @returns {string | undefined} 会话 id；读不到返回 `undefined`。
 */
export function sessionIdOf(agent) {
  try {
    const id = agent?.session?.id;
    if (typeof id !== 'string' || id.trim() === '') return undefined;
    return id;
  } catch {
    return undefined;
  }
}

/**
 * 这次工具调用是不是「要新建工作」。
 *
 * 用于「派活前先建树」提醒：只有在真的要新建下级时提醒才有意义。
 *
 * @param {unknown} name - 工具名。
 * @returns {boolean} 是否新建工作。
 */
export function isNewWorkTool(name) {
  if (typeof name !== 'string' || name === '') return false;
  if (NEW_WORK_TOOLS.includes(name)) return true;
  return name.startsWith('subagent_');
}
