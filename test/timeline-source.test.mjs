/**
 * 时间线计划事实源（2.1.0）的单元测试。
 *
 * 覆盖四态 + 节流 + 提醒器 + 渲染：
 *
 * 1. **有树**：`stateOf()` 返回树 → 快照给出树/任务/计数/活跃树/未处理留言；
 * 2. **无树**：`stateOf()` 返回空 `view` → `hasPlan: false` + 下一步动作（教它建树）；
 * 3. **服务缺失**：`getService('timeline')` 返回 undefined → fail-open（`available:false`，不抛）；
 * 4. **读取抛错**：`stateOf()` 抛 → fail-open + 只记一次日志（不刷屏）；
 * 5. **节流**：TTL 内不重复调用 `stateOf()`，`invalidate()` 后立刻重读；
 * 6. **`available()===false`**：按不可用降级（与时间线自己的 guidance 口径一致）；
 * 7. **todo 退回**：`planFromTodo()` 产出**同一形状**的快照；
 * 8. **渲染**：有树给计划、无树给下一步、未知（不可用且非服务缺失）不回话；
 * 9. **提醒器**：无树时提醒一次、有树不提醒、时间线不可用不提醒。
 *
 * 这些断言都钉在**行为**上（返回值），不是实现细节——所以将来时间线内部改形状时，
 * 只有 `normalizeTimelinePlan()` 一处需要跟着改。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_PLAN_TTL_MS,
  PLAN_REMINDER_TEXT,
  PLAN_SOURCE,
  TIMELINE_TOOL_NAMES,
  createPlanReminder,
  createTimelineSource,
  emptyPlan,
  isTimelineTool,
  normalizeTimelinePlan,
  planFromTodo,
  renderPlanContext,
} from '../lib/timeline-source.js';

/** 造一个会话对象（时间线只读 `session.id`）。 */
const sessionOf = (id = 'session-root') => ({ id });

/**
 * 造一棵时间线树（形状照 `records.ts` 的 `treeSchema`）。
 *
 * @param {object} [options] - 覆盖项。
 * @returns {object} `view.trees[]` 的一项。
 */
function treeOf({
  id = 'tree-1',
  title = '交付 v2.1.0',
  tasks = [
    { id: 't-1', parent: null, title: '写实现', status: 'done', done: [1, 1], priority: null },
    { id: 't-2', parent: null, title: '写测试', status: 'active', done: [0, 1], priority: 'P1' },
    { id: 't-3', parent: null, title: '更新文档', status: 'pending', done: [0, 1], priority: null },
  ],
} = {}) {
  return {
    id,
    title,
    description: '',
    createdAt: 1,
    tasks: tasks.map((task) => ({
      description: '',
      timeShare: 1,
      remaining: null,
      mode: 'serial',
      note: '',
      details: '',
      createdAt: 1,
      updatedAt: 2,
      ...task,
    })),
  };
}

/** 造 `stateOf()` 的返回值。 */
const stateOf = ({ trees = [treeOf()], activeTreeId = 'tree-1', annotations = [] } = {}) => ({
  view: { trees, annotations, activeTreeId, reports: [], error: null },
});

test('isTimelineTool：只认时间线五件（决定"要不要让计划缓存失效"）', () => {
  assert.deepEqual([...TIMELINE_TOOL_NAMES], ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply']);
  for (const name of TIMELINE_TOOL_NAMES) assert.equal(isTimelineTool(name), true, name);
  for (const name of ['todo_write', 'subagent', '', undefined, 1]) assert.equal(isTimelineTool(name), false, String(name));
});

test('normalizeTimelinePlan：有树时给出树 / 任务 / 计数 / 活跃树 / 未处理留言', () => {
  const plan = normalizeTimelinePlan(
    stateOf({
      annotations: [
        { id: 'a-1', target: { kind: 'tree', tree: 'tree-1' }, text: '看下', createdAt: 1, reply: null },
        { id: 'a-2', target: { kind: 'tree', tree: 'tree-1' }, text: '已回', createdAt: 1, reply: { text: 'ok', createdAt: 2 } },
      ],
    }),
    { sessionId: 'session-root', at: 1000 },
  );
  assert.equal(plan.source, PLAN_SOURCE.TIMELINE);
  assert.equal(plan.available, true);
  assert.equal(plan.hasPlan, true);
  assert.equal(plan.sessionId, 'session-root');
  assert.equal(plan.at, 1000);
  assert.equal(plan.activeTreeId, 'tree-1');
  assert.equal(plan.trees.length, 1);
  assert.equal(plan.trees[0].active, true);
  // 1 done / 1 active / 1 pending ⇒ 2 项未完成
  assert.deepEqual(plan.counts, { trees: 1, total: 3, done: 1, unfinished: 2, active: 1, blocked: 0, paused: 0, pending: 1 });
  assert.equal(plan.openAnnotations, 1, '只数"还没回复"的留言');
  // 任务被归一化成统一形状（`open` 决定"算不算未完成"）。
  const active = plan.trees[0].tasks.find((task) => task.id === 't-2');
  assert.equal(active.status, 'active');
  assert.equal(active.priority, 'P1');
  assert.equal(active.open, true);
  assert.equal(plan.trees[0].tasks.find((task) => task.id === 't-1').open, false, 'done 不算未完成');
  // items 与旧 todo 快照等价（标题 + 状态）。
  assert.deepEqual(plan.items.map((item) => item.status), ['done', 'active', 'pending']);
  assert.equal(plan.nextAction, '', '有树时不需要"去建树"的下一步');
});

test('normalizeTimelinePlan：retired 任务不进计数、也不进 items', () => {
  const plan = normalizeTimelinePlan(stateOf({
    trees: [treeOf({
      tasks: [
        { id: 't-1', parent: null, title: '还在', status: 'pending', done: [0, 1], priority: null },
        { id: 't-9', parent: null, title: '被回收', status: 'retired', done: [0, 1], priority: null },
      ],
    })],
  }));
  assert.equal(plan.counts.total, 2, 'total 是树里的任务数');
  assert.equal(plan.counts.unfinished, 1, 'retired 不算未完成');
  assert.deepEqual(plan.items.map((item) => item.content), ['还在'], 'retired 不进旧口径 items');
});

test('normalizeTimelinePlan：无树时 hasPlan=false 并给出下一步动作', () => {
  const plan = normalizeTimelinePlan(stateOf({ trees: [], activeTreeId: null }), { sessionId: 's' });
  assert.equal(plan.hasPlan, false);
  assert.equal(plan.available, true);
  assert.equal(plan.counts.trees, 0);
  assert.match(plan.nextAction, /timeline_tree/u, '下一步必须点名 timeline_tree');
});

test('normalizeTimelinePlan：脏数据不抛（tasks 非数组 / 任务缺 id）', () => {
  const plan = normalizeTimelinePlan({ view: { trees: [{ id: 'tree-x', title: 't', tasks: 'nope' }, { title: '缺 id' }, null] } });
  assert.equal(plan.trees.length, 1, '只保留形状合法的树');
  assert.equal(plan.trees[0].tasks.length, 0);
  assert.deepEqual(normalizeTimelinePlan(undefined).trees, [], 'undefined 也不抛');
});

test('createTimelineSource：有树时读出快照（服务缺失 / 抛错见下）', () => {
  const source = createTimelineSource({
    getService: () => ({ available: () => true, stateOf: () => stateOf() }),
    now: () => 5000,
  });
  const plan = source.read(sessionOf());
  assert.equal(plan.available, true);
  assert.equal(plan.hasPlan, true);
  assert.equal(plan.cached, false);
  assert.equal(plan.at, 5000);
  assert.equal(source.status().misses, 1);
});

test('createTimelineSource：服务缺失 → fail-open（available:false，不抛，只记一次）', () => {
  const logs = [];
  const source = createTimelineSource({
    getService: () => undefined,
    logger: { debug: (...args) => logs.push(args.join(' ')) },
  });
  for (let i = 0; i < 3; i += 1) {
    const plan = source.read(sessionOf('session-a'));
    assert.equal(plan.available, false);
    assert.equal(plan.reason, 'service-missing');
    assert.equal(plan.hasPlan, false);
  }
  // 3 次读但只记一次日志（脚本每步都读，刷屏等于没有日志）。
  assert.equal(logs.filter((line) => line.includes('没有 timeline 服务')).length, 1);
  // 失败也会缓存：热路径里每步重试一次"读不到"没有意义（`invalidate()` 会清掉），
  // 所以只有第一次计入 `unavailable`，后两次是缓存命中。
  assert.equal(source.status().unavailable, 1, '失败结论只探测一次');
  assert.equal(source.status().hits, 2, '后两次命中缓存');
});

test('createTimelineSource：stateOf 抛错 → fail-open 且只记一次 warn', () => {
  const warns = [];
  const source = createTimelineSource({
    getService: () => ({ available: () => true, stateOf: () => { throw new Error('boom'); } }),
    logger: { warn: (...args) => warns.push(args.join(' ')) },
  });
  const plan = source.read(sessionOf('session-b'));
  assert.equal(plan.available, false);
  assert.equal(plan.reason, 'read-failed');
  source.read(sessionOf('session-b'));
  assert.equal(warns.filter((line) => line.includes('读时间线状态失败')).length, 1, '同一原因只记一次');
  assert.equal(source.status().failures, 1, '第二次命中缓存，不再计入失败');
});

test('createTimelineSource：available()===false 时按不可用降级（与时间线 guidance 同口径）', () => {
  const source = createTimelineSource({
    getService: () => ({ available: () => false, stateOf: () => stateOf() }),
  });
  const plan = source.read(sessionOf('session-c'));
  assert.equal(plan.available, false);
  assert.equal(plan.reason, 'not-available');
  assert.equal(plan.hasPlan, false);
});

test('createTimelineSource：available() 抛错时按可用处理（不能因为一个探测丢计划）', () => {
  const source = createTimelineSource({
    getService: () => ({
      available: () => { throw new Error('probe failed'); },
      stateOf: () => stateOf(),
    }),
  });
  const plan = source.read(sessionOf('session-d'));
  assert.equal(plan.available, true);
  assert.equal(plan.hasPlan, true);
});

test('createTimelineSource：节流——TTL 内复用快照，invalidate() 后立刻重读', () => {
  let calls = 0;
  let clock = 1000;
  const source = createTimelineSource({
    getService: () => ({
      available: () => true,
      stateOf: () => {
        calls += 1;
        return stateOf();
      },
    }),
    now: () => clock,
  });
  const session = sessionOf('session-e');
  source.read(session);
  assert.equal(calls, 1);
  clock += DEFAULT_PLAN_TTL_MS - 1;
  const cached = source.read(session);
  assert.equal(calls, 1, 'TTL 内不重复读');
  assert.equal(cached.cached, true);
  assert.equal(cached.ageMs, DEFAULT_PLAN_TTL_MS - 1);
  // 时间线工具写入后必须立刻看到新状态。
  source.invalidate('session-e');
  source.read(session);
  assert.equal(calls, 2, 'invalidate 后立刻重读');
  // TTL 过期也会重读。
  clock += DEFAULT_PLAN_TTL_MS + 1;
  source.read(session);
  assert.equal(calls, 3);
  assert.equal(source.status().hits >= 1, true);
});

test('createTimelineSource：没有会话 id 时不碰服务', () => {
  let touched = 0;
  const source = createTimelineSource({
    getService: () => { touched += 1; return { available: () => true, stateOf: () => stateOf() }; },
  });
  const plan = source.read(undefined);
  assert.equal(plan.reason, 'no-session');
  assert.equal(touched, 0);
});

test('createTimelineSource：可注入自定义 TTL（0 = 每次重读）', () => {
  let calls = 0;
  const source = createTimelineSource({
    getService: () => ({ available: () => true, stateOf: () => { calls += 1; return stateOf(); } }),
    ttlMs: 0,
  });
  source.read(sessionOf('s'));
  source.read(sessionOf('s'));
  assert.equal(calls, 2);
  assert.equal(source.status().ttlMs, 0);
});

test('planFromTodo：旧 todo 快照转换成同一形状（source=todo）', () => {
  const plan = planFromTodo({ items: [{ content: '写测试', status: 'in_progress' }, { content: '跑一遍', status: 'pending' }] }, { sessionId: 's', at: 7 });
  assert.equal(plan.source, PLAN_SOURCE.TODO);
  assert.equal(plan.hasPlan, true);
  assert.equal(plan.trees.length, 1);
  assert.equal(plan.counts.total, 2);
  // 旧 todo 的状态词与时间线不同：未知状态归一化成 pending（不让一个脏状态把计划读崩）。
  assert.equal(plan.trees[0].tasks[0].status, 'pending');
  assert.deepEqual(plan.items.map((item) => item.content), ['写测试', '跑一遍']);
  assert.equal(plan.at, 7);
});

test('planFromTodo：没有内容时返回空快照（source=none，不伪造计划）', () => {
  for (const todo of [undefined, {}, { items: [] }, { items: [{ content: '   ' }] }]) {
    const plan = planFromTodo(todo, { sessionId: 's' });
    assert.equal(plan.source, PLAN_SOURCE.NONE);
    assert.equal(plan.hasPlan, false);
  }
});

test('emptyPlan：形状稳定（消费方只认一套字段）', () => {
  const plan = emptyPlan({ reason: 'x', sessionId: 's', at: 1 });
  assert.equal(plan.source, PLAN_SOURCE.NONE);
  assert.equal(plan.available, null);
  assert.equal(plan.reason, 'x');
  assert.equal(plan.hasPlan, false);
  assert.deepEqual(plan.trees, []);
  assert.deepEqual(plan.items, []);
  assert.equal(typeof plan.counts, 'object');
});

test('renderPlanContext：有树时给计划 + 当前树 + 未完成任务（按优先级）', () => {
  const plan = normalizeTimelinePlan(stateOf({
    trees: [treeOf({
      tasks: [
        { id: 't-1', parent: null, title: '低优先级', status: 'pending', done: [0, 1], priority: 'P3' },
        { id: 't-2', parent: null, title: '高优先级', status: 'active', done: [0, 1], priority: 'P0' },
        { id: 't-3', parent: null, title: '已完成', status: 'done', done: [1, 1], priority: null },
      ],
    })],
  }));
  const text = renderPlanContext(plan);
  assert.match(text, /【时间线·计划】/u);
  assert.match(text, /当前树「交付 v2\.1\.0」/u);
  assert.match(text, /\[P0\].*高优先级/u);
  // P0 排在 P3 之前。
  assert.ok(text.indexOf('高优先级') < text.indexOf('低优先级'), '未完成任务按优先级排序');
  assert.ok(!text.includes('已完成'), '已完成任务不列（它不是"下一步"）');
  assert.match(text, /Timeline: tree=<id>; tasks=<ids>/u, '派活要带 timeline 引用');
});

test('renderPlanContext：无树时给"先建树"的下一步（这是"积极使用"的确定性兜底）', () => {
  const plan = normalizeTimelinePlan(stateOf({ trees: [], activeTreeId: null }));
  const text = renderPlanContext(plan);
  assert.match(text, /【时间线·未建树】/u);
  assert.match(text, /timeline_tree/u);
  assert.match(text, /todo_write/u, '要明确说明 todo_write 不存在');
});

test('renderPlanContext：不可用时不猜也不教（三种原因都返回空串，fail-open 不占上下文）', () => {
  // 服务缺失是**部署级事实**：`createTimelineSource` 已记一次日志，每轮再往上下文里写一遍
  // 只是噪音（模型对它无能为力）。非活会话 / 读失败同理——不知道有没有树，猜就会给错指令。
  const missing = createTimelineSource({ getService: () => undefined });
  assert.equal(renderPlanContext(missing.read(sessionOf('s'))), '');
  const readFailed = createTimelineSource({ getService: () => ({ available: () => true, stateOf: () => { throw new Error('x'); } }) });
  assert.equal(renderPlanContext(readFailed.read(sessionOf('s'))), '', '读失败时不知道有没有树，不猜也不教');
  const notAvailable = createTimelineSource({ getService: () => ({ available: () => false, stateOf: () => stateOf() }) });
  assert.equal(renderPlanContext(notAvailable.read(sessionOf('s'))), '', '非活会话不注入');
  assert.equal(renderPlanContext(emptyPlan({ reason: 'no-session' })), '');
});

test('renderPlanContext：有未处理留言时给读取/回复入口', () => {
  const plan = normalizeTimelinePlan(stateOf({
    annotations: [{ id: 'a-1', target: { kind: 'tree', tree: 'tree-1' }, text: '看下', createdAt: 1, reply: null }],
  }));
  const text = renderPlanContext(plan);
  assert.match(text, /1 条未处理留言/u);
  assert.match(text, /timeline_read/u);
  assert.match(text, /timeline_reply/u);
});

test('renderPlanContext：maxChars 截断时有显式标记（不静默截）', () => {
  const plan = normalizeTimelinePlan(stateOf());
  const text = renderPlanContext(plan, { maxChars: 40 });
  assert.ok(text.length <= 40 + '…（计划快照已截断）'.length + 2);
  assert.match(text, /计划快照已截断/u);
});

test('createPlanReminder：无树提醒一次；有树 / 时间线不可用 / 无 planSource 都不提醒', () => {
  const planSource = { read: () => normalizeTimelinePlan(stateOf({ trees: [], activeTreeId: null })) };
  const reminder = createPlanReminder({ planSource });
  const session = sessionOf('session-r');
  assert.equal(reminder.shouldRemind(session), true, '无树 → 提醒');
  reminder.markReminded('session-r');
  assert.equal(reminder.shouldRemind(session), false, '同一会话只提醒一次');
  reminder.forget('session-r');
  assert.equal(reminder.shouldRemind(session), true, 'forget 后可再次提醒');

  const withTree = createPlanReminder({ planSource: { read: () => normalizeTimelinePlan(stateOf()) } });
  assert.equal(withTree.shouldRemind(session), false, '有树不提醒');

  const unavailable = createPlanReminder({ planSource: { read: () => emptyPlan({ reason: 'service-missing' }) } });
  assert.equal(unavailable.shouldRemind(session), false, '时间线不可用时不提醒（建不了树）');

  assert.equal(createPlanReminder().shouldRemind(session), false, '没有 planSource 时静默');
});

test('createPlanReminder：read 抛错时静默（提醒器绝不能把派发弄挂）', () => {
  const reminder = createPlanReminder({ planSource: { read: () => { throw new Error('boom'); } } });
  assert.equal(reminder.shouldRemind(sessionOf('s')), false);
});

test('PLAN_REMINDER_TEXT：可执行且不教 todo_write', () => {
  assert.match(PLAN_REMINDER_TEXT, /timeline_tree/u);
  // 提醒里要明说它不可用；反引号是 Markdown 包裹，用碎片拼接避免断言自己被 grep 命中。
  assert.ok(PLAN_REMINDER_TEXT.includes(['`todo_write`', ' 在本模式不存在'].join('')), PLAN_REMINDER_TEXT);
});
