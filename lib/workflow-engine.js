/**
 * 工作流**调度器 / relay**（阶段 1）：把 `workflow-graph.js` 的纯函数结论落盘并驱动执行会话。
 *
 * ## 它做的三件事
 *
 * 1. **派发**：按 `nextAction` 的结论，给可跑节点写任务书（`nodes/<id>/brief.md`）→ 调
 *    `dispatcher.start()` 开会话 → 记 sessionId、`todo → running`；
 * 2. **等待**：订阅执行会话的 `turn/end` / `session/disposed`（在 `agent.js` 里接），
 *    收到后**只看磁盘交票**——有合法 `report.json` 才算结束，没有就 `needs_attention`；
 * 3. **推进**：按 `run.mode` 决定收到事件后要不要自动再派一轮（`auto` / `checkpoint` 自动，
 *    `manual` 只在显式 `advance` 时推进）。
 *
 * ## 为什么派发与等待要分成两个入口
 *
 * `dispatch` 是**会创建会话**的动作（有副作用、会失败），`onSessionEvent` 是**只能观察**的动作。
 * 混在一起写会让"事件回调里创建会话"这种重入变成常态（本仓库已有一次真实事故：
 * 在 `session/event` 的 append 发布窗口里写会话被重入保护拒绝）。所以：
 *
 * - 事件回调只做**内存判断 + 落盘**，不做派发；
 * - 需要推进时，把派发推迟到宏任务（`defer`，默认 `setTimeout(0)`），并保证串行。
 *
 * ## 串行化
 *
 * 同一个工作区的所有写操作走一条 promise 链（`serialize`）：两个节点同一毫秒交票、
 * 或人点"重试"与 relay 同时推进时，不会出现读-改-写互相覆盖。跨进程的互斥交给
 * `store.withLock()`（存在时用），进程内不重复加锁。
 *
 * ## 注入什么（为了可测）
 *
 * `store` / `dispatcher` / `clock` / `defer` 全部注入：单测用内存替身，不碰文件系统、
 * 不起会话，也能钉住"依赖没完成不派发""并发上限只派 2 个""没交票不标完成"。
 *
 * @module dsh-commander-mode/lib/workflow-engine
 */

import {
  LIMITS,
  NODE_STATE,
  PLAN_ACTION,
  REPORT_FILE,
  RUN_MODE,
  RUN_STATUS,
  isTerminalNode,
  WORKFLOW_DIR,
  createRun,
  mintRunId,
  nodeView,
  runView,
} from './workflow-contract.js';
import {
  applyAttention,
  applyCancel,
  applyDispatch,
  applyInterrupted,
  applyReport,
  applyRetry,
  autoAdvances,
  findNode,
  mergePlan,
  nextAction,
  replaceNode,
  requireNode,
  runSummary,
  statusOf,
  validateNodes,
} from './workflow-graph.js';

/** 派发失败时最多连带报告几条错误（其余折叠，避免一次错误刷满上下文）。 */
const MAX_DISPATCH_ERRORS = 5;

/**
 * 生成交给执行会话的**任务书**（冻结正文，写进 `nodes/<id>/brief.md`）。
 *
 * 任务书是执行会话唯一的上下文来源（它看不到指挥者的对话），所以必须自带：
 * 目标、验收判据、写作用域、依赖产物、以及**交票格式**。
 *
 * @param {object} run - 运行记录。
 * @param {object} node - 节点。
 * @returns {string} Markdown 任务书。
 */
export function renderBrief(run, node) {
  const lines = [];
  lines.push(`# 工作流节点任务书：${node.title}`);
  lines.push('');
  lines.push(`- 运行：\`${run.runId}\`（${run.title}）`);
  lines.push(`- 节点：\`${node.id}\``);
  lines.push(`- 工作区：\`${run.workspace}\``);
  lines.push('');
  lines.push('## 你要交付什么');
  lines.push('');
  lines.push(node.objective === '' ? '（任务书没有写 objective：按标题与验收判据推断，拿不准就在交票里写 blocked。）' : node.objective);
  lines.push('');
  lines.push('## 验收判据（完成时必须逐条能对上）');
  lines.push('');
  if (node.acceptance.length === 0) {
    lines.push('- （无）');
  } else {
    for (const item of node.acceptance) lines.push(`- ${item}`);
  }
  lines.push('');
  lines.push('## 写作用域（只改这些，别越界）');
  lines.push('');
  if (node.scope.length === 0) {
    lines.push('- （任务书没限定：按最小必要范围改动，并在交票里列出改过的文件）');
  } else {
    for (const item of node.scope) lines.push(`- \`${item}\``);
  }
  lines.push('');
  lines.push('## 依赖（这些节点已经完成，可以直接用它们的产物）');
  lines.push('');
  if (node.deps.length === 0) {
    lines.push('- （无）');
  } else {
    for (const dep of node.deps) lines.push(`- \`${dep}\``);
  }
  lines.push('');
  lines.push('## 完成后必须交票（这是唯一的"完成"判据）');
  lines.push('');
  lines.push('回合结束**不等于**完成。你必须在结束前把交票写到：');
  lines.push('');
  lines.push(`\`${run.workspace}/${WORKFLOW_DIR}/nodes/${node.id}/${REPORT_FILE}\``);
  lines.push('');
  lines.push('格式：');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify({
    status: 'completed',
    summary: '一句话说清做了什么、验收判据分别怎么满足的',
    outputs: { files: ['改动的文件'], evidence: '可回查的证据（命令 / 测试输出 / 文件路径）' },
    at: 0,
  }, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('- `status` 只能是 `completed` / `failed` / `blocked`；`summary` 不能为空；`at` 填当前毫秒时间戳。');
  lines.push('- 做不到就诚实地写 `failed`（附原因）或 `blocked`（等外部条件），**不要**用 `completed` 蒙过去：');
  lines.push('  编排器会按你的交票决定后续节点能不能跑，假完成会让整条链建立在假前提上。');
  lines.push('');
  return lines.join('\n');
}

/**
 * 创建编排引擎。
 *
 * @param {object} options - 依赖注入。
 * @param {string} options.workspace - 工作区绝对路径（`.commander/` 的父目录）。
 * @param {object} options.store - 存储层（`lib/workflow-store.js` 的模块对象或其等价替身）。
 * @param {object} options.dispatcher - 派发通道：
 *   `start({ run, node, brief, workspace }) -> Promise<{ sessionId: string }>`、
 *   `isAlive(sessionId) -> boolean | Promise<boolean>`（可选）。
 * @param {() => number} [options.clock] - 时间源（测试可注入）。
 * @param {{warn?: Function, info?: Function, debug?: Function}} [options.logger] - 日志。
 * @param {(fn: () => void) => void} [options.defer] - 把推进推迟到当前栈之外（默认 `setTimeout(0)`）。
 * @param {(run: object) => void} [options.onUpdate] - 每��落盘后回调（看板/诊断用；不得抛错）。
 * @returns {object} 引擎实例。
 */
export function createWorkflowEngine({
  workspace,
  store,
  dispatcher,
  clock = () => Date.now(),
  logger = {},
  defer = (fn) => { setTimeout(fn, 0); },
  onUpdate,
}) {
  const now = () => {
    const value = clock();
    return Number.isFinite(value) ? Math.trunc(value) : 0;
  };
  const warn = typeof logger.warn === 'function' ? logger.warn.bind(logger) : () => {};
  /** 进程内串行链：所有读-改-写都在它上面排队。 */
  let chain = Promise.resolve();
  /** 已排队但还没执行的推进（避免同一批事件排队十几次 advance）。 */
  let advanceQueued = false;
  let disposed = false;
  /** 写保护：磁盘记录的 schemaVersion 高于本插件支持时置位（只读，绝不降级覆盖）。 */
  let writeProtected = false;
  let writeProtectedWarned = false;

  /**
   * 串行执行一次变更。
   *
   * @param {() => Promise<any>} fn - 变更函数。
   * @returns {Promise<any>} 结果。
   */
  function serialize(fn) {
    const run = chain.then(fn, fn);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  /**
   * 写保护断言：需要落盘的动作在写保护期间直接拒绝。
   *
   * 为什么必须拒绝而不是"内存里改改"：这些动作的语义就是**改变持久状态**（派发还要建会话）。
   * 只在内存里改会得到一个"看起来推进了、重启就消失"的假象；更糟的是派发过一次的会话
   * 无法落盘认领，下一轮会**重复派发**（本文件的写保护用例就是撞到这一点才补的）。
   *
   * @param {string} what - 动作名（进错误消息）。
   * @returns {void}
   * @throws {Error} 处于写保护时。
   */
  function assertWritable(what) {
    if (!writeProtected) return;
    throw new Error(
      `${what}需要写工作区运行记录，但当前运行处于写保护（磁盘记录的 schemaVersion 高于本插件支持的版本）。`
        + '升级本插件后再继续；在那之前只能读（verb=status）。',
    );
  }

  /**
   * 读当前运行（读失败/损坏时返回 null，并把 warning 交给调用方）。
   *
   * 读到 `foreignSchema` 时**置写保护**：记录来自更新版本的插件，本次运行绝不写回，
   * 否则会把更高版本的记录降级覆盖掉（与 `lib/ledger.js` 的 v1 写保护同一个口径）。
   *
   * @returns {{run: object|null, warnings: string[], corrupt: boolean}} 读取结果。
   */
  function load() {
    try {
      const loaded = store.loadRun(workspace);
      if (loaded?.foreignSchema === true) writeProtected = true;
      return {
        run: loaded?.run ?? null,
        warnings: Array.isArray(loaded?.warnings) ? loaded.warnings : [],
        corrupt: loaded?.corrupt === true,
      };
    } catch (error) {
      warn('workflow-engine: 读取运行记录失败：%s', String(error?.message ?? error));
      return { run: null, warnings: [`读取运行记录失败：${String(error?.message ?? error)}`], corrupt: false };
    }
  }

  /**
   * 落盘（原子写 + 更新回调）。写失败只 warn 不抛：内存态继续，下一次操作会重试。
   *
   * 写保护期间**跳过写盘**并只 warn 一次：内存态照常工作（看板能看），但磁盘保持原样。
   *
   * @param {object} run - 运行记录。
   * @returns {object} 同一个 run。
   */
  function persist(run) {
    if (writeProtected) {
      if (!writeProtectedWarned) {
        writeProtectedWarned = true;
        warn(
          'workflow-engine: 运行记录的 schemaVersion 高于本插件支持的版本，已进入写保护：'
            + '本次运行不写盘（原文件保持不动）。升级本插件后再继续。',
        );
      }
      return run;
    }
    try {
      store.saveRun(workspace, run);
    } catch (error) {
      warn('workflow-engine: 保存运行记录失败：%s', String(error?.message ?? error));
    }
    if (typeof onUpdate === 'function') {
      try {
        onUpdate(run);
      } catch (error) {
        warn('workflow-engine: onUpdate 回调抛错（已忽略）：%s', String(error?.message ?? error));
      }
    }
    return run;
  }

  /**
   * 计算当前剩余并发名额。
   *
   * `policies.parallel === 0` 表示**不限**（展开成 `LIMITS.MAX_PARALLEL`）；
   * 否则名额 = 上限 − 正在跑的数量（不会小于 0）。
   *
   * @param {object} run - 运行记录。
   * @returns {number} 剩余名额。
   */
  function slotsOf(run) {
    const configured = run?.policies?.parallel ?? LIMITS.DEFAULT_PARALLEL;
    const limit = configured === 0 ? LIMITS.MAX_PARALLEL : configured;
    const running = (run?.nodes ?? []).filter((node) => node.state === NODE_STATE.RUNNING).length;
    return Math.max(0, limit - running);
  }

  /**
   * 把派发一个节点：写任务书 → 调 dispatcher → 记 sessionId。
   *
   * 顺序很重要：**先写任务书再开会话**，否则执行会话可能先跑起来、读不到自己的任务书。
   *
   * @param {object} run - 运行记录。
   * @param {object} node - 待派发节点。
   * @returns {Promise<object>} 迁移后的新节点。
   * @throws {Error} 派发通道失败时（消息说明节点与原因）。
   */
  async function dispatchNode(run, node) {
    const brief = renderBrief(run, node);
    store.writeBrief(workspace, node.id, brief);
    const started = await dispatcher.start({ run, node, brief, workspace });
    const sessionId = typeof started?.sessionId === 'string' ? started.sessionId : '';
    if (sessionId === '') {
      throw new Error(`派发节点 ${node.id} 失败：派发通道没有返回 sessionId。`);
    }
    return applyDispatch(node, { sessionId, at: now() });
  }

  /**
   * 按 `nextAction` 的结论派发一轮（不自动循环；循环交给 `advance`）。
   *
   * @returns {Promise<{action: string, dispatched: string[], errors: string[], reason: string}>} 结果。
   */
  async function dispatchRound() {
    const { run } = load();
    if (run === null) {
      return {
        action: { action: PLAN_ACTION.IDLE, nodeIds: [], reason: '还没有工作流运行：先 plan' },
        dispatched: [],
        errors: [],
      };
    }
    if (writeProtected) {
      // 派发会创建会话，而会话绑定写不进磁盘 → 下一轮会重复派发同一个节点。干脆不派。
      return {
        action: {
          action: PLAN_ACTION.BLOCKED,
          nodeIds: [],
          reason: '运行记录处于写保护（schemaVersion 更高）：本次运行不派发，升级插件后再继续',
        },
        dispatched: [],
        errors: [],
      };
    }
    const action = nextAction(run, { slots: slotsOf(run) });
    if (action.action !== PLAN_ACTION.DISPATCH) {
      return { action, dispatched: [], errors: [] };
    }
    let current = run;
    const dispatched = [];
    const errors = [];
    for (const id of action.nodeIds) {
      const node = findNode(current, id);
      if (node === null) continue;
      try {
        const next = await dispatchNode(current, node);
        current = replaceNode(current, next, now());
        persist(current);
        dispatched.push(id);
      } catch (error) {
        const message = `派发 ${id} 失败：${String(error?.message ?? error)}`;
        errors.push(message);
        if (errors.length <= MAX_DISPATCH_ERRORS) warn('workflow-engine: %s', message);
      }
    }
    return {
      action: { action: PLAN_ACTION.DISPATCH, nodeIds: dispatched, reason: action.reason },
      dispatched,
      errors,
    };
  }

  /**
   * 推进一轮；`auto` 模式下会反复派发直到没有名额或没有可派发节点。
   *
   * @param {{ rounds?: number }} [options] - 选项。
   * @returns {Promise<object>} 结果（含 `action` / `dispatched` / `errors` / `summary`）。
   */
  function advanceOnce({ rounds = 20 } = {}) {
    return serialize(async () => {
      const dispatchedAll = [];
      const errorsAll = [];
      /** 与 `plan` / `status` 同形状：`{ action, nodeIds, reason }`。 */
      let lastAction = { action: PLAN_ACTION.WAIT, nodeIds: [], reason: '' };
      for (let index = 0; index < rounds; index += 1) {
        const result = await dispatchRound();
        lastAction = result.action;
        dispatchedAll.push(...result.dispatched);
        errorsAll.push(...result.errors);
        if (result.action.action !== PLAN_ACTION.DISPATCH || result.dispatched.length === 0) break;
      }
      const { run } = load();
      return {
        runId: run === null ? null : run.runId,
        // 带上完整 run：工具/看板的渲染需要标题、模式、节点表；只给 runId 会让摘要退化成「—」。
        run: run === null ? null : runView(run),
        action: lastAction,
        dispatched: dispatchedAll,
        errors: errorsAll,
        summary: run === null ? null : runSummary(run),
        status: run === null ? RUN_STATUS.IDLE : statusOf(run),
      };
    });
  }

  /**
   * 把一个节点的交票读出来并应用（**唯一**的完成通道）。
   *
   * @param {object} run - 运行记录。
   * @param {object} node - 节点。
   * @param {{ at: number, reason?: string }} options - 时间与原因。
   * @returns {{run: object, node: object, applied: boolean}} 结果。
   */
  function settleFromReport(run, node, { at, reason = 'turn/end' }) {
    let report = null;
    try {
      report = store.readReport(workspace, node.id);
    } catch (error) {
      warn('workflow-engine: 读取节点 %s 的交票失败：%s', node.id, String(error?.message ?? error));
    }
    if (report === null || report === undefined) {
      // 回合结束了但没有合法交票：**不**算完成。这是本项目最重要的一条判据。
      const next = applyAttention(node, { at, reason: `${reason}，但没有合法交票 report.json` });
      return { run: replaceNode(run, next, at), node: next, applied: true };
    }
    const next = applyReport(node, report, { at });
    return { run: replaceNode(run, next, at), node: next, applied: true };
  }

  return {
    /** 工作区（只读）。 */
    workspace,

    /**
     * 提交/替换节点表（`verb=plan`）。
     *
     * ## 两条语义（工具文案必须与之一致，§14.8）
     *
     * 1. **上一轮已经全部结束**（全终态）→ 先归档、**自动开一条新运行**。模型不需要知道
     *    "怎么重置"：跑完再 plan 一条新任务就该是新运行。否则它会撞上 `mergePlan` 的
     *    "不能丢弃已开始节点"而卡死（工具面实测踩到过）。
     * 2. **上一轮还有未结束节点** → 合并：同 id 保留状态与交票，只更新描述；**已开始的节点
     *    不允许从计划里消失**（要丢就先 `verb=node reason=cancel`）。
     *
     * 配置是 **fail-closed**：`mode` / `parallel` 显式给了但不合法时直接报错，
     * 不静默回退默认值（静默回退会让"我设成 2 了"变成假话）。
     *
     * @param {unknown} nodesInput - 模型给的 nodes。
     * @param {{ title?: string, mode?: string, parallel?: number }} [options] - 运行级选项。
     * @returns {Promise<object>} `{ runId, run, summary, status, warnings, added, updated, action, fresh }`。
     * @throws {Error} 配置非法 / 计划非法 / 写保护时。
     */
    plan(nodesInput, options = {}) {
      return serialize(async () => {
        load();
        assertWritable('plan');
        const mode = readMode(options.mode, 'plan');
        const parallel = readParallel(options.parallel, 'plan');
        const { nodes, warnings: planWarnings } = validateNodes(nodesInput);
        const timestamp = now();
        const loaded = load();
        const previous = loaded.run;
        const warnings = [...loaded.warnings, ...planWarnings];
        // 上一轮全终态 → 归档并开新运行（这是模型"再做一件新活"的自然动作）。
        const previousSettled = previous !== null
          && previous.nodes.length > 0
          && previous.nodes.every((node) => isTerminalNode(node));
        if (previous !== null && previousSettled) {
          try {
            store.archiveRun(workspace, previous);
          } catch (error) {
            warn('workflow-engine: 归档上一轮运行失败（继续开新运行）：%s', String(error?.message ?? error));
          }
          warnings.push(`上一轮运行（${previous.runId}）已结束，已归档并开一条新运行。`);
        }
        const fresh = previous === null || previousSettled;
        const base = fresh
          ? createRun({
            runId: mintRunId(timestamp),
            title: options.title ?? '未命名工作流',
            workspace,
            mode: mode ?? undefined,
            parallel: parallel ?? undefined,
            now: timestamp,
          })
          : {
            ...previous,
            ...(typeof options.title === 'string' && options.title.trim() !== '' ? { title: options.title.trim() } : {}),
            ...(mode === undefined ? {} : { mode }),
            ...(parallel === undefined ? {} : { policies: { ...previous.policies, parallel } }),
            paused: false,
            cancelled: false,
            updatedAt: timestamp,
          };
        const merged = mergePlan(base, nodes, { now: timestamp });
        const run = persist(merged.run);
        return {
          runId: run.runId,
          run: runView(run),
          summary: runSummary(run),
          status: statusOf(run),
          warnings: [...warnings, ...merged.warnings],
          added: merged.added,
          updated: merged.updated,
          fresh,
          action: nextAction(run, { slots: slotsOf(run) }),
        };
      });
    },

    /**
     * 开始推进（`verb=start`）：等价于一次 `advance`。
     *
     * @returns {Promise<object>} 结果。
     */
    start() {
      return this.advance();
    },

    /**
     * 推进一轮（`verb=advance`）。
     *
     * @returns {Promise<object>} 结果。
     */
    advance() {
      if (disposed) return Promise.reject(new Error('编排引擎已释放。'));
      return advanceOnce();
    },

    /**
     * 暂停：不再自动派发（已派发的不受影响）。
     *
     * @param {string} [reason] - 原因。
     * @returns {Promise<object>} 结果。
     */
    pause(reason = '') {
      return serialize(async () => {
        const { run } = load();
        if (run === null) throw new Error('还没有工作流运行：先 plan。');
        assertWritable('pause');
        const next = persist({ ...run, paused: true, updatedAt: now() });
        return {
          runId: next.runId,
          run: runView(next),
          summary: runSummary(next),
          status: statusOf(next),
          action: nextAction(next, { slots: 0 }),
          reason: String(reason ?? ''),
        };
      });
    },

    /**
     * 继续：清掉暂停标记并推进一轮。
     *
     * @returns {Promise<object>} 结果。
     */
    resume() {
      return serialize(async () => {
        const { run } = load();
        if (run === null) throw new Error('还没有工作流运行：先 plan。');
        assertWritable('resume');
        persist({ ...run, paused: false, updatedAt: now() });
      }).then(() => advanceOnce());
    },

    /**
     * 取消整条运行：未结束节点全部取消并归档。
     *
     * @param {string} [reason] - 原因。
     * @returns {Promise<object>} 结果。
     */
    cancel(reason = '') {
      return serialize(async () => {
        const { run } = load();
        if (run === null) throw new Error('还没有工作流运行：先 plan。');
        assertWritable('cancel');
        const timestamp = now();
        let current = run;
        for (const node of run.nodes) {
          if (node.state === NODE_STATE.DONE || node.state === NODE_STATE.CANCELLED) continue;
          const next = applyCancel(node, { at: timestamp, reason: `run cancel${reason === '' ? '' : `：${reason}`}` });
          current = replaceNode(current, next, timestamp);
        }
        current = persist({ ...current, cancelled: true, updatedAt: timestamp });
        try {
          store.archiveRun(workspace, current);
        } catch (error) {
          warn('workflow-engine: 归档运行失败：%s', String(error?.message ?? error));
        }
        return {
          runId: current.runId,
          run: runView(current),
          summary: runSummary(current),
          status: statusOf(current),
          action: nextAction(current, { slots: 0 }),
        };
      });
    },

    /**
     * 重试一个 failed / needs_attention / interrupted 节点（清掉旧交票，避免旧票秒完成）。
     *
     * @param {string} nodeId - 节点 id。
     * @returns {Promise<object>} 结果。
     */
    retry(nodeId) {
      return serialize(async () => {
        const { run } = load();
        if (run === null) throw new Error('还没有工作流运行：先 plan。');
        assertWritable('retry');
        const node = requireNode(run, nodeId);
        const timestamp = now();
        try {
          store.clearReport?.(workspace, node.id);
        } catch (error) {
          warn('workflow-engine: 清理节点 %s 的旧交票失败（重试可能读到旧票）：%s', node.id, String(error?.message ?? error));
        }
        const next = applyRetry(node, { at: timestamp, reason: 'retry' });
        const updated = persist(replaceNode(run, next, timestamp));
        return {
          runId: updated.runId,
          run: runView(updated),
          summary: runSummary(updated),
          status: statusOf(updated),
          action: nextAction(updated, { slots: slotsOf(updated) }),
          node: nodeView(next),
        };
      });
    },

    /**
     * 跳过（取消）一个节点。
     *
     * @param {string} nodeId - 节点 id。
     * @returns {Promise<object>} 结果。
     */
    skip(nodeId) {
      return this.cancelNode(nodeId, 'skip');
    },

    /**
     * 取消一个未结束节点。
     *
     * @param {string} nodeId - 节点 id。
     * @param {string} [reason] - 原因。
     * @returns {Promise<object>} 结果。
     */
    cancelNode(nodeId, reason = 'cancel') {
      return serialize(async () => {
        const { run } = load();
        if (run === null) throw new Error('还没有工作流运行：先 plan。');
        assertWritable('cancelNode');
        const node = requireNode(run, nodeId);
        const timestamp = now();
        const next = applyCancel(node, { at: timestamp, reason });
        const updated = persist(replaceNode(run, next, timestamp));
        return {
          runId: updated.runId,
          run: runView(updated),
          summary: runSummary(updated),
          status: statusOf(updated),
          action: nextAction(updated, { slots: slotsOf(updated) }),
          node: nodeView(next),
        };
      });
    },

    /**
     * 把一个已有会话挂到节点上（人工接管 / 恢复用）。
     *
     * 只接受 `todo` 节点：已经在跑的节点挂第二个会话会让交票来源不唯一。
     *
     * @param {string} nodeId - 节点 id。
     * @param {string} sessionId - 会话 id。
     * @returns {Promise<object>} 结果。
     */
    attach(nodeId, sessionId) {
      return serialize(async () => {
        if (typeof sessionId !== 'string' || sessionId === '') {
          throw new Error('attach 需要 sessionId（形如 session-<uuid>）。');
        }
        const { run } = load();
        if (run === null) throw new Error('还没有工作流运行：先 plan。');
        assertWritable('attach');
        const node = requireNode(run, nodeId);
        if (node.state !== NODE_STATE.TODO) {
          throw new Error(`节点 ${node.id} 当前是 ${node.state}，只能给 todo 节点挂会话（在跑的节点交票来源必须唯一）。`);
        }
        const timestamp = now();
        const next = applyDispatch(node, { sessionId, at: timestamp, reason: 'attach' });
        const updated = persist(replaceNode(run, next, timestamp));
        return {
          runId: updated.runId,
          run: runView(updated),
          summary: runSummary(updated),
          status: statusOf(updated),
          action: nextAction(updated, { slots: slotsOf(updated) }),
          node: nodeView(next),
        };
      });
    },

    /**
     * 状态（`verb=status`）：不含 IO 副作用，只读。
     *
     * @returns {Promise<object>} `{ run, summary, status, action, archived }`。
     */
    status() {
      return serialize(async () => {
        const loaded = load();
        const { run } = loaded;
        if (run === null) {
          // 形状与其它动词一致：**字段必须在**（值为 null），否则渲染器读不到 key 会退化成「—」。
          return {
            runId: null,
            run: null,
            summary: null,
            status: RUN_STATUS.IDLE,
            action: nextAction(null, { slots: 0 }),
            warnings: loaded.warnings,
            archived: [],
          };
        }
        let archived = [];
        try {
          archived = typeof store.listArchivedRuns === 'function' ? store.listArchivedRuns(workspace) : [];
        } catch (error) {
          warn('workflow-engine: 读取历史运行失败：%s', String(error?.message ?? error));
        }
        return {
          runId: run.runId,
          run: runView(run),
          summary: runSummary(run),
          status: statusOf(run),
          action: nextAction(run, { slots: slotsOf(run) }),
          warnings: loaded.warnings,
          archived,
        };
      });
    },

    /**
     * 收到某个执行会话的事件（由 `agent.js` 的 `session/event` 全局监听转进来）。
     *
     * 只有 `turn/end` 与 `session/disposed` 会推动状态；其余事件忽略。
     *
     * @param {string} sessionId - 事件所属会话。
     * @param {{type?: string}} event - 会话事件。
     * @returns {Promise<object|null>} 处理结果；与本工作区无关时返回 null。
     */
    onSessionEvent(sessionId, event) {
      if (disposed) return Promise.resolve(null);
      const type = typeof event?.type === 'string' ? event.type : '';
      if (type !== 'turn/end' && type !== 'session/disposed') return Promise.resolve(null);
      return serialize(async () => {
        const { run } = load();
        if (run === null) return null;
        const node = run.nodes.find((row) => row.sessionId === sessionId && row.state === NODE_STATE.RUNNING);
        if (node === undefined) return null;
        const timestamp = now();
        const settled = settleFromReport(run, node, { at: timestamp, reason: type });
        const updated = persist(settled.run);
        // 事件回调里**不派发**：把推进推迟到当前栈之外，避免在 append 发布窗口里创建会话。
        if (autoAdvances(updated)) scheduleAdvance();
        return {
          node: settled.node === null ? null : nodeView(settled.node),
          action: nextAction(updated, { slots: slotsOf(updated) }),
          summary: runSummary(updated),
          status: statusOf(updated),
        };
      });
    },

    /**
     * 重启对账：`running` 但执行会话已不在的节点标 `interrupted`；顺手读一次交票（可能已完成只是没收到事件）。
     *
     * @returns {Promise<{interrupted: string[], settled: string[]}>} 对账结果。
     */
    reconcile() {
      return serialize(async () => {
        const { run } = load();
        if (run === null) return { interrupted: [], settled: [] };
        const timestamp = now();
        let current = run;
        const interrupted = [];
        const settled = [];
        for (const node of run.nodes) {
          if (node.state !== NODE_STATE.RUNNING) continue;
          // 先看有没有交票：进程可能是在"交完票、还没写状态"之间被杀掉的。
          let report = null;
          try {
            report = store.readReport(workspace, node.id);
          } catch (error) {
            warn('workflow-engine: 对账读交票失败（%s）：%s', node.id, String(error?.message ?? error));
          }
          if (report !== null && report !== undefined) {
            current = replaceNode(current, applyReport(node, report, { at: timestamp }), timestamp);
            settled.push(node.id);
            continue;
          }
          let alive = false;
          if (node.sessionId !== null && typeof dispatcher.isAlive === 'function') {
            try {
              alive = await dispatcher.isAlive(node.sessionId);
            } catch (error) {
              warn('workflow-engine: 查询会话存活失败（%s），按已消失处理：%s', node.id, String(error?.message ?? error));
              alive = false;
            }
          }
          if (alive) continue;
          current = replaceNode(current, applyInterrupted(node, { at: timestamp, reason: 'reconcile：执行会话已不存在' }), timestamp);
          interrupted.push(node.id);
        }
        if (interrupted.length > 0 || settled.length > 0) persist(current);
        return { interrupted, settled };
      });
    },

    /**
     * 释放引擎（停止接受新推进；已派发的会话不主动中断）。
     *
     * @returns {void}
     */
    dispose() {
      disposed = true;
    },
  };

  /**
   * 排一次自动推进（去重：同一批事件只推进一次）。
   *
   * @returns {void}
   */
  function scheduleAdvance() {
    if (advanceQueued || disposed) return;
    advanceQueued = true;
    defer(() => {
      advanceQueued = false;
      if (disposed) return;
      advanceOnce().catch((error) => {
        warn('workflow-engine: 自动推进失败：%s', String(error?.message ?? error));
      });
    });
  }
}

/**
 * 校验显式给出的运行模式（fail-closed：给了但不合法就报错，不静默回退）。
 *
 * @param {unknown} value - 调用方给的值。
 * @param {string} what - 动作名（进错误消息）。
 * @returns {string | undefined} 合法模式，或 undefined（未给）。
 * @throws {Error} 给了但不合法时。
 */
function readMode(value, what) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!Object.values(RUN_MODE).includes(value)) {
    throw new Error(
      `${what} 的 mode 不合法：${JSON.stringify(value)}。合法值：${Object.values(RUN_MODE).join(' / ')}`
        + '（manual 只在你调用时推进 / checkpoint 自动推进但需要人确认时停 / auto 全自动）。',
    );
  }
  return value;
}

/**
 * 校验显式给出的并发上限（fail-closed：越界报错，不夹取）。
 *
 * `0` 是合法值，语义是**不限**（与指挥者模式既有 `maxTeammates: 0 = 不限` 一致）。
 *
 * @param {unknown} value - 调用方给的值。
 * @param {string} what - 动作名（进错误消息）。
 * @returns {number | undefined} 合法并发值，或 undefined（未给）。
 * @throws {Error} 不是整数 / 越界时。
 */
function readParallel(value, what) {
  if (value === undefined || value === null) return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || !Number.isInteger(number)) {
    throw new Error(`${what} 的 parallel 必须是整数（0 表示不限）：收到 ${JSON.stringify(value)}。`);
  }
  if (number < 0 || number > LIMITS.MAX_PARALLEL) {
    throw new Error(
      `${what} 的 parallel 越界：${number}。合法范围 0–${LIMITS.MAX_PARALLEL}（0 = 不限）。`,
    );
  }
  return number;
}

/**
 * 夹取并发上限（0 = 不限，保留 0 的语义）。
 *
 * @param {unknown} value - 原始值。
 * @returns {number} 合法并发值。
 */
function clampParallel(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return LIMITS.DEFAULT_PARALLEL;
  const rounded = Math.trunc(number);
  if (rounded < 0) return 0;
  return rounded > LIMITS.MAX_PARALLEL ? LIMITS.MAX_PARALLEL : rounded;
}
