/**
 * 真机回归脚本 `scripts/quota-regression.mjs` 的**契约测试**（1.99.13）。
 *
 * ## 为什么测这个脚本本身
 *
 * 真机回归脚本的价值全在"**它会变红**"。如果它的判据写错（例如永远读到 0 个创建、
 * 或把拒绝样本当成功），它会稳定输出 ✅ —— 那种绿比没有回归更糟。
 *
 * 所以这里用**合成沙箱**（造 `dsh-home/sessions/.../session.v4.jsonl.zstd` 与账本）
 * 把五条判据逐条钉住：通过场景，以及每种失败场景都必须退出码 1。
 *
 * 不依赖网络、不启宿主、不需要模型——纯文件级断言。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

const SCRIPT = new URL('../scripts/quota-regression.mjs', import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/u, '');

/**
 * 造一个合成沙箱：会话日志 + 账本。
 *
 * @param {object} input - 选项。
 * @param {number} input.created - 成功创建数（写入 `started subagent` 的次数）。
 * @param {{ count: number, cap: number }[]} [input.denials] - 拒绝样本。
 * @param {number} [input.ledgerCount] - 账本里父会话的 count（不传则不写账本）。
 * @param {string} [input.ledgerKey] - 账本 key（默认用真实形态的 session id）。
 * @returns {{ dir: string, cleanup: Function }} 沙箱目录与清理函数。
 */
function makeSandbox({ created, denials = [], ledgerCount, ledgerKey = 'session-aaaaaaaa-1111-2222-3333-444444444444' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-regress-'));
  const sessionDir = path.join(dir, 'dsh-home', 'sessions', '--ws--', 'session-test');
  fs.mkdirSync(sessionDir, { recursive: true });

  const lines = [];
  for (let index = 0; index < created; index += 1) {
    lines.push(JSON.stringify({
      type: 'tool/result',
      seq: index + 1,
      data: { message: { content: [{ type: 'text', text: `started subagent lead-${index}` }] } },
    }));
  }
  for (const [offset, denial] of denials.entries()) {
    lines.push(JSON.stringify({
      type: 'tool/result',
      seq: 1000 + offset,
      data: {
        message: {
          content: [{
            type: 'text',
            text: `Error: **指挥官本人本会话已累计创建 ${denial.count} 个小组长（上限 ${denial.cap}）**，再建新的会被拒绝。`,
          }],
        },
      },
    }));
  }
  // 多帧 zstd：每行一帧（与 DSH 的写法一致）。
  const frames = lines.map((line) => zlib.zstdCompressSync(Buffer.from(`${line}\n`, 'utf8')));
  fs.writeFileSync(path.join(sessionDir, 'session.v4.jsonl.zstd'), Buffer.concat(frames));

  if (ledgerCount !== undefined) {
    const commanderDir = path.join(dir, 'dsh-home', 'commander');
    fs.mkdirSync(commanderDir, { recursive: true });
    fs.writeFileSync(
      path.join(commanderDir, 'branch-quota.json'),
      JSON.stringify({ schema: 1, parents: { [ledgerKey]: { base: 0, ids: [], count: ledgerCount } } }),
    );
  }

  return {
    dir,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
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

test('通过场景：cap=2、创建 2、拒绝 2/2、账本 2 → 退出码 0', () => {
  const sandbox = makeSandbox({ created: 2, denials: [{ count: 2, cap: 2 }], ledgerCount: 2 });
  try {
    const result = run(['--sandbox', sandbox.dir, '--cap', '2']);
    assert.equal(result.status, 0, `应通过：\n${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /全部通过/u);
  } finally {
    sandbox.cleanup();
  }
});

test('失败场景：上限被越过（创建 3 而 cap=2）→ 退出码 1', () => {
  const sandbox = makeSandbox({ created: 3, denials: [{ count: 2, cap: 2 }], ledgerCount: 2 });
  try {
    const result = run(['--sandbox', sandbox.dir, '--cap', '2']);
    assert.equal(result.status, 1, '创建数超过上限必须判失败');
    assert.match(result.stdout, /成功创建的组长数 = 3/u);
  } finally {
    sandbox.cleanup();
  }
});

test('失败场景：没有任何拒绝样本 → 退出码 1（门禁没生效或没触发）', () => {
  const sandbox = makeSandbox({ created: 2, ledgerCount: 2 });
  try {
    const result = run(['--sandbox', sandbox.dir, '--cap', '2']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /没有任何额度拒绝样本/u);
  } finally {
    sandbox.cleanup();
  }
});

test('失败场景：拒绝计数不准（count≠cap）→ 退出码 1', () => {
  const sandbox = makeSandbox({ created: 2, denials: [{ count: 3, cap: 2 }], ledgerCount: 2 });
  try {
    const result = run(['--sandbox', sandbox.dir, '--cap', '2']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /计数\/上限不对/u);
  } finally {
    sandbox.cleanup();
  }
});

test('失败场景：没落盘账本 → 退出码 1（重启后会多放行）', () => {
  const sandbox = makeSandbox({ created: 2, denials: [{ count: 2, cap: 2 }] });
  try {
    const result = run(['--sandbox', sandbox.dir, '--cap', '2']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /没找到落盘账本/u);
  } finally {
    sandbox.cleanup();
  }
});

test('失败场景：账本里有非真实会话 key（测试残渣）→ 退出码 1', () => {
  const sandbox = makeSandbox({
    created: 2,
    denials: [{ count: 2, cap: 2 }],
    ledgerCount: 2,
    ledgerKey: 'session-lead',
  });
  try {
    const result = run(['--sandbox', sandbox.dir, '--cap', '2']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /非真实会话 key/u);
  } finally {
    sandbox.cleanup();
  }
});

test('--json 输出可机读，且带全部判据字段', () => {
  const sandbox = makeSandbox({ created: 2, denials: [{ count: 2, cap: 2 }], ledgerCount: 2 });
  try {
    const result = run(['--sandbox', sandbox.dir, '--cap', '2', '--json']);
    assert.equal(result.status, 0, result.stdout);
    const parsed = JSON.parse(result.stdout);
    for (const key of ['cap', 'expectCreated', 'created', 'denials', 'ledgerTotal', 'failures']) {
      assert.equal(key in parsed, true, `--json 缺少字段 ${key}`);
    }
    assert.equal(parsed.created, 2);
    assert.equal(parsed.ledgerTotal, 2);
    assert.deepEqual(parsed.failures, []);
  } finally {
    sandbox.cleanup();
  }
});

test('缺 --sandbox → 退出码 2（用法错误，与断言失败区分）', () => {
  const result = run([]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage/u);
});
