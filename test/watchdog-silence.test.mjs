/**
 * 1.79.0：**应用重启 / 用户停止 → 看门狗不发通知**。
 *
 * 用户要求：「如果是应用重启或者用户停止，就不能触发看门狗通知」。
 *
 * 两条独立的静默来源：
 *
 * 1. **应用重启**（本版新增）：重启让所有 agent 重新创建、小组长暂时失联，巡检第一轮必然把
 *    "刚重启"误判成"任务停滞 / owner 失联"，于是用户一开机就被催办、被补投通知轰炸。
 *    本版加 `DEFAULT_BOOT_GRACE_MS`（3 分钟）静默窗口，窗口内 wake/notify 一律降级为 context
 *    （下一轮上下文能看到，但不唤醒、不进待投递队列）。
 * 2. **用户停止**（1.62.0 起有，1.79.0 收紧）：用户点停止后**一直静默**，直到用户自己再说话
 *    （`resume()`），而不是固定 60 秒后自动恢复催办。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_BOOT_GRACE_MS, TaskSupervisor } from '../lib/supervisor.js';
import { USER_STOP_QUIET_MS, createUserStopRegistry } from '../lib/user-stop.js';

/** 造一个能被 execute 处理的最小 entry。 */
function entryOf(sessionId) {
  return { sessionId, dedupe: new Map(), agent: undefined, runtime: {}, contextActions: [] };
}

/** 造一个 supervisor（注入**可变**时钟：inBootGrace 读时钟，不是 execute 的 now 参数）。 */
function supervisorAt(nowMs, options = {}) {
  const clock = { value: nowMs };
  const supervisor = new TaskSupervisor({ now: () => clock.value, ...options });
  return { supervisor, clock };
}

test('1.79.0：起步后 3 分钟内的 wake 被降级为 context（不唤醒）', () => {
  const at = 1_000_000;
  const { supervisor, clock } = supervisorAt(at);
  let steered = 0;
  supervisor.steer = () => { steered += 1; return true; };
  const entry = entryOf('s-1');

  clock.value = at + 10_000;
  const outcome = supervisor.execute(entry, {}, {
    kind: 'wake', code: 'stalled', text: '该推进了', dedupeKey: 'stalled:s-1',
  }, clock.value, 0);

  assert.equal(steered, 0, '静默窗口内不应 wake');
  assert.equal(outcome.wakeUsed, 0, '不应消耗预算');
  assert.equal(outcome.context?.code, 'stalled', '应降级为 context');
});

test('1.79.0：起步后 3 分钟内的 notify 被降级（不进待投递队列）', () => {
  const at = 1_000_000;
  const { supervisor, clock } = supervisorAt(at);
  let queued = 0;
  supervisor.queueNotice = () => { queued += 1; };
  const entry = entryOf('s-1');

  clock.value = at + 30_000;
  supervisor.execute(entry, {}, {
    kind: 'notify', code: 'task-stale', text: '任务停滞', dedupeKey: 'stale:s-1',
  }, clock.value, 0);

  assert.equal(queued, 0, '静默窗口内不应通知');
});

test('1.79.0：窗口过后恢复唤醒（不是永久沉默）', () => {
  const at = 1_000_000;
  const { supervisor, clock } = supervisorAt(at);
  let steered = 0;
  supervisor.steer = () => { steered += 1; return true; };
  const entry = entryOf('s-1');

  clock.value = at + DEFAULT_BOOT_GRACE_MS + 1;
  const outcome = supervisor.execute(entry, {}, {
    kind: 'wake', code: 'stalled', text: '该推进了', dedupeKey: 'stalled:s-1',
  }, clock.value, 0);

  assert.equal(steered, 1, '窗口结束后应正常唤醒');
  assert.equal(outcome.wakeUsed, 1);
});

test('1.79.0：bootGraceMs=0 可关闭该窗口（测试/特殊部署）', () => {
  const at = 1_000_000;
  const { supervisor } = supervisorAt(at, { bootGraceMs: 0 });
  let steered = 0;
  supervisor.steer = () => { steered += 1; return true; };
  supervisor.execute(entryOf('s-1'), {}, {
    kind: 'wake', code: 'stalled', text: 'x', dedupeKey: 'k',
  }, at + 1, 0);
  assert.equal(steered, 1);
  assert.equal(supervisor.inBootGrace(), false);
});

test('1.79.0：inBootGrace 在窗口内为真、窗口外为假', () => {
  const at = 1_000_000;
  const { supervisor, clock } = supervisorAt(at);
  assert.equal(supervisor.inBootGrace(), true);
  clock.value = at + DEFAULT_BOOT_GRACE_MS - 1;
  assert.equal(supervisor.inBootGrace(), true, '窗口末尾前一毫秒仍静默');
  clock.value = at + DEFAULT_BOOT_GRACE_MS;
  assert.equal(supervisor.inBootGrace(), false, '整窗口过后恢复');
});

test('1.79.0：用户停止后长期静默（直到用户再说话）', () => {
  const registry = createUserStopRegistry();
  registry.mark('s-1', 1000);
  // 旧行为是 60 秒后自动恢复催办；新语义是一直静默。
  assert.equal(registry.isQuiet('s-1', 1000 + 10 * 60_000), true);
  assert.equal(USER_STOP_QUIET_MS, Infinity);
  registry.resume('s-1');
  assert.equal(registry.isQuiet('s-1', 1000 + 10 * 60_000), false);
});
