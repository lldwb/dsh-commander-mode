/**
 * 「子会话 → 指挥者根会话」的解析（1.97.0）。
 *
 * ## 为什么需要它
 *
 * 任务登记册按**指挥者会话**分区（`ledger.getTask(taskId, sessionId)` 会校验归属）。
 * 执行者（小组长 / 子智能体）的 `commander_ticket_report` 要把回报写进登记册，但它自己
 * 只有子会话 id——必须先沿 `parentSession` 链上溯到根，否则会得到「任务不属于当前会话」。
 *
 * ## 上溯来源（按优先级）
 *
 * 1. 当前 agent 的 `session.header.parentSession`（运行时保证可读）；
 * 2. `getAgent(id)?.session?.header.parentSession`（活着的祖先）；
 * 3. `sessionParents` 映射（`subagent/end` 与 `rememberSessionTree` 攒出来的冷祖先兜底）。
 *
 * ## 边界：读不到就返回 undefined
 *
 * 这是**写路径**的前置条件，调用方必须 fail-closed（不猜一个会话去写账）。因此
 * 成环、超过 `maxDepth`、header 抛错、祖先链断掉都返回 `undefined`。
 *
 * @module dsh-commander-mode/lib/root-session
 */

/** 默认最大上溯层数（三层指挥链 + 余量；超过按异常处理，不猜）。 */
export const ROOT_SESSION_MAX_DEPTH = 8;

/**
 * 解析一个 agent 所属的**根会话** id。
 *
 * @param {object} input - 输入。
 * @param {object} [input.agent] - 发起调用的 agent（读它自己的 header）。
 * @param {string} [input.sessionId] - 调用者的会话 id（缺省时返回 undefined）。
 * @param {Map<string, string>} [input.sessionParents] - 子会话 → 父会话映射（可缺）。
 * @param {(id: string) => object | undefined} [input.getAgent] - 按会话 id 取活 agent（可缺）。
 * @param {(id: string) => boolean | undefined} [input.isRootSession] - 判定某会话是否为已知根；
 *   返回 `false` 表示"没有父会话但它不是根"（断链 / 冷祖先），本函数返回 `undefined`；
 *   返回 `undefined` 表示无法判定，按根接受（兼容未提供该判定的调用方）。
 * @param {number} [input.maxDepth] - 最大上溯层数（默认 {@link ROOT_SESSION_MAX_DEPTH}）。
 * @returns {string | undefined} 根会话 id；读不到 / 断链 / 成环 / 超深时 undefined。
 */
export function resolveRootSessionId({
  agent,
  sessionId,
  sessionParents,
  getAgent,
  isRootSession,
  maxDepth = ROOT_SESSION_MAX_DEPTH,
} = {}) {
  try {
    const start = typeof sessionId === 'string' && sessionId !== '' ? sessionId : undefined;
    if (start === undefined) return undefined;
    const depthLimit = Number.isSafeInteger(maxDepth) && maxDepth > 0 ? maxDepth : ROOT_SESSION_MAX_DEPTH;

    /** 取某个会话的父会话 id；读不到返回空串。 */
    const parentOf = (id) => {
      let header;
      if (id === start) {
        header = agent?.session?.header;
      } else if (typeof getAgent === 'function') {
        header = getAgent(id)?.session?.header;
      }
      const fromHeader = typeof header?.parentSession === 'string' ? header.parentSession : '';
      if (fromHeader !== '') return fromHeader;
      if (sessionParents !== undefined && sessionParents !== null && typeof sessionParents.get === 'function') {
        const fromMap = sessionParents.get(id);
        return typeof fromMap === 'string' ? fromMap : '';
      }
      return '';
    };

    let current = start;
    const seen = new Set([current]);
    for (let depth = 0; depth < depthLimit; depth += 1) {
      const parent = parentOf(current);
      if (parent === '') {
        // 没有父会话：可能是根，也可能是断链（冷祖先没进 sessionParents）。
        // 有 isRootSession 判定时，明确不是根就 fail-closed；返回 undefined 视为无法判定、按根接受。
        if (typeof isRootSession === 'function') {
          const verdict = isRootSession(current);
          if (verdict === false) return undefined;
        }
        return current;
      }
      if (seen.has(parent)) return undefined; // 成环：拒绝猜
      seen.add(parent);
      current = parent;
    }
    return undefined; // 超深：拒绝猜
  } catch {
    return undefined;
  }
}
