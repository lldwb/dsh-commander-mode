/**
 * 任务登记册纯函数（`lib/task-register.js`）的测试。
 *
 * 这一层要证明的是"**状态可推导、视图可序列化**"：
 * - 七态 / 六态映射与合法迁移；
 * - 每次变换都返回新对象（不篡改入参）、历史有界；
 * - 依赖存在性/环、验收判据、证据去重；
 * - `taskView()` 是 JSON-lossless（dsh-tools 的 `snapshotJsonValue` 会拒绝 undefined）。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EVIDENCE_KINDS,
  OPEN_STATES,
  PRIORITIES,
  REPORT_STATES,
  TASK_LIMITS,
  TASK_STATE,
  TERMINAL_STATES,
  VERIFIABLE_EVIDENCE_KINDS,
  activeTaskCount,
  addEvidence,
  applyAcceptanceResults,
  applyAssignment,
  applyDependencies,
  applyReport,
  applyState,
  attachBoardSource,
  clearBlocker,
  createTaskRecord,
  findTask,
  hasVerifiableEvidence,
  isOpenTask,
  isStalled,
  isTerminalTask,
  isValidTransition,
  isVerifiableEvidence,
  markConfirmed,
  missingAcceptance,
  needsPerson,
  normalizeAcceptance,
  pruneTasks,
  sanitizeTaskRecord,
  setBlocker,
  setNextAction,
  setOwner,
  settleAssignment,
  taskSummary,
  taskView,
  taskViews,
  tasksOfSession,
  unmetDependencies,
} from '../lib/task-register.js';

/** 固定时间。 */
const T0 = 1_700_000_000_000;

/** 建一条基线任务。 */
function task(overrides = {}) {
  return {
    ...createTaskRecord({
      id: 't-1',
      sessionId: 's-1',
      title: '实现登录',
      objective: '把登录流程做完',
      acceptance: ['能登录', '失败有提示'],
      scope: ['lib/auth.js'],
      at: T0,
    }),
    ...overrides,
  };
}

/** 递归断言"没有 undefined / 函数 / 环"。 */
function assertLossless(value, path = '$') {
  if (value === undefined) assert.fail(`${path} 是 undefined（工具返回会被 snapshotJsonValue 拒绝）`);
  if (typeof value === 'function') assert.fail(`${path} 是函数`);
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertLossless(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) assertLossless(item, `${path}.${key}`);
  }
}

test('常量：七态 / 终态 / 六态映射 / 证据种类 / 优先级', () => {
  assert.deepEqual(Object.values(TASK_STATE), ['queued', 'working', 'waiting_person', 'blocked', 'failed', 'done', 'cancelled']);
  assert.deepEqual([...TERMINAL_STATES], ['done', 'cancelled']);
  assert.equal(OPEN_STATES.length, 5);
  assert.deepEqual(REPORT_STATES, {
    progress: 'working',
    waiting: 'waiting_person',
    ready: 'waiting_person',
    blocked: 'blocked',
    failed: 'failed',
    dropped: 'cancelled',
  });
  assert.deepEqual([...EVIDENCE_KINDS], ['commit', 'test', 'file', 'review', 'legacy-ticket', 'note']);
  assert.ok(!VERIFIABLE_EVIDENCE_KINDS.includes('note'), 'note 不可回查');
  assert.deepEqual([...PRIORITIES], ['high', 'normal', 'low']);
  assert.equal(TASK_LIMITS.MAX_ACCEPTANCE, 40);
  assert.equal(TASK_LIMITS.MAX_HISTORY, 20);
  assert.equal(TASK_LIMITS.DONE_RETENTION_MS, 14 * 24 * 60 * 60 * 1000);
});

test('normalizeAcceptance：字符串数组 → ac-N（pending）；对象数组保留状态', () => {
  const strings = normalizeAcceptance(['A', ' B ', '', 'A'], { at: T0 });
  assert.deepEqual(strings.map((item) => item.id), ['ac-1', 'ac-2', 'ac-3']);
  assert.deepEqual(strings.map((item) => item.text), ['A', 'B', 'A']);
  assert.ok(strings.every((item) => item.state === 'pending' && Array.isArray(item.evidenceRefs)));

  const objects = normalizeAcceptance([{ text: 'X', state: 'pass' }, { text: 'Y' }], { at: T0 });
  assert.equal(objects[0].state, 'pass');
  assert.equal(objects[1].state, 'pending');
});

test('createTaskRecord：默认形状（queued / 空 owner / attempts 0 / history created）', () => {
  const record = task();
  assert.equal(record.state, 'queued');
  assert.deepEqual(record.owner, { sessionId: null, name: null, alive: null });
  assert.equal(record.assignment.attempts, 0);
  assert.equal(record.assignment.report, null);
  assert.deepEqual(record.writeScopes, ['lib/auth.js']);
  assert.deepEqual(record.sources, { boardTaskId: null, boardRevision: 0, goalRev: 0 });
  assert.equal(record.legacy, false);
  assert.equal(record.requires_human_confirm, false);
  assert.equal(record.history[0].kind, 'created');
  assert.equal(record.createdAt, T0);
});

test('sanitizeTaskRecord：缺 id/sessionId/title → null；未知状态回退 queued；长字段截断', () => {
  assert.equal(sanitizeTaskRecord(null), null);
  assert.equal(sanitizeTaskRecord({ id: 't-1' }), null);
  assert.equal(sanitizeTaskRecord({ id: 't-1', sessionId: 's-1' }), null);
  const clean = sanitizeTaskRecord({
    id: 't-1',
    sessionId: 's-1',
    title: 'T',
    state: 'nonsense',
    priority: 'urgent',
    title2: 'ignore',
  });
  assert.equal(clean.state, 'queued');
  assert.equal(clean.priority, 'normal');
  const long = sanitizeTaskRecord({ id: 't-2', sessionId: 's', title: 'x'.repeat(500), objective: 'y'.repeat(9000) });
  assert.equal(long.title.length, 200);
  assert.equal(long.objective.length, 4000);
});

test('applyState：非终态互转；→done 结束；终态不可改；未知状态抛错', () => {
  const original = task();
  const working = applyState(original, 'working', { at: T0 + 1 });
  assert.equal(working.state, 'working');
  assert.equal(original.state, 'queued', '不修改入参');

  const done = applyState(working, 'done', { reason: '验收通过', summary: 'ok', at: T0 + 2 });
  assert.equal(done.state, 'done');
  assert.equal(done.endedAt, T0 + 2);
  assert.equal(done.endReason, '验收通过');
  assert.ok(done.history.some((entry) => entry.kind === 'state' && entry.to === 'done'));

  assert.throws(() => applyState(done, 'working'), /已结束/u);
  assert.throws(() => applyState(original, 'whatever'), /未知任务状态/u);
});

test('applyReport：六态映射与 ready 的区分；dropped → cancelled；非法状态抛错', () => {
  const record = task();
  const progress = applyReport(record, { status: 'progress', summary: '在写', at: T0 + 1 });
  assert.equal(progress.state, 'working');
  assert.equal(progress.assignment.report, 'progress');
  assert.equal(progress.assignment.lastReportAt, T0 + 1);

  const ready = applyReport(progress, { status: 'ready', summary: '做完了', at: T0 + 2 });
  assert.equal(ready.state, 'waiting_person');
  assert.equal(ready.assignment.report, 'ready', 'ready 与 waiting 都落到 waiting_person，用 report 区分');

  const waiting = applyReport(progress, { status: 'waiting', at: T0 + 2 });
  assert.equal(waiting.state, 'waiting_person');
  assert.equal(waiting.assignment.report, 'waiting');

  const dropped = applyReport(progress, { status: 'dropped', summary: '不需要了', at: T0 + 3 });
  assert.equal(dropped.state, 'cancelled');
  assert.equal(dropped.endedAt, T0 + 3);
  assert.equal(dropped.endReason, 'dropped');

  assert.throws(() => applyReport(record, { status: 'nope', at: T0 }), /未知的回报状态/u);
});

test('applyAssignment：attempts 自增、进入 working、重派记 retryOf 与通道字段', () => {
  const record = task();
  const first = applyAssignment(record, { channel: 'team', toolName: 'subagent', ref: 'lead-a', at: T0 + 10 });
  assert.equal(first.state, 'working');
  assert.equal(first.assignment.attempts, 1);
  assert.equal(first.assignment.ref, 'lead-a');
  assert.equal(first.assignment.channel, 'team');
  assert.equal(first.assignment.toolName, 'subagent');
  assert.equal(first.assignment.dispatchedAt, T0 + 10);
  assert.equal(first.assignment.retryOf, null);

  const second = applyAssignment(first, { channel: 'one-shot', toolName: 'subagent', at: T0 + 20 });
  assert.equal(second.assignment.attempts, 2);
  assert.equal(second.assignment.retryOf, 'lead-a', '重派时记上一次的执行者');
  assert.equal(second.assignment.report, null, '新一次尝试清空上一轮回报');
});

test('settleAssignment：补写 ref 与最后活动时间，不改状态', () => {
  const working = applyAssignment(task(), { channel: 'team', toolName: 'subagent', at: T0 + 1 });
  const settled = settleAssignment(working, T0 + 5, 'lead-b');
  assert.equal(settled.assignment.ref, 'lead-b');
  assert.equal(settled.assignment.lastActivityAt, T0 + 5);
  assert.equal(settled.state, 'working');
  // 已有 ref 时不覆盖。
  assert.equal(settleAssignment(settled, T0 + 6, 'lead-c').assignment.ref, 'lead-b');
});

test('applyAcceptanceResults：标记 pass/fail；未知判据 id 抛可执行错误', () => {
  const record = task();
  const passed = applyAcceptanceResults(record, [{ id: 'ac-1', state: 'pass' }], T0 + 1);
  assert.equal(passed.acceptance[0].state, 'pass');
  assert.equal(passed.acceptance[1].state, 'pending');
  assert.throws(() => applyAcceptanceResults(record, [{ id: 'ac-9', state: 'pass' }], T0), /找不到验收判据/u);
  assert.throws(() => applyAcceptanceResults(record, [{ id: 'ac-1', state: 'maybe' }], T0), /状态非法/u);
});

test('addEvidence：按 kind+ref 去重、有界、只收合法 kind', () => {
  const record = task();
  const once = addEvidence(record, [
    { kind: 'commit', ref: 'abc1234', summary: '提交' },
    { kind: 'commit', ref: 'abc1234', summary: '重复' },
    { kind: 'bogus', ref: 'x' },
    { kind: 'note', ref: '', summary: '一句话' },
  ], T0 + 1);
  assert.equal(once.evidence.length, 2);
  assert.equal(once.evidence[0].ref, 'abc1234');
  assert.equal(once.evidence[1].kind, 'note');

  const many = addEvidence(record, Array.from({ length: 60 }, (_item, index) => ({ kind: 'test', ref: `cmd-${index}` })), T0 + 2);
  assert.equal(many.evidence.length, TASK_LIMITS.MAX_EVIDENCE);
  assert.equal(many.evidence.at(-1).ref, 'cmd-59', '有界时保留最新的');
});

test('setNextAction / setOwner / attachBoardSource / markConfirmed / setBlocker', () => {
  const record = task();
  assert.equal(setNextAction(record, 'x'.repeat(900)).nextAction.length, 500);

  const owned = setOwner(record, { sessionId: 'session-child', name: 'lead-a', alive: true });
  assert.deepEqual(owned.owner, { sessionId: 'session-child', name: 'lead-a', alive: true });

  const attached = attachBoardSource(record, { boardTaskId: 'task-7', boardRevision: 3 });
  assert.equal(attached.sources.boardTaskId, 'task-7');
  assert.equal(attached.sources.boardRevision, 3);
  assert.equal(attachBoardSource(record, { boardTaskId: 'bogus' }).sources.boardTaskId, null);

  const legacy = { ...record, legacy: true, requires_human_confirm: true };
  assert.equal(markConfirmed(legacy, T0 + 9).requires_human_confirm, false);

  const blocked = setBlocker(record, { code: 'need-user', message: '要权限', since: T0 + 1 }, T0 + 2);
  assert.equal(blocked.blocker.code, 'need-user');
  assert.equal(blocked.blocker.since, T0 + 1, 'given since 保留');
  const again = setBlocker(blocked, { code: 'need-user', message: '还没给' }, T0 + 30);
  assert.equal(again.blocker.since, T0 + 1, '同一阻塞码延续时保留原始 since');
  assert.equal(clearBlocker(blocked).blocker, null);
});

test('applyDependencies：存在性 / 自依赖 / 环校验；合法依赖生效', () => {
  const a = task();
  const b = { ...task(), id: 't-2', deps: [] };
  const c = { ...task(), id: 't-3', deps: ['t-2'] };
  const all = [a, b, c];
  const ok = applyDependencies(a, ['t-2'], all);
  assert.deepEqual(ok.deps, ['t-2']);
  // ① 新依赖把本任务接进环：t-4 → t-5，而 t-5 → t-4。
  const through = [{ ...a, id: 't-4' }, { ...b, id: 't-5', deps: ['t-4'] }];
  assert.throws(() => applyDependencies(through[0], ['t-5'], through), /成环/u);
  // ② 依赖子图内部本来就有环：t-6 → t-7 → t-8 → t-7。
  const inner = [
    { ...a, id: 't-6' },
    { ...b, id: 't-7', deps: ['t-8'] },
    { ...c, id: 't-8', deps: ['t-7'] },
  ];
  assert.throws(() => applyDependencies(inner[0], ['t-7'], inner), /成环/u);
  assert.throws(() => applyDependencies(a, ['t-99'], all), /不存在/u);
  assert.throws(() => applyDependencies(a, ['t-1'], all), /不能依赖自己/u);
});

test('findTask / tasksOfSession / activeTaskCount：作用域与排序', () => {
  const rows = [
    { ...task(), id: 't-2', createdAt: T0 + 2, state: 'done' },
    { ...task(), id: 't-1', createdAt: T0 + 1 },
    { ...task(), id: 't-3', sessionId: 's-2', createdAt: T0 + 3 },
  ];
  assert.equal(findTask(rows, 't-1').id, 't-1');
  assert.equal(findTask(rows, 't-9'), null);

  const open = tasksOfSession(rows, 's-1');
  assert.deepEqual(open.map((item) => item.id), ['t-1'], '默认只含未结束');
  const all = tasksOfSession(rows, 's-1', { includeEnded: true });
  assert.deepEqual(all.map((item) => item.id), ['t-1', 't-2'], '按 createdAt 升序');
  assert.equal(activeTaskCount(rows, 's-1'), 1);
  assert.equal(activeTaskCount(rows, 's-9'), 0);
});

test('pruneTasks：保留全部未结束 + 14 天内的已结束，并受 maxTasks 约束', () => {
  const now = T0 + 30 * 24 * 60 * 60 * 1000;
  const rows = [
    { ...task(), id: 't-1', state: 'working', createdAt: T0, endedAt: null },
    { ...task(), id: 't-2', state: 'done', endedAt: now - 24 * 60 * 60 * 1000 },
    { ...task(), id: 't-3', state: 'done', endedAt: now - 30 * 24 * 60 * 60 * 1000 },
    { ...task(), id: 't-4', state: 'cancelled', endedAt: now - 2 * 24 * 60 * 60 * 1000 },
  ];
  const kept = pruneTasks(rows, { maxTasks: 10, now });
  assert.deepEqual(kept.map((item) => item.id), ['t-1', 't-2', 't-4'], '超期已结束任务被裁掉');
  const capped = pruneTasks(rows, { maxTasks: 2, now });
  assert.ok(capped.length <= 2);
  assert.ok(capped.some((item) => item.id === 't-1'), '未结束的永远保留');
});

test('unmetDependencies / missingAcceptance / hasVerifiableEvidence', () => {
  const dep = { ...task(), id: 't-2', state: 'working' };
  const main = { ...task(), deps: ['t-2', 't-9'] };
  const rows = [main, dep];
  assert.deepEqual(unmetDependencies(main, rows), [
    { id: 't-2', state: 'working' },
    { id: 't-9', state: 'missing' },
  ]);
  assert.equal(missingAcceptance(main).length, 2);
  assert.equal(hasVerifiableEvidence(main), false);
  assert.equal(hasVerifiableEvidence(addEvidence(main, [{ kind: 'test', ref: 'node --test' }], T0)), true);
  assert.equal(hasVerifiableEvidence(addEvidence(main, [{ kind: 'note', ref: 'x' }], T0)), false);
  assert.equal(isVerifiableEvidence({ kind: 'note', ref: 'x' }), false);
  assert.equal(isVerifiableEvidence({ kind: 'file', ref: 'lib/a.js' }), true);
});

test('needsPerson / isStalled：等人与停滞的判据', () => {
  assert.equal(needsPerson({ ...task(), state: 'waiting_person' }), true);
  assert.equal(needsPerson({ ...task(), state: 'blocked' }), true);
  assert.equal(needsPerson({ ...task(), state: 'failed' }), true);
  assert.equal(needsPerson(task()), false);

  const working = applyAssignment(task(), { channel: 'team', toolName: 'subagent', at: T0 });
  assert.equal(isStalled(working, T0 + 60_000, 10 * 60_000), false);
  assert.equal(isStalled(working, T0 + 11 * 60_000, 10 * 60_000), true);
  assert.equal(isStalled({ ...working, state: 'blocked' }, T0 + 60 * 60_000, 10 * 60_000), false);
});

test('isTerminalTask / isOpenTask / isValidTransition', () => {
  assert.equal(isTerminalTask({ ...task(), state: 'done' }), true);
  assert.equal(isTerminalTask({ ...task(), state: 'cancelled' }), true);
  assert.equal(isTerminalTask(task()), false);
  assert.equal(isOpenTask(task()), true);
  assert.equal(isOpenTask({ ...task(), state: 'done' }), false);
  assert.equal(isValidTransition('queued', 'done'), true);
  assert.equal(isValidTransition('done', 'working'), false);
  assert.equal(isValidTransition('queued', 'nope'), false);
});

test('taskView：JSON-lossless、字段齐全、不泄漏内部 camelCase', () => {
  const record = addEvidence(
    setOwner(applyAssignment(task(), { channel: 'team', toolName: 'subagent', ref: 'lead-a', at: T0 + 1 }), {
      sessionId: 'session-child',
      name: 'lead-a',
      alive: true,
    }),
    [{ kind: 'test', ref: 'node --test test/x.test.mjs' }],
    T0 + 2,
  );
  const view = taskView(record);
  assertLossless(view);
  assert.deepEqual(JSON.parse(JSON.stringify(view)), view, '视图必须能无损 JSON 往返');
  for (const key of [
    'id', 'session_id', 'title', 'objective', 'origin', 'acceptance', 'state', 'owner', 'assignment',
    'deps', 'write_scopes', 'priority', 'evidence', 'next_action', 'blocker', 'sources', 'history',
    'legacy', 'requires_human_confirm', 'created_at', 'updated_at', 'ended_at', 'end_reason',
  ]) {
    assert.ok(Object.hasOwn(view, key), `缺少字段 ${key}`);
  }
  assert.equal(view.assignment.channel, 'team');
  assert.equal(view.owner.name, 'lead-a');
  assert.equal(view.blocker, null);
  assert.deepEqual(view.sources, { board_task_id: null, board_revision: 0, goal_rev: 0 });
  assert.deepEqual(taskViews([record]).length, 1);
  assert.deepEqual(taskViews([null, undefined, record]).length, 1, '非对象被过滤');
});

test('taskSummary：总数 / 未结束 / 按状态计数 / legacy 计数', () => {
  const rows = [
    task(),
    { ...task(), id: 't-2', state: 'done' },
    { ...task(), id: 't-3', state: 'done', legacy: true },
  ];
  assert.deepEqual(taskSummary(rows), {
    total: 3,
    open: 1,
    counts: { queued: 1, done: 2 },
    legacy: 1,
  });
});

test('历史有界：连续状态变化后最多 MAX_HISTORY 条', () => {
  let record = task();
  for (let index = 0; index < 40; index += 1) {
    record = applyState(record, index % 2 === 0 ? 'working' : 'waiting_person', { at: T0 + index });
  }
  assert.equal(record.history.length, TASK_LIMITS.MAX_HISTORY);
  assert.ok(record.history.at(-1).at > record.history[0].at, '保留最近的历史');
});

// ---------------------------------------- 9.2.0：停滞以「最近回报」为判据 ---

test('9.2.0：一直有零碎活动、但没有新回报 → 仍算停滞（抓「改完就停」）', () => {
  // 现场（Boardmate t-978）：改完代码后仍有零碎工具调用（lastActivityAt 刚刷新），
  // 但 8 分钟没有新产物/验证。按旧判据（只看 lastActivityAt）永远不算停滞。
  const now = 10_000_000;
  const stale = 12 * 60 * 1000;
  const task = createTaskRecord({
    id: 't-1',
    sessionId: 's-1',
    title: '改完就停',
    acceptance: ['验证通过'],
    scope: ['lib/'],
    at: now - 60 * 60 * 1000,
  });
  task.state = 'working';
  task.assignment = {
    ...task.assignment,
    dispatchedAt: now - 30 * 60 * 1000,
    lastReportAt: now - 20 * 60 * 1000, // 20 分钟没回报
    lastActivityAt: now - 10 * 1000, // 但 10 秒前刚有活动
  };
  assert.equal(isStalled(task, now, stale), true, '没有新回报就该算停滞');
});

test('9.2.0：刚回报过 → 不算停滞（避免误催正在正常推进的人）', () => {
  const now = 10_000_000;
  const stale = 12 * 60 * 1000;
  const task = createTaskRecord({
    id: 't-2',
    sessionId: 's-1',
    title: '正常推进',
    acceptance: ['验证通过'],
    scope: ['lib/'],
    at: now - 60 * 60 * 1000,
  });
  task.state = 'working';
  task.assignment = {
    ...task.assignment,
    dispatchedAt: now - 30 * 60 * 1000,
    lastReportAt: now - 2 * 60 * 1000,
    lastActivityAt: now - 30 * 60 * 1000,
  };
  assert.equal(isStalled(task, now, stale), false);
});
