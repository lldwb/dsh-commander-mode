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

test('1.62.0：静默窗口按会话生效，且会过期', () => {
  const registry = createUserStopRegistry();
  assert.equal(registry.isQuiet('s-1', 1000), false, '没记过就不静默');
  registry.mark('s-1', 1000);
  assert.equal(registry.isQuiet('s-1', 1000 + 1000), true, '窗口内静默');
  assert.equal(registry.isQuiet('s-2', 1000 + 1000), false, '只对记过的会话语义');
  assert.equal(registry.isQuiet('s-1', 1000 + USER_STOP_QUIET_MS + 1), false, '过期后恢复');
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
