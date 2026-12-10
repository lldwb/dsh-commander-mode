#!/usr/bin/env node
/**
 * **分支额度上限的真机回归断言**（1.99.13）。
 *
 * ## 为什么是"真机断言"而不是单测
 *
 * 额度记账不是纯函数：它和**预留位**、`finally` 释放、`refund`、**跨模块实例共享账本**
 * 耦合在一起，真实时序由工具执行流水线决定。在 mock ctx 里直接调 `tools/pre-execute`
 * 的监听器，拿不到那个时序——1.99.12 就是这样失败并回退的（新口径的用例在 mock 里
 * "第一次就超限"，而真机行为是对的）。
 *
 * 所以本脚本**不模拟运行时**，而是对一次真实会话做断言：
 * 读它的会话日志（谁被拒了、拒因是什么）+ 读落盘账本（额度记了几次）。
 *
 * ## 用法（配合 devkit 的 UI E2E 驱动）
 *
 * 1. 用 `devkit_sandbox_create { template: 'web' }` 建沙箱，装插件，把小组长上限压到 2：
 *    ```yaml
 *    # <sandbox>/dsh-home/profiles/<profile>/cordis.patch.yml
 *    - id: 'commander-mode'
 *      config: { maxTeammates: 2, maxFanoutPerLead: 2 }
 *    ```
 * 2. 用 `devkit_ui_open` + `devkit_ui_act` 在指挥者模式里发一条**分步建 4 个小组长**的提示词
 *    （或直接用 devkit 的 `scripts/e2e-preset-ui.mjs` 驱动）。
 * 3. 跑本脚本断言：
 *    ```powershell
 *    node scripts/quota-regression.mjs --sandbox <沙箱目录> --cap 2 --expect-created 2
 *    ```
 *
 * ## 判据（每条都对应一次真实事故）
 *
 * | 断言 | 不满足意味着 |
 * |---|---|
 * | 拒绝样本里出现 `已累计创建 N 个小组长（上限 cap）`，且 `N === cap` | 门禁没生效，或计数不准（多了/少了） |
 * | 成功的 `started subagent` 数量 `=== expect-created`（默认 = cap） | **上限被越过**（原始 bug：8 却建 10 个） |
 * | 落盘账本里该父会话的额度 `=== cap` | 额度没落盘 / 落盘少算（重启后会多放行） |
 * | 账本里**没有**测试残渣式的 key（非 `session-<uuid>`） | 测试污染了真实数据 |
 *
 * 退出码：0 全通过；1 有断言失败；2 用法/环境错误。
 *
 * @module dsh-commander-mode/scripts/quota-regression
 */

import fs from 'node:fs';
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
 * 把多帧 zstd 解压成文本（DSH 会话日志是逐帧追加的）。
 *
 * @param {Buffer} buffer - 原始字节。
 * @returns {string} 文本。
 */
function decodeZstdFrames(buffer) {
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
      // 坏帧跳过：断言看的是能读到的部分。
    }
  }
  return Buffer.concat(parts).toString('utf8');
}

/**
 * 找出沙箱里所有的会话日志（多帧 zstd）。
 *
 * @param {string} sandboxDir - 沙箱目录。
 * @returns {string[]} 日志文件路径。
 */
function findSessionLogs(sandboxDir) {
  const root = path.join(sandboxDir, 'dsh-home', 'sessions');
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
        walk(full);
        continue;
      }
      if (entry.name.endsWith('.zstd') && entry.name.includes('session')) found.push(full);
    }
  };
  walk(root);
  return found;
}

/**
 * 从会话日志文本里抽取额度相关的证据。
 *
 * @param {string} text - 解码后的日志文本。
 * @returns {{ created: number, denials: { cap: number, count: number }[], reasons: string[] }} 证据。
 */
function extractQuotaEvidence(text) {
  let created = 0;
  const denials = [];
  const reasons = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type !== 'tool/result' && event.type !== 'developer/message') continue;
    const content = event.data?.message?.content;
    const flat = Array.isArray(content) ? content.map((block) => block?.text ?? '').join('\n') : '';
    if (flat === '') continue;
    // 成功的创建：工具结果里出现 "started subagent <name>"。
    created += (flat.match(/started subagent /gu) ?? []).length;
    // 拒绝样本：本插件的额度门禁文案。
    const match = /已累计创建 (\d+) 个(?:小组长|子智能体)（上限 (\d+)）/u.exec(flat);
    if (match !== null) {
      denials.push({ count: Number(match[1]), cap: Number(match[2]) });
      reasons.push(flat.slice(0, 160));
    }
  }
  return { created, denials, reasons };
}

/**
 * 读落盘账本。
 *
 * @param {string} sandboxDir - 沙箱目录。
 * @returns {{ file: string, parents: Record<string, { base: number, ids: string[], count: number }> } | undefined} 账本。
 */
function readLedger(sandboxDir) {
  const file = path.join(sandboxDir, 'dsh-home', 'commander', 'branch-quota.json');
  if (!fs.existsSync(file)) return undefined;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const parents = parsed !== null && typeof parsed.parents === 'object' ? parsed.parents : {};
    return { file, parents };
  } catch {
    return undefined;
  }
}

/**
 * 主流程。
 *
 * @param {string[]} argv - 参数。
 * @returns {number} 退出码。
 */
function main(argv) {
  const args = parseArgs(argv);
  const sandboxDir = args.sandbox;
  if (sandboxDir === undefined) {
    process.stderr.write('usage: --sandbox <沙箱目录> [--cap 2] [--expect-created 2] [--json]\n');
    return 2;
  }
  const cap = Number(args.cap ?? '2');
  const expectCreated = Number(args['expect-created'] ?? String(cap));

  const logs = findSessionLogs(sandboxDir);
  if (logs.length === 0) {
    process.stderr.write(`没找到会话日志：${path.join(sandboxDir, 'dsh-home', 'sessions')}\n`);
    return 2;
  }

  // 汇总所有日志的证据（沙箱里通常只有一条被测会话 + 若干小组长会话）。
  let created = 0;
  const denials = [];
  const reasons = [];
  for (const file of logs) {
    let text;
    try {
      text = decodeZstdFrames(fs.readFileSync(file));
    } catch {
      continue;
    }
    const evidence = extractQuotaEvidence(text);
    created += evidence.created;
    denials.push(...evidence.denials);
    reasons.push(...evidence.reasons);
  }

  const ledger = readLedger(sandboxDir);
  const failures = [];

  if (denials.length === 0) {
    failures.push('没有任何额度拒绝样本：门禁可能没生效，或这次对话没触发上限');
  } else {
    const wrong = denials.filter((row) => row.count !== row.cap || row.cap !== cap);
    if (wrong.length > 0) {
      failures.push(`拒绝样本的计数/上限不对（期望 cap=${cap} 且 count=cap）：${JSON.stringify(wrong.slice(0, 3))}`);
    }
  }

  if (created !== expectCreated) {
    failures.push(`成功创建的组长数 = ${created}，期望 ${expectCreated}（超过上限说明门禁失效）`);
  }

  let ledgerTotal;
  if (ledger === undefined) {
    failures.push('没找到落盘账本 branch-quota.json：额度没落盘（重启后会多放行）');
  } else {
    const entries = Object.entries(ledger.parents);
    if (entries.length === 0) {
      failures.push('账本存在但没有父会话条目');
    }
    // 真实会话 id 形如 session-<uuid>；出现别的 key 说明混进了测试残渣。
    const junk = entries.filter(([key]) => !/^session-[0-9a-f]{8}-/u.test(key)).map(([key]) => key);
    if (junk.length > 0) failures.push(`账本里有非真实会话 key（测试残渣？）：${junk.join(', ')}`);
    ledgerTotal = entries.reduce((sum, [, entry]) => {
      const base = Number.isFinite(entry.base) ? entry.base : 0;
      const ids = Array.isArray(entry.ids) ? entry.ids.length : 0;
      const count = Number.isFinite(entry.count) ? entry.count : 0;
      return sum + base + Math.max(ids, count);
    }, 0);
    if (ledgerTotal !== cap) {
      failures.push(`落盘额度合计 = ${ledgerTotal}，期望 ${cap}（少算会让重启后多放行）`);
    }
  }

  if (args.json === 'true') {
    process.stdout.write(`${JSON.stringify({ cap, expectCreated, created, denials, ledgerTotal, failures, logs: logs.length }, null, 2)}\n`);
  } else {
    process.stdout.write('分支额度上限 · 真机回归断言\n');
    process.stdout.write(`沙箱: ${sandboxDir}\n`);
    process.stdout.write(`会话日志: ${logs.length} 份\n\n`);
    process.stdout.write(`成功创建（started subagent）= ${created}（期望 ${expectCreated}）\n`);
    process.stdout.write(`拒绝样本 = ${denials.length} 条${denials.length === 0 ? '' : `（最近一条：count=${denials[denials.length - 1].count} cap=${denials[denials.length - 1].cap}）`}\n`);
    process.stdout.write(`落盘额度合计 = ${ledgerTotal ?? '—'}（期望 ${cap}）\n\n`);
    if (failures.length === 0) {
      process.stdout.write('✅ 全部通过：上限没被越过、拒绝计数准确、额度已落盘\n');
    } else {
      process.stdout.write('❌ 断言失败：\n');
      for (const failure of failures) process.stdout.write(`   - ${failure}\n`);
      if (reasons.length > 0) process.stdout.write(`\n拒绝原文示例：\n${reasons[0]}\n`);
    }
  }
  return failures.length === 0 ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
