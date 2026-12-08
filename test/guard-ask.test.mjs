/**
 * 1.96.0：「先排查再问用户」门禁（`evaluateAskAfterInvestigation`）。
 *
 * 运行时只允许普通会话（指挥官）问用户；这里再要求本回合至少 2 次工具结果，
 * 防止"闭着眼睛问"。读不到会话事件 → 放行（fail-open，不能卡住需要决策的收尾）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { evaluateAskAfterInvestigation, toolResultsThisTurn } from '../lib/guard.js';

/**
 * 造一个带会话事件的 agent。
 *
 * @param {{ results?: number, turnStart?: number }} [options] - 本回合工具结果数。
 * @returns {any} agent。
 */
function makeAgent({ results = 0, turnStart = 10 } = {}) {
  const events = [{ type: 'turn/start', seq: turnStart }];
  for (let index = 0; index < results; index += 1) {
    events.push({ type: 'tool/result', seq: turnStart + index + 1 });
  }
  return { session: { header: { delegationDepth: 0 }, snapshotEvents: () => events } };
}

test('1.96.0：0 / 1 次工具结果就问 → 拒绝，理由给出排查与三段式要求', () => {
  for (const results of [0, 1]) {
    const decision = evaluateAskAfterInvestigation({ agent: makeAgent({ results }), name: 'ask_user_question' });
    assert.ok(decision !== undefined, `${results} 次结果应被拒绝`);
    assert.equal(decision.kind, 'deny');
    assert.match(decision.reason, /先排查再问/u);
    assert.match(decision.reason, /已确认/u);
    assert.match(decision.reason, /已尝试/u);
  }
});

test('1.96.0：本回合 ≥2 次工具结果 → 放行', () => {
  for (const results of [2, 5]) {
    assert.equal(evaluateAskAfterInvestigation({ agent: makeAgent({ results }), name: 'ask_user_question' }), undefined);
  }
});

test('1.96.0：只数本回合（turn/start 之前的结果不算）', () => {
  const agent = {
    session: {
      header: { delegationDepth: 0 },
      snapshotEvents: () => [
        { type: 'tool/result', seq: 1 },
        { type: 'tool/result', seq: 2 },
        { type: 'turn/start', seq: 10 },
        { type: 'tool/result', seq: 11 },
      ],
    },
  };
  assert.equal(toolResultsThisTurn(agent), 1);
  assert.notEqual(evaluateAskAfterInvestigation({ agent, name: 'ask_user_question' }), undefined);
});

test('1.96.0：别的工具 / 执行者 / 读不到会话 → 放行', () => {
  assert.equal(evaluateAskAfterInvestigation({ agent: makeAgent(), name: 'commander_ticket_create' }), undefined);
  const delegated = { session: { header: { delegationDepth: 1 }, snapshotEvents: () => [] } };
  assert.equal(evaluateAskAfterInvestigation({ agent: delegated, name: 'ask_user_question' }), undefined);
  assert.equal(evaluateAskAfterInvestigation({ agent: {}, name: 'ask_user_question' }), undefined);
  assert.equal(evaluateAskAfterInvestigation({ agent: { session: { snapshotEvents() { throw new Error('gone'); } } }, name: 'ask_user_question' }), undefined);
  assert.equal(toolResultsThisTurn({}), undefined);
});
