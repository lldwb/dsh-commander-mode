/**
 * 工作流引擎的单测（阶段 1）——用**内存替身**驱动，不碰文件系统、不起会话。
 *
 * 这份文件只回答一件事：**编排器的决定对不对**。它覆盖的都是会真出事的缺陷：
 *
 * | 用例 | 会出什么事 |
 * |---|---|
 * | 依赖没完成不派发 | 串行失效，两个节点同时改同一批文件 |
 * | `parallel=2` 只派 2 个 | 一次开十几个会话，宿主被打爆 |
 * | 回合结束但没交票 → `needs_attention` | 假完成让后续节点建立在假前提上 |
 * | 重试不吃到旧交票 | 重试被旧票"秒完成"，等于没重试 |
 * | 重启对账把死会话标 `interrupted` | 运行永远卡在 running，看板显示"在跑"其实没人在跑 |
 * | 取消归档 | 取消后运行记录还赖着，下次 plan 继承旧节点 |
 *
 * 真实派发（`sessionController`）与真实交票文件由阶段 3 的 E2E 覆盖；
 * 这里把 `dispatcher` 与 `store` 都换成替身，正是为了让**判定逻辑**独立可测。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { NODE_STATE, PLAN_ACTION, RUN_STATUS } from '../lib/workflow-contract.js';
import { createWorkflowEngine } from '../lib/workflow-engine.js';

/** 内存 store 替身（接口与 lib/workflow-store.js 一致）。 */
function makeStore() {
  let run = null;
  const briefs = new Map();
  const reports = new Map();
  const archived = [];
  return {
    get current() { return run; },
    briefs,
    reports,
    archived,
    loadRun: () => ({ run, warnings: [], corrupt: false }),
    saveRun: (_workspace, next) => { run = next; },
    readReport: (_workspace, id) => reports.get(id) ?? null,
    writeReport: (_workspace, id, report) => { reports.set(id, report); return report; },
    clearReport: (_workspace, id) => reports.delete(id),
    readBrief: (_workspace, id) => briefs.get(id) ?? null,
    writeBrief: (_workspace, id, text) => { briefs.set(id, text); return text; },
    archiveRun: (_workspace, value) => { archived.push(value); return 'runs/x.json'; },
    listArchivedRuns: () => archived.map((item) => ({ runId: item.runId, title: item.title, status: 'done', updatedAt: item.updatedAt })),
    /** 测试用：模拟"执行会话写了交票"。 */
    putReport: (id, report) => { reports.set(id, report); },
  };
}

/** 派发通道替身。 */
function makeDispatcher() {
  const started = [];
  const alive = new Set();
  return {
    started,
    async start({ node }) {
      const sessionId = `s-${node.id}-${node.attempts + 1}`;
      started.push({ id: node.id, sessionId, brief: '' });
      alive.add(sessionId);
      return { sessionId };
    },
    isAlive: (sessionId) => alive.has(sessionId),
    /** 测试用：模拟宿主重启后会话全没了。 */
    killAll: () => alive.clear(),
    /** 测试用：模拟执行会话结束。 */
    finish: (sessionId) => alive.delete(sessionId),
  };
}

/**
 * 造一个引擎 + 替身。
 *
 * @param {object} [options] - 选项。
 * @returns {object} 引擎与替身。
 */
function makeEngine(options = {}) {
  const store = makeStore();
  const dispatcher = makeDispatcher();
  const clock = { value: 1000 };
  const engine = createWorkflowEngine({
    workspace: 'E:\\fake-workspace',
    store,
    dispatcher,
    clock: () => clock.value,
    logger: { warn: () => {} },
    defer: (fn) => { setTimeout(fn, 0); },
    ...options,
  });
  return { engine, store, dispatcher, clock };
}

/**
 * 等待自动推进（`defer` 是 setTimeout 0）跑完。
 *
 * @returns {Promise<void>}
 */
function tick() {
  return new Promise((resolve) => { setTimeout(resolve, 20); });
}

/** 一个最小可用的节点输入。 */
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

// ------------------------------------------------------------ plan ---

test('plan：落盘节点表，全部从 todo 开始，返回统计', async () => {
  const { engine, store } = makeEngine();
  const result = await engine.plan([input('n-1'), input('n-2')], { title: '测试' });
  assert.equal(result.summary.total, 2);
  assert.equal(result.summary.todo, 2);
  assert.equal(result.run.nodes[0].state, NODE_STATE.TODO);
  assert.equal(store.current.nodes.length, 2);
  assert.equal(result.planWarnings ?? result.warnings.length, result.warnings.length);
});

test('plan：坏计划整批拒绝，且不写盘', async () => {
  const { engine, store } = makeEngine();
  await engine.plan([input('n-1')]);
  const before = JSON.stringify(store.current);
  await assert.rejects(() => engine.plan([input('n-2', { deps: ['n-404'] })]), /依赖不存在/u);
  assert.equal(JSON.stringify(store.current), before, '被拒绝的计划不能改动已有运行');
});

// ------------------------------------------------------------ 串行 ---

test('串行：依赖没完成时第二个节点不派发', async () => {
  const { engine, dispatcher } = makeEngine();
  await engine.plan([input('n-1'), input('n-2', { deps: ['n-1'] })], { parallel: 3 });

  const first = await engine.start();
  assert.deepEqual(first.dispatched, ['n-1'], '只派第一个');
  assert.deepEqual(dispatcher.started.map((row) => row.id), ['n-1']);

  // 第一个还没交票，再推进：仍然不能派第二个。
  const second = await engine.advance();
  assert.deepEqual(second.dispatched, [], '依赖未完成，不得派发 n-2');
  assert.equal(dispatcher.started.length, 1);
});

test('串行：第一个交票完成后，relay 自动派发第二个', async () => {
  const { engine, store, dispatcher } = makeEngine();
  await engine.plan([input('n-1'), input('n-2', { deps: ['n-1'] })], { parallel: 3 });
  await engine.start();
  const sessionId = dispatcher.started[0].sessionId;

  store.putReport('n-1', { status: 'completed', summary: '第一个做完了', outputs: {}, at: 2000 });
  await engine.onSessionEvent(sessionId, { type: 'turn/end' });
  await tick();

  assert.equal(store.current.nodes[0].state, NODE_STATE.DONE);
  assert.deepEqual(dispatcher.started.map((row) => row.id), ['n-1', 'n-2'], 'relay 应自动派第二个');
});

// ------------------------------------------------------------ 并行 ---

test('并行：parallel=2 时同一步只派 2 个（并发上限）', async () => {
  const { engine, dispatcher } = makeEngine();
  await engine.plan([input('n-1'), input('n-2'), input('n-3')], { parallel: 2 });
  const result = await engine.start();
  assert.equal(dispatcher.started.length, 2, '并发上限 2，只能开 2 个会话');
  assert.deepEqual(result.dispatched, ['n-1', 'n-2']);
});

test('并行：一个交票后补派下一个', async () => {
  const { engine, store, dispatcher } = makeEngine();
  await engine.plan([input('n-1'), input('n-2'), input('n-3')], { parallel: 2 });
  await engine.start();
  const firstSession = dispatcher.started[0].sessionId;

  store.putReport('n-1', { status: 'completed', summary: 'ok', outputs: {}, at: 2000 });
  await engine.onSessionEvent(firstSession, { type: 'turn/end' });
  await tick();

  assert.equal(store.current.nodes[0].state, NODE_STATE.DONE);
  assert.deepEqual(dispatcher.started.map((row) => row.id), ['n-1', 'n-2', 'n-3'], '空出名额后补派 n-3');
});

// ------------------------------------------------------------ 完成判据 ---

test('完成判据：回合结束但没有交票 → needs_attention（绝不标 done）', async () => {
  const { engine, store, dispatcher } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();
  const sessionId = dispatcher.started[0].sessionId;

  const result = await engine.onSessionEvent(sessionId, { type: 'turn/end' });
  assert.equal(store.current.nodes[0].state, NODE_STATE.NEEDS_ATTENTION);
  assert.equal(result.node.state, NODE_STATE.NEEDS_ATTENTION);
  assert.equal(store.current.nodes[0].report, null);
});

test('完成判据：交票说 failed / blocked 各自落到正确状态', async () => {
  const { engine, store, dispatcher } = makeEngine();
  await engine.plan([input('n-1'), input('n-2')], { parallel: 2 });
  await engine.start();

  store.putReport('n-1', { status: 'failed', summary: '编译不过', outputs: {}, at: 2000 });
  store.putReport('n-2', { status: 'blocked', summary: '等外部账号', outputs: {}, at: 2000 });
  await engine.onSessionEvent(dispatcher.started[0].sessionId, { type: 'turn/end' });
  await engine.onSessionEvent(dispatcher.started[1].sessionId, { type: 'turn/end' });

  assert.equal(store.current.nodes[0].state, NODE_STATE.FAILED);
  assert.equal(store.current.nodes[1].state, NODE_STATE.NEEDS_ATTENTION);
  assert.equal(store.current.nodes[1].report.status, 'blocked');
});

test('完成判据：无关会话的 turn/end 不影响本工作区', async () => {
  const { engine, store } = makeEngine();
  await engine.plan([input('n-1')]);
  await engine.start();
  const before = JSON.stringify(store.current);
  const result = await engine.onSessionEvent('session-someone-else', { type: 'turn/end' });
  assert.equal(result, null);
  assert.equal(JSON.stringify(store.current), before);
});

// ------------------------------------------------------------ 重试 ---

test('重试：清掉旧交票，避免重试被旧票秒完成', async () => {
  const { engine, store, dispatcher } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();
  store.putReport('n-1', { status: 'failed', summary: '第一次挂了', outputs: {}, at: 2000 });
  await engine.onSessionEvent(dispatcher.started[0].sessionId, { type: 'turn/end' });
  assert.equal(store.current.nodes[0].state, NODE_STATE.FAILED);

  await engine.retry('n-1');
  assert.equal(store.current.nodes[0].state, NODE_STATE.TODO);
  assert.equal(store.readReport('E:\\fake-workspace', 'n-1'), null, '重试必须清掉旧交票');

  await engine.advance();
  store.putReport('n-1', { status: 'completed', summary: '第二次成了', outputs: {}, at: 4000 });
  await engine.onSessionEvent(dispatcher.started[1].sessionId, { type: 'turn/end' });
  assert.equal(store.current.nodes[0].state, NODE_STATE.DONE);
});

test('重试：只接受 failed / needs_attention / interrupted（运行中的不重试）', async () => {
  const { engine } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();
  await assert.rejects(() => engine.retry('n-1'), /不能从 running/u);
});

// ------------------------------------------------------------ 对账 ---

test('对账：running 但会话已不在 → interrupted，可重试', async () => {
  const { engine, store, dispatcher } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();
  dispatcher.killAll();

  const result = await engine.reconcile();
  assert.deepEqual(result.interrupted, ['n-1']);
  assert.equal(store.current.nodes[0].state, NODE_STATE.INTERRUPTED);
  await engine.retry('n-1');
  assert.equal(store.current.nodes[0].state, NODE_STATE.TODO);
});

test('对账：进程在"交完票但没写状态"之间被杀 → 直接按交票结算', async () => {
  const { engine, store } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();
  store.putReport('n-1', { status: 'completed', summary: '已经做完了', outputs: {}, at: 2000 });

  const result = await engine.reconcile();
  assert.deepEqual(result.settled, ['n-1']);
  assert.equal(store.current.nodes[0].state, NODE_STATE.DONE);
});

test('对账：会话还活着就不动它', async () => {
  const { engine, store } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();
  const result = await engine.reconcile();
  assert.deepEqual(result.interrupted, []);
  assert.equal(store.current.nodes[0].state, NODE_STATE.RUNNING);
});

// ------------------------------------------------------------ 暂停 / 取消 ---

test('暂停：不派发新节点，恢复后继续', async () => {
  const { engine, store, dispatcher } = makeEngine();
  await engine.plan([input('n-1'), input('n-2')], { parallel: 1 });
  await engine.start();
  await engine.pause('用户要求');
  const paused = await engine.advance();
  assert.equal(paused.action.action, PLAN_ACTION.PAUSED);
  assert.equal(dispatcher.started.length, 1);

  // 暂停期间第一个节点交票完成：名额空出来了，但**不应该**自动派下一个。
  store.putReport('n-1', { status: 'completed', summary: 'ok', outputs: {}, at: 2000 });
  await engine.onSessionEvent(dispatcher.started[0].sessionId, { type: 'turn/end' });
  await tick();
  assert.equal(store.current.nodes[0].state, NODE_STATE.DONE);
  assert.equal(dispatcher.started.length, 1, '暂停期间不得派发');

  await engine.resume();
  await tick();
  assert.equal(dispatcher.started.length, 2, '恢复后补派下一个');
  assert.equal(dispatcher.started[1].id, 'n-2');
});

test('取消：未结束节点全部取消并归档', async () => {
  const { engine, store } = makeEngine();
  await engine.plan([input('n-1'), input('n-2')], { parallel: 1 });
  await engine.start();
  const result = await engine.cancel('方向变了');

  assert.equal(result.status, RUN_STATUS.CANCELLED);
  assert.equal(store.current.cancelled, true);
  assert.ok(store.current.nodes.every((node) => node.state === NODE_STATE.CANCELLED));
  assert.equal(store.archived.length, 1);
});

test('attach：只允许给 todo 节点挂会话（在跑的节点交票来源必须唯一）', async () => {
  const { engine } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  const attached = await engine.attach('n-1', 'session-manual');
  assert.equal(attached.node.state, NODE_STATE.RUNNING);
  assert.equal(attached.node.sessionId, 'session-manual');
  await assert.rejects(() => engine.attach('n-1', 'session-other'), /只能给 todo 节点挂会话/u);
});

// ------------------------------------------------------------ 状态 ---

test('status：没有运行时返回 idle，有运行时给出统计与下一步', async () => {
  const { engine } = makeEngine();
  const empty = await engine.status();
  assert.equal(empty.status, RUN_STATUS.IDLE);

  await engine.plan([input('n-1')]);
  const current = await engine.status();
  assert.equal(current.status, RUN_STATUS.RUNNING);
  assert.equal(current.summary.total, 1);
  assert.equal(current.action.action, PLAN_ACTION.DISPATCH);
});

test('派发失败：记录错误但不把整轮推进炸掉（其余节点照派）', async () => {
  const { engine, dispatcher } = makeEngine();
  const original = dispatcher.start;
  dispatcher.start = async ({ node }) => {
    if (node.id === 'n-1') throw new Error('通道抽风');
    return original({ node });
  };
  await engine.plan([input('n-1'), input('n-2')], { parallel: 2 });
  const result = await engine.start();
  assert.deepEqual(result.dispatched, ['n-2']);
  assert.match(result.errors[0], /n-1/u);
});

// ------------------------------------------------------------ 写保护 ---

test('写保护：更高 schemaVersion 的记录只读，绝不降级覆盖', async () => {
  const { engine, store, dispatcher } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  const snapshot = JSON.stringify(store.current);

  // 模拟"磁盘记录来自更新版本的插件"。
  store.loadRun = () => ({ run: JSON.parse(snapshot), warnings: ['更高版本'], corrupt: false, foreignSchema: true });

  const before = JSON.stringify(store.current);
  await engine.start();
  assert.equal(dispatcher.started.length, 0, '写保护期间不应派发（派发要落盘会话绑定）');
  assert.equal(JSON.stringify(store.current), before, '写保护期间磁盘内容必须保持原样');
});

// ------------------------------------------------------------ 新运行 / 配置校验 ---

test('plan：上一轮全终态后自动归档并开新运行（模型不需要学"怎么重置"）', async () => {
  const { engine, store, dispatcher } = makeEngine();
  const first = await engine.plan([input('n-1')], { parallel: 1 });
  await engine.start();
  store.putReport('n-1', { status: 'completed', summary: '做完了', outputs: {}, at: 2000 });
  await engine.onSessionEvent(dispatcher.started[0].sessionId, { type: 'turn/end' });
  assert.equal(store.current.nodes[0].state, NODE_STATE.DONE);
  const firstRunId = store.current.runId;

  // 再做一件全新的活：不该被"不能丢弃已开始节点"卡住。
  const second = await engine.plan([input('a-1'), input('a-2')], { title: '第二轮' });
  assert.equal(second.fresh, true);
  assert.notEqual(second.runId, firstRunId, '必须开一条新运行');
  assert.equal(second.summary.total, 2);
  assert.equal(store.archived.length, 1, '上一轮必须被归档');
  assert.ok(second.warnings.some((line) => line.includes(firstRunId)), '要说明上一轮已归档');
});

test('plan：上一轮还有未结束节点时不会被当成新运行', async () => {
  const { engine, store } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  const runId = store.current.runId;
  const again = await engine.plan([input('n-1'), input('n-2')]);
  assert.equal(again.fresh, false);
  assert.equal(again.runId, runId);
});

test('plan：mode / parallel 显式给错 → fail-closed 报错（不静默回退默认值）', async () => {
  const { engine } = makeEngine();
  await assert.rejects(() => engine.plan([input('n-1')], { mode: 'wild' }), /mode 不合法/u);
  await assert.rejects(() => engine.plan([input('n-1')], { parallel: 99 }), /parallel 越界/u);
  await assert.rejects(() => engine.plan([input('n-1')], { parallel: 1.5 }), /必须是整数/u);
});

test('plan：上一轮已全终态 + 无效配置 → 不归档（先校验再动磁盘）', async () => {
  const { engine, store } = makeEngine();
  await engine.plan([input('n-1')], { parallel: 1 });
  await engine.cancel('结束');
  const archivedBefore = store.archived.length;
  await assert.rejects(() => engine.plan([input('x-1')], { mode: 'nope' }), /mode 不合法/u);
  assert.equal(store.archived.length, archivedBefore, '校验失败不能留下已归档的半截状态');
});

test('action 形状统一：plan / status / advance / pause 都返回 { action, nodeIds, reason }', async () => {
  const { engine } = makeEngine();
  const planned = await engine.plan([input('n-1')], { parallel: 1 });
  assert.equal(planned.action.action, PLAN_ACTION.DISPATCH);
  assert.ok(Array.isArray(planned.action.nodeIds));

  const advanced = await engine.advance();
  assert.equal(advanced.action.action, PLAN_ACTION.WAIT);
  assert.equal(advanced.runId, planned.runId, 'advance 必须带 runId（否则要再查一次 status）');

  const paused = await engine.pause('停');
  assert.equal(paused.action.action, PLAN_ACTION.PAUSED);
  assert.equal(paused.runId, planned.runId);

  const status = await engine.status();
  assert.equal(status.action.action, PLAN_ACTION.PAUSED);
});

test('status：没有运行时 action=idle（空闲不是阻塞）', async () => {
  const { engine } = makeEngine();
  const status = await engine.status();
  assert.equal(status.status, RUN_STATUS.IDLE);
  assert.equal(status.action.action, PLAN_ACTION.IDLE);
});
