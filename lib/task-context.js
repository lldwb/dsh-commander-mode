/**
 * 任务登记册的**上下文渲染**：把登记册快照变成每轮注入模型的那段文本。
 *
 * ## 为什么是"每轮上下文"而不是提示词段落
 *
 * `systemPrompt.section` 只在会话组装时算一次（模式人设、纪律）；任务状态是会变的，
 * 必须走 `systemPrompt.context`——它**每次请求**都会重新渲染，与用户消息同一条下发，
 * 实测遵从率远高于写在系统提示里的静态文本。
 *
 * ## 硬约束
 *
 * 1. **长度有上限**（{@link TASK_CONTEXT_MAX_CHARS}，默认 2200 字符）：登记册可能很长，
 *    而上下文是每轮都付的 token；超了按优先级从尾部截断，并留一行"还有 N 行未显示"。
 * 2. **顺序固定**：写保护警告 → 迁移提示 → 登记册 → attention 摘要 → Resume Brief。
 *    前三项是"事实"，后两项是"要点"，所以事实先出现。
 * 3. **纯函数**：时间从 `now` 传入，不读 `Date.now()`，不碰服务——渲染层绝不因为
 *    一次读失败把整轮上下文弄空。
 *
 * @module dsh-commander-mode/lib/task-context
 */

/** 运行时上下文里的条目标名（`agent.js` 的 `systemPrompt.context` 用它注册）。 */
export const TASK_CONTEXT_NAME = 'commander:tasks';

/**
 * 运行时上下文的排序位。
 *
 * 沿用 7.x 同步看板的位置：排在随附的 team 身份（125）之后、harness 源码（200）之前，
 * 让"当前任务与状态"紧跟在团队策略后面被读到。
 */
export const TASK_CONTEXT_ORDER = 130;

/** 登记册上下文的默认字符上限。 */
export const TASK_CONTEXT_MAX_CHARS = 2200;

/** 一条任务行里标题最多显示多少字符。 */
const MAX_TITLE_CHARS = 50;

/** 一条任务行里"下一步"最多显示多少字符。 */
const MAX_NEXT_ACTION_CHARS = 60;

/** attention 摘要里每条 detail 最多显示多少字符。 */
const MAX_ATTENTION_DETAIL_CHARS = 80;

/**
 * 渲染任务登记册的运行时上下文。
 *
 * 无任务、无 attention、也没有提示类文本时返回 `''`（调用方据此不注入空段落）。
 *
 * @param {object} [input] - 渲染输入。
 * @param {object[]} [input.tasks] - 任务登记册快照（可含终态；终态不会出现在活跃列表里）。
 * @param {object[]} [input.attention] - attention 项：`[{ id, code, detail, severity }]`。
 * @param {number} [input.now] - 当前时间戳（用于"空闲多久"这类相对时间；缺省不显示）。
 * @param {number} [input.maxChars] - 字符上限（默认 {@link TASK_CONTEXT_MAX_CHARS}）。
 * @param {string} [input.migrationNotice] - 迁移提示（`lib/task-recovery.js` 生成）。
 * @param {string} [input.writeProtectedWarning] - 写保护提示（账本未迁移时不落盘）。
 * @param {string} [input.resumeBrief] - 已渲染的 Resume Brief（`lib/task-recovery.js` 生成）。
 * @returns {string} 上下文文本（`length <= maxChars`）。
 */
export function renderTaskRegisterContext({
  tasks = [],
  attention = [],
  now,
  maxChars = TASK_CONTEXT_MAX_CHARS,
  migrationNotice = '',
  writeProtectedWarning = '',
  resumeBrief = '',
  chases = {},
  chaseLastAt = {},
} = {}) {
  try {
    const rows = Array.isArray(tasks) ? tasks.filter((task) => task !== null && typeof task === 'object') : [];
    const items = Array.isArray(attention) ? attention.filter((item) => item !== null && typeof item === 'object') : [];
    const warning = typeof writeProtectedWarning === 'string' ? writeProtectedWarning.trim() : '';
    const migration = typeof migrationNotice === 'string' ? migrationNotice.trim() : '';
    const brief = typeof resumeBrief === 'string' ? resumeBrief.trim() : '';

    const active = rows.filter((task) => !isTerminalState(task.state));
    const legacy = active.filter((task) => task.legacy === true);
    const regular = active.filter((task) => task.legacy !== true);

    const lines = [];
    if (warning !== '') lines.push(warning);
    if (migration !== '') lines.push(migration);

    if (regular.length > 0) {
      lines.push(`【任务登记册】活跃 ${regular.length} 项（状态 / owner / 下一步以登记册为准，不靠记忆）：`);
      for (const task of regular) lines.push(renderTaskLine({ task, now }));
    }
    if (legacy.length > 0) {
      const ids = legacy.slice(0, 8).map((task) => task.id ?? '?');
      const tail = legacy.length > ids.length ? ` 等 ${legacy.length} 项` : '';
      lines.push(`legacy 待确认 ${legacy.length} 项：${ids.join('、')}${tail}（不自动唤醒；确认后才继续）`);
    }

    // 1.56.0：重复催办提醒——≥3 次仍无回报，就该换人或上报，而不是继续催。
    const repeatChased = [];
    for (const task of regular) {
      if (task.state !== 'working') continue;
      const owner = typeof task.owner?.name === 'string' ? task.owner.name : '';
      if (owner === '') continue;
      const count = Number(chases?.[owner]) || 0;
      if (count >= 3) repeatChased.push({ owner, count, taskId: task.id ?? '?' });
    }
    if (repeatChased.length > 0) {
      const seen = new Set();
      const names = [];
      for (const row of repeatChased) {
        if (seen.has(row.owner)) continue;
        seen.add(row.owner);
        names.push(`${row.owner}（${row.count} 次）`);
      }
      lines.push(
        `【重复催办无效】${names.slice(0, 5).join('、')}${names.length > 5 ? ` 等 ${names.length} 个` : ''} 已被反复催办仍未回报：`
        + '继续催不会推进——要么换一位小组长接管（新任务用 `supersedes` 显式取消旧任务），'
        + '要么把任务标 `blocked` 并把卡点上报用户。',
      );
    }

    const digest = renderAttentionDigest({ items });
    if (digest !== '') lines.push(digest);
    if (brief !== '') lines.push(brief);

    if (lines.length === 0) return '';
    return clampLines(lines, maxChars);
  } catch {
    // 渲染失败绝不能把整轮上下文弄空：最坏是这一轮没有登记册。
    return '';
  }
}

/**
 * 渲染一行任务摘要。
 *
 * 形状：`t-1[working] 标题 ← owner · 下一步：…`；`working` 且有活动时间时补"空闲 Xm"。
 *
 * @param {object} input - 渲染输入。
 * @param {object} input.task - 任务记录。
 * @param {number} [input.now] - 当前时间戳（缺省不显示相对时间）。
 * @returns {string} 一行文本。
 */
export function renderTaskLine({ task, now, chases = {}, chaseLastAt = {} } = {}) {
  try {
    if (task === null || typeof task !== 'object') return '';
    const id = typeof task.id === 'string' && task.id !== '' ? task.id : '?';
    const state = typeof task.state === 'string' && task.state !== '' ? task.state : 'unknown';
    const title = clipText(typeof task.title === 'string' ? task.title.trim() : '', MAX_TITLE_CHARS);
    const parts = [`${id}[${state}]`, title === '' ? '（没有标题）' : title];

    const owner = typeof task.owner?.name === 'string' && task.owner.name !== '' ? task.owner.name : '';
    if (owner !== '') parts.push(`← ${owner}`);

    if (task.state === 'working' && Number.isFinite(now)) {
      const last = lastActivityOf(task);
      if (last !== null && now >= last) {
        const minutes = Math.floor((now - last) / 60000);
        if (minutes >= 1) parts.push(`· 空闲 ${minutes}m`);
      }
    }

    // 1.64.0：**上次回报**比「空闲」更有信息量。
    // 实测（Boardmate 会话）：379 位小组长里只有 46% 主动回报过，首次回报延迟 p50=19 分钟；
    // 而「空闲 Xm」会被零碎工具调用不断刷新，看起来一直在动、其实没给过任何结论。
    // 所以这里把「上次回报多久前」直接摆在任务行里，指挥官不用自己去读文件/查 git。
    if (task.state === 'working' && Number.isFinite(now)) {
      const reportedAt = Number(task.assignment?.lastReportAt) || 0;
      if (reportedAt > 0 && now >= reportedAt) {
        const minutes = Math.floor((now - reportedAt) / 60000);
        parts.push(minutes >= 1 ? `· 上次回报 ${minutes}m 前` : '· 刚回报');
      } else {
        parts.push('· 尚未回报');
      }
    }

    // 1.56.0：把「已经催过几次」变成每轮可见的事实——重复催办是纯消耗。
    if (task.state === 'working' && owner !== '') {
      const chased = Number(chases?.[owner]) || 0;
      if (chased > 0) {
        const at = Number(chaseLastAt?.[owner]) || 0;
        const gapMinutes = Number.isFinite(now) && at > 0 ? Math.max(0, Math.floor((now - at) / 60000)) : 0;
        parts.push(gapMinutes > 0 ? `· 已催 ${chased} 次（${gapMinutes}m 前）` : `· 已催 ${chased} 次`);
      }
    }

    const next = typeof task.nextAction === 'string' ? task.nextAction.trim() : '';
    if (next !== '') parts.push(`· 下一步：${clipText(next, MAX_NEXT_ACTION_CHARS)}`);

    const evidenceCount = Array.isArray(task.evidence) ? task.evidence.length : 0;
    if (evidenceCount > 0) parts.push(`· 证据 ${evidenceCount}`);

    return parts.join(' ');
  } catch {
    return '';
  }
}

/**
 * 渲染 attention 摘要（合并成一段，不逐条唤醒）。
 *
 * `items` 的形状：`[{ id, code, detail }]`（`ledger.attention()` 的产物）。
 *
 * @param {object} [input] - 渲染输入。
 * @param {object[]} [input.items] - attention 项。
 * @param {number} [input.maxItems] - 最多列几条（默认 6）。
 * @returns {string} 摘要文本；无项时 `''`。
 */
export function renderAttentionDigest({ items = [], maxItems = 6 } = {}) {
  try {
    const rows = (Array.isArray(items) ? items : [])
      .filter((item) => item !== null && typeof item === 'object')
      .map((item) => {
        const id = typeof item.id === 'string' && item.id !== '' ? item.id : '?';
        const code = typeof item.code === 'string' && item.code !== '' ? item.code : 'attention';
        const detail = typeof item.detail === 'string' ? clipText(item.detail.trim(), MAX_ATTENTION_DETAIL_CHARS) : '';
        return detail === '' ? `- \`${id}\`（${code}）` : `- \`${id}\`（${code}）：${detail}`;
      });
    if (rows.length === 0) return '';
    const limit = Number.isFinite(maxItems) && maxItems > 0 ? Math.floor(maxItems) : 6;
    const shown = rows.slice(0, limit);
    const tail = rows.length > shown.length ? `\n- …另有 ${rows.length - shown.length} 项` : '';
    return [`【attention】${rows.length} 项需要注意：`, ...shown].join('\n') + tail;
  } catch {
    return '';
  }
}

/**
 * 按字符上限裁剪若干行（从尾部丢，并留一行"还有 N 行未显示"）。
 *
 * 必须保证返回值 `length <= maxChars`——这是调用方（每轮上下文）的硬约束。
 *
 * @param {string[]} lines - 行数组。
 * @param {number} maxChars - 字符上限。
 * @returns {string} 裁剪后的文本。
 */
function clampLines(lines, maxChars) {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : TASK_CONTEXT_MAX_CHARS;
  const all = lines.filter((line) => typeof line === 'string');
  const kept = all.slice();
  let suffix = '';
  while (kept.length > 0) {
    const dropped = all.length - kept.length;
    suffix = dropped > 0 ? `\n…（还有 ${dropped} 行未显示）` : '';
    if (kept.join('\n').length + suffix.length <= limit) break;
    kept.pop();
  }
  let text = kept.join('\n') + suffix;
  if (text.length > limit) text = `${text.slice(0, Math.max(0, limit - 1))}…`;
  return text;
}

/** 终态判断（只读 state；不 import 任务登记册，避免渲染层与内核耦合）。 */
function isTerminalState(state) {
  return state === 'done' || state === 'cancelled';
}

/** 读最后一次活动时间；没有返回 null。 */
function lastActivityOf(task) {
  const assignment = task?.assignment;
  if (assignment === null || typeof assignment !== 'object') return null;
  if (Number.isFinite(assignment.lastActivityAt)) return assignment.lastActivityAt;
  if (Number.isFinite(assignment.dispatchedAt)) return assignment.dispatchedAt;
  return null;
}

/** 截断文本并加省略号。 */
function clipText(text, max) {
  const value = typeof text === 'string' ? text : '';
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

// 契约 §7.4 也把 Resume Brief 的渲染列在本模块下；实现放在 `lib/task-recovery.js`
// （它才是"恢复"语义的家），这里只做转发，避免两份渲染逻辑漂移。
export { renderResumeBriefText } from './task-recovery.js';
