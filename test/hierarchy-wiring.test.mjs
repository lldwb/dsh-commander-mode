/**
 * 三层指挥链门禁的**接线**测试（真实 `apply()` + `tools/pre-execute` 监听器）。
 *
 * 纯函数测试（`test/guard-hierarchy.test.mjs`）只能证明"判定对了"，证明不了：
 *
 * 1. 判定真的被**注册**在 `tools/pre-execute` 上（漏接线 = 规则没落地，纯函数全绿也没用）；
 * 2. **顺序**是对的（层级门禁排在 0.6.0 的 Mandate/工单派发门禁**之前**，所以指挥官直调
 *    `subagent_<id>` 拿到的是层级理由，而不是 Mandate 理由）；
 * 3. 开关 `delegationHierarchy: false` 真的能关掉（回退 2.x 只靠协议）；
 * 4. （5.0.0 起只有一个模式行 `agent.js`；原先的 `project-manager.js` 已并入。）
 *
 * 用 `test/helpers.mjs` 的假 ctx：它复现了 Cordis 的 `inject` 语义与
 * "依赖缺一个就不执行"的行为。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { apply as applyCommander } from '../agent.js';
import { LEAD, SUBAGENT, TEAMMATE, defaultRoster, flush, listenerOf, makeCtx, makeSettings, spyNext } from './helpers.mjs';

/**
 * 启动模式行，返回 `tools/pre-execute` 监听器与记录。
 *
 * @param {Function} apply - `agent.js` 的 `apply`。
 * @param {{ options?: object, specialists?: object[], ledger?: object }} [initial] - 配置与可选账本。
 * @returns {{ listener: Function, record: object, settings: object }} 监听器与记录。
 */
function boot(apply, initial = {}) {
  // 1.99.10：本文件测的是**派发通道**规则，与额度无关。
  // 而额度账本是进程级共享、按父会话 id 记账的 —— 同一用例里循环调多次 `subagent`
  // 会把额度吃光，后面就变成"额度拒绝"而不是"通道规则拒绝"，断言失去意义。
  // 所以这里把小组长上限设成 0（= 不限），让额度门禁完全不介入。
  const settings = makeSettings({
    options: { maxTeammates: 0, ...(initial.options ?? {}) },
    specialists: initial.specialists ?? defaultRoster(),
  });
  const made = makeCtx({ settings });
  if (initial.ledger !== undefined) {
    // 账本服务不在 helpers 的默认服务集里：用 ctx.get 的包装注入（必须在 apply 之前，
    // 因为 apply 内部的 ctx.inject 会在调用时捕获 ctx.get）。
    const baseGet = made.ctx.get;
    made.ctx.get = (name) => (name === 'commanderLedger' ? initial.ledger : baseGet(name));
  }
  apply(made.ctx);
  return { listener: listenerOf(made.record, 'tools/pre-execute'), record: made.record, settings };
}

/** 跑一次 pre-execute，返回决策。 */
async function decide(listener, name, agent, args) {
  const { next, calls } = spyNext({ kind: 'allow' });
  const decision = await listener({ name, agent, arguments: args }, next);
  return { decision, nextCalls: calls.count };
}

/** 断言被拒，并返回理由。 */
function assertDenied(result, label) {
  assert.ok(result.decision !== undefined, `${label} 应当被拒绝`);
  assert.equal(result.decision.kind, 'deny');
  assert.equal(result.nextCalls, 0, '拒绝时不该调用 next');
  assert.ok(result.decision.reason.length > 0, '拒绝理由不能为空');
  return result.decision.reason;
}

/** 断言放行（放行必须走 next，不能自己返回 allow）。 */
function assertAllowed(result, label) {
  assert.deepEqual(result.decision, { kind: 'allow' }, `${label} 应当放行`);
  assert.equal(result.nextCalls, 1, '放行时必须调用 next（否则会短路后面的监听器）');
}

// ------------------------------------------------ 指挥者模式行（agent.js） ---

test('指挥者模式：Lead 改任务板进展被拒、reassign 也被拒、edit/delete 放行', async () => {
  const { listener } = boot(applyCommander);

  for (const action of ['claim', 'release', 'complete', 'reopen', 'set_dependencies']) {
    const reason = assertDenied(
      await decide(listener, 'team_task_update', LEAD, { action, task_id: 'task-1' }),
      `Lead 的 team_task_update ${action}`,
    );
    assert.ok(reason.includes('小组长'), `${action} 的拒因应点名小组长：${reason}`);
    assert.ok(reason.includes('send_message') || reason.includes('reassign'), `${action} 的拒因应给出可执行出路：${reason}`);
  }

  // 1.72.0：reassign 改为**拒绝** —— 它要把 owner 名字解析成 session id（遍历子会话树），
  // 实测 p50 35 秒 / 最长 464 秒，回合期间用户什么都发不进来（session-8ec2b056 就是这么"卡住"的）。
  const reassignReason = assertDenied(
    await decide(listener, 'team_task_update', LEAD, { action: 'reassign', task_id: 'task-1' }),
    'Lead 的 team_task_update reassign',
  );
  assert.ok(reassignReason.includes('subagent'), reassignReason);
  // 3.0.0：工单工具已删除，出路改为「send_message / subagent / 时间线」。
  assert.equal(reassignReason.includes('commander_ticket_update'), false, '不应再点名已删除的工单工具');
  assert.ok(reassignReason.includes('send_message'), reassignReason);

  for (const action of ['edit', 'delete']) {
    assertAllowed(
      await decide(listener, 'team_task_update', LEAD, { action }),
      `Lead 的 team_task_update ${action}`,
    );
  }
});

test('指挥者模式：Lead 直接派一次性专家被拒，workflow 也被拒（7.0.0 硬通道门禁）', async () => {
  const { listener } = boot(applyCommander);

  // 6.0.0：被拦的只剩**名册生成的一次性专家工具**（`subagent_<id>`）。`subagent` /
  // `subagent_fork` 是建小组长的 Team 通道（旧 Team 的 `spawn_teammate` 已随 rc.2 移除），
  // 对指挥官放行 —— 它们不再算"一次性专家工具"。
  for (const name of ['subagent_architect', 'subagent_implementer']) {
    const reason = assertDenied(
      await decide(listener, name, LEAD, { task: '实现 X' }),
      `Lead 调 ${name}`,
    );
    assert.ok(reason.includes('小组长'), `${name} 的拒因应点名小组长：${reason}`);
    assert.ok(reason.includes('subagent'), `${name} 的拒因应给出 subagent 出路：${reason}`);
    // 拒因可以**泛指** `subagent_<id>`（"由小组长使用，你不要调用"），但不能教它去调具体工具。
    assert.ok(!reason.includes(`2) 用 \`${name}\``), `${name} 的拒因不应教直调：${reason}`);
  }

  // 7.0.0：`workflow` 也不再是指挥官的通道（用户硬要求「不能另辟蹊径开子智能体」）。
  // 拒因必须给出恢复阶梯（建小组长 + 不要换通道）。
  for (const name of ['workflow', 'commander_worker_spawn', 'commander_worker_send', 'commander_worker_status', 'commander_worker_stop']) {
    const reason = assertDenied(await decide(listener, name, LEAD, {}), `Lead 调 ${name}`);
    assert.ok(reason.includes('建小组长'), `${name} 的拒因应给出「建小组长」：${reason}`);
    assert.ok(reason.includes('不要换通道'), `${name} 的拒因应说明不要换通道：${reason}`);
    assert.ok(reason.includes(name), `${name} 的拒因应点名被拦工具：${reason}`);
  }

  // Team 通道（建小组长 / 续做 / 建板 / 读板 / 纠偏）本来就是指挥官该用的。
  // 1.80.0：`list_agents` 已移出（遍历整棵子代理树，p50 518 秒，对指挥者硬禁用）。
  for (const name of ['subagent', 'subagent_fork', 'send_message', 'team_task_create', 'team_task_list', 'interrupt_agent']) {
    assertAllowed(await decide(listener, name, LEAD, {}), `Lead 调 ${name}`);
  }
});

test('指挥者模式：teammate（小组长）三条门禁全部放行（否则没人能干活）', async () => {
  const { listener } = boot(applyCommander);

  for (const [name, args] of [
    ['team_task_update', { action: 'claim', task_id: 'task-1' }],
    ['team_task_update', { action: 'set_dependencies', task_id: 'task-1' }],
    ['commander_ticket_update', { ticket: 't-1', status: 'progress' }],
    ['commander_ticket_update', { ticket: 't-1', status: 'failed' }],
    ['subagent_architect', { task: '子任务' }],
    ['subagent', { task: '子任务' }],
    ['subagent_fork', { task: '子任务' }],
    ['workflow', {}],
    ['commander_worker_spawn', {}],
  ]) {
    assertAllowed(await decide(listener, name, TEAMMATE, args), `teammate 的 ${name}`);
  }
  // 4.0.0：完成门禁需要独立验收报告（commander_task_report 的 ready + 另一 agent 的 verdict=pass）。
  const completeDenied = assertDenied(
    await decide(listener, 'team_task_update', TEAMMATE, { action: 'complete', task_id: 'task-1' }),
    'teammate 未经独立验收 complete',
  );
  assert.ok(completeDenied.includes('还不能标为完成') || completeDenied.includes('独立验收'), completeDenied);
});

test('指挥者模式：派发通道硬门禁排在 Mandate 派发门禁之前（Lead 拿到的是通道理由）', async () => {
  // 接线顺序的回归测试：7.0.0 的 `evaluateCommanderChannels` 是 `tools/pre-execute` 里的
  // **第一道**判定（在层级门禁、执行边界、禁止等待、异步容量、派发门禁之前）。
  // 有账本、没授权时，Lead 调 subagent_implementer 必须拿到**通道**理由
  // （"只建小组长 / 不要换通道"），而不是 Mandate 理由（"先 ask_user_question 确认计划"）。
  const emptyLedger = { activeMandate: () => null, listTickets: () => [] };
  const { listener } = boot(applyCommander, { ledger: emptyLedger, options: { requireMandate: true } });

  const denied = assertDenied(
    await decide(listener, 'subagent_implementer', LEAD, { task: '实现 X' }),
    'Lead 调 subagent_implementer（无授权）',
  );
  assert.ok(denied.includes('建小组长'), `应先命中通道门禁：${denied}`);
  assert.ok(!denied.includes('计划授权'), `不应先命中 Mandate 门禁：${denied}`);

  // 关掉层级门禁也一样：通道门禁不受它影响（这就是"不可配置"的接线级证明）。
  const relaxed = boot(applyCommander, {
    ledger: emptyLedger,
    options: { delegationHierarchy: false, requireMandate: true },
  });
  const channelReason = assertDenied(
    await decide(relaxed.listener, 'subagent_implementer', LEAD, { task: '实现 X' }),
    '关闭层级门禁后 Lead 调 subagent_implementer（无授权）',
  );
  assert.ok(channelReason.includes('建小组长'), `仍应命中通道门禁：${channelReason}`);
  assert.ok(!channelReason.includes('计划授权'), `仍不应命中 Mandate 门禁：${channelReason}`);
});

test('指挥者模式：执行边界拒因不再随 delegationHierarchy 切换（7.0.0 只有 Team 指引）', async () => {
  // 6.0.0 曾按 `delegationHierarchy` 在"Team 指引"与"2.x 的 specialist 指引"之间切换。
  // 7.0.0 起这是不可配置的硬规则：无论配置如何，拒因只给「建小组长」+「不要换通道」，
  // 且不得出现具体的一次性专家工具名（否则模型照做会撞上通道门禁，白烧一轮）。
  const toolView = ['read', 'write', 'pwsh', 'ask_user_question', 'subagent', 'send_message', 'subagent_architect'];
  const leadWithTools = {
    ...LEAD,
    ctx: { tools: { getAll: () => toolView.map((name) => ({ name })) } },
  };

  for (const [label, initial] of [
    ['默认配置', {}],
    ['delegationHierarchy:false', { options: { delegationHierarchy: false } }],
  ]) {
    const { listener } = boot(applyCommander, initial);
    const denied = assertDenied(await decide(listener, 'write', leadWithTools, {}), `write（${label}）`);
    assert.ok(!denied.includes('2) 用 `subagent_architect`'), `${label}：不得教指挥官直调 subagent_*：${denied}`);
    assert.ok(denied.includes('一次性专家'), `${label}：应说明一次性专家不是通道：${denied}`);
    assert.ok(denied.includes('不要换通道'), `${label}：应说明不要换通道：${denied}`);
    assert.ok(denied.includes('subagent'), `${label}：必须给 Team 通道：${denied}`);
    assert.ok(denied.includes('小组长'), `${label}：必须落到小组长：${denied}`);
  }
});

test('指挥者模式：不相关的工具不受门禁影响（wait_agent 例外，见下一条）', async () => {
  const { listener } = boot(applyCommander);
  // 4.0.0：源码侦察 read/glob/grep 已被 allow-list 移除；这里验证允许的安排/沟通工具正常放行。
  for (const name of ['timeline_tree', 'timeline_pull', 'team_task_list', 'list_agents', 'send_message']) {
    assertAllowed(await decide(listener, name, LEAD, { timeout_ms: 30000 }), name);
  }
});

test('指挥者模式：禁止等待是无条件门禁（整条链、delegationHierarchy:false 也拒绝）', async () => {
  // 用户 2026-11-11 补充要求：**禁止等待子智能体，且不设开关**；随后追加「不要等」→
  // **整条链都不许等**。`wait_agent` 是第 4 条确定性门禁，**不读任何配置** —— 关掉层级门禁、
  // 清空 blockedTools、塞旧 maxWaitMs 都不能放开它。这条就是"没有开关"的接线级证明。
  const cases = [
    ['默认配置', {}],
    ['delegationHierarchy:false', { options: { delegationHierarchy: false } }],
    ['blockedTools:[]', { options: { blockedTools: [] } }],
    ['旧 maxWaitMs:0 残留', { options: { maxWaitMs: 0, delegationHierarchy: false } }],
  ];
  for (const [label, initial] of cases) {
    const { listener } = boot(applyCommander, initial);
    const reason = assertDenied(
      await decide(listener, 'wait_agent', LEAD, { timeout_ms: 1_800_000 }),
      `wait_agent（${label}）`,
    );
    assert.ok(reason.includes('硬禁用'), `${label}：拒因要说明硬禁用：${reason}`);
    assert.ok(reason.includes('没有开关'), `${label}：拒因要说明没有开关：${reason}`);
    assert.ok(reason.includes('整条链都不许等'), `${label}：拒因要说明整条链：${reason}`);
  }

  // 整条链生效 —— teammate（小组长）与 subagent 调 wait_agent **同样被拒**。
  // 早期这里曾是"放行"；用户明确「不要等」后语义反转（不要恢复成放行）。
  const { listener } = boot(applyCommander);
  for (const [label, agent] of [['teammate', TEAMMATE], ['subagent', SUBAGENT], ['身份读不到', undefined]]) {
    assertDenied(
      await decide(listener, 'wait_agent', agent, { timeout_ms: 1_800_000 }),
      `${label} 的 wait_agent（整条链）`,
    );
  }
});
