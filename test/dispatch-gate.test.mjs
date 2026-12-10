/**
 * 派发门禁（`lib/dispatch-gate.js`）的测试。
 *
 * 这是"把提示词变成确定性规则"的关键一层：没有计划授权 / 没有任务 / 任务质量不达标
 * 必须被拒绝，且拒绝理由要能直接执行；同时**任何拿不准的情况都必须放行**（宁可漏拦，
 * 不可拦死 —— 与 `lib/guard.js` 同一原则）。
 *
 * 9.0.0 的判定对象从"工单"换成"任务登记册 v2"（`task.state` / `task.acceptance` /
 * `task.writeScopes` / `task.sources.boardTaskId`），并新增四条任务质量检查（契约 §9.3）。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  duplicateObjectiveTask,
  evaluateDispatchGate,
  isNewWorkTool,
  sessionIdOf,
  taskFromDispatchArgs,
  ticketFromDispatchArgs,
} from '../lib/dispatch-gate.js';
import { PLAN_CONFIRM_LABEL, PLAN_QUESTION_ID } from '../lib/tickets.js';

/** 一个指挥者 agent。 */
const LEAD = { session: { id: 's-1', header: {} } };

/** 一个 teammate（子级）。 */
const CHILD = { session: { id: 's-2', header: { parentSession: 's-1', origin: 'subagent' } } };

const MANDATE = { id: 'm-1', sessionId: 's-1', status: 'active', planHash: 'h' };

/** 一个任务替身（默认：合格、排队中、有验收判据与写作用域）。 */
function task(overrides = {}) {
  return {
    id: 't-1',
    sessionId: 's-1',
    title: '实现 X',
    objective: '把 X 实现出来',
    state: 'queued',
    legacy: false,
    requires_human_confirm: false,
    owner: { sessionId: null, name: null, alive: null },
    assignment: { dispatchedAt: null, lastActivityAt: null, report: null, ref: null },
    acceptance: [{ id: 'ac-1', text: 'X 能用', state: 'pending', evidenceRefs: [] }],
    evidence: [],
    deps: [],
    writeScopes: ['src/'],
    sources: { boardTaskId: null, boardRevision: 0 },
    ...overrides,
  };
}

/** 账本替身（v2：activeMandate / listTasks / getTask）。 */
function makeLedger({ mandate = null, tasks = [] } = {}) {
  const rows = [...tasks];
  return {
    activeMandate: () => mandate,
    listTasks: () => rows.map((row) => ({ ...row })),
    getTask: (id) => {
      const row = rows.find((entry) => entry.id === id);
      return row === undefined ? null : { ...row };
    },
  };
}

/** 一次默认的派发判定（返回 Promise）。 */
function gate(overrides = {}) {
  return evaluateDispatchGate({
    agent: LEAD,
    name: 'subagent_implementer',
    args: { task: '实现 X', ticket: 't-1' },
    requireMandate: true,
    requireTicket: true,
    ledger: makeLedger({ mandate: MANDATE, tasks: [task()] }),
    ...overrides,
  });
}

/** 断言拒绝并返回理由。 */
function denyReason(decision) {
  assert.ok(decision !== undefined, '应当被拒绝，实际放行了');
  assert.equal(decision.kind, 'deny');
  assert.ok(typeof decision.reason === 'string' && decision.reason.length > 0);
  return decision.reason;
}

// ---------------------------------------------------------------- 识别 ---

test('isNewWorkTool 只认开启新工作的工具', () => {
  for (const name of ['subagent_implementer', 'subagent', 'subagent_fork', 'workflow']) {
    assert.equal(isNewWorkTool(name), true, name);
  }
  for (const name of ['send_message', 'wait_agent', 'list_agents', 'team_task_create', 'commander_worker_spawn', 'read', '']) {
    assert.equal(isNewWorkTool(name), false, name);
  }
  assert.equal(isNewWorkTool(null), false);
});

test('ticketFromDispatchArgs：ticket 参数优先，其次文本标记', () => {
  assert.equal(ticketFromDispatchArgs({ ticket: 't-9' }), 't-9');
  assert.equal(ticketFromDispatchArgs({ task: '做点事 [ticket:t-3] 收尾' }), 't-3');
  assert.equal(ticketFromDispatchArgs({ prompt: '[ticket:t-4] 实现' }), 't-4');
  assert.equal(ticketFromDispatchArgs({ message: '续做 [ticket:t-5]' }), 't-5');
  assert.equal(ticketFromDispatchArgs({ task: '没有标记' }), undefined);
  assert.equal(ticketFromDispatchArgs(null), undefined);
});

test('taskFromDispatchArgs：从 prompt/task/message 里找 [task:task-N]', () => {
  assert.equal(taskFromDispatchArgs({ prompt: '[ticket:t-1] [task:task-9] 实现' }), 'task-9');
  assert.equal(taskFromDispatchArgs({ task: '做点事 [task:task-3]' }), 'task-3');
  assert.equal(taskFromDispatchArgs({ message: '续做 [task:task-4]' }), 'task-4');
  assert.equal(taskFromDispatchArgs({ prompt: '没有标记' }), undefined);
  assert.equal(taskFromDispatchArgs(null), undefined);
});

test('sessionIdOf 读不到时返回 undefined', () => {
  assert.equal(sessionIdOf(LEAD), 's-1');
  assert.equal(sessionIdOf({ session: { id: '' } }), undefined);
  assert.equal(sessionIdOf(null), undefined);
});

test('duplicateObjectiveTask：同会话、非终态、objective 归一化后相同才算重复', () => {
  const current = task({ id: 't-2', objective: '把  X  实现出来' });
  const other = task({ id: 't-1', state: 'working', objective: '把 x 实现出来' });
  const hit = duplicateObjectiveTask(current, [current, other]);
  assert.equal(hit?.id, 't-1');

  // 不同会话 / 终态 / objective 不同 → 都不算重复。
  assert.equal(duplicateObjectiveTask(current, [current, { ...other, sessionId: 's-9' }]), undefined);
  assert.equal(duplicateObjectiveTask(current, [current, { ...other, state: 'done' }]), undefined);
  assert.equal(duplicateObjectiveTask(current, [current, { ...other, objective: '另一件事' }]), undefined);
  assert.equal(duplicateObjectiveTask(null, [current]), undefined);
  assert.equal(duplicateObjectiveTask(task({ objective: '' }), [current]), undefined);
});

// ---------------------------------------------------------------- 放行 ---

test('requireMandate=false：整套门禁关闭（0.5.0 行为）', async () => {
  assert.equal(await gate({ requireMandate: false, ledger: makeLedger() }), undefined);
});

test('没有账本服务：降级放行', async () => {
  assert.equal(await gate({ ledger: undefined }), undefined);
  assert.equal(await gate({ ledger: null }), undefined);
});

test('子代理自己派发：放行（不能被父级门禁拦死）', async () => {
  assert.equal(await gate({ agent: CHILD, ledger: makeLedger() }), undefined);
});

test('身份/会话读不到：放行', async () => {
  assert.equal(await gate({ agent: {}, ledger: makeLedger() }), undefined);
  assert.equal(await gate({ agent: { session: {} }, ledger: makeLedger() }), undefined);
});

test('不是"新工作"工具：放行', async () => {
  assert.equal(await gate({ name: 'send_message', args: { message: '[ticket:t-1] 续做' } }), undefined);
  assert.equal(await gate({ name: 'team_task_create', args: {} }), undefined);
});

test('账本读状态抛错：放行（不拦合法派发）', async () => {
  const broken = {
    activeMandate: () => { throw new Error('boom'); },
    listTasks: () => [],
    getTask: () => null,
  };
  assert.equal(await gate({ ledger: broken }), undefined);
});

test('requireTicket=false：有授权即可派发，不要求任务', async () => {
  assert.equal(await gate({ requireTicket: false, args: { task: '实现 X' }, ledger: makeLedger({ mandate: MANDATE }) }), undefined);
});

test('门禁是 async：返回 Promise，调用方必须 await', async () => {
  const result = gate();
  assert.equal(typeof result?.then, 'function', 'evaluateDispatchGate 必须返回 Promise');
  assert.equal(await result, undefined);
});

test('合法派发 → 放行（specialist 参数或 Team 标记都算）', async () => {
  assert.equal(await gate(), undefined);
  assert.equal(
    await gate({ name: 'subagent', args: { prompt: '[ticket:t-1] 实现 X' }, ledger: makeLedger({ mandate: MANDATE, tasks: [task()] }) }),
    undefined,
  );
});

// ---------------------------------------------------------------- 授权 ---

test('没有计划授权 → 拒绝，理由给出固定问题 id 与确认选项', async () => {
  const reason = denyReason(await gate({ ledger: makeLedger({ tasks: [task()] }) }));
  assert.ok(reason.includes(PLAN_QUESTION_ID), reason);
  assert.ok(reason.includes(PLAN_CONFIRM_LABEL), reason);
  assert.match(reason, /不要重试/u);
});

/** 工具视图里没有 ask_user_question 的 agent 视图。 */
const NO_ASK_TOOLS = ['read', 'write', 'subagent', 'send_message', 'subagent_architect'];

test('3.4.0 降级：没有 ask_user_question + 无 mandate → 放行（否则永远拿不到授权）', async () => {
  assert.equal(
    await gate({ ledger: makeLedger({ mandate: null, tasks: [task()] }), availableTools: NO_ASK_TOOLS }),
    undefined,
  );
});

test('3.4.0 降级不是跳过所有校验：任务已结束 / 不存在 / 没带任务仍然拒绝', async () => {
  const availableTools = NO_ASK_TOOLS;
  const ended = await gate({
    ledger: makeLedger({ mandate: null, tasks: [task({ state: 'done' })] }),
    availableTools,
  });
  assert.match(denyReason(ended), /已结束/u);

  const missing = await gate({ ledger: makeLedger({ mandate: null, tasks: [] }), availableTools });
  assert.match(denyReason(missing), /找不到任务/u);

  const noTask = await gate({
    ledger: makeLedger({ mandate: null, tasks: [task()] }),
    args: { task: '实现 X' },
    availableTools,
  });
  assert.match(denyReason(noTask), /commander_ticket_create/u);
});

test('3.4.0 降级判据：有 ask_user_question / 视图读不到 / 非数组 → 仍按"有"处理并拒绝', async () => {
  const noMandate = () => makeLedger({ mandate: null, tasks: [task()] });
  const withAsk = await gate({ ledger: noMandate(), availableTools: ['read', 'ask_user_question', 'subagent'] });
  assert.ok(denyReason(withAsk).includes(PLAN_QUESTION_ID));
  assert.equal((await gate({ ledger: noMandate(), availableTools: undefined })).kind, 'deny');
  assert.equal((await gate({ ledger: noMandate() })).kind, 'deny');
  assert.equal((await gate({ ledger: noMandate(), availableTools: 'read' })).kind, 'deny');
});

test('有授权但没带任务 → 拒绝，并提示先建任务/列出未结算任务', async () => {
  const open = [task({ id: 't-1' }), task({ id: 't-2' })];
  const reason = denyReason(await gate({ args: { task: '实现 X' }, ledger: makeLedger({ mandate: MANDATE, tasks: open }) }));
  assert.match(reason, /commander_ticket_create/u);
  assert.ok(reason.includes('t-1') && reason.includes('t-2'), reason);
});

test('任务不存在/不属于本会话 → 拒绝', async () => {
  const reason = denyReason(await gate({ ledger: makeLedger({ mandate: MANDATE, tasks: [] }) }));
  assert.match(reason, /找不到任务/u);
});

test('任务已结束 → 拒绝（要求新建任务）', async () => {
  const reason = denyReason(await gate({ ledger: makeLedger({ mandate: MANDATE, tasks: [task({ state: 'done' })] }) }));
  assert.match(reason, /已结束/u);
  assert.match(reason, /新建任务/u);
});

// ------------------------------------------------ 契约 §9.3 任务质量四项 ---

test('§9.3 ①：建单缺验收判据 → 拒绝并给出补法', async () => {
  const reason = denyReason(await gate({ ledger: makeLedger({ mandate: MANDATE, tasks: [task({ acceptance: [] })] }) }));
  assert.match(reason, /验收判据/u);
  assert.match(reason, /commander_ticket_update/u);
  assert.match(reason, /acceptance/u);
});

test('§9.3 ②：建单缺写作用域 → 拒绝并给出补法', async () => {
  const reason = denyReason(await gate({ ledger: makeLedger({ mandate: MANDATE, tasks: [task({ writeScopes: [] })] }) }));
  assert.match(reason, /写作用域/u);
  assert.match(reason, /scope/u);
});

test('§9.3 ③：依赖未完成 → 拒绝并点名依赖', async () => {
  const dep = task({ id: 't-0', state: 'working' });
  const target = task({ id: 't-1', deps: ['t-0'] });
  const reason = denyReason(await gate({ ledger: makeLedger({ mandate: MANDATE, tasks: [target, dep] }) }));
  assert.ok(reason.includes('t-0'), reason);
  assert.ok(reason.includes('working'), reason);
});

test('§9.3 ④：同目标任务已在跑且有 owner → 拒绝，提示改派对方', async () => {
  const ownerTask = task({
    id: 't-8',
    state: 'working',
    objective: '把 X 实现出来',
    owner: { name: 'x-lead' },
  });
  const current = task({ id: 't-9', state: 'queued', objective: '把  X  实现出来' });
  const reason = denyReason(await gate({
    args: { ticket: 't-9' },
    ledger: makeLedger({ mandate: MANDATE, tasks: [current, ownerTask] }),
  }));
  assert.ok(reason.includes('t-8'), reason);
  assert.ok(reason.includes('x-lead'), reason);
  assert.match(reason, /send_message/u);
});

test('§9.3 ④：对方没有 owner / 本任务不在 queued → 不拦', async () => {
  const noOwner = task({ id: 't-8', state: 'working', objective: '把 X 实现出来' });
  assert.equal(await gate({
    args: { ticket: 't-9' },
    ledger: makeLedger({ mandate: MANDATE, tasks: [task({ id: 't-9', objective: '把 X 实现出来' }), noOwner] }),
  }), undefined);
  // 本任务已在 working（续做/补派）时不按重复目标拦。
  const working = task({ id: 't-9', state: 'working', objective: '把 X 实现出来' });
  const ownerTask = task({ id: 't-8', state: 'working', objective: '把 X 实现出来', owner: { name: 'x-lead' } });
  assert.equal(await gate({
    args: { ticket: 't-9' },
    ledger: makeLedger({ mandate: MANDATE, tasks: [working, ownerTask] }),
  }), undefined);
});

test('§9.3：四项质量检查只在能读到任务记录时生效（读不到就跳过）', async () => {
  // ledger 没有 getTask（旧实现）→ 质量检查整段跳过，行为回到"只校验任务板"。
  const legacyLedger = {
    activeMandate: () => MANDATE,
    listTasks: () => [],
  };
  assert.equal(await gate({ ledger: legacyLedger, teamBoard: undefined }), undefined);
});

test('§9.3：调用方传入 task 时以传入记录为准（pre-execute 预先读好）', async () => {
  // 账本里的任务合格，但调用方传进来的记录缺验收 → 仍然拒绝（以"真实读取"为准）。
  const reason = denyReason(await gate({
    task: task({ acceptance: [] }),
    ledger: makeLedger({ mandate: MANDATE, tasks: [task()] }),
  }));
  assert.match(reason, /验收判据/u);
});

test('§9.3：多项同时不达标 → 一次列全（不要挤牙膏）', async () => {
  const dep = task({ id: 't-0', state: 'queued' });
  const target = task({ id: 't-1', acceptance: [], writeScopes: [], deps: ['t-0'] });
  const reason = denyReason(await gate({ ledger: makeLedger({ mandate: MANDATE, tasks: [target, dep] }) }));
  assert.match(reason, /验收判据/u, reason);
  assert.match(reason, /写作用域/u, reason);
  assert.ok(reason.includes('t-0'), reason);
});

// ------------------------------------------------------- 共享任务板投影 ---

/** 一个只读任务板适配器。 */
function board(tasks = []) {
  return { getTask: (id) => tasks.find((entry) => entry.id === id) };
}

/** 能派 teammate 的合法参数。 */
const SPAWN_ARGS = { name: 'reviewer', prompt: '[ticket:t-1] 实现 X' };

/** 无投影的任务 + 可派 teammate 的调用。 */
function noProjectionGate(overrides = {}) {
  return gate({
    name: 'subagent',
    args: SPAWN_ARGS,
    ledger: makeLedger({ mandate: MANDATE, tasks: [task()] }),
    teamBoard: board([]),
    requireTeamTask: true,
    ...overrides,
  });
}

test('没有 Agent Teams（teamBoard 为 undefined）→ 整段跳过，也不尝试补建', async () => {
  assert.equal(
    await gate({ name: 'subagent', args: SPAWN_ARGS, ledger: makeLedger({ mandate: MANDATE, tasks: [task()] }) }),
    undefined,
  );
  let called = 0;
  await gate({
    name: 'subagent',
    args: SPAWN_ARGS,
    ledger: makeLedger({ mandate: MANDATE, tasks: [task()] }),
    ensureTeamTask: async () => { called += 1; return 'task-1'; },
  });
  assert.equal(called, 0, '没有 Agent Teams 时不应尝试补建投影');
});

test('没有投影 + 自愈成功 → 直接放行（不再让模型去触发投影）', async () => {
  const calls = [];
  const decision = await noProjectionGate({
    ensureTeamTask: async (agent, gateTask) => {
      calls.push({ agent, task: gateTask });
      return 'task-9';
    },
  });
  assert.equal(decision, undefined, '自愈成功后应直接放行');
  assert.equal(calls.length, 1, 'ensureTeamTask 应被调用一次');
  assert.equal(calls[0].agent, LEAD);
  assert.equal(calls[0].task.id, 't-1');
});

test('自愈补建的任务不需要再读板校验（刚建的一定存在且 pending）', async () => {
  assert.equal(
    await noProjectionGate({ teamBoard: { getTask: () => undefined }, ensureTeamTask: async () => 'task-9' }),
    undefined,
  );
});

test('自愈失败（undefined / 抛错 / 非法 id / 未提供）→ 拒绝，理由只给允许的动作', async () => {
  const failureModes = [
    ['返回 undefined', async () => undefined],
    ['抛错', async () => { throw new Error('TEAM_INVALID_WRITE_SCOPE'); }],
    ['返回非法 id', async () => 'not-a-task'],
    ['未提供 ensureTeamTask', undefined],
  ];
  for (const [label, ensureTeamTask] of failureModes) {
    const decision = await noProjectionGate(ensureTeamTask === undefined ? {} : { ensureTeamTask });
    const reason = denyReason(decision);
    assert.ok(!reason.includes('例如 progress'), `${label}：理由不得出现 progress 指令：${reason}`);
    assert.match(reason, /只改描述字段/u, `${label}：应给出"只改描述字段"这条路`);
    assert.match(reason, /不要换通道/u, `${label}：应说明不要换通道`);
    assert.match(reason, /blocked/u, `${label}：应给出标 blocked 上报这条路`);
    assert.match(reason, /层级门禁/u, `${label}：应说明为什么不能用 status`);
    assert.match(reason, /没有共享任务板投影/u, `${label}：要点明缺投影`);
    assert.match(reason, /不要重复派同一任务/u, `${label}：要明确不要重试`);
  }
});

test('投影任务不存在 → 拒绝，理由给"只改描述字段"与不要换通道', async () => {
  const reason = denyReason(await gate({
    name: 'subagent',
    args: SPAWN_ARGS,
    ledger: makeLedger({ mandate: MANDATE, tasks: [task({ sources: { boardTaskId: 'task-1', boardRevision: 0 } })] }),
    teamBoard: board([]),
    requireTeamTask: true,
  }));
  assert.match(reason, /不存在/u);
  assert.match(reason, /只改描述字段/u);
  assert.match(reason, /不要换通道/u);
});

test('投影任务已结束 → 拒绝（要求新建任务）', async () => {
  for (const status of ['completed', 'deleted']) {
    const reason = denyReason(await gate({
      name: 'subagent',
      args: SPAWN_ARGS,
      ledger: makeLedger({ mandate: MANDATE, tasks: [task({ sources: { boardTaskId: 'task-1', boardRevision: 0 } })] }),
      teamBoard: board([{ id: 'task-1', status }]),
      requireTeamTask: true,
    }));
    assert.match(reason, /已结束/u, status);
  }
});

test('有有效投影 → 放行且不重复建任务；requireTeamTask=false 时也不补建', async () => {
  let called = 0;
  assert.equal(
    await gate({
      name: 'subagent',
      args: SPAWN_ARGS,
      ledger: makeLedger({ mandate: MANDATE, tasks: [task({ sources: { boardTaskId: 'task-1', boardRevision: 1 } })] }),
      teamBoard: board([{ id: 'task-1', status: 'pending' }]),
      requireTeamTask: true,
      ensureTeamTask: async () => { called += 1; return 'task-9'; },
    }),
    undefined,
  );
  assert.equal(called, 0, '已有有效投影时不应再补建');

  assert.equal(
    await gate({
      name: 'subagent',
      args: SPAWN_ARGS,
      ledger: makeLedger({ mandate: MANDATE, tasks: [task()] }),
      teamBoard: board([]),
      requireTeamTask: false,
      ensureTeamTask: async () => { called += 1; return 'task-9'; },
    }),
    undefined,
  );
  assert.equal(called, 0, 'requireTeamTask=false 时不应补建');
});

test('任务板检查只约束 Team 通道：一次性 specialist 不受影响', async () => {
  assert.equal(
    await gate({
      args: { task: '实现 X', ticket: 't-1' },
      ledger: makeLedger({ mandate: MANDATE, tasks: [task()] }),
      teamBoard: board([]),
      requireTeamTask: true,
    }),
    undefined,
  );
});

test('requireTeamTaskMarker：prompt 必须带 [task:task-N] 且与投影一致', async () => {
  const ledger = makeLedger({ mandate: MANDATE, tasks: [task({ sources: { boardTaskId: 'task-1', boardRevision: 0 } })] });
  const teamBoard = board([{ id: 'task-1', status: 'pending' }]);

  const missing = await gate({ name: 'subagent', args: SPAWN_ARGS, ledger, teamBoard, requireTeamTask: true, requireTeamTaskMarker: true });
  assert.match(denyReason(missing), /\[task:task-N\]/u);

  const mismatched = await gate({
    name: 'subagent',
    args: { name: 'reviewer', prompt: '[ticket:t-1] [task:task-9] 实现' },
    ledger,
    teamBoard,
    requireTeamTask: true,
    requireTeamTaskMarker: true,
  });
  assert.match(denyReason(mismatched), /不一致/u);

  assert.equal(
    await gate({
      name: 'subagent',
      args: { name: 'reviewer', prompt: '[ticket:t-1] [task:task-1] 实现' },
      ledger,
      teamBoard,
      requireTeamTask: true,
      requireTeamTaskMarker: true,
    }),
    undefined,
  );
});

test('自愈补建后，marker 要与新 taskId 一致', async () => {
  const base = {
    name: 'subagent',
    ledger: makeLedger({ mandate: MANDATE, tasks: [task()] }),
    teamBoard: board([]),
    requireTeamTask: true,
    requireTeamTaskMarker: true,
    ensureTeamTask: async () => 'task-9',
  };
  assert.equal(await gate({ ...base, args: { name: 'reviewer', prompt: '[ticket:t-1] [task:task-9] 实现' } }), undefined);
  const mismatched = await gate({ ...base, args: { name: 'reviewer', prompt: '[ticket:t-1] [task:task-1] 实现' } });
  assert.match(denyReason(mismatched), /不一致/u);
});

// ---------------------------------------- 9.1.0：并发控制（同区域 / 活跃上限） ---

test('9.1.0：同一工作区域已有任务在跑 → 拒绝派发，并给出「接管 / 收口 / 收窄 scope」三条出路', async () => {
  const target = task({ id: 't-1', writeScopes: ['应用/runs/seg7_dl_20261201/p3_decode/'] });
  const running = task({
    id: 't-2',
    state: 'working',
    writeScopes: ['应用/runs/seg7_dl_20261201/p3_compare/'],
    owner: { sessionId: 's-9', name: 'cnn-train-lead', alive: null },
    assignment: { ...task().assignment, ref: 'cnn-train-lead', dispatchedAt: 1 },
  });
  const decision = await gate({
    ledger: makeLedger({ mandate: MANDATE, tasks: [target, running] }),
  });
  assert.ok(decision !== undefined, '同区域并行应被拒绝');
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.reason.includes('同一工作区域'), decision.reason);
  assert.ok(decision.reason.includes('cnn-train-lead'), decision.reason);
  assert.ok(decision.reason.includes('supersedes'), '要给出显式换人的做法');
});

test('9.1.0：different areas still allowed；sameAreaParallel: true 时放行同区域并行', async () => {
  const target = task({ id: 't-1', writeScopes: ['lib/auth.js'] });
  const running = task({ id: 't-2', state: 'working', objective: '另一件事', writeScopes: ['应用/runs/other'], owner: { sessionId: null, name: 'x', alive: null } });
  assert.equal(await gate({ ledger: makeLedger({ mandate: MANDATE, tasks: [target, running] }) }), undefined, '不同区域应放行');

  const sameArea = task({ id: 't-1', writeScopes: ['应用/runs/x/p3_decode/'] });
  const runningSameArea = task({ id: 't-2', state: 'working', objective: '另一件事', writeScopes: ['应用/runs/x/p3_compare/'], owner: { sessionId: null, name: 'y', alive: null } });
  assert.equal(
    await gate({ ledger: makeLedger({ mandate: MANDATE, tasks: [sameArea, runningSameArea] }), options: { sameAreaParallel: true } }),
    undefined,
    '显式允许同区域并行时应放行',
  );
});

test('9.1.0：本会话活跃任务达到上限 → 拒绝派发（先收敛再派）', async () => {
  const target = task({ id: 't-1', writeScopes: ['lib/auth.js'] });
  const running = [
    task({ id: 't-2', state: 'working', writeScopes: ['a/one'], owner: { sessionId: null, name: 'a', alive: null } }),
    task({ id: 't-3', state: 'working', writeScopes: ['b/two'], owner: { sessionId: null, name: 'b', alive: null } }),
  ];
  const decision = await gate({
    ledger: makeLedger({ mandate: MANDATE, tasks: [target, ...running] }),
    options: { maxActiveTasks: 2 },
  });
  assert.ok(decision !== undefined, '超过活跃上限应被拒绝');
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.reason.includes('上限 2'), decision.reason);
});

// ------------------------------------------ 0.4.0：远程任务必须写远端验收 ---

test('远程任务缺「远端可验证」判据 → 拒绝，并给出可抄的判据写法', async () => {
  const target = task({
    id: 't-9',
    title: '远程 GPU 机器上重训分割模型',
    objective: 'ssh 到 gpu 机器跑训练',
    acceptance: [{ id: 'ac-1', text: '改好了', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['remote/train.py'],
  });
  const decision = await gate({
    args: { task: '重训分割模型', ticket: target.id },
    ledger: makeLedger({ mandate: MANDATE, tasks: [target] }),
  });
  assert.ok(decision !== undefined, '远程任务缺远端验收应被拒绝');
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.reason.includes('远端'), decision.reason);
  assert.ok(decision.reason.includes('ssh_job'), decision.reason);
});

test('远程任务写了远端命令/产物判据 → 放行；非远程任务不受影响', async () => {
  const remoteOk = task({
    id: 't-10',
    title: '远程 GPU 机器上重训分割模型（自己干，单点作业）',
    acceptance: [
      { id: 'ac-1', text: '在远端跑 ssh_exec 执行 nvidia-smi，退出码 0', state: 'pending', evidenceRefs: [] },
      { id: 'ac-2', text: '远端产物 /data/runs/model.pt 存在且大小大于 0', state: 'pending', evidenceRefs: [] },
    ],
    writeScopes: ['remote/train.py'],
  });
  assert.equal(
    await gate({ args: { task: '重训分割模型', ticket: remoteOk.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [remoteOk] }) }),
    undefined,
    '有远端可验证判据应放行',
  );

  const local = task({
    id: 't-11',
    title: '本地修一个解析函数',
    acceptance: [{ id: 'ac-1', text: '单测通过', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['lib/parse.js'],
  });
  assert.equal(
    await gate({ args: { task: '本地修解析', ticket: local.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [local] }) }),
    undefined,
    '本地任务不触发',
  );
});

// ------------------------------------------ 1.58.0：分工计划 ---

test('1.58.0：大任务（多写作用域）没写分工计划 → 拒绝，并给出决策判据', async () => {
  const big = task({
    id: 't-20',
    title: '重构采集与桥接两层',
    acceptance: [{ id: 'ac-1', text: '单测通过', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['app/batch.js', 'app/bridge.js', 'test/batch.test.js'],
  });
  const decision = await gate({ args: { task: '重构采集与桥接', ticket: big.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [big] }) });
  assert.ok(decision !== undefined, '大任务缺分工计划应被拒绝');
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.reason.includes('分工计划'), decision.reason);
  assert.ok(decision.reason.includes('扇出'), decision.reason);
});

test('1.58.0：写了扇出数量 → 放行；超过上限 → 拒绝；写「自己干」→ 放行', async () => {
  const withPlan = task({
    id: 't-21',
    title: '重构采集与桥接两层（扇出 2 个，各自负责采集/桥接）',
    acceptance: [{ id: 'ac-1', text: '单测通过', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['app/batch.js', 'app/bridge.js'],
  });
  assert.equal(await gate({ args: { task: withPlan.title, ticket: withPlan.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [withPlan] }) }), undefined, '扇出 2 个应放行');

  const tooMany = task({
    id: 't-22',
    title: '重构（扇出 9 个）',
    acceptance: [{ id: 'ac-1', text: '单测通过', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['app/a.js', 'app/b.js'],
  });
  const decision = await gate({ args: { task: tooMany.title, ticket: tooMany.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [tooMany] }) });
  assert.ok(decision !== undefined, '超过上限应被拒绝');
  assert.ok(decision.reason.includes('上限'), decision.reason);

  const selfDo = task({
    id: 't-23',
    title: '清一个配置项（自己干）',
    acceptance: [{ id: 'ac-1', text: '单测通过', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['app/config.js', 'app/defaults.js'],
  });
  assert.equal(await gate({ args: { task: selfDo.title, ticket: selfDo.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [selfDo] }) }), undefined, '写明自己干应放行');

  const small = task({
    id: 't-24',
    title: '改一个默认值',
    acceptance: [{ id: 'ac-1', text: '单测通过', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['app/config.js'],
  });
  assert.equal(await gate({ args: { task: small.title, ticket: small.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [small] }) }), undefined, '小任务不必写分工');
});

// ---------------------------------- 1.87.4：远程判据语义化 + 分工判据容错 ---

test('1.87.4：本机 Git 任务不再被判成远程任务（现场 5 张单 7 次误判）', async () => {
  const cases = [
    task({
      id: 't-40',
      title: 'Git 远程切到 100.66.1.7（origin + annex nas 两处）',
      objective: '只改 `.git/config` 两项：`git remote set-url origin ...`、`git config remote.nas.annex-directory ...`',
      acceptance: [{ id: 'ac-1', text: '`git config --get remote.origin.url` 输出新地址', state: 'pending', evidenceRefs: [] }],
      writeScopes: ['git/config'],
    }),
    task({
      id: 't-41',
      title: '验收报告补录：1.9.24 / 1.9.25 发布',
      objective: '业务分支已推送（ahead 11→0，远端 HEAD `9037b705`），补录报告',
      acceptance: [{ id: 'ac-1', text: '报告里 1.9.24 / 1.9.25 各至少 1 处', state: 'pending', evidenceRefs: [] }],
      writeScopes: ['docs/report.md'],
    }),
    task({
      id: 't-42',
      title: '收纳工作区并推送',
      objective: '`git status` 落盘；与远端 0/0；`git push origin main`',
      acceptance: [{ id: 'ac-1', text: '`git push` 输出 up-to-date', state: 'pending', evidenceRefs: [] }],
      writeScopes: ['a.md'],
    }),
    task({
      // 本机插件开发：任务书里出现插件名 `dsh-ssh`，不能被当成远程任务。
      id: 't-42b',
      title: '升级 dsh-ssh 插件：修连接池重连',
      objective: '改 `lib/pool.js` 的空闲回收时机，补回归用例',
      acceptance: [{ id: 'ac-1', text: '`node --test` 通过', state: 'pending', evidenceRefs: [] }],
      writeScopes: ['lib/pool.js'],
    }),
    task({
      // 复核 P2-2：本机代码任务提到 `ssh_exec` 工具名，但没有"执行/传输"动作 → 不是远程任务。
      id: 't-42c',
      title: '给 ssh_exec 补超时保护',
      objective: '改 `lib/ssh.js`：给 ssh_exec 加 abort 保护，补单测',
      acceptance: [{ id: 'ac-1', text: '`node --test` 通过', state: 'pending', evidenceRefs: [] }],
      writeScopes: ['lib/ssh.js'],
    }),
    task({
      // 复核 P2-2：本机任务声明是合法出路（陈述事实，不是绕词）。
      id: 't-42d',
      title: '修 ssh_exec 命令断链时挂起的问题',
      objective: '本机任务：只改本机代码，不登录任何主机。改 `lib/ssh.js`，补单测',
      acceptance: [{ id: 'ac-1', text: '`node --test` 通过', state: 'pending', evidenceRefs: [] }],
      writeScopes: ['lib/ssh.js'],
    }),
  ];
  for (const target of cases) {
    const decision = await gate({ args: { task: target.title, ticket: target.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [target] }) });
    assert.equal(decision, undefined, `${target.title} 不应被判为远程任务：${JSON.stringify(decision)}`);
  }
});

test('1.87.4：真远程任务仍要求远端判据（强信号 / 弱信号 + 执行动作）', async () => {
  const strong = task({
    id: 't-43',
    title: '在远程 GPU 机器上重训分割模型',
    acceptance: [{ id: 'ac-1', text: '改好了', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['train.py'],
  });
  assert.ok(
    denyReason(await gate({ args: { task: strong.title, ticket: strong.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [strong] }) })).includes('远端'),
    '强信号（远程 GPU 机器）仍要拦',
  );
  const weak = task({
    id: 't-44',
    title: '在远端跑 nvidia-smi 验证显卡',
    acceptance: [{ id: 'ac-1', text: '看到显卡型号', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['verify.md'],
  });
  assert.ok(
    denyReason(await gate({ args: { task: weak.title, ticket: weak.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [weak] }) })).includes('远端'),
    '弱信号 + 执行动作（在远端跑）仍要拦',
  );
  // 复核 P2-3：旧判据能识别、新判据不能漏的三种说法。
  for (const [id, title] of [
    ['t-44b', 'ssh 连接服务器跑训练'],
    ['t-44c', 'ssh 100.66.1.7 上跑 nvidia-smi'],
    ['t-44d', '在远端目录执行清理脚本'],
  ]) {
    const target = task({
      id,
      title,
      acceptance: [{ id: 'ac-1', text: '改好了', state: 'pending', evidenceRefs: [] }],
      writeScopes: ['train.py'],
    });
    assert.ok(
      denyReason(await gate({ args: { task: target.title, ticket: target.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [target] }) })).includes('远端'),
      `${title} 应被判为远程任务`,
    );
  }
  // 复核轮 2：本机声明不能吞掉否定句，也不能盖过主机信号。
  for (const [id, title, objective] of [
    ['t-57', '训练模型', '这不是本机任务，要 ssh 到 100.66.1.7 跑训练，改好了'],
    ['t-58', '在远程 GPU 机器上训练', '本机任务：不登录任何主机（写错了）'],
  ]) {
    const target = task({
      id,
      title,
      objective,
      acceptance: [{ id: 'ac-1', text: '改好了', state: 'pending', evidenceRefs: [] }],
      writeScopes: ['train.py'],
    });
    assert.ok(
      denyReason(await gate({ args: { task: target.title, ticket: target.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [target] }) })).includes('远端'),
      `${title} ${objective} 应仍被判为远程任务`,
    );
  }
  // 复核 P3-2：`git remote -v` 不算远端取证。
  const gitAcceptance = task({
    id: 't-44e',
    title: '远程主机上重训分割模型',
    acceptance: [{ id: 'ac-1', text: '`git remote -v` 输出两行', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['train.py'],
  });
  assert.ok(
    denyReason(await gate({ args: { task: gitAcceptance.title, ticket: gitAcceptance.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [gitAcceptance] }) })).includes('远端'),
    '`git remote -v` 不能冒充远端取证',
  );
});

test('1.87.4：分工计划判据容错——步骤数不算扇出，「不派任何子智能体」算自己干', async () => {
  const allowed = [
    { id: 't-45', objective: '本单拆成 5 小步串行：先备份，再改，再跑，再核，再提交' },
    { id: 't-46', objective: '本单不派任何子智能体，由执行者自己完成' },
    { id: 't-47', objective: '自己干（单点串行，不扇出）' },
    { id: 't-48', objective: '扇出 3 个，各自负责：A / B / C' },
    // 复核 P2-1：`人 / 名` 做量词、`派给 / 分派 / 分成` 做动词也要认。
    { id: 't-52', objective: '扇出 3 人，各自负责 A / B / C' },
    { id: 't-53', objective: '派 2 名小组长，各自负责 A / B' },
    { id: 't-54', objective: '分成 3 个小组长，各自负责 A / B / C' },
    { id: 't-55', objective: '子智能体 × 3，各自负责 A / B / C' },
    // 1.87.4：阶段数不是扇出数——「拆成 6 个阶段」不该按 6 > 上限被拒。
    { id: 't-50', objective: '拆成 6 个阶段：准备、实施、验证、修复、回归、交付' },
    { id: 't-51', objective: '拆成 3 个小组长，各自负责 A / B / C' },
  ];
  for (const entry of allowed) {
    const target = task({
      id: entry.id,
      objective: entry.objective,
      acceptance: [{ id: 'ac-1', text: '单测通过', state: 'pending', evidenceRefs: [] }],
      writeScopes: ['app/a.js', 'app/b.js'],
    });
    const decision = await gate({ args: { task: entry.objective, ticket: target.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [target] }) });
    assert.equal(decision, undefined, `${entry.objective} 应放行：${JSON.stringify(decision)}`);
  }
  const tooMany = task({
    id: 't-49',
    objective: '扇出 9 个',
    acceptance: [{ id: 'ac-1', text: '单测通过', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['app/a.js', 'app/b.js'],
  });
  assert.ok(
    denyReason(await gate({ args: { task: tooMany.objective, ticket: tooMany.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [tooMany] }) })).includes('上限'),
    '真正的超限扇出仍要拦',
  );
  // 复核 P3-1：「拆成 N 个阶段，每个阶段一个小组长」实际是 N 个小组长，不能被当成串行自己干。
  const stagesWithLeads = task({
    id: 't-56',
    objective: '拆成 9 个阶段，每个阶段由一个小组长负责：A-I',
    acceptance: [{ id: 'ac-1', text: '单测通过', state: 'pending', evidenceRefs: [] }],
    writeScopes: ['app/a.js', 'app/b.js'],
  });
  assert.ok(
    denyReason(await gate({ args: { task: stagesWithLeads.objective, ticket: stagesWithLeads.id }, ledger: makeLedger({ mandate: MANDATE, tasks: [stagesWithLeads] }) })).includes('上限'),
    '阶段 + 每阶段一个小组长 = 多个小组长，超限要拒',
  );
});
