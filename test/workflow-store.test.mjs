/**
 * 工作区记录存储层（`lib/workflow-store.js`）的测试。
 *
 * 这层是编排器的**唯一磁盘写入口**，所以测试要钉住的不是「函数能跑」，而是它的四条承诺：
 *
 * 1. **记录放对地方、写下去能读回来**：目录自己建、原子写不留半截文件、`updatedAt` 刷新；
 * 2. **记录坏了能起**：解析失败 → 备份 + `corrupt` 标记；坏节点丢掉但好节点保留并给 warning；
 * 3. **两个写者不互相踩**：`withLock` 串行、陈旧锁可抢占、拿不到锁抛可执行错误（不静默丢写）；
 * 4. **交票语义正确**：非法票读成 `null`、`writeReport` 拒绝写坏票、`clearReport` 能清票
 *    （否则节点重试会被旧票秒杀）；任务书截断；归档只留最近 `MAX_ARCHIVED_RUNS` 份。
 *
 * 每条用例都只写 `mkdtemp` 建的临时目录，测试结束即删，绝不碰仓库目录。
 */

import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  BRIEF_FILE,
  LIMITS,
  LOCK_FILE,
  NODE_STATE,
  NODES_DIR,
  REPORT_FILE,
  RUN_FILE,
  RUN_MODE,
  RUN_STATUS,
  RUNS_DIR,
  WORKFLOW_DIR,
  WORKFLOW_SCHEMA_VERSION,
} from '../lib/workflow-contract.js';
import {
  archiveRun,
  clearReport,
  listArchivedRuns,
  loadRun,
  readBrief,
  readReport,
  saveRun,
  withLock,
  workflowPaths,
  writeBrief,
  writeReport,
} from '../lib/workflow-store.js';

// ---------------------------------------------------------------- 夹具 ---

/** 建一个临时工作区目录，并在测试结束后清理。 */
function tempWorkspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'commander-workflow-store-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** 等待若干毫秒（给锁轮询与归档 mtime 排序留出确定性间隔）。 */
function sleep(milliseconds) {
  return new Promise((done) => setTimeout(done, milliseconds));
}

/** 一个 contract 形状的节点。 */
function makeNode(id, state = NODE_STATE.TODO, overrides = {}) {
  return {
    id,
    title: `节点 ${id}`,
    objective: '',
    acceptance: ['判据'],
    scope: [],
    deps: [],
    state,
    sessionId: null,
    attempts: 0,
    dispatchedAt: null,
    endedAt: null,
    report: null,
    history: [],
    ...overrides,
  };
}

/** 一个 contract 形状的运行记录。 */
function makeRun(overrides = {}) {
  return {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    runId: 'r-test-1',
    title: '测试运行',
    workspace: 'E:\\workspace',
    mode: RUN_MODE.MANUAL,
    paused: false,
    cancelled: false,
    policies: { parallel: 3 },
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    nodes: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------- 路径 ---

test('workflowPaths：目录布局正确，非法工作区 / 非法节点 id 被拒', () => {
  const workspace = 'E:\\tmp\\ws';
  const paths = workflowPaths(workspace);

  assert.equal(paths.dir, join(workspace, WORKFLOW_DIR));
  assert.equal(paths.runFile, join(paths.dir, RUN_FILE));
  assert.equal(paths.runsDir, join(paths.dir, RUNS_DIR));
  assert.equal(paths.nodesDir, join(paths.dir, NODES_DIR));
  assert.equal(paths.lockFile, join(paths.dir, LOCK_FILE));

  assert.equal(paths.nodeDir('n-1'), join(paths.nodesDir, 'n-1'));
  assert.equal(paths.briefFile('n-1'), join(paths.nodesDir, 'n-1', BRIEF_FILE));
  assert.equal(paths.reportFile('n-1'), join(paths.nodesDir, 'n-1', REPORT_FILE));

  // 空工作区不可能有记录目录，必须早失败（否则会写到进程 cwd 里）。
  assert.throws(() => workflowPaths(''), /工作区路径为空/u);
  assert.throws(() => workflowPaths('   '), /工作区路径为空/u);
  // 节点 id 会成为目录名：`../evil` 这类值必须被拒，而不是逃出工作区。
  assert.throws(() => paths.nodeDir('../evil'), /节点 id 不合法/u);
  assert.throws(() => paths.reportFile('../evil'), /节点 id 不合法/u);
});

// ---------------------------------------------------------------- 原子写 / 载入 ---

test('saveRun：自动建目录、刷新 updatedAt、原子写后能原样读回、不留临时文件', (t) => {
  const workspace = tempWorkspace(t);
  const run = makeRun({ nodes: [makeNode('n-1')] });
  const before = run.updatedAt;
  const paths = workflowPaths(workspace);

  assert.equal(existsSync(paths.dir), false, '写之前不应有 .commander 目录');
  saveRun(workspace, run);

  assert.equal(existsSync(paths.runFile), true);
  assert.ok(run.updatedAt > before, 'saveRun 应刷新入参的 updatedAt');
  assert.deepEqual(loadRun(workspace).warnings, []);
  assert.equal(loadRun(workspace).corrupt, false);
  assert.deepEqual(loadRun(workspace).run, run, '原子写后应能原样读回');

  // 磁盘上的 JSON 合法，且 updatedAt 就是刷新后的值。
  const disk = JSON.parse(readFileSync(paths.runFile, 'utf8'));
  assert.equal(disk.updatedAt, run.updatedAt);
  // 原子写不应留下临时文件。
  const leftovers = readdirSync(paths.dir).filter((name) => name.includes('.tmp-'));
  assert.deepEqual(leftovers, []);
});

test('loadRun：文件不存在 → run:null、无 warning、corrupt:false', (t) => {
  const workspace = tempWorkspace(t);
  assert.deepEqual(loadRun(workspace), { run: null, warnings: [], corrupt: false, foreignSchema: false });
});

test('loadRun：JSON 损坏 → 备份原文件 + corrupt 标记 + 一条 warning', (t) => {
  const workspace = tempWorkspace(t);
  const paths = workflowPaths(workspace);
  const broken = '{ 这不是 JSON';
  mkdirSync(paths.dir, { recursive: true });
  writeFileSync(paths.runFile, broken, 'utf8');

  const loaded = loadRun(workspace);
  assert.equal(loaded.corrupt, true);
  assert.equal(loaded.run, null);
  assert.equal(loaded.warnings.length, 1, '损坏只报一条 warning');
  assert.match(loaded.warnings[0], /损坏/u);
  assert.match(loaded.warnings[0], /备份/u);

  // 原文件改名备份（证据不丢），原路径已空出。
  assert.equal(existsSync(paths.runFile), false, '损坏文件应被改名备份而不是留在原地');
  const backups = readdirSync(paths.dir).filter((name) => name.startsWith('run.json.corrupt-'));
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(join(paths.dir, backups[0]), 'utf8'), broken);

  // 损坏后仍能重新开始：写一份新的运行记录，载入不再是 corrupt。
  saveRun(workspace, makeRun());
  const reloaded = loadRun(workspace);
  assert.equal(reloaded.corrupt, false);
  assert.equal(reloaded.run.runId, 'r-test-1');
});

test('loadRun：JSON 合法但组不成运行记录（缺 runId）→ 同样按损坏处理并备份', (t) => {
  const workspace = tempWorkspace(t);
  const paths = workflowPaths(workspace);
  mkdirSync(paths.dir, { recursive: true });
  writeFileSync(paths.runFile, JSON.stringify({ nodes: [] }), 'utf8');

  const loaded = loadRun(workspace);
  assert.equal(loaded.corrupt, true);
  assert.equal(loaded.run, null);
  assert.ok(loaded.warnings.some((line) => line.includes('runId')), loaded.warnings.join('；'));
  const backups = readdirSync(paths.dir).filter((name) => name.startsWith('run.json.corrupt-'));
  assert.equal(backups.length, 1, '不可用的记录也要留证据');
});

test('loadRun：sanitize 丢弃坏节点，保留好节点并给 warning', (t) => {
  const workspace = tempWorkspace(t);
  const paths = workflowPaths(workspace);
  mkdirSync(paths.dir, { recursive: true });
  const raw = {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    runId: 'r-sanitize',
    title: '带坏记录的运行',
    workspace: 'E:\\workspace',
    mode: RUN_MODE.MANUAL,
    paused: false,
    cancelled: false,
    policies: { parallel: 3 },
    createdAt: 1,
    updatedAt: 2,
    nodes: [
      // 好节点：但依赖了一个不存在的节点（依赖应被丢掉并给 warning）。
      makeNode('n-good', NODE_STATE.TODO, { deps: ['n-missing'] }),
      // 坏 id：不能用作目录名。
      makeNode('bad id!'),
      // 坏状态：不在 NODE_STATE 里。
      { ...makeNode('n-bad-state'), state: 'sleeping' },
      // 重复 id：后出现的丢掉。
      { ...makeNode('n-good'), title: '重复节点' },
    ],
  };
  writeFileSync(paths.runFile, JSON.stringify(raw), 'utf8');

  const loaded = loadRun(workspace);
  assert.equal(loaded.corrupt, false, '干净的坏节点只是丢弃，不算整份记录损坏');
  assert.equal(loaded.run.nodes.length, 1, '只应保留好节点');
  assert.equal(loaded.run.nodes[0].id, 'n-good');
  assert.deepEqual(loaded.run.nodes[0].deps, [], '指向不存在节点的依赖应被丢掉');
  const warnings = loaded.warnings.join('；');
  assert.match(warnings, /丢弃一个节点/u);
  assert.match(warnings, /重复节点 id/u);
  assert.match(warnings, /依赖不存在/u);
});

// ---------------------------------------------------------------- 交票 ---

test('writeReport / readReport：往返、at 自动补、非法票拒绝写入', (t) => {
  const workspace = tempWorkspace(t);
  const written = writeReport(workspace, 'n-1', {
    status: 'completed',
    summary: '做完了',
    outputs: { commit: 'abc123' },
  });
  assert.equal(written.status, 'completed');
  assert.equal(written.summary, '做完了');
  assert.equal(written.outputs.commit, 'abc123');
  assert.ok(written.at > 0, '没给 at 时应补当前时间');
  assert.deepEqual(readReport(workspace, 'n-1'), written, '写入后应能原样读回');

  // 非法票必须拒绝写入（写一张读不出来的票等于没交），且不覆盖已有的合法票。
  assert.throws(() => writeReport(workspace, 'n-1', { status: 'sleeping', summary: 'x' }), /交票不合法/u);
  assert.throws(() => writeReport(workspace, 'n-1', { status: 'completed', summary: '   ' }), /交票不合法/u);
  assert.throws(() => writeReport(workspace, '../evil', { status: 'completed', summary: 'x' }), /节点 id 不合法/u);
  assert.deepEqual(readReport(workspace, 'n-1'), written, '非法写入不应破坏已有交票');
});

test('readReport：不存在 / JSON 损坏 / 非法票 / 非法 id 一律返回 null', (t) => {
  const workspace = tempWorkspace(t);
  const paths = workflowPaths(workspace);

  assert.equal(readReport(workspace, 'n-missing'), null);
  assert.equal(readReport(workspace, '../evil'), null);

  mkdirSync(paths.nodeDir('n-bad-json'), { recursive: true });
  writeFileSync(paths.reportFile('n-bad-json'), '{ broken', 'utf8');
  assert.equal(readReport(workspace, 'n-bad-json'), null);

  mkdirSync(paths.nodeDir('n-bad-ticket'), { recursive: true });
  writeFileSync(paths.reportFile('n-bad-ticket'), JSON.stringify({ status: 'happy', summary: 'x' }), 'utf8');
  assert.equal(readReport(workspace, 'n-bad-ticket'), null);

  mkdirSync(paths.nodeDir('n-empty-summary'), { recursive: true });
  writeFileSync(paths.reportFile('n-empty-summary'), JSON.stringify({ status: 'completed', summary: '' }), 'utf8');
  assert.equal(readReport(workspace, 'n-empty-summary'), null);
});

test('clearReport：有票删掉返回 true，再删返回 false；删后 readReport 变 null', (t) => {
  const workspace = tempWorkspace(t);
  writeReport(workspace, 'n-1', { status: 'completed', summary: '旧票' });
  assert.notEqual(readReport(workspace, 'n-1'), null);

  // 重试前清票：否则旧票会把重试立刻判成 done。
  assert.equal(clearReport(workspace, 'n-1'), true);
  assert.equal(readReport(workspace, 'n-1'), null);
  assert.equal(clearReport(workspace, 'n-1'), false);
  assert.equal(clearReport(workspace, 'n-missing'), false);
  assert.equal(clearReport(workspace, '../evil'), false);
});

// ---------------------------------------------------------------- 任务书 ---

test('writeBrief / readBrief：截断到 MAX_BRIEF、原样读写、不存在返回 null', (t) => {
  const workspace = tempWorkspace(t);

  const longText = 'x'.repeat(LIMITS.MAX_BRIEF + 500);
  const written = writeBrief(workspace, 'n-1', longText);
  assert.equal(written.length, LIMITS.MAX_BRIEF, '超长任务书应截断到上限');
  assert.equal(readBrief(workspace, 'n-1'), written, '读回的就是实际写入的内容');
  assert.equal(written, longText.slice(0, LIMITS.MAX_BRIEF));

  // 原样写入：不 trim、不追加换行（任务书正文由调用方决定格式）。
  const brief = '# 任务书\n\n第一段\n第二段\n';
  assert.equal(writeBrief(workspace, 'n-1', brief), brief);
  assert.equal(readBrief(workspace, 'n-1'), brief);

  assert.equal(readBrief(workspace, 'n-missing'), null);
  assert.equal(readBrief(workspace, '../evil'), null);

  // 写任务书会自己建节点目录。
  assert.equal(existsSync(workflowPaths(workspace).nodeDir('n-1')), true);
});

// ---------------------------------------------------------------- 归档 ---

test('archiveRun：写 runs/<runId>.json，按 MAX_ARCHIVED_RUNS 裁掉最旧的，list 按 updatedAt 降序', async (t) => {
  const workspace = tempWorkspace(t);
  const paths = workflowPaths(workspace);
  const total = LIMITS.MAX_ARCHIVED_RUNS + 5;
  const archived = [];

  for (let index = 0; index < total; index += 1) {
    const run = makeRun({
      runId: `r-${String(index).padStart(3, '0')}`,
      title: `运行 ${index}`,
      updatedAt: 1_700_000_000_000 + index * 1000,
      nodes: [makeNode('n-1', NODE_STATE.DONE)],
    });
    const file = archiveRun(workspace, run);
    archived.push({ file, runId: run.runId });
    // 归档文件的修改时间就是"归档顺序"；拉开间隔，裁剪顺序才是确定的。
    await sleep(6);
  }

  const names = readdirSync(paths.runsDir).filter((name) => name.endsWith('.json'));
  assert.equal(names.length, LIMITS.MAX_ARCHIVED_RUNS, '归档目录应只保留最近的份数');

  const dropped = archived.slice(0, total - LIMITS.MAX_ARCHIVED_RUNS);
  const kept = archived.slice(total - LIMITS.MAX_ARCHIVED_RUNS);
  for (const entry of dropped) {
    assert.equal(existsSync(entry.file), false, `最旧的 ${entry.runId} 应被裁掉`);
  }
  for (const entry of kept) {
    assert.equal(existsSync(entry.file), true, `最近的 ${entry.runId} 应保留`);
  }

  const rows = listArchivedRuns(workspace);
  assert.equal(rows.length, LIMITS.MAX_ARCHIVED_RUNS);
  for (let index = 1; index < rows.length; index += 1) {
    assert.ok(rows[index - 1].updatedAt >= rows[index].updatedAt, '列表应按 updatedAt 降序');
  }
  assert.equal(rows[0].runId, `r-${String(total - 1).padStart(3, '0')}`);
  assert.equal(rows[0].title, `运行 ${total - 1}`);
  assert.equal(rows[0].status, RUN_STATUS.DONE, '归档里的 status 由 graph 的 statusOf 派生');
  assert.deepEqual(Object.keys(rows[0]).sort(), ['runId', 'status', 'title', 'updatedAt']);
});

test('archiveRun：非法记录整份拒绝（不写半份归档）', (t) => {
  const workspace = tempWorkspace(t);
  assert.throws(() => archiveRun(workspace, { nodes: [] }), /归档运行记录失败/u);
  assert.throws(() => archiveRun(workspace, null), /归档运行记录失败/u);
  assert.equal(existsSync(workflowPaths(workspace).runsDir), false, '拒绝时不应建出归档目录');
});

test('listArchivedRuns：没有归档返回 []；读不出来的文件跳过', (t) => {
  const workspace = tempWorkspace(t);
  assert.deepEqual(listArchivedRuns(workspace), []);

  const paths = workflowPaths(workspace);
  archiveRun(workspace, makeRun({ runId: 'r-valid', nodes: [makeNode('n-1', NODE_STATE.DONE)] }));
  // 三种干扰项：损坏 JSON、合法 JSON 但不是运行记录、非 json 扩展名。
  writeFileSync(join(paths.runsDir, 'r-broken.json'), '{ broken', 'utf8');
  writeFileSync(join(paths.runsDir, 'r-norun.json'), JSON.stringify({ nodes: [] }), 'utf8');
  writeFileSync(join(paths.runsDir, 'notes.txt'), '忽略我', 'utf8');

  const rows = listArchivedRuns(workspace);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].runId, 'r-valid');
});

// ---------------------------------------------------------------- 跨进程锁 ---

test('withLock：同一工作区的两个写者串行，返回值透传，结束后不留锁文件', async (t) => {
  const workspace = tempWorkspace(t);
  const paths = workflowPaths(workspace);
  const order = [];

  const first = withLock(workspace, async () => {
    order.push('first:start');
    assert.equal(existsSync(paths.lockFile), true, '持锁期间锁文件应在');
    await sleep(80);
    order.push('first:end');
    return 'first';
  });
  await sleep(5); // 让第一个先拿到锁
  const second = withLock(workspace, () => {
    order.push('second:start');
    return 'second';
  });

  const results = await Promise.all([first, second]);
  assert.deepEqual(results, ['first', 'second'], '第二个应等第一个释放后才执行');
  assert.deepEqual(order, ['first:start', 'first:end', 'second:start']);
  assert.equal(existsSync(paths.lockFile), false, '释放后不应留下锁文件');
});

test('withLock：fn 抛错也会释放锁；同步 fn 也能用', async (t) => {
  const workspace = tempWorkspace(t);
  const paths = workflowPaths(workspace);

  assert.equal(await withLock(workspace, () => 42), 42, '同步函数返回值应透传');
  await assert.rejects(
    withLock(workspace, async () => {
      throw new Error('boom');
    }),
    /boom/u,
  );
  assert.equal(existsSync(paths.lockFile), false, 'fn 抛错后锁必须被释放');
});

test('withLock：拿不到锁时在 timeoutMs 后抛可执行错误，且不删别人的锁', async (t) => {
  const workspace = tempWorkspace(t);
  const paths = workflowPaths(workspace);
  mkdirSync(paths.dir, { recursive: true });
  // 手工模拟"另一个进程正持锁"：内容新鲜（不是陈旧锁）。
  writeFileSync(paths.lockFile, JSON.stringify({ pid: 424242, token: 'other', acquiredAt: Date.now() }), 'utf8');

  let executed = false;
  await assert.rejects(
    withLock(workspace, () => {
      executed = true;
    }, { timeoutMs: 80 }),
    (error) => {
      assert.equal(error.code, 'WORKFLOW_LOCK_TIMEOUT');
      assert.match(error.message, /等待工作区写锁超时/u);
      assert.ok(error.message.includes(paths.lockFile), '错误里要带锁文件路径');
      assert.match(error.message, /424242/u, '错误里要带当前持有者信息');
      return true;
    },
  );
  assert.equal(executed, false, '拿不到锁时不能执行 fn');
  assert.equal(existsSync(paths.lockFile), true, '不能删掉别人的锁');
  unlinkSync(paths.lockFile);
});

test('withLock：陈旧锁（超过 LOCK_STALE_MS 无活动）可抢占并 warning', async (t) => {
  const workspace = tempWorkspace(t);
  const paths = workflowPaths(workspace);
  mkdirSync(paths.dir, { recursive: true });
  // 模拟持锁进程崩溃留下的锁：内容与 mtime 都是很久以前。
  const staleAt = new Date(Date.now() - LIMITS.LOCK_STALE_MS - 5_000);
  writeFileSync(
    paths.lockFile,
    JSON.stringify({ pid: 999999, token: 'dead', acquiredAt: staleAt.getTime() }),
    'utf8',
  );
  utimesSync(paths.lockFile, staleAt, staleAt);

  const warnings = [];
  const logger = { warn: (message) => warnings.push(String(message)) };
  const value = await withLock(workspace, () => 'ok', { logger });

  assert.equal(value, 'ok');
  assert.equal(warnings.length, 1, '抢占陈旧锁必须 warning（不能静默）');
  assert.match(warnings[0], /陈旧|抢占/u);
  assert.ok(warnings[0].includes(paths.lockFile));
  assert.equal(existsSync(paths.lockFile), false, '抢占并完成之后不应留下锁文件');
});
