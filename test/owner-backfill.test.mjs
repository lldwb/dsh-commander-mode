/**
 * 1.71.0：owner 会话自动回填。
 *
 * 背景：1.70.0 只让**新派**任务带 `owner.sessionId`；升级前的老账本（实测 201 张任务）
 * `owner.sessionId` 全是 null，只有 `owner.name` / `assignment.ref`。
 * 本模块把它们自动补齐，让升级收益覆盖历史任务。
 *
 * 规则（必须钉住，否则一次加载顺序问题就会把全部任务误标失联）：
 * 1. 名字对得上活 agent → 绑 sessionId + alive:true；
 * 2. 观察过现场但对不上 → alive:false（确定失联，可被简报点名）；
 * 3. **读不到现场（observed=false）→ 一律不动作**。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { liveSessionsByName, normalizeOwnerName, planOwnerBackfill } from '../lib/owner-backfill.js';

/** 造一条任务。 */
function task(overrides = {}) {
  return {
    id: 't-1',
    state: 'working',
    title: '任务',
    owner: { sessionId: null, name: null, alive: null },
    assignment: { ref: null },
    ...overrides,
  };
}

/** 造活 agent。 */
function agent(name, id) {
  return { name, session: { id } };
}

test('1.71.0：名字对得上活 agent → 绑定 sessionId 且 alive:true', () => {
  const plan = planOwnerBackfill({
    tasks: [task({ id: 't-190', assignment: { ref: 'val-land-lead' } })],
    liveByName: liveSessionsByName([agent('val-land-lead', 'session-child-1')]),
    liveSessions: new Set(['session-child-1']),
    observed: true,
  });
  assert.equal(plan.bound, 1);
  assert.equal(plan.patches.length, 1);
  // owner.name 原本为空 → 用命中的名字补上（便于简报显示"谁在执行"）
  assert.deepEqual(plan.patches[0].owner, { sessionId: 'session-child-1', name: 'val-land-lead', alive: true });
});

test('1.71.0：观察过现场但对不上 → 标 alive:false（可被点名失联）', () => {
  const plan = planOwnerBackfill({
    tasks: [task({ id: 't-194', owner: { sessionId: null, name: 'lead', alive: null }, assignment: { ref: 'bulk-copy-crash-lead' } })],
    liveByName: liveSessionsByName([agent('someone-else', 'session-x')]),
    liveSessions: new Set(['session-x']),
    observed: true,
  });
  assert.equal(plan.markedLost, 1);
  assert.equal(plan.patches[0].owner.alive, false);
});

test('1.71.0：读不到现场（observed=false）→ 一个都不动', () => {
  const plan = planOwnerBackfill({
    tasks: [task({ id: 't-1', owner: { sessionId: null, name: 'lead', alive: null } })],
    liveByName: new Map(),
    liveSessions: new Set(),
    observed: false,
  });
  assert.deepEqual(plan.patches, []);
  assert.equal(plan.bound, 0);
  assert.equal(plan.markedLost, 0);
});

test('1.71.0：owner 已绑到活会话 → 不重复写（避免每轮落盘）', () => {
  const plan = planOwnerBackfill({
    tasks: [task({ owner: { sessionId: 'session-live', name: 'a', alive: true } })],
    liveByName: liveSessionsByName([agent('a', 'session-live')]),
    liveSessions: new Set(['session-live']),
    observed: true,
  });
  assert.deepEqual(plan.patches, []);
});

test('1.71.0：终态任务与无名任务不参与回填', () => {
  const plan = planOwnerBackfill({
    tasks: [
      task({ id: 't-done', state: 'done', assignment: { ref: 'gone-lead' } }),
      task({ id: 't-noname', owner: { sessionId: null, name: null, alive: null }, assignment: { ref: null } }),
    ],
    liveByName: liveSessionsByName([agent('x', 'session-x')]),
    liveSessions: new Set(['session-x']),
    observed: true,
  });
  assert.deepEqual(plan.patches, []);
  assert.equal(plan.skipped, 1, '无名任务计入 skipped');
});

test('1.71.0：名字比对不区分大小写与首尾空白', () => {
  assert.equal(normalizeOwnerName('  Val-Land-Lead '), 'val-land-lead');
  const plan = planOwnerBackfill({
    tasks: [task({ assignment: { ref: '  VAL-LAND-LEAD ' } })],
    liveByName: liveSessionsByName([agent('val-land-lead', 'session-c')]),
    liveSessions: new Set(['session-c']),
    observed: true,
  });
  assert.equal(plan.bound, 1);
});

test('1.71.0：泛名 lead 绝不能匹配到根会话（干跑抓到的真实误判）', () => {
  // 真实账本：6b630cba 的 t-1046/t-1052 写着 owner.name='lead'，而根 agent 也叫 'lead'。
  // 一次回填曾把它们绑到根会话自己身上——比不修更糟。
  const plan = planOwnerBackfill({
    tasks: [
      task({ id: 't-1046', owner: { sessionId: null, name: 'lead', alive: null }, assignment: { ref: 'bulk-copy-crash-lead' } }),
      task({ id: 't-1052', owner: { sessionId: null, name: 'lead', alive: null }, assignment: { ref: 'install-1920-lead' } }),
    ],
    liveByName: liveSessionsByName([agent('lead', 'session-root')]),
    liveSessions: new Set(['session-root']),
    observed: true,
  });
  assert.equal(plan.bound, 0, '泛名不参与匹配，不能绑到根会话');
  assert.equal(plan.markedLost, 2, '应判为失联');
});
