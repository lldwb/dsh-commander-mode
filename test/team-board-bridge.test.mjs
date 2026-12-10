/**
 * 任务 → 共享任务板投影器（`lib/team-board-bridge.js`）的测试。
 *
 * 投影是**尽力而为**的一层：它坏掉不能影响工具调用、门禁与派发。所以测试的重点是
 * "在什么情况下它是 no-op"、"板上状态怎么映射七态"、"写作用域为什么必须清洗"。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_TASK_DESCRIPTION,
  PROJECTION_PREFIX,
  channelOf,
  createTeamBoardBridge,
  isProjectedTask,
  mergeDescription,
  projectContent,
  projectedTicketId,
  sanitizeWriteScopes,
  teamErrorCode,
} from '../lib/team-board-bridge.js';
import { createTaskRecord } from '../lib/task-register.js';

/** 固定时间。 */
const T0 = 1_700_000_000_000;

/** 建一条任务记录。 */
function task(overrides = {}) {
  return {
    ...createTaskRecord({
      id: 't-1',
      sessionId: 's-1',
      title: '实现登录',
      objective: '把登录做完',
      acceptance: ['能登录', '失败有提示'],
      scope: ['lib/auth.js', 'E:\\repo\\src'],
      at: T0,
    }),
    ...overrides,
  };
}

/**
 * 一个假的 `agentTeams` 服务（内存任务表 + CAS revision）。
 *
 * @param {object[]} [initial] - 初始任务。
 * @returns {object} 服务替身（附 `calls` 记录）。
 */
function fakeTeamService(initial = []) {
  const rows = initial.map((row) => ({ revision: 1, status: 'pending', description: '', subject: '', writeScopes: [], ...row }));
  let nextId = 100;
  const calls = { created: [], updated: [], deleted: [] };
  const byId = (taskId) => rows.find((row) => row.id === taskId);
  return {
    calls,
    rows,
    isEnabled: () => true,
    listTasks: () => rows.filter((row) => row.status !== 'deleted').map((row) => ({ ...row })),
    getTask: (_agent, taskId) => {
      const row = byId(taskId);
      if (row === undefined || row.status === 'deleted') {
        const error = new Error(`no task ${taskId}`);
        error.code = 'TEAM_TASK_NOT_FOUND';
        throw error;
      }
      return { ...row };
    },
    createTask: async (_agent, input) => {
      calls.created.push(input);
      const row = { id: `task-${nextId}`, revision: 1, status: 'pending', ...input };
      nextId += 1;
      rows.push(row);
      return { ...row };
    },
    updateTask: async (_agent, request) => {
      calls.updated.push(request);
      const row = byId(request.taskId);
      if (row === undefined) {
        const error = new Error('missing');
        error.code = 'TEAM_TASK_NOT_FOUND';
        throw error;
      }
      if (request.expectedRevision !== row.revision) {
        const error = new Error('stale');
        error.code = 'TEAM_TASK_STALE_REVISION';
        throw error;
      }
      if (request.action === 'delete') {
        row.status = 'deleted';
        calls.deleted.push(request.taskId);
      } else if (request.action === 'claim') row.status = 'in_progress';
      else if (request.action === 'complete') row.status = 'completed';
      else if (request.action === 'reopen') row.status = 'in_progress';
      else if (request.action === 'edit') {
        if (typeof request.subject === 'string') row.subject = request.subject;
        if (typeof request.description === 'string') row.description = request.description;
        if (Array.isArray(request.writeScopes)) row.writeScopes = request.writeScopes;
      } else if (request.action === 'reassign') row.ownerName = request.owner;
      row.revision += 1;
      return { ...row };
    },
  };
}

/** 建桥（可注入服务）。 */
function bridgeOf(service) {
  return createTeamBoardBridge({ getService: (name) => (name === 'agentTeams' ? service : undefined) });
}

// ------------------------------------------------------------ 纯函数 ---

test('teamErrorCode：直接 code / cause.code / 无 code', () => {
  assert.equal(teamErrorCode({ code: 'X' }), 'X');
  assert.equal(teamErrorCode({ cause: { code: 'Y' } }), 'Y');
  assert.equal(teamErrorCode(new Error('plain')), '');
  assert.equal(teamErrorCode(null), '');
});

test('isProjectedTask / projectedTicketId：只认第一行标记', () => {
  const projected = { description: `${PROJECTION_PREFIX}t-7]\n[commander:channel=team]\n...` };
  assert.equal(isProjectedTask(projected), true);
  assert.equal(projectedTicketId(projected), 't-7');
  assert.equal(isProjectedTask({ description: '正文里提到 [commander:ticket=t-8]' }), false, '标记必须在第一行');
  assert.equal(projectedTicketId({ description: '无标记' }), null);
  assert.equal(isProjectedTask(null), false);
});

test('channelOf：读 assignment.channel；未知/缺失 → none', () => {
  assert.equal(channelOf(task({ assignment: { channel: 'team' } })), 'team');
  assert.equal(channelOf(task({ assignment: { channel: 'one-shot' } })), 'one-shot');
  assert.equal(channelOf(task({ assignment: { channel: 'worker' } })), 'worker', '历史数据仍可渲染');
  assert.equal(channelOf(task({ assignment: { channel: 'bogus' } })), 'none');
  assert.equal(channelOf(task()), 'none');
});

test('sanitizeWriteScopes：丢弃绝对路径 / 盘符 / ..，保留合法相对路径并去重', () => {
  const cleaned = sanitizeWriteScopes([
    'lib/',
    './test',
    'E:\\repo\\src',
    '/abs/path',
    'C:/x',
    'a/../b',
    'lib',
    '',
    null,
  ]);
  assert.deepEqual(cleaned, ['lib', 'test'], '绝对路径一律丢弃（否则 createTask 抛 TEAM_INVALID_WRITE_SCOPE）');
  assert.deepEqual(sanitizeWriteScopes(['a', 'b', 'c'], 2), ['a', 'b'], '支持上限');
  assert.deepEqual(sanitizeWriteScopes(null), []);
});

test('projectContent：前三行标记 + 标题/背景/验收/下一步/依赖/执行者', () => {
  const record = task({
    deps: ['t-2'],
    nextAction: '写接口',
    assignment: { channel: 'team', toolName: 'subagent', ref: 'lead-a' },
    owner: { sessionId: null, name: 'lead-a', alive: true },
  });
  const content = projectContent(record);
  const lines = content.description.split('\n');
  assert.equal(lines[0], `${PROJECTION_PREFIX}t-1]`);
  assert.equal(lines[1], '[commander:channel=team]');
  assert.equal(lines[2], '[commander:status=queued]');
  assert.equal(content.subject, '实现登录');
  assert.deepEqual(content.writeScopes, ['lib/auth.js'], '绝对路径被清洗掉');
  assert.ok(content.description.includes('把登录做完'));
  assert.ok(content.description.includes('## 验收判据'));
  assert.ok(content.description.includes('- 能登录'));
  assert.ok(content.description.includes('## 下一步'));
  assert.ok(content.description.includes('- t-2'));
  assert.ok(content.description.includes('lead-a'));
  assert.ok(content.description.length <= MAX_TASK_DESCRIPTION);
});

test('mergeDescription：空 / 非投影 / 收养 / 我们生成的，四种口径', () => {
  const content = projectContent(task());
  assert.equal(mergeDescription('', content, 't-1'), content.description);

  const foreign = mergeDescription('模型自己写的正文', content, 't-1');
  assert.ok(foreign.startsWith(`${PROJECTION_PREFIX}t-1]`));
  assert.ok(foreign.includes('模型自己写的正文'), '非投影描述保留正文');

  const adopted = mergeDescription(`${PROJECTION_PREFIX}t-1]\n[commander:channel=team]\n\n旧正文`, content, 't-1');
  assert.ok(adopted.includes('旧正文'), '收养来的描述保留正文');
  assert.ok(adopted.includes('[commander:status=queued]'), '但会刷新三行标记');

  const full = mergeDescription(`${PROJECTION_PREFIX}t-1]\n\n## 验收判据\n- 旧`, content, 't-1');
  assert.equal(full, content.description, '我们生成的描述全量刷新');
});

// ------------------------------------------------------------ 桥 ---

test('桥：没有 agentTeams 服务 / Team 未开启时全部 no-op（不抛错）', async () => {
  const none = createTeamBoardBridge({ getService: () => undefined });
  assert.equal(none.available({}), undefined);
  assert.equal(none.readTask({}, 'task-1'), undefined);
  assert.equal(await none.createProjection({}, task()), undefined);
  assert.equal(await none.syncProjection({}, task()), undefined);
  assert.equal(await none.bindOwner({}, task(), 'lead-a'), undefined);

  const disabled = fakeTeamService();
  disabled.isEnabled = () => false;
  assert.equal(bridgeOf(disabled).available({}), undefined);

  const broken = createTeamBoardBridge({ getService: () => { throw new Error('boom'); } });
  assert.equal(broken.available({}), undefined);
});

test('桥：createProjection 新建任务（标题/描述/清洗后的写作用域）', async () => {
  const service = fakeTeamService();
  const bridge = bridgeOf(service);
  const record = task();
  const projected = await bridge.createProjection({}, record);
  assert.equal(projected.taskId, 'task-100');
  assert.equal(service.calls.created.length, 1);
  assert.equal(service.calls.created[0].subject, '实现登录');
  assert.deepEqual(service.calls.created[0].writeScopes, ['lib/auth.js']);
  assert.ok(service.calls.created[0].description.startsWith(PROJECTION_PREFIX));
});

test('桥：已存在的同标记任务 → 收养而不是再建一份（不重复建任务）', async () => {
  const service = fakeTeamService([
    { id: 'task-9', status: 'in_progress', description: `${PROJECTION_PREFIX}t-1]\n旧描述`, subject: '旧标题' },
  ]);
  const bridge = bridgeOf(service);
  const projected = await bridge.createProjection({}, task());
  assert.equal(projected.taskId, 'task-9');
  assert.equal(service.calls.created.length, 0, '不许重复建');
});

test('桥：syncProjection 把 done 推成 completed（pending → claim → complete）', async () => {
  const service = fakeTeamService([{ id: 'task-9', status: 'pending', description: `${PROJECTION_PREFIX}t-1]` }]);
  const bridge = bridgeOf(service);
  const record = task({ state: 'done', sources: { boardTaskId: 'task-9', boardRevision: 1, goalRev: 0 } });
  const projected = await bridge.syncProjection({}, record);
  assert.equal(projected.task.status, 'completed');
  assert.deepEqual(service.calls.updated.map((request) => request.action).slice(0, 2), ['claim', 'complete']);
});

test('桥：cancelled → 删除任务；非终态但板已 completed → 重开', async () => {
  const service = fakeTeamService([
    { id: 'task-1', status: 'in_progress', description: `${PROJECTION_PREFIX}t-1]` },
    { id: 'task-2', status: 'completed', description: `${PROJECTION_PREFIX}t-2]` },
  ]);
  const bridge = bridgeOf(service);
  const cancelled = task({ id: 't-1', state: 'cancelled', sources: { boardTaskId: 'task-1', boardRevision: 1, goalRev: 0 } });
  const deleted = await bridge.syncProjection({}, cancelled);
  assert.equal(deleted.task.status, 'deleted');
  assert.deepEqual(service.calls.deleted, ['task-1']);

  const working = task({ id: 't-2', state: 'working', sources: { boardTaskId: 'task-2', boardRevision: 1, goalRev: 0 } });
  const reopened = await bridge.syncProjection({}, working);
  assert.equal(reopened.task.status, 'in_progress', '板在说谎就重开');
});

test('桥：working 任务在 pending 板上会被认领（板上显示有人在做）', async () => {
  const service = fakeTeamService([{ id: 'task-1', status: 'pending', description: `${PROJECTION_PREFIX}t-1]` }]);
  const bridge = bridgeOf(service);
  const record = task({ state: 'working', sources: { boardTaskId: 'task-1', boardRevision: 1, goalRev: 0 } });
  const projected = await bridge.syncProjection({}, record);
  assert.equal(projected.task.status, 'in_progress');
  // claim 之后描述里的 `[commander:status=...]` 也要刷新（板上的真实状态不能过期）。
  assert.deepEqual(service.calls.updated.map((request) => request.action), ['claim', 'edit']);
  assert.ok(projected.task.description.includes('[commander:status=working]'));
});

test('桥：描述/标题/写作用域只在变化时写（避免日志膨胀）', async () => {
  const record = task({ state: 'working' });
  const content = projectContent(record);
  const service = fakeTeamService([{
    id: 'task-1',
    status: 'in_progress',
    description: content.description,
    subject: content.subject,
    writeScopes: content.writeScopes,
  }]);
  const bridge = bridgeOf(service);
  const mapped = { ...record, sources: { boardTaskId: 'task-1', boardRevision: 1, goalRev: 0 } };
  await bridge.syncProjection({}, mapped);
  assert.equal(service.calls.updated.length, 0, '没变化就不写');

  const changed = { ...mapped, title: '新标题' };
  await bridge.syncProjection({}, changed);
  assert.equal(service.calls.updated.length, 1);
  assert.equal(service.calls.updated[0].action, 'edit');
  assert.equal(service.calls.updated[0].subject, '新标题');
});

test('桥：映射的任务被删除时，未结束任务会重建；已结束任务不复活', async () => {
  const service = fakeTeamService([{ id: 'task-1', status: 'deleted', description: `${PROJECTION_PREFIX}t-1]` }]);
  const bridge = bridgeOf(service);
  const working = task({ state: 'working', sources: { boardTaskId: 'task-1', boardRevision: 1, goalRev: 0 } });
  const rebuilt = await bridge.syncProjection({}, working);
  assert.equal(rebuilt.taskId, 'task-100', '未结束 → 重建投影');

  service.rows.length = 0;
  const done = task({ id: 't-2', state: 'done', sources: { boardTaskId: 'task-99', boardRevision: 1, goalRev: 0 } });
  assert.equal(await bridge.syncProjection({}, done), undefined, '已结束任务不复活');
});

test('桥：CAS 冲突（stale revision）重读重试一次', async () => {
  const service = fakeTeamService([{ id: 'task-1', status: 'pending', description: `${PROJECTION_PREFIX}t-1]` }]);
  const original = service.updateTask.bind(service);
  let staleOnce = false;
  service.updateTask = async (agent, request) => {
    if (!staleOnce) {
      staleOnce = true;
      // 模拟第一次 CAS 失败：把板上 revision 推高。
      service.rows[0].revision += 1;
    }
    return original(agent, request);
  };
  const bridge = bridgeOf(service);
  const record = task({ state: 'working', sources: { boardTaskId: 'task-1', boardRevision: 1, goalRev: 0 } });
  const projected = await bridge.syncProjection({}, record);
  assert.equal(projected.task.status, 'in_progress', '重试后成功');
});

test('桥：bindOwner 把任务重新指派给小组长；已完成/无映射时跳过', async () => {
  const service = fakeTeamService([{ id: 'task-1', status: 'in_progress', description: `${PROJECTION_PREFIX}t-1]`, ownerName: 'old' }]);
  const bridge = bridgeOf(service);
  const record = task({ sources: { boardTaskId: 'task-1', boardRevision: 1, goalRev: 0 } });
  const bound = await bridge.bindOwner({}, record, 'lead-a');
  assert.equal(bound.ownerName, 'lead-a');
  assert.equal(await bridge.bindOwner({}, record, '  '), undefined);
  assert.equal(await bridge.bindOwner({}, task(), 'lead-a'), undefined);

  const completedService = fakeTeamService([{ id: 'task-1', status: 'completed', description: `${PROJECTION_PREFIX}t-1]` }]);
  assert.equal(await bridgeOf(completedService).bindOwner({}, record, 'lead-b'), undefined);
});

test('桥：服务抛错时 createProjection / syncProjection 返回 undefined（绝不向调用方抛）', async () => {
  const service = fakeTeamService();
  service.createTask = async () => { throw Object.assign(new Error('invalid scope'), { code: 'TEAM_INVALID_WRITE_SCOPE' }); };
  const bridge = bridgeOf(service);
  const warnings = [];
  const noisy = createTeamBoardBridge({
    getService: () => service,
    logger: { warn: (...args) => warnings.push(args.map(String).join(' ')), debug: () => {} },
  });
  assert.equal(await noisy.createProjection({}, task()), undefined);
  assert.equal(await bridge.createProjection({}, task()), undefined);
  assert.ok(warnings.some((line) => line.includes('TEAM_INVALID_WRITE_SCOPE')), '失败原因必须进日志');
});
