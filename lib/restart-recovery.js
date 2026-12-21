/**
 * 重启自动恢复：把「宿主重启后被 dispose 的离线下级」**自动唤醒**，而不是只靠一句提示。
 *
 * ## 现场（2026-12-13，`session-226682a2`）
 *
 * 宿主 17:20 重启后，指挥者的运行时上下文**每一轮**都列出了 10–13 个「离线但仍在册」的
 * 下级（`reboot-resume.js`），但它在 25 分钟里只复用/唤醒了 3 个，其余当成「已完成，不用恢复」。
 * 用户看到并行度 3/16，当场问「我什么只安排了 3 个小组长？」。
 *
 * 事后取证（该会话日志 + 插件文本）：
 *
 * 1. 提示让模型调 `session_resume_subagents`，而同一插件在 `tools/pre-execute` 里**硬拒绝**
 *    这个工具（遍历子树，实测 p50 530 秒）——「提示与能力不符」，模型照做只会吃一次拒绝；
 * 2. 提示最后一句「已经**完成**并结算过的子代理也会离线——它们不需要 resume」被模型当成了
 *    「离线 = 完成」的证据，于是 10 个离线下级一个都没恢复；
 * 3. 全靠模型自觉，没有任何**确定性**动作——提示在、模型不动，就等于没做。
 *
 * ## 修法
 *
 * 运行时的 `session_resume_subagents` 的语义本来就是「给每个离线下级发一条中性续做消息」，
 * 只是它用 `listDescendants` 遍历整棵树，大树上分钟级。这里用**廉价版**实现同一语义：
 *
 * - 目录只读**直属下级**（`subagentCatalog` 投影，一次 observeSession）；
 * - 每个离线且可续做的下级调一次 `subagents.sendMessage(agent, childId, …)`——它会把冷目标
 *   **冷恢复**（运行时的官方通道，不是新建）；
 * - 只在**本次进程启动后的第一次回合**做一次（进程内标记，HMR 用 `globalThis` 保命）；
 * - 按 `subagents.capacityOf()` 的剩余并行名额截断，超出的留给模型用 `send_message` 继续。
 *
 * 这样即使模型再次「把离线当完成」，被重启打断的队友也已经回到工作里；剩下的离线名单
 * 仍然可见，但不再有「离线 = 完成」的歧义。
 *
 * ## 边界
 *
 * - 只唤醒**直属**可续做下级（孙级由它的父级负责；本插件只给指挥者接线）。
 * - 唤醒发的是**中性消息**：让它先核对自己上一轮做到哪，没做完就接着做，做完了就回报
 *   `STATUS: ready` 停下——不是让它重做，也不是给它派新活。
 * - 唤醒失败 / 名额不足**不抛错**：记录在报告里，由模型或用户在下一轮用 `send_message` 补。
 *
 * @module dsh-commander-mode/lib/restart-recovery
 */

/** 自动唤醒后注入运行时上下文的标题。 */
export const AUTO_RESUME_TITLE = '## 重启自动恢复：已唤醒离线下级';

/** 重启后发给被唤醒下级的正文（保持极短：它每轮都在花 token）。 */
export const AUTO_RESUME_TEXT = [
  '（宿主重启后自动恢复）宿主重启把你这一轮打断了，会话与上下文都已恢复。',
  '请先核对自己上一轮做到哪：',
  '- **还有未完成项** → 直接接着做，继续用团队任务板 / 时间线记录进展，完成后按 `STATUS:` 回报父级；',
  '- **已经完成且没有后续** → 回报 `STATUS: ready` 后停下，**不要开始新任务**。',
].join('\n');

/** 单次冷恢复投递的超时（毫秒）：投递是收件箱准入，正常应是毫秒级。 */
export const DEFAULT_RESUME_TIMEOUT_MS = 20_000;

/**
 * 规范化「离线下级」列表。
 *
 * @param {unknown} offline - 任意列表。
 * @returns {{ id: string, name: string }[]} 只保留 `{ id, name }` 且 id 非空的项。
 */
export function normalizeOffline(offline) {
  const rows = Array.isArray(offline) ? offline : [];
  const seen = new Set();
  const result = [];
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    const id = typeof row.id === 'string' ? row.id : '';
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    const name = typeof row.name === 'string' && row.name !== '' ? row.name : id;
    result.push({ id, name });
  }
  return result;
}

/**
 * 算出「这次该唤醒谁、还剩谁」。
 *
 * 名额口径与运行时一致：`limit <= 0` 表示不限；`running` 是当前整棵树的在跑数。
 * 已在 `alreadyWoken` 里的（本次进程已成功唤醒过）跳过，避免重复投递。
 *
 * @param {object} input - 参数。
 * @param {{ id: string, name: string }[]} [input.offline] - 离线下级。
 * @param {number} [input.running] - 当前在跑数。
 * @param {number} [input.limit] - 并行上限（0 / 非正 = 不限）。
 * @param {Set<string>} [input.alreadyWoken] - 已唤醒过的下级 id。
 * @returns {{ targets: { id: string, name: string }[], waiting: { id: string, name: string }[], free: number }}
 *   `targets` 本次要唤醒的；`waiting` 名额不足剩下的；`free` 可用名额（不限时为 `Infinity`）。
 */
export function planAutoResume({ offline = [], running = 0, limit = 0, alreadyWoken = new Set() } = {}) {
  const rows = normalizeOffline(offline).filter((row) => !alreadyWoken.has(row.id));
  const shownRunning = Number.isFinite(running) ? Math.max(0, Math.floor(running)) : 0;
  const shownLimit = Number.isFinite(limit) ? Math.floor(limit) : 0;
  const free = shownLimit > 0 ? Math.max(0, shownLimit - shownRunning) : Number.POSITIVE_INFINITY;
  const targets = free === Number.POSITIVE_INFINITY ? rows : rows.slice(0, free);
  const waiting = free === Number.POSITIVE_INFINITY ? [] : rows.slice(free);
  return { targets, waiting, free };
}

/**
 * 把异常收成一句可读原因（不向模型暴露堆栈）。
 *
 * @param {unknown} error - 异常。
 * @returns {string} 原因。
 */
export function describeResumeError(error) {
  if (error === null || typeof error !== 'object') return String(error ?? 'unknown');
  const code = typeof error.code === 'string' && error.code !== '' ? `${error.code}: ` : '';
  const message = typeof error.message === 'string' ? error.message : '';
  const text = `${code}${message}`.trim();
  return text === '' ? 'unknown' : text.slice(0, 160);
}

/**
 * 逐个唤醒离线下级（官方 `subagents.sendMessage` 冷恢复通道）。
 *
 * 每个投递都用独立超时；任何失败都只记进 `failed`，**不抛错**（自动恢复失败不能让回合挂掉）。
 *
 * @param {object} input - 参数。
 * @param {object} input.sender - 发起唤醒的 agent（指挥者）。
 * @param {{ id: string, name: string }[]} input.targets - 要唤醒的下级。
 * @param {(sender: object, targetId: string, content: object[], options: { signal: AbortSignal }) => Promise<unknown>} input.sendMessage -
 *   `subagents.sendMessage` 的绑定/包装。
 * @param {Set<string>} [input.woken] - 成功后写入的集合（进程内去重）。
 * @param {number} [input.timeoutMs] - 单次投递超时。
 * @param {() => number} [input.clock] - 时钟（测试注入）。
 * @returns {Promise<{
 *   woken: { id: string, name: string, messageId?: string }[],
 *   failed: { id: string, name: string, reason: string }[],
 *   at: number,
 * }>} 唤醒结果。
 */
export async function resumeOfflineChildren({
  sender,
  targets,
  sendMessage,
  woken = new Set(),
  timeoutMs = DEFAULT_RESUME_TIMEOUT_MS,
  clock = () => Date.now(),
} = {}) {
  const result = { woken: [], failed: [], at: clock() };
  const rows = normalizeOffline(targets);
  if (sender === undefined || sender === null || typeof sendMessage !== 'function') {
    for (const row of rows) result.failed.push({ ...row, reason: 'resume-channel-unavailable' });
    return result;
  }
  const budget = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : DEFAULT_RESUME_TIMEOUT_MS;
  for (const row of rows) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`resume timed out after ${budget}ms`)), budget);
    try {
      const messageId = await sendMessage(
        sender,
        row.id,
        [{ type: 'text', text: AUTO_RESUME_TEXT }],
        { signal: controller.signal },
      );
      woken.add(row.id);
      result.woken.push({ ...row, messageId: typeof messageId === 'string' ? messageId : undefined });
    } catch (error) {
      result.failed.push({ ...row, reason: describeResumeError(error) });
    } finally {
      clearTimeout(timer);
    }
  }
  return result;
}

/**
 * 渲染「重启自动恢复」结果（运行时上下文，每轮读同一份报告）。
 *
 * @param {object} input - 参数。
 * @param {{ woken?: object[], failed?: object[], waiting?: object[], capacity?: { running?: number, limit?: number } }} [input.report] -
 *   `resumeOfflineChildren` 的结果 + 计划里的 `waiting` / 容量。
 * @returns {string} 文本；没有唤醒也没有待办时返回空串。
 */
export function renderAutoResumeNotice({ report } = {}) {
  const wokenRows = normalizeOffline(report?.woken);
  const failedRows = Array.isArray(report?.failed) ? report.failed : [];
  const waitingRows = normalizeOffline(report?.waiting);
  if (wokenRows.length === 0 && failedRows.length === 0 && waitingRows.length === 0) return '';
  const capacity = report?.capacity ?? {};
  const running = Number.isFinite(capacity.running) ? Math.max(0, Math.floor(capacity.running)) : undefined;
  const limit = Number.isFinite(capacity.limit) ? Math.floor(capacity.limit) : undefined;

  const lines = [AUTO_RESUME_TITLE, ''];
  if (wokenRows.length > 0) {
    const names = wokenRows.slice(0, 8).map((row) => `\`${row.name}\``).join('、');
    const more = wokenRows.length > 8 ? ` 等 ${wokenRows.length} 个` : '';
    lines.push(
      `刚检测到宿主重启：已用 \`send_message\` 的冷恢复通道**自动唤醒 ${wokenRows.length} 个离线下级**（${names}${more}）。`,
    );
    lines.push('它们会接着上一轮的工作，并在下一条通知里回报；**不要**把它们当成新开的人再派一遍同样的活。');
    lines.push('');
  }
  if (waitingRows.length > 0) {
    const names = waitingRows.slice(0, 6).map((row) => `\`${row.name}\``).join('、');
    const more = waitingRows.length > 6 ? ` 等 ${waitingRows.length} 个` : '';
    const capText = limit !== undefined && limit > 0
      ? `并行名额不足（当前 ${running ?? '?'} / ${limit}）`
      : '本次未投递';
    lines.push(`${capText}：还有 **${waitingRows.length} 个**离线下级没唤醒（${names}${more}）。名额空出后用 \`send_message\` 唤醒。`);
    lines.push('');
  }
  if (failedRows.length > 0) {
    const names = failedRows.slice(0, 6).map((row) => `\`${row.name}\``).join('、');
    const more = failedRows.length > 6 ? ` 等 ${failedRows.length} 个` : '';
    lines.push(`**${failedRows.length} 个唤醒失败**（${names}${more}）：用 \`send_message\` 手动重试；仍失败就按它的上一棒信息新建。`);
    lines.push('');
  }
  lines.push('**离线只说明 Agent 不在了，不代表任务完成**：判断完成只能看团队任务板 / 时间线 / 产物。');
  return lines.join('\n').trim();
}

/**
 * 「重启自动恢复」的摘要版（上下文预算用）。
 *
 * @param {object} input - 参数。
 * @param {object} [input.report] - 与 {@link renderAutoResumeNotice} 相同。
 * @returns {string} 摘要；没有内容时返回空串。
 */
export function renderAutoResumeSummary({ report } = {}) {
  const woken = normalizeOffline(report?.woken).length;
  const waiting = normalizeOffline(report?.waiting).length;
  const failed = Array.isArray(report?.failed) ? report.failed.length : 0;
  if (woken === 0 && waiting === 0 && failed === 0) return '';
  const parts = [];
  if (woken > 0) parts.push(`已自动唤醒 ${woken} 个离线下级（冷恢复）`);
  if (waiting > 0) parts.push(`${waiting} 个等名额`);
  if (failed > 0) parts.push(`${failed} 个唤醒失败`);
  return `${AUTO_RESUME_TITLE}\n${parts.join('；')}。离线≠完成，未唤醒的用 \`send_message\` 补。`;
}

/**
 * 从「离线下级」清单里去掉本次已唤醒的（快照有 15s TTL，不能让它把已唤醒的人再报一遍）。
 *
 * @param {{ id: string, name: string }[]} offline - 离线列表。
 * @param {{ id: string }[]} woken - 已唤醒列表。
 * @returns {{ id: string, name: string }[]} 过滤后的离线列表。
 */
export function excludeWoken(offline, woken) {
  const done = new Set(normalizeOffline(woken).map((row) => row.id));
  return normalizeOffline(offline).filter((row) => !done.has(row.id));
}

// ------------------------------------------------ 5.4.0：进程内共享状态 ---
//
// 重启恢复的“一次 / 已唤醒 / 在途 / 尝试次数 / 最近结果”都必须跨 `apply()` 实例共享：
// 同一进程里模式行可能被挂多次（顶层配置行 + preset 子行、HMR 旧模块），放在 apply 闭包里
// 会出现两套状态——第二次挂载看不到第一次的 `woken`，重复投递；或者把重试名额算错。
// 用 `Symbol.for` 的键让旧模块（3.2.0 的 `{ sessions, woken }`）也能平滑接上，新字段按需补齐。

/** 进程级重启恢复状态的全局键（与 3.2.0 保持一致）。 */
export const RESTART_AUTO_RESUME_STATE_KEY = Symbol.for('dsh-commander-mode.restart-auto-resume.v1');

/** 最多保留多少条最近恢复报告（避免长进程里 Map 只增不减）。 */
const MAX_AUTO_RESUME_REPORTS = 64;

/**
 * 取（并在需要时补齐字段）进程级重启恢复状态。
 *
 * @returns {{
 *   sessions: Set<string>,
 *   woken: Set<string>,
 *   rootWoken: Set<string>,
 *   pending: Set<string>,
 *   running: Set<string>,
 *   inFlight: Set<string>,
 *   attempts: Map<string, number>,
 *   emptyChecks: Map<string, number>,
 *   reports: Map<string, object>,
 *   gracefulShutdownAt: number | undefined,
 * }} 共享状态。
 */
export function getRestartAutoResumeState() {
  const existing = globalThis[RESTART_AUTO_RESUME_STATE_KEY];
  const state = existing !== null && typeof existing === 'object' ? existing : {};
  if (!(state.sessions instanceof Set)) state.sessions = new Set();
  if (!(state.woken instanceof Set)) state.woken = new Set();
  if (!(state.rootWoken instanceof Set)) state.rootWoken = new Set();
  if (!(state.pending instanceof Set)) state.pending = new Set();
  if (!(state.running instanceof Set)) state.running = new Set();
  if (!(state.inFlight instanceof Set)) state.inFlight = new Set();
  if (!(state.attempts instanceof Map)) state.attempts = new Map();
  if (!(state.emptyChecks instanceof Map)) state.emptyChecks = new Map();
  if (!(state.reports instanceof Map)) state.reports = new Map();
  if (!('gracefulShutdownAt' in state)) state.gracefulShutdownAt = undefined;
  globalThis[RESTART_AUTO_RESUME_STATE_KEY] = state;
  return state;
}

/**
 * 读取某个根会话最近一次重启恢复报告（运行时上下文渲染用）。
 *
 * @param {string} sessionId - 根会话 id。
 * @returns {object | undefined} 报告；没有时 undefined。
 */
export function getAutoResumeReport(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined;
  return getRestartAutoResumeState().reports.get(sessionId);
}

/**
 * 保存某个根会话的重启恢复报告（只保留最近若干条）。
 *
 * @param {string} sessionId - 根会话 id。
 * @param {object} report - `resumeOfflineChildren` 结果 + `waiting` / `capacity`。
 * @returns {void}
 */
export function setAutoResumeReport(sessionId, report) {
  if (typeof sessionId !== 'string' || sessionId === '') return;
  const reports = getRestartAutoResumeState().reports;
  if (reports.has(sessionId)) reports.delete(sessionId);
  reports.set(sessionId, report);
  while (reports.size > MAX_AUTO_RESUME_REPORTS) {
    const oldest = reports.keys().next().value;
    if (oldest === undefined) break;
    reports.delete(oldest);
  }
}

/**
 * 清掉某个根会话的最近恢复报告。
 *
 * @param {string} sessionId - 根会话 id。
 * @returns {void}
 */
export function clearAutoResumeReport(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return;
  getRestartAutoResumeState().reports.delete(sessionId);
}
