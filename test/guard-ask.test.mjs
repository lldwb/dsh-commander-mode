/**
 * 1.96.0：「先排查再问用户」门禁（`evaluateAskAfterInvestigation`）。
 *
 * 运行时只允许普通会话（指挥官）问用户；这里再要求本回合至少 2 次工具结果，
 * 防止"闭着眼睛问"。读不到会话事件 → 放行（fail-open，不能卡住需要决策的收尾）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { evaluateAskAfterInvestigation, evaluatePlanConfirmationAsk, toolResultsThisTurn } from '../lib/guard.js';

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

test('5.7.0：旧 commander-plan 计划确认请求 → 拒绝并指引直接派发（不必先排查）', () => {
  const agent = makeAgent({ results: 0 });
  for (const args of [
    { questions: [{ id: 'commander-plan', header: '确认计划', question: '开始？', options: [{ label: '确认，开始执行' }] }] },
    JSON.stringify({ questions: [{ id: 'commander-plan', question: '开始？' }] }),
    // 换了 id 但仍是旧的计划确认选项：同样拦截（按精确旧标签判定，不按自然语言猜）。
    { questions: [{ id: 'confirm-steps', header: '确认行动', question: '按计划开始？', options: [{ label: '确认，开始执行（推荐）' }, { label: '调整' }] }] },
  ]) {
    const decision = evaluatePlanConfirmationAsk({ agent, name: 'ask_user_question', args });
    assert.ok(decision !== undefined, 'commander-plan 确认请求应被拒绝');
    assert.equal(decision.kind, 'deny');
    assert.match(decision.reason, /计划确认已取消/u);
    assert.match(decision.reason, /直接/u);
    assert.match(decision.reason, /subagent/u);
    assert.match(decision.reason, /不要用 `commander-plan`/u);
  }
});

test('5.7.0：真实决策提问 / 其它工具 / 委派者 / 非法参数 → 放行（不误伤）', () => {
  const agent = makeAgent({ results: 2 });
  assert.equal(
    evaluatePlanConfirmationAsk({ agent, name: 'ask_user_question', args: { questions: [{ id: 'deploy-target', question: '部署到哪？' }] } }),
    undefined,
  );
  assert.equal(evaluatePlanConfirmationAsk({ agent, name: 'team_task_create', args: { questions: [{ id: 'commander-plan' }] } }), undefined);
  const delegated = { session: { header: { delegationDepth: 1 } } };
  assert.equal(evaluatePlanConfirmationAsk({ agent: delegated, name: 'ask_user_question', args: { questions: [{ id: 'commander-plan' }] } }), undefined);
  assert.equal(evaluatePlanConfirmationAsk({ agent, name: 'ask_user_question', args: '{not json' }), undefined);
  assert.equal(evaluatePlanConfirmationAsk({ agent, name: 'ask_user_question', args: {} }), undefined);
});
