/**
 * 事实源（`lib/task-sources.js`）的测试。
 *
 * 要证明三件事：
 * - `collectSources()` **每个来源独立降级**（没有任务板/名册时返回 undefined + missing，绝不抛错）；
 * - `reconcileWithBoard()` 只回写"板能表达的字段"，终态不回退，差异记 drift；
 * - `checkEvidence()` 的判定方向（能回查 true / 不能 false / 无法判定 null）。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  attachTaskIdsFromBoard,
  checkEvidence,
  collectSources,
  createSourceCache,
  reconcileWithBoard,
} from '../lib/task-sources.js';
import { createTaskRecord } from '../lib/task-register.js';
import { resetSlowSessions } from '../lib/with-timeout.js';

/** 仓库根（测试进程的 cwd 是仓库根，这里显式算一遍，避免被测试运行器改 cwd 影响）。 */
const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** 固定时间。 */
const T0 = 1_700_000_000_000;

/** 建任务。 */
function task(overrides = {}) {
  return {
    ...createTaskRecord({
      id: 't-1',
      sessionId: 's-1',
      title: '实现登录',
      acceptance: ['能登录'],
      scope: ['lib/auth.js'],
      at: T0,
    }),
    ...overrides,
  };
}

/** 建临时目录。 */
function tempDir(t) {
  const directory = mkdtempSync(join(tmpdir(), 'commander-sources-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

// ---------------------------------------------------------------- 缓存 ---

test('createSourceCache：get / set / fresh（TTL）/ invalidate', () => {
  const cache = createSourceCache({ ttlMs: 1000 });
  assert.equal(cache.get('a'), undefined);
  cache.set('a', 1);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.fresh('a'), true);
  assert.equal(cache.fresh('a', Date.now() + 5000), false, '超过 TTL 不再新鲜');
  cache.set('b', 2, 60_000);
  assert.equal(cache.fresh('b', Date.now() + 5000), true, '单次 TTL 覆盖默认值');
  cache.invalidate('a');
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.fresh('nope'), false);
});

// ---------------------------------------------------------------- 采集 ---

test('collectSources：全部来源就绪时归一化 board / members / todo / tasks', async () => {
  const cache = createSourceCache();
  cache.set('todo', { items: [{ content: '写测试', status: 'pending' }, { text: '跑一遍' }], at: T0 });
  const services = {
    agentTeams: {
      listTasks: () => [
        { id: 'task-1', subject: 'A', description: 'd', status: 'pending', ownerName: 'lead-a', writeScopes: ['lib/'], revision: 3 },
        { id: 'task-2', subject: 'B', description: 'd', status: 'completed', revision: 7 },
        { id: '', subject: 'ignored' },
        null,
      ],
    },
    subagents: {
      listDescendants: async () => [
        { id: 'session-a', path: 'lead-a', depth: 1, activity: 'running', kind: 'child' },
        { id: 'session-b', path: 'lead-b', depth: 1, activity: 'inactive', kind: 'child' },
        { id: 'session-d', depth: 1, kind: 'diagnostic' },
      ],
    },
    // goal 服务存在即可（归一化由 goal-bridge 负责；这里只验证"不因它缺失而整体失败"）。
    goals: {},
  };
  const tasks = [task()];
  const sources = await collectSources({ services, agent: { session: { id: 's-1' } }, sessionId: 's-1', cache, now: T0, tasks });
  assert.deepEqual(sources.board.tasks.map((row) => row.id), ['task-1', 'task-2']);
  assert.equal(sources.board.revision, 7, 'revision 取最大值');
  assert.equal(sources.board.tasks[0].ownerName, 'lead-a');
  assert.deepEqual(sources.members.map((row) => row.path), ['lead-a', 'lead-b']);
  assert.equal(sources.members[0].activity, 'running');
  assert.deepEqual(sources.todo.items, [{ content: '写测试', status: 'pending' }, { content: '跑一遍', status: 'pending' }]);
  assert.deepEqual(sources.tasks, tasks);
  assert.equal(sources.collectedAt, T0);
  assert.ok(!sources.missing.includes('board'));
  assert.ok(!sources.missing.includes('members'));
});

test('collectSources：没有任何服务时全部降级（undefined + missing，不抛错）', async () => {
  const sources = await collectSources({ services: {}, now: T0 });
  assert.equal(sources.board, undefined);
  assert.equal(sources.members, undefined);
  assert.equal(sources.todo, undefined);
  assert.deepEqual(sources.tasks, []);
  assert.ok(sources.missing.includes('board'));
  assert.ok(sources.missing.includes('members'));
  assert.ok(sources.missing.includes('goal'));
  assert.equal(sources.missing.includes('todo') , false, 'todo 只是缓存缺失，不算服务缺失');
});

test('collectSources：服务抛错也降级；tasks 未传时回退 cache.get("tasks")，再没有 []', async () => {
  const cache = createSourceCache();
  cache.set('tasks', [task()]);
  const services = {
    agentTeams: { listTasks: () => { throw new Error('team 炸了'); } },
    subagents: { listDescendants: async () => { throw new Error('名册炸了'); } },
  };
  const sources = await collectSources({ services, sessionId: 's-1', cache, now: T0 });
  assert.equal(sources.board, undefined);
  assert.equal(sources.members, undefined);
  assert.deepEqual(sources.missing.sort(), ['board', 'goal', 'members']);
  assert.equal(sources.tasks.length, 1, '回退到 cache 里的登记册快照');

  const empty = await collectSources({ services: {}, now: T0, cache: createSourceCache() });
  assert.deepEqual(empty.tasks, []);
});

test('collectSources：goal 走 goal-bridge.readGoal 归一化（有服务就采集，没有就降级）', async () => {
  const goal = {
    id: 'g-1',
    revision: 5,
    objective: '把 9.0.0 做完',
    phase: 'active',
    roundsStarted: 3,
    maxGoalRounds: 20,
    activation: null,
    blockedReason: null,
  };
  const agent = { id: 'a-1', session: { id: 's-1' } };
  const withGoal = await collectSources({
    services: { goals: { get: (target) => (target?.id === 'a-1' ? goal : undefined) } },
    agent,
    sessionId: 's-1',
    now: T0,
    tasks: [],
  });
  assert.deepEqual(withGoal.goal, goal, 'goal 由 goal-bridge 归一化后原样透出');
  assert.ok(!withGoal.missing.includes('goal'));

  // 同一个服务、别的 agent 没有 goal：这是正常状态（用户没开目标），不算缺失来源。
  const noGoal = await collectSources({
    services: { goals: { get: () => undefined } },
    agent,
    sessionId: 's-1',
    now: T0,
    tasks: [],
  });
  assert.equal(noGoal.goal, undefined);
});

test('collectSources：includeEvidence 时为带证据的任务产出可回查性检查', async () => {
  const withEvidence = { ...task(), evidence: [{ kind: 'test', ref: 'node --test', summary: '', at: T0 }] };
  const sources = await collectSources({
    services: {},
    now: T0,
    tasks: [withEvidence, task({ id: 't-2', evidence: [] })],
    includeEvidence: true,
  });
  assert.equal(sources.evidenceChecks.length, 1, '只有带证据的任务进检查');
  assert.equal(sources.evidenceChecks[0].taskId, 't-1');
  assert.equal(sources.evidenceChecks[0].results[0].ok, true);
  // 默认不产出该字段。
  const plain = await collectSources({ services: {}, now: T0, tasks: [withEvidence] });
  assert.equal(Object.hasOwn(plain, 'evidenceChecks'), false);
});

// ------------------------------------------------------------ 对账 ---

/** 建一个 board 快照。 */
function boardOf(rows) {
  return { tasks: rows, revision: 1 };
}

test('reconcileWithBoard：deleted → cancelled；completed → done；已终态跳过', () => {
  const rows = [
    task({ id: 't-1', sources: { boardTaskId: 'task-1', boardRevision: 0, goalRev: 0 }, state: 'working' }),
    task({ id: 't-2', sources: { boardTaskId: 'task-2', boardRevision: 0, goalRev: 0 }, state: 'working' }),
    task({ id: 't-3', sources: { boardTaskId: 'task-3', boardRevision: 0, goalRev: 0 }, state: 'done' }),
    task({ id: 't-4', sources: { boardTaskId: 'task-4', boardRevision: 0, goalRev: 0 }, state: 'cancelled' }),
  ];
  const board = boardOf([
    { id: 'task-1', status: 'deleted' },
    { id: 'task-2', status: 'completed' },
    { id: 'task-3', status: 'in_progress' },
    { id: 'task-4', status: 'deleted' },
  ]);
  const { patches, drift } = reconcileWithBoard({ tasks: rows, board, now: T0 });
  assert.deepEqual(patches, [
    { taskId: 't-1', patch: { state: 'cancelled', endReason: 'board-deleted' } },
    { taskId: 't-2', patch: { state: 'done', endReason: 'board-completed' } },
  ]);
  assert.ok(drift.some((entry) => entry.taskId === 't-3' && entry.kind === 'local-done-board-open'), '本地 done 不回退，只记 drift');
});

test('reconcileWithBoard：in_progress + 本地 queued → working；细分态不回退只记 drift', () => {
  const rows = [
    task({ id: 't-1', state: 'queued', sources: { boardTaskId: 'task-1', boardRevision: 0, goalRev: 0 } }),
    task({ id: 't-2', state: 'blocked', sources: { boardTaskId: 'task-2', boardRevision: 0, goalRev: 0 } }),
  ];
  const board = boardOf([
    { id: 'task-1', status: 'in_progress' },
    { id: 'task-2', status: 'pending' },
  ]);
  const { patches } = reconcileWithBoard({ tasks: rows, board, now: T0 });
  assert.deepEqual(patches, [{ taskId: 't-1', patch: { state: 'working' } }], 'blocked 不能被板拉回 pending');
});

test('reconcileWithBoard：owner 名字变化 → patch；板缺失 → 只记 drift；无映射不参与', () => {
  const rows = [
    task({
      id: 't-1',
      state: 'working',
      sources: { boardTaskId: 'task-1', boardRevision: 0, goalRev: 0 },
      owner: { sessionId: null, name: 'old-lead', alive: true },
    }),
    task({ id: 't-2', sources: { boardTaskId: 'task-404', boardRevision: 0, goalRev: 0 } }),
    task({ id: 't-3', sources: { boardTaskId: null, boardRevision: 0, goalRev: 0 } }),
  ];
  const board = boardOf([{ id: 'task-1', status: 'in_progress', ownerName: 'new-lead' }]);
  const { patches, drift } = reconcileWithBoard({ tasks: rows, board, now: T0 });
  assert.deepEqual(patches, [
    { taskId: 't-1', patch: { owner: { sessionId: null, name: 'new-lead', alive: null } } },
  ]);
  assert.ok(drift.some((entry) => entry.taskId === 't-2' && entry.kind === 'board-task-missing'));
  assert.ok(!drift.some((entry) => entry.taskId === 't-3'));
});

test('reconcileWithBoard：board 为 undefined 时安全返回空结果', () => {
  assert.deepEqual(reconcileWithBoard({ tasks: [task()], board: undefined }), { patches: [], drift: [] });
  assert.deepEqual(reconcileWithBoard({}), { patches: [], drift: [] });
});

// ------------------------------------------------------------ 回填映射 ---

test('attachTaskIdsFromBoard：按描述/标题里的 [commander:ticket=t-N] 回填；已有映射跳过', () => {
  const rows = [
    task({ id: 't-1' }),
    task({ id: 't-2', sources: { boardTaskId: 'task-2', boardRevision: 0, goalRev: 0 } }),
    task({ id: 't-3' }),
  ];
  const board = boardOf([
    { id: 'task-9', subject: '[commander:ticket=t-1] 实现登录', description: '...', revision: 4 },
    { id: 'task-10', subject: '别的任务', description: '引用 [commander:ticket=t-3]', revision: 6 },
    { id: 'task-11', subject: '无关', description: '无标记' },
  ]);
  const { patches } = attachTaskIdsFromBoard({ board, tasks: rows });
  assert.deepEqual(patches, [
    { taskId: 't-1', boardTaskId: 'task-9', boardRevision: 4 },
    { taskId: 't-3', boardTaskId: 'task-10', boardRevision: 6 },
  ]);
  assert.deepEqual(attachTaskIdsFromBoard({ board: undefined, tasks: rows }).patches, []);
});

// ------------------------------------------------------------ 证据 ---

test('checkEvidence：test/review/legacy-ticket 只看 ref；file 看文件是否存在', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'a.js'), 'x', 'utf8');
  assert.deepEqual(checkEvidence({ evidence: { kind: 'test', ref: 'node --test' }, cwd: dir }), { ok: true, reason: '' });
  assert.equal(checkEvidence({ evidence: { kind: 'test', ref: '' }, cwd: dir }).ok, false);
  assert.equal(checkEvidence({ evidence: { kind: 'review', ref: 'LGTM' }, cwd: dir }).ok, true);
  assert.equal(checkEvidence({ evidence: { kind: 'legacy-ticket', ref: 't-1' }, cwd: dir }).ok, true);
  assert.deepEqual(checkEvidence({ evidence: { kind: 'file', ref: 'a.js:120' }, cwd: dir }), { ok: true, reason: '' });
  const missing = checkEvidence({ evidence: { kind: 'file', ref: 'nope.js' }, cwd: dir });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /文件不存在/u);
  assert.equal(checkEvidence({ evidence: { kind: 'note', ref: 'x' }, cwd: dir }).ok, false, 'note 不可回查');
  assert.equal(checkEvidence({ evidence: { kind: 'bogus', ref: 'x' }, cwd: dir }).ok, false);
});

test('checkEvidence：commit 在真实仓库里判 true/false；不在仓库里判 null（未知）', (t) => {
  // 仓库里不存在的 ref → false（cwd = 仓库根）。
  const missing = checkEvidence({ evidence: { kind: 'commit', ref: 'deadbeefdeadbeef' }, cwd: REPO_ROOT });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /找不到 ref/u);

  // 非仓库目录 → null（无法判定，不算失败）。
  const dir = tempDir(t);
  const unknown = checkEvidence({ evidence: { kind: 'commit', ref: 'abc1234' }, cwd: dir });
  assert.equal(unknown.ok, null);
  assert.match(unknown.reason, /读不到 git 仓库/u);
});

test('checkEvidence：数组输入聚合（有 false 则 false；全可查则 true）', () => {
  const failed = checkEvidence({ evidence: [{ kind: 'test', ref: 'ok' }, { kind: 'note', ref: 'x' }] });
  assert.equal(failed.ok, false);
  assert.equal(failed.items.length, 2);
  const passed = checkEvidence({ evidence: [{ kind: 'test', ref: 'ok' }, { kind: 'review', ref: 'ok' }] });
  assert.equal(passed.ok, true);
  const noRepo = checkEvidence({ evidence: [{ kind: 'commit', ref: 'abc1234' }], cwd: tmpdir() });
  assert.equal(noRepo.ok, null, '无法判定不算失败');
  assert.equal(checkEvidence({ evidence: [] }).ok, null);
});

test('checkEvidence：畸形输入不抛错', () => {
  assert.equal(checkEvidence({ evidence: null }).ok, false);
  assert.equal(checkEvidence({}).ok, false);
});

test('checkEvidence：readGitDir 支持 worktree 的 .git 文件（本仓库就是 worktree）', () => {
  // 本仓库在 E:\dsh-worktrees 下，通常 .git 是文件；即使不是，也要能判定出"有仓库"。
  const result = checkEvidence({ evidence: { kind: 'commit', ref: 'deadbeefdeadbeef' }, cwd: REPO_ROOT });
  assert.notEqual(result.ok, null, '本仓库必须能识别出 git 仓库');
});

// 保证 mkdirSync 的引入被使用（构造一个嵌套目录，验证 file 证据的相对路径解析）。
test('checkEvidence：file 证据支持嵌套相对路径', (t) => {
  const dir = tempDir(t);
  mkdirSync(join(dir, 'lib'), { recursive: true });
  writeFileSync(join(dir, 'lib', 'a.js'), 'x', 'utf8');
  assert.equal(checkEvidence({ evidence: { kind: 'file', ref: 'lib/a.js' }, cwd: dir }).ok, true);
});

// ------------------------------------------------ 9.0.1：成员读取超时降级 ---

test('9.0.1：成员读取超时 → 降级为缺失来源，冷却期内直接跳过', async () => {
  resetSlowSessions();
  try {
    const never = { listDescendants: () => new Promise(() => {}) };
    const started = Date.now();
    const result = await collectSources({
      services: { subagents: never },
      agent: { session: { id: 's-1' } },
      sessionId: 's-1',
      cache: createSourceCache(),
      now: T0,
    });
    const elapsed = Date.now() - started;
    assert.equal(result.members, undefined, '超时后成员应记为缺失');
    assert.ok(result.missing.includes('members'), `missing 应包含 members：${JSON.stringify(result.missing)}`);
    assert.ok(elapsed < 5000, `不应被 listDescendants 卡住（实际 ${elapsed}ms）`);

    // 冷却期内：立刻返回缺失，不再付超时。
    const startedAgain = Date.now();
    const again = await collectSources({
      services: { subagents: never },
      agent: { session: { id: 's-1' } },
      sessionId: 's-1',
      cache: createSourceCache(),
      now: T0,
    });
    const secondElapsed = Date.now() - startedAgain;
    assert.equal(again.members, undefined);
    assert.ok(again.missing.includes('members'));
    assert.ok(secondElapsed < 500, `冷却期内应立刻返回（实际 ${secondElapsed}ms）`);
  } finally {
    resetSlowSessions();
  }
});
