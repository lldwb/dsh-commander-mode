/**
 * 指挥链分层压缩策略的测试（1.61.0）。
 *
 * 三层关心的上下文不同，所以阈值与摘要要点也不同；这里钉住「层级判定」与「策略数值」，
 * 以及服务契约（`policyFor`）的形状。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COMMANDER_COMPACTION_SERVICE,
  COMPACTION_LEVEL,
  LEVEL_POLICIES,
  OFFICIAL_COMPACT_RATIO,
  OFFICIAL_PRUNE_RATIO,
  clampToOfficial,
  createCompactionPolicyService,
  detectLevel,
  policyOf,
} from '../lib/compaction-policy.js';

/** 造一个带 delegationDepth 的 agent。 */
const agentWith = (depth) => ({ session: { requestHeader: () => ({ delegationDepth: depth }) } });

test('1.61.0：层级判定按 delegationDepth（0 指挥官 / 1 小组长 / ≥2 子智能体）', () => {
  assert.equal(detectLevel(agentWith(0)), COMPACTION_LEVEL.COMMANDER);
  assert.equal(detectLevel(agentWith(1)), COMPACTION_LEVEL.LEAD);
  assert.equal(detectLevel(agentWith(2)), COMPACTION_LEVEL.WORKER);
  assert.equal(detectLevel(agentWith(5)), COMPACTION_LEVEL.WORKER);
});

test('1.61.0：读不到身份时按指挥官处理（漏压比错压安全）', () => {
  assert.equal(detectLevel(undefined), COMPACTION_LEVEL.COMMANDER);
  assert.equal(detectLevel({}), COMPACTION_LEVEL.COMMANDER);
  assert.equal(detectLevel({ session: { requestHeader() { throw new Error('disposed'); } } }), COMPACTION_LEVEL.COMMANDER);
});

test('1.63.0：三层阈值一律取官方默认（不做按层前移）', () => {
  const policies = [COMPACTION_LEVEL.COMMANDER, COMPACTION_LEVEL.LEAD, COMPACTION_LEVEL.WORKER].map(policyOf);
  for (const policy of policies) {
    assert.equal(policy.pruneRatio, OFFICIAL_PRUNE_RATIO, `${policy.level}: L1 必须等于官方默认`);
    assert.equal(policy.compactRatio, OFFICIAL_COMPACT_RATIO, `${policy.level}: L2 必须等于官方默认`);
    assert.ok(policy.compactRatio <= policy.warningRatio, `${policy.level}: L2 ≤ 预警`);
    assert.equal(typeof policy.summaryFocus, 'string');
    assert.ok(policy.summaryFocus.length > 10, `${policy.level} 必须写明要保留什么`);
    assert.equal(typeof policy.rationale, 'string');
  }
  // 分层价值在「保留什么」上：三层的 focus 必须各不相同。
  const focuses = new Set(policies.map((policy) => policy.summaryFocus));
  assert.equal(focuses.size, 3, '三层摘要关注点必须不同，否则分层没有意义');
});

test('1.63.0：防回退夹取——任何比官方默认更早的比例都被夹回', () => {
  assert.equal(clampToOfficial(0.45, OFFICIAL_PRUNE_RATIO), OFFICIAL_PRUNE_RATIO);
  assert.equal(clampToOfficial(0.62, OFFICIAL_COMPACT_RATIO), OFFICIAL_COMPACT_RATIO);
  assert.equal(clampToOfficial(0.95, OFFICIAL_COMPACT_RATIO), 0.95, '比官方更晚是允许的');
  assert.equal(clampToOfficial(undefined, OFFICIAL_PRUNE_RATIO), OFFICIAL_PRUNE_RATIO);
  assert.equal(clampToOfficial(Number.NaN, OFFICIAL_COMPACT_RATIO), OFFICIAL_COMPACT_RATIO);
});

test('1.61.0：服务契约 policyFor(agent) 返回该层策略，拿不到身份回指挥官', () => {
  const service = createCompactionPolicyService();
  assert.equal(service.policyFor(agentWith(1)).level, COMPACTION_LEVEL.LEAD);
  assert.equal(service.policyFor(agentWith(0)).level, COMPACTION_LEVEL.COMMANDER);
  assert.equal(service.policyFor(undefined).level, COMPACTION_LEVEL.COMMANDER);
  assert.equal(service.policyFor(agentWith(1)).compactRatio, LEVEL_POLICIES.lead.compactRatio);
});

test('1.61.0：服务名是跨插件契约（改动即破坏兼容）', () => {
  assert.equal(COMMANDER_COMPACTION_SERVICE, 'commanderCompaction');
});
