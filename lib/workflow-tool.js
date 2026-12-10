/**
 * 模型可见的**单一动词工具** `commander_workflow`（工具定义 + 动作分发 + 中文渲染）。
 *
 * ## 为什么是「一个工具 + verb」
 *
 * 工作流有 9 个动作（规划 / 开始 / 推进 / 暂停 / 恢复 / 取消 / 查状态 / 单节点操作 / 绑定会话）。
 * 每个动作单开一个工具会把模型可见的工具表撑大，模型还要在 9 个名字之间挑；一个
 * `commander_workflow` + `verb` 只有一个入口，动词表写在 description 里，读一遍就知道什么时候
 * 用哪个。`verb` 白名单来自 `lib/workflow-contract.js` 的 `WORKFLOW_VERBS`（工具层 enum 与实现
 * 共用一份，禁止手抄）。
 *
 * ## 完成判据只看交票，不看回合
 *
 * 节点算不算完成，**只看执行会话交的票**（节点目录下的 `report.json`：`status` 必须是
 * completed / failed / blocked 且 `summary` 非空）；回合结束但没有合法交票的节点会被引擎标成
 * `needs_attention`。这条必须写进 description —— 模型最容易把「子智能体回完了」当成「节点完成了」。
 *
 * ## 本文件不做 IO
 *
 * 只做三件事：参数防御 → 调注入的 `engine` → 把结果渲染成中文。不读文件、不取时间、不碰 Cordis
 * （落盘与派发全在 `lib/workflow-engine.js`），单测用假 engine 即可覆盖全部分支。
 *
 * ## 两个真实踩过的 DSH 坑（不要改回去）
 *
 * 1. `output` 必须是 `{ schema, render }`，**不是**裸 JSON Schema；
 * 2. `render(args, value)` 必须返回 **ContentBlock 数组**（`[{ type: 'text', text }]`），
 *    返回字符串会得到 `Error: content.some is not a function`。
 *
 * 此外 `render` **不允许抛错**：一次已经成功的写操作，不该因为渲染缺陷变成「工具失败」。所以整段
 * 渲染包在 try/catch 里，缺字段一律用 `—` 兜底。
 *
 * ## schema 只写 DSH 支持的严格子集
 *
 * 第三方插件无法 import `@deepseek-ai/dsh-tools`，参数与返回值 schema 必须手写**编译后**形态：
 * 只允许 `type` / `oneOf` / `properties` / `required` / `additionalProperties` / `items` /
 * `enum` / `const` 加注解 `description` / `title` / `default` / `examples`。
 * 所以**不写** `maxLength` / `maxItems` / `minimum` / `maximum` / `pattern`：上限写进
 * description（数值全部从 `LIMITS` 插值），越界由 `execute` 的运行时防御报可执行错误。
 *
 * @module dsh-commander-mode/lib/workflow-tool
 */

import {
  LIMITS,
  NODE_STATE,
  PLAN_ACTION,
  RUN_FILE,
  RUN_MODE,
  RUN_STATUS,
  WORKFLOW_DIR,
  WORKFLOW_VERBS,
  isNodeId,
  requireNodeId,
} from './workflow-contract.js';

// ------------------------------------------------------------ 标识 ---

/** 工具名（模型可见的唯一入口）。 */
export const TOOL_NAME = 'commander_workflow';

/** 缺字段时的渲染占位（渲染不允许抛错，也不允许出现 undefined）。 */
const DASH = '—';

/**
 * 当前运行记录的文件路径（工作区相对）。
 *
 * 只用于「全新运行」的指引：引擎的 `plan` 是**合并**语义（同一 `runId` 上追加/更新节点），
 * 没有「重置 / 新运行」动词；想开一条全新运行只能先清掉这个文件。路径由契约常量拼出，
 * 不在文案里手抄 `.commander/run.json`。
 */
const RUN_FILE_PATH = `${WORKFLOW_DIR}/${RUN_FILE}`;

/**
 * `verb=node` 的**子动作**：模型在 `reason` 里写 left，工具分发到对应引擎方法。
 *
 * 这三个词是本工具自己协议的一部分（契约里没有定义它们，引擎侧对应 `retry` / `skip` /
 * `cancelNode` 三个方法），所以只在这里出现一份。
 */
const NODE_OPERATIONS = Object.freeze({
  retry: Object.freeze({ method: 'retry', label: '重试' }),
  skip: Object.freeze({ method: 'skip', label: '跳过' }),
  cancel: Object.freeze({ method: 'cancelNode', label: '取消' }),
});

/** `verb=node` 允许的全部 `reason` 取值。 */
const NODE_OPERATION_NAMES = Object.freeze(Object.keys(NODE_OPERATIONS));

/** `commander_workflow` 各个动词的一句话说明（description 用；键必须覆盖 `WORKFLOW_VERBS`）。 */
const VERB_GUIDE = Object.freeze({
  plan: '提交或替换整张节点表（nodes 必填：每个节点至少 id、title，还要 acceptance 与 scope，'
    + '否则完成判据与并行冲突判断都没有依据）',
  start: '按当前计划开始推进（等价于第一次 advance）',
  advance: '推进一轮：按依赖关系与并发名额派发可跑节点，返回本轮派发的节点 id',
  status: '查看运行状态、节点统计、阻塞原因与历史运行（只读；怀疑「为什么不动了」时先看它）',
  pause: '暂停自动派发（已派发的节点继续跑，不会被打断）',
  resume: '清除暂停标记并推进一轮',
  cancel: '取消整条运行（未结束节点全部取消，运行归档）',
  node: '对单个节点操作：必须同时给 node=<节点 id> 与 reason=retry / skip / cancel'
    + '（retry=失败或待处理的节点回队重跑，skip/cancel=取消该节点）',
  attach: '把一个已有会话（sessionId）挂到待派发的节点上（人工接管 / 恢复）',
});

/** 工具描述（模型可见）。动词清单由 `WORKFLOW_VERBS` 生成，契约新增动词时这里不会漏。 */
const DESCRIPTION = [
  '项目开发工作流的唯一入口：用 verb 选择动作。节点状态、任务书与交票都落在工作区的 .commander/ 下。',
  '**完成判据**：节点算不算完成，只看执行会话交的票（节点目录下的 report.json，status 必须是 '
    + 'completed / failed / blocked 且 summary 非空），**不看回合有没有结束**——'
    + '回合结束但没有合法交票的节点会变成 needs_attention，需要你用 node + reason=retry 重跑或介入处理。',
  '什么时候用：要把一件大活拆成有依赖、可并行、能逐项验收的节点，并且要跨回合 / 跨压缩记住进度时；'
    + '单个小改动不需要用它，直接做即可。',
  '动词：',
  WORKFLOW_VERBS.map((verb) => `- ${verb}：${typeof VERB_GUIDE[verb] === 'string' ? VERB_GUIDE[verb] : '（未登记说明）'}`).join('\n'),
  `规划参数（verb=plan）：title=运行标题（≤${LIMITS.MAX_TITLE} 字符）；`
    + 'mode=manual（只在你调 advance 时推进）/ checkpoint（自动推进，节点需要人工确认时停下）/ '
    + 'auto（全自动推进）；'
    + `parallel=并发上限（0=不限，默认 ${LIMITS.DEFAULT_PARALLEL}，最多 ${LIMITS.MAX_PARALLEL}）。`,
  `节点表最多 ${LIMITS.MAX_NODES} 个节点；两个节点的写作用域重叠却没有先后依赖会被拒绝`
    + '（并行改同一批文件会互相覆盖）。',
  '推荐顺序：plan → start/advance → 等交票（用 status 查进展）→ 对失败 / 待处理节点用 '
    + 'node + reason=retry → 全部终态后继续用 plan（同一运行是**合并**语义：nodes 里要带上'
    + `已开始的旧节点，引擎不允许静默丢弃它们；要一条全新运行得先清掉工作区的 ${RUN_FILE_PATH}）。`,
].join('\n');

// ------------------------------------------------------------ schema ---

/**
 * 单个节点的输入 schema（`verb=plan` 的 `nodes` 元素）。
 *
 * 只声明 DSH 严格子集允许的键；长度 / 条数上限写进 description，运行时由 `execute` 按
 * `LIMITS` 防御（见 `assertNodeInput`）。
 */
const NODE_INPUT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['id', 'title'],
  properties: {
    id: {
      type: 'string',
      description: '节点 id（唯一，会用作目录名）：字母或数字开头，只含字母、数字与 . _ -；例如 n-1。',
    },
    title: { type: 'string', description: `一句话说清这个节点交付什么（≤${LIMITS.MAX_TITLE} 字符）。` },
    objective: { type: 'string', description: `目标与背景（≤${LIMITS.MAX_OBJECTIVE} 字符）：为什么做、边界在哪。` },
    acceptance: {
      type: 'array',
      items: { type: 'string' },
      description: `验收判据（≥1 条，每条 ≤${LIMITS.MAX_ACCEPTANCE_ITEM} 字符，最多 ${LIMITS.MAX_ACCEPTANCE} 条）：`
        + '怎样算完成，要能被验证；缺判据引擎会直接拒绝整张节点表。',
    },
    scope: {
      type: 'array',
      items: { type: 'string' },
      description: `写作用域（每条 ≤${LIMITS.MAX_SCOPE_ITEM} 字符，最多 ${LIMITS.MAX_SCOPE} 条）：`
        + '允许改哪些文件 / 目录；写作用域重叠又没有先后依赖的节点会被引擎拒绝。',
    },
    deps: {
      type: 'array',
      items: { type: 'string' },
      description: `依赖的节点 id（最多 ${LIMITS.MAX_DEPS} 条，必须是本次 nodes 里出现过的 id）。`,
    },
  },
});

/** 工具参数 schema（严格子集；`verb` 是唯一必填项）。 */
const PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['verb'],
  properties: {
    verb: {
      type: 'string',
      enum: [...WORKFLOW_VERBS],
      description: '动作（必填）：每个动词的用途见工具描述。',
    },
    title: { type: 'string', description: `运行标题（只对 verb=plan 生效，≤${LIMITS.MAX_TITLE} 字符）。` },
    mode: {
      type: 'string',
      enum: [...Object.values(RUN_MODE)],
      description: '推进模式（只对 verb=plan 生效）：manual=只在显式 advance 时推进；'
        + 'checkpoint=自动推进，节点需要人工确认时停下；auto=全自动推进。',
    },
    parallel: {
      type: 'integer',
      description: `并发上限（只对 verb=plan 生效）：0 表示不限，默认 ${LIMITS.DEFAULT_PARALLEL}，`
        + `最多 ${LIMITS.MAX_PARALLEL}。`,
    },
    nodes: {
      type: 'array',
      items: NODE_INPUT_SCHEMA,
      description: `节点表（verb=plan 必填，最多 ${LIMITS.MAX_NODES} 个节点）：`
        + '每个节点至少要有 id 与 title，并且要有 acceptance（验收判据），否则无法判断它做完了没有。',
    },
    node: {
      type: 'string',
      description: '节点 id（verb=node、attach 必填）：先 verb=status 看当前节点 id。',
    },
    sessionId: {
      type: 'string',
      description: '执行会话 id（verb=attach 必填，形如 session-<uuid>）：把这个已有会话挂到待派发节点上，'
        + '它之后的回合结束会计入该节点。',
    },
    reason: {
      type: 'string',
      description: '原因或子动作：verb=node 时必须是 retry / skip / cancel；'
        + 'verb=pause、cancel 时是自由文本原因（会记进运行记录）。',
    },
  },
});

/** 返回值 schema：引擎返回结构随动词变化，这里只约束「必须是对象」（JSON-lossless 由引擎保证）。 */
const OUTPUT_SCHEMA = Object.freeze({ type: 'object', additionalProperties: true });

// ------------------------------------------------------------ 工具 ---

/**
 * 创建 `commander_workflow` 工具定义。
 *
 * @param {object} deps - 依赖注入。
 * @param {() => object | undefined} deps.getEngine - 取当前工作区的编排引擎（`lib/workflow-engine.js`
 *   的实例或其等价替身）。取不到时 `execute` 抛可执行错误，不静默降级。
 * @returns {object} 工具定义（name / description / parameters / output / isConcurrencySafe / execute）。
 */
export function createWorkflowTool({ getEngine } = {}) {
  return {
    name: TOOL_NAME,
    description: DESCRIPTION,
    parameters: PARAMETERS,
    // 必须是 { schema, render } 而不是裸 schema；render 必须返回 ContentBlock[]。
    output: { schema: OUTPUT_SCHEMA, render },
    // 工作流动作会读-改-写同一份运行记录（还可能创建执行会话），不能和别的工具并发执行。
    isConcurrencySafe: () => false,
    /**
     * 执行一个动词。
     *
     * 顺序固定：先做参数防御（错误直接回给模型），再取引擎，最后调引擎。参数错误不会触碰引擎，
     * 便于单测断言「非法输入一次都没调引擎」。
     *
     * @param {unknown} args - 模型给的参数（`{ verb, ... }`）。
     * @param {unknown} exec - 工具执行上下文；本工具不读它（权限边界由宿主决定）。
     * @returns {Promise<object>} 引擎返回值；非对象时包成 `{ verb, result }` 保证输出永远是对象。
     */
    async execute(args, exec) {
      void exec;
      const call = readVerbCall(args);
      const engine = requireEngine(getEngine, exec?.agent);
      const value = await callEngine(engine, call);
      return toOutputValue(value, call.verb);
    },
  };
}

// ------------------------------------------------------------ 参数防御 ---

/**
 * 读取 `verb` 并校验在白名单里。
 *
 * @param {unknown} args - 模型参数。
 * @returns {{verb: string, raw: object}} 动词与原始参数。
 * @throws {Error} 参数不是对象 / verb 缺失或不在 `WORKFLOW_VERBS` 时（消息列出全部合法动词）。
 */
function readArgs(args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error(
      'commander_workflow 需要参数对象：至少给 { verb: "status" }。'
        + `可用动词：${WORKFLOW_VERBS.join(' / ')}。`,
    );
  }
  const verb = args.verb;
  if (typeof verb !== 'string' || !WORKFLOW_VERBS.includes(verb)) {
    throw new Error(
      `commander_workflow 的 verb 不合法：${safeJson(verb)}。`
        + `可用动词：${WORKFLOW_VERBS.join(' / ')}。`
        + '下一步：先 verb=status 看当前运行状态，再按需要选动词；不确定就先用 status。',
    );
  }
  return { verb, raw: args };
}

/**
 * 把动词翻译成「引擎方法 + 调用参数」，并在此完成该动词的参数校验。
 *
 * @param {unknown} args - 模型参数。
 * @returns {{verb: string, method: string, label: string, args: unknown[]}} 调用描述。
 * @throws {Error} 任一参数不合法时（消息说明下一步怎么改）。
 */
function readVerbCall(args) {
  const { verb, raw } = readArgs(args);
  switch (verb) {
    case 'plan': {
      const [nodes, options] = readPlanArgs(raw);
      return { verb, method: 'plan', label: verb, args: [nodes, options] };
    }
    case 'start':
      return { verb, method: 'start', label: verb, args: [] };
    case 'advance':
      return { verb, method: 'advance', label: verb, args: [] };
    case 'pause':
      return { verb, method: 'pause', label: verb, args: readOptionalReason(raw, verb) };
    case 'resume':
      return { verb, method: 'resume', label: verb, args: [] };
    case 'cancel':
      return { verb, method: 'cancel', label: verb, args: readOptionalReason(raw, verb) };
    case 'status':
      return { verb, method: 'status', label: verb, args: [] };
    case 'node': {
      const operation = readNodeOperation(raw);
      return { verb, method: operation.method, label: `${verb}(${operation.operation})`, args: [operation.nodeId] };
    }
    case 'attach': {
      const [nodeId, sessionId] = readAttachArgs(raw);
      return { verb, method: 'attach', label: verb, args: [nodeId, sessionId] };
    }
    default:
      throw new Error(
        `commander_workflow：verb=${verb} 还没有接线（契约新增动词后需要在 lib/workflow-tool.js 里补分发）。`
          + '下一步：先重启 DSH 让工具与契约版本一致；仍不行就把这条报给插件维护者。',
      );
  }
}

/**
 * 校验 `verb=plan` 的 nodes 与运行级选项。
 *
 * 这里只校验「形状」（引擎会做图级校验：缺验收判据、依赖不存在、成环、写作用域重叠）。
 * 形状错误提前拦，模型拿到的是带行号的明确提示，而不是引擎的整批报错。
 *
 * @param {object} raw - 原始参数。
 * @returns {[unknown[], object]} `[nodes, options]`（options 只含实际给出的字段）。
 * @throws {Error} nodes 不是数组 / 为空 / 超过上限 / 节点形状坏 / mode、parallel、title 非法时。
 */
function readPlanArgs(raw) {
  const nodes = raw.nodes;
  if (!Array.isArray(nodes)) {
    throw new Error(
      `commander_workflow verb=plan 需要 nodes（节点表数组）：收到 ${safeJson(nodes)}。`
        + '补法：nodes: [{ id: "n-1", title: "一句话交付物", acceptance: ["可验证的判据"], scope: ["lib/"] }]。',
    );
  }
  if (nodes.length === 0) {
    throw new Error(
      'commander_workflow verb=plan 的 nodes 不能为空：至少给一个节点。'
        + '下一步：按「每个节点 = 独立验收目标 + 写作用域」拆出一批节点再提交。',
    );
  }
  if (nodes.length > LIMITS.MAX_NODES) {
    throw new Error(
      `commander_workflow verb=plan 的节点太多（${nodes.length} > ${LIMITS.MAX_NODES}）：`
        + '先合并粒度，一个节点应当能独立验收。下一步：减少节点数后重试。',
    );
  }
  nodes.forEach((node, index) => assertNodeInput(node, index));

  const options = {};
  if (raw.title !== undefined) {
    if (typeof raw.title !== 'string') {
      throw new Error(
        `commander_workflow verb=plan 的 title 必须是字符串：收到 ${safeJson(raw.title)}。`
          + '下一步：去掉 title，或改成一句话标题。',
      );
    }
    const title = raw.title.trim();
    if (title !== '') options.title = title;
  }
  if (raw.mode !== undefined) {
    if (!Object.values(RUN_MODE).includes(raw.mode)) {
      throw new Error(
        `commander_workflow verb=plan 的 mode 不合法：${safeJson(raw.mode)}。`
          + `可用模式：${Object.values(RUN_MODE).join(' / ')}。下一步：mode=manual 手动推进（最稳）、`
          + 'checkpoint 自动推进但需要人工确认时停、auto 全自动。',
      );
    }
    options.mode = raw.mode;
  }
  if (raw.parallel !== undefined) {
    if (!Number.isInteger(raw.parallel) || raw.parallel < 0 || raw.parallel > LIMITS.MAX_PARALLEL) {
      throw new Error(
        `commander_workflow verb=plan 的 parallel 必须是 0–${LIMITS.MAX_PARALLEL} 的整数`
          + `（0 表示不限）：收到 ${safeJson(raw.parallel)}。下一步：改成整数后重试，`
          + `例如 parallel: ${LIMITS.DEFAULT_PARALLEL}。`,
      );
    }
    options.parallel = raw.parallel;
  }
  return [nodes, options];
}

/**
 * 校验一个节点输入的形状（id / title）。
 *
 * @param {unknown} node - `nodes[i]`。
 * @param {number} index - 数组下标（错误消息里用，方便模型定位）。
 * @returns {void}
 * @throws {Error} 不是对象 / id 非法 / title 为空时。
 */
function assertNodeInput(node, index) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    throw new Error(
      `commander_workflow verb=plan 的 nodes[${index}] 必须是对象`
        + `（{ id, title, acceptance, scope, deps }）：收到 ${safeJson(node)}。`
        + '下一步：按该形状重写这个节点。',
    );
  }
  requireNodeIdArgument(node.id, `nodes[${index}].id`, '改用可安全作目录名的 id（例如 n-1）重写这个节点。');
  if (typeof node.title !== 'string' || node.title.trim() === '') {
    throw new Error(
      `commander_workflow verb=plan 的 nodes[${index}].title 必须是非空字符串：收到 ${safeJson(node.title)}。`
        + '下一步：用一句话说清这个节点交付什么（title 会写进执行会话的任务书）。',
    );
  }
}

/**
 * 校验 `verb=node`：reason 决定子动作，node 指定节点。
 *
 * @param {object} raw - 原始参数。
 * @returns {{operation: string, method: string, nodeId: string}} 分发结果。
 * @throws {Error} reason 缺失 / 非法，或 node 非法时。
 */
function readNodeOperation(raw) {
  const operation = raw.reason;
  if (typeof operation !== 'string' || !NODE_OPERATION_NAMES.includes(operation)) {
    throw new Error(
      `commander_workflow verb=node 需要 reason 指定子动作：${NODE_OPERATION_NAMES.join(' / ')}`
        + `（${NODE_OPERATION_NAMES.map((name) => `${name}=${NODE_OPERATIONS[name].label}`).join('，')}）。`
        + `收到 reason=${safeJson(operation)}。`
        + '下一步：同时给 node=<节点 id> 与 reason=retry（重跑失败 / 待处理节点）或 skip / cancel（取消该节点）。',
    );
  }
  const nodeId = requireNodeIdArgument(
    raw.node,
    'verb=node 的 node',
    '先 verb=status 查看当前节点 id，再用返回的 id 重试。',
  );
  return { operation, method: NODE_OPERATIONS[operation].method, nodeId };
}

/**
 * 校验 `verb=attach`：node 与 sessionId 都必填。
 *
 * @param {object} raw - 原始参数。
 * @returns {[string, string]} `[nodeId, sessionId]`（sessionId 已 trim）。
 * @throws {Error} node 非法或 sessionId 缺失 / 为空时。
 */
function readAttachArgs(raw) {
  const nodeId = requireNodeIdArgument(
    raw.node,
    'verb=attach 的 node',
    '先 verb=status 查看当前节点 id，再用返回的 id 重试。',
  );
  const sessionId = raw.sessionId;
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new Error(
      `commander_workflow verb=attach 需要 sessionId（执行会话 id，形如 session-<uuid>）：`
        + `收到 ${safeJson(sessionId)}。`
        + '下一步：从会话列表或上一轮工具结果里取会话 id 再调用；目标节点必须是待派发状态'
        + '（在跑的节点交票来源必须唯一）。',
    );
  }
  return [nodeId, sessionId.trim()];
}

/**
 * 读取可选原因（`pause` / `cancel`）。
 *
 * @param {object} raw - 原始参数。
 * @param {string} verb - 当前动词（错误消息用）。
 * @returns {unknown[]} 无原因时返回空数组（让引擎用自己的默认值）。
 * @throws {Error} reason 给了但不是字符串时。
 */
function readOptionalReason(raw, verb) {
  const reason = raw.reason;
  if (reason === undefined || reason === null) return [];
  if (typeof reason !== 'string') {
    throw new Error(
      `commander_workflow verb=${verb} 的 reason 必须是字符串（会记进运行记录）：收到 ${safeJson(reason)}。`
        + '下一步：去掉 reason 直接调用，或用字符串说明原因。',
    );
  }
  const trimmed = reason.trim();
  return trimmed === '' ? [] : [trimmed];
}

/**
 * 校验节点 id（用契约的 `isNodeId` / `requireNodeId`，不自己写正则）。
 *
 * @param {unknown} value - 待校验值。
 * @param {string} context - 出错时的定位（例如 `nodes[0].id`、`verb=node 的 node`）。
 * @param {string} hint - 错误消息里的「下一步」。
 * @returns {string} 合法节点 id。
 * @throws {Error} 非法时（消息含契约的统一规则说明与下一步）。
 */
function requireNodeIdArgument(value, context, hint) {
  if (isNodeId(value)) return value;
  try {
    requireNodeId(value);
  } catch (error) {
    const detail = messageOf(error);
    throw new Error(`commander_workflow ${context}：${detail} 下一步：${hint}`);
  }
  // isNodeId 判假而 requireNodeId 没抛 = 契约自相矛盾；仍然按非法处理，不放行。
  throw new Error(
    `commander_workflow ${context} 的节点 id 不合法：${safeJson(value)}。下一步：${hint}`,
  );
}

// ------------------------------------------------------------ 引擎调用 ---

/**
 * 取引擎（fail-closed：取不到就抛可执行错误，不静默降级成"没有运行"）。
 *
 * @param {(() => object | undefined) | undefined} getEngine - 注入的取引擎函数。
 * @returns {object} 引擎实例。
 * @throws {Error} 未注入 / 抛错 / 返回空时。
 */
function requireEngine(getEngine, agent) {
  if (typeof getEngine !== 'function') {
    throw new Error(
      'commander_workflow 暂时不可用：插件没有注入 getEngine()。'
        + '这是宿主装配问题（不是参数问题）：先确认 dsh-commander-mode 已启用，必要时重启 DSH。',
    );
  }
  let engine;
  try {
    engine = getEngine(agent);
  } catch (error) {
    throw new Error(
      `commander_workflow 取工作流引擎失败：${messageOf(error)}。`
        + '下一步：确认本会话运行在工作区里的指挥者模式下，必要时重启 DSH。',
    );
  }
  if (engine === null || typeof engine !== 'object') {
    throw new Error(
      'commander_workflow 暂时不可用：工作流引擎还没就绪（getEngine() 返回空）。'
        + '下一步：确认自己处在指挥者模式且工作区可用后重试；仍不行就重启 DSH。',
    );
  }
  return engine;
}

/**
 * 调用引擎方法并统一错误包装。
 *
 * 用 `apply(engine, args)` 而不是把方法拆出来直接调：引擎的 `start()` / `skip()` 内部会调
 * `this.advance()` / `this.cancelNode()`，丢了 `this` 就会运行期炸。
 *
 * @param {object} engine - 引擎实例。
 * @param {{verb: string, method: string, label: string, args: unknown[]}} call - 调用描述。
 * @returns {Promise<unknown>} 引擎返回值。
 * @throws {Error} 方法缺失 / 引擎抛错时（消息保留原始原因与动词）。
 */
async function callEngine(engine, call) {
  const method = engine[call.method];
  if (typeof method !== 'function') {
    throw new Error(
      `commander_workflow 暂时不可用：工作流引擎缺少 ${call.method}()。`
        + `verb=${call.label} 需要它——这是工具与引擎版本不一致，下一步：重启 DSH，让同一版本的引擎与工具一起加载。`,
    );
  }
  try {
    return await method.apply(engine, call.args);
  } catch (error) {
    throw new Error(
      `commander_workflow verb=${call.label} 失败：${messageOf(error)}`
        + '下一步：按上面的提示修正后重试；不确定当前运行状态就先 verb=status。',
    );
  }
}

/**
 * 把引擎返回值收敛成「对象」：工具输出 schema 要求对象，且 `undefined` 会让整次调用无效。
 *
 * @param {unknown} value - 引擎返回值。
 * @param {string} verb - 当前动词（包装非对象返回值时带上）。
 * @returns {object} 原对象，或 `{ verb, result }`。
 */
function toOutputValue(value, verb) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
  return { verb, result: value === undefined ? null : value };
}

// ------------------------------------------------------------ 渲染 ---

/**
 * 渲染工具结果（运行时入口）。
 *
 * **必须返回 ContentBlock 数组**；且**永远不抛错**：渲染缺陷不该把一次成功的写操作变成工具失败。
 *
 * @param {unknown} args - 模型参数（用 `args.verb` 选版式）。
 * @param {unknown} value - `execute` 的返回值（引擎结果）。
 * @returns {{type: string, text: string}[]} ContentBlock 数组。
 */
function render(args, value) {
  try {
    return [{ type: 'text', text: renderText(args, value) }];
  } catch (error) {
    // 兜底分支本身也必须安全：连读 args.verb 都可能抛（例如被注入了会抛错的 getter）。
    let verb = '';
    try {
      verb = verbOf(args, value);
    } catch {
      verb = '';
    }
    return [{
      type: 'text',
      text: `commander_workflow：${verb === '' ? '本次调用' : `verb=${verb}`} 已执行，但结果渲染失败`
        + `（${messageOf(error)}）。原始返回值：${safeJson(value)}`,
    }];
  }
}

/**
 * 按动词选版式并拼成一段文本。
 *
 * @param {unknown} args - 模型参数。
 * @param {unknown} value - 引擎结果。
 * @returns {string} 给人看的中文文本。
 */
function renderText(args, value) {
  switch (verbOf(args, value)) {
    case 'plan':
      return renderPlan(value).join('\n');
    case 'start':
      return renderAdvance(value, '已开始推进').join('\n');
    case 'advance':
      return renderAdvance(value, '已推进一轮').join('\n');
    case 'pause':
      return renderPause(args, value).join('\n');
    case 'resume':
      return renderAdvance(value, '已恢复：暂停标记已清除，并推进一轮。').join('\n');
    case 'cancel':
      return renderCancel(args, value).join('\n');
    case 'status':
      return renderStatus(value).join('\n');
    case 'node':
      return renderNode(args, value).join('\n');
    case 'attach':
      return renderAttach(args, value).join('\n');
    default:
      return [
        'commander_workflow：已执行（未识别的动词版式，下面是引擎原始结果）。',
        `原始结果：${safeJson(value)}`,
      ].join('\n');
  }
}

/**
 * 从参数或返回值里取动词（参数优先；`{verb}` 包装值兜底）。
 *
 * @param {unknown} args - 模型参数。
 * @param {unknown} value - 引擎结果。
 * @returns {string} 动词；取不到返回空串。
 */
function verbOf(args, value) {
  if (args !== null && typeof args === 'object' && typeof args.verb === 'string') return args.verb;
  if (value !== null && typeof value === 'object' && typeof value.verb === 'string') return value.verb;
  return '';
}

/**
 * `verb=plan` 的渲染。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string[]} 文本行。
 */
function renderPlan(value) {
  const run = runOf(value);
  const title = textOf(run?.title);
  const lines = [title === DASH ? '计划已保存' : `计划已保存：${title}`];
  pushIf(lines, runLine(value));
  lines.push(countsLine(value));
  const added = asIdList(value?.added);
  const updated = asIdList(value?.updated);
  if (added !== null || updated !== null) {
    lines.push(`节点变化：新增 ${listText(added)}；更新 ${listText(updated)}`);
  }
  pushIf(lines, decisionLine(value));
  lines.push(...warningLines(value));
  lines.push('下一步：verb=start 开始派发（或 verb=advance 只推进一轮）；随时用 verb=status 看每个节点的状态与阻塞原因。');
  return lines;
}

/**
 * `verb=start` / `advance` / `resume` 的渲染（三者返回同一种结构）。
 *
 * @param {unknown} value - 引擎结果。
 * @param {string} title - 首行标题。
 * @returns {string[]} 文本行。
 */
function renderAdvance(value, title) {
  const lines = [title];
  pushIf(lines, runLine(value));
  lines.push(countsLine(value));
  const dispatched = asIdList(value?.dispatched);
  pushIf(lines, dispatchedText(dispatched));
  const noDispatch = dispatched === null || dispatched.length === 0;
  if (noDispatch) pushIf(lines, decisionLine(value));
  lines.push(...dispatchErrorLines(value));
  lines.push(
    noDispatch
      ? '下一步：按上面的原因处理；有节点在跑就等它交票（回合结束不等于完成，只有 report.json 才算）；'
        + '阻塞时先对 failed / needs_attention 的节点用 verb=node + reason=retry。'
      : '下一步：等这些节点交票（只有 report.json 才算完成，回合结束不算）；再 verb=advance 推进，'
        + '或 verb=status 看进展。',
  );
  return lines;
}

/**
 * `verb=pause` 的渲染。
 *
 * @param {unknown} args - 模型参数（原因兜底）。
 * @param {unknown} value - 引擎结果。
 * @returns {string[]} 文本行。
 */
function renderPause(args, value) {
  const lines = ['已暂停：不再自动派发；已派发的节点继续跑，不会被打断。'];
  pushIf(lines, runLine(value));
  lines.push(countsLine(value));
  lines.push(`原因：${textOf(value?.reason ?? args?.reason)}`);
  lines.push(...warningLines(value));
  lines.push('下一步：verb=resume 恢复并推进一轮；verb=cancel 取消整条运行。');
  return lines;
}

/**
 * `verb=cancel` 的渲染。
 *
 * @param {unknown} args - 模型参数（原因兜底）。
 * @param {unknown} value - 引擎结果。
 * @returns {string[]} 文本行。
 */
function renderCancel(args, value) {
  const lines = ['已取消整条运行：未结束的节点全部标记为已取消，运行已归档。'];
  pushIf(lines, runLine(value));
  lines.push(countsLine(value));
  lines.push(`原因：${textOf(value?.reason ?? args?.reason)}`);
  lines.push(...warningLines(value));
  lines.push(
    '下一步：要在同一运行里继续，用 verb=plan 追加节点并把已开始的旧节点一起列进 nodes'
      + `（引擎不允许静默丢弃它们）；要一条全新运行，先清掉工作区的 ${RUN_FILE_PATH}`
      + '（当前工具面没有重置动词）。这条运行已归档，可在 verb=status 的 archived 里查看。',
  );
  return lines;
}

/**
 * `verb=status` 的渲染（空闲 / 运行中 / 阻塞 / 结束都走这里）。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string[]} 文本行。
 */
function renderStatus(value) {
  const status = runStatusOf(value);
  if (runOf(value) === null) {
    const lines = ['还没有工作流运行。'];
    pushIf(lines, decisionLine(value));
    lines.push(...warningLines(value));
    lines.push('下一步：verb=plan 提交节点表（nodes 每项至少 { id, title, acceptance }）。');
    return lines;
  }
  const lines = [];
  pushIf(lines, runLine(value));
  lines.push(countsLine(value));
  pushIf(lines, decisionLine(value));
  pushIf(lines, attentionLine(value));
  lines.push(...warningLines(value));
  lines.push(...archivedLines(value));
  lines.push(hintForStatus(status));
  return lines;
}

/**
 * `verb=node` 的渲染（重试 / 跳过 / 取消单个节点）。
 *
 * @param {unknown} args - 模型参数（读 `reason` 选标题、读 `node` 做兜底）。
 * @param {unknown} value - 引擎结果。
 * @returns {string[]} 文本行。
 */
function renderNode(args, value) {
  const operation = args !== null && typeof args === 'object' ? args.reason : undefined;
  const known = typeof operation === 'string' && NODE_OPERATIONS[operation] !== undefined
    ? NODE_OPERATIONS[operation]
    : undefined;
  const label = known === undefined ? '处理' : known.label;
  const node = nodeOf(value);
  const nodeId = textOf(node?.id ?? (args !== null && typeof args === 'object' ? args.node : undefined));
  const state = stateLabel(node?.state);
  const attempts = countField(node, ['attempts']);
  const suffix = attempts === null ? '' : `，已尝试 ${attempts} 次`;
  const lines = [`已${label}节点：${nodeId}（状态：${state}${suffix}）`];
  pushIf(lines, runLine(value));
  lines.push(countsLine(value));
  lines.push(...warningLines(value));
  lines.push(
    known !== undefined && operation === 'retry'
      ? '下一步：verb=start 或 verb=advance 重新派发（节点已回到待派发）。'
      : '下一步：verb=status 确认后续节点是否已可派发（取消会让依赖它的节点进入阻塞）。',
  );
  return lines;
}

/**
 * `verb=attach` 的渲染。
 *
 * @param {unknown} args - 模型参数（节点 / 会话 id 兜底）。
 * @param {unknown} value - 引擎结果。
 * @returns {string[]} 文本行。
 */
function renderAttach(args, value) {
  const node = nodeOf(value);
  const nodeId = textOf(node?.id ?? (args !== null && typeof args === 'object' ? args.node : undefined));
  const sessionId = textOf(node?.sessionId ?? (args !== null && typeof args === 'object' ? args.sessionId : undefined));
  const lines = [`已绑定：节点 ${nodeId} → 执行会话 ${sessionId}（状态：${stateLabel(node?.state)}）`];
  pushIf(lines, runLine(value));
  lines.push(countsLine(value));
  lines.push(...warningLines(value));
  lines.push('下一步：该会话的回合结束后，只有节点目录下的 report.json 才算完成（回合结束不算）；verb=status 看进展。');
  return lines;
}

// ------------------------------------------------------------ 渲染小工具 ---

/**
 * 取运行视图（兼容 `{ run }` 与 `{ result: { run } }`）。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {object | null} 运行视图或 null。
 */
function runOf(value) {
  if (value === null || typeof value !== 'object') return null;
  if (isPlainObject(value.run)) return value.run;
  if (isPlainObject(value.result) && isPlainObject(value.result.run)) return value.result.run;
  return null;
}

/**
 * 取运行统计（`runSummary` 的产物）。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {object | null} 统计或 null。
 */
function summaryOf(value) {
  if (value === null || typeof value !== 'object') return null;
  if (isPlainObject(value.summary)) return value.summary;
  if (isPlainObject(value.result) && isPlainObject(value.result.summary)) return value.result.summary;
  return null;
}

/**
 * 取节点视图。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {object | null} 节点视图或 null。
 */
function nodeOf(value) {
  if (value === null || typeof value !== 'object') return null;
  if (isPlainObject(value.node)) return value.node;
  if (isPlainObject(value.result) && isPlainObject(value.result.node)) return value.result.node;
  return null;
}

/**
 * 取运行状态字符串（`RUN_STATUS` 之一）。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string | null} 状态或 null。
 */
function runStatusOf(value) {
  if (value === null || typeof value !== 'object') return null;
  if (typeof value.status === 'string') return value.status;
  if (isPlainObject(value.result) && typeof value.result.status === 'string') return value.result.status;
  return null;
}

/**
 * 渲染运行行：`运行：运行中（r-1 · 标题 · 模式 检查点（checkpoint））`。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string | null} 文本行；运行与状态都取不到时返回 null（整行省略）。
 */
function runLine(value) {
  const run = runOf(value);
  const status = runStatusOf(value);
  if (run === null && status === null) return null;
  const flags = [];
  if (run?.paused === true) flags.push('已暂停');
  if (run?.cancelled === true) flags.push('已取消');
  const parts = [textOf(run?.runId), textOf(run?.title), `模式 ${modeLabel(run?.mode)}`];
  if (flags.length > 0) parts.push(flags.join('、'));
  return `运行：${statusLabel(status)}（${parts.join(' · ')}）`;
}

/**
 * 渲染节点统计行：`共 5 个节点：完成 2 / 运行中 1 / 待派发 2`，异常状态按需追加。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string} 统计行（缺字段用 `—`）。
 */
function countsLine(value) {
  const summary = summaryOf(value);
  const parts = [
    `完成 ${countText(countField(summary, ['done']))}`,
    `运行中 ${countText(countField(summary, ['running']))}`,
    `待派发 ${countText(countField(summary, ['todo']))}`,
  ];
  const extras = [
    { keys: ['failed'], label: '失败' },
    { keys: ['needsAttention', 'needs_attention'], label: '待处理' },
    { keys: ['interrupted'], label: '已中断' },
    { keys: ['cancelled'], label: '已取消' },
  ];
  for (const extra of extras) {
    const count = countField(summary, extra.keys);
    if (count !== null && count > 0) parts.push(`${extra.label} ${count}`);
  }
  return `共 ${countText(countField(summary, ['total']))} 个节点：${parts.join(' / ')}`;
}

/**
 * 渲染「本轮派发」行。
 *
 * @param {string[] | null} dispatched - 已派发节点 id 列表。
 * @returns {string | null} 文本行；字段缺失时返回 null。
 */
function dispatchedText(dispatched) {
  if (dispatched === null) return null;
  if (dispatched.length === 0) return '本轮派发：无';
  return `本轮派发：${dispatched.join(', ')}（${dispatched.length} 个）`;
}

/**
 * 渲染编排决策行（可派发 / 等待 / 阻塞 / 已结束 / 已暂停）。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string | null} 文本行；没有决策信息时返回 null。
 */
function decisionLine(value) {
  const decision = decisionOf(value);
  if (decision === null) return null;
  const fallbackLabel = decision.action === '' ? '下一步' : `下一步（${decision.action}）`;
  const label = typeof DECISION_LABELS[decision.action] === 'string'
    ? DECISION_LABELS[decision.action]
    : fallbackLabel;
  const reason = decision.reason.trim() === '' ? DASH : decision.reason.trim();
  const ids = asIdList(decision.nodeIds) ?? [];
  if (ids.length > 0) return `${label}：${ids.join(', ')}（${reason}）`;
  return `${label}：${reason}`;
}

/**
 * 取决策（兼容 `plan` / `status` 的对象形态与 `advance` 的字符串形态）。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {{action: string, nodeIds: unknown[], reason: string} | null} 归一后的决策。
 */
function decisionOf(value) {
  if (value === null || typeof value !== 'object') return null;
  if (isPlainObject(value.action)) {
    return {
      action: typeof value.action.action === 'string' ? value.action.action : '',
      nodeIds: Array.isArray(value.action.nodeIds) ? value.action.nodeIds : [],
      reason: typeof value.action.reason === 'string' ? value.action.reason : '',
    };
  }
  if (typeof value.action === 'string') {
    return {
      action: value.action,
      nodeIds: [],
      reason: typeof value.reason === 'string' ? value.reason : '',
    };
  }
  return null;
}

/**
 * 渲染「需要处理」行（failed / needs_attention / interrupted 节点）。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string | null} 文本行；没有这类节点时返回 null。
 */
function attentionLine(value) {
  const run = runOf(value);
  const nodes = Array.isArray(run?.nodes) ? run.nodes : null;
  if (nodes === null) return null;
  const rows = nodes.filter((node) => ATTENTION_STATES.includes(node?.state));
  if (rows.length === 0) return null;
  const parts = rows.map((node) => `${textOf(node.id)}（${stateLabel(node.state)}）`);
  return `需要处理：${parts.join('，')}——用 verb=node + reason=retry 重跑，或 reason=cancel 放弃。`;
}

/**
 * 渲染警告行。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string[]} 每个警告一行（非数组时为 [])。
 */
function warningLines(value) {
  return stringList(value?.warnings).map((warning) => `警告：${warning}`);
}

/**
 * 渲染派发错误行。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string[]} 每条错误一行（非数组时为 []）。
 */
function dispatchErrorLines(value) {
  return stringList(value?.errors).map((error) => `派发错误：${error}`);
}

/**
 * 渲染历史运行列表（`status` 的 `archived`）。
 *
 * @param {unknown} value - 引擎结果。
 * @returns {string[]} 文本行（没有历史时为空数组）。
 */
function archivedLines(value) {
  const archived = Array.isArray(value?.archived) ? value.archived : null;
  if (archived === null || archived.length === 0) return [];
  const lines = [`历史运行（${archived.length} 份，最近的在前）：`];
  for (const row of archived) {
    if (!isPlainObject(row)) {
      lines.push(`- ${DASH}`);
      continue;
    }
    lines.push(
      `- ${textOf(row.runId)}：${textOf(row.title)}（${textOf(row.status)}，更新时间 ${textOf(row.updatedAt)}）`,
    );
  }
  return lines;
}

/**
 * 按运行状态给「下一步」。
 *
 * @param {string | null} status - 运行状态。
 * @returns {string} 提示。
 */
function hintForStatus(status) {
  if (status === RUN_STATUS.PAUSED) return '下一步：verb=resume 恢复并推进一轮；verb=cancel 取消整条运行。';
  if (status === RUN_STATUS.DONE) {
    return '下一步：这条运行已全部结束。要在同一运行里继续，用 verb=plan 并把已完成的旧节点一起列进 nodes'
      + `（引擎不允许静默丢弃已开始的节点）；要一条全新运行，先清掉工作区的 ${RUN_FILE_PATH}`
      + '（当前工具面没有重置动词）。';
  }
  if (status === RUN_STATUS.CANCELLED) {
    return '下一步：这条运行已取消。要在同一运行里继续，用 verb=plan 并把已开始的旧节点一起列进 nodes'
      + `（引擎不允许静默丢弃它们）；要一条全新运行，先清掉工作区的 ${RUN_FILE_PATH}`
      + '（当前工具面没有重置动词）。';
  }
  if (status === RUN_STATUS.BLOCKED) {
    return '下一步：按上面的阻塞原因处理——verb=node + reason=retry 重跑失败 / 待处理节点，'
      + '或 reason=cancel 放弃；仍无解就把原因上报用户。';
  }
  if (status === RUN_STATUS.RUNNING) {
    return '下一步：verb=advance 推进一轮；manual 模式只在你调用时推进，'
      + 'checkpoint / auto 模式收到交票后会自动推进。';
  }
  return '下一步：verb=plan 提交节点表。';
}

// ------------------------------------------------------------ 值与标签 ---

/** 需要提示模型处理的节点状态（渲染「需要处理」行用）。 */
const ATTENTION_STATES = Object.freeze([
  NODE_STATE.NEEDS_ATTENTION,
  NODE_STATE.FAILED,
  NODE_STATE.INTERRUPTED,
]);

/** 节点状态 → 中文标签。 */
const NODE_STATE_LABELS = Object.freeze({
  [NODE_STATE.TODO]: '待派发',
  [NODE_STATE.RUNNING]: '运行中',
  [NODE_STATE.NEEDS_ATTENTION]: '待处理',
  [NODE_STATE.FAILED]: '失败',
  [NODE_STATE.INTERRUPTED]: '已中断',
  [NODE_STATE.DONE]: '完成',
  [NODE_STATE.CANCELLED]: '已取消',
});

/** 运行状态 → 中文标签。 */
const RUN_STATUS_LABELS = Object.freeze({
  [RUN_STATUS.IDLE]: '空闲（还没有运行）',
  [RUN_STATUS.RUNNING]: '运行中',
  [RUN_STATUS.PAUSED]: '已暂停',
  [RUN_STATUS.DONE]: '已完成',
  [RUN_STATUS.CANCELLED]: '已取消',
  [RUN_STATUS.BLOCKED]: '阻塞',
});

/** 运行模式 → 中文标签（带上原始值，模型要按它选 mode）。 */
const RUN_MODE_LABELS = Object.freeze({
  [RUN_MODE.MANUAL]: '手动（manual）',
  [RUN_MODE.CHECKPOINT]: '检查点（checkpoint）',
  [RUN_MODE.AUTO]: '自动（auto）',
});

/** 编排决策 → 中文标签（键来自契约的 `PLAN_ACTION`）。 */
const DECISION_LABELS = Object.freeze({
  [PLAN_ACTION.DISPATCH]: '可派发',
  [PLAN_ACTION.WAIT]: '等待',
  [PLAN_ACTION.BLOCKED]: '阻塞',
  [PLAN_ACTION.FINISH]: '已结束',
  [PLAN_ACTION.PAUSED]: '已暂停',
});

/**
 * 判断是否是普通对象（数组与 null 不算）。
 *
 * @param {unknown} value - 待判定值。
 * @returns {boolean} 是否普通对象。
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 安全取文本：字符串 trim 后非空才算，数字转字符串，其余用 `—` 兜底。
 *
 * @param {unknown} value - 原始值。
 * @returns {string} 可渲染文本。
 */
function textOf(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? DASH : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  if (typeof value === 'boolean') return value ? '是' : '否';
  return DASH;
}

/**
 * 取计数字段（兼容 camelCase / snake_case 两种键名）。
 *
 * @param {unknown} source - 统计或节点对象。
 * @param {string[]} keys - 候选键名。
 * @returns {number | null} 计数，取不到返回 null。
 */
function countField(source, keys) {
  if (!isPlainObject(source)) return null;
  for (const key of keys) {
    const raw = source[key];
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  }
  return null;
}

/**
 * 计数渲染（缺失用 `—`）。
 *
 * @param {number | null} count - 计数。
 * @returns {string} 文本。
 */
function countText(count) {
  return count === null ? DASH : String(count);
}

/**
 * 归一 id 列表（支持字符串数组与 `{ id }` 对象数组）。
 *
 * @param {unknown} value - 原始值。
 * @returns {string[] | null} 归一后的列表；不是数组时返回 null（表示「字段缺失」）。
 */
function asIdList(value) {
  if (!Array.isArray(value)) return null;
  return value.map((item) => {
    if (typeof item === 'string') return item.trim() === '' ? DASH : item.trim();
    if (isPlainObject(item) && typeof item.id === 'string' && item.id.trim() !== '') return item.id.trim();
    return DASH;
  });
}

/**
 * 渲染 id 列表（缺失 → `—`，空数组 → `无`）。
 *
 * @param {string[] | null} ids - 列表。
 * @returns {string} 文本。
 */
function listText(ids) {
  if (ids === null) return DASH;
  if (ids.length === 0) return '无';
  return ids.join(', ');
}

/**
 * 归一字符串列表（丢空、丢非字符串）。
 *
 * @param {unknown} value - 原始值。
 * @returns {string[]} 归一后的列表。
 */
function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === 'string' && item.trim() !== '')
    .map((item) => item.trim());
}

/**
 * 节点状态标签。
 *
 * @param {unknown} state - 状态值。
 * @returns {string} 中文标签（未知用 `—`）。
 */
function stateLabel(state) {
  return typeof state === 'string' && typeof NODE_STATE_LABELS[state] === 'string'
    ? NODE_STATE_LABELS[state]
    : DASH;
}

/**
 * 运行状态标签。
 *
 * @param {unknown} status - 状态值。
 * @returns {string} 中文标签（未知用 `—`）。
 */
function statusLabel(status) {
  return typeof status === 'string' && typeof RUN_STATUS_LABELS[status] === 'string'
    ? RUN_STATUS_LABELS[status]
    : DASH;
}

/**
 * 运行模式标签。
 *
 * @param {unknown} mode - 模式值。
 * @returns {string} 中文标签（未知用 `—`）。
 */
function modeLabel(mode) {
  return typeof mode === 'string' && typeof RUN_MODE_LABELS[mode] === 'string'
    ? RUN_MODE_LABELS[mode]
    : DASH;
}

/**
 * 把文本行推入结果（null 跳过）。
 *
 * @param {string[]} lines - 结果行。
 * @param {string | null} line - 待推入的行。
 * @returns {void}
 */
function pushIf(lines, line) {
  if (line !== null) lines.push(line);
}

/**
 * 安全 JSON（用于错误消息兜底；环 / BigInt 都不抛）。
 *
 * @param {unknown} value - 原始值。
 * @returns {string} JSON 文本或 `—`。
 */
function safeJson(value) {
  try {
    const text = JSON.stringify(value);
    return typeof text === 'string' ? text : DASH;
  } catch {
    return DASH;
  }
}

/**
 * 取错误消息（非 Error 也给出可读文本）。
 *
 * @param {unknown} error - 错误值。
 * @returns {string} 消息文本。
 */
function messageOf(error) {
  if (error instanceof Error && error.message.trim() !== '') return error.message.trim();
  if (typeof error === 'string' && error.trim() !== '') return error.trim();
  return '未知错误';
}
