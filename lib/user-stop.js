/**
 * 「这一轮是不是**用户**自己停的」判定。
 *
 * ## 为什么必须区分
 *
 * 退化看门狗与监督器的提醒都会在回合进行/收尾时动作（`agent.cancel` + `agent.followup`）。
 * 如果用户刚刚点了停止，插件再补一条 followup，表现就是「我停了，它又动了一下」——
 * 用户明确要求：**用户触发的停止，不许调用指挥官的看门狗**。
 *
 * ## 判据来源
 *
 * 运行时 `AgentCancelCause` 是一个封闭 union：
 *
 * ```ts
 * { kind: 'user' } | { kind: 'parent' } | { kind: 'hook'; reason: string } | { kind: 'disposed' }
 * ```
 *
 * 用户点停止 → `cancel({ kind: 'user' })` → 落盘的 `turn/end.reason` 形如
 * `{ kind: 'aborted', reason: { kind: 'user' } }`。
 * 其它来源（谷峰暂停、退化看门狗自己、父会话取消）都不是 `user`，不能误判。
 *
 * @module dsh-commander-mode/lib/user-stop
 */

/**
 * 一条 `turn/end` 的 reason 是不是「用户主动停止」。
 *
 * 同时接受两种等价写法：
 * - `{ kind: 'aborted', reason: { kind: 'user' } }`（运行时归一化后的形态）；
 * - `{ kind: 'aborted', reason: 'user' }`（少数调用方直接给字符串）。
 *
 * @param {{ kind?: string, reason?: unknown } | undefined} reason - `turn/end` 的 reason。
 * @returns {boolean} 用户主动停止则为 true。
 */
export function isUserStop(reason) {
  if (reason === null || typeof reason !== 'object') return false;
  if (reason.kind !== 'aborted') return false;
  const cause = reason.reason;
  if (cause === 'user') return true;
  return cause !== null && typeof cause === 'object' && cause.kind === 'user';
}

/**
 * 用户停止后的静默窗口（毫秒）。
 *
 * 1.79.0：默认改为 **`Infinity`** —— 用户停手后**一直静默**，直到用户自己发下一条消息
 * （由 `resume(sessionId)` 解除）。理由：停止是明确意图，插件过一会儿自己恢复活动会让
 * 用户觉得「我停了它又动起来」。显式传有限值可退回按时间窗的行为（测试用）。
 */
export const USER_STOP_QUIET_MS = Infinity;

/**
 * 用户停止记录器：记住「某会话最近一次被用户停止的时间」。
 *
 * 为什么按会话而不是按回合：`agent/assistant-stream` 与收尾钩子拿不到可靠的回合号，
 * 而用户停手后的行为窗口只有几十秒——按时间窗判足够，也不会因为号码错位而漏判。
 */
export function createUserStopRegistry() {
  /** @type {Map<string, number>} sessionId → 最后一���用户停止的时间 */
  const lastStopAt = new Map();

  return {
    /**
     * 记一次用户停止。
     *
     * @param {string} sessionId - 会话 id。
     * @param {number} [at] - 时间戳（默认当前时间）。
     * @returns {void}
     */
    mark(sessionId, at = Date.now()) {
      if (typeof sessionId !== 'string' || sessionId === '') return;
      lastStopAt.set(sessionId, at);
      // 防止长期运行把 Map 撑大：超过 512 条时清掉最老的。
      if (lastStopAt.size > 512) {
        const oldest = [...lastStopAt.entries()].sort((a, b) => a[1] - b[1])[0];
        if (oldest !== undefined) lastStopAt.delete(oldest[0]);
      }
    },

    /**
     * 该会话是否处在「用户刚停手」的静默窗口里。
     *
     * @param {string} sessionId - 会话 id。
     * @param {number} [now] - 当前时间。
     * @param {number} [windowMs] - 静默窗口（默认 {@link USER_STOP_QUIET_MS}）。
     * @returns {boolean} 在窗口内则 true（看门狗应闭嘴）。
     */
    isQuiet(sessionId, now = Date.now(), windowMs = USER_STOP_QUIET_MS) {
      if (typeof sessionId !== 'string' || sessionId === '') return false;
      const at = lastStopAt.get(sessionId);
      if (at === undefined) return false;
      // 1.79.0：默认窗口改为「无限期」，靠 resume()（用户下一条消息）解除。
      if (!Number.isFinite(windowMs)) return true;
      return now - at < windowMs;
    },

    /** 清空（测试/卸载用）。 */
    clear() {
      lastStopAt.clear();
    },

    /**
     * 1.79.0：**用户重新开口 → 解除静默**。
     *
     * 语义改成「用户停手后就一直静默，直到用户自己再说一句话」，而不是固定 60 秒。
     * 理由（用户要求）：停止是用户的明确意图，插件替它自己恢复活动不符合预期——
     * 「我停了它过一分钟又自己动起来」比「它一直不说话」更像故障。
     *
     * @param {string} sessionId - 会话 id。
     * @returns {void}
     */
    resume(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return;
      lastStopAt.delete(sessionId);
    },
  };
}
