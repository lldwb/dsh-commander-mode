/**
 * 账本迁移（`lib/ledger-migrate.js`）的测试。
 *
 * 迁移是**唯一会动用户旧数据**的路径，所以测试要钉住四件事：
 * - 字段映射正确（工单→任务、状态映射、最后一次派发、证据不伪造）；
 * - 计划清单去重（已有对应工单的项不重复迁移）；
 * - 计数不变量 `tasks.length === report.tasks + report.planTasks`；
 * - 安全边界：dry-run 不写、损坏不覆盖、apply 先备份、二次运行幂等。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  autoMigrateLedger,
  backupLedgerFile,
  detectSchema,
  migrateLedgerFile,
  migrateLedgerState,
  readLedgerJson,
  writeLedgerFileAtomic,
} from '../lib/ledger-migrate.js';
import { LEDGER_SCHEMA_VERSION, emptyLedger, loadLedgerFile } from '../lib/ledger.js';

/** 建临时目录。 */
function tempDir(t) {
  const directory = mkdtempSync(join(tmpdir(), 'commander-migrate-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** 一个 v1 账本样本（2 张工单 + 1 份含 3 个计划项的快照）。 */
function v1State(overrides = {}) {
  return {
    schemaVersion: 1,
    nextTicket: 3,
    nextMandate: 2,
    nextAssignment: 5,
    mandates: [{ id: 'm-1', sessionId: 's-1', planHash: 'h', planSummary: 'P', confirmedAt: 5, status: 'active' }],
    tickets: [
      {
        id: 't-1',
        sessionId: 's-1',
        title: '实现登录',
        intent: '把登录做完',
        acceptance: ['能登录', '失败有提示'],
        scope: ['lib/auth.js'],
        status: 'working',
        mandateId: 'm-1',
        teamTaskId: 'task-9',
        assignments: [
          { id: 'a-1', channel: 'team', toolName: 'subagent', ref: 'lead-old', startedAt: 100, endedAt: 200 },
          { id: 'a-2', channel: 'team', toolName: 'subagent', ref: 'lead-a', startedAt: 300, endedAt: null },
        ],
        lastReport: { status: 'progress', summary: '在写接口', question: '', at: 400 },
        execution: null,
        createdAt: 10,
        updatedAt: 400,
        endedAt: null,
        endReason: null,
      },
      {
        id: 't-2',
        sessionId: 's-2',
        title: '写文档',
        intent: '',
        acceptance: ['文档可读'],
        scope: [],
        status: 'done',
        mandateId: null,
        teamTaskId: 'not-a-task-id',
        assignments: [],
        lastReport: { status: 'ready', summary: '写完了', question: '', at: 500 },
        execution: { sessionId: 'child-1' },
        createdAt: 20,
        updatedAt: 500,
        endedAt: 500,
        endReason: 'done',
      },
    ],
    syncSnapshots: [
      {
        sessionId: 's-1',
        savedAt: 600,
        snapshot: {
          plan: {
            items: [
              { id: 'p-1', content: '实现登录', status: 'in_progress' }, // 已被 t-1 覆盖
              { id: 'p-2', content: '补集成测试', status: 'pending' }, // 新任务
              { id: 'p-3', content: '发布说明', status: 'completed' }, // 新任务（done）
            ],
          },
          tasks: [{ id: 'task-1' }],
          turns: 7,
          leadRoles: { lead: 'x' },
          dispatchTargets: { lead: 3 },
        },
      },
    ],
    pendingNotices: [{ sessionId: 's-1', childId: 'c-1', name: 'lead', stopReason: 'completed', at: 1 }],
    updatedAt: 700,
    ...overrides,
  };
}

test('detectSchema：0=不存在 / 1 / 2 / null=无法识别', () => {
  assert.equal(detectSchema(undefined), 0);
  assert.equal(detectSchema({ schemaVersion: 1 }), 1);
  assert.equal(detectSchema({ schemaVersion: 2 }), 2);
  assert.equal(detectSchema({ schemaVersion: 9 }), null);
  assert.equal(detectSchema({}), null);
  assert.equal(detectSchema(null), null);
  assert.equal(detectSchema('nope'), null);
});

test('migrateLedgerState：工单 → 任务（状态 / 派发 / owner / 证据口径）', () => {
  const { state, report } = migrateLedgerState(v1State(), { now: 1_000 });
  const byId = new Map(state.tasks.map((task) => [task.id, task]));

  assert.equal(report.tasks, 2);
  assert.equal(report.planTasks, 2);
  assert.equal(state.tasks.length, report.tasks + report.planTasks, '计数不变量');

  const working = byId.get('t-1');
  assert.equal(working.state, 'working');
  assert.equal(working.objective, '把登录做完');
  assert.deepEqual(working.writeScopes, ['lib/auth.js']);
  assert.equal(working.legacy, true);
  assert.equal(working.requires_human_confirm, true, '未完成的迁移任务要用户确认才继续');
  assert.equal(working.owner.name, 'lead-a', 'owner 取最后一次派发的执行者');
  assert.equal(working.assignment.attempts, 2);
  assert.equal(working.assignment.dispatchedAt, 300);
  assert.equal(working.assignment.lastReportAt, 400);
  assert.equal(working.assignment.report, 'progress');
  assert.equal(working.assignment.retryOf, 'lead-old', '重派时记上一次执行者');
  assert.equal(working.assignment.channel, 'team');
  assert.equal(working.sources.boardTaskId, 'task-9');
  assert.equal(working.evidence.length, 0, '未完成任务不伪造证据');
  assert.equal(working.nextAction, '在写接口', 'nextAction 取回报摘要');
  assert.ok(working.history.some((entry) => entry.kind === 'report' && entry.to === 'progress'));

  const done = byId.get('t-2');
  assert.equal(done.state, 'done');
  assert.equal(done.legacy, true);
  assert.equal(done.requires_human_confirm, false, '已完成的迁移任务不要求确认');
  assert.equal(done.sources.boardTaskId, null, '非 task-N 的映射丢弃');
  assert.deepEqual(done.evidence.map((entry) => entry.kind), ['legacy-ticket']);
  assert.equal(done.evidence[0].ref, 't-2');

  // 丢弃计数与字段清单。
  assert.equal(report.dropped.mandateIds, 1);
  assert.equal(report.dropped.executions, 1);
  assert.ok(report.dropped.fields.includes('plan'));
  assert.equal(state.migration, report);
  assert.deepEqual(state.notifiedSessions, []);
  assert.deepEqual(state.sessionRuntime, [], '不迁移 leadRoles / dispatchTargets');
});

test('migrateLedgerState：计划项去重 + 未覆盖项建任务（completed → done，其余需确认）', () => {
  const { state, report } = migrateLedgerState(v1State(), { now: 1_000 });
  const planTasks = state.tasks.filter((task) => task.id !== 't-1' && task.id !== 't-2');
  assert.deepEqual(planTasks.map((task) => task.title).sort(), ['发布说明', '补集成测试']);
  const completed = planTasks.find((task) => task.title === '发布说明');
  assert.equal(completed.state, 'done');
  assert.equal(completed.requires_human_confirm, false);
  assert.equal(completed.evidence[0].ref, 'plan:s-1');
  const pending = planTasks.find((task) => task.title === '补集成测试');
  assert.equal(pending.state, 'queued');
  assert.equal(pending.requires_human_confirm, true);
  assert.equal(pending.legacy, true);
  assert.equal(report.planTasks, 2);

  // 会话并集计数：s-1 有 1 张工单 + 2 个计划项；s-2 有 1 张工单。
  const sessions = new Map(report.sessions.map((entry) => [entry.sessionId, entry]));
  assert.deepEqual(sessions.get('s-1'), { sessionId: 's-1', tickets: 1, planItems: 2 });
  assert.deepEqual(sessions.get('s-2'), { sessionId: 's-2', tickets: 1, planItems: 0 });
});

test('migrateLedgerState：计数器 / 授权 / 待投递通知保留', () => {
  const { state } = migrateLedgerState(v1State({ nextTicket: 2 }), { now: 1_000 });
  assert.ok(state.nextTask >= 5, 'nextTask 不低于已有最大 id + 1');
  assert.equal(state.nextMandate, 2);
  assert.equal(state.nextAssignment, 5);
  assert.equal(state.mandates.length, 1);
  assert.equal(state.pendingNotices.length, 1);
  assert.equal(state.updatedAt, 700);
});

test('migrateLedgerState：空/畸形输入不抛错，产出合法空账本', () => {
  for (const input of [null, {}, { schemaVersion: 1 }, { schemaVersion: 1, tickets: [null, 'x', { id: 't-1' }] }]) {
    const { state, report } = migrateLedgerState(input, { now: 1 });
    assert.equal(state.schemaVersion, LEDGER_SCHEMA_VERSION);
    assert.equal(state.tasks.length, report.tasks + report.planTasks);
  }
  const { report } = migrateLedgerState({ schemaVersion: 1, tickets: [null, { id: 't-1' }] }, { now: 1 });
  assert.ok(report.warnings.length >= 1, '非法工单要留 warning');
});

test('readLedgerJson：不存在返回 raw undefined；损坏抛「账本 JSON 损坏」', (t) => {
  const dir = tempDir(t);
  const missing = readLedgerJson(join(dir, 'nope.json'));
  assert.equal(missing.raw, undefined);

  const broken = join(dir, 'broken.json');
  writeFileSync(broken, '{oops', 'utf8');
  assert.throws(() => readLedgerJson(broken), /账本 JSON 损坏/u);
});

test('backupLedgerFile：生成 .bak-*，同一秒重复调用加 -1 后缀', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'ledger.json');
  writeFileSync(file, '{"schemaVersion":1}', 'utf8');
  const now = 1_700_000_000_000;
  const first = backupLedgerFile(file, now);
  assert.match(first, /ledger\.json\.bak-\d{8}-\d{6}$/u);
  assert.equal(readFileSync(first, 'utf8'), '{"schemaVersion":1}');
  const second = backupLedgerFile(file, now);
  assert.match(second, /-1$/u);
  assert.ok(existsSync(file), '备份用复制而不是 rename：原文件仍在');
});

test('migrateLedgerFile：absent / current（字节不变）/ dry-run（不写不备份）', (t) => {
  const dir = tempDir(t);
  assert.equal(migrateLedgerFile({ file: join(dir, 'missing.json') }).status, 'absent');

  const v2 = join(dir, 'v2.json');
  writeLedgerFileAtomic(v2, emptyLedger());
  const before = readFileSync(v2, 'utf8');
  assert.equal(migrateLedgerFile({ file: v2 }).status, 'current');
  assert.equal(readFileSync(v2, 'utf8'), before, 'current 不许改文件');

  const v1 = join(dir, 'v1.json');
  const original = `${JSON.stringify(v1State(), null, 2)}\n`;
  writeFileSync(v1, original, 'utf8');
  const dry = migrateLedgerFile({ file: v1 });
  assert.equal(dry.status, 'dry-run');
  assert.equal(dry.report.tasks, 2);
  assert.equal(readFileSync(v1, 'utf8'), original, 'dry-run 不许改文件');
  assert.equal(readdirSync(dir).filter((name) => name.includes('.bak-')).length, 0, 'dry-run 不许备份');
});

test('migrateLedgerFile：apply → 备份 + 写回 + 回读校验；二次运行幂等', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'ledger.json');
  writeFileSync(file, `${JSON.stringify(v1State(), null, 2)}\n`, 'utf8');

  const result = migrateLedgerFile({ file, dryRun: false, now: 1_700_000_000_000 });
  assert.equal(result.status, 'migrated');
  assert.ok(result.backupFile !== '' && existsSync(result.backupFile), '必须留下备份');
  assert.equal(result.report.tasks + result.report.planTasks, 4);

  const after = loadLedgerFile({ file });
  assert.equal(after.foreignSchema, null);
  assert.equal(after.warning, undefined);
  assert.equal(after.state.schemaVersion, LEDGER_SCHEMA_VERSION);
  assert.equal(after.state.tasks.length, 4);
  assert.equal(after.state.migration.tasks, 2);

  const second = migrateLedgerFile({ file });
  assert.equal(second.status, 'current');
});

test('migrateLedgerFile：损坏文件返回 error 且**不覆盖原文件**', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'broken.json');
  writeFileSync(file, '{ not json', 'utf8');
  const result = migrateLedgerFile({ file });
  assert.equal(result.status, 'error');
  assert.match(result.warning, /损坏/u);
  assert.equal(readFileSync(file, 'utf8'), '{ not json', '损坏文件一个字节都不许动');
  assert.equal(readdirSync(dir).length, 1, '不许产生备份/临时文件');
});

test('migrateLedgerFile：未知版本返回 error 且不覆盖', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'future.json');
  const text = JSON.stringify({ schemaVersion: 9, tasks: [] });
  writeFileSync(file, text, 'utf8');
  const result = migrateLedgerFile({ file });
  assert.equal(result.status, 'error');
  assert.match(result.warning, /无法识别/u);
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('autoMigrateLedger：absent / current / migrated / disabled / blocked', (t) => {
  const dir = tempDir(t);
  assert.equal(autoMigrateLedger({ file: join(dir, 'none.json') }).status, 'absent');

  const v2 = join(dir, 'v2.json');
  writeLedgerFileAtomic(v2, emptyLedger());
  assert.equal(autoMigrateLedger({ file: v2 }).status, 'current');

  const v1 = join(dir, 'v1.json');
  writeFileSync(v1, `${JSON.stringify(v1State(), null, 2)}\n`, 'utf8');
  const disabled = autoMigrateLedger({ file: v1, enabled: false });
  assert.equal(disabled.status, 'disabled');
  assert.match(disabled.warning, /autoMigrate:false/u);
  assert.equal(readLedgerJson(v1).raw.schemaVersion, 1, 'disabled 时不迁移');

  const migrated = autoMigrateLedger({ file: v1, enabled: true });
  assert.equal(migrated.status, 'migrated');
  assert.equal(readLedgerJson(v1).raw.schemaVersion, 2);

  const broken = join(dir, 'broken.json');
  writeFileSync(broken, 'not json', 'utf8');
  const blocked = autoMigrateLedger({ file: broken });
  assert.equal(blocked.status, 'blocked');
  assert.equal(readFileSync(broken, 'utf8'), 'not json', 'blocked 时不覆盖');
});

test('writeLedgerFileAtomic：写出的文件可被 v2 载入器读回', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'nested', 'ledger.json');
  const state = emptyLedger();
  state.nextTask = 9;
  writeLedgerFileAtomic(file, state);
  const loaded = loadLedgerFile({ file });
  assert.equal(loaded.foreignSchema, null);
  assert.equal(loaded.state.nextTask, 9);
});
