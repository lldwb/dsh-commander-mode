/**
 * **每轮注入的运行时上下文**的字符硬预算（3.1.0）。
 *
 * ## 为什么需要它
 *
 * `systemPrompt.context` 是**每轮**随用户请求下发的运行时上下文。实测两份长会话
 * （`session-226682a2` / `session-333917ef`）：
 *
 * | 项 | p50 | 累计 |
 * |---|---|---|
 * | runtime-context（每轮注入） | **2.4–3.0K 字符** | **310–548 万字符** |
 * | `subagent-settled` 完成通知 | 1.77K（max 16.5K） | 42–78 万字符 |
 *
 * 每轮注入的内容里，真正"每轮都必须提醒"的只有**结论级信息**（额度已满 → 只能复用；
 * 哪些下级离线可续做；哪些被谷峰暂停），而实现上我们多给了**明细**：每个下级的名字、
 * 状态、恢复建议逐条铺开。明细对决策的边际价值很低，却每轮都在烧上下文。
 *
 * ## 裁剪口径（不是截断字符串）
 *
 * 逐段（section）处理，按**优先级从低到高**把整段替换成它自己的 `summary`，
 * 直到塞进预算。好处是每一段的替换都是**语义完整**的（标题、计数、下一步都留着），
 * 而不是把一句话砍成半句。
 *
 * 优先级约定：数字越大越重要（0 = 最先被压缩）。调用方给"额度已满"这类
 * **当轮就必须照做**的提示最高优先级——它一旦被压缩，模型会直接做出被拒绝的动作。
 *
 * 全部压缩完仍超预算时，保留前 `budget - footer - 1` 个字符并标注"已截断"：
 * 这是最后的保险，正常情况下不该发生（摘要通常远小于预算）。
 *
 * ## 末尾固定行
 *
 * 只要发生过裁剪，就在末尾附一行：
 *
 * ```
 * 上下文预算：已压缩 N 项；明细用 timeline_read / list_agents / session_read 查。
 * ```
 *
 * 两个作用：① 模型知道"这里不是全部信息"；② 事后能从会话日志一眼看出这次注入
 * 被压缩过、压掉了几项（可归因，而不是"看起来变短了"）。
 *
 * @module dsh-commander-mode/lib/context-budget
 */

/** 预算被触发时追加的末尾行前缀（测试与文档共用这一份）。 */
export const BUDGET_FOOTER_PREFIX = '上下文预算：';

/** 明细去哪读（末尾行里点名，避免模型去猜）。 */
export const BUDGET_DETAIL_HINT = '明细用 timeline_read / list_agents / session_read 查。';

/**
 * 构造末尾那一行。
 *
 * @param {number} compressed - 被压缩的段数（≥1）。
 * @returns {string} 末尾行。
 */
export function budgetFooter(compressed) {
  const count = Number.isFinite(compressed) && compressed > 0 ? Math.floor(compressed) : 0;
  return `${BUDGET_FOOTER_PREFIX}已压缩 ${count} 项；${BUDGET_DETAIL_HINT}`;
}

/**
 * 把若干段运行时上下文压进字符预算。
 *
 * @param {object} input - 输入。
 * @param {{ key?: string, text: string, summary?: string, priority?: number }[]} input.sections -
 *   按**展示顺序**排列的段落；`priority` 越大越优先保留（默认 0）。
 * @param {number} input.budget - 字符预算；`0` / 非正数 / 非有限 = 不限。
 * @returns {{ text: string, compressed: number, truncated: boolean, chars: number }} 结果。
 *   - `text`：最终注入的文本（空段全空时返回空串）；
 *   - `compressed`：被压缩成摘要的段数；
 *   - `truncated`：是否发生了字符级截断（摘要也塞不下的极端情况）；
 *   - `chars`：最终文本长度。
 */
export function applyContextBudget({ sections, budget } = {}) {
  const rows = (Array.isArray(sections) ? sections : [])
    .filter((row) => row !== null && typeof row === 'object' && typeof row.text === 'string')
    .map((row, index) => ({
      key: typeof row.key === 'string' && row.key !== '' ? row.key : `section-${index}`,
      text: row.text,
      summary: typeof row.summary === 'string' ? row.summary : '',
      priority: Number.isFinite(row.priority) ? row.priority : 0,
      order: index,
    }))
    .filter((row) => row.text !== '');

  const joined = rows.map((row) => row.text).join('\n');
  const unlimited = !Number.isFinite(budget) || budget <= 0;
  if (unlimited || joined.length <= budget) {
    return { text: joined, compressed: 0, truncated: false, chars: joined.length };
  }

  // 预算里要给末尾那行留位置（它最长也就 ~60 字符）。
  const footerReserve = budgetFooter(rows.length).length + 1;
  const innerBudget = Math.max(0, budget - footerReserve);

  const visible = rows.map((row) => ({ ...row, current: row.text }));
  // 先压优先级低的；同优先级按**展示顺序靠后**的先压（靠后的通常是明细/附加提示）。
  const order = [...visible].sort((a, b) => (a.priority - b.priority) || (b.order - a.order));

  let total = visible.reduce((sum, row) => sum + row.current.length, 0) + (visible.length - 1);
  let compressed = 0;
  for (const target of order) {
    if (total <= innerBudget) break;
    // 已经是摘要（或没有摘要可退）就跳过——压缩一次不奏效就继续找下一段。
    if (target.current === target.summary) continue;
    const before = target.current.length;
    target.current = target.summary;
    const delta = before - target.current.length;
    if (delta > 0) {
      total -= delta;
      compressed += 1;
    }
  }

  let text = visible.map((row) => row.current).filter((part) => part !== '').join('\n');
  let truncated = false;
  if (text.length > innerBudget) {
    // 极端情况：摘要也塞不下。保留开头，明确标注被截断（不静默丢信息）。
    const marker = '…（已截断）';
    const keep = Math.max(0, innerBudget - marker.length);
    text = keep >= 20 ? `${text.slice(0, keep)}${marker}` : '';
    truncated = true;
  }
  if (compressed > 0 || truncated) {
    const footer = budgetFooter(Math.max(compressed, truncated ? 1 : 0));
    const lines = text === '' ? [] : [text];
    lines.push(footer);
    text = lines.join('\n');
  }
  // 不变式：返回值**永远**不超过预算（预算极小时连末尾行都放不下，此时优先保字符上限）。
  if (text.length > budget) text = text.slice(0, Math.max(0, Math.floor(budget)));
  return { text, compressed, truncated, chars: text.length };
}
