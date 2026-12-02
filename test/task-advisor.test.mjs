/**
 * 任务监督者（task advisor）测试 —— 参考 OpenClaw 的 Advisor（用户口中的「小龙虾」）。
 *
 * Advisor 的机制：按时间/工具调用次数审查主会话是否跑偏，命中就注入**一句**纠正，
 * 在正轨上不干预；有 immuneTurns 冷却与每小时配额；只建议、不接管。
 *
 * 本模块把五类跑偏里**能确定性判定**的四类做掉（零模型成本），并保留 Advisor 的有界约束。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_TASK_ADVISOR,
  DRIFT_KIND,
  adviceGate,
  callFingerprint,
  detectFalseResult,
  detectRepeatFailure,
  detectScopeCreep,
  detectWaitCompleted,
  renderCorrection,
  shouldReview,
} from '../lib/task-advisor.js';

test('1.66.0：重复失败步骤 —— 同一动作连续失败到阈值才命中', () => {
  const recent = [
    { fingerprint: 'pwsh:npm test', failed: true },
    { fingerprint: 'pwsh:npm test', failed: true },
    { fingerprint: 'pwsh:npm test', failed: true },
  ];
  const hit = detectRepeatFailure({ recent, threshold: 3 });
  assert.ok(hit !== null);
  assert.equal(hit.kind, DRIFT_KIND.REPEAT_FAILURE);
  assert.equal(hit.count, 3);

  // 中间成功过 → 不算连续
  assert.equal(detectRepeatFailure({
    recent: [
      { fingerprint: 'pwsh:npm test', failed: true },
      { fingerprint: 'read:x', failed: false },
      { fingerprint: 'pwsh:npm test', failed: true },
      { fingerprint: 'pwsh:npm test', failed: true },
    ],
    threshold: 3,
  }), null);

  // 不同的失败动作 → 不算"同一个错误反复尝试"
  assert.equal(detectRepeatFailure({
    recent: [
      { fingerprint: 'a:1', failed: true },
      { fingerprint: 'b:2', failed: true },
      { fingerprint: 'c:3', failed: true },
    ],
    threshold: 3,
  }), null);
});

test('1.66.0：等待已完成的工作 —— owner 子树全 inactive 却仍是 working', () => {
  const tasks = [{ id: 't-1', state: 'working', owner: { name: 'lead-a' } }];
  const members = [{ path: 'lead-a', activity: 'inactive' }];
  const hits = detectWaitCompleted({ tasks, members });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, DRIFT_KIND.WAIT_COMPLETED);

  // owner 还在跑 → 不命中
  assert.deepEqual(detectWaitCompleted({ tasks, members: [{ path: 'lead-a', activity: 'running' }] }), []);
  // 读不到成员快照 → 不猜
  assert.deepEqual(detectWaitCompleted({ tasks, members: [] }), []);
});

test('1.66.0：偏离用户请求 —— 写入落在声明范围之外', () => {
  const task = { id: 't-2', writeScopes: ['src/assistant/'] };
  const creep = detectScopeCreep({ task, written: ['src/assistant/ok.mjs', 'src/unrelated.mjs'] });
  assert.ok(creep !== null);
  assert.equal(creep.kind, DRIFT_KIND.SCOPE_CREEP);
  assert.deepEqual(creep.outside, ['src/unrelated.mjs']);

  // 都在范围内 → 不命中
  assert.equal(detectScopeCreep({ task, written: ['src/assistant/a.mjs'] }), null);
  // 没有声明范围 → 不判（不猜）
  assert.equal(detectScopeCreep({ task: { id: 't-3' }, written: ['x.mjs'] }), null);
});

test('1.66.0：虚报工具结果 —— 报 ready 但没有任何可回查证据', () => {
  const fake = { id: 't-4', assignment: { report: 'ready' }, evidence: [] };
  assert.equal(detectFalseResult({ task: fake })?.kind, DRIFT_KIND.FALSE_RESULT);

  // 有证据 → 不命中
  assert.equal(detectFalseResult({ task: { ...fake, evidence: [{ kind: 'commit', ref: 'abc1234' }] } }), null);
  // 没报 ready → 不命中
  assert.equal(detectFalseResult({ task: { ...fake, assignment: { report: 'progress' } } }), null);
});

test('1.66.0：纠正只有一句、可执行（Advisor 口径）', () => {
  const text = renderCorrection({ kind: DRIFT_KIND.REPEAT_FAILURE, fingerprint: 'pwsh:npm test', count: 3 });
  assert.ok(text.includes('监督者'), text);
  assert.ok(text.split('\n').length === 1, '必须是一句，不堆叠');
  assert.ok(text.length < 200, String(text.length));
});

test('1.66.0：触发条件 —— 时间到了或调用次数到了才审查（Advisor 的两个维度）', () => {
  const now = 10_000_000;
  // 默认：20 分钟、按调用次数关闭
  assert.equal(shouldReview({ now, lastReviewAt: 0, everyMinutes: 20, everyToolCalls: 0 }), true, '首次必须审');
  assert.equal(shouldReview({ now, lastReviewAt: now - 5 * 60_000, everyMinutes: 20 }), false);
  assert.equal(shouldReview({ now, lastReviewAt: now - 21 * 60_000, everyMinutes: 20 }), true);
  // 按调用次数
  assert.equal(shouldReview({ now, lastReviewAt: now - 1000, everyMinutes: 20, everyToolCalls: 5, callsSinceReview: 5 }), true);
  assert.equal(shouldReview({ now, lastReviewAt: now - 1000, everyMinutes: 20, everyToolCalls: 5, callsSinceReview: 4 }), false);
});

test('1.66.0：有界 —— immuneTurns 冷却与每小时配额都能拦住', () => {
  const now = 10_000_000;
  // 刚注入过（上一轮）→ 冷却中
  assert.equal(adviceGate({ now, lastAdviceTurn: 9, turn: 10, immuneTurns: 3 }).allowed, false);
  // 冷却过了 → 放行
  assert.equal(adviceGate({ now, lastAdviceTurn: 5, turn: 10, immuneTurns: 3 }).allowed, true);
  // 配额用满 → 拦住
  const times = [now - 1000, now - 2000, now - 3000, now - 4000];
  const gate = adviceGate({ now, adviceTimes: times, maxAdvicePerHour: 4 });
  assert.equal(gate.allowed, false);
  assert.equal(gate.reason, 'quota');
  // 一小时前的旧记录不占配额
  assert.equal(adviceGate({ now, adviceTimes: [now - 2 * 3600_000], maxAdvicePerHour: 1 }).allowed, true);
});

test('1.66.0：工具指纹只取能区分「同一动作」的字段', () => {
  assert.equal(callFingerprint({ name: 'pwsh', args: { command: 'npm test' } }), 'pwsh:npm test');
  assert.equal(callFingerprint({ name: 'read', args: { file_path: 'a.mjs' } }), 'read:a.mjs');
  assert.equal(callFingerprint({ name: 'pwsh', args: {} }), 'pwsh:');
  assert.equal(callFingerprint({}), '');
});

test('1.66.0：默认关闭（与 Advisor 一致：每次审查多一次判断成本）', () => {
  assert.equal(DEFAULT_TASK_ADVISOR.enabled, false);
  assert.equal(DEFAULT_TASK_ADVISOR.everyMinutes, 20);
  assert.equal(DEFAULT_TASK_ADVISOR.everyToolCalls, 0);
});
