/**
 * `dsh-commander-mode/workflow-host` —— 工作流编排的 **Host 组件入口（profile 顶层行）**。
 *
 * ## 为什么是顶层行而不是 preset 子行
 *
 * 这个行要做三件事，没有一件属于"某个会话"：
 *
 * 1. **按工作区持有引擎**（一个 profile 可能开多个工作区）；
 * 2. **全局 relay**：订阅所有会话的 `turn/end` / `session/disposed`，却只处理自己派发过的
 *    会话（preset 子行是 agent-scoped，收不到别的 agent 的事件 —— 见 §13 的教训）；
 * 3. **启动对账**：宿主重启后把"running 但会话已不在"的节点标 `interrupted`。
 *
 * 工具本身仍然**只对指挥者可见**（`when` 门控），所以放在这里不会让标准模式多出工具。
 *
 * ## 两个工具、两种可见性
 *
 * | 工具 | 谁看得见 | 为什么 |
 * |---|---|---|
 * | `commander_workflow` | preset id 以 `commander` 开头的 agent | 编排是指挥者的职责；其他模式看得见会误用 |
 * | `commander_node_report` | **正在跑节点**的会话 | 交票必须只能由该节点自己的会话写，别人写不了 |
 *
 * 门控读的都是**运行时事实**（会话头 preset / 本进程的派发索引），不是配置：
 * 配置可以被 profile patch 改，事实不能。
 *
 * ## 失败策略
 *
 * 这一行挂不上**不能**让指挥者模式失效：所有接线各自 try/catch，缺哪个服务就少一个能力
 * 并 warn 一次，其余照常。
 *
 * @module dsh-commander-mode/workflow-host
 */

import * as defaultStore from './lib/workflow-store.js';
import {
  createSessionDispatcher,
  createWorkflowService,
  nodeBelongsToSession,
  sessionIdOfAgent,
  workspaceOfAgent,
} from './lib/workflow-service.js';
import { createAgentToolView } from './lib/agent-tool-view.js';
import { BOARD_PREFIX, createBoardRoute } from './lib/board-rpc.js';
import { REPORT_STATUS } from './lib/workflow-contract.js';
import { findNode } from './lib/workflow-graph.js';

/** Cordis 插件名（Loader 诊断用）。 */
export const name = 'commander-workflow';

/** 可选依赖：缺哪个就少一个能力，不让整行 broken。 */
export const inject = [];

/** 提供给 preset 子行的服务名（`ctx.get('commanderWorkflow')`）。 */
export const WORKFLOW_SERVICE_NAME = 'commanderWorkflow';

/** 交票工具名（模型可见）。 */
export const REPORT_TOOL_NAME = 'commander_node_report';

/**
 * 读一个 agent 会话头里的 preset id。
 *
 * 2.0.0 起本包只有一个 preset（CC 变体已移除），`lib/mode-variant.js` 随之删除，
 * 这里保留最小的本地实现（只在没有 `agentPresets` 投影时兜底用）。
 *
 * @param {unknown} agent - 活着的 agent。
 * @returns {string | undefined} preset id；读不到时 undefined。
 */
function headerPresetOf(agent) {
  try {
    const id = agent?.session?.header?.agentPreset;
    return typeof id === 'string' && id !== '' ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 判断一个 agent 是不是指挥者（`commander` preset）。
 *
 * ## 为什么不能只看会话头（真实踩坑）
 *
 * 会话头的 `agentPreset` 是**创建时**的 preset，用户在输入框里切模式**不会**改它
 * （DSH 把切换记成 `agent-preset/selected` 事件，header 保持原值）。所以按 header 判门控的
 * 后果是：新建会话（标准模式）→ 切到指挥者模式 → 工具**永远不出现**，而模型只能答
 * "我没有这个工具"（本次 E2E 现场就是这样，见 CHANGELOG）。
 *
 * 正确判据是**运行时投影** `agentPresets.presetForSession(session)`；header 只做兜底
 * （没有 agentPresets 服务的部署里仍然能工作）。
 *
 * 2.0.0 起「指挥者 · CC 模式」已移除，所以判据是**精确等于** `commander`，
 * 不再按 `commander` 前缀匹配（前缀会把用户自建的 `commander-*` 也算成指挥者）。
 *
 * @param {unknown} agent - 活着的 agent。
 * @param {(session: unknown) => (string | null | undefined)} [resolvePreset] -
 *   运行时 preset 解析器（`agentPresets.presetForSession`）。
 * @returns {boolean} 是否指挥者。
 */
export function isCommanderAgent(agent, resolvePreset) {
  let id;
  if (typeof resolvePreset === 'function') {
    try {
      const resolved = resolvePreset(agent?.session);
      if (typeof resolved === 'string' && resolved !== '') id = resolved;
    } catch {
      // 投影读不到就退回 header。
    }
  }
  if (id === undefined) id = headerPresetOf(agent);
  if (typeof id !== 'string' || id === '') return false;
  return id === 'commander';
}

/**
 * 交票工具定义（执行会话写 `report.json` 的唯一入口）。
 *
 * 判据全在服务端：调用方会话必须**正是该节点的执行会话**（`node.sessionId === 会话 id`），
 * 否则拒绝。这样即使模型记错了节点 id，也写不了别人的票。
 *
 * @param {object} options - 依赖。
 * @param {() => object | undefined} options.getService - 取编排服务。
 * @returns {object} 工具定义。
 */
export function createNodeReportTool({ getService }) {
  const OUTPUT_SCHEMA = {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      node: { type: 'string' },
      status: { type: 'string' },
      message: { type: 'string' },
    },
    required: ['ok', 'node', 'status', 'message'],
    additionalProperties: false,
  };
  return {
    name: REPORT_TOOL_NAME,
    description:
      '给**当前工作流节点**交票。回合结束不等于完成：只有交了票，编排器才认这个节点做完了。'
      + 'status=completed 表示按验收判据做完并给出证据；failed 表示确定失败（附原因）；'
      + 'blocked 表示在等外部条件（如缺账号、缺数据）。summary 必须写清"做了什么 + 判据怎么满足的"，'
      + 'outputs 里放可回查的证据（文件路径 / 命令 / 测试输出）。'
      + '只有节点自己的执行会话能交票；交完票就可以结束本回合了。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['status', 'summary'],
      properties: {
        status: {
          type: 'string',
          enum: [REPORT_STATUS.COMPLETED, REPORT_STATUS.FAILED, REPORT_STATUS.BLOCKED],
          description: 'completed=做完了 / failed=确定失败 / blocked=在等外部条件。',
        },
        summary: { type: 'string', description: '一句话说清做了什么、验收判据分别怎么满足的（不能为空）。' },
        outputs: {
          type: 'object',
          description: '可回查的证据（键值对）：文件路径、命令、测试输出摘要。',
          additionalProperties: true,
        },
      },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{
        type: 'text',
        text: value?.message ?? (value?.ok === true ? '交票已记录。' : '交票失败。'),
      }],
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const service = getService();
      if (service === undefined || service === null) {
        throw new Error('工作流服务没有启动（commander-workflow 行未激活）：无法交票。请联系用户检查插件状态。');
      }
      const sessionId = this.sessionId;
      const binding = service.bindingOf(sessionId);
      if (binding === null) {
        throw new Error(
          '这个会话不是任何工作流节点的执行会话，不能交票。'
            + '如果你是主编排会话，请用 commander_workflow 的 verb=status 查看节点状态；'
            + '如果你确实在跑某个节点，请检查会话是否被恢复/重建过。',
        );
      }
      const store = service.store ?? defaultStore;
      const loaded = store.loadRun(binding.workspace);
      const node = loaded?.run === null || loaded?.run === undefined ? null : findNode(loaded.run, binding.nodeId);
      if (node === null) {
        throw new Error(`找不到节点 ${binding.nodeId}（运行记录可能已被归档或替换）：无法交票。`);
      }
      if (nodeBelongsToSession(node, sessionId) !== true) {
        throw new Error(
          `节点 ${node.id} 当前状态是 ${node.state}，或不属于这个会话（节点会话 ${node.sessionId ?? '—'}）：不能交票。`,
        );
      }
      const report = store.writeReport(binding.workspace, node.id, {
        status: args.status,
        summary: args.summary,
        outputs: args.outputs !== null && typeof args.outputs === 'object' ? args.outputs : {},
        at: Date.now(),
      });
      return {
        ok: true,
        node: node.id,
        status: report.status,
        message: `交票已记录：节点 ${node.id} → ${report.status}。编排器会在本回合结束后结算。`,
      };
    },
  };
}

/**
 * 创建工作流 Host 组件。
 *
 * @param {object} options - 依赖（测试可注入）。
 * @param {object} [options.store] - 存储层。
 * @param {object} [options.logger] - 日志。
 * @param {() => number} [options.clock] - 时间源。
 * @param {(input: object) => Promise<{sessionId: string}>} [options.startSession] - 派发实现覆盖（测试用）。
 * @param {string[]} [options.reconcileWorkspaces] - 启动时要对账的工作区（生产由宿主传入）。
 * @returns {object} 组件（`name` / `inject` / `apply`）。
 */
export function createWorkflowHost({
  store = defaultStore,
  logger = {},
  clock = () => Date.now(),
  startSession,
  reconcileWorkspaces = [],
} = {}) {
  /** 单例服务（一个 profile 一个）。 */
  let service = null;
  /** 最近一次派发失败原因（诊断用）。 */
  const diag = { dispatches: 0, failures: 0, lastError: null };

  return {
    name,
    inject,
    /**
     * 注册服务、工具、relay。
     *
     * @param {object} ctx - Cordis 插件上下文（profile 顶层行）。
     * @returns {void}
     */
    apply(ctx) {
      const warn = typeof ctx.logger?.warn === 'function' ? ctx.logger.warn.bind(ctx.logger) : () => {};
      const info = typeof ctx.logger?.info === 'function' ? ctx.logger.info.bind(ctx.logger) : () => {};

      // ---- 1. 服务（引擎注册表 + relay + 对账）----
      try {
        const resolved = typeof startSession === 'function'
          ? startSession
          : (() => {
            // 生产：真派发通道（sessionController 在 apply 时可能还没就绪，所以懒解析）。
            let dispatcher = null;
            return async (input) => {
              if (dispatcher === null) {
                const controller = typeof ctx.get === 'function' ? ctx.get('sessionController') : undefined;
                if (controller === undefined || controller === null) {
                  throw new Error(
                    '这个部署没有 sessionController（headless 模板不含 API 层）：'
                      + '无法为节点开独立会话。请在桌面版 / web 部署里使用工作流编排。',
                  );
                }
                dispatcher = createSessionDispatcher({
                  sessionController: controller,
                  logger,
                  onDispatched: (event) => {
                    diag.dispatches += 1;
                    info('commander-workflow: 已派发节点 %s → %s', event.nodeId, event.sessionId);
                  },
                });
              }
              return dispatcher(input);
            };
          })();
        service = createWorkflowService({
          store,
          startSession: async (input) => {
            try {
              return await resolved(input);
            } catch (error) {
              diag.failures += 1;
              diag.lastError = String(error?.message ?? error);
              throw error;
            }
          },
          isSessionLive: (sessionId) => {
            const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined;
            if (sessions === undefined || typeof sessions.get !== 'function') return true;
            return sessions.get(sessionId) !== undefined;
          },
          clock,
          logger,
        });
        // 诊断口：让 RPC / 测试能读到"派发了几次、最后一次为什么失败"。
        service.diag = diag;
        service.store = store;
        // 提供给 preset 子行（`workflow-orchestrator.js`）注册模型工具用。
        //
        // 为什么不由**根行**直接注册 `commander_workflow`：工具可见性必须跟 preset 走，
        // 而"当前 preset"在运行时并不可靠——切模式不改会话头、`agentPresets` 在 root scope
        // 也读不到（2026-12-10 E2E 连踩三次：工具要么永远不出现，要么标准模式也出现）。
        // 作用域才是唯一可靠的判据：把工具注册在指挥者 preset 的子行里。
        try {
          if (typeof ctx.provide === 'function') ctx.provide(WORKFLOW_SERVICE_NAME, service);
        } catch (error) {
          warn('commander-workflow: 提供服务失败（preset 子行将拿不到编排能力）：%v', error);
        }
        ctx.effect(() => () => {
          service?.dispose();
        }, 'commander-workflow: 服务释放');
      } catch (error) {
        warn('commander-workflow: 服务创建失败，编排能力不可用：%v', error);
        return;
      }

      // ---- 1.5 看板数据口（浏览器半的 fetch 目标）----
      //
      // 用自建 prefix 路由而不是 Remote namespace：第三方插件注册不了 Remote namespace
      // （能力集是构建时固定的）。路由默认 auth='required'（页面已带 cookie）。
      try {
        ctx.inject(['webServer'], (webCtx) => {
          webCtx.effect(() => {
            const route = createBoardRoute({ getService: () => service, logger });
            const dispose = webCtx.webServer.register(route);
            info('commander-workflow: 看板数据口已挂载（%s）', BOARD_PREFIX);
            return () => {
              try {
                dispose?.();
              } catch {
                // 作用域销毁时路由可能已释放。
              }
            };
          }, 'commander-workflow: 看板路由');
        });
      } catch (error) {
        warn('commander-workflow: 看板路由接线失败（看板不可用，工具仍可用）：%v', error);
      }

      // ---- 2. 全局 relay：只处理本服务派发过的会话 ----
      try {
        if (typeof ctx.on === 'function') {
          ctx.effect(
            () => ctx.on('session/event', (session, event) => {
              const sessionId = typeof session?.id === 'string' ? session.id : '';
              if (sessionId === '' || !service.isNodeSession(sessionId)) return;
              void service.handleSessionEvent(sessionId, event).catch((error) => {
                warn('commander-workflow: relay 处理失败（%s）：%v', sessionId, error);
              });
            }, { global: true }),
            'commander-workflow: relay',
          );
        }
      } catch (error) {
        warn('commander-workflow: relay 接线失败（节点只能靠手动 advance 推进）：%v', error);
      }

      // ---- 3. 启动对账 ----
      try {
        ctx.effect(() => {
          void (async () => {
            for (const workspace of reconcileWorkspaces) {
              try {
                const result = await service.attachWorkspace(workspace);
                if (result.interrupted.length > 0) {
                  info('commander-workflow: 对账 %s：%d 个节点被标 interrupted', workspace, result.interrupted.length);
                }
              } catch (error) {
                warn('commander-workflow: 对账 %s 失败：%v', workspace, error);
              }
            }
          })();
        }, 'commander-workflow: 启动对账');
      } catch (error) {
        warn('commander-workflow: 启动对账接线失败：%v', error);
      }

      // ---- 4. 工具（按 Agent 可见：只有工作流节点会话看得到交票工具）----
      try {
        ctx.inject(['tools'], (toolCtx) => {
          toolCtx.effect(() => {
            const disposers = [];
            try {
              const reportTool = createNodeReportTool({ getService: () => service });
              // 交票工具的 `this.sessionId` 由 exec 提供；这里把 agent 会话 id 注入进 execute。
              const wrapped = {
                ...reportTool,
                async execute(args, exec) {
                  const self = {
                    sessionId: sessionIdOfAgent(exec?.agent),
                  };
                  return reportTool.execute.call(self, args, exec);
                },
              };
              // 0.3.0：`register(def, { when })` 已移除（tool-registry-roots 指南）。
              // 改为「把工具放进一个按 Agent 可见的层，再 include 进本作用域」：
              // 判据不变 —— 该 agent 的会话必须是本服务派发/登记的节点会话。
              const gate = createAgentToolView({
                tools: [wrapped],
                visible: (agent) => {
                  const sessionId = sessionIdOfAgent(agent);
                  return sessionId !== '' && service.isNodeSession(sessionId) === true;
                },
              });
              disposers.push(toolCtx.tools.include(gate.view));
            } catch (error) {
              warn('commander-workflow: 注册 commander_node_report 失败：%v', error);
            }
            return () => {
              for (const dispose of disposers.splice(0).reverse()) {
                try {
                  dispose?.();
                } catch {
                  // 作用域销毁时可能已经释放。
                }
              }
            };
          }, 'commander-workflow: tools');
        });
      } catch (error) {
        warn('commander-workflow: 工具接线失败：%v', error);
      }

      // 行就绪标记：诊断"这一行到底有没有跑起来"时，这是最便宜的一条证据
      // （E2E 里踩过：工具没出现，但服务端没有任何报错，分不清是没激活还是门控拦了）。
      info('commander-workflow: 工作流编排行就绪（工具：%s / %s）', 'commander_workflow', REPORT_TOOL_NAME);
    },
  };
}

/** 默认组件（Loader 行直接用它）。 */
export const workflowHost = createWorkflowHost();

/** 默认 `apply`，供 Loader 直接挂载。 */
export function apply(ctx) {
  return workflowHost.apply(ctx);
}


