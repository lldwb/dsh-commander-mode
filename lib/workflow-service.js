/**
 * 工作流编排的**接线层**：把 `workflow-engine.js` 接到真实运行时（工作区 / 会话 / 事件）。
 *
 * ## 它解决的问题
 *
 * 引擎本身是纯逻辑（给定 store + dispatcher 就能跑）。真实运行时多了四件事：
 *
 * 1. **按工作区隔离**：同一个 profile 里可能有多个工作区，各自一份 `.commander/run.json`，
 *    所以引擎要按工作区注册，不能用全局单例；
 * 2. **派发 = 建一个独立会话**（`sessionController.create` + `prompt`），而不是在当前会话
 *    的 agent 树里 spawn 子代理 —— 这是"通过工作区而不是单一会话"的落点；
 * 3. **relay**：执行会话的 `turn/end` / `session/disposed` 要转给对应引擎，才能自动推进；
 * 4. **对账**：宿主重启后，`running` 但会话已不在的节点要标 `interrupted`。
 *
 * ## 为什么 sessionId → 节点 的映射由本层维护
 *
 * 派发是唯一知道"这个会话是哪个工作区、哪个节点的"的地方。让引擎反查会需要它读遍所有
 * 工作区，代价与耦合都不划算。所以本层维护一个 `sessionId → { workspace, nodeId }` 的
 * 反向索引，引擎只按 sessionId 收事件。
 *
 * ## 依赖全部注入（为了可测）
 *
 * `store` / `createDispatcher` / `sessionsAreLive` / `clock` / `logger` 都可替换：
 * 单测用内存替身就能钉住"按工作区隔离""重复派发不串台""事件只送给对应引擎"这些判定。
 *
 * @module dsh-commander-mode/lib/workflow-service
 */

import { createWorkflowEngine } from './workflow-engine.js';
import { NODE_STATE } from './workflow-contract.js';

/**
 * 创建编排服务。
 *
 * @param {object} options - 依赖注入。
 * @param {object} options.store - 存储层（`lib/workflow-store.js`）。
 * @param {(input: object) => Promise<{sessionId: string}>} options.startSession -
 *   建一个执行会话并派活：`{ workspace, runId, nodeId, brief }` → `{ sessionId }`。
 * @param {(sessionId: string) => boolean | Promise<boolean>} [options.isSessionLive] -
 *   会话是否还活着（对账用）。缺省时按"活着"处理（不误杀）。
 * @param {() => number} [options.clock] - 时间源。
 * @param {object} [options.logger] - 日志（`warn` / `info`）。
 * @param {(fn: () => void) => void} [options.defer] - 宏任务推迟（relay 用）。
 * @returns {object} 服务实例。
 */
export function createWorkflowService({
  store,
  startSession,
  isSessionLive,
  clock = () => Date.now(),
  logger = {},
  defer,
}) {
  const warn = typeof logger.warn === 'function' ? logger.warn.bind(logger) : () => {};
  /** workspace（规范化路径）→ 引擎。 */
  const engines = new Map();
  /** sessionId → `{ workspace, nodeId }`。 */
  const sessionIndex = new Map();
  let disposed = false;

  /**
   * 规范化工作区路径（大小写 / 尾斜杠差异会让同一个目录变成两个引擎）。
   *
   * @param {unknown} workspace - 原始路径。
   * @returns {string} 规范化路径；空字符串表示无效。
   */
  function normalize(workspace) {
    if (typeof workspace !== 'string') return '';
    const trimmed = workspace.trim();
    if (trimmed === '') return '';
    // Windows 路径大小写不敏感；统一小写做键，但保留原值给引擎（写盘要用真实大小写）。
    return process.platform === 'win32' ? trimmed.replace(/[\\/]+$/u, '').toLowerCase() : trimmed.replace(/\/+$/u, '');
  }

  /**
   * 派发通道：把引擎的"派发一个节点"翻译成"建会话 + 发任务书"。
   *
   * 注意**顺序**：先建会话、再发提示（引擎已经先把任务书写进磁盘了）。
   * 会话建好就登记进索引，这样它立刻的 `turn/end` 也能被认出来。
   *
   * @param {object} input - 引擎给的派发请求。
   * @returns {Promise<{sessionId: string}>} 派发结果。
   */
  async function dispatch(input) {
    const started = await startSession({
      workspace: input.workspace,
      runId: input.run?.runId ?? null,
      nodeId: input.node?.id ?? null,
      brief: input.brief ?? '',
    });
    const sessionId = typeof started?.sessionId === 'string' ? started.sessionId : '';
    if (sessionId === '') {
      throw new Error('派发失败：startSession 没有返回 sessionId。');
    }
    sessionIndex.set(sessionId, {
      // 两个路径都要留：`key` 用来找引擎（大小写/尾斜杠无关），
      // `workspace` 是**磁盘上的真实拼写**，store 读写必须用它（Windows 上小写路径
      // 不是同一个键，写成小写会读不到 run.json —— 这条被单测抓过）。
      key: normalize(input.workspace),
      workspace: typeof input.workspace === 'string' ? input.workspace : '',
      nodeId: typeof input.node?.id === 'string' ? input.node.id : '',
    });
    return { sessionId };
  }

  /**
   * 取（或创建）某个工作区的引擎。
   *
   * @param {unknown} workspace - 工作区绝对路径。
   * @returns {object} 引擎实例。
   * @throws {Error} 工作区路径为空时（说明该 agent 还没绑定目录）。
   */
  function engineForWorkspace(workspace) {
    const key = normalize(workspace);
    if (key === '') {
      throw new Error(
        '这个 agent 还没有工作目录，无法使用工作流编排：'
          + '先在会话里确认工作区（或让用户选一个目录）再调用 commander_workflow。',
      );
    }
    const existing = engines.get(key);
    if (existing !== undefined) return existing;
    const engine = createWorkflowEngine({
      workspace,
      store,
      dispatcher: {
        start: dispatch,
        isAlive: (sessionId) => (typeof isSessionLive === 'function' ? isSessionLive(sessionId) : true),
      },
      clock,
      logger,
      ...(defer === undefined ? {} : { defer }),
    });
    engines.set(key, engine);
    return engine;
  }

  /**
   * 按 agent 取引擎（从会话头的 cwd 解析工作区）。
   *
   * @param {unknown} agent - 活着的 agent。
   * @returns {object} 引擎实例。
   * @throws {Error} 读不到工作区时。
   */
  function engineForAgent(agent) {
    return engineForWorkspace(workspaceOfAgent(agent));
  }

  /**
   * 某个会话是不是"正在跑的节点会话"（交票工具的可见性判据）。
   *
   * @param {unknown} sessionId - 会话 id。
   * @returns {boolean} 是否节点会话。
   */
  function isNodeSession(sessionId) {
    return typeof sessionId === 'string' && sessionIndex.has(sessionId);
  }

  /**
   * 某个节点会话对应的 `{ engine, workspace, nodeId }`。
   *
   * @param {unknown} sessionId - 会话 id。
   * @returns {{engine: object, workspace: string, nodeId: string} | null} 对应关系。
   */
  function bindingOf(sessionId) {
    const entry = typeof sessionId === 'string' ? sessionIndex.get(sessionId) : undefined;
    if (entry === undefined) return null;
    const engine = engines.get(entry.key);
    if (engine === undefined) return null;
    // `workspace` 是磁盘上的真实拼写（store 用），`key` 是索引键（引擎用）。
    return { engine, workspace: entry.workspace, key: entry.key, nodeId: entry.nodeId };
  }

  /**
   * 把一个会话事件转给对应引擎（relay 入口）。
   *
   * 只会处理**本服务派发过的**会话；别人的会话一律忽略（不越界、不误判）。
   *
   * @param {unknown} sessionId - 事件所属会话。
   * @param {{type?: string}} event - 会话事件。
   * @returns {Promise<object|null>} 引擎处理结果；与本服务无关时为 null。
   */
  async function handleSessionEvent(sessionId, event) {
    if (disposed) return null;
    const binding = bindingOf(sessionId);
    if (binding === null) return null;
    const type = typeof event?.type === 'string' ? event.type : '';
    // 会话结束时把它从索引里摘掉：之后它的迟到事件不再推动任何状态。
    if (type === 'session/disposed') sessionIndex.delete(sessionId);
    try {
      return await binding.engine.onSessionEvent(sessionId, event);
    } catch (error) {
      warn('commander-workflow: 处理会话事件失败（%s）：%s', sessionId, String(error?.message ?? error));
      return null;
    }
  }

  /**
   * 对账全部工作区（宿主启动 / 重启后调用）。
   *
   * @returns {Promise<{workspace: string, interrupted: string[], settled: string[]}[]>} 各工作区对账结果。
   */
  async function reconcileAll() {
    const out = [];
    for (const [key, engine] of engines) {
      try {
        const result = await engine.reconcile();
        out.push({ workspace: key, ...result });
      } catch (error) {
        warn('commander-workflow: 对账 %s 失败：%s', key, String(error?.message ?? error));
      }
    }
    return out;
  }

  /**
   * 扫描一个工作区（登记引擎并触发对账）。
   *
   * 为什么要"扫描"而不是"等第一次调用"：宿主重启后没有任何人调用工具，但磁盘上还有
   * `running` 节点；不扫描就会永远停在"在跑"的假象上。
   *
   * @param {string} workspace - 工作区绝对路径。
   * @returns {Promise<object>} 该工作区的对账结果。
   */
  async function attachWorkspace(workspace) {
    const engine = engineForWorkspace(workspace);
    try {
      return { workspace, ...(await engine.reconcile()) };
    } catch (error) {
      warn('commander-workflow: 登记工作区 %s 失败：%s', workspace, String(error?.message ?? error));
      return { workspace, interrupted: [], settled: [] };
    }
  }

  /**
   * 释放服务：停掉全部引擎（不主动中断已派发的会话）。
   *
   * @returns {void}
   */
  function dispose() {
    disposed = true;
    for (const engine of engines.values()) {
      try {
        engine.dispose();
      } catch {
        // 引擎释放失败不影响进程退出。
      }
    }
    engines.clear();
    sessionIndex.clear();
  }

  return {
    /** 存储层（交票工具等需要直接读写的调用方用；就是注入的那一个）。 */
    store,
    engineForAgent,
    engineForWorkspace,
    isNodeSession,
    bindingOf,
    handleSessionEvent,
    reconcileAll,
    attachWorkspace,
    dispose,
    /** 已登记的工作区（诊断用）。 */
    workspaces: () => [...engines.keys()],
    /** 当前活跃节点会话（诊断用）。 */
    nodeSessions: () => [...sessionIndex.keys()],
  };
}

/**
 * 从 agent 读工作区绝对路径。
 *
 * 与 `lib/supervisor.js` 的 `cwdOf` 同源：会话头的 `cwd` 是运行时事实；
 * 读不到就返回空串（调用方给出可执行错误，而不是猜一个目录）。
 *
 * @param {unknown} agent - 活着的 agent。
 * @returns {string} 工作区绝对路径；读不到时 `''`。
 */
export function workspaceOfAgent(agent) {
  try {
    const header = agent?.session?.header;
    if (header !== null && typeof header === 'object') {
      if (typeof header.cwd === 'string' && header.cwd !== '') return header.cwd;
      if (typeof header.workingDirectory === 'string' && header.workingDirectory !== '') return header.workingDirectory;
    }
    if (typeof agent?.session?.cwd === 'string' && agent.session.cwd !== '') return agent.session.cwd;
    return '';
  } catch {
    return '';
  }
}

/**
 * 用 `sessionController` 实现"建会话 + 派任务书"。
 *
 * 这是 P0 验证过的那三条（`create` / `prompt` / 观察 `turn/end`）的生产版本；
 * 单测里用替身注入，不需要真会话。
 *
 * @param {object} options - 依赖。
 * @param {object} options.sessionController - `ctx.sessionController`（Host 服务）。
 * @param {(session: object) => string} [options.presetFor] - 执行会话用哪个 preset；缺省用默认。
 * @param {(info: object) => void} [options.onDispatched] - 派发成功回调（诊断 / 看板）。
 * @returns {(input: object) => Promise<{sessionId: string}>} `startSession` 实现。
 */
export function createSessionDispatcher({ sessionController, presetFor, onDispatched, logger = {} }) {
  const warn = typeof logger.warn === 'function' ? logger.warn.bind(logger) : () => {};
  let counter = 0;
  return async function startSession({ workspace, runId, nodeId, brief }) {
    // 执行会话用哪个 preset：缺省（不传）＝部署默认 preset。显式给时才传，
    // 因为 `agentPreset` 传错会让 create 直接抛错（preset 不存在），比"用默认"更脆。
    let agentPreset;
    if (typeof presetFor === 'function') {
      try {
        const resolved = presetFor({ workspace, runId, nodeId });
        if (typeof resolved === 'string' && resolved !== '') agentPreset = resolved;
      } catch (error) {
        warn('commander-workflow: 解析执行 preset 失败（改用默认 preset）：%s', String(error?.message ?? error));
      }
    }
    const created = await sessionController.create({
      cwd: workspace,
      ...(agentPreset === undefined ? {} : { agentPreset }),
    });
    const sessionId = created?.sessionId;
    if (typeof sessionId !== 'string' || sessionId === '') {
      throw new Error('sessionController.create 没有返回 sessionId。');
    }
    // requestId 只用于幂等去重：同一次派发重试时复用同一个 id 更安全，但这里每次派发都是
    // 新会话，所以用递增计数 + 时间戳保证唯一即可。
    counter += 1;
    const requestId = `wf-${runId ?? 'run'}-${nodeId ?? 'node'}-${Date.now()}-${counter}`;
    const abort = new AbortController();
    try {
      const accepted = await sessionController.prompt({
        requestId,
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: brief }],
      }, abort.signal);
      if (accepted?.accepted !== true) {
        throw new Error('执行会话没有接受任务书（prompt not accepted）。');
      }
    } catch (error) {
      // 派发失败要把刚建的会话收掉，否则会留下一个空会话在侧边栏里。
      try {
        sessionController.cancel?.({ sessionId });
      } catch {
        // 取消失败不影响主错误。
      }
      throw error;
    }
    if (typeof onDispatched === 'function') {
      try {
        onDispatched({ sessionId, workspace, runId, nodeId });
      } catch (error) {
        warn('commander-workflow: onDispatched 回调抛错（已忽略）：%s', String(error?.message ?? error));
      }
    }
    return { sessionId };
  };
}

/**
 * 从执行会话自己的角度判断它是不是某个节点的会话（交票工具用）。
 *
 * 与 `isNodeSession` 的区别：这个只读会话头（不依赖本进程的派发索引），所以在
 * "宿主重启 + 会话被恢复"的场景下也能认出来。
 *
 * @param {unknown} agent - 活着的 agent。
 * @returns {string} 会话 id；读不到时 `''`。
 */
export function sessionIdOfAgent(agent) {
  try {
    const id = agent?.session?.id;
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}

/**
 * 节点的交票是否"看起来属于这个会话"（执行者只能给**自己的**节点交票）。
 *
 * @param {object} node - 运行里的节点。
 * @param {string} sessionId - 调用方会话 id。
 * @returns {boolean} 是否允许。
 */
export function nodeBelongsToSession(node, sessionId) {
  if (node === null || node === undefined) return false;
  if (typeof sessionId !== 'string' || sessionId === '') return false;
  if (node.sessionId !== sessionId) return false;
  return node.state === NODE_STATE.RUNNING || node.state === NODE_STATE.NEEDS_ATTENTION;
}
