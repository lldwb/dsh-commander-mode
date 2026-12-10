/**
 * 分支额度持久账本的**判定测试**（1.99.6）。
 *
 * ## 背景（现场 session-226682a2：上限 8 却建成 10 个）
 *
 * 旧模型「目录基线 + 本进程增量」有两处会漂：增量在基线没缓存时**静默停摆**；
 * 基线是「活着的下级数」，**跨重启退回活数**。本文件钉住新模型的四条性质：
 *
 * 1. **单调**：额度只增不减（用户 2026-12-07 口径：下级结束也不归还）；
 * 2. **幂等**：resume 重复 `agent/created` 不多算（否则重启两次就自锁）；
 * 3. **跨重启保留**：落盘 → 读回 → 额度不丢（这是本次 bug 的核心）；
 * 4. **退化安全**：文件损坏 / 不存在 / schema 不认识都不抛，且不会凭空放大额度。
 *
 * ## 口径
 *
 * 额度 = `base + ids.size`：
 * - `base`：**没有 id 的历史数**（首次读到目录基线时有几个下级、但我们拿不到 id）；
 * - `ids`：之后**亲手数过**的下级会话 id（用集合保证 resume 幂等）。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  MAX_IDS_PER_PARENT,
  countChild,
  emptyBranchLedger,
  loadBranchLedger,
  mergeInto,
  bumpQuota,
  quotaOf,
  raiseBase,
  sanitizeBranchLedger,
  saveBranchLedger,
} from '../lib/branch-ledger.js';

/** 建一个临时目录 */
function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'branch-ledger-'));
}

test('空账本额度 0；计入一个下级后 = 1', () => {
  const state = emptyBranchLedger();
  assert.deepEqual(quotaOf(state, 'p'), { count: 0, base: 0, ids: 0, bumped: 0 });
  const first = countChild(state, 'p', 'c-1');
  assert.equal(first.firstSeen, true);
  assert.equal(first.count, 1);
  assert.deepEqual(quotaOf(state, 'p'), { count: 1, base: 0, ids: 1, bumped: 0 });
});

test('幂等：同一 childId 重复计入不增加额度（resume / 热挂载安全）', () => {
  const state = emptyBranchLedger();
  countChild(state, 'p', 'c-1');
  countChild(state, 'p', 'c-1');
  const again = countChild(state, 'p', 'c-1');
  assert.equal(again.firstSeen, false);
  assert.equal(again.changed, false);
  assert.equal(quotaOf(state, 'p').count, 1, '重复 created 不能多算（否则重启后自锁）');
});

test('单调：下级结束/被回收不归还额度（只增不减）', () => {
  const state = emptyBranchLedger();
  for (const id of ['c-1', 'c-2', 'c-3']) countChild(state, 'p', id);
  assert.equal(quotaOf(state, 'p').count, 3);
  // 账本没有删除接口 → "下级全结束了"额度仍是 3。
  assert.equal(quotaOf(state, 'p').count, 3, '额度不随结束回收');
});

test('目录基线：base 只增不减，且不会把已数过的 id 重复计入', () => {
  const state = emptyBranchLedger();
  // 首次读目录：有 5 个历史下级（拿不到 id）→ base=5
  assert.equal(raiseBase(state, 'p', 5).count, 5);
  // 之后亲手数了 2 个 → 额度 7
  countChild(state, 'p', 'c-1');
  countChild(state, 'p', 'c-2');
  assert.equal(quotaOf(state, 'p').count, 7);
  // 重启后再读目录：只剩 3 个活着的（其中可能包含我们数过的 2 个）
  // candidate = 3 - 2 = 1 < base 5 → base 不变（额度不小于 7）
  raiseBase(state, 'p', 3);
  assert.equal(quotaOf(state, 'p').count, 7, '目录变小不得让额度变小');
  // 目录涨到 9（含我们那 2 个）→ candidate = 7 > 5 → base=7，额度 9
  raiseBase(state, 'p', 9);
  assert.deepEqual(quotaOf(state, 'p'), { count: 9, base: 7, ids: 2, bumped: 0 });
});

test('跨重启保留：写入 → 读回 → 额度不丢、再计入继续累加', () => {
  const dir = tempDir();
  const file = path.join(dir, 'branch-quota.json');
  try {
    const before = emptyBranchLedger();
    raiseBase(before, 'p', 2);           // 历史 2 个（无 id）
    for (const id of ['c-1', 'c-2']) countChild(before, 'p', id);
    assert.equal(quotaOf(before, 'p').count, 4);
    assert.equal(saveBranchLedger(file, before), true);

    // 「重启」：从磁盘读回
    const after = loadBranchLedger(file);
    assert.equal(after.state.parents.p.ids.length, 2, '重启后 id 集合必须原样回来');
    assert.equal(after.state.parents.p.base, 2, '重启后 base 必须原样回来');
    assert.equal(quotaOf(after.state, 'p').count, 4, '重启不清零（这正是旧模型的 bug）');

    // 重启后再建一个 → 5（而不是从 0 重新开始）
    countChild(after.state, 'p', 'c-3');
    assert.equal(quotaOf(after.state, 'p').count, 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('退化：文件不存在 → 空账本、无警告', () => {
  const dir = tempDir();
  try {
    const loaded = loadBranchLedger(path.join(dir, 'nope.json'));
    assert.deepEqual(loaded.state, emptyBranchLedger());
    assert.deepEqual(loaded.warnings, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('退化：文件损坏 → 备份 + 空账本（额度从目录基线重来，而不是崩）', () => {
  const dir = tempDir();
  const file = path.join(dir, 'branch-quota.json');
  try {
    fs.writeFileSync(file, '{ 这不是 JSON', 'utf8');
    const loaded = loadBranchLedger(file);
    assert.deepEqual(loaded.state, emptyBranchLedger());
    assert.equal(loaded.warnings.length, 1);
    const backups = fs.readdirSync(dir).filter((name) => name.includes('.corrupt-'));
    assert.equal(backups.length, 1, '损坏文件必须被备份（可事后取证）');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('退化：schema 不认识 → 空账本 + 警告（不猜结构）', () => {
  const { state, warnings } = sanitizeBranchLedger({ schema: 99, parents: { p: { base: 3, ids: [] } } });
  assert.deepEqual(state, emptyBranchLedger());
  assert.equal(warnings.length, 1);
});

test('清洗：非法条目被丢弃，合法条目保留（不因一条坏数据丢整份额度）', () => {
  const { state } = sanitizeBranchLedger({
    schema: 1,
    parents: {
      p: { base: '3', ids: ['c-1', 'c-1', 42, ''] },
      bad: 'nope',
      empty: { base: 0, ids: [] },
      '': { base: 9, ids: [] },
    },
  });
  assert.deepEqual(state.parents.p, { base: 3, ids: ['c-1'], count: 0 }, '数字字符串转数、去重、丢非字符串');
  assert.equal(state.parents.bad, undefined);
  assert.equal(state.parents.empty, undefined);
  assert.equal(Object.keys(state.parents).length, 1);
});

test('上限保护：单个父会话的 id 数量有界（不把文件撑爆）', () => {
  const state = emptyBranchLedger();
  for (let index = 0; index < MAX_IDS_PER_PARENT + 10; index += 1) countChild(state, 'p', `c-${index}`);
  assert.equal(state.parents.p.ids.length, MAX_IDS_PER_PARENT);
  assert.equal(quotaOf(state, 'p').count, MAX_IDS_PER_PARENT);
});

test('诊断口径：quotaOf 同时给出 base 与 ids（拒绝文案能说清构成）', () => {
  const state = emptyBranchLedger();
  raiseBase(state, 'p', 5);
  countChild(state, 'p', 'c-6');
  assert.deepEqual(quotaOf(state, 'p'), { count: 6, base: 5, ids: 1, bumped: 0 });
});

// ------------------------------------------------ 1.99.8 跨实例合并写 ---

test('并集合并：base/count 取大、ids 取并集（单调）', () => {
  const target = emptyBranchLedger();
  target.parents.p = { base: 1, ids: ['c-1'], count: 2 };
  const source = emptyBranchLedger();
  source.parents.p = { base: 3, ids: ['c-2'], count: 1 };
  assert.equal(mergeInto(target, source), true);
  assert.deepEqual(target.parents.p, { base: 3, ids: ['c-1', 'c-2'], count: 2 });
});

test('并集合并：不认识的父会话被加进来（另一个实例记的额度不丢）', () => {
  const target = emptyBranchLedger();
  const source = emptyBranchLedger();
  source.parents.other = { base: 0, ids: ['x-1'], count: 1 };
  mergeInto(target, source);
  // other: base 0，ids 1 条、count 1 次 —— 两者是**同一批创建**的两种记法，额度取 max 而不是相加。
  assert.deepEqual(quotaOf(target, 'other'), { count: 1, base: 0, ids: 1, bumped: 1 });
});

test('跨实例写盘不覆盖：另一个实例先写 P，本实例用**旧快照**再写也不能抹掉 P', () => {
  const dir = tempDir();
  const file = path.join(dir, 'branch-quota.json');
  try {
    // 实例 A：写 P（模拟另一个模块实例已经落盘）
    const a = emptyBranchLedger();
    bumpQuota(a, 'p');
    saveBranchLedger(file, a);

    // 实例 B：手里是**写盘前加载的旧快照**（完全不知道 P），只记了 Q
    const b = emptyBranchLedger();
    b.parents.q = { base: 0, ids: [], count: 1 };
    saveBranchLedger(file, b);

    // 磁盘上 P 必须还在（旧实现在这里会把 P 覆盖掉）
    const disk = loadBranchLedger(file).state;
    assert.ok(disk.parents.p !== undefined, 'P 被覆盖了：写盘必须读回并集会丢另一个实例的额度');
    assert.ok(disk.parents.q !== undefined, 'Q 也应该在');
    // 且 b 的内存也被并回了 P（后续判定能看到）
    assert.ok(b.parents.p !== undefined, '写盘时应该把磁盘上的 P 并回内存，否则本实例后续判定又少算');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
