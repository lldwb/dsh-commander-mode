/**
 * **恢复**：会话被压缩 / 重启 / fork 之后，让模型重新知道"上次做到哪了"。
 *
 * ## 为什么需要 Resume Brief
 *
 * 长会话里真正贵的不是"忘了细节"，而是**丢了任务线索**：压缩会把中间几十轮的派发与回报
 * 吞掉，模型醒来只看到最后一条消息，于是要么重做已完成的部分，要么把"还在跑"当成"已经完"。
 * 任务登记册本来就是持久化的，所以恢复的最低成本做法是——**从登记册重算一份简报**，
 * 只列未完成项，不重放历史。
 *
 * ## 两个触发面
 *
 * - `shouldRequestResumeBrief({ trigger })`：哪些事件应当在下一次上下文里注入简报
 *   （`agent-created` / `resume` / `fork` / `compaction`）；
 * - `renderResumeBriefText({ tasks, now })`：真正的渲染（纯函数，时间由调用方传入）。
 *
 * 另外还负责**迁移提示**：8.x 账本里的工单在启动时被自动迁移成 v2 任务，用户需要知道
 * "这些旧任务不会自动推进，要你确认"。
 *
 * @module dsh-commander-mode/lib/task-recovery
 */

/** 需要注入 Resume Brief 的触发源（顺序即文档顺序）。 */
export const RESUME_BRIEF_TRIGGERS = Object.freeze([
  'agent-created',
  'resume',
  'fork',
  'compaction',
]);

/** 简报里最多列几条未完成任务。 */
const MAX_BRIEF_ITEMS = 6;

/** 每行"做到哪"最多显示多少字符。 */
const MAX_PROGRESS_CHARS = 80;

/**
 * 这个触发源是否需要请求一份 Resume Brief。
 *
 * @param {object} [input] - 判定输入。
 * @param {string} [input.trigger] - 触发源（见 {@link RESUME_BRIEF_TRIGGERS}）。
 * @returns {boolean} 是否需要。
 */
export function shouldRequestResumeBrief({ trigger } = {}) {
  if (typeof trigger !== 'string' || trigger === '') return false;
  return RESUME_BRIEF_TRIGGERS.includes(trigger);
}

/**
 * 渲染 Resume Brief（只列**未完成**任务）。
 *
 * 每条一行，说清六件事：状态 / owner / 做到哪（最后一次回报摘要）/ 证据数 / 下一步 / 阻塞。
 * 没有未完成任务时返回 `''`——不注入空简报（空简报只会浪费 token 并制造"有东西要做"的错觉）。
 *
 * @param {object} [input] - 渲染输入。
 * @param {object[]} [input.tasks] - 任务登记册快照。
 * @param {number} [input.now] - 当前时间戳（保留给"多久没动"这类相对时间，缺省不显示）。
 * @param {number} [input.maxItems] - 最多列几条（默认 6）。
 * @returns {string} 简报文本；无未完成任务时 `''`。
 */
export function renderResumeBriefText({ tasks = [], now, maxItems = MAX_BRIEF_ITEMS, liveOwnerSessions } = {}) {
  try {
    const rows = (Array.isArray(tasks) ? tasks : [])
      .filter((task) => task !== null && typeof task === 'object' && typeof task.id === 'string')
      .filter((task) => !isTerminalState(task.state));
    if (rows.length === 0) return '';

    const limit = Number.isFinite(maxItems) && maxItems > 0 ? Math.floor(maxItems) : MAX_BRIEF_ITEMS;
    const shown = rows.slice(0, limit);
    // 1.70.0：重启后 owner 的 agent 已经不存在；能确定性判定时**直接点名失联**，
    // 免得指挥官先花 20-30 次 grep/read/list_agents 去摸现场（实测恢复后前 3 轮就那么多次）。
    const live = liveOwnerSessions instanceof Set ? liveOwnerSessions : undefined;
    const orphans = live === undefined ? [] : shown.filter((task) => isOwnerLost(task, live));
    const lines = shown.map((task) => renderBriefLine(task, now, live));
    const tail = rows.length > shown.length ? `\n- …另有 ${rows.length - shown.length} 项未完成` : '';
    const orphanBlock = orphans.length === 0
      ? ''
      : [
        '',
        `⚠️ **${orphans.length} 项的执行者已随宿主重启失联**（${orphans.map((task) => `\`${task.id}\``).join('、')}）：`,
        '这些 owner 的会话已经不存在，`send_message` 发给它们会失败——**不要先探测、不要重摸现场**。',
        '直接按「重启恢复」处理：对每条派一张最小的活（`subagent` 建人 + 任务书带 `[ticket:<id>]`），',
        '然后 `commander_ticket_update` 把新 owner 登记上去；原目标与验收判据还在登记册里，照用即可。',
      ].join('\n');
    return [
      `【续做简报】登记册里还有 ${rows.length} 项未完成（这是恢复上下文，不是新任务）：`,
      ...lines,
    ].join('\n') + tail + orphanBlock;
  } catch {
    return '';
  }
}

/**
 * 判定某个任务的 owner 是否**已随重启失联**（1.70.0）。
 *
 * 判据要保守：只有「任务未结束、owner 记了 sessionId、而该 sessionId 不在活会话集合里」才算失联。
 * 没记 sessionId 的任务一律不判——历史账本里 `owner.sessionId` 全是 null，
 * 拿名字猜"是否活着"必然误报。
 *
 * @param {object} task - 任务记录。
 * @param {Set<string>} liveSessions - 当前活着的 session id 集合。
 * @returns {boolean} true = 失联。
 */
export function isOwnerLost(task, liveSessions) {
  try {
    if (!(liveSessions instanceof Set)) return false;
    if (task?.state === 'done' || task?.state === 'cancelled' || task?.state === 'failed' || task?.state === 'dropped') return false;
    // 1.71.0：`alive === false` 是**回填时观察过后写下的确定结论**（不是"未知"），
    // 即使没有 sessionId 也能据此点名失联。
    if (task?.owner?.alive === false) return true;
    const ownerSessionId = typeof task?.owner?.sessionId === 'string' ? task.owner.sessionId : '';
    if (ownerSessionId === '') return false;
    return !liveSessions.has(ownerSessionId);
  } catch {
    return false;
  }
}

/**
 * 渲染一条简报行。
 *
 * @param {object} task - 任务记录。
 * @param {number} [now] - 当前时间戳（保留；当前不参与渲染）。
 * @returns {string} 一行文本。
 */
function renderBriefLine(task, now, liveSessions) {
  const id = typeof task.id === 'string' && task.id !== '' ? task.id : '?';
  const state = typeof task.state === 'string' && task.state !== '' ? task.state : 'unknown';
  const title = clipText(typeof task.title === 'string' ? task.title.trim() : '', 40);
  const owner = typeof task.owner?.name === 'string' && task.owner.name !== '' ? task.owner.name : '';
  const progress = typeof task.assignment?.reportSummary === 'string' && task.assignment.reportSummary.trim() !== ''
    ? clipText(task.assignment.reportSummary.trim(), MAX_PROGRESS_CHARS)
    : '';
  const evidenceCount = Array.isArray(task.evidence) ? task.evidence.length : 0;
  const next = typeof task.nextAction === 'string' ? task.nextAction.trim() : '';
  const blocked = task.blocker !== null && typeof task.blocker === 'object' && typeof task.blocker.message === 'string'
    ? task.blocker.message.trim()
    : '';

  const parts = [`- \`${id}\`[${state}]`, title === '' ? '（没有标题）' : title];
  if (owner !== '') {
    parts.push(isOwnerLost(task, liveSessions) ? `owner：${owner}（**已失联**）` : `owner：${owner}`);
  }
  if (progress !== '') parts.push(`做到哪：${progress}`);
  parts.push(`证据 ${evidenceCount} 条`);
  if (next !== '') parts.push(`下一步：${clipText(next, 60)}`);
  parts.push(`阻塞：${blocked === '' ? '无' : clipText(blocked, 60)}`);
  // 契约 §8.1 要求保留 now（相对时间）；当前实现不展示相对时间，但保留参数以便调用方
  // 统一传参、将来需要时无需改签名。
  void now;
  return parts.join(' · ');
}

/**
 * 渲染"旧账本已迁移"的提示。
 *
 * 从 8.x 升级上来时，旧工单会被迁移成 v2 任务（其中未完成的带 `legacy + requires_human_confirm`）。
 * 用户需要知道两件事：迁移了多少、以及**旧任务不会自动推进**（要人确认）。
 *
 * @param {object} [input] - 输入。
 * @param {{ sessions?: object[] } | null | undefined} [input.report] - 迁移报告（`ledger.migration`）。
 * @param {string} [input.sessionId] - 当前会话 id。
 * @returns {string} 提示文本；本会话没有迁移记录时 `''`。
 */
export function buildMigrationNotice({ report, sessionId } = {}) {
  try {
    if (report === null || typeof report !== 'object') return '';
    if (typeof sessionId !== 'string' || sessionId === '') return '';
    const sessions = Array.isArray(report.sessions) ? report.sessions : [];
    const entry = sessions.find((row) => row !== null && typeof row === 'object' && row.sessionId === sessionId);
    if (entry === undefined) return '';
    const tickets = Number.isFinite(entry.tickets) ? entry.tickets : 0;
    const planItems = Number.isFinite(entry.planItems) ? entry.planItems : 0;
    if (tickets + planItems <= 0) return '';
    return `旧任务已自动迁移：${tickets} 张单 / ${planItems} 项计划（本会话）。legacy 任务不自动推进，需你确认是否继续。`;
  } catch {
    return '';
  }
}

/** 终态判断（只读 state）。 */
function isTerminalState(state) {
  return state === 'done' || state === 'cancelled';
}

/** 截断文本并加省略号。 */
function clipText(text, max) {
  const value = typeof text === 'string' ? text : '';
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}
