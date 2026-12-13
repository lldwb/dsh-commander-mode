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

import { Config, readMaxTeammates, resolveConfig } from '../lib/config.js';
import { evaluateBranchLimit } from '../lib/branch-limits.js';

test('3.1.0：默认值 16 / 6（maxActiveTasks 已随自建任务系统删除）', () => {
  // 用 resolveConfig 的 options 拿默认值（schemastery 的 dict 上没有稳定形状）
  const { options } = resolveConfig(undefined);
  assert.equal(options.maxTeammates, 16);
  assert.equal(options.maxFanoutPerLead, 6);
  // 3.1.0：配置覆盖面扩大，但 `maxActiveTasks` 仍然不许回来。
  const shape = Config.dict ?? Config.shape ?? {};
  assert.equal('maxActiveTasks' in shape, false, 'maxActiveTasks 应已删除');
  assert.ok('runtimeContextBudget' in shape, 'runtimeContextBudget 必须在 schema 里');
  assert.ok('delegateMaxOutputTokens' in shape, 'delegateMaxOutputTokens 必须在 schema 里');
});

test('1.87.2：limit = 0 → 门禁放行（0 = 不限，不能回退成默认值）', () => {
  const decision = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 999, limit: 0 });
  assert.equal(decision.kind, 'allow', '0 必须表示不限');
});

test('1.87.2：limit = 8 时第 9 个被拒（正常上限仍然生效）', () => {
  const decision = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 8, limit: 8 });
  assert.equal(decision.kind, 'deny');
});
