/**
 * 1.64.0：进度同步——「上次回报」可见 + 心跳超时提示。
 *
 * 实测（Boardmate 会话 379 位小组长）：只有 46% 主动回报过；首次回报延迟 p50=19 分钟、
 * p90=63 分钟，而生命周期 p50 仅 41 分钟——一半以上的线全程零回报，
 * 指挥官只能自己 `git log` / 读文件去猜进度。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { renderTaskLine } from '../lib/task-context.js';

const NOW = 10_000_000;

/** 造一条 working 任务。 */
function task(assignment = {}) {
  return {
    id: 't-1',
    state: 'working',
    title: '实现导出',
    owner: { name: 'export-lead' },
    assignment: { dispatchedAt: NOW - 60 * 60_000, lastActivityAt: NOW - 60 * 60_000, report: 'progress', ...assignment },
    acceptance: [],
    evidence: [],
  };
}

test('1.64.0：任务行显示「上次回报 Xm 前」', () => {
  const line = renderTaskLine({ task: task({ lastReportAt: NOW - 12 * 60_000 }), now: NOW });
  assert.ok(line.includes('上次回报'), line);
  assert.ok(line.includes('12m 前'), line);
});

test('1.64.0：从未回报的线显示「尚未回报」（而不是只显示"空闲"）', () => {
  const line = renderTaskLine({ task: task({ lastReportAt: undefined }), now: NOW });
  assert.ok(line.includes('尚未回报'), line);
});

test('1.64.0：刚回报过显示「刚回报」，不显示分钟数', () => {
  const line = renderTaskLine({ task: task({ lastReportAt: NOW - 5_000 }), now: NOW });
  assert.ok(line.includes('刚回报'), line);
  assert.ok(!line.includes('0m 前'), line);
});

test('1.64.0：非 working 任务不显示回报时间（终态无需心跳）', () => {
  const done = { ...task({ lastReportAt: NOW - 30 * 60_000 }), state: 'done' };
  assert.ok(!renderTaskLine({ task: done, now: NOW }).includes('上次回报'));
});
