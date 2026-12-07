/**
 * 1.87.2：三项限额统一 **0–16，0 = 不限**（用户 2026-12-04 指定）。
 *
 * | 项 | 字段 | 默认 | 范围 |
 * |---|---|---|---|
 * | 活跃任务 | `maxActiveTasks` | **6** | 0–16（0 = 不限） |
 * | 指挥官 → 小组长 | `maxTeammates` | **8** | 0–16（0 = 不限） |
 * | 小组长 → 子智能体 | `maxFanoutPerLead` | **4** | 0–16（0 = 不限） |
 *
 * ## 本文件钉住的两条硬语义
 *
 * 1. **0 = 不限**：门禁遇到 0 必须放行，不能把它当成"未配置"回退默认值——
 *    否则用户显式设 0 想放开，反而被夹回 8/4（"配置与行为不一致"的老毛病）。
 * 2. **负数不等于不限**：`-1` 这类笔误必须回退默认值。若把负数夹到 0，它就成了"不限"，
 *    一个笔误把整道门禁悄悄放开，比直接报错更难发现。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { Config, readMaxActiveTasks, readMaxTeammates } from '../lib/config.js';
import { evaluateBranchLimit } from '../lib/branch-limits.js';

test('1.92.0：三个默认值是 8 / 16 / 4', () => {
  const config = Config();
  assert.equal(config.maxActiveTasks.get(), 8);
  assert.equal(config.maxTeammates.get(), 16);
  assert.equal(config.maxFanoutPerLead.get(), 4);
});

test('1.91.0：活跃任务 0–16；两个累计额度 0–64（0 合法、超上限拒绝）', () => {
  // 活跃任务（并发）保持 0–16；累计创建额度抬到 0–64。
  assert.equal(Config({ maxActiveTasks: 0 }).maxActiveTasks.get(), 0);
  assert.equal(Config({ maxActiveTasks: 16 }).maxActiveTasks.get(), 16);
  assert.throws(() => Config({ maxActiveTasks: 17 }), 'maxActiveTasks 不接受 17');
  for (const field of ['maxTeammates', 'maxFanoutPerLead']) {
    assert.equal(Config({ [field]: 0 })[field].get(), 0, `${field} 允许 0`);
    assert.equal(Config({ [field]: 16 })[field].get(), 16, `${field} 允许 16`);
    assert.equal(Config({ [field]: 64 })[field].get(), 64, `${field} 允许 64`);
    assert.throws(() => Config({ [field]: 65 }), `${field} 不接受 65`);
  }
});

test('1.87.2：limit = 0 → 门禁放行（0 = 不限，不能回退成默认值）', () => {
  const decision = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 999, limit: 0 });
  assert.equal(decision.kind, 'allow', '0 必须表示不限');
});

test('1.87.2：limit = 8 时第 9 个被拒（正常上限仍然生效）', () => {
  const decision = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 8, limit: 8 });
  assert.equal(decision.kind, 'deny');
});

test('1.92.0：负数读成默认值，不会被当成"不限"', () => {
  assert.equal(readMaxTeammates(-1), 16, '负数回退默认 16，而不是 0（0 = 不限）');
  assert.equal(readMaxActiveTasks(-1), 8, '负数回退默认 8（schema 默认），不返回 0');
  assert.notEqual(readMaxActiveTasks(-5), 0, '负数不能被读成"不限"');
});

test('1.87.2：0 从读取器出来仍是 0（不是默认值）', () => {
  assert.equal(readMaxTeammates(0), 0);
  assert.equal(readMaxActiveTasks(0), 0);
});
