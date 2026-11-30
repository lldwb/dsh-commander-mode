/**
 * `lib/tickets.js`（9.0.0 保留部分）的测试。
 *
 * 这个文件只该剩两样东西：**计划确认协议**与**执行者回报解析**。测试同时钉住
 * "旧工单状态机已经删掉" —— 那些导出（`TICKET_STATUS` / `createTicketRecord` /
 * `applyStatus` / `ticketView` …）一旦回来，说明有人把 8.x 的实现又抄回来了。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import * as tickets from '../lib/tickets.js';
import {
  PLAN_ADJUST_LABEL,
  PLAN_CONFIRM_LABEL,
  PLAN_QUESTION_ID,
  REPORT_STATUS,
  REPORT_TO_STATE,
  findPlanQuestion,
  isPlanConfirmed,
  parseReportStatus,
  planHash,
} from '../lib/tickets.js';
import { REPORT_STATES } from '../lib/task-register.js';

test('保留导出：协议常量 / 计划确认 / 回报解析都在', () => {
  assert.equal(PLAN_QUESTION_ID, 'commander-plan');
  assert.equal(PLAN_CONFIRM_LABEL, '确认，开始执行');
  assert.equal(PLAN_ADJUST_LABEL, '需要调整');
  assert.deepEqual(Object.values(REPORT_STATUS), ['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped']);
  assert.equal(typeof planHash, 'function');
  assert.equal(typeof findPlanQuestion, 'function');
  assert.equal(typeof isPlanConfirmed, 'function');
  assert.equal(typeof parseReportStatus, 'function');
  assert.equal(typeof REPORT_TO_STATE, 'object');
});

test('已删除的工单状态机导出不能回来（§10 删除清单）', () => {
  for (const removed of [
    'TICKET_STATUS',
    'TERMINAL_STATUSES',
    'UPDATABLE_STATUSES',
    'ASSIGNMENT_CHANNEL',
    'createTicketRecord',
    'recordAssignment',
    'settleAssignment',
    'applyReport',
    'applyStatus',
    'attentionOf',
    'isTerminal',
    'isOpen',
    'ticketStage',
    'needsPerson',
    'isStalled',
    'renderTicketBoard',
    'ticketView',
    'ticketViews',
  ]) {
    assert.equal(tickets[removed], undefined, `${removed} 应该已删除（迁到 task-register / ticket-tools）`);
  }
});

test('REPORT_TO_STATE 与 task-register 的 REPORT_STATES 是同一张表', () => {
  assert.deepEqual({ ...REPORT_TO_STATE }, { ...REPORT_STATES });
  assert.equal(REPORT_TO_STATE.ready, 'waiting_person');
  assert.equal(REPORT_TO_STATE.dropped, 'cancelled');
});

test('planHash：同一份计划稳定；措辞变化后哈希变化', () => {
  const question = {
    header: '计划确认',
    question: '按这个计划执行吗？',
    options: [{ label: PLAN_CONFIRM_LABEL }, { label: PLAN_ADJUST_LABEL }],
  };
  const first = planHash(question);
  assert.match(first, /^[0-9a-f]{16}$/u);
  assert.equal(planHash({ ...question }), first, '同一份计划哈希稳定');
  assert.notEqual(planHash({ ...question, question: '按这个计划执行吗？（改）' }), first);
  assert.notEqual(planHash({ ...question, options: [{ label: PLAN_CONFIRM_LABEL }] }), first);
});

test('findPlanQuestion：只认 id=commander-plan', () => {
  const plan = { id: PLAN_QUESTION_ID, question: 'q', options: [] };
  assert.equal(findPlanQuestion({ questions: [plan, { id: 'other' }] }), plan);
  assert.equal(findPlanQuestion({ questions: [{ id: 'other' }] }), undefined);
  assert.equal(findPlanQuestion({}), undefined);
  assert.equal(findPlanQuestion(null), undefined);
});

test('isPlanConfirmed：精确 label / 用户自定义「确认…」算授权；跳过与调整不算', () => {
  const exact = isPlanConfirmed({}, { answers: [{ id: PLAN_QUESTION_ID, selected: [PLAN_CONFIRM_LABEL] }] });
  assert.equal(exact.confirmed, true);

  const custom = isPlanConfirmed({}, { answers: [{ id: PLAN_QUESTION_ID, selected: [], custom: '确认，开始吧' }] });
  assert.equal(custom.confirmed, true);

  const adjust = isPlanConfirmed({}, { answers: [{ id: PLAN_QUESTION_ID, selected: [PLAN_ADJUST_LABEL] }] });
  assert.equal(adjust.confirmed, false);

  const skipped = isPlanConfirmed({}, { answers: [{ id: PLAN_QUESTION_ID, selected: [] }] });
  assert.equal(skipped.confirmed, false);

  assert.equal(isPlanConfirmed({}, {}).confirmed, false);
  assert.equal(isPlanConfirmed({}, null).confirmed, false);
});

test('parseReportStatus：容忍前缀 / 粗体 / 中英文冒号；找不到返回 undefined', () => {
  assert.equal(parseReportStatus('STATUS: ready\n摘要：做完了').status, 'ready');
  assert.equal(parseReportStatus('- STATUS: blocked').status, 'blocked');
  assert.equal(parseReportStatus('**STATUS：** failed').status, 'failed');
  assert.equal(parseReportStatus('第一行\n  status: progress').status, 'progress');
  assert.equal(parseReportStatus('没有状态行'), undefined);
  assert.equal(parseReportStatus(''), undefined);
  assert.equal(parseReportStatus(null), undefined);
  assert.equal(parseReportStatus('STATUS: unknown'), undefined, '只认六态');
  // 解析结果带上原文摘要（≤2000）。
  assert.equal(parseReportStatus('STATUS: ready\n细节').summary, 'STATUS: ready\n细节');
});
