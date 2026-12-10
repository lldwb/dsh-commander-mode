/**
 * 账本（`lib/ledger.js` + `lib/ledger-service.js`）的测试。
 *
 * 这一层要证明的是"**状态不丢、坏了能起、作用域不串、旧数据不动**"：
 * - 原子写与载入回读；
 * - 损坏文件备份后从空账本启动，而不是让模式起不来；
 * - **v1 账本只报告、不改写**（迁移是 commander-migrate 的职责）；
 * - 任务按会话隔离、终态不可复活、写保护真的不落盘。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  LEDGER_SCHEMA_VERSION,
  MAX_PENDING_NOTICES_TOTAL,
  MAX_SESSION_RUNTIME,
  emptyLedger,
  loadLedgerFile,
  resolveLedgerFile,
  sanitizeLedger,
  saveLedgerFile,
} from '../lib/ledger.js';
import { CommanderLedger, DEFAULT_MAX_TASKS } from '../lib/ledger-service.js';
import { createTaskRecord, taskSummary } from '../lib/task-register.js';

/** 建一个临时目录并在测试结束后清理。 */
function tempDir(t) {
  const directory = mkdtempSync(join(tmpdir(), 'commander-ledger-v2-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** 一个只在内存里保存的实现，避免每个用例都碰磁盘。 */
function memoryLedger({ now = () => 1_700_000_000_000, maxTasks, writeProtected = false, migration = null } = {}) {
  let saved = emptyLedger();
  const ledger = new CommanderLedger({
    file: 'memory.json',
    now,
    maxTasks,
    writeProtected,
    migration,
    load: () => ({ state: saved }),
    save: (_file, state) => {
      saved = JSON.parse(JSON.stringify(state));
    },
  });
  ledger.load();
  return { ledger, state: () => saved };
}

// ---------------------------------------------------------------- 路径 ---

test('resolveLedgerFile：默认 <DSH_HOME>/commander/<profile>.json', () => {
  const file = resolveLedgerFile({ env: { DSH_HOME: 'C:\\dsh-home', DSH_PROFILE: 'desktop' }, home: 'C:\\home' });
  assert.match(file, /dsh-home[\\/]commander[\\/]desktop\.json$/u);
});

test('resolveLedgerFile：缺 DSH_HOME 用 home/.dsh；缺 profile 用 default', () => {
  assert.equal(resolveLedgerFile({ env: {}, home: '/home/me' }), join('/home/me', '.dsh', 'commander', 'default.json'));
});

test('resolveLedgerFile：stateDir 相对路径以 DSH_HOME 为基准；.json 视为文件，否则视为目录', () => {
  const env = { DSH_HOME: '/dsh', DSH_PROFILE: 'p' };
  assert.equal(resolveLedgerFile({ stateDir: 'my-ledger.json', env }), join('/dsh', 'my-ledger.json'));
  assert.equal(resolveLedgerFile({ stateDir: 'state', env }), join('/dsh', 'state', 'ledger.json'));
  assert.equal(resolveLedgerFile({ stateDir: '/abs/dir', env }), join('/abs/dir', 'ledger.json'));
  assert.equal(resolveLedgerFile({ stateDir: '/abs/file.json', env }), '/abs/file.json');
});

test('resolveLedgerFile：profile 名做文件名安全化', () => {
  assert.equal(resolveLedgerFile({ env: { DSH_HOME: '/dsh', DSH_PROFILE: '../evil name' } }), join('/dsh', 'commander', '.._evil_name.json'));
});

// ---------------------------------------------------------------- 形状 ---

test('emptyLedger：schemaVersion 2 的形状（任务数组 / 会话运行时 / migration 为 null）', () => {
  assert.equal(LEDGER_SCHEMA_VERSION, 2);
  const state = emptyLedger();
  assert.equal(state.schemaVersion, 2);
  assert.equal(state.nextTask, 1);
  assert.equal(state.nextMandate, 1);
  assert.equal(state.nextAssignment, 1);
  assert.deepEqual(state.tasks, []);
  assert.deepEqual(state.mandates, []);
  assert.deepEqual(state.sessionRuntime, []);
  assert.equal(state.migration, null);
  assert.deepEqual(state.notifiedSessions, []);
  assert.deepEqual(state.pendingNotices, []);
  assert.deepEqual(Object.keys(state).sort(), [
    'mandates', 'migration', 'nextAssignment', 'nextMandate', 'nextTask', 'notifiedSessions',
    'pendingNotices', 'schemaVersion', 'sessionRuntime', 'tasks', 'updatedAt',
  ]);
  assert.equal(MAX_SESSION_RUNTIME, 20);
  assert.equal(MAX_PENDING_NOTICES_TOTAL, 100);
});

// ---------------------------------------------------------------- 文件 ---

test('载入不存在的账本 → 空账本、无 warning、foreignSchema null', () => {
  const { state, warning, foreignSchema } = loadLedgerFile({ file: join(tmpdir(), 'definitely-missing-ledger.json') });
  assert.deepEqual(state, emptyLedger());
  assert.equal(warning, undefined);
  assert.equal(foreignSchema, null);
});

test('保存后回读：原子写、可覆盖、自动建目录', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'nested', 'ledger.json');
  const state = emptyLedger();
  state.tasks.push(createTaskRecord({ id: 't-1', sessionId: 's-1', title: '合法任务', acceptance: ['判据'], scope: ['lib/'], at: 1 }));
  saveLedgerFile({ file, state });
  assert.equal(existsSync(file), true);
  const loaded = loadLedgerFile({ file });
  assert.equal(loaded.state.tasks.length, 1);
  assert.equal(loaded.state.tasks[0].title, '合法任务');
  assert.equal(loaded.foreignSchema, null);
});

test('损坏 JSON：备份为 .corrupt-*，用空账本启动并给 warning', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'ledger.json');
  writeFileSync(file, '{ not json', 'utf8');
  const { state, warning } = loadLedgerFile({ file, now: 1_700_000_000_000 });
  assert.deepEqual(state, emptyLedger());
  assert.match(warning, /损坏/u);
  assert.equal(existsSync(file), false, '损坏文件应被移走');
  assert.equal(readdirSync(dir).filter((name) => name.startsWith('ledger.json.corrupt-')).length, 1);
});

test('v1 账本：只报告 foreignSchema=1，**绝不改写文件**', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'ledger.json');
  const original = {
    schemaVersion: 1,
    nextTicket: 5,
    tickets: [{ id: 't-1', sessionId: 's-1', title: '旧工单', status: 'open' }],
  };
  writeFileSync(file, `${JSON.stringify(original, null, 2)}\n`, 'utf8');
  const before = readFileSync(file, 'utf8');
  const loaded = loadLedgerFile({ file });
  assert.equal(loaded.foreignSchema, 1);
  assert.match(loaded.warning, /schemaVersion=1.*需要迁移/u);
  assert.deepEqual(loaded.state, emptyLedger(), '读 v1 时用空账本（不解释旧字段）');
  assert.equal(readFileSync(file, 'utf8'), before, '读操作不允许改写原文件');
});

test('未知 schemaVersion：foreignSchema 报读到的版本号 + warning', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'ledger.json');
  writeFileSync(file, JSON.stringify({ schemaVersion: 7, tasks: [] }), 'utf8');
  const loaded = loadLedgerFile({ file });
  assert.equal(loaded.foreignSchema, 7);
  assert.match(loaded.warning, /不受支持/u);
  assert.deepEqual(loaded.state, emptyLedger());
});

// ---------------------------------------------------------------- 清洗 ---

test('sanitizeLedger：丢弃非法任务、保留合法任务、按 id 推高计数器', () => {
  const { state, warning } = sanitizeLedger({
    schemaVersion: 2,
    nextTask: 1,
    nextMandate: 1,
    mandates: [
      { id: 'm-3', sessionId: 's-1', planHash: 'abc', status: 'active', confirmedAt: 1 },
      { id: 'bad' },
    ],
    tasks: [
      createTaskRecord({ id: 't-7', sessionId: 's-1', title: '合法', acceptance: ['a'], scope: ['b'], at: 1 }),
      { id: 'bad' },
      { id: 't-2', sessionId: 's-1', title: '缺状态', acceptance: [], scope: [] },
    ],
  });
  assert.equal(state.tasks.length, 2);
  assert.equal(state.nextTask, 8);
  assert.equal(state.nextMandate, 4);
  assert.match(warning, /丢弃/u);
});

test('sanitizeLedger：sessionRuntime ≤20、pendingNotices ≤100、migration 形状校验', () => {
  const sessionRuntime = Array.from({ length: 30 }, (_item, index) => ({
    sessionId: `s-${index}`,
    leadRoles: { lead: `role-${index}` },
    dispatchTargets: { 'lead-a': index },
    turns: index,
    updatedAt: index,
  }));
  const pendingNotices = Array.from({ length: 150 }, (_item, index) => ({
    sessionId: 's-1',
    childId: `child-${index}`,
    name: '',
    stopReason: '',
    at: index,
  }));
  const { state } = sanitizeLedger({
    schemaVersion: 2,
    sessionRuntime,
    pendingNotices,
    migration: {
      from: 1,
      at: 5,
      backupFile: 'x.bak',
      tasks: 3,
      planTasks: 2,
      sessions: [{ sessionId: 's-1', tickets: 3, planItems: 2 }],
      dropped: { syncSnapshots: 1, mandateIds: 3, executions: 1, fields: ['plan'] },
      warnings: ['w'],
    },
  });
  assert.equal(state.sessionRuntime.length, MAX_SESSION_RUNTIME);
  assert.equal(state.sessionRuntime.at(-1).sessionId, 's-29', '保留 updatedAt 最近的');
  assert.equal(state.pendingNotices.length, MAX_PENDING_NOTICES_TOTAL);
  assert.equal(state.migration.tasks, 3);
  assert.deepEqual(state.migration.dropped, { syncSnapshots: 1, mandateIds: 3, executions: 1, fields: ['plan'] });

  const malformed = sanitizeLedger({ schemaVersion: 2, migration: { sessions: [{}, { sessionId: 's-2' }] } });
  assert.deepEqual(malformed.state.migration.sessions, [{ sessionId: 's-2', tickets: 0, planItems: 0 }]);
});

// ---------------------------------------------------------------- 服务 ---

test('服务：载入并记录 foreignSchema / loaded', () => {
  const ledger = new CommanderLedger({
    file: 'x.json',
    load: () => ({ state: emptyLedger(), warning: 'v1 需要迁移', foreignSchema: 1 }),
    save: () => {},
  });
  const result = ledger.load();
  assert.equal(result.loaded, true);
  assert.deepEqual(result.warnings, ['v1 需要迁移']);
  assert.equal(ledger.foreignSchema, 1);
  assert.equal(ledger.schemaVersion, 2);
  assert.equal(ledger.filePath, 'x.json');
  assert.equal(DEFAULT_MAX_TASKS, 200);
});

test('服务：建任务校验（标题 / 验收判据 / 写作用域 / 依赖）都抛可执行错误', () => {
  const { ledger } = memoryLedger();
  assert.throws(() => ledger.createTask({ sessionId: 's-1', title: '  ', acceptance: ['a'], scope: ['b'] }), /标题不能为空/u);
  assert.throws(() => ledger.createTask({ sessionId: 's-1', title: 'x'.repeat(201), acceptance: ['a'], scope: ['b'] }), /标题过长/u);
  assert.throws(() => ledger.createTask({ sessionId: 's-1', title: 'T' }), /验收判据/u);
  assert.throws(() => ledger.createTask({ sessionId: 's-1', title: 'T', acceptance: ['a'] }), /写作用域/u);
  const created = ledger.createTask({ sessionId: 's-1', title: 'T', acceptance: ['a'], scope: ['b'] });
  assert.throws(
    () => ledger.createTask({ sessionId: 's-1', title: 'U', acceptance: ['a'], scope: ['b'], deps: ['t-99'] }),
    /不存在/u,
  );
  assert.equal(created.id, 't-1');
});

test('服务：任务按会话隔离、按创建时间排序、getTask 默认抛错 / allowMissing 返回 null', () => {
  const { ledger } = memoryLedger();
  const first = ledger.createTask({ sessionId: 's-1', title: 'A', acceptance: ['a'], scope: ['x'] });
  const second = ledger.createTask({ sessionId: 's-1', title: 'B', acceptance: ['a'], scope: ['x'] });
  ledger.createTask({ sessionId: 's-2', title: 'C', acceptance: ['a'], scope: ['x'] });
  assert.deepEqual(ledger.listTasks('s-1').map((task) => task.id), [first.id, second.id]);
  assert.equal(ledger.listTasks('s-2').length, 1);
  assert.throws(() => ledger.getTask(first.id, 's-2'), /不属于当前会话/u);
  assert.equal(ledger.getTask(first.id, 's-2', { allowMissing: true }), null);
  assert.throws(() => ledger.getTask('t-99', 's-1'), /找不到任务/u);
  assert.equal(ledger.getTask('t-99', 's-1', { allowMissing: true }), null);
  // 返回的是副本：改它不影响账本。
  const copy = ledger.getTask(first.id, 's-1');
  copy.title = '被改坏了';
  assert.equal(ledger.getTask(first.id, 's-1').title, 'A');
});

test('服务：updateTask 改描述/依赖/证据/验收结果/下一步；终态拒绝修改', () => {
  const { ledger } = memoryLedger();
  const created = ledger.createTask({ sessionId: 's-1', title: '旧标题', acceptance: ['旧判据'], scope: ['lib/'] });
  const updated = ledger.updateTask(created.id, 's-1', {
    title: '新标题',
    objective: '背景',
    acceptance: ['旧判据', '新判据'],
    scope: ['lib/', 'test/'],
    nextAction: '写测试',
    priority: 'high',
    evidence: [{ kind: 'test', ref: 'node --test', summary: '全绿' }],
    acceptanceResults: [{ id: 'ac-1', state: 'pass' }],
  });
  assert.equal(updated.title, '新标题');
  assert.equal(updated.objective, '背景');
  assert.deepEqual(updated.write_scopes, ['lib/', 'test/']);
  assert.equal(updated.next_action, '写测试');
  assert.equal(updated.priority, 'high');
  assert.equal(updated.acceptance[0].state, 'pass', '未改文本的判据保留原状态');
  assert.equal(updated.acceptance[1].state, 'pending');
  assert.equal(updated.evidence.length, 1);

  ledger.setState(created.id, 's-1', 'done', { reason: 'ok' });
  assert.throws(() => ledger.updateTask(created.id, 's-1', { title: '再改' }), /已结束/u);
});

test('服务：recordReport 六态映射；setState 终态后不可复活', () => {
  const { ledger } = memoryLedger();
  const created = ledger.createTask({ sessionId: 's-1', title: 'T', acceptance: ['a'], scope: ['b'] });
  const working = ledger.recordReport(created.id, 's-1', { status: 'progress', summary: '在写' });
  assert.equal(working.state, 'working');
  const ready = ledger.recordReport(created.id, 's-1', { status: 'ready', summary: '做完了' });
  assert.equal(ready.state, 'waiting_person');
  assert.equal(ready.assignment.report, 'ready');
  const done = ledger.setState(created.id, 's-1', 'done', { reason: '验收通过', summary: 'ok' });
  assert.equal(done.state, 'done');
  assert.ok(done.ended_at > 0);
  assert.throws(() => ledger.setState(created.id, 's-1', 'working'), /已结束/u);
});

test('服务：recordAssignment / markAssignmentSettled / setOwner / attachBoardSource / addEvidence', () => {
  const { ledger, state } = memoryLedger();
  const created = ledger.createTask({ sessionId: 's-1', title: 'T', acceptance: ['a'], scope: ['b'] });

  const assigned = ledger.recordAssignment(created.id, 's-1', { channel: 'team', toolName: 'subagent' });
  assert.equal(assigned.state, 'working');
  assert.equal(assigned.assignment.attempts, 1);
  assert.equal(assigned.assignment.channel, 'team');

  const settled = ledger.markAssignmentSettled(created.id, 's-1', 'lead-a');
  assert.equal(settled.assignment.ref, 'lead-a');

  const owned = ledger.setOwner(created.id, 's-1', { sessionId: 'session-child', name: 'lead-a', alive: false });
  assert.equal(owned.owner.alive, false);

  const attached = ledger.attachBoardSource(created.id, 's-1', { boardTaskId: 'task-12', boardRevision: 4 });
  assert.equal(attached.sources.board_task_id, 'task-12');
  assert.equal(state().tasks[0].sources.boardTaskId, 'task-12');

  const withEvidence = ledger.addEvidence(created.id, 's-1', [{ kind: 'file', ref: 'lib/a.js:10' }]);
  assert.equal(withEvidence.evidence.length, 1);

  ledger.setState(created.id, 's-1', 'done');
  assert.throws(
    () => ledger.recordAssignment(created.id, 's-1', { channel: 'team', toolName: 'subagent' }),
    /已结束/u,
  );
});

test('服务：attention 汇总等人项与停滞项', () => {
  const now = () => 1_700_000_000_000;
  const { ledger } = memoryLedger({ now });
  const blocked = ledger.createTask({ sessionId: 's-1', title: 'B', acceptance: ['a'], scope: ['b'] });
  ledger.recordReport(blocked.id, 's-1', { status: 'blocked', summary: '缺权限', question: '要不要动配置？' });
  const stalled = ledger.createTask({ sessionId: 's-1', title: 'C', acceptance: ['a'], scope: ['b'] });
  ledger.recordAssignment(stalled.id, 's-1', { channel: 'team', toolName: 'subagent' });

  const attention = ledger.attention('s-1', 1_700_000_000_000 + 20 * 60_000, 10 * 60_000);
  const codes = attention.map((item) => item.code);
  assert.ok(codes.includes('blocked'));
  assert.ok(codes.includes('stalled'));
  assert.ok(attention.every((item) => typeof item.detail === 'string' && item.detail !== ''));
  assert.ok(attention.every((item) => ['info', 'warn', 'critical'].includes(item.severity)));
});

test('服务：summary 形状与 includeEnded；diagnostics 字段', () => {
  const { ledger } = memoryLedger({ migration: null });
  const created = ledger.createTask({ sessionId: 's-1', title: 'T', acceptance: ['a'], scope: ['b'] });
  ledger.recordMandate({ sessionId: 's-1', planHash: 'h', planSummary: 'P' });
  const summary = ledger.summary('s-1');
  for (const key of [
    'session_id', 'open', 'counts', 'mandate', 'tasks', 'attention', 'state_file', 'loaded',
    'warnings', 'migration', 'write_protected',
  ]) {
    assert.ok(Object.hasOwn(summary, key), `summary 缺少 ${key}`);
  }
  assert.equal(summary.open, 1);
  assert.equal(summary.tasks[0].id, created.id);
  assert.equal(summary.mandate.plan_hash, 'h');
  assert.equal(summary.migration, null);
  assert.equal(summary.write_protected, false);

  ledger.setState(created.id, 's-1', 'done');
  assert.equal(ledger.summary('s-1').open, 0);
  assert.equal(ledger.summary('s-1', { includeEnded: true }).tasks.length, 1);

  const diag = ledger.diagnostics();
  assert.deepEqual(Object.keys(diag).sort(), [
    'file', 'foreign_schema', 'last_persist_error', 'loaded', 'mandates', 'migration', 'tasks',
    'warnings', 'write_protected',
  ]);
  assert.equal(diag.tasks, 1);
});

test('服务：sessionOfTask / sessionOfTicket（兼容别名）', () => {
  const { ledger } = memoryLedger();
  const created = ledger.createTask({ sessionId: 's-77', title: 'T', acceptance: ['a'], scope: ['b'] });
  assert.equal(ledger.sessionOfTask(created.id), 's-77');
  assert.equal(ledger.sessionOfTicket(created.id), 's-77');
  assert.equal(ledger.sessionOfTask('t-404'), null);
  assert.equal(ledger.sessionOfTicket(''), null);
});

test('服务：裁剪只删最老的已结束任务，保留未结束', () => {
  const { ledger } = memoryLedger();
  const created = [];
  for (let index = 0; index < 5; index += 1) {
    created.push(ledger.createTask({ sessionId: 's-1', title: `任务 ${index}`, acceptance: ['a'], scope: ['b'] }));
  }
  for (let index = 0; index < 4; index += 1) ledger.setState(created[index].id, 's-1', 'done');
  const small = new CommanderLedger({
    file: 'memory.json',
    maxTasks: 2,
    load: () => ({ state: ledger.state }),
    save: () => {},
  });
  small.load();
  small.createTask({ sessionId: 's-1', title: '触发裁剪', acceptance: ['a'], scope: ['b'] });
  const ids = small.listTasks('s-1', { includeEnded: true }).map((task) => task.id);
  assert.ok(ids.includes('t-5'), '未结束的 t-5 必须保留');
  assert.ok(ids.length <= 3, `裁剪后应接近上限：${ids.join(',')}`);
});

test('服务：写盘失败降级为内存，不抛给调用方', () => {
  const warnings = [];
  const ledger = new CommanderLedger({
    file: 'broken.json',
    logger: { warn: (...args) => warnings.push(args.map(String).join(' ')) },
    load: () => ({ state: emptyLedger() }),
    save: () => {
      throw new Error('磁盘满');
    },
  });
  ledger.load();
  const created = ledger.createTask({ sessionId: 's-1', title: '仍然可建', acceptance: ['a'], scope: ['b'] });
  assert.equal(created.title, '仍然可建');
  assert.match(ledger.lastPersistError, /磁盘满/u);
  assert.ok(warnings.some((line) => line.includes('保存失败')));
});

test('服务：写保护时 persist 直接跳过（内存继续、不设 lastPersistError、warning 只记一次）', () => {
  const warnings = [];
  const saves = [];
  const ledger = new CommanderLedger({
    file: 'protected.json',
    writeProtected: true,
    logger: { warn: (...args) => warnings.push(args.map(String).join(' ')) },
    load: () => ({ state: emptyLedger() }),
    save: (_file, state) => saves.push(state),
  });
  ledger.load();
  const created = ledger.createTask({ sessionId: 's-1', title: '内存里可用', acceptance: ['a'], scope: ['b'] });
  assert.equal(created.title, '内存里可用');
  ledger.recordReport(created.id, 's-1', { status: 'progress' });
  assert.equal(saves.length, 0, '写保护时一次都不许落盘');
  assert.equal(ledger.lastPersistError, undefined);
  assert.equal(warnings.filter((line) => line.includes('写保护')).length, 1, 'warning 只记一次');
});

test('服务：载入失败用空账本启动（不抛）', () => {
  const ledger = new CommanderLedger({
    file: 'x.json',
    load: () => {
      throw new Error('boom');
    },
    save: () => {},
  });
  const result = ledger.load();
  assert.equal(result.loaded, false);
  assert.match(result.warnings[0], /boom/u);
  assert.equal(ledger.listTasks('s-1').length, 0);
});

test('服务：真实文件回读（端到端）', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'ledger.json');
  const first = new CommanderLedger({ file, now: () => 1 });
  assert.equal(first.load().loaded, true);
  first.recordMandate({ sessionId: 's-1', planHash: 'h', planSummary: 'p' });
  const created = first.createTask({ sessionId: 's-1', title: '持久化验证', acceptance: ['a'], scope: ['b'] });
  first.recordAssignment(created.id, 's-1', { channel: 'team', toolName: 'subagent' });

  const second = new CommanderLedger({ file, now: () => 2 });
  second.load();
  const loaded = second.getTask(created.id, 's-1');
  assert.equal(loaded.title, '持久化验证');
  assert.equal(loaded.assignment.attempts, 1);
  assert.equal(second.activeMandate('s-1').planHash, 'h');
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(raw.schemaVersion, LEDGER_SCHEMA_VERSION);
  assert.equal(raw.tasks.length, 1);
});

// ------------------------------------------------ 会话运行时（9.0.0） ---

test('服务：会话运行时 patch / noteDelegation / noteLeadRole / leadRoles', () => {
  const { ledger } = memoryLedger();
  const initial = ledger.getSessionRuntime('s-1');
  assert.deepEqual(initial, {
    sessionId: 's-1',
    leadRoles: {},
    dispatchTargets: {},
    turns: 0,
    resumeBriefAt: 0,
    lastAttentionDigestAt: 0,
    goalMonitor: null,
    updatedAt: 0,
  });

  ledger.patchSessionRuntime('s-1', { turns: 3, resumeBriefAt: 9, goalMonitor: { goalId: 'g-1' } });
  assert.equal(ledger.getSessionRuntime('s-1').turns, 3);
  assert.equal(ledger.getSessionRuntime('s-1').goalMonitor.goalId, 'g-1');

  ledger.noteDelegation('s-1', 'team', 'subagent', 'lead-a');
  ledger.noteDelegation('s-1', 'team', 'subagent', 'lead-a');
  ledger.noteDelegation('s-1', 'team', 'subagent', ''); // 空目标跳过
  assert.equal(ledger.getSessionRuntime('s-1').dispatchTargets['lead-a'], 2);

  ledger.noteLeadRole('s-1', 'lead-a', '实现');
  ledger.noteLeadRole('s-1', 'lead-a', '不应覆盖');
  assert.deepEqual(ledger.leadRoles('s-1'), { 'lead-a': '实现' });

  ledger.patchSessionRuntime('s-1', { goalMonitor: null });
  assert.equal(ledger.getSessionRuntime('s-1').goalMonitor, null);
});

// ------------------------------------------------------------ 迁移状态 ---

test('服务：迁移报告 / 本会话计数 / 已提示标记（幂等）', () => {
  const migration = {
    from: 1,
    at: 10,
    backupFile: 'x.bak',
    tasks: 4,
    planTasks: 2,
    sessions: [{ sessionId: 's-1', tickets: 4, planItems: 2 }],
    dropped: { syncSnapshots: 1, mandateIds: 4, executions: 0, fields: ['plan'] },
    warnings: [],
  };
  const { ledger } = memoryLedger({ migration });
  assert.equal(ledger.migrationReport().tasks, 4);
  assert.deepEqual(ledger.migrationReportFor('s-1'), { tasks: 4, planItems: 2 });
  assert.equal(ledger.migrationReportFor('s-9'), null);

  assert.equal(ledger.migrationNotified('s-1'), false);
  ledger.markMigrationNotified('s-1');
  ledger.markMigrationNotified('s-1');
  assert.equal(ledger.migrationNotified('s-1'), true);
  assert.equal(ledger.state.notifiedSessions.length, 1);
});

// ------------------------------------------------ 待投递结算通知 ---

test('服务：待投递通知入队/peek/drain（按会话隔离、同一子会话只留一条）', () => {
  const { ledger } = memoryLedger();
  assert.equal(ledger.queuePendingNotice('s-1', { childId: 'c-1', name: 'lead-a', stopReason: 'completed', at: 1 }), true);
  assert.equal(ledger.queuePendingNotice('s-1', { childId: 'c-1', name: 'lead-a', stopReason: 'completed', at: 2 }), true);
  assert.equal(ledger.queuePendingNotice('s-1', { childId: 'c-2', at: 3 }), true);
  assert.equal(ledger.queuePendingNotice('s-2', { childId: 'c-3', at: 4 }), true);
  assert.equal(ledger.queuePendingNotice('s-1', { childId: '' }), false);

  assert.equal(ledger.peekPendingNotices('s-1').length, 2);
  assert.equal(ledger.peekPendingNotices('s-1')[0].childId, 'c-1');
  const drained = ledger.drainPendingNotices('s-1');
  assert.equal(drained.length, 2);
  assert.equal(ledger.peekPendingNotices('s-1').length, 0);
  assert.equal(ledger.drainPendingNotices('s-2').length, 1);
});

test('服务：taskSummary 在 summary 里可用（登记册汇总口径）', () => {
  const { ledger } = memoryLedger();
  ledger.createTask({ sessionId: 's-1', title: 'A', acceptance: ['a'], scope: ['b'] });
  const created = ledger.createTask({ sessionId: 's-1', title: 'B', acceptance: ['a'], scope: ['b'] });
  ledger.setState(created.id, 's-1', 'cancelled');
  assert.deepEqual(ledger.summary('s-1', { includeEnded: true }).counts, { queued: 1, cancelled: 1 });
  assert.deepEqual(taskSummary(ledger.state.tasks).counts, { queued: 1, cancelled: 1 });
});
