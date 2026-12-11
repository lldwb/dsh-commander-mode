/**
 * `scripts/stall-replay.mjs` 的**契约测试**（1.99.19）。
 *
 * ## 为什么测脚本本身
 *
 * 回放工具的价值全在"**它会给出 A/B 差异**"。如果它判据写错（例如永远返回"在动"），
 * 它会稳定输出 ✅——那种绿比没有验证更糟（同 `test/29` 对额度脚本的教训）。
 *
 * 这里用**合成日志**把四件事钉住：
 * 1. owner 有事件时，新判据不判停滞（修复生效）；
 * 2. 同一份数据下**旧判据必须判停滞**（否则说明合成数据没构造出误判现场，测试是假的）；
 * 3. owner 事件也停了 → 新判据必须判停滞（判据没被废掉）；
 * 4. 缺参 / 找不到日志 → 退出码 2（与"断言失败"区分）。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

const SCRIPT = new URL('../scripts/stall-replay.mjs', import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/u, '');

/** 基准时刻：最后一次交票。 */
const LAST_REPORT = Date.parse('2026-12-10T13:24:51.503Z');

/**
 * 造一份合成会话日志（多帧 zstd，每行一帧，与 DSH 写法一致）。
 *
 * @param {number[]} eventTimes - 事件时间戳（ms）。
 * @returns {{ file: string, cleanup: Function }} 日志路径与清理函数。
 */
function makeLog(eventTimes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stall-replay-'));
  const frames = eventTimes.map((time) => zlib.zstdCompressSync(
    Buffer.from(`${JSON.stringify({ type: 'turn/start', time })}\n`, 'utf8'),
  ));
  const file = path.join(dir, 'session.v4.jsonl.zstd');
  fs.writeFileSync(file, Buffer.concat(frames));
  return { file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/**
 * 跑脚本。
 *
 * @param {string[]} args - 参数。
 * @returns {{ status: number, stdout: string, stderr: string }} 结果。
 */
function run(args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

test('owner 在交票后仍有事件 → 新判据 0 误判，且旧判据确实误判（真实现场形状）', () => {
  // 交票 13:24:51；owner 在 13:35:46、13:40:41 都还有事件（正是"构建装机"那段）
  const log = makeLog([
    LAST_REPORT - 60_000,
    Date.parse('2026-12-10T13:35:46Z'),
    Date.parse('2026-12-10T13:40:41Z'),
  ]);
  try {
    const result = run(['--log', log.file, '--last-report', '2026-12-10T13:24:51.503Z', '--threshold-min', '12', '--minutes', '20', '--json']);
    assert.equal(result.status, 0, `新判据应 0 误判：\n${result.stdout}\n${result.stderr}`);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.newStalls, 0, '新判据不该判停滞');
    assert.ok(parsed.oldStalls > 0, `旧判据必须判过停滞（否则合成数据没构造出现场，测试是假的）：${parsed.oldStalls}`);
    assert.equal(parsed.events, 3);
  } finally {
    log.cleanup();
  }
});

test('owner 事件也停超过阈值 → 新判据必须判停滞（判据没被废掉）', () => {
  // 只有交票前的事件，交票后完全静默
  const log = makeLog([LAST_REPORT - 60_000, LAST_REPORT - 30_000]);
  try {
    const result = run(['--log', log.file, '--last-report', '2026-12-10T13:24:51.503Z', '--threshold-min', '12', '--minutes', '20', '--json']);
    assert.equal(result.status, 1, '真没动静时必须判停滞（退出码 1）');
    const parsed = JSON.parse(result.stdout);
    assert.ok(parsed.newStalls > 0, `新判据应判停滞，实际 ${parsed.newStalls}`);
  } finally {
    log.cleanup();
  }
});

test('--minutes 控制回放长度，行数与汇总一致', () => {
  const log = makeLog([LAST_REPORT - 60_000]);
  try {
    const result = run(['--log', log.file, '--last-report', '2026-12-10T13:24:51.503Z', '--minutes', '5', '--json']);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.rows.length, 5);
    assert.equal(parsed.minutes, 5);
  } finally {
    log.cleanup();
  }
});

test('缺 --last-report → 退出码 2（用法错误，与断言失败区分）', () => {
  const result = run(['--session', 'whatever']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--last-report/u);
});

test('找不到会话日志 → 退出码 2', () => {
  const result = run(['--session', 'ffffffff-0000-0000-0000-000000000000', '--last-report', '2026-12-10T13:24:51.503Z', '--dsh-home', os.tmpdir()]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /没找到会话/u);
});

test('--last-report 无法解析 → 退出码 2', () => {
  const log = makeLog([LAST_REPORT]);
  try {
    const result = run(['--log', log.file, '--last-report', '不是时间']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /解析失败/u);
  } finally {
    log.cleanup();
  }
});
