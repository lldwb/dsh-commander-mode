/**
 * 「恢复」的测试（`lib/task-recovery.js`）：Resume Brief 与迁移提示。
 *
 * 钉三件事：
 *
 * 1. 触发源白名单（只有契约列出的四个——别的触发不该注入简报）；
 * 2. 简报**只列未完成任务**，且没有未完成任务时返回 `''`（不注入空简报）；
 * 3. 迁移提示只对**本会话有迁移记录**时输出，数字来自迁移报告。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  RESUME_BRIEF_TRIGGERS,
  buildMigrationNotice,
  renderResumeBriefText,
  shouldRequestResumeBrief,
} from '../lib/task-recovery.js';

/** 造一条任务记录。 */
function makeTask(overrides = {}) {
  return {
    id: 't-1',
    state: 'working',
    title: '实现导出功能',
    owner: { name: 'export-lead' },
    assignment: { report: 'progress', reportSummary: '', question: '' },
    evidence: [],
    nextAction: '先写测试',
    blocker: null,
    ...overrides,
  };
}

test('触发源白名单：只有四个触发来源需要 Resume Brief', () => {
  assert.deepEqual([...RESUME_BRIEF_TRIGGERS], ['agent-created', 'resume', 'fork', 'compaction']);
  for (const trigger of RESUME_BRIEF_TRIGGERS) {
    assert.equal(shouldRequestResumeBrief({ trigger }), true, `${trigger} 应当触发`);
  }
  for (const trigger of ['turn-end', 'tool-call', '', undefined, 'COMPACTION']) {
    assert.equal(shouldRequestResumeBrief({ trigger }), false, `${String(trigger)} 不应当触发`);
  }
});

test('没有未完成任务 → 返回空串（不注入空简报）', () => {
  assert.equal(renderResumeBriefText({ tasks: [] }), '');
  assert.equal(renderResumeBriefText({ tasks: [makeTask({ id: 't-1', state: 'done' }), makeTask({ id: 't-2', state: 'cancelled' })] }), '');
});

test('只列未完成任务，每行含状态/owner/做到哪/证据数/下一步/阻塞', () => {
  const text = renderResumeBriefText({
    tasks: [
      makeTask({
        id: 't-7',
        state: 'working',
        title: '导出 CSV',
        owner: { name: 'export-lead' },
        assignment: { report: 'progress', reportSummary: '已经写了解析器，还差落盘', question: '' },
        evidence: [{ kind: 'commit', ref: 'abc1234' }, { kind: 'test', ref: 'node --test' }],
        nextAction: '补落盘与测试',
      }),
      makeTask({ id: 't-8', state: 'done' }),
      makeTask({
        id: 't-9',
        state: 'blocked',
        title: '等接口权限',
        owner: { name: '' },
        blocker: { code: 'permission', message: '需要管理员开权限', since: 1 },
      }),
    ],
  });
  assert.ok(text.includes('未完成（这是恢复上下文，不是新任务）'), text);
  assert.ok(text.includes('`t-7`[working]'), text);
  assert.ok(text.includes('做到哪：已经写了解析器，还差落盘'), text);
  assert.ok(text.includes('证据 2 条'), text);
  assert.ok(text.includes('下一步：补落盘与测试'), text);
  assert.ok(!text.includes('t-8'), '已完成任务不该出现在简报里');
  assert.ok(text.includes('`t-9`[blocked]'), text);
  assert.ok(text.includes('阻塞：需要管理员开权限'), text);
  // 没有阻塞的任务要明确写"阻塞：无"，而不是省略这一项（格式固定，模型才好扫）。
  assert.ok(text.includes('阻塞：无'), text);
});

test('超过 maxItems 时截断并说明剩余数量', () => {
  const tasks = Array.from({ length: 9 }, (_, index) => makeTask({ id: `t-${index + 1}` }));
  const text = renderResumeBriefText({ tasks, maxItems: 6 });
  assert.ok(text.includes('另有 3 项未完成'), text);
  assert.equal(text.split('\n').filter((line) => line.startsWith('- `t-')).length, 6);
});

test('迁移提示：只对本会话有记录时输出', () => {
  const report = {
    sessions: [
      { sessionId: 'session-a', tickets: 12, planItems: 3 },
      { sessionId: 'session-b', tickets: 0, planItems: 0 },
    ],
  };
  assert.equal(
    buildMigrationNotice({ report, sessionId: 'session-a' }),
    '旧任务已自动迁移：12 张单 / 3 项计划（本会话）。legacy 任务不自动推进，需你确认是否继续。',
  );
  assert.equal(buildMigrationNotice({ report, sessionId: 'session-b' }), '');
  assert.equal(buildMigrationNotice({ report, sessionId: 'session-unknown' }), '');
  assert.equal(buildMigrationNotice({ report: null, sessionId: 'session-a' }), '');
  assert.equal(buildMigrationNotice({ report, sessionId: '' }), '');
  // 报告形状不对时静默降级（不能因为迁移数据坏掉就让上下文渲染失败）。
  assert.equal(buildMigrationNotice({ report: { sessions: 'nope' }, sessionId: 'session-a' }), '');
});
