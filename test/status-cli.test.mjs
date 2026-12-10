/**
 * `bin/commander-status.mjs` 的测试。
 *
 * 巡检脚本的**退出码就是协议**：0 空闲 / 1 在跑 / 2 需要人 / 3 账本不可读或需要迁移。
 * 这里用真实子进程跑脚本，钉住输出 JSON 与退出码，并验证它**只读**
 * （不备份损坏文件、不改 v1 账本）。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';

import { emptyLedger } from '../lib/ledger.js';
import { CommanderLedger } from '../lib/ledger-service.js';

const execFileAsync = promisify(execFile);
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'commander-status.mjs');

/** 建临时目录。 */
function tempDir(t) {
  const directory = mkdtempSync(join(tmpdir(), 'commander-status-v2-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** 跑脚本，返回 `{code, stdout, stderr}`（非零退出不抛）。 */
async function run(...args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [SCRIPT, ...args], { windowsHide: true });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code ?? 1, stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
  }
}

/** 建一个 v2 账本文件并交给回调填内容。 */
function ledgerFile(directory, build) {
  const file = join(directory, 'ledger.json');
  const ledger = new CommanderLedger({ file });
  ledger.load();
  build(ledger);
  return file;
}

test('账本不存在 / 空账本：退出码 0（空闲）', async (t) => {
  const directory = tempDir(t);
  const missing = await run('--ledger', join(directory, 'nope.json'), '--json');
  assert.equal(missing.code, 0);
  assert.equal(JSON.parse(missing.stdout).open, 0);

  const file = join(directory, 'empty.json');
  writeFileSync(file, `${JSON.stringify(emptyLedger(), null, 2)}\n`);
  const result = await run('--ledger', file, '--json');
  assert.equal(result.code, 0);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.open, 0);
  assert.equal(parsed.schema_version, 2);
  assert.deepEqual(parsed.tasks, []);
});

test('在跑（working）但无等人项：退出码 1', async (t) => {
  const directory = tempDir(t);
  const file = ledgerFile(directory, (ledger) => {
    const created = ledger.createTask({ sessionId: 's-1', title: '实现登录', acceptance: ['a'], scope: ['b'] });
    ledger.recordReport(created.id, 's-1', { status: 'progress', summary: '在写' });
  });
  const result = await run('--ledger', file, '--json');
  assert.equal(result.code, 1);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.open, 1);
  assert.equal(parsed.concerns, 0);
  assert.equal(parsed.tasks[0].state, 'working');
});

test('有待人工项（blocked）：退出码 2，且输出 detail', async (t) => {
  const directory = tempDir(t);
  const file = ledgerFile(directory, (ledger) => {
    const created = ledger.createTask({ sessionId: 's-1', title: '改配置', acceptance: ['a'], scope: ['b'] });
    ledger.recordReport(created.id, 's-1', { status: 'blocked', summary: '缺权限', question: '能不能动配置？' });
  });
  const result = await run('--ledger', file, '--json');
  assert.equal(result.code, 2);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.concerns, 1);
  assert.equal(parsed.attention[0].code, 'blocked');
  assert.match(parsed.attention[0].detail, /能不能动配置/u, '有 question 时点名要用户决定什么');
});

test('停滞任务（working 且超过阈值）：退出码 2', async (t) => {
  const directory = tempDir(t);
  const file = ledgerFile(directory, (ledger) => {
    const created = ledger.createTask({ sessionId: 's-1', title: '实现登录', acceptance: ['a'], scope: ['b'] });
    ledger.recordAssignment(created.id, 's-1', { channel: 'team', toolName: 'subagent' });
    // 把最后活动时间推到 40 分钟前（直接改内存后落盘）。
    ledger.state.tasks[0].assignment.lastActivityAt = Date.now() - 40 * 60_000;
    ledger.state.tasks[0].assignment.dispatchedAt = Date.now() - 40 * 60_000;
    ledger.state.updatedAt = Date.now();
    ledger.persist();
  });
  const result = await run('--ledger', file, '--json');
  assert.equal(result.code, 2);
  assert.equal(JSON.parse(result.stdout).attention[0].code, 'stalled');
});

test('损坏账本：退出码 3，且**不备份**（只读巡检）', async (t) => {
  const directory = tempDir(t);
  const file = join(directory, 'broken.json');
  writeFileSync(file, '{ not json', 'utf8');
  const result = await run('--ledger', file, '--json');
  assert.equal(result.code, 3);
  assert.equal(readFileSync(file, 'utf8'), '{ not json', '巡检不许改文件');
  assert.equal(readdirSync(directory).length, 1, '巡检不许产生备份文件');
});

test('v1 账本：退出码 3，提示先迁移，且**不改写**原文件', async (t) => {
  const directory = tempDir(t);
  const file = join(directory, 'v1.json');
  const original = `${JSON.stringify({ schemaVersion: 1, nextTicket: 2, tickets: [{ id: 't-1', sessionId: 's', title: 'x', status: 'open' }] }, null, 2)}\n`;
  writeFileSync(file, original, 'utf8');
  const result = await run('--ledger', file, '--json');
  assert.equal(result.code, 3);
  const parsed = JSON.parse(result.stderr);
  assert.equal(parsed.schema_version, 1);
  assert.match(parsed.error, /需要迁移/u);
  assert.match(parsed.fix, /commander-migrate/u);
  assert.equal(readFileSync(file, 'utf8'), original, '巡检不许改写 v1 账本');
});

test('人类可读输出：列出任务状态与下一步；--help 退出 0', async (t) => {
  const directory = tempDir(t);
  const file = ledgerFile(directory, (ledger) => {
    const created = ledger.createTask({
      sessionId: 's-1',
      title: '实现登录',
      objective: 'o',
      acceptance: ['a'],
      scope: ['b'],
    });
    ledger.updateTask(created.id, 's-1', { nextAction: '写接口' });
    ledger.recordAssignment(created.id, 's-1', { channel: 'team', toolName: 'subagent' });
  });
  const result = await run('--ledger', file);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /commander-status:/u);
  assert.match(result.stdout, /任务：未结束 1 个/u);
  assert.match(result.stdout, /实现登录/u);
  assert.match(result.stdout, /下一步：写接口/u);

  const help = await run('--help');
  assert.equal(help.code, 0);
  assert.match(help.stdout, /退出码：0 空闲/u);
});

test('events_pending 是数字（外部事件目录缺失时为 0）', async (t) => {
  const directory = tempDir(t);
  const file = join(directory, 'empty.json');
  writeFileSync(file, `${JSON.stringify(emptyLedger(), null, 2)}\n`);
  const result = await run('--ledger', file, '--json');
  assert.equal(typeof JSON.parse(result.stdout).events_pending, 'number');
});
