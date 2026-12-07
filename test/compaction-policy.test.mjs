/**
 * 指挥链分层压缩策略的测试（1.61.0；1.93.0 改口径）。
 *
 * 1.93.0：本服务**只提供摘要要点**，不再返回压缩比例 —— 此前返回常量等于把
 * `dsh-session-enhance` 的用户配置静默覆盖（审计 2026-12-07 发现）。阈值归
 * session-enhance 的全局配置；分层只决定「摘要要保住什么」。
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

test('1.93.0：三层都只给摘要要点，不返回压缩比例（避免覆盖 session-enhance 用户配置）', () => {
  const policies = [COMPACTION_LEVEL.COMMANDER, COMPACTION_LEVEL.LEAD, COMPACTION_LEVEL.WORKER].map(policyOf);
  for (const policy of policies) {
    assert.equal(policy.level, policy.label === '指挥官' ? COMPACTION_LEVEL.COMMANDER
      : policy.label === '小组长' ? COMPACTION_LEVEL.LEAD : COMPACTION_LEVEL.WORKER);
    assert.equal(policy.pruneRatio, undefined, `${policy.level}: 不得返回 pruneRatio`);
    assert.equal(policy.compactRatio, undefined, `${policy.level}: 不得返回 compactRatio`);
    assert.equal(policy.warningRatio, undefined, `${policy.level}: 死字段不得返回`);
    assert.equal(typeof policy.summaryFocus, 'string');
    assert.ok(policy.summaryFocus.length > 10, `${policy.level} 必须写明要保留什么`);
    assert.equal(typeof policy.keepNotes, 'string');
    assert.equal(typeof policy.rationale, 'string');
  }
  // 分层价值在「保留什么」上：三层的 focus 必须各不相同。
  const focuses = new Set(policies.map((policy) => policy.summaryFocus));
  assert.equal(focuses.size, 3, '三层摘要关注点必须不同，否则分层没有意义');
});

test('1.93.0：LEVEL_POLICIES 里不再写死比例字段', () => {
  for (const policy of Object.values(LEVEL_POLICIES)) {
    assert.ok(!Object.hasOwn(policy, 'pruneRatio'));
    assert.ok(!Object.hasOwn(policy, 'compactRatio'));
  }
});

test('1.61.0：服务契约 policyFor(agent) 返回该层策略，拿不到身份回指挥官', () => {
  const service = createCompactionPolicyService();
  assert.equal(service.policyFor(agentWith(1)).level, COMPACTION_LEVEL.LEAD);
  assert.equal(service.policyFor(agentWith(0)).level, COMPACTION_LEVEL.COMMANDER);
  assert.equal(service.policyFor(undefined).level, COMPACTION_LEVEL.COMMANDER);
  assert.equal(service.policyFor(agentWith(1)).summaryFocus, LEVEL_POLICIES.lead.summaryFocus);
});

test('1.61.0：服务名是跨插件契约（改动即破坏兼容）', () => {
  assert.equal(COMMANDER_COMPACTION_SERVICE, 'commanderCompaction');
});
