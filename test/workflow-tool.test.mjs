/**
 * `lib/workflow-tool.js`（模型可见的单一动词工具 `commander_workflow`）的单元测试。
 *
 * 用**假 engine**（记录调用参数、返回按 `lib/workflow-engine.js` 真实形状构造的固定结构）覆盖：
 *
 * 1. 工具定义形状：`output` 必须是 `{ schema, render }`，`render(args, value)` 必须返回
 *    ContentBlock 数组（返回字符串会得到 `content.some is not a function`——真实踩过的坑）；
 * 2. 参数 / 返回值 schema 只用 DSH 支持的严格子集（第三方插件不能 import `@deepseek-ai/dsh-tools`）；
 * 3. 9 个动词各自分发到正确的引擎方法，`verb=node` 按 `reason` 再分发；
 * 4. 参数防御：非法 verb / nodes / 节点 id / parallel / mode / attach 缺 sessionId 都抛可执行错误，
 *    而且**一次都不触碰引擎**；
 * 5. 引擎不可用 / 引擎抛错时，错误里保留动词与原始原因；
 * 6. 渲染：中文文本含关键信息、返回数组、缺字段用 `—` 兜底、异常输入**永不抛错**；
 * 7. 模块本身不做 IO、不取时间（全部经注入的 engine）。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  LIMITS,
  RUN_FILE,
  RUN_MODE,
  WORKFLOW_DIR,
  WORKFLOW_VERBS,
} from '../lib/workflow-contract.js';
import { TOOL_NAME, createWorkflowTool } from '../lib/workflow-tool.js';

// ---------------------------------------------------------------- 夹具 ---

/**
 * 构造一份完整的运行统计（引擎的 `runSummary` 形状；`needsAttention` 是 camelCase）。
 *
 * @param {object} [partial] - 覆盖字段。
 * @returns {object} 统计对象。
 */
function makeSummary(partial = {}) {
  return {
    total: 0,
    todo: 0,
    running: 0,
    needsAttention: 0,
    failed: 0,
    interrupted: 0,
    done: 0,
    cancelled: 0,
    blocked: 0,
    percent: 0,
    ...partial,
  };
}

/** 运行视图的公共字段（`runView` 的形状）。 */
const RUN = {
  runId: 'r-1',
  title: '发布链',
  workspace: 'E:/ws',
  mode: 'checkpoint',
  paused: false,
  cancelled: false,
  policies: { parallel: 3 },
  createdAt: 0,
  updatedAt: 0,
  nodes: [],
};

/**
 * 构造一份运行视图。
 *
 * @param {object} [partial] - 覆盖字段。
 * @returns {object} 运行视图。
 */
function runView(partial = {}) {
  return { ...RUN, ...partial };
}

/** 一个形状合法的节点输入（`verb=plan` 用）。 */
const VALID_NODE = Object.freeze({
  id: 'n-1',
  title: '写实现',
  acceptance: ['相关测试全绿'],
  scope: ['lib/'],
  deps: [],
});

/**
 * 每个引擎方法的固定返回值（按 `lib/workflow-engine.js` 的真实返回形状）。
 *
 * 键必须覆盖工具会调用的全部引擎方法（测试会据此造假 engine）。
 */
const FIXTURES = {
  plan: {
    run: runView({
      nodes: [
        { id: 'n-1', state: 'todo' },
        { id: 'n-2', state: 'todo' },
        { id: 'n-3', state: 'todo' },
      ],
    }),
    summary: makeSummary({ total: 3, todo: 3 }),
    status: 'running',
    warnings: ['有节点没写 scope：编排器无法判断并行冲突，请确认它们确实不写同一批文件。'],
    added: ['n-1', 'n-2', 'n-3'],
    updated: [],
    action: { action: 'dispatch', nodeIds: ['n-2', 'n-1'], reason: '可派发 3 个，剩余名额 3' },
  },
  start: {
    action: 'dispatch',
    dispatched: ['n-1', 'n-2'],
    errors: [],
    reason: '可派发 2 个，剩余名额 2',
    summary: makeSummary({ total: 3, todo: 1, running: 2 }),
  },
  advance: {
    action: 'dispatch',
    dispatched: ['n-3', 'n-4'],
    errors: [],
    reason: '可派发 2 个，剩余名额 2',
    summary: makeSummary({ total: 5, todo: 3, running: 2 }),
  },
  pause: {
    run: runView({ paused: true }),
    summary: makeSummary({ total: 3, todo: 2, running: 1 }),
    status: 'paused',
    reason: '要发版，先暂停',
  },
  resume: {
    action: 'wait',
    dispatched: [],
    errors: [],
    reason: '有节点在跑，等它交票',
    summary: makeSummary({ total: 3, todo: 2, running: 1 }),
  },
  cancel: {
    run: runView({ cancelled: true, nodes: [{ id: 'n-1', state: 'cancelled' }] }),
    summary: makeSummary({ total: 3, todo: 2, cancelled: 1 }),
    status: 'cancelled',
  },
  status: {
    run: runView({
      nodes: [
        { id: 'n-1', state: 'done' },
        { id: 'n-2', state: 'done' },
        { id: 'n-3', state: 'running' },
        { id: 'n-4', state: 'todo' },
        { id: 'n-5', state: 'todo' },
      ],
    }),
    summary: makeSummary({ total: 5, done: 2, running: 1, todo: 2, percent: 40 }),
    status: 'running',
    action: { action: 'wait', nodeIds: [], reason: '有节点在跑，等它交票' },
    warnings: [],
    archived: [{ runId: 'r-0', title: '上一轮', status: 'done', updatedAt: 1720000000000 }],
  },
  retry: {
    run: runView({ nodes: [{ id: 'n-3', state: 'todo' }] }),
    summary: makeSummary({ total: 3, todo: 3 }),
    status: 'running',
    node: { id: 'n-3', state: 'todo', attempts: 2 },
  },
  skip: {
    run: runView({ nodes: [{ id: 'n-3', state: 'cancelled' }] }),
    summary: makeSummary({ total: 3, todo: 2, cancelled: 1 }),
    status: 'running',
    node: { id: 'n-3', state: 'cancelled', attempts: 1 },
  },
  cancelNode: {
    run: runView({ nodes: [{ id: 'n-3', state: 'cancelled' }] }),
    summary: makeSummary({ total: 3, todo: 2, cancelled: 1 }),
    status: 'running',
    node: { id: 'n-3', state: 'cancelled', attempts: 1 },
  },
  attach: {
    run: runView({ nodes: [{ id: 'n-2', state: 'running' }] }),
    summary: makeSummary({ total: 3, todo: 2, running: 1 }),
    status: 'running',
    node: { id: 'n-2', state: 'running', attempts: 1, sessionId: 'session-abc' },
  },
};

/** 每个动词渲染用的固定返回值（`start` / `resume` 与 advance 同构）。 */
const RENDER_FIXTURES = {
  plan: FIXTURES.plan,
  start: FIXTURES.start,
  advance: FIXTURES.advance,
  pause: FIXTURES.pause,
  resume: FIXTURES.resume,
  cancel: FIXTURES.cancel,
  status: FIXTURES.status,
  node: FIXTURES.retry,
  attach: FIXTURES.attach,
};

/** 渲染时需要的动词参数（其余动词无参）。 */
const RENDER_ARGS = {
  node: { node: 'n-3', reason: 'retry' },
  attach: { node: 'n-2', sessionId: 'session-abc' },
};

/** 阻塞态的 status 返回值（依赖 failed → 无法跑）。 */
const STATUS_BLOCKED = {
  run: runView({
    nodes: [
      { id: 'n-2', state: 'failed' },
      { id: 'n-5', state: 'todo' },
    ],
  }),
  summary: makeSummary({ total: 5, done: 1, running: 1, todo: 3, failed: 1, blocked: 1, percent: 20 }),
  status: 'blocked',
  action: { action: 'blocked', nodeIds: [], reason: '依赖已经失败/取消/不存在：n-5←n-2(failed)' },
  warnings: [],
  archived: [],
};

/** 空闲态的 status 返回值（没有任何运行记录时引擎就是这样返回的）。 */
const STATUS_IDLE = {
  run: null,
  summary: null,
  status: 'idle',
  action: { action: 'blocked', nodeIds: [], reason: '还没有工作流运行：先用 verb=plan 提交节点表' },
  warnings: [],
  archived: [],
};

/**
 * 造一个假引擎：记录每次调用（方法名 + 实参），返回固定夹具。
 *
 * @param {Record<string, (...args: unknown[]) => unknown>} [overrides] - 覆盖某个方法的行为（可抛错 / 返回异常值）。
 * @returns {{tool: object, engine: object, calls: {method: string, args: unknown[]}[]}} 工具、引擎与调用记录。
 */
function setup(overrides = {}) {
  const calls = [];
  const engine = {};
  for (const method of Object.keys(FIXTURES)) {
    engine[method] = async (...args) => {
      calls.push({ method, args });
      if (typeof overrides[method] === 'function') return overrides[method](...args);
      return FIXTURES[method];
    };
  }
  const tool = createWorkflowTool({ getEngine: () => engine });
  return { tool, engine, calls };
}

// ---------------------------------------------------------------- 工具定义 ---

test('工具定义：名称 / 参数 schema / 输出契约符合 DSH 形状', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });

  assert.equal(TOOL_NAME, 'commander_workflow');
  assert.equal(tool.name, TOOL_NAME);
  assert.equal(typeof tool.description, 'string');

  // 参数 schema：verb 唯一必填，additionalProperties 关死。
  assert.equal(tool.parameters.type, 'object');
  assert.equal(tool.parameters.additionalProperties, false);
  assert.deepEqual(tool.parameters.required, ['verb']);
  assert.deepEqual(tool.parameters.properties.verb.enum, [...WORKFLOW_VERBS]);
  assert.deepEqual(tool.parameters.properties.mode.enum, [...Object.values(RUN_MODE)]);

  // nodes 的元素 schema：只必填 id / title。
  const nodeSchema = tool.parameters.properties.nodes;
  assert.equal(nodeSchema.type, 'array');
  assert.equal(nodeSchema.items.type, 'object');
  assert.equal(nodeSchema.items.additionalProperties, false);
  assert.deepEqual(nodeSchema.items.required, ['id', 'title']);
  assert.deepEqual(
    Object.keys(nodeSchema.items.properties).sort(),
    ['acceptance', 'deps', 'id', 'objective', 'scope', 'title'],
  );

  // 输出必须是 { schema, render }：裸 schema 会在真实运行里炸。
  assert.equal(typeof tool.output, 'object');
  assert.equal(tool.output.schema.type, 'object');
  assert.equal(tool.output.schema.additionalProperties, true);
  assert.equal(typeof tool.output.render, 'function');

  // 写操作不能并发执行。
  assert.equal(tool.isConcurrencySafe({ verb: 'status' }), false);
});

test('description：覆盖全部 9 个动词，并写明「完成判据看交票，不看回合结束」', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  for (const verb of WORKFLOW_VERBS) {
    assert.ok(tool.description.includes(`- ${verb}：`), `description 缺动词说明：${verb}`);
  }
  // 最关键的判据必须写进模型可见文本。
  assert.ok(tool.description.includes('report.json'));
  assert.ok(tool.description.includes('交票'));
  assert.ok(tool.description.includes('不看回合有没有结束'));
  // 数字必须来自契约（不许手抄）。
  assert.ok(tool.description.includes(String(LIMITS.DEFAULT_PARALLEL)));
  assert.ok(tool.description.includes(String(LIMITS.MAX_PARALLEL)));
  assert.ok(tool.description.includes(String(LIMITS.MAX_NODES)));
  // plan 是合并语义：必须提醒把已开始的旧节点一起列回去，否则模型会以为 plan 一下就能重来。
  assert.ok(tool.description.includes('旧节点'));
  assert.ok(tool.description.includes(`${WORKFLOW_DIR}/${RUN_FILE}`));
  assert.equal(tool.description.includes('undefined'), false);
});

test('参数与返回值 schema 只使用 DSH 支持的严格子集', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  /** DSH 编译后 schema 允许的键（第三方插件必须手写这个形态）。 */
  const allowed = new Set([
    'type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const',
    'description', 'title', 'default', 'examples',
  ]);

  /**
   * 递归检查 schema。
   *
   * @param {object} schema - 待检查 schema。
   * @param {string} path - 出错定位。
   * @returns {void}
   */
  function walk(schema, path) {
    assert.ok(schema !== null && typeof schema === 'object', `${path} 不是对象`);
    for (const key of Object.keys(schema)) {
      assert.ok(allowed.has(key), `${path} 用了不支持的键：${key}（DSH 严格子集）`);
    }
    assert.equal(Array.isArray(schema.type), false, `${path}.type 必须是单个字符串`);
    if (schema.type !== undefined) assert.equal(typeof schema.type, 'string');
    if (Array.isArray(schema.required)) {
      const properties = schema.properties ?? {};
      for (const name of schema.required) {
        assert.equal(typeof name, 'string', `${path}.required 必须是字符串数组`);
        assert.ok(Object.hasOwn(properties, name), `${path}.required 里的 ${name} 不在 properties 里`);
      }
    }
    if (schema.enum !== undefined) assert.ok(Array.isArray(schema.enum), `${path}.enum 必须是数组`);
    if (schema.properties !== undefined) {
      for (const [name, sub] of Object.entries(schema.properties)) walk(sub, `${path}.properties.${name}`);
    }
    if (schema.items !== undefined) walk(schema.items, `${path}.items`);
  }

  walk(tool.parameters, 'parameters');
  walk(tool.output.schema, 'output.schema');
  // 明确钉住：这些键不在子集里，写了会让插件整个不激活。
  for (const forbidden of ['maxLength', 'maxItems', 'minLength', 'minItems', 'minimum', 'maximum', 'pattern']) {
    assert.equal(JSON.stringify(tool.parameters).includes(`"${forbidden}"`), false, `parameters 不能写 ${forbidden}`);
  }
});

// ---------------------------------------------------------------- 动作分发 ---

test('9 个动词各自分发到正确的引擎方法（覆盖契约里的全部动词）', async () => {
  const cases = [
    { verb: 'plan', extra: { nodes: [VALID_NODE] }, method: 'plan' },
    { verb: 'start', extra: {}, method: 'start' },
    { verb: 'advance', extra: {}, method: 'advance' },
    { verb: 'pause', extra: {}, method: 'pause' },
    { verb: 'resume', extra: {}, method: 'resume' },
    { verb: 'cancel', extra: {}, method: 'cancel' },
    { verb: 'status', extra: {}, method: 'status' },
    { verb: 'node', extra: { node: 'n-3', reason: 'retry' }, method: 'retry' },
    { verb: 'attach', extra: { node: 'n-2', sessionId: 'session-abc' }, method: 'attach' },
  ];
  // 覆盖完整性：契约新增动词时这里先红，提醒工具补分发。
  assert.deepEqual(cases.map((item) => item.verb), [...WORKFLOW_VERBS]);

  for (const item of cases) {
    const { tool, calls } = setup();
    await tool.execute({ verb: item.verb, ...item.extra });
    assert.equal(calls.length, 1, `verb=${item.verb} 应当只调一次引擎`);
    assert.equal(calls[0].method, item.method, `verb=${item.verb} 分发到了 ${calls[0].method}`);
  }
});

test('verb=plan：nodes 原样交给引擎，运行选项只带实际给出的字段', async () => {
  const { tool, calls } = setup();
  const nodes = [{ ...VALID_NODE }];
  const value = await tool.execute({ verb: 'plan', nodes, title: '  发布链  ', mode: 'manual', parallel: 2 });
  assert.deepEqual(calls, [{
    method: 'plan',
    args: [nodes, { title: '发布链', mode: 'manual', parallel: 2 }],
  }]);
  assert.deepEqual(value, FIXTURES.plan);

  // 只给 nodes：options 是空对象（不塞 undefined）。
  const onlyNodes = setup();
  await onlyNodes.tool.execute({ verb: 'plan', nodes });
  assert.deepEqual(onlyNodes.calls[0].args, [nodes, {}]);

  // 边界值 0（不限）与上限都要能过。
  for (const parallel of [0, LIMITS.MAX_PARALLEL]) {
    const boundary = setup();
    await boundary.tool.execute({ verb: 'plan', nodes, parallel });
    assert.equal(boundary.calls[0].args[1].parallel, parallel);
  }
});

test('verb=node：按 reason 分发到 retry / skip / cancelNode', async () => {
  const table = [
    { reason: 'retry', method: 'retry', fixture: FIXTURES.retry },
    { reason: 'skip', method: 'skip', fixture: FIXTURES.skip },
    { reason: 'cancel', method: 'cancelNode', fixture: FIXTURES.cancelNode },
  ];
  for (const row of table) {
    const { tool, calls } = setup();
    const value = await tool.execute({ verb: 'node', node: 'n-3', reason: row.reason });
    assert.deepEqual(calls, [{ method: row.method, args: ['n-3'] }], `reason=${row.reason} 分发错误`);
    assert.deepEqual(value, row.fixture);
  }
});

test('verb=pause / cancel：reason 可选，给了（trim 后）才传', async () => {
  for (const verb of ['pause', 'cancel']) {
    const withReason = setup();
    await withReason.tool.execute({ verb, reason: '  用户要求  ' });
    assert.deepEqual(withReason.calls[0].args, ['用户要求']);

    const without = setup();
    await without.tool.execute({ verb });
    assert.deepEqual(without.calls[0].args, []);
  }
});

test('verb=attach：node 与 trim 后的 sessionId 交给引擎', async () => {
  const { tool, calls } = setup();
  const value = await tool.execute({ verb: 'attach', node: 'n-2', sessionId: '  session-abc  ' });
  assert.deepEqual(calls, [{ method: 'attach', args: ['n-2', 'session-abc'] }]);
  assert.deepEqual(value, FIXTURES.attach);
});

// ---------------------------------------------------------------- 参数防御 ---

test('非法 verb / 非对象参数都抛可执行错误，且一次都不碰引擎', async () => {
  const badInputs = [undefined, null, 'plan', 42, [], {}, { verb: 'PLAN' }, { verb: 'reopen' }, { verb: 3 }];
  for (const bad of badInputs) {
    const { tool, calls } = setup();
    await assert.rejects(
      () => tool.execute(bad),
      (error) => {
        assert.ok(error instanceof Error, `输入 ${JSON.stringify(bad)} 应当抛 Error`);
        assert.match(error.message, /commander_workflow/);
        assert.match(error.message, /verb|参数对象/);
        return true;
      },
      `输入 ${JSON.stringify(bad)} 没有抛可执行错误`,
    );
    assert.equal(calls.length, 0, `输入 ${JSON.stringify(bad)} 不该触碰引擎`);
  }

  // 错误里要列出全部合法动词，模型才知道能改什么。
  const { tool } = setup();
  await assert.rejects(() => tool.execute({ verb: 'reopen' }), (error) => {
    for (const verb of WORKFLOW_VERBS) assert.ok(error.message.includes(verb), `错误里缺动词 ${verb}`);
    return true;
  });
});

test('verb=plan 的 nodes 防御：非数组 / 空 / 超上限 / 节点形状坏', async () => {
  const tooMany = Array.from({ length: LIMITS.MAX_NODES + 1 }, (_, index) => ({
    id: `n-${index}`,
    title: 'T',
    acceptance: ['a'],
  }));
  const cases = [
    { args: {}, pattern: /nodes/ },
    { args: { nodes: 'n-1' }, pattern: /节点表数组/ },
    { args: { nodes: [] }, pattern: /不能为空/ },
    { args: { nodes: tooMany }, pattern: new RegExp(`> ${LIMITS.MAX_NODES}`) },
    { args: { nodes: ['n-1'] }, pattern: /必须是对象/ },
    { args: { nodes: [{ title: 'T' }] }, pattern: /节点 id 不合法/ },
    { args: { nodes: [{ id: 'n 1', title: 'T' }] }, pattern: /节点 id 不合法/ },
    { args: { nodes: [{ id: '../etc', title: 'T' }] }, pattern: /节点 id 不合法/ },
    { args: { nodes: [{ id: 'n-1' }] }, pattern: /title 必须是非空字符串/ },
    { args: { nodes: [{ id: 'n-1', title: '   ' }] }, pattern: /title/ },
  ];
  for (const item of cases) {
    const { tool, calls } = setup();
    await assert.rejects(() => tool.execute({ verb: 'plan', ...item.args }), item.pattern);
    assert.equal(calls.length, 0);
  }
});

test('verb=plan 的运行选项防御：title / mode / parallel 非法都抛错', async () => {
  const nodes = [VALID_NODE];
  const cases = [
    { options: { title: 1 }, pattern: /title 必须是字符串/ },
    { options: { mode: 'fast' }, pattern: /mode 不合法/ },
    { options: { parallel: LIMITS.MAX_PARALLEL + 1 }, pattern: new RegExp(`0–${LIMITS.MAX_PARALLEL} 的整数`) },
    { options: { parallel: -1 }, pattern: /parallel/ },
    { options: { parallel: 2.5 }, pattern: /parallel/ },
    { options: { parallel: '3' }, pattern: /parallel/ },
  ];
  for (const item of cases) {
    const { tool, calls } = setup();
    await assert.rejects(() => tool.execute({ verb: 'plan', nodes, ...item.options }), item.pattern);
    assert.equal(calls.length, 0);
  }
});

test('verb=node 防御：缺 reason / reason 非法 / 缺 node / node 非法', async () => {
  const cases = [
    { args: { node: 'n-1' }, pattern: /reason 指定子动作/ },
    { args: { node: 'n-1', reason: 'reopen' }, pattern: /reason 指定子动作/ },
    { args: { reason: 'retry' }, pattern: /verb=node 的 node/ },
    { args: { node: 'n 1', reason: 'retry' }, pattern: /节点 id 不合法/ },
    { args: { node: 'n-1', reason: 'retry', reason2: 'x' }, pattern: null },
  ];
  for (const item of cases) {
    const { tool, calls } = setup();
    if (item.pattern === null) {
      // 多余的未知字段不改变行为（真实运行里 additionalProperties:false 会先拒，这里只确认不误伤）。
      await tool.execute({ verb: 'node', ...item.args });
      assert.equal(calls.length, 1);
      continue;
    }
    await assert.rejects(() => tool.execute({ verb: 'node', ...item.args }), item.pattern);
    assert.equal(calls.length, 0);
  }

  // 错误里要写清三个子动作，模型才知道 reason 该填什么。
  const { tool } = setup();
  await assert.rejects(() => tool.execute({ verb: 'node', node: 'n-1' }), (error) => {
    for (const name of ['retry', 'skip', 'cancel']) assert.ok(error.message.includes(name));
    return true;
  });
});

test('verb=attach 防御：缺 sessionId / 空串 / node 非法', async () => {
  const cases = [
    { args: { node: 'n-2' }, pattern: /sessionId/ },
    { args: { node: 'n-2', sessionId: '   ' }, pattern: /sessionId/ },
    { args: { node: 'n-2', sessionId: 42 }, pattern: /sessionId/ },
    { args: { sessionId: 'session-abc' }, pattern: /verb=attach 的 node/ },
    { args: { node: 'a/b', sessionId: 'session-abc' }, pattern: /节点 id 不合法/ },
  ];
  for (const item of cases) {
    const { tool, calls } = setup();
    await assert.rejects(() => tool.execute({ verb: 'attach', ...item.args }), item.pattern);
    assert.equal(calls.length, 0);
  }
});

// ---------------------------------------------------------------- 引擎故障 ---

test('引擎不可用：未注入 getEngine / 返回空 / 方法缺失都抛可执行错误', async () => {
  const noGetEngine = createWorkflowTool({});
  await assert.rejects(() => noGetEngine.execute({ verb: 'status' }), /getEngine/);

  const returnsUndefined = createWorkflowTool({ getEngine: () => undefined });
  await assert.rejects(() => returnsUndefined.execute({ verb: 'status' }), /引擎还没就绪/);

  const throws = createWorkflowTool({
    getEngine: () => {
      throw new Error('工作区不可用');
    },
  });
  await assert.rejects(() => throws.execute({ verb: 'status' }), (error) => {
    assert.match(error.message, /取工作流引擎失败/);
    assert.match(error.message, /工作区不可用/);
    assert.match(error.message, /下一步/);
    return true;
  });

  const missingMethod = setup();
  delete missingMethod.engine.advance;
  await assert.rejects(() => missingMethod.tool.execute({ verb: 'advance' }), (error) => {
    assert.match(error.message, /缺少 advance/);
    assert.match(error.message, /重启 DSH/);
    return true;
  });
});

test('引擎抛错时保留 verb 与原始原因（模型要能照着改）', async () => {
  const { tool } = setup({
    status: () => {
      throw new Error('还没有工作流运行：先 plan。');
    },
  });
  await assert.rejects(() => tool.execute({ verb: 'status' }), (error) => {
    assert.match(error.message, /verb=status 失败/);
    assert.match(error.message, /还没有工作流运行：先 plan/);
    assert.match(error.message, /下一步/);
    return true;
  });

  // node 动词包装的动词标签要带上子动作，便于定位。
  const nodeFailure = setup({
    retry: () => {
      throw new Error('节点不存在：n-9');
    },
  });
  await assert.rejects(() => nodeFailure.tool.execute({ verb: 'node', node: 'n-9', reason: 'retry' }), (error) => {
    assert.match(error.message, /verb=node\(retry\) 失败/);
    assert.match(error.message, /节点不存在：n-9/);
    return true;
  });
});

test('execute 返回值始终是 JSON 对象（引擎返回 undefined / 数组也不产生无效输出）', async () => {
  const { tool } = setup({
    pause: () => undefined,
    status: () => ['not-an-object'],
  });
  const paused = await tool.execute({ verb: 'pause' });
  assert.deepEqual(paused, { verb: 'pause', result: null });
  const listed = await tool.execute({ verb: 'status' });
  assert.deepEqual(listed, { verb: 'status', result: ['not-an-object'] });

  for (const value of [paused, listed, ...Object.values(FIXTURES)]) {
    assert.doesNotThrow(() => JSON.stringify(value));
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value);
  }
});

// ---------------------------------------------------------------- 渲染 ---

test('render：对每个动词都返回 ContentBlock 数组（不是字符串）', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  // 覆盖完整性：契约新增动词时这里先红。
  assert.deepEqual(Object.keys(RENDER_FIXTURES), [...WORKFLOW_VERBS]);

  for (const verb of WORKFLOW_VERBS) {
    const blocks = tool.output.render({ verb, ...(RENDER_ARGS[verb] ?? {}) }, RENDER_FIXTURES[verb]);
    assert.ok(Array.isArray(blocks), `verb=${verb} 的 render 必须返回数组（返回字符串会 content.some 报错）`);
    assert.equal(blocks.length, 1, `verb=${verb} 应当返回一个 ContentBlock`);
    assert.equal(blocks[0].type, 'text');
    assert.equal(typeof blocks[0].text, 'string');
    assert.ok(blocks[0].text.length > 0, `verb=${verb} 的渲染文本不能为空`);
    assert.equal(blocks[0].text.includes('undefined'), false, `verb=${verb} 渲染里出现了 undefined`);
    assert.equal(blocks[0].text.includes('NaN'), false, `verb=${verb} 渲染里出现了 NaN`);
    assert.equal(blocks[0].text.includes('[object Object]'), false, `verb=${verb} 渲染里出现了 [object Object]`);
  }
});

test('render(plan)：标题 / 统计 / 节点变化 / 可派发 / 警告都在', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  const text = tool.output.render({ verb: 'plan' }, FIXTURES.plan)[0].text;

  assert.match(text, /计划已保存：发布链/);
  assert.match(text, /运行：运行中（r-1 · 发布链 · 模式 检查点（checkpoint））/);
  assert.match(text, /共 3 个节点：完成 0 \/ 运行中 0 \/ 待派发 3/);
  assert.match(text, /节点变化：新增 n-1, n-2, n-3；更新 无/);
  assert.match(text, /可派发：n-2, n-1（可派发 3 个，剩余名额 3）/);
  assert.match(text, /警告：有节点没写 scope/);
  assert.match(text, /下一步：verb=start/);
});

test('render(advance)：本轮派发的节点 id 与统计', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  const text = tool.output.render({ verb: 'advance' }, FIXTURES.advance)[0].text;

  assert.match(text, /^已推进一轮/);
  assert.match(text, /共 5 个节点：完成 0 \/ 运行中 2 \/ 待派发 3/);
  assert.match(text, /本轮派发：n-3, n-4（2 个）/);
  assert.match(text, /下一步：等这些节点交票（只有 report.json 才算完成，回合结束不算）/);
  // start / resume 复用同一版式，标题不同。
  assert.match(tool.output.render({ verb: 'start' }, FIXTURES.start)[0].text, /^已开始推进/);
  assert.match(tool.output.render({ verb: 'resume' }, FIXTURES.resume)[0].text, /^已恢复：暂停标记已清除/);
});

test('render(advance 无派发)：给出「本轮派发：无」与等待原因', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  const text = tool.output.render({ verb: 'resume' }, FIXTURES.resume)[0].text;
  assert.match(text, /本轮派发：无/);
  assert.match(text, /等待：有节点在跑，等它交票/);
});

test('render(status)：统计 / 等待原因 / 历史运行 / 下一步', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  const text = tool.output.render({ verb: 'status' }, FIXTURES.status)[0].text;

  assert.match(text, /运行：运行中（r-1 · 发布链 · 模式 检查点（checkpoint））/);
  assert.match(text, /共 5 个节点：完成 2 \/ 运行中 1 \/ 待派发 2/);
  assert.match(text, /等待：有节点在跑，等它交票/);
  assert.match(text, /历史运行（1 份，最近的在前）：/);
  assert.match(text, /- r-0：上一轮（done，更新时间 1720000000000）/);
  assert.match(text, /下一步：verb=advance 推进一轮/);
});

test('render(status 阻塞)：阻塞原因里带节点 id 与依赖状态，并列出需要处理的节点', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  const text = tool.output.render({ verb: 'status' }, STATUS_BLOCKED)[0].text;

  assert.match(text, /共 5 个节点：完成 1 \/ 运行中 1 \/ 待派发 3 \/ 失败 1/);
  assert.match(text, /阻塞：依赖已经失败\/取消\/不存在：n-5←n-2\(failed\)/);
  assert.match(text, /需要处理：n-2（失败）/);
  assert.match(text, /下一步：按上面的阻塞原因处理/);
});

test('render(status 空闲)：run 为 null 时给 plan 指引，不输出「共 — 个节点」以外的空话', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  const text = tool.output.render({ verb: 'status' }, STATUS_IDLE)[0].text;

  assert.match(text, /还没有工作流运行。/);
  assert.match(text, /阻塞：还没有工作流运行：先用 verb=plan 提交节点表/);
  assert.match(text, /下一步：verb=plan/);
});

test('render(status 完成 / 取消)：给的是真实可行的重做路径（plan 是合并语义，没有重置动词）', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });

  const doneValue = {
    run: runView({ nodes: [{ id: 'n-1', state: 'done' }] }),
    summary: makeSummary({ total: 1, done: 1, percent: 100 }),
    status: 'done',
    action: { action: 'finish', nodeIds: [], reason: '全部节点已结束' },
    warnings: [],
    archived: [],
  };
  const doneText = tool.output.render({ verb: 'status' }, doneValue)[0].text;
  assert.match(doneText, /已结束：全部节点已结束/);
  assert.match(doneText, /下一步：这条运行已全部结束/);
  assert.match(doneText, /已完成的旧节点一起列进 nodes/);
  assert.ok(doneText.includes(`${WORKFLOW_DIR}/${RUN_FILE}`), '要给出「全新运行」的真实做法（清 run 文件）');
  assert.equal(doneText.includes('重新提交节点表'), false);

  const cancelledValue = {
    run: runView({
      cancelled: true,
      nodes: [{ id: 'n-1', state: 'done' }, { id: 'n-2', state: 'cancelled' }],
    }),
    summary: makeSummary({ total: 2, done: 1, cancelled: 1, percent: 50 }),
    status: 'cancelled',
    action: { action: 'finish', nodeIds: [], reason: '运行已取消' },
    warnings: [],
    archived: [],
  };
  const cancelledText = tool.output.render({ verb: 'status' }, cancelledValue)[0].text;
  assert.match(cancelledText, /下一步：这条运行已取消/);
  assert.match(cancelledText, /已开始的旧节点一起列进 nodes/);
  assert.ok(cancelledText.includes(`${WORKFLOW_DIR}/${RUN_FILE}`));
  assert.equal(cancelledText.includes('重新提交节点表'), false);
});

test('render(pause / cancel)：原因与恢复 / 重做指引', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });

  const paused = tool.output.render({ verb: 'pause' }, FIXTURES.pause)[0].text;
  assert.match(paused, /已暂停：不再自动派发；已派发的节点继续跑，不会被打断。/);
  assert.match(paused, /原因：要发版，先暂停/);
  assert.match(paused, /下一步：verb=resume 恢复并推进一轮/);
  assert.match(paused, /运行：已暂停（r-1 · 发布链 · 模式 检查点（checkpoint） · 已暂停）/);

  const cancelled = tool.output.render({ verb: 'cancel' }, FIXTURES.cancel)[0].text;
  assert.match(cancelled, /已取消整条运行：未结束的节点全部标记为已取消，运行已归档。/);
  assert.match(cancelled, /共 3 个节点：完成 0 \/ 运行中 0 \/ 待派发 2 \/ 已取消 1/);
  assert.match(cancelled, /原因：—/);
  // 文案必须与真实引擎一致：plan 是合并语义（不是「重新提交节点表」就能重来）。
  assert.match(cancelled, /下一步：要在同一运行里继续，用 verb=plan 追加节点并把已开始的旧节点一起列进 nodes/);
  assert.ok(cancelled.includes(`${WORKFLOW_DIR}/${RUN_FILE}`));
  assert.match(cancelled, /这条运行已归档/);
  assert.equal(cancelled.includes('重新提交节点表'), false);

  // 原因来自参数兜底（引擎没回 reason 时）。
  const withArgs = tool.output.render({ verb: 'cancel', reason: '用户改需求' }, FIXTURES.cancel)[0].text;
  assert.match(withArgs, /原因：用户改需求/);
});

test('render(node)：重试 / 跳过 / 取消的标题、状态与下一步', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });

  const retried = tool.output.render({ verb: 'node', node: 'n-3', reason: 'retry' }, FIXTURES.retry)[0].text;
  assert.match(retried, /已重试节点：n-3（状态：待派发，已尝试 2 次）/);
  assert.match(retried, /下一步：verb=start 或 verb=advance 重新派发/);

  for (const [reason, fixture] of [['skip', FIXTURES.skip], ['cancel', FIXTURES.cancelNode]]) {
    const text = tool.output.render({ verb: 'node', node: 'n-3', reason }, fixture)[0].text;
    const label = reason === 'skip' ? '已跳过节点' : '已取消节点';
    assert.match(text, new RegExp(`${label}：n-3（状态：已取消，已尝试 1 次）`));
    assert.match(text, /下一步：verb=status/);
  }
});

test('render(attach)：节点 → 会话、状态与交票提醒', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  const text = tool.output.render(
    { verb: 'attach', node: 'n-2', sessionId: 'session-abc' },
    FIXTURES.attach,
  )[0].text;

  assert.match(text, /已绑定：节点 n-2 → 执行会话 session-abc（状态：运行中）/);
  assert.match(text, /report\.json/);
  assert.match(text, /回合结束不算/);
});

test('render 在空 / 异常输入下不抛错，缺字段用 — 兜底', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  const cases = [
    [{ verb: 'status' }, undefined],
    [{ verb: 'status' }, null],
    [{ verb: 'status' }, {}],
    [{ verb: 'status' }, 42],
    [{ verb: 'status' }, 'oops'],
    [{ verb: 'plan' }, { summary: '坏值', added: 12, updated: null }],
    [{ verb: 'advance' }, { dispatched: [null, { id: 'n-1' }, 'n-2', 3], summary: null, errors: [null, 'bad'] }],
    [{ verb: 'status' }, { run: { nodes: '不是数组' }, summary: { total: NaN, done: 'x' } }],
    [{ verb: 'node' }, { node: null }],
    [{ verb: 'attach' }, { node: 5 }],
    [{ verb: 'nope' }, { foo: 1 }],
    [undefined, FIXTURES.status],
    [{}, FIXTURES.plan],
  ];
  for (const [args, value] of cases) {
    let blocks;
    assert.doesNotThrow(() => {
      blocks = tool.output.render(args, value);
    }, `render 不该抛错：args=${JSON.stringify(args)} value=${typeof value}`);
    assert.ok(Array.isArray(blocks));
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].type, 'text');
    assert.equal(typeof blocks[0].text, 'string');
    assert.ok(blocks[0].text.length > 0);
  }

  // 缺 summary：三个主计数用 — 兜底，而不是 undefined 或空串。
  const missingSummary = tool.output.render(
    { verb: 'status' },
    { run: runView({ nodes: [] }), status: 'running' },
  )[0].text;
  assert.match(missingSummary, /共 — 个节点：完成 — \/ 运行中 — \/ 待派发 —/);
  // 运行字段缺失也各自兜底。
  assert.match(missingSummary, /运行：运行中（— · — · 模式 —|运行：运行中（r-1 · 发布链 · 模式 检查点（checkpoint））/);

  // 循环引用也不能让渲染抛错。
  const cyclic = { verb: 'status', summary: {} };
  cyclic.self = cyclic;
  assert.doesNotThrow(() => tool.output.render(cyclic, cyclic));
});

test('render 顶层兜底：版式代码抛错时仍返回 ContentBlock', () => {
  const tool = createWorkflowTool({ getEngine: () => ({}) });
  const hostile = {
    get verb() {
      throw new Error('boom');
    },
  };
  const blocks = tool.output.render(hostile, {});
  assert.ok(Array.isArray(blocks));
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'text');
  assert.match(blocks[0].text, /渲染失败/);
  assert.match(blocks[0].text, /boom/);
});

// ---------------------------------------------------------------- 模块边界 ---

test('模块不做 IO、不取时间：只 import 契约模块，不用 fs / Date / process', () => {
  const source = readFileSync(new URL('../lib/workflow-tool.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/from '([^']+)'/gu)].map((match) => match[1]);
  assert.deepEqual(imports, ['./workflow-contract.js'], '只允许 import 共享契约模块');

  for (const forbidden of ['node:fs', 'node:path', 'node:os', 'Date.now(', 'new Date(', 'Math.random(', 'process.']) {
    assert.equal(source.includes(forbidden), false, `lib/workflow-tool.js 不应出现 ${forbidden}`);
  }
});
