/**
 * 3.2.0 / 5.4.0：重启自动恢复的**接线级**测试（真的走 `apply()` 注册的 `session/event` 监听）。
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
 *
 * 5.4.0（2026-12-18）新增：
 * - 重启后首回合目录为空时**不消耗名额**：1.5s 后重试确认，目录出现就正常唤醒；
 * - 连续两次空目录才结束，同一会话之后不再反复读；
 * - 目标判定 = 被打断的离线直属下级 ∪ 仍持有未完成团队任务的下级；`completed` 且无任务的不唤醒；
 * - 根会话 `turn/start` 登记到 `<stateDir>/restart-recovery-roots.json`，供启动扫描使用。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

/** 一个下级目录行（与 `subagentCatalog` 投影同形；只有 continuable 可被恢复）。 */
const child = (id, name, status = 'inactive', mode = 'continuable') => ({ sessionId: id, name, status, mode });

/** 走完一个未闭合回合的日志（被重启打断）。 */
const interruptedLog = () => ({ events: [{ type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } }] });

/** 正常完成回合的日志。 */
const completedLog = () => ({
  events: [
    { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } },
    { type: 'turn/end', seq: 2, time: 2, data: { turn: 1, reason: { kind: 'completed' } } },
  ],
});

/**
 * 最小 ctx：只装本次接线需要的服务。
 *
 * @param {object} options - 参数。
 * @param {object[]} [options.catalog] - `subagentCatalog` 行。
 * @param {{ running: number, limit: number }} [options.capacity] - 并行容量。
 * @param {boolean} [options.autoResume] - 配置开关。
 * @param {object} [options.lead] - 根 agent。
 * @param {(id: string) => Promise<object>} [options.readSession] - 下级日志读取替身。
 * @param {(sessionId: string, call: number) => Promise<object>} [options.observeSession] - 观察替身。
 * @param {object[]} [options.tasks] - 团队任务板任务。
 * @param {string} [options.stateDir] - 显式 stateDir；缺省时不写根索引（避免测试碰真实 HOME）。
 * @returns {{ ctx: object, record: object, sent: object[] }}
 */
function makeCtx({
  catalog = [],
  capacity = { running: 3, limit: 5 },
  autoResume = true,
  lead = LEAD,
  readSession = async () => interruptedLog(),
  observeSession,
  tasks = [],
  stateDir,
} = {}) {
  const record = { listeners: [], contexts: [], warnings: [], observeCalls: 0 };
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
    agentTeams: {
      listTasks: async () => tasks,
    },
    sessionQuery: {
      observeSession: async (sessionId) => {
        record.observeCalls += 1;
        if (typeof observeSession === 'function') return observeSession(sessionId, record.observeCalls);
        return {
          projections: { values: { subagentCatalog: catalog } },
          [Symbol.dispose]: () => {},
        };
      },
      readSession,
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
            ...(typeof stateDir === 'string' ? { stateDir } : {}),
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

/** 等条件成立或超时（重试路径用真实定时器，最多等 3 秒）。 */
async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return predicate();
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
    catalog: [child('c1-off', 'lead-a-off')],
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
    catalog: [child('c1-delegated', 'lead-a-delegated')],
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

// ---------------------------------------------------------------- 5.4.0 ---

let seq = 0;
const uid = (prefix) => `${prefix}-${process.pid}-${++seq}`;
const rootOf = (id) => ({ id, session: { id, header: { id } } });

test('5.4.0 接线：首回合目录为空不消耗名额，确认重试后目录出现仍会唤醒', async () => {
  const root = rootOf(uid('retry-root'));
  const childRow = child(uid('retry-child'), 'lead-retry');
  const { ctx, record, sent } = makeCtx({
    lead: root,
    capacity: { running: 0, limit: 5 },
    observeSession: async (_sessionId, call) => ({
      projections: { values: { subagentCatalog: call === 1 ? [] : [childRow] } },
      [Symbol.dispose]: () => {},
    }),
  });
  apply(ctx);
  fireTurnStart(record, root.id);
  await settle();
  assert.equal(sent.length, 0, '第一次空目录时不能投递');
  assert.equal(record.observeCalls, 1, '首回合应已读一次目录');

  const woken = await waitFor(() => sent.length === 1, 3000);
  assert.equal(woken, true, '1.5s 确认重试后目录出现，应能唤醒');
  assert.equal(record.observeCalls, 2, '空目录后必须再确认一次（不是直接结束）');
  assert.equal(sent[0].targetId, childRow.sessionId);
  assert.ok(sent[0].content[0].text.includes('接着做'));

  fireTurnStart(record, root.id);
  await settle();
  assert.equal(sent.length, 1, '恢复完成后同一会话不再重复');
});

test('5.4.0 接线：连续两次空目录确认后结束，不无限重试', async () => {
  const root = rootOf(uid('empty-root'));
  const { ctx, record, sent } = makeCtx({ lead: root, catalog: [] });
  apply(ctx);
  fireTurnStart(record, root.id);
  await settle();
  assert.equal(record.observeCalls, 1);
  const confirmed = await waitFor(() => record.observeCalls === 2, 2600);
  assert.equal(confirmed, true, '第一次空目录必须安排确认重试');
  await settle();
  assert.equal(sent.length, 0);

  fireTurnStart(record, root.id);
  await waitFor(() => false, 120);
  assert.equal(record.observeCalls, 2, '两次确认都为空后该会话结束，不再尝试');
});

test('5.4.0 接线：只唤醒被打断的离线下级；completed 且无任务的不唤醒', async () => {
  const root = rootOf(uid('select-root'));
  const interrupted = child(uid('select-interrupted'), 'lead-interrupted');
  const completed = child(uid('select-completed'), 'lead-completed');
  const { ctx, record, sent } = makeCtx({
    lead: root,
    catalog: [interrupted, completed],
    readSession: async (id) => (id === interrupted.sessionId ? interruptedLog() : completedLog()),
  });
  apply(ctx);
  fireTurnStart(record, root.id);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].targetId, interrupted.sessionId, '只该唤醒被打断的下级');
});

test('5.4.0 接线：日志已完成但团队任务板仍持有未完成任务的下级仍会唤醒（兼容 4.0）', async () => {
  const root = rootOf(uid('board-root'));
  const byBoard = child(uid('board-child'), 'lead-board');
  const { ctx, record, sent } = makeCtx({
    lead: root,
    catalog: [byBoard],
    tasks: [{ status: 'in_progress', ownerId: byBoard.sessionId }],
    readSession: async () => completedLog(),
  });
  apply(ctx);
  fireTurnStart(record, root.id);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].targetId, byBoard.sessionId);
});

test('5.4.0 接线：根会话 turn/start 登记重启恢复根索引（stateDir 为字符串时）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'commander-root-index-'));
  try {
    const root = rootOf(uid('index-root'));
    const { ctx, record } = makeCtx({ lead: root, catalog: [], stateDir: dir });
    apply(ctx);
    fireTurnStart(record, root.id);
    await settle();
    const file = join(dir, 'restart-recovery-roots.json');
    const index = JSON.parse(readFileSync(file, 'utf8'));
    assert.ok(index.roots[root.id], `根会话应写入索引：${JSON.stringify(index)}`);
    assert.ok(index.roots[root.id].updatedAt > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
