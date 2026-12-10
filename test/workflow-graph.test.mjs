/**
 * 工作流图内核的单测（阶段 1）——**每条门禁都要能证伪**。
 *
 * 这个文件盯的是「编排器凭什么说不能派发 / 能派发 / 算完成」这些判定本身。它们全是纯函数，
 * 所以可以离线钉死；而真实派发（建会话）与真实交票（执行会话写文件）由
 * `workflow-engine.test.mjs` 用替身覆盖，UI 与接线由后续阶段的 E2E 覆盖。
 *
 * 设计原则：**每个用例都对应一条会真出事的缺陷**，不是"把函数都调用一遍"：
 *
 * - 依赖没完成时派发 → 串行失效，两个节点同时改同一批文件；
 * - 并发上限不截断 → 一次开 20 个会话，宿主被打爆；
 * - 没有交票就标完成 → 假完成让后续节点建立在假前提上；
 * - 同写作用域不排序 → 并行互相覆盖（本仓库已有过同类真实事故）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LIMITS,
  NODE_STATE,
  PLAN_ACTION,
  RUN_MODE,
  RUN_STATUS,
  createRun,
} from '../lib/workflow-contract.js';
import {
  WorkflowPlanError,
  applyAttention,
  applyCancel,
  applyDispatch,
  applyInterrupted,
  applyReport,
  applyRetry,
  blockedNodes,
  findNode,
  mergePlan,
  nextAction,
  readyNodes,
  runSummary,
  statusOf,
  unmetDeps,
  validateNodes,
} from '../lib/workflow-graph.js';

/**
 * 造一条节点输入（默认通过全部校验）。
 *
 * @param {string} id - 节点 id。
 * @param {object} [patch] - 覆盖字段。
 * @returns {object} 节点输入。
 */
function input(id, patch = {}) {
  return {
    id,
    title: `节点 ${id}`,
    acceptance: [`${id} 的验收判据`],
    scope: [`${id}/`],
    deps: [],
    ...patch,
  };
}

/**
 * 造一条运行记录（节点已从输入归一）。
 *
 * @param {object[]} nodesInput - 节点输入。
 * @param {object} [patch] - 覆盖运行字段。
 * @returns {object} 运行记录。
 */
function makeRun(nodesInput, patch = {}) {
  const { nodes } = validateNodes(nodesInput);
  return {
    ...createRun({ runId: 'r-test', title: '测试运行', workspace: '/w', now: 1000 }),
    nodes,
    ...patch,
  };
}

/** 把一个节点迁到 running（便于构造"已派发"的现场）。 */
function toRunning(node, sessionId = `s-${node.id}`) {
  return applyDispatch(node, { sessionId, at: 2000 });
}

// ------------------------------------------------------------ 校验 ---

test('validateNodes：形状不合格的输入整批拒绝', () => {
  assert.throws(() => validateNodes([]), WorkflowPlanError);
  assert.throws(() => validateNodes('nope'), WorkflowPlanError);
  assert.throws(() => validateNodes([{ id: 'n-1' }]), /缺 title/u);
  assert.throws(() => validateNodes([input('n-1', { acceptance: [] })]), /缺验收判据/u);
  assert.throws(() => validateNodes([input('n-1'), input('n-1')]), /id 重复/u);
  assert.throws(() => validateNodes([input('../evil')]), /id 不合法/u);
  assert.throws(() => validateNodes([input('n-1', { deps: ['n-1'] })]), /不能依赖自己/u);
  assert.throws(() => validateNodes([input('n-1', { deps: ['n-404'] })]), /依赖不存在/u);
});

test('validateNodes：成环拒绝，且错误里带出环路径（可执行）', () => {
  assert.throws(
    () => validateNodes([input('a', { deps: ['c'] }), input('b', { deps: ['a'] }), input('c', { deps: ['b'] })]),
    (error) => {
      assert.ok(error instanceof WorkflowPlanError);
      assert.match(error.message, /依赖成环/u);
      assert.match(error.message, /a|b|c/u);
      return true;
    },
  );
});

test('validateNodes：同写作用域且无先后依赖 → 拒绝；连了先后边 → 通过', () => {
  // 同一目录下的两个文件：公共前缀足够，算"同区域"。
  const overlap = [
    input('n-1', { scope: ['src/api/service.js'] }),
    input('n-2', { scope: ['src/api/router.js'] }),
  ];
  assert.throws(() => validateNodes(overlap), /写作用域重叠/u);

  const ordered = [
    input('n-1', { scope: ['src/api/service.js'] }),
    input('n-2', { scope: ['src/api/router.js'], deps: ['n-1'] }),
  ];
  assert.doesNotThrow(() => validateNodes(ordered));
});

test('validateNodes：不重叠的作用域可以并行', () => {
  const nodes = [
    input('n-1', { scope: ['docs/readme.md'] }),
    input('n-2', { scope: ['src/api/service.js'] }),
  ];
  assert.doesNotThrow(() => validateNodes(nodes));
});

test('validateNodes：没写 scope 只警告，不拒绝', () => {
  const { warnings } = validateNodes([input('n-1', { scope: [] })]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /没写 scope/u);
});

// ------------------------------------------------------------ ready / blocked ---

test('readyNodes：依赖没完成时不可派发（串行门禁）', () => {
  const run = makeRun([input('n-1'), input('n-2', { deps: ['n-1'] })]);
  assert.deepEqual(readyNodes(run).map((node) => node.id), ['n-1']);

  const afterDone = {
    ...run,
    nodes: [applyReport(toRunning(run.nodes[0]), { status: 'completed', summary: '做完了', outputs: {}, at: 3000 }, { at: 3000 }), run.nodes[1]],
  };
  assert.deepEqual(readyNodes(afterDone).map((node) => node.id), ['n-2']);
});

test('blockedNodes：依赖失败才算阻塞；依赖还在跑只是等待', () => {
  const base = makeRun([input('n-1'), input('n-2', { deps: ['n-1'] })]);
  const waiting = { ...base, nodes: [toRunning(base.nodes[0]), base.nodes[1]] };
  assert.equal(blockedNodes(waiting).length, 0, '依赖在跑不算阻塞');

  const failedFirst = {
    ...base,
    nodes: [
      applyReport(toRunning(base.nodes[0]), { status: 'failed', summary: '挂了', outputs: {}, at: 3000 }, { at: 3000 }),
      base.nodes[1],
    ],
  };
  const blocked = blockedNodes(failedFirst);
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].node.id, 'n-2');
  assert.equal(blocked[0].blockers[0].id, 'n-1');
});

test('unmetDeps：依赖不存在记 missing（不静默当成完成）', () => {
  const run = makeRun([input('n-1')]);
  const orphan = { ...run.nodes[0], deps: ['ghost'] };
  assert.deepEqual(unmetDeps(orphan, run.nodes), [{ id: 'ghost', state: 'missing' }]);
});

// ------------------------------------------------------------ nextAction ---

test('nextAction：按并发名额截断可派发节点', () => {
  const run = makeRun([input('n-1'), input('n-2'), input('n-3')]);
  const action = nextAction(run, { slots: 2 });
  assert.equal(action.action, PLAN_ACTION.DISPATCH);
  assert.deepEqual(action.nodeIds, ['n-1', 'n-2'], '只派 2 个（并发上限）');

  // 有活但没名额：是"等"，不是"阻塞"（阻塞专指依赖断链）。
  const noSlot = nextAction(run, { slots: 0 });
  assert.equal(noSlot.action, PLAN_ACTION.WAIT);
  assert.match(noSlot.reason, /名额/u);
});

test('nextAction：有节点在跑且没名额时等待，而不是重复派发', () => {
  const base = makeRun([input('n-1'), input('n-2')]);
  const run = { ...base, nodes: [toRunning(base.nodes[0]), base.nodes[1]] };
  const action = nextAction(run, { slots: 0 });
  assert.equal(action.action, PLAN_ACTION.WAIT);
  assert.deepEqual(action.nodeIds, []);
});

test('nextAction：全部终态 → finish；暂停 → paused；空运行 → blocked', () => {
  const done = makeRun([input('n-1')]);
  const finished = {
    ...done,
    nodes: [applyReport(toRunning(done.nodes[0]), { status: 'completed', summary: 'ok', outputs: {}, at: 3000 }, { at: 3000 })],
  };
  assert.equal(nextAction(finished, { slots: 3 }).action, PLAN_ACTION.FINISH);

  assert.equal(nextAction({ ...done, paused: true }, { slots: 3 }).action, PLAN_ACTION.PAUSED);
  assert.equal(nextAction(makeRun([input('n-1')]), { slots: 0 }).action, PLAN_ACTION.WAIT);
  const empty = { ...done, nodes: [] };
  assert.equal(nextAction(empty, { slots: 3 }).action, PLAN_ACTION.BLOCKED);
});

test('nextAction：依赖断链时给出可归因的 blocked 原因', () => {
  const base = makeRun([input('n-1'), input('n-2', { deps: ['n-1'] })]);
  const run = {
    ...base,
    nodes: [
      applyReport(toRunning(base.nodes[0]), { status: 'failed', summary: '挂了', outputs: {}, at: 3000 }, { at: 3000 }),
      base.nodes[1],
    ],
  };
  const action = nextAction(run, { slots: 3 });
  assert.equal(action.action, PLAN_ACTION.BLOCKED);
  assert.match(action.reason, /n-1/u, '原因里必须点名是哪个依赖挂了');
});

// ------------------------------------------------------------ 状态迁移 ---

test('applyTransition：非法迁移直接拒绝（并说明合法下一步）', () => {
  const run = makeRun([input('n-1')]);
  const todo = run.nodes[0];
  // todo 的合法下一步只有 running / cancelled：重试一个还没派发过的节点是非法迁移。
  assert.throws(() => applyRetry(todo, { at: 1 }), (error) => {
    assert.match(error.message, /不能从 todo/u);
    return true;
  });
  const doneNode = applyReport(toRunning(todo), { status: 'completed', summary: 'ok', outputs: {}, at: 3000 }, { at: 3000 });
  assert.throws(() => applyRetry(doneNode, { at: 4000 }), /终态|不能从 done/u);
  // todo → cancelled 是合法迁移（跳过还没派发的节点）。
  assert.equal(applyCancel(todo, { at: 1 }).state, NODE_STATE.CANCELLED);
});

test('applyReport：三种交票各自落到正确状态（这是唯一的完成通道）', () => {
  const run = makeRun([input('n-1')]);
  const running = toRunning(run.nodes[0]);
  const completed = applyReport(running, { status: 'completed', summary: 'ok', outputs: {}, at: 3000 }, { at: 3000 });
  assert.equal(completed.state, NODE_STATE.DONE);
  assert.equal(completed.report.status, 'completed');

  const failed = applyReport(running, { status: 'failed', summary: '挂了', outputs: {}, at: 3000 }, { at: 3000 });
  assert.equal(failed.state, NODE_STATE.FAILED);

  const blocked = applyReport(running, { status: 'blocked', summary: '等外部条件', outputs: {}, at: 3000 }, { at: 3000 });
  assert.equal(blocked.state, NODE_STATE.NEEDS_ATTENTION);
});

test('applyAttention：回合结束但没交票 → needs_attention（不是 done）', () => {
  const run = makeRun([input('n-1')]);
  const next = applyAttention(toRunning(run.nodes[0]), { at: 3000 });
  assert.equal(next.state, NODE_STATE.NEEDS_ATTENTION);
  assert.equal(next.report, null);
});

test('applyRetry：清空交票与会话绑定，回到 todo', () => {
  const run = makeRun([input('n-1')]);
  const failed = applyReport(toRunning(run.nodes[0]), { status: 'failed', summary: '挂了', outputs: {}, at: 3000 }, { at: 3000 });
  const retried = applyRetry(failed, { at: 4000 });
  assert.equal(retried.state, NODE_STATE.TODO);
  assert.equal(retried.report, null);
  assert.equal(retried.sessionId, null);
  assert.equal(retried.attempts, failed.attempts, '重试不清派发次数（用于判断"已开始过"）');
});

test('applyInterrupted：对账把死会话标成 interrupted，且可重试', () => {
  const run = makeRun([input('n-1')]);
  const interrupted = applyInterrupted(toRunning(run.nodes[0]), { at: 3000 });
  assert.equal(interrupted.state, NODE_STATE.INTERRUPTED);
  assert.equal(applyRetry(interrupted, { at: 4000 }).state, NODE_STATE.TODO);
});

test('状态迁移会写历史（可事后归因）', () => {
  const run = makeRun([input('n-1')]);
  const dispatched = toRunning(run.nodes[0]);
  assert.equal(dispatched.history.length, 1);
  assert.deepEqual(dispatched.history[0].from, NODE_STATE.TODO);
  assert.deepEqual(dispatched.history[0].to, NODE_STATE.RUNNING);
});

// ------------------------------------------------------------ mergePlan ---

test('mergePlan：同 id 保留状态，只更新描述；新 id 从 todo 开始', () => {
  const run = makeRun([input('n-1')]);
  const running = { ...run, nodes: [toRunning(run.nodes[0])] };
  const next = validateNodes([
    input('n-1', { title: '改了标题' }),
    input('n-2'),
  ]).nodes;
  const merged = mergePlan(running, next, { now: 5000 });
  assert.equal(merged.run.nodes[0].state, NODE_STATE.RUNNING, '已派发节点的状态不能被重规划重置');
  assert.equal(merged.run.nodes[0].title, '改了标题');
  assert.equal(merged.run.nodes[1].state, NODE_STATE.TODO);
  assert.deepEqual(merged.added, ['n-2']);
  assert.deepEqual(merged.updated, ['n-1']);
});

test('mergePlan：不许静默丢弃"已经派发过"的节点', () => {
  const run = makeRun([input('n-1')]);
  const running = { ...run, nodes: [toRunning(run.nodes[0])] };
  const next = validateNodes([input('n-2')]).nodes;
  assert.throws(() => mergePlan(running, next, { now: 5000 }), (error) => {
    assert.match(error.message, /不能从计划里静默消失/u);
    assert.match(error.message, /n-1/u);
    return true;
  });
});

test('mergePlan：允许丢弃从未开始过的 todo 节点', () => {
  const run = makeRun([input('n-1'), input('n-2')]);
  const next = validateNodes([input('n-1')]).nodes;
  const merged = mergePlan(run, next, { now: 5000 });
  assert.deepEqual(merged.run.nodes.map((node) => node.id), ['n-1']);
});

test('mergePlan：改已派发节点的验收判据要给警告（旧任务书不会变）', () => {
  const run = makeRun([input('n-1')]);
  const running = { ...run, nodes: [toRunning(run.nodes[0])] };
  const next = validateNodes([input('n-1', { acceptance: ['新的判据'] })]).nodes;
  const merged = mergePlan(running, next, { now: 5000 });
  assert.equal(merged.warnings.length, 1);
  assert.match(merged.warnings[0], /不会影响已经在跑的那一轮/u);
});

// ------------------------------------------------------------ 统计 / 状态 ---

test('runSummary：计数与百分比（看板与工具共用一份）', () => {
  const base = makeRun([input('n-1'), input('n-2'), input('n-3')]);
  const run = {
    ...base,
    nodes: [
      applyReport(toRunning(base.nodes[0]), { status: 'completed', summary: 'ok', outputs: {}, at: 3000 }, { at: 3000 }),
      toRunning(base.nodes[1]),
      base.nodes[2],
    ],
  };
  const summary = runSummary(run);
  assert.equal(summary.total, 3);
  assert.equal(summary.done, 1);
  assert.equal(summary.running, 1);
  assert.equal(summary.todo, 1);
  assert.equal(summary.percent, 33);
});

test('statusOf：空 / 运行中 / 暂停 / 完成 / 阻塞', () => {
  assert.equal(statusOf(null), RUN_STATUS.IDLE);
  const base = makeRun([input('n-1')]);
  assert.equal(statusOf(base), RUN_STATUS.RUNNING);
  assert.equal(statusOf({ ...base, paused: true }), RUN_STATUS.PAUSED);
  const done = {
    ...base,
    nodes: [applyReport(toRunning(base.nodes[0]), { status: 'completed', summary: 'ok', outputs: {}, at: 1 }, { at: 1 })],
  };
  assert.equal(statusOf(done), RUN_STATUS.DONE);
});

test('findNode：按 id 找节点，不存在返回 null', () => {
  const run = makeRun([input('n-1')]);
  assert.equal(findNode(run, 'n-1').id, 'n-1');
  assert.equal(findNode(run, 'n-404'), null);
});

test('节点数上限：超过 LIMITS.MAX_NODES 整批拒绝', () => {
  const many = [];
  for (let index = 0; index < LIMITS.MAX_NODES + 1; index += 1) {
    many.push(input(`n-${index}`, { scope: [`dir-${index}/file.js`] }));
  }
  assert.throws(() => validateNodes(many), /节点太多/u);
});

test('run.mode：manual 不自动推进，checkpoint / auto 自动推进', () => {
  const base = makeRun([input('n-1')]);
  assert.equal(RUN_MODE.MANUAL, 'manual');
  // autoAdvances 在 graph 里导出，但这里只断言枚举取值即可（行为由 engine 测试覆盖）。
  assert.deepEqual(Object.values(RUN_MODE).sort(), ['auto', 'checkpoint', 'manual']);
  assert.equal(base.mode, RUN_MODE.CHECKPOINT, '默认 checkpoint：跑一个停一个等人/模型推进');
});
