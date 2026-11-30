/**
 * 工单工具（`lib/ticket-tools.js`）的测试。
 *
 * 工具是模型与账本之间的唯一合法入口：参数契约、会话归属、报错文案（模型会原样看到）
 * 都要钉住。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { CommanderLedger } from '../lib/ledger-service.js';
import { buildTicketTools } from '../lib/ticket-tools.js';
import { emptyLedger } from '../lib/ledger.js';

/** 一个指挥者 exec 上下文。 */
const EXEC = { agent: { session: { id: 's-1', header: {} } } };

/** 一个 teammate exec 上下文。 */
const CHILD_EXEC = { agent: { session: { id: 's-2', header: { parentSession: 's-1' } } } };

/** 内存账本。 */
function memoryLedger() {
  let state = emptyLedger();
  const ledger = new CommanderLedger({
    file: 'memory.json',
    load: () => ({ state }),
    save: (_file, next) => {
      state = JSON.parse(JSON.stringify(next));
    },
  });
  ledger.load();
  return ledger;
}

/** 建工具集（`getOptions` 可选：3.4.0 起工单工具按 `teamTaskProjection` 决定是否投影）。 */
function tools(getLedger, getTeamBridge, getOptions) {
  const list = buildTicketTools({ getLedger, getTeamBridge, getOptions });
  return {
    create: list.find((tool) => tool.name === 'commander_ticket_create'),
    update: list.find((tool) => tool.name === 'commander_ticket_update'),
    list: list.find((tool) => tool.name === 'commander_tickets'),
    all: list,
  };
}

test('三个工具的名字、schema 与输出契约', () => {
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
  assert.deepEqual(set.create.parameters.required, ['title']);
  assert.deepEqual(set.update.parameters.required, ['ticket']);
  assert.equal(set.list.parameters.required, undefined);
});

test('没有账本服务：三个工具都抛可执行错误（不假装成功）', async () => {
  const set = tools(() => undefined);
  await assert.rejects(async () => set.create.execute({ title: 'x' }, EXEC), /工单账本服务不可用/u);
  await assert.rejects(async () => set.update.execute({ ticket: 't-1' }, EXEC), /工单账本服务不可用/u);
  await assert.rejects(async () => set.list.execute({}, EXEC), /工单账本服务不可用/u);
});

test('子代理不能使用工单工具', async () => {
  const set = tools(() => memoryLedger());
  await assert.rejects(async () => set.create.execute({ title: 'x' }, CHILD_EXEC), /只有指挥者本人/u);
  await assert.rejects(async () => set.list.execute({}, CHILD_EXEC), /只有指挥者本人/u);
});

test('create：无授权时 mandate_pending；有授权时继承 mandate', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);

  const pending = await set.create.execute({ title: '实现登录' }, EXEC);
  assert.equal(pending.ticket.id, 't-1');
  assert.equal(pending.mandate_pending, true);
  assert.match(pending.note, /ask_user_question/u);

  ledger.recordMandate({ sessionId: 's-1', planHash: 'h', planSummary: '计划' });
  const inherited = await set.create.execute({
    title: '实现登录页',
    intent: '让用户能登录',
    acceptance: ['能登录', '错误有提示'],
    scope: ['src/login/**'],
  }, EXEC);
  assert.equal(inherited.ticket.id, 't-2');
  assert.equal(inherited.mandate_pending, false);
  assert.equal(inherited.ticket.mandate_id, 'm-1');
});

test('create：空标题/超长标题给可执行错误', async () => {
  const set = tools(() => memoryLedger());
  await assert.rejects(async () => set.create.execute({ title: '   ' }, EXEC), /标题不能为空/u);
  await assert.rejects(async () => set.create.execute({ title: 'x'.repeat(201) }, EXEC), /标题过长/u);
});

test('update：六态记录、终态结算、未知状态拒绝', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const created = await set.create.execute({ title: '实现' }, EXEC);

  const blocked = await set.update.execute({ ticket: created.ticket.id, status: 'blocked', summary: '缺权限', question: '要不要改配置？' }, EXEC);
  assert.equal(blocked.ticket.status, 'blocked');
  assert.equal(blocked.ticket.last_report.question, '要不要改配置？');
  assert.ok(blocked.attention.some((item) => item.code === 'answer'));

  const done = await set.update.execute({ ticket: created.ticket.id, status: 'done', reason: '验收通过' }, EXEC);
  assert.equal(done.ticket.status, 'done');
  await assert.rejects(async () => set.update.execute({ ticket: created.ticket.id, status: 'exploded' }, EXEC), /未知状态/u);
});

test('update：改标题/验收；不属于本会话的工单被拒绝', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const created = await set.create.execute({ title: '旧' }, EXEC);
  const updated = await set.update.execute({ ticket: created.ticket.id, title: '新', acceptance: ['判据'] }, EXEC);
  assert.equal(updated.ticket.title, '新');

  const other = { agent: { session: { id: 's-9', header: {} } } };
  await assert.rejects(async () => set.update.execute({ ticket: created.ticket.id, status: 'progress' }, other), /不属于当前会话/u);
});

test('list：默认只列未结束；include_ended 看历史；含授权与 attention', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  ledger.recordMandate({ sessionId: 's-1', planHash: 'h', planSummary: '计划摘要' });
  const first = await set.create.execute({ title: 'A' }, EXEC);
  await set.create.execute({ title: 'B' }, EXEC);
  await set.update.execute({ ticket: first.ticket.id, status: 'done' }, EXEC);

  const open = await set.list.execute({}, EXEC);
  assert.equal(open.mandate.id, 'm-1');
  assert.deepEqual(open.tickets.map((ticket) => ticket.id), ['t-2']);
  assert.equal(open.state_file, 'memory.json');

  const all = await set.list.execute({ include_ended: true }, EXEC);
  assert.deepEqual(all.tickets.map((ticket) => ticket.id).sort(), ['t-1', 't-2']);
  assert.equal(all.tickets.find((ticket) => ticket.id === 't-1').status, 'done');
});

// ------------------------------------------------- 共享任务板投影（1.2.0 B） ---

/** 投影器替身（默认全部成功）。 */
function fakeBridge({ taskId = 'task-1', createResult = undefined, syncResult = undefined, throwCreate = false, throwSync = false } = {}) {
  const calls = [];
  return {
    calls,
    async createProjection(_agent, ticket) {
      calls.push({ action: 'create', ticketId: ticket.id });
      if (throwCreate) throw new Error('boom');
      return createResult === undefined ? { taskId, task: { id: taskId } } : createResult;
    },
    async syncProjection(_agent, ticket) {
      calls.push({ action: 'sync', ticketId: ticket.id, mapped: ticket.teamTaskId });
      if (throwSync) throw new Error('boom');
      return syncResult === undefined ? { taskId, task: { id: taskId } } : syncResult;
    },
  };
}

test('create：有投影器时建任务并写回 team_task_id', async () => {
  const ledger = memoryLedger();
  const bridge = fakeBridge({ taskId: 'task-7' });
  const set = tools(() => ledger, () => bridge);

  const created = await set.create.execute({ title: '实现登录' }, EXEC);
  assert.equal(created.ticket.team_task_id, 'task-7');
  assert.deepEqual(bridge.calls, [{ action: 'create', ticketId: 't-1' }]);
  // 账本里也持久化了映射
  assert.equal(ledger.getTicket('t-1', 's-1').teamTaskId, 'task-7');
});

test('3.4.0：teamTaskProjection:false 时工单工具真的不投影（配置与行为一致）', async () => {
  // 此前只有 `syncTicketMirror` 尊重 `teamTaskProjection`，工单工具自己仍会投影 ——
  // 用户关掉投影后板上却出现任务，而且 requireTeamTask 的自动降级也就失去意义。
  const ledger = memoryLedger();
  const bridge = fakeBridge({ taskId: 'task-1' });
  const set = tools(() => ledger, () => bridge, () => ({ teamTaskProjection: false }));
  const created = await set.create.execute({ title: '实现登录' }, EXEC);
  assert.equal(created.ticket.team_task_id, null, '关掉投影后不应写回 team_task_id');
  assert.deepEqual(bridge.calls, [], '关掉投影后不应调用 createProjection');

  // 默认（true / 未配置）→ 仍投影一次。
  for (const options of [{ teamTaskProjection: true }, {}]) {
    const ledger2 = memoryLedger();
    const bridge2 = fakeBridge({ taskId: 'task-1' });
    const set2 = tools(() => ledger2, () => bridge2, () => options);
    await set2.create.execute({ title: '实现登录' }, EXEC);
    assert.deepEqual(bridge2.calls, [{ action: 'create', ticketId: 't-1' }], `options=${JSON.stringify(options)}`);
  }

  // update 的投影同步同样受开关控制。
  const updateLedger = memoryLedger();
  const updateBridge = fakeBridge({ taskId: 'task-2' });
  const updateSet = tools(() => updateLedger, () => updateBridge, () => ({ teamTaskProjection: false }));
  const created2 = await updateSet.create.execute({ title: '实现' }, EXEC);
  await updateSet.update.execute({ ticket: created2.ticket.id, status: 'progress' }, EXEC);
  assert.deepEqual(updateBridge.calls, [], '关掉投影后 update 也不应同步');
});

test('create：投影失败/抛错不影响建单（team_task_id 为 null）', async () => {
  for (const bridge of [fakeBridge({ createResult: null }), fakeBridge({ throwCreate: true })]) {
    const ledger = memoryLedger();
    const set = tools(() => ledger, () => bridge);
    const created = await set.create.execute({ title: '实现' }, EXEC);
    assert.equal(created.ticket.team_task_id, null);
    assert.equal(ledger.getTicket(created.ticket.id, 's-1').status, 'open');
  }
});

test('update：有投影器时同步，并在缺映射时补写 team_task_id', async () => {
  const ledger = memoryLedger();
  const bridge = fakeBridge({ taskId: 'task-5' });
  const set = tools(() => ledger, () => bridge);
  const created = await set.create.execute({ title: '实现' }, EXEC);
  // 先把映射清掉，模拟"建单时投影失败、后来才补上"
  ledger.attachTeamTask(created.ticket.id, 's-1', 'task-1');
  ledger.replace({ ...ledger.getTicket(created.ticket.id, 's-1'), teamTaskId: null });

  const updated = await set.update.execute({ ticket: created.ticket.id, status: 'progress' }, EXEC);
  assert.equal(updated.ticket.status, 'working');
  assert.equal(updated.ticket.team_task_id, 'task-5');
  assert.ok(bridge.calls.some((call) => call.action === 'sync' && call.ticketId === created.ticket.id));
});

test('update：投影抛错不影响工单更新', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger, () => fakeBridge({ throwSync: true }));
  const created = await set.create.execute({ title: '实现' }, EXEC);
  const done = await set.update.execute({ ticket: created.ticket.id, status: 'done' }, EXEC);
  assert.equal(done.ticket.status, 'done');
});

test('没有投影器：行为与 1.1.x 一致（team_task_id 恒为 null）', async () => {
  const set = tools(() => memoryLedger());
  const created = await set.create.execute({ title: '实现' }, EXEC);
  assert.equal(created.ticket.team_task_id, null);
});

// ---------------------------------------------- 同文件冲突预警（8.4.0） ---

/** 返回里是否带同文件冲突预警字段（"有才加"——不是 null/undefined 占位）。 */
function hasConflictFields(result) {
  return Object.hasOwn(result, 'scope_conflicts') || Object.hasOwn(result, 'scope_conflict_warning');
}

/**
 * 账本替身：除 `listTickets` 外全部委托给真实账本，`listTickets` 直接抛错。
 *
 * 用来验证"读账本失败时预警静默降级"——注意 `attention()` 走的是真实账本自己的
 * `listTickets`（它绑在 inner 上），所以这个替身只打断**预警**那条读取路径。
 */
function ledgerWithBrokenList(inner) {
  return new Proxy(inner, {
    get(target, prop) {
      if (prop === 'listTickets') return () => { throw new Error('boom'); };
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

test('8.4.0：create 与同会话未结算工单同文件 → 返回 scope_conflicts 与可执行预警', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const first = await set.create.execute({ title: '改 x', scope: ['src/x.mjs'] }, EXEC);
  assert.equal(hasConflictFields(first), false, '第一单没有冲突对象，不该输出预警');

  const second = await set.create.execute({ title: '也改 x', scope: ['src/x.mjs'] }, EXEC);
  assert.ok(Array.isArray(second.scope_conflicts), JSON.stringify(second));
  assert.equal(second.scope_conflicts.length, 1);
  const pair = second.scope_conflicts[0];
  assert.equal(pair.ticket, first.ticket.id);
  assert.deepEqual(pair.paths, ['src/x.mjs']);
  assert.equal(typeof pair.in_flight, 'boolean', 'in_flight 必须是布尔（不是 undefined）');
  assert.equal(pair.in_flight, false, '新建单还没派发，双方都不在飞');

  const warning = second.scope_conflict_warning;
  for (const phrase of ['唯一写者', '真串行', '暂停一方的写入步骤', first.ticket.id, 'src/x.mjs']) {
    assert.ok(warning.includes(phrase), `预警缺「${phrase}」：${warning}`);
  }
  // 工具返回会过 dsh-tools 的 snapshotJsonValue：必须 JSON-lossless（不能有 undefined）。
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(second)));
  const blocks = set.create.output.render({}, second);
  assert.doesNotThrow(() => JSON.parse(blocks[0].text));
});

test('8.4.0：冲突对象已结束（done）→ 不输出预警', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const old = await set.create.execute({ title: '旧单', scope: ['docs/a.md'] }, EXEC);
  await set.update.execute({ ticket: old.ticket.id, status: 'done', reason: '完成' }, EXEC);
  const fresh = await set.create.execute({ title: '新单', scope: ['docs/a.md'] }, EXEC);
  assert.equal(hasConflictFields(fresh), false, '已结束的工单不再写文件，不该预警');
});

test('8.4.0：update 把 scope 改成与未结算单重叠 → 预警；改回不重叠 → 字段消失', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const a = await set.create.execute({ title: 'A', scope: ['src/y.mjs'] }, EXEC);
  const b = await set.create.execute({ title: 'B', scope: ['docs/'] }, EXEC);
  // 两单都进入在飞（working）：b 在同一次 update 里改 scope + 报 progress。
  await set.update.execute({ ticket: a.ticket.id, status: 'progress' }, EXEC);
  const updated = await set.update.execute({ ticket: b.ticket.id, status: 'progress', scope: ['src/y.mjs'] }, EXEC);
  assert.ok(Array.isArray(updated.scope_conflicts), JSON.stringify(updated));
  assert.equal(updated.scope_conflicts.length, 1);
  assert.equal(updated.scope_conflicts[0].ticket, a.ticket.id);
  assert.deepEqual(updated.scope_conflicts[0].paths, ['src/y.mjs']);
  assert.equal(updated.scope_conflicts[0].in_flight, true, '双方都在跑 → in_flight 为 true');

  const cleared = await set.update.execute({ ticket: b.ticket.id, scope: ['docs/'] }, EXEC);
  assert.equal(hasConflictFields(cleared), false, '改回不重叠后字段应消失（不是 null）');
});

test('8.4.0：update 结算 done 时不输出预警（已结束不再写文件）', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledger);
  const a = await set.create.execute({ title: 'A', scope: ['src/z.mjs'] }, EXEC);
  const b = await set.create.execute({ title: 'B', scope: ['src/z.mjs'] }, EXEC);
  await set.update.execute({ ticket: a.ticket.id, status: 'progress' }, EXEC);
  const done = await set.update.execute({ ticket: b.ticket.id, status: 'done', reason: '完成' }, EXEC);
  assert.equal(done.ticket.status, 'done');
  assert.equal(hasConflictFields(done), false);
});

test('8.4.0：账本读取异常时 create/update 仍成功，只是不输出预警（静默降级）', async () => {
  const ledger = memoryLedger();
  const set = tools(() => ledgerWithBrokenList(ledger));
  const first = await set.create.execute({ title: 'A', scope: ['src/q.mjs'] }, EXEC);
  assert.equal(first.ticket.id, 't-1', '读冲突失败不能影响建单');
  assert.equal(hasConflictFields(first), false);

  const updated = await set.update.execute({ ticket: 't-1', status: 'progress' }, EXEC);
  assert.equal(updated.ticket.status, 'working', '读冲突失败不能影响更新');
  assert.equal(hasConflictFields(updated), false);
});
