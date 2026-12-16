/**
 * 插件级测试：用 mock 的 Cordis 上下文驱动真正的 `apply()`（模式行）。
 *
 * 这里证明单元测试证明不了的事：
 *
 * 1. **接线是对的** —— prompt section、skill、`tools/pre-execute` 监听器、以及 specialist
 *    的 preset/工具安装都真的注册上了，而且用的是约定的名字与 order。
 * 2. **监听器的契约是对的** —— 拒绝时返回决策，放行时**调用 `next()`**。在 waterfall 里
 *    直接返回 `{ kind: 'allow' }` 会短路掉后面的监听器（包括用户审批那道门），那是绕过
 *    安全检查，不是放行。
 * 3. **门禁自己出错时不弄挂工具调用** —— 抛错一律降级为放行。
 * 4. **配置从 `commanderSettings` 服务来** —— 服务缺失时用默认值降级（模式仍成立）；
 *    名册变化时重建 specialist。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { apply, FALLBACK_OPTIONS, SECTION_NAME, SECTION_ORDER } from '../agent.js';
import { DEGENERATION_FIRE_LIMIT } from '../lib/degeneration-guard.js';
import { DEFAULT_BLOCKED_TOOLS } from '../lib/guard.js';

// 3.0.0：自建任务登记册/工单已删除。这里保留运行时上下文的 section 名与排序、
// 计划确认的两个文案常量，供「上下文注册」与「协议文本」相关断言使用。
const TASK_CONTEXT_NAME = 'devkit:commander-task-context';
const TASK_CONTEXT_ORDER = 640;
const PLAN_QUESTION_ID = 'commander-plan';
const PLAN_CONFIRM_LABEL = '确认，开始执行';
/** 3.0.0：自建账本已删除，保留一个空替身给旧夹具传参（不再模拟账本行为）。 */
const emptyLedger = () => ({});

// ---------------------------------------------------------------- 夹具 ---

/** 让排队的微任务/异步重建跑完。 */
async function flush() {
  for (let index = 0; index < 12; index += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** 一个合法的 specialist 名册。 */
const ROSTER = [
  { id: 'architect', provider: 'sub2api', model: 'glm-5.3-flash', description: '负责架构与拆分' },
  { id: 'reviewer', provider: 'sub2api', model: 'gpt-6.1-sol', description: '负责审查与测试', persona: '你特别挑剔。' },
];

/** `commanderSettings` 服务的替身（配置行提供）。 */
function makeSettings(initial = {}) {
  let options = {
    confirmPlan: true,
    escalateOnConflict: true,
    registerSkill: true,
    maxTeammates: 4,
    // 与 lib/guard.js 的默认清单同源，避免夹具落后于真实默认值（2.2.0 扩到 48 项）。
    blockedTools: [...DEFAULT_BLOCKED_TOOLS],
    maxSpecialists: 20,
    ledger: true,
    stateDir: '',
    requireMandate: true,
    requireTicket: true,
    asyncDelegation: true,
    maxAsyncTasks: 4,
    // 7.0.1：Worker 实现已删除，配置服务不再提供这五个键（schema 仍保留以兼容旧 patch）。
    ticketStallMs: 10 * 60 * 1000,
    maxTickets: 100,
    // `maxWaitMs` 已随「禁止等待子智能体、不设开关」删除，夹具里不再提供。
    ...(initial.options ?? {}),
  };
  let roster = initial.specialists ?? [];
  const listeners = new Set();
  return {
    options: () => ({ ...options }),
    // 与真实服务一致：名册按 maxSpecialists 截断（真实实现走 resolveRoster）。
    specialists: () => roster.slice(0, options.maxSpecialists).map((entry) => ({ ...entry })),
    maxSpecialists: () => options.maxSpecialists,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** 测试助手：改名册并广播（等价于配置行收到 loader/volatile-update）。 */
    update(next) {
      roster = next;
      for (const listener of [...listeners]) listener([['specialists']]);
    },
    setOptions(next) {
      options = { ...options, ...next };
    },
    listenerCount: () => listeners.size,
  };
}

/** `subagents` 服务的替身：记录 startActivation，result 返回给定结算。 */
function makeSubagents(record, settlement = { output: [{ type: 'text', text: '子代理答复' }], stopReason: 'completed' }, descendants = []) {
  return {
    resolveMaxDepth: (depth) => depth,
    startActivation: async (request) => {
      record.activations.push(request);
      return { childId: 'child-1', result: Promise.resolve(settlement), dispose: async () => {} };
    },
    // 6.0.0：Team 成员改由 subagent 树读（`agentTeams.listMembers()` 已被 rc.2 移除），
    // 形状是 `{ kind, id, path, activity, depth }`；agent.js 只取 `kind === 'child'` 的行。
    listDescendants: async () => descendants,
  };
}

/**
 * 一个 Cordis 上下文的替身。
 *
 * `inject` 回调收到的子上下文带着该依赖对应的桩服务；`effect()` 立即执行回调（与 Cordis
 * 的挂载语义一致），返回的 disposer 被记录下来。
 */
function makeCtx({ withSkills = true, withSpecialistServices = true, settings = makeSettings(), settlement, agentTeams, ledger, descendants, extraServices } = {}) {
  const record = {
    sections: [],
    contexts: [],
    skills: [],
    listeners: [],
    warnings: [],
    effects: [],
    tools: [],
    /** 1.97.0：记录 `tools.register(def, options)` 的第二个参数（0.3.0 起已无第二个参数）。 */
    toolOptions: [],
    /** 0.3.0：记录 `tools.include(view)` 挂上的按 Agent 可见层。 */
    views: [],
    presets: [],
    activations: [],
    settingsPolicies: [],
    /** 记录 `agent.inject()` 收到的消息（结算是靠它兜底的）。 */
    injected: [],
  };
  const logger = {
    info: () => {},
    debug: () => {},
    warn: (...args) => record.warnings.push(args.map(String).join(' ')),
  };
  const services = {
    ...(agentTeams === undefined ? {} : { agentTeams }),
    ...(ledger === undefined ? {} : { commanderLedger: ledger }),
    ...(withSkills ? {
      skills: {
        register: (definition) => {
          record.skills.push(definition);
          return () => {};
        },
      },
    } : {}),
    ...(withSpecialistServices ? {
      tools: {
        register: (definition, options) => {
          record.tools.push(definition);
          record.toolOptions.push({ name: definition?.name, options });
          return () => {
            record.tools = record.tools.filter((entry) => entry !== definition);
            record.toolOptions = record.toolOptions.filter((entry) => entry.name !== definition?.name);
          };
        },
        // 0.3.0：按 Agent 可见的工具层（`register(def, { when })` 的替代）。
        include: (view) => {
          record.views.push(view);
          return () => {
            record.views = record.views.filter((entry) => entry !== view);
          };
        },
      },
      subagents: makeSubagents(record, settlement, descendants),
      agentPresets: {
        register: async (definition) => {
          record.presets.push(definition);
          return async () => {
            record.presets = record.presets.filter((entry) => entry !== definition);
          };
        },
      },
      commanderSettings: settings,
    } : {
      commanderSettings: settings,
    }),
    // 7.5.0：通知链兜底测试需要 `agents` 服务（`ctx.get('agents')`）。
    ...(extraServices === undefined ? {} : extraServices),
  };
  const ctx = {
    logger,
    systemPrompt: {
      section: (definition) => {
        record.sections.push(definition);
        return () => {};
      },
      context: (definition) => {
        record.contexts.push(definition);
        return () => {};
      },
    },
    on: (event, listener) => {
      record.listeners.push({ event, listener });
      return () => {};
    },
    effect: (callback) => {
      record.effects.push(callback);
      const dispose = callback();
      return typeof dispose === 'function' ? dispose : () => {};
    },
    get: (name) => services[name],
    inject: (dependencies, callback) => {
      const available = {};
      for (const dependency of dependencies) {
        if (services[dependency] !== undefined) available[dependency] = services[dependency];
      }
      // 与真实 Cordis 一样：依赖缺一个，回调就不执行。
      if (Object.keys(available).length !== dependencies.length) return;
      callback({
        ...available,
        logger,
        effect: ctx.effect,
        on: ctx.on,
        get: ctx.get,
      });
    },
  };
  return { ctx, record, settings };
}

/** 跑一次 apply，返回记录与服务。 */
function boot(options = {}) {
  const settings = options.settings ?? makeSettings({ specialists: options.specialists });
  const made = makeCtx({ ...options, settings });
  apply(made.ctx);
  return made;
}

/** 取 `tools/pre-execute` 的监听器。 */
function preExecute(record) {
  const entry = record.listeners.find((item) => item.event === 'tools/pre-execute');
  assert.ok(entry, '没有注册 tools/pre-execute 监听器');
  return entry.listener;
}

/**
 * 取某个事件的监听器。
 *
 * @param {object} record - `makeCtx()` 的记录。
 * @param {string} event - 事件名。
 * @returns {Function} 监听器。
 */
function listenerOf(record, event) {
  const entry = record.listeners.find((item) => item.event === event);
  assert.ok(entry, `没有注册 ${event} 监听器`);
  return entry.listener;
}

/** 取任务登记册的运行时上下文定义。 */
function taskContext(record) {
  const entry = record.contexts.find((item) => item.name === TASK_CONTEXT_NAME);
  assert.ok(entry, '没有注册任务登记册运行时上下文');
  return entry;
}

/** 取 specialist 工具（排除 0.6.0 的 commander_ticket_* 工单工具）。 */
function specialistTools(record) {
  return record.tools.filter((tool) => typeof tool.name === 'string' && tool.name.startsWith('subagent_'));
}

/** 一个 Lead agent。 */
const LEAD = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead' } } };

/** 一个 teammate。 */
const TEAMMATE = {
  id: 'session-child',
  session: { id: 'session-child', header: { id: 'session-child', parentSession: 'session-lead', origin: 'subagent', delegationDepth: 1 } },
};

/** 一个 subagent（L2，小组长派出的子智能体）：delegationDepth = 2。 */
const SUBAGENT = {
  id: 'session-grandchild',
  session: { id: 'session-grandchild', header: { id: 'session-grandchild', parentSession: 'session-child', origin: 'subagent', delegationDepth: 2 } },
};

/**
 * 让一个 Lead agent 可以被注入消息，并记录注入的内容。
 *
 * `agent/turn-stopping` 的兜底靠 `agent.inject()`；真实实现里它是 AgentLoop 的方法。
 *
 * @returns {object} 带 inject 记录的 agent。
 */
function injectableLead() {
  const agent = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead' } }, injected: [] };
  agent.inject = (message) => {
    agent.injected.push(message);
  };
  return agent;
}

/**
 * `agentTeams` 服务的替身。
 *
 * 6.0.0（DSH 0.2.2-rc.2）：成员/名册 API（`tryMembership` / `listMembers`）已被移除，
 * 本插件只剩 `isEnabled`（Team 模式是否开启，本模式强制开启）与 `listTasks` 两个读方法；
 * 团队成员改从 `subagents.listDescendants()` 读（见上面的 `makeSubagents`）。
 *
 * @param {{ tasks?: object[] }} [options] - 初始视图。
 * @returns {object} 服务替身（`tasks` 可在测试里直接替换）。
 */
function makeAgentTeams(options = {}) {
  const service = {
    tasks: options.tasks ?? [],
    isEnabled: () => options.enabled !== false,
    listTasks: () => service.tasks,
  };
  return service;
}

/** 一个总是被调用到的 `next()`，记录自己被调了几次。 */
function spyNext(value = { kind: 'allow' }) {
  const calls = { count: 0 };
  const next = () => {
    calls.count += 1;
    return Promise.resolve(value);
  };
  return { next, calls };
}

// ---------------------------------------------------------------- 接线 ---

test('注册了指挥者 prompt section，名字与 order 是约定的', () => {
  const { record } = boot();
  assert.equal(record.sections.length, 2);
  assert.equal(record.sections[0].name, SECTION_NAME);
  assert.equal(record.sections[0].order, SECTION_ORDER);
  assert.equal(record.sections[1].name, 'commander:lead-role');
  assert.equal(SECTION_NAME, 'commander:mode');
  // 排在 team 策略（600）之后、工具指导块之前。
  assert.equal(SECTION_ORDER, 650);
});

test('section 文本每次求值都是完整的指挥者协议', () => {
  const { record } = boot();
  const text = record.sections[0].text({ agent: LEAD });
  assert.ok(typeof text === 'string' && text.length > 500);
  assert.ok(text.includes('指挥者'));
  assert.ok(text.includes('ask_user_question'));
});

test('配置服务的选项真的影响协议文本', () => {
  const settings = makeSettings({ options: { confirmPlan: false, maxTeammates: 9 } });
  const { record } = boot({ settings });
  const text = record.sections[0].text({ agent: LEAD });
  assert.ok(!text.includes('规划或拆分完成'), 'confirmPlan=false 时不该出现规划确认');
  assert.ok(text.includes('9'), 'maxTeammates 应写进协议');
});

test('没有配置服务时用默认值降级（模式仍然成立）', () => {
  const made = makeCtx({ withSpecialistServices: false });
  // 没有任何服务：模式行仍要注册协议与门禁。
  apply(made.ctx);
  assert.equal(made.record.sections.length, 2);
  const text = made.record.sections[0].text({ agent: LEAD });
  assert.ok(text.includes('指挥者'));
  assert.ok(text.includes('ask_user_question'));
  preExecute(made.record);
  // 默认值来自 resolveConfig(undefined)，与 schema 默认一致。
  assert.equal(FALLBACK_OPTIONS.confirmPlan, true);
  // 3.1.0：默认 16 / 6（用户 2026-12-13 选 A）；上下文预算 1500。
  assert.equal(FALLBACK_OPTIONS.maxTeammates, 16);
  assert.equal(FALLBACK_OPTIONS.maxFanoutPerLead, 6);
  assert.equal(FALLBACK_OPTIONS.runtimeContextBudget, 1_500);
  assert.equal(FALLBACK_OPTIONS.delegationHierarchy, true, '三层指挥链门禁默认开启');
});

test('注册了 commander-mode skill', () => {
  const { record } = boot();
  assert.equal(record.skills.length, 1);
  assert.equal(record.skills[0].name, 'commander-mode');
  assert.equal(record.skills[0].source, 'runtime');
  assert.ok(record.skills[0].content.includes('指挥者'));
  assert.deepEqual(record.skills[0].invocation, { modelInvocable: true, userInvocable: true });
});

test('registerSkill: false 时不注册 skill', () => {
  const { record } = boot({ settings: makeSettings({ options: { registerSkill: false } }) });
  assert.equal(record.skills.length, 0);
});

test('没有 skills 服务的部署里不炸', () => {
  const { record } = boot({ withSkills: false });
  assert.equal(record.skills.length, 0);
  assert.equal(record.sections.length, 2);
  assert.ok(record.listeners.some((item) => item.event === 'tools/pre-execute'));
});

test('7.25.1：退化看门狗传给 agent.cancel 的 cause 必须是运行时封闭 union 的成员', () => {
  // ## 这条测试是为什么
  //
  // 7.22.0 的看门狗调用 `agent.cancel({ kind: 'degeneration' })`。`AgentCancelCause`
  // 是**封闭 union**（`user | parent | hook | disposed`），`AgentCancelCause` 之外的
  // 成员会让 `agent-loop` 的 `abortedCancelCause()` 走 `assertNever()` 抛错；该异常
  // 发生在 `finally` 之前，`turnEnds` 仍是 null，`finally` 照样 append
  // `turn/end { turn, reason: null }` —— **永久写坏一份会话日志**：投影层读
  // `event.data.reason.kind` 直接 TypeError，整会话「历史加载失败」（2026-11-20，
  // 会话 `session-01916ad6` 就是这么坏的；同批共 14 个会话）。
  //
  // 用 mock agent 记参数即可钉住这条契约：cause.kind 只能是那四个，自定义语义
  // 只能放进 `hook.reason`。
  const VALID = ['user', 'parent', 'hook', 'disposed'];
  const agent = {
    id: 'session-degenerate',
    session: { id: 'session-degenerate', header: { id: 'session-degenerate' } },
    cancelled: [],
    followedUp: [],
    cancel(cause, options) { this.cancelled.push({ cause, options }); },
    followup(message) { this.followedUp.push(message); },
  };
  const listener = listenerOf(boot().record, 'agent/assistant-stream');

  // 按运行时真实 frame 形状驱动（`AssistantStreamFrame`：start / chunk / end）。
  listener({ agent, frame: { type: 'start', attemptId: 'a', turn: 1, step: 1 } });
  const degenerate = '.\n\nEmit.\n\nNow.\n\nOK.\n\n';
  for (let i = 0; i < 300 && agent.cancelled.length === 0; i += 1) {
    listener({ agent, frame: { type: 'chunk', attemptId: 'a', revision: 1, index: 0, time: 0, chunk: { type: 'text-delta', text: degenerate } } });
  }

  assert.equal(agent.cancelled.length, 1, '退化必须触发且只触发一次中断');
  const { cause, options } = agent.cancelled[0];
  assert.ok(VALID.includes(cause.kind), `非法 cancel cause（会让 assertNever 抛错并写坏日志）：${JSON.stringify(cause)}`);
  assert.deepEqual(cause, { kind: 'hook', reason: 'degeneration' }, '自定义语义要放进 hook.reason');
  assert.deepEqual(options, { keepInbox: true });
  assert.equal(agent.followedUp.length, 1, '中断后要补一条说明（否则模型不知道自己被打断）');
  assert.ok(agent.followedUp[0].content[0].text.includes('退化输出看门狗'));
});

test('2.0.0 接线：CC 变体已移除 —— 所有 preset 的小组长都走同一套原生门禁', async () => {
  const { record } = boot();
  const section = record.sections[0];
  const listener = listenerOf(record, 'tools/pre-execute');

  /** 造一个带 preset/深度的假 agent（plugin 只读会话头）。 */
  const agentOf = (preset, depth) => ({
    id: `session-${preset}-${depth}`,
    session: { id: `session-${preset}-${depth}`, header: { agentPreset: preset, delegationDepth: depth } },
  });

  // ── 1. section：子级一律空串，根会话只有一个团队模型 ──────────────────────
  assert.equal(section.text({ agent: agentOf('commander', 1) }), '', '子级仍然返回空串（省 token）');
  const rootText = section.text({ agent: agentOf('commander', 0) });
  assert.ok(rootText.includes('团队模型：指挥官 → 小组长 → 子智能体'));
  assert.ok(!rootText.includes('Claude Code'), 'section 不得再提 Claude Code 会话');

  // ── 2. 门禁：小组长照旧能派 L2（CC 专属拒绝已删除）────────────────────────
  let nativeNext = 0;
  const nativeDecision = await listener({ name: 'subagent', agent: agentOf('commander', 1) }, () => {
    nativeNext += 1;
    return Promise.resolve({ kind: 'allow' });
  });
  assert.equal(nativeDecision.kind, 'allow');
  assert.equal(nativeNext, 1, '小组长派 L2 必须走 next');

  // 指挥官本人照旧能建小组长
  const rootDecision = await listener({ name: 'subagent', agent: agentOf('commander', 0) }, () => Promise.resolve({ kind: 'allow' }));
  assert.equal(rootDecision.kind, 'allow');

  // ── 3. 旧 CC 的"小组长不许自己实现"门禁已删除：write 照旧放行给小组长 ──────
  let writeNext = 0;
  const writeAllowed = await listener({ name: 'write', agent: agentOf('commander', 1) }, () => {
    writeNext += 1;
    return Promise.resolve({ kind: 'allow' });
  });
  assert.equal(writeAllowed.kind, 'allow', 'CC 产能门禁已随变体删除');
  assert.equal(writeNext, 1);
});

test('7.25.2：退出退化死循环的超时保护 —— 只有元数据帧永不误掐 + 连续掐断有熔断', () => {
  // ## 现场 `b885b225`（2026-11-20，「1.8.50 回归验证」小组长）
  //
  // 一分钟内被看门狗连掐 **6 次**、烧掉 **26 个回合**，模型一直在「立刻调工具」和
  // 「被判定退化」之间打转，任务一个字都没推进。两个独立缺陷叠加：
  //
  // 1. `frameDelta()` 把 frame 元数据（`type:'chunk'` + `attemptId`=会话 id）当正文，
  //    每帧都产生同一串 40 字符 → 恒判退化（已由 degeneration-guard.test.mjs 钉住）。
  // 2. 看门狗没有熔断：掐断的前提是「重来能变好」，连掐几次不恢复就该停手，
  //    否则只会把回合预算烧光。本用例钉第 2 条（同时验证第 1 条在真实接线里也不误发）。
  const listener = listenerOf(boot().record, 'agent/assistant-stream');
  const makeAgent = (id) => ({
    id,
    session: { id, header: { id } },
    cancelled: [],
    followedUp: [],
    cancel(cause, options) { this.cancelled.push({ cause, options }); },
    followup(message) { this.followedUp.push(message); },
  });

  // ── 1. 纯元数据流（没有一行模型文本）：一次都不该掐 ────────────────────────
  const metadataAgent = makeAgent('session-metadata-only');
  for (let attempt = 0; attempt < 6; attempt += 1) {
    listener({ agent: metadataAgent, frame: { type: 'start', attemptId: 'a', turn: attempt, step: 1 } });
    for (let i = 0; i < 100; i += 1) {
      listener({
        agent: metadataAgent,
        frame: {
          type: 'chunk', attemptId: 'b885b225-5bed-468c-b45c-518d4b85f8d', revision: attempt, index: 1, time: 0,
          chunk: { type: 'tool-call-chunks', index: 1, dt: [1, 2, 3], id: 'call_00_x', name: 'pwsh', args: ['Set-Location E:\\', '; $f=...'] },
        },
      });
    }
  }
  assert.equal(metadataAgent.cancelled.length, 0, '纯元数据帧不该触发任何掐断（b885b225 的根因）');

  // ── 2. 真退化文本：最多掐 DEGENERATION_FIRE_LIMIT 次，之后只停手 ──────────
  const loopAgent = makeAgent('session-real-loop');
  const pushDegenerateTurn = () => {
    listener({ agent: loopAgent, frame: { type: 'start', attemptId: 'a', turn: 1, step: 1 } });
    for (let i = 0; i < 300; i += 1) {
      listener({
        agent: loopAgent,
        frame: { type: 'chunk', attemptId: 'a', revision: 1, index: 0, time: 0, chunk: { type: 'text-delta', text: '.\n\nEmit.\n\nNow.\n\nOK.\n\n' } },
      });
    }
  };
  for (let round = 0; round < 6; round += 1) pushDegenerateTurn();

  assert.equal(
    loopAgent.cancelled.length, DEGENERATION_FIRE_LIMIT,
    `连续 ${6} 轮退化最多掐 ${DEGENERATION_FIRE_LIMIT} 次（现场连掐 6 次 = 死循环），实际 ${loopAgent.cancelled.length}`,
  );
  // 熔断只是不再掐断，说明仍应补过（模型至少知道发生了什么）——但补说明也不该无限刷。
  assert.ok(loopAgent.followedUp.length <= DEGENERATION_FIRE_LIMIT, '熔断后不该继续灌说明');
  assert.ok(DEGENERATION_FIRE_LIMIT >= 2, '阈值至少要允许一次"重试仍退化"的判定');
});

test('7.5.0：subagent/end 兜底只在父级是小组长时唤醒，且用 steer（真实接线）', () => {
  // 这条证明 `agent.js` 的监听器真的接上了 `handleSettlement`，而不是只写在 lib 里。
  const steered = [];
  const lead = {
    id: 'session-lead-child',
    session: { id: 'session-lead-child', header: { id: 'session-lead-child', parentSession: 'session-root', delegationDepth: 1 } },
    steer: (message) => { steered.push(message); },
  };
  const { record } = boot({
    // 用 ctx.get('agents') 提供最小实现
    extraServices: { agents: { get: (id) => (id === 'session-lead-child' ? lead : undefined) } },
  });
  const listener = record.listeners.find((item) => item.event === 'subagent/end');
  assert.ok(listener, '必须注册 subagent/end 监听器');

  listener.listener({
    runId: 'r1',
    parentSessionId: 'session-lead-child',
    id: 'child-u3',
    stopReason: 'completed',
  });
  assert.equal(steered.length, 1, '父级是小组长 → 应补一条唤醒');
  assert.ok(steered[0].content[0].text.includes('【子智能体完成】'));

  // 父级是指挥者（root）→ 不补
  const root = { id: 'session-root', session: { id: 'session-root', header: { id: 'session-root' } }, steer: () => { throw new Error('不该被调用'); } };
  const { record: record2 } = boot({
    extraServices: { agents: { get: () => root } },
  });
  const listener2 = record2.listeners.find((item) => item.event === 'subagent/end');
  listener2.listener({ parentSessionId: 'session-root', id: 'child-x', stopReason: 'completed' });
  // 没抛错 = 没被调用
});

// ---------------------------------------------------------------- 监听器 ---

test('指挥者自己调用 write 会被拒绝', async () => {
  const listener = preExecute(boot().record);
  const { next, calls } = spyNext();
  const decision = await listener({ name: 'write', agent: LEAD }, next);
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.reason.includes('write'));
  assert.equal(calls.count, 0, '拒绝时不该调用 next');
});

test('放行时必须走 next()，不能自己返回 allow', async () => {
  // 直接返回 { kind: 'allow' } 会短路掉后面的监听器（含用户审批门禁）——那是绕过安全检查。
  const listener = preExecute(boot().record);

  for (const exec of [
    { name: 'team_task_list', agent: LEAD },
    { name: 'write', agent: TEAMMATE },
    { name: 'subagent', agent: LEAD },
  ]) {
    const { next, calls } = spyNext();
    const decision = await listener(exec, next);
    assert.deepEqual(decision, { kind: 'allow' });
    assert.equal(calls.count, 1, `${exec.name} 应当放行并调用 next`);
  }
});

test('teammate 写文件必须放行（否则子代理干不了活）', async () => {
  const listener = preExecute(boot().record);
  for (const name of ['write', 'edit', 'pwsh', 'bash']) {
    const { next, calls } = spyNext();
    const decision = await listener({ name, agent: TEAMMATE }, next);
    assert.equal(decision.kind, 'allow');
    assert.equal(calls.count, 1);
  }
});

test('4.0.0：blockedTools 清空也不能放开执行边界（allow-list 是硬门禁）', async () => {
  const off = preExecute(boot({ settings: makeSettings({ options: { blockedTools: [] } }) }).record);
  for (const name of ['write', 'pwsh', 'read', 'grep', 'glob', 'cua_run_code']) {
    const decision = await off({ name, agent: LEAD }, () => Promise.resolve({ kind: 'allow' }));
    assert.equal(decision?.kind, 'deny', `${name} 必须被 allow-list 拒绝`);
    assert.ok(decision.reason.includes('允许的工具') || decision.reason.includes('只负责安排任务'), decision.reason);
  }
});

test('4.0.0：没有派发工具时也拒绝执行类工具（allow-list 不依赖可用通道）', async () => {
  const listener = preExecute(boot().record);
  const strandedLead = {
    id: 'session-lead',
    session: { header: { id: 'session-lead' } },
    ctx: { tools: { getAll: () => [{ name: 'read' }, { name: 'write' }] } },
  };
  const { next, calls } = spyNext();
  const decision = await listener({ name: 'write', agent: strandedLead }, next);
  assert.equal(decision.kind, 'deny');
  assert.equal(calls.count, 0);
});

test('agent 自己的 scope 里有 subagent 时照常拦截', async () => {
  const listener = preExecute(boot().record);
  const normalLead = {
    id: 'session-lead',
    session: { header: { id: 'session-lead' } },
    ctx: { tools: { getAll: () => [{ name: 'subagent' }, { name: 'read' }, { name: 'write' }] } },
  };
  const { next } = spyNext();
  const decision = await listener({ name: 'write', agent: normalLead }, next);
  assert.equal(decision.kind, 'deny');
});

test('4.0.0：只有 specialist 工具时也不能绕过 allow-list（write 仍拒绝）', async () => {
  const specialistLead = leadWithTools(['subagent_reviewer', 'read', 'write']);
  const listener = preExecute(boot({ specialists: ROSTER }).record);
  const { next, calls } = spyNext();
  const allowed = await listener({ name: 'write', agent: specialistLead }, next);
  assert.equal(allowed?.kind, 'deny');
  assert.equal(calls.count, 0);
  assert.ok(allowed.reason.includes('write'));
});

// ------------------------------------- 6.0.0：Team 常驻，降级分支已删除 ---
//
// 3.4.0 曾因"层级门禁假设指挥官总能用 Team 通道"加过一套降级：没有 Agent Teams 时，
// 一次性子智能体是唯一出路 → 接线层按工具视图降级放行。DSH 0.2.2-rc.2 起 Team 是 base
// 自带、且本模式**强制开启**，所以 6.0.0 删除了 `hasTeamTools` 探测与全部降级分支：
// 一次性专家工具恒归小组长，section 也不再按工具视图改口。

/** 一个带工具视图的 Lead（0.3.0：`getAll(agent)` 返回给定工具名）。 */
function leadWithTools(names) {
  return {
    id: 'session-lead',
    session: { id: 'session-lead', header: { id: 'session-lead' } },
    ctx: { tools: { getAll: () => names.map((name) => ({ name })) } },
  };
}

test('6.0.0 接线：旧「没有 Team → 降级放行」已删除 —— 无 Team 视图的 Lead 调 subagent_* 仍被拒', async () => {
  // 旧降级分支（没有 Agent Teams 时放行指挥官直调一次性专家）已随 rc.2 删除：
  // `subagent` / `subagent_fork` / `send_message` 恒在，一次性专家工具仍归小组长。
  const listener = preExecute(boot({ specialists: ROSTER }).record);
  const noTeamLead = leadWithTools(['read', 'write', 'subagent_architect', 'subagent_reviewer', 'workflow']);
  const { next, calls } = spyNext();
  const decision = await listener({ name: 'subagent_architect', agent: noTeamLead }, next);
  assert.equal(decision?.kind, 'deny', '6.0.0：不再按工具视图降级放行');
  assert.ok(decision.reason.includes('小组长'), decision.reason);
  assert.equal(calls.count, 0, '拒绝时不该调用 next');
});

test('6.0.0 接线对照：有 Team 工具的 Lead 调同一个工具同样被拒（本来就不该放行）', async () => {
  const listener = preExecute(boot({ specialists: ROSTER }).record);
  const teamLead = leadWithTools(['read', 'write', 'subagent', 'send_message', 'subagent_architect']);
  const { next, calls } = spyNext();
  const decision = await listener({ name: 'subagent_architect', agent: teamLead }, next);
  assert.equal(decision?.kind, 'deny', '有 Team 通道时仍应拒绝指挥官直调子智能体');
  assert.ok(decision.reason.includes('小组长'), decision.reason);
  assert.equal(calls.count, 0);
  // 只有 send_message（没有 subagent）也算"有 Team 通道" → 仍拒。
  const sendOnlyLead = leadWithTools(['read', 'send_message', 'subagent_architect']);
  const second = await listener({ name: 'subagent_architect', agent: sendOnlyLead }, spyNext().next);
  assert.equal(second?.kind, 'deny');
});

test('4.0.0 接线：section 不点名具体 specialist 工具，且不按工具视图改口', async () => {
  const { record } = boot({ specialists: ROSTER });
  await flush();
  const section = record.sections[0];
  const noTeam = section.text({ agent: leadWithTools(['read', 'write', 'subagent_architect', 'subagent_reviewer']) });
  assert.ok(!noTeam.includes('subagent_architect'), '精简协议不再点名具体 specialist 工具');
  assert.ok(noTeam.includes('subagent'));

  const withTeam = section.text({ agent: leadWithTools(['read', 'subagent', 'send_message', 'subagent_architect']) });
  assert.equal(withTeam, noTeam, 'section 不随工具视图变化');
});

test('4.0.0 接线：blockedTools 禁掉 Team 通道也不会放开 write（allow-list 永久生效）', async () => {
  const lead = leadWithTools(['read', 'write', 'subagent_architect', 'workflow']);
  const withWorkflow = makeSettings({
    options: { blockedTools: [...DEFAULT_BLOCKED_TOOLS, 'subagent', 'subagent_fork', 'send_message'] },
  });
  const { next, calls } = spyNext();
  const allowed = await preExecute(boot({ settings: withWorkflow }).record)({ name: 'write', agent: lead }, next);
  assert.equal(allowed?.kind, 'deny');
  assert.equal(calls.count, 0);
  assert.equal(allowed.reason.includes('write'), true, allowed.reason);
});

test('监听器自己出错时放行，而不是让工具调用失败', async () => {
  const { record } = boot();
  const listener = preExecute(record);
  const hostile = {
    id: 'session-lead',
    get session() {
      throw new Error('boom');
    },
  };
  const { next, calls } = spyNext();
  const decision = await listener({ name: 'write', agent: hostile }, next);
  assert.equal(decision.kind, 'allow');
  assert.equal(calls.count, 1);
  // 出错路径不应当被记成 warning —— 身份读不出来是预期内的降级，不是异常。
  assert.deepEqual(record.warnings, []);
});

test('exec 形状异常时不炸', async () => {
  const listener = preExecute(boot().record);
  for (const exec of [undefined, null, {}, { name: undefined }, { name: 42 }, 'nope']) {
    const { next, calls } = spyNext();
    const decision = await listener(exec, next);
    assert.equal(decision.kind, 'allow');
    assert.equal(calls.count, 1);
  }
});

test('没有 next 时返回 undefined，不冒充 allow', async () => {
  const listener = preExecute(boot().record);
  assert.equal(await listener({ name: 'team_task_list', agent: LEAD }, undefined), undefined);
  assert.equal((await listener({ name: 'write', agent: LEAD }, undefined)).kind, 'deny');
});

// ------------------------------------ 任务登记册与监督器（9.0.0） ---

test('指挥者协议不注入给 teammate（0.4.0 修复的系统提示泄漏）', () => {
  // 0.3.x 的现场：teammate 与指挥者共用同一个 preset scope，于是每个执行者的
  // 系统提示里都带着整份「指挥者模式 … 你不执行操作」（约 4.4 KB/请求），
  // 既浪费 token 又和它自己的执行者人设打架。0.4.0 起 section 按 agent 判定。
  const { record } = boot();
  const section = record.sections[0];
  assert.equal(section.text({ agent: TEAMMATE }), '');
  // 不传 agent（旧调用方 / 单测直接调用）时仍按指挥者渲染 —— 不能因为拿不到身份就整段消失。
  assert.ok(section.text().includes('指挥者模式'));
  assert.ok(section.text({ agent: LEAD }).includes('指挥者模式'));
});

test('名册里每个 specialist 注册一个 preset 与一个前台工具', async () => {
  const { record } = boot({ specialists: ROSTER });
  await flush();

  assert.equal(record.presets.length, 2);
  assert.deepEqual(specialistTools(record).map((tool) => tool.name).sort(), ['subagent_architect', 'subagent_reviewer']);
  for (const preset of record.presets) {
    // preset 是完整组合：必须带能力行与人设行。
    assert.ok(preset.plugins.some((row) => row.name === 'dsh-commander-mode/specialist'));
    assert.ok(preset.plugins.some((row) => row.id === 'tool-fs'));
    assert.ok(!preset.plugins.some((row) => row.id === 'commander-mode-agent'), 'specialist 不能挂指挥者协议');
  }
  for (const tool of specialistTools(record)) {
    assert.equal(tool.parameters.type, 'object');
    assert.deepEqual(tool.parameters.required, ['task']);
    assert.equal(tool.output.schema.type, 'object');
  }
});

test('maxSpecialists 从配置服务读，名册被截断', async () => {
  const settings = makeSettings({ specialists: ROSTER, options: { maxSpecialists: 1 } });
  const { record } = boot({ settings });
  await flush();
  assert.equal(specialistTools(record).length, 1);
  assert.equal(specialistTools(record)[0].name, 'subagent_architect');
});

test('工具执行会带 agentPreset 与模型覆盖，并返回子代理结算文本', async () => {
  // 同步回退路径（0.5.0 行为）：显式关掉异步。
  const settings = makeSettings({ specialists: [ROSTER[1]], options: { asyncDelegation: false } });
  const { record } = boot({ settings });
  await flush();
  const tool = specialistTools(record)[0];
  assert.equal(tool.name, 'subagent_reviewer');

  const value = await tool.execute({ task: '审一下这个改动' }, { agent: LEAD, signal: new AbortController().signal });
  assert.equal(record.activations.length, 1);
  const activation = record.activations[0];
  // 7.0.0 修复：DSH 0.2.2-rc.2 的 `SubagentActivationSpec` 要求 `prompt` / `parent` /
  // `agentPreset` / `agentOptions` / `maxDepth` 在**顶层**（旧代码包在 `request: {…}` 里，
  // 运行时读 `spec.parent.id` 会抛 `Cannot read properties of undefined (reading 'id')`，
  // 真实会话 session-fb21d6a0）。
  assert.equal(activation.provider, 'spawn');
  assert.equal(activation.delivery, 'caller');
  assert.equal(activation.parent, LEAD);
  assert.equal(activation.request, undefined, '不得再有 request 包装（rc.2 契约）');
  assert.equal(activation.agentOptions.provider, 'sub2api');
  assert.equal(activation.agentOptions.model, 'gpt-6.1-sol');
  assert.ok(activation.agentPreset.startsWith('commander-specialist-reviewer-'));
  assert.equal(activation.prompt[0].text, '审一下这个改动');

  assert.equal(value.childId, 'child-1');
  assert.equal(value.stopReason, 'completed');
  assert.equal(value.text, '子代理答复');
  assert.equal(value.truncated, false);
});

test('名册更新后，旧工具执行会被拒绝（重新读名册）', async () => {
  const { record, settings } = boot({ specialists: [ROSTER[1]] });
  await flush();
  const tool = record.tools.find((entry) => entry.name === 'subagent_reviewer');
  assert.ok(tool);

  settings.update([]);
  await flush();
  await assert.rejects(
    async () => tool.execute({ task: 'x' }, { agent: LEAD, signal: new AbortController().signal }),
    /不在当前名册/u,
  );
});

test('配置服务广播变化时重建 specialist', async () => {
  const { record, settings } = boot({ specialists: [...ROSTER] });
  await flush();
  assert.deepEqual(specialistTools(record).map((tool) => tool.name).sort(), ['subagent_architect', 'subagent_reviewer']);

  settings.update([{ id: 'tester', provider: 'sub2api', model: 'glm-5.3-flash', description: '负责测试' }]);
  await flush();

  assert.equal(record.presets.length, 1);
  assert.ok(record.presets[0].id.startsWith('commander-specialist-tester-'));
  assert.deepEqual(specialistTools(record).map((tool) => tool.name), ['subagent_tester'], '旧工具已释放，只留新工具');
});

test('没有 specialist 服务的部署里只退化协议，不炸', async () => {
  const { record } = boot({ withSpecialistServices: false });
  await flush();
  assert.equal(record.presets.length, 0);
  assert.ok(record.tools.every((tool) => tool.name === 'commander_task_report'));
  assert.equal(record.sections.length, 2);
});

test('4.0.0：协议不再点名具体 specialist 工具名', async () => {
  const { record } = boot({ specialists: ROSTER });
  const textBefore = record.sections[0].text({ agent: LEAD });
  assert.ok(!textBefore.includes('subagent_architect'), '安装完成前协议不应点名工具');

  await flush();
  const textAfter = record.sections[0].text({ agent: LEAD });
  assert.ok(!textAfter.includes('subagent_architect'));
  assert.ok(!textAfter.includes('subagent_reviewer'));
  assert.ok(textAfter.includes('subagent'));
});

// ---------------------------------------------------------------- 0.6.0 工单 ---

/** 一个内存账本（真实 CommanderLedger，测试不碰磁盘）。 */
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

/** 取 `tools/post-execute` 的监听器。 */
function postExecute(record) {
  return listenerOf(record, 'tools/post-execute');
}

/** 一张登记了计划授权与工单的账本。 */
function ledgerWithWork() {
  const ledger = memoryLedger();
  ledger.recordMandate({ sessionId: 'session-lead', planHash: 'h1', planSummary: '实现 X' });
  const task = ledger.createTask({
    sessionId: 'session-lead',
    title: '实现 X',
    acceptance: ['实现完成并自测通过'],
    scope: ['src/x.js'],
  });
  // 旧断言里的字段名是工单时代的；9.0.0 用登记册任务，保留 ticket 变量别名减少改动。
  return { ledger, ticket: task, task };
}

/**
 * 0.6.0 / 0.7.0 派发门禁类用例的配置夹具：显式关掉 3.0.0 的层级门禁。
 *
 * ## 为什么需要它（这不是放宽断言）
 *
 * 3.0.0 在 `tools/pre-execute` 上加了三条层级门禁，且**排在** 0.6.0 的 Mandate/工单
 * 派发门禁之前（`agent.js`：层级门禁 → 执行边界 → 禁止等待 → 异步容量 → 派发门禁）。
 * 于是指挥官（Lead）直接调 `subagent_<id>` 时，先被 `evaluateSpecialistDispatch()`
 * 拒绝（「团队活交给小组长」），**永远走不到** Mandate/工单那一层。
 *
 * 而下面这些用例验证的正是「Mandate / 工单 / Assignment / STATUS 回报 / 异步结算」这一层
 * 的行为（它们仍然全部有效，只是被新门禁挡在前面了）。所以这里把层级门禁显式关掉来
 * **隔离被测对象**：断言一条没改，只是让请求真的能到达被验证的那道门禁。
 *
 * 层级门禁**默认开启**时的行为由两处覆盖：
 * - `test/guard-hierarchy.test.mjs`（纯函数判定）；
 * - `test/hierarchy-wiring.test.mjs`（真实 `apply()` 接线，Lead 被拒 / teammate 放行）。
 *
 * @param {{ options?: object, specialists?: object[] }} [initial] - 与 `makeSettings` 相同。
 * @returns {object} `commanderSettings` 替身。
 */
function dispatchGateSettings(initial = {}) {
  return makeSettings({
    ...initial,
    options: { delegationHierarchy: false, ...(initial.options ?? {}) },
  });
}

// ---------------------------------------------------------------- 0.7.0 异步 ---

/** 一个可手动结算的 Promise（不需要额外依赖）。 */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** 记录 `agent.steer()` 的指挥者（会话 id 与 ledgerWithWork 一致）。 */
function steeringAgent(steers) {
  return {
    id: 'session-lead',
    session: { id: 'session-lead', header: { id: 'session-lead' } },
    steer: (message) => steers.push(message),
  };
}

// ------------------------------------------- 0.8.0 Worker（7.0.0 下线，7.0.1 实现删除） ---

// ---------------------------------------------------------------- 0.8.1 派发失败记账 ---

// -------------------------------------- 7.19.0 结算通知补投 ---

// -------------------------------------- 7.17.1 看门狗的状态词 bug ---

// -------------------------------------- 7.17.0 不许重复建小组长 ---

// -------------------------------------- 7.13.0 不许用轮询代替等待 ---

test('7.13.0：中间夹了干活就不会被当成轮询', async () => {
  const listener = preExecute(boot().record);
  const agent = { id: 'session-poll2', session: { id: 'session-poll2', header: { id: 'session-poll2' } } };
  // 查 → 干活 → 查 → 干活 …… 交替 12 轮，都不该被拦
  for (let i = 0; i < 12; i += 1) {
    const look = await listener({ name: 'team_task_list', agent }, spyNext().next);
    assert.notEqual(look?.kind, 'deny', `第 ${i + 1} 轮查状态不该被拒`);
    await listener({ name: 'send_message', agent, arguments: { agent: 'x', message: 'y' } }, spyNext().next);
  }
  assert.ok(true, '交替调用全程放行');
});

// --------------------------------------------- 禁止等待（整条链生效） ---

test('禁止等待：Lead 调 wait_agent 一律被拒（不是"超长才拒"）', async () => {
  // 用户 2026-11-11 补充要求：**禁止等待子智能体，且不设开关**。2.0.0 的"超长才拒"
  // 已整体下线 —— 现在缺省参数、60 秒、30 分钟都一样拒。
  const listener = preExecute(boot().record);
  for (const args of [undefined, {}, { timeout_ms: 30_000 }, { timeout_ms: 60_000 }, { timeout_ms: 1_800_000 }]) {
    const decision = await listener({ name: 'wait_agent', agent: LEAD, arguments: args }, spyNext().next);
    assert.equal(decision?.kind, 'deny', `args=${JSON.stringify(args)} 时 wait_agent 应被拒绝`);
    assert.ok(decision.reason.includes('硬禁用'), decision.reason);
    assert.ok(decision.reason.includes('没有开关'), decision.reason);
    // 拒因要写明整条链都不许等（用户追加的「不要等」）。
    assert.ok(decision.reason.includes('整条链都不许等'), decision.reason);
    assert.ok(decision.reason.includes('完成通知'), decision.reason);
  }
});

test('禁止等待：没有开关（配置里没有 maxWaitMs，任何配置都不改变判定）', async () => {
  // 旧用例「maxWaitMs=0 时关闭」的**反向**断言：现在不存在能关掉它的配置。
  // 即使夹具塞进旧的 maxWaitMs:0、关掉 delegationHierarchy、清空 blockedTools，
  // wait_agent 仍然被拒 —— 因为这条门禁不读配置。
  const settings = makeSettings({ options: { maxWaitMs: 0, delegationHierarchy: false, blockedTools: [] } });
  const { record } = boot({ settings });
  const listener = preExecute(record);
  const decision = await listener({ name: 'wait_agent', agent: LEAD, arguments: { timeout_ms: 1_800_000 } }, spyNext().next);
  assert.equal(decision?.kind, 'deny', '没有任何配置能放开 wait_agent');
  assert.ok(decision.reason.includes('没有开关'), decision.reason);
  // 夹具里**故意**塞了旧键（模拟旧 profile patch 仍写着 maxWaitMs:0）：门禁照样拒，
  // 因为它根本不读配置。真实 config schema 里该键已删除，由 config.test.mjs 覆盖。
  assert.equal(settings.options().maxWaitMs, 0, '夹具确实带着旧配置键（用于证明它被忽略）');
});

test('整条链：读状态 / 派活工具放行；teammate / subagent / 身份读不到调 wait_agent 也拒', async () => {
  // 只拦 `wait_agent`：被拒之后该用的正是这些工具（与身份无关）。
  const listener = preExecute(boot().record);
  for (const toolName of ['team_task_get', 'team_task_list', 'team_task_get', 'send_message', 'interrupt_agent']) {
    const decision = await listener({ name: toolName, agent: LEAD, arguments: { timeout_ms: 1_800_000 } }, spyNext().next);
    assert.deepEqual(decision, { kind: 'allow' }, `${toolName} 不该被禁止等待门禁拦`);
  }
  // 用户明确「不要等」→ 整条链都不许等。早期这里曾放行 teammate，
  // 现在语义反转：小组长 / 子智能体 / 身份读不到一律拒（**不要**恢复成放行）。
  for (const [label, agent] of [['teammate', TEAMMATE], ['subagent', SUBAGENT], ['身份读不到', undefined]]) {
    for (const args of [undefined, { timeout_ms: 1_800_000 }]) {
      const decision = await listener({ name: 'wait_agent', agent, arguments: args }, spyNext().next);
      assert.equal(decision?.kind, 'deny', `${label} 的 wait_agent 也必须被拒（整条链生效）`);
      assert.ok(decision.reason.includes('整条链都不许等'), decision.reason);
    }
  }
});

// ------------------------------------------------- 7.2.0 结算门禁（接线） ---

// ------------------------------------------- 2.1.0：派活前先建树（可读提醒） ---

/**
 * 造一个时间线服务替身（`stateOf()` 返回带 `view` 的 TimelineState）。
 *
 * @param {object[]} trees - 计划树（空数组 = 还没建树）。
 * @returns {object} 服务替身。
 */
function timelineService(trees = []) {
  return {
    available: () => true,
    stateOf: () => ({ view: { trees, activeTreeId: trees[0]?.id ?? null, annotations: [], reports: [], error: null } }),
  };
}

test('2.1.0 接线：已经有计划树 → 不提醒（别在正常会话里刷屏）', async () => {
  const tree = {
    id: 'tree-1', title: '已有计划', description: '', createdAt: 1,
    tasks: [{ id: 't-1', parent: null, title: '做事', status: 'active', done: [0, 1], priority: null, description: '', timeShare: 1, remaining: null, mode: 'serial', note: '', details: '', createdAt: 1, updatedAt: 2 }],
  };
  const settings = makeSettings({ options: { requireMandate: false, requireTicket: false } });
  const { record } = boot({ settings, extraServices: { timeline: timelineService([tree]) } });
  const listener = preExecute(record);
  const agent = {
    id: 'session-lead',
    session: { id: 'session-lead', header: { id: 'session-lead' } },
    inject: (message) => record.injected.push(message),
  };
  await listener({ name: 'subagent', agent, arguments: { name: 'lead-a', prompt: '做事' } }, spyNext().next);
  assert.equal(record.injected.length, 0, '有树时不该提醒');
});

test('2.1.0 接线：时间线服务缺失 → 不提醒（建不了树，提醒只会变成做不到的指令）', async () => {
  const settings = makeSettings({ options: { requireMandate: false, requireTicket: false } });
  const { record } = boot({ settings });
  const listener = preExecute(record);
  const agent = {
    id: 'session-lead',
    session: { id: 'session-lead', header: { id: 'session-lead' } },
    inject: (message) => record.injected.push(message),
  };
  await listener({ name: 'subagent', agent, arguments: { name: 'lead-a', prompt: '做事' } }, spyNext().next);
  assert.equal(record.injected.length, 0, '没有 timeline 服务时提醒无意义');
});

test('2.1.0 接线：非派发工具 / 被门禁拒掉的派发都不提醒', async () => {
  const settings = makeSettings({ options: { requireMandate: false, requireTicket: false } });
  const { record } = boot({ settings, extraServices: { timeline: timelineService([]) } });
  const listener = preExecute(record);
  const agent = {
    id: 'session-lead',
    session: { id: 'session-lead', header: { id: 'session-lead' } },
    inject: (message) => record.injected.push(message),
  };
  // 只读工具：不是派发，不提醒。
  await listener({ name: 'read', agent, arguments: { path: 'a' } }, spyNext().next);
  assert.equal(record.injected.length, 0);
  // 被硬门禁拒掉的派发（`workflow` 对指挥官一律拒绝）：提醒不该跟着失败一起出现。
  const denied = await listener({ name: 'workflow', agent, arguments: { prompt: 'x' } }, spyNext().next);
  assert.equal(denied?.kind, 'deny');
  assert.equal(record.injected.length, 0, '被拒的派发不该收到"先建树"提醒');
});

// ------------------------------------------------ 4.0.0 新生命周期接线 ---

const V4_TREE = {
  id: 'tree-1',
  title: '计划',
  description: '',
  createdAt: 1,
  lastTaskUpdate: 2,
  tasks: [{
    id: 't-1', parent: null, title: '做事', status: 'pending', done: [0, 1], timeShare: 1,
    remaining: null, mode: 'serial', description: '验收', note: '', details: '', priority: null, createdAt: 1, updatedAt: 2,
  }],
};

test('4.0.0 接线：没有计划树不能派发；有计划未确认被拒；用户确认后放行计划门禁', async () => {
  const empty = boot({ extraServices: { timeline: timelineService([]) } });
  const lead = { ...LEAD, inject: (message) => empty.record.injected.push(message) };
  const first = await preExecute(empty.record)(
    { name: 'subagent', agent: lead, arguments: { name: 'lead-a', prompt: '做事' } },
    spyNext().next,
  );
  assert.equal(first?.kind, 'deny');
  assert.ok(first.reason.includes('还没有计划树') || first.reason.includes('不能派发'), first.reason);

  const gateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'commander-gate-'));
  const gateSettings = makeSettings({ options: { stateDir: gateDir } });
  const withTree = boot({ settings: gateSettings, extraServices: { timeline: timelineService([V4_TREE]) } });
  const lead2 = { ...LEAD, inject: (message) => withTree.record.injected.push(message) };
  const unconfirmed = await preExecute(withTree.record)(
    { name: 'subagent', agent: lead2, arguments: { name: 'lead-a', prompt: '做事' } },
    spyNext().next,
  );
  assert.equal(unconfirmed?.kind, 'deny');
  assert.ok(unconfirmed.reason.includes('尚未获得用户确认'), unconfirmed.reason);

  const post = listenerOf(withTree.record, 'tools/post-execute');
  await post(
    { name: 'ask_user_question', agent: lead2, arguments: { questions: [{ id: 'commander-plan', options: [{ label: '确认，开始执行' }] }] } },
    { content: [{ type: 'text', text: '用户选择了：确认，开始执行' }] },
    async () => ({ kind: 'allow' }),
  );
  const afterConfirm = await preExecute(withTree.record)(
    { name: 'subagent', agent: lead2, arguments: { name: 'lead-a', prompt: '做事' } },
    spyNext().next,
  );
  assert.equal(
    afterConfirm?.kind === 'deny' && /尚未获得用户确认|还没有计划树/.test(afterConfirm.reason),
    false,
    `确认后不应再被计划门禁拒绝：${JSON.stringify(afterConfirm)}`,
  );
  assert.ok(fs.existsSync(path.join(gateDir, 'gate-state', 'session-lead.json')), '确认签名要落盘');

  // 4.0.1：新 apply（模拟 Host 重启）从同一 stateDir 读回确认签名，不再要求重新确认。
  const restarted = boot({ settings: gateSettings, extraServices: { timeline: timelineService([V4_TREE]) } });
  const afterRestart = await preExecute(restarted.record)(
    { name: 'subagent', agent: { ...LEAD, inject: (message) => restarted.record.injected.push(message) }, arguments: { name: 'lead-a', prompt: '做事' } },
    spyNext().next,
  );
  assert.equal(
    afterRestart?.kind === 'deny' && /尚未获得用户确认|还没有计划树/.test(afterRestart.reason),
    false,
    `重启后不应丢失计划确认：${JSON.stringify(afterRestart)}`,
  );
  fs.rmSync(gateDir, { recursive: true, force: true });
});

test('4.0.0 接线：存在未完成活动树时不能新建第二棵树', async () => {
  const { record } = boot({ extraServices: { timeline: timelineService([V4_TREE]) } });
  const decision = await preExecute(record)(
    { name: 'timeline_tree', agent: LEAD, arguments: { action: 'start', title: '第二棵', description: '' } },
    spyNext().next,
  );
  assert.equal(decision?.kind, 'deny');
  assert.ok(decision.reason.includes('不能新建第二棵活动树'), decision.reason);
});

test('4.0.0 接线：L1 收到专属角色块；小组长不能加载 commander-mode 技能', async () => {
  const { record } = boot();
  const role = record.sections.find((section) => section.name === 'commander:lead-role');
  assert.ok(role, '必须注册 commander:lead-role section');
  assert.equal(role.text({ agent: LEAD }), '', '根会话不注入 L1 角色');
  assert.ok(role.text({ agent: TEAMMATE }).includes('L1 小组长'));

  const decision = await preExecute(record)(
    { name: 'skill', agent: TEAMMATE, arguments: { name: 'commander-mode' } },
    spyNext().next,
  );
  assert.equal(decision?.kind, 'deny');
  assert.ok(decision.reason.includes('不要加载') || decision.reason.includes('小组长'), decision.reason);
});

test('4.0.0 接线：没有独立验收报告时 team_task_update complete 被拒', async () => {
  const { record } = boot();
  const decision = await preExecute(record)(
    { name: 'team_task_update', agent: TEAMMATE, arguments: { action: 'complete', task_id: 'task-1' } },
    spyNext().next,
  );
  assert.equal(decision?.kind, 'deny');
  assert.ok(decision.reason.includes('还不能标为完成') || decision.reason.includes('独立验收'), decision.reason);
});

test('4.0.2 接线：task-1 的 ready 与 recon 的 verdict 互认，timeline_tasks done / complete 放行；整批拒绝给出拆分提示', async () => {
  const gateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'commander-gate-'));
  try {
    const settings = makeSettings({ options: { stateDir: gateDir } });
    const boardTasks = [{
      id: 'task-1',
      description: '数据基线。Timeline: tree-1; tasks=recon。回传给指挥者：≤1500 字符。',
    }];
    const tree = {
      ...V4_TREE,
      id: 'tree-1',
      tasks: [
        { ...V4_TREE.tasks[0], id: 'recon', title: '只读基线', status: 'pending' },
        { ...V4_TREE.tasks[0], id: 'unreported', title: '未提交报告', status: 'pending' },
      ],
    };
    const { record } = boot({
      settings,
      extraServices: { timeline: timelineService([tree]), agentTeams: { listTasks: async () => boardTasks } },
    });
    const reportTool = record.tools.find((tool) => tool.name === 'commander_task_report');
    assert.ok(reportTool, '必须注册 commander_task_report');
    const verifier = {
      id: 'session-verifier',
      session: { id: 'session-verifier', header: { id: 'session-verifier', parentSession: 'session-lead', origin: 'subagent', delegationDepth: 1 } },
    };
    await reportTool.execute(
      { task_id: 'task-1', kind: 'ready', summary: 'recon 基线完成', evidence: ['docs/recon_survey.md'] },
      { agent: TEAMMATE },
    );
    await reportTool.execute(
      { task_id: 'recon', kind: 'verdict', verdict: 'pass', summary: '独立核对通过', evidence: ['独立复跑通过'] },
      { agent: verifier },
    );

    // 团队任务 complete（按 task-1 查，verdict 在 recon 下）→ 互认放行。
    const teamNext = spyNext();
    const teamDecision = await preExecute(record)(
      { name: 'team_task_update', agent: TEAMMATE, arguments: { action: 'complete', task_id: 'task-1' } },
      teamNext.next,
    );
    assert.equal(teamDecision?.kind, 'allow', JSON.stringify(teamDecision));
    assert.equal(teamNext.calls.count, 1);

    // 时间线 done（按 recon 查，ready 在 task-1 下）→ 互认放行。
    const timelineNext = spyNext();
    const timelineDecision = await preExecute(record)(
      { name: 'timeline_tasks', agent: LEAD, arguments: { tree: 'tree-1', tasks: [{ id: 'recon', status: 'done', done: [1, 1] }] } },
      timelineNext.next,
    );
    assert.equal(timelineDecision?.kind, 'allow', JSON.stringify(timelineDecision));
    assert.equal(timelineNext.calls.count, 1);

    // 同批里有一个未提交报告的 done → 整批拒绝，并告知整批未生效、需拆分重试。
    const denied = await preExecute(record)(
      { name: 'timeline_tasks', agent: LEAD, arguments: { tree: 'tree-1', tasks: [{ id: 'recon', status: 'done' }, { id: 'unreported', status: 'done' }] } },
      spyNext().next,
    );
    assert.equal(denied?.kind, 'deny');
    assert.ok(denied.reason.includes('整批未生效'), denied.reason);
    assert.ok(denied.reason.includes('拆成两次调用'), denied.reason);
  } finally {
    fs.rmSync(gateDir, { recursive: true, force: true });
  }
});
