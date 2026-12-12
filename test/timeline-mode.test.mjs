/**
 * 时间线硬依赖（`lib/timeline-mode.js`）的单测。
 *
 * 覆盖用户 2026-12-13 的 C 项要求：
 *
 * 1. **缺失** → `logger.error`（硬依赖，给可执行修复），而不是静默；
 * 2. **存在但 disabled** → 调 `loader.update(id, { disabled: false })` 并 info；
 * 3. **已启用** → 静默（不调 update、不记 info）；
 * 4. **幂等** → 重复检查不重复 update、同一状态只记一次日志；
 * 5. **被关掉后重开** → 先 enabled，再置 disabled，再检查必须重开。
 *
 * 判据是「撤掉修复会不会红」：把 `ensure` 里的 `update` 删掉，第 2/5 条立刻失败。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  TIMELINE_BUNDLE_NAME,
  createTimelineEnsurer,
  findTimelineEntry,
  installTimelineMode,
  normalizeRowName,
} from '../lib/timeline-mode.js';

/**
 * 造一个假 Loader：`rows` 是可变数组，`update` 记录调用。
 *
 * @param {object[]} rows - `{ id, name, disabled }`。
 * @returns {object} loader + 记录。
 */
function makeLoader(rows) {
  const updates = [];
  const loader = {
    entries: () => rows.map((row) => ({
      id: row.id,
      options: { id: row.id, name: row.name, disabled: row.disabled },
      get disabled() { return row.disabled === true; },
    })),
    update: async (id, patch) => {
      updates.push({ id, patch });
      const row = rows.find((entry) => entry.id === id);
      if (row === undefined) throw new Error(`unknown entry ${id}`);
      if (patch?.disabled !== undefined) row.disabled = patch.disabled;
    },
  };
  return { loader, rows, updates };
}

/** 造一个记录日志的 logger。 */
function makeLogger() {
  const calls = { info: [], warn: [], error: [] };
  return {
    calls,
    logger: {
      info: (...args) => calls.info.push(args),
      warn: (...args) => calls.warn.push(args),
      error: (...args) => calls.error.push(args),
    },
  };
}

/** 一行时间线（模拟 bundle patch 插入的全局行）。 */
const TIMELINE_ROW = Object.freeze({ id: 'timeline-experimental', name: TIMELINE_BUNDLE_NAME, disabled: false });

test('normalizeRowName：去掉 cordis: 前缀并 trim', () => {
  assert.equal(normalizeRowName('@deepseek-ai/dsh-timeline'), '@deepseek-ai/dsh-timeline');
  assert.equal(normalizeRowName('cordis:@deepseek-ai/dsh-timeline'), '@deepseek-ai/dsh-timeline');
  assert.equal(normalizeRowName('  cordis:timeline-experimental '), 'timeline-experimental');
  assert.equal(normalizeRowName(undefined), '');
  assert.equal(normalizeRowName(42), '');
});

test('findTimelineEntry：按模块名找，不按行 id 猜；读不到 loader 时返 undefined', () => {
  const { loader } = makeLoader([
    { id: 'commander-mode', name: 'dsh-commander-mode', disabled: false },
    { id: 'renamed-row', name: 'cordis:@deepseek-ai/dsh-timeline', disabled: true },
  ]);
  const found = findTimelineEntry(loader);
  assert.equal(found?.id, 'renamed-row', '行 id 被用户改过也能找到（判据是模块名）');
  assert.equal(found?.disabled, true);

  assert.equal(findTimelineEntry(undefined), undefined);
  assert.equal(findTimelineEntry({}), undefined);
  assert.equal(findTimelineEntry({ entries: () => { throw new Error('boom'); } }), undefined);
  assert.equal(findTimelineEntry(makeLoader([]).loader), undefined);
});

test('缺失：记 error（硬依赖），并给出可执行修复；同一状态只记一次', async () => {
  const { loader } = makeLoader([{ id: 'commander-mode', name: 'dsh-commander-mode', disabled: false }]);
  const { logger, calls } = makeLogger();
  const ensurer = createTimelineEnsurer({ getLoader: () => loader, logger });

  const first = await ensurer.ensure({ where: 'unit' });
  assert.equal(first.status, 'missing');
  assert.equal(calls.error.length, 1, '缺失必须 error');
  assert.match(String(calls.error[0][0]), /缺少时间线/u);
  assert.match(String(calls.error[0][0]), /@deepseek-ai\/dsh-timeline/u, '要给可执行的修复目标');

  const second = await ensurer.ensure({ where: 'unit' });
  assert.equal(second.status, 'missing');
  assert.equal(calls.error.length, 1, '同一状态不得每回合刷屏');
});

test('disabled：调 loader.update 打开并 info；已启用则静默', async () => {
  const disabled = makeLoader([{ ...TIMELINE_ROW, disabled: true }]);
  const off = makeLogger();
  const ensurer = createTimelineEnsurer({ getLoader: () => disabled.loader, logger: off.logger });
  const result = await ensurer.ensure({ where: 'unit' });
  assert.equal(result.status, 'enabled');
  assert.deepEqual(disabled.updates, [{ id: 'timeline-experimental', patch: { disabled: false } }], '必须真的调 update');
  assert.equal(off.calls.info.length, 1, '启用要留一条 info');
  assert.equal(off.calls.error.length, 0);

  const enabled = makeLoader([{ ...TIMELINE_ROW, disabled: false }]);
  const on = makeLogger();
  const quiet = createTimelineEnsurer({ getLoader: () => enabled.loader, logger: on.logger });
  const ok = await quiet.ensure({ where: 'unit' });
  assert.equal(ok.status, 'ok');
  assert.deepEqual(enabled.updates, [], '已启用时不得调 update');
  assert.equal(on.calls.info.length + on.calls.warn.length + on.calls.error.length, 0, '已启用要静默');
});

test('幂等：重复检查不重复 update', async () => {
  const row = { ...TIMELINE_ROW, disabled: true };
  const { loader, updates } = makeLoader([row]);
  const { logger } = makeLogger();
  const ensurer = createTimelineEnsurer({ getLoader: () => loader, logger });

  assert.equal((await ensurer.ensure({ where: 'a' })).status, 'enabled');
  // update 把行打开了，第二次就是 ok —— 不能再 update 一次。
  assert.equal((await ensurer.ensure({ where: 'b' })).status, 'ok');
  assert.equal(updates.length, 1, `update 次数应为 1，实际 ${JSON.stringify(updates)}`);
});

test('被关掉就重开：第一次 ok，被禁用后再检查必须重新启用', async () => {
  const row = { ...TIMELINE_ROW, disabled: false };
  const { loader, updates } = makeLoader([row]);
  const { logger, calls } = makeLogger();
  const ensurer = createTimelineEnsurer({ getLoader: () => loader, logger });

  assert.equal((await ensurer.ensure({ where: 'first' })).status, 'ok');
  assert.equal(updates.length, 0);

  // 用户/另一个插件把这一行关掉。
  row.disabled = true;
  const reopened = await ensurer.ensure({ where: 'after-disable' });
  assert.equal(reopened.status, 'enabled');
  assert.deepEqual(updates, [{ id: 'timeline-experimental', patch: { disabled: false } }]);
  assert.equal(calls.info.length, 1);
});

test('update 失败：记 error（可执行提示），不抛给调用方', async () => {
  const row = { ...TIMELINE_ROW, disabled: true };
  const loader = {
    entries: () => [{
      id: row.id,
      options: { id: row.id, name: row.name, disabled: true },
      get disabled() { return true; },
    }],
    update: async () => { throw new Error('loader locked'); },
  };
  const { logger, calls } = makeLogger();
  const ensurer = createTimelineEnsurer({ getLoader: () => loader, logger });
  const result = await ensurer.ensure({ where: 'unit' });
  assert.equal(result.status, 'failed');
  assert.match(String(result.reason), /loader locked/u);
  assert.equal(calls.error.length, 1);
  assert.match(String(calls.error[0][0]), /手动启用/u, '失败要给手动路径');
});

test('没有 loader 服务：warn（部署差异，不是硬依赖缺失），不阻断', async () => {
  const { logger, calls } = makeLogger();
  const ensurer = createTimelineEnsurer({ getLoader: () => undefined, logger });
  const result = await ensurer.ensure({ where: 'headless' });
  assert.equal(result.status, 'unavailable');
  assert.equal(calls.warn.length, 1, '没有 loader 是 warn');
  assert.equal(calls.error.length, 0, '不能把它当硬依赖缺失报 error');
  assert.match(String(calls.warn[0][0]), /timeline/u);
});

// ------------------------------------------------------------ 接线（三条通道） ---

/**
 * 造一个最小 ctx：记录监听器，`get` 返回夹具服务。
 *
 * @param {object} services - 服务表。
 * @returns {object} ctx + 记录。
 */
function makeCtx(services) {
  const listeners = [];
  const ctx = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    get: (name) => services[name],
    on: (event, listener) => {
      listeners.push({ event, listener });
      return () => {};
    },
  };
  return { ctx, listeners, services };
}

/** 取某个事件的监听器。 */
function listenerOf(listeners, event) {
  const entry = listeners.find((row) => row.event === event);
  assert.ok(entry, `没有注册 ${event}`);
  return entry.listener;
}

test('接线：指挥官 agent/created 检查、非指挥官不动；切 preset 触发；turn/start 节流', async () => {
  const row = { ...TIMELINE_ROW, disabled: true };
  const { loader, updates } = makeLoader([row]);
  const { ctx, listeners } = makeCtx({
    loader,
    agentPresets: { presetForSession: (session) => session?.header?.agentPreset },
  });
  let clock = 1000;
  const dispose = installTimelineMode(ctx, { now: () => clock });
  assert.equal(typeof dispose, 'function');

  // 启动即检查一次（配置行早于任何会话加载）。
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.length, 1, '启动就应把被禁用的行打开');

  // 非指挥官会话：不动（先把行关回去，再看它是否被重新打开）。
  row.disabled = true;
  await listenerOf(listeners, 'agent/created')({ agent: { session: { header: { agentPreset: 'standard' } } } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.length, 1, 'standard 会话不得触发时间线检查');

  // 指挥官会话创建：检查并重开。
  await listenerOf(listeners, 'agent/created')({ agent: { session: { header: { agentPreset: 'commander' } } } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.length, 2, '指挥官会话创建要复检并重开');

  // 切到指挥者模式：触发（把行再关掉）。
  row.disabled = true;
  listenerOf(listeners, 'session/event')({ id: 's-1', header: {} }, { type: 'agent-preset/selected', data: { agentPreset: 'commander' } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.length, 3, '切到指挥者模式要触发检查');

  // turn/start 节流：同一时间窗内只检查一次。
  row.disabled = true;
  const session = { id: 's-1', header: { agentPreset: 'commander' } };
  listenerOf(listeners, 'session/event')(session, { type: 'turn/start', data: {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.length, 4, '第一个 turn/start 应检查');

  row.disabled = true;
  listenerOf(listeners, 'session/event')(session, { type: 'turn/start', data: {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.length, 4, '节流窗口内不得重复检查');

  clock += 60_000;
  listenerOf(listeners, 'session/event')(session, { type: 'turn/start', data: {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.length, 5, '超过节流窗口后应再次检查');
});

test('接线：子代理会话（origin=subagent）不触发检查', async () => {
  const row = { ...TIMELINE_ROW, disabled: true };
  const { loader, updates } = makeLoader([row]);
  const { ctx, listeners } = makeCtx({ loader, agentPresets: { presetForSession: () => 'commander' } });
  installTimelineMode(ctx, { now: () => 0 });
  await new Promise((resolve) => setImmediate(resolve));
  const before = updates.length;

  await listenerOf(listeners, 'agent/created')({
    agent: { session: { header: { agentPreset: 'commander', origin: 'subagent', delegationDepth: 1 } } },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.length, before, '子代理不是根会话，不触发时间线检查');
});
