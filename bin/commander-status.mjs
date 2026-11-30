#!/usr/bin/env node
/**
 * `commander-status` —— 任务登记册的只读状态检查。
 *
 * 用途：给"外部巡检"用（dsh 的 schedule / 系统任务计划 / CI cron）：
 *
 * ```text
 * node <plugin>/bin/commander-status.mjs --profile desktop
 * ```
 *
 * 退出码（便于 schedule 按码决策）：
 * - 0：没有未结束任务（健康/空闲）
 * - 1：有未结束任务，但没有待人工项（在跑）
 * - 2：有待人工项（等验收 / 受阻 / 失败 / 停滞）——需要人
 * - 3：账本不可读、或旧 schema 需要迁移（需要人检查/迁移）
 *
 * 只读：不写账本、不清理、不备份损坏文件（备份交给插件运行时与 `commander-migrate`）。
 *
 * @module dsh-commander-mode/bin/commander-status
 */

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { readInbox } from '../lib/event-inbox.js';
import { loadLedgerFile, resolveLedgerFile } from '../lib/ledger.js';
import { DEFAULT_TASK_STALE_MS, CommanderLedger } from '../lib/ledger-service.js';
import {
  isOpenTask,
  isStalled,
  needsPerson,
  taskViews,
} from '../lib/task-register.js';

/** 默认停滞阈值（与 `supervisor.taskStaleMs` 默认一致：12 分钟）。 */
const DEFAULT_STALL_MS = DEFAULT_TASK_STALE_MS;

/** 解析命令行。 */
function parseArgs(argv) {
  const options = { profile: undefined, ledger: undefined, stallMs: DEFAULT_STALL_MS, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--profile') options.profile = argv[(index += 1)];
    else if (arg === '--ledger') options.ledger = argv[(index += 1)];
    else if (arg === '--stall-ms') options.stallMs = Number(argv[(index += 1)]);
    else if (arg === '--stall-minutes') options.stallMs = Number(argv[(index += 1)]) * 60_000;
    else if (arg.startsWith('--profile=')) options.profile = arg.slice('--profile='.length);
    else if (arg.startsWith('--ledger=')) options.ledger = arg.slice('--ledger='.length);
    else if (arg.startsWith('--stall-ms=')) options.stallMs = Number(arg.slice('--stall-ms='.length));
  }
  if (!Number.isFinite(options.stallMs) || options.stallMs < 60_000) options.stallMs = DEFAULT_STALL_MS;
  return options;
}

/** 帮助文本。 */
function helpText() {
  return [
    '用法：node bin/commander-status.mjs [--profile <name>] [--ledger <path>] [--stall-minutes <n>] [--json]',
    '',
    '退出码：0 空闲 / 1 有在跑任务 / 2 有待人工项 / 3 账本不可读或需要迁移',
    '默认账本：<DSH_HOME>/commander/<DSH_PROFILE>.json',
    '旧账本（schemaVersion 1）先运行：node bin/commander-migrate.mjs --apply',
  ].join('\n');
}

/**
 * 单条待人工项（与账本服务 `attention()` 同一判据）。
 *
 * @param {object} task - 任务记录。
 * @param {number} now - 当前时间（ms）。
 * @param {number} staleMs - 停滞阈值（ms）。
 * @returns {{ id: string, code: string, detail: string, severity: string } | undefined} 待人工项。
 */
function attentionOf(task, now, staleMs) {
  if (needsPerson(task)) {
    const question = typeof task.assignment?.question === 'string' ? task.assignment.question.trim() : '';
    const summary = typeof task.assignment?.reportSummary === 'string' ? task.assignment.reportSummary.trim() : '';
    const tail = question !== '' ? `：${truncate(question, 80)}` : (summary !== '' ? `：${truncate(summary, 80)}` : '');
    const code = task.state === 'blocked' ? 'blocked' : task.state === 'failed' ? 'failed' : 'waiting-person';
    return {
      id: task.id,
      code,
      detail: task.requires_human_confirm === true
        ? `${task.id}（旧任务）待你确认是否继续${tail}`
        : `${task.id} ${
          task.state === 'blocked' ? '报回受阻' : task.state === 'failed' ? '报回失败' : (task.assignment?.report === 'ready' ? '可验收' : '等你决定')
        }${tail}`,
      severity: code === 'waiting-person' ? 'info' : 'warn',
    };
  }
  if (isStalled(task, now, staleMs)) {
    return {
      id: task.id,
      code: 'stalled',
      detail: `${task.id} 已派发但超过 ${Math.round(staleMs / 60000)} 分钟没有新动静`,
      severity: 'warn',
    };
  }
  return undefined;
}

/**
 * 截断文本。
 *
 * @param {string} text - 原文。
 * @param {number} max - 上限。
 * @returns {string} 截断结果。
 */
function truncate(text, max) {
  const value = typeof text === 'string' ? text.trim().replace(/\s+/gu, ' ') : '';
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}

/** 主流程。 */
function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(helpText());
    return 0;
  }
  const file = typeof options.ledger === 'string' && options.ledger !== ''
    ? options.ledger
    : resolveLedgerFile({
      stateDir: '',
      env: {
        ...process.env,
        ...(options.profile === undefined ? {} : { DSH_PROFILE: options.profile }),
      },
    });
  // 外部事件目录与账本同级：即使账本不存在，也可能有积压事件。
  const eventDir = join(dirname(file), 'events');
  const pendingEvents = readInbox(eventDir, { withEvents: false }).entries.length;

  if (!existsSync(file)) {
    const empty = {
      ledger: file,
      schema_version: null,
      open: 0,
      tasks: [],
      attention: [],
      events_pending: pendingEvents,
      note: '账本不存在（尚未使用指挥者模式）',
    };
    process.stdout.write(options.json
      ? `${JSON.stringify(empty, null, 2)}\n`
      : `commander-status: ${file} 不存在（空闲）${pendingEvents === 0 ? '' : `；外部事件 ${pendingEvents} 条待投递`}\n`);
    return 0;
  }

  // 只读：不给 save（永远不会落盘）；损坏也不备份（备份归运行时 / commander-migrate）。
  const ledger = new CommanderLedger({
    file,
    load: (target) => loadLedgerFile({ file: target, backupCorrupt: false }),
    save: () => {},
  });
  const loaded = ledger.load();
  if (ledger.foreignSchema === 1) {
    const migrationNeeded = {
      ledger: file,
      schema_version: 1,
      error: '账本 schemaVersion=1（8.x 工单账本）需要迁移',
      fix: 'node bin/commander-migrate.mjs --apply',
      open: null,
      tasks: [],
      attention: [],
      events_pending: pendingEvents,
    };
    process.stderr.write(options.json
      ? `${JSON.stringify(migrationNeeded, null, 2)}\n`
      : `commander-status: 账本需要迁移（schemaVersion=1）：先运行 node bin/commander-migrate.mjs --apply 再重启 DSH\n`);
    return 3;
  }
  if (!ledger.loaded || (typeof loaded.warnings[0] === 'string' && loaded.warnings[0] !== '')) {
    const failed = {
      ledger: file,
      error: loaded.warnings[0] ?? '账本不可读',
      open: null,
      tasks: [],
      attention: [],
      events_pending: pendingEvents,
    };
    process.stderr.write(options.json ? `${JSON.stringify(failed, null, 2)}\n` : `commander-status: 账本不可读：${failed.error}\n`);
    return 3;
  }

  const now = Date.now();
  const all = Array.isArray(ledger.state.tasks) ? ledger.state.tasks : [];
  const open = all.filter(isOpenTask);
  const attention = open
    .map((task) => attentionOf(task, now, options.stallMs))
    .filter((item) => item !== undefined);
  const sessions = {};
  for (const task of open) {
    const sessionId = String(task.sessionId ?? '');
    sessions[sessionId] = (sessions[sessionId] ?? 0) + 1;
  }
  const report = {
    ledger: file,
    schema_version: ledger.schemaVersion,
    open: open.length,
    concerns: attention.length,
    sessions,
    tasks: taskViews(open),
    attention,
    events_pending: pendingEvents,
  };
  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const lines = [`commander-status: ${attention.length === 0 ? (open.length === 0 ? '空闲' : '在跑') : '需要人工处理'}（${file}）`];
    lines.push(`任务：未结束 ${open.length} 个${Object.keys(sessions).length === 0 ? '' : `，跨 ${Object.keys(sessions).length} 个会话`}`);
    for (const task of report.tasks) {
      const owner = typeof task.owner?.name === 'string' && task.owner.name !== '' ? ` ← ${task.owner.name}` : '';
      const next = typeof task.next_action === 'string' && task.next_action !== '' ? ` · 下一步：${task.next_action}` : '';
      lines.push(`- ${task.id} [${task.state}] ${task.title}${owner}${next}`);
    }
    for (const item of report.attention) lines.push(`⚠️ ${item.detail}`);
    if (pendingEvents > 0) lines.push(`外部事件：${pendingEvents} 条待投递（${eventDir}）—— 需要 dsh 进程在跑才会投递`);
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  if (attention.length > 0) return 2;
  if (open.length > 0) return 1;
  return 0;
}

process.exitCode = main();
