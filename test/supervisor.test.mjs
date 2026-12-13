/**
 * 「监督器执行器」的测试（`lib/supervisor.js`）。
 *
 * 规则层已有独立单测；这里钉的是**执行**语义：
 *
 * 1. 跟踪按 sessionId 去重；`dispose()` 清空；
 * 2. tick 的动作真的落到允许的三条通道（`steer` / `queuePendingNotice` / 账本写）；
 * 3. 冷却与预算生效——同一个事实不会每 tick 都打扰；
 * 4. `buildContext` 的顺序与"注入一次"语义（迁移提示、Resume Brief）；
 * 5. 任何服务读不到/抛错，tick 与 buildContext 都不抛。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { TaskSupervisor, WRITE_PROTECTED_WARNING } from '../lib/supervisor.js';

const MIN = 60 * 1000;

/** 造一条任务记录。 */
function makeTask(overrides = {}) {
  return {
    id: 't-1',
    sessionId: 'session-a',
    title: '实现导出',
    state: 'working',
    legacy: false,
    requires_human_confirm: false,
    owner: { sessionId: null, name: 'export-lead', alive: null },
    assignment: {
      dispatchedAt: 1000,
      lastActivityAt: 1000,
      // 1.59.0：默认标记"有进展"，否则会先命中「单回合静默」（notify）分支，
      // 而这里的用例断言的是普通停滞（wake → steer）。
      report: 'progress',
      reportSummary: '',
      question: '',
      attempts: 1,
      ref: 'export-lead',
    },
    acceptance: [{ id: 'ac-1', text: '能导出', state: 'pass', evidenceRefs: [] }],
    evidence: [{ kind: 'commit', ref: 'abc1234' }],
    deps: [],
    writeScopes: ['src/'],
    nextAction: '',
    blocker: null,
    createdAt: 500,
    updatedAt: 1000,
    ...overrides,
  };
}

/**
 * 造一个账本替身（只实现监督器用到的 v2 方法）。
 *
 * @param {object[]} tasks - 初始任务。
 * @param {object} [options] - 开关。
 * @returns {object} 账本替身。
 */
function makeLedger(tasks = [], options = {}) {
  const notices = new Map();
  const notified = new Set();
  const calls = { setState: [], setOwner: [], attachBoardSource: [], patchRuntime: [] };
  const state = {
    tasks: tasks.map((task) => ({ ...task })),
    writeProtected: options.writeProtected === true,
    migration: options.migration ?? null,
    attentionRows: options.attention ?? [],
  };
  return {
    state,
    calls,
    notices,
    listTasks: (sessionId, opts = {}) => state.tasks
      .filter((task) => task.sessionId === sessionId)
      .filter((task) => opts.includeEnded === true || !['done', 'cancelled'].includes(task.state))
      .map((task) => ({ ...task })),
    getTask: (taskId, sessionId) => {
      const task = state.tasks.find((row) => row.id === taskId && row.sessionId === sessionId);
      return task === undefined ? null : { ...task };
    },
    attention: () => state.attentionRows,
    getSessionRuntime: () => ({}),
    patchSessionRuntime: (sessionId, patch) => calls.patchRuntime.push({ sessionId, patch }),
    setState: (taskId, sessionId, next, meta) => {
      calls.setState.push({ taskId, sessionId, next, meta });
      const task = state.tasks.find((row) => row.id === taskId);
      if (task !== undefined) task.state = next;
    },
    setOwner: (taskId, sessionId, owner) => calls.setOwner.push({ taskId, sessionId, owner }),
    attachBoardSource: (taskId, sessionId, info) => calls.attachBoardSource.push({ taskId, sessionId, info }),
    queuePendingNotice: (sessionId, notice) => {
      const rows = notices.get(sessionId) ?? [];
      rows.push(notice);
      notices.set(sessionId, rows);
    },
    drainPendingNotices: (sessionId) => {
      const rows = notices.get(sessionId) ?? [];
      notices.delete(sessionId);
      return rows;
    },
    migrationReport: () => state.migration,
    migrationNotified: (sessionId) => notified.has(sessionId),
    markMigrationNotified: (sessionId) => notified.add(sessionId),
    activeMandate: () => null,
    get writeProtected() {
      return state.writeProtected;
    },
  };
}

/** 造一个指挥者 agent。 */
function makeAgent(sessionId = 'session-a', { status = 'idle' } = {}) {
  const steers = [];
  return {
    steers,
    status,
    session: { id: sessionId, header: { id: sessionId } },
    steer: (message) => steers.push(message),
  };
}

/** 造一个监督器：`clock.now` 由测试推进。 */
function makeSupervisor({ ledger, services = {}, clock = { now: 10 * MIN }, logger } = {}) {
  const clockRef = typeof clock === 'object' ? clock : { now: clock };
  const supervisor = new TaskSupervisor({
    // 1.79.0：启动静默窗口默认开启；这些用例测的是巡检规则本身，显式关掉。
    bootGraceMs: 0,
    getService: (name) => {
      if (name === 'commanderLedger') return ledger;
      if (name === 'commanderSettings') return { options: () => ({ supervisor: {} }) };
      return services[name];
    },
    logger,
    now: () => clockRef.now,
  });
  return { supervisor, clock: clockRef };
}

/** 让 tick 里的 await 全部结算。 */
async function flushTick(supervisor) {
  await supervisor.tick();
  await new Promise((resolve) => setImmediate(resolve));
}

// ---------------------------------------------------------------- 跟踪 ---

test('track：按 sessionId 去重；untrack 只删自己的记录；dispose 清空', () => {
  const { supervisor } = makeSupervisor({ ledger: makeLedger() });
  const first = makeAgent('session-a');
  const second = makeAgent('session-a');
  supervisor.track(first);
  supervisor.track(second);
  assert.equal(supervisor.entries.size, 1);
  assert.equal(supervisor.entries.get('session-a').agent, second, '重挂时换 agent 引用');
  supervisor.untrack(first);
  assert.equal(supervisor.entries.size, 1, '旧实例 untrack 不能误删新实例');
  supervisor.untrack(second);
  assert.equal(supervisor.entries.size, 0);
  supervisor.track(second);
  supervisor.dispose();
  assert.equal(supervisor.entries.size, 0);
  // dispose 之后 tick 是空操作。
  return flushTick(supervisor);
});

test('track：读不到 sessionId 的 agent 被忽略', () => {
  const { supervisor } = makeSupervisor({ ledger: makeLedger() });
  supervisor.track({});
  supervisor.track(undefined);
  assert.equal(supervisor.entries.size, 0);
});

// ------------------------------------------------------------ wake 落地 ---

test('tick：停滞任务用 agent.steer 唤醒一次；冷却窗口内不再唤醒', async () => {
  const clock = { now: 30 * MIN };
  const ledger = makeLedger([makeTask({ assignment: { ...makeTask().assignment, lastActivityAt: 1000, dispatchedAt: 1000 } })]);
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger, clock });
  supervisor.track(agent);

  await flushTick(supervisor);
  assert.equal(agent.steers.length, 1, '应当唤醒一次');
  assert.equal(agent.steers[0].role, 'user');
  assert.ok(agent.steers[0].content[0].text.includes('t-1'), agent.steers[0].content[0].text);
  assert.equal(agent.steers[0].source.kind, 'dsh-commander-mode');

  // 下一 tick（冷却窗口内）不再唤醒。
  clock.now += 10_000;
  await flushTick(supervisor);
  assert.equal(agent.steers.length, 1);
});

test('tick：legacy 任务不参与 wake（迁移来的旧任务只等人确认）', async () => {
  const clock = { now: 30 * MIN };
  const ledger = makeLedger([makeTask({ legacy: true, requires_human_confirm: true, assignment: { ...makeTask().assignment, lastActivityAt: 1000 } })]);
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger, clock });
  supervisor.track(agent);
  await flushTick(supervisor);
  assert.equal(agent.steers.length, 0);
});

test('tick：一次 tick 在所有会话间最多 3 条 wake/notify（其余降级为 context）', async () => {
  const clock = { now: 30 * MIN };
  const sessions = ['session-a', 'session-b', 'session-c', 'session-d'];
  const tasks = sessions.map((sessionId, index) => makeTask({
    id: `t-${index + 1}`,
    sessionId,
    assignment: { ...makeTask().assignment, lastActivityAt: 1000 },
  }));
  const ledger = makeLedger(tasks);
  const agents = sessions.map((sessionId) => makeAgent(sessionId));
  const { supervisor } = makeSupervisor({ ledger, clock });
  for (const agent of agents) supervisor.track(agent);

  await flushTick(supervisor);
  const woken = agents.filter((agent) => agent.steers.length > 0);
  assert.equal(woken.length, 3, `应当只唤醒 3 个会话，实际 ${woken.length}`);
  // 被降级的会话在上下文里仍然能看到提示。
  const downgraded = agents.find((agent) => agent.steers.length === 0);
  assert.ok(downgraded !== undefined);
  const context = supervisor.buildContext(downgraded);
  assert.ok(context.includes('【任务登记册】') || context.includes('任务停滞'), context);
});

// ---------------------------------------------------------- notify 落地 ---

test('tick：notify 入待投递队列；buildContext 交付一次后清空', async () => {
  const clock = { now: 30 * MIN };
  const ledger = makeLedger([
    makeTask({
      state: 'blocked',
      owner: { name: 'export-lead' },
      blocker: { code: 'perm', message: '需要管理员权限', since: 1000 },
      assignment: { ...makeTask().assignment, report: 'blocked', question: '权限要不要申请？' },
    }),
  ]);
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger, clock });
  supervisor.track(agent);

  await flushTick(supervisor);
  const queued = ledger.notices.get('session-a') ?? [];
  assert.equal(queued.length, 1, '应当入队一条通知');
  assert.equal(queued[0].kind, 'supervisor');
  assert.ok(queued[0].text.includes('权限要不要申请？'), queued[0].text);

  const context = supervisor.buildContext(agent);
  assert.ok(context.includes('权限要不要申请？'), context);
  assert.equal((ledger.notices.get('session-a') ?? []).length, 0, '交付后必须出队');
  // 第二次上下文里没有重复的通知段。
  const second = supervisor.buildContext(agent);
  assert.ok(!second.includes('【等你决定的'), second);
});

// ------------------------------------------------------ buildContext 语义 ---

test('buildContext：登记册 + 写保护警告；没有账本/身份时返回空串', () => {
  const ledger = makeLedger([makeTask({ state: 'queued', assignment: { ...makeTask().assignment, dispatchedAt: null } })], {
    writeProtected: true,
  });
  const { supervisor } = makeSupervisor({ ledger });
  const agent = makeAgent('session-a');
  const text = supervisor.buildContext(agent);
  assert.ok(text.includes(WRITE_PROTECTED_WARNING), text);
  assert.ok(text.includes('【任务登记册】活跃 1 项'), text);
  assert.ok(text.includes('t-1[queued]'), text);

  const empty = makeSupervisor({ ledger: undefined }).supervisor;
  assert.equal(empty.buildContext(agent), '');
  assert.equal(supervisor.buildContext({}), '');
});

test('buildContext：迁移提示只注入一次（并记账本已通知）', () => {
  const ledger = makeLedger([makeTask()], {
    migration: { sessions: [{ sessionId: 'session-a', tickets: 2, planItems: 1 }] },
  });
  const { supervisor } = makeSupervisor({ ledger });
  const agent = makeAgent('session-a');
  supervisor.track(agent);
  const first = supervisor.buildContext(agent);
  assert.ok(first.includes('旧任务已自动迁移：2 张单 / 1 项计划'), first);
  const second = supervisor.buildContext(agent);
  assert.ok(!second.includes('旧任务已自动迁移'), second);
});

test('buildContext：Resume Brief 在新建跟踪时注入一次；压缩后再次注入', async () => {
  const ledger = makeLedger([makeTask()]);
  const { supervisor } = makeSupervisor({ ledger });
  const agent = makeAgent('session-a');
  supervisor.track(agent);

  const first = supervisor.buildContext(agent);
  assert.ok(first.includes('【续做简报】'), first);
  const second = supervisor.buildContext(agent);
  assert.ok(!second.includes('【续做简报】'), '同一份简报不该每轮重复');

  supervisor.noteSessionEvent({ agent, event: { type: 'compaction/start' } });
  const third = supervisor.buildContext(agent);
  assert.ok(third.includes('【续做简报】'), '压缩后必须重新注入');

  // 没有未完成任务时不注入空 Brief。
  const emptyLedger = makeLedger([makeTask({ state: 'done' })]);
  const emptySupervisor = makeSupervisor({ ledger: emptyLedger }).supervisor;
  const emptyAgent = makeAgent('session-a');
  emptySupervisor.track(emptyAgent);
  assert.ok(!emptySupervisor.buildContext(emptyAgent).includes('【续做简报】'));
});

test('buildContext：上次规则产出的 context 动作会出现在上下文里', async () => {
  // 9.2.0：`task-ready-unverified` 已升为 wake（空闲时直接叫醒 owner 补最后一段），
  // 所以这里改用仍是 context 类的 `goal-progress-stalled` 验证"context 动作会被渲染"。
  const clock = { now: 30 * MIN };
  const ledger = makeLedger([makeTask()]);
  const goals = { get: () => ({ id: 'g-1', phase: 'active', objective: '交付 1.9.11（杀毒软件误报修复）' }) };
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger, clock, services: { goals } });
  supervisor.track(agent);
  // 直接给「连续 3 轮无进展」的信号（tick 才会产出 goal-progress-stalled）。
  supervisor.entries.get('session-a').runtime.goalMonitor = { unchangedRounds: 3, signature: 'sig', rounds: 3 };
  await flushTick(supervisor);
  const text = supervisor.buildContext(agent);
  assert.ok(text.includes('目标连续 3 轮没进展'), text);
  assert.ok(text.includes('update_goal'), text);
});

// -------------------------------------------------------------- 回合提醒 ---

test('buildTurnNotice：建单未派 + attention；干净时返回空串', () => {
  const ledger = makeLedger([
    makeTask({ id: 't-9', state: 'queued', createdAt: 1000, assignment: { ...makeTask().assignment, dispatchedAt: null } }),
  ], { attention: [{ id: 't-9', code: 'task-stale', detail: '停了很久' }] });
  const { supervisor } = makeSupervisor({ ledger, clock: { now: 30 * MIN } });
  const text = supervisor.buildTurnNotice(makeAgent('session-a'));
  assert.ok(text.includes('建单未派'), text);
  assert.ok(text.includes('t-9'), text);
  assert.ok(text.includes('【attention】1 项待处理'), text);

  const clean = makeSupervisor({ ledger: makeLedger([makeTask()]) }).supervisor;
  assert.equal(clean.buildTurnNotice(makeAgent('session-a')), '');
  assert.equal(clean.buildTurnNotice({}), '');
});

// --------------------------------------------------------- 会话事件与空闲 ---

test('noteSessionEvent：turn/end 后空闲超宽限且有可推进任务 → 唤醒续跑', async () => {
  const clock = { now: 10 * MIN };
  const ledger = makeLedger([
    makeTask({ id: 't-2', state: 'queued', assignment: { ...makeTask().assignment, dispatchedAt: null }, nextAction: '先写测试' }),
  ]);
  const agent = makeAgent('session-a');
  // 1.97.0：规则 8 只在「读到成员快照」时才敢说"没有下级在跑"。本用例测的是空闲续跑本身，
  // 所以显式给一个**已知空**的下级名册（而不是让 members 缺失——缺失现在按"未知"处理，不唤醒）。
  const { supervisor } = makeSupervisor({
    ledger,
    clock,
    services: { subagents: { listDescendants: async () => [] } },
  });
  supervisor.track(agent);

  supervisor.noteSessionEvent({ agent, event: { type: 'turn/end' } });
  // 90 秒宽限内不叫。
  await flushTick(supervisor);
  assert.equal(agent.steers.length, 0);

  clock.now += 2 * MIN;
  await flushTick(supervisor);
  assert.equal(agent.steers.length, 1, '过宽限后应当唤醒');
  assert.ok(agent.steers[0].content[0].text.includes('t-2'), agent.steers[0].content[0].text);

  // 回合在跑时不叫。
  supervisor.noteSessionEvent({ agent, event: { type: 'turn/start' } });
  clock.now += 10 * MIN;
  await flushTick(supervisor);
  assert.equal(agent.steers.length, 1);
});

// ------------------------------------------------------------- 工具后对账 ---

test('noteToolCall：任务工具调用后立刻对账，把任务板 completed 回写成 done', async () => {
  const clock = { now: 30 * MIN };
  const mappedTask = makeTask({ state: 'working', sources: { boardTaskId: 'task-7', boardRevision: 0 } });
  const ledger = makeLedger([mappedTask]);
  const services = {
    agentTeams: {
      listTasks: async () => [{ id: 'task-7', status: 'completed', subject: '导出', description: '', ownerName: 'export-lead', revision: 2 }],
    },
  };
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger, services, clock });
  supervisor.track(agent);

  await supervisor.noteToolCall({ agent, name: 'commander_ticket_update', args: {}, result: {} });
  const done = ledger.calls.setState.find((call) => call.taskId === 't-1' && call.next === 'done');
  assert.ok(done !== undefined, `应当回写 done，实际：${JSON.stringify(ledger.calls.setState)}`);
  assert.equal(done.meta.reason, 'board-completed');
});

test('noteTodoWrite：快照进事实源缓存，下一次 tick 能读到', async () => {
  const clock = { now: 30 * MIN };
  const ledger = makeLedger([makeTask()]);
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger, clock });
  supervisor.track(agent);
  supervisor.noteTodoWrite({ agent, args: { todos: [{ content: '写测试', status: 'in_progress' }] } });
  const entry = supervisor.entries.get('session-a');
  assert.deepEqual(entry.cache.get('todo').items, [{ content: '写测试', status: 'in_progress' }]);
  await flushTick(supervisor);
  assert.deepEqual(entry.sources.todo.items, [{ content: '写测试', status: 'in_progress' }]);
});

// ------------------------------------------------ 2.1.0：计划事实源 = 时间线 ---

/** 造一个时间线服务替身：`state` 可改，`calls` 记读取次数。 */
function makeTimelineService(initial = { trees: [], activeTreeId: null, annotations: [] }) {
  const state = {
    view: {
      trees: initial.trees,
      activeTreeId: initial.activeTreeId ?? null,
      annotations: initial.annotations ?? [],
      reports: [],
      error: null,
    },
  };
  const calls = { stateOf: 0 };
  return {
    state,
    calls,
    service: {
      available: () => true,
      stateOf: () => {
        calls.stateOf += 1;
        // 真实 `TimelineStorage.stateOf()` 返回 `TimelineState`（含 `view`），不是 `view` 本身。
        return state;
      },
    },
  };
}

/** 一棵最小可用的时间线树（形状照 `records.ts`）。 */
function makeTimelineTree({ id = 'tree-1', title = '交付 v2.1.0', tasks } = {}) {
  return {
    id,
    title,
    description: '',
    createdAt: 1,
    tasks: tasks ?? [
      { id: 't-1', parent: null, title: '写实现', status: 'done', done: [1, 1], priority: null, description: '', timeShare: 1, remaining: null, mode: 'serial', note: '', details: '', createdAt: 1, updatedAt: 2 },
      { id: 't-2', parent: null, title: '写测试', status: 'active', done: [0, 1], priority: 'P0', description: '', timeShare: 1, remaining: null, mode: 'serial', note: '', details: '', createdAt: 1, updatedAt: 2 },
    ],
  };
}

test('2.1.0：buildContext 把时间线计划摆在登记册之前（用户要求"积极使用时间线"的确定性落点）', () => {
  const clock = { now: 30 * MIN };
  const timeline = makeTimelineService({ trees: [makeTimelineTree()], activeTreeId: 'tree-1' });
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger: makeLedger([makeTask()]), services: { timeline: timeline.service }, clock });
  supervisor.track(agent);
  const text = supervisor.buildContext(agent);
  assert.ok(text.includes('【时间线·计划】'), `上下文应含计划快照：${text}`);
  assert.ok(text.includes('交付 v2.1.0'), '应点名当前树');
  assert.ok(text.includes('`t-2`'), '应列出未完成任务 id');
  assert.ok(text.includes('[P0]'), '应带优先级');
  // 顺序：计划在登记册之前（"推进什么" → "每张单到哪了"）。
  assert.ok(text.indexOf('【时间线·计划】') < text.indexOf('【任务登记册】'), `顺序不对：${text.slice(0, 200)}`);
});

test('2.1.0：有树时时间线优先——todo 快照不再参与（同一事实只有一个来源）', async () => {
  const clock = { now: 30 * MIN };
  const timeline = makeTimelineService({ trees: [makeTimelineTree()], activeTreeId: 'tree-1' });
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger: makeLedger([makeTask()]), services: { timeline: timeline.service }, clock });
  supervisor.track(agent);
  // 故意同时写一份 todo 快照：时间线可用时它必须被忽略。
  supervisor.noteTodoWrite({ agent, args: { todos: [{ content: '旧口径的待办', status: 'pending' }] } });
  await flushTick(supervisor);
  const entry = supervisor.entries.get('session-a');
  assert.equal(entry.sources.plan.source, 'timeline', '计划来源应为 timeline');
  assert.equal(entry.sources.plan.hasPlan, true);
  assert.ok(!JSON.stringify(entry.sources.plan).includes('旧口径的待办'), 'todo 不应混进计划快照');
});

test('2.1.0：时间线不可用时退回 todo 快照（fail-open 的退回路径真的可用）', async () => {
  const clock = { now: 30 * MIN };
  const agent = makeAgent('session-a');
  // 服务缺失 → 退回路径。
  const { supervisor } = makeSupervisor({ ledger: makeLedger([makeTask()]), clock });
  supervisor.track(agent);
  supervisor.noteTodoWrite({ agent, args: { todos: [{ content: '退回路径的待办', status: 'in_progress' }] } });
  await flushTick(supervisor);
  const entry = supervisor.entries.get('session-a');
  assert.equal(entry.sources.plan.source, 'todo');
  assert.equal(entry.sources.plan.hasPlan, true);
  assert.ok(entry.sources.plan.items.some((item) => item.content === '退回路径的待办'));
});

test('2.1.0：时间线工具写入后计划缓存立刻失效（否则上下文会显示旧树）', async () => {
  const clock = { now: 30 * MIN };
  const timeline = makeTimelineService({ trees: [makeTimelineTree()], activeTreeId: 'tree-1' });
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger: makeLedger([makeTask()]), services: { timeline: timeline.service }, clock });
  supervisor.track(agent);
  // 第一次读进缓存。
  supervisor.buildContext(agent);
  const firstCalls = timeline.calls.stateOf;
  assert.ok(firstCalls >= 1, '首次读应真的调 stateOf');
  // TTL 内再读：命中缓存，不再调服务。
  supervisor.buildContext(agent);
  assert.equal(timeline.calls.stateOf, firstCalls, 'TTL 内应命中缓存');
  // 树变了 + 时间线工具写入 → 缓存失效 → 下一次读拿到新树。
  timeline.state.view.trees = [makeTimelineTree({ id: 'tree-2', title: '新的树' })];
  timeline.state.view.activeTreeId = 'tree-2';
  await supervisor.noteToolCall({ agent, name: 'timeline_tasks', args: {}, result: {} });
  const text = supervisor.buildContext(agent);
  assert.ok(timeline.calls.stateOf > firstCalls, '时间线工具写入后应重读，而不是继续用旧快照');
  assert.ok(text.includes('新的树'), `应看到新树：${text}`);
});

test('2.1.0：非时间线工具不触发计划重读（缓存只在该失效时失效）', async () => {
  const clock = { now: 30 * MIN };
  const timeline = makeTimelineService({ trees: [makeTimelineTree()], activeTreeId: 'tree-1' });
  const agent = makeAgent('session-a');
  const { supervisor } = makeSupervisor({ ledger: makeLedger([makeTask()]), services: { timeline: timeline.service }, clock });
  supervisor.track(agent);
  supervisor.buildContext(agent);
  const calls = timeline.calls.stateOf;
  await supervisor.noteToolCall({ agent, name: 'read', args: {}, result: {} });
  supervisor.buildContext(agent);
  assert.equal(timeline.calls.stateOf, calls, '只读工具不该让计划缓存失效');
});

test('2.1.0：supervisor.todoProjection=false 时不再记录 todo 快照（这个开关 2.1.0 才真正被消费）', () => {
  const ledger = makeLedger([makeTask()]);
  const agent = makeAgent('session-a');
  const supervisor = new TaskSupervisor({
    bootGraceMs: 0,
    getService: (name) => {
      if (name === 'commanderLedger') return ledger;
      if (name === 'commanderSettings') return { options: () => ({ supervisor: { todoProjection: false } }) };
      return undefined;
    },
    now: () => 30 * MIN,
  });
  supervisor.track(agent);
  supervisor.noteTodoWrite({ agent, args: { todos: [{ content: '不该被记录', status: 'pending' }] } });
  assert.equal(supervisor.entries.get('session-a').cache.get('todo'), undefined);
});

// ---------------------------------------------------------------- 健壮性 ---

test('tick：账本缺失 / 服务全抛错 / 任务板读不到都不抛', async () => {
  const clock = { now: 30 * MIN };
  const brokenServices = {
    agentTeams: { listTasks: async () => { throw new Error('boom'); } },
    subagents: { listDescendants: async () => { throw new Error('boom'); } },
    goals: { get: () => { throw new Error('boom'); } },
  };
  const ledger = makeLedger([makeTask()]);
  const agent = makeAgent('session-a');
  const warnings = [];
  const logger = { warn: (...args) => warnings.push(args.map(String).join(' ')), debug: () => {}, info: () => {} };
  const { supervisor } = makeSupervisor({ ledger, services: brokenServices, clock, logger });
  supervisor.track(agent);
  await flushTick(supervisor);

  const noLedger = makeSupervisor({ ledger: undefined, clock }).supervisor;
  noLedger.track(makeAgent('session-a'));
  await flushTick(noLedger);
  assert.equal(warnings.length, 0, `正常降级不应产生 warning：${warnings.join(' | ')}`);
});

test('tick：agent.steer 抛错时降级为 context，不中断巡检', async () => {
  const clock = { now: 30 * MIN };
  const ledger = makeLedger([makeTask({ assignment: { ...makeTask().assignment, lastActivityAt: 1000 } })]);
  const agent = makeAgent('session-a');
  agent.steer = () => { throw new Error('closed'); };
  const { supervisor } = makeSupervisor({ ledger, clock });
  supervisor.track(agent);
  await flushTick(supervisor);
  const entry = supervisor.entries.get('session-a');
  assert.ok(entry.contextActions.length > 0, '唤醒失败后应当留在 context 里');
});

test('buildContext / buildTurnNotice：渲染异常时返回空串而不是抛', () => {
  const ledger = makeLedger([makeTask()]);
  ledger.listTasks = () => { throw new Error('boom'); };
  const { supervisor } = makeSupervisor({ ledger });
  assert.equal(supervisor.buildContext(makeAgent('session-a')), '');
  assert.equal(supervisor.buildTurnNotice(makeAgent('session-a')), '');
});

// ------------------------------------------ 1.56.0：催办计数 ---

test('1.56.0：send_message 被记录成催办（同一目标累计次数与最近时间）', async () => {
  const { supervisor } = makeSupervisor({ ledger: makeLedger([makeTask()]) });
  const agent = makeAgent('session-a');
  supervisor.track(agent);
  await supervisor.noteToolCall({ agent, name: 'send_message', args: { agent: 'export-lead', message: '进展？' } });
  await supervisor.noteToolCall({ agent, name: 'send_message', args: { agent: 'export-lead', message: '再问一次' } });
  await supervisor.noteToolCall({ agent, name: 'send_message', args: { agent: 'other-lead', message: '问别的' } });
  const entry = supervisor.entries.get('session-a');
  assert.equal(entry.runtime.chaseCounts['export-lead'], 2);
  assert.equal(entry.runtime.chaseCounts['other-lead'], 1);
  assert.ok(entry.runtime.chaseLastAt['export-lead'] > 0);
});

test('1.56.0：send_message 缺 agent 参数时不计入（避免脏计数）', async () => {
  const { supervisor } = makeSupervisor({ ledger: makeLedger([makeTask()]) });
  const agent = makeAgent('session-a');
  supervisor.track(agent);
  await supervisor.noteToolCall({ agent, name: 'send_message', args: { message: '没有目标' } });
  await supervisor.noteToolCall({ agent, name: 'send_message', args: '{"agent":"  "}' });
  const entry = supervisor.entries.get('session-a');
  assert.deepEqual(entry.runtime.chaseCounts ?? {}, {});
});

// ------------------------------------------ 1.57.0：回合吞吐 ---

test('1.57.0：本回合推进不足（活跃任务 ≥2）→ 收尾提醒点名并行推进', async () => {
  const ledger = makeLedger([makeTask({ id: 't-1' }), makeTask({ id: 't-2', title: '第二件事' })]);
  const { supervisor } = makeSupervisor({ ledger });
  const agent = makeAgent('session-a');
  supervisor.track(agent);
  // 只做了一次催办（催办不算推进）。
  await supervisor.noteToolCall({ agent, name: 'send_message', args: { agent: 'export-lead', message: '进展？' } });
  const text = supervisor.noteTurnStopping({ agent, turn: 7 });
  assert.ok(text.includes('并行推进'), text);
  assert.ok(text.includes('t-1') === false, '不点名具体任务，只给判据');
  assert.ok(text.includes('2 条互不依赖'), text);
});

test('1.57.0：推进够 2 件 → 不提醒；只有 1 条活跃任务时也不提醒', async () => {
  const ledger = makeLedger([makeTask({ id: 't-1' }), makeTask({ id: 't-2', title: '第二件事' })]);
  const { supervisor } = makeSupervisor({ ledger });
  const agent = makeAgent('session-a');
  supervisor.track(agent);
  await supervisor.noteToolCall({ agent, name: 'commander_ticket_update', args: { ticket: 't-1', state: 'done' } });
  await supervisor.noteToolCall({ agent, name: 'commander_ticket_create', args: { task: '新任务' } });
  assert.equal(supervisor.noteTurnStopping({ agent, turn: 8 }), '');

  const single = makeSupervisor({ ledger: makeLedger([makeTask({ id: 't-1' })]) });
  const agent2 = makeAgent('session-b');
  single.supervisor.track(agent2);
  assert.equal(single.supervisor.noteTurnStopping({ agent: agent2, turn: 1 }), '', '只有一条任务时不要求并行');
});

// ------------------------------------------ 1.60.0：巡检纳入观测 ---

test('1.60.0：本回合自查/巡检次数多但没推进 → 提醒里点名"替执行者干活"', async () => {
  const ledger = makeLedger([makeTask({ id: 't-1' }), makeTask({ id: 't-2', title: '第二件事' })]);
  const { supervisor } = makeSupervisor({ ledger });
  const agent = makeAgent('session-a');
  supervisor.track(agent);
  // 连查 8 次（pwsh/read/grep），一次都没推进。
  for (let index = 0; index < 5; index += 1) {
    await supervisor.noteToolCall({ agent, name: 'pwsh', args: { command: 'Get-Process' } });
  }
  for (let index = 0; index < 3; index += 1) {
    await supervisor.noteToolCall({ agent, name: 'read', args: { file_path: 'x.js' } });
  }
  const notice = supervisor.noteTurnStopping({ agent, turn: 3 });
  assert.ok(notice.includes('自查'), notice);
  assert.ok(notice.includes('8 次'), notice);
  assert.ok(notice.includes('替执行者干活'), notice);
});

test('1.60.0：巡检计数每回合清零，不会跨回合累计', async () => {
  const ledger = makeLedger([makeTask({ id: 't-1' }), makeTask({ id: 't-2', title: '第二件事' })]);
  const { supervisor } = makeSupervisor({ ledger });
  const agent = makeAgent('session-a');
  supervisor.track(agent);
  for (let index = 0; index < 8; index += 1) await supervisor.noteToolCall({ agent, name: 'pwsh', args: {} });
  assert.ok(supervisor.noteTurnStopping({ agent, turn: 1 }).includes('8 次'));
  // 第二回合只查了 1 次：不该再出现"检查次数多"的指责。
  await supervisor.noteToolCall({ agent, name: 'pwsh', args: {} });
  const second = supervisor.noteTurnStopping({ agent, turn: 2 });
  assert.ok(!second.includes('替执行者干活'), second);
});
