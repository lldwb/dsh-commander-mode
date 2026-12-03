/**
 * 任务工具（`lib/ticket-tools.js`）的测试。
 *
 * 工具是模型与登记册之间的唯一合法入口：参数契约、会话归属、报错文案（模型会原样看到）、
 * 以及"缺 acceptance / scope 就直接报错"这条 9.0.0 硬规则都要钉住。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { emptyLedger } from '../lib/ledger.js';
import { CommanderLedger } from '../lib/ledger-service.js';
import { buildTicketTools } from '../lib/ticket-tools.js';

/** 一个指挥官 exec 上下文。 */
const EXEC = { agent: { session: { id: 's-1', header: {} } } };

/** 一个被委派（子级）的 exec 上下文。 */
const CHILD_EXEC = { agent: { session: { id: 's-2', header: { parentSession: 's-1', delegationDepth: 1 } } } };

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
function tools(getLedger, { getTeamBridge, getOptions } = {}) {
  const list = buildTicketTools({ getLedger, getTeamBridge, getOptions });
  return {
    create: list.find((tool) => tool.name === 'commander_ticket_create'),
    update: list.find((tool) => tool.name === 'commander_ticket_update'),
    list: list.find((tool) => tool.name === 'commander_tickets'),
    all: list,
  };
}

/** 建一个合法任务并返回 id。 */
function seed(ledger, overrides = {}) {
  return ledger.createTask({
    sessionId: 's-1',
    title: '实现登录',
    objective: '把登录做完',
    acceptance: ['能登录'],
    scope: ['lib/auth.js'],
    ...overrides,
  });
}

/** 递归断言无 undefined（工具返回必须 JSON-lossless）。 */
function assertLossless(value, path = '$') {
  if (value === undefined) assert.fail(`${path} 是 undefined`);
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertLossless(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) assertLossless(item, `${path}.${key}`);
  }
}

test('三个工具的名字 / schema / 输出渲染', () => {
  const set = tools(() => memoryLedger());
  assert.deepEqual(set.all.map((tool) => tool.name), [
    'commander_ticket_create',
    'commander_ticket_update',
    'commander_tickets',
  ]);
  for (const tool of set.all) {
    assert.equal(tool.parameters.type, 'object');
    assert.equal(tool.output.schema.type, 'object');
    const blocks = tool.output.render({}, { ok: true });
    assert.equal(blocks[0].type, 'text');
    assert.deepEqual(JSON.parse(blocks[0].text), { ok: true });
  }
  assert.deepEqual(set.create.parameters.required, ['title', 'acceptance', 'scope']);
  assert.deepEqual(set.update.parameters.required, ['ticket']);
  assert.equal(set.list.parameters.required, undefined);
  assert.ok(set.update.parameters.properties.status.enum.includes('ready'));
  assert.ok(set.update.parameters.properties.status.enum.includes('done'));
  assert.equal(set.create.parameters.properties.intent.type, 'string', '旧参数 intent 仍被接受');
});

test('没有账本服务 / 子代理调用 → 可执行错误（不静默成功）', async () => {
  const set = tools(() => undefined);
  await assert.rejects(async () => set.create.execute({ title: 'x', acceptance: ['a'], scope: ['b'] }, EXEC), /任务登记册不可用/u);
  await assert.rejects(async () => set.update.execute({ ticket: 't-1' }, EXEC), /任务登记册不可用/u);
  await assert.rejects(async () => set.list.execute({}, EXEC), /任务登记册不可用/u);

  const withLedger = tools(() => memoryLedger());
  await assert.rejects(async () => withLedger.create.execute({ title: 'x', acceptance: ['a'], scope: ['b'] }, CHILD_EXEC), /只有指挥者本人/u);
  await assert.rejects(async () => withLedger.list.execute({}, CHILD_EXEC), /只有指挥者本人/u);
});

test('create：缺 acceptance / scope → 报错并给出补法', async () => {
  const set = tools(() => memoryLedger());
  await assert.rejects(async () => set.create.execute({ title: '实现', acceptance: [], scope: ['lib/'] }, EXEC), /验收判据/u);
  await assert.rejects(async () => set.create.execute({ title: '实现', acceptance: ['a'], scope: [] }, EXEC), /写作用域/u);
  await assert.rejects(async () => set.create.execute({ title: '实现' }, EXEC), /验收判据/u);
});

test('create：成功返回任务视图 + mandate 状态 + 下一步提示', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const result = await set.create.execute({ title: '实现登录', objective: '把登录做完', acceptance: ['能登录'], scope: ['lib/auth.js'] }, EXEC);
  assertLossless(result);
  assert.equal(result.task.id, 't-1');
  assert.equal(result.task.state, 'queued');
  assert.deepEqual(result.task.acceptance.map((item) => item.text), ['能登录']);
  assert.equal(result.mandate_pending, true);
  assert.equal(result.mandate_required, false, 'requireMandate 默认关（5.0.0 起）');
  assert.match(result.note, /下一步必须派活/u);
  assert.equal(Object.hasOwn(result, 'duplicate_of'), false);
  assert.equal(Object.hasOwn(result, 'write_protected'), false);
});

test('create：同 objective 的未结束任务 → duplicate_of 提示；旧参数 intent 映射到 objective', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  await set.create.execute({ title: '实现登录', objective: '把登录做完', acceptance: ['a'], scope: ['b'] }, EXEC);
  const second = await set.create.execute({ title: '实现登录（重开）', intent: '把登录做完', acceptance: ['a'], scope: ['b'] }, EXEC);
  assert.deepEqual(second.duplicate_of, ['t-1']);
  assert.match(second.duplicate_note, /优先改派/u);
  assert.equal(second.task.objective, '把登录做完', 'intent → objective');
});

test('create：requireMandate 开启时 mandate_required 为 true', async () => {
  const set = tools(() => memoryLedger(), { getOptions: () => ({ requireMandate: true }) });
  const result = await set.create.execute({ title: 'T', acceptance: ['a'], scope: ['b'] }, EXEC);
  assert.equal(result.mandate_pending, true);
  assert.equal(result.mandate_required, true);
  assert.match(result.note, /ask_user_question/u);
});

test('create：写保护时返回 write_protected: true', async () => {
  const set = tools(() => memoryLedger({ writeProtected: true }));
  const result = await set.create.execute({ title: 'T', acceptance: ['a'], scope: ['b'] }, EXEC);
  assert.equal(result.write_protected, true);
});

test('create：投影在后台完成（不再阻塞返回）；投影失败不影响建单', async () => {
  const ledger = memoryLedger();
  const working = tools(() => ledger, {
    getTeamBridge: () => ({ syncProjection: async () => ({ taskId: 'task-5', task: { id: 'task-5' } }) }),
  });
  const projected = await working.create.execute({ title: 'T', acceptance: ['a'], scope: ['b'] }, EXEC);
  // 1.74.0：建单**不等投影**（官方 team 服务在大会话上要几十秒到几分钟），
  // 所以这里先断言"立刻返回了"，再等一拍看后台把 board_task_id 写回来。
  assert.equal(projected.task.sources.board_task_id, null);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const after = ledger.getTask(projected.task.id, 's-1', { allowMissing: true });
  // 账本内部字段是驼峰 `boardTaskId`（`taskViews` 才转成 snake_case 给模型看）。
  assert.equal(after?.sources?.boardTaskId, 'task-5', '后台投影应回写 boardTaskId');

  const broken = tools(() => ledger, {
    getTeamBridge: () => ({ syncProjection: async () => { throw new Error('板坏了'); } }),
  });
  const safe = await broken.create.execute({ title: 'U', acceptance: ['a'], scope: ['b'] }, EXEC);
  assert.equal(safe.task.sources.board_task_id, null);
});

test('update：六态回报映射 + 证据 + 下一步 + 验收结果（一次调用）', async () => {
  const ledger = memoryLedger();
  const task = seed(ledger);
  const set = tools(() => ledger);
  const progress = await set.update.execute({ ticket: task.id, status: 'progress', summary: '在写' }, EXEC);
  assert.equal(progress.task.state, 'working');
  assertLossless(progress);

  const ready = await set.update.execute({
    ticket: task.id,
    status: 'ready',
    summary: '做完了',
    evidence: [{ kind: 'test', ref: 'node --test test/auth.test.mjs', summary: '全绿' }],
    next_action: '等用户验收',
    acceptance_results: [{ id: 'ac-1', state: 'pass' }],
  }, EXEC);
  assert.equal(ready.task.state, 'waiting_person');
  assert.equal(ready.task.assignment.report, 'ready');
  assert.equal(ready.task.evidence.length, 1);
  assert.equal(ready.task.next_action, '等用户验收');
  assert.equal(ready.task.acceptance[0].state, 'pass');
  assert.ok(Array.isArray(ready.attention));
});

test('update：done 时若验收未全过，返回 acceptance_pending（门禁拒绝前的可见信息）', async () => {
  const ledger = memoryLedger();
  const task = seed(ledger);
  const set = tools(() => ledger);
  // 1.75.0：done 现在要求磁盘产物证据（kind=file/commit），先补一条再验证验收检查。
  const result = await set.update.execute({
    ticket: task.id,
    status: 'done',
    reason: '验收通过',
    evidence: [{ kind: 'file', ref: 'docs/demo/结论.md:1-20' }],
  }, EXEC);
  assert.equal(result.task.state, 'done');
  assert.deepEqual(result.acceptance_pending, ['ac-1']);
});

test('update：终态任务返回原视图 + note（不抛错、不改数据）', async () => {
  const ledger = memoryLedger();
  const task = seed(ledger);
  ledger.setState(task.id, 's-1', 'done', { reason: 'ok' });
  const set = tools(() => ledger);
  const result = await set.update.execute({ ticket: task.id, status: 'progress', summary: '想复活' }, EXEC);
  assert.equal(result.task.state, 'done');
  assert.match(result.note, /已结束/u);
  assert.equal(ledger.getTask(task.id, 's-1').state, 'done');
});

test('update：确认继续 legacy 任务（confirmed_by_user）', async () => {
  const ledger = memoryLedger();
  const task = seed(ledger);
  const record = ledger.state.tasks[0];
  record.legacy = true;
  record.requires_human_confirm = true;
  const set = tools(() => ledger);
  const result = await set.update.execute({ ticket: task.id, confirmed_by_user: true }, EXEC);
  assert.equal(result.task.requires_human_confirm, false);
  assert.ok(result.task.history.some((entry) => entry.summary.includes('确认继续')));
});

test('update：改描述字段；未知任务与未知状态抛可执行错误', async () => {
  const ledger = memoryLedger();
  const first = seed(ledger);
  const set = tools(() => ledger);
  const updated = await set.update.execute({
    ticket: first.id,
    title: '新标题',
    objective: '新背景',
    acceptance: ['能登录', '失败有提示'],
    scope: ['lib/auth.js', 'test/'],
  }, EXEC);
  assert.equal(updated.task.title, '新标题');
  assert.equal(updated.task.objective, '新背景');
  assert.deepEqual(updated.task.write_scopes, ['lib/auth.js', 'test/']);
  assert.deepEqual(updated.task.acceptance.map((item) => item.text), ['能登录', '失败有提示']);

  await assert.rejects(async () => set.update.execute({ ticket: 't-404' }, EXEC), /找不到任务/u);
  await assert.rejects(async () => set.update.execute({ ticket: first.id, status: 'nonsense' }, EXEC), /未知状态/u);
  await assert.rejects(async () => set.update.execute({ ticket: '' }, EXEC), /缺少 ticket 参数/u);
});

test('list：默认只含未结束 / include_ended 含全部；summary 字段齐全', async () => {
  const ledger = memoryLedger();
  const open = seed(ledger);
  const closed = seed(ledger, { title: '已完成', objective: '已完成', acceptance: ['a'], scope: ['b'] });
  ledger.setState(closed.id, 's-1', 'done');
  ledger.recordMandate({ sessionId: 's-1', planHash: 'h', planSummary: 'P' });
  const set = tools(() => ledger);

  const openResult = await set.list.execute({}, EXEC);
  assertLossless(openResult);
  for (const key of [
    'session_id', 'open', 'counts', 'mandate', 'tasks', 'attention', 'migration',
    'write_protected', 'state_file', 'loaded', 'warnings',
  ]) {
    assert.ok(Object.hasOwn(openResult, key), `list 返回缺少 ${key}`);
  }
  assert.equal(openResult.open, 1);
  assert.deepEqual(openResult.tasks.map((task) => task.id), [open.id]);
  assert.equal(openResult.mandate.plan_hash, 'h');

  const allResult = await set.list.execute({ include_ended: true }, EXEC);
  assert.deepEqual(allResult.tasks.map((task) => task.id).sort(), [open.id, closed.id].sort());
  assert.equal(allResult.open, 1);
});

test('工具返回的每个字段都能 JSON 往返（JSON-lossless）', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const created = await set.create.execute({ title: 'T', acceptance: ['a'], scope: ['b'] }, EXEC);
  const updated = await set.update.execute({ ticket: created.task.id, status: 'blocked', summary: '缺权限', question: '给不给？' }, EXEC);
  const listed = await set.list.execute({ include_ended: true }, EXEC);
  for (const value of [created, updated, listed]) {
    assertLossless(value);
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value);
  }
});

// ------------------------------------------------ 9.1.0：supersedes（显式换人） ---

test('9.1.0：supersedes 会把旧任务标 cancelled 并返回被接管的 id', async () => {
  const ledger = memoryLedger();
  const old = seed(ledger, { title: 'P3 解码（第一棒）', scope: ['应用/runs/x/p3_decode/'] });
  const { create } = tools(() => ledger);
  const value = await create.execute({
    title: 'P3 解码（第二棒）',
    acceptance: ['段区域与数字都正确'],
    scope: ['应用/runs/x/p3_decode/'],
    supersedes: old.id,
  }, EXEC);

  assert.equal(value.task.id !== old.id, true, '应当新建了一张任务');
  assert.equal(value.superseded.id, old.id);
  assert.equal(value.superseded.previousState, 'queued');
  assert.ok(value.superseded_note.includes(old.id), value.superseded_note);
  // 旧任务确实被取消（终态），不会再有两个人并行写同一批文件。
  assert.equal(ledger.getTask(old.id, 's-1').state, 'cancelled');
  assert.equal(ledger.getTask(old.id, 's-1').endReason, 'superseded');
});

test('9.1.0：supersedes 指向不存在的任务 → 报可执行错误（不静默新建）', async () => {
  const ledger = memoryLedger();
  const { create } = tools(() => ledger);
  await assert.rejects(
    create.execute({ title: 'X', acceptance: ['y'], scope: ['lib/'], supersedes: 't-999' }, EXEC),
    /接管失败：找不到任务/,
  );
});
