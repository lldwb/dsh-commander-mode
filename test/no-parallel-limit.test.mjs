/**
 * 1.68.0：并行名额上限 4 → 8（与协议写的宿主默认一致）。
 *
 * 现场（session-6b630cba，seq 29820）：指挥官照协议派活，却被插件自己的默认 **4** 拦下——
 * `t-1046` 报「本会话已有 4 张在跑的任务（上限 4）：…确实要并行就调大 maxActiveTasks」。
 * 而同一插件的协议与团队模型**一直**写着「并行上限由宿主 subagent.maxActiveSubagents 决定
 * （默认 8），插件不自己压低」——嘴上一套、手上一套。
 *
 * 修法：默认改成 **8**，与协议口径一致；`0` 仍表示"不限"（显式选择），`>0` 可收紧。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { readMaxActiveTasks } from '../lib/config.js';
import { evaluateDispatchGate } from '../lib/dispatch-gate.js';
import { PLAN_CONFIRM_LABEL, PLAN_QUESTION_ID } from '../lib/tickets.js';

/** 指挥者 agent（gate 用它取 session id 与层级）。 */
const LEAD = { session: { id: 's-1', header: {} } };

/** 造任务记录（字段形状与真实登记册一致）。 */
function task(overrides = {}) {
  return {
    id: 't-1',
    state: 'pending',
    title: '任务',
    objective: 'objective',
    writeScopes: ['lib/auth.js'],
    owner: { sessionId: null, name: '', alive: null },
    assignment: { attempts: 0, lastActivityAt: 0, report: null },
    acceptance: [{ id: 'ac-1', text: 'done', state: 'pending' }],
    evidence: [],
    deps: [],
    ...overrides,
  };
}

/** 已确认的计划授权（gate 必须看到它才继续往下走）。 */
const MANDATE = { id: 'm-1', confirmedAt: 1, planHash: 'x', planSummary: 's' };

/** 造 N 张在跑的任务（写作用域互不重叠，避免撞其它门禁）。 */
function running(count) {
  return Array.from({ length: count }, (_, index) => task({
    id: `t-run-${index}`,
    state: 'working',
    writeScopes: [`src/area-${index}/`],
    owner: { sessionId: null, name: `lead-${index}`, alive: null },
    assignment: { attempts: 1, lastActivityAt: Date.now(), report: 'progress' },
  }));
}

/** 用真实调用形状跑一次 gate：派发一个新任务。 */
async function gate({ activeCount, maxActiveTasks }) {
  const target = task({ id: 't-new', writeScopes: ['src/new-area/'] });
  const ledger = {
    activeMandate: () => MANDATE,
    listTasks: () => [target, ...running(activeCount)],
    getTask: (id) => (id === 't-new' ? target : undefined),
  };
  return evaluateDispatchGate({
    agent: LEAD,
    name: 'subagent',
    args: {
      name: 'new-lead',
      description: '干活',
      prompt: `[ticket:t-new]\n\n任务书：${PLAN_QUESTION_ID} / ${PLAN_CONFIRM_LABEL}`,
    },
    requireMandate: true,
    requireTicket: true,
    ledger,
    availableTools: ['subagent', 'send_message', 'ask_user_question'],
    options: { maxActiveTasks },
  });
}

test('1.92.0：readMaxActiveTasks 缺省回退 6（与 schema 默认一致），0 = 不限，负数/非法回落 6', () => {
  assert.equal(readMaxActiveTasks(undefined), 6);
  assert.equal(readMaxActiveTasks(null), 6);
  assert.equal(readMaxActiveTasks(0), 0, '0 = 显式不限');
  assert.equal(readMaxActiveTasks(-5), 6, '负数笔误回落到默认值，不悄悄变成不限');
  assert.equal(readMaxActiveTasks('abc'), 6);
  assert.equal(readMaxActiveTasks(6), 6, '显式配置可收紧');
  assert.equal(readMaxActiveTasks(999), 16, '上限夹到 16（与 schema 上限一致）');
});

test('1.68.0：6 张在跑时第 7 张仍能派（上限 8 没到）', async () => {
  const decision = await gate({ activeCount: 6, maxActiveTasks: 8 });
  const reason = decision === undefined ? '' : String(decision.reason ?? '');
  assert.ok(!/上限\s*\d+/u.test(reason), `6/8 时不该因名额被拒：${reason}`);
});

test('1.68.0：8 张在跑时第 9 张被拒，且文案说明可调大', async () => {
  const decision = await gate({ activeCount: 8, maxActiveTasks: 8 });
  assert.ok(decision !== undefined, '达到上限应被拒绝');
  assert.equal(decision.kind, 'deny');
  assert.match(String(decision.reason), /上限 8/u);
  assert.match(String(decision.reason), /maxActiveTasks/u, '应告诉用户怎么调大');
});

test('1.68.0：0 = 不限，20 张在跑也不因名额被拒', async () => {
  const decision = await gate({ activeCount: 20, maxActiveTasks: 0 });
  const reason = decision === undefined ? '' : String(decision.reason ?? '');
  assert.ok(!/上限\s*\d+/u.test(reason), `不限时不该因名额被拒：${reason}`);
});
