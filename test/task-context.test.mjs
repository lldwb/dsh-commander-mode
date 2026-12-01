/**
 * 「任务登记册上下文」的测试（`lib/task-context.js`）。
 *
 * 这里钉的是**渲染层的事实**，不是源码里的常量：
 *
 * 1. 顺序：写保护警告 → 迁移提示 → 登记册 → attention → Resume Brief；
 * 2. 硬上限：任何输入下 `length <= maxChars`，截断时明确写出"还有 N 行未显示"；
 * 3. legacy 单独一行（不混进活跃任务里，因为它不自动推进）；
 * 4. 空输入返回 `''`（调用方据此不注入空段落）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  TASK_CONTEXT_MAX_CHARS,
  TASK_CONTEXT_NAME,
  TASK_CONTEXT_ORDER,
  renderAttentionDigest,
  renderResumeBriefText,
  renderTaskLine,
  renderTaskRegisterContext,
} from '../lib/task-context.js';

/** 造一条任务记录（只填渲染用到的字段）。 */
function makeTask(overrides = {}) {
  return {
    id: 't-1',
    state: 'working',
    title: '把登录页改成新设计',
    legacy: false,
    owner: { name: '', sessionId: null, alive: null },
    assignment: { dispatchedAt: null, lastActivityAt: null, report: null, question: '' },
    evidence: [],
    nextAction: '',
    blocker: null,
    ...overrides,
  };
}

test('常量：上下文条目名与排序位符合契约', () => {
  assert.equal(TASK_CONTEXT_NAME, 'commander:tasks');
  assert.equal(TASK_CONTEXT_ORDER, 130);
  assert.equal(TASK_CONTEXT_MAX_CHARS, 2200);
});

test('空输入 → 空字符串（不注入空段落）', () => {
  assert.equal(renderTaskRegisterContext({}), '');
  assert.equal(renderTaskRegisterContext({ tasks: [], attention: [] }), '');
});

test('活跃任务渲染成一行：id[state] 标题 ← owner · 下一步', () => {
  const text = renderTaskRegisterContext({
    tasks: [
      makeTask({
        owner: { name: 'login-lead' },
        nextAction: '先跑一遍现有测试',
        evidence: [{ kind: 'commit', ref: 'abc1234' }],
      }),
    ],
  });
  assert.ok(text.includes('【任务登记册】活跃 1 项'), text);
  assert.ok(text.includes('t-1[working]'), text);
  assert.ok(text.includes('把登录页改成新设计'), text);
  assert.ok(text.includes('← login-lead'), text);
  assert.ok(text.includes('下一步：先跑一遍现有测试'), text);
  assert.ok(text.includes('证据 1'), text);
});

test('终态任务不出现，legacy 单独一行并且不混进活跃计数', () => {
  const text = renderTaskRegisterContext({
    tasks: [
      makeTask({ id: 't-1', state: 'working' }),
      makeTask({ id: 't-2', state: 'done' }),
      makeTask({ id: 't-3', state: 'cancelled', legacy: true }),
      makeTask({ id: 't-4', state: 'blocked', legacy: true, requires_human_confirm: true }),
    ],
  });
  assert.ok(text.includes('【任务登记册】活跃 1 项'), text);
  assert.ok(!text.includes('t-2'), '终态任务不应出现');
  assert.ok(!text.includes('t-3'), '终态 legacy 任务不应出现');
  assert.ok(text.includes('legacy 待确认 1 项：t-4'), text);
  assert.ok(text.includes('不自动唤醒；确认后才继续'), text);
});

test('没有活跃任务、只有 legacy → 只输出 legacy 行（不再输出空的登记册标题）', () => {
  const text = renderTaskRegisterContext({
    tasks: [makeTask({ id: 't-9', state: 'queued', legacy: true, requires_human_confirm: true })],
  });
  assert.ok(!text.includes('【任务登记册】'), text);
  assert.ok(text.includes('legacy 待确认 1 项：t-9'), text);
});

test('renderTaskLine：working + now 时显示空闲分钟', () => {
  const now = 10_000_000;
  const line = renderTaskLine({
    task: makeTask({ assignment: { lastActivityAt: now - 7 * 60 * 1000, dispatchedAt: null } }),
    now,
  });
  assert.ok(line.includes('空闲 7m'), line);
  // 不传 now 时不显示相对时间（纯函数：时间只能从参数来）。
  const withoutNow = renderTaskLine({ task: makeTask({ assignment: { lastActivityAt: 0, dispatchedAt: null } }) });
  assert.ok(!withoutNow.includes('空闲'), withoutNow);
});

test('attention 摘要：合并一条，超过 maxItems 时给出剩余数', () => {
  assert.equal(renderAttentionDigest({ items: [] }), '');
  const items = Array.from({ length: 8 }, (_, index) => ({
    id: `t-${index + 1}`,
    code: 'task-stale',
    detail: `细节 ${index + 1}`,
  }));
  const text = renderAttentionDigest({ items, maxItems: 6 });
  assert.ok(text.includes('【attention】8 项需要注意'), text);
  assert.ok(text.includes('另有 2 项'), text);
  assert.ok(text.includes('`t-1`（task-stale）：细节 1'), text);
});

test('顺序固定：写保护 → 迁移提示 → 登记册 → attention → Resume Brief', () => {
  const text = renderTaskRegisterContext({
    tasks: [makeTask({ id: 't-1' })],
    attention: [{ id: 't-2', code: 'task-stale', detail: '停了 30 分钟' }],
    writeProtectedWarning: 'WP',
    migrationNotice: 'MIG',
    resumeBrief: 'BRIEF',
  });
  const positions = ['WP', 'MIG', '【任务登记册】', '【attention】', 'BRIEF'].map((needle) => text.indexOf(needle));
  assert.ok(positions.every((index) => index >= 0), `各段都应出现：${text}`);
  const sorted = [...positions].sort((a, b) => a - b);
  assert.deepEqual(positions, sorted, `顺序不对：${text}`);
});

test('硬上限：200 条任务时输出长度 <= maxChars，并明确写出截断', () => {
  const tasks = Array.from({ length: 200 }, (_, index) => makeTask({
    id: `t-${index + 1}`,
    title: `第 ${index + 1} 项任务：这是一句很长很长的标题，用来把上下文撑到超过上限`,
    nextAction: '继续推进这一步',
  }));
  const text = renderTaskRegisterContext({ tasks });
  assert.ok(text.length <= TASK_CONTEXT_MAX_CHARS, `超长：${text.length}`);
  assert.ok(text.includes('还有'), `截断时应说明还有多少行未显示：${text.slice(-120)}`);
  // 头部必须留下（否则模型连"有登记册"都不知道）。
  assert.ok(text.startsWith('【任务登记册】'), text.slice(0, 40));
});

test('自定义 maxChars 同样生效（含极小的上限）', () => {
  const tasks = [makeTask({ id: 't-1' }), makeTask({ id: 't-2' })];
  for (const maxChars of [60, 120, 400]) {
    const text = renderTaskRegisterContext({ tasks, maxChars });
    assert.ok(text.length <= maxChars, `maxChars=${maxChars} 时输出 ${text.length}`);
  }
});

test('renderResumeBriefText 从本模块也可导出（契约 §7.4）', () => {
  assert.equal(typeof renderResumeBriefText, 'function');
  assert.equal(renderResumeBriefText({ tasks: [] }), '');
});

// ------------------------------------------ 1.56.0：催办可见性 ---

test('1.56.0：任务行显示「已催 N 次（Xm 前）」', () => {
  const now = 10_000_000;
  const task = {
    id: 't-1',
    state: 'working',
    title: '实现导出',
    owner: { name: 'export-lead' },
    assignment: { dispatchedAt: now - 30 * 60_000, lastActivityAt: now - 20 * 60_000, report: 'progress' },
    acceptance: [],
    evidence: [],
  };
  const text = renderTaskLine({ task, now, chases: { 'export-lead': 2 }, chaseLastAt: { 'export-lead': now - 5 * 60_000 } });
  assert.ok(text.includes('已催 2 次'), text);
  assert.ok(text.includes('5m 前'), text);
});

test('1.56.0：催了 ≥3 次仍未回报 → 登记册给出「换人或上报」的确定性建议', () => {
  const now = 10_000_000;
  const task = {
    id: 't-1',
    state: 'working',
    title: '实现导出',
    owner: { name: 'export-lead' },
    assignment: { dispatchedAt: now - 60 * 60_000, lastActivityAt: now - 40 * 60_000, report: 'progress' },
    acceptance: [],
    evidence: [],
  };
  const text = renderTaskRegisterContext({
    tasks: [task],
    now,
    chases: { 'export-lead': 4 },
    chaseLastAt: { 'export-lead': now - 2 * 60_000 },
  });
  assert.ok(text.includes('重复催办无效'), text);
  assert.ok(text.includes('export-lead（4 次）'), text);
  assert.ok(text.includes('supersedes'), text);
  assert.ok(text.includes('blocked'), text);
});

test('1.56.0：没催过或不处于 working 时不显示催办信息', () => {
  const now = 10_000_000;
  const base = {
    id: 't-1',
    state: 'working',
    title: '实现导出',
    owner: { name: 'export-lead' },
    assignment: { dispatchedAt: now - 30 * 60_000, lastActivityAt: now - 5 * 60_000, report: 'progress' },
    acceptance: [],
    evidence: [],
  };
  assert.ok(!renderTaskLine({ task: base, now }).includes('已催'), '没催过不该显示');
  const done = { ...base, state: 'done' };
  assert.ok(!renderTaskLine({ task: done, now, chases: { 'export-lead': 3 } }).includes('已催'), '终态不显示');
});
