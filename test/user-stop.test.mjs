/**
 * 「用户主动停止 → 看门狗闭嘴」的测试（1.62.0）。
 *
 * 用户原话：用户触发的停止，不能调用指挥官的看门狗。
 * 这里钉三件事：① 停止判定只认 `aborted + user`；② 静默窗口按会话生效；
 * ③ 监督器在静默窗口内不评估、不唤醒。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { USER_STOP_QUIET_MS, createUserStopRegistry, isUserStop } from '../lib/user-stop.js';
import { TaskSupervisor } from '../lib/supervisor.js';

test('1.62.0：只有 aborted + user 才算用户停止', () => {
  assert.equal(isUserStop({ kind: 'aborted', reason: { kind: 'user' } }), true);
  assert.equal(isUserStop({ kind: 'aborted', reason: 'user' }), true);
  // 其它来源都不能误判。
  assert.equal(isUserStop({ kind: 'aborted', reason: { kind: 'parent' } }), false);
  assert.equal(isUserStop({ kind: 'aborted', reason: { kind: 'hook', reason: 'degeneration' } }), false);
  assert.equal(isUserStop({ kind: 'aborted', reason: { kind: 'disposed' } }), false);
  assert.equal(isUserStop({ kind: 'completed' }), false);
  assert.equal(isUserStop(undefined), false);
  assert.equal(isUserStop(null), false);
});

test('1.79.0：用户停止后**一直静默**，直到用户自己再说话（resume）', () => {
  const registry = createUserStopRegistry();
  assert.equal(registry.isQuiet('s-1', 1000), false, '没记过就不静默');
  registry.mark('s-1', 1000);
  assert.equal(registry.isQuiet('s-1', 1000 + 1000), true, '窗口内静默');
  assert.equal(registry.isQuiet('s-2', 1000 + 1000), false, '只对记过的会话语义');
  // 1.79.0：默认窗口是无限期——不再"过一分钟自动恢复催办"。
  assert.equal(registry.isQuiet('s-1', 1000 + 24 * 3600 * 1000), true, '很久之后仍然静默');
  // 用户重新开口 → 解除。
  registry.resume('s-1');
  assert.equal(registry.isQuiet('s-1', 1000 + 2000), false, 'resume 后恢复');
});

test('1.79.0：显式传有限窗口时仍按时间窗过期（保留旧行为，测试用）', () => {
  const registry = createUserStopRegistry();
  registry.mark('s-1', 1000);
  assert.equal(registry.isQuiet('s-1', 1000 + 100, 500), true, '窗口内');
  assert.equal(registry.isQuiet('s-1', 1000 + 600, 500), false, '超出显式窗口');
  // 默认常量本身是无限期
  assert.equal(USER_STOP_QUIET_MS, Infinity);
});

test('1.62.0：注册表容量有上限（长期运行不会无限增长）', () => {
  const registry = createUserStopRegistry();
  for (let index = 0; index < 700; index += 1) registry.mark(`s-${index}`, index);
  // 最老的应被清掉，最近的一定还在。
  assert.equal(registry.isQuiet('s-699', 699 + 1000, 5000), true);
});

test('1.62.0：用户刚停手时监督器 tick 直接跳过（不唤醒、不提醒）', async () => {
  let quiet = true;
  const supervisor = new TaskSupervisor({
    // 1.79.0：启动静默窗口默认开启；这些用例测的是巡检规则本身，显式关掉。
    bootGraceMs: 0,
    getService: () => undefined,
    isUserQuiet: () => quiet,
  });
  const agent = { session: { id: 's-stop', header: { id: 's-stop' } }, status: 'idle', steer: () => {} };
  supervisor.track(agent);
  const entry = supervisor.entries.get('s-stop');
  // tickOne 在静默时立刻返回，不推进任何预算。
  const used = await supervisor.tickOne(entry, 0);
  assert.equal(used, 0);
  // 恢复后不会因为 quiet 而报错（拿不到账本也只是零动作）。
  quiet = false;
  const usedAfter = await supervisor.tickOne(entry, 0);
  assert.equal(usedAfter, 0);
});
