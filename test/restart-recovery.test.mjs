/**
 * 3.2.0 重启自动恢复（`lib/restart-recovery.js`）的测试。
 *
 * ## 钉什么
 *
 * 1. **名额口径**：`limit > 0` 时只唤醒 `limit - running` 个；`0` = 不限；已在 `woken` 里的跳过。
 * 2. **只走可执行通道**：唤醒内容与提示里都只能是 `send_message` 冷恢复，不许再出现
 *    `session_resume_subagents`（它被本插件硬拒绝——现场 `session-226682a2` 的自伤）。
 * 3. **失败不抛**：投递失败（超时 / 目标不可续做）只进 `failed`，自动恢复不能把回合弄挂。
 * 4. **文案语义**：唤醒正文要求"接着做 / 做完了就停"，不是重做；提示必须写"离线≠完成"。
 * 5. **提示去重**：已唤醒的下级不能再出现在"仍离线"清单里（快照 15s TTL）。
 *
 * 反证：把 `planAutoResume` 的名额截断去掉 → 第 2 条用例（8 个离线、3 个空位）立刻红。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AUTO_RESUME_TEXT,
  AUTO_RESUME_TITLE,
  describeResumeError,
  excludeWoken,
  normalizeOffline,
  planAutoResume,
  renderAutoResumeNotice,
  renderAutoResumeSummary,
  resumeOfflineChildren,
} from '../lib/restart-recovery.js';

/** 一组离线下级。 */
function offlineChildren(count) {
  return Array.from({ length: count }, (_, index) => ({ id: `session-child-${index}`, name: `lead-${index}` }));
}

test('3.2.0 名额：只唤醒空位数量，超出的进 waiting（0 = 不限）', () => {
  const offline = offlineChildren(8);
  const plan = planAutoResume({ offline, running: 3, limit: 5 });
  assert.deepEqual(plan.targets.map((row) => row.name), ['lead-0', 'lead-1']);
  assert.deepEqual(plan.waiting.map((row) => row.name), ['lead-2', 'lead-3', 'lead-4', 'lead-5', 'lead-6', 'lead-7']);
  assert.equal(plan.free, 2);

  // 名额已满：一个都不唤醒，全部留在 waiting。
  const full = planAutoResume({ offline, running: 16, limit: 16 });
  assert.equal(full.targets.length, 0);
  assert.equal(full.waiting.length, 8);

  // 0 = 不限：全都唤醒，waiting 为空。
  const unlimited = planAutoResume({ offline, running: 3, limit: 0 });
  assert.equal(unlimited.targets.length, 8);
  assert.equal(unlimited.waiting.length, 0);
  assert.equal(unlimited.free, Number.POSITIVE_INFINITY);
});

test('3.2.0 名额：已唤醒过的跳过，脏数据过滤，重复 id 去重', () => {
  const plan = planAutoResume({
    offline: [
      { id: 'a', name: 'lead-a' },
      { id: 'a', name: 'lead-a-dup' },
      { id: 'b', name: 'lead-b' },
      null,
      {},
      { id: '', name: 'no-id' },
      { id: 'c' },
    ],
    running: 0,
    limit: 0,
    alreadyWoken: new Set(['b']),
  });
  assert.deepEqual(plan.targets.map((row) => row.id), ['a', 'c']);
  assert.equal(plan.targets[1].name, 'c', '没有 name 时回落到 id');
});

test('3.2.0 投递：逐个 sendMessage（文本块 + signal），成功记录 messageId，失败只进 failed', async () => {
  const calls = [];
  const woken = new Set();
  const targets = [
    { id: 's1', name: 'lead-a' },
    { id: 's2', name: 'lead-b' },
  ];
  const result = await resumeOfflineChildren({
    sender: { id: 'session-lead' },
    targets,
    woken,
    sendMessage: async (sender, targetId, content, options) => {
      calls.push({ sender, targetId, content, hasSignal: options?.signal instanceof AbortSignal });
      if (targetId === 's2') throw Object.assign(new Error('target is not resumable'), { code: 'subagent/not-resumable' });
      return `msg-${targetId}`;
    },
    clock: () => 123,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].sender.id, 'session-lead');
  assert.equal(calls[0].content[0].type, 'text');
  assert.ok(calls[0].content[0].text.includes('接着做'), '唤醒正文要让它接着上一轮做');
  assert.ok(calls[0].content[0].text.includes('不要开始新任务'), '做完的要停下，别开新任务');
  assert.equal(calls[0].hasSignal, true);
  assert.deepEqual(result.woken, [{ id: 's1', name: 'lead-a', messageId: 'msg-s1' }]);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].id, 's2');
  assert.match(result.failed[0].reason, /subagent\/not-resumable/u);
  assert.equal(result.at, 123);
  assert.deepEqual([...woken], ['s1']);
});

test('3.2.0 投递：目标不可达 / 通道缺失时给出可读原因，不抛', async () => {
  const noChannel = await resumeOfflineChildren({ sender: {}, targets: [{ id: 's1', name: 'a' }] });
  assert.equal(noChannel.failed.length, 1);
  assert.match(noChannel.failed[0].reason, /resume-channel-unavailable/u);

  const noSender = await resumeOfflineChildren({
    targets: [{ id: 's1', name: 'a' }],
    sendMessage: async () => 'x',
  });
  assert.equal(noSender.failed.length, 1);
  assert.match(noSender.failed[0].reason, /resume-channel-unavailable/u);
});

test('3.2.0 超时：sendMessage 不返回时按 signal 中止，记 failed 而不是挂死', async () => {
  const result = await resumeOfflineChildren({
    sender: {},
    targets: [{ id: 's1', name: 'lead-a' }],
    // 观察 options.signal：只有超时器 abort 才 reject。
    sendMessage: (_sender, _id, _content, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    }),
    timeoutMs: 10,
  });
  assert.equal(result.woken.length, 0);
  assert.equal(result.failed.length, 1);
  assert.match(result.failed[0].reason, /timed out/u);
});

test('3.2.0 提示：已唤醒 / 等名额 / 失败 / 离线≠完成 都在，且不点名被禁用的工具', () => {
  const report = {
    woken: [{ id: 's1', name: 'lead-a' }, { id: 's2', name: 'lead-b' }],
    failed: [{ id: 's3', name: 'lead-c', reason: 'subagent/not-resumable: nope' }],
    waiting: [{ id: 's4', name: 'lead-d' }],
    capacity: { running: 3, limit: 5 },
  };
  const text = renderAutoResumeNotice({ report });
  assert.ok(text.startsWith(AUTO_RESUME_TITLE));
  assert.ok(text.includes('自动唤醒 2 个离线下级'));
  assert.ok(text.includes('lead-a') && text.includes('lead-b'));
  assert.ok(text.includes('lead-c') && text.includes('唤醒失败'));
  assert.ok(text.includes('lead-d') && text.includes('名额'));
  assert.ok(text.includes('离线只说明') && text.includes('不代表任务完成'));
  assert.equal(text.includes('session_resume_subagents'), false, '提示里不能出现被禁用的工具');
  assert.ok(text.includes('send_message'), '补唤醒的通道要写明');
});

test('3.2.0 提示：没有唤醒也没有待办时为空串（不占 token）', () => {
  assert.equal(renderAutoResumeNotice({}), '');
  assert.equal(renderAutoResumeNotice({ report: { woken: [], failed: [], waiting: [] } }), '');
  assert.equal(renderAutoResumeSummary({}), '');
});

test('3.2.0 摘要与完整版同源：标题、计数与下一步都不丢，且更短', () => {
  const report = {
    woken: offlineChildren(6),
    failed: [{ id: 'x', name: 'lead-x', reason: 'timeout' }],
    waiting: [{ id: 'y', name: 'lead-y' }],
    capacity: { running: 3, limit: 5 },
  };
  const full = renderAutoResumeNotice({ report });
  const summary = renderAutoResumeSummary({ report });
  assert.ok(summary.startsWith(AUTO_RESUME_TITLE));
  assert.ok(summary.includes('已自动唤醒 6 个'));
  assert.ok(summary.includes('1 个等名额'));
  assert.ok(summary.includes('1 个唤醒失败'));
  assert.ok(summary.length < full.length, '摘要必须真的更短');
});

test('3.2.0 去重：已经唤醒的下级不再出现在"仍离线"清单里', () => {
  const offline = [{ id: 'a', name: 'lead-a' }, { id: 'b', name: 'lead-b' }];
  assert.deepEqual(excludeWoken(offline, [{ id: 'a' }]).map((row) => row.id), ['b']);
  assert.deepEqual(excludeWoken(offline, []).map((row) => row.id), ['a', 'b']);
});

test('3.2.0 工具函数：normalizeOffline / describeResumeError 的边界', () => {
  assert.deepEqual(normalizeOffline(undefined), []);
  assert.deepEqual(normalizeOffline([{ id: 'a' }]), [{ id: 'a', name: 'a' }]);
  assert.equal(describeResumeError(new Error('boom')), 'boom');
  assert.equal(describeResumeError({ code: 'E1', message: 'm' }), 'E1: m');
  assert.equal(describeResumeError(null), 'unknown');
  assert.ok(AUTO_RESUME_TEXT.length < 500, '唤醒正文要短（每个被唤醒的下级都花一轮 token）');
});
