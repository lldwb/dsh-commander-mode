/**
 * `lib/root-session.js` 的测试（1.97.0）。
 *
 * 这条链路是执行者窄回报工具的**写路径前置条件**：账本按指挥者会话分区，子会话必须上溯到根。
 * 纯函数单测覆盖 1 层 / 2 层 / 冷祖先兜底 / 成环 / 超深 / 读不到；证明线上用的不是"猜一个会话"。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveRootSessionId, ROOT_SESSION_MAX_DEPTH } from '../lib/root-session.js';

/** 造一个 header 形状的 agent。 */
function agentWith(sessionId, parentSession) {
  return {
    session: {
      id: sessionId,
      header: parentSession === undefined ? { id: sessionId } : { id: sessionId, parentSession },
    },
  };
}

test('根会话（没有 parentSession）→ 返回自己', () => {
  assert.equal(
    resolveRootSessionId({ agent: agentWith('session-root'), sessionId: 'session-root' }),
    'session-root',
  );
});

test('1 层：小组长（parentSession=根）→ 根', () => {
  assert.equal(
    resolveRootSessionId({ agent: agentWith('session-lead', 'session-root'), sessionId: 'session-lead' }),
    'session-root',
  );
});

test('2 层：子智能体（parent=小组长，小组长 header 指向根）→ 根', () => {
  const agents = new Map([
    ['session-lead', agentWith('session-lead', 'session-root')],
    ['session-root', agentWith('session-root')],
  ]);
  assert.equal(
    resolveRootSessionId({
      agent: agentWith('session-grandchild', 'session-lead'),
      sessionId: 'session-grandchild',
      getAgent: (id) => agents.get(id),
    }),
    'session-root',
  );
});

test('冷祖先：agents.get 取不到时用 sessionParents 映射兜底', () => {
  const parents = new Map([
    ['session-grandchild', 'session-lead'],
    ['session-lead', 'session-root'],
  ]);
  assert.equal(
    resolveRootSessionId({
      agent: agentWith('session-grandchild', 'session-lead'),
      sessionId: 'session-grandchild',
      sessionParents: parents,
      getAgent: () => undefined,
    }),
    'session-root',
  );
});

test('成环 → undefined（不猜）', () => {
  const parents = new Map([
    ['session-a', 'session-b'],
    ['session-b', 'session-a'],
  ]);
  assert.equal(
    resolveRootSessionId({
      agent: agentWith('session-a', 'session-b'),
      sessionId: 'session-a',
      sessionParents: parents,
      getAgent: () => undefined,
    }),
    undefined,
  );
});

test('超深（超过 maxDepth）→ undefined（不猜）', () => {
  const parents = new Map();
  for (let index = 0; index < 20; index += 1) parents.set(`s-${index}`, `s-${index + 1}`);
  assert.equal(
    resolveRootSessionId({
      agent: agentWith('s-0', 's-1'),
      sessionId: 's-0',
      sessionParents: parents,
      getAgent: () => undefined,
      maxDepth: 4,
    }),
    undefined,
  );
  assert.equal(ROOT_SESSION_MAX_DEPTH, 8);
});

test('sessionId 缺失 / header 抛错 / 映射抛错 → undefined', () => {
  assert.equal(resolveRootSessionId({ agent: agentWith('s-1', 's-root') }), undefined);
  const broken = {
    get session() {
      throw new Error('session disposed');
    },
  };
  assert.equal(resolveRootSessionId({ agent: broken, sessionId: 's-1' }), undefined);
  const throwingMap = {
    get() {
      throw new Error('map broken');
    },
  };
  assert.equal(
    resolveRootSessionId({
      agent: agentWith('s-1', 's-parent'),
      sessionId: 's-1',
      sessionParents: throwingMap,
      getAgent: () => undefined,
    }),
    undefined,
    '祖先链要读映射却抛错 → fail-closed（不猜）',
  );
});

test('parentSession 不是字符串时忽略（按根处理）', () => {
  assert.equal(
    resolveRootSessionId({
      agent: { session: { id: 's-1', header: { parentSession: 42 } } },
      sessionId: 's-1',
    }),
    's-1',
  );
});

test('断链保护：没有父会话但不是已知根 → undefined（不猜）；无法判定则按根接受', () => {
  const agent = agentWith('s-1', 's-parent');
  // 已知根判定对所有会话都为 false → 上溯到 s-parent 后按断链处理
  assert.equal(
    resolveRootSessionId({ agent, sessionId: 's-1', isRootSession: () => false }),
    undefined,
  );
  // 上一层：s-1 有父，但父会话既无 header 又无映射；判定它不是根 → undefined
  assert.equal(
    resolveRootSessionId({
      agent,
      sessionId: 's-1',
      getAgent: () => undefined,
      isRootSession: (id) => id === 's-1',
      sessionParents: undefined,
    }),
    undefined,
  );
  // 判定无法给出（undefined）→ 按根接受，保持未提供判定时的行为
  assert.equal(
    resolveRootSessionId({ agent: agentWith('root-x'), sessionId: 'root-x', isRootSession: () => undefined }),
    'root-x',
  );
});
