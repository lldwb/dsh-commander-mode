/**
 * 「建单未派」测试（9.0.0 版）：任务登记册的 advisory + 回合收尾注入 + 建单返回提示。
 *
 * ## 覆盖的判据
 *
 * 1. 建单超 2 分钟仍未派（`assignment.dispatchedAt === null`）→ advisory 触发并点名任务 id；
 * 2. 未到宽限期 → 不触发（给模型下一步的机会）；恰好到宽限期即算超时；
 * 3. 已派活（`dispatchedAt` 有值）/ 等人状态（waiting_person / blocked）/ 终态 / legacy → 不触发；
 * 4. 多张只点名前 4 个，其余给「等 N 张」；
 * 5. `agent/turn-stopping` 真实接线：登记册有建单未派 → 注入一次、同 turn 不重复；
 *    派活后 / 无单 → 不注入；
 * 6. `commander_ticket_create` 返回文本含「下一步必须派活」。
 *
 * 7.25.0 的旧「同步看板」已随 9.0.0 删除；判据改由 `lib/sync.js` 里保留的
 * `pendingDispatchTasks` / `buildPendingDispatchAdvisory` 承担（契约 §13），
 * 收尾注入由 `lib/supervisor.js` 的 `buildTurnNotice` 汇总。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { apply } from '../agent.js';
import { emptyLedger } from '../lib/ledger.js';
import { CommanderLedger } from '../lib/ledger-service.js';
import {
  PENDING_DISPATCH_GRACE_MS,
  buildPendingDispatchAdvisory,
  pendingDispatchTasks,
} from '../lib/sync.js';
import { buildTicketTools } from '../lib/ticket-tools.js';

/**
 * 一条最小任务记录（只带 `pendingDispatchTasks` 读的字段）。
 *
 * @param {object} overrides - 覆盖字段。
 * @returns {object} 任务记录。
 */
function task(overrides = {}) {
  return {
    id: 't-123',
    title: '实现登录',
    state: 'queued',
    legacy: false,
    createdAt: 1_000_000,
    assignment: { dispatchedAt: null },
    ...overrides,
  };
}

const LATER = 1_000_000 + PENDING_DISPATCH_GRACE_MS;
const EARLY = 1_000_000 + 30_000;

// ------------------------------------------------------------ 1~4：判据 ---

test('1) 建单超过宽限期仍未派 → 命中且 advisory 点名任务 id', () => {
  const pending = pendingDispatchTasks([task()], { now: LATER });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, 't-123');

  const advisory = buildPendingDispatchAdvisory([task()], { now: LATER });
  assert.ok(advisory.includes('建单未派'), advisory);
  assert.ok(advisory.includes('t-123'), advisory);
  assert.ok(advisory.includes('send_message'), '要给出下一步动作');
});

test('2) 未到宽限期 → 不触发；恰好到宽限期算超时', () => {
  assert.deepEqual(pendingDispatchTasks([task()], { now: EARLY }), []);
  assert.equal(buildPendingDispatchAdvisory([task()], { now: EARLY }), '');
  // 边界：now - createdAt === graceMs 即算"超时"。
  assert.equal(pendingDispatchTasks([task()], { now: LATER }).length, 1);
});

test('3) 已派 / 等人 / 终态 / legacy → 不触发（派活即消除）', () => {
  // 已派活：dispatchedAt 有值。
  const dispatched = task({ assignment: { dispatchedAt: LATER - 1000, attempts: 1 } });
  assert.deepEqual(pendingDispatchTasks([dispatched], { now: LATER }), []);
  // 等人 / 受阻：合理等待外部输入，不该催派。
  for (const state of ['waiting_person', 'blocked']) {
    assert.deepEqual(pendingDispatchTasks([task({ state })], { now: LATER }), [], state);
  }
  // 终态。
  for (const state of ['done', 'cancelled']) {
    assert.deepEqual(pendingDispatchTasks([task({ state })], { now: LATER }), [], state);
  }
  // legacy（迁移来的旧任务不自动催办）。
  assert.deepEqual(pendingDispatchTasks([task({ legacy: true })], { now: LATER }), []);
  // 非任务 / 缺 id / 缺 createdAt 的脏数据只跳过，不抛。
  assert.deepEqual(pendingDispatchTasks([null, {}, { id: '' }, { id: 't-1' }], { now: LATER }), []);
});

test('4) 多张只点名前 4 个，其余用「等 N 张」收尾', () => {
  const tasks = Array.from({ length: 6 }, (_, index) => task({ id: `t-${index + 1}` }));
  const advisory = buildPendingDispatchAdvisory(tasks, { now: LATER });
  for (const id of ['t-1', 't-2', 't-3', 't-4']) assert.ok(advisory.includes(id), advisory);
  assert.ok(!advisory.includes('t-5'), '第 5 个之后不点名');
  // 尾部给总数（实现：`等 ${ids.length} 张`），避免一行撑爆。
  assert.ok(advisory.includes('等 6 张'), advisory);
});

// --------------------------------------- 5：agent/turn-stopping 真实接线 ---

/**
 * 造一个只够 `apply()` 跑起来的最小 Cordis 上下文（与真实 Cordis 同语义：
 * 缺依赖的 `inject` 回调不执行，模式行本身按精简部署降级）。
 *
 * @param {object[]} tasks - 账本 `listTasks()` 返回的任务。
 * @returns {{ ctx: object, listeners: object[] }} mock 上下文与监听器。
 */
function makeCtx(tasks) {
  const listeners = [];
  const logger = { info: () => {}, debug: () => {}, warn: () => {} };
  const services = {
    commanderLedger: {
      listTasks: () => tasks,
      attention: () => [],
      migrationReport: () => null,
      migrationReportFor: () => null,
      migrationNotified: () => true,
      writeProtected: false,
      getSessionRuntime: () => undefined,
      patchSessionRuntime: () => {},
    },
    agentTeams: { isEnabled: () => true, listTasks: () => [] },
  };
  const ctx = {
    logger,
    systemPrompt: {
      section: () => () => {},
      context: () => () => {},
    },
    on: (event, listener) => {
      listeners.push({ event, listener });
      return () => {};
    },
    effect: (callback) => {
      const dispose = callback();
      return typeof dispose === 'function' ? dispose : () => {};
    },
    get: (name) => services[name],
    inject: (dependencies, callback) => {
      const available = {};
      for (const dependency of dependencies) {
        if (services[dependency] !== undefined) available[dependency] = services[dependency];
      }
      if (Object.keys(available).length !== dependencies.length) return;
      callback({ ...available, logger, effect: ctx.effect, on: ctx.on, get: ctx.get });
    },
  };
  return { ctx, listeners };
}

/** 可注入消息的 root 指挥者 agent。 */
function injectableCommander() {
  const agent = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead' } }, injected: [] };
  agent.inject = (message) => {
    agent.injected.push(message);
  };
  return agent;
}

/** 取某个事件的监听器。 */
function listenerOf(listeners, event) {
  const entry = listeners.find((item) => item.event === event);
  assert.ok(entry, `必须注册 ${event} 监听器`);
  return entry.listener;
}

test('5) turn-stopping：有建单未派 → 注入一次且同 turn 不重复；派活/无单后不注入', () => {
  const tasks = [task({ createdAt: Date.now() - PENDING_DISPATCH_GRACE_MS - 60_000 })];
  const { ctx, listeners } = makeCtx(tasks);
  apply(ctx);
  // 9.0.0：监督器只对**被跟踪的指挥者**生效 —— 先走真实 agent/created 接线。
  const created = listenerOf(listeners, 'agent/created');
  const stop = listenerOf(listeners, 'agent/turn-stopping');
  const agent = injectableCommander();
  created({ agent });

  stop({ agent, turn: 3, signal: { aborted: false } });
  assert.equal(agent.injected.length, 1, '应当注入一次建单未派提醒');
  const message = agent.injected[0];
  assert.equal(message.role, 'user');
  assert.notEqual(message.source.kind, 'user', '不能冒充用户输入');
  const text = message.content.map((block) => block.text ?? '').join('');
  assert.ok(text.includes('建单未派'), text);
  assert.ok(text.includes('t-123'), '要点名任务');
  assert.ok(text.includes('send_message'), '要给出下一步动作');

  // 同一回合再收尾一次：不重复注入。
  stop({ agent, turn: 3, signal: { aborted: false } });
  assert.equal(agent.injected.length, 1, '同一 turn 只注入一次');

  // 派活后（dispatchedAt 有值）：新回合不再注入。
  tasks[0] = task({
    createdAt: Date.now() - PENDING_DISPATCH_GRACE_MS - 60_000,
    assignment: { dispatchedAt: Date.now(), attempts: 1 },
  });
  stop({ agent, turn: 4, signal: { aborted: false } });
  assert.equal(agent.injected.length, 1, '已派活的任务不该再催');

  // 无任务：不注入。
  tasks.length = 0;
  stop({ agent, turn: 5, signal: { aborted: false } });
  assert.equal(agent.injected.length, 1);
});

test('5b) turn-stopping：未到宽限期 / 被中断的回合 → 不注入', () => {
  const tasks = [task({ createdAt: Date.now() })];
  const { ctx, listeners } = makeCtx(tasks);
  apply(ctx);
  const created = listenerOf(listeners, 'agent/created');
  const stop = listenerOf(listeners, 'agent/turn-stopping');
  const agent = injectableCommander();
  created({ agent });

  stop({ agent, turn: 1, signal: { aborted: false } });
  assert.equal(agent.injected.length, 0, '刚建的任务不该催');

  tasks[0] = task({ createdAt: Date.now() - PENDING_DISPATCH_GRACE_MS - 60_000 });
  stop({ agent, turn: 2, signal: { aborted: true } });
  assert.equal(agent.injected.length, 0, '已中断的回合不该注入');
});

// ------------------------------------------- 6：建单返回文本的下一步 ---

test('6) commander_ticket_create 返回文本含「下一步必须派活」', async () => {
  let state = emptyLedger();
  const ledger = new CommanderLedger({
    file: 'memory.json',
    load: () => ({ state }),
    save: (_file, next) => {
      state = JSON.parse(JSON.stringify(next));
    },
  });
  ledger.load();
  const set = buildTicketTools({ getLedger: () => ledger });
  const create = set.find((tool) => tool.name === 'commander_ticket_create');
  const exec = { agent: { session: { id: 's-1', header: {} } } };
  // 9.0.0：acceptance / scope 是必填（契约 §9.4）。
  const value = await create.execute({
    title: '实现登录',
    acceptance: ['登录接口可用'],
    scope: ['src/login.js'],
  }, exec);
  const text = create.output.render({}, value)[0].text;
  assert.ok(text.includes('下一步必须派活'), text);
  assert.ok(text.includes(value.task.id), '提示里要带任务 id');
});
