/**
 * 「监督器规则」的测试（`lib/supervisor-rules.js`）。
 *
 * 契约要求：12 条规则都有**确定性**单测；纯函数不读 `Date.now`、无 I/O；wake/notify 有预算与冷却。
 *
 * 这里刻意**不 mock 任何服务**：规则层只接受事实快照，测试直接把快照摆出来。这样每个用例
 * 都能回答"给定这组事实，监督器会做什么"，而不是"给定这组 mock 调用，代码走了哪条分支"。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SUPERVISOR_RULE_CODES,
  SUPERVISOR_WAKE_BUDGET,
  evaluateSupervisorRules,
  evaluateTaskWriteGate,
  isTaskStale,
  isValidTransition,
  minTaskStateSet,
} from '../lib/supervisor-rules.js';

const MIN = 60 * 1000;
const NOW = 100 * MIN;

/** 造一条完整任务记录（默认：working、有 owner、刚派发）。 */
function makeTask(overrides = {}) {
  return {
    id: 't-1',
    sessionId: 'session-a',
    title: '实现导出功能',
    objective: '用户要能导出 CSV',
    state: 'working',
    legacy: false,
    requires_human_confirm: false,
    owner: { sessionId: null, name: 'export-lead', alive: null },
    assignment: {
      dispatchedAt: NOW - 30 * MIN,
      lastActivityAt: NOW - 30 * MIN,
      // 1.59.0：默认标记为"有进展"，否则会先命中「单回合静默」分支；
      // 专门测单回合静默的用例会显式把它改回 null/attempts=1。
      report: 'progress',
      reportSummary: '',
      question: '',
      attempts: 1,
      ref: 'export-lead',
    },
    acceptance: [{ id: 'ac-1', text: '能导出 CSV', state: 'pass', evidenceRefs: [] }],
    evidence: [{ kind: 'commit', ref: 'abc1234', summary: '' }],
    deps: [],
    writeScopes: ['src/'],
    nextAction: '',
    blocker: null,
    createdAt: NOW - 60 * MIN,
    updatedAt: NOW - 30 * MIN,
    ...overrides,
  };
}

/** 造一份规则输入。 */
function makeInput(overrides = {}) {
  return {
    now: NOW,
    sessionId: 'session-a',
    config: {},
    agent: { idle: false, turnRunning: true, depth: 0 },
    tasks: [makeTask()],
    sources: {},
    runtime: {},
    ...overrides,
  };
}

/** 取某个 code 的动作。 */
function actionsOf(result, code) {
  return result.actions.filter((action) => action.code === code);
}

/** 一个记录型 dedupe（`lastAt` 从表里查）。 */
function makeDedupe(entries = {}) {
  return { lastAt: (key) => entries[key] };
}

test('规则清单：12 条 code 与契约顺序一致', () => {
  assert.deepEqual([...SUPERVISOR_RULE_CODES], [
    'task-stale',
    'task-claimed-idle',
    'task-ready-unverified',
    'task-done-without-evidence',
    'task-drift',
    'task-dep-blocked',
    'waiting-person-digest',
    'idle-open-work',
    'goal-progress-stalled',
    'goal-completable',
    'orphan-attention',
    'evidence-suspect',
  ]);
  assert.equal(SUPERVISOR_WAKE_BUDGET, 3);
});

// ------------------------------------------------------------ 规则 1 ---

test('规则 1 task-stale：working 超过阈值 → wake，点名 owner 与空闲分钟', () => {
  const result = evaluateSupervisorRules(makeInput());
  const actions = actionsOf(result, 'task-stale');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].kind, 'wake');
  assert.equal(actions[0].severity, 'warn');
  assert.equal(actions[0].dedupeKey, 'task-stale:t-1');
  assert.deepEqual(actions[0].taskIds, ['t-1']);
  assert.ok(actions[0].text.includes('30 分钟'), actions[0].text);
  assert.ok(actions[0].text.includes('export-lead'), actions[0].text);
  // 1.64.0：夹具已回报过（report='progress'）→ 走心跳文案：要求它回报，而不是让指挥官催办/自查。
  // 1.97.0：回报通道是执行者窄工具 commander_ticket_report（没有该工具时退化为回 STATUS 文本）。
  assert.ok(actions[0].text.includes('commander_ticket_report'), actions[0].text);
  assert.ok(actions[0].text.includes('心跳'), actions[0].text);
});

test('规则 1：没到阈值 / level 不对 / legacy 任务都不触发', () => {
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    tasks: [makeTask({ assignment: { ...makeTask().assignment, lastActivityAt: NOW - MIN } })],
  })), 'task-stale').length, 0);
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    tasks: [makeTask({ state: 'queued' })],
  })), 'task-stale').length, 0);
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    tasks: [makeTask({ legacy: true })],
  })), 'task-stale').length, 0);
});

test('规则 1：连续 2 次催办仍无活动 → 升级为 notify + critical', () => {
  const result = evaluateSupervisorRules(makeInput({
    tasks: [makeTask({ assignment: { ...makeTask().assignment, attempts: 2 } })],
  }));
  const [action] = actionsOf(result, 'task-stale');
  assert.equal(action.kind, 'notify');
  assert.equal(action.severity, 'critical');
  assert.ok(action.text.includes('标 `blocked`'), action.text);
});

test('规则 1：冷却窗口内不重复发（dedupe.lastAt 命中）', () => {
  const result = evaluateSupervisorRules(makeInput({
    dedupe: makeDedupe({ 'task-stale:t-1': NOW - MIN }),
  }));
  assert.equal(actionsOf(result, 'task-stale').length, 0);
});

// ------------------------------------------------------------ 规则 2 ---

test('规则 2 task-claimed-idle：owner 及其子树全 inactive → 冷唤醒', () => {
  const result = evaluateSupervisorRules(makeInput({
    sources: {
      members: [
        { path: 'export-lead', activity: 'inactive', depth: 1 },
        { path: 'export-lead/parser', activity: 'inactive', depth: 1 },
      ],
    },
  }));
  const [action] = actionsOf(result, 'task-claimed-idle');
  assert.ok(action !== undefined);
  assert.equal(action.kind, 'wake');
  assert.ok(action.text.includes('session_resume_subagents'), action.text);
});

test('规则 2：有 running 下级 / 成员快照读不到 / owner 不在快照里 → 不判', () => {
  const running = [
    { path: 'export-lead', activity: 'inactive', depth: 1 },
    { path: 'export-lead/parser', activity: 'running', depth: 1 },
  ];
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ sources: { members: running } })), 'task-claimed-idle').length, 0);
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ sources: {} })), 'task-claimed-idle').length, 0);
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    sources: { members: [{ path: 'other-lead', activity: 'inactive', depth: 1 }] },
  })), 'task-claimed-idle').length, 0);
  // 路径前缀不能误伤（export-lead 不该命中 export-lead-2）。
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    sources: { members: [{ path: 'export-lead-2', activity: 'inactive', depth: 1 }] },
  })), 'task-claimed-idle').length, 0);
});

// ------------------------------------------------------------ 规则 3 ---

test('规则 3 task-ready-unverified：报 ready 但验收未过 → wake（空闲时真的叫醒它补最后一段）', () => {
  const result = evaluateSupervisorRules(makeInput({
    tasks: [makeTask({
      state: 'waiting_person',
      assignment: { ...makeTask().assignment, report: 'ready' },
      acceptance: [
        { id: 'ac-1', text: '能导出', state: 'pass', evidenceRefs: [] },
        { id: 'ac-2', text: '中文不串码', state: 'pending', evidenceRefs: [] },
      ],
    })],
  }));
  const [action] = actionsOf(result, 'task-ready-unverified');
  assert.ok(action !== undefined);
  assert.equal(action.kind, 'wake');
  assert.ok(action.text.includes('ac-2'), action.text);
  assert.ok(action.text.includes('独立验证者'), action.text);
});

test('规则 3：验收全过且有证据 → 不报', () => {
  const result = evaluateSupervisorRules(makeInput({
    tasks: [makeTask({
      state: 'waiting_person',
      assignment: { ...makeTask().assignment, report: 'ready' },
      acceptance: [{ id: 'ac-1', text: '能导出', state: 'pass', evidenceRefs: [] }],
      evidence: [{ kind: 'test', ref: 'node --test' }],
    })],
  }));
  assert.equal(actionsOf(result, 'task-ready-unverified').length, 0);
});

// ------------------------------------------------------ 规则 4 / 6（gate） ---

test('规则 4 task-done-without-evidence：done 缺验收 → deny，理由可执行', () => {
  const decision = evaluateTaskWriteGate({
    task: makeTask({ acceptance: [{ id: 'ac-1', text: '能导出', state: 'pending', evidenceRefs: [] }] }),
    targetState: 'done',
    tasks: [makeTask()],
    options: {},
  });
  assert.ok(decision !== undefined);
  assert.equal(decision.kind, 'deny');
  assert.equal(decision.code, 'task-done-without-evidence');
  assert.ok(decision.reason.includes('ac-1'), decision.reason);
  assert.ok(decision.reason.includes('acceptance_results'), decision.reason);
});

test('规则 4：done 无任何可回查证据 → deny；requireEvidence:false 跳过本项', () => {
  const task = makeTask({
    acceptance: [{ id: 'ac-1', text: '能导出', state: 'pass', evidenceRefs: [] }],
    evidence: [{ kind: 'note', ref: '口头说做完了' }],
  });
  const denied = evaluateTaskWriteGate({ task, targetState: 'done', tasks: [task], options: {} });
  assert.ok(denied !== undefined);
  assert.ok(denied.reason.includes('可回查证据'), denied.reason);

  const allowed = evaluateTaskWriteGate({ task, targetState: 'done', tasks: [task], options: { requireEvidence: false } });
  assert.equal(allowed, undefined);
  // 嵌套写法（agent.js 传整份 options）也认。
  const nested = evaluateTaskWriteGate({ task, targetState: 'done', tasks: [task], options: { supervisor: { requireEvidence: false } } });
  assert.equal(nested, undefined);
});

test('规则 4：四件都齐 → 放行', () => {
  const task = makeTask();
  assert.equal(evaluateTaskWriteGate({ task, targetState: 'done', tasks: [task], options: {} }), undefined);
});

test('规则 6 task-dep-blocked：done 有未完成依赖 → deny 点名依赖；working 派发同样拦', () => {
  const dep = makeTask({ id: 't-0', state: 'working' });
  const task = makeTask({ deps: ['t-0'] });
  const doneDecision = evaluateTaskWriteGate({ task, targetState: 'done', tasks: [task, dep], options: {} });
  assert.ok(doneDecision !== undefined);
  assert.equal(doneDecision.code, 'task-done-without-evidence');
  assert.ok(doneDecision.reason.includes('t-0'), doneDecision.reason);

  const workingDecision = evaluateTaskWriteGate({ task, targetState: 'working', tasks: [task, dep], options: {} });
  assert.ok(workingDecision !== undefined);
  assert.equal(workingDecision.code, 'task-dep-blocked');
  assert.ok(workingDecision.reason.includes('t-0'), workingDecision.reason);
});

test('规则 6：legacy 任务未确认 → 拒绝派发；确认后放行', () => {
  const legacy = makeTask({ state: 'queued', legacy: true, requires_human_confirm: true });
  const denied = evaluateTaskWriteGate({ task: legacy, targetState: 'working', tasks: [legacy], options: {} });
  assert.ok(denied !== undefined);
  assert.ok(denied.reason.includes('confirmed_by_user'), denied.reason);
  const confirmed = { ...legacy, requires_human_confirm: false };
  assert.equal(evaluateTaskWriteGate({ task: confirmed, targetState: 'working', tasks: [confirmed], options: {} }), undefined);
});

// ------------------------------------------------------------ 规则 5 ---

test('规则 5 task-drift：有 drift 事实 → 一条 record 动作（不 waking）', () => {
  const result = evaluateSupervisorRules(makeInput({
    drift: [{ taskId: 't-1', field: 'state', local: 'working', board: 'pending' }],
  }));
  const [action] = actionsOf(result, 'task-drift');
  assert.ok(action !== undefined);
  assert.equal(action.kind, 'record');
  assert.ok(action.text.includes('t-1'), action.text);
});

test('规则 5：没有 drift 不产出动作', () => {
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ drift: [] })), 'task-drift').length, 0);
});

// ------------------------------------------------------------ 规则 7 ---

test('规则 7 waiting-person-digest：需要拍板的任务合并成一条 notify（窗口外）', () => {
  const result = evaluateSupervisorRules(makeInput({
    tasks: [
      makeTask({ id: 't-1', state: 'blocked', blocker: { code: 'perm', message: '需要管理员权限', since: 1 } }),
      makeTask({ id: 't-2', state: 'failed', assignment: { ...makeTask().assignment, question: '要重派还是放弃？' } }),
      makeTask({ id: 't-3', state: 'working' }),
    ],
  }));
  const actions = actionsOf(result, 'waiting-person-digest');
  assert.equal(actions.length, 1, '多条必须合并成一条');
  assert.equal(actions[0].kind, 'notify');
  assert.deepEqual(actions[0].taskIds, ['t-1', 't-2']);
  assert.ok(actions[0].text.includes('需要管理员权限'), actions[0].text);
  assert.ok(actions[0].text.includes('要重派还是放弃？'), actions[0].text);
});

test('规则 7：摘要窗口内改成 context（不打扰，只在上下文里出现）', () => {
  const result = evaluateSupervisorRules(makeInput({
    tasks: [makeTask({ id: 't-1', state: 'blocked' })],
    runtime: { lastAttentionDigestAt: NOW - MIN },
  }));
  const [action] = actionsOf(result, 'waiting-person-digest');
  assert.equal(action.kind, 'context');
});

test('规则 7：waiting_person 但没有问题也没有 ready → 不算需要拍板（不误报）', () => {
  const result = evaluateSupervisorRules(makeInput({
    tasks: [makeTask({ id: 't-1', state: 'waiting_person', assignment: { ...makeTask().assignment, report: 'progress', question: '' } })],
  }));
  assert.equal(actionsOf(result, 'waiting-person-digest').length, 0);
});

// ------------------------------------------------------------ 规则 8 ---

test('规则 8 idle-open-work：空闲 + 无下级在跑 + 有可推进任务 → wake，带议程', () => {
  const result = evaluateSupervisorRules(makeInput({
    agent: { idle: true, turnRunning: false, depth: 0 },
    tasks: [makeTask({ id: 't-2', state: 'queued', owner: { name: '' }, assignment: { ...makeTask().assignment, dispatchedAt: null }, nextAction: '先写测试' })],
    runtime: { lastActivityAt: NOW - 2 * MIN },
    // 1.97.0：只有「读到了成员快照」才敢说"没有下级在跑"；空数组 = 确实没有下级。
    sources: { members: [] },
  }));
  const [action] = actionsOf(result, 'idle-open-work');
  assert.ok(action !== undefined);
  assert.equal(action.kind, 'wake');
  assert.ok(action.text.includes('t-2'), action.text);
  assert.ok(action.text.includes('先写测试'), action.text);
});

test('规则 8：宽限内 / 有下级在跑 / 有回合在跑 / 没活 / 活动时间未知 → 都不触发', () => {
  const task = makeTask({ state: 'queued' });
  const base = {
    agent: { idle: true, turnRunning: false, depth: 0 },
    tasks: [task],
    runtime: { lastActivityAt: NOW - 2 * MIN },
  };
  // 宽限内（90 秒）
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ ...base, runtime: { lastActivityAt: NOW - 10 * 1000 } })), 'idle-open-work').length, 0);
  // 有下级在跑
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ ...base, sources: { members: [{ path: 'x', activity: 'running' }] } })), 'idle-open-work').length, 0);
  // 回合在跑
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ ...base, agent: { idle: true, turnRunning: true, depth: 0 } })), 'idle-open-work').length, 0);
  // 没有可推进任务（全是等用户的）
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ ...base, tasks: [makeTask({ state: 'waiting_person' })] })), 'idle-open-work').length, 0);
  // 空闲时间未知（刚启动）
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ ...base, runtime: { lastActivityAt: 0 } })), 'idle-open-work').length, 0);
});

test('1.97.0 规则 8：成员快照读不到（undefined）≠ 没有下级在跑 → 不产出误判提醒', () => {
  // 现场 session-3d42f633：17:20:47 注入「没有下级在跑，不会有完成通知来叫醒你」，
  // 但 upstreamquota-lead 当时正在跑（17:29:24 才结束）——慢会话 listDescendants 超时
  // 会让 sources.members 变成 undefined，旧代码把"未知"当成了"没有下级"。
  const task = makeTask({ state: 'queued' });
  const base = {
    agent: { idle: true, turnRunning: false, depth: 0 },
    tasks: [task],
    runtime: { lastActivityAt: NOW - 2 * MIN },
  };
  const unknown = evaluateSupervisorRules(makeInput({ ...base, sources: {} }));
  assert.equal(actionsOf(unknown, 'idle-open-work').length, 0);
  // 不产出该提醒，自然也不会出现"没有下级在跑"这句误判文本
  assert.equal(unknown.actions.some((action) => typeof action.text === 'string' && action.text.includes('没有下级在跑')), false);
  // 对照组：明确读到「空数组」= 确实没有下级 → 仍然提醒（功能没有退化）
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ ...base, sources: { members: [] } })), 'idle-open-work').length, 1);
});

// ------------------------------------------------------------ 规则 9 ---

test('规则 9 goal-progress-stalled：active 且连续 3 轮无变化 → context 建议 blocked', () => {
  const result = evaluateSupervisorRules(makeInput({
    sources: { goal: { id: 'g-1', phase: 'active', objective: '把导出功能做完' } },
    runtime: { goalMonitor: { goalId: 'g-1', unchangedRounds: 3 } },
  }));
  const [action] = actionsOf(result, 'goal-progress-stalled');
  assert.ok(action !== undefined);
  assert.equal(action.kind, 'context');
  assert.ok(action.text.includes('update_goal'), action.text);
  assert.ok(action.text.includes('blocked'), action.text);
});

test('规则 9：未到 3 轮 / goal 不是 active → 不报', () => {
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    sources: { goal: { id: 'g-1', phase: 'active' } },
    runtime: { goalMonitor: { goalId: 'g-1', unchangedRounds: 2 } },
  })), 'goal-progress-stalled').length, 0);
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    sources: { goal: { id: 'g-1', phase: 'blocked' } },
    runtime: { goalMonitor: { goalId: 'g-1', unchangedRounds: 5 } },
  })), 'goal-progress-stalled').length, 0);
});

// ----------------------------------------------------------- 规则 10 ---

test('规则 10 goal-completable：目标下全部任务 done 且证据齐 → context 建议 complete', () => {
  const done = makeTask({ id: 't-1', state: 'done', acceptance: [{ id: 'ac-1', text: '导出', state: 'pass', evidenceRefs: [] }] });
  const result = evaluateSupervisorRules(makeInput({
    tasks: [done],
    sources: { goal: { id: 'g-1', phase: 'active', objective: '导出' } },
  }));
  const [action] = actionsOf(result, 'goal-completable');
  assert.ok(action !== undefined);
  assert.equal(action.kind, 'context');
  assert.ok(action.text.includes('complete'), action.text);
});

test('规则 10：还有未完成任务 / 没有任务 → 不报', () => {
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    tasks: [makeTask({ state: 'working' })],
    sources: { goal: { id: 'g-1', phase: 'active' } },
  })), 'goal-completable').length, 0);
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    tasks: [],
    sources: { goal: { id: 'g-1', phase: 'active' } },
  })), 'goal-completable').length, 0);
});

test('minTaskStateSet：全终态且 done 有证据才为真', () => {
  const doneOk = makeTask({ state: 'done' });
  const cancelled = makeTask({ id: 't-2', state: 'cancelled' });
  assert.equal(minTaskStateSet([doneOk, cancelled]), true);
  assert.equal(minTaskStateSet([doneOk, makeTask({ id: 't-3', state: 'working' })]), false);
  assert.equal(minTaskStateSet([makeTask({ state: 'done', evidence: [], acceptance: [] })]), false);
  assert.equal(minTaskStateSet([]), false);
});

// ----------------------------------------------------------- 规则 11 ---

test('规则 11 orphan-attention：blocked 跨 2 轮未变 → 一次 notify（用户摘要）', () => {
  const result = evaluateSupervisorRules(makeInput({
    tasks: [makeTask({ id: 't-1', state: 'blocked', blocker: { code: 'x', message: '等接口权限', since: 5 } })],
    runtime: { blockerRounds: { 't-1': 2 } },
  }));
  const [action] = actionsOf(result, 'orphan-attention');
  assert.ok(action !== undefined);
  assert.equal(action.kind, 'notify');
  assert.ok(action.text.includes('等接口权限'), action.text);
});

test('规则 11：只跨 1 轮 / 不是 blocked → 不报', () => {
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    tasks: [makeTask({ id: 't-1', state: 'blocked' })],
    runtime: { blockerRounds: { 't-1': 1 } },
  })), 'orphan-attention').length, 0);
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({
    runtime: { blockerRounds: { 't-1': 9 } },
  })), 'orphan-attention').length, 0);
});

// ----------------------------------------------------------- 规则 12 ---

test('规则 12 evidence-suspect：证据回查失败 → 降级重验，理由带原因', () => {
  const result = evaluateSupervisorRules(makeInput({
    tasks: [makeTask({
      state: 'waiting_person',
      assignment: { ...makeTask().assignment, report: 'ready' },
    })],
    evidenceChecks: [{ taskId: 't-1', ok: false, reason: 'commit abc1234 不存在' }],
  }));
  const [action] = actionsOf(result, 'evidence-suspect');
  assert.ok(action !== undefined);
  assert.equal(action.kind, 'wake');
  assert.equal(action.severity, 'critical');
  assert.ok(action.text.includes('commit abc1234 不存在'), action.text);
  assert.ok(action.text.includes('working'), action.text);
});

test('规则 12：ok 为 true / null（无法判定）/ 没有核查结果 → 都不报', () => {
  const task = makeTask({ state: 'waiting_person', assignment: { ...makeTask().assignment, report: 'ready' } });
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ tasks: [task], evidenceChecks: [{ taskId: 't-1', ok: true }] })), 'evidence-suspect').length, 0);
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ tasks: [task], evidenceChecks: [{ taskId: 't-1', ok: null }] })), 'evidence-suspect').length, 0);
  assert.equal(actionsOf(evaluateSupervisorRules(makeInput({ tasks: [task] })), 'evidence-suspect').length, 0);
});

// ---------------------------------------------------------------- 预算 ---

test('预算：一次评估最多 3 条 wake/notify，其余降级为 context（严重度优先）', () => {
  const tasks = [
    // 3 条 critical（evidence-suspect）+ 3 条 warn（task-stale）
    makeTask({ id: 't-1', state: 'waiting_person', assignment: { ...makeTask().assignment, report: 'ready' } }),
    makeTask({ id: 't-2', state: 'waiting_person', assignment: { ...makeTask().assignment, report: 'ready' } }),
    makeTask({ id: 't-3', state: 'waiting_person', assignment: { ...makeTask().assignment, report: 'ready' } }),
    makeTask({ id: 't-4' }),
    makeTask({ id: 't-5' }),
    makeTask({ id: 't-6' }),
  ];
  const result = evaluateSupervisorRules(makeInput({
    tasks,
    evidenceChecks: [
      { taskId: 't-1', ok: false },
      { taskId: 't-2', ok: false },
      { taskId: 't-3', ok: false },
    ],
  }));
  const loud = result.actions.filter((action) => action.kind === 'wake' || action.kind === 'notify');
  assert.equal(loud.length, SUPERVISOR_WAKE_BUDGET);
  assert.ok(loud.every((action) => action.code === 'evidence-suspect'), '严重度高的先留下');
  const downgraded = result.actions.filter((action) => action.kind === 'context');
  assert.ok(downgraded.length >= 3, '降级的动作仍留在 context 里');
});

// ------------------------------------------------------------ 确定性 ---

test('确定性：同样的输入必得同样的输出（不读 Date.now）', () => {
  const input = makeInput({
    tasks: [makeTask({ id: 't-1' }), makeTask({ id: 't-2', state: 'blocked' })],
    sources: { goal: { id: 'g-1', phase: 'active' } },
    runtime: { goalMonitor: { gap: 0, unchangedRounds: 3 } },
  });
  const original = Date.now;
  try {
    Date.now = () => 1;
    const first = evaluateSupervisorRules(input);
    Date.now = () => 9_999_999_999;
    const second = evaluateSupervisorRules(input);
    assert.deepEqual(first, second);
  } finally {
    Date.now = original;
  }
});

test('统计：evaluated = 任务数，byCode 按实际产出的动作计数', () => {
  const result = evaluateSupervisorRules(makeInput({ tasks: [makeTask({ id: 't-1' }), makeTask({ id: 't-2' })] }));
  assert.equal(result.stats.evaluated, 2);
  assert.equal(result.stats.byCode['task-stale'], 2);
  assert.equal(result.stats.byCode['task-drift'], undefined);
});

test('纯函数：不修改输入对象', () => {
  const input = makeInput();
  const snapshot = JSON.parse(JSON.stringify(input));
  evaluateSupervisorRules(input);
  assert.deepEqual(input, snapshot);
});

// ------------------------------------------------ 其它导出：迁移合法性 ---

test('isTaskStale：委托登记册的判据（阈值内/外、无活动时间）', () => {
  assert.equal(isTaskStale(makeTask(), NOW, 12 * MIN), true);
  assert.equal(isTaskStale(makeTask(), NOW, 60 * MIN), false);
  assert.equal(isTaskStale(makeTask({ assignment: { ...makeTask().assignment, lastActivityAt: null, dispatchedAt: null } }), NOW, MIN), false);
  assert.equal(isTaskStale(makeTask({ state: 'queued' }), NOW, MIN), false);
});

test('isValidTransition：非终态互转与进入终态合法，终态不可再改', () => {
  assert.equal(isValidTransition('queued', 'working'), true);
  assert.equal(isValidTransition('working', 'waiting_person'), true);
  assert.equal(isValidTransition('working', 'done'), true);
  assert.equal(isValidTransition('queued', 'cancelled'), true);
  assert.equal(isValidTransition('done', 'working'), false);
  assert.equal(isValidTransition('cancelled', 'cancelled'), false);
  assert.equal(isValidTransition('nope', 'working'), false);
});

// ------------------------------------------ 1.59.0：单回合静默 ---

test('1.59.0：只派过一次、没有任何回报、静默超过 leadSilentMs → 判「单回合静默」，要求换人接管', () => {
  const task = makeTask({
    assignment: {
      ...makeTask().assignment,
      report: null,
      attempts: 1,
      lastActivityAt: NOW - 20 * MIN,
      dispatchedAt: NOW - 20 * MIN,
    },
  });
  const result = evaluateSupervisorRules(makeInput({ tasks: [task] }));
  const [action] = actionsOf(result, 'task-stale');
  assert.ok(action !== undefined, '应当命中 task-stale');
  assert.equal(action.kind, 'notify');
  assert.equal(action.severity, 'critical');
  assert.ok(action.text.includes('单回合静默'), action.text);
  assert.ok(action.text.includes('supersedes'), action.text);
  assert.ok(!action.text.includes('定向催办'), '单回合静默不该再让人去催');
});

test('1.64.0：有 progress 回报的线静默 → 按心跳超时处理（要求回报，不再是催办）', () => {
  const task = makeTask({
    assignment: { ...makeTask().assignment, report: 'progress', attempts: 1, lastActivityAt: NOW - 20 * MIN },
  });
  const result = evaluateSupervisorRules(makeInput({ tasks: [task] }));
  const [action] = actionsOf(result, 'task-stale');
  assert.ok(action !== undefined);
  assert.ok(!action.text.includes('单回合静默'), action.text);
  assert.ok(action.text.includes('心跳'), action.text);
  assert.ok(action.text.includes('commander_ticket_report'), action.text);
});
