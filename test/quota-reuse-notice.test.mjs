/**
 * 「额度已满 → 只能复用、不能新建」的模型可见文本（1.99.21）。
 *
 * ## 现场（session-226682a2，用户 2026-12-12）
 *
 * 用户界面里只看到「小组长配额已经用满，13 个，上限 8；因此无法新建小组长」，
 * 追问「不是可以复用吗？还有其他的小组长啊」。
 *
 * 事实：额度拒绝原文里第 1 条出路就是复用；缺的是**每回合都能看到的可复用名单**。
 * 本文件钉住三件事：
 *
 * 1. `renderQuotaExhaustedNotice()` 只在额度已满时渲染，且必须包含「复用 / 名单 / 汇报要求」；
 * 2. 「建单未派」advisory 在额度已满时**不得**再教模型「缺人就 subagent 建人」；
 * 3. `TaskSupervisor.buildTurnNotice(agent, { quota })` 真的把额度传给 advisory（接线级）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { renderQuotaExhaustedNotice } from '../lib/branch-limits.js';
import { buildPendingDispatchAdvisory, PENDING_DISPATCH_GRACE_MS } from '../lib/sync.js';
import { TaskSupervisor } from '../lib/supervisor.js';

const NOW = 1_000_000 + PENDING_DISPATCH_GRACE_MS;

/** 一条「建单未派」任务记录。 */
function pendingTask(overrides = {}) {
  return {
    id: 't-123',
    sessionId: 'session-a',
    title: '实现导出',
    state: 'queued',
    legacy: false,
    createdAt: 1_000_000,
    assignment: { dispatchedAt: null },
    ...overrides,
  };
}

/** 额度已满的视图（3 个名字，一 running 两 inactive）。 */
const EXHAUSTED = {
  created: 13,
  cap: 8,
  leads: [
    { name: 'commit-lead', status: 'running' },
    { name: 'server-lead', status: 'inactive' },
    { name: 'verifier', status: 'inactive' },
  ],
};

// ---------------------------------------------------------------- 渲染器 ---

test('renderQuotaExhaustedNotice：额度未满 / 0=不限 / 脏参数 → 空串（不占 token）', () => {
  assert.equal(renderQuotaExhaustedNotice({ created: 7, cap: 8 }), '');
  assert.equal(renderQuotaExhaustedNotice({ created: 8, cap: 0 }), '', '0 = 不限，不该出现满额提示');
  assert.equal(renderQuotaExhaustedNotice({}), '');
  assert.equal(renderQuotaExhaustedNotice(), '');
  assert.equal(renderQuotaExhaustedNotice({ created: 'x', cap: 'y' }), '');
});

test('renderQuotaExhaustedNotice：满额时必须包含「只能复用 / 名单 / 汇报要求」', () => {
  const text = renderQuotaExhaustedNotice(EXHAUSTED);
  assert.ok(text.includes('只能复用，不能新建'), text);
  assert.ok(text.includes('13 / 8'), '要带上当前计数与上限');
  assert.ok(text.includes('不要再调用 `subagent`'), '要明确禁止新建（会被门禁拒绝）');
  assert.ok(text.includes('`send_message`'), '要给出复用通道');
  for (const name of ['commit-lead', 'server-lead', 'verifier']) {
    assert.ok(text.includes(`\`${name}\``), `名单要含 ${name}：${text}`);
  }
  assert.ok(text.includes('不要只说「无法新建 / 没有可派对象」'), '汇报要求必须写进去');
  assert.ok(text.includes('可复用谁'), '汇报必须给"可复用谁"');
});

test('renderQuotaExhaustedNotice：名单读不到时给兜底路径（commander_tickets / 直接试）', () => {
  const text = renderQuotaExhaustedNotice({ created: 13, cap: 8, leads: [] });
  assert.ok(text.includes('名单还没刷新出来'), text);
  assert.ok(text.includes('commander_tickets'), text);
  assert.ok(text.includes('`send_message` 试'), text);
});

test('renderQuotaExhaustedNotice：名单截断并给「还有 N 个」', () => {
  const leads = Array.from({ length: 15 }, (_, index) => ({ name: `lead-${index + 1}`, status: 'inactive' }));
  const text = renderQuotaExhaustedNotice({ created: 15, cap: 8, leads, maxNames: 10 });
  assert.ok(text.includes('`lead-10`'), text);
  assert.ok(!text.includes('`lead-11`'), '超过 maxNames 不逐个点名');
  assert.ok(text.includes('还有 5 个'), text);
});

// ---------------------------------------------------------------- advisory ---

test('buildPendingDispatchAdvisory：额度满时**不得**再教「缺人就 subagent 建人」', () => {
  const text = buildPendingDispatchAdvisory([pendingTask()], { now: NOW, quota: EXHAUSTED });
  assert.ok(text.includes('建单未派'), text);
  assert.ok(!text.includes('缺人就 `subagent` 建人'), `满额时不该再教建人：${text}`);
  assert.ok(text.includes('不要再 `subagent` 建人'), text);
  assert.ok(text.includes('复用'), text);
  assert.ok(text.includes('commit-lead'), '应带出可复用名单');
  assert.ok(text.includes('13 / 8'), '应带出当前计数与上限');
});

test('buildPendingDispatchAdvisory：额度未满 / 不传 quota → 保持原提示（含建人指引）', () => {
  for (const options of [{ now: NOW }, { now: NOW, quota: { created: 3, cap: 8, leads: [] } }]) {
    const text = buildPendingDispatchAdvisory([pendingTask()], options);
    assert.ok(text.includes('缺人就 `subagent` 建人'), text);
    assert.ok(!text.includes('不要再 `subagent` 建人'), text);
  }
});

// ------------------------------------------------------- 监督器接线级 ---

/** 最小账本替身（监督器 buildTurnNotice 用到的字段）。 */
function makeLedger(tasks) {
  return {
    listTasks: (sessionId) => tasks.filter((task) => task.sessionId === sessionId).map((task) => ({ ...task })),
    attention: () => [],
    getSessionRuntime: () => ({}),
    patchSessionRuntime: () => {},
    activeMandate: () => null,
    writeProtected: false,
  };
}

/** 最小指挥者 agent。 */
function makeAgent(sessionId = 'session-a') {
  return { session: { id: sessionId, header: { id: sessionId } } };
}

test('supervisor.buildTurnNotice：把 quota 透传给 advisory（接线级，不是复刻判定）', () => {
  const ledger = makeLedger([
    // 建单未派：对象必须是 pendingDispatchTasks 能识别的记录。
    { ...pendingTask({ id: 't-900', sessionId: 'session-a' }) },
  ]);
  const supervisor = new TaskSupervisor({
    bootGraceMs: 0,
    getService: (name) => (name === 'commanderLedger' ? ledger : name === 'commanderSettings' ? { options: () => ({ supervisor: {} }) } : undefined),
    now: () => NOW,
  });
  const agent = makeAgent();
  // 未满：原提示（教建人）。
  const normal = supervisor.buildTurnNotice(agent);
  assert.ok(normal.includes('缺人就 `subagent` 建人'), normal);
  // 满额：同一份任务 + quota → 改成复用指引。
  const exhausted = supervisor.buildTurnNotice(agent, { quota: EXHAUSTED });
  assert.ok(exhausted.includes('不要再 `subagent` 建人'), exhausted);
  assert.ok(!exhausted.includes('缺人就 `subagent` 建人'), exhausted);
  assert.ok(exhausted.includes('commit-lead'), exhausted);
});
