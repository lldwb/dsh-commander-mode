/**
 * 3.2.0：重启自动恢复的**接线级**测试（真的走 `apply()` 注册的 `session/event` 监听）。
 *
 * 为什么单测不够：`lib/restart-recovery.js` 的纯函数全绿只证明"算得对"，证明不了
 * `agent.js` 真的在首回合调它、真的用 `subagents.sendMessage`、真的只调一次。
 * 现场事故就是"提示在、模型不动"——只看模块单测会漏掉接线。
 *
 * 这里用最小 Cordis 替身（与 `context-wiring.test.mjs` 同款）：
 * - `sessionQuery.observeSession` 返回一份 `subagentCatalog`（3 个下级，1 个在跑）；
 * - `subagents.capacityOf` 给 3/5（2 个空位）；
 * - fire 一次 `turn/start` → 等调度 → 断言只投递 2 个离线且都在前两个；
 * - 再 fire 一次 → 不重复投递（进程内只做一次）。
 *
 * 反证：把 `scheduleRestartAutoResume` 的 `autoResumeState.sessions` 去重删掉，第三条用例立刻红。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { apply } from '../agent.js';

/** 指挥者 agent（无 parentSession / origin / depth）。 */
const LEAD = {
  id: 'session-lead',
  session: {
    id: 'session-lead',
    header: { id: 'session-lead' },
  },
};

/** 一个下级目录行（与 `subagentCatalog` 投影同形）。 */
const child = (id, name, status = 'inactive') => ({ sessionId: id, name, status });

/**
 * 最小 ctx：只装本次接线需要的服务。
 *
 * @param {object} options - 参数。
 * @param {object[]} options.catalog - `subagentCatalog` 行。
 * @param {{ running: number, limit: number }} [options.capacity] - 并行容量。
 * @param {boolean} [options.autoResume] - 配置开关。
 * @returns {{ ctx: object, record: object, sent: object[] }}
 */
function makeCtx({ catalog = [], capacity = { running: 3, limit: 5 }, autoResume = true, lead = LEAD } = {}) {
  const record = { listeners: [], contexts: [], warnings: [] };
  const sent = [];
  const services = {
    subagents: {
      capacityOf: () => capacity,
      sendMessage: async (sender, targetId, content, options) => {
        sent.push({ sender, targetId, content, options });
        return `msg-${targetId}`;
      },
    },
    agents: {
      get: (id) => (id === lead.id ? lead : undefined),
      list: () => [lead],
    },
    sessionQuery: {
      observeSession: async () => ({
        projections: { values: { subagentCatalog: catalog } },
        [Symbol.dispose]: () => {},
      }),
      // 谷峰暂停判定与自动恢复都不该走到这里；给了也不会被调用。
      readSession: async () => ({ events: [] }),
    },
  };
  const ctx = {
    logger: {
      info: () => {},
      warn: (...args) => record.warnings.push(args.map(String).join(' ')),
      debug: () => {},
      error: () => {},
    },
    get: (name) => {
      if (name === 'commanderSettings') {
        return {
          options: () => ({
            maxTeammates: 16,
            maxFanoutPerLead: 6,
            autoResumeOnRestart: autoResume,
            runtimeContextBudget: 1500,
          }),
        };
      }
      return services[name];
    },
    on: (event, listener) => {
      record.listeners.push({ event, listener });
      return () => {};
    },
    effect: (callback) => {
      const dispose = callback();
      return typeof dispose === 'function' ? dispose : () => {};
    },
    inject: (_deps, callback) => {
      callback(ctx);
      return () => {};
    },
    systemPrompt: {
      section: () => () => {},
      context: (definition) => {
        record.contexts.push(definition);
        return () => {};
      },
    },
    tools: {
      register: () => () => {},
      include: () => () => {},
      get: () => undefined,
      getAll: () => [],
      restrict: () => {},
    },
    skills: { register: () => () => {} },
    agentPresets: { register: async () => async () => {} },
  };
  return { ctx, record, sent };
}

/** 触发所有 `session/event` 监听。 */
function fireTurnStart(record, sessionId) {
  for (const entry of record.listeners) {
    if (entry.event !== 'session/event') continue;
    entry.listener({ id: sessionId }, { type: 'turn/start', data: { turn: 1 } });
  }
}

/** 等 setTimeout(0) 与异步投递落地。 */
async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
}

test('3.2.0 接线：首回合只唤醒空位数量（2 个），只对离线下级，冷恢复正文正确', async () => {
  const { ctx, record, sent } = makeCtx({
    catalog: [
      child('c1', 'lead-a'),
      child('c2', 'lead-b'),
      child('c3', 'lead-running', 'running'),
    ],
    capacity: { running: 3, limit: 5 },
  });
  apply(ctx);
  fireTurnStart(record, LEAD.id);
  await settle();

  assert.equal(sent.length, 2, `只该投递 2 个（5−3），实际 ${sent.length}`);
  assert.deepEqual(sent.map((entry) => entry.targetId), ['c1', 'c2'], '运行中的 c3 不该被唤醒');
  assert.equal(sent[0].sender, LEAD, '发送者必须是指挥者本人');
  assert.equal(sent[0].content[0].type, 'text');
  assert.ok(sent[0].content[0].text.includes('接着做'));
  assert.equal(record.warnings.filter((line) => line.includes('重启自动恢复失败')).length, 0);
});

test('3.2.0 接线：同一会话只做一次（第二回合不重复唤醒、不重复花钱）', async () => {
  // 去重标记是**进程级**的（真机上每个进程只恢复一次），所以这条用独立会话 id，
  // 避免与上一条用例共用 `session-lead` 的标记。
  const lead = { id: 'session-lead-2', session: { id: 'session-lead-2', header: { id: 'session-lead-2' } } };
  const { ctx, record, sent } = makeCtx({
    // 子会话 id 也必须独立：`woken` 是进程级的（真机上同一个下级只唤醒一次）。
    catalog: [child('c2-1', 'lead-a-2')],
    capacity: { running: 0, limit: 5 },
    lead,
  });
  apply(ctx);
  fireTurnStart(record, lead.id);
  await settle();
  assert.equal(sent.length, 1);

  fireTurnStart(record, lead.id);
  await settle();
  assert.equal(sent.length, 1, '第二回合必须去重（进程内每会话一次）');
});

test('3.2.0 接线：开关关闭时不投递（退回只提示）', async () => {
  const { ctx, record, sent } = makeCtx({
    catalog: [child('c1', 'lead-a')],
    capacity: { running: 0, limit: 5 },
    autoResume: false,
  });
  apply(ctx);
  fireTurnStart(record, LEAD.id);
  await settle();
  assert.equal(sent.length, 0);
});

test('3.2.0 接线：被委派的 agent 不触发（只由指挥者恢复自己的直属下级）', async () => {
  const { ctx, record, sent } = makeCtx({
    catalog: [child('c1', 'lead-a')],
    capacity: { running: 0, limit: 5 },
  });
  apply(ctx);
  const teammate = {
    id: 'session-child',
    session: {
      id: 'session-child',
      header: { id: 'session-child', parentSession: 'session-lead', origin: 'subagent', delegationDepth: 1 },
    },
  };
  // 让 agents.get 认识这个被委派 agent，但自动恢复仍应按 isDelegatedAgent 跳过。
  const baseGet = ctx.get;
  ctx.get = (name) => (name === 'agents'
    ? { get: (id) => (id === 'session-child' ? teammate : (id === LEAD.id ? LEAD : undefined)), list: () => [LEAD, teammate] }
    : baseGet(name));
  fireTurnStart(record, 'session-child');
  await settle();
  assert.equal(sent.length, 0);
});
