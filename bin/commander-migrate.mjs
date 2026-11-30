#!/usr/bin/env node
/**
 * `commander-migrate` —— 把 8.x 工单账本（schemaVersion 1）迁移成 9.0.0 任务登记册（v2）。
 *
 * ## 为什么要有独立 CLI
 *
 * 自动迁移在插件启动时做（`autoMigrateLedger`），但它有两种失败形态需要人来兜底：
 *
 * - `autoMigrate:false`（用户关掉了自动迁移）→ 本次运行进入写保护，等用户手动迁移；
 * - 自动迁移失败（例如权限不足、文件被占用）→ 同样进入写保护，错误只进日志。
 *
 * 这个 CLI 就是那条"手动修复"的路径：**默认 dry-run**，看清楚统计再加 `--apply`。
 *
 * ## 用法
 *
 * ```text
 * node bin/commander-migrate.mjs                    # dry-run：只打印统计
 * node bin/commander-migrate.mjs --apply            # 迁移并备份原文件
 * node bin/commander-migrate.mjs --apply --out copy.json   # 只写副本，原文件不动
 * node bin/commander-migrate.mjs --json             # 机器可读输出
 * ```
 *
 * 退出码：0 = 成功（absent / current / dry-run / migrated）；1 = 失败（损坏 / 校验失败 / 写盘失败）。
 *
 * @module dsh-commander-mode/bin/commander-migrate
 */

import { resolve } from 'node:path';

import { LEDGER_SCHEMA_VERSION, resolveLedgerFile } from '../lib/ledger.js';
import {
  detectSchema,
  migrateLedgerFile,
  migrateLedgerState,
  readLedgerJson,
  writeLedgerFileAtomic,
} from '../lib/ledger-migrate.js';

/** 解析命令行。 */
function parseArgs(argv) {
  const options = { file: undefined, apply: false, inPlace: false, out: undefined, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--apply') options.apply = true;
    else if (arg === '--in-place') options.inPlace = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--file') options.file = argv[(index += 1)];
    else if (arg === '--out') options.out = argv[(index += 1)];
    else if (arg.startsWith('--file=')) options.file = arg.slice('--file='.length);
    else if (arg.startsWith('--out=')) options.out = arg.slice('--out='.length);
  }
  void options.inPlace; // 默认行为就是写回原文件；旗标保留兼容。
  return options;
}

/** 帮助文本。 */
function helpText() {
  return [
    '用法：node bin/commander-migrate.mjs [--file <path>] [--apply] [--out <path>] [--json]',
    '',
    '默认 dry-run（只打印统计，不改文件）。加 --apply 执行：先备份原文件（.bak-YYYYMMDD-HHmmss）再原子写回。',
    '--out <path>：把迁移结果写到副本，原文件不动（不会备份原文件）。',
    '',
    '退出码：0 成功（absent/current/dry-run/migrated）；1 失败（损坏/校验失败/写盘失败）',
    '默认账本：<DSH_HOME>/commander/<DSH_PROFILE>.json',
  ].join('\n');
}

/**
 * 把迁移报告渲染成人类可读的行。
 *
 * @param {object} report - 迁移报告。
 * @param {string} [backupFile] - 备份路径。
 * @returns {string[]} 文本行。
 */
function reportLines(report, backupFile) {
  const lines = [
    `工单 → 任务：${report.tasks} 张`,
    `计划清单 → 任务：${report.planTasks} 项`,
    `任务总数：${(report.tasks ?? 0) + (report.planTasks ?? 0)} 个（跨 ${report.sessions.length} 个会话）`,
    `丢弃：syncSnapshots ${report.dropped.syncSnapshots} 份 / mandateId ${report.dropped.mandateIds} 处 / execution ${report.dropped.executions} 处`,
    `丢弃字段：${report.dropped.fields.join('、')}`,
  ];
  for (const session of report.sessions) {
    lines.push(`  - ${session.sessionId}：工单 ${session.tickets}，计划项 ${session.planItems}`);
  }
  for (const warning of report.warnings) lines.push(`⚠️ ${warning}`);
  if (typeof backupFile === 'string' && backupFile !== '') lines.push(`备份：${backupFile}`);
  return lines;
}

/** 主流程。 */
function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(helpText());
    return 0;
  }
  const file = typeof options.file === 'string' && options.file !== ''
    ? resolve(options.file)
    : resolveLedgerFile();

  /** 输出一个结果并给出退出码。 */
  const emit = (result, printLines) => {
    if (options.json) {
      process.stdout.write(`${JSON.stringify({ file, ...result }, null, 2)}\n`);
    } else if (printLines !== undefined) {
      process.stdout.write(`${printLines.join('\n')}\n`);
    }
    return result.status === 'error' ? 1 : 0;
  };

  // --out：迁移到副本，原文件不动（不备份原文件）。
  if (typeof options.out === 'string' && options.out !== '') {
    const out = resolve(options.out);
    let parsed;
    try {
      parsed = readLedgerJson(file);
    } catch (error) {
      return emit({ status: 'error', warning: String(error?.message ?? error) }, [`commander-migrate: 失败：${String(error?.message ?? error)}`]);
    }
    const schema = detectSchema(parsed.raw);
    if (schema === 0) {
      return emit({ status: 'absent' }, ['commander-migrate: 账本不存在（无需迁移）']);
    }
    if (schema === 2) {
      return emit({ status: 'current' }, [`commander-migrate: 已是 schemaVersion ${LEDGER_SCHEMA_VERSION}（无需迁移）`]);
    }
    if (schema !== 1) {
      const warning = '账本 schemaVersion 无法识别（不是 1 或 2）：不迁移、不覆盖任何文件';
      return emit({ status: 'error', warning }, [`commander-migrate: 失败：${warning}`]);
    }
    const { state, report } = migrateLedgerState(parsed.raw, { now: Date.now() });
    try {
      writeLedgerFileAtomic(out, state);
    } catch (error) {
      return emit({ status: 'error', warning: String(error?.message ?? error) }, [`commander-migrate: 写副本失败：${String(error?.message ?? error)}`]);
    }
    const lines = [
      `commander-migrate: 已把迁移结果写到副本（原文件未改动）`,
      `副本：${out}`,
      ...reportLines(report),
    ];
    return emit({ status: 'migrated', report, out }, lines);
  }

  // 普通路径：dry-run / --apply（写回原文件，先备份）。
  const dryRun = options.apply !== true;
  const result = migrateLedgerFile({ file, dryRun, now: Date.now() });
  if (result.status === 'error') {
    return emit(result, [`commander-migrate: 失败：${result.warning ?? '未知原因'}`, `原文件未做任何修改。`]);
  }
  if (result.status === 'absent') {
    return emit(result, [`commander-migrate: 账本不存在（无需迁移）：${file}`]);
  }
  if (result.status === 'current') {
    return emit(result, [`commander-migrate: 已是 schemaVersion ${LEDGER_SCHEMA_VERSION}（无需迁移）：${file}`]);
  }
  if (result.status === 'dry-run') {
    const lines = [
      `commander-migrate: dry-run（未改文件）：${file}`,
      ...reportLines(result.report),
      '',
      '加 --apply 执行迁移（会先备份原文件）：node bin/commander-migrate.mjs --apply',
    ];
    return emit(result, lines);
  }
  // migrated
  const lines = [
    `commander-migrate: 迁移完成：${file}`,
    ...reportLines(result.report, result.backupFile),
    '',
    '重启 DSH 后生效（当前进程仍持有旧数据）。',
  ];
  return emit(result, lines);
}

process.exitCode = main();
