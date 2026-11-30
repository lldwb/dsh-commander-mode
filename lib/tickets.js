/**
 * 计划授权与执行者回报的**纯文本协议片段**（9.0.0 保留部分）。
 *
 * ## 为什么只剩这些
 *
 * 8.x 的工单状态机、派发记录、看板渲染全部迁到 `lib/task-register.js`（纯函数）与
 * `lib/ticket-tools.js`（工具层）。这里只留两样**与 DSH 提示词/工具参数直接耦合**的东西：
 *
 * 1. **计划确认协议**：`ask_user_question` 的问题 id 与选项 label 是硬约定 —— 模型必须用
 *    这个 id 问、用户必须选这个 label 才算授权。改一个字都会让 `isPlanConfirmed` 失效。
 * 2. **执行者回报解析**：执行者在最终答复里写 `STATUS: ready` 这类行，指挥者据此回报。
 *
 * 这两样都不碰账本、不读时间，因此保持成纯函数最省心。
 *
 * @module dsh-commander-mode/lib/tickets
 */

import { createHash } from 'node:crypto';

import { REPORT_STATES } from './task-register.js';

/** 计划确认问题的固定 id（协议要求模型必须用这个 id）。 */
export const PLAN_QUESTION_ID = 'commander-plan';

/** 计划确认问题里"确认执行"选项的固定 label（精确匹配才算授权）。 */
export const PLAN_CONFIRM_LABEL = '确认，开始执行';

/** 计划确认问题里"需要调整"选项的固定 label（不授权）。 */
export const PLAN_ADJUST_LABEL = '需要调整';

/** 执行者回报的六态（与 Super-agent 的 Report 对齐）。 */
export const REPORT_STATUS = Object.freeze({
  PROGRESS: 'progress',
  WAITING: 'waiting',
  READY: 'ready',
  BLOCKED: 'blocked',
  FAILED: 'failed',
  DROPPED: 'dropped',
});

/**
 * 六态回报 → 任务状态（与 `task-register` 的 `REPORT_STATES` 是同一张表）。
 *
 * 这里再导出一次是为了兼容既有调用方（协议渲染 / 旧测试）——**不要**在这里改映射，
 * 改 `lib/task-register.js` 的 `REPORT_STATES`。
 */
export const REPORT_TO_STATE = REPORT_STATES;

/**
 * 计算一次计划确认的哈希。
 *
 * 只对"面向用户的计划文本 + 确认问题 + 选项"取哈希：模型重写措辞时哈希会变，这是有意的
 * ——授权绑定的是**用户当时看到的那份计划**，不是"任何计划"。
 *
 * @param {object} question - `ask_user_question` 里的一个问题对象。
 * @returns {string} 16 位十六进制哈希。
 */
export function planHash(question) {
  const options = Array.isArray(question?.options) ? question.options : [];
  const text = [
    typeof question?.header === 'string' ? question.header : '',
    typeof question?.question === 'string' ? question.question : '',
    ...options.map((option) => (typeof option?.label === 'string' ? option.label : '')),
  ].join('\n');
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * 从 `ask_user_question` 的调用参数里找计划确认问题。
 *
 * @param {unknown} args - 工具参数。
 * @returns {object | undefined} 问题对象（id 必须是 `commander-plan`）。
 */
export function findPlanQuestion(args) {
  const questions = Array.isArray(args?.questions) ? args.questions : [];
  return questions.find((question) => question?.id === PLAN_QUESTION_ID);
}

/**
 * 判断一份计划是否被**明确确认**。
 *
 * 确定性规则：对应答案的 `selected` 里必须**精确包含** `确认，开始执行`；用户自己输入
 * 以"确认"开头的自定义答案也算（`custom`）。被跳过（selected 为空且无 custom）不算。
 *
 * @param {object} question - 计划确认问题。
 * @param {unknown} value - `ask_user_question` 的返回值（`{ answers: [...] }`）。
 * @returns {{ confirmed: boolean, answer: object | undefined }} 判定结果。
 */
export function isPlanConfirmed(question, value) {
  void question;
  const answers = Array.isArray(value?.answers) ? value.answers : [];
  const answer = answers.find((item) => item?.id === PLAN_QUESTION_ID);
  if (answer === undefined || answer === null) return { confirmed: false, answer: undefined };
  const selected = Array.isArray(answer.selected) ? answer.selected.map(String) : [];
  if (selected.includes(PLAN_CONFIRM_LABEL)) return { confirmed: true, answer };
  const custom = typeof answer.custom === 'string' ? answer.custom.trim() : '';
  if (custom.startsWith('确认')) return { confirmed: true, answer };
  return { confirmed: false, answer };
}

/**
 * 解析执行者回报里的 `STATUS:` 行。
 *
 * 约定（写进协议与 specialist 工具描述）：
 *
 * ```
 * STATUS: ready
 * 摘要：...
 * ```
 *
 * 容忍 `- ` / `* ` 前缀、`**STATUS:**`、中英文冒号。找不到时返回 `undefined` —— 调用方
 * 应把结果当成"未结构化"，不要猜。
 *
 * @param {unknown} text - 执行者最终答复。
 * @returns {{ status: string, summary: string } | undefined} 解析结果。
 */
export function parseReportStatus(text) {
  if (typeof text !== 'string' || text === '') return undefined;
  const match = /(?:^|\n)\s*(?:[-*]\s*)?(?:\*\*)?status(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(progress|waiting|ready|blocked|failed|dropped)\b/i.exec(text);
  if (match === null) return undefined;
  const status = match[1].toLowerCase();
  return { status, summary: text.trim().slice(0, 2000) };
}
