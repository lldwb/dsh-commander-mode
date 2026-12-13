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
import test from 'node:test';

import { apply, FALLBACK_OPTIONS, SECTION_NAME, SECTION_ORDER } from '../agent.js';
import { DEGENERATION_FIRE_LIMIT } from '../lib/degeneration-guard.js';
import { DEFAULT_BLOCKED_TOOLS } from '../lib/guard.js';
import { emptyLedger } from '../lib/ledger.js';
import { CommanderLedger } from '../lib/ledger-service.js';
import { PLAN_CONFIRM_LABEL, PLAN_QUESTION_ID } from '../lib/tickets.js';
import { isOpenTask } from '../lib/task-register.js';
import { TASK_CONTEXT_NAME, TASK_CONTEXT_ORDER } from '../lib/task-context.js';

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
    // 3.1.0：`maxWaitMs` 已随「禁止等待子智能体、不设开关」删除，夹具里不再提供。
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
  assert.equal(record.sections.length, 1);
  assert.equal(record.sections[0].name, SECTION_NAME);
  assert.equal(record.sections[0].order, SECTION_ORDER);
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
  assert.equal(made.record.sections.length, 1);
  const text = made.record.sections[0].text({ agent: LEAD });
  assert.ok(text.includes('指挥者'));
  assert.ok(text.includes('ask_user_question'));
  preExecute(made.record);
  // 默认值来自 resolveConfig(undefined)，与 schema 默认一致。
  assert.equal(FALLBACK_OPTIONS.confirmPlan, true);
  // 1.95.0（用户 2026-12-08）：默认 6 / 8 / 4；小组长额度回落到 8。
  assert.equal(FALLBACK_OPTIONS.maxTeammates, 8);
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
  assert.equal(record.sections.length, 1);
  assert.ok(record.listeners.some((item) => item.event === 'tools/pre-execute'));
});

test('注册了确定性钩子：门禁、计划清单记录、结算兜底、通知链兜底、退化看门狗、清理', () => {
  // 门禁（不执行操作）+ 计划清单记录（todo_write 之后更新账本）+ 回合结束兜底（结算同步）
  // + 7.5.0 通知链兜底（subagent/end → 父级是小组长时补 steer 唤醒）
  // + 7.22.0 退化输出看门狗（agent/assistant-stream → 重复循环时中途掐断）
  // + 7.24.0 冷唤醒兜底 / 开场补投（agent/created → 记录 root 与父子链、补投积压通知）
  // + 7.16.0 `dispose`（停掉停滞看门狗的定时器，避免热重载后留下多个定时器）。
  // + 1.96.1 分支计账的**全局**监听（agent/created / agent/disposed / session/event）——
  //   见 `test/branch-limit-gate.test.mjs` 的说明；它们必须与主监听分开、只能做计数。
  const events = boot().record.listeners.map((item) => item.event);
  assert.deepEqual([...events].sort(), [
    'agent/assistant-stream',
    'agent/created',
    'agent/created',
    'agent/disposed',
    'agent/disposed',
    'agent/turn-stopping',
    'dispose',
    'session/event',
    'session/event',
    'session/event',
    'subagent/end',
    // 1.93.0：指挥者注意力面（只裁剪指挥者根会话的提示词）。
    'system-prompt/assemble',
    'tools/post-execute',
    'tools/pre-execute',
  ]);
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

test('7.28.0 接线：有离线下级时，运行时上下文里出现"重启后续做"提示', async () => {
  // 用户 2026-11-25：「重启后应该复用之前被停止的会话，而不是单独开」。
  // 判据：`subagents.listDescendants()` 里 kind=child/depth=1 的行 → 用 agents.get 判在线；
  // 离线的在**每一轮**运行时上下文里列出来（异步刷新 + 同步读缓存，所以要喂两轮）。
  const rows = [
    { kind: 'child', depth: 1, id: 'session-lead-a', path: 'lead-a', mode: 'continuable', activity: 'inactive' },
    { kind: 'child', depth: 1, id: 'session-lead-b', path: 'lead-b', mode: 'continuable', activity: 'running' },
  ];
  const built = boot({
    extraServices: {
      subagents: { listDescendants: async () => rows },
      // lead-b 在线，lead-a 离线
      agents: { get: (id) => (id === 'session-lead-b' ? { id } : undefined) },
    },
  });
  const definition = taskContext(built.record);
  const root = { id: 'session-root', session: { id: 'session-root', header: { id: 'session-root' } } };

  // 第一轮只触发后台刷新，第二轮才读到快照。
  definition.text({ agent: root });
  await flush();
  const text = definition.text({ agent: root });

  assert.ok(text.includes('重启后续做'), `上下文里应有重启续做提示：${text.slice(0, 200)}`);
  assert.ok(text.includes('`lead-a`'), '离线下级要点名');
  assert.ok(text.includes('`session-lead-a`'), '离线清单里带会话 id');
  assert.equal(text.includes('`lead-b`（`session-lead-b`）'), false, '在线的不能进"别新开"清单');
  assert.ok(text.includes('session_resume_subagents'), '要给出恢复工具名');
  assert.ok(text.includes('lead-b'), '在线的要单独说明可以直接 send_message');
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
    { name: 'read', agent: LEAD },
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

test('blockedTools 从配置服务读，可以收窄或放宽', async () => {
  const custom = preExecute(boot({ settings: makeSettings({ options: { blockedTools: ['pwsh'] } }) }).record);
  assert.equal((await custom({ name: 'pwsh', agent: LEAD }, () => Promise.resolve({ kind: 'allow' }))).kind, 'deny');
  assert.equal(
    (await custom({ name: 'write', agent: LEAD }, () => Promise.resolve({ kind: 'allow' }))).kind,
    'allow',
    'write 不在自定义清单里，应当放行',
  );

  const off = preExecute(boot({ settings: makeSettings({ options: { blockedTools: [] } }) }).record);
  assert.equal((await off({ name: 'write', agent: LEAD }, () => Promise.resolve({ kind: 'allow' }))).kind, 'allow');
});

test('没有派发工具时放行，避免会话死锁', async () => {
  const listener = preExecute(boot().record);
  const strandedLead = {
    id: 'session-lead',
    session: { header: { id: 'session-lead' } },
    ctx: { tools: { getAll: () => [{ name: 'read' }, { name: 'write' }] } },
  };
  const { next, calls } = spyNext();
  const decision = await listener({ name: 'write', agent: strandedLead }, next);
  assert.equal(decision.kind, 'allow');
  assert.equal(calls.count, 1);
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

test('7.0.0：只有 specialist 工具时不算有派发通道（任何配置下都放行 write 避免死锁）', async () => {
  // `hasUsableDispatchChannel()`：7.0.0 起一次性专家对指挥官是**不可配置**的硬门禁拒绝，
  // 所以视图里只有 `subagent_<id>` 等于没有可用通道 → `canDelegate === false` → 放行 write
  // （宁可漏拦，不可拦死）。传旧的 `delegationHierarchy: false` 也不再改变判定。
  const specialistLead = leadWithTools(['subagent_reviewer', 'read', 'write']);
  const listener = preExecute(boot({ specialists: ROSTER }).record);
  const { next, calls } = spyNext();
  const allowed = await listener({ name: 'write', agent: specialistLead }, next);
  assert.deepEqual(allowed, { kind: 'allow' }, '一次性专家工具不算通道 → 放行（逃生门）');
  assert.equal(calls.count, 1, '放行必须走 next');

  const relaxedSettings = makeSettings({ specialists: ROSTER, options: { delegationHierarchy: false } });
  const relaxed = preExecute(boot({ settings: relaxedSettings }).record);
  const stillAllowed = await relaxed({ name: 'write', agent: specialistLead }, spyNext().next);
  assert.deepEqual(stillAllowed, { kind: 'allow' }, '7.0.0：delegationHierarchy 不再把 specialist 算成通道');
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

test('6.0.0 接线：section 文本不再按工具视图改口（hasTeamTools 探测已删除）', async () => {
  const { record } = boot({ specialists: ROSTER });
  await flush();
  const section = record.sections[0];
  // 6.0.0：`hasTeamTools` 选项与"没有 Team"降级段都已删除；section 只按**已安装名册**渲染，
  // 与 agent 的工具视图无关 —— 所以下面两份视图得到同一份正常的两通道文本。
  const noTeam = section.text({ agent: leadWithTools(['read', 'write', 'subagent_architect', 'subagent_reviewer']) });
  assert.ok(!noTeam.includes('本部署**没有**智能体团队'), noTeam.slice(0, 400));
  assert.ok(noTeam.includes('subagent_architect'), '名册已安装，通道 A 照常点名工具');
  assert.ok(noTeam.includes('只有小组长用'), 'Team 常驻：任何工具视图下都走正常的两通道说明');

  const withTeam = section.text({ agent: leadWithTools(['read', 'subagent', 'send_message', 'subagent_architect']) });
  assert.equal(withTeam, noTeam, 'section 不再随工具视图变化（旧降级改口已删除）');
});

test('7.0.0 接线：blockedTools 禁掉 Team 通道不再造成死锁（workflow 不算通道 → 直接放行）', async () => {
  // 死锁场景：`canDelegate` 若只看工具视图，用户把 Team 工具写进 blockedTools 后仍会得到
  // "能派活"的假结论 → 执行边界继续拦 write → 而真正能调用的派发工具全被禁。
  // 7.0.0：workflow / 名册专家 / Worker 都**不是**指挥官的通道，所以"Team 被禁"就等于
  // "没有任何可用派活通道" → 必须放行 write（逃生门）。
  const lead = leadWithTools(['read', 'write', 'subagent_architect', 'workflow']);

  // ① Team 工具被 block（workflow 还在也不算通道）→ 无可用通道 → 放行 write。
  const withWorkflow = makeSettings({
    options: { blockedTools: [...DEFAULT_BLOCKED_TOOLS, 'subagent', 'subagent_fork', 'send_message'] },
  });
  const { next, calls } = spyNext();
  const allowed = await preExecute(boot({ settings: withWorkflow }).record)({ name: 'write', agent: lead }, next);
  assert.deepEqual(allowed, { kind: 'allow' }, '7.0.0：workflow 不算通道 → 没有可用派活通道时必须放行');
  assert.equal(calls.count, 1, '放行必须走 next');

  // ② Team 通道可用时照常拦 write（证明上面的放行确实是"没有通道"导致的，不是门禁坏了）。
  const teamLead = leadWithTools(['read', 'write', 'subagent', 'send_message']);
  const denied = await preExecute(boot().record)({ name: 'write', agent: teamLead }, spyNext().next);
  assert.equal(denied?.kind, 'deny', '有 Team 通道时执行边界应拦 write');
  assert.equal(denied.reason.includes('write'), true, denied.reason);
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
  assert.equal(await listener({ name: 'read', agent: LEAD }, undefined), undefined);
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

test('注册了任务登记册运行时上下文，名字与 order 是约定的', () => {
  const { record } = boot();
  const context = taskContext(record);
  assert.equal(context.name, TASK_CONTEXT_NAME);
  assert.equal(context.name, 'commander:tasks');
  // 排在 TEAM_IDENTITY（125）之后、HARNESS_SOURCE（200）之前。
  assert.equal(context.order, TASK_CONTEXT_ORDER);
  assert.equal(context.order, 130);
  // 每轮求值：text 必须是函数而不是静态字符串。
  assert.equal(typeof context.text, 'function');
});

test('根治：根 agent 没有任务时，任务登记册上下文安静（不再有看板噪声）', () => {
  const { record } = boot();
  assert.equal(taskContext(record).text({ agent: LEAD }), '');
});

test('被委派 agent 只拿执行者看板，不拿指挥者登记册', () => {
  const { record } = boot();
  // L1 小组长：没有下级 → 提示"先拆再扇出"。
  const lead = taskContext(record).text({ agent: TEAMMATE });
  assert.ok(lead.includes('小组长'), lead);
  assert.ok(lead.includes('先拆再扇出'), lead);
  assert.ok(!lead.includes('任务登记册'), '执行者不该拿到指挥者登记册');
  // L2 子智能体：不再向下派 + 不等待/不轮询 + 结论写进最终答复。
  const child = taskContext(record).text({ agent: { session: { header: { delegationDepth: 2 } } } });
  assert.ok(child.includes('L2 子智能体'), child);
  assert.ok(child.includes('不再向下派'), child);
  assert.ok(child.includes('不等待'), child);
  assert.ok(child.includes('最终答复'), child);
});

test('9.0.0：登记册有任务时，上下文渲染出任务行与下一步', () => {
  const ledger = memoryLedger();
  ledger.createTask({
    sessionId: 'session-lead',
    title: '安装器优化',
    acceptance: ['安装器可离线安装'],
    scope: ['installer.js'],
    nextAction: '把安装器脚本改成幂等',
  });
  const { record } = boot({ ledger });
  const text = taskContext(record).text({ agent: LEAD });
  assert.ok(text.includes('安装器优化'), text);
  assert.ok(text.includes('t-1'), text);
});

test('9.0.0：turn-stopping 用登记册 attention 注入一次，同一 turn 不重复', () => {
  const ledger = memoryLedger();
  const task = ledger.createTask({
    sessionId: 'session-lead',
    title: '安装器优化',
    acceptance: ['安装器可离线安装'],
    scope: ['installer.js'],
  });
  ledger.recordReport(task.id, 'session-lead', { status: 'blocked', summary: '等用户确认口径', question: '选 A 还是 B？' });
  const { record } = boot({ ledger });
  // 9.0.0：监督器只对**被跟踪的指挥者**生效 —— 走真实的 agent/created 接线。
  const created = listenerOf(record, 'agent/created');
  const agent = injectableLead();
  created({ agent });
  const stop = listenerOf(record, 'agent/turn-stopping');

  stop({ agent, turn: 1, signal: { aborted: false } });
  assert.equal(agent.injected.length, 1, '应当注入一次 attention 摘要');
  const message = agent.injected[0];
  assert.equal(message.role, 'user');
  assert.notEqual(message.source.kind, 'user', '不能冒充用户输入');
  const text = message.content.map((part) => part.text ?? '').join('');
  assert.ok(text.includes('attention') || text.includes('待处理'), text);
  assert.ok(text.includes('t-1'), text);

  // 同一回合再收尾一次：不重复注入。
  stop({ agent, turn: 1, signal: { aborted: false } });
  assert.equal(agent.injected.length, 1, '同一 turn 只注入一次');

  // 已中断的回合：不注入。
  stop({ agent, turn: 2, signal: { aborted: true } });
  assert.equal(agent.injected.length, 1);
});

test('9.0.0：迁移提示进入运行时上下文（按会话幂等）', () => {
  let state = emptyLedger();
  const ledger = new CommanderLedger({
    file: 'memory.json',
    migration: {
      from: 1,
      at: Date.now(),
      backupFile: 'memory.json.bak-x',
      tasks: 2,
      planTasks: 0,
      sessions: [{ sessionId: 'session-lead', tickets: 2, planItems: 0 }],
      dropped: { syncSnapshots: 0, fields: [] },
      warnings: [],
    },
    load: () => ({ state }),
    save: (_file, next) => {
      state = JSON.parse(JSON.stringify(next));
    },
  });
  ledger.load();
  const { record } = boot({ ledger });
  const created = listenerOf(record, 'agent/created');
  const agent = injectableLead();
  created({ agent });
  const context = taskContext(record);
  const first = context.text({ agent });
  assert.ok(first.includes('旧任务已自动迁移'), first);
  assert.ok(first.includes('2 张单'), first);
  // 第二次求值：不再重复提示（按会话幂等）。
  const second = context.text({ agent });
  assert.ok(!second.includes('旧任务已自动迁移'), second);
});

test('9.0.0：写保护时上下文给出可执行提示', () => {
  const ledger = memoryLedger();
  ledger.writeProtected = true;
  const { record } = boot({ ledger });
  const created = listenerOf(record, 'agent/created');
  const agent = injectableLead();
  created({ agent });
  const text = taskContext(record).text({ agent });
  assert.ok(text.includes('账本未迁移'), text);
  assert.ok(text.includes('commander-migrate'), text);
});

test('9.0.0：post-execute 对账 —— 工单工具变更后登记册上下文立刻反映', async () => {
  const ledger = memoryLedger();
  const { record } = boot({ ledger });
  const created = listenerOf(record, 'agent/created');
  const agent = injectableLead();
  created({ agent });
  const context = taskContext(record);
  assert.equal(context.text({ agent }), '');

  // 模型建了一张单 → 工具后对账刷新缓存 → 下一步上下文里能看到它。
  const task = ledger.createTask({
    sessionId: 'session-lead',
    title: '安装器优化',
    acceptance: ['安装器可离线安装'],
    scope: ['installer.js'],
  });
  const post = record.listeners.find((item) => item.event === 'tools/post-execute');
  assert.ok(post, '必须注册 tools/post-execute 监听器');
  await post.listener({
    name: 'commander_ticket_create',
    agent,
    arguments: {},
  }, { isError: false }, async () => ({ kind: 'allow' }));
  await flush();
  const text = context.text({ agent });
  assert.ok(text.includes(task.id), text);
});

test('空名册不注册任何 specialist preset 或工具', async () => {
  const { record } = boot();
  await flush();
  assert.equal(record.presets.length, 0);
  assert.deepEqual(record.tools.map((tool) => tool.name).filter((name) => name.startsWith('subagent_')), []);
  // 0.6.0：工单工具与名册无关，空名册也应注册（它们是模式自身的能力）。
  // 1.97.0：新增执行者窄回报工具 commander_ticket_report（与名册同样无关）。
  // 0.3.0：它落在「按 Agent 可见层」里（只对执行者可见），所以两个来源一起看。
  const offered = [
    ...record.tools.map((tool) => tool.name),
    ...record.views.flatMap((view) => view.getAll().map((tool) => tool.name)),
  ];
  assert.deepEqual(
    [...new Set(offered.filter((name) => name.startsWith('commander_ticket')))].sort(),
    ['commander_ticket_create', 'commander_ticket_report', 'commander_ticket_update', 'commander_tickets'],
  );
  // 7.0.1：Worker Session 实现已删除 —— 任何配置下都不会注册 Worker 工具。
  assert.deepEqual(
    record.tools.map((tool) => tool.name).filter((name) => name.startsWith('commander_worker_')),
    [],
  );
});

test('1.97.0/0.3.0：commander_ticket_report 走按 Agent 可见层 —— 执行者可见、指挥者不可见', () => {
  const { record } = boot();
  // 0.3.0 起 `register(def, { when })` 已移除：按 Agent 的可见性由 include 层提供。
  assert.equal(record.toolOptions.every((entry) => entry.options === undefined), true,
    'register() 不得再带第二参数（0.3.0 只接受定义本身）');
  const report = record.views.find((view) => view.getAll().some((tool) => tool.name === 'commander_ticket_report'));
  assert.ok(report, '1.97.0 必须注册执行者窄回报工具（在按 Agent 可见层里）');
  assert.equal(report.get('commander_ticket_report', TEAMMATE)?.name, 'commander_ticket_report', '小组长可见');
  assert.equal(report.get('commander_ticket_report', SUBAGENT)?.name, 'commander_ticket_report', '子智能体可见');
  assert.equal(report.get('commander_ticket_report', LEAD), undefined, '指挥官不可见');
  assert.equal(report.get('commander_ticket_report')?.name, 'commander_ticket_report',
    '无 scope（目录 / 预登记）要列出，否则 include 的冲突检查与 restrict 都看不到它');
  // 同一层里还有只给指挥者的编排工具：判据按工具名分派，互不串台。
  assert.equal(report.get('commander_workflow', LEAD)?.name, 'commander_workflow', '指挥者可见编排工具');
  assert.equal(report.get('commander_workflow', TEAMMATE), undefined, '小组长不该自己开工作流');
});

test('1.97.0：小组长 send_message 会被记为一次进度回报（心跳字段名是 status）', async () => {
  // 现场（1.65.0 起）：noteLeadHeartbeat 用 { report:'progress' } 调 recordReport，
  // 而 applyReport 只认 status → 抛「未知的回报状态」并被 catch 吞掉，心跳从未生效。
  // 这条接线级用例直接驱动 tools/post-execute 监听器，断言账本真的被写。
  let state = emptyLedger();
  const ledger = new CommanderLedger({
    file: 'memory.json',
    now: () => 1_700_000_000_000,
    load: () => ({ state }),
    save: (_file, next) => {
      state = JSON.parse(JSON.stringify(next));
    },
  });
  ledger.load();
  const { record } = boot({ ledger });
  const task = ledger.createTask({
    sessionId: 'session-lead',
    title: '心跳验证',
    acceptance: ['心跳能落账'],
    scope: ['reports/'],
  });
  ledger.recordAssignment(task.id, 'session-lead', { channel: 'team', toolName: 'subagent', ref: 'hb-lead' });
  ledger.setOwner(task.id, 'session-lead', { sessionId: null, name: 'hb-lead', alive: null });
  assert.equal(ledger.getTask(task.id, 'session-lead').state, 'working');

  const agent = {
    name: 'hb-lead',
    session: {
      id: 'session-child',
      header: { id: 'session-child', parentSession: 'session-lead', origin: 'subagent', delegationDepth: 1 },
      requestHeader: () => ({ parentSession: 'session-lead' }),
    },
  };
  const post = listenerOf(record, 'tools/post-execute');
  await post({ name: 'send_message', agent, arguments: { agent: 'lead', message: '进度：还在做' } }, { isError: false }, () => Promise.resolve({ kind: 'allow' }));
  await flush();

  const after = ledger.getTask(task.id, 'session-lead');
  assert.equal(after.assignment.report, 'progress', '心跳必须真的落账（旧代码这里永远是 null）');
  assert.equal(after.assignment.lastReportAt, 1_700_000_000_000);

  // 1.97.2（真实 Loader E2E）：运行时 agent.name 可能是泛名 `lead`，只按名字匹配会再次
  // 让心跳静默失效；owner.sessionId 才是权威，这里断言「sessionId 命中即落账」。
  const task2 = ledger.createTask({
    sessionId: 'session-lead',
    title: '心跳验证（泛名执行者）',
    acceptance: ['心跳能落账'],
    scope: ['reports/'],
  });
  ledger.recordAssignment(task2.id, 'session-lead', { channel: 'team', toolName: 'subagent', ref: 'lead' });
  ledger.setOwner(task2.id, 'session-lead', { sessionId: 'session-child-2', name: 'lead', alive: true });
  const genericAgent = {
    name: 'lead',
    session: {
      id: 'session-child-2',
      header: { id: 'session-child-2', parentSession: 'session-lead', origin: 'subagent', delegationDepth: 1 },
      requestHeader: () => ({ parentSession: 'session-lead' }),
    },
  };
  await post({ name: 'send_message', agent: genericAgent, arguments: { agent: 'lead', message: '进度：还在做' } }, { isError: false }, () => Promise.resolve({ kind: 'allow' }));
  await flush();
  assert.equal(ledger.getTask(task2.id, 'session-lead').assignment.report, 'progress', '泛名执行者按 sessionId 命中也应落账');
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
  assert.equal(record.tools.length, 0);
  assert.equal(record.sections.length, 1);
});

test('协议只在 specialist 真的安装成功后才点名工具', async () => {
  const { record } = boot({ specialists: ROSTER });
  const textBefore = record.sections[0].text({ agent: LEAD });
  assert.ok(!textBefore.includes('subagent_architect'), '安装完成前协议不应点名工具');

  await flush();
  const textAfter = record.sections[0].text({ agent: LEAD });
  assert.ok(textAfter.includes('subagent_architect'));
  assert.ok(textAfter.includes('subagent_reviewer'));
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

test('0.6.0 门禁：没有计划授权时拒绝派发，并给出固定确认格式', async () => {
  const ledger = memoryLedger();
  // 7.0.0：派发通道硬门禁**不可配置**，所以这里用合法的 Team 建人工具 `subagent`
  // 来隔离被测对象（Mandate 门禁）；一次性专家/Worker 的拒绝由通道门禁用例覆盖。
  const { record } = boot({ ledger, settings: dispatchGateSettings() });
  await flush();
  const listener = preExecute(record);

  const denied = await listener(
    { name: 'subagent', agent: LEAD, arguments: { prompt: '实现 X [ticket:t-1]' } },
    spyNext({ kind: 'allow' }).next,
  );
  assert.equal(denied.kind, 'deny');
  assert.ok(denied.reason.includes(PLAN_QUESTION_ID), denied.reason);
  assert.ok(denied.reason.includes(PLAN_CONFIRM_LABEL), denied.reason);
});

test('0.6.0 门禁：有授权 + 工单时放行，并记录 Assignment', async () => {
  const { ledger, ticket } = ledgerWithWork();
  const { record } = boot({ ledger, settings: dispatchGateSettings() });
  await flush();
  const listener = preExecute(record);

  const decision = await listener(
    { name: 'subagent', agent: LEAD, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    spyNext({ kind: 'allow' }).next,
  );
  assert.equal(decision?.kind, 'allow', '合法派发不应被拦');
  const stored = ledger.getTask(ticket.id, 'session-lead');
  assert.equal(stored.assignment.attempts, 1);
  assert.equal(stored.assignment.channel, 'team');
  assert.equal(stored.state, 'working');
});

test('0.6.0 门禁：有授权但不带工单 → 拒绝并提示 commander_ticket_create', async () => {
  const { ledger } = ledgerWithWork();
  const { record } = boot({ ledger, settings: dispatchGateSettings() });
  await flush();
  const decision = await preExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: '实现 X' } },
    spyNext({ kind: 'allow' }).next,
  );
  assert.equal(decision.kind, 'deny');
  assert.match(decision.reason, /commander_ticket_create/u);
});

test('0.6.0 授权：计划确认 post-execute 记录 Mandate；未确认或跳过不记录', async () => {
  const ledger = memoryLedger();
  const { record } = boot({ ledger });
  await flush();
  const listener = postExecute(record);
  const plan = {
    id: PLAN_QUESTION_ID,
    question: '按这个计划执行吗？',
    options: [{ label: PLAN_CONFIRM_LABEL }, { label: '需要调整' }],
  };

  // 未选择"确认" → 不授权。
  await listener(
    { name: 'ask_user_question', agent: LEAD, arguments: { questions: [plan] } },
    { isError: false, value: { answers: [{ id: PLAN_QUESTION_ID, selected: ['需要调整'] }] } },
    spyNext().next,
  );
  assert.equal(ledger.activeMandate('session-lead'), null);

  // 选中"确认，开始执行" → 记录授权。
  await listener(
    { name: 'ask_user_question', agent: LEAD, arguments: { questions: [plan] } },
    { isError: false, value: { answers: [{ id: PLAN_QUESTION_ID, selected: [PLAN_CONFIRM_LABEL] }] } },
    spyNext().next,
  );
  const mandate = ledger.activeMandate('session-lead');
  assert.ok(mandate, '应记录计划授权');
  assert.equal(mandate.planSummary, '按这个计划执行吗？');
  assert.equal(mandate.planHash.length, 16);
});

test('0.6.0 回报：specialist 的 STATUS 行更新工单并补写 childId', async () => {
  const { ledger, ticket } = ledgerWithWork();
  // 7.0.0：pre-execute 用合法的 `subagent` 记 Assignment（通道门禁不可配置）；
  // post-execute 仍按 specialist 工具结算——这正是保留 `observeOneShotSettlement`
  // （7.0.1 从 observeWorkerReport 改名，它与 Worker Session 无关）的理由：兼容升级前
  // 已在飞的派发 / 旧账本数据。
  const { record } = boot({ ledger, settings: dispatchGateSettings() });
  await flush();
  await preExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    spyNext({ kind: 'allow' }).next,
  );
  await postExecute(record)(
    { name: 'subagent_implementer', agent: LEAD, arguments: { task: '实现 X', ticket: ticket.id } },
    { isError: false, value: { childId: 'child-9', stopReason: 'completed', text: '改完了\nSTATUS: ready\n验证：单测通过' } },
    spyNext().next,
  );
  const stored = ledger.getTask(ticket.id, 'session-lead');
  assert.equal(stored.state, 'waiting_person', 'ready 回报进入等人验收态');
  assert.equal(stored.assignment.report, 'ready');
  assert.equal(stored.assignment.ref, 'child-9');
  assert.notEqual(stored.assignment.lastReportAt, null);
});

test('0.6.0 回报：没有 STATUS 行按 progress 记录并点名格式缺失', async () => {
  const { ledger, ticket } = ledgerWithWork();
  const { record } = boot({ ledger });
  await flush();
  await preExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    spyNext({ kind: 'allow' }).next,
  );
  await postExecute(record)(
    { name: 'subagent_implementer', agent: LEAD, arguments: { task: '实现 X', ticket: ticket.id } },
    { isError: false, value: { childId: 'child-9', text: '做了一些事' } },
    spyNext().next,
  );
  const stored = ledger.getTask(ticket.id, 'session-lead');
  assert.equal(stored.state, 'working');
  assert.match(stored.assignment.reportSummary, /STATUS/u);
});

test('0.6.0 看板：每轮上下文给出工单与授权；无工单时安静', async () => {
  const empty = memoryLedger();
  const quiet = boot({ ledger: empty });
  await flush();
  assert.equal(taskContext(quiet.record).text({ agent: LEAD }), '');

  const { ledger, ticket } = ledgerWithWork();
  const { record } = boot({ ledger });
  await flush();
  const text = taskContext(record).text({ agent: LEAD });
  assert.match(text, /任务登记册/u);
  assert.ok(text.includes(ticket.id), text);
});

test('ledger:false 时没有工单工具，也不拦截派发（0.5.0 行为）', async () => {
  const ledger = memoryLedger();
  // 本用例验证的是"没有账本就没有派发门禁"。7.0.0：通道门禁不可配置，所以用合法的
  // Team 建人工具 `subagent` 来验证"没有账本时不被 Mandate/工单门禁拦"。
  const settings = dispatchGateSettings({ options: { ledger: false, requireMandate: false } });
  const { record } = boot({ settings, ledger });
  await flush();
  assert.deepEqual(record.tools.map((tool) => tool.name).filter((name) => name.startsWith('commander_')), []);
  const decision = await preExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: '实现 X' } },
    spyNext({ kind: 'allow' }).next,
  );
  assert.equal(decision?.kind, 'allow');
});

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

test('0.7.0 异步：工具立即返回 started；完成后写账本并 steer 唤醒指挥者', async () => {
  const { ledger, ticket } = ledgerWithWork();
  const settlement = deferred();
  // 隔离夹具：pre-execute 必须放行 Lead 的 specialist 调用才能记 Assignment（0.7.0 语义）。
  const settings = dispatchGateSettings({ specialists: [ROSTER[0]] });
  const { record } = boot({ settings, ledger, settlement: settlement.promise });
  await flush();
  const tool = specialistTools(record)[0];
  const steers = [];
  const agent = steeringAgent(steers);

  // 真实顺序：pre-execute 先记 Assignment，工具再异步启动。
  // 7.0.0：pre-execute 用合法的 Team 建人工具 `subagent`（通道门禁不可配置），
  // 而 specialist 工具仍被**直接调用**（模拟小组长侧的 L1→L2 / 升级前已在飞的派发），
  // 验证异步结算与账本写入这条逻辑本身没有变化。
  await preExecute(record)(
    { name: 'subagent', agent, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    spyNext({ kind: 'allow' }).next,
  );
  const started = await tool.execute(
    { task: '实现 X', ticket: ticket.id },
    { agent, signal: new AbortController().signal },
  );
  assert.equal(started.async, true);
  assert.equal(started.stopReason, 'started');
  assert.match(started.text, /已启动/u);
  assert.equal(record.activations.length, 1);
  assert.equal(record.activations[0].delivery, 'caller');
  // 工具返回时不应有完成通知，也不应写完成状态。
  assert.equal(steers.length, 0);
  assert.equal(ledger.getTask(ticket.id, 'session-lead').state, 'working');

  settlement.resolve({ output: [{ type: 'text', text: '改完了\nSTATUS: ready\n验证：单测通过' }], stopReason: 'completed' });
  await flush();
  const stored = ledger.getTask(ticket.id, 'session-lead');
  assert.equal(stored.state, 'waiting_person');
  assert.equal(stored.assignment.report, 'ready');
  assert.equal(stored.assignment.ref, 'child-1');
  assert.notEqual(stored.assignment.lastReportAt, null);
  assert.equal(steers.length, 1);
  const notice = steers[0].content[0].text;
  assert.match(notice, /【指挥者·派工完成】/u);
  assert.ok(notice.includes(ticket.id), notice);
  assert.match(notice, /STATUS: ready/u);
  assert.match(notice, /不要用 `wait_agent`/u);
  assert.equal(steers[0].source.kind, 'dsh-commander-mode');
});

test('0.7.0 异步：结算失败记 failed 并 steer（带工单与错误）', async () => {
  const { ledger, ticket } = ledgerWithWork();
  const settlement = deferred();
  const settings = makeSettings({ specialists: [ROSTER[0]] });
  const { record } = boot({ settings, ledger, settlement: settlement.promise });
  await flush();
  const steers = [];
  const agent = steeringAgent(steers);
  await specialistTools(record)[0].execute(
    { task: '实现 X', ticket: ticket.id },
    { agent, signal: new AbortController().signal },
  );
  settlement.reject(new Error('child 崩了'));
  await flush();
  const stored = ledger.getTask(ticket.id, 'session-lead');
  assert.equal(stored.state, 'failed');
  assert.equal(stored.assignment.report, 'failed');
  assert.match(stored.assignment.reportSummary, /child 崩了/u);
  assert.equal(steers.length, 1);
  assert.match(steers[0].content[0].text, /失败/u);
  assert.match(steers[0].content[0].text, /child 崩了/u);
});

test('0.7.0 异步：容量上限在启动前拒绝（不会先启动 child）', async () => {
  const { ledger, ticket } = ledgerWithWork();
  const settlement = deferred();
  const settings = makeSettings({ specialists: [ROSTER[0]], options: { maxAsyncTasks: 1 } });
  const { record } = boot({ settings, ledger, settlement: settlement.promise });
  await flush();
  const tool = specialistTools(record)[0];
  const agent = steeringAgent([]);
  await tool.execute({ task: 'A', ticket: ticket.id }, { agent, signal: new AbortController().signal });
  await assert.rejects(
    async () => tool.execute({ task: 'B', ticket: ticket.id }, { agent, signal: new AbortController().signal }),
    /在飞的一次性派发已达上限/u,
  );
  assert.equal(record.activations.length, 1, '超限时不应再启动第二个 child');
  settlement.resolve({ output: [{ type: 'text', text: 'done\nSTATUS: ready' }], stopReason: 'completed' });
  await flush();
});

test('0.7.0 异步：受理结果不会被 post-execute 提前结算 Assignment', async () => {
  const { ledger, ticket } = ledgerWithWork();
  // 7.0.0：pre-execute 用合法的 `subagent` 记 Assignment；post-execute 仍按 specialist
  // 工具的异步受理形状验证"受理不等于结算"。
  const { record } = boot({ ledger, settings: dispatchGateSettings() });
  await flush();
  await preExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    spyNext({ kind: 'allow' }).next,
  );
  const before = ledger.getTask(ticket.id, 'session-lead');
  assert.equal(before.assignment.attempts, 1);
  assert.equal(before.assignment.lastReportAt, null, '刚派发、尚未结算');

  await postExecute(record)(
    { name: 'subagent_implementer', agent: LEAD, arguments: { task: '实现 X', ticket: ticket.id } },
    { isError: false, value: { childId: 'child-1', stopReason: 'started', text: '已启动', truncated: false, async: true } },
    spyNext().next,
  );
  const after = ledger.getTask(ticket.id, 'session-lead');
  assert.equal(after.assignment.lastReportAt, null, '异步受理不应结算 Assignment');
  assert.equal(after.assignment.report, null, '异步受理不应记录回报');
});

// ------------------------------------------- 0.8.0 Worker（7.0.0 下线，7.0.1 实现删除） ---

test('7.0.1：无论 workerSessions 配置如何，都不注册任何 Worker 工具（实现已删除）', async () => {
  // 7.0.0：用户硬要求「不能另辟蹊径开子智能体」，口径明确「连 Worker Session 一起禁」；
  // 7.0.1：`lib/worker-tools.js` 整个删除。旧 profile 里写 workerSessions:true 也只被
  // schema 接受、不产生任何工具 —— 配置服务本身也不再输出这些键。
  for (const options of [{ workerSessions: false }, { workerSessions: true }, {}]) {
    const settings = makeSettings({ options });
    const { record } = boot({ settings, ledger: memoryLedger() });
    await flush();
    const names = record.tools.map((tool) => tool.name).filter((name) => name.startsWith('commander_worker_'));
    assert.deepEqual(names, [], `7.0.1：不应注册 Worker 工具（options=${JSON.stringify(options)}）`);
  }
});

test('7.0.1：残留的 commander_worker_* 工具名仍会撞上通道硬门禁（防御）', async () => {
  // 工具实现已删除，但旧 profile 的 loader 树 / 热更新窗口里仍可能挂着同名工具行。
  // 门禁保留 `commander_worker_` 前缀判定，正是为了那种情况不放行（防御性）。
  const settings = makeSettings({ options: { workerSessions: true } });
  const { record } = boot({ settings, ledger: memoryLedger() });
  await flush();
  const decision = await preExecute(record)(
    { name: 'commander_worker_spawn', agent: LEAD, arguments: { ticket: 't-1', task: '实现 X' } },
    spyNext({ kind: 'allow' }).next,
  );
  assert.equal(decision?.kind, 'deny');
  assert.ok(decision.reason.includes('建小组长'), decision.reason);
  assert.ok(decision.reason.includes('不要换通道'), decision.reason);
});

// ---------------------------------------------------------------- 0.8.1 派发失败记账 ---

test('0.8.1 派发报错：结算未完成的 Assignment 并记 failed（不留 working 幽灵）', async () => {
  const { ledger, ticket } = ledgerWithWork();
  const { record } = boot({ ledger });
  await flush();
  // 7.0.0：用合法的 `subagent` 记 Assignment（Worker 工具已不再注册）。
  await preExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    spyNext({ kind: 'allow' }).next,
  );
  assert.equal(ledger.getTask(ticket.id, 'session-lead').assignment.lastReportAt, null);

  await postExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    { isError: true, content: [{ type: 'text', text: 'Error: 缺少宿主服务：sessionController、workspaceRegistry' }] },
    spyNext().next,
  );
  const stored = ledger.getTask(ticket.id, 'session-lead');
  assert.equal(stored.state, 'failed');
  assert.equal(stored.assignment.report, 'failed');
  assert.match(stored.assignment.reportSummary, /派发失败/u);
  assert.match(stored.assignment.reportSummary, /sessionController/u);
  assert.notEqual(stored.assignment.lastReportAt, null, '失败的 Assignment 必须结算');
  assert.match(stored.assignment.question, /重试|换一个小组长/u);
});

test('0.8.1 派发报错：已有更新回报时不覆盖', async () => {
  const { ledger, ticket } = ledgerWithWork();
  const { record } = boot({ ledger });
  await flush();
  await preExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    spyNext({ kind: 'allow' }).next,
  );
  // 模拟已有一次更新的回报（例如小组长已汇报）。
  await postExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    { isError: false, value: { kind: 'activation', name: 'implementer-lead' } },
    spyNext().next,
  );
  await new Promise((resolve) => setTimeout(resolve, 2));
  ledger.recordReport(ticket.id, 'session-lead', { status: 'ready', summary: '已就绪' });
  await postExecute(record)(
    { name: 'subagent', agent: LEAD, arguments: { prompt: `实现 X [ticket:${ticket.id}]` } },
    { isError: true, content: [{ type: 'text', text: 'Error: late failure' }] },
    spyNext().next,
  );
  const stored = ledger.getTask(ticket.id, 'session-lead');
  assert.equal(stored.assignment.report, 'ready', '更新回报不应被迟到错误覆盖');
});

test('7.20.0：peek 只看不吞 —— 看门狗靠它发现待投递通知，补投内容不能被吃掉', () => {
  // 现场 layout-paradigm-lead：03:29:07 回合结束 → 子智能体 03:41:37 完成 →
  // 通知入队但父级再也不醒来，补投永不执行（7.19.0 的窗口）。
  // 7.20.0 让看门狗用 peek 发现"有代投通知"并叫醒它；必须用 peek 而不是 drain，
  // 否则队列被看门狗吃掉、真正补投时就没内容了。
  const ledger = memoryLedger();
  ledger.queuePendingNotice('session-lead', { childId: 'c-1', name: 'multi-level-ordinal-plan', stopReason: 'completed' });
  assert.equal(ledger.peekPendingNotices('session-lead').length, 1);
  // peek 三次都还在（不清空）
  assert.equal(ledger.peekPendingNotices('session-lead').length, 1);
  assert.equal(ledger.peekPendingNotices('session-lead').length, 1);
  // 别的会话看不到
  assert.equal(ledger.peekPendingNotices('session-other').length, 0);
  // 真正 drain 才清空
  assert.equal(ledger.drainPendingNotices('session-lead').length, 1);
  assert.equal(ledger.peekPendingNotices('session-lead').length, 0);
});

// -------------------------------------- 7.19.0 结算通知补投 ---

test('7.19.0：父级空闲时丢失的结算通知，会在它下次渲染上下文时补上', () => {
  // 现场 9fbe2191：小组长 6 个子智能体只收到 2 个通知，规律是
  // 「父级在跑 → 送达 / 父级空闲 → 静默丢弃」；最后靠上级说「子智能体已经完成任务了」
  // 才醒（turn 5 @ 10:00:11）。这条验证补投链路：入队 → 父级渲染 → 拿走并清空。
  const ledger = memoryLedger();
  const sessionId = 'session-lead';
  // 模拟两次"父级空闲时结束的子智能体"
  ledger.queuePendingNotice(sessionId, { childId: 'c-svg', name: 'svg-verifier', stopReason: 'completed' });
  ledger.queuePendingNotice(sessionId, { childId: 'c-impl', name: 'impl-zero-direction', stopReason: 'completed' });
  assert.equal(ledger.state.pendingNotices.length, 2, '两条都应入队');

  const { record } = boot({ ledger });
  // 小组长（depth 1）渲染上下文 → 应该看到补投
  const lead = { id: sessionId, session: { id: sessionId, header: { id: sessionId, parentSession: 'session-root', delegationDepth: 1 } } };
  const text = taskContext(record).text({ agent: lead });
  assert.ok(text.includes('补投'), `应出现补投提示：${text}`);
  assert.ok(text.includes('svg-verifier'), text);
  assert.ok(text.includes('impl-zero-direction'), text);

  // 取走后必须清空：第二次渲染不再重复提醒
  const again = taskContext(record).text({ agent: lead });
  assert.ok(!again.includes('补投'), `不该重复补投：${again}`);
  assert.equal(ledger.state.pendingNotices.length, 0, '队列应已清空');
});

test('9.0.0：待投递通知只出现在目标会话的上下文里（不串台）', () => {
  const ledger = memoryLedger();
  ledger.queuePendingNotice('session-other', { childId: 'c-1', name: 'x', stopReason: 'completed' });
  const { record } = boot({ ledger });
  const created = listenerOf(record, 'agent/created');
  const agent = injectableLead();
  created({ agent });
  // 队列属于 session-other，指挥者 session-lead 不该看到。
  const text = taskContext(record).text({ agent });
  assert.ok(!text.includes('补投'), text);
  // 目标会话自己渲染时会拿到（并清空队列）。
  const other = { id: 'session-other', session: { id: 'session-other', header: { id: 'session-other' } } };
  const otherText = taskContext(record).text({ agent: other });
  assert.ok(otherText.includes('补投'), otherText);
  assert.equal(ledger.peekPendingNotices('session-other').length, 0);
});

// -------------------------------------- 7.17.1 看门狗的状态词 bug ---

test('7.17.1：工单"有活"的判据要用 isOpen（status 是 open/working，`queued` 只是 stage）', () => {
  // 排查 2026-11-18 04:08 停顿时，看板显示 `t-456[queued]`。**`queued` 是 `ticketStage()`
  // 的输出（阶段），不是 `status`** —— 实测 status 的真实取值是
  // `open`（新建）/ `working`（派发后）/ `done` 等，`listTickets` 返回的是内部记录。
  // 所以判"还有没有活"必须用 `isOpenTask()`，不要自己硬编码状态词（将来加状态就会漏）。
  const ledger = memoryLedger();
  const ticket = ledger.createTask({
    sessionId: 'session-lead',
    title: '工作区清理',
    acceptance: ['工作区干净'],
    scope: ['workspace'],
  });
  assert.equal(ticket.state, 'queued', '新建任务处于 queued（已建未派）');

  const openOnes = ledger.listTasks('session-lead').filter((row) => isOpenTask(row));
  assert.equal(openOnes.length, 1, 'open 工单必须被算成"有活"');
  assert.ok(openOnes.some((row) => row.id === ticket.id));

  // 派发后变 working，仍然算"有活"
  ledger.recordAssignment(ticket.id, 'session-lead', { channel: 'team', toolName: 'subagent', ref: 'lead-a' });
  const afterDispatch = ledger.listTasks('session-lead').filter((row) => isOpenTask(row));
  assert.equal(afterDispatch.length, 1, 'working 工单也算"有活"');
  assert.equal(afterDispatch[0].state, 'working');

  // 结算后就不该再算"有活"
  ledger.setState(ticket.id, 'session-lead', 'done', { reason: '已交付' });
  assert.equal(ledger.listTasks('session-lead').filter((row) => isOpenTask(row)).length, 0);
});

// -------------------------------------- 7.17.0 不许重复建小组长 ---

test('7.17.0：已有同定位小组长时，真实 pre-execute 会拒绝新建（接线）', async () => {
  // 现场：01:24 建 feedback-1117-lead 做「11月17日客户反馈分析」→ 02:53 又建
  // feedback-doc-lead 做「补出 11/17 客户反馈清单」→ 用户纠正
  // 「不是应该安排 feedback-1117-lead 吗？」→ 94 秒后改成 send_message。
  // 9.0.0：小组长定位记在账本 sessionRuntime.leadRoles 里，所以必须有真实账本。
  const ledger = memoryLedger();
  // 本用例只验证「重复建人」这道门禁，所以显式关掉 Mandate/工单门禁来隔离被测对象。
  const settings = makeSettings({ options: { requireMandate: false, requireTicket: false } });
  const record = boot({ ledger, settings }).record;
  const listener = preExecute(record);
  const agent = { id: 'session-dup', session: { id: 'session-dup', header: { id: 'session-dup' } } };

  // ① 第一次建人：放行（还没有已知 lead）
  const first = await listener({
    name: 'subagent', agent,
    arguments: { name: 'feedback-1117-lead', prompt: '[ticket:t-453]\n\n你是「11月17日客户反馈分析」小组长。' },
  }, spyNext().next);
  assert.notEqual(first?.kind, 'deny', `第一次建人应放行：${first?.reason ?? ''}`);

  // ② post-execute 记录定位（真实接线：模拟成功返回 name）
  const postExecute = listenerOf(record, 'tools/post-execute');
  postExecute({
    name: 'subagent', agent,
    arguments: { name: 'feedback-1117-lead', prompt: '你是「11月17日客户反馈分析」小组长。' },
  }, { isError: false, value: { kind: 'activation', name: 'feedback-1117-lead' } }, spyNext({ kind: 'accept' }).next);

  // ③ 再建一个"功能相同、名字不同"的：必须被拒
  const second = await listener({
    name: 'subagent', agent,
    arguments: { name: 'feedback-doc-lead', prompt: '你是「补出 11/17 客户反馈清单」小组长。' },
  }, spyNext().next);
  assert.equal(second?.kind, 'deny', '同定位的新小组长应被拒绝');
  assert.ok(second.reason.includes('feedback-1117-lead'), second.reason);

  // ④ 定位不同的：仍然放行（不能把正常派活拦死）
  const third = await listener({
    name: 'subagent', agent,
    arguments: { name: 'installer-lead2', prompt: '你是「安装器进度条修复」小组长。' },
  }, spyNext().next);
  assert.notEqual(third?.kind, 'deny', `不同定位应放行：${third?.reason ?? ''}`);
});

// -------------------------------------- 7.13.0 不许用轮询代替等待 ---

test('7.13.0：连续查状态超阈值会被真实 pre-execute 拒绝（接线）', async () => {
  // 现场 b013bfbf：wait_agent 被拒后模型改用 list_agents 轮询（turn 1 两次、turn 3 三次）。
  // 这条证明门禁真的接在 tools/pre-execute 上，且"连续"才计数。
  const listener = preExecute(boot().record);
  const agent = { id: 'session-poll', session: { id: 'session-poll', header: { id: 'session-poll' } } };

  // 前 STATE_POLL_LIMIT 次放行
  for (let i = 1; i <= 4; i += 1) {
    const decision = await listener({ name: 'team_task_get', agent }, spyNext().next);
    assert.notEqual(decision?.kind, 'deny', `第 ${i} 次查状态不该被拒：${decision?.reason ?? ''}`);
  }
  // 第 5 次拒
  const denied = await listener({ name: 'team_task_get', agent }, spyNext().next);
  assert.equal(denied?.kind, 'deny', '连续第 5 次查状态应被拒');
  assert.ok(denied.reason.includes('轮询'), denied.reason);
  assert.ok(denied.reason.includes('结束回合'), denied.reason);

  // 干一件活 → 计数清零 → 又能正常查状态
  // ⚠️ 这里用 `read`（只读侦察，执行边界放行），不能用 `pwsh`：后者会被**执行边界门禁**
  // 抢先拒绝（指挥者不许自己执行），那样就绕过了本门禁的重置分支——那是另一条门禁的事。
  await listener({ name: 'read', agent, arguments: { file_path: 'x' } }, spyNext().next);
  const afterWork = await listener({ name: 'team_task_get', agent }, spyNext().next);
  assert.notEqual(afterWork?.kind, 'deny', '干活之后应重置计数');
});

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

// -------------------------------------- 3.1.0 禁止等待（3.2.0 整条链生效） ---

test('禁止等待：Lead 调 wait_agent 一律被拒（不是"超长才拒"）', async () => {
  // 用户 2026-11-11 补充要求：**禁止等待子智能体，且不设开关**。2.0.0 的"超长才拒"
  // 已整体下线 —— 现在缺省参数、60 秒、30 分钟都一样拒。
  const listener = preExecute(boot().record);
  for (const args of [undefined, {}, { timeout_ms: 30_000 }, { timeout_ms: 60_000 }, { timeout_ms: 1_800_000 }]) {
    const decision = await listener({ name: 'wait_agent', agent: LEAD, arguments: args }, spyNext().next);
    assert.equal(decision?.kind, 'deny', `args=${JSON.stringify(args)} 时 wait_agent 应被拒绝`);
    assert.ok(decision.reason.includes('硬禁用'), decision.reason);
    assert.ok(decision.reason.includes('没有开关'), decision.reason);
    // 3.2.0：拒因要写明整条链都不许等（用户追加的「不要等」）。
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

test('3.2.0 整条链：读状态 / 派活工具放行；teammate / subagent / 身份读不到调 wait_agent 也拒', async () => {
  // 只拦 `wait_agent`：被拒之后该用的正是这些工具（与身份无关）。
  const listener = preExecute(boot().record);
  for (const toolName of ['team_task_get', 'team_task_list', 'team_task_get', 'send_message', 'interrupt_agent']) {
    const decision = await listener({ name: toolName, agent: LEAD, arguments: { timeout_ms: 1_800_000 } }, spyNext().next);
    assert.deepEqual(decision, { kind: 'allow' }, `${toolName} 不该被禁止等待门禁拦`);
  }
  // 3.2.0：用户明确「不要等」→ 整条链都不许等。3.1.0 这里曾放行 teammate，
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

test('7.2.0 接线：小组长子树里还有 running → 工单 done 被真实 pre-execute 拒绝', async () => {
  // 单元测试证明 `evaluateTicketSettle` 的逻辑对；这条证明**它真的被接上了**
  // （`agent.js` 的 tools/pre-execute → await → 返回 deny），而不是只写在 guard.js 里。
  // 现场：session-062eb97a 的 `bm-model-lead/u3-field-diff` 仍在 running，工单却被结算了。
  const ledger = memoryLedger();
  const ticket = ledger.createTask({
    sessionId: 'session-lead',
    title: '逆向汇总',
    acceptance: ['汇总正确'],
    scope: ['docs/summary.md'],
  });
  ledger.recordAssignment(ticket.id, 'session-lead', {
    channel: 'team',
    toolName: 'subagent',
    ref: 'bm-model-lead',
  });
  // 验收已 pass + 证据齐全：这样"被拒"就只可能来自子树仍在跑（隔离被测判据）。
  ledger.updateTask(ticket.id, 'session-lead', {
    acceptanceResults: [{ id: 'ac-1', state: 'pass' }],
    evidence: [
      { kind: 'file', ref: 'docs/summary.md' },
      { kind: 'review', ref: 'verifier:s-1', summary: 'VERDICT t-1: pass — 证据：docs/summary.md' },
    ],
  });

  const { record } = boot({
    ledger,
    descendants: [
      { kind: 'child', id: 's-lead', path: 'bm-model-lead', activity: 'inactive', depth: 1 },
      { kind: 'child', id: 's-u3', path: 'bm-model-lead/u3-field-diff', activity: 'running', depth: 2 },
    ],
  });
  const listener = preExecute(record);
  const { next, calls } = spyNext();
  const decision = await listener({
    name: 'commander_ticket_update',
    agent: LEAD,
    arguments: { ticket: ticket.id, status: 'done' },
  }, next);

  assert.equal(decision?.kind, 'deny', '下级还在跑时不该允许结算');
  assert.ok(decision.reason.includes('bm-model-lead/u3-field-diff'), decision.reason);
  assert.equal(calls.count, 0, '拒绝时不该调用 next');
});

test('7.2.0 接线：下级全部收尾 → 工单 done 放行（不误伤正常结算）', async () => {
  const ledger = memoryLedger();
  const ticket = ledger.createTask({
    sessionId: 'session-lead',
    title: '逆向汇总',
    acceptance: ['汇总正确'],
    scope: ['docs/summary.md'],
  });
  ledger.recordAssignment(ticket.id, 'session-lead', {
    channel: 'team',
    toolName: 'subagent',
    ref: 'bm-model-lead',
  });
  // 9.0.0：done 门禁要求验收全 pass + 至少一条可回查证据，这里先补齐再验子树判据。
  ledger.updateTask(ticket.id, 'session-lead', {
    acceptanceResults: [{ id: 'ac-1', state: 'pass' }],
    evidence: [
      { kind: 'file', ref: 'docs/summary.md' },
      { kind: 'review', ref: 'verifier:s-1', summary: 'VERDICT t-1: pass — 证据：docs/summary.md' },
    ],
  });

  const { record } = boot({
    ledger,
    descendants: [
      { kind: 'child', id: 's-lead', path: 'bm-model-lead', activity: 'inactive', depth: 1 },
      { kind: 'child', id: 's-u3', path: 'bm-model-lead/u3-field-diff', activity: 'inactive', depth: 2 },
    ],
  });
  const listener = preExecute(record);
  const { next, calls } = spyNext();
  const decision = await listener({
    name: 'commander_ticket_update',
    agent: LEAD,
    arguments: { ticket: ticket.id, status: 'done' },
  }, next);

  assert.deepEqual(decision, { kind: 'allow' }, '下级都收尾了就该允许结算');
  assert.equal(calls.count, 1);
});

test('7.2.0 接线：没有下级的工单（自己干完的活）照常可以结算', async () => {
  // 降级路径：这张任务没派过小组长（assignment.ref 为空）→ 子树判据不参与，不能卡住收尾。
  const ledger = memoryLedger();
  const ticket = ledger.createTask({
    sessionId: 'session-lead',
    title: '单人活',
    acceptance: ['活干完了'],
    scope: ['docs/single.md'],
  });
  ledger.updateTask(ticket.id, 'session-lead', {
    acceptanceResults: [{ id: 'ac-1', state: 'pass' }],
    evidence: [
      { kind: 'file', ref: 'docs/single.md' },
      { kind: 'review', ref: 'verifier:s-1', summary: 'VERDICT t-1: pass — 证据：docs/single.md' },
    ],
  });
  const { record } = boot({ ledger, descendants: [] });
  const listener = preExecute(record);
  const { next } = spyNext();
  const decision = await listener({
    name: 'commander_ticket_update',
    agent: LEAD,
    arguments: { ticket: ticket.id, status: 'done' },
  }, next);
  assert.deepEqual(decision, { kind: 'allow' });
});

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

test('2.1.0 接线：首个派发前没有计划树 → 真实 pre-execute 注入一次可读提醒（不拒绝）', async () => {
  // 用户 2026-12-13：「指挥官模式插件，需要积极使用时间线功能」。
  // 判据：**放行**（不 deny）+ **注入一次**（同一会话不重复）+ 提醒里点名 timeline_tree。
  const settings = makeSettings({ options: { requireMandate: false, requireTicket: false } });
  const { record } = boot({ settings, extraServices: { timeline: timelineService([]) } });
  const listener = preExecute(record);
  const agent = {
    id: 'session-lead',
    session: { id: 'session-lead', header: { id: 'session-lead' } },
    inject: (message) => record.injected.push(message),
  };

  const { next } = spyNext();
  const first = await listener({ name: 'subagent', agent, arguments: { name: 'new-lead', prompt: '做事' } }, next);
  assert.notEqual(first?.kind, 'deny', '提醒不是硬拒绝：派发必须照常放行');
  assert.equal(record.injected.length, 1, '首个派发前应注入一次提醒');
  assert.ok(record.injected[0].content[0].text.includes('timeline_tree'), record.injected[0].content[0].text);

  // 同一会话第二次派发：不再提醒（重复提醒只是噪音）。
  await listener({ name: 'subagent', agent, arguments: { name: 'new-lead-2', prompt: '再做' } }, spyNext().next);
  assert.equal(record.injected.length, 1, '同一会话只提醒一次');
});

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
