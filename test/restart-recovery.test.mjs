/**
 * 1.70.0：重启后「owner 已失联」要确定性说出来，别让指挥官自己摸现场。
 *
 * 现场（2026-12-02，用户问「为什么指挥官重启后重新分配任务要这么久」）：
 * - 账本里 **201 张任务的 `owner.sessionId` 全部是 null**，只记了名字（还常是 "lead" 这种泛名）；
 * - 重启后小组长 agent 全部消失，工单还在但**没有任何"谁还活着"的确定性依据**；
 * - 于是指挥官自己 list_agents / grep / read 重摸现场：实测恢复后**前 3 个回合 25-37 次工具调用**。
 *
 * 本测试钉住：① 失联判定保守（没记 sessionId 不判）；② 简报会点名失联并给出恢复动作。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { isOwnerLost, renderResumeBriefText } from '../lib/task-recovery.js';

/** 造一条任务。 */
function task(overrides = {}) {
  return {
    id: 't-1',
    state: 'working',
    title: '验证集落盘',
    owner: { sessionId: null, name: 'val-land-lead', alive: null },
    assignment: { attempts: 1, lastReportAt: null, reportSummary: '' },
    acceptance: [],
    evidence: [],
    nextAction: '',
    blocker: null,
    ...overrides,
  };
}

test('1.70.0：owner 记了 sessionId 且不在活集合 → 判失联', () => {
  const live = new Set(['session-a']);
  assert.equal(isOwnerLost(task({ owner: { sessionId: 'session-dead', name: 'x' } }), live), true);
  assert.equal(isOwnerLost(task({ owner: { sessionId: 'session-a', name: 'x' } }), live), false);
});

test('1.70.0：没记 sessionId 的任务不判失联（历史账本全是 null，猜会误报）', () => {
  assert.equal(isOwnerLost(task({ owner: { sessionId: null, name: 'lead' } }), new Set()), false);
});

test('1.70.0：终态任务不判失联；活集合未知（undefined）也不判', () => {
  assert.equal(isOwnerLost(task({ state: 'done', owner: { sessionId: 'gone', name: 'x' } }), new Set()), false);
  assert.equal(isOwnerLost(task({ owner: { sessionId: 'gone', name: 'x' } }), undefined), false);
});

test('1.70.0：简报点名失联任务，并给出"直接重建、不要先探测"的动作', () => {
  const tasks = [
    task({ id: 't-190', owner: { sessionId: 'session-dead', name: 'val-land-lead' } }),
    task({ id: 't-181', state: 'queued', owner: { sessionId: null, name: null } }),
  ];
  const brief = renderResumeBriefText({ tasks, now: Date.now(), liveOwnerSessions: new Set(['session-alive']) });
  assert.ok(brief.includes('【续做简报】'), brief);
  assert.ok(brief.includes('已随宿主重启失联'), brief);
  assert.ok(brief.includes('t-190'), brief);
  assert.ok(brief.includes('不要先探测'), brief);
  assert.ok(brief.includes('[ticket:<id>]'), '要给出可执行的任务书标记写法');
});

test('1.70.0：没有失联任务时简报不出现恢复段（不制造噪声）', () => {
  const tasks = [task({ id: 't-1', owner: { sessionId: 'session-alive', name: 'a' } })];
  const brief = renderResumeBriefText({ tasks, now: Date.now(), liveOwnerSessions: new Set(['session-alive']) });
  assert.ok(!brief.includes('已随宿主重启失联'), brief);
});

test('1.70.0：未传活集合时退化为旧行为（不点名、不误报）', () => {
  const tasks = [task({ id: 't-1', owner: { sessionId: 'session-dead', name: 'a' } })];
  const brief = renderResumeBriefText({ tasks, now: Date.now() });
  assert.ok(!brief.includes('已随宿主重启失联'), brief);
  assert.ok(!brief.includes('已失联'), brief);
});
