/**
 * 「反复提醒 → 规范落盘」的检测与归纳（1.77.0）。
 *
 * ## 为什么需要
 *
 * 用户的要求（2026-12-03）：
 * 1. **规范、要求、规则类也要落盘**——不只是「评估/核查」那类知识产出；
 * 2. 插件要**自己总结归纳规范**，尤其是**用户反复提醒**的那些。
 *
 * 现场依据（本工作区多次出现）：用户会在不同会话里反复说同一件事——「要落盘」「不要并行等」
 * 「每回合只推进一件」「不要用 wait_agent」。这些话如果只留在对话里，**下一个会话不会知道**，
 * 于是同一个坑被踩第二次、第三次；每次都要用户再说一遍。
 *
 * ## 本模块做什么
 *
 * 1. 识别**规范类**任务/要求（关键词：规范 / 要求 / 规则 / 约定 / 标准 / 流程 / 纪律 / 政策…）；
 * 2. 从用户消息里找**反复出现的同一要求**（归一化后相似 → 计次），达到阈值就产出一条
 *    「这条你已经提醒 N 次」的归纳建议，并给出**落盘路径**（`docs/规范/<主题>.md`）。
 *
 * 只做检测与文案，不做写入：写文件是模型在回合里做的事（它要决定规范怎么措辞）。
 *
 * @module dsh-commander-mode/lib/norms
 */

/** 规范类关键词：命中即视为「产出是规范/规则」的活。 */
export const NORM_KEYWORDS = /规范|要求|规则|约定|标准|流程|纪律|政策|章程|条款|守则|口径/u;

/** 用户「反复提醒」的判定阈值（同一要求出现这么多次才算"反复"）。 */
export const REPEAT_THRESHOLD = 2;

/** 每条提醒归一化后保留的最大长度（用于相似比较）。 */
const MAX_NORM_LEN = 60;

/**
 * 归一化一条提醒：去掉标点/空白/emoji，只留文字与数字，便于相似比较。
 *
 * @param {unknown} text - 原始文本。
 * @returns {string} 归一化结果（可能为空串）。
 */
export function normalizeReminder(text) {
  if (typeof text !== 'string') return '';
  const cleaned = text
    .replace(/[\s\u3000]+/gu, '')
    .replace(/[，。！？、；：「」『』（）()【】\[\]{}<>《》"'`~!@#$%^&*_+=|\\/,.?:;-]/gu, '')
    .toLowerCase();
  return cleaned.slice(0, MAX_NORM_LEN);
}

/**
 * 判断一段文本是否属于「规范/要求/规则」类。
 *
 * @param {unknown} text - 标题、目标或要求文本。
 * @returns {boolean} true = 规范类。
 */
export function isNormTask(text) {
  return typeof text === 'string' && NORM_KEYWORDS.test(text);
}

/**
 * 从用户消息里找出**反复提醒**的条目。
 *
 * 判据刻意保守：归一化后**完全相同**才算同一条（不做模糊匹配，避免把相近但不同的话合并）。
 * 这样只会捞出真正重复的原话，不会误报。
 *
 * @param {Array<{ text?: unknown, at?: unknown }>} messages - 用户消息（时间正序）。
 * @param {{ minCount?: number }} [options] - 阈值（默认 2）。
 * @returns {Array<{ text: string, count: number, firstAt: number | null, lastAt: number | null }>} 重复条目（按次数降序）。
 */
export function detectRepeatedReminders(messages, { minCount = REPEAT_THRESHOLD } = {}) {
  const buckets = new Map();
  for (const message of Array.isArray(messages) ? messages : []) {
    const raw = typeof message?.text === 'string' ? message.text : '';
    const key = normalizeReminder(raw);
    if (key === '' || key.length < 4) continue; // 太短的一句（"好的"）没有归纳价值
    const entry = buckets.get(key) ?? { text: raw.trim().slice(0, 200), count: 0, firstAt: null, lastAt: null };
    entry.count += 1;
    const at = typeof message?.at === 'number' ? message.at : null;
    if (at !== null) {
      if (entry.firstAt === null || at < entry.firstAt) entry.firstAt = at;
      if (entry.lastAt === null || at > entry.lastAt) entry.lastAt = at;
    }
    buckets.set(key, entry);
  }
  return [...buckets.values()]
    .filter((entry) => entry.count >= Math.max(2, Number(minCount) || REPEAT_THRESHOLD))
    .sort((left, right) => right.count - left.count);
}

/**
 * 渲染「该把这些反复提醒沉淀成规范」的提示（给模型看，一句话级）。
 *
 * @param {Array<{ text: string, count: number }>} repeated - `detectRepeatedReminders` 的结果。
 * @param {{ maxItems?: number }} [options] - 最多列几条（默认 3）。
 * @returns {string} 提示文本；没有重复时返回空串。
 */
export function renderNormsDigest(repeated, { maxItems = 3 } = {}) {
  const rows = (Array.isArray(repeated) ? repeated : []).filter((row) => row !== null && typeof row === 'object');
  if (rows.length === 0) return '';
  const shown = rows.slice(0, Math.max(1, maxItems));
  const lines = shown.map((row) => `- 你已提醒 ${row.count} 次：「${String(row.text).replace(/\s+/g, ' ').slice(0, 80)}」`);
  return [
    `【规范沉淀】以下要求用户已反复提醒（同类话出现多次）——**别让它只留在对话里**：`,
    ...lines,
    '直接用 `write` 把它们归纳成规范文件（一条 Requirement 一行，写清「为什么」与「怎么判定违规」），',
    '路径建议 `docs/规范/<主题>.md`；写好后把该文件的路径作为 `commander_ticket_create` 的 `artifact`，',
    '或作为 `commander_ticket_update` 的 `file` 证据——这样下一个会话能直接读到，不用用户再说一遍。',
  ].join('\n');
}
