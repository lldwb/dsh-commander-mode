/**
 * **`assignment` 字段一致性门禁**（1.99.16）。
 *
 * ## 为什么需要（本轮真踩到）
 *
 * 任务记录里的 `assignment`（派发记录）有**三个名单**，必须逐项一致：
 *
 * | 名单 | 位置 | 作用 |
 * |---|---|---|
 * | ① 空记录 | `emptyAssignment()` | 新建任务的初始形状 |
 * | ② 读盘清洗 | `sanitizeAssignment()` | 从账本读回时保留哪些字段 |
 * | ③ 读取方 | `lib/**`、`agent.js` 里 `assignment.xxx` | 谁真的在用 |
 *
 * 真实事故：1.99.14/1.99.15 新增 `lastOwnerEventAt` / `blockedAt` / `blockedReason` 时
 * 只改了 ②（sanitize）和 ③（写入/读取），**漏了 ①**。后果很隐蔽：
 * - 新建任务的 assignment 里没有这些键 → 读取方拿到 `undefined` 而不是 `null`；
 * - 而从账本读回时 ② 又补上了 `null`；
 * - 于是**同一份记录两套形状**，`'key' in assignment` 这类判断会不一致。
 *
 * 这是 §14.1「同一事实多处副本必漂移」的又一例。三条判据：
 *
 * 1. ① 与 ② 的键集合必须**完全相同**；
 * 2. ③ 里读到的每个键都必须在 ② 里（否则读盘时被静默丢掉，写进去也读不回来）；
 * 3. ② 里每个键都必须在 ① 里（否则新记录缺键）。
 *
 * ## 边界（避免误报）
 *
 * - 只查 `assignment.` 的直接字段访问，不查字符串里出现的名字；
 * - 允许代码里出现 `last_report_at` 这类**历史/外部**写法（不是本对象的字段），
 *   通过 {@link EXTERNAL_FIELD_ALIASES} 排除。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 代码里出现、但**不属于 `assignment` 对象**的字段（历史/外部形态）。
 *
 * 每一条都要写清为什么不算：
 * - `last_report_at`：旧账本/外部积木里的 snake_case 写法，1.26.x 迁移时就地改名，
 *   现在只在兼容读取里出现。
 */
const EXTERNAL_FIELD_ALIASES = new Set(['last_report_at']);

/**
 * 从 `lib/task-register.js` 里抽两个名单。
 *
 * 用正则抽而不是 import：`emptyAssignment` / `sanitizeAssignment` 不是导出函数，
 * 而这条门禁要查的正是"源码里的字面名单"。
 *
 * @returns {{ empty: string[], sanitize: string[] }} 两个字段名单。
 */
function assignmentFieldLists() {
  const source = fs.readFileSync(path.join(PACKAGE_DIR, 'lib', 'task-register.js'), 'utf8');

  /**
   * 抽一个函数体里的顶层对象字面量字段。
   *
   * @param {string} signature - 函数签名片段。
   * @returns {string[]} 字段名。
   */
  function fieldsOf(signature) {
    const start = source.indexOf(signature);
    assert.ok(start >= 0, `没找到 ${signature}`);
    // 取到函数末尾（下一行的单个 `}`）。
    const end = source.indexOf('\n}', start);
    assert.ok(end > start, `${signature} 的函数体没找到`);
    const body = source.slice(start, end);
    const fields = [];
    for (const match of body.matchAll(/^ {4}([A-Za-z_][A-Za-z0-9_]*):/gmu)) fields.push(match[1]);
    return fields;
  }

  return {
    empty: fieldsOf('function emptyAssignment'),
    sanitize: fieldsOf('function sanitizeAssignment'),
  };
}

/**
 * 收集代码里对 `assignment.xxx` 的直接字段读取。
 *
 * @returns {string[]} 字段名（去重）。
 */
function assignmentFieldsReadByCode() {
  const files = [
    path.join(PACKAGE_DIR, 'agent.js'),
    ...fs.readdirSync(path.join(PACKAGE_DIR, 'lib'))
      .filter((name) => name.endsWith('.js'))
      .map((name) => path.join(PACKAGE_DIR, 'lib', name)),
  ];
  const found = new Set();
  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const match of text.matchAll(/\bassignment(?:\?)?\.([A-Za-z_][A-Za-z0-9_]*)/gu)) {
      found.add(match[1]);
    }
  }
  return [...found].sort();
}

test('emptyAssignment 与 sanitizeAssignment 的字段集合必须一致（新建形状 == 读回形状）', () => {
  const { empty, sanitize } = assignmentFieldLists();
  assert.deepEqual(
    [...empty].sort(),
    [...sanitize].sort(),
    `两个名单不一致：只在新记录 ${JSON.stringify(empty.filter((key) => !sanitize.includes(key)))}，`
      + `只在读盘 ${JSON.stringify(sanitize.filter((key) => !empty.includes(key)))}。`
      + '\n后果：新建的任务缺这些键（读取方拿到 undefined），读盘后又补上 → 同一份记录两套形状。',
  );
});

test('代码里读取的每个 assignment 字段都必须在 sanitize 名单里（否则读盘时被静默丢掉）', () => {
  const { sanitize } = assignmentFieldLists();
  const read = assignmentFieldsReadByCode().filter((key) => !EXTERNAL_FIELD_ALIASES.has(key));
  const missing = read.filter((key) => !sanitize.includes(key));
  assert.deepEqual(
    missing,
    [],
    `这些字段被代码读取，但 sanitizeAssignment 不保留 → 写进去也读不回来（静默丢数据）：${missing.join(', ')}`,
  );
});

test('sanitize 名单里的每个字段都必须被代码读过（防止死字段腐坏）', () => {
  const { sanitize } = assignmentFieldLists();
  const read = new Set(assignmentFieldsReadByCode().filter((key) => !EXTERNAL_FIELD_ALIASES.has(key)));
  const unused = sanitize.filter((key) => !read.has(key));
  assert.deepEqual(
    unused,
    [],
    `这些字段在 sanitize 里保留，但没有任何代码读取 → 名单会腐坏（改字段名时没人发现）：${unused.join(', ')}`,
  );
});

test('轨迹证据字段必须在两个名单里（回归钉子）', () => {
  const { empty, sanitize } = assignmentFieldLists();
  const key = 'lastOwnerEventAt';
  assert.ok(sanitize.includes(key), `sanitizeAssignment 必须保留 ${key}`);
  assert.ok(empty.includes(key), `emptyAssignment 必须有 ${key}（否则新建任务缺键）`);
});

test('「谁被标记为堵塞」的唯一真相是台账，不是 assignment（防止又出现两处副本）', () => {
  const { sanitize } = assignmentFieldLists();
  for (const key of ['blockedAt', 'blockedReason', 'blocked']) {
    assert.equal(sanitize.includes(key), false, `assignment 里不该有 ${key}：堵塞状态的唯一真相是 lib/blocked-leads.js 的台账`);
  }
  // 台账必须存在且按会话 id 索引（可消费）。
  const ledger = fs.readFileSync(path.join(PACKAGE_DIR, 'lib', 'blocked-leads.js'), 'utf8');
  for (const fn of ['markBlocked', 'blockedEntryOf', 'consumeBlocked']) {
    assert.match(ledger, new RegExp('export function ' + fn), `台账必须导出 ${fn}`);
  }
});
