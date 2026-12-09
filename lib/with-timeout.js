/**
 * 给任意 Promise 加一个**硬超时**，并记住「这个会话的子树读取很慢」。
 *
 * ## 为什么需要它
 *
 * 判定「这张任务派出去的下级还有没有在跑」要读 `subagents.listDescendants()`。
 * 运行时对每个节点走 `sessionQuery.observeSession()`：**冷会话**要整读并重放校验整份日志
 * （实测大工程的工作区有 840+ 会话 / 760MB 日志，单份最大 24MB），一次调用几十秒起步。
 *
 * 门禁/对账是**辅助判定**，不能把工具调用或会话卡住几十秒。所以：
 * 1. `withTimeout()` 给读取加硬超时，超时按「读不到」处理（调用方 fail-open）；
 * 2. `markSlowSession()` 记住这个会话**慢过**，`SLOW_SESSION_TTL_MS` 内不再尝试
 *    —— 否则同一回合里每次 done / 每次对账都要再付一次超时。
 *
 * 计时器 `unref()`：超时器不会拖住进程退出。
 *
 * @module dsh-commander-mode/lib/with-timeout
 */

/**
 * 读子代理后代列表的默认超时（毫秒）。
 *
 * 2.5 秒对一个「读日志」的辅助判定足够宽：正常的小树在毫秒级返回；超过它说明碰到了
 * 冷会话大日志，宁可本次不拦，也不要让 `commander_ticket_update` 卡住。
 */
export const LIST_DESCENDANTS_TIMEOUT_MS = 2500;

/** 慢会话的冷却时长：这段时间内直接跳过子树读取（按「读不到」处理）。 */
export const SLOW_SESSION_TTL_MS = 60_000;

/**
 * 读**直属子目录**的超时（1.96.1）。
 *
 * 只读根会话一个观察（`sessionQuery.observeSession()` 的 `subagentCatalog` 投影），
 * 比递归 `listDescendants()` 便宜一个数量级；5 秒是给大日志冷启动留的余量。
 */
export const BRANCH_SEED_TIMEOUT_MS = 5_000;

/**
 * 额度基线读取失败后的冷却（1.96.1）。
 *
 * 失败时硬门禁会**拒绝新建**（不再 fail-open），冷却期内的请求直接按「基线未知」拒绝，
 * 避免每次派发都付一次超时；30 秒后自动重试。
 */
export const BRANCH_SEED_FAILURE_COOLDOWN_MS = 30_000;

/** @type {Map<string, number>} sessionId → 冷却截止时间 */
const slowSessions = new Map();

/**
 * 这个会话最近的子树读取是不是「已知很慢」。
 *
 * @param {string} sessionId - 会话 id。
 * @param {number} [now] - 当前时间（测试注入）。
 * @returns {boolean} true = 冷却期内，调用方应直接按「读不到」处理。
 */
export function isSlowSession(sessionId, now = Date.now()) {
  if (typeof sessionId !== 'string' || sessionId === '') return false;
  const until = slowSessions.get(sessionId);
  if (until === undefined) return false;
  if (Number(now) >= until) {
    slowSessions.delete(sessionId);
    return false;
  }
  return true;
}

/**
 * 记住「这个会话的子树读取超时了」。
 *
 * @param {string} sessionId - 会话 id。
 * @param {number} [now] - 当前时间（测试注入）。
 * @param {number} [ttlMs] - 冷却时长。
 * @returns {void}
 */
export function markSlowSession(sessionId, now = Date.now(), ttlMs = SLOW_SESSION_TTL_MS) {
  if (typeof sessionId !== 'string' || sessionId === '') return;
  slowSessions.set(sessionId, Number(now) + ttlMs);
}

/** 清空冷却表（测试用）。 */
export function resetSlowSessions() {
  slowSessions.clear();
}

/**
 * 给任意 Promise 加一个**硬超时**。
 *
 * @template T
 * @param {Promise<T> | T} promise - 被等待的异步操作。
 * @param {number} timeoutMs - 超时毫秒；非正数表示不设超时（直接等待）。
 * @param {T} fallback - 超时后返回的兜底值。
 * @returns {Promise<T>} 结果或兜底值（被等待的 Promise 拒绝时照常抛出）。
 */
export async function withTimeout(promise, timeoutMs, fallback) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
        // Node 的 timer 有 unref；浏览器/测试替身没有时忽略。
        if (timer !== null && typeof timer === 'object' && typeof timer.unref === 'function') timer.unref();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
