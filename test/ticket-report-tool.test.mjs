/**
 * `commander_ticket_report`（1.97.0 执行者窄回报通道）的接线级测试。
 *
 * 覆盖设计文档 `docs/ticket-report-channel.md` §2 / §4（B 部分）：
 * 1. schema 白名单与六态枚举（`done` / `cancelled` 不可传、不得多传字段）；
 * 2. 角色闸门（执行者可用；指挥官被拒且文案指向 `commander_ticket_update`）；
 * 3. 根会话解析（fail-closed：读不到就**不写账**）；
 * 4. 账本归属（`recordReport` 拿到的是**根会话** id；别人的任务报错）；
 * 5. owner 归属（首次绑定、重复不换绑、他人 owner 拒绝）；
 * 6. 终态任务（返回原视图 + note，不抛错也不写账）；
 * 7. 任务板投影（缺失 / 同步抛错 / 异步拒绝都不影响回报）；
 * 8. 返回结构与 `OUTPUT_SCHEMA` / `renderJson` 契约（JSON 无损、含 lastReportAt）。
 *
 * 账本用真实的 `CommanderLedger`（内存 load/save，不碰磁盘），只对投影器打桩；
 * 这样 `recordReport` / `setOwner` / 终态判定走的是**生产代码路径**，不是假实现。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { emptyLedger } from '../lib/ledger.js';
import { CommanderLedger } from '../lib/ledger-service.js';
import {
  buildTicketTools,
  ticketReportTool,
  ticketUpdateTool,
} from '../lib/ticket-tools.js';

const ROOT = 'session-root';
const CHILD = 'session-child';
const NOW = 1_700_000_000_000;

/** 记录写层调用参数的账本子类（用于断言「写的是根会话」这类契约）。 */
class RecordingLedger extends CommanderLedger {
  constructor(options) {
    super(options);
    this.reportCalls = [];
    this.ownerCalls = [];
  }

  recordReport(taskId, sessionId, report) {
    this.reportCalls.push({ taskId, sessionId, report: { ...report } });
    return super.recordReport(taskId, sessionId, report);
  }

  setOwner(taskId, sessionId, owner) {
    this.ownerCalls.push({ taskId, sessionId, owner: { ...owner } });
    return super.setOwner(taskId, sessionId, owner);
  }
}

/** 内存账本（真实服务 + 固定时钟，测试不落盘）。 */
function memoryLedger() {
  let state = emptyLedger();
  const ledger = new RecordingLedger({
    file: 'memory.json',
    now: () => NOW,
    load: () => ({ state }),
    save: (_file, next) => {
      state = JSON.parse(JSON.stringify(next));
    },
  });
  ledger.load();
  return ledger;
}

/** 建一张属于指挥者根会话的任务。 */
function makeTask(ledger, title = '实现 X') {
  return ledger.createTask({
    sessionId: ROOT,
    title,
    acceptance: ['接口可用'],
    scope: ['src/x.js'],
  });
}

/** 执行者 agent（有 parentSession → isDelegatedAgent 为 true）。 */
function childAgent(sessionId = CHILD) {
  return { session: { id: sessionId, header: { parentSession: ROOT } } };
}

/** 指挥者 agent（header 里没有任何子级证据 → isDelegatedAgent 为 false）。 */
const ROOT_AGENT = { session: { id: ROOT, header: {} } };

/** 构造回报工具（默认根会话解析为 ROOT、投影器缺失）。 */
function makeTool({ ledger, getRootSessionId, getTeamBridge, getOptions } = {}) {
  return ticketReportTool({
    getLedger: () => ledger,
    getOptions: getOptions ?? (() => ({})),
    getTeamBridge: getTeamBridge ?? (() => undefined),
    getRootSessionId: getRootSessionId ?? (() => ROOT),
  });
}

/** 让投影的后台 Promise 跑完（projectTask 是 `void ...then()`）。 */
function flushAsync() {
  return new Promise((resolve) => setImmediate(resolve));
}

// ------------------------------------------------------------ schema ---

test('1.97.0 schema：字段白名单 + 六态枚举 + additionalProperties:false（终态不可传）', () => {
  const tool = makeTool({ ledger: memoryLedger() });
  assert.equal(tool.name, 'commander_ticket_report');

  const params = tool.parameters;
  assert.equal(params.type, 'object');
  assert.equal(params.additionalProperties, false, 'additionalProperties:false 才能让运行时拒绝多传字段');
  assert.deepEqual(
    Object.keys(params.properties).sort(),
    ['next_action', 'question', 'status', 'summary', 'ticket'],
  );
  assert.deepEqual(
    params.properties.status.enum,
    ['progress', 'waiting', 'ready', 'blocked', 'failed'],
    '枚举必须是非终态五种（dropped 会让任务变 cancelled，执行者不能自取消）',
  );
  assert.ok(!params.properties.status.enum.includes('done'), 'done 不能经回报通道传');
  assert.ok(!params.properties.status.enum.includes('cancelled'), 'cancelled 不能经回报通道传');
  assert.ok(!params.properties.status.enum.includes('dropped'), 'dropped 不能经回报通道传（终态化）');
  assert.deepEqual(params.required, ['ticket', 'status']);

  // 结算 / 验收 / owner / 描述字段必须完全不在 schema 里（运行时按 additionalProperties 拒绝）。
  for (const forbidden of [
    'done', 'cancelled', 'evidence', 'acceptance_results', 'owner', 'title',
    'objective', 'acceptance', 'scope', 'confirmed_by_user', 'reason',
  ]) {
    assert.ok(!Object.hasOwn(params.properties, forbidden), `${forbidden} 不得出现在回报 schema 里`);
  }

  // 输出复用现有 OUTPUT_SCHEMA + renderJson。
  assert.equal(tool.output.schema.type, 'object');
  assert.equal(tool.output.schema.additionalProperties, true);
  assert.deepEqual(
    tool.output.render({}, { task: { id: 't-1' }, note: 'ok' }),
    [{ type: 'text', text: '{"task":{"id":"t-1"},"note":"ok"}' }],
  );

  // 回报工具不得混进指挥者的工具数组：指挥者注册没有 when 门控，塞进去会直接可见。
  const commanderTools = buildTicketTools({ getLedger: () => memoryLedger() });
  assert.ok(
    !commanderTools.some((entry) => entry.name === 'commander_ticket_report'),
    'commander_ticket_report 必须由 agent.js 带 when 单独注册',
  );
});

// ------------------------------------------------------------ 角色闸门 ---

test('1.97.0 角色：指挥官调用被拒，文案指向 commander_ticket_update，且不写账', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  const tool = makeTool({ ledger });

  await assert.rejects(
    tool.execute({ ticket: task.id, status: 'progress' }, { agent: ROOT_AGENT }),
    /commander_ticket_update/u,
  );
  assert.equal(ledger.reportCalls.length, 0, '被拒的调用不得写账');
  assert.equal(ledger.getTask(task.id, ROOT).assignment.lastReportAt, null);
});

test('1.97.0 文案：执行者调 commander_ticket_update 被拒且指向 commander_ticket_report', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  const update = ticketUpdateTool({ getLedger: () => ledger });
  await assert.rejects(
    update.execute({ ticket: task.id, status: 'progress' }, { agent: childAgent() }),
    /commander_ticket_report/u,
  );
});

// ------------------------------------------------------------ 根会话解析 ---

test('1.97.0 根会话：解析为空 / 抛错 / 未注入 → 报错且不写账（fail-closed）', async () => {
  const variants = [
    ['返回空串', () => ''],
    ['返回 undefined', () => undefined],
    ['返回空白', () => '   '],
    ['抛错', () => {
      throw new Error('parent chain broken');
    }],
    ['未注入', 'missing'],
  ];
  for (const [label, getRootSessionId] of variants) {
    const ledger = memoryLedger();
    const task = makeTask(ledger);
    const tool = getRootSessionId === 'missing'
      ? ticketReportTool({ getLedger: () => ledger, getOptions: () => ({}), getTeamBridge: () => undefined })
      : makeTool({ ledger, getRootSessionId });

    await assert.rejects(
      tool.execute({ ticket: task.id, status: 'progress' }, { agent: childAgent() }),
      /无法定位所属指挥者会话/u,
      label,
    );
    assert.equal(ledger.reportCalls.length, 0, `${label}：不得写账`);
    assert.equal(ledger.getTask(task.id, ROOT).assignment.lastReportAt, null, `${label}：lastReportAt 不得被写`);
  }
});

// ------------------------------------------------------------ 正常回报 ---

test('1.97.0 正常回报：recordReport 的 sessionId 是根会话（不是调用者子会话），返回含 lastReportAt', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  const tool = makeTool({ ledger });

  const value = await tool.execute(
    {
      ticket: task.id,
      status: 'progress',
      summary: '已完成：框架\n进行中：接线\n下一步：跑测试',
      next_action: '跑 targeted 测试',
    },
    { agent: childAgent() },
  );

  assert.equal(ledger.reportCalls.length, 1);
  const call = ledger.reportCalls[0];
  assert.equal(call.taskId, task.id);
  assert.equal(call.sessionId, ROOT, '写账必须用根会话 id：子会话 id 查不到这张任务');
  assert.notEqual(call.sessionId, CHILD);
  assert.equal(call.report.status, 'progress');
  assert.ok(call.report.summary.startsWith('已完成'), call.report.summary);
  assert.equal(call.report.question, '');

  const record = ledger.getTask(task.id, ROOT);
  assert.equal(record.state, 'working');
  assert.equal(record.assignment.report, 'progress');
  assert.equal(record.assignment.lastReportAt, NOW);
  assert.equal(record.nextAction, '跑 targeted 测试');

  assert.equal(value.task.id, task.id);
  assert.equal(value.task.state, 'working');
  assert.equal(value.task.title, '实现 X');
  assert.equal(value.task.owner.session_id, CHILD, '未绑定的任务应在首次回报时绑到调用者');
  assert.equal(value.task.assignment.report, 'progress');
  assert.equal(value.task.assignment.lastReportAt, NOW);
  assert.equal(value.task.nextAction, '跑 targeted 测试');
  assert.deepEqual(value.attention, [], 'progress 不产生待人工项');
  assert.match(value.note, /STATUS/u);
  assert.ok(value.note.length > 0);

  // 输出经 OUTPUT_SCHEMA + renderJson：JSON 无损（不得有 undefined 漏出去）。
  const text = tool.output.render({}, value)[0].text;
  assert.deepEqual(JSON.parse(text), value);
});

// ------------------------------------------------------------ 账本归属 ---

test('1.97.0 账本归属：任务不属于该会话 / 任务不存在时报错，且不写账', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger);

  const otherRoot = makeTool({ ledger, getRootSessionId: () => 'session-other-root' });
  await assert.rejects(
    otherRoot.execute({ ticket: task.id, status: 'progress' }, { agent: childAgent() }),
    /不属于当前会话/u,
  );

  const tool = makeTool({ ledger });
  await assert.rejects(
    tool.execute({ ticket: 't-999', status: 'progress' }, { agent: childAgent() }),
    /找不到任务/u,
  );
  assert.equal(ledger.reportCalls.length, 0);
  assert.equal(ledger.getTask(task.id, ROOT).assignment.lastReportAt, null);
});

test('1.97.0 参数：空 ticket / 空 status 给出可执行报错', async () => {
  const ledger = memoryLedger();
  const tool = makeTool({ ledger });
  await assert.rejects(
    tool.execute({ ticket: '   ', status: 'progress' }, { agent: childAgent() }),
    /缺少 ticket/u,
  );
  await assert.rejects(
    tool.execute({ ticket: 't-1', status: '' }, { agent: childAgent() }),
    /只接受：progress \/ waiting \/ ready \/ blocked \/ failed/u,
  );
  assert.equal(ledger.reportCalls.length, 0);
});

test('1.97.0 账本缺失：给出可执行错误而不是静默成功', async () => {
  const tool = ticketReportTool({
    getLedger: () => undefined,
    getOptions: () => ({}),
    getRootSessionId: () => ROOT,
  });
  await assert.rejects(
    tool.execute({ ticket: 't-1', status: 'progress' }, { agent: childAgent() }),
    /任务登记册不可用/u,
  );
});

// ------------------------------------------------------------ 终态 ---

test('1.97.0 终态任务：返回原视图 + note，不抛错也不写账', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  ledger.setState(task.id, ROOT, 'done', { reason: '验收通过', summary: 'ok' });
  const tool = makeTool({ ledger });

  const value = await tool.execute({ ticket: task.id, status: 'progress' }, { agent: childAgent() });
  assert.equal(value.task.id, task.id);
  assert.equal(value.task.state, 'done');
  assert.match(value.note, /已结束/u);
  assert.match(value.note, /未记录/u);
  assert.equal(ledger.reportCalls.length, 0, '终态任务不得写回报');
  assert.equal(ledger.getTask(task.id, ROOT).assignment.lastReportAt, null);
});

// ------------------------------------------------------------ owner ---

test('1.97.0 owner：未绑定 → 首次绑定（名字保留）；重复回报不换绑；他人 owner 拒绝', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  // 先有名字、没有 sessionId（模拟登记册里已有的 owner 名）。
  ledger.setOwner(task.id, ROOT, { sessionId: null, name: 'impl-lead', alive: null });
  ledger.ownerCalls.length = 0;
  const tool = makeTool({ ledger });
  // 1.97.1：未绑定 + 具体 owner 名时，调用者名字必须对得上（防抢绑）。
  const leadAgent = () => ({ name: 'impl-lead', session: { id: CHILD, header: { parentSession: ROOT } } });

  const first = await tool.execute({ ticket: task.id, status: 'progress' }, { agent: leadAgent() });
  assert.equal(ledger.ownerCalls.length, 1, '未绑定时应首次绑定');
  assert.equal(ledger.ownerCalls[0].sessionId, ROOT, 'setOwner 也走根会话');
  assert.equal(ledger.ownerCalls[0].owner.sessionId, CHILD, '绑到调用者子会话');
  const bound = ledger.getTask(task.id, ROOT).owner;
  assert.equal(bound.sessionId, CHILD);
  assert.equal(bound.name, 'impl-lead', '名字必须保持登记册原值');
  assert.equal(first.task.owner.session_id, CHILD);

  // 同一执行者再报一次：允许，且不再调 setOwner（只绑一次）。
  await tool.execute({ ticket: task.id, status: 'progress' }, { agent: leadAgent() });
  assert.equal(ledger.ownerCalls.length, 1, '重复回报不得改绑');
  assert.equal(ledger.reportCalls.length, 2);

  // 另一个执行者会话来报同一个任务：拒绝，owner 不变。
  await assert.rejects(
    tool.execute({ ticket: task.id, status: 'progress' }, {
      agent: { name: 'other-lead', session: { id: 'session-stranger', header: { parentSession: ROOT } } },
    }),
    /impl-lead/u,
  );
  assert.equal(ledger.getTask(task.id, ROOT).owner.sessionId, CHILD, 'owner 不得被换');
  assert.equal(ledger.reportCalls.length, 2, '被拒的回报不得写账');
});

test('1.97.0 owner：sessionId 已绑但名字是泛名（lead）→ 回报时按调用者真名修正', async () => {
  // 现场（1.97.0 E2E）：bindOwnerSession 先把 owner.name 记成 `lead`、sessionId 是正确的；
  // 只认 sessionId 会让看板/监督器一直显示错误的 owner 名。
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  ledger.setOwner(task.id, ROOT, { sessionId: CHILD, name: 'lead', alive: null });
  const tool = makeTool({ ledger });
  const namedChild = { name: 'report-lead', session: { id: CHILD, header: { parentSession: ROOT } } };

  const value = await tool.execute({ ticket: task.id, status: 'progress' }, { agent: namedChild });
  assert.equal(value.task.owner.name, 'report-lead');
  assert.equal(ledger.getTask(task.id, ROOT).owner.sessionId, CHILD, 'sessionId 不应改变');

  // 名字一致后不再重复调 setOwner（只修正一次）。
  const before = ledger.ownerCalls.length;
  await tool.execute({ ticket: task.id, status: 'progress' }, { agent: namedChild });
  assert.equal(ledger.ownerCalls.length, before);
});

test('1.97.0 owner：未绑定但登记了具体 owner 名 → 只允许同名者绑定（防抢绑）', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  ledger.setOwner(task.id, ROOT, { sessionId: null, name: 'impl-lead', alive: null });
  const tool = makeTool({ ledger });

  // 另一个执行者来报：拒绝，且不得改绑 / 写账
  await assert.rejects(
    tool.execute({ ticket: task.id, status: 'progress' }, {
      agent: { name: 'other-lead', session: { id: CHILD, header: { parentSession: ROOT } } },
    }),
    /impl-lead/u,
  );
  assert.equal(ledger.getTask(task.id, ROOT).owner.sessionId, null);
  assert.equal(ledger.reportCalls.length, 0);

  // 同名执行者来报：允许绑定并落账
  await tool.execute({ ticket: task.id, status: 'progress' }, {
    agent: { name: 'impl-lead', session: { id: CHILD, header: { parentSession: ROOT } } },
  });
  assert.equal(ledger.getTask(task.id, ROOT).owner.sessionId, CHILD);
  assert.equal(ledger.reportCalls.length, 1);

  // 1.97.2（真实 Loader E2E）：运行时 agent.name 不可信（现场是泛名 `lead`）→ 不能因此
  // 误拒合法 owner 的首次回报；默认首次绑定，并且不把泛名写回登记册。
  const another = makeTask(ledger, '实现 Y');
  ledger.setOwner(another.id, ROOT, { sessionId: null, name: 'impl-lead-2', alive: null });
  await tool.execute({ ticket: another.id, status: 'progress' }, {
    agent: { name: 'lead', session: { id: CHILD, header: { parentSession: ROOT } } },
  });
  const genericBound = ledger.getTask(another.id, ROOT);
  assert.equal(genericBound.owner.sessionId, CHILD, '泛名调用者按首次绑定放行（主路径）');
  assert.equal(genericBound.owner.name, 'impl-lead-2', '不可信名字不得覆盖登记册里的 owner 名');

  const third = makeTask(ledger, '实现 Z');
  ledger.setOwner(third.id, ROOT, { sessionId: null, name: 'impl-lead-3', alive: null });
  await tool.execute({ ticket: third.id, status: 'progress' }, {
    agent: { session: { id: CHILD, header: { parentSession: ROOT } } },
  });
  assert.equal(ledger.getTask(third.id, ROOT).owner.sessionId, CHILD, '读不到名字也按首次绑定放行');
});

// ------------------------------------------------------------ blocked / attention ---

test('1.97.0 blocked/failed 必须带 question；attention 只返回本任务的条目', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger, '实现 X');
  const other = makeTask(ledger, '实现 Y');
  ledger.recordReport(other.id, ROOT, { status: 'blocked', question: '等用户选方案' });
  const tool = makeTool({ ledger });

  await assert.rejects(
    tool.execute({ ticket: task.id, status: 'blocked' }, { agent: childAgent() }),
    /question/u,
  );
  assert.equal(ledger.getTask(task.id, ROOT).assignment.report, null, '缺 question 的回报不得落账');

  const value = await tool.execute(
    { ticket: task.id, status: 'blocked', question: '等用户决定用 A 还是 B' },
    { agent: childAgent() },
  );
  assert.equal(value.task.state, 'blocked');
  assert.equal(value.attention.length, 1, 'attention 只返回本任务的条目（不是整本账本）');
  assert.equal(value.attention[0].id, task.id);
  assert.equal(value.attention[0].code, 'blocked');
});

// ------------------------------------------------------------ 投影 ---

test('1.97.0 投影：bridge 缺失 / 同步抛错 / 异步拒绝都不影响回报成功', async () => {
  const variants = [
    ['缺失', () => undefined],
    ['同步抛错', () => ({
      syncProjection() {
        throw new Error('board down');
      },
    })],
    ['异步拒绝', () => ({
      async syncProjection() {
        throw new Error('board down');
      },
    })],
  ];
  for (const [label, getTeamBridge] of variants) {
    const ledger = memoryLedger();
    const task = makeTask(ledger);
    const tool = makeTool({ ledger, getTeamBridge });
    const value = await tool.execute(
      { ticket: task.id, status: 'progress', summary: label },
      { agent: childAgent() },
    );
    assert.equal(value.task.assignment.report, 'progress', `${label}：回报仍要成功`);
    assert.equal(ledger.getTask(task.id, ROOT).assignment.lastReportAt, NOW, `${label}：账本已写`);
    await flushAsync();
  }
});

test('1.97.0 投影：成功时后台补写 boardTaskId；teamTaskProjection:false 时不投影', async () => {
  let calls = 0;
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  const tool = makeTool({
    ledger,
    getTeamBridge: () => ({
      async syncProjection() {
        calls += 1;
        return { taskId: 'task-7' };
      },
    }),
  });
  await tool.execute({ ticket: task.id, status: 'progress' }, { agent: childAgent() });
  await flushAsync();
  assert.equal(calls, 1);
  assert.equal(ledger.getTask(task.id, ROOT).sources.boardTaskId, 'task-7', '投影成功应补写 boardTaskId');

  const disabled = makeTool({
    ledger,
    getOptions: () => ({ teamTaskProjection: false }),
    getTeamBridge: () => ({
      async syncProjection() {
        calls += 1;
        return { taskId: 'task-9' };
      },
    }),
  });
  await disabled.execute({ ticket: task.id, status: 'progress' }, { agent: childAgent() });
  await flushAsync();
  assert.equal(calls, 1, '关闭投影后不得再调 bridge');
});

// ------------------------------------------------- dropped / 终态化（拒绝） ---

test('1.97.0 dropped：执行者不能经回报通道自取消（任务保持 working，提示走指挥官）', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  const tool = makeTool({ ledger });

  await assert.rejects(
    tool.execute({ ticket: task.id, status: 'dropped', summary: '无需处理' }, { agent: childAgent() }),
    /只接受：progress \/ waiting \/ ready \/ blocked \/ failed/u,
  );
  // 关键：账本不能被改（不是"报了但忽略"）
  const after = ledger.getTask(task.id, ROOT);
  assert.equal(after.state, task.state);
  assert.notEqual(after.assignment.report, 'dropped');
});

test('1.97.0 status：done / cancelled / dropped 直接传 execute 也被拒（schema 之外的第二道闸）', async () => {
  const ledger = memoryLedger();
  const task = makeTask(ledger);
  const tool = makeTool({ ledger });
  for (const status of ['done', 'cancelled', 'dropped', 'unknown']) {
    await assert.rejects(
      tool.execute({ ticket: task.id, status }, { agent: childAgent() }),
      /只接受：progress \/ waiting \/ ready \/ blocked \/ failed/u,
      status,
    );
  }
  assert.equal(ledger.reportCalls.length, 0);
});
