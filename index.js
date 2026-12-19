/**
 * `dsh-commander-mode` —— 「指挥者模式」的**配置行**（profile 顶层）。
 *
 * ## 为什么配置必须活在这一行
 *
 * 模式行（`dsh-commander-mode/agent`）挂在 agent preset 的 `plugins` 里。preset 子行是
 * 运行时挂载的 Cordis fiber，**不在 Loader 的 entry 树里**；而设置页的两条通路
 * （`Config.listConfigs` 与 `settings.describe()`）都读那棵树。实测 dsh 0.2.1-rc.2：
 * 把 `Config` 声明在 preset 子行上时，设置命名空间不可达 —— 设置页卡片静默消失。
 *
 * 所以：
 *
 * - 这一行（**profile 顶层**）持有 `Config`、提供 `commanderSettings` 服务、关掉自动页；
 * - 模式行（`./agent`）通过服务读配置、订阅变更。
 *
 * ## 为什么行 name 必须是**裸包名**
 *
 * `dsh-client-modules` 判定"这个 Loader 行有没有 client 半"时，要求行的 `name` 是
 * **不带 `/` 的裸包说明符**（源码：`exactPackageSpecifier()` 对含 `/` 的说明符返回
 * `undefined`，于是 `resolveMeta()` 直接放弃该行）。所以配置行——也就是要让设置页找到的
 * 那一行——必须写 `name: 'dsh-commander-mode'`，不能写 ``'dsh-commander-mode/host'``。
 *
 * 这个约束是实测撞出来的：Host 侧设置投影全都通了（`status: schema`、volatile 可写、
 * 保存后 profile patch 真的变了），但页面清单里就是没有这个包的 client 半。
 *
 * ## 这一行没有任何工具
 *
 * 它只装配置与服务，不注册工具、不注入 prompt —— 所以不会把能力泄漏到别的模式里。
 *
 *
 * @module dsh-commander-mode
 */

import { Config, resolveConfig } from './lib/config.js';
import { CommanderEventInbox, EVENTS_SERVICE_NAME } from './lib/event-inbox.js';
import { COMMANDER_COMPACTION_SERVICE, createCompactionPolicyService } from './lib/compaction-policy.js';
import { provideSettings } from './lib/settings-service.js';
import { installForcedTeamMode } from './lib/team-mode.js';
import { installTimelineMode } from './lib/timeline-mode.js';
import {
  createStartupRecovery,
  rememberGracefulShutdown,
  snapshotLiveCommanderRoots,
  writeGracefulShutdownMarker,
} from './lib/startup-recovery.js';

/** Cordis 插件名。**必须与 Loader 行 id、设置命名空间、客户端 `SETTINGS_NS` 一致**。 */
export const name = 'commander-mode';

/**
 * 配置 schema。
 *
 * 必须从入口导出：Loader 读模块的 `Config` 导出来决定这一行有没有 schema、以及哪些
 * volatile 字段会出现在设置表单里。
 */
export { Config };

/**
 * 本行**不硬性依赖**任何服务来加载：设置页策略是可选的，`agentTeams` 也由下面的
 * `installForcedTeamMode()` 在运行时探测（缺失时记显式错误日志，而不是让整行不激活 ——
 * 那样用户连设置页都看不到，更难诊断）。
 */
export const inject = [];

/**
 * 注册配置行。
 *
 * @param {object} ctx - Cordis 插件上下文（profile 顶层）。
 * @param {unknown} config - 本行的 `Config`（volatile 字段是引用）。
 */
export function apply(ctx, config) {
  // ① 发布配置服务：模式行靠它读 option / 名册，并订阅 volatile 变化。
  provideSettings(ctx, config);

  // ①.0 指挥链分层压缩策略（1.61.0）：给 `dsh-session-enhance` 用。
  //
  // 三层在同一时刻关心的上下文完全不同——指挥官要留任务清单与待决问题、小组长要留任务书与
  // 文件路径、子智能体要留最近工作现场；用一套阈值与摘要口径会让两头都吃亏。
  // 这是一个**可选**的跨插件服务：会话增强拿不到时用自己的默认值，两边互不依赖也能工作。
  try {
    ctx.provide(COMMANDER_COMPACTION_SERVICE, createCompactionPolicyService());
    ctx.logger?.info?.('commander-mode: 分层压缩策略服务已提供（commanderCompaction）');
  } catch (error) {
    ctx.logger?.warn?.('commander-mode: 分层压缩策略服务注册失败（不影响模式本身）：%o', error);
  }

  // 加载期选项（名册之外的字段；名册随设置页实时变化，由 settings 服务提供）。
  const options = resolveConfig(config).options;

  // ①.6 Worker Session 执行器（0.8.0–6.0.0）—— **7.0.0 起通道下线，7.0.1 起实现已删除**。
  //
  //     用户 2026-11-12 的硬要求：「不能出现这种另辟蹊径开子智能体的方法，需要把这种
  //     指挥官->小组长->小组长的手下 这种分发没问题」，口径明确「连 Worker Session 一起禁」。
  //     7.0.0 先停止注册工具与提供服务；7.0.1 把 `lib/worker-tools.js` /
  //     `lib/worker-sessions.js` 整个删掉（不再有 `commanderWorkers` 服务、不再有
  //     `commander_worker_*` 工具）。账本里的历史 `execution` 字段仍按旧数据读出
  //     （`lib/ledger.js` 的 `sanitizeExecution`），但不再有任何写入方。

  // ①.7 外部事件投递器（1.1.0，默认开）：轮询 `<stateDir>/events/inbox/`，把外部系统
  //     （CI / 告警 / 定时巡检）写来的事件 `steer` 给对应的指挥者会话，空闲会话会被唤醒。
  //     这里**不需要**宿主额外服务就能起来（steer 时才去 ctx.get）；
  //     agents/sessions 缺失时事件留在 inbox，等环境恢复或用户手工处理。
  if (options.eventInbox !== false) {
    try {
      const events = new CommanderEventInbox({
        ctx,
        getOptions: () => resolveConfig(config).options,
        logger: ctx.logger,
      });
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => events.install(), 'commander-mode: external events');
      } else {
        events.install();
      }
      ctx.provide(EVENTS_SERVICE_NAME, events);
      ctx.logger?.info?.('commander-mode: 外部事件投递器就绪（%s）', events.directory());
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 外部事件投递器初始化失败（模式其余部分不受影响）：%o', error);
    }
  }
  // ② 关掉自动生成的设置页：本包自带 client 半（「设置 → 插件 → 指挥者模式」）。
  //    放在可选子级里：没有 settings 服务的部署也要能跑；策略绑在插件自己的 fiber 上，
  //    Loader 重载本行时会一起释放。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['settings'], (settingsCtx) => {
      try {
        settingsCtx.effect(
          () => settingsCtx.settings.configure({ auto: false }, ctx.fiber),
          'commander-mode: settings presentation policy',
        );
      } catch (error) {
        // 关掉自动页失败不是致命问题：最坏情况是设置里多一个自动生成的卡片。
        ctx.logger?.warn?.('commander-mode: 无法关闭自动设置页：%o', error);
      }
    });
  }

  // ③ 智能体团队：指挥官会话**默认启用且不可关闭**（用户 2026-11-12 硬要求）。
  //
  //    DSH 0.2.2-rc.2 把 Agent Teams 改成**按根会话选择**（`team/mode` 事件），新会话默认
  //    关闭；Team 的四个任务工具在关闭时连 schema 都不出现。而「指挥者模式」的三层指挥链
  //    （指挥官 → 小组长 → 子智能体）完全建立在 Team 上 —— 关掉 Team 等于模式失效。
  //
  //    所以这一行（profile 顶层、进程级常驻）做两件事：
  //
  //    1. `agent/created`：根 agent 且会话 preset 是 `commander` → `setEnabled(agent, true)`；
  //    2. `session/event`：指挥官会话出现 `team/mode { enabled: false }` → 立刻重开并记日志。
  //
  //    没有"关闭团队"的配置项：这是硬约束，不是可调选项。
  installForcedTeamMode(ctx);

  // ④.5 时间线：**硬依赖**（用户 2026-12-13 要求"像依赖团队一样"）。
  //
  //    `@deepseek-ai/dsh-timeline` 是可选的全局 bundle，插件不能开关 bundle；能改的是
  //    Loader 条目（`ctx.get('loader').entries()` / `update(id,{disabled:false})`）。
  //    所以这里做三件事：
  //      1. 启动即检查一次；
  //      2. 指挥官 `agent/created` / 切到指挥者模式 / 每回合（节流）复检；
  //      3. 缺失 → error（给可执行修复）；被禁用 → 重开并 info；已启用 → 静默。
  //    细节与运行时依据见 lib/timeline-mode.js。
  installTimelineMode(ctx);

  // ⑤ 5.4.0：宿主启动后的主动恢复（不依赖根会话先有回合、也不依赖官方续跑）。
  //
  //   官方 `session-auto-resume` 只给主会话自己的回合写标记；subagent 会话按设计永不标记。
  //   指挥官把活派给下级后主会话通常已 completed，真正在跑的下级不会把根会话叫醒。
  //   所以本行在启动后延迟扫描 `<stateDir>/restart-recovery-roots.json` 里登记的根会话，
  //   对“被打断 / 仍持有未完成任务”的离线下级直接走 `subagents.sendMessage` 冷恢复；
  //   空目录/服务未就绪会按轮确认重试，不会一次空读就吞掉恢复机会。
  try {
    const startupOptions = resolveConfig(config).options;
    const startupService = (serviceName) => (typeof ctx.get === 'function' ? ctx.get(serviceName) : undefined);
    rememberGracefulShutdown(startupOptions.stateDir);
    // 5.5.0：apply（含热载）时把当前在线的指挥官根快照进索引，不依赖 preset 子行是否已重载。
    try {
      snapshotLiveCommanderRoots({
        getService: startupService,
        stateDir: startupOptions.stateDir,
        logger: ctx.logger,
      });
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 启动时快照根会话失败（忽略）：%o', error);
    }
    const recovery = createStartupRecovery({
      getOptions: () => resolveConfig(config).options,
      getService: startupService,
      logger: ctx.logger,
    });
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => {
        const stop = recovery.start();
        return () => {
          stop();
          // 5.5.0：优雅卸载时先快照在线指挥官根，再写关停时间标记。
          // 事故背景：preset 子行 agent.js 若未重载（只热载了顶层 index.js），turn/start 不会写根索引，
          // 启动扫描就找不到本应恢复的根会话；顶层清理里的快照可以补上这一层。
          try {
            const current = resolveConfig(config).options;
            if (typeof current?.stateDir === 'string') {
              try {
                snapshotLiveCommanderRoots({
                  getService: startupService,
                  stateDir: current.stateDir,
                  logger: ctx.logger,
                });
              } catch (error) {
                ctx.logger?.debug?.('commander-mode: 关停前快照根会话失败（忽略）：%o', error);
              }
              // 5.4.0：记下优雅关停时间，供下次启动判断子级 `aborted/parent` 是关停取消还是主动中断。
              writeGracefulShutdownMarker(current.stateDir);
            }
          } catch {
            // 关停标记/快照失败不影响卸载。
          }
        };
      }, 'commander-mode: startup restart recovery');
    } else {
      recovery.start();
    }
  } catch (error) {
    ctx.logger?.warn?.('commander-mode: 启动恢复初始化失败（忽略）：%o', error);
  }

  ctx.logger?.info?.('commander-mode: 配置行就绪（设置命名空间 commander-mode）');
}
