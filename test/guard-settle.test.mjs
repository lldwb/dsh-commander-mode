/**
 * 「结算门禁」的测试（`lib/guard.js` 的 `evaluateTicketSettle`）。
 *
 * 9.0.0 起 `done` 必须同时成立四件事（契约 §9.1）：
 *
 * 1. 验收判据全部 `pass`；
 * 2. 至少一条可回查证据（`supervisor.requireEvidence: false` 可关）；
 * 3. 子树没有 `running` 行；
 * 4. 没有未完成依赖。
 *
 * 这里逐项验证"缺一项就拒、理由可执行"，以及"读不到的那一项按放行处理"的 fail-open 粒度。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { evaluateTicketSettle, evaluateTaskWrite } from '../lib/guard.js';
import { resetSlowSessions } from '../lib/with-timeout.js';
import { LEAD, TEAMMATE } from './helpers.mjs';

const SESSION = 'session-lead';

/** 判定为"拒绝"并返回理由。 */
function denyReason(decision) {
  assert.ok(decision !== undefined, '应当被拒绝，实际放行了');
  assert.equal(decision.kind, 'deny');
  assert.equal(typeof decision.reason, 'string');
  assert.ok(decision.reason.length > 0, '拒绝理由不能为空（它是给模型的纠正指令）');
  return decision.reason;
}

/** 断言放行（`undefined` = 放行）。 */
function allows(decision, label) {
  assert.equal(decision, undefined, `${label} 应当放行，实际被拒绝：${decision?.reason}`);
}

/** 造一条任务记录（默认四项全齐）。 */
function makeTask(overrides = {}) {
  return {
    id: 't-339',
    sessionId: SESSION,
    title: '逆向汇总',
    state: 'working',
    legacy: false,
    requires_human_confirm: false,
    owner: { sessionId: null, name: 'bm-model-lead', alive: null },
    assignment: { dispatchedAt: 1, lastActivityAt: 1, report: 'ready', ref: 'bm-model-lead' },
    acceptance: [
      { id: 'ac-1', text: '字段对齐', state: 'pass', evidenceRefs: [] },
      { id: 'ac-2', text: '用例通过', state: 'pass', evidenceRefs: [] },
    ],
    evidence: [
      { kind: 'commit', ref: 'abc1234', summary: '' },
      // 1.96.0：结算必须带独立核对小组长的 VERDICT（kind=review、ref 非空、summary 含 pass）。
      { kind: 'review', ref: 'verifier:s-1', summary: 'VERDICT t-339: pass — 证据：npm test 全绿' },
    ],
    deps: [],
    ...overrides,
  };
}

/** 造一个账本替身：`getTask` + `listTasks`。 */
function makeLedger(tasks = [makeTask()]) {
  const rows = Array.isArray(tasks) ? tasks : [tasks];
  return {
    getTask: (taskId, sessionId) => {
      const task = rows.find((row) => row.id === taskId && row.sessionId === sessionId);
      return task === undefined ? null : { ...task };
    },
    listTasks: () => rows.map((row) => ({ ...row })),
  };
}

/** 造一个 subagents 服务替身。 */
function makeSubagents(rows = []) {
  return { listDescendants: async () => rows };
}

/** 一条 child 行。 */
function childRow(path, activity = 'inactive') {
  return { kind: 'child', id: `s-${path}`, path, activity, depth: path.includes('/') ? 2 : 1 };
}

/** 跑一次 settle 判定。 */
function settle({ args = { ticket: 't-339', status: 'done' }, ledger, subagents, ...rest } = {}) {
  return evaluateTicketSettle({
    agent: LEAD,
    name: 'commander_ticket_update',
    args,
    ledger: ledger === undefined ? makeLedger() : ledger,
    subagents: subagents === undefined ? makeSubagents() : subagents,
    sessionId: SESSION,
    ...rest,
  });
}

// ------------------------------------------------------------ ① 验收判据 ---

test('① 验收未全过 → 拒绝，点名缺哪条并给出补法', async () => {
  const reason = denyReason(await settle({
    ledger: makeLedger([makeTask({
      acceptance: [
        { id: 'ac-1', text: '字段对齐', state: 'pass', evidenceRefs: [] },
        { id: 'ac-2', text: '用例通过', state: 'pending', evidenceRefs: [] },
      ],
    })]),
  }));
  assert.ok(reason.includes('ac-2'), reason);
  assert.ok(reason.includes('acceptance_results'), reason);
  assert.ok(reason.includes('不要重试'), reason);
});

test('① 完全没有验收判据 → 拒绝（空通过不算"全过"）', async () => {
  const reason = denyReason(await settle({ ledger: makeLedger([makeTask({ acceptance: [] })]) }));
  assert.ok(reason.includes('没有任何验收判据'), reason);
});

// ---------------------------------------------------------------- ② 证据 ---

test('② 没有可回查证据（只有 note）→ 拒绝；requireEvidence:false 时放行', async () => {
  const flaggedEvidence = makeTask({ evidence: [{ kind: 'note', ref: '口头说做完了' }] });
  const reason = denyReason(await settle({ ledger: makeLedger([flaggedEvidence]) }));
  assert.ok(reason.includes('可回查证据'), reason);

  allows(
    await settle({ ledger: makeLedger([flaggedEvidence]), options: { supervisor: { requireEvidence: false } } }),
    'requireEvidence=false 时跳过证据项',
  );
  // 顶层的扁平写法也认（guard 内部会用 requireEvidenceFrom 归一化）。
  allows(
    await settle({ ledger: makeLedger([flaggedEvidence]), options: { requireEvidence: false } }),
    '扁平的 requireEvidence=false 也生效',
  );
});

// ------------------------------------------------------------ ②b 核对 VERDICT ---

test('②b 只有提交证据、没有独立核对 VERDICT → 拒绝并说明怎么补', async () => {
  const reason = denyReason(await settle({
    ledger: makeLedger([makeTask({ evidence: [{ kind: 'commit', ref: 'abc1234' }] })]),
  }));
  assert.ok(reason.includes('核对'), reason);
  assert.ok(reason.includes('VERDICT'), reason);
});

test('②b review 证据但没有 VERDICT pass → 仍然拒绝', async () => {
  const reason = denyReason(await settle({
    ledger: makeLedger([makeTask({
      evidence: [
        { kind: 'commit', ref: 'abc1234' },
        { kind: 'review', ref: 'verifier:s-1', summary: 'VERDICT t-339: fail — 用例没过' },
      ],
    })]),
  }));
  assert.ok(reason.includes('VERDICT'), reason);
});

test('②b 有 VERDICT pass 的 review 证据 → 放行；requireEvidence:false 时跳过该项', async () => {
  allows(await settle(), '带核对 VERDICT');
  const noVerify = makeTask({ evidence: [{ kind: 'commit', ref: 'abc1234' }] });
  allows(
    await settle({ ledger: makeLedger([noVerify]), options: { requireEvidence: false } }),
    'requireEvidence=false 时核对项一并跳过',
  );
});

// ------------------------------------------------------------ ③ 子树 running ---

test('③ 下级还在跑 → 拒绝，点名路径并给出收齐的步骤', async () => {
  const reason = denyReason(await settle({
    subagents: makeSubagents([
      childRow('bm-model-lead', 'inactive'),
      childRow('bm-model-lead/u3-field-diff', 'running'),
    ]),
  }));
  assert.ok(reason.includes('bm-model-lead/u3-field-diff'), reason);
  assert.ok(reason.includes('send_message'), reason);
  assert.ok(reason.includes('STATUS: ready'), reason);
});

test('③ owner.name 也能匹配（assignment.ref 为空时）', async () => {
  const task = makeTask({
    assignment: { dispatchedAt: 1, lastActivityAt: 1, report: 'ready', ref: null },
    owner: { name: 'bm-model-lead' },
  });
  const reason = denyReason(await settle({
    ledger: makeLedger([task]),
    subagents: makeSubagents([childRow('bm-model-lead/x', 'running')]),
  }));
  assert.ok(reason.includes('bm-model-lead/x'), reason);
});

test('③ 路径前缀不误伤（bm-model-lead 不该命中 bm-model-lead-2）', async () => {
  allows(await settle({
    subagents: makeSubagents([
      childRow('bm-model-lead', 'inactive'),
      childRow('bm-model-lead-2/other', 'running'),
    ]),
  }), '别的子树还在跑');
});

test('③ 读不到 subagents / 快照抛错 → 只跳过子树项，其余项照常判', async () => {
  allows(await settle({ subagents: undefined }), '没有 subagents 且其余三项齐');
  allows(await settle({ subagents: { listDescendants: async () => { throw new Error('boom'); } } }), '子树读取抛错');
  // 但验收没过时仍然拦得住（fail-open 只针对读不到的那一项）。
  denyReason(await settle({
    subagents: undefined,
    ledger: makeLedger([makeTask({ acceptance: [{ id: 'ac-9', text: 'x', state: 'pending' }] })]),
  }));
});

// ---------------------------------------------------------------- ④ 依赖 ---

test('④ 依赖未完成 → 拒绝并点名 t-N（state）', async () => {
  const dep = makeTask({ id: 't-100', state: 'working', assignment: { dispatchedAt: 1, lastActivityAt: 1, report: 'progress' } });
  const task = makeTask({ deps: ['t-100'] });
  const reason = denyReason(await settle({ ledger: makeLedger([task, dep]) }));
  assert.ok(reason.includes('t-100'), reason);
  assert.ok(reason.includes('working'), reason);
});

test('④ 读不到任务列表时按 deps 逐条读依赖，仍然判得出来', async () => {
  const dep = makeTask({ id: 't-100', state: 'queued' });
  const task = makeTask({ deps: ['t-100'] });
  const ledger = {
    getTask: (taskId) => (taskId === 't-339' ? { ...task } : (taskId === 't-100' ? { ...dep } : null)),
  };
  const reason = denyReason(await settle({ ledger }));
  assert.ok(reason.includes('t-100'), reason);
});

// ------------------------------------------------------------ 放行场景 ---

test('四项全齐 → 放行（可以结算）', async () => {
  allows(await settle(), '四项全齐');
});

test('cancelled 是放弃，不拦；六态回报也不拦', async () => {
  for (const status of ['cancelled', 'progress', 'ready', 'blocked', 'failed', 'waiting']) {
    allows(await settle({ args: { ticket: 't-339', status } }), `status=${status} 不是结算 done`);
  }
});

test('大小写不敏感（DONE 也要按 done 判）', async () => {
  const reason = denyReason(await settle({
    args: { ticket: 't-339', status: 'DONE' },
    ledger: makeLedger([makeTask({ acceptance: [{ id: 'ac-1', text: 'x', state: 'pending' }] })]),
  }));
  assert.ok(reason.length > 0);
});

test('子级（小组长）结算自己的活不归这条管', async () => {
  allows(await settle({
    agent: TEAMMATE,
    ledger: makeLedger([makeTask({ acceptance: [] })]),
  }), '子级调用');
});

test('已经结算过的任务 → 放行（终态不再改，交给工具层原样返回）', async () => {
  allows(await settle({ ledger: makeLedger([makeTask({ state: 'done' })]) }), '终态任务');
});

// -------------------------------------------------------- 读不到 → 放行 ---

test('读不到核心事实（账本 / 身份 / 任务）→ 放行（门禁不能卡住收尾）', async () => {
  allows(await settle({ ledger: null }), '没有 ledger');
  allows(await settle({ sessionId: undefined }), '没有 sessionId');
  allows(await settle({ name: 'team_task_update' }), '别的工具');
  allows(await settle({ args: { status: 'done' } }), '没给 ticket id');
  allows(await settle({ ledger: makeLedger([makeTask({ id: 't-999' })]) }), '任务查不到');
  allows(await settle({ ledger: { getTask: () => { throw new Error('boom'); } } }), '账本读取抛错');
  allows(await settle({ ledger: makeLedger([makeTask({ id: 't-1' })]) }), '任务 id 不匹配');
});

test('assignments.ref / owner.name 都没有时，子树项不判（仍然可以结算）', async () => {
  const task = makeTask({ assignment: { dispatchedAt: 1, lastActivityAt: 1, report: 'ready', ref: null }, owner: { name: '' } });
  allows(await settle({ ledger: makeLedger([task]), subagents: makeSubagents([childRow('anyone/x', 'running')]) }), '没有 owner 可核对');
});

test('空字符串 ref 被跳过（不会因为空串匹配到所有路径）', async () => {
  const task = makeTask({ assignment: { dispatchedAt: 1, lastActivityAt: 1, report: 'ready', ref: '   ' }, owner: { name: '' } });
  allows(await settle({ ledger: makeLedger([task]), subagents: makeSubagents([childRow('anyone/x', 'running')]) }), '没有有效 ref');
});

// -------------------------------------------------- evaluateTaskWrite（纯谓词） ---

test('evaluateTaskWrite：done 缺验收/证据/依赖时逐项列出，全齐则放行', () => {
  const failing = makeTask({
    acceptance: [{ id: 'ac-2', text: '中文不串码', state: 'pending', evidenceRefs: [] }],
    evidence: [],
    deps: ['t-0'],
  });
  const task0 = makeTask({ id: 't-0', state: 'working' });
  const decision = evaluateTaskWrite({ task: failing, targetState: 'done', tasks: [failing, task0], options: {} });
  assert.ok(decision !== undefined);
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.reason.includes('ac-2'), decision.reason);
  assert.ok(decision.reason.includes('可回查证据'), decision.reason);
  assert.ok(decision.reason.includes('t-0'), decision.reason);

  const ok = makeTask();
  assert.equal(evaluateTaskWrite({ task: ok, targetState: 'done', tasks: [ok], options: {} }), undefined);
  // 读不到任务记录 → 放行（谓词没有事实可判）。
  assert.equal(evaluateTaskWrite({ task: null, targetState: 'done', tasks: [], options: {} }), undefined);
});

// ------------------------------------------------ 9.0.1：子树读取超时保护 ---

test('9.0.1：子树读取超时 → 该项按「读不到不拦」处理，且冷却期内不再重试', async () => {
  // 现场：大工程的会话树有 840+ 会话 / 760MB 日志，listDescendants 对冷子会话整读日志，
  // 实测一次 commander_ticket_update(done) 花了 67 秒——表现就是「会话被堵住」。
  // 门禁是辅助判定：超时按读不到处理（本项不拦），并记住该会话很慢，冷却期内直接跳过。
  resetSlowSessions();
  try {
    const never = { listDescendants: () => new Promise(() => {}) };
    const started = Date.now();
    allows(await settle({ ledger: makeLedger([makeTask()]), subagents: never }), '子树读取超时');
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 5000, `不应被 listDescendants 卡住（实际 ${elapsed}ms）`);

    // 第二次调用：冷却期内应立刻返回（不再付超时）。
    const startedAgain = Date.now();
    allows(await settle({ ledger: makeLedger([makeTask()]), subagents: never }), '冷却期内跳过');
    const secondElapsed = Date.now() - startedAgain;
    assert.ok(secondElapsed < 500, `冷却期内应立刻返回（实际 ${secondElapsed}ms）`);
  } finally {
    resetSlowSessions();
  }
});
