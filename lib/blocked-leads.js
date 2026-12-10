/**
 * **被判定为「堵塞」的小组长台账**（1.99.15）。
 *
 * ## 用户需求（2026-12-10 原话）
 *
 * 1. 小组长被判定为堵塞时，**除了更换小组长，还要把它标记为堵塞状态**；
 * 2. 下次需要**复用**这个小组长时，**先清空它的上下文**，避免上下文浪费。
 *
 * ## 为什么"清空上下文"只能做成"要求走新会话"
 *
 * 读运行时源码确认：`subagents` 只暴露 `interrupt` / `rootOf` / `dispose`，
 * **没有"清空某个会话的历史"的 API**；`compaction` 服务的 `compactIfNeeded(agent, …)`
 * 需要 **live agent**，而且它是"压缩成摘要"（只减不空）、还受阈值门控。
 *
 * 所以本插件能**确定达成**"下次复用不带旧上下文"的唯一方式，是要求**新建会话**：
 * 新会话的上下文天然是空的（只有这次的任务书）。于是这里把台账做成
 * **"复用前的拦截器"**：目标在台账里 → 拒绝 `send_message`，并给出可执行指引。
 *
 * ## 为什么"消费即清除"
 *
 * 台账的作用是**在复用那一刻提醒一次**，不是永久封禁。一旦拦过一次（说明指挥官已经
 * 被要求换路），就把标记摘掉——否则这个会话以后再也不能复用，与"复用"的本意相反。
 *
 * ## 落盘
 *
 * 台账随账本目录持久化（`<stateDir>/blocked-leads.json`）：堵塞状态要**跨回合/跨重启**
 * 存在才有意义（用户会在很久之后回来复用）。读写都容错——读不到就当空台账（最坏是
 * 少拦一次，不会把模式弄挂）；写失败只 warn（内存台账仍生效）。
 *
 * @module dsh-commander-mode/lib/blocked-leads
 */

import fs from 'node:fs';
import path from 'node:path';

/** 台账文件名（与账本同目录）。 */
export const BLOCKED_LEADS_FILE = 'blocked-leads.json';

/** schema 版本。 */
export const BLOCKED_LEADS_SCHEMA = 1;

/** 台账里最多记多少条（防异常撑大；超出按时间淘汰最旧的）。 */
export const MAX_BLOCKED_ENTRIES = 200;

/**
 * 空台账。
 *
 * @returns {{ schema: number, entries: Record<string, { at: number, taskId: string, reason: string }> }} 空状态。
 */
export function emptyBlockedLeads() {
  return { schema: BLOCKED_LEADS_SCHEMA, entries: {} };
}

/**
 * 清洗任意输入成合法台账（不认识就当空，绝不抛）。
 *
 * @param {unknown} raw - 原始值。
 * @returns {{ state: object, warnings: string[] }} 台账与问题。
 */
export function sanitizeBlockedLeads(raw) {
  const warnings = [];
  const state = emptyBlockedLeads();
  if (raw === null || typeof raw !== 'object') return { state, warnings };
  if (raw.schema !== BLOCKED_LEADS_SCHEMA) {
    if (raw.schema !== undefined) warnings.push(`堵塞台账 schema=${String(raw.schema)} 不认识，已按空台账启动`);
    return { state, warnings };
  }
  const entries = raw.entries !== null && typeof raw.entries === 'object' ? raw.entries : {};
  for (const [sessionId, entry] of Object.entries(entries)) {
    if (typeof sessionId !== 'string' || sessionId === '') continue;
    if (entry === null || typeof entry !== 'object') continue;
    const at = Number(entry.at);
    if (!Number.isFinite(at) || at <= 0) continue;
    state.entries[sessionId] = {
      at: Math.floor(at),
      taskId: typeof entry.taskId === 'string' ? entry.taskId.slice(0, 120) : '',
      reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 200) : '',
    };
  }
  return { state, warnings };
}

/**
 * 标记一个会话为「堵塞」。
 *
 * @param {object} state - 台账（就地修改）。
 * @param {string} sessionId - 被判定堵塞的小组长会话 id。
 * @param {{ at?: number, taskId?: string, reason?: string, now?: number }} [input] - 标记信息。
 * @returns {boolean} 是否写入（参数不合法返回 false）。
 */
export function markBlocked(state, sessionId, { at, taskId = '', reason = '', now } = {}) {
  if (state === null || typeof state !== 'object') return false;
  if (typeof sessionId !== 'string' || sessionId === '') return false;
  const stampRaw = Number.isFinite(at) ? at : now;
  const stamp = Number.isFinite(stampRaw) && stampRaw > 0 ? Math.floor(stampRaw) : Date.now();
  if (state.entries === null || typeof state.entries !== 'object') state.entries = {};
  state.entries[sessionId] = {
    at: stamp,
    taskId: typeof taskId === 'string' ? taskId.slice(0, 120) : '',
    reason: typeof reason === 'string' ? reason.slice(0, 200) : '',
  };
  // 超出上限：淘汰最旧的（按 at）。
  const keys = Object.keys(state.entries);
  if (keys.length > MAX_BLOCKED_ENTRIES) {
    keys
      .sort((left, right) => (state.entries[left]?.at ?? 0) - (state.entries[right]?.at ?? 0))
      .slice(0, keys.length - MAX_BLOCKED_ENTRIES)
      .forEach((key) => { delete state.entries[key]; });
  }
  return true;
}

/**
 * 查一个会话是否被标记为堵塞。
 *
 * @param {object} state - 台账。
 * @param {string} sessionId - 会话 id。
 * @returns {{ at: number, taskId: string, reason: string } | undefined} 标记（没有则 undefined）。
 */
export function blockedEntryOf(state, sessionId) {
  if (state === null || typeof state !== 'object') return undefined;
  if (typeof sessionId !== 'string' || sessionId === '') return undefined;
  const entry = state.entries?.[sessionId];
  if (entry === null || typeof entry !== 'object') return undefined;
  return {
    at: Number(entry.at) || 0,
    taskId: typeof entry.taskId === 'string' ? entry.taskId : '',
    reason: typeof entry.reason === 'string' ? entry.reason : '',
  };
}

/**
 * **消费**一个堵塞标记（拦过一次就摘掉，见模块头"消费即清除"）。
 *
 * @param {object} state - 台账（就地修改）。
 * @param {string} sessionId - 会话 id。
 * @returns {boolean} 是否真的摘掉了标记。
 */
export function consumeBlocked(state, sessionId) {
  if (state === null || typeof state !== 'object') return false;
  if (typeof sessionId !== 'string' || sessionId === '') return false;
  if (state.entries === null || typeof state.entries !== 'object') return false;
  if (!Object.hasOwn(state.entries, sessionId)) return false;
  delete state.entries[sessionId];
  return true;
}

/**
 * 读盘（不存在/损坏都退化，绝不抛）。
 *
 * @param {string} file - 文件路径。
 * @param {{ warn?: Function }} [logger] - 日志。
 * @returns {{ state: object, warnings: string[] }} 台账与问题。
 */
export function loadBlockedLeads(file, logger = {}) {
  if (typeof file !== 'string' || file.trim() === '') return { state: emptyBlockedLeads(), warnings: [] };
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { state: emptyBlockedLeads(), warnings: [] };
    logger.warn?.('commander-mode: 读取堵塞台账失败（%s），按空台账启动：%o', file, error);
    return { state: emptyBlockedLeads(), warnings: [`堵塞台账读取失败：${String(error?.message ?? error)}`] };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    try {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
    } catch {
      // 备份失败不影响继续。
    }
    logger.warn?.('commander-mode: 堵塞台账损坏（%s），已备份并按空台账启动：%o', file, error);
    return { state: emptyBlockedLeads(), warnings: [`堵塞台账损坏：${String(error?.message ?? error)}`] };
  }
  return sanitizeBlockedLeads(parsed);
}

/**
 * 原子写盘（tmp + rename；失败只 warn）。
 *
 * @param {string} file - 文件路径。
 * @param {object} state - 台账。
 * @param {{ warn?: Function }} [logger] - 日志。
 * @returns {boolean} 是否写成功。
 */
export function saveBlockedLeads(file, state, logger = {}) {
  if (typeof file !== 'string' || file.trim() === '') return false;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, `${JSON.stringify(state)}\n`, 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch (error) {
    logger.warn?.('commander-mode: 写入堵塞台账失败（%s）：%o', file, error);
    return false;
  }
}

/**
 * 由账本路径推导堵塞台账路径（同目录）。
 *
 * @param {string} ledgerFile - 账本文件路径。
 * @returns {string} 堵塞台账路径。
 */
export function blockedLeadsPathFor(ledgerFile) {
  if (typeof ledgerFile !== 'string' || ledgerFile.trim() === '') return '';
  return path.join(path.dirname(ledgerFile), BLOCKED_LEADS_FILE);
}
