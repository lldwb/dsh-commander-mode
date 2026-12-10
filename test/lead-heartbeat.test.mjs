/**
 * 1.65.0：小组长「发消息」也算一次进度回报（否则登记册 lastReportAt 永远为 null）。
 *
 * 现场（Boardmate `6b630cba`）：小组长 round6-run 每 10 分钟发心跳消息，但 `t-1012` 的
 * `last_report_at` 一直是 null —— 因为心跳走 `send_message` 而非 `commander_ticket_update`。
 * 结果停滞规则每轮都判它停滞，同一条 attention 在整段会话里出现 1708 次。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

/** 复刻 agent.js `noteLeadHeartbeat` 的判据（同一口径的纯函数）。 */
function pickTaskToMark(tasks, name) {
  for (const task of tasks) {
    if (task?.state !== 'working') continue;
    if (task?.owner?.name !== name) continue;
    if (task?.assignment?.report === 'ready') continue;
    return task.id;
  }
  return null;
}

test('1.65.0：小组长发消息 → 命中它名下的 working 任务', () => {
  const tasks = [
    { id: 't-1', state: 'working', owner: { name: 'round6-run' }, assignment: { report: null } },
    { id: 't-2', state: 'working', owner: { name: 'other' }, assignment: { report: null } },
  ];
  assert.equal(pickTaskToMark(tasks, 'round6-run'), 't-1');
});

test('1.65.0：终态任务 / 已 ready 的任务不再被心跳覆盖', () => {
  const done = [{ id: 't-1', state: 'done', owner: { name: 'lead-a' }, assignment: { report: null } }];
  assert.equal(pickTaskToMark(done, 'lead-a'), null, '终态不该被心跳改回 progress');
  const ready = [{ id: 't-2', state: 'working', owner: { name: 'lead-b' }, assignment: { report: 'ready' } }];
  assert.equal(pickTaskToMark(ready, 'lead-b'), null, 'ready 等着验收，不该被降回 progress');
});

test('1.65.0：没有匹配 owner 的任务 → 不动作（不猜）', () => {
  const tasks = [{ id: 't-1', state: 'working', owner: { name: 'someone-else' }, assignment: { report: null } }];
  assert.equal(pickTaskToMark(tasks, 'unknown-lead'), null);
});

test('1.97.0：心跳落账用 status（不是 report）——旧写法会被 applyReport 抛错吞掉', async () => {
  const { applyReport } = await import('../lib/task-register.js');
  const task = {
    id: 't-1',
    sessionId: 'session-a',
    state: 'working',
    owner: { sessionId: null, name: 'lead-a', alive: null },
    assignment: { report: null, lastReportAt: null, reportSummary: '', question: '' },
    history: [],
    updatedAt: 1000,
  };
  // 正确写法：status → 落 lastReportAt + report='progress'
  const next = applyReport(task, { status: 'progress', summary: '在做', at: 2000 });
  assert.equal(next.assignment.report, 'progress');
  assert.equal(next.assignment.lastReportAt, 2000);
  assert.equal(next.assignment.reportSummary, '在做');
  // 旧写法（report 字段）必须抛错——这正是线上被 catch 吞掉的形态
  assert.throws(() => applyReport(task, { report: 'progress', summary: '在做', at: 2000 }), /未知的回报状态/u);
});
