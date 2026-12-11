/**
 * **停滞判据的真实现场回归**（1.99.19）。
 *
 * ## 为什么用真实数据
 *
 * 1.99.14 给 `isStalled` 补了 `lastOwnerEventAt`（owner 会话还在产生事件 = 还活着），
 * 但当时**没有真机验证**——因为"组长在干活但没交票"这个现场无法人为构造。
 *
 * 本轮改用**历史会话回放**：从用户真实会话里取出 `build-lead`（`01eaf698-…`）的事件时间线
 * 与任务记录（`t-1787`），做 A/B 对照。这是真实误判现场的最小复现。
 *
 * ## 现场事实（session-226682a2，2026-12-10）
 *
 * - `t-1787` 的 owner = `build-lead`；`lastReportAt` = `13:24:51.503Z`（最后一次交票）；
 * - 该组长会话事件一直到 `13:40:41Z`（`turn/end`），其中 `13:35:46`–`13:36:17` 正是
 *   「**Debug 87 构建+装机成功**」（`BUILD87_DEBUG_DONE` / `1.0/87`）；
 * - 旧判据（9.2.0「只看回报」）在 `13:36` 之后就判它停滞 → 现场被催 23 次；
 * - 新判据（1.99.14「回报 / owner 事件取较大」）在同一区间判「在动」。
 *
 * 下面的用例把这条真实时间线钉成回归：**如果谁把 `lastOwnerEventAt` 从判据里删掉，
 * 第 3 条会立刻变红**（因为旧口径会重新判停滞）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { isStalled } from '../lib/task-register.js';

/** 停滞阈值（与默认 `supervisor.taskStaleMs` 一致：12 分钟）。 */
const STALE_MS = 12 * 60 * 1000;

/**
 * 造一个 `working` 任务记录（只带判据用到的字段）。
 *
 * @param {object} assignment - 派发记录。
 * @returns {object} 任务记录。
 */
function workingTask(assignment) {
  return {
    id: 't-1787',
    state: 'working',
    legacy: false,
    assignment,
  };
}

/** 真实时间点（ms）。 */
const T = {
  /** 最后一次交票（账本里的 `lastReportAt`）。 */
  lastReport: Date.parse('2026-12-10T13:24:51.503Z'),
  /** 组长会话在 13:35:46 仍有事件（构建脚本产出）。 */
  eventAt13_35_46: Date.parse('2026-12-10T13:35:46Z'),
  /** 组长会话最后一个事件：13:40:41 turn/end。 */
  eventAt13_40_41: Date.parse('2026-12-10T13:40:41Z'),
};

test('真实现场：交票后 11 分钟内不判停滞（旧新一致）', () => {
  const task = workingTask({
    lastReportAt: T.lastReport,
    lastActivityAt: T.lastReport,
    lastOwnerEventAt: T.eventAt13_35_46,
  });
  // 13:35:51 —— 距最后一次交票 11 分钟，未到阈值
  const now = T.lastReport + 11 * 60 * 1000;
  assert.equal(isStalled(task, now, STALE_MS), false, '未到 12 分钟阈值，不该判停滞');
});

test('真实现场：**有 owner 事件**时，即使超过 12 分钟没交票也不判停滞（新判据）', () => {
  // 13:37 —— 距交票 12 分 9 秒（旧判据会判停滞），但组长 13:35:46 还有事件
  const now = T.lastReport + 12 * 60 * 1000 + 9000;
  const task = workingTask({
    lastReportAt: T.lastReport,
    lastActivityAt: T.lastReport,
    lastOwnerEventAt: T.eventAt13_35_46,
  });
  assert.equal(
    isStalled(task, now, STALE_MS),
    false,
    '组长 1 分多钟前还有会话事件（正在构建装机），不能判它失联',
  );
});

test('反证：把 lastOwnerEventAt 去掉（回到 9.2.0 旧口径）→ 同一时刻立刻判停滞', () => {
  const now = T.lastReport + 12 * 60 * 1000 + 9000;
  const legacyShaped = workingTask({
    lastReportAt: T.lastReport,
    lastActivityAt: T.lastReport,
    // 关键：没有 lastOwnerEventAt
  });
  assert.equal(
    isStalled(legacyShaped, now, STALE_MS),
    true,
    '这条必须为 true —— 它证明上面那条的"不判停滞"确实来自 lastOwnerEventAt，而不是判据失效',
  );
});

test('真实现场：owner 事件也停了 12 分钟以上 → 才判停滞（判据没被废掉）', () => {
  // 13:55 —— 距最后一次 owner 事件（13:40:41）已 14 分钟
  const now = T.eventAt13_40_41 + 14 * 60 * 1000;
  const task = workingTask({
    lastReportAt: T.lastReport,
    lastActivityAt: T.lastReport,
    lastOwnerEventAt: T.eventAt13_40_41,
  });
  assert.equal(isStalled(task, now, STALE_MS), true, '真没动静了就该判停滞，否则判据形同虚设');
});

test('两条证据都缺时退回 lastActivityAt（旧兼容行为不变）', () => {
  const task = workingTask({ lastReportAt: null, lastActivityAt: T.lastReport });
  const now = T.lastReport + 13 * 60 * 1000;
  assert.equal(isStalled(task, now, STALE_MS), true, '没有任何回报/事件时，仍按活动时间判');
});

test('终态任务永不判停滞（cancelled/done 不再催）', () => {
  const task = { id: 't-1787', state: 'cancelled', legacy: false, assignment: { lastReportAt: T.lastReport } };
  assert.equal(isStalled(task, T.lastReport + 60 * 60 * 1000, STALE_MS), false);
});
