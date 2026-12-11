#!/usr/bin/env node
/**
 * **停滞判据回放工具**：用历史会话的真实事件时间线，对「旧判据 vs 新判据」做 A/B 对照。
 *
 * ## 为什么需要（1.99.19 的教训）
 *
 * 改「停滞判据」这类规则的验收有个死结：现场是**自然发生**的（某个组长在干活但没交票，
 * 被误判失联），**无法人为构造**。1.99.14 补了 `lastOwnerEventAt` 之后，
 * 因为"构造不出来"，这条改动**一直没被真机验证**——直到 1.99.19 才发现：
 *
 * > **不需要构造：会话日志里就有完整时间戳，回放一遍就是 A/B 对照。**
 *
 * 本次用 \`build-lead\`（984 事件 / 193 次工具调用）的真实日志证明：
 * 旧判据在 20 分钟里误判 9 分钟停滞，新判据 0 分钟——这就是「被催 23 次」的机制。
 *
 * ## 用法
 *
 * \`\`\`powershell
 * # 按会话 id 自动找日志（在 <DSH_HOME>/sessions 下搜）
 * node scripts/stall-replay.mjs --session 01eaf698-4ba7-46c0-b469-570f22dd8577 \
 *   --last-report 2026-12-10T13:24:51.503Z --threshold-min 12 --minutes 20
 *
 * # 或直接给日志路径
 * node scripts/stall-replay.mjs --log <path/to/session.v4.jsonl.zstd> --last-report <ISO>
 *
 * # 机读
 * node scripts/stall-replay.mjs --session <id> --last-report <ISO> --json
 * \`\`\`
 *
 * ## 输出
 *
 * 逐分钟一行：时刻 / 该时刻前最后一次 owner 事件 / 旧判据结论 / 新判据结论；
 * 末尾汇总「旧判据误判 N 分钟 / 新判据 M 分钟」。退出码 0 表示新判据**没有**误判
 * （即修复有效），1 表示新判据也在误判（需要继续查）。
 *
 * ## 判据（与 lib/task-register.js 的 isStalled 保持同一口径）
 *
 * - 旧（9.2.0）：`lastReportAt > 0 ? lastReportAt : lastActivityAt`
 * - 新（1.99.14）：`max(lastReportAt, lastOwnerEventAt)`，两者都缺时退回 `lastActivityAt`
 * - 停滞 = `now - signal >= thresholdMs`
 *
 * @module dsh-commander-mode/scripts/stall-replay
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

/** zstd 帧魔数。 */
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/**
 * 解析 `--key value` 参数。
 *
 * @param {string[]} argv - 参数列表。
 * @returns {Record<string, string>} 键值。
 */
function parseArgs(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      out[key] = 'true';
      continue;
    }
    out[key] = next;
    index += 1;
  }
  return out;
}

/**
 * 多帧 zstd → 文本（DSH 会话日志是逐帧追加的）。
 *
 * @param {Buffer} buffer - 原始字节。
 * @returns {string} 文本。
 */
export function decodeZstdFrames(buffer) {
  const offsets = [];
  let cursor = 0;
  while ((cursor = buffer.indexOf(ZSTD_MAGIC, cursor)) !== -1) {
    offsets.push(cursor);
    cursor += ZSTD_MAGIC.length;
  }
  if (offsets.length === 0) return zlib.zstdDecompressSync(buffer).toString('utf8');
  const parts = [];
  for (let index = 0; index < offsets.length; index += 1) {
    const start = offsets[index];
    const end = index + 1 < offsets.length ? offsets[index + 1] : buffer.length;
    try {
      parts.push(zlib.zstdDecompressSync(buffer.subarray(start, end)));
    } catch {
      // 坏帧跳过：回放看的是能读到的时间线。
    }
  }
  return Buffer.concat(parts).toString('utf8');
}

/**
 * 从日志文本里抽出所有事件时间戳（升序）。
 *
 * @param {string} text - 解码后的 JSONL 文本。
 * @returns {number[]} 毫秒时间戳（升序、去重）。
 */
export function extractEventTimes(text) {
  const times = new Set();
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const time = Number(event?.time);
    if (Number.isFinite(time) && time > 0) times.add(time);
  }
  return [...times].sort((left, right) => left - right);
}

/**
 * 在 `<DSH_HOME>/sessions` 下按会话 id 找日志。
 *
 * @param {string} sessionId - 会话 id（可带或不带 `session-` 前缀）。
 * @param {string} [dshHome] - DSH_HOME，默认 `~/.dsh`。
 * @returns {string | undefined} 日志路径。
 */
export function findSessionLog(sessionId, dshHome = path.join(os.homedir(), '.dsh')) {
  const root = path.join(dshHome, 'sessions');
  const needle = sessionId.replace(/^session-/u, '');
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.includes(needle)) found.push(path.join(full, 'session.v4.jsonl.zstd'));
        else walk(full);
        continue;
      }
    }
  };
  walk(root);
  return found.find((file) => fs.existsSync(file));
}

/**
 * 旧判据（9.2.0）：只看回报，没有回报才退回活动时间。
 *
 * @param {{ lastReportAt: number, lastActivityAt: number }} assignment - 派发记录。
 * @returns {number} 判定用的信号时间（0 = 无信号）。
 */
export function oldSignal(assignment) {
  const report = Number(assignment.lastReportAt) || 0;
  if (report > 0) return report;
  return Number(assignment.lastActivityAt) || 0;
}

/**
 * 新判据（1.99.14）：回报 / owner 会话事件取较大，都缺时退回活动时间。
 *
 * @param {{ lastReportAt: number, lastActivityAt: number }} assignment - 派发记录。
 * @param {number} lastOwnerEventAt - owner 会话在该时刻前最后一次事件（0 = 没有）。
 * @returns {number} 判定用的信号时间（0 = 无信号）。
 */
export function newSignal(assignment, lastOwnerEventAt) {
  const candidates = [Number(assignment.lastReportAt) || 0, Number(lastOwnerEventAt) || 0]
    .filter((value) => value > 0);
  if (candidates.length > 0) return Math.max(...candidates);
  return Number(assignment.lastActivityAt) || 0;
}

/**
 * 回放对照：从 `fromMs` 起逐分钟比较新旧判据。
 *
 * @param {object} input - 输入。
 * @param {number[]} input.eventTimes - owner 会话事件时间（升序）。
 * @param {{ lastReportAt: number, lastActivityAt: number }} input.assignment - 派发记录。
 * @param {number} input.fromMs - 起点（通常是最后一次交票时间）。
 * @param {number} input.thresholdMs - 停滞阈值。
 * @param {number} input.minutes - 回放多少分钟。
 * @returns {{ rows: object[], oldStalls: number, newStalls: number }} 结果。
 */
export function replay({ eventTimes, assignment, fromMs, thresholdMs, minutes }) {
  const rows = [];
  let oldStalls = 0;
  let newStalls = 0;
  for (let minute = 1; minute <= minutes; minute += 1) {
    const now = fromMs + minute * 60_000;
    let lastOwnerEventAt = 0;
    for (const time of eventTimes) {
      if (time <= now) lastOwnerEventAt = time;
      else break;
    }
    const oldValue = oldSignal(assignment);
    const newValue = newSignal(assignment, lastOwnerEventAt);
    const oldStalled = oldValue > 0 ? now - oldValue >= thresholdMs : false;
    const newStalled = newValue > 0 ? now - newValue >= thresholdMs : false;
    if (oldStalled) oldStalls += 1;
    if (newStalled) newStalls += 1;
    rows.push({ at: now, lastOwnerEventAt, oldStalled, newStalled });
  }
  return { rows, oldStalls, newStalls };
}

/**
 * 主流程。
 *
 * @param {string[]} argv - 参数。
 * @returns {number} 退出码（0 = 新判据无误判；1 = 新判据仍误判；2 = 用法/环境错误）。
 */
function main(argv) {
  const args = parseArgs(argv);
  const thresholdMin = Number(args['threshold-min'] ?? '12');
  const minutes = Number(args.minutes ?? '20');
  const lastReportRaw = args['last-report'];

  if (!Number.isFinite(thresholdMin) || thresholdMin <= 0 || !Number.isFinite(minutes) || minutes <= 0) {
    process.stderr.write('--threshold-min / --minutes 必须是正数\n');
    return 2;
  }
  if (lastReportRaw === undefined) {
    process.stderr.write('缺少 --last-report <ISO 时间>（账本里的 assignment.lastReportAt）\n');
    return 2;
  }
  const lastReportAt = Date.parse(lastReportRaw);
  if (!Number.isFinite(lastReportAt)) {
    process.stderr.write(`--last-report 解析失败：${lastReportRaw}\n`);
    return 2;
  }

  let logFile = args.log;
  if (logFile === undefined) {
    if (args.session === undefined) {
      process.stderr.write('需要 --session <会话 id> 或 --log <日志路径>\n');
      return 2;
    }
    logFile = findSessionLog(args.session, args['dsh-home']);
    if (logFile === undefined) {
      process.stderr.write(`没找到会话 ${args.session} 的日志（在 ${args['dsh-home'] ?? '~/.dsh'}/sessions 下）\n`);
      return 2;
    }
  }

  let text;
  try {
    text = decodeZstdFrames(fs.readFileSync(logFile));
  } catch (error) {
    process.stderr.write(`读取/解码日志失败：${String(error?.message ?? error)}\n`);
    return 2;
  }
  const eventTimes = extractEventTimes(text);
  if (eventTimes.length === 0) {
    process.stderr.write('日志里没有可用的时间戳（不是 DSH 会话日志？）\n');
    return 2;
  }

  // lastActivityAt 缺省按 lastReportAt 处理（现场通常两者相同）。
  const assignment = {
    lastReportAt,
    lastActivityAt: Number.isFinite(Date.parse(args['last-activity'] ?? ''))
      ? Date.parse(args['last-activity'])
      : lastReportAt,
  };
  const thresholdMs = thresholdMin * 60_000;
  const result = replay({ eventTimes, assignment, fromMs: lastReportAt, thresholdMs, minutes });

  const exitCode = result.newStalls === 0 ? 0 : 1;
  if (args.json === 'true') {
    process.stdout.write(`${JSON.stringify({
      log: logFile,
      events: eventTimes.length,
      lastReportAt,
      thresholdMin,
      minutes,
      oldStalls: result.oldStalls,
      newStalls: result.newStalls,
      rows: result.rows,
    }, null, 2)}\n`);
    return exitCode;
  }

  const clock = (ms) => new Date(ms).toISOString().slice(11, 19);
  process.stdout.write('停滞判据回放 · A/B 对照\n');
  process.stdout.write(`日志: ${logFile}\n`);
  process.stdout.write(`事件数: ${eventTimes.length} · 最后一次交票: ${new Date(lastReportAt).toISOString()}\n`);
  process.stdout.write(`阈值: ${thresholdMin} 分钟 · 回放: ${minutes} 分钟\n\n`);
  process.stdout.write('时刻(UTC)   最近owner事件   旧判据    新判据\n');
  for (const row of result.rows) {
    process.stdout.write(
      `${clock(row.at)}  ${row.lastOwnerEventAt > 0 ? clock(row.lastOwnerEventAt) : '     —    '}  `
        + `${row.oldStalled ? '停滞 ❌' : '在动 ✅'}   ${row.newStalled ? '停滞 ❌' : '在动 ✅'}\n`,
    );
  }
  process.stdout.write(`\n旧判据误判 ${result.oldStalls}/${minutes} 分钟；新判据 ${result.newStalls}/${minutes} 分钟\n`);
  if (exitCode === 0) {
    process.stdout.write('✅ 新判据在 owner 有事件时不判停滞（修复有效）\n');
  } else {
    process.stdout.write('❌ 新判据仍判停滞：owner 事件没有被纳入判据，或该时段确实没有事件\n');
  }
  return exitCode;
}

if (process.argv[1] !== undefined && /stall-replay\.mjs$/u.test(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
