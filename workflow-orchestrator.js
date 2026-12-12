/**
 * `dsh-commander-mode/workflow-orchestrator` —— 工作流编排的**模型工具入口**（preset 子行）。
 *
 * ## 为什么单独一行，而不是在根行里注册工具
 *
 * 工具可见性必须跟 **preset 作用域**走。2026-12-10 的 E2E 连踩三次，结论很硬：
 *
 * 1. 按「会话头的 `agentPreset`」门控 → 用户切模式后 header 不变，工具**永远不出现**；
 * 2. 按「运行时投影 `agentPresets.presetForSession`」门控 → 在 profile 顶层行里读不到
 *    （服务不在同一 scope → 退回 header → 仍不出现）；
 * 3. 干脆恒真 → 工具出现了，但**标准模式也看得见**，编排能力漏给所有模式。
 *
 * 另有一条运行时事实（本次实测）：**profile 顶层行注册的工具不会被指挥者 preset 的
 * agent 看见**（同一部署里 `session_lookup` / `orphan_recovery_scan` 这些根行工具在标准模式
 * 可见、在指挥者模式不可见）。所以工具必须注册在 preset 子行里。
 *
 * ## 为什么在模块级声明 `inject`（而不是 apply 里动态 `ctx.inject`）
 *
 * preset 子行是**运行时挂载**的 fiber。本次实测：在 `apply()` 里写
 * `ctx.inject(['tools'], cb)`，回调**没有执行**（同一份代码在根行里是可以的——
 * 因为根行 apply 时 `tools` 已经在作用域里）。模块级 `inject: ['tools']` 让 Loader
 * 在工具服务就绪后再调 `apply`，这是 preset 子行里唯一可靠的写法
 * （同包的 `agent.js` 也是模块级 `inject`）。
 *
 * ## 缺服务时怎么办
 *
 * 只损失"模型能用 commander_workflow"这一个能力，**不能让整个模式起不来**：
 * 注册失败只 warn，协议与门禁照常。服务本身由根行（`workflow-host.js`）provide。
 *
 * @module dsh-commander-mode/workflow-orchestrator
 */

import { createWorkflowTool } from './lib/workflow-tool.js';

/** Cordis 插件名（Loader 诊断用）。 */
export const name = 'commander-workflow-orchestrator';

/** 必须等 `tools` 就绪（preset 子行里动态 inject 不会触发，见模块头）。 */
export const inject = ['tools'];

/** 服务名（与 `workflow-host.js` 的 `WORKFLOW_SERVICE_NAME` 必须一致）。 */
export const SERVICE_NAME = 'commanderWorkflow';

/** 模型可见工具名。 */
export const TOOL_NAME = 'commander_workflow';

/**
 * 接线诊断（E2E / 排障用）：
 * 记录 apply 有没有跑、注册成没成功、失败原因。
 * 这类"行 ACTIVE 但工具不见"的缺陷只有把失败留下来才可归因（§4 的教训）。
 */
export const diag = {
  applied: false,
  registered: false,
  hasTools: false,
  hasService: false,
  error: null,
};

/**
 * 读根行提供的编排服务。
 *
 * @param {object} ctx - 上下文（preset 子行）。
 * @returns {object | undefined} 服务实例。
 */
export function readService(ctx) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(SERVICE_NAME) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 注册编排工具。
 *
 * @param {object} ctx - Cordis 插件上下文（preset 子行，`tools` 已就绪）。
 * @returns {void}
 */
export function apply(ctx) {
  diag.applied = true;
  diag.hasTools = ctx?.tools !== undefined && typeof ctx.tools?.register === 'function';
  diag.hasService = readService(ctx) !== undefined;
  try {
    ctx.effect(() => {
      const dispose = ctx.tools.register(
        createWorkflowTool({
          getEngine: (agent) => {
            const service = readService(ctx);
            if (service === undefined || service === null) {
              throw new Error(
                '工作流服务没有就绪（commander-workflow 行未激活或加载失败）：'
                  + '编排能力暂时不可用。请联系用户检查「设置 → 插件」里 commander-workflow 这一行。',
              );
            }
            return service.engineForAgent(agent);
          },
        }),
        // 不做 preset 门控：本行本身就是指挥者 preset 的子行，作用域即判据。
        // （0.3.0 起 `register()` 只接受一个参数，旧的 `{ when }` 第二参已移除。）
      );
      return () => {
        try {
          dispose?.();
        } catch {
          // 作用域销毁时工具可能已经释放。
        }
      };
    }, 'commander-workflow: 编排工具');
    diag.registered = true;
    ctx.logger?.info?.('commander-workflow: 编排工具已注册（%s）', TOOL_NAME);
  } catch (error) {
    diag.error = String(error?.message ?? error);
    ctx.logger?.warn?.('commander-workflow: 注册 %s 失败（只损失编排通道）：%o', TOOL_NAME, error);
  }
}
