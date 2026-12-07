/**
 * `lib/sync.js` 的测试（9.0.0 收窄后的纯函数面）。
 *
 * 7.x 的同步看板、计划镜像、长会话体检、淘汰告警都随"任务登记册成为唯一事实源"删除了，
 * 所以原来的大文件按契约 §13 重写：只测**仍然被 agent 层与工具层调用**的纯函数。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DELEGATION_CHANNELS,
  PENDING_DISPATCH_GRACE_MS,
  buildPendingDispatchAdvisory,
  findScopeConflicts,
  isTaskInFlight,
  knownLeadRoles,
  parseTicketStatusMarker,
  pendingDispatchTasks,
  recordDelegation,
  recordLeadRole,
  renderExecutorBoard,
} from '../lib/sync.js';

/** 造一条任务记录（只填判定用到的字段）。 */
function makeTask(overrides = {}) {
  return {
    id: 't-1',
    state: 'queued',
    legacy: false,
    createdAt: 1_000,
    assignment: { dispatchedAt: null, report: null },
    writeScopes: [],
    ...overrides,
  };
}

const NOW = 10 * 60 * 1000;

test('常量：通道枚举与宽限期符合契约', () => {
  assert.deepEqual({ ...DELEGATION_CHANNELS }, { TEAM: 'team', ONE_SHOT: 'one-shot' });
  assert.equal(PENDING_DISPATCH_GRACE_MS, 2 * 60 * 1000);
});

// ---------------------------------------------------------- 建单未派 ---

test('建单未派：超过宽限且从未派发 → 命中', () => {
  const rows = pendingDispatchTasks([makeTask({ createdAt: NOW - PENDING_DISPATCH_GRACE_MS - 1 })], { now: NOW });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 't-1');
});

test('建单未派：宽限内不报（刚建的单可能下一步就派）', () => {
  assert.deepEqual(pendingDispatchTasks([makeTask({ createdAt: NOW - 1000 })], { now: NOW }), []);
});

test('建单未派：派过的、终态的、等外部输入的、legacy 的都不报', () => {
  const rows = pendingDispatchTasks([
    makeTask({ id: 't-1', assignment: { dispatchedAt: NOW - 5 * 60 * 1000 } }),
    makeTask({ id: 't-2', state: 'done' }),
    makeTask({ id: 't-3', state: 'cancelled' }),
    makeTask({ id: 't-4', state: 'waiting_person' }),
    makeTask({ id: 't-5', state: 'blocked' }),
    makeTask({ id: 't-6', legacy: true }),
    makeTask({ id: 't-7', createdAt: NaN }),
  ], { now: NOW });
  assert.deepEqual(rows, []);
});

test('建单未派：非数组/脏数据安全返回空数组', () => {
  assert.deepEqual(pendingDispatchTasks(undefined, { now: NOW }), []);
  assert.deepEqual(pendingDispatchTasks([null, 'x', { id: '' }], { now: NOW }), []);
});

test('1.87.4：依赖未完成的单不催（派发门禁会拒，催了也消不掉）', () => {
  const tasks = [
    makeTask({ id: 't-1', state: 'working', assignment: { dispatchedAt: NOW - 5 * 60 * 1000 }, createdAt: NOW - 10 * 60 * 1000 }),
    makeTask({ id: 't-2', deps: ['t-1'], createdAt: NOW - 10 * 60 * 1000 }),
    makeTask({ id: 't-3', deps: ['t-9'], createdAt: NOW - 10 * 60 * 1000 }),
    makeTask({ id: 't-4', state: 'done' }),
    makeTask({ id: 't-5', deps: ['t-4'], createdAt: NOW - 10 * 60 * 1000 }),
  ];
  const rows = pendingDispatchTasks(tasks, { now: NOW });
  // t-2 的依赖可见且仍在跑 → 不催；t-3 的依赖读不到（生产形态里等于已结束）→ 按已完成处理，照常催；
  // t-5 的依赖 done（在数组里是终态，生产形态里不会出现）→ 催。
  assert.deepEqual(rows.map((row) => row.id), ['t-3', 't-5']);
  assert.equal(buildPendingDispatchAdvisory(tasks, { now: NOW }).includes('t-2'), false, '依赖未完成的 t-2 不该被点名');
});

test('1.87.4：生产形态（includeEnded:false，已完成的依赖不在数组里）仍要能提醒', () => {
  // supervisor.readTasks() 只读未结束任务：t-1 已 done → 不在数组里，不能因此把 t-2 永远压掉。
  const activeOnly = [makeTask({ id: 't-2', deps: ['t-1'], createdAt: NOW - 10 * 60 * 1000 })];
  assert.deepEqual(pendingDispatchTasks(activeOnly, { now: NOW }).map((row) => row.id), ['t-2']);
  // 依赖仍在跑（在数组里）→ 不催。
  const withRunning = [
    makeTask({ id: 't-1', state: 'working', assignment: { dispatchedAt: NOW - 60 * 1000 } }),
    makeTask({ id: 't-2', deps: ['t-1'], createdAt: NOW - 10 * 60 * 1000 }),
  ];
  assert.deepEqual(pendingDispatchTasks(withRunning, { now: NOW }).map((row) => row.id), []);
});

test('建单未派提醒：点名任务 + 给出派发动作；无命中返回空串', () => {
  assert.equal(buildPendingDispatchAdvisory([], { now: NOW }), '');
  const text = buildPendingDispatchAdvisory([
    makeTask({ id: 't-11', createdAt: NOW - 10 * 60 * 1000 }),
    makeTask({ id: 't-12', createdAt: NOW - 10 * 60 * 1000 }),
  ], { now: NOW });
  assert.ok(text.includes('建单未派'), text);
  assert.ok(text.includes('2 张任务已建但未派'), text);
  assert.ok(text.includes('t-11、t-12'), text);
  assert.ok(text.includes('send_message'), text);
  assert.ok(text.includes('[ticket:<id>]'), text);
});

test('建单未派提醒：超过 4 张时只点名前 4 张并给总数', () => {
  const tasks = Array.from({ length: 6 }, (_, index) => makeTask({ id: `t-${index + 1}`, createdAt: NOW - 10 * 60 * 1000 }));
  const text = buildPendingDispatchAdvisory(tasks, { now: NOW });
  assert.ok(text.includes('等 6 张'), text);
  assert.ok(text.includes('t-4'), text);
  assert.ok(!text.includes('t-5'), '第 5 张不该被点名（超出展示上限）');
});

// ---------------------------------------------------------- 作用域冲突 ---

test('作用域冲突：同一文件命中；目录与它下面的文件命中', () => {
  const pairs = findScopeConflicts([
    { id: 't-1', writeScopes: ['src/a.mjs'] },
    { id: 't-2', writeScopes: ['src/a.mjs', 'other/'] },
    { id: 't-3', writeScopes: ['src/'] },
  ]);
  const keys = pairs.map((pair) => `${pair.a}/${pair.b}`).sort();
  assert.deepEqual(keys, ['t-1/t-2', 't-1/t-3', 't-2/t-3']);
  const first = pairs.find((pair) => pair.a === 't-1' && pair.b === 't-2');
  assert.deepEqual(first.paths, ['src/a.mjs']);
});

test('作用域冲突：目录与目录的嵌套不算（大目录声明太常见）', () => {
  assert.deepEqual(findScopeConflicts([
    { id: 't-1', writeScopes: ['src/'] },
    { id: 't-2', writeScopes: ['src/deep/'] },
  ]), []);
});

test('作用域冲突：兼容旧字段 scope，且忽略空路径', () => {
  const pairs = findScopeConflicts([
    { id: 't-1', scope: ['docs/readme.md', ''] },
    { id: 't-2', scope: ['docs/readme.md'] },
    { id: 't-3', writeScopes: [] },
    null,
  ]);
  assert.equal(pairs.length, 1);
  assert.deepEqual(pairs[0].paths, ['docs/readme.md']);
});

test('作用域冲突：非数组输入返回空数组', () => {
  assert.deepEqual(findScopeConflicts(undefined), []);
  assert.deepEqual(findScopeConflicts([{ id: 't-1' }, { id: '', writeScopes: ['x'] }]), []);
});

// ------------------------------------------------------------ 在飞判定 ---

test('在飞：working 且未报 ready → true；ready / 终态 / 其它 → false', () => {
  assert.equal(isTaskInFlight(makeTask({ state: 'working', assignment: { report: 'progress' } })), true);
  assert.equal(isTaskInFlight(makeTask({ state: 'working', assignment: { report: null } })), true);
  assert.equal(isTaskInFlight(makeTask({ state: 'working', assignment: { report: 'ready' } })), false);
  assert.equal(isTaskInFlight(makeTask({ state: 'waiting_person' })), false);
  assert.equal(isTaskInFlight(makeTask({ state: 'done' })), false);
  assert.equal(isTaskInFlight(null), false);
});

// ---------------------------------------------------------- 任务板 marker ---

test('任务板 marker：读出 [commander:status=...]，大小写不敏感，读不到返回空串', () => {
  assert.equal(parseTicketStatusMarker('[ticket:t-1] [commander:status=waiting] 说明'), 'waiting');
  assert.equal(parseTicketStatusMarker('前缀 [Commander:Status=BLOCKED]'), 'blocked');
  assert.equal(parseTicketStatusMarker('没有 marker'), '');
  assert.equal(parseTicketStatusMarker(''), '');
  assert.equal(parseTicketStatusMarker(undefined), '');
});

// ------------------------------------------------------------ 执行者看板 ---

test('执行者看板：L2 子智能体只给三条行为约束', () => {
  const text = renderExecutorBoard({ depth: 2, members: [], selfRunning: true });
  assert.ok(text.includes('L2 子智能体'), text);
  assert.ok(text.includes('不再向下派'), text);
  assert.ok(text.includes('不等待'), text);
  assert.ok(!text.includes('派 2-3 条'), 'L2 不该被建议再派下级');
});

test('执行者看板：小组长还没有下级时提示先拆再扇出；不在跑则什么都不说', () => {
  const text = renderExecutorBoard({ depth: 1, members: [], selfRunning: true });
  assert.ok(text.includes('还没有派下级'), text);
  assert.ok(text.includes('先拆再扇出'), text);
  assert.equal(renderExecutorBoard({ depth: 1, members: [], selfRunning: false }), '');
});

test('执行者看板：有下级且 0 个在跑 → 明确建议现在并行派 2-3 条', () => {
  const members = [
    { name: 'a', depth: 1, status: 'inactive' },
    { name: 'b', depth: 1, status: 'inactive' },
  ];
  const text = renderExecutorBoard({ depth: 1, members, selfRunning: true });
  assert.ok(text.includes('下级 2 人：0 个在跑'), text);
  assert.ok(text.includes('现在派 2-3 条'), text);
  assert.ok(text.includes('收齐下级再报 ready'), text);
});

test('执行者看板：有在跑的下级时不再催并行，但仍提醒不等待', () => {
  const members = [
    { name: 'a', depth: 1, status: 'running' },
    { name: 'b', depth: 1, status: 'inactive' },
  ];
  const text = renderExecutorBoard({ depth: 1, members, selfRunning: true });
  assert.ok(text.includes('1 个在跑'), text);
  assert.ok(!text.includes('现在派 2-3 条'), text);
  assert.ok(text.includes('不等待、不轮询'), text);
});

test('执行者看板：深度 2 的子级行不计入"下级"（只看 depth === 1）', () => {
  const text = renderExecutorBoard({
    depth: 1,
    members: [{ name: 'grandchild', depth: 2, status: 'running' }],
    selfRunning: true,
  });
  assert.ok(text.includes('还没有派下级'), text);
});

// ------------------------------------------------- 会话运行时：角色与派发 ---

test('小组长定位：记录后可读回 Map；空值/脏值不记', () => {
  const runtime = {};
  recordLeadRole(runtime, 'login-lead', '登录页改造');
  recordLeadRole(runtime, '', '空名字');
  recordLeadRole(runtime, 'x', '');
  recordLeadRole(null, 'y', 'z');
  const roles = knownLeadRoles(runtime);
  assert.equal(roles.size, 1);
  assert.equal(roles.get('login-lead'), '登录页改造');
  assert.equal(knownLeadRoles(undefined).size, 0);
});

test('派发计数：按目标累加；未给目标不记；非法通道不记', () => {
  const runtime = {};
  recordDelegation(runtime, DELEGATION_CHANNELS.TEAM, 'subagent', 'login-lead');
  recordDelegation(runtime, DELEGATION_CHANNELS.TEAM, 'subagent', 'login-lead');
  recordDelegation(runtime, DELEGATION_CHANNELS.ONE_SHOT, 'subagent_x', 'x-lead');
  recordDelegation(runtime, DELEGATION_CHANNELS.TEAM, 'subagent', '');
  recordDelegation(runtime, 'other', 'subagent', 'y-lead');
  assert.deepEqual(runtime.dispatchTargets, { 'login-lead': 2, 'x-lead': 1 });
  recordDelegation(null, DELEGATION_CHANNELS.TEAM, 'subagent', 'z');
});
