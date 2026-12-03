/**
 * 工具输出的 **JSON-lossless** 门禁（这一层在真机上最容易炸）。
 *
 * dsh-tools 会用 `snapshotJsonValue` 校验工具返回值：出现 `undefined`、函数、环、BigInt
 * 就报 `tool returned invalid output: value is not lossless JSON` —— 整个工具失败，模型只看
 * 到一条无效输出。所以这里把三种工具的**所有**返回（空/满/终态/写保护/投影）都过一遍
 * 严格往返，并单独钉住 `taskView` 的空值口径（空用 null，不用 undefined）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { emptyLedger } from '../lib/ledger.js';
import { CommanderLedger } from '../lib/ledger-service.js';
import { buildTicketTools } from '../lib/ticket-tools.js';
import { createTaskRecord, taskView } from '../lib/task-register.js';

/** 指挥官 exec。 */
const EXEC = { agent: { session: { id: 's-1', header: {} } } };

/** 内存账本。 */
function memoryLedger({ writeProtected = false } = {}) {
  let state = emptyLedger();
  const ledger = new CommanderLedger({
    file: 'memory.json',
    writeProtected,
    load: () => ({ state }),
    save: (_file, next) => {
      state = JSON.parse(JSON.stringify(next));
    },
  });
  ledger.load();
  return ledger;
}

/** 建工具集。 */
function tools(getLedger) {
  const list = buildTicketTools({ getLedger });
  return {
    create: list.find((tool) => tool.name === 'commander_ticket_create'),
    update: list.find((tool) => tool.name === 'commander_ticket_update'),
    list: list.find((tool) => tool.name === 'commander_tickets'),
  };
}

/**
 * 严格断言"可无损 JSON 序列化"：往返后结构完全一致，且不存在 undefined。
 *
 * @param {unknown} value - 工具返回值。
 * @param {string} [path] - 出错时的定位路径。
 * @returns {void}
 */
function assertJsonLossless(value, path = '$') {
  if (value === undefined) assert.fail(`${path} 是 undefined（snapshotJsonValue 会拒绝整个返回）`);
  assert.notEqual(typeof value, 'function', `${path} 是函数`);
  assert.notEqual(typeof value, 'bigint', `${path} 是 BigInt`);
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertJsonLossless(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    assert.equal(Object.getPrototypeOf(value), Object.prototype, `${path} 不是普通对象`);
    for (const [key, item] of Object.entries(value)) {
      assert.notEqual(item, Number.NaN, `${path}.${key} 是 NaN`);
      assertJsonLossless(item, `${path}.${key}`);
    }
    return;
  }
  assert.ok(['string', 'number', 'boolean', 'object'].includes(typeof value) || value === null, `${path} 类型异常`);
}

/**
 * 同时校验"渲染文本本身就是合法 JSON"，并返回解析结果。
 *
 * @param {object} tool - 工具定义。
 * @param {object} value - execute 的返回值。
 * @returns {object} 解析后的对象。
 */
function assertRendered(tool, value) {
  assertJsonLossless(value);
  const blocks = tool.output.render({}, value);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'text');
  const parsed = JSON.parse(blocks[0].text);
  assert.deepEqual(parsed, value, '渲染文本与返回值必须一致');
  return parsed;
}

test('空账本：三工具的输出都可无损 JSON（list 在没有任何任务时也不炸）', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const listed = await set.list.execute({}, EXEC);
  assertRendered(set.list, listed);
  assert.equal(listed.open, 0);
  assert.deepEqual(listed.tasks, []);
  assert.deepEqual(listed.attention, []);
  assert.equal(listed.migration, null);
});

test('create：返回值可无损 JSON；空 objective / 无投影都不产生 undefined', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const created = await set.create.execute({ title: 'T', acceptance: ['a'], scope: ['b'] }, EXEC);
  const parsed = assertRendered(set.create, created);
  assert.equal(parsed.task.objective, '');
  assert.equal(parsed.task.assignment.channel, null);
  assert.equal(parsed.task.owner.name, null);
  assert.equal(parsed.task.blocker, null);
  assert.equal(parsed.task.sources.board_task_id, null);
});

test('update：六态 / 终态 / 证据 / 验收结果的返回都可无损 JSON', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const created = await set.create.execute({ title: 'T', acceptance: ['a'], scope: ['b'] }, EXEC);
  const id = created.task.id;
  const results = [
    await set.update.execute({ ticket: id, status: 'progress', summary: '在写' }, EXEC),
    await set.update.execute({ ticket: id, status: 'waiting', summary: '等外部' }, EXEC),
    await set.update.execute({ ticket: id, status: 'blocked', summary: '缺权限', question: '给不给？' }, EXEC),
    await set.update.execute({ ticket: id, status: 'failed', summary: '报错了' }, EXEC),
    await set.update.execute({
      ticket: id,
      status: 'ready',
      summary: '做完了',
      evidence: [{ kind: 'test', ref: 'node --test' }],
      acceptance_results: [{ id: 'ac-1', state: 'pass' }],
      next_action: '等验收',
    }, EXEC),
    // 1.75.0：done 现在要求磁盘产物证据（kind=file/commit），补一条。
    await set.update.execute({
      ticket: id,
      status: 'done',
      reason: '验收通过',
      evidence: [{ kind: 'file', ref: 'docs/demo/结论.md:1-20' }],
    }, EXEC),
    await set.update.execute({ ticket: id, status: 'progress' }, EXEC), // 终态 → note 分支
  ];
  for (const result of results) assertRendered(set.update, result);
});

test('写保护：write_protected 只在 true 时出现（false 不产生 undefined）', async () => {
  const protectedLedger = memoryLedger({ writeProtected: true });
  const set = tools(() => protectedLedger);
  const created = await set.create.execute({ title: 'T', acceptance: ['a'], scope: ['b'] }, EXEC);
  const parsed = assertRendered(set.create, created);
  assert.equal(parsed.write_protected, true);

  const normal = tools(() => memoryLedger());
  const plain = await normal.create.execute({ title: 'T', acceptance: ['a'], scope: ['b'] }, EXEC);
  assert.equal(Object.hasOwn(plain, 'write_protected'), false, 'false 时该字段不出现（而不是 undefined）');
  assert.equal(Object.hasOwn(plain, 'duplicate_of'), false);
});

test('taskView：极端输入下仍是合法 JSON（空字符串 / null / 超长文本 / 空历史）', () => {
  const bare = taskView(createTaskRecord({ id: 't-1', sessionId: 's-1', title: 'T', acceptance: [], scope: [], at: 0 }));
  assertJsonLossless(bare);
  assert.deepEqual(JSON.parse(JSON.stringify(bare)), bare);
  assert.equal(bare.ended_at, null);
  assert.equal(bare.end_reason, null);
  assert.equal(bare.blocker, null);
  assert.deepEqual(bare.acceptance, []);
  assert.deepEqual(bare.evidence, []);
  assert.equal(bare.history.length, 1);

  const long = taskView({
    ...createTaskRecord({ id: 't-2', sessionId: 's-1', title: 'T'.repeat(2000), objective: 'o'.repeat(9000), acceptance: ['a'], scope: ['b'], at: 0 }),
    nextAction: 'n'.repeat(2000),
  });
  assertJsonLossless(long);
  assert.ok(long.title.length <= 2000);
  assert.ok(long.objective.length <= 2000);

  // 缺字段的"半成品"记录也不能崩。
  assertJsonLossless(taskView({ id: 't-3', sessionId: 's-1', title: 'half' }));
  assertJsonLossless(taskView(null));
});

test('list（include_ended）：空数组 / null 字段不会漏成 undefined', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const created = await set.create.execute({ title: 'T', acceptance: ['a'], scope: ['b'] }, EXEC);
  ledger.setState(created.task.id, 's-1', 'cancelled');
  const parsed = assertRendered(set.list, await set.list.execute({ include_ended: true }, EXEC));
  assert.equal(parsed.tasks.length, 1);
  assert.equal(parsed.tasks[0].state, 'cancelled');
  assert.equal(parsed.tasks[0].end_reason, 'cancelled');
});
