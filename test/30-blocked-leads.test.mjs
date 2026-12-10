/**
 * 「堵塞小组长」台账与**复用前清空上下文**的测试（1.99.15）。
 *
 * ## 用户需求（2026-12-10 原话）
 *
 * 1. 小组长被判定为堵塞时，**除了更换小组长，还要把它标记为堵塞状态**；
 * 2. 下次需要**复用**这个小组长时，**先清空它的上下文**，避免上下文浪费。
 *
 * ## 这里钉什么
 *
 * - 台账的纯函数语义：标记 / 查询 / **消费即清除** / 排泄上限 / 损坏退化；
 * - 落盘与跨重启保留（"下次复用"可能发生在很久以后，内存台账不够）；
 * - **接线**：换人时要打标记、复用时要拦一次（结构断言，防止有人删掉这两个调用）。
 *
 * ## 为什么"清空上下文"是"要求走新会话"
 *
 * 运行时没有清空会话历史的 API：`subagents` 只有 `interrupt`/`rootOf`/`dispose`；
 * `compaction.compactIfNeeded` 需要 live agent、且只压成摘要不清空。所以能**确定达成**
 * "复用不带旧上下文"的唯一手段是新建会话。这条取舍写在模块头，也在这里钉住。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  MAX_BLOCKED_ENTRIES,
  blockedEntryOf,
  blockedLeadsPathFor,
  consumeBlocked,
  emptyBlockedLeads,
  loadBlockedLeads,
  markBlocked,
  sanitizeBlockedLeads,
  saveBlockedLeads,
} from '../lib/blocked-leads.js';

/** 临时目录。 */
function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'blocked-leads-'));
}

test('标记 → 查询：能读回任务与原因', () => {
  const state = emptyBlockedLeads();
  assert.equal(blockedEntryOf(state, 'session-x'), undefined);
  assert.equal(markBlocked(state, 'session-x', { at: 1000, taskId: 't-1', reason: '被催 23 次无回报' }), true);
  const entry = blockedEntryOf(state, 'session-x');
  assert.equal(entry.taskId, 't-1');
  assert.equal(entry.reason, '被催 23 次无回报');
  assert.equal(entry.at, 1000);
});

test('消费即清除：拦一次后标记消失（台账不是永久封禁）', () => {
  const state = emptyBlockedLeads();
  markBlocked(state, 'session-x', { at: 1000, taskId: 't-1' });
  assert.equal(consumeBlocked(state, 'session-x'), true, '第一次应摘掉标记');
  assert.equal(blockedEntryOf(state, 'session-x'), undefined, '摘掉后就查不到了');
  assert.equal(consumeBlocked(state, 'session-x'), false, '重复消费返回 false');
});

test('同一会话重复标记 → 覆盖（以最后一次为准）', () => {
  const state = emptyBlockedLeads();
  markBlocked(state, 'session-x', { at: 1000, taskId: 't-1', reason: '旧' });
  markBlocked(state, 'session-x', { at: 2000, taskId: 't-2', reason: '新' });
  const entry = blockedEntryOf(state, 'session-x');
  assert.equal(entry.at, 2000);
  assert.equal(entry.taskId, 't-2');
});

test('排泄上限：条目过多时淘汰最旧的（防异常撑大）', () => {
  const state = emptyBlockedLeads();
  for (let index = 0; index < MAX_BLOCKED_ENTRIES + 10; index += 1) {
    markBlocked(state, `session-${String(index)}`, { at: 1000 + index, taskId: `t-${String(index)}` });
  }
  assert.equal(Object.keys(state.entries).length, MAX_BLOCKED_ENTRIES);
  assert.equal(blockedEntryOf(state, 'session-0'), undefined, '最旧的应被淘汰');
  assert.ok(blockedEntryOf(state, `session-${String(MAX_BLOCKED_ENTRIES + 9)}`) !== undefined, '最新的应保留');
});

test('非法输入不抛、不写入', () => {
  const state = emptyBlockedLeads();
  assert.equal(markBlocked(state, '', { at: 1 }), false);
  assert.equal(markBlocked(null, 'session-x', { at: 1 }), false);
  assert.equal(blockedEntryOf(state, ''), undefined);
  assert.equal(consumeBlocked(state, ''), false);
});

test('落盘 + 跨重启保留：堵塞状态能读回来（下次复用可能在很久以后）', () => {
  const dir = tempDir();
  const file = path.join(dir, 'blocked-leads.json');
  try {
    const before = emptyBlockedLeads();
    markBlocked(before, 'session-a', { at: 1000, taskId: 't-1', reason: '单回合静默' });
    assert.equal(saveBlockedLeads(file, before), true);

    const after = loadBlockedLeads(file);
    const entry = blockedEntryOf(after.state, 'session-a');
    assert.ok(entry !== undefined, '重启后标记必须还在');
    assert.equal(entry.taskId, 't-1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('退化：文件不存在 → 空台账；损坏 → 备份后空台账', () => {
  const dir = tempDir();
  try {
    const missing = loadBlockedLeads(path.join(dir, 'nope.json'));
    assert.deepEqual(missing.state, emptyBlockedLeads());
    assert.deepEqual(missing.warnings, []);

    const file = path.join(dir, 'blocked-leads.json');
    fs.writeFileSync(file, '{ 这不是 JSON', 'utf8');
    const broken = loadBlockedLeads(file);
    assert.deepEqual(broken.state, emptyBlockedLeads());
    assert.equal(broken.warnings.length, 1);
    assert.equal(fs.readdirSync(dir).filter((name) => name.includes('.corrupt-')).length, 1, '损坏文件必须备份');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('清洗：未知 schema / 非法条目被丢弃，合法条目保留', () => {
  const unknown = sanitizeBlockedLeads({ schema: 99, entries: { a: { at: 1 } } });
  assert.deepEqual(unknown.state, emptyBlockedLeads());

  const { state } = sanitizeBlockedLeads({
    schema: 1,
    entries: {
      ok: { at: 1000, taskId: 't-1', reason: 'r' },
      bad: 'nope',
      noTime: { taskId: 't-2' },
      '': { at: 1 },
    },
  });
  assert.deepEqual(Object.keys(state.entries), ['ok']);
});

test('路径推导：与账本同目录', () => {
  const dir = tempDir();
  try {
    const ledger = path.join(dir, 'default.json');
    assert.equal(blockedLeadsPathFor(ledger), path.join(dir, 'blocked-leads.json'));
    assert.equal(blockedLeadsPathFor(''), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------ 接线（结构） ---

test('接线：换人（owner 变更）时必须标记旧 owner 为堵塞', () => {
  const source = fs.readFileSync(new URL('../lib/ticket-tools.js', import.meta.url), 'utf8');
  assert.match(source, /markLeadBlocked/u, 'ticket-tools 必须调用 markLeadBlocked');
  const block = source.slice(source.indexOf("if (typeof args?.owner === 'string')"), source.indexOf("if (typeof args?.owner === 'string')") + 1800);
  assert.match(block, /previousOwner\.sessionId|previousSessionId/u, '必须读旧 owner 的 sessionId');
  assert.match(block, /markLeadBlocked\(previousSessionId/u, '必须把旧 owner 的会话标记为堵塞');
  assert.match(source, /buildTicketTools\(\{ getLedger, getOptions, getTeamBridge, markLeadBlocked \}\)/u, '依赖要透传到工具工厂');
});

test('接线：复用（send_message）被标记会话时必须拦一次，并指向"新会话"', () => {
  const source = fs.readFileSync(new URL('../agent.js', import.meta.url), 'utf8');
  assert.match(source, /blockedEntryOf\(blockedLeadsState\.state/u, '复用时必须查台账');
  assert.match(source, /consumeBlocked\(blockedLeadsState\.state/u, '拦一次后要摘标记（消费即清除）');
  assert.match(source, /新建一位同名小组长/u, '拒因必须给出"新建会话"这条可执行出路');
  assert.match(source, /没有直接清空会话历史的 API/u, '拒因要说清为什么只能走新会话（运行时能力边界）');
});
