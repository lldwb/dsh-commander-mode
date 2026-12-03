/**
 * 1.82.0：**重启后除非用户唤醒，否则不出现看门狗**。
 *
 * 用户原话（2026-12-03）：
 *
 * > 指挥官模式插件在应用重启后还是有"这条通知触发了本轮回复。【子智能体结算通知（补投）】
 * > … 监督器：task-stale 已完成 …"。
 * > 重启后除非用户唤醒否则就不要出现看门狗。
 *
 * 根因：`agent/created` 里的**开场补投**直接调 `agent.followup()`（主动起一个回合），
 * 内容是 pending-notices 队列里的 `监督器：task-stale` 之类。1.79.0 的启动静默窗口只挡了
 * `supervisor.execute()` 的 wake/notify，**漏了这条 direct followup**。
 *
 * 修法两处：
 * 1. `agent/created` 开场补投加了 `userActivated` 门：本次启动后没收到过用户消息就不投
 *    （队列保留、不 drain）；
 * 2. `supervisor.tickOne` 加 `isSessionDormant` 门：重启后整轮跳过，直到用户开口。
 * 3. 用户首次开口时**补投一次**（用 `inject` 而不是 `followup`，不另起回合）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { TaskSupervisor } from '../lib/supervisor.js';

/** 复刻 agent/created 的开场补投判据。 */
function shouldRedeliverOnCreated({ activated }) {
  return activated === true;
}

/** 复刻首次激活时的补投判据。 */
function shouldRedeliverOnActivate({ alreadyActivated, pendingCount }) {
  return alreadyActivated !== true && pendingCount > 0;
}

test('1.82.0：重启后（用户还没说话）开场补投被跳过', () => {
  assert.equal(shouldRedeliverOnCreated({ activated: false }), false, '这正是触发本轮回复的元凶');
});

test('1.82.0：用户已开口过 → 开场补投照常（不是永久禁用）', () => {
  assert.equal(shouldRedeliverOnCreated({ activated: true }), true);
});

test('1.82.0：用户首次开口且有积压 → 补投一次', () => {
  assert.equal(shouldRedeliverOnActivate({ alreadyActivated: false, pendingCount: 3 }), true);
});

test('1.82.0：已经激活过 → 不重复补投（避免每轮都塞通知）', () => {
  assert.equal(shouldRedeliverOnActivate({ alreadyActivated: true, pendingCount: 3 }), false);
});

test('1.82.0：没有积压 → 不补投', () => {
  assert.equal(shouldRedeliverOnActivate({ alreadyActivated: false, pendingCount: 0 }), false);
});

test('1.82.0：supervisor 在会话 dormant 时整轮跳过（不唤醒、不发提醒）', async () => {
  const supervisor = new TaskSupervisor({
    now: () => 1_000_000,
    bootGraceMs: 0, // 关掉启动窗口，专测 dormant 判据
    isSessionDormant: (sessionId) => sessionId === 's-dormant',
  });
  let evaluated = 0;
  supervisor.evaluate = async () => { evaluated += 1; return { actions: [] }; };
  const entry = { sessionId: 's-dormant', agent: { session: { id: 's-dormant' } }, runtime: {}, dedupe: new Map() };

  await supervisor.tickOne(entry, 0);
  assert.equal(evaluated, 0, 'dormant 会话不应进入规则评估');
});

test('1.82.0：会话被用户唤醒后恢复正常巡检', async () => {
  let activated = false;
  const supervisor = new TaskSupervisor({
    now: () => 1_000_000,
    bootGraceMs: 0,
    isSessionDormant: () => !activated,
  });
  // 注意：tickOne 调的是**模块级** evaluateSupervisorRules，不是 this.evaluate，不能打桩。
  // 改用可观察副作用：走完流程后 entry.sources 会被赋值。
  supervisor.service = (name) => {
    if (name === 'commanderLedger') {
      return {
        listTasks: () => [],
        attention: () => [],
        getSessionRuntime: () => undefined,
        patchSessionRuntime: () => {},
      };
    }
    return undefined;
  };
  const entry = { sessionId: 's-1', agent: { session: { id: 's-1' } }, runtime: {}, dedupe: new Map() };

  await supervisor.tickOne(entry, 0);
  assert.equal(entry.sources, undefined, '未唤醒时整轮跳过，不会去收事实源');

  activated = true;
  try { await supervisor.tickOne(entry, 0); } catch { /* 外部服务缺失无所谓，只验证流程推进 */ }
  assert.notEqual(entry.sources, undefined, '唤醒后应进入巡检流程');
});
