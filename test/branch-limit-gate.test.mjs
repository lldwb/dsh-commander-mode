/**
 * 分支上限门禁的**接线级**回归（1.96.1）。
 *
 * ## 为什么需要这个文件（现场：session-af588779）
 *
 * 指挥者模式上限 8，实际创建了 **23** 个小组长；全库只有第 24 次尝试被拒。两个根因都不是
 * 纯函数单测能覆盖的：
 *
 * 1. `agent/created` 是 **scope-filtered** 的（运行时契约：`agent-scoped listeners receive
 *    only that agent`），而模式行是 **preset 子行**、活在该 agent 自己的 scope 里——它收不到
 *    自己创建的下级事件。于是 `branchRegistry` 永远是空的，累计额度恒为 0。
 *    旧的 `evaluateBranchLimit()` 单测只测纯函数，所以全绿。
 * 2. 额度基线（官方目录）读取超时后 **fail-open**；而且基线在空树时读一次就被缓存，
 *    此后永远 0 —— 读到「0」就一直放行。
 *
 * 这里用「agent 事件只送给 `{ global: true }` 监听」的替身复现运行时作用域过滤，钉住：
 * - 全局监听真的把下级记进额度；
 * - 只读根目录（`sessionQuery` 投影）就能拿到基线，不递归读整棵树；
 * - 基线读不到时**拒绝**（可重试），不再静默放行；
 * - `0 = 不限` 时不读基线；
 * - 超限只读（`send_message`）同样依赖全局计数。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';

import { apply } from '../agent.js';
import { createBranchRegistry } from '../lib/branch-limits.js';
import { resolveConfig } from '../lib/config.js';
import { resetSlowSessions } from '../lib/with-timeout.js';

// ---------------------------------------------------------------- 夹具 ---

/**
 * 构造一个 agent。
 *
 * 1.96.1 的计数读 `agent.session.requestHeader()` 的 `parentSession`（与真实运行时同源），
 * 所以夹具同时给 `header` 与 `requestHeader()`。
 *
 * @param {string} id - 会话 id。
 * @param {string|null} [parentSession] - 父会话 id。
 * @returns {object} agent 替身。
 */
function makeAgent(id, parentSession = null) {
  const header = { id };
  if (parentSession !== null) {
    header.parentSession = parentSession;
    header.origin = 'subagent';
    header.delegationDepth = 1;
  }
  return { id, session: { id, header, requestHeader: () => header } };
}

/** 指挥官根 agent。 */
const LEAD = makeAgent('session-lead');

/**
 * 配置服务替身：默认取 schema 默认值，测试只覆盖关心的键。
 *
 * `requireTicket` / `requireMandate` / `confirmPlan` 关掉，好让分支门禁之后的门禁不干扰
 * 「放行」用例（它们与本节要测的分支额度无关）。
 *
 * @param {object} [overrides] - 覆盖项。
 * @returns {object} `commanderSettings` 服务替身。
 */
let settingsSeq = 0;

function makeSettings(overrides = {}) {
  const base = {
    // 1.99.8：**每次 makeSettings 给一个独立的 stateDir**。
    // 额度账本按「账本文件路径」分区缓存，而路径由 stateDir 决定 —— 这样每条用例
    // 拿到自己的账本，不会因为固定父会话 id + 进程内共享而互相吃额度。
    stateDir: join(tmpdir(), 'dsh-quota-test-' + String(++settingsSeq)),
    ...resolveConfig(undefined).options,
    requireTicket: false,
    requireMandate: false,
    confirmPlan: false,
    ...overrides,
  };
  return {
    options: () => ({ ...base }),
    specialists: () => [],
    maxSpecialists: () => 20,
    subscribe: () => () => {},
  };
}

/**
 * 上下文替身。
 *
 * `on()` 记录第三个参数里的 `global`；`emitAgentEvent()` **只把 agent 事件送给 global 监听**，
 * 复现运行时作用域过滤（agent-scoped listeners receive only that agent）。
 *
 * @param {object} [options] - 夹具选项。
 * @param {object} [options.settings] - 配置服务替身。
 * @param {object} [options.subagents] - `subagents` 服务替身。
 * @param {object} [options.sessionQuery] - `sessionQuery` 服务替身。
 * @returns {{ ctx: object, record: object, emitAgentEvent: Function, emitGlobal: Function }} 夹具。
 */
function makeCtx({ settings = makeSettings(), subagents, sessionQuery } = {}) {
  const record = { listeners: [], warnings: [] };
  const services = { commanderSettings: settings };
  if (subagents !== undefined) services.subagents = subagents;
  if (sessionQuery !== undefined) services.sessionQuery = sessionQuery;
  const logger = {
    info: () => {},
    debug: () => {},
    warn: (...args) => record.warnings.push(args.map(String).join(' ')),
  };
  const ctx = {
    logger,
    systemPrompt: { section: () => () => {} },
    on: (event, listener, options) => {
      record.listeners.push({ event, listener, global: options?.global === true });
      return () => {};
    },
    effect: (callback) => {
      const dispose = callback();
      return typeof dispose === 'function' ? dispose : () => {};
    },
    get: (name) => services[name],
    inject: () => {},
  };
  const emitAgentEvent = (event, agent) => {
    for (const entry of record.listeners) {
      if (entry.event !== event || !entry.global) continue;
      entry.listener({ agent });
    }
  };
  const emitGlobal = (event, ...args) => {
    for (const entry of record.listeners) {
      if (entry.event !== event || !entry.global) continue;
      entry.listener(...args);
    }
  };
  return { ctx, record, emitAgentEvent, emitGlobal };
}

/**
 * 取 `tools/pre-execute` 监听器。
 *
 * @param {object} record - 记录。
 * @returns {Function} 监听器。
 */
function preExecute(record) {
  const entry = record.listeners.find((item) => item.event === 'tools/pre-execute');
  assert.ok(entry, '没有注册 tools/pre-execute');
  return entry.listener;
}

/** `next()` 替身：门禁放行时会调它。 */
function allowNext() {
  return Promise.resolve({ kind: 'allow' });
}

/**
 * `subagents` 服务替身。
 *
 * @param {object} [options] - 选项。
 * @param {object[]} [options.descendants] - `listDescendants()` 返回的目录行。
 * @param {Function} [options.onList] - 每次 `listDescendants()` 调用时执行（用于断言/抛错）。
 * @returns {object} 服务替身。
 */
function makeSubagentsStub({ descendants = [], onList } = {}) {
  return {
    resolveMaxDepth: (depth) => depth,
    startActivation: async () => ({
      childId: 'child-x',
      result: Promise.resolve({ output: [], stopReason: 'completed' }),
      dispose: async () => {},
    }),
    listDescendants: async () => {
      if (typeof onList === 'function') onList();
      return descendants;
    },
  };
}

/**
 * `sessionQuery` 服务替身：`observeSession()` 返回带 `subagentCatalog` 投影的观察对象
 * （与运行时 `listChildren()` 读的是同一个投影）。
 *
 * @param {object[]} rows - 直属子目录行。
 * @param {object} [options] - 选项。
 * @param {Function} [options.onObserve] - 每次观察时执行。
 * @returns {object} 服务替身。
 */
function makeCatalogQuery(rows, { onObserve } = {}) {
  return {
    observeSession: async () => {
      if (typeof onObserve === 'function') onObserve();
      return {
        projections: { values: { subagentCatalog: rows } },
        [Symbol.dispose]() {},
      };
    },
  };
}

/** 造 n 行直属目录。 */
function catalogRows(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `session-child-${index}`,
    activity: 'inactive',
    mode: 'continuable',
    label: 'child',
  }));
}

/** 跑一次 apply 并返回门禁监听器。 */
function boot(options) {
  const made = makeCtx(options);
  apply(made.ctx);
  return { ...made, gate: preExecute(made.record) };
}

// ---------------------------------------------------------------- 用例 ---

test('1.96.1：同一步的并行调用不能一起越限（放行时先占预留位）', async () => {
  // 1.99.9：这条验证的是**旧口径**（agent/created 增量 + 预留位）的机制，
  // 而默认口径已换成「放行即记账」——显式声明，保留旧行为回归价值。
  resetSlowSessions();
  // 1.99.6：额度账本进程内共享，用**独立父会话**起干净额度（否则被前面的用例喂大）。
  const parallelLead = makeAgent('session-lead-parallel');
  const { gate } = boot({
    settings: makeSettings({ maxTeammates: 1, countQuotaOnAllow: false }),
    sessionQuery: makeCatalogQuery([]),
  });
  // 两个 `subagent` 调用在同一个模型步里并发发出：都在任何 child 建成之前判定。
  const [first, second] = await Promise.all([
    gate({ name: 'subagent', agent: parallelLead, arguments: { name: 'a' } }, allowNext),
    gate({ name: 'subagent', agent: parallelLead, arguments: { name: 'b' } }, allowNext),
  ]);
  // 1.99.6：并发兄弟之间不保证谁先——但**必须恰好一个放行**。
  // 判据仍是"能不能一起越过上限"：两个都 allow 就是缺陷。
  const decisions = [first, second];
  const allowed = decisions.filter((row) => row.kind === 'allow');
  const denied = decisions.filter((row) => row.kind === 'deny');
  assert.equal(allowed.length, 1, `上限 1 时两个并发必须恰好放行一个，实际：${JSON.stringify(decisions.map((row) => row.kind))}`);
  assert.equal(denied.length, 1, '另一个必须被拒');
  assert.ok(denied[0].reason.includes('已累计创建 1 个小组长'), denied[0].reason);
});

test('1.96.1：工具失败时归还预留位（这次派发没有建成 child）', async () => {
  // 1.99.9：这条验证的是**旧口径**（agent/created 增量 + 预留位）的机制，
  // 而默认口径已换成「放行即记账」——显式声明，保留旧行为回归价值。
  resetSlowSessions();
  const { gate, record } = boot({
    settings: makeSettings({ maxTeammates: 1, countQuotaOnAllow: false }),
    sessionQuery: makeCatalogQuery([]),
  });
  assert.deepEqual(await gate({ name: 'subagent', agent: LEAD, arguments: {} }, allowNext), { kind: 'allow' });
  // 预留位占着时，下一次必须被拒。
  const blocked = await gate({ name: 'subagent', agent: LEAD, arguments: {} }, allowNext);
  assert.equal(blocked.kind, 'deny');
  // 工具执行失败（没有建成 child）→ 预留位归还，下一次恢复放行。
  const postExecute = record.listeners.find((item) => item.event === 'tools/post-execute');
  assert.ok(postExecute, '没有注册 tools/post-execute');
  postExecute.listener({ name: 'subagent', agent: LEAD }, { isError: true }, () => Promise.resolve({ kind: 'allow' }));
  assert.deepEqual(await gate({ name: 'subagent', agent: LEAD, arguments: {} }, allowNext), { kind: 'allow' });
});

test('1.96.1：重复 add（resume 的重复 agent/created）不重复计额度', () => {
  const registry = createBranchRegistry();
  assert.equal(registry.add('session-parent', 'session-child'), true);
  assert.equal(registry.add('session-parent', 'session-child'), false);
  assert.equal(registry.createdCount('session-parent'), 1);
});

test('1.99.7 回归：两个 apply 实例共用账本 —— 落盘不许丢掉另一个实例记的额度', async () => {
  // 现场（真机探针）：`apply()` 在同一进程里被调用两次（顶层行 + preset 子行）。
  // 若账本放在 apply 闭包里，两个实例各有一份内存快照，**后写的会覆盖前写的**：
  // 真机表现是「内存 count=2、落盘 count=1」，重启后少算 1 个额度。
  //
  // 这条断言**读磁盘**而不是读内存：内存里各自那份是对的，只有落盘才暴露覆盖。
  resetSlowSessions();
  // 两个实例必须**共用同一个 stateDir**（同一份账本文件），才能验证"跨实例写盘不覆盖"。
  const sharedStateDir = join(tmpdir(), 'dsh-quota-cross-instance');
  // 固定路径 → 上一次运行可能留下账本，先清掉（否则额度从旧的开始算，断言不稳）。
  try {
    rmSync(join(sharedStateDir, 'branch-quota.json'), { force: true });
    rmSync(join(sharedStateDir, 'ledger.json'), { force: true });
  } catch { /* 清理失败不影响 */ }
  const settings = makeSettings({ maxTeammates: 2, countQuotaOnAllow: true, stateDir: sharedStateDir });
  const a = boot({ settings, sessionQuery: makeCatalogQuery([]) });
  const b = boot({ settings, sessionQuery: makeCatalogQuery([]) });

  // B 先加载账本（磁盘此时为空）并记一个父会话 → B 的内存快照里没有 P。
  assert.deepEqual(await b.gate({ name: 'subagent', agent: makeAgent('session-inst-q'), arguments: {} }, allowNext), { kind: 'allow' });
  // A 记 P（A 从磁盘加载，能看到 Q）。
  assert.deepEqual(await a.gate({ name: 'subagent', agent: makeAgent('session-inst-p'), arguments: {} }, allowNext), { kind: 'allow' });

  // B 再写第三个父会话 —— 未共享时 B 用它**加载时的旧快照**（只有 Q）整体覆盖磁盘，把 P 抹掉。
  assert.deepEqual(await b.gate({ name: 'subagent', agent: makeAgent('session-inst-r'), arguments: {} }, allowNext), { kind: 'allow' });

  // 关键：磁盘上必须同时有 Q 和 P（未共享时 B 的旧快照会把 P 抹掉）。
  const ledgerPath = join(sharedStateDir, 'branch-quota.json');
  const state = JSON.parse(readFileSync(ledgerPath, 'utf8'));
  const ids = Object.keys(state.parents ?? {});
  assert.ok(ids.includes('session-inst-q'), `磁盘账本丢了 Q：${ids.join(',')}`);
  assert.ok(ids.includes('session-inst-p'), `磁盘账本丢了 P（被另一实例的旧快照覆盖）：${ids.join(',')}`);
});

// 1.99.10：这条验证的是**旧口径**（agent/created 增量 + 目录基线）的机制本身，
// 显式固定 countQuotaOnAllow: false —— 默认口径已换成「放行即记账」，此处的计数来源不同。
test('1.96.1 回归：下级事件只送给全局监听，第 cap+1 个创建被拒（旧代码这里是放行）', async () => {
  resetSlowSessions();
  const { gate, record, emitAgentEvent } = boot({
    settings: makeSettings({ maxTeammates: 2, countQuotaOnAllow: false }),
    sessionQuery: makeCatalogQuery([]),
  });
  // 前提：主监听（scope-filtered）与全局计数监听是两个独立监听——修的就是这个区别。
  const created = record.listeners.filter((item) => item.event === 'agent/created');
  assert.equal(created.length, 2, '应有两个 agent/created 监听（主监听 + 全局计数）');
  assert.equal(created.filter((item) => item.global).length, 1, '计数监听必须带 { global: true }');

  // 第一次创建：基线 0 → 放行。
  assert.deepEqual(await gate({ name: 'subagent', agent: LEAD, arguments: {} }, allowNext), { kind: 'allow' });

  // 建两个小组长。事件**只送给 global 监听**（preset 子行收不到下级的 agent/created）。
  emitAgentEvent('agent/created', makeAgent('session-child-a', LEAD.id));
  emitAgentEvent('agent/created', makeAgent('session-child-b', LEAD.id));

  const decision = await gate({ name: 'subagent', agent: LEAD, arguments: {} }, allowNext);
  assert.equal(decision.kind, 'deny', '第 3 个创建必须被拒');
  assert.ok(decision.reason.includes('已累计创建 2 个小组长'), decision.reason);
});

// 1.99.10：同上——验证旧口径从目录基线读历史额度的能力。
test('1.96.1：只读根目录就能拿到基线（21 > 8 直接拒），不递归读整棵子树', async () => {
  // 1.99.9：这条验证的是**旧口径**（agent/created 增量 + 预留位）的机制，
  // 而默认口径已换成「放行即记账」——显式声明，保留旧行为回归价值。
  resetSlowSessions();
  let listCalls = 0;
  let observeCalls = 0;
  const { gate } = boot({
    settings: makeSettings({ maxTeammates: 8, countQuotaOnAllow: false }),
    subagents: makeSubagentsStub({ onList: () => { listCalls += 1; } }),
    sessionQuery: makeCatalogQuery(catalogRows(21), { onObserve: () => { observeCalls += 1; } }),
  });
  const decision = await gate({ name: 'subagent', agent: LEAD, arguments: {} }, allowNext);
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.reason.includes('已累计创建 21 个小组长（上限 8）'), decision.reason);
  assert.equal(observeCalls, 1, '应只观察根会话一次');
  assert.equal(listCalls, 0, '有直属目录投影时不应退回递归目录');
});

test('1.96.1：基线读不到时拒绝新建（不再静默 fail-open），且冷却期内快速失败', async () => {
  resetSlowSessions();
  let listCalls = 0;
  // 1.99.6：用**独立父会话**起干净额度（额度账本进程内共享，同 LEAD 会被前面的用例喂大）。
  const freshLead = makeAgent('session-lead-no-baseline');
  const { gate } = boot({
    settings: makeSettings({ maxTeammates: 8 }),
    // 没有 sessionQuery；递归目录抛错 → 基线未知。
    subagents: makeSubagentsStub({ onList: () => { listCalls += 1; throw new Error('boom'); } }),
  });
  const decision = await gate({ name: 'subagent', agent: freshLead, arguments: {} }, allowNext);
  assert.equal(decision.kind, 'deny', '没有历史、又读不到基线时必须拒绝（fail-closed）');
  assert.ok(decision.reason.includes('暂时无法校验'), decision.reason);
  const callsAfterFirst = listCalls;
  const again = await gate({ name: 'subagent', agent: freshLead, arguments: {} }, allowNext);
  assert.equal(again.kind, 'deny');
  assert.equal(listCalls, callsAfterFirst, '冷却期内不应重复读取目录');
});

test('1.96.1：没有直属目录投影时退回 listDescendants，历史额度仍能拦住', async () => {
  resetSlowSessions();
  const deepLead = makeAgent('session-lead-fallback');
  const rows = catalogRows(9).map((row) => ({ ...row, kind: 'child', parentId: deepLead.id, depth: 1, hasChildren: false }));
  const { gate } = boot({
    settings: makeSettings({ maxTeammates: 8 }),
    subagents: makeSubagentsStub({ descendants: rows }),
  });
  const decision = await gate({ name: 'subagent', agent: deepLead, arguments: {} }, allowNext);
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.reason.includes('已累计创建 9 个小组长'), decision.reason);
});

test('1.96.1：maxTeammates = 0（不限）不读基线、直接放行', async () => {
  resetSlowSessions();
  let listCalls = 0;
  const { gate } = boot({
    settings: makeSettings({ maxTeammates: 0 }),
    subagents: makeSubagentsStub({ onList: () => { listCalls += 1; } }),
  });
  const decision = await gate({ name: 'subagent', agent: LEAD, arguments: {} }, allowNext);
  assert.deepEqual(decision, { kind: 'allow' });
  assert.equal(listCalls, 0, '0 = 不限时不应读基线');
});

test('1.96.1：超限存量只读（send_message）同样依赖全局计数与最近活跃', async () => {
  resetSlowSessions();
  const subagents = makeSubagentsStub({});
  subagents.resolveName = async (_agent, name) => `session-child-${name}`;
  const { gate, emitAgentEvent, emitGlobal } = boot({
    settings: makeSettings({ maxTeammates: 2 }),
    subagents,
    sessionQuery: makeCatalogQuery([]),
  });
  // 3 个活下级（上限 2）：先建 a、b、c。
  const a = makeAgent('session-child-a', LEAD.id);
  const b = makeAgent('session-child-b', LEAD.id);
  const c = makeAgent('session-child-c', LEAD.id);
  emitAgentEvent('agent/created', a);
  emitAgentEvent('agent/created', b);
  emitAgentEvent('agent/created', c);
  // 让 a、b 更「最近活跃」，c 排最后 → c 只读。
  await new Promise((resolve) => setTimeout(resolve, 5));
  emitGlobal('session/event', { id: a.id });
  emitGlobal('session/event', { id: b.id });

  const decision = await gate({ name: 'send_message', agent: LEAD, arguments: { agent: 'c' } }, allowNext);
  assert.equal(decision.kind, 'deny', '第 3 位（最不活跃）应是只读成员');
  assert.ok(decision.reason.includes('只读成员'), decision.reason);
  const usable = await gate({ name: 'send_message', agent: LEAD, arguments: { agent: 'a' } }, allowNext);
  assert.deepEqual(usable, { kind: 'allow' }, '最近活跃的前 2 位仍可续做');
});
