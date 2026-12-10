/**
 * 工作流**接线层**的单测（阶段 3）：`workflow-host.js`（根行）与 `workflow-orchestrator.js`（preset 子行）。
 *
 * ## 为什么必须有这个文件（真实现场）
 *
 * E2E 里指挥者模式**看不到** `commander_workflow`，而服务端没有报错、行也激活了。
 * 单测覆盖了服务与交票工具，却**没有一条**验证 `apply()` 到底有没有把工具注册进去。
 *
 * 修复后的分工（也就是本文件钉住的结构）：
 *
 * | 行 | 注册什么 | 可见性判据 |
 * |---|---|---|
 * | 根行 `workflow-host` | `commander_node_report` + 服务 + relay + 对账 | `when`：这个会话是不是正在跑节点（进程内索引，可靠） |
 * | preset 子行 `workflow-orchestrator` | `commander_workflow` | **作用域**（preset 子行 = 只有该 preset 有），不猜 preset |
 *
 * 历史教训：按"会话头 preset"门控 → 切模式后 header 不变，永远不出现；
 * 按"运行时投影"门控 → root scope 读不到，仍是永远不出现；恒真 → 标准模式也看得见。
 * 所以断言里明确禁止再出现"按 preset 判工具可见"的写法。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { WORKFLOW_SERVICE_NAME, createWorkflowHost, isCommanderAgent } from '../workflow-host.js';
import { SERVICE_NAME, TOOL_NAME, apply as applyOrchestrator } from '../workflow-orchestrator.js';

/**
 * 造一个假 ctx。
 *
 * @param {object} [options] - 选项。
 * @param {object} [options.service] - `ctx.get('commanderWorkflow')` 的返回值。
 * @returns {object} ctx、注册记录、监听记录、effects、logs、provided。
 */
function makeCtx({ service = { engineForAgent: () => ({}) } } = {}) {
  const registered = [];
  const listeners = [];
  const effects = [];
  const logs = [];
  const provided = new Map();
  const services = new Map([
    ['sessions', { get: () => ({ id: 'live' }) }],
    ['sessionController', {
      create: async () => ({ sessionId: 'session-node' }),
      prompt: async () => ({ accepted: true }),
    }],
    ...(service === null ? [] : [[WORKFLOW_SERVICE_NAME, service]]),
  ]);
  const ctx = {
    logger: {
      info: (...args) => logs.push(['info', args]),
      warn: (...args) => logs.push(['warn', args]),
    },
    get: (key) => services.get(key),
    provide: (key, value) => { provided.set(key, value); services.set(key, value); },
    effect: (factory) => {
      const dispose = factory();
      effects.push(dispose);
      return () => { if (typeof dispose === 'function') dispose(); };
    },
    on: (name, listener, options) => {
      listeners.push({ name, listener, options });
      return () => {};
    },
    // 模块级 inject 的语义：依赖就绪后 Cordis 把服务挂在 ctx 上（这里是 ctx.tools）。
    tools: {
      register: (definition, options) => {
        registered.push({ definition, options });
        return () => {};
      },
    },
    // 保留动态 inject 的实现：根行仍然用它（并已在真实 Loader 里验证可用）。
    inject: (deps, callback) => {
      callback({ ...ctx, effect: ctx.effect, tools: ctx.tools });
      return () => {};
    },
  };
  return { ctx, registered, listeners, effects, logs, provided, services };
}

/** 造一个 agent。 */
function makeAgent({ headerPreset = 'commander', id = 'session-root' } = {}) {
  return { session: { id, header: { cwd: 'E:\\ws', agentPreset: headerPreset } } };
}

// ------------------------------------------------------------ 根行 ---

test('根行：提供服务（preset 子行靠它拿引擎）', () => {
  const { ctx, provided } = makeCtx();
  createWorkflowHost({ reconcileWorkspaces: [] }).apply(ctx);
  const service = provided.get(WORKFLOW_SERVICE_NAME);
  assert.ok(service !== undefined, '必须 provide commanderWorkflow');
  assert.equal(typeof service.engineForAgent, 'function');
});

test('根行：只注册交票工具，**不**注册 commander_workflow（作用域交给 preset 子行）', () => {
  const { ctx, registered } = makeCtx();
  createWorkflowHost({ reconcileWorkspaces: [] }).apply(ctx);
  const names = registered.map((row) => row.definition.name);
  assert.ok(names.includes('commander_node_report'), `实际注册：${names.join(', ')}`);
  assert.equal(names.includes('commander_workflow'), false,
    'commander_workflow 必须注册在 preset 子行里，否则要么永远不可见、要么所有模式都能看见');
});

test('根行：交票工具只对"正在跑节点"的会话可见（进程内索引判据，不猜 preset）', () => {
  const { ctx, registered } = makeCtx();
  createWorkflowHost({ reconcileWorkspaces: [] }).apply(ctx);
  const entry = registered.find((row) => row.definition.name === 'commander_node_report');
  assert.equal(entry.options.when({ agent: makeAgent({ id: 'session-any' }) }), false);
  assert.equal(entry.options.when({}), false, '没有 agent 时不给');
});

test('根行：relay 监听全局 session/event（否则别的会话的 turn/end 收不到）', () => {
  const { ctx, listeners } = makeCtx();
  createWorkflowHost({ reconcileWorkspaces: [] }).apply(ctx);
  const relay = listeners.find((row) => row.name === 'session/event');
  assert.ok(relay !== undefined, '必须订阅 session/event');
  assert.equal(relay.options?.global, true, '必须是全局监听：preset 子行收不到别人的会话事件');
});

// ------------------------------------------------------------ preset 子行 ---

test('preset 子行：注册 commander_workflow，且**不带** when 门控（作用域即判据）', () => {
  const { ctx, registered } = makeCtx();
  applyOrchestrator(ctx);
  const entry = registered.find((row) => row.definition.name === TOOL_NAME);
  assert.ok(entry !== undefined, '编排子行必须注册 commander_workflow');
  assert.equal(entry.options.when, undefined, '不要按 preset 门控：本行本身就是指挥者 preset 的子行');
});

test('preset 子行：工具从 commanderWorkflow 服务取引擎', async () => {
  const calls = [];
  const { ctx, registered } = makeCtx({
    service: { engineForAgent: (agent) => { calls.push(agent); return { status: async () => ({ ok: 1 }) }; } },
  });
  applyOrchestrator(ctx);
  const entry = registered.find((row) => row.definition.name === TOOL_NAME);
  const agent = makeAgent();
  const value = await entry.definition.execute({ verb: 'status' }, { agent });
  assert.equal(value.ok, 1);
  assert.deepEqual(calls, [agent], '必须把 agent 传给服务（工作区靠它解析）');
});

test('preset 子行：服务缺失时给出可执行错误（不是静默不可用）', async () => {
  const { ctx, registered } = makeCtx({ service: null });
  applyOrchestrator(ctx);
  const entry = registered.find((row) => row.definition.name === TOOL_NAME);
  await assert.rejects(
    () => entry.definition.execute({ verb: 'status' }, { agent: makeAgent() }),
    /工作流服务没有就绪/u,
  );
});

test('preset 子行：注册失败不影响整行（只 warn）', () => {
  const ctx = {
    logger: { warn: () => {}, info: () => {} },
    get: () => undefined,
    effect: (factory) => { const dispose = factory(); return () => { if (typeof dispose === 'function') dispose(); }; },
    tools: { register: () => { throw new Error('boom'); } },
  };
  assert.doesNotThrow(() => applyOrchestrator(ctx));
});

// ------------------------------------------------------------ 结构约束 ---

test('结构：编排工具由指挥者模式行（agent.js）注册 —— 唯一已验证能送达指挥者的落点', () => {
  // 2026-12-10 E2E 结论（三次踩坑的最终事实）：
  //   - profile 顶层行注册的工具**不会**被指挥者 agent 看见（同部署 `session_lookup` 在标准
  //     模式可见、在指挥者模式不可见）；
  //   - 独立 preset 子行 `workflow-orchestrator` 虽然 fiber=ACTIVE 且 `tools.register` 成功
  //     （自证 diag registered:true），指挥者 agent 的工具表里仍然没有它。
  // 所以编排工具改为在 `agent.js`（工单工具所在的同一行）注册——那一行已被证明能把工具
  // 送达指挥者。编排子行的模块保留为**备用独立入口**，测试仍覆盖它，避免它腐烂。
  const agentSource = fs.readFileSync(new URL('../agent.js', import.meta.url), 'utf8');
  assert.match(agentSource, /createWorkflowTool/u, 'agent.js 必须注册编排工具');
  assert.match(agentSource, /commanderWorkflow/u, 'agent.js 必须从根行服务取引擎');

  // 组合里不要再挂那个独立子行：重复注册没有意义，而且会让人误以为它在生效。
  const preset = fs.readFileSync(new URL('../lib/preset-plugins.js', import.meta.url), 'utf8');
  assert.equal(preset.includes('workflow-orchestrator'), false, '不要在 preset 组合里重复挂编排子行');
});

test('结构：根行只注册交票工具（worker 用），不注册编排工具', () => {
  const hostSource = fs.readFileSync(new URL('../workflow-host.js', import.meta.url), 'utf8');
  assert.match(hostSource, /commander_node_report|REPORT_TOOL_NAME/u);
  assert.equal(hostSource.includes('createWorkflowTool'), false, '根行不要再注册 commander_workflow');
});

test('结构：preset 子行与根行的服务名必须一致（写错就静默拿不到引擎）', () => {
  assert.equal(SERVICE_NAME, WORKFLOW_SERVICE_NAME);
});

test('isCommanderAgent：仅作为兜底判据保留（不用于工具可见性）', () => {
  // 这个函数保留是因为别处可能复用；但工具可见性**不再**依赖它（见上面的结构断言）。
  assert.equal(isCommanderAgent(makeAgent({ headerPreset: 'commander' })), true);
  assert.equal(isCommanderAgent(makeAgent({ headerPreset: 'standard' })), false);
});
