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

test('1.61.0：三层阈值递增（指挥官最早压、子智能体最晚压）', () => {
  const commander = policyOf(COMPACTION_LEVEL.COMMANDER);
  const lead = policyOf(COMPACTION_LEVEL.LEAD);
  const worker = policyOf(COMPACTION_LEVEL.WORKER);
  assert.ok(commander.compactRatio < lead.compactRatio, '指挥官应比小组长更早压缩');
  assert.ok(lead.compactRatio < worker.compactRatio, '小组长应比子智能体更早压缩');
  for (const policy of [commander, lead, worker]) {
    assert.ok(policy.pruneRatio > 0 && policy.pruneRatio < policy.compactRatio, `${policy.level}: L1 < L2`);
    assert.ok(policy.compactRatio < 1, `${policy.level}: L2 < 1`);
    assert.ok(policy.compactRatio <= policy.warningRatio, `${policy.level}: L2 ≤ 预警`);
    assert.equal(typeof policy.summaryFocus, 'string');
    assert.ok(policy.summaryFocus.length > 10, `${policy.level} 必须写明要保留什么`);
  }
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
