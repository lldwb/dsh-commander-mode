/**
 * 5.4.0：启动主动恢复（`lib/startup-recovery.js` + `index.js` 接线）的测试。
 *
 * 覆盖：
 * 1. 根会话索引的规范化 / 过期裁剪 / 原子读写；
 * 2. 目录投影归一化、中断判定（open / interrupted / disposed vs completed / user abort）；
 * 3. 离线下级过滤、任务板 owner 与中断探测、恢复投递与报告；
 * 4. `createStartupRecovery` 的定时器、空目录二次确认、服务未就绪重试、开关关闭与停止；
 * 5. `index.js` 的 apply 真的安排启动扫描，并按根索引唤醒被打断的下级（接线级）。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { apply as applyHost, Config } from '../index.js';
import {
  GRACEFUL_PARENT_ABORT_WINDOW_MS,
  MAX_TRACKED_ROOTS,
  ROOT_AUTO_RESUME_MAX_TASKS,
  ROOT_AUTO_RESUME_SOURCE_KIND,
  ROOT_INDEX_TTL_MS,
  RESTART_SHUTDOWN_MARKER_FILE,
  buildRootAutoResumeText,
  collectInterruptedChildIds,
  createStartupRecovery,
  filterOpenBoardTasks,
  isSessionTurnInterrupted,
  lastTurnOutcome,
  loadRootIndex,
  markRootActive,
  normalizeCatalogRows,
  normalizeRootIndex,
  offlineRecoveryRows,
  openOwnerIdsOf,
  pruneRootIndex,
  readDirectChildProjection,
  readDirectChildRows,
  readOpenBoardTasks,
  readOpenBoardOwnerIds,
  recordActiveRoot,
  recoverOfflineDescendants,
  rememberGracefulShutdown,
  restartRootIndexFile,
  restartShutdownMarkerFile,
  saveRootIndex,
  snapshotLiveCommanderRoots,
  turnRecoveryRetryDelay,
  wakeIdleRootAgent,
  writeGracefulShutdownMarker,
} from '../lib/startup-recovery.js';
import {
  getAutoResumeReport,
  getRestartAutoResumeState,
} from '../lib/restart-recovery.js';

let seq = 0;
const uid = (prefix) => `${prefix}-${process.pid}-${++seq}`;
const eventsInterrupted = () => [{ type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } }];
  const eventsCompleted = () => [
  { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } },
  { type: 'turn/end', seq: 2, time: 2, data: { turn: 1, reason: { kind: 'completed' } } },
];
const eventsAbortedParent = (time) => [
  { type: 'turn/start', seq: 1, time: time - 10, data: { turn: 1 } },
  { type: 'turn/end', seq: 2, time, data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'parent' } } } },
];

/** 让排队的微任务/异步恢复跑完（不依赖被测的 fake timer）。 */
async function flush(times = 8) {
  for (let i = 0; i < times; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
}

/** 造一个直接传服务的 getService。 */
function makeServices(services) {
  return (name) => services[name];
}

// ------------------------------------------------------------ 根会话索引 ---

test('5.4.0 根索引：normalize / mark / prune 的边界与排序', () => {
  assert.deepEqual(normalizeRootIndex(null), { version: 1, roots: {} });
  const dirty = normalizeRootIndex({
    version: 99,
    roots: {
      ok: { updatedAt: 10 },
      bad: { updatedAt: 'x' },
      '': { updatedAt: 20 },
      zero: { updatedAt: 0 },
    },
  });
  assert.deepEqual(dirty, { version: 1, roots: { ok: { updatedAt: 10 } } });

  const now = 1000;
  let index = normalizeRootIndex({ roots: { old: { updatedAt: now - ROOT_INDEX_TTL_MS - 1 }, keep: { updatedAt: now - 5 } } });
  index = markRootActive(index, 'fresh', now, { now });
  const pruned = pruneRootIndex(index, { now });
  assert.deepEqual(Object.keys(pruned.roots).sort(), ['fresh', 'keep']);

  let many = normalizeRootIndex({ roots: {} });
  for (let i = 1; i <= MAX_TRACKED_ROOTS + 3; i += 1) {
    many = markRootActive(many, `root-${i}`, i, { now: 100 });
  }
  assert.equal(Object.keys(many.roots).length, MAX_TRACKED_ROOTS);
  assert.ok(many.roots[`root-${MAX_TRACKED_ROOTS + 3}`], '最新的必须保留');
  assert.equal(many.roots['root-1'], undefined, '最旧的应被裁掉');
});

test('5.4.0 根索引：recordActiveRoot 原子写盘、读回、损坏文件按空索引', () => {
  const dir = mkdtempSync(join(tmpdir(), 'commander-root-index-'));
  try {
    const file = restartRootIndexFile(dir);
    assert.equal(file, join(dir, 'restart-recovery-roots.json'));
    assert.equal(restartRootIndexFile(undefined), '', '非字符串 stateDir 不解析路径');
    assert.ok(restartRootIndexFile('').endsWith(join('commander', 'restart-recovery-roots.json')));

    assert.equal(recordActiveRoot({ file, rootId: 'root-a', now: 100 }), true);
    assert.equal(recordActiveRoot({ file, rootId: 'root-b', now: 200 }), true);
    const loaded = loadRootIndex(file);
    assert.deepEqual(Object.keys(loaded.roots).sort(), ['root-a', 'root-b']);
    assert.equal(loaded.roots['root-b'].updatedAt, 200);

    writeFileSync(file, '{bad json', 'utf8');
    const warnings = [];
    assert.deepEqual(loadRootIndex(file, { warn: (...args) => warnings.push(args.map(String).join(' ')) }), { version: 1, roots: {} });
    assert.ok(warnings.some((line) => line.includes('读取重启恢复根索引失败')));
    assert.equal(saveRootIndex(file, { version: 1, roots: { direct: { updatedAt: 5 } } }), true);
    assert.deepEqual(loadRootIndex(file).roots, { direct: { updatedAt: 5 } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5.5.0 在线根快照：只记录指挥官根，跳过 subagent/委派/其它预设；缺 preset 服务时保守记录', () => {
  const dir = mkdtempSync(join(tmpdir(), 'commander-root-snapshot-'));
  const file = restartRootIndexFile(dir);
  const makeAgent = (id, header = {}) => ({ session: { id, header: { id, ...header } } });
  const commanderRoot = makeAgent('root-cmd');
  const standardRoot = makeAgent('root-std');
  const subagent = makeAgent('sub-1', { origin: 'subagent' });
  const delegated = makeAgent('child-1', { parentSession: 'root-cmd', delegationDepth: 1 });
  try {
    const services = {
      agents: { list: () => [commanderRoot, standardRoot, subagent, delegated] },
      agentPresets: { presetForSession: (session) => (session.id === 'root-cmd' ? 'commander' : 'standard') },
    };
    const result = snapshotLiveCommanderRoots({
      getService: (name) => services[name],
      stateDir: dir,
      now: () => 4242,
    });
    assert.deepEqual(result.recorded, ['root-cmd']);
    const index = loadRootIndex(file);
    assert.equal(index.roots['root-cmd'].updatedAt, 4242);
    assert.equal('root-std' in index.roots, false);
    assert.equal('sub-1' in index.roots, false);
    assert.equal('child-1' in index.roots, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 缺 agentPresets 服务 / 投影读取抛错：无法判断实际 preset 时按候选记录（宁可多扫，不漏）。
  const dir2 = mkdtempSync(join(tmpdir(), 'commander-root-snapshot-fallback-'));
  try {
    const services = {
      agents: { list: () => [commanderRoot, subagent, delegated] },
      agentPresets: { presetForSession: () => { throw new Error('projection unavailable'); } },
    };
    const result = snapshotLiveCommanderRoots({
      getService: (name) => services[name],
      stateDir: dir2,
      now: () => 7,
    });
    assert.deepEqual(result.recorded, ['root-cmd']);
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }

  // 非字符串 stateDir / 缺 agents.list：no-op，不抛。
  assert.deepEqual(snapshotLiveCommanderRoots({ getService: () => undefined, stateDir: undefined }), { recorded: [] });
  assert.deepEqual(
    snapshotLiveCommanderRoots({ getService: () => ({ agents: {} }), stateDir: dir }),
    { recorded: [] },
  );
});

// ------------------------------------------------------ 目录与中断判定 ---

test('5.4.0 目录：normalizeCatalogRows 兼容 id/sessionId、name 回落、去重与 running', () => {
  const rows = normalizeCatalogRows([
    { id: 'a', name: 'lead-a', createdAt: 5, status: 'running', mode: 'continuable' },
    { sessionId: 'b', status: 'inactive', mode: 'one-shot' },
    { id: 'a', name: 'dup' },
    null,
    {},
  ]);
  assert.deepEqual(rows, [
    { id: 'a', name: 'lead-a', path: 'lead-a', mode: 'continuable', createdAt: 5, activity: 'running' },
    { id: 'b', name: 'b', path: 'b', mode: 'one-shot', activity: 'inactive' },
  ]);
  assert.equal(normalizeCatalogRows('no'), undefined);
  assert.equal(normalizeCatalogRows([]).length, 0);
});

test('5.4.0 目录：readDirectChildRows 观察一次即释放，缺服务/抛错返回 undefined', async () => {
  let disposed = 0;
  const rows = await readDirectChildRows({
    sessionId: 'root-x',
    getService: makeServices({
      sessionQuery: {
        observeSession: async () => ({
          projections: { values: { subagentCatalog: [{ id: 'c1', name: 'lead-1', mode: 'continuable' }] } },
          [Symbol.dispose]: () => { disposed += 1; },
        }),
      },
    }),
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].mode, 'continuable');
  assert.equal(disposed, 1);
  assert.equal(await readDirectChildRows({ sessionId: 'root-x', getService: makeServices({}) }), undefined);
  assert.equal(await readDirectChildRows({
    sessionId: 'root-x',
    getService: makeServices({ sessionQuery: { observeSession: async () => { throw new Error('boom'); } } }),
  }), undefined);
});

test('5.6.0 目录：readDirectChildProjection 同时取 subagentCatalog 与 agentTeam 任务，仍只释放一次', async () => {
  let disposed = 0;
  const projection = await readDirectChildProjection({
    sessionId: 'root-projection',
    getService: makeServices({
      sessionQuery: {
        observeSession: async () => ({
          projections: {
            values: {
              subagentCatalog: [{ id: 'c-proj', name: 'lead-proj', mode: 'continuable' }],
              agentTeam: { enabled: true, tasks: [{ id: 'task-1', status: 'pending', subject: '待办' }] },
            },
          },
          [Symbol.dispose]: () => { disposed += 1; },
        }),
      },
    }),
  });
  assert.equal(projection.rows.length, 1);
  assert.equal(projection.rows[0].mode, 'continuable');
  assert.deepEqual(projection.tasks.map((task) => task.id), ['task-1']);
  assert.equal(disposed, 1);
  assert.equal(await readDirectChildProjection({ sessionId: 'root-missing', getService: makeServices({}) }), undefined);
});

test('5.4.0 中断判定：open / interrupted / disposed 算；completed / user abort 不算', () => {
  assert.equal(isSessionTurnInterrupted(eventsInterrupted()), true);
  assert.equal(isSessionTurnInterrupted([
    { type: 'turn/start', seq: 1 },
    { type: 'turn/end', seq: 2, data: { reason: { kind: 'interrupted' } } },
  ]), true);
  assert.equal(isSessionTurnInterrupted([
    { type: 'turn/start', seq: 1 },
    { type: 'turn/end', seq: 2, data: { reason: { kind: 'aborted', reason: { kind: 'disposed' } } } },
  ]), true);
  assert.equal(isSessionTurnInterrupted(eventsCompleted()), false);
  assert.equal(isSessionTurnInterrupted([
    { type: 'turn/start', seq: 1 },
    { type: 'turn/end', seq: 2, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } },
  ]), false);
  assert.equal(isSessionTurnInterrupted([
    { type: 'turn/start', seq: 1 },
    { type: 'turn/start', seq: 3, data: { turn: 2 } },
    { type: 'turn/end', seq: 4, data: { reason: { kind: 'completed' } } },
  ]), false, '只看最近一个回合边界');
  assert.equal(isSessionTurnInterrupted([]), false);
  assert.equal(isSessionTurnInterrupted(undefined), false);
  // `aborted/parent` 既可能是宿主关停时取消子级，也可能是 interrupt_agent 主动中断：
  // 只在优雅关停时间窗口内算“被重启打断”。
  assert.equal(isSessionTurnInterrupted(eventsAbortedParent(1_000_000)), false, '没有关停标记时不算');
  assert.equal(isSessionTurnInterrupted(eventsAbortedParent(1_000_000), { gracefulShutdownAt: 1_060_000 }), true, '关停窗口内算');
  assert.equal(
    isSessionTurnInterrupted(eventsAbortedParent(1_000_000), { gracefulShutdownAt: 1_000_000 + GRACEFUL_PARENT_ABORT_WINDOW_MS + 1 }),
    false,
    '超过窗口不算',
  );
});

test('5.4.0 优雅关停标记：写入/读取/路径解析，缺失或损坏不误判', () => {
  const dir = mkdtempSync(join(tmpdir(), 'commander-shutdown-marker-'));
  try {
    const file = restartShutdownMarkerFile(dir);
    assert.equal(file, join(dir, RESTART_SHUTDOWN_MARKER_FILE));
    assert.equal(rememberGracefulShutdown(dir), undefined, '没有标记时返回 undefined');
    assert.equal(getRestartAutoResumeState().gracefulShutdownAt, undefined);
    assert.equal(writeGracefulShutdownMarker(dir, 1_234_567), true);
    assert.equal(rememberGracefulShutdown(dir), 1_234_567);
    assert.equal(getRestartAutoResumeState().gracefulShutdownAt, 1_234_567);
    writeFileSync(file, '{bad', 'utf8');
    assert.equal(rememberGracefulShutdown(dir), undefined, '损坏标记按非优雅关停处理');
    assert.equal(restartShutdownMarkerFile(undefined), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5.4.0 离线下级过滤：排除运行中、live、已唤醒/在途、重复 id', () => {
  const state = { woken: new Set(['woken']), inFlight: new Set(['flying']) };
  const services = {
    agents: { get: (id) => (id === 'live' ? { id } : undefined) },
  };
  const rows = offlineRecoveryRows({
    rows: [
      { id: 'ghost', name: 'lead-ghost', mode: 'continuable', activity: 'inactive' },
      { id: 'live', mode: 'continuable' },
      { id: 'busy', mode: 'continuable', activity: 'running' },
      { id: 'woken', mode: 'continuable' },
      { id: 'flying', mode: 'continuable' },
      { id: 'ghost', name: 'dup', mode: 'continuable' },
      { id: 'one-shot', name: 'leader-oneshot', mode: 'one-shot' },
      { id: 'external', name: 'leader-external', mode: 'external' },
      { id: 'unknown', name: 'leader-unknown', mode: 'unknown' },
      { id: 'legacy-no-mode', name: 'leader-legacy' },
      null,
    ],
    getService: makeServices(services),
    state,
  });
  assert.deepEqual(rows.map((row) => row.id), ['ghost']);
  assert.equal(rows[0].name, 'lead-ghost');
});

test('5.4.0 任务板 owner：只认 pending/in_progress 且 ownerId 非空；缺/抛服务返回空集', async () => {
  const tasks = [
    { status: 'pending', ownerId: 'lead-1' },
    { status: 'in_progress', ownerId: 'lead-2' },
    { status: 'done', ownerId: 'lead-3' },
    { status: 'pending', ownerId: '' },
    null,
  ];
  const owners = await readOpenBoardOwnerIds({ listTasks: async () => tasks }, {});
  assert.deepEqual([...owners].sort(), ['lead-1', 'lead-2']);
  assert.equal((await readOpenBoardOwnerIds(undefined, {})).size, 0);
  assert.equal((await readOpenBoardOwnerIds({ listTasks: async () => { throw new Error('x'); } }, {})).size, 0);
});

test('5.6.0 任务板：过滤 pending/in_progress、owner 去重；读不到返回 undefined，文本列出未完成任务', async () => {
  const tasks = [
    { id: 't-1', status: 'pending', subject: '等用户确认升级', ownerName: 'deploy' },
    { id: 't-2', status: 'in_progress', subject: '实现根恢复', ownerId: 'lead-1', ownerName: 'lead-1' },
    { id: 't-3', status: 'completed', subject: '已完成' },
    { id: 't-4', status: 'deleted', subject: '已删除' },
    null,
  ];
  assert.deepEqual(filterOpenBoardTasks(tasks).map((task) => task.id), ['t-1', 't-2']);
  assert.deepEqual([...openOwnerIdsOf(tasks)], ['lead-1']);
  const read = await readOpenBoardTasks({ listTasks: async () => tasks }, {});
  assert.deepEqual(read.map((task) => task.id), ['t-1', 't-2']);
  assert.equal(await readOpenBoardTasks(undefined, {}), undefined);
  assert.equal(await readOpenBoardTasks({ listTasks: async () => { throw new Error('x'); } }, {}), undefined);
  assert.equal(await readOpenBoardTasks({ listTasks: async () => 'bad' }, {}), undefined);

  const text = buildRootAutoResumeText(tasks);
  assert.ok(text.includes('t-1 [pending] 等用户确认升级（无 owner）'));
  assert.ok(text.includes('t-2 [in_progress] 实现根恢复（owner=lead-1）'));
  assert.ok(text.includes('用户'));
  assert.ok(!text.includes('t-3') && !text.includes('t-4'));
  assert.ok(!text.includes('t-3 [completed]'), '提示不能把 completed 当作未完成');

  const many = Array.from({ length: ROOT_AUTO_RESUME_MAX_TASKS + 2 }, (_, index) => ({
    id: `task-${index + 1}`,
    status: 'pending',
    subject: `主题-${index + 1}`,
  }));
  const longText = buildRootAutoResumeText(many);
  assert.ok(longText.includes('task-1') && longText.includes(`task-${ROOT_AUTO_RESUME_MAX_TASKS}`));
  assert.ok(!longText.includes(`task-${ROOT_AUTO_RESUME_MAX_TASKS + 1}`), '超出的任务不逐条列出');
  assert.ok(longText.includes('另有 2 项未列出'));
  assert.ok(longText.length < 1600);
});

test('5.6.0 回合边界：lastTurnOutcome 区分 completed / aborted / interrupted / unknown', () => {
  assert.equal(lastTurnOutcome(eventsCompleted()), 'completed');
  assert.equal(lastTurnOutcome(eventsInterrupted()), 'interrupted');
  assert.equal(lastTurnOutcome([
    { type: 'turn/start', seq: 1 },
    { type: 'turn/end', seq: 2, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } },
  ]), 'aborted');
  assert.equal(lastTurnOutcome([
    { type: 'turn/start', seq: 1 },
    { type: 'turn/end', seq: 2, data: { reason: { kind: 'interrupted' } } },
  ]), 'interrupted');
  assert.equal(lastTurnOutcome([]), 'unknown');
  assert.equal(lastTurnOutcome(undefined), 'unknown');
});

test('5.4.0 中断探测：跳过 owner、最多探测 maxProbes 个、异常按未中断', async () => {
  const read = [];
  const rows = [
    { id: 'old', createdAt: 1 },
    { id: 'newest', createdAt: 30 },
    { id: 'middle', createdAt: 20 },
    { id: 'owner', createdAt: 40 },
  ];
  const interrupted = await collectInterruptedChildIds({
    rows,
    openOwnerIds: new Set(['owner']),
    maxProbes: 2,
    timeoutMs: 500,
    sessionQuery: {
      readSession: async (id) => {
        read.push(id);
        if (id === 'newest') return { events: eventsInterrupted() };
        if (id === 'middle') throw new Error('boom');
        return { events: eventsCompleted() };
      },
    },
  });
  assert.deepEqual(read, ['newest', 'middle'], '按创建时间倒序探测、跳过 owner、最多 2 个');
  assert.deepEqual([...interrupted], ['newest']);

  const empty = await collectInterruptedChildIds({ rows, sessionQuery: undefined });
  assert.equal(empty.size, 0);

  const abortedAt = 5_000_000;
  const viaMarker = await collectInterruptedChildIds({
    rows: [{ id: 'parent-aborted', mode: 'continuable' }],
    maxProbes: 2,
    timeoutMs: 500,
    gracefulShutdownAt: abortedAt + 30_000,
    sessionQuery: { readSession: async () => ({ events: eventsAbortedParent(abortedAt) }) },
  });
  assert.deepEqual([...viaMarker], ['parent-aborted']);
  const withoutMarker = await collectInterruptedChildIds({
    rows: [{ id: 'parent-aborted', mode: 'continuable' }],
    maxProbes: 2,
    timeoutMs: 500,
    sessionQuery: { readSession: async () => ({ events: eventsAbortedParent(abortedAt) }) },
  });
  assert.equal(withoutMarker.size, 0);
});

test('5.4.0 恢复投递：只投递打断/未完成任务 owner；写共享报告；重复调用不重复投递', async () => {
  const state = getRestartAutoResumeState();
  const rootId = uid('recover-root');
  const openId = uid('recover-open');
  const interruptedId = uid('recover-interrupted');
  const doneId = uid('recover-done');
  const runningId = uid('recover-running');
  const sent = [];
  const services = {
    agents: { get: () => undefined },
    agentTeams: {
      listTasks: async () => [{ status: 'in_progress', ownerId: openId }],
    },
    sessionQuery: {
      readSession: async (id) => ({
        events: id === interruptedId ? eventsInterrupted() : eventsCompleted(),
      }),
    },
    subagents: {
      capacityOf: () => ({ running: 0, limit: 5 }),
      sendMessage: async (sender, targetId, content, options) => {
        sent.push({ sender, targetId, content, options });
        return `msg-${targetId}`;
      },
    },
  };
  const sender = { id: rootId };
  const rows = [
    { id: openId, name: 'lead-open', mode: 'continuable', activity: 'inactive' },
    { id: interruptedId, name: 'lead-interrupted', mode: 'continuable', activity: 'inactive' },
    { id: doneId, name: 'lead-done', mode: 'continuable', activity: 'inactive' },
    { id: runningId, name: 'lead-running', mode: 'continuable', activity: 'running' },
    { id: uid('recover-oneshot'), name: 'lead-oneshot', mode: 'one-shot', activity: 'inactive' },
  ];
  const outcome = await recoverOfflineDescendants({
    sender,
    sessionId: rootId,
    rows,
    getService: makeServices(services),
    state,
    now: () => 123,
  });
  assert.equal(outcome.status, 'done');
  assert.deepEqual([...(outcome.interruptedIds ?? [])], [interruptedId]);
  assert.deepEqual(sent.map((entry) => entry.targetId).sort(), [interruptedId, openId].sort());
  assert.ok(sent[0].content[0].text.includes('接着做'));
  assert.equal(outcome.report.woken.length, 2);
  assert.deepEqual(getAutoResumeReport(rootId)?.woken.map((row) => row.id).sort(), [interruptedId, openId].sort());
  assert.ok(state.woken.has(interruptedId) && state.woken.has(openId));

  const again = await recoverOfflineDescendants({
    sender,
    sessionId: rootId,
    rows,
    getService: makeServices(services),
    state,
  });
  assert.equal(again.status, 'done');
  assert.equal(sent.length, 2);
});

test('5.4.0 恢复投递：sendMessage 通道缺失返回 retry，不抛', async () => {
  const outcome = await recoverOfflineDescendants({
    sender: {},
    sessionId: uid('no-channel-root'),
    rows: [{ id: uid('no-channel-child'), name: 'lead-x', mode: 'continuable' }],
    getService: makeServices({
      agents: { get: () => undefined },
      subagents: {},
    }),
  });
  assert.equal(outcome.status, 'retry');
  assert.equal(outcome.reason, 'subagents-unavailable');
});

test('5.4.0 重试退避：按尝试序号翻倍并封顶 5 秒', () => {
  assert.equal(turnRecoveryRetryDelay(1), 900);
  assert.equal(turnRecoveryRetryDelay(2), 1800);
  assert.equal(turnRecoveryRetryDelay(3), 3600);
  assert.equal(turnRecoveryRetryDelay(4), 5000);
  assert.equal(turnRecoveryRetryDelay(10), 5000);
  assert.equal(turnRecoveryRetryDelay(0), 900);
});

test('5.6.0 空闲根自唤醒：只对 completed 且未完成任务的根投递一次 followup；running/interrupted/aborted 不投', async () => {
  const state = getRestartAutoResumeState();
  const rootId = uid('wake-idle-root');
  const openTasks = [
    { id: 'task-12', status: 'pending', subject: '独立验收安装器', ownerName: 'verifier' },
    { id: 'task-22', status: 'in_progress', subject: '只读验证升级', ownerId: 'lead-2', ownerName: 'lead-2' },
    { id: 'task-done', status: 'completed', subject: '已完成' },
  ];
  const followups = [];
  const rootAgentFor = (events, status = 'idle') => ({
    status,
    session: { id: rootId, header: { id: rootId }, snapshotEvents: () => events },
    followup: (message) => { followups.push(message); },
  });

  const running = await wakeIdleRootAgent({
    rootId,
    rootAgent: rootAgentFor(eventsCompleted(), 'running'),
    openTasks,
    state,
  });
  assert.equal(running.woken, false);
  assert.equal(running.reason, 'root-running');
  assert.equal(followups.length, 0);

  const interrupted = await wakeIdleRootAgent({
    rootId,
    rootAgent: rootAgentFor(eventsInterrupted()),
    openTasks,
    state,
  });
  assert.equal(interrupted.woken, false);
  assert.equal(interrupted.reason, 'root-turn-interrupted');

  const aborted = await wakeIdleRootAgent({
    rootId,
    rootAgent: rootAgentFor([
      { type: 'turn/start', seq: 1 },
      { type: 'turn/end', seq: 2, time: 3, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } },
    ]),
    openTasks,
    state,
  });
  assert.equal(aborted.woken, false);
  assert.equal(aborted.reason, 'root-turn-aborted');
  assert.equal(followups.length, 0);
  assert.equal((await wakeIdleRootAgent({
    rootId,
    rootAgent: { session: { snapshotEvents: () => eventsCompleted() } },
    openTasks,
    state,
  })).reason, 'followup-unavailable');
  assert.equal((await wakeIdleRootAgent({
    rootId: uid('wake-idle-none'),
    rootAgent: rootAgentFor(eventsCompleted()),
    openTasks: [{ id: 'done', status: 'completed' }],
    state,
  })).reason, 'no-open-tasks');

  const ok = await wakeIdleRootAgent({
    rootId,
    rootAgent: rootAgentFor(eventsCompleted()),
    openTasks,
    state,
    now: 777,
  });
  assert.equal(ok.woken, true);
  assert.equal(ok.at, 777);
  assert.equal(followups.length, 1);
  const message = followups[0];
  assert.equal(message.role, 'user');
  assert.equal(typeof message.id, 'string');
  assert.ok(message.id.length >= 16);
  assert.equal(message.source.kind, ROOT_AUTO_RESUME_SOURCE_KIND);
  assert.equal(message.source.summary, '宿主重启后自动恢复');
  const text = message.content[0].text;
  assert.ok(text.includes('task-12 [pending] 独立验收安装器（无 owner）'));
  assert.ok(text.includes('task-22 [in_progress] 只读验证升级（owner=lead-2）'));
  assert.ok(text.includes('宿主重启后自动恢复'));
  assert.ok(!text.includes('task-done'));

  const again = await wakeIdleRootAgent({
    rootId,
    rootAgent: rootAgentFor(eventsCompleted()),
    openTasks,
    state,
  });
  assert.equal(again.woken, false);
  assert.equal(again.reason, 'already-woken');
  assert.equal(followups.length, 1, '同一进程同一根只投一次');
});

// ------------------------------------------------------ 启动恢复控制器 ---

/**
 * 造一个可控的启动恢复夹具（假 timer + 可编排目录读取）。
 *
 * @param {object} [options] - 参数。
 * @param {Function | object[]} [options.rowsByCall] - `(call, childId) => rows`；缺省返回一个离线下级。
 * @param {boolean} [options.resolveFails] - `resolveAgent` 是否失败。
 * @param {boolean} [options.autoResume] - 开关。
 * @param {Function | object[]} [options.tasksByCall] - `(call) => tasks` 或固定任务数组（投影到 `agentTeam`）。
 * @param {Function | object[]} [options.childEvents] - 下级日志事件（默认被打断）。
 * @param {object[]} [options.rootEvents] - 根会话事件（默认已完成回合）。
 * @param {boolean} [options.sendFails] - 下级投递通道是否抛错。
 * @returns {object} 夹具。
 */
function makeStartupFixture({
  rowsByCall,
  resolveFails = false,
  autoResume = true,
  tasksByCall,
  childEvents,
  rootEvents = eventsCompleted(),
  sendFails = false,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'commander-startup-recovery-'));
  const rootId = uid('startup-root');
  const childId = uid('startup-child');
  recordActiveRoot({ file: restartRootIndexFile(dir), rootId, now: 500 });
  const timers = [];
  const calls = { resolve: 0, send: 0, readSession: 0, observe: 0 };
  const sent = [];
  const followups = [];
  const rootAgent = {
    id: rootId,
    status: 'idle',
    session: {
      id: rootId,
      header: { id: rootId },
      snapshotEvents: () => rootEvents,
    },
    followup: (message) => {
      followups.push(message);
      return undefined;
    },
  };
  let observeCall = 0;
  const tasksForCall = (call) => (typeof tasksByCall === 'function' ? tasksByCall(call, childId) : tasksByCall);
  const services = {
    agents: { get: () => undefined },
    sessionController: {
      resolveAgent: async () => {
        calls.resolve += 1;
        return resolveFails ? { error: new Error('resolve failed') } : { agent: rootAgent };
      },
    },
    sessionQuery: {
      observeSession: async () => {
        calls.observe += 1;
        observeCall += 1;
        const specs = typeof rowsByCall === 'function' ? rowsByCall(observeCall, childId) : rowsByCall;
        const rows = Array.isArray(specs) ? specs : [{ id: childId, name: 'lead-startup', mode: 'continuable' }];
        const tasks = tasksForCall(observeCall);
        return {
          projections: {
            values: {
              subagentCatalog: rows,
              ...(Array.isArray(tasks) ? { agentTeam: { enabled: true, tasks } } : {}),
            },
          },
          [Symbol.dispose]: () => {},
        };
      },
      readSession: async () => {
        calls.readSession += 1;
        return { events: typeof childEvents === 'function' ? childEvents() : (childEvents ?? eventsInterrupted()) };
      },
    },
    agentTeams: { listTasks: async () => tasksForCall(observeCall) ?? [] },
    subagents: {
      capacityOf: () => ({ running: 0, limit: 5 }),
      sendMessage: async (sender, targetId, content) => {
        if (sendFails) throw new Error('child unavailable');
        calls.send += 1;
        sent.push({ sender, targetId, content });
        return `msg-${targetId}`;
      },
    },
  };
  const controller = createStartupRecovery({
    getService: makeServices(services),
    getOptions: () => ({ stateDir: dir, autoResumeOnRestart: autoResume }),
    logger: { info: () => {}, warn: () => {}, debug: () => {} },
    setTimeoutFn: (fn, ms) => {
      const handle = { fn, ms, cleared: false };
      timers.push(handle);
      return handle;
    },
    clearTimeoutFn: (handle) => {
      if (handle && typeof handle === 'object') handle.cleared = true;
    },
    initialDelayMs: 50,
    roundRetryMs: 20,
    maxRounds: 3,
    catalogTimeoutMs: 0,
    probeTimeoutMs: 0,
    now: () => 1000,
  });
  return {
    dir, rootId, childId, sent, calls, timers, controller, followups, rootAgent,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('5.4.0 启动恢复：首轮目录为空先确认重试，第二轮目录出现后唤醒并结束（不依赖根会话有回合）', async () => {
  const fx = makeStartupFixture({
    rowsByCall: (call, childId) => (call === 1 ? [] : [{ id: childId, name: 'lead-startup', mode: 'continuable' }]),
  });
  try {
    const stop = fx.controller.start();
    assert.equal(fx.timers.length, 1);
    assert.equal(fx.timers[0].ms, 50);
    assert.equal(fx.timers[0].cleared, false);

    fx.timers[0].fn();
    await flush();
    assert.equal(fx.calls.observe, 1);
    assert.equal(fx.calls.send, 0, '首轮空目录不能投递');
    assert.equal(fx.timers.length, 2, '空目录后应安排下一轮确认');
    assert.equal(fx.timers[1].ms, 20);

    fx.timers[1].fn();
    await flush();
    assert.equal(fx.calls.observe, 2);
    assert.equal(fx.calls.resolve, 1);
    assert.equal(fx.calls.readSession, 1);
    assert.equal(fx.calls.send, 1);
    assert.equal(fx.sent[0].sender.id, fx.rootId);
    assert.equal(fx.sent[0].targetId, fx.childId);
    assert.ok(fx.sent[0].content[0].text.includes('接着做'));
    assert.equal(fx.timers.length, 2, '唤醒后该根已 settled，不再安排下一轮');
    stop();
  } finally {
    fx.cleanup();
  }
});

test('5.4.0 启动恢复：连续两轮空目录确认后结束（有轮次上限，不无限重试）', async () => {
  const fx = makeStartupFixture({ rowsByCall: () => [] });
  try {
    fx.controller.start();
    fx.timers[0].fn();
    await flush();
    assert.equal(fx.timers.length, 2);
    fx.timers[1].fn();
    await flush();
    assert.equal(fx.timers.length, 2, '第二次确认空后结束');
    assert.equal(fx.calls.send, 0);
    fx.controller.stop();
  } finally {
    fx.cleanup();
  }
});

test('5.4.0 启动恢复：解析根会话失败会重试到 maxRounds 后停止；stop 清理定时器', async () => {
  const fx = makeStartupFixture({ resolveFails: true });
  try {
    fx.controller.start();
    for (let round = 0; round < 5; round += 1) {
      const timer = fx.timers[round];
      if (timer === undefined) break;
      timer.fn();
      await flush();
    }
    assert.equal(fx.calls.send, 0);
    assert.equal(fx.calls.resolve, 3, '最多 3 轮，每轮解析一次失败');
    assert.equal(fx.timers.length, 3, '达到最大轮次后不再安排定时器');
    assert.equal(fx.timers.every((timer) => timer.cleared === false), true);

    const other = makeStartupFixture();
    try {
      const stopOther = other.controller.start();
      assert.equal(other.timers.length, 1);
      stopOther();
      assert.equal(other.timers[0].cleared, true);
      other.timers[0].fn();
      await flush();
      assert.equal(other.calls.resolve, 0);
      assert.equal(other.calls.send, 0);
    } finally {
      other.cleanup();
    }
  } finally {
    fx.cleanup();
  }
});

test('5.4.0 启动恢复：autoResumeOnRestart=false 时不扫描；根索引缺失时 no-op', async () => {
  const off = makeStartupFixture({ autoResume: false });
  try {
    off.controller.start();
    off.timers[0].fn();
    await flush();
    assert.equal(off.calls.observe, 0);
    assert.equal(off.calls.send, 0);
  } finally {
    off.cleanup();
  }

  const dir = mkdtempSync(join(tmpdir(), 'commander-startup-empty-'));
  try {
    const calls = { observe: 0 };
    const controller = createStartupRecovery({
      getService: (name) => (name === 'sessionQuery' ? { observeSession: async () => { calls.observe += 1; } } : undefined),
      getOptions: () => ({ stateDir: dir, autoResumeOnRestart: true }),
      logger: { info: () => {}, warn: () => {}, debug: () => {} },
      setTimeoutFn: (fn) => ({ fn }),
      clearTimeoutFn: () => {},
      initialDelayMs: 0,
    });
    await controller.runRound();
    assert.equal(calls.observe, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5.4.0 启动恢复：同一 stateDir 同时只有一个控制器持锁调度；释放后可重新启动', () => {
  const dir = mkdtempSync(join(tmpdir(), 'commander-startup-lock-'));
  try {
    recordActiveRoot({ file: restartRootIndexFile(dir), rootId: uid('lock-root'), now: 100 });
    const makeController = (timers) => createStartupRecovery({
      getService: () => ({}),
      getOptions: () => ({ stateDir: dir, autoResumeOnRestart: true }),
      logger: { info: () => {}, warn: () => {}, debug: () => {} },
      setTimeoutFn: (fn, ms) => {
        const handle = { fn, ms, cleared: false };
        timers.push(handle);
        return handle;
      },
      clearTimeoutFn: (handle) => { if (handle && typeof handle === 'object') handle.cleared = true; },
      initialDelayMs: 10,
      roundRetryMs: 10,
      maxRounds: 2,
    });
    const timersA = [];
    const timersB = [];
    const timersC = [];
    const a = makeController(timersA);
    const b = makeController(timersB);
    const stopA = a.start();
    assert.equal(timersA.length, 1);
    b.start();
    assert.equal(timersB.length, 0, '第二个同 stateDir 实例不应重复调度');
    stopA();
    assert.equal(timersA[0].cleared, true);
    const c = makeController(timersC);
    const stopC = c.start();
    assert.equal(timersC.length, 1, '前一个释放锁后新实例可以调度');
    stopC();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5.6.0 启动恢复：离线根无被打断下级、仅任务 owner 离线时仍解析根并冷唤醒 owner', async () => {
  const fx = makeStartupFixture({
    rowsByCall: (_, childId) => [{ id: childId, name: 'lead-owner-only', mode: 'continuable' }],
    childEvents: eventsCompleted(),
    rootEvents: eventsCompleted(),
    tasksByCall: (_, childId) => [
      { id: 'task-owner-only', status: 'in_progress', subject: '交给离线下级', ownerId: childId },
      { id: 'task-done', status: 'completed', subject: '已完成' },
    ],
  });
  try {
    fx.controller.start();
    fx.timers[0].fn();
    await flush(12);
    assert.equal(fx.calls.observe, 1);
    assert.equal(fx.calls.resolve, 1, '仅 owner 候选也必须解析根，不能提前 settled');
    assert.equal(fx.calls.readSession, 0, 'owner 候选无需探测被打断状态');
    assert.equal(fx.calls.send, 1, '必须冷唤醒仍持有未完成任务的 owner 下级');
    assert.equal(fx.sent[0].targetId, fx.childId);
    assert.equal(fx.followups.length, 0, '已唤醒下级时不再额外唤醒根');
    assert.equal(fx.timers.length, 1);
    fx.controller.stop();
  } finally {
    fx.cleanup();
  }
});

test('5.6.0 启动恢复：下级都无需恢复但任务板仍有未完成任务时，followup 唤醒空闲指挥官根', async () => {
  const fx = makeStartupFixture({
    rowsByCall: (_, childId) => [
      { id: childId, name: 'lead-finished', mode: 'continuable' },
      { id: uid('startup-lead-2'), name: 'lead-idle', mode: 'continuable' },
    ],
    childEvents: eventsCompleted(),
    rootEvents: eventsCompleted(),
    tasksByCall: () => [
      { id: 'task-12', status: 'pending', subject: '独立验收安装器、桌面入口与发布' },
      { id: 'task-22', status: 'pending', subject: '受控升级后只读验证与启动 QQ' },
    ],
  });
  try {
    fx.controller.start();
    fx.timers[0].fn();
    await flush(12);
    assert.equal(fx.calls.observe, 1);
    assert.equal(fx.calls.resolve, 1);
    assert.equal(fx.calls.send, 0);
    assert.equal(fx.followups.length, 1, '应唤醒空闲根一次');
    const message = fx.followups[0];
    assert.equal(message.role, 'user');
    assert.equal(message.source.kind, ROOT_AUTO_RESUME_SOURCE_KIND);
    assert.ok(message.content[0].text.includes('task-12 [pending]'));
    assert.ok(message.content[0].text.includes('task-22 [pending]'));
    assert.ok(message.content[0].text.includes('无 owner'));
    assert.equal(fx.timers.length, 1, '唤醒根后本轮 settled，不再安排重试');

    await fx.controller.runRound();
    assert.equal(fx.followups.length, 1, '同一进程同一根不重复注入');
    fx.controller.stop();
  } finally {
    fx.cleanup();
  }
});

test('5.6.0 启动恢复：根回合仍开放/被打断时留给官方续跑，不 followup 根', async () => {
  const fx = makeStartupFixture({
    rowsByCall: (_, childId) => [{ id: childId, name: 'lead-completed', mode: 'continuable' }],
    childEvents: eventsCompleted(),
    rootEvents: eventsInterrupted(),
    tasksByCall: () => [{ id: 'task-open-root', status: 'pending', subject: '等待继续' }],
  });
  try {
    fx.controller.start();
    fx.timers[0].fn();
    await flush(12);
    assert.equal(fx.calls.resolve, 1);
    assert.equal(fx.followups.length, 0, '根部回合被打断时由 session-auto-resume 负责');
    assert.equal(fx.calls.send, 0);
    fx.controller.stop();
  } finally {
    fx.cleanup();
  }
});

test('5.6.0 启动恢复：任务 owner 下级投递失败时退回到唤醒空闲根', async () => {
  const fx = makeStartupFixture({
    rowsByCall: (_, childId) => [{ id: childId, name: 'lead-gone', mode: 'continuable' }],
    childEvents: eventsCompleted(),
    rootEvents: eventsCompleted(),
    sendFails: true,
    tasksByCall: (_, childId) => [
      { id: 'task-owner-gone', status: 'in_progress', subject: '已经无法恢复的下级', ownerId: childId },
    ],
  });
  try {
    fx.controller.start();
    fx.timers[0].fn();
    await flush(12);
    assert.equal(fx.calls.resolve, 1);
    assert.equal(fx.calls.send, 0, '投递抛错不计数为成功');
    assert.equal(fx.followups.length, 1, '下级无法投递时必须叫醒根自行处理');
    assert.ok(fx.followups[0].content[0].text.includes('task-owner-gone [in_progress]'));
    fx.controller.stop();
  } finally {
    fx.cleanup();
  }
});

test('5.6.0 启动恢复：任务板投影明确为空时，completed 下级不解析根、不唤醒根', async () => {
  const fx = makeStartupFixture({
    rowsByCall: (_, childId) => [{ id: childId, name: 'lead-completed', mode: 'continuable' }],
    childEvents: eventsCompleted(),
    rootEvents: eventsCompleted(),
    tasksByCall: () => [],
  });
  try {
    fx.controller.start();
    fx.timers[0].fn();
    await flush(12);
    assert.equal(fx.calls.observe, 1);
    assert.equal(fx.calls.resolve, 0, '没有被打断候选也没有未完成任务时不冷启动根');
    assert.equal(fx.calls.send, 0);
    assert.equal(fx.followups.length, 0);
    assert.equal(fx.timers.length, 1);
    fx.controller.stop();
  } finally {
    fx.cleanup();
  }
});

// ------------------------------------------------------------ index 接线 ---

test('5.4.0 index 接线：apply 安排启动扫描，并按根索引唤醒被打断的下级', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'commander-startup-wire-'));
  const rootId = uid('host-root');
  const childId = uid('host-child');
  recordActiveRoot({ file: restartRootIndexFile(dir), rootId, now: Date.now() });
  const sent = [];
  const rootAgent = { id: rootId, session: { id: rootId, header: { id: rootId } } };
  const services = {
    agents: { get: () => undefined, list: () => [rootAgent] },
    sessionController: { resolveAgent: async () => ({ agent: rootAgent }) },
    sessionQuery: {
      observeSession: async () => ({
        projections: { values: { subagentCatalog: [{ id: childId, name: 'lead-host', mode: 'continuable' }] } },
        [Symbol.dispose]: () => {},
      }),
      readSession: async () => ({ events: eventsInterrupted() }),
    },
    agentTeams: { listTasks: async () => [] },
    subagents: {
      capacityOf: () => ({ running: 0, limit: 5 }),
      sendMessage: async (sender, targetId, content) => { sent.push({ sender, targetId, content }); return 'msg'; },
    },
  };
  const ctx = {
    logger: { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} },
    get: (name) => services[name],
    on: () => () => {},
    effect: (callback) => {
      const dispose = callback();
      if (typeof dispose === 'function') {
        disposers.push(dispose);
        return dispose;
      }
      return () => {};
    },
    provide: () => () => {},
    inject: (deps, callback) => {
      const scoped = {
        ...ctx,
        ...(deps.includes('settings') ? { settings: { configure: () => () => {} } } : {}),
      };
      callback(scoped);
      return () => {};
    },
  };
  const disposers = [];
  // 捕获 apply 里 `recovery.start()` 安排的 6s 定时器，避免测试等 6 秒。
  const realSetTimeout = globalThis.setTimeout;
  let startupTimer;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 6_000) {
      startupTimer = { fn, ms };
      return { unref: () => {} };
    }
    return realSetTimeout(fn, ms, ...args);
  };
  try {
    const config = {
      ...Config({ stateDir: dir, eventInbox: false, taskPresets: { roles: [], teams: [] } }),
      taskPresets: { get: () => ({ roles: [], teams: [] }) },
    };
    applyHost(ctx, config);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.ok(startupTimer, 'index.js 必须安排启动恢复定时器');
  startupTimer.fn();
  await flush(30);
  const deadline = Date.now() + 3000;
  while (sent.length === 0 && Date.now() < deadline) await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal(sent.length, 1, `应唤醒被打断的下级，实际 ${JSON.stringify(sent)}`);
  assert.equal(sent[0].targetId, childId);
  assert.equal(sent[0].sender, rootAgent);
  // 卸载清理：调用 apply 注册的 effect disposer，应重新快照在线根并写出优雅关停标记。
  rmSync(restartRootIndexFile(dir), { force: true });
  for (const dispose of disposers) {
    try {
      dispose();
    } catch {
      // 其他效果的清理不影响本断言。
    }
  }
  const index = loadRootIndex(restartRootIndexFile(dir));
  assert.ok(index.roots[rootId], '关停快照必须把在线根会话写入根索引');
  const marker = JSON.parse(readFileSync(join(dir, RESTART_SHUTDOWN_MARKER_FILE), 'utf8'));
  assert.equal(Number.isFinite(marker.at) && marker.at > 0, true);
  rmSync(dir, { recursive: true, force: true });
});

test('5.5.0 README 防漂移：当前恢复语义与根索引登记时点限制必须写明', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const phrase of [
    "mode: 'continuable'",
    'restart-recovery-shutdown.json',
    'aborted + parent',
    'restart-recovery-roots.json',
    '重启恢复根索引的登记时点',
    '根索引在指挥者根会话每次 `turn/start`、插件加载（apply）与宿主优雅关停时对在线指挥官根做快照时登记',
    '从未产生过根回合且未被 apply/关停快照覆盖到的旧冷会话不会被启动扫描主动恢复',
    '官方续跑或用户打开触发的首回合恢复仍在该回合生效',
    '任务板仍有 `pending` / `in_progress` 任务且根会话上一回合已 `completed`',
    '宿主重启后自动恢复',
    '没有被打断候选且任务板没有未完成任务时不会为恢复而冷启动根会话',
    '宿主崩溃或被强杀时不会执行优雅关停快照',
  ]) {
    assert.ok(readme.includes(phrase), `README 缺少当前恢复语义或边界：${phrase}`);
  }
});
