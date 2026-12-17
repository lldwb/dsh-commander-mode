/**
 * 小组长 / 子智能体的注意力面行（`dsh-commander-mode/executor`）。
 *
 * ## 为什么需要单独一行
 *
 * 历史专家 preset（`commander-specialist-*`，5.0 起已移除）是**独立组合**，不挂「指挥者模式」的模式行，
 * 所以 `agent.js` 里的工具表屏蔽与 prompt 过滤都看不到它们。而它们同样会继承整套能力行
 * （读写/命令/Office/git/annex/情境工具包 + 大量与执行无关的工具），system prompt 里也有
 * 这些工具自己的 guidance。1.94.0 起，把「执行者保留清单」做成一个轻量行挂进专家 preset；
 * 当前主模式不挂载本行，本文件保留导出供历史配置与测试使用：
 *
 * - **工具**：保留执行所需（见 `attention-surface.js` 的 `EXECUTOR_KEEP_TOOLS` 与前缀），
 *   只摘纯指挥向的（session/schedule/goal/ralph/preset_audit/orphan/wait_agent/
 *   commander_ticket_* 等）；
 * - **guidance**：被摘工具的 `tool:<name>` 段落一并从 prompt 里去掉。
 *
 * 为什么不在专家 preset 上直接删能力行：与指挥官的理由相同——子智能体是执行者，删能力行
 * 会让它干不了活；per-agent `tools.restrict()` 才是正确的层次。
 *
 * 与 `agent.js` 的重复很小：选项读取、WeakSet 与日志都在本行，限制逻辑复用
 * `applyAttentionRestriction()`。
 *
 * @module dsh-commander-mode/executor
 */

import {
  applyAttentionRestriction,
  computeHiddenTools,
  EXECUTOR_KEEP_PREFIXES,
  EXECUTOR_KEEP_TOOLS,
  installPromptSurface,
} from './lib/attention-surface.js';
import { installHousekeeping } from './lib/housekeeping.js';
import { resolveConfig } from './lib/config.js';
import { isDelegatedAgent } from './lib/guard.js';

/** Cordis 插件名（Loader 诊断用）。 */
export const name = 'commander-mode-executor-attention';

/**
 * 本行不硬依赖任何服务：配置服务缺失时用 schema 默认值；`agents` 缺失时本行只是不动作。
 */
export const inject = [];

/**
 * 注册执行者注意力面。
 *
 * @param {object} ctx - Cordis 插件上下文（preset scope）。
 * @returns {void}
 */
export function apply(ctx) {
  const fallback = resolveConfig(undefined).options;

  /**
   * 读当前加载期选项（配置行服务可能晚到 / 不存在）。
   *
   * @returns {object} 选项。
   */
  const readOptions = () => {
    try {
      const settings = typeof ctx.get === 'function' ? ctx.get('commanderSettings') : undefined;
      return typeof settings?.options === 'function' ? settings.options() : fallback;
    } catch {
      return fallback;
    }
  };

  /** 已屏蔽过的 agent（每个 agent 只 restrict 一次）。 */
  const restrictedAgents = new WeakSet();

  /**
   * 对一个执行者 agent 应用工具 + prompt 注意力面（`prompt` 由下面的 assemble 监听统一做，
   * 这里只做工具限制；函数名保留 `restrict` 语义）。
   *
   * @param {object} agent - Agent。
   * @returns {void}
   */
  const restrictExecutor = (agent) => {
    if (agent === undefined || agent === null || restrictedAgents.has(agent)) return;
    if (!isDelegatedAgent(agent)) return;
    try {
      const result = applyAttentionRestriction(agent, { options: readOptions(), delegate: true });
      if (result.skipped) return;
      if (!result.applied) {
        ctx.logger?.warn?.('commander-mode: 执行者工具表注意力面未生效（忽略）：%s', result.error ?? 'restrict failed');
        return;
      }
      restrictedAgents.add(agent);
      ctx.logger?.info?.(
        'commander-mode: 执行者工具表已精简 %d 个（跳过未知 %d 个；小组长/子智能体）',
        result.deny.length,
        result.dropped,
      );
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 执行者注意力面失败（忽略）：%o', error);
    }
  };

  // 同一时机要求：必须在 tools.resolve() 之前。实测 agent/created 收不到、pre-step 太晚、
  // user/message 时机不可靠；turn/start 在步骤准备之前，可靠。
  ctx.on('session/event', (session, event) => {
    try {
      if (event?.type !== 'turn/start' && event?.type !== 'user/message') return;
      const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined;
      const agent = typeof agents?.get === 'function' ? agents.get(session?.id) : undefined;
      if (agent !== undefined) restrictExecutor(agent);
    } catch {
      // 观察者失败只影响注意力精简，不影响执行。
    }
  });

  // prompt 侧：专家 preset 没有 devkit 组件时该 section 不存在（替换是无害的 no-op）。
  installPromptSurface(ctx, { readOptions, logger: ctx.logger, isDelegatedAgent });
  // 1.95.0：完成时改名 + 按需压缩（小组长 / 子智能体会被复用，先收拾干净）。
  installHousekeeping({ ctx, logger: ctx.logger });
}

/**
 * 供测试：执行者保留清单与隐藏计算（避免测试直接依赖私有实现）。
 *
 * @param {readonly string[]} names - 该 agent 可见工具名。
 * @returns {string[]} 隐藏清单。
 */
export function hiddenForExecutor(names) {
  return computeHiddenTools(names, { keep: EXECUTOR_KEEP_TOOLS, keepPrefixes: EXECUTOR_KEEP_PREFIXES });
}
