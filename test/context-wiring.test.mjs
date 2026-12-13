/**
 * 3.1.0：运行时上下文的**接线级**回归（`systemPrompt.context` 真的能渲染出内容）。
 *
 * ## 为什么要单独一条
 *
 * 3.0.0（提交 354dbe6）把 `readChildSnapshot` / `readBranchQuotaView` /
 * `readExecutorMembers` / `refreshTeamMembers` 四个函数随自建任务系统一起删了，
 * **但四处调用点留在 `apply()` 里**。于是 `systemPrompt.context` 每次渲染都在第一个
 * `readBranchQuotaView` 处抛 `ReferenceError`，被 `catch` 成一条 warn 后返回空串：
 *
 * - 「额度已满 → 只能复用」从 3.0.0 起一次都没注入过；
 * - 「重启后续做（离线下级）」一次都没注入过；
 * - 「谷峰暂停」一次都没注入过；
 * - `list_agents` 被拒时附带的「缓存小组长清单」永远是"正在刷新"。
 *
 * **786 个单测全绿**，因为单测要么自己构造上下文、要么不渲染这条 `text()`。
 * 所以这里必须**真的调 `text()`**，并且让它拿到一份非空的快照。
 *
 * 反证：把 `readChildSnapshot` 删掉（模拟 3.0.0 的状态），本文件第一条立刻红。
 *
 * ## 快照是「异步刷新 + 同步读」
 *
 * `text()` 是同步的，所以第一轮渲染只会**触发**后台刷新（返回空），下一轮才读得到。
 * 测试因此渲染两次、中间让出事件循环——这也顺带钉住了"不会阻塞回合"的语义。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { apply, DELEGATE_BUDGET_CONTEXT_NAME, TASK_CONTEXT_NAME } from '../agent.js';

/** 一个最小可用的 Cordis ctx（只装这条上下文需要的服务）。 */
function makeCtx({ descendants = [], maxTeammates = 16 } = {}) {
  const record = { contexts: [], listeners: [], warnings: [] };
  const services = {
    subagents: {
      listDescendants: async () => descendants,
    },
    agents: {
      // `snapshotChildren` 用它判断"这个下级还有没有活 agent"：这里全部判为离线。
      get: () => undefined,
      list: () => [],
    },
  };
  const ctx = {
    logger: { info: () => {}, warn: (msg) => record.warnings.push(String(msg)), debug: () => {}, error: () => {} },
    get: (name) => services[name],
    on: (event, listener) => {
      record.listeners.push({ event, listener });
      return () => {};
    },
    effect: (callback) => {
      const dispose = callback();
      return typeof dispose === 'function' ? dispose : () => {};
    },
    inject: (deps, callback) => {
      callback(ctx);
      return () => {};
    },
    get commanderSettings() {
      return undefined;
    },
    systemPrompt: {
      section: () => () => {},
      context: (definition) => {
        record.contexts.push(definition);
        return () => {};
      },
    },
    tools: {
      register: () => () => {},
      include: () => () => {},
      get: () => undefined,
      getAll: () => [],
    },
    skills: { register: () => () => {} },
    agentPresets: { register: async () => async () => {} },
    // 让 `readOptions()` 返回指定额度（服务缺失时走 FALLBACK_OPTIONS，所以这里给一个最小实例）。
    settings: { options: () => ({ maxTeammates }) },
  };
  return { ctx, record };
}

/** 取运行时上下文定义。 */
function taskContext(record) {
  const entry = record.contexts.find((item) => item.name === TASK_CONTEXT_NAME);
  assert.ok(entry, '必须注册运行时上下文（TASK_CONTEXT_NAME）');
  return entry;
}

/** 让出事件循环，等后台快照刷新落地。 */
async function settle() {
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await new Promise((resolve) => { setTimeout(resolve, 5); });
}

/** 一个指挥者 agent（无 parentSession / origin / depth → 不是被委派）。 */
const LEAD = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead' } } };

test('3.1.0：运行时上下文真的能渲染（不再因未定义函数静默返回空串）', async () => {
  const { ctx, record } = makeCtx({ descendants: [] });
  apply(ctx);
  const definition = taskContext(record);
  // 第一轮：没有可报的内容 → 空串是**正确**结果，但**不能抛错**。
  const first = definition.text({ agent: LEAD });
  assert.equal(typeof first, 'string');
  assert.equal(record.warnings.filter((line) => line.includes('渲染运行时上下文失败')).length, 0,
    '渲染上下文时不该抛 ReferenceError（3.0.0 就是这样把整段静默弄没的）');
});

test('3.1.0：有离线下级时，上下文真的注入「重启后续做」并受预算约束', async () => {
  const descendants = [
    { kind: 'child', id: 'session-child-a', path: 'file-writer', depth: 1, activity: 'inactive' },
    { kind: 'child', id: 'session-child-b', path: 'reviewer', depth: 1, activity: 'inactive' },
  ];
  const { ctx, record } = makeCtx({ descendants });
  apply(ctx);
  const definition = taskContext(record);

  // 第一轮触发后台刷新（同步渲染拿不到新快照），第二轮读缓存。
  definition.text({ agent: LEAD });
  await settle();
  const text = definition.text({ agent: LEAD });

  assert.equal(record.warnings.filter((line) => line.includes('渲染运行时上下文失败')).length, 0);
  assert.ok(text.includes('重启后续做'), `应注入离线可续做提示，实际：${text.slice(0, 200)}`);
  assert.ok(text.includes('2 个下级会话离线'), '必须带计数');
  assert.ok(text.includes('send_message'), '必须给下一步（冷恢复通道）');
  assert.equal(text.includes('session_resume_subagents'), false, '不能提示被门禁禁用的工具');
  // 预算不变式：默认 1500 字符，且没有触发压缩时不该有末尾行。
  assert.ok(text.length <= 1_500, `运行时上下文 ${text.length} 字符，超预算`);
});

test('3.1.0：预算压低时，同一份内容被压成摘要并附末尾行（真实渲染路径）', async () => {
  const descendants = Array.from({ length: 6 }, (_, index) => ({
    kind: 'child',
    id: `session-child-${index}`,
    path: `lead-${index}`,
    depth: 1,
    activity: 'inactive',
  }));
  const { ctx, record } = makeCtx({ descendants });
  apply(ctx);
  // 用 settings 服务把预算压到 200（真实路径：`readOptions().runtimeContextBudget`）。
  ctx.get = (name) => {
    if (name === 'commanderSettings') return { options: () => ({ runtimeContextBudget: 200, maxTeammates: 16 }) };
    if (name === 'subagents') return { listDescendants: async () => descendants };
    if (name === 'agents') return { get: () => undefined, list: () => [] };
    return undefined;
  };
  const definition = taskContext(record);
  definition.text({ agent: LEAD });
  await settle();
  const text = definition.text({ agent: LEAD });
  assert.ok(text.length <= 200, `裁剪后 ${text.length} 必须 ≤ 200`);
  assert.ok(text.includes('上下文预算：'), '压缩后必须附末尾行（可归因）');
  assert.ok(text.includes('已压缩'), '末尾行要写压缩了几项');
  assert.ok(text.includes('6 个下级') || text.includes('lead-0'), '计数/结论不能随明细一起消失');
});

test('3.1.0：回传预算对 L1 小组长与 L2 子智能体都注入，对指挥者本人不注入', () => {
  const { ctx, record } = makeCtx({});
  apply(ctx);
  const entry = record.contexts.find((item) => item.name === DELEGATE_BUDGET_CONTEXT_NAME);
  assert.ok(entry, '必须注册被委派 agent 的回传预算上下文');

  // 指挥者本人：不注入（它看的是协议里的"不许粘原文"）。
  assert.equal(entry.text({ agent: LEAD }), '');

  // L1（parentSession + origin=subagent + delegationDepth=1）。
  const l1 = entry.text({ agent: LEAD_TEAMMATE });
  assert.ok(l1.includes('回传预算'), 'L1 小组长必须看得见回传预算');
  assert.ok(l1.includes('≤1500'), '预算数值要在');
  assert.ok(l1.includes('不是工作过程预算'), '必须区分"最终回复"与"工作过程"（用户 2026-12-13 要求）');

  // L2（delegationDepth=2）：判据用 `isDelegatedAgent`，不能只认 depth===1。
  const l2 = entry.text({ agent: LEAD_SUBAGENT });
  assert.ok(l2.includes('回传预算'), 'L2 子智能体同样看得见回传预算');
  assert.equal(l2, l1, '两层拿到的是同一份预算文案（不要为两层各写一份）');

  // 身份读不出来（没有 header）时按被委派处理——宁可多提示一次，也别让下级不知道预算。
  assert.ok(entry.text({ agent: { id: 'session-unknown', session: {} } }).includes('回传预算'));
});

/** 一个 L1 小组长。 */
const LEAD_TEAMMATE = {
  id: 'session-child',
  session: { id: 'session-child', header: { id: 'session-child', parentSession: 'session-lead', origin: 'subagent', delegationDepth: 1 } },
};

/** 一个 L2 子智能体（小组长派出的手下）。 */
const LEAD_SUBAGENT = {
  id: 'session-grandchild',
  session: { id: 'session-grandchild', header: { id: 'session-grandchild', parentSession: 'session-child', origin: 'subagent', delegationDepth: 2 } },
};
