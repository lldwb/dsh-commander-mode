/**
 * 3.3.0「派发即认主」（`lib/board-owner-bind.js`）的测试。
 *
 * ## 钉什么
 *
 * 1. 任务书里必须能认出团队任务 id（`[task:task-N]` 优先，其次正文 `task-N`；时间线 `t-N` 不算）；
 * 2. 目标名字从 `subagent.name` / `send_message.agent` 取，能在直属快照里按名字/路径尾段/id 命中；
 * 3. 只有"成功派发 + 未绑定 + 任务可读 + 子级已出现"时才写 owner；已绑定的不覆盖；
 * 4. 任何失败（服务缺失 / 任务读不到 / 子级没出现 / 写入抛错）都不抛，只返回 reason；
 * 5. **接线级**：真的 `apply()`，fire `tools/post-execute`，断言 `agentTeams.updateTask` 被调用；
 *    撤掉 post-execute 里的调用，这条立刻红。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DISPATCH_TOOLS,
  bindTaskOwnerOnDispatch,
  dispatchTargetName,
  extractCreatedTaskId,
  extractTeamTaskId,
  matchChildByName,
  parseToolArguments,
} from '../lib/board-owner-bind.js';
import { COMMANDER_PROTOCOL, DELEGATE_BOARD_CONTEXT_TEXT, renderCommanderSection } from '../lib/protocol.js';
import { apply, DELEGATE_BOARD_CONTEXT_NAME } from '../agent.js';

test('3.3.0 工具名集合：只覆盖三种派发工具', () => {
  assert.deepEqual([...DISPATCH_TOOLS].sort(), ['send_message', 'subagent', 'subagent_fork']);
});

test('3.3.0 参数解析：对象 / JSON 字符串 / 坏 JSON / 空值', () => {
  assert.deepEqual(parseToolArguments('{"a":1}'), { a: 1 });
  assert.deepEqual(parseToolArguments({ a: 1 }), { a: 1 });
  assert.deepEqual(parseToolArguments('not json'), {});
  assert.deepEqual(parseToolArguments(''), {});
  assert.deepEqual(parseToolArguments(undefined), {});
});

test('3.3.0 任务 id：优先显式标记，其次正文；时间线 id 不认', () => {
  assert.equal(extractTeamTaskId('[task:task-146]\n任务书'), 'task-146');
  assert.equal(extractTeamTaskId('任务：task-147，先做'), 'task-147');
  assert.equal(extractTeamTaskId('[task:TASK-9]'), 'task-9');
  assert.equal(extractTeamTaskId('时间线 t-146 与 task-146 不是一回事'), 'task-146');
  assert.equal(extractTeamTaskId('只有 t-146 时间线'), undefined);
  assert.equal(extractTeamTaskId(''), undefined);
  assert.equal(extractTeamTaskId(undefined), undefined);
});

test('3.3.1 新建任务结果：能从 content / message.content / 对象 / 字符串里取 task-N', () => {
  assert.equal(extractCreatedTaskId({ content: [{ type: 'text', text: '{"id":"task-146","revision":1}' }] }), 'task-146');
  assert.equal(extractCreatedTaskId({ message: { content: [{ type: 'text', text: 'task-147 已创建' }] } }), 'task-147');
  assert.equal(extractCreatedTaskId({ id: 'task-148' }), 'task-148');
  assert.equal(extractCreatedTaskId('{"id":"task-149"}'), 'task-149');
  assert.equal(extractCreatedTaskId({ content: [] }), undefined);
  assert.equal(extractCreatedTaskId(undefined), undefined);
});

test('3.3.0 目标名：subagent 用 name，send_message 用 agent', () => {
  assert.equal(dispatchTargetName('subagent', { name: 'lead-a' }), 'lead-a');
  assert.equal(dispatchTargetName('subagent_fork', { name: ' lead-b ' }), 'lead-b');
  assert.equal(dispatchTargetName('send_message', { agent: 'lead-c' }), 'lead-c');
  assert.equal(dispatchTargetName('send_message', { name: 'wrong' }), '');
  assert.equal(dispatchTargetName('subagent', {}), '');
});

test('3.3.0 名字匹配：完整名 / 路径尾段 / session id；不匹配返回 undefined', () => {
  const rows = [
    { id: 'c1', name: 'lead-a' },
    { id: 'c2', name: 'lead-b/worker' },
    { id: 'c3', name: 'other' },
  ];
  assert.deepEqual(matchChildByName(rows, 'lead-a'), { id: 'c1', name: 'lead-a' });
  assert.deepEqual(matchChildByName(rows, 'worker'), { id: 'c2', name: 'lead-b/worker' });
  assert.deepEqual(matchChildByName(rows, 'c3'), { id: 'c3', name: 'other' });
  assert.equal(matchChildByName(rows, 'missing'), undefined);
  assert.equal(matchChildByName([], 'lead-a'), undefined);
});

/** 假 agentTeams。 */
function fakeTeams({ ownerId, revision = 3, getThrows = false, updateThrows = false } = {}) {
  const calls = [];
  return {
    calls,
    getTask: () => {
      if (getThrows) throw new Error('boom');
      return { id: 'task-146', revision, ownerId };
    },
    updateTask: async (agent, request) => {
      calls.push({ agent, request });
      if (updateThrows) throw new Error('write failed');
      return { ...request };
    },
  };
}

const AGENT = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead' } } };

test('3.3.0 编排：成功派发 + owner 为空 → 写 reassign（owner=子会话 id）', async () => {
  const teams = fakeTeams();
  const result = await bindTaskOwnerOnDispatch({
    agent: AGENT,
    tool: 'send_message',
    args: JSON.stringify({ agent: 'lead-a', message: '[task:task-146] 干活' }),
    result: {},
    agentTeams: teams,
    readRows: async () => [{ id: 'c1', name: 'lead-a' }],
    attempts: 1,
  });
  assert.equal(result.bound, true);
  assert.equal(result.taskId, 'task-146');
  assert.equal(result.owner, 'c1');
  assert.equal(teams.calls.length, 1);
  assert.deepEqual(teams.calls[0].request, {
    taskId: 'task-146',
    expectedRevision: 3,
    action: 'reassign',
    owner: 'c1',
  });
});

test('3.3.0 编排：已绑定 owner 不覆盖；没有任务 id / 目标为空不写', async () => {
  const owned = fakeTeams({ ownerId: 'c9' });
  const r1 = await bindTaskOwnerOnDispatch({
    agent: AGENT, tool: 'subagent', args: { name: 'lead-a', prompt: '[task:task-146]' },
    agentTeams: owned, readRows: async () => [{ id: 'c1', name: 'lead-a' }], attempts: 1,
  });
  assert.equal(r1.reason, 'already-owned');
  assert.equal(owned.calls.length, 0);

  const teams = fakeTeams();
  const r2 = await bindTaskOwnerOnDispatch({
    agent: AGENT, tool: 'send_message', args: { agent: 'lead-a', message: '没有任务 id' },
    agentTeams: teams, readRows: async () => [{ id: 'c1', name: 'lead-a' }], attempts: 1,
  });
  assert.equal(r2.reason, 'no-task-id');
  assert.equal(teams.calls.length, 0);

  const r3 = await bindTaskOwnerOnDispatch({
    agent: AGENT, tool: 'subagent', args: { prompt: '[task:task-146]' },
    agentTeams: teams, readRows: async () => [], attempts: 1,
  });
  assert.equal(r3.reason, 'no-target');
});

test('3.3.1 编排：任务书没写 id 时，唯一 fallback 候选可兜底；非法候选忽略', async () => {
  const teams = fakeTeams();
  const bound = await bindTaskOwnerOnDispatch({
    agent: AGENT,
    tool: 'send_message',
    args: { agent: 'lead-a', message: '干活（忘了写任务 id）' },
    agentTeams: teams,
    readRows: async () => [{ id: 'c1', name: 'lead-a' }],
    fallbackTaskId: 'task-146',
    attempts: 1,
  });
  assert.equal(bound.bound, true);
  assert.equal(teams.calls.length, 1);
  assert.equal(teams.calls[0].request.taskId, 'task-146');

  const ignored = await bindTaskOwnerOnDispatch({
    agent: AGENT,
    tool: 'send_message',
    args: { agent: 'lead-a', message: '没有 id' },
    agentTeams: teams,
    readRows: async () => [{ id: 'c1', name: 'lead-a' }],
    fallbackTaskId: 'not-a-task',
    attempts: 1,
  });
  assert.equal(ignored.reason, 'no-task-id');
});

test('3.3.0 编排：子级没出现 / 写失败 / 服务缺失 / 工具失败都不抛', async () => {
  const teams = fakeTeams();
  const notFound = await bindTaskOwnerOnDispatch({
    agent: AGENT, tool: 'send_message', args: { agent: 'lead-a', message: '[task:task-146]' },
    agentTeams: teams, readRows: async () => [], attempts: 1,
  });
  assert.equal(notFound.reason, 'child-not-found');
  assert.equal(teams.calls.length, 0);

  const failing = fakeTeams({ updateThrows: true });
  const failed = await bindTaskOwnerOnDispatch({
    agent: AGENT, tool: 'send_message', args: { agent: 'lead-a', message: '[task:task-146]' },
    agentTeams: failing, readRows: async () => [{ id: 'c1', name: 'lead-a' }], attempts: 1,
  });
  assert.equal(failed.reason, 'update-failed');

  const noService = await bindTaskOwnerOnDispatch({
    agent: AGENT, tool: 'send_message', args: { agent: 'lead-a', message: '[task:task-146]' },
    agentTeams: undefined, readRows: async () => [], attempts: 1,
  });
  assert.equal(noService.reason, 'service-unavailable');

  const failedDispatch = await bindTaskOwnerOnDispatch({
    agent: AGENT, tool: 'send_message', args: { agent: 'lead-a', message: '[task:task-146]' },
    result: { isError: true }, agentTeams: teams, readRows: async () => [], attempts: 1,
  });
  assert.equal(failedDispatch.reason, 'dispatch-failed');
});

/** 最小 ctx（与 restart-recovery-wiring 同款，补 agentTeams / 直属行）。 */
function makeCtx({ childRows = [{ kind: 'child', depth: 1, id: 'c1', path: 'lead-a', activity: 'running' }] } = {}) {
  const record = { listeners: [], contexts: [], updates: [] };
  const teams = {
    getTask: () => ({ id: 'task-146', revision: 3 }),
    updateTask: async (agent, request) => { record.updates.push({ agent, request }); return request; },
  };
  const services = {
    agentTeams: teams,
    subagents: { listDescendants: async () => childRows },
    agents: { get: (id) => (id === 'session-lead' ? LEAD : undefined), list: () => [LEAD] },
    sessionQuery: {
      observeSession: async () => ({
        projections: {
          values: {
            subagentCatalog: childRows.map((row) => ({
              sessionId: row.id,
              name: row.path ?? row.id,
              status: row.activity === 'running' ? 'running' : 'inactive',
            })),
          },
        },
        [Symbol.dispose]: () => {},
      }),
    },
  };
  const ctx = {
    logger: { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} },
    get: (name) => (name === 'commanderSettings'
      ? { options: () => ({ maxTeammates: 16, autoResumeOnRestart: false, runtimeContextBudget: 1500 }) }
      : services[name]),
    on: (event, listener) => { record.listeners.push({ event, listener }); return () => {}; },
    effect: (cb) => { const d = cb(); return typeof d === 'function' ? d : () => {}; },
    inject: (_deps, cb) => { cb(ctx); return () => {}; },
    systemPrompt: {
      section: () => () => {},
      context: (definition) => { record.contexts.push(definition); return () => {}; },
    },
    tools: { register: () => () => {}, include: () => () => {}, get: () => undefined, getAll: () => [], restrict: () => {} },
    skills: { register: () => () => {} },
    agentPresets: { register: async () => async () => {} },
  };
  return { ctx, record };
}

const LEAD = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead' } } };

/** 等异步认主落地。 */
async function settle() {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
}

test('3.3.0 接线：post-execute 成功后真的调用 updateTask（owner=目标子会话）', async () => {
  const { ctx, record } = makeCtx();
  apply(ctx);
  const listener = record.listeners.find((entry) => entry.event === 'tools/post-execute');
  assert.ok(listener, '必须注册 tools/post-execute');
  listener.listener(
    { agent: LEAD, name: 'send_message', arguments: JSON.stringify({ agent: 'lead-a', message: '[task:task-146] 干活' }) },
    {},
    () => {},
  );
  await settle();
  assert.equal(record.updates.length, 1, '派发成功后应写一次 owner');
  assert.deepEqual(record.updates[0].request, {
    taskId: 'task-146', expectedRevision: 3, action: 'reassign', owner: 'c1',
  });
});

test('3.3.0 接线：没有 task id / 工具失败 / 被委派 agent 都不写', async () => {
  const { ctx, record } = makeCtx();
  apply(ctx);
  const listener = record.listeners.find((entry) => entry.event === 'tools/post-execute').listener;
  listener({ agent: LEAD, name: 'send_message', arguments: JSON.stringify({ agent: 'lead-a', message: '无 id' }) }, {}, () => {});
  listener({ agent: LEAD, name: 'send_message', arguments: JSON.stringify({ agent: 'lead-a', message: '[task:task-146]' }) }, { isError: true }, () => {});
  await settle();
  assert.equal(record.updates.length, 0);
});

test('3.3.1 接线：先建任务、再派发但忘了写 id → 用唯一候选兜底认主；两个候选不猜', async () => {
  const { ctx, record } = makeCtx();
  apply(ctx);
  const listener = record.listeners.find((entry) => entry.event === 'tools/post-execute').listener;
  const create = (id) => ({ content: [{ type: 'text', text: `{"id":"${id}","revision":1}` }] });
  // 只有一个新建任务 → 兜底
  listener({ agent: LEAD, name: 'team_task_create', arguments: '{}' }, create('task-146'), () => {});
  listener({ agent: LEAD, name: 'send_message', arguments: JSON.stringify({ agent: 'lead-a', message: '忘了写 id' }) }, {}, () => {});
  await settle();
  assert.equal(record.updates.length, 1);
  assert.equal(record.updates[0].request.taskId, 'task-146');

  // 两个新建任务 → 不猜（新会话/新 ctx 避免上一次的候选）
  const second = makeCtx();
  apply(second.ctx);
  const listener2 = second.record.listeners.find((entry) => entry.event === 'tools/post-execute').listener;
  listener2({ agent: LEAD, name: 'team_task_create', arguments: '{}' }, create('task-201'), () => {});
  listener2({ agent: LEAD, name: 'team_task_create', arguments: '{}' }, create('task-202'), () => {});
  listener2({ agent: LEAD, name: 'send_message', arguments: JSON.stringify({ agent: 'lead-a', message: '忘了写 id' }) }, {}, () => {});
  await settle();
  assert.equal(second.record.updates.length, 0, '两个候选时必须不绑（避免认错任务）');
});

test('3.3.1 文案门禁：模型可见协议不再推荐被禁工具，且写明 [task:task-N] / 派发即认主', () => {
  const section = renderCommanderSection({});
  for (const text of [section, COMMANDER_PROTOCOL, DELEGATE_BOARD_CONTEXT_TEXT]) {
    assert.equal(text.includes('session_resume_subagents'), false, '不能推荐被 pre-execute 拒绝的恢复工具');
    assert.equal(text.includes('action:"reassign"'), false, '不能推荐被门禁拒绝的 reassign');
  }
  assert.ok(section.includes('[task:task-N]'), 'section 要教任务书带团队任务 id');
  assert.ok(section.includes('派发即认主'), 'section 要说明 owner 自动绑定');
  assert.ok(DELEGATE_BOARD_CONTEXT_TEXT.includes('claim') && DELEGATE_BOARD_CONTEXT_TEXT.includes('complete'));
});

test('3.3.0 接线：被委派 agent 每轮看到任务板 claim/complete 指令（指挥者不注入）', async () => {
  const { ctx, record } = makeCtx();
  apply(ctx);
  const entry = record.contexts.find((item) => item.name === DELEGATE_BOARD_CONTEXT_NAME);
  assert.ok(entry, '必须注册被委派 agent 的任务板上下文');
  const teammate = {
    id: 'session-child',
    session: { id: 'session-child', header: { id: 'session-child', parentSession: 'session-lead', origin: 'subagent', delegationDepth: 1 } },
    ctx: { tools: { getAll: () => [{ name: 'team_task_update' }, { name: 'team_task_get' }] } },
  };
  const text = entry.text({ agent: teammate });
  assert.ok(text.includes('[task:task-N]'), '要教它认任务 id');
  assert.ok(text.includes('claim') && text.includes('complete'), '要教它 claim / complete');
  assert.equal(entry.text({ agent: LEAD }), '', '指挥者不注入（它不能写）');
  // 看不到 team_task_update 时不教它调不存在的工具
  const noBoard = { ...teammate, ctx: { tools: { getAll: () => [{ name: 'read' }] } } };
  assert.equal(entry.text({ agent: noBoard }), '');
});
