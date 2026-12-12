/**
 * 接线层的单测（阶段 3）：`lib/workflow-service.js` + `workflow-host.js` 的判定与门控。
 *
 * 这一层的缺陷形状和引擎不同——引擎错在"算错状态"，接线层错在**串台**：
 *
 * - 两个工作区共用一个引擎 → A 工作区的节点跑到 B 的看板上；
 * - 事件不按 sessionId 路由 → 别人的回合结束推进了我的运行；
 * - 交票不校验"是不是这个节点的会话" → 任何会话都能把别人的节点标成 completed；
 * - 派发通道失败不回滚 → 侧边栏留下一个空会话。
 *
 * 所以这里的用例全部围绕"边界"，而不是"功能是否可用"。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { NODE_STATE } from '../lib/workflow-contract.js';
import {
  createSessionDispatcher,
  createWorkflowService,
  nodeBelongsToSession,
  workspaceOfAgent,
} from '../lib/workflow-service.js';
import { createNodeReportTool, isCommanderAgent } from '../workflow-host.js';

/** 内存 store 替身（与 lib/workflow-store.js 同接口的最小集）。 */
function makeStore() {
  const runs = new Map();
  const reports = new Map();
  return {
    runs,
    reports,
    loadRun: (workspace) => ({ run: runs.get(workspace) ?? null, warnings: [], corrupt: false, foreignSchema: false }),
    saveRun: (workspace, run) => { runs.set(workspace, run); },
    readReport: (workspace, id) => reports.get(`${workspace}::${id}`) ?? null,
    writeReport: (workspace, id, report) => { reports.set(`${workspace}::${id}`, report); return report; },
    clearReport: (workspace, id) => reports.delete(`${workspace}::${id}`),
    writeBrief: () => '',
    readBrief: () => null,
    archiveRun: () => '',
    listArchivedRuns: () => [],
  };
}

/** 造 agent（只有会话头 + id）。 */
function makeAgent(cwd, preset = 'commander', sessionId = 'session-root') {
  return {
    session: {
      id: sessionId,
      header: { cwd, agentPreset: preset },
    },
  };
}

/** 最小节点输入。 */
function input(id, patch = {}) {
  return {
    id,
    title: `节点 ${id}`,
    acceptance: [`${id} 完成`],
    scope: [`${id}/`],
    deps: [],
    ...patch,
  };
}

// ------------------------------------------------------------ 服务：工作区隔离 ---

test('服务：两个工作区各有自己的引擎，节点不串台', async () => {
  const store = makeStore();
  const started = [];
  const service = createWorkflowService({
    store,
    startSession: async ({ workspace, nodeId }) => {
      started.push({ workspace, nodeId });
      return { sessionId: `s-${nodeId}` };
    },
    clock: () => 1000,
  });

  const a = service.engineForAgent(makeAgent('E:\\ws-a'));
  const b = service.engineForAgent(makeAgent('E:\\ws-b'));
  assert.notEqual(a, b, '不同工作区必须是不同引擎');
  assert.equal(service.engineForAgent(makeAgent('E:\\ws-a')), a, '同工作区复用同一个引擎');

  await a.plan([input('n-1')], { parallel: 1 });
  await a.start();
  await b.plan([input('m-1')], { parallel: 1 });

  assert.equal(store.runs.get('E:\\ws-a').nodes[0].state, NODE_STATE.RUNNING);
  assert.equal(store.runs.get('E:\\ws-b').nodes[0].state, NODE_STATE.TODO, 'B 不能被 A 的派发带着跑');
  assert.deepEqual(started, [{ workspace: 'E:\\ws-a', nodeId: 'n-1' }]);
});

test('服务：Windows 路径大小写 / 尾斜杠差异视为同一工作区', async () => {
  const service = createWorkflowService({ store: makeStore(), startSession: async () => ({ sessionId: 's' }), clock: () => 1 });
  const a = service.engineForAgent(makeAgent('E:\\WS-A\\'));
  const b = service.engineForAgent(makeAgent('e:\\ws-a'));
  assert.equal(a, b);
});

// ------------------------------------------------------------ 服务：事件路由 ---

test('服务：派发后 sessionId 被登记，事件只送给对应引擎', async () => {
  const store = makeStore();
  const service = createWorkflowService({
    store,
    startSession: async ({ nodeId }) => ({ sessionId: `s-${nodeId}` }),
    clock: () => 1000,
  });
  const engine = service.engineForAgent(makeAgent('E:\\ws-a'));
  await engine.plan([input('n-1'), input('n-2')], { parallel: 2 });
  await engine.start();

  assert.equal(service.isNodeSession('s-n-1'), true);
  assert.equal(service.isNodeSession('session-somebody-else'), false);

  // n-1 交票完成 → 只有 n-1 被结算。
  store.writeReport('E:\\ws-a', 'n-1', { status: 'completed', summary: 'ok', outputs: {}, at: 2000 });
  const result = await service.handleSessionEvent('s-n-1', { type: 'turn/end' });
  assert.equal(result.node.state, NODE_STATE.DONE);
  assert.equal(store.runs.get('E:\\ws-a').nodes[1].state, NODE_STATE.RUNNING, 'n-2 不能被误结算');
});

test('服务：别人的会话事件一律忽略（返回 null 且不改盘）', async () => {
  const store = makeStore();
  const service = createWorkflowService({ store, startSession: async () => ({ sessionId: 's' }), clock: () => 1 });
  const engine = service.engineForAgent(makeAgent('E:\\ws-a'));
  await engine.plan([input('n-1')], { parallel: 1 });
  const before = JSON.stringify(store.runs.get('E:\\ws-a'));
  assert.equal(await service.handleSessionEvent('session-unknown', { type: 'turn/end' }), null);
  assert.equal(JSON.stringify(store.runs.get('E:\\ws-a')), before);
});

test('服务：会话 dispose 后从索引摘掉（迟到事件不再推动状态）', async () => {
  const store = makeStore();
  const service = createWorkflowService({ store, startSession: async () => ({ sessionId: 's-n-1' }), clock: () => 1 });
  const engine = service.engineForAgent(makeAgent('E:\\ws-a'));
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();

  await service.handleSessionEvent('s-n-1', { type: 'session/disposed' });
  assert.equal(service.isNodeSession('s-n-1'), false);
  assert.equal(store.runs.get('E:\\ws-a').nodes[0].state, NODE_STATE.NEEDS_ATTENTION, 'dispose 也算"没有交票"');
});

test('服务：工作区读不到时给出可执行错误，而不是猜一个目录', () => {
  const service = createWorkflowService({ store: makeStore(), startSession: async () => ({ sessionId: 's' }), clock: () => 1 });
  assert.throws(() => service.engineForAgent({ session: { header: {} } }), /还没有工作目录/u);
});

test('workspaceOfAgent：优先读 header.cwd，其次 workingDirectory / session.cwd', () => {
  assert.equal(workspaceOfAgent({ session: { header: { cwd: 'E:\\a' } } }), 'E:\\a');
  assert.equal(workspaceOfAgent({ session: { header: { workingDirectory: 'E:\\b' } } }), 'E:\\b');
  assert.equal(workspaceOfAgent({ session: { cwd: 'E:\\c', header: {} } }), 'E:\\c');
  assert.equal(workspaceOfAgent({}), '');
});

// ------------------------------------------------------------ 派发通道 ---

test('派发通道：先 create 再 prompt，任务书原样送进会话', async () => {
  const calls = [];
  const startSession = createSessionDispatcher({
    sessionController: {
      create: async (request) => { calls.push(['create', request]); return { sessionId: 'session-new' }; },
      prompt: async (request) => { calls.push(['prompt', request]); return { accepted: true }; },
      cancel: () => { calls.push(['cancel']); },
    },
  });
  const result = await startSession({ workspace: 'E:\\ws', runId: 'r-1', nodeId: 'n-1', brief: '任务书正文' });
  assert.deepEqual(result, { sessionId: 'session-new' });
  assert.equal(calls[0][0], 'create');
  assert.equal(calls[0][1].cwd, 'E:\\ws');
  assert.equal(calls[1][0], 'prompt');
  assert.equal(calls[1][1].content[0].text, '任务书正文');
  assert.equal(calls[1][1].mode, 'queue');
});

test('派发通道：prompt 不被接受时取消刚建的会话并抛错（不留空会话）', async () => {
  const calls = [];
  const startSession = createSessionDispatcher({
    sessionController: {
      create: async () => ({ sessionId: 'session-new' }),
      prompt: async () => ({ accepted: false }),
      cancel: (request) => { calls.push(['cancel', request]); },
    },
  });
  await assert.rejects(() => startSession({ workspace: 'E:\\ws', runId: 'r', nodeId: 'n', brief: 'x' }), /没有接受任务书/u);
  assert.deepEqual(calls, [['cancel', { sessionId: 'session-new' }]]);
});

test('派发通道：presetFor 抛错时退回默认 preset（不让派发失败）', async () => {
  let created = null;
  const startSession = createSessionDispatcher({
    sessionController: {
      create: async (request) => { created = request; return { sessionId: 's' }; },
      prompt: async () => ({ accepted: true }),
    },
    presetFor: () => { throw new Error('boom'); },
  });
  await startSession({ workspace: 'E:\\ws', runId: 'r', nodeId: 'n', brief: 'x' });
  assert.equal(created.agentPreset, undefined, '解析失败就不传 preset');
});

test('派发通道：presetFor 返回 id 时传给 create', async () => {
  let created = null;
  const startSession = createSessionDispatcher({
    sessionController: {
      create: async (request) => { created = request; return { sessionId: 's' }; },
      prompt: async () => ({ accepted: true }),
    },
    presetFor: () => 'commander-worker',
  });
  await startSession({ workspace: 'E:\\ws', runId: 'r', nodeId: 'n', brief: 'x' });
  assert.equal(created.agentPreset, 'commander-worker');
});

// ------------------------------------------------------------ 门控 / 交票 ---

test('门控：只有 `commander` preset 才看得见 commander_workflow', () => {
  assert.equal(isCommanderAgent(makeAgent('E:\\a', 'commander')), true);
  // 2.0.0：CC 变体已移除，判据是精确等于（不再按 `commander` 前缀匹配）。
  assert.equal(isCommanderAgent(makeAgent('E:\\a', 'commander-cc')), false);
  assert.equal(isCommanderAgent(makeAgent('E:\\a', 'commander-worker')), false);
  assert.equal(isCommanderAgent(makeAgent('E:\\a', 'standard')), false);
  assert.equal(isCommanderAgent(makeAgent('E:\\a', '')), false, '读不到 preset 时不给（误给更贵）');
});

test('交票工具：节点会话只能给"自己的、正在跑的"节点交票', async () => {
  const store = makeStore();
  const service = createWorkflowService({ store, startSession: async ({ nodeId }) => ({ sessionId: `s-${nodeId}` }), clock: () => 1000 });
  const engine = service.engineForAgent(makeAgent('E:\\ws-a'));
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();

  const tool = createNodeReportTool({ getService: () => service });

  // 别人的会话：拒绝。
  await assert.rejects(
    () => tool.execute.call({ sessionId: 'session-stranger' }, { status: 'completed', summary: '我做的' }),
    /不是任何工作流节点的执行会话/u,
  );

  // 节点自己的会话：接受，并真的落盘成交票。
  const value = await tool.execute.call({ sessionId: 's-n-1' }, {
    status: 'completed',
    summary: '做完了，判据都能对上',
    outputs: { files: ['a.js'] },
  });
  assert.equal(value.ok, true);
  assert.equal(value.node, 'n-1');
  const report = store.readReport('E:\\ws-a', 'n-1');
  assert.equal(report.status, 'completed');
  assert.equal(report.summary, '做完了，判据都能对上');
  assert.ok(report.at > 0, 'at 必须由服务端打（不能信调用方时钟）');
});

test('交票工具：节点已经结算过就不能再交（防止覆盖结论）', async () => {
  const store = makeStore();
  const service = createWorkflowService({ store, startSession: async () => ({ sessionId: 's-n-1' }), clock: () => 1000 });
  const engine = service.engineForAgent(makeAgent('E:\\ws-a'));
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();
  store.writeReport('E:\\ws-a', 'n-1', { status: 'completed', summary: 'ok', outputs: {}, at: 2000 });
  await service.handleSessionEvent('s-n-1', { type: 'turn/end' });

  const tool = createNodeReportTool({ getService: () => service });
  await assert.rejects(
    () => tool.execute.call({ sessionId: 's-n-1' }, { status: 'failed', summary: '改主意了' }),
    /不能交票/u,
  );
});

test('nodeBelongsToSession：只认 sessionId 相等且节点仍在跑 / 待处理', () => {
  const running = { id: 'n', sessionId: 's-1', state: NODE_STATE.RUNNING };
  assert.equal(nodeBelongsToSession(running, 's-1'), true);
  assert.equal(nodeBelongsToSession(running, 's-2'), false);
  assert.equal(nodeBelongsToSession({ ...running, state: NODE_STATE.DONE }, 's-1'), false);
  assert.equal(nodeBelongsToSession(null, 's-1'), false);
});
