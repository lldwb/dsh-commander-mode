/**
 * `dsh-commander-mode/agent` —— 「指挥者模式」的**模式行**（agent preset 子行）。
 *
 * ## 它是什么
 *
 * 一个按会话生效的 agent preset 子行，把该会话的 agent 变成**指挥者**：接到任务先分析
 * 与侦察（只读），然后规划与拆分，**停下来让用户确认计划**，再把执行派给子代理；
 * 自己不动手写文件、不跑命令，遇到分歧或不确定就回头问用户。
 *
 * ## 派发通道（7.0.0：指挥官只有一条）
 *
 * 1. **建小组长**（唯一通道）：`subagent` / `subagent_fork` 建人 + `send_message` 派活/续做
 *    + `team_task_*` 管板 + `list_agents` 读状态；`interrupt_agent` 纠偏。
 * 2. **小组长的通道**（L1→L2）：名册生成的 `subagent_<id>` 一次性专家、`workflow` 扇出、
 *    再开下级 —— 由**小组长自己**调用，指挥官调用会被硬门禁拒绝。
 *
 * 7.0.0 起 `workflow` / 名册一次性专家 / Worker Session 都不是指挥官的通道（用户硬要求
 * 「不能另辟蹊径开子智能体」，口径明确「连 Worker Session 一起禁」）。见 `lib/guard.js`
 * 的 `evaluateCommanderChannels()`。
 *
 * ## 本行不持有配置
 *
 * 配置在另一个行里：包根的 `index.js`（profile 顶层，行 id = `commander-mode` =
 * 设置命名空间）。原因见 `lib/settings-service.js` 的模块注释：preset 子行不在 Loader 的
 * entry 树里，声明在这一行上的 `Config` 设置页看不到。
 *
 * 所以本行通过 `commanderSettings` 服务读配置；**服务缺失时用默认值降级**（例如有人把
 * 这个出口当普通插件挂进别的 preset），绝不因为拿不到配置就不激活。
 *
 * ## 模式是怎么表达的
 *
 * 一段 system-prompt section，文本在**每次组装时重新计算**。协议每一步都在场；名册也实时
 * 读服务，所以设置页保存后，**新会话**立刻看到新的 specialist 工具。
 *
 * ## 边界说明（重要）
 *
 * 「指挥者不执行操作」有**两道**保障：协议（每轮重述）+ 门禁（`tools/pre-execute`
 * waterfall 确定性地拒绝 `write` / `edit` / `pwsh` / `bash` / `job_kill` /
 * `plugin_manager`，拒绝理由就是纠正指令）。
 *
 * ## 三层指挥链门禁（3.0.0）
 *
 * 在同一个 `tools/pre-execute` 上再加三条**只对指挥官**生效的门禁（`delegationHierarchy`
 * 可关）：`team_task_update` 的 claim/release/complete/reopen/set_dependencies、
 * `commander_ticket_update` 的六态回报、以及 `subagent_<id>` / `subagent` / `subagent_fork`
 * —— 它们都属于小组长。拒绝理由按 agent 实际可用的工具生成，读不到身份一律放行。
 * 判定逻辑在 `lib/guard.js`，这里只负责接线与顺序。
 *
 * ## 7.0.0：派发通道硬门禁（用户硬要求，不可配置、无开关）
 *
 * 用户 2026-11-12 原话：「不能出现这种另辟蹊径开子智能体的方法，需要把这种指挥官->小组长->
 * 小组长的手下 这种分发没问题」，口径明确「连 Worker Session 一起禁」。所以：
 *
 * - 指挥官的**唯一**派发通道是「建小组长」：`subagent` / `subagent_fork` 建人、
 *   `send_message` 派活/续做、`team_task_*` 管板、`list_agents` 读状态、`interrupt_agent` 纠偏；
 * - `workflow`、名册生成的一次性专家（`subagent_<id>`）、`commander_worker_*` 对指挥官
 *   **一律拒绝**（`evaluateCommanderChannels`，在层级门禁**之前无条件**执行，
 *   `delegationHierarchy: false` 也拦）；
 * - **不再注册**四个 `commander_worker_*` 工具（Worker Session 通道下线）；**7.0.1 起
 *   Worker Session 的实现代码已从仓库删除**（`lib/worker-tools.js` /
 *   `lib/worker-sessions.js`），账本里的历史 `execution` 字段仅按旧数据读出；
 * - 小组长 / 子智能体不受限：它们派自己的手下（含 `workflow` / 名册专家）是 L1→L2。
 *
 * 拒绝理由带「需要小组长 / 小组长失败」的恢复阶梯（建人 → 冷恢复 → 纠偏或换人接管 →
 * blocked 上报），并明确「任何一步都不许换通道」。
 *
 * ## 结算同步（0.4.0）
 *
 * 「任务完成了但任务板 / 计划清单 / 团队状态没同步」是长会话里最贵的一种失误：用户看到的
 * 进度是过期的。这里用两条**确定性**通道兜住，而不是只靠协议：
 *
 * - `systemPrompt.context`：每轮运行时上下文里的「指挥者·同步看板」，给出任务板 / 计划清单 /
 *   团队状态的实时快照，有未同步项时带纠正指令（**事前**）。
 * - `agent/turn-stopping`：回合即将结束仍有未同步项时注入一次提醒（**事后**，每回合一次）。
 *
 * 两条都只对指挥者生效；teammate 通过 `isDelegatedAgent` 排除。逻辑在 `lib/sync.js`。
 *
 * ## 工单与计划授权（0.6.0）
 *
 * 借鉴 Super-agent 原型的 Ticket / Mandate / Assignment / Report 形状，把"派活"变成有状态、
 * 可审计的工单：
 *
 * - 三个工单工具（`lib/ticket-tools.js`）读写配置行提供的 `commanderLedger` 服务；
 * - `tools/pre-execute` 在 `lib/guard.js` 的执行门禁之后再加一道**派发门禁**
 *   （`lib/dispatch-gate.js`）：没有计划授权 / 不带工单 / 旧授权工单 → 确定性拒绝；
 * - `tools/post-execute` 观测计划确认（记录 Mandate）、执行者 `STATUS:` 回报、派发结算；
 * - `systemPrompt.context` 追加「指挥者·工单看板」（`lib/tickets.js` 的纯函数渲染）。
 *
 * 所有新增能力都可配置关闭（`ledger:false` 回退 0.5.0 行为），失败一律降级为 warning。
 *
 * 同样是为了 teammate：preset scope 是共享的，所以在这个 scope 上注册的 prompt section
 * 也会进 teammate 的系统提示（实测 0.3.x 就是这样 —— 执行者被灌了整份"你不执行操作"）。
 * 0.4.0 起 section 的 text 按 agent 判定，子级一律返回空串：既省 token，也不再和它们的人设打架。
 *
 * 为什么不把工具从 preset 里裁掉：队友通过 `agentPresets.composeFrom()` 加入**父会话的
 * 同一个 preset scope**，裁剪会连它们一起废掉（per-child 的工具限制只能收紧、不能扩展）。
 * 而 specialist 走**独立 preset**（`lib/specialists.js`），根本看不到指挥者协议。
 *
 * @module dsh-commander-mode/agent
 */

import { randomUUID } from 'node:crypto';

import {
  DEFAULT_BLOCKED_TOOLS,
  agentToolNames,
  evaluateBoardWrite,
  evaluateAskAfterInvestigation,
  evaluateOneQuestionAtATime,
  evaluateCcDelegation,
  evaluateCcExecution,
  evaluateCommanderChannels,
  evaluateDuplicateLead,
  evaluatePreExecute,
  evaluatePollingGuard,
  evaluateTicketSettle,
  evaluateTicketWrite,
  evaluateWaitForbidden,
  hasUsableDispatchChannel,
  isDelegatedAgent,
  isSpecialistDispatchTool,
  extractLeadRole,
  STATE_POLL_TOOLS,
} from './lib/guard.js';
import {
  evaluateDispatchGate,
  isNewWorkTool,
  sessionIdOf,
  ticketFromDispatchArgs,
} from './lib/dispatch-gate.js';
import { resolveConfig } from './lib/config.js';
import {
  applyAttentionRestriction,
  installPromptSurface,
} from './lib/attention-surface.js';
import { installHousekeeping } from './lib/housekeeping.js';
import {
  COMMANDER_PROTOCOL,
  SKILL_DESCRIPTION,
  SKILL_NAME,
  SKILL_WHEN_TO_USE,
  renderCcLeadBrief,
  renderModeOpening,
} from './lib/protocol.js';
// 7.26.0：同一个模式行被两个 preset 复用（指挥者 / 指挥者 · CC 模式），
// 靠会话头的 preset id 判断当前变体（见 `lib/mode-variant.js` 的注释）。
import { delegationVariantOf } from './lib/mode-variant.js';
import { GENERIC_OWNER_NAMES } from './lib/owner-names.js';
import {
  createBranchRegistry,
  estimateSubtreeSize,
  LIST_AGENTS_NODE_BUDGET,
  evaluateBranchLimit,
  evaluateBranchLimitUnavailable,
  evaluateOverLimitMessage,
  countDirectChildrenFromRows,
  renderQuotaExhaustedNotice,
  DEFAULT_MAX_LEADS,
  DEFAULT_MAX_SUBAGENTS_PER_LEAD,
} from './lib/branch-limits.js';
import {
  BRANCH_SEED_FAILURE_COOLDOWN_MS,
  BRANCH_SEED_TIMEOUT_MS,
  LIST_DESCENDANTS_TIMEOUT_MS,
  isSlowSession,
  markSlowSession,
  withTimeout,
} from './lib/with-timeout.js';
import { buildTicketTools, ticketReportTool } from './lib/ticket-tools.js';
import { createWorkflowTool } from './lib/workflow-tool.js';
import { resolveRootSessionId } from './lib/root-session.js';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  BRANCH_LEDGER_FILE,
  emptyBranchLedger,
  loadBranchLedger,
  bumpQuota,
  quotaOf,
  raiseBase,
  refundQuota,
  saveBranchLedger,
} from './lib/branch-ledger.js';
import {
  blockedEntryOf,
  blockedLeadsPathFor,
  consumeBlocked,
  emptyBlockedLeads,
  loadBlockedLeads,
  markBlocked,
  saveBlockedLeads,
} from './lib/blocked-leads.js';
import { resolveLedgerFile } from './lib/ledger.js';

/**
 * 1.99.7：**额度账本必须是模块级单例**。
 *
 * 现场（真机探针）：同一个进程里 `apply()` 会被调用**两次**（顶层 `commander-mode` 行
 * 与 preset 里的 `dsh-commander-mode/agent` 行各挂一次）。如果账本状态放在 `apply` 的闭包里，
 * 就是**两套内存账本**：两边各自从磁盘加载、各自 bump、**后写的覆盖前写的**。
 * 真机表现就是「内存里 count=2，落盘却只有 1」——重启后少算 1 个额度。
 *
 * 所以放到模块级：同进程的所有实例共用同一份（按账本文件路径分区）。
 * 模块本身按 URL 加载一次，`apply` 跑几次都只有这一份。
 *
 * @type {Map<string, object>}
 */
const SHARED_BRANCH_LEDGERS = new Map();
import { createUserStopRegistry, isUserStop } from './lib/user-stop.js';
import { detectRepeatedReminders, renderNormsDigest } from './lib/norms.js';
import { liveSessionsByName, planOwnerBackfill } from './lib/owner-backfill.js';
import {
  DEFAULT_TASK_ADVISOR,
  adviceGate,
  callFingerprint,
  detectFalseResult,
  detectRepeatFailure,
  detectScopeCreep,
  detectWaitCompleted,
  renderCorrection,
  shouldReview,
} from './lib/task-advisor.js';
import { DEGENERATION_FIRE_LIMIT, DEGENERATION_FIRE_WINDOW_MS, DegenerationTracker, buildDegenerationNotice } from './lib/degeneration-guard.js';
import { renderPendingNotices, shouldQueueNotice, takePendingForRedelivery } from './lib/pending-notices.js';
import { createColdWaker, handleSettlement, parseSettlement, steerParent } from './lib/wake-chain.js';
import { buildInFlightAdvisory } from './lib/in-flight-advisory.js';
import { createTeamBoardBridge } from './lib/team-board-bridge.js';
import { installSpecialist, outputText, MAX_RESULT_CHARS } from './lib/specialists.js';
import { findPlanQuestion, isPlanConfirmed, parseReportStatus, planHash } from './lib/tickets.js';
// 9.0.0：任务登记册的纯谓词（派发失败结算等分支要判断"是不是已经终态"）。
import { isTerminalTask } from './lib/task-register.js';
// 9.0.0：任务登记册上下文取代旧的「结算同步看板」；监督器取代停滞看门狗。
import { TASK_CONTEXT_NAME, TASK_CONTEXT_ORDER } from './lib/task-context.js';
import { buildMigrationNotice } from './lib/task-recovery.js';
import { TaskSupervisor } from './lib/supervisor.js';
import { renderExecutorBoard } from './lib/sync.js';
// 7.28.0 重启后续做：识别离线可续做下级，提示先复用而不是新开。
import {
  renderRebootResumeNotice,
  snapshotChildren,
} from './lib/reboot-resume.js';
// 谷峰暂停后续做：识别「被高峰暂停打断」的下级，提示它们会自己恢复、别当失败重派。
import {
  collectOffpeakPaused,
  isOffpeakPausedSession,
  renderOffpeakPausedNotice,
} from './lib/offpeak-paused.js';

/** Cordis 插件名（Loader 诊断用）。 */
export const name = 'commander-mode-agent';

/**
 * 本行缺了就干不了活的服务：没有 `systemPrompt` 就没有模式本身。
 *
 * `commanderSettings` / `tools` / `subagents` / `agentPresets` / `skills` 都是**可选**的
 * （各自用 `ctx.inject` 接线），所以精简部署里模式照样成立，只是少一条通道。
 */
export const inject = ['systemPrompt'];

/**
 * prompt section 的落位：plan 策略（500）与 team 策略（600）之后、工具指导块之前。
 */
export const SECTION_ORDER = 650;

/** prompt section 名。 */
export const SECTION_NAME = 'commander:mode';

/**
 * 拿不到配置行服务时的默认选项。
 *
 * 用 `resolveConfig(undefined)` 而不是手抄一份，保证默认值与 schema 一致。
 */
export const FALLBACK_OPTIONS = Object.freeze(resolveConfig(undefined).options);

/**
 * 注册模式行。
 *
 * @param {object} ctx - Cordis 插件上下文（preset scope）。
 */
export function apply(ctx) {
  // ---------------------------------------------------------- 配置服务 ---

  /**
   * 取配置服务（可能晚到、也可能不存在）。
   *
   * @returns {object | undefined} `commanderSettings` 实例。
   */
  const readSettings = () => {
    try {
      return typeof ctx.get === 'function' ? ctx.get('commanderSettings') : undefined;
    } catch {
      return undefined;
    }
  };

  /** 当前加载期选项（服务缺失时用默认值）。 */
  const readOptions = () => {
    try {
      return readSettings()?.options?.() ?? FALLBACK_OPTIONS;
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 读取配置失败，改用默认值：%o', error);
      return FALLBACK_OPTIONS;
    }
  };

  // ------------------------------------------------ prompt 注意力面 ---
  //
  // 只对**指挥者根会话**生效（小组长 / 子智能体共享 preset scope，必须保留完整提示）：
  // - devkit 的《工作区约定》约 9.5 万字符，对「判断与调度」是纯噪声 → 换成一段精简备忘；
  // - 被隐藏工具的 guidance 段落一并摘掉（否则提示词会教模型去用看不见的工具）。
  // 可用 `attention.leanPrompt: false` 关掉。
  try {
    installPromptSurface(ctx, {
      readOptions,
      logger: ctx.logger,
      isDelegatedAgent,
    });
  } catch (error) {
    ctx.logger?.warn?.('commander-mode: 安装 prompt 注意力面失败（忽略）：%o', error);
  }

  // 1.95.0：小组长 / 子智能体完成时收尾（改名 + 按需压缩）。同一 preset 内一层足够；
  // 专家 preset（L2）由 `executor.js` 另外安装。
  try {
    installHousekeeping({ ctx, logger: ctx.logger });
  } catch (error) {
    ctx.logger?.warn?.('commander-mode: 安装完成时收尾失败（忽略）：%o', error);
  }

  /**
   * 已**成功安装**的 specialist 名册快照。
   *
   * 协议里点名工具之前必须先确认工具真的在：名册里有、但 preset/工具注册失败的条目必须
   * 被排除 —— 否则模型会照着协议去调一个不存在的工具，当场卡住。
   */
  let installedRoster = [];

  /**
   * 取一个可选服务（可能还没被别的行提供，也可能这个部署里根本没有）。
   *
   * @param {string} name - 服务名。
   * @returns {object | undefined} 服务实例。
   */
  const getService = (name) => {
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : undefined;
    } catch {
      return undefined;
    }
  };

  /**
   * 工单 → 共享任务板的投影器（1.2.0 B）。
   *
   * 无状态；没有 Agent Teams 服务 / 当前 agent 不是成员时所有方法返回 undefined，
   * 行为与 1.1.x 完全一致。
   */
  const teamBridge = createTeamBoardBridge({ getService, logger: ctx.logger });

  /**
   * D 门禁用的任务板适配器：只有当前 agent 真的能用 Agent Teams 时才返回。
   *
   * @param {object | undefined} agent - 指挥者 agent。
   * @returns {{ getTask: (taskId: string) => object | undefined } | undefined} 适配器。
   */
  const teamBoardFor = (agent) => {
    if (agent === undefined || agent === null || teamBridge.available(agent) === undefined) return undefined;
    return { getTask: (taskId) => teamBridge.readTask(agent, taskId) };
  };

  /**
   * 是否启用投影（配置 `teamTaskProjection`，默认开）。
   *
   * @returns {boolean} 是否启用。
   */
  const projectionEnabled = () => {
    try {
      return readOptions().teamTaskProjection !== false;
    } catch {
      return true;
    }
  };

  /**
   * 把某条任务同步到共享任务板（尽力而为，失败只记日志）。
   *
   * 用在所有任务状态变化点：派发记账、后台结算、失败回报。
   * 工单工具（create/update）自己在工具层同步，不需要经过这里。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {string} taskId - 任务 id。
   * @returns {void}
   */
  const syncTaskMirror = (agent, taskId) => {
    try {
      if (!projectionEnabled()) return;
      if (typeof taskId !== 'string' || taskId === '') return;
      const ledger = getLedger();
      const sessionId = sessionIdOf(agent);
      if (ledger === undefined || sessionId === undefined) return;
      const task = ledger.getTask(taskId, sessionId, { allowMissing: true });
      if (task === null) return;
      void teamBridge.syncProjection(agent, task).then((projected) => {
        if (projected === undefined) return;
        const record = ledger.getTask(taskId, sessionId, { allowMissing: true });
        const mapped = record?.sources?.boardTaskId ?? null;
        if (record !== null && mapped !== projected.taskId) {
          try {
            ledger.attachBoardSource(taskId, sessionId, { boardTaskId: projected.taskId, boardRevision: 0 });
          } catch {
            // 映射写失败不影响投影本身；下次同步会重试。
          }
        }
      }).catch((error) => {
        ctx.logger?.debug?.('commander-mode: 同步共享任务板失败：%o', error);
      });
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 触发共享任务板同步失败：%o', error);
    }
  };



  // -------------------------------------------- 任务登记册与监督器（9.0.0） ---

  //
  // 为什么需要这一块：「任务状态靠模型记忆」在长会话里必然失效——实测 52 小时 / 127 回合的
  // 会话里，任务板在动、计划清单停更 100 分钟，用户亲口问「进度怎么不同步」；宿主重启后
  // 纯内存的看板账本整段归零，检测静默失效。
  //
  // 9.0.0 起换成两层**确定性**设施：
  //
  // 1. **任务登记册**（`commander_ticket_*` 工具 + 账本 schemaVersion 2）：任务状态、owner、
  //    证据、下一步、依赖都落盘，跨回合 / 压缩 / 重启仍在；每一步由 `systemPrompt.context`
  //    渲染成登记册摘要。
  // 2. **监督器**（`lib/supervisor.js`）：按 12 条规则主动催办停滞任务、冷唤醒空闲 owner、
  //    合并等人摘要、空闲有活时续跑、检查证据、给出 goal 建议。
  //
  // 两者都**只对指挥者本人**生效：小组长 / 子智能体走同一个 preset scope（`composeFrom`），
  // 所以必须用 `isDelegatedAgent` 区分，否则会给执行者注入"你该去推进任务"的噪声。

  /** 监督器：任务登记册的执行器（9.0.0）。 */
  // 1.62.0：用户主动停止的记录表。用户点了停止，看门狗与提醒就**不许**再动作
  // （用户原话：用户触发的停止不能调用指挥官的看门狗）。判据见 lib/user-stop.js。
  const userStops = createUserStopRegistry();

  const supervisor = new TaskSupervisor({
    getService,
    logger: ctx.logger,
    // 用户刚停手 → 监督器本轮不评估、不唤醒、不发提醒。
    isUserQuiet: (sessionId) => userStops.isQuiet(sessionId),
    // 1.82.0：**本次启动以来用户还没说过话 → 同样静默**。
    // 用户硬要求「重启后除非用户唤醒否则不要出现看门狗」：3 分钟的启动窗口不够——
    // 用户可能重启后很久才回来看会话，那时窗口早过了，监督器又会自己催办。
    // 判据换成"用户说过话没有"，重启后内存态为空 = 一直静默，直到用户开口。
    isSessionDormant: (sessionId) => typeof sessionId === 'string' && !userActivated.has(sessionId),
  });

  // 1.68.1：执行类工具的**工具表屏蔽**改在「指挥者自己的 agent scope」上做。
  //
  // 1.67.0 的第一版把 `ctx.tools.restrict()` 放在本插件（preset 子行）的 ctx 上，那是**整个模式
  // 共享的 scope**——小组长与子智能体走同一个 preset scope，会被一起摘掉执行工具。
  // 而小组长/子智能体**必须**能执行（会话 8aa0c69b 里多个 subagent 会话就在调 `ssh_exec`），
  // 摘掉它们等于把执行通道整个掐死。
  //
  // 正确层次：`restrict` 要作用在**单个 agent 的 scope**（运行时报错文案也写明
  // 「requires a scoped context (agent.ctx)」）。所以改成在 `agent/created` 里对
  // **非委派 agent（指挥者本人）**调用 `agent.ctx.tools.restrict({ deny })`。
  //
  // 现场（会话 8ec2b056，用户原话）：「我已经确认：我（根会话）有 ssh_* 工具，可以代跑探测。
  // 但按指挥者纪律我不能自己执行——那属于『执行操作』，必须派给小组长。这就形成一个真实矛盾。」
  // 根因是 `blockedTools` 只在 `tools/pre-execute` 拒绝调用、工具照旧出现在工具表里；
  // 屏蔽到"看不见"才能消掉这个矛盾，但**只能屏蔽指挥者自己**。

  /** 已经屏蔽过的 agent（避免重复 restrict；一个 agent 只挂一次）。 */
  const restrictedAgents = new WeakSet();

  /**
   * 给**任意 agent** 应用注意力工具面（root 与 delegated 两套保留清单）。
   *
   * - 指挥官：保留判断/调度/只读侦察工具，其余摘掉，并叠加 `blockedTools`（执行边界）；
   * - 小组长 / 子智能体：用执行者保留清单（读写/命令/Office/git/annex/情境包/devkit），
   *   **不叠加** `blockedTools`——它们是干活的。
   *
   * @param {object} agent - agent 实例（必须带 `ctx`，否则跳过）。
   * @returns {void}
   */
  function restrictExecutorToolsFor(agent) {
    try {
      if (agent === undefined || agent === null) return;
      if (restrictedAgents.has(agent)) return;
      const delegate = isDelegatedAgent(agent) === true;
      const result = applyAttentionRestriction(agent, { options: readOptions(), delegate });
      if (result.skipped) return;
      if (!result.applied) {
        ctx.logger?.warn?.(
          'commander-mode: %s工具表注意力面未生效（忽略）：%s',
          delegate ? '执行者' : '指挥官',
          result.error ?? 'restrict() failed',
        );
        return;
      }
      restrictedAgents.add(agent);
      ctx.logger?.info?.(
        delegate
          ? 'commander-mode: 执行者（小组长/子智能体）工具表已精简 %d 个（跳过未知 %d 个）'
          : 'commander-mode: 已从**指挥者本人**的工具表屏蔽 %d 个工具（跳过未知 %d 个）',
        result.deny.length,
        result.dropped,
      );
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 工具表屏蔽失败，退回执行期拒绝：%o', error);
    }
  }

  /**
   * 被跟踪的会话（只用于**被委派 agent** 的通知补投；指挥官由监督器负责）。
   *
   * 为什么还留着它：运行时 `notifySettlement()` 在父级回合不在跑时会静默丢弃完成通知
   * （实测 `9fbe2191` 小组长 6 个子智能体只收到 2 个），7.19.0 的队列 + 这里的唤醒是
   * 让"通知链不断"的兜底——它不属于任务规则，所以留在接线层。
   */
  const watchedSessions = new Map();

  /**
   * 判断一个 agent 此刻是否空闲。
   *
   * 优先用运行时自己的 `status`（运行时在 `notifySettlement` 里就用 `parent.status === 'idle'`
   * 决定投递方式，所以这个字段可靠）；读不到时保守地认为"不空闲"，宁可不叫也不打断。
   *
   * @param {object} agent - agent。
   * @returns {boolean} 是否空闲。
   */
  function isAgentIdle(agent) {
    try {
      const status = agent?.status;
      if (typeof status === 'string') return status === 'idle';
      return false;
    } catch {
      return false;
    }
  }

  /**
   * 给**被委派**的 agent 补投"送不到的结算通知"（7.19.0 / 7.20.0 的既有语义）。
   *
   * 指挥官不走这里：它的待办由监督器按任务规则处理；这里只解决"小组长空闲 → 运行时静默
   * 丢弃通知 → 整棵树停摆"这个链路缺陷。谷峰「高峰暂停」期间跳过（暂停是故意的）。
   *
   * @returns {Promise<void>} 检查完成。
   */
  async function wakeDelegatedNotices() {
    for (const [sessionId, entry] of watchedSessions) {
      try {
        const agent = entry.agent;
        if (agent === undefined) {
          watchedSessions.delete(sessionId);
          continue;
        }
        if (!isDelegatedAgent(agent)) continue;
        if (isAgentIdle(agent) === false) continue;
        const pending = countPendingNotices(sessionId);
        if (pending <= 0) continue;
        if (await isSessionOffpeakPausedFor(sessionId)) continue;
        const woke = steerParent(
          agent,
          [
            `【通知补投】你有 ${pending} 条子智能体结算通知送不到（运行时在父级空闲时会静默丢弃）。`,
            '现在已唤醒你：请核对这些子智能体的产物与结论，继续推进；该结算就结算、该回报就回报。',
          ].join('\n'),
          `通知补投：${pending} 条`,
        );
        if (woke) ctx.logger?.info?.('commander-mode: 唤醒小组长补投 %d 条通知（会话 %s）', pending, sessionId);
      } catch (error) {
        ctx.logger?.debug?.('commander-mode: 通知补投检查失败：%o', error);
      }
    }
  }

  /**
   * 数一数某会话的待投递结算通知（7.20.0，只看条数不清空）。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {number} 条数。
   */
  function countPendingNotices(sessionId) {
    try {
      const service = getLedger();
      if (service === undefined || typeof service.peekPendingNotices !== 'function') return 0;
      return service.peekPendingNotices(sessionId).length;
    } catch {
      return 0;
    }
  }



  // 监督器巡检：间隔来自 `supervisor.intervalMs`（默认 30 秒；加载期配置）。
  // 与「不要定期检查进度」不冲突：那条禁的是 agent 自己轮询；这里是插件在
  // "无回合 + 有可推进任务 / 有停滞任务 / 有等人项"时投递**一次**唤醒（像 CI 告警），
  // 是否真的投递由监督器规则 + 冷却窗口决定。
  const supervisorIntervalMs = (() => {
    try {
      const value = Number(readOptions().supervisor?.intervalMs);
      return Number.isSafeInteger(value) && value >= 5000 ? value : 30_000;
    } catch {
      return 30_000;
    }
  })();
  const supervisorTimer = setInterval(() => { void supervisor.tick(); }, supervisorIntervalMs);
  if (typeof supervisorTimer?.unref === 'function') supervisorTimer.unref();
  // 通知补投是独立的小循环（被委派 agent 的通知链保底，不属于任务规则）。
  const noticeTimer = setInterval(() => { void wakeDelegatedNotices(); }, 60 * 1000);
  if (typeof noticeTimer?.unref === 'function') noticeTimer.unref();
  ctx.on('dispose', () => {
    if (supervisorTimer !== undefined) clearInterval(supervisorTimer);
    if (noticeTimer !== undefined) clearInterval(noticeTimer);
    supervisor.dispose();
    degenerationTrackers.clear();
    degenerationFires.clear();
  });

  /** 已经提醒过的回合（`sessionId:turn`）；只需要覆盖还可能在收尾的轮次。 */
  const nudgedTurns = new Set();

  /**
   * 每个会话"连续查状态"的计数（7.13.0）。
   *
   * 只记**连续**次数：一调用非查询类工具就清零。用它把"查一次然后去干活"（正常）
   * 和"连着查好几次不干活"（轮询）分开——后者是 `wait_agent` 被禁之后最常见的绕过形式。
   */
  const statePollCounts = new Map();

  /**
   * 团队成员的**缓存快照**（6.0.0）。
   *
   * DSH 0.2.2-rc.2 移除了同步的 `agentTeams.listMembers()` 名册 API：成员现在就是
   * subagent 树里的可续做子代理，唯一的读取入口是**异步**的
   * `ctx.subagents.listDescendants(rootSessionId)`。而 `systemPrompt.context` 是**同步**
   * 文本渲染，所以这里用「异步刷新 + 同步读缓存」：
   *
   * - `refreshTeamMembers()` 在异步位置（`tools/post-execute` / 定时器）刷新快照；
   * - `readExecutorMembers()` / `readChildSnapshot()` 只读最近一份快照并顺手触发一次后台刷新。
   *
   * 快照过期最多让看板少报一次状态，不会给出错误结论（判定只会在证据充分时报）。
   */
  const teamMembers = new WeakMap();
  const TEAM_MEMBERS_MAX_AGE_MS = 15000;

  /**
   * 「可续做下级」的离线/在线快照（7.28.0 重启后续做）。
   *
   * 与 `teamMembers` 用**同一次** `listDescendants()` 结果算出，只是分组口径不同：
   * 那边要 name/status 给看板，这边要 id/name 给"先复用别新开"的提示。
   * 同样是「异步刷新 + 同步读缓存」。
   */
  const childSnapshot = new WeakMap();

  /** 「被谷峰暂停」判定缓存：子会话 id → `{ paused, at }`（避免每轮重读整份日志）。 */
  const offpeakPausedCache = new Map();

  /** 谷峰暂停判定的缓存有效期。 */
  const OFFPEAK_READ_TTL_MS = 60 * 1000;

  /**
   * 某个会话自己是否正被谷峰「高峰暂停」挡着（看门狗用）。
   *
   * 读不到 `sessionQuery` / 日志时按「不是暂停」处理：宁可让看门狗按原逻辑走，
   * 也不要因为一次读失败就永远不唤醒指挥官。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {Promise<boolean>} 被谷峰暂停则 true。
   */
  const isSessionOffpeakPausedFor = async (sessionId) => {
    const sessionQuery = getService('sessionQuery');
    if (sessionQuery === undefined || typeof sessionQuery.readSession !== 'function') return false;
    return isOffpeakPausedSession({
      sessionId,
      readSession: (id) => sessionQuery.readSession(id),
      cache: offpeakPausedCache,
      ttlMs: OFFPEAK_READ_TTL_MS,
    });
  };

  /** 触发一次后台刷新（同一 agent 不并发刷新）。 */
  const refreshingTeams = new WeakSet();

  /**
   * 找出「被谷峰高峰暂停打断」的直接下级（`aborted + hook + offpeak-pause`）。
   *
   * 只读最近一份日志的最后一个 `turn/end`；每条结果按会话 id 缓存 `OFFPEAK_READ_TTL_MS`，
   * 避免每 15 秒把每个子会话整份读一遍。读不到（没有 sessionQuery / 日志损坏）按
   * "不是暂停"处理——宁可少提示一次，也不要把正常下级误报成暂停。
   *
   * @param {any[]} rows - `subagents.listDescendants()` 的结果。
   * @returns {Promise<{ id: string, name: string }[]>} 被暂停的下级。
   */
  const readOffpeakPausedChildren = async (rows) => {
    const sessionQuery = getService('sessionQuery');
    if (sessionQuery === undefined || typeof sessionQuery.readSession !== 'function') return [];
    return collectOffpeakPaused({
      rows,
      readSession: (id) => sessionQuery.readSession(id),
      cache: offpeakPausedCache,
      ttlMs: OFFPEAK_READ_TTL_MS
    });
  };

  /**
   * 只读**直属下级**目录（1.99.4）：一次 `observeSession(root)`，不递归。
   *
   * `subagents.listDescendants()` 会对树里**每个节点**各做一次 `observeSession`；
   * 而快照只需要 L1 小组长，所以大树场景改走这条：**只读根会话一次**，
   * 取 `projections.values.subagentCatalog`（与运行时 `listChildren()` 同源）。
   *
   * 读不到时返回 `undefined`（调用方按"未知"处理，不当作"没有下级"）。
   *
   * @param {string} sessionId - 父会话 id。
   * @returns {Promise<object[] | undefined>} 直属下级行（形状与 `listDescendants` 的 child 行兼容）。
   */
  const readDirectChildrenCatalog = async (sessionId) => {
    const query = getService('sessionQuery');
    if (query === undefined || typeof query.observeSession !== 'function') return undefined;
    let observation;
    try {
      observation = await query.observeSession(sessionId);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 读取直属下级目录失败（按未知处理）：%o', error);
      return undefined;
    }
    try {
      const entries = observation?.projections?.values?.subagentCatalog;
      if (!Array.isArray(entries)) return undefined;
      // 归一成与 `listDescendants()` 一致的行形状，好让下游（成员映射 / 可续做分组）不用分支。
      return entries
        .filter((row) => row !== null && typeof row === 'object')
        .map((row) => ({
          id: typeof row.sessionId === 'string' ? row.sessionId : row.id,
          kind: 'child',
          parentId: sessionId,
          depth: 1,
          path: typeof row.name === 'string' ? row.name : undefined,
          activity: row.status === 'running' ? 'running' : 'inactive',
        }));
    } finally {
      try {
        observation?.[Symbol.dispose]?.();
      } catch {
        // 观测释放失败不影响快照。
      }
    }
  };

  /**
   * 异步刷新某个指挥者的团队成员快照。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {Promise<void>} 刷新完成（失败静默，按"未知"处理）。
   */
  const refreshTeamMembers = async (agent) => {
    const subagents = getService('subagents');
    if (subagents === undefined || typeof subagents.listDescendants !== 'function') return;
    if (refreshingTeams.has(agent)) return;
    const sessionId = sessionIdOf(agent);
    if (sessionId === undefined) return;
    refreshingTeams.add(agent);
    try {
      // 1.99.4：**超大树的快照不要走全树遍历**。
      //
      // 这个修复和 `list_agents` 是同一个病根：`listDescendants` 逐节点 `observeSession`，
      // 325 个节点时 p50 518 秒。它是后台刷新（不阻塞回合），但每 15 秒重复一次同样昂贵，
      // 而且会把 `refreshingTeams` 占住——用户真正需要快照时反而拿不到新的。
      //
      // 超预算时降级为「只读直属下级」：`sessionQuery.observeSession(root)` **只读一次**，
      // 拿到的 `subagentCatalog` 恰好就是 L1 小组长（快照本来就只展示这一层）。
      const estimate = estimateSubtreeSize(branchRegistry, sessionId);
      let rows;
      if (estimate.total > LIST_AGENTS_NODE_BUDGET) {
        rows = await readDirectChildrenCatalog(sessionId);
      } else {
        rows = await subagents.listDescendants(sessionId);
      }
      const members = (Array.isArray(rows) ? rows : [])
        .filter((row) => row !== null && typeof row === 'object' && row.kind === 'child')
        .map((row) => ({
          // `list_agents` 的名字就是相对根的完整路径（`reviewer/checker`）；无名历史用 Session id。
          name: typeof row.path === 'string' && row.path !== '' ? row.path : String(row.id ?? ''),
          status: row.activity === 'running' ? 'running' : 'inactive',
          role: 'member',
          depth: typeof row.depth === 'number' ? row.depth : 1,
        }));
      teamMembers.set(agent, { members, at: Date.now() });
      // 7.28.0：顺手算"可续做下级的离线/在线分组"（重启后用它们复用，而不是新开）。
      // 谷峰暂停：再算一组「被高峰暂停打断」的下级（会自己恢复，别当失败重派）。
      const paused = await readOffpeakPausedChildren(rows);
      // 诊断出口：自动化验证 / 控制台排查「哪些下级被谷峰暂停」。
      try {
        globalThis.__commanderOffpeakPaused = {
          sessionId,
          paused,
          at: Date.now()
        };
      } catch {
        // 诊断失败不影响业务。
      }
      childSnapshot.set(agent, {
        ...snapshotChildren(rows, (id) => getService('agents')?.get?.(id) !== undefined),
        paused,
        at: Date.now(),
      });
    } catch (error) {
      // 读不到名册按"未知"处理：同步判定只会在证据充分时报警，绝不因为读不到就拦人。
      ctx.logger?.debug?.('commander-mode: 读取 subagent 成员快照失败（按未知处理）：%o', error);
    } finally {
      refreshingTeams.delete(agent);
    }
  };

  /**
   * 取一个 agent 的委派深度（7.14.1）。
   *
   * 用 `session.header` 上的真实字段判断，不靠"是不是被委派"来猜：
   * `delegationDepth` 有数就用它；`origin === 'subagent'` / 有 `parentSession` 但没深度时按 1 算。
   *
   * @param {object} agent - 任意 agent。
   * @returns {number} 深度（根 agent 为 0）。
   */
  function delegationDepthOf(agent) {
    try {
      const header = agent?.session?.header;
      if (header === null || header === undefined || typeof header !== 'object') return 0;
      const depth = header.delegationDepth;
      if (typeof depth === 'number' && Number.isFinite(depth) && depth >= 0) return depth;
      if (header.parentSession !== undefined && header.parentSession !== null) return 1;
      if (header.origin === 'subagent') return 1;
      return 0;
    } catch {
      return 0;
    }
  }

  /**
   * 读某个 agent **自己子树**的成员快照（7.14.1，专供执行者看板）。
   *
   * 复用 `teamMembers` 缓存（key 是 agent，天然按子树隔离）：`subagents.listDescendants(sessionId)`
   * 返回的本来就是"相对这个 session"的后代，所以对小组长也能拿到它自己的下级。
   *
   * @param {object} agent - 小组长 / 子智能体。
   * @returns {object[]} 成员 view；读不到返回空数组。
   */
  function readExecutorMembers(agent) {
    try {
      const cached = teamMembers.get(agent);
      if (cached === undefined || Date.now() - cached.at > TEAM_MEMBERS_MAX_AGE_MS) {
        // 同步文本渲染不能 await：触发后台刷新，本轮先用已有缓存（可能为空）。
        void refreshTeamMembers(agent);
      }
      const rows = teamMembers.get(agent)?.members;
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  }

  /**
   * 同步读「可续做下级」的离线/在线分组（7.28.0）。
   *
   * 与 `readExecutorMembers` 同一套缓存语义：过期就触发后台刷新，本轮先用已有快照。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {{ offline: object[], online: object[] }} 分组；读不到返回两个空数组。
   */
  function readChildSnapshot(agent) {
    try {
      const cached = childSnapshot.get(agent);
      if (cached === undefined || Date.now() - cached.at > TEAM_MEMBERS_MAX_AGE_MS) {
        void refreshTeamMembers(agent);
      }
      const latest = childSnapshot.get(agent);
      return {
        offline: Array.isArray(latest?.offline) ? latest.offline : [],
        online: Array.isArray(latest?.online) ? latest.online : [],
        paused: Array.isArray(latest?.paused) ? latest.paused : [],
      };
    } catch {
      return { offline: [], online: [], paused: [] };
    }
  }


  /**
   * 1.99.21：读「小组长额度是否已满 + 可复用名单」。
   *
   * 现场（`session-226682a2`，用户 2026-12-12）：额度满后指挥官只在汇报里写"无法新建小组长"，
   * 用户追问"不是可以复用吗？还有其他的小组长啊"。根因是**可复用名单不在每回合上下文里**：
   * 拒绝原文虽然给了复用出路，但压缩后只剩一句"quota exhausted → reuse"（没有名字），
   * 而指挥者的 `list_agents` 默认被插件拦，模型只能靠记忆。
   *
   * 所以这里把「额度状态 + 直属小组长名单」做成**同步、零 IO** 的视图：
   * - 额度读持久账本（`branch-quota.json`，跨重启保留），与门禁同一口径；
   * - 名单读 `teamMembers` 后台快照（15s TTL，过期就顺手触发刷新，本轮先用旧快照）。
   *
   * @param {object} agent - 指挥官 agent。
   * @returns {{ created: number, cap: number, leads: { name: string, status: string }[] } | undefined}
   *   额度视图；未满 / 读不到 / 不是指挥者层时为 undefined（调用方据此不注入）。
   */
  function readBranchQuotaView(agent) {
    try {
      if (agent === undefined || agent === null) return undefined;
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return undefined;
      const layer = branchLayerOf(agent);
      if (layer === undefined || layer.kind !== 'lead') return undefined;
      const cap = Number.isFinite(layer.limit) ? Math.floor(layer.limit) : 0;
      if (cap <= 0) return undefined; // 0 = 不限
      ensureBranchLedger();
      const quota = quotaOf(currentBranchLedger(), sessionId);
      if (quota.count < cap) return undefined;
      // 名单：只读最近一份快照；过期就触发后台刷新（不阻塞本回合）。
      let cached = teamMembers.get(agent);
      if (cached === undefined || Date.now() - cached.at > TEAM_MEMBERS_MAX_AGE_MS) {
        void refreshTeamMembers(agent);
        cached = teamMembers.get(agent);
      }
      const members = Array.isArray(cached?.members) ? cached.members : [];
      const leads = members
        .filter((row) => row !== null && typeof row === 'object' && (row.depth ?? 1) === 1)
        .map((row) => ({
          name: typeof row.name === 'string' ? row.name : '',
          status: typeof row.status === 'string' ? row.status : '',
        }))
        .filter((row) => row.name !== '');
      return { created: quota.count, cap, leads };
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 读取小组长额度视图失败（忽略）：%o', error);
      return undefined;
    }
  }

  /**
   * Team 通道的**派活**动作（`wait_agent` / `list_agents` 不算派活，它们是等待与读状态）。
   *
   * 6.0.0：Team 成员就是标准 subagent —— 建小组长是 `subagent` / `subagent_fork`，
   * 续做是 `send_message`（旧 Team 的 `spawn_teammate` 已随 DSH 0.2.2-rc.2 移除）。
   */
  const TEAM_DISPATCH_TOOLS = new Set(['subagent', 'subagent_fork', 'send_message']);
  /** 一次性派活动作：`workflow`（`subagent_<id>` 由前缀识别）。 */
  const ONE_SHOT_DISPATCH_TOOLS = new Set(['workflow']);

  /**
   * 判断一次工具调用是哪条派发通道。
   *
   * @param {string} toolName - 工具名。
   * @returns {string | undefined} `'team'` / `'one-shot'`；不是派活动作时 undefined。
   */
  const classifyDelegation = (toolName) => {
    if (TEAM_DISPATCH_TOOLS.has(toolName)) return 'team';
    if (ONE_SHOT_DISPATCH_TOOLS.has(toolName)) return 'one-shot';
    if (toolName.startsWith('subagent_')) return 'one-shot';
    return undefined;
  };

  /**
   * 取工单账本服务（配置行提供；可能因配置关闭或初始化失败而缺失）。
   *
   * @returns {object | undefined} `commanderLedger` 实例。
   */
  const getLedger = () => getService('commanderLedger');

  /**
   * 读某会话登记过的小组长名册（name → role）。
   *
   * 9.0.0：登记册把 `leadRoles` 挪进 `sessionRuntime` 并落盘；为避免把某个版本的服务
   * 当唯一真相，这里按能力降级：优先 `getSessionRuntime().leadRoles`，退而求其次用
   * `ledger.leadRoles(sessionId)`，都读不到返回空对象（重复建人门禁照常放行）。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {Record<string, string>} 名册；读不到返回 `{}`。
   */
  const leadRolesOf = (agent) => {
    try {
      const ledger = getLedger();
      const sessionId = sessionIdOf(agent);
      if (ledger === undefined || sessionId === undefined) return {};
      if (typeof ledger.leadRoles === 'function') {
        const roles = ledger.leadRoles(sessionId);
        if (roles !== null && typeof roles === 'object') return roles;
      }
      if (typeof ledger.getSessionRuntime === 'function') {
        const runtime = ledger.getSessionRuntime(sessionId);
        const roles = runtime?.leadRoles;
        if (roles !== null && typeof roles === 'object') return roles;
      }
      return {};
    } catch {
      return {};
    }
  };

  // ------------------------------------------------------ 异步派工（0.7.0） ---

  /** 异步 activation 的生命周期 signal（与工具调用脱钩；作用域销毁时中止）。 */
  const asyncController = new AbortController();
  try {
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => {
        try {
          asyncController.abort(new Error('commander-mode scope disposed'));
        } catch {
          // 已中止不影响释放。
        }
      }, 'commander-mode: async delegation lifetime');
    }
  } catch {
    // 没有 effect 的宿主：最多是作用域销毁时 child 继续跑，不影响正常路径。
  }

  /**
   * 在飞异步派发：childId → 元数据。
   *
   * 只用于**展示与上限**；真正的状态写在账本里（工单 Assignment）。进程重启后这里清空，
   * 但工单仍会以"派发后没有新回报"出现在看板（停滞检测兜底）。
   */
  const inFlight = new Map();

  /** 某会话在飞数量。 */
  const asyncCount = (sessionId) => {
    let count = 0;
    for (const entry of inFlight.values()) {
      if (entry.sessionId === sessionId) count += 1;
    }
    return count;
  };

  /**
   * 异步容量理由：超过 `maxAsyncTasks` 时拒绝（在启动前调用，避免先记 Assignment）。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {string | undefined} 拒绝理由。
   */
  const asyncCapacityReason = (agent) => {
    try {
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return undefined;
      const limit = Number(readOptions().maxAsyncTasks);
      // 3.0.0：兜底与 schema 默认一致（16）。2.x 这里是 4 的残留常量。
      const max = Number.isSafeInteger(limit) && limit >= 1 ? limit : 16;
      if (asyncCount(sessionId) < max) return undefined;
      return [
        `指挥者模式：在飞的一次性派发已达上限（${max} 个）。`,
        '不要重复派同一任务；等完成通知，或把多阶段/长任务改用 Team 通道（subagent）——它是常驻队友，不受这个上限限制。',
      ].join('\n');
    } catch {
      return undefined;
    }
  };

  /**
   * 用一条运行时通知唤醒指挥者（异步完成 / 失败时）。
   *
   * 用 `agent.steer()`（不是 inject）：steer 会**唤醒**空闲 agent，inject 只写历史。
   * 消息形状与原型 `src/app/delivery.ts` 对齐：id + user role + source。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {string} text - 通知正文。
   * @param {string} summary - 一行摘要（UI/inbox 用）。
   * @returns {boolean} 是否投递成功。
   */
  const steerCommander = (agent, text, summary) => {
    try {
      if (agent === null || typeof agent !== 'object' || typeof agent.steer !== 'function') return false;
      agent.steer({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'dsh-commander-mode', form: 'notice', summary },
      });
      return true;
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 投递异步完成通知失败（会话可能已关闭）：%o', error);
      return false;
    }
  };

  /**
   * 异步派发启动成功：登记在飞，并挂后台结算处理。
   *
   * @param {object} info - 参数。
   * @param {object} info.agent - 指挥者 agent（发起派发者）。
   * @param {string} info.childId - 子会话 id。
   * @param {string} info.ticketId - 工单 id（可为空串）。
   * @param {string} info.toolName - 工具名。
   * @param {string} info.specialistId - specialist id。
   * @param {Promise<object>} info.result - activation 的结算 Promise。
   * @returns {void}
   */
  const asyncStarted = ({ agent, childId, ticketId, toolName, specialistId, result }) => {
    const sessionId = sessionIdOf(agent);
    if (sessionId === undefined) throw new Error('无法定位指挥者会话（agent.session.id 为空）');
    const entry = { agent, sessionId, childId, ticketId, toolName, specialistId, startedAt: Date.now() };
    inFlight.set(childId, entry);
    ctx.logger?.info?.('commander-mode: 异步派发已启动 %s（%s，工单 %s）', childId, specialistId, ticketId || '无');
    Promise.resolve(result).then(
      (settled) => asyncCompleted(entry, settled),
      (error) => asyncFailed(entry, error),
    );
  };

  /** 清理在飞记录（幂等）。 */
  const finishInFlight = (entry) => {
    if (entry?.childId !== undefined && inFlight.get(entry.childId) === entry) inFlight.delete(entry.childId);
  };

  /** 把结算文本压成通知里的摘要（截断到预算）。 */
  const settleTextOf = (settled) => {
    let text = outputText(settled?.output).trim();
    if (text === '') {
      const reason = typeof settled?.stopReason === 'string' ? settled.stopReason : 'unknown';
      text = reason === 'completed' ? '（子代理没有留下收尾文本）' : `（没有收尾文本；停止原因：${reason}）`;
    }
    if (text.length > MAX_RESULT_CHARS) text = `${text.slice(0, MAX_RESULT_CHARS)}\n…（已截断，原始 ${text.length} 字符）`;
    return text;
  };

  /**
   * 异步结算成功：写账本 + 唤醒指挥者。
   *
   * @param {object} entry - 在飞记录。
   * @param {object} settled - activation 结算结果。
   * @returns {void}
   */
  const asyncCompleted = (entry, settled) => {
    try {
      finishInFlight(entry);
      const text = settleTextOf(settled);
      const stopReason = typeof settled?.stopReason === 'string' ? settled.stopReason : 'unknown';
      const parsed = parseReportStatus(text);
      const ledger = getLedger();
      if (ledger !== undefined && entry.ticketId !== '') {
        try {
          ledger.markAssignmentSettled(entry.ticketId, entry.sessionId, entry.childId);
          ledger.recordReport(entry.ticketId, entry.sessionId, {
            status: parsed?.status ?? 'progress',
            summary: parsed === undefined
              ? `异步执行者结算但未按约定给出 STATUS 行；结果见会话。${text.slice(0, 400)}`
              : text.slice(0, 2000),
          });
          // 1.2.0 B：异步结算也同步共享任务板。
          syncTaskMirror(entry.agent, entry.ticketId);
        } catch (error) {
          ctx.logger?.debug?.('commander-mode: 写异步结算到账本失败：%o', error);
        }
      }
      const statusLine = parsed === undefined ? '未给出 STATUS 行' : `STATUS: ${parsed.status}`;
      const ticketLine = entry.ticketId === '' ? '工单：无' : `工单：${entry.ticketId}`;
      const notice = [
        `【指挥者·派工完成】${entry.toolName} 已结算（child ${entry.childId}，stopReason ${stopReason}）。`,
        `${ticketLine}；${statusLine}。`,
        '',
        text,
        '',
        '下一步：核对产物与验收判据 → 用 `commander_ticket_update` 更新工单；'
          + '需要用户决策就 `ask_user_question`；不要用 `wait_agent` / `list_agents` 轮询。',
      ].join('\n');
      steerCommander(entry.agent, notice, `派工完成：${entry.toolName}`);
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 处理异步结算失败：%o', error);
    }
  };

  /**
   * 异步结算失败：记 failed（若挂了工单）+ 唤醒指挥者。
   *
   * @param {object} entry - 在飞记录。
   * @param {unknown} error - 错误。
   * @returns {void}
   */
  const asyncFailed = (entry, error) => {
    try {
      finishInFlight(entry);
      const message = error instanceof Error ? error.message : String(error);
      const ledger = getLedger();
      if (ledger !== undefined && entry.ticketId !== '') {
        try {
          ledger.markAssignmentSettled(entry.ticketId, entry.sessionId, entry.childId);
          ledger.recordReport(entry.ticketId, entry.sessionId, {
            status: 'failed',
            summary: `异步执行者结算失败：${message}`,
            question: '这个任务接下来怎么办：重派、改派，还是先看产物？',
          });
          syncTaskMirror(entry.agent, entry.ticketId);
        } catch (ledgerError) {
          ctx.logger?.debug?.('commander-mode: 写异步失败到账本失败：%o', ledgerError);
        }
      }
      steerCommander(
        entry.agent,
        [
          `【指挥者·派工完成】${entry.toolName} 异步结算**失败**（child ${entry.childId}）。`,
          `工单：${entry.ticketId === '' ? '无' : entry.ticketId}；错误：${message}`,
          '',
          '下一步：先只读核对产物；能继续就补派，需要用户决定就用 `ask_user_question` 上报。不要重复派同一任务。',
        ].join('\n'),
        `派工失败：${entry.toolName}`,
      );
    } catch (error_) {
      ctx.logger?.warn?.('commander-mode: 处理异步失败通知时出错：%o', error_);
    }
  };

  /**
   * 计划确认 → 记录 Mandate（0.6.0 的授权来源）。
   *
   * 只认**显式确认**：`ask_user_question` 里问题 id 必须是 `commander-plan`，答案的
   * `selected` 必须精确包含「确认，开始执行」（或用户自定义答案以"确认"开头）。
   * 其余情况（跳过、选"需要调整"、自定义否定）都不授权。
   *
   * @param {object} exec - `tools/post-execute` 的执行上下文。
   * @param {object} result - 工具结果（`{ isError, value, content }`）。
   * @returns {void}
   */
  const observePlanConfirmation = (exec, result) => {
    try {
      if (exec?.name !== 'ask_user_question' || result?.isError === true) return;
      const question = findPlanQuestion(exec.arguments);
      if (question === undefined) return;
      const sessionId = sessionIdOf(exec.agent);
      const ledger = getLedger();
      if (sessionId === undefined || ledger === undefined) return;
      const { confirmed } = isPlanConfirmed(question, result?.value);
      if (!confirmed) {
        ctx.logger?.info?.('commander-mode: 计划确认未通过（用户未选择「确认，开始执行」），不记录授权');
        return;
      }
      const mandate = ledger.recordMandate({
        sessionId,
        planHash: planHash(question),
        planSummary: typeof question.question === 'string' ? question.question : '',
      });
      ctx.logger?.info?.('commander-mode: 已记录计划授权 %s（会话 %s）', mandate.id, sessionId);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录计划授权失败：%o', error);
    }
  };

  /**
   * 从工具返回值里尽力提取文本（不同通道返回形状不同）。
   *
   * @param {unknown} value - 工具返回值。
   * @returns {string} 文本。
   */
  const extractText = (value) => {
    if (typeof value === 'string') return value;
    if (value === null || typeof value !== 'object') return '';
    if (typeof value.text === 'string') return value.text;
    if (typeof value.result === 'string') return value.result;
    if (typeof value.output === 'string') return value.output;
    if (Array.isArray(value.content)) {
      return value.content
        .map((block) => (block !== null && typeof block === 'object' && typeof block.text === 'string' ? block.text : ''))
        .join('\n');
    }
    return '';
  };

  /**
   * 执行者结算 → 解析 `STATUS:` 行并更新工单（0.6.0 的结构化回报）。
   *
   * 7.0.1 起从 `observeWorkerReport` 改名：它从来不是 Worker Session 的逻辑，而是解析
   * **同步结算通道**（名册一次性专家 / workflow）工具返回值里的 `STATUS:` 行。旧名字容易
   * 让人以为与 Worker Session 有关（Worker 实现已在 7.0.1 删除）。
   *
   * @param {object} exec - `tools/post-execute` 的执行上下文。
   * @param {object} result - 工具结果。
   * @returns {void}
   */
  const observeOneShotSettlement = (exec, result) => {
    try {
      // 异步受理结果不是"结算"：真正的回报在 asyncCompleted 里记录（带 childId/ticket）。
      if (result?.value?.async === true) return;
      const toolName = typeof exec?.name === 'string' ? exec.name : '';
      // 6.0.0：`subagent` / `subagent_fork` 是**后台 activation**——工具立即返回
      // `{ kind:'activation', name }`，小组长的结算结果由运行时完成通知送达，不是工具返回值。
      // 所以"从工具结果里解析 STATUS 回报"只适用于同步结算的通道：名册一次性专家与 workflow。
      // ⚠️ 用 isSpecialistDispatchTool() 而不是 startsWith('subagent_')：`subagent_fork`
      // 也以该前缀开头，但它是 Team 通道的建人工具（后台 activation），不是一次性专家。
      //
      // 7.0.0：名册一次性专家与 workflow 对**指挥官**已被硬门禁关闭
      // （`evaluateCommanderChannels`），所以本观察器对新会话不再触发。保留它是为了
      // **兼容旧账本数据**：升级前已在飞的派发 / 旧会话的回报仍需能被记账。
      const isSpecialist = isSpecialistDispatchTool(toolName);
      const isWorkflow = toolName === 'workflow';
      if (!isSpecialist && !isWorkflow) return;
      if (result?.isError === true) return;
      const ticketId = ticketFromDispatchArgs(exec.arguments);
      if (ticketId === undefined) return;
      const sessionId = sessionIdOf(exec.agent);
      const ledger = getLedger();
      if (sessionId === undefined || ledger === undefined) return;
      const text = extractText(result?.value);
      const parsed = parseReportStatus(text);
      if (parsed !== undefined) {
        ledger.recordReport(ticketId, sessionId, { status: parsed.status, summary: parsed.summary });
      } else {
        // 没有结构化回报：如实记一条 progress，并在摘要里点名"格式缺失"，让看板/下一轮知道
        // 这次结算没有可解析的状态，而不是假装它 ready。
        ledger.recordReport(ticketId, sessionId, {
          status: 'progress',
          summary: `执行者结算但未按约定给出 STATUS 行；结果见会话。${text.slice(0, 400)}`,
        });
      }
      // 1.2.0 B：回报状态同步到共享任务板。
      syncTaskMirror(exec.agent, ticketId);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录执行者回报失败：%o', error);
    }
  };

  /**
   * 派发工具结算 → 补写 assignment 的执行者引用（childId / teammate 名）。
   *
   * @param {object} exec - `tools/post-execute` 的执行上下文。
   * @param {object} result - 工具结果。
   * @returns {void}
   */
  const settleObservedDispatch = (exec, result) => {
    try {
      // 异步受理时 assignment 才刚开始，结算要等 asyncCompleted（否则看板会立刻显示"已结算"）。
      if (result?.value?.async === true) return;
      const toolName = typeof exec?.name === 'string' ? exec.name : '';
      if (!isNewWorkTool(toolName) || result?.isError === true) return;
      const ticketId = ticketFromDispatchArgs(exec.arguments);
      if (ticketId === undefined) return;
      const sessionId = sessionIdOf(exec.agent);
      const ledger = getLedger();
      if (sessionId === undefined || ledger === undefined) return;
      const value = result?.value;
      // 6.0.0：`subagent` / `subagent_fork` 的返回值是 `{ kind: 'activation', name }`
      // （rc.2 的 `tool-subagent` schema）——`name` 就是 `list_agents` 里那个可寻址名字，
      // 也是 `send_message({ agent })` 的目标。旧 Team 的 `{ member: { target } }` 已移除。
      const memberName = typeof value?.name === 'string' && value.name !== '' ? value.name : undefined;
      const ref = typeof value?.childId === 'string'
        ? value.childId
        : typeof value?.sessionId === 'string'
          ? value.sessionId
          : typeof value?.name === 'string'
            ? value.name
            : undefined;
      ledger.markAssignmentSettled(ticketId, sessionId, ref);
      // 1.2.0 D：Team 通道建人后把投影任务的 owner 自动绑到这个小组长（"建板必有主"）。
      if ((toolName === 'subagent' || toolName === 'subagent_fork') && memberName !== undefined && projectionEnabled()) {
        const record = ledger.getTask(ticketId, sessionId, { allowMissing: true });
        if (record !== null) {
          void teamBridge.bindOwner(exec.agent, record, memberName).then((bound) => {
            if (bound === undefined) return;
            syncTaskMirror(exec.agent, ticketId);
          }).catch((error) => {
            ctx.logger?.debug?.('commander-mode: 自动绑定任务 owner 失败：%o', error);
          });
        }
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 结算任务派发失败：%o', error);
    }
  };

  /**
   * 记录新建小组长的功能定位（7.17.0）。
   *
   * ⚠️ **不能挂在 `settleObservedDispatch` 里**：那条路径要求 prompt 带 `[ticket:t-N]`，
   * 没有工单就直接 return —— 而"不带工单建人"恰恰也会产生重复 lead（本版第一次实现
   * 就是挂错了位置，接线测试当场抓到门禁没生效）。
   *
   * @param {object} exec - `tools/post-execute` 的 exec。
   * @param {object} result - 工具结果。
   * @returns {void}
   */
  function observeLeadRole(exec, result) {
    try {
      const toolName = typeof exec?.name === 'string' ? exec.name : '';
      if (toolName !== 'subagent' && toolName !== 'subagent_fork') return;
      if (result?.isError === true) return;
      const agent = exec?.agent;
      if (agent === undefined || isDelegatedAgent(agent)) return;
      const value = result?.value;
      const name = typeof value?.name === 'string' && value.name !== ''
        ? value.name
        : (typeof exec?.arguments?.name === 'string' ? exec.arguments.name : '');
      const role = extractLeadRole(exec?.arguments?.prompt);
      if (name === '' || role === '') return;
      const ledger = getLedger();
      const sessionId = sessionIdOf(agent);
      if (ledger === undefined || sessionId === undefined) return;
      ledger.noteLeadRole(sessionId, name, role);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录小组长定位失败：%o', error);
    }
  }

  /**
   * 派发工具**报错** → 把任务从"working 幽灵"里拉回来：结算 assignment 并记 failed。
   *
   * 0.8.0 E2E 抓到的真实问题：一个派发工具已记录 assignment 后报错，任务一直显示 `working`，
   * 但根本没有执行者。这里在 post-execute 兜住：有未结算 assignment、且没有比它更新的
   * 回报时，记 `failed` + 一个待用户决定的问题。
   *
   * @param {object} exec - `tools/post-execute` 的执行上下文。
   * @param {object} result - 工具结果。
   * @returns {void}
   */
  const reportDispatchFailure = (exec, result) => {
    try {
      if (result?.isError !== true) return;
      const toolName = typeof exec?.name === 'string' ? exec.name : '';
      if (!isNewWorkTool(toolName)) return;
      const ticketId = ticketFromDispatchArgs(exec.arguments);
      if (ticketId === undefined) return;
      const sessionId = sessionIdOf(exec.agent);
      const ledger = getLedger();
      if (sessionId === undefined || ledger === undefined) return;
      const task = ledger.getTask(ticketId, sessionId, { allowMissing: true });
      if (task === null || isTerminalTask(task)) return;
      const assignment = task.assignment;
      if (assignment === null || typeof assignment !== 'object' || assignment.dispatchedAt === null) return;
      const reportedAt = Number(assignment.lastReportAt) || 0;
      if (reportedAt >= Number(assignment.dispatchedAt)) return; // 已有更新的回报，不覆盖
      const raw = result?.error?.message ?? extractText(result);
      const message = String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 500) || '工具报错（无错误文本）';
      ledger.markAssignmentSettled(ticketId, sessionId);
      ledger.recordReport(ticketId, sessionId, {
        status: 'failed',
        summary: `派发失败（${toolName}）：${message}`,
        question: '这一步要重试、换一个小组长重派，还是先核对产物？',
      });
      syncTaskMirror(exec.agent, ticketId);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录派发失败状态失败：%o', error);
    }
  };

  /**
   * 这次配置是否启用了任务登记册（账本服务）。
   *
   * @returns {boolean} 是否启用。
   */
  const ledgerEnabled = () => {
    try {
      return readOptions().ledger !== false;
    } catch {
      return true;
    }
  };

  /**
   * 把一次派发记到工单上（尽力而为：账本写失败不影响派发本身）。
   *
   * @param {object} exec - `tools/pre-execute` 的执行上下文。
   * @returns {void}
   */
  const observeAssignment = (exec) => {
    if (!ledgerEnabled()) return;
    try {
      const agent = exec?.agent;
      if (agent === undefined || isDelegatedAgent(agent)) return;
      const toolName = typeof exec?.name === 'string' ? exec.name : '';
      if (!isNewWorkTool(toolName)) return;
      const ticketId = ticketFromDispatchArgs(exec.arguments);
      if (ticketId === undefined) return; // 门禁关闭/降级时允许无工单派发，这里不记账。
      const sessionId = sessionIdOf(agent);
      const ledger = getLedger();
      if (sessionId === undefined || ledger === undefined) return;
      // 9.0.0：通道词保持 `specialist` / `team` / `one-shot`（v1 账本迁移时按同名映射）。
      const channel = isSpecialistDispatchTool(toolName)
        ? 'specialist'
        : classifyDelegation(toolName) === 'team' ? 'team' : 'one-shot';
      ledger.recordAssignment(ticketId, sessionId, { channel, toolName });
      // 1.83.0：**派发即认主**——把 owner 记到这次派发的目标执行者名下。
      //
      // 现场（session-3ddd97d9）：「登记册的 stalled 根因是 owner 一直是 lead（我），
      // 而指挥官不能报进度、小组长又没有记账工具」。真实链路是：
      // - 用 `subagent` 新建小组长 → `bindOwnerSession` 会补 sessionId，但那是**子 agent 创建后**
      //   按名字匹配，任务上若没有对应的 ref/owner 名就匹配不上；
      // - 用 `send_message` 续做已有小组长 → **完全不会绑 owner**，owner 停在默认的 `lead`；
      // 于是 owner 永远是"lead"，而 lead 按协议不报进度 → 停滞判据 100% 成立 → 每回合误报。
      //
      // 这里在**派发那一刻**就把目标名字写进 owner（`dispatchTargetOf` 取 `agent` / `name` 参数）。
      // sessionId 仍交给 `bindOwnerSession` 在小组长真正创建后补，避免把不存在的会话写进账本。
      try {
        const target = dispatchTargetOf(exec);
        if (target !== '' && !GENERIC_OWNER_NAMES.has(target.toLowerCase())) {
          const record = typeof ledger.getTask === 'function' ? ledger.getTask(ticketId, sessionId, { allowMissing: true }) : null;
          const currentOwner = typeof record?.owner?.name === 'string' ? record.owner.name.trim() : '';
          if (currentOwner !== target) {
            ledger.setOwner(ticketId, sessionId, { sessionId: null, name: target, alive: null });
            ctx.logger?.debug?.('commander-mode: 派发即认主：%s → owner=%s', ticketId, target);
          }
        }
      } catch (error) {
        // 认主失败不影响派发本身（门禁已单独校验过）。
        ctx.logger?.debug?.('commander-mode: 派发时写 owner 失败（忽略）：%o', error);
      }
      // 1.2.0 B：工单进入"已派发"状态后同步投影（板上能看到它在跑）。
      syncTaskMirror(agent, ticketId);
    } catch (error) {
      // 记账失败不能影响派发；门禁已经单独校验过授权。
      ctx.logger?.debug?.('commander-mode: 记录工单派发失败：%o', error);
    }
  };

  /**
   * 观测一次派发（只统计指挥者自己的派活动作）。
   *
   * @param {object} exec - `tools/pre-execute` 的执行上下文。
   * @returns {void}
   */
  /**
   * 从一次派发调用里取"目标是谁"（7.10.0）。
   *
   * - `send_message` → `agent` 参数（续做的那个小组长）
   * - `subagent` / `subagent_fork` → `name` 参数（新建的小组长）
   * - 其他派发工具（`team_task_*`）→ 空串（它们不指向具体人）
   *
   * 取不到就返回空串：`recordDelegation` 会跳过空目标，不会污染分布统计。
   *
   * @param {object} exec - `tools/pre-execute` 的执行上下文。
   * @returns {string} 目标名（读不到返回 `''`）。
   */
  const dispatchTargetOf = (exec) => {
    try {
      const args = exec?.arguments;
      if (args === null || typeof args !== 'object') return '';
      const candidate = typeof args.agent === 'string' ? args.agent : (typeof args.name === 'string' ? args.name : '');
      return candidate.trim();
    } catch {
      return '';
    }
  };

  const observeDelegation = (exec) => {
    try {
      const agent = exec?.agent;
      if (agent === undefined || isDelegatedAgent(agent)) return;
      const toolName = typeof exec?.name === 'string' ? exec.name : '';
      const kind = classifyDelegation(toolName);
      if (kind === undefined) return;
      const ledger = getLedger();
      const sessionId = sessionIdOf(agent);
      if (ledger === undefined || sessionId === undefined) return;
      // 7.10.0：把**派活目标**也记下来（`send_message` 的 agent / `subagent` 的 name）——
      // 用它观察"一直推同一个小队长"这类退化（派活集中 = 把并行做成串行）。
      ledger.noteDelegation(sessionId, kind, toolName, dispatchTargetOf(exec));
    } catch (error) {
      // 观测失败不影响派活本身。
      ctx.logger?.debug?.('commander-mode: 记录派发通道失败：%o', error);
    }
  };

  // ---------------------------------------------------------------- 提示词 ---

  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    text: (context) => {
      try {
        // 0.4.0 修复：teammate / specialist 与指挥者共用同一个 preset scope，也会被问到
        // 这份 section。此前它们会收到完整的「指挥者模式」协议（"你不执行操作"），
        // 既浪费每个请求约 4 KB，又和它们自己的执行者人设冲突。子级一律返回空串。
        //
        // 7.26.0：**CC 变体例外** —— 小组长的下级被换成了 Claude Code 会话，
        // 它必须知道自己不能 `subagent`、任务书要自包含，所以只给它一份 ~1 KB 的 brief。
        const agent = context?.agent;
        if (agent !== undefined && isDelegatedAgent(agent)) {
          const variant = delegationVariantOf(agent);
          if (variant !== 'cc') return '';
          const tools = agentToolNames(agent);
          return renderCcLeadBrief({
            // `undefined` = 读不到工具视图（见 `agentToolNames` 的注释），此时不告警。
            hasCcDelegate: Array.isArray(tools) ? tools.includes('subagent_claude_code') : undefined,
          });
        }
        return renderModeOpening({
          ...readOptions(),
          // 7.26.0：本 agent 所在变体（'native' | 'cc'）。
          delegation: delegationVariantOf(agent),
          // CC 变体下判断小组长的派活通道是否存在；`undefined` = 读不到，不告警。
          hasCcDelegate: (() => {
            const tools = agentToolNames(agent);
            return Array.isArray(tools) ? tools.includes('subagent_claude_code') : undefined;
          })(),
          specialists: installedRoster,
          hasSpecialistTools: installedRoster.length > 0,
          // 9.0.0：任务登记册取代同步看板；协议里这一段始终存在（登记册由插件保证）。
          taskRegister: true,
          // 1.2.0：Agent Teams 可用时，协议里补一段"共享任务板是任务投影"的说明。
          teamBoard: teamBridge.available(agent) !== undefined,
          // 6.0.0：Team 是 base 自带、且本模式强制开启 —— 不再有"这个部署没有 Team"的
          // 降级形态（旧的 hasTeamTools 探测已删除；rc.2 里 `subagent` / `send_message` /
          // `team_task_*` 恒在）。
        });
      } catch (error) {
        // prompt section 抛错会让该会话的每一步都失败，所以渲染失败就退化成
        // 「模式关闭」，而不是把会话弄挂。
        ctx.logger?.warn?.('commander-mode: 渲染 prompt section 失败：%o', error);
        return '';
      }
    },
  });

  // ------------------------------------------------------ 运行时上下文 ---

  // `systemPrompt.context` 是**每轮**下发的运行时上下文（与用户请求同一条消息），
  // 实测比 section 的遵从率高得多。9.0.0 起它承载两样东西：
  //
  // 1. **任务登记册**（由监督器渲染：活跃任务一行 + attention 摘要 + legacy 标记 +
  //    Resume Brief + 迁移/写保护提示）—— 这是"任务状态不靠模型记忆"的落点；
  // 2. 被委派 agent（小组长 / 子智能体）的执行者看板与待补投结算通知（保留 7.14.1 / 7.19.0）。
  if (typeof ctx.systemPrompt.context === 'function') {
    ctx.systemPrompt.context({
      name: TASK_CONTEXT_NAME,
      order: TASK_CONTEXT_ORDER,
      text: (context) => {
        try {
          const agent = context?.agent;
          if (agent === undefined) return '';
          // 7.14.1：**被委派的 agent 也要有看板**。规则只放指挥官那一层，等于只治症状
          // 不入病根（实测小组长层并发均值 0.58、55.2% 采样点无人）。
          if (isDelegatedAgent(agent)) {
            const executorText = renderExecutorBoard({
              depth: delegationDepthOf(agent),
              members: readExecutorMembers(agent),
              selfRunning: true,
            });
            // 7.19.0：把空闲期间被运行时**静默丢弃**的子智能体完成通知补给它。
            const pending = renderPendingNotices(drainNotices(agent));
            return [pending, executorText].filter((part) => part !== '').join('\n');
          }
          const parts = [];
          // 9.0.0：登记册（含 attention / Legacy / Resume Brief / 迁移与写保护提示）。
          const taskText = supervisor.buildContext(agent);
          if (taskText !== '') parts.push(taskText);
          // 1.99.21：额度已满时，把「只能复用、不能新建」+ 可复用名单摆到眼前。
          // 现场（session-226682a2）：模型压缩后只剩"quota exhausted → reuse"一句，
          // 汇报给用户时又退化成"无法新建小组长"，用户不得不追问"不是可以复用吗"。
          // 这里做成每回合确定性注入，不再依赖模型记忆或一次性工具拒绝。
          {
            const quotaView = readBranchQuotaView(agent);
            if (quotaView !== undefined) {
              const quotaText = renderQuotaExhaustedNotice(quotaView);
              if (quotaText !== '') parts.push(quotaText);
            }
          }
          // 7.28.0 重启后续做：有离线可续做下级时，先把它摆到眼前。
          // 用户 2026-11-25：「重启后应该复用之前被停止的会话，而不是单独开」。
          {
            const { offline, online } = readChildSnapshot(agent);
            if (offline.length > 0) {
              const tools = agentToolNames(agent);
              const resumeText = renderRebootResumeNotice({
                offline,
                online,
                // 读不到工具视图时按"有"处理：宁可提示它去试，也不要让它以为没有通道而新开一批。
                resumeToolPresent: Array.isArray(tools)
                  ? tools.includes('session_resume_subagents')
                  : true,
              });
              if (resumeText !== '') parts.push(resumeText);
            }
          }
          // 谷峰暂停后续做（2026-11-27）：有「被高峰暂停打断」的下级时，明确告诉指挥官
          // 它们只是被暂停、会自己恢复——别当失败重新派一批。
          {
            const { paused } = readChildSnapshot(agent);
            if (Array.isArray(paused) && paused.length > 0) {
              const tools = agentToolNames(agent);
              const pausedText = renderOffpeakPausedNotice({
                paused,
                resumeToolPresent: Array.isArray(tools)
                  ? tools.includes('session_resume_subagents')
                  : true,
              });
              if (pausedText !== '') parts.push(pausedText);
            }
          }
          return parts.join('\n');
        } catch (error) {
          // 运行时上下文抛错会让每个请求都失败；读不到就当没有可报的。
          ctx.logger?.warn?.('commander-mode: 渲染运行时上下文失败：%o', error);
          return '';
        }
      },
    });
  }

  // 7.5.0 通知链兜底（用户 2026-11-15 定：要通知链，不要轮询）：
  // 子智能体结算时，若它的父级是**小组长**（depth ≥ 1），补一条 `steer` 唤醒。
  // 原因见 `lib/wake-chain.js`：父级激活已结算时 DSH 走 `followup`（排队但不唤醒），
  // 于是整棵树静默（session-1d8c8c60：7 个子智能体只有 2 次通知送达）。
  // 只补 depth ≥ 1：指挥者（root）的通知实测可靠，补它会变成重复噪音。
  // 全程 fail-open，绝不影响正常结算。
  /**
   * 把一条送不出去的结算通知存到**父会话**的待投递队列（7.19.0）。
   *
   * @param {string} sessionId - 父会话 id。
   * @param {object} notice - 通知。
   * @returns {void}
   */
  function queueNoticeForSession(sessionId, notice) {
    try {
      const service = getLedger();
      if (service === undefined || typeof service.queuePendingNotice !== 'function') return;
      service.queuePendingNotice(sessionId, notice);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 入队结算通知失败：%o', error);
    }
  }

  /**
   * 取出本会话的待投递结算通知（7.19.0，父级下次渲染上下文时补投）。
   *
   * @param {object} agent - 任意 agent（通常是刚醒来的小组长）。
   * @returns {object[]} 通知列表。
   */
  function drainNotices(agent) {
    try {
      const service = getLedger();
      const sessionId = sessionIdOf(agent);
      if (service === undefined || sessionId === undefined) return [];
      if (typeof service.drainPendingNotices !== 'function') return [];
      return service.drainPendingNotices(sessionId);
    } catch {
      return [];
    }
  }

  ctx.on('subagent/end', (info) => {
    try {
      // 7.19.0：先判断"这条通知能不能真的送进父级"。
      // 运行时 `notifySettlement()` 的守卫是 `parent.ctx.fiber.state !== 2` → 父级回合不在跑时
      // **直接 return（静默丢弃）**。实测 `9fbe2191`：小组长 6 个子智能体只收到 2 个通知，
      // 且 100% 符合"父级在跑→送达 / 父级空闲→丢失"。取不到父级 agent 时连 steer 都发不出去，
      // 所以必须**存下来**，等父级下次醒来时补投。
      const parsed = parseSettlement(info);
      // 1.88.0：结算也是「活跃」——刷新最近活跃时间（超限存量按它挑前 n 个可用）。
      if (parsed !== undefined) branchRegistry.touch(parsed.childId);
      const parents = getService('agents');
      const parentAgent = parsed !== undefined && parents !== undefined && typeof parents.get === 'function'
        ? parents.get(parsed.parentSessionId)
        : undefined;
      if (shouldQueueNotice({ parentAgent, stopReason: info?.stopReason }) && parsed !== undefined) {
        // 入队到**父会话**的账本（父级下次渲染上下文时会 drain）。
        queueNoticeForSession(parsed.parentSessionId, {
          childId: parsed.childId,
          name: typeof info?.name === 'string' ? info.name : '',
          stopReason: typeof info?.stopReason === 'string' ? info.stopReason : '',
          at: Date.now(),
        });
      }
      if (parsed !== undefined) sessionParents.set(parsed.childId, parsed.parentSessionId);
      handleSettlement({
        info,
        getService,
        logger: ctx.logger,
        coldWake,
      });
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 通知链兜底监听器异常（按跳过处理）：%o', error);
    }
  });

  // 7.24.0 冷唤醒兜底 + 开场补投：
  // 运行时 `notifySettlement()` 在父级回合不在跑时**静默丢弃**通知（根因见
  // `lib/pending-notices.js`），而 7.5.0 的 steer 兜底要求"父级 agent 还活着"。
  // 这里补三级降级，目标不是"必须唤醒某个具体会话"，而是**链路不静默**：
  //   L1 活父级 → steer（既有行为，保持不变）；
  //   L2 拿不到活父级 → `sessionController.prompt()` 冷唤醒父会话；
  //   L3 L2 因 subagent ownership 失败 → 升级到最近的非子会话祖先（至少 root 指挥者）。
  // 同时记录已知 root 会话（root 不做冷唤醒：运行时对 root 的通知实测可靠）与父子链
  // （冷会话已无 agent 可读 header，只能靠事件攒出来的映射上溯）。
  const knownRootSessions = new Set();
  const sessionParents = new Map();
  /**
   * 1.99.14：owner 轨迹活动的**节流表**（组长会话 id → 上次写账本时间）。
   *
   * `session/event` 很密集（每次工具调用都发），而刷新 `lastOwnerEventAt` 要写账本；
   * 所以同一个 owner 每 15 秒最多写一次——停滞阈值是分钟级，15 秒的精度足够。
   *
   * @type {Map<string, number>}
   */
  const ownerActivityTouchAt = new Map();

  /** 从一个活 agent 记录「会话 → 父会话 / 是否 root」。 */
  const rememberSessionTree = (agent) => {
    try {
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return;
      const header = agent?.session?.header;
      if (header === null || header === undefined || typeof header !== 'object') return;
      const parent = typeof header.parentSession === 'string' ? header.parentSession : '';
      if (parent !== '') sessionParents.set(sessionId, parent);
      if (delegationDepthOf(agent) === 0) knownRootSessions.add(sessionId);
    } catch {
      // fail-open：记录失败只影响冷唤醒的精度，不影响正常结算。
    }
  };

  /**
   * 1.97.0：解析一个 agent 所属的**根会话**（指挥者会话）。
   *
   * 执行者的 `commander_ticket_report` 要写进按指挥者会话分区的账本，必须先上溯到根。
   * 上溯实现抽在 `lib/root-session.js`（纯函数、可单测）：当前 header → 活祖先 header →
   * `sessionParents` 冷祖先兜底；成环 / 超深 / 读不到一律 `undefined`（写路径 fail-closed）。
   *
   * @param {object} agent - 任意 agent。
   * @returns {string | undefined} 根会话 id。
   */
  function rootSessionIdOf(agent) {
    return resolveRootSessionId({
      agent,
      sessionId: sessionIdOf(agent),
      sessionParents,
      getAgent: (id) => getService('agents')?.get?.(id),
      // 断链保护：已知根集合非空时，没有父会话却不认识的会话按"断链"处理（fail-closed）；
      // 集合为空（插件还没见过任何根）时无法判定，交给解析器按根接受。
      isRootSession: knownRootSessions.size === 0 ? undefined : (id) => knownRootSessions.has(id),
    });
  }

  try {
    const agentsService = getService('agents');
    const liveAgents = agentsService !== undefined && typeof agentsService.list === 'function' ? agentsService.list() : [];
    for (const live of Array.isArray(liveAgents) ? liveAgents : []) {
      rememberSessionTree(live);
      // 1.68.1：插件在会话已存在时才加载（热挂载/重启恢复）时，这些 agent 不会再触发
      // `agent/created`，所以要在这里补一次同样只对指挥者生效的工具表屏蔽。
      restrictExecutorToolsFor(live);
    }
  } catch {
    // fail-open：读不到活 agent 列表时，后续 agent/created 会补上。
  }

  const coldWake = createColdWaker({
    getService,
    logger: ctx.logger,
    isRootSession: (sessionId) => knownRootSessions.has(sessionId),
    parentOf: (sessionId) => sessionParents.get(sessionId),
  });

  ctx.on('agent/created', ({ agent } = {}) => {
    try {
      if (agent === undefined || agent === null) return;
      rememberSessionTree(agent);
      // 1.96.1：分支计账改由**全局**监听负责（见 `branchRegistry` 旁边的说明）——
      // 本监听是 preset 子行的 scope-filtered 监听，收不到它创建的下级。
      // 1.68.1：只给**指挥者本人**屏蔽执行类工具（小组长/子智能体必须保留执行能力）。
      restrictExecutorToolsFor(agent);
      // 1.70.0：把新建小组长的 sessionId 写进工单 owner——重启后才有"谁是活的"的确定性依据。
      bindOwnerSession(agent);
      // 1.71.0：指挥者一就绪就回填历史任务的 owner 会话（老账本 owner.sessionId 全是 null）。
      if (!isDelegatedAgent(agent)) backfillOwnerSessions(agent);
      // 1.78.0：指挥者一就绪就打开 Team 模式——关着它时共享任务板投影会被静默跳过
      // （`isEnabled !== true` → `available()` 返回 undefined），派发门禁随即拒绝所有派活。
      if (!isDelegatedAgent(agent)) void ensureTeamMode(agent);
      // 9.0.0：把**指挥者本人**登记进监督器（被委派 agent 只走执行者看板，不参与任务规则）。
      if (!isDelegatedAgent(agent)) supervisor.track(agent);
      // 修2：会话开场（含被冷唤醒后 resume）主动补投积压的结算通知。
      // `drain` 是破坏性的 → 同一批通知只会交付一次；冷唤醒正文不含清单，不重复。
      //
      // 1.82.0：**重启后不主动投递**（用户硬要求：「重启后除非用户唤醒否则就不要出现看门狗」）。
      //
      // 现场：重启后第一轮就被这条 `followup()` 唤醒，内容正是
      // 「【子智能体结算通知（补投）】… 监督器：task-stale 已完成 …」，用户看到的是
      // "我什么都没说，它自己开始回复了"。1.79.0 的启动静默窗口只挡了 `supervisor.execute()`
      // 的 wake/notify，**没挡这条直接的 `agent.followup()`**——所以照旧触发。
      //
      // 新判据：本会话自本次启动以来**还没收到过任何用户消息**时，一律不投递
      // （队列保留、不 drain），等用户开口后再补投一次。这样"谁先动"永远是用户。
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined || !userActivated.has(sessionId)) {
        ctx.logger?.info?.('commander-mode: 启动后尚无用户消息，跳过开场补投（会话 %s）', sessionId ?? '?');
        return;
      }
      const pending = takePendingForRedelivery({ service: getLedger(), sessionId });
      if (pending.count === 0 || typeof agent.followup !== 'function') return;
      agent.followup({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: pending.text }],
        source: { kind: 'dsh-commander-mode', form: 'notice', summary: '补投子智能体结算通知' },
      });
      ctx.logger?.info?.('commander-mode: 会话开场补投 %d 条结算通知（%s）', pending.count, sessionId);
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 开场补投失败（按跳过处理）：%o', error);
    }
  });

  // 9.0.0：监督器的运行时状态从这里更新——
  //   `agent/disposed` → 解除跟踪；
  //   `session/event`  → 活跃时间、回合是否在跑、压缩后是否要补 Resume Brief。
  // `session/event` 是 emit 观察者：只读不写、全程 try/catch。观测失败最多少一次提醒，
  // 绝不能让会话本身出错（append 重入保护也要求这里不写会话日志）。
  ctx.on('agent/disposed', ({ agent } = {}) => {
    try {
      // 1.96.1：下级额度释放同样改由全局监听（本监听收不到下级的 disposed）。
      supervisor.untrack(agent);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 监督器 untrack 失败：%o', error);
    }
  });
  /**
   * 1.78.0：**指挥者一就绪就打开 Team 模式**——否则共享任务板投影建不出来。
   *
   * 现场（session-8ec2b056，用户报「任务板投影有问题」）：`t-1152` 重启后投影仍然建不出来，
   * `subagent` 与 `subagent_fork` 两条 Team 通道都被挡住；对比 `t-1129` 有投影（`task-279`）。
   *
   * 根因（读运行时源码确认）：
   * - 官方 `agentTeams.isEnabled(caller)` 的判据是
   *   `projection.stateOf(root.session).enabled === true`，而 `defaultEnabled` 默认 **false**；
   * - 本插件的 `team-board-bridge.available()` 在 `isEnabled(agent) !== true` 时
   *   **直接返回 undefined**（不报错、不告警）——于是投影补建被静默跳过；
   * - 而派发门禁 `requireTeamTask` 要求"必须已有投影"，两边一夹：**投影建不出来 → 派发被拒**。
   *
   * 为什么本插件应该主动开：指挥者模式的核心就是"派活给小组长 + 用共享板协同"，
   * Team 板是**投影**的落点（登记册才是权威）。关着它等于让整个派发链路依赖用户手动开开关。
   *
   * 边界：只对**指挥者本人**（非委派 agent）调用；`setEnabled` 只在 root 上生效，
   * 失败只记 debug（旧运行时没有这个方法时不影响其它能力）。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {Promise<void>} 完成。
   */
  async function ensureTeamMode(agent) {
    try {
      if (agent === undefined || agent === null) return;
      // 1.78.1：**这里不能用 isDelegatedAgent**——它在「拿不到 header」时返回 true（当作子级放行），
      // 而 agent/created 那一刻 agent.session.header 可能还没就绪，于是指挥者被判成子级、
      // Team 永远不被开启。这正是 1.78.0 在真实会话里没生效的根因（重启后 subagent 仍报
      // 「还没有共享任务板投影（插件已尝试自动补建，未成功）」）。
      // 改用运行时方法 requestHeader()；**读不到时按指挥者处理**（宁可多开一次，也不要漏开）。
      let delegated = false;
      try {
        const header = typeof agent.session?.requestHeader === 'function' ? agent.session.requestHeader() : undefined;
        const parent = header?.parentSession;
        delegated = (parent !== undefined && parent !== null && parent !== '')
          || header?.origin === 'subagent'
          || (typeof header?.delegationDepth === 'number' && header.delegationDepth > 0);
      } catch {
        delegated = false;
      }
      if (delegated) return;
      const teams = getService('agentTeams');
      if (teams === null || teams === undefined || typeof teams.setEnabled !== 'function') return;
      let enabled;
      try {
        enabled = typeof teams.isEnabled === 'function' ? teams.isEnabled(agent) : undefined;
      } catch {
        enabled = undefined;
      }
      if (enabled === true) return;
      await teams.setEnabled(agent, true);
      ctx.logger?.info?.('commander-mode: 已为指挥者开启 Team 模式（共享任务板投影需要它）');
    } catch (error) {
      // 投影补建完全依赖 Team 开启，这里不能再静默。
      ctx.logger?.warn?.('commander-mode: 开启 Team 模式失败（共享任务板投影将不可用）：%o', error);
    }
  }

  /**
   * 1.82.0：**用户首次开口时**补投一次积压的结算通知。
   *
   * 重启后开场补投被刻意跳过（用户硬要求：除非用户唤醒，否则不出现看门狗）。
   * 但那些通知不能丢——用户一说话，就把它作为**对本轮消息的补充信息**交出去一次。
   * 用 `agent.inject` 而不是 `followup`：后者会再起一个回合，而这里本就在用户的回合里。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {string} sessionId - 会话 id。
   * @returns {void}
   */
  function redeliverPendingOnce(agent, sessionId) {
    try {
      if (typeof agent?.inject !== 'function') return;
      const pending = takePendingForRedelivery({ service: getLedger(), sessionId });
      if (pending.count === 0) return;
      agent.inject({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: pending.text }],
        source: { kind: 'dsh-commander-mode', form: 'notice', summary: '补投子智能体结算通知' },
      });
      ctx.logger?.info?.('commander-mode: 用户开口后补投 %d 条结算通知（%s）', pending.count, sessionId);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 用户开口后补投失败（忽略）：%o', error);
    }
  }

  /**
   * 1.81.0：把**缓存的小组长清单**渲染成一段可读文本（毫秒级，不遍历树）。
   *
   * 用户 2026-12-03 的要求：「能不能只看小组长」——这是对的：指挥者真正要的是
   * **直接下级（L1 小组长）**，不是 325 个后代节点；而 `list_agents` 慢就因为它是全树遍历。
   *
   * 数据来源：`teamMembers` 快照（`refreshTeamMembers` 后台刷新，15 秒 TTL）。它内部虽然调
   * `listDescendants`，但**刷新在后台、不阻塞本轮**；这里只读已有快照。快照没就绪时如实
   * 说「正在刷新」，而不是假装没有下级。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {{ limit?: number }} [options] - 最多列几条（默认 40）。
   * @returns {string} 渲染文本。
   */
  const renderLeadSnapshot = (agent, { limit = 40 } = {}) => {
    try {
      const snapshot = teamMembers.get(agent);
      const members = Array.isArray(snapshot?.members) ? snapshot.members : [];
      if (snapshot === undefined || members.length === 0) {
        return '（小组长快照还在后台刷新，下一次调用就能看到；先按登记册推进。）';
      }
      const leads = members.filter((row) => row !== null && typeof row === 'object' && (row.depth ?? 1) === 1);
      if (leads.length === 0) return '（当前没有直接下级小组长。）';
      const running = leads.filter((row) => row.status === 'running');
      const lines = [
        `直接下级小组长 **${leads.length} 个**（running ${running.length} / inactive ${leads.length - running.length}）`,
      ];
      for (const row of leads.slice(0, limit)) {
        lines.push(`- \`${row.name}\` — ${row.status === 'running' ? 'running' : 'inactive'}`);
      }
      if (leads.length > limit) lines.push(`- …还有 ${leads.length - limit} 个`);
      const ageSeconds = typeof snapshot.at === 'number' ? Math.round((Date.now() - snapshot.at) / 1000) : null;
      if (ageSeconds !== null) lines.push(`（快照 ${ageSeconds} 秒前刷新；后台每 15 秒更新）`);
      return lines.join('\n');
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 渲染小组长快照失败：%o', error);
      return '（小组长快照读不到；用 `commander_tickets` 看任务 owner 状态。）';
    }
  };

  /**
   * 1.77.0：收集用户原话 → 检测「反复提醒」→ 提示归纳成规范文件。
   *
   * 用户要求：「规范、要求、规则之类的也需要落盘，并且自己总结归纳一些规范，尤其是出现用户
   * 反复提醒的。」
   *
   * 现场（本工作区反复发生）：同一句要求（「要落盘」「不要并行等」「每回合只推进一件」）
   * 在不同会话里被用户说了很多遍——因为它只留在对话里，**下一个会话读不到**。
   *
   * 实现取舍：
   * - 只统计**真用户消息**（排除插件注入的 notice / system-reminder）；
   * - 归一化后**完全相同**才算同一句（保守，不做模糊匹配）；
   * - 每个会话**最多提示 2 次**（且两次之间要求新出现至少 1 次重复），避免变成新的刷屏源；
   * - 提示走 `agent.inject`（advisory），不建单、不改状态。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {string} sessionId - 会话 id。
   * @param {object} event - 会话事件。
   * @returns {void}
   */
  function observeUserReminder(agent, sessionId, event) {
    try {
      if (event?.type !== 'user/message') return;
      if (isDelegatedAgent(agent)) return;
      const source = event?.data?.source;
      if (source !== undefined && source !== null && source.kind !== undefined && source.kind !== 'user') return;
      const content = Array.isArray(event?.data?.content) ? event.data.content : [];
      const text = content.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join(' ').trim();
      if (text === '' || text.startsWith('<system-reminder>')) return;
      // 1.79.0：**用户重新开口 = 解除「用户停止」的静默**。
      // 语义：用户点停止后就一直静默，直到他自己再说一句话（而不是固定 60 秒后自动恢复催办）。
      userStops.resume(sessionId);
      // 1.82.0：用户开口 = 本会话被"唤醒"。
      // 首次激活时补投一次积压的结算通知（重启后它们是刻意压住的，不是丢了）。
      if (!userActivated.has(sessionId)) {
        userActivated.add(sessionId);
        redeliverPendingOnce(agent, sessionId);
      }
      let state = reminderStates.get(sessionId);
      if (state === undefined) {
        state = { messages: [], digests: 0 };
        reminderStates.set(sessionId, state);
      }
      state.messages.push({ text, at: Number(event?.time) || Date.now() });
      if (state.messages.length > 60) state.messages.shift();
      if (state.digests >= 2) return;
      const repeated = detectRepeatedReminders(state.messages);
      if (repeated.length === 0) return;
      // 两次提示之间必须又出现了新的重复（用最高次数当水位线）。
      const top = repeated[0].count;
      if (state.lastTop !== undefined && top <= state.lastTop) return;
      const digest = renderNormsDigest(repeated);
      if (digest === '' || typeof agent.inject !== 'function') return;
      state.lastTop = top;
      state.digests += 1;
      agent.inject({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: digest }],
        source: { kind: 'dsh-commander-mode', form: 'notice', summary: '规范沉淀提示' },
      });
      ctx.logger?.warn?.('commander-mode: 检测到用户反复提醒（%d 条），已提示归纳成规范文件（会话 %s）', repeated.length, sessionId);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 反复提醒检测失败（忽略）：%o', error);
    }
  }

  /**
   * 1.87.0：**活着的下级计数**（指挥官→小组长、小组长→子智能体）。
   *
   * 只靠运行时事件维护，**不遍历子会话树**——本插件三次卡死事故（reassign 408s、
   * resume_subagents 530s、list_agents 518s）全是遍历子树导致的，做限流的判定
   * 绝不能自己变成慢操作。
   */
  const branchRegistry = createBranchRegistry();

  /**
   * 1.96.1：**分支计账必须用全局监听**——这是「上限 8 却建了 23 个小组长」的根因。
   *
   * 现场（session-af588779，2026-12-09）：23 个小组长全部越过了硬门禁；全库只出现过一次
   * 「已累计创建 23 个（上限 8）」的拒绝（第 24 次尝试）。
   *
   * 根因：`agent/created` 是 **scope-filtered** 的（运行时契约：`agent-scoped listeners
   * receive only that agent`），而本行是 preset 子行、活在该 agent 自己的 scope 里 ——
   * 它只能收到**它自己**的创建事件，收不到它创建的下级。于是 `branchRegistry` 永远是空的：
   * 累计额度恒为 0，硬门禁在真实会话里一次都没拦过。
   *
   * 同一原因 1.93.1 已经踩过一次：工具表屏蔽从 `agent/created` 挪到了 `turn/start`
   * （见下面 `session/event` 监听里的注释），但分支计数没跟着改。
   *
   * 修法：单开两个**只做计数**的全局监听（Cordis 的 dispatch 对 `global` 钩子跳过
   * scope filter；`dsh-api-session-controller` 就是这样收全量事件的）。
   * ⚠️ 必须只做计数：把工具表屏蔽 / 监工跟踪 / Team 开关这类「按 agent 的动作」挂到
   * 全局监听上，会作用到别人的 agent 上。`agent/created` 是 serial，监听器抛错会让
   * agent 创建失败，所以这里只做 Map 操作（`noteBranchChild` 内部已 try/catch）。
   */
  ctx.on('agent/created', ({ agent } = {}) => { noteBranchChild(agent); }, { global: true });
  ctx.on('agent/disposed', ({ agent } = {}) => { forgetBranchChild(agent); }, { global: true });

  /**
   * 1.90.0 / 1.96.1：**按官方子智能体目录统计的累计创建基线**（父会话 → 基线）。
   *
   * 用户 2026-12-07：「原来创建的还可以查询到」——额度不能因为重启而归还。所以首次需要判定
   * 某个父会话的额度时，要读一次官方目录作为**基线**；之后本进程里由 `branchRegistry`
   * （上面的全局监听）继续累加，两者取 max。
   *
   * 1.96.1 的三个修正（现场 session-af588779：23 个小组长越过上限 8）：
   * 1. **只读根目录**：原来用 `subagents.listDescendants()` 递归读整棵子树（该会话 55 个
   *    会话、根日志 3.3–5.5MB，冷会话要重放日志），2.5s 超时后 fail-open —— 读不到就放行
   *    等于没有上限。现在优先用 `sessionQuery.observeSession()` 的 `subagentCatalog` 投影，
   *    **只读根会话的直属目录**（运行时 `listChildren()` 内部就是这条路径），读不到再退回
   *    `listDescendants()`。
   * 2. **不再静默 fail-open**：基线未知时拒绝本次新建（`evaluateBranchLimitUnavailable`
   *    给出可恢复路径），读取失败记 30s 冷却，避免每次派发都付一次超时。
   * 3. 基线读到一次后不用刷新：本进程内的新建都由全局监听累加（`max` 不会漏）。
   *
   * @type {Map<string, number>}
   */
  const durableBranchCounts = new Map();

  /**
   * 1.99.6：**额度账本（落盘）** —— 额度的**唯一真相**。
   *
   * 1.96.1 的「内存基线 + 内存增量」有两处会漂（现场 session-226682a2：上限 8 却建成 10 个）：
   * 1. 增量只在基线**已缓存**时才 +1；基线读取一旦超时，之后 `agent/created` 全都不再累加
   *    （额度退化成 0 + 0）；
   * 2. 基线读的是"活着的下级数"，**跨重启退回活数**——那个会话多次重启，每重启一次
   *    额度就回到当时活着的数量，于是又能建。
   *
   * 新口径（见 `lib/branch-ledger.js`）：`额度 = base + ids.size`，落盘、单调、幂等。
   *
   * @type {object}
   */
  //
  // ⚠️ **按账本文件路径分区**：额度是"每个父会话"的，但账本对象是进程级单例。
  // 同一进程里如果有多套组合（测试夹具、多个 profile 共享一个宿主）用不同的 `stateDir`，
  // 共用一个对象就会互相串味——测试里表现为"前面的用例把额度用完，后面的用例被拒"。
  // 所以这里用 `Map<账本路径, 状态>`，路径空串（无法解析）也作为一个合法键。
  // 账本状态在模块级共享（见 SHARED_BRANCH_LEDGERS 的说明）；这里只保留本实例的路径缓存。
  const branchLedgers = SHARED_BRANCH_LEDGERS;
  let branchLedgerFileCache;

  /** 当前账本状态（按路径分区）。 */
  function currentBranchLedger() {
    const key = branchLedgerFile();
    let state = branchLedgers.get(key);
    if (state !== undefined) return state;
    if (key === '') {
      state = emptyBranchLedger();
    } else {
      const loaded = loadBranchLedger(key, ctx.logger);
      state = loaded.state;
      for (const warning of loaded.warnings) ctx.logger?.warn?.('commander-mode: %s', warning);
    }
    branchLedgers.set(key, state);
    return state;
  }

  /**
   * 账本文件路径（与任务登记册同目录，跟 `stateDir` 走）。
   *
   * @returns {string} 路径；解析失败给空串（退化为内存账本，仍然可用）。
   */
  function branchLedgerFile() {
    if (branchLedgerFileCache !== undefined) return branchLedgerFileCache;
    try {
      const options = readOptions();
      const ledgerPath = resolveLedgerFile({
        stateDir: typeof options?.stateDir === 'string' ? options.stateDir : '',
        home: homedir(),
      });
      branchLedgerFileCache = ledgerPath === '' ? '' : join(dirname(ledgerPath), BRANCH_LEDGER_FILE);
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 解析额度账本路径失败（退化为内存账本）：%o', error);
      branchLedgerFileCache = '';
    }
    return branchLedgerFileCache;
  }

  /** 首次访问时读盘（失败按空账本，绝不抛）。 */
  function ensureBranchLedger() {
    currentBranchLedger();
  }

  /**
   * 1.99.15：**被判定为堵塞的小组长台账**（用户 2026-12-10 要求）。
   *
   * 两个用途：① 换人时把旧 owner 标记为堵塞；② 下次想复用它的 `send_message` 被拦一次，
   * 并提示"走新会话"（新会话上下文天然是空的——运行时没有"清空会话历史"的 API，
   * 见 lib/blocked-leads.js 的模块头）。
   *
   * 模块级共享：`apply()` 在同一进程会被调多次（顶层行 + preset 子行），
   * 放闭包里会分裂成两套（1.99.7 的教训）。
   */
  const blockedLeadsState = { loaded: false, path: '', state: emptyBlockedLeads() };

  /** 读一次堵塞台账（后续都用内存副本）。 */
  function ensureBlockedLeads() {
    if (blockedLeadsState.loaded) return;
    blockedLeadsState.loaded = true;
    const ledgerFile = branchLedgerFile();
    blockedLeadsState.path = ledgerFile === '' ? '' : blockedLeadsPathFor(ledgerFile);
    if (blockedLeadsState.path === '') return;
    const loaded = loadBlockedLeads(blockedLeadsState.path, ctx.logger);
    blockedLeadsState.state = loaded.state;
    for (const warning of loaded.warnings) ctx.logger?.warn?.('commander-mode: %s', warning);
  }

  /** 落盘堵塞台账（失败只 warn）。 */
  function persistBlockedLeads() {
    if (blockedLeadsState.path === '') return;
    saveBlockedLeads(blockedLeadsState.path, blockedLeadsState.state, ctx.logger);
  }

  /**
   * 把一个小组长会话标记为「堵塞」。
   *
   * @param {string} sessionId - 小组长会话 id。
   * @param {{ taskId?: string, reason?: string }} [input] - 标记信息。
   * @returns {boolean} 是否写入。
   */
  function markLeadBlocked(sessionId, { taskId = '', reason = '' } = {}) {
    try {
      ensureBlockedLeads();
      const ok = markBlocked(blockedLeadsState.state, sessionId, { taskId, reason, now: Date.now() });
      if (ok) {
        persistBlockedLeads();
        ctx.logger?.info?.('commander-mode: 已标记小组长为堵塞（%s，任务 %s）——下次复用它时会提示走新会话', sessionId, taskId);
      }
      return ok === true;
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 标记堵塞失败（忽略）：%o', error);
      return false;
    }
  }

  /** 记账后落盘（失败只 warn，内存账本仍然生效）。 */
  function persistBranchLedger() {
    const file = branchLedgerFile();
    if (file === '') return;
    const ok = saveBranchLedger(file, currentBranchLedger(), ctx.logger);
  }
  /** @type {Map<string, Promise<{ known: boolean, count?: number }>>} */
  const durableBranchCountInflight = new Map();
  /** 根目录读取超时的哨兵（与「不支持」区分：超时不再退回更慢的递归读取）。 */
  const BRANCH_SEED_TIMEOUT = Symbol('branch-seed-timeout');

  /**
   * 1.96.1：**基线之后本进程的新建数**。
   *
   * 基线（官方目录）读到的数里已经包含「读之前就存在的下级」，所以不能再用
   * `max(基线, 本进程累计)`——那会把基线之后的新建吃掉。正确口径是：
   * `基线 + 基线之后的新建 + 正在派发中的预留位`。
   *
   * @type {Map<string, number>}
   */
  const createdAfterSeed = new Map();

  /**
   * 1.96.1：**并行派发的预留位**。
   *
   * 同一步里模型可以并行发多个 `subagent` 调用，它们都在任何 child 建成之前完成判定
   * （现场：一次 3 个小组长同时建）。只靠 `agent/created` 计数，这一组会一起越过上限，
   * 所以放行时先占一个预留位：child 建成（首次 created）时兑现、工具失败时归还、
   * 30 秒没兑现自动过期。
   *
   * @type {Map<string, { count: number, at: number }>}
   */
  const branchReservations = new Map();
  /** 预留位有效期：超过它说明这次派发没有建成 child（工具失败 / 被后续门禁拒掉）。 */
  const BRANCH_RESERVATION_TTL_MS = 30_000;

  /**
   * 清理过期预留位并返回当前条目。
   *
   * @param {string} parentSessionId - 父会话 id。
   * @param {number} [now] - 当前时间（测试注入）。
   * @returns {{ count: number, at: number } | undefined} 有效条目。
   */
  function liveReservation(parentSessionId, now = Date.now()) {
    const entry = branchReservations.get(parentSessionId);
    if (entry === undefined) return undefined;
    if (now - entry.at > BRANCH_RESERVATION_TTL_MS) {
      branchReservations.delete(parentSessionId);
      return undefined;
    }
    return entry;
  }

  /**
   * 占一个预留位（放行时调用）。
   *
   * @param {string} parentSessionId - 父会话 id。
   * @returns {void}
   */
  function reserveBranchSlot(parentSessionId) {
    const entry = liveReservation(parentSessionId);
    if (entry === undefined) {
      branchReservations.set(parentSessionId, { count: 1, at: Date.now() });
      return 0;
    }
    // 返回"我前面已经有几个在途"：并发兄弟据此排序，先来的不会被后来的挡住。
    const others = entry.count;
    entry.count += 1;
    return others;
  }

  /**
   * 归还一个预留位（child 建成时兑现 / 工具失败时归还）。
   *
   * @param {string} parentSessionId - 父会话 id。
   * @returns {void}
   */
  function releaseBranchReservation(parentSessionId) {
    const entry = liveReservation(parentSessionId);
    if (entry === undefined) return;
    entry.count = Math.max(0, entry.count - 1);
    if (entry.count === 0) branchReservations.delete(parentSessionId);
  }

  /**
   * 当前未兑现的预留位数。
   *
   * @param {string} parentSessionId - 父会话 id。
   * @returns {number} 预留位数量。
   */
  function pendingBranchCount(parentSessionId) {
    const entry = liveReservation(parentSessionId);
    return entry === undefined ? 0 : entry.count;
  }

  /**
   * 只读**根会话的直属子目录**（1.96.1）。
   *
   * 与运行时 `listChildren()` 同一条路：`sessionQuery.observeSession(parent)` 的
   * `projections.values.subagentCatalog` 即该会话的直属子行；观察对象要释放。
   *
   * @param {string} parentSessionId - 父会话 id。
   * @param {AbortSignal} [signal] - 取消信号。
   * @returns {Promise<{ supported: boolean, count?: number }>} 投影缺失/服务缺失时 supported=false。
   */
  async function readDirectChildCatalog(parentSessionId, signal) {
    const query = getService('sessionQuery');
    if (query === undefined || typeof query.observeSession !== 'function') return { supported: false };
    let observation;
    try {
      observation = await query.observeSession(parentSessionId, signal === undefined ? {} : { signal });
      const entries = observation?.projections?.values?.subagentCatalog;
      if (!Array.isArray(entries)) return { supported: false };
      return { supported: true, count: entries.length };
    } finally {
      try {
        if (observation !== null && observation !== undefined && typeof observation[Symbol.dispose] === 'function') {
          observation[Symbol.dispose]();
        }
      } catch {
        // 释放失败不影响计数。
      }
    }
  }

  /**
   * 记下成功读到的基线。
   *
   * @param {string} parentSessionId - 父会话 id。
   * @param {number} count - 直属下级数。
   * @returns {{ known: true, count: number }} 基线结果。
   */
  function recordBranchSeed(parentSessionId, count) {
    const next = Math.max(durableBranchCounts.get(parentSessionId) ?? 0, Number.isFinite(count) ? count : 0);
    durableBranchCounts.set(parentSessionId, next);
    if (!createdAfterSeed.has(parentSessionId)) createdAfterSeed.set(parentSessionId, 0);
    return { known: true, count: next };
  }

  /**
   * 记一次基线读取失败（冷却期内直接按未知拒绝，不再反复付超时）。
   *
   * @param {string} parentSessionId - 父会话 id。
   * @returns {{ known: false }} 未知。
   */
  function markBranchSeedUnavailable(parentSessionId) {
    markSlowSession(parentSessionId, Date.now(), BRANCH_SEED_FAILURE_COOLDOWN_MS);
    return { known: false };
  }

  /**
   * 取某个父会话的额度基线（只读官方目录；成功一次后缓存）。
   *
   * @param {string} parentSessionId - 父会话 id。
   * @param {AbortSignal} [signal] - 取消信号（可选）。
   * @returns {Promise<{ known: boolean, count?: number }>} 基线；读不到时 known=false。
   */
  async function ensureDurableBranchCount(parentSessionId, signal) {
    const cached = durableBranchCounts.get(parentSessionId);
    if (cached !== undefined) return { known: true, count: cached };
    if (isSlowSession(parentSessionId)) return { known: false };
    const inflight = durableBranchCountInflight.get(parentSessionId);
    if (inflight !== undefined) return inflight;
    const subagents = getService('subagents');
    const query = getService('sessionQuery');
    const canDirect = query !== undefined && typeof query.observeSession === 'function';
    const canFallback = subagents !== undefined && typeof subagents.listDescendants === 'function';
    if (!canDirect && !canFallback) return { known: false };
    const promise = (async () => {
      // 1) 优先只读根目录：一个会话观察，代价与树大小无关。
      if (canDirect) {
        const direct = await withTimeout(
          readDirectChildCatalog(parentSessionId, signal),
          BRANCH_SEED_TIMEOUT_MS,
          BRANCH_SEED_TIMEOUT,
        );
        if (direct === BRANCH_SEED_TIMEOUT) {
          ctx.logger?.debug?.('commander-mode: 直属子目录读取超时（%s）', parentSessionId);
          return markBranchSeedUnavailable(parentSessionId);
        }
        if (direct.supported) return recordBranchSeed(parentSessionId, direct.count);
      }
      // 2) 退回递归目录（旧运行时没有 subagentCatalog 投影时）。
      if (!canFallback) return markBranchSeedUnavailable(parentSessionId);
      const rows = await withTimeout(
        subagents.listDescendants(parentSessionId, signal),
        LIST_DESCENDANTS_TIMEOUT_MS,
        BRANCH_SEED_TIMEOUT,
      );
      if (rows === BRANCH_SEED_TIMEOUT) {
        ctx.logger?.debug?.('commander-mode: 子智能体记录读取超时（%s）', parentSessionId);
        return markBranchSeedUnavailable(parentSessionId);
      }
      return recordBranchSeed(parentSessionId, countDirectChildrenFromRows(rows, parentSessionId));
    })().catch((error) => {
      ctx.logger?.debug?.('commander-mode: 子智能体目录读取失败：%o', error);
      return markBranchSeedUnavailable(parentSessionId);
    }).finally(() => {
      durableBranchCountInflight.delete(parentSessionId);
    });
    durableBranchCountInflight.set(parentSessionId, promise);
    return promise;
  }

  /**
   * 判定一次「新建下级」是否放行，放行时**当场占预留位**。
   *
   * 1.96.1：判定与预留必须在**同一个 await 之后同步完成**——如果分成两个 async 函数
   * （先取数、再判定、再预留），同一步的并行调用会交错成「都读到旧计数、都放行」
   * （实测：预留写在调用方里的第一版，两个并发 `subagent` 调用仍然一起通过）。
   *
   * @param {string} parentSessionId - 父会话 id。
   * @param {object} layer - `branchLayerOf()` 的口径。
   * @param {AbortSignal} [signal] - 取消信号。
   * @returns {Promise<{ kind: 'deny', reason: string } | undefined>} 拒绝决策或放行。
   */
  async function decideAndReserveBranch(parentSessionId, layer, signal) {
    ensureBranchLedger();
    // 1.99.6 的三条**必须同时成立**的约束（每一条都是真机踩出来的）：
    //
    // 1) **同步先占位**：同一步里模型会连发多个 `subagent`，它们都在第一个 `await`
    //    处让出，看不到彼此 → 一起越过上限（沙箱上限 2，建成 3 个）。所以先同步占位。
    // 2) **首次判定要等基线**：历史已经超限的会话（例如已建 21 个、上限 8）必须**立刻**
    //    被拒，不能等异步抬升——那是 fail-open 的老路。之后基线进缓存，后续判定全同步。
    // 3) **放行即记账**（不等 `agent/created`）：那一刻 `requestHeader()` 还是 undefined，
    //    `noteBranchChild` 永远早退 → 额度从没记过（现场 session-226682a2：上限 8 建成 10 个）。
    const ownSlot = reserveBranchSlot(parentSessionId);
    let keepReservation = false;
    try {
      const seeded = await ensureDurableBranchCount(parentSessionId, signal);
      const before = quotaOf(currentBranchLedger(), parentSessionId);
      if (seeded.known && Number.isFinite(seeded.count)) {
        try {
          const raised = raiseBase(currentBranchLedger(), parentSessionId, seeded.count);
          if (raised.changed) persistBranchLedger();
        } catch (error) {
          ctx.logger?.warn?.('commander-mode: 抬升基线失败（忽略，账本仍生效）：%o', error);
        }
      } else if (before.count === 0) {
        // 既没有历史、又读不到目录 → fail-closed（可重试），不给无限放行留口子。
        ctx.logger?.warn?.(
          'commander-mode: 分支额度未知（无历史且基线读不到），拒绝新建（%s，会话 %s）',
          layer.kind, parentSessionId,
        );
        return evaluateBranchLimitUnavailable({ kind: layer.kind, limit: layer.limit, ownerLabel: layer.ownerLabel });
      }
      const quota = quotaOf(currentBranchLedger(), parentSessionId);
      // 额度 = 账本已占用 + **比我先到的在途调用**（用预留序号，不用 pending-1：
      // 并发兄弟是同时进来的，扣"自己一个"无法区分先后，会让先来的被后来的挡住）。
      // 旧口径（默认）还叠加 `createdAfterSeed`（agent/created 兑现的增量）——
      // 那是 1.99.5 及以前的唯一计数来源，不能在新代码里丢掉。
      const legacyCreated = readOptions()?.countQuotaOnAllow === true
        ? 0
        : (createdAfterSeed.get(parentSessionId) ?? 0);
      const current = quota.count + legacyCreated + ownSlot;
      const decision = evaluateBranchLimit({ kind: layer.kind, parentSessionId, current, limit: layer.limit, ownerLabel: layer.ownerLabel });
      if (decision.kind === 'deny') {
        ctx.logger?.info?.(
          'commander-mode: 分支上限拒绝（%s，当前 %d / 上限 %d，会话 %s）',
          layer.kind, current, layer.limit, parentSessionId,
        );
        return decision;
      }
      // 1.99.6：放行即记账（默认关，见 config 的 countQuotaOnAllow 说明）。
      if (readOptions()?.countQuotaOnAllow === true) {
        try {
          bumpQuota(currentBranchLedger(), parentSessionId);
          persistBranchLedger();
        } catch (error) {
          ctx.logger?.warn?.('commander-mode: 占用额度失败（内存账本仍生效）：%o', error);
        }
      } else {
        // 旧口径（1.99.5 及以前）：额度靠"预留位 + agent/created 兑现"。
        // 放行时**保留**占位，由 noteBranchChild / 工具失败路径归还。
        keepReservation = true;
      }
      return undefined;
    } finally {
      // 放行且走旧口径时保留占位（由创建兑现/失败归还）；其余情况立即释放。
      if (!keepReservation) releaseBranchReservation(parentSessionId);
    }
  }


  /**
   * 1.87.0：记一个下级（`agent/created` 时调用）。
   *
   * 父会话 id 从 `requestHeader().parentSession` 读；读不到就不记（宁可少算一次，
   * 也不要污染别人的额度）。
   *
   * @param {object} agent - 新建的 agent。
   * @returns {void}
   */
  function noteBranchChild(agent) {
    try {
      const childSessionId = sessionIdOf(agent);
      if (childSessionId === undefined) return;
      const header = typeof agent?.session?.requestHeader === 'function' ? agent.session.requestHeader() : undefined;
      const parentSessionId = typeof header?.parentSession === 'string' ? header.parentSession : '';
      if (parentSessionId === '') return;
      // 1.96.1：resume 会重复触发 agent/created（同一 childId），额度只按**首次**记。
      const firstSeen = branchRegistry.add(parentSessionId, childSessionId);
      if (firstSeen !== true) return;
      // 这次创建兑现了一次「预留位」（并行调用时预先占的额度）。
      releaseBranchReservation(parentSessionId);
      // 1.99.6：旧口径（`countQuotaOnAllow` 关，即默认）仍然靠这里累加增量：
      // 放行时占的预留位在此兑现，同时给 `createdAfterSeed` +1。
      // 新口径（开关打开）不用这条路径 —— 额度已经在放行时 bump 进账本。
      if (readOptions()?.countQuotaOnAllow !== true) {
        if (durableBranchCounts.has(parentSessionId)) {
          createdAfterSeed.set(parentSessionId, (createdAfterSeed.get(parentSessionId) ?? 0) + 1);
        }
      }
      // 1.99.6：账本口径下**这里不再计入额度**（见下）。
      //
      // 真机探针证明：`agent/created` 触发时 `agent.session.requestHeader()` 返回 **undefined**，
      // 所以上面「读 header 拿 parentSession」那两行**永远早退**——额度从没在这里记过数。
      // 这就是 session-226682a2「上限 8 却建成 10 个小组长」的真正根因：
      // 判定逻辑是对的，输入却永远是 0。
      //
      // 额度改由门禁自己记账：放行时 `bumpQuota`（落盘）、工具失败时 `refundQuota`。
      // 这样完全不依赖这个时刻还不可用的 header。
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录下级失败（忽略）：%o', error);
    }
  }

  /**
   * 1.87.0：释放一个下级占的额度（`agent/disposed` 时调用）。
   *
   * @param {object} agent - 被销毁的 agent。
   * @returns {void}
   */
  function forgetBranchChild(agent) {
    try {
      const childSessionId = sessionIdOf(agent);
      if (childSessionId === undefined) return;
      branchRegistry.remove(childSessionId);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 释放下级额度失败（忽略）：%o', error);
    }
  }

  /**
   * 1.88.0：判定「当前 agent 这一层」的分支上限口径。
   *
   * - 指挥官（非委派）→ 下级 = 小组长，上限 `maxTeammates`；
   * - L1 小组长（`delegationDepth === 1`）→ 下级 = 子智能体，上限 `maxFanoutPerLead`；
   * - 更深层级不受本插件限制（返回 undefined）。
   *
   * @param {object} agent - 发起动作的 agent。
   * @returns {{ kind: 'lead'|'subagent', limit: number, ownerLabel: string } | undefined} 口径；不适用时为 undefined。
   */
  function branchLayerOf(agent) {
    try {
      if (agent === undefined || agent === null) return undefined;
      const options = readOptions();
      const delegated = isDelegatedAgent(agent);
      if (!delegated) {
        return {
          kind: 'lead',
          limit: Number.isFinite(options?.maxTeammates) ? options.maxTeammates : DEFAULT_MAX_LEADS,
          ownerLabel: '指挥官本人',
        };
      }
      // 只有 L1（小组长）这一层受「每小组长 N 个小弟」约束。
      let depth = null;
      try {
        const header = typeof agent?.session?.requestHeader === 'function' ? agent.session.requestHeader() : undefined;
        depth = typeof header?.delegationDepth === 'number' ? header.delegationDepth : null;
      } catch {
        depth = null;
      }
      if (depth !== 1) return undefined;
      const parentSessionId = sessionIdOf(agent);
      const name = typeof agent?.name === 'string' && agent.name !== ''
        ? agent.name
        : (parentSessionId ?? '').slice(0, 8);
      return {
        kind: 'subagent',
        limit: Number.isFinite(options?.maxFanoutPerLead) ? options.maxFanoutPerLead : DEFAULT_MAX_SUBAGENTS_PER_LEAD,
        ownerLabel: `小组长 \`${name}\``,
      };
    } catch {
      return undefined;
    }
  }

  /**
   * 1.87.0 / 1.96.1：**分支上限硬门禁**——指挥官最多 `maxTeammates` 个小组长、每个小组长
   * 最多 `maxFanoutPerLead` 个子智能体（设置页可调，0 = 不限）。
   *
   * 1.96.1 修了两个让门禁形同虚设的问题（现场 session-af588779：上限 8、实际建到 23）：
   * - 计数来源改为「全局监听的内存计数 + 只读根目录的基线」（见上面的说明）；
   * - 基线读不到时**不再 fail-open**：拒绝本次新建并给出可恢复路径。硬门禁的语义是
   *   「不确定就不放行」——读不到就放行等于没有上限。
   *
   * @param {object} exec - `tools/pre-execute` 的执行上下文。
   * @returns {{ kind: 'deny', reason: string } | undefined} 拒绝决策或放行。
   */
  async function evaluateBranchGate(exec) {
    const toolName = typeof exec?.name === 'string' ? exec.name : '';
    if (toolName !== 'subagent' && toolName !== 'subagent_fork') return undefined;
    const agent = exec?.agent;
    if (agent === undefined || agent === null) return undefined;
    const parentSessionId = sessionIdOf(agent);
    if (parentSessionId === undefined) return undefined;
    const layer = branchLayerOf(agent);
    if (layer === undefined) return undefined;
    // 0 = 不限：不用读基线，直接放行。
    if (Number.isFinite(layer.limit) && Math.floor(layer.limit) === 0) return undefined;
    try {
      // 1.90.0 / 1.96.1：累计创建数 = max(本进程累计, 官方目录基线)——重启后按官方记录继续累计。
      return await decideAndReserveBranch(parentSessionId, layer, exec?.signal);
    } catch (error) {
      // 1.96.1：判定异常同样不能静默放行——按「基线未知」处理（可重试）。
      ctx.logger?.warn?.('commander-mode: 分支上限判定异常，按额度未知拒绝：%o', error);
      return evaluateBranchLimitUnavailable({ kind: layer.kind, limit: layer.limit, ownerLabel: layer.ownerLabel });
    }
  }

  /**
   * 1.88.0：**超限存量只读规则**（用户 2026-12-07）。
   *
   * 当活着的下级数 > 上限时，按「最近活跃」排序：前 `cap` 个仍可 `send_message` 派活/续做，
   * 其余为**只读**（只能 list/读会话）。这里只拦 `send_message`；新建仍由 1.87.0 的分支门禁拒绝。
   *
   * 目标名字 → 会话 id 用运行时 `subagents.resolveName()`（与 `send_message` 本身同一解析），
   * 解析失败/服务缺失一律放行（fail-open，不能把消息通道掐死）。
   *
   * @param {object} exec - `tools/pre-execute` 的执行上下文。
   * @returns {Promise<{ kind: 'deny', reason: string } | undefined>} 拒绝决策或放行。
   */
  async function evaluateReadOnlyMessageGate(exec) {
    try {
      if (typeof exec?.name !== 'string' || exec.name !== 'send_message') return undefined;
      const agent = exec?.agent;
      if (agent === undefined || agent === null) return undefined;
      const parentSessionId = sessionIdOf(agent);
      if (parentSessionId === undefined) return undefined;
      const layer = branchLayerOf(agent);
      if (layer === undefined || layer.limit === 0) return undefined;
      const children = branchRegistry.entries(parentSessionId);
      if (children.length <= layer.limit) return undefined;
      const targetName = typeof exec?.arguments?.agent === 'string' ? exec.arguments.agent : '';
      if (targetName === '') return undefined;
      const subagents = getService('subagents');
      if (subagents === undefined || typeof subagents.resolveName !== 'function') return undefined;
      const signal = exec?.signal !== undefined && exec.signal !== null
        ? exec.signal
        : new AbortController().signal;
      let targetSessionId;
      try {
        targetSessionId = await subagents.resolveName(agent, targetName, signal);
      } catch {
        return undefined;
      }
      const decision = evaluateOverLimitMessage({
        children,
        cap: layer.limit,
        targetSessionId,
        targetLabel: targetName,
        ownerLabel: layer.ownerLabel,
        kind: layer.kind,
      });
      if (decision === undefined) {
        // 允许的续做也算「最近活跃」。
        branchRegistry.touch(targetSessionId);
        return undefined;
      }
      ctx.logger?.info?.(
        'commander-mode: 拒绝给只读成员续做（%s，当前 %d / 上限 %d，会话 %s）',
        targetName, children.length, layer.limit, parentSessionId,
      );
      return decision;
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 只读成员判定失败，已放行：%o', error);
      return undefined;
    }
  }

  /**
   * 1.82.0：**本次进程启动以来，哪些会话已经被用户"唤醒"过**（收到过真实用户消息）。
   *
   * 用户硬要求：「重启后除非用户唤醒否则就不要出现看门狗」。
   * 内存态是有意的：进程重启后这个 Set 自然清空 = "没有任何会话被唤醒过"，
   * 于是所有主动投递（开场补投、监督器 wake/notify）在用户说话前一律静默。
   *
   * @type {Set<string>}
   */
  const userActivated = new Set();

  /**
   * 1.77.0：每个会话的「用户原话」缓冲与规范沉淀提示计数。
   *
   * 形状：`sessionId → { messages: Array<{text, at}>, digests: number, lastTop?: number }`。
   */
  const reminderStates = new Map();

  ctx.on('session/event', (session, event) => {
    try {
      const sessionId = session?.id;
      if (sessionId === undefined) return;
      // 1.88.0：刷新「最近活跃」——超限存量按最近活跃挑前 n 个可用（只是一次 Map 查找）。
      branchRegistry.touch(sessionId);
      // 1.99.14：**owner 会话的轨迹活动 = 停滞判据的第二条证据**。
      //
      // 现场（session-226682a2 的 build-lead）：它真在推进（写文档、跑构建、装机成功），
      // 但没调交票工具，于是 9.2.0 的"只看回报"判据把它判成"失联 14 分钟、催 23 次"。
      // 这里按 owner.sessionId 反查任务并刷新 lastOwnerEventAt —— 卡死的特征是"没有事件"，
      // 所以任何事件都算"还在动"。
      //
      // 节流：同一个 owner 每 15 秒最多写一次账本（session/event 很密集）。
      try {
        const nowAt = Number(event?.time) || Date.now();
        const lastTouch = ownerActivityTouchAt.get(sessionId) ?? 0;
        if (nowAt - lastTouch >= 15_000) {
          // 从组长会话 id 上溯到根会话（任务的归属是根会话），最多上溯 8 层防环。
          let cursor = sessionId;
          for (let depth = 0; depth < 8; depth += 1) {
            const parent = sessionParents.get(cursor);
            if (parent === undefined || parent === null || parent === '') break;
            cursor = parent;
          }
          const ledgerServiceInstance = getLedger();
          if (ledgerServiceInstance !== undefined && ledgerServiceInstance !== null
            && typeof ledgerServiceInstance.listTasks === 'function') {
            const owned = ledgerServiceInstance.listTasks(cursor, { includeEnded: false })
              .filter((task) => task?.owner?.sessionId === sessionId);
            for (const task of owned) {
              if (ledgerServiceInstance.touchOwnerActivity(task.id, cursor, nowAt) === true) {
                ownerActivityTouchAt.set(sessionId, nowAt);
              }
            }
          }
        }
      } catch (error) {
        ctx.logger?.debug?.('commander-mode: 记录 owner 轨迹活动失败（忽略）：%o', error);
      }
      // 1.62.0：先记「用户停手」——看门狗与收尾提醒在静默窗口内一律不动作。
      if (event?.type === 'turn/end' && isUserStop(event?.data?.reason)) {
        userStops.mark(sessionId, Number(event?.time) || Date.now());
        ctx.logger?.info?.('commander-mode: 用户主动停止（会话 %s）——看门狗已静默', sessionId);
      }
      const agentsService = getService('agents');
      const agent = agentsService !== undefined && typeof agentsService.get === 'function'
        ? agentsService.get(sessionId)
        : undefined;
      if (agent === undefined) return;
      // 1.93.1：工具表屏蔽必须发生在 `tools.resolve()` **之前**。实测本运行时：
      //   - `agent/created` 不会送到 preset 子行（监听器存在但事件收不到）；
      //   - `agent/pre-step` 在 `tools.resolve()` 之后（拦住也晚了一步）；
      //   - `user/message` 的派发时机也不可靠。
      // 可靠的早点是 `turn/start`（回合开始、步骤准备之前）。一个 agent 只挂一次（WeakSet）。
      if (event?.type === 'turn/start' || event?.type === 'user/message') {
        restrictExecutorToolsFor(agent);
      }
      supervisor.noteSessionEvent({ agent, event });
      // 1.77.0：收集用户原话，检测「反复提醒」→ 提示归纳成规范文件。
      observeUserReminder(agent, sessionId, event);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 监督器会话事件观察失败：%o', error);
    }
  });

  // 1.96.1：`branchRegistry` 的「最近活跃」也必须是全局的——子会话的 `session/event`
  // 不会送到 preset 子行（同一个 scope filter），只更新自己就永远排不出「最近活跃」，
  // 「超限存量只读」挑不出真正在用的前 n 个。只做一次 Map 查找，未知会话立即返回。
  ctx.on('session/event', (session) => {
    try {
      branchRegistry.touch(session?.id);
    } catch {
      // 计数观测失败不影响会话。
    }
  }, { global: true });

  // 7.22.0 退化输出看门狗：模型陷入重复循环时**在生成中途掐断**。
  // 现场 `94f76704`（子智能体 docs-checklist-spec）：单次输出 322,334 字、
  // `Emit` 5602 次 / `OK` 5115 次、**零工具调用**、持续 11 分钟，最后被 max-tokens 硬截断
  // （回合结束原因 {"kind":"max-tokens"}）。重复从第 64,306 字符开始，
  // 退化前是「Then write. Then verify. Then answer. … I'll now emit the tool call.」的自我催促。
  //
  // 为什么能掐断：运行时流式循环里每个 chunk 都 `signal.throwIfAborted()`，
  // 而 `agent.cancel()` 会 `this.phase.abort.abort(cause)` —— 中断当前回合。
  const degenerationTrackers = new Map();
  // 7.25.2 熔断：同一会话在短时间内被反复判定退化，说明「掐断」并没有让它恢复
  // （典型是检测器本身误报 —— 现场 `b885b225` 一分钟内连掐 6 次、26 个回合原地打转）。
  // 继续掐只会把回合预算烧光，所以阈值到了就**只告警、不再掐断**，交给 max-tokens 收场。
  const degenerationFires = new Map();
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    try {
      if (agent === undefined || readOptions().degenerationGuard === false) return;
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return;
      // 1.62.0：用户刚点停止 → 看门狗不动作（不 cancel、不 followup）。
      // 这时候的"重复输出"往往是用户中断造成的半截流，掐它只会让用户更困惑。
      if (userStops.isQuiet(sessionId)) {
        ctx.logger?.debug?.('commander-mode: 用户刚停止（会话 %s），跳过退化看门狗', sessionId);
        return;
      }
      let tracker = degenerationTrackers.get(sessionId);
      if (tracker === undefined) {
        tracker = new DegenerationTracker();
        degenerationTrackers.set(sessionId, tracker);
      }
      // 每次新尝试开始 → 重置（上一轮的累积不能算到这一轮）。
      if (frame?.type === 'start') { tracker.reset(); return; }
      const result = tracker.push(frame);
      if (!result.degenerate) return;

      // 熔断判定：滚动窗口内的掐断次数。
      const now = Date.now();
      const recent = (degenerationFires.get(sessionId) ?? []).filter((at) => now - at < DEGENERATION_FIRE_WINDOW_MS);
      if (recent.length >= DEGENERATION_FIRE_LIMIT) {
        degenerationFires.set(sessionId, recent);
        ctx.logger?.warn?.(
          'commander-mode: 会话 %s 在 %d 秒内已被判定退化 %d 次，停止继续掐断（疑似误报或模型无法自我纠正），交给回合自然收场',
          sessionId, Math.round(DEGENERATION_FIRE_WINDOW_MS / 1000), recent.length,
        );
        return;
      }
      recent.push(now);
      degenerationFires.set(sessionId, recent);

      // 掐断当前回合（保留收件箱，避免把已经排队的消息清掉），再把原因排给下一回合。
      const notice = buildDegenerationNotice({ pattern: result.pattern, count: result.count });
      try {
        // ⚠️ cause.kind 必须是运行时**封闭 union** 的成员（user / parent / hook / disposed）。
        // `agent-loop` 的 `abortedCancelCause()` 用一个 exhaustive switch 归一化 cause，
        // 未知成员走 `assertNever()` 抛错；该异常发生在 `finally` 之前，于是 `turnEnds`
        // 仍是 null，`finally` 照样 append `turn/end { turn, reason: null }` —— 一条
        // **永久写坏**的日志：投影层读 `event.data.reason.kind` 直接 TypeError，
        // 整个会话从此「历史加载失败」（0.2.2-rc.5 实测，2026-11-20 用户会话 01916ad6）。
        // 自定义语义只能塞进 `hook.reason` 这个自由字段。
        if (typeof agent.cancel === 'function') agent.cancel({ kind: 'hook', reason: 'degeneration' }, { keepInbox: true });
      } catch (error) {
        ctx.logger?.debug?.('commander-mode: 退化看门狗取消失败：%o', error);
      }
      try {
        if (typeof agent.followup === 'function') agent.followup({ id: randomUUID(), role: 'user', content: [{ type: 'text', text: notice }], source: { kind: 'dsh-commander-mode', form: 'notice', summary: '退化输出看门狗' } });
      } catch (error) {
        ctx.logger?.debug?.('commander-mode: 退化看门狗补说明失败：%o', error);
      }
      ctx.logger?.info?.('commander-mode: 检测到退化输出并已中断（会话 %s，片段「%s」重复 %d 次）', sessionId, String(result.pattern ?? '').slice(0, 20), result.count ?? 0);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 退化看门狗异常（按忽略处理）：%o', error);
    }
  });

  // 1.66.0 任务监督者（参考 OpenClaw 的 Advisor）：按时间/工具调用次数审查指挥者是否跑偏，
  // 命中就注入**一句**纠正；在正轨上不干预。默认关闭（与 Advisor 一致：每次审查多一次判断成本）。
  const taskAdvisorState = new Map(); // sessionId → { calls, lastReviewAt, recent, written, adviceTimes, lastAdviceTurn }

  /** 取（或补建）某会话的监督者状态。 */
  function advisorStateOf(sessionId) {
    let state = taskAdvisorState.get(sessionId);
    if (state === undefined) {
      state = { calls: 0, lastReviewAt: 0, recent: [], written: [], adviceTimes: [], lastAdviceTurn: 0 };
      taskAdvisorState.set(sessionId, state);
    }
    return state;
  }

  /** 读任务监督者配置（缺省即关闭）。 */
  function taskAdvisorOptions() {
    try {
      const options = readOptions();
      const raw = options?.taskAdvisor;
      if (raw === null || typeof raw !== 'object') return { ...DEFAULT_TASK_ADVISOR };
      return { ...DEFAULT_TASK_ADVISOR, ...raw };
    } catch {
      return { ...DEFAULT_TASK_ADVISOR };
    }
  }

  /**
   * 观测一次工具调用（喂给监督者：指纹、成败、写入路径）。
   *
   * @param {object} agent - 调用者。
   * @param {string} name - 工具名。
   * @param {unknown} args - 参数。
   * @param {unknown} result - 结果（含 isError / ok）。
   * @returns {void}
   */
  function observeForAdvisor(agent, name, args, result) {
    try {
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return;
      const state = advisorStateOf(sessionId);
      state.calls += 1;
      const failed = result?.isError === true || result?.ok === false;
      state.recent.push({ fingerprint: callFingerprint({ name, args }), failed });
      if (state.recent.length > 12) state.recent.shift();
      // 写入路径：write / edit 记录 file_path，供「范围外改动」判定。
      if ((name === 'write' || name === 'edit') && typeof args?.file_path === 'string') {
        state.written.push(args.file_path);
        if (state.written.length > 20) state.written.shift();
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 监督者观测失败（忽略）：%o', error);
    }
  }

  /**
   * 审查一次：命中跑偏就注入一句纠正（advisory only，不改任何状态）。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {number} turn - 当前回合号（冷却判定用）。
   * @returns {void}
   */
  function reviewForDrift(agent, turn) {
    try {
      const options = taskAdvisorOptions();
      if (options.enabled !== true) return;
      if (agent === undefined || agent === null) return;
      if (isDelegatedAgent(agent)) return; // 只审查指挥者本身，永不递归
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return;
      const now = Date.now();
      const state = advisorStateOf(sessionId);
      if (!shouldReview({
        now,
        lastReviewAt: state.lastReviewAt,
        callsSinceReview: state.calls,
        everyMinutes: options.everyMinutes,
        everyToolCalls: options.everyToolCalls,
      })) return;
      state.lastReviewAt = now;
      state.calls = 0;

      const ledger = getService('commanderLedger');
      const tasks = ledger !== null && ledger !== undefined && typeof ledger.listTasks === 'function'
        ? ledger.listTasks(sessionId, { includeEnded: false })
        : [];

      // 依次尝试各类确定性判据（一次只报最靠前的一条，避免堆叠刷屏）。
      const findings = [];
      const repeat = detectRepeatFailure({ recent: state.recent, threshold: options.repeatFailureThreshold });
      if (repeat !== null) findings.push(repeat);
      for (const hit of detectWaitCompleted({ tasks, members: readExecutorMembers(agent) })) findings.push(hit);
      for (const task of tasks) {
        const creep = detectScopeCreep({ task, written: state.written });
        if (creep !== null) { findings.push(creep); break; }
      }
      for (const task of tasks) {
        const fake = detectFalseResult({ task });
        if (fake !== null) { findings.push(fake); break; }
      }
      if (findings.length === 0) {
        ctx.logger?.debug?.('commander-mode: 监督者审查通过（会话 %s）', sessionId);
        return;
      }
      const gate = adviceGate({
        now,
        adviceTimes: state.adviceTimes,
        lastAdviceTurn: state.lastAdviceTurn,
        turn: Number(turn) || 0,
        immuneTurns: options.immuneTurns,
        maxAdvicePerHour: options.maxAdvicePerHour,
      });
      if (!gate.allowed) {
        ctx.logger?.debug?.('commander-mode: 监督者命中但被抑制（%s，会话 %s）', gate.reason, sessionId);
        return;
      }
      const text = renderCorrection(findings[0]);
      if (text === '') return;
      if (typeof agent.inject !== 'function') return;
      agent.inject({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'dsh-commander-mode', form: 'notice', summary: '任务监督者纠正' },
      });
      state.lastAdviceTurn = Number(turn) || 0;
      state.adviceTimes.push(now);
      ctx.logger?.warn?.('commander-mode: 监督者注入纠正（会话 %s，%s）', sessionId, findings[0].kind);
    } catch (error) {
      // 评审绝不能拖垮主循环。
      ctx.logger?.debug?.('commander-mode: 监督者审查失败（忽略）：%o', error);
    }
  }

  /**
   * 1.71.0：**自动回填**历史任务的 owner 会话（升级前的老账本 owner.sessionId 全是 null）。
   *
   * 规则见 `lib/owner-backfill.js`：能对上活 agent 就绑 sessionId（acting: 新单立刻受益），
   * 观察过现场但对不上就标 `alive: false`（让 Resume Brief 能点名失联）；
   * 读不到活 agent 列表时**什么都不做**（不猜）。
   *
   * 每个会话只跑一次（`backfilledSessions`），避免每轮重复落盘。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {void}
   */
  function backfillOwnerSessions(agent) {
    try {
      if (agent === undefined || agent === null) return;
      if (isDelegatedAgent(agent)) return;
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined || sessionId === '') return;
      const ledger = getService('commanderLedger');
      if (ledger === null || ledger === undefined || typeof ledger.listTasks !== 'function') return;
      const agentsService = getService('agents');
      const liveAgents = agentsService !== undefined && typeof agentsService.list === 'function' ? agentsService.list() : undefined;
      if (!Array.isArray(liveAgents)) return; // 看不到现场 → 不猜
      const tasks = ledger.listTasks(sessionId, { includeEnded: false });
      const liveSessions = new Set();
      for (const live of liveAgents) {
        const id = String(live?.session?.id ?? '');
        if (id !== '') liveSessions.add(id);
      }
      const plan = planOwnerBackfill({
        tasks,
        liveByName: liveSessionsByName(liveAgents),
        liveSessions,
        observed: true,
      });
      if (plan.patches.length === 0) return;
      for (const patch of plan.patches) {
        try {
          ledger.setOwner(patch.taskId, sessionId, patch.owner);
        } catch { /* 单条失败不影响其它 */ }
      }
      ctx.logger?.info?.(
        'commander-mode: owner 会话回填完成（绑定 %d / 标失联 %d / 跳过 %d）',
        plan.bound,
        plan.markedLost,
        plan.skipped,
      );
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: owner 会话回填失败（忽略）：%o', error);
    }
  }

  /**
   * 1.70.0：把新建小组长的 **sessionId** 回写进工单的 owner（重启恢复的前提）。
   *
   * 现场（2026-12-02，用户问「为什么指挥官重启后重新分配任务要这么久」）：
   * 账本里 201 张任务的 `owner.sessionId` **全部是 null**，只有 `owner.name`（还常常是
   * "lead" 这种泛名）与 `assignment.ref`（小组长名字）。于是重启后：
   *
   * - 工单在（87 张），但**无法判定哪个 owner 还活着**——名字指向的 agent 已随重启消失；
   * - 指挥官只能自己 `list_agents` / `grep` / `read` 去摸现场，再重新建单派人；
   * - 实测恢复后前 3 个回合就要 **25-37 次工具调用**（大量是 grep/read/glob 重摸现场）。
   *
   * 修法：小组长一被创建就把它的 sessionId 写进对应任务（按名字匹配 `assignment.ref` /
   * `owner.name`）。重启后插件即可**确定性**判断「这个 owner 的会话已不在」。
   *
   * @param {object} agent - 新建的 agent（被委派的小组长 / 子智能体）。
   * @returns {void}
   */
  function bindOwnerSession(agent) {
    try {
      if (agent === undefined || agent === null) return;
      if (!isDelegatedAgent(agent)) return;
      const ledger = getService('commanderLedger');
      if (ledger === null || ledger === undefined || typeof ledger.setOwner !== 'function') return;
      const name = typeof agent?.name === 'string' ? agent.name.trim() : '';
      const childSessionId = String(agent?.session?.id ?? '');
      const parentSessionId = String(agent?.session?.requestHeader?.()?.parentSession ?? '');
      if (name === '' || childSessionId === '' || parentSessionId === '') return;
      const tasks = typeof ledger.listTasks === 'function' ? ledger.listTasks(parentSessionId, { includeEnded: false }) : [];
      for (const task of tasks) {
        if (task === null || typeof task !== 'object') continue;
        const ref = typeof task.assignment?.ref === 'string' ? task.assignment.ref.trim() : '';
        const ownerName = typeof task.owner?.name === 'string' ? task.owner.name.trim() : '';
        if (ref !== name && ownerName !== name) continue;
        if (typeof task.owner?.sessionId === 'string' && task.owner.sessionId === childSessionId) return;
        ledger.setOwner(task.id, parentSessionId, { sessionId: childSessionId, name, alive: true });
        ctx.logger?.debug?.('commander-mode: 已把小组长 %s 的会话绑定到 %s', name, task.id);
        return;
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 绑定 owner 会话失败（忽略）：%o', error);
    }
  }

  /**
   * 1.65.0：把小组长的一次「发消息」当作一次进度回报落进父会话登记册。
   *
   * 只更新 `assignment.lastReportAt` 与 `report='progress'`（若原本为空），
   * **不动终态**：done / cancelled 仍由指挥官用 `commander_ticket_update` 结算（心跳只记 progress）。
   *
   * 1.97.2：匹配口径改为 **owner.sessionId 优先、名字兜底**。真实 Loader E2E 发现
   * `exec.agent.name` 在运行时不可信（现场是泛名 `lead`），只按名字匹配会让心跳再次静默失效。
   *
   * @param {object} agent - 发出消息的 agent（小组长 / 子智能体）。
   * @returns {void}
   */
  function noteLeadHeartbeat(agent) {
    try {
      const ledger = getService('commanderLedger');
      if (ledger === null || ledger === undefined || typeof ledger.recordReport !== 'function') return;
      const name = typeof agent?.name === 'string' ? agent.name : '';
      const childSessionId = String(agent?.session?.id ?? '');
      const parentSession = String(agent?.session?.requestHeader?.()?.parentSession ?? '');
      if ((name === '' && childSessionId === '') || parentSession === '') return;
      const tasks = typeof ledger.listTasks === 'function' ? ledger.listTasks(parentSession, { includeEnded: false }) : [];
      for (const task of tasks) {
        if (task?.state !== 'working') continue;
        const bySession = childSessionId !== '' && task?.owner?.sessionId === childSessionId;
        const byName = name !== '' && task?.owner?.name === name;
        if (!bySession && !byName) continue;
        if (task?.assignment?.report === 'ready') continue;
        ledger.recordReport(task.id, parentSession, {
          // 1.97.0 修：`recordReport` 期望 `{status}`（applyReport 按六态映射七态）；
          // 旧代码写成 `{report:'progress'}`，`status` 为 undefined → applyReport 抛
          // 「未知的回报状态」→ 被本函数 catch 成 debug 日志吞掉。于是 1.65.0 的
          // 「小组长发消息 = 一次进度回报」**从未生效**，lastReportAt 一直是 null，
          // 监督器每轮误报停滞（session-3d42f633 里反复出现的"尚未回报"就有它一份）。
          status: 'progress',
          summary: '（小组长发来消息，自动记为一次进度回报）',
        });
        ctx.logger?.debug?.('commander-mode: 已把小组长 %s 的消息记为一次进度回报（%s）', bySession ? childSessionId : name, task.id);
        return;
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录小组长心跳失败（忽略）：%o', error);
    }
  }

  // 计划清单只在 `todo_write` 成功之后才算更新（整表替换语义）。记它的作用有两个：
  // ① 判断"任务结算之后计划清单有没有更新过"；② 看板里给出清单的完成进度。
  ctx.on('tools/post-execute', (exec, _result, next) => {
    try {
      const agent = exec?.agent;
      // 1.96.1：分支预留位在工具失败时归还——这次派发没有建成 child，不能占额度。
      if ((exec?.name === 'subagent' || exec?.name === 'subagent_fork') && _result?.isError === true) {
        releaseBranchReservation(sessionIdOf(agent));
        // 1.99.6：放行时占的额度要还（这次没建成人）。
        try {
          const parentSessionId = sessionIdOf(agent);
          if (parentSessionId !== undefined) {
            ensureBranchLedger();
            const refunded = refundQuota(currentBranchLedger(), parentSessionId);
            if (refunded.refunded) persistBranchLedger();
          }
        } catch (error) {
          ctx.logger?.warn?.('commander-mode: 归还额度失败（只多算不少算）：%o', error);
        }
      }
      // 7.17.0：记录新建小组长的**功能定位**（不依赖工单——挂 `settleObservedDispatch` 里
      // 会被"必须有 [ticket:t-N]"的前置条件挡掉，那正是本版第一次实现时的漏洞）。
      observeLeadRole(exec, _result);
      if (agent !== undefined && !isDelegatedAgent(agent) && ledgerEnabled()) {
        observePlanConfirmation(exec, _result);
        observeOneShotSettlement(exec, _result);
        settleObservedDispatch(exec, _result);
        reportDispatchFailure(exec, _result);
      }
      // 9.0.0：监督器的工具后对账——任何工具调用都可能改变事实源（团队板 / goal / 成员 /
      // 工单），工单类工具变更后立即对账一次；todo 快照单独记（它是续跑判定的事实源之一）。
      if (agent !== undefined && !isDelegatedAgent(agent)) {
        void supervisor.noteToolCall({
          agent,
          name: typeof exec?.name === 'string' ? exec.name : '',
          args: exec?.arguments,
          result: _result,
        });
      }
      if (exec?.name === 'todo_write' && agent !== undefined && !isDelegatedAgent(agent)) {
        supervisor.noteTodoWrite({ agent, args: exec.arguments });
      }
      // 1.65.0：**把「小组长发消息」也算一次进度回报**。
      //
      // 现场（Boardmate 会话）：小组长 round6-run 每 10 分钟发一次心跳消息给指挥官，
      // 但登记册里 t-1012 的 `last_report_at` 一直是 null —— 因为心跳走的是 `send_message`，
      // 没调 `commander_ticket_update`。于是停滞规则每轮都判它停滞，
      // 一次会话注入了 **1708 条**「已派发但超过 N 分钟没有新动静」，刷屏、污染上下文、
      // 把指挥官反复推向同一张单（最后甚至卡在模型请求超时上）。
      //
      // 修法：小组长成功发出消息 = 它确实产生了新进展，替它落一次 progress 回报。
      // 不要求它多调一个工具，也不改变状态机（仍由它自己决定何时 ready/done）。
      if (exec?.name === 'send_message' && agent !== undefined && isDelegatedAgent(agent)) {
        noteLeadHeartbeat(agent);
      }
      // 1.66.0 任务监督者：只观测指挥者自己的工具调用。
      if (agent !== undefined && !isDelegatedAgent(agent)) {
        observeForAdvisor(agent, typeof exec?.name === 'string' ? exec.name : '', exec?.arguments, _result);
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录计划清单失败：%o', error);
    }
    return typeof next === 'function' ? next() : undefined;
  });

  // 回合要结束了、结算却还没同步 → 在同一个回合里补一次提醒（每回合最多一次）。
  // 这是"事后"的兜底：正常情况下运行时时上下文里的同步看板已经让模型在回复前就同步完。
  ctx.on('agent/turn-stopping', (payload) => {
    try {
      const agent = payload?.agent;
      if (agent === undefined) return;
      if (payload?.signal?.aborted === true) return;
      // 1.62.0：用户主动停止的回合，收尾提醒（监督器摘要 / 吞吐点名 / 在飞下级 advisory）
      // 一律不注入——用户已经明确要它停，插件再补一句就是"我停了它又动"。
      // 1.66.0 任务监督者：回合收尾时按触发条件审查一次（命中只注入一句纠正）。
      reviewForDrift(agent, payload?.turn);
      const stoppingSessionId = sessionIdOf(agent);
      if (stoppingSessionId !== undefined && userStops.isQuiet(stoppingSessionId)) {
        ctx.logger?.debug?.('commander-mode: 用户刚停止（会话 %s），跳过回合收尾提醒', stoppingSessionId);
        return;
      }
      // 7.24.0 修3：小组长 / 子智能体收尾前，若台账仍有在飞下级 → 注入一次 advisory
      // （不硬拦、同一回合只注一次；读不到成员快照时按"未知"不注入）。
      if (isDelegatedAgent(agent)) {
        if (typeof agent.inject !== 'function') return;
        const advisory = buildInFlightAdvisory({
          members: readExecutorMembers(agent),
          depth: delegationDepthOf(agent),
        });
        if (advisory === '') return;
        const turn = payload?.turn;
        const advisoryKey = `in-flight:${String(agent.session?.id ?? agent.id)}:${String(turn)}`;
        if (nudgedTurns.has(advisoryKey)) return;
        if (nudgedTurns.size > 256) nudgedTurns.clear();
        nudgedTurns.add(advisoryKey);
        agent.inject({
          id: randomUUID(),
          role: 'user',
          content: [{ type: 'text', text: advisory }],
          source: { kind: 'dsh-commander-mode', form: 'notice', summary: '在下级未收尾提醒' },
        });
        ctx.logger?.info?.('commander-mode: 执行者收尾时仍有在飞下级，已注入提醒（turn=%s）', String(turn));
        return;
      }
      // 9.0.0：任务登记册的收尾提醒——attention 摘要（等人决定 / 阻塞 / 失败 / 停滞）
      // + 「建单未派」advisory，都由监督器从登记册派生。同一回合最多一次；内容为空就
      // 不注入（留给下一步的运行时上下文承载，不打断回合）。
      if (typeof agent.inject !== 'function') return;
      const text = supervisor.buildTurnNotice(agent, { quota: readBranchQuotaView(agent) });
      // 1.57.0：吞吐不足提醒——指挥官默认并行推进多条任务，整回合只做一件（或只催办）要点名。
      const throughput = supervisor.noteTurnStopping({ agent, turn: payload?.turn });
      const notice = [text, throughput].filter((part) => typeof part === 'string' && part !== '').join('\n\n');
      if (notice === '') return;

      const turn = payload?.turn;
      const key = `${String(agent.session?.id ?? agent.id)}:${String(turn)}`;
      if (nudgedTurns.has(key)) return; // 同一回合只兜一次，否则会死循环
      if (nudgedTurns.size > 256) nudgedTurns.clear();
      nudgedTurns.add(key);

      agent.inject({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: notice }],
        // 不是 `kind: 'user'`：这是插件提醒，不是用户发言（技能手势扫描只读真正的用户输入）。
        source: { kind: 'dsh-commander-mode', form: 'notice', summary: '任务登记册提醒' },
      });
      ctx.logger?.info?.('commander-mode: 回合收尾提醒已注入（登记册 attention / 建单未派，turn=%s）', String(turn));
    } catch (error) {
      // 兜底钩子自己出错绝不能把回合弄挂 —— 最坏情况是少一次提醒。
      ctx.logger?.warn?.('commander-mode: 结算同步兜底失败：%o', error);
    }
  });

  // ---------------------------------------------------------------- 门禁 ---

  /**
   * 该 agent 实际能用的工具名，以及其中有没有"把活派出去"的通道。
   *
   * 读 `agent.ctx.tools.schemas()` —— 在 agent 自己的作用域里求值，所以能看见 agent
   * 作用域注册的工具（Team 工具不在 preset scope 的视图里）。
   *
   * 读不到时返回 `undefined`（未知），判定按"有"处理；读到空视图同样当作"读不到"——
   * 0.1.x 的教训：`dsh-web-app` 把能力行全局禁用、工具在 preset 层，空视图被当成事实会
   * 让门禁整个失效。
   *
   * specialist 工具名是动态的（`subagent_<id>`），这里按前缀识别：只要工具视图里有
   * `subagent_*`，它就有派发通道 —— 不看配置名册，因为"配置里有"不等于"这个会话里有"。
   */
  const inspectAgentTools = (agent) => {
    const availableTools = agentToolNames(agent);
    if (availableTools === undefined) return { availableTools, canDelegate: undefined };
    // 3.4.0：不能只看"视图里有"——用户可能把派发工具写进 `blockedTools`。
    // 7.0.0：指挥官的通道只剩建小组长（`subagent` / `subagent_fork` / `send_message`）；
    // `workflow` / 名册专家 / Worker Session 都是硬门禁拒绝，不算通道（否则会误判死锁）。
    let blocked = [];
    try {
      const options = readOptions();
      blocked = Array.isArray(options.blockedTools) ? options.blockedTools : [];
    } catch {
      // 读不到配置时按默认（有派活通道）处理，宁可漏拦。
    }
    return {
      availableTools,
      canDelegate: hasUsableDispatchChannel({ availableTools, blocked }),
    };
  };

  /**
   * 这个工具名是否落在 3.0.0 的三层指挥链门禁里。
   *
   * 用名字先做一次廉价过滤：绝大多数工具调用不该为了判定去读一次工具视图。
   *
   * 7.0.0：`subagent_<id>` 已从这份清单移出 —— 它改由**无条件**的
   * `evaluateCommanderChannels()` 硬门禁处理（不再受 `delegationHierarchy` 控制）。
   *
   * @param {string} toolName - 工具名。
   * @returns {boolean} 是否需要跑 `evaluateBoardWrite` / `evaluateTicketWrite`。
   */
  const isHierarchyGatedTool = (toolName) => toolName === 'team_task_update'
    || toolName === 'commander_ticket_update';

  // 3.3.0：监听器改成 async —— 派发门禁需要 await「补建任务板投影」（自愈）。
  // 事件本身是 waterfall（返回 Promise<PreToolDecision>），异步监听器是受支持的。
  ctx.on('tools/pre-execute', async (exec, next) => {
    try {
      const toolName = typeof exec?.name === 'string' ? exec.name : '';

      // ---------------------------------------------------------------- 7.0.0 ---
      // 派发通道**硬门禁**（用户硬要求，不可配置、无开关）：指挥官只能建小组长。
      // 在**所有其它判定之前**无条件执行 —— 它不属于 `delegationHierarchy` 的可选子集：
      // 关掉层级门禁也不能让指挥官用 workflow / 一次性专家 / Worker Session 绕开小组长层。
      // 只拦指挥官本人（`isDelegatedAgent` 命中即放行：小组长派自己的手下是 L1→L2）。
      // 拒绝理由按 agent 实际拥有的工具生成，并带「需要小组长 / 小组长失败」的恢复阶梯。
      const channelDecision = evaluateCommanderChannels({
        agent: exec?.agent,
        name: toolName,
        availableTools: agentToolNames(exec?.agent),
      });
      if (channelDecision !== undefined) {
        ctx.logger?.info?.('commander-mode: 拒绝指挥官换派发通道（%s）', toolName);
        return channelDecision;
      }

      // 7.26.0 CC 变体门禁：小组长这一层不许再派 DSH 子智能体（只能 `subagent_claude_code`）。
      // 只对子级生效（`evaluateCcDelegation` 内部按 `isDelegatedAgent` 判），指挥官本人照旧
      // 用 `subagent` 建小组长。排在 `observeDelegation` 之前：被拒的尝试不能计入派发统计。
      {
        const ccDecision = evaluateCcDelegation({
          agent: exec?.agent,
          name: toolName,
          variant: delegationVariantOf(exec?.agent),
        });
        if (ccDecision !== undefined) {
          ctx.logger?.info?.('commander-mode: 拒绝小组长在 CC 模式下派 DSH 子智能体（%s）', toolName);
          return ccDecision;
        }
      }

      // 7.27.0 CC 产能门禁：小组长不许自己实现（write / edit / apply_patch），活要交给 CC。
      // 用户 2026-11-20：「cc 模式时，要尽可能把活交给 cc 来干」——只换下级不够，
      // 小组长手里留着 write/edit 就会图省事自己写，CC 的隔离与原生工具链都白搭。
      // 只拦"实现动作"：read / grep / pwsh（跑测试、看 diff）仍留给它验收。
      {
        const execDecision = evaluateCcExecution({
          agent: exec?.agent,
          name: toolName,
          variant: delegationVariantOf(exec?.agent),
        });
        if (execDecision !== undefined) {
          ctx.logger?.info?.('commander-mode: 拒绝小组长在 CC 模式下自己实现（%s）', toolName);
          return execDecision;
        }
      }

      // 3.0.0 三层指挥链门禁：任务板进展/排期、工单推进状态都归小组长。
      // 只对指挥官本人生效（门禁内部按 isDelegatedAgent 放行子级），受
      // `delegationHierarchy` 控制（false = 只留协议约束，回到 2.x 行为）。
      // ⚠️ 必须在 `observeDelegation` **之前**判定：被拒的派发尝试不能进入派发通道统计，
      // 否则看板会把"被门禁拒掉的一次性派发"误报成"派活全走一次性 specialist"。
      // 两条都排在"记 Assignment"之前，避免"先记账、再拒绝"留下幽灵派发。
      if (readOptions().delegationHierarchy !== false && isHierarchyGatedTool(toolName)) {
        const hierarchyAgent = exec?.agent;
        // 拒绝理由必须按 agent **实际拥有**的工具生成，否则会点名一个它没有的工具。
        const hierarchyTools = agentToolNames(hierarchyAgent);
        const hierarchyDecision = evaluateBoardWrite({
          agent: hierarchyAgent,
          name: toolName,
          args: exec?.arguments,
          availableTools: hierarchyTools,
        })
          ?? evaluateTicketWrite({
            agent: hierarchyAgent,
            name: toolName,
            args: exec?.arguments,
            availableTools: hierarchyTools,
          });
        if (hierarchyDecision !== undefined) {
          ctx.logger?.info?.('commander-mode: 拒绝指挥官自己写团队进度（%s）', toolName);
          return hierarchyDecision;
        }
      }

      // 1.96.1：**分支上限硬门禁不在这里**——它挪到「计划授权/工单门禁之后」（见本监听尾部）。
      // 原因：被授权门禁拒掉的尝试并没有真的派出去，不能占额度；而放行时的预留位必须在
      // 「一定会执行工具」之后才占。

      // 1.88.0 **超限存量只读规则**（用户 2026-12-07）：活子数 > 上限时，前 n 个（按最近活跃）
      // 仍可 `send_message` 派活/续做，其余为只读；新建仍由上一条分支门禁拒绝。
      {
        const readonlyDecision = await evaluateReadOnlyMessageGate(exec);
        if (readonlyDecision !== undefined) return readonlyDecision;
      }

      // 7.2.0 完成语义门禁（用户 2026-11-14 硬要求）：小组长的下级没干完，不能把小组长
      // 算作完成。`evaluateTicketWrite` 刻意放行 `done`（那是指挥官的验收动作），所以
      // "验收动作本身是否成立"要在这里单独判：读这张工单派出去的小组长，若它的子树里还有
      // `running` 的行，就拒绝结算。
      //
      // 只认正面证据：读不到 ledger / subagents / 身份一律放行（见 guard.js 的注释）。
      // 放在层级门禁之后：`done` 本来就不受层级门禁管，两者不重叠。
      // 1.96.0：先排查再问用户。只有指挥官能问（运行时对 delegated 报 DELEGATED_CALLER），
      // 但没有调查就提问等于把用户当搜索引擎；确定性判据 = 本回合至少 2 次工具结果。
      if (toolName === 'ask_user_question') {
        const askDecision = evaluateAskAfterInvestigation({ agent: exec?.agent, name: toolName });
        if (askDecision !== undefined) {
          ctx.logger?.info?.('commander-mode: 拒绝未排查就问用户');
          return askDecision;
        }
        // 1.99.17：**一次只问一个问题**（`questions` 只放 1 个）。用户反馈一次抛多个问题会漏答、
        // 答错，方向修正成本更高；默认开，`oneQuestionAtATime: false` 可关（逃生阀）。
        const oneQuestionDecision = evaluateOneQuestionAtATime({
          agent: exec?.agent,
          name: toolName,
          args: exec?.arguments,
          enabled: readOptions().oneQuestionAtATime,
        });
        if (oneQuestionDecision !== undefined) {
          ctx.logger?.info?.('commander-mode: 拒绝一次问多个问题（一次只问一个）');
          return oneQuestionDecision;
        }
      }

      if (toolName === 'commander_ticket_update') {
        const settleDecision = await evaluateTicketSettle({
          agent: exec?.agent,
          name: toolName,
          args: exec?.arguments,
          ledger: getLedger(),
          subagents: getService('subagents'),
          sessionId: sessionIdOf(exec?.agent),
        });
        if (settleDecision !== undefined) {
          ctx.logger?.info?.('commander-mode: 拒绝在小组长下级未收尾时结算工单');
          return settleDecision;
        }
      }

      // 0.5.0：记一笔派发通道（Team / 一次性），供"团队闲置"判定使用。
      // 走到这里说明层级门禁已经放行（被拒的尝试在上面 return 了，不计入统计）。
      observeDelegation(exec);

      const blockedSet = new Set(readOptions().blockedTools ?? DEFAULT_BLOCKED_TOOLS);
      // 快路径：绝大多数调用既不在拦截清单里，也不是 Lead 发起的。
      if (blockedSet.has(toolName) && !isDelegatedAgent(exec?.agent)) {
        const { availableTools, canDelegate } = inspectAgentTools(exec.agent);
        const decision = evaluatePreExecute({
          agent: exec.agent,
          name: toolName,
          blocked: blockedSet,
          canDelegate,
          availableTools,
        });
        if (decision !== undefined) {
          ctx.logger?.info?.('commander-mode: 拒绝指挥者自己调用 %s（已要求改为派发）', toolName);
          return decision;
        }
      }

      // 3.1.0 / 3.2.0「禁止等待子智能体」：本模式里任何 agent 调 `wait_agent` **无条件拒绝**。
      // 用户 2026-11-11 补充要求：禁止等待、不设开关；随后追加「不要等」→ 整条链都不许等
      // （指挥官、小组长、子智能体一视同仁）。所以这里不读任何配置项
      // （`delegationHierarchy` / `blockedTools` / 已移除的 `maxWaitMs` 都不影响它）。
      // 1.72.0：**禁止指挥官用 `team_task_update reassign`**。
      //
      // 现场（session-8ec2b056，用户截图）：最后那次 `team_task_update`（reassign task-259
      // → scale7-app-lead2）**卡了 6 分 48 秒**才返回 `Error: subagent listing was cancelled`；
      // 期间用户问「进度如何？」完全进不来（回合没结束），最后被用户中止。
      //
      // 根因（读运行时源码确认）：该动作要把 **owner 名字解析成 session id** ——
      // `subagent.resolveAgentPath()` → `listChildren()` → `sessionQuery.observeSession(父会话)`。
      // 父会话 4.7 万事件、100+ 子会话时这一步要几十秒到几分钟；实测该工具
      // **p50 就有 35 秒、max 464 秒**（21 次调用）。
      //
      // 而指挥者根本不需要它：改负责人用 `commander_ticket_update`（插件任务登记册，O(1)
      // 写入，不解析子会话树）+ `send_message` 通知新 owner 即可。
      if (toolName === 'team_task_update' && !isDelegatedAgent(exec?.agent)) {
        let action = '';
        try {
          const args = typeof exec?.arguments === 'string' ? JSON.parse(exec.arguments) : (exec?.arguments ?? {});
          action = typeof args?.action === 'string' ? args.action : '';
        } catch { /* 解析失败按非 reassign 处理 */ }
        if (action === 'reassign') {
          ctx.logger?.info?.('commander-mode: 拒绝指挥者的 team_task_update reassign（会解析子会话树，已知要几十秒到几分钟）');
          return {
            kind: 'deny',
            reason: [
              '**不要用 `team_task_update reassign` 改负责人**：它要把 owner 名字解析成 session id，',
              '需要遍历整棵子会话树——父会话大时**几十秒到几分钟**（实测 p50 35 秒、最长 464 秒），',
              '期间你的回合发不出任何东西，用户看到的只是「卡住」。',
              '',
              '改用这条（写入是 O(1)，不解析子会话树）：',
              '1）**通常什么都不用做**：1.83.0 起 `subagent` / `send_message` 派发时**自动把 owner',
              '   记到目标小组长名下**（"派发即认主"），不会再停在 `lead`；',
              '2）只有当 owner 已经错了（例如历史任务停在 `lead`）才需要显式改：',
              '   `commander_ticket_update {"ticket":"t-1","owner":"git-nas-lead"}`'
              + '（泛名如 `lead` 会被拒绝，传空串表示清空）；',
              '3）`send_message` 通知新 owner 接手（任务书首行带 `[ticket:<id>]`）。',
              '共享任务板的 owner 由订阅方按需读取，**不需要你在这里同步改名**。',
            ].join('\n'),
          };
        }
      }

      // 1.73.0：**禁止指挥者用 `session_resume_subagents`**（与 1.72.0 的 reassign 同一个病根）。
      //
      // 实测（2026-12-02，两个会话最近 4 小时窗口）：
      // - 8ec2b056：`team_task_update`（reassign）p50 **408 秒**、max 698 秒；
      // - 6b630cba：`session_resume_subagents` p50 **530 秒**、max **1279 秒**（21 分钟），
      //   `list_agents` p50 518 秒。
      //
      // 这几个工具的共同点：都要**遍历子会话目录 / 观察父会话**（`observeSession`）。
      // 父会话 4.7 万事件、100+ 子会话时就是分钟级，而它跑的时候用户什么都发不进来。
      //
      // 指挥者不需要它：冷掉的小组长应由 `subagent` 重新建人 + `send_message` 派活
      // （1.70.0 起登记册记了 owner 的 sessionId，重启后 Resume Brief 能确定性点名失联）。
      if (toolName === 'session_resume_subagents' && !isDelegatedAgent(exec?.agent)) {
        ctx.logger?.info?.('commander-mode: 拒绝指挥者的 session_resume_subagents（遍历子会话树，实测最长 21 分钟）');
        return {
          kind: 'deny',
          reason: [
            '**不要用 `session_resume_subagents`**：它要遍历整棵子会话树（`observeSession`），',
            '大会话上一次 **530 秒中位、最长 1279 秒**——跑的时候你的回合发不出任何东西。',
            '',
            '改用这条：',
            '1）看登记册的 Resume Brief 与任务行——owner 若标了「已失联」，说明那个会话确实没了；',
            '2）`subagent` 建一个新小组长（或复用已 alive 的），`send_message` 派活，任务书首行带 `[ticket:<id>]`；',
            '3）`commander_ticket_update` 把新 owner 记上。',
            '重启后的恢复本来就走这条，不需要先把旧会话「捞回来」。',
          ].join('\n'),
        };
      }

      // 1.80.0：**同样禁止指挥者用 `list_agents`**（1.73.0 的注释里已经量到它 p50 518 秒，
      // 但当时只拦了 `session_resume_subagents`，把这个漏了）。
      //
      // 现场（2026-12-03 13:56:57，session-6b630cba）：`list_agents` 调用发出后 **4 分钟仍未返回**，
      // 整个回合（turn 672 step 9）卡在那里，用户消息进不来。该会话累计调过 **325 次 `subagent`**，
      // 子代理树规模巨大——而 `list_agents` 要遍历整棵树，代价随规模线性上升。
      //
      // 指挥者真正需要的是「谁在跑、谁空闲、谁失联」，这三样登记册都有：
      // - `commander_tickets` 给出每张单的 owner / 状态 / alive；
      // - Resume Brief 会点名失联 owner；
      // - `send_message` 本身就是投递（成功即说明那个小组长可达）。
      //
      // ## 1.99.4：从「无条件拒绝」改为「**按估算规模**放行」
      //
      // 背景：1.96.1 起已用累计额度硬门禁限制新建（`maxTeammates` / `maxFanoutPerLead`，
      // 默认 8 / 4 → 默认树 ≤ 1 + 8 + 32 = 41 个节点）。但**上限生效 ≠ 这条拦截可以去掉**：
      //
      // 1. **历史大树不会缩**：额度是累计口径（只增不减），升级前建过的 325 个永远在树里；
      // 2. **用户可以调大上限**（0–64 / 0–64），调到 64/64 时理论树 4161 个节点；
      // 3. 代价模型是「**每个节点各读一次会话**」（`listDescendants` → 逐节点
      //    `observeSession`），冷子会话要重放日志——单节点成本与规模无关。
      //
      // 所以判据换成**估算节点数**（`estimateSubtreeSize`，纯内存 Map 查找、零 IO）：
      // 预算内（默认 40）放行，超预算仍走缓存快照。这样默认配置下的正常会话恢复使用
      // `list_agents` 的能力，而历史 325 的会话与"调大上限"的会话仍被挡住。
      if (toolName === 'list_agents' && !isDelegatedAgent(exec?.agent)) {
        // 门禁自己绝不能把工具打挂：估算失败时按"超预算"处理（保守拒绝 + 快照），
        // 而不是把异常抛进工具结果（那会变成 `Error: Cannot read properties of ...`）。
        let estimate = { total: Number.POSITIVE_INFINITY, direct: 0, byLead: [] };
        try {
          estimate = estimateSubtreeSize(branchRegistry, sessionIdOf(exec?.agent) ?? '');
        } catch (error) {
          ctx.logger?.warn?.('commander-mode: 估算子树规模失败（按超预算处理）：%o', error);
        }
        // 1.99.4：**默认关**（relaxListAgents）。真机验证发现指挥者模式下放行会抛
        // `Cannot read properties of undefined (reading 'kind')`（标准模式正常），
        // 说明这条工具在指挥者环境里还有一处未定位缺陷——旧硬拦把它掩盖了。
        // 修掉那个缺陷前保持现状：能力不退化（快照 + 登记册照常可用）。
        const relaxed = readOptions()?.relaxListAgents === true;
        if (relaxed && estimate.total <= LIST_AGENTS_NODE_BUDGET) {
          ctx.logger?.info?.(
            'commander-mode: 放行 list_agents（估算后代 %d 个 ≤ 预算 %d）',
            estimate.total,
            LIST_AGENTS_NODE_BUDGET,
          );
          // ⚠️ 必须 `return next()`，**不能** `return undefined`。
          // 运行时（`dsh-tools/lib/pipeline.js` 的 `prepare`）把 waterfall 的结果**直接当决策对象**
          // 读 `decision.kind`（`if (decision.kind === "cancel")`）：监听器返回 undefined 会让它抛
          // `Cannot read properties of undefined (reading 'kind')`，模型看到的就是"工具报错"。
          // 2026-12-10 真机现场：本插件自己制造的缺陷——放宽 `list_agents` 时写了 `return undefined`，
          // 于是每次放行都变成一条报错的工具结果（比干净的拒绝更糟）。
          // 返回 next() 还有第二个好处：下游门禁（别的插件的 pre-execute）照常执行，不短路。
          return next();
        }
        // 两种情形给两套文案：开关关着时不该拿"预算"说事（用户会看不懂
        // 「0 个也超预算？」），只讲代价与替代路径。
        const overBudget = estimate.total > LIST_AGENTS_NODE_BUDGET;
        ctx.logger?.info?.(
          'commander-mode: 拒绝指挥者的 list_agents（估算后代 %d 个，预算 %d，开关=%s）',
          estimate.total,
          LIST_AGENTS_NODE_BUDGET,
          relaxed ? '开' : '关',
        );
        return {
          kind: 'deny',
          reason: [
            overBudget
              ? `**这次不要用 \`list_agents\`**：本会话的后代估算有 **${estimate.total} 个**`
                + `（预算 ${LIST_AGENTS_NODE_BUDGET}），而它要对**每个节点**各读一次会话日志`
                + '（冷子会话要重放日志），大会话上实测 **p50 518 秒**——跑的时候你的回合发不出任何东西。'
              : '**不要用 `list_agents`**：它要遍历整棵子代理树，'
                + '而它要对**每个节点**各读一次会话日志（冷子会话要重放日志），'
                + '大会话上实测 **p50 518 秒**、子代理越多越慢——跑的时候你的回合发不出任何东西。',
            '',
            '### 你要的信息在这里（缓存快照，毫秒级）',
            renderLeadSnapshot(exec?.agent),
            '',
            '### 需要更多时用这三条',
            '1）`commander_tickets {}` —— 每张单的 owner / 状态 / 是否失联，这是权威视图；',
            '2）`send_message` 直接派活或问一句 —— 投递成功本身就证明那个小组长可达；',
            '3）`subagent` 建新小组长（缺人时），任务书首行带 `[ticket:<id>]`。',
            '',
            '判断「谁在跑」不要靠枚举：**任务状态是权威，agent 状态只是它的投影**。',
          ].join('\n'),
        };
      }

      // 1.99.15：**复用一个「被判定为堵塞」的小组长之前，先清空它的上下文**
      // （用户 2026-12-10 要求："下次需要复用这个小组长时，先清空它的上下文，避免上下文浪费"）。
      //
      // 运行时**没有**"清空某个会话历史"的 API（`subagents` 只有 interrupt/rootOf/dispose；
      // `compaction.compactIfNeeded` 需要 live agent 且只压成摘要、不清空）。所以这里把
      // "清空上下文"落实为**唯一能确定达成的做法：要求走新会话**（新会话上下文天然为空）。
      //
      // 拦一次就摘标记（消费即清除）：台账是"复用那一刻的提醒"，不是永久封禁——
      // 否则这个会话以后彻底不能复用，与"复用"本意相反。
      if (toolName === 'send_message' && !isDelegatedAgent(exec?.agent)) {
        let target = '';
        try {
          const args = typeof exec?.arguments === 'string' ? JSON.parse(exec.arguments) : (exec?.arguments ?? {});
          target = typeof args?.agent === 'string' ? args.agent.trim() : '';
        } catch {
          target = '';
        }
        if (target !== '') {
          let blockedSessionId = '';
          try {
            const subagents = getService('subagents');
            const resolved = subagents !== undefined && typeof subagents.resolveName === 'function'
              ? await subagents.resolveName(exec?.agent, target, exec?.signal)
              : undefined;
            blockedSessionId = typeof resolved === 'string' ? resolved : '';
          } catch {
            blockedSessionId = '';
          }
          if (blockedSessionId !== '') {
            ensureBlockedLeads();
            const entry = blockedEntryOf(blockedLeadsState.state, blockedSessionId);
            if (entry !== undefined) {
              consumeBlocked(blockedLeadsState.state, blockedSessionId);
              persistBlockedLeads();
              ctx.logger?.info?.('commander-mode: 拦截复用堵塞小组长 %s（任务 %s）', target, entry.taskId);
              return {
                kind: 'deny',
                reason: [
                  `**不要复用 \`${target}\`：它之前被判定为堵塞（任务 \`${entry.taskId || '未知'}\`，${entry.reason || '被换下'}）。**`,
                  '',
                  '它的会话里攒着上一轮排查的全部上下文（可能几十万 token）。直接 `send_message` 续做，',
                  '等于把那些旧线索再喂一遍：既费 token，又容易让它沿着旧思路继续打转。',
                  '',
                  '### 改走这条（= 清空上下文）',
                  `用 \`subagent\` 新建一位同名小组长（或换个名字），任务书里只写**这次要做的事**：`,
                  '1) 首行带 `[ticket:<id>]`；',
                  '2) 明确「不要沿用上一任的排查结论，按任务书重新核实现状」；',
                  '3) 附上已经落盘的产物路径（让它读文件，而不是读上一任的对话）。',
                  '',
                  '新会话的上下文天然是空的——这就是"先清空上下文"在本运行时里唯一能确定达成的做法',
                  '（没有直接清空会话历史的 API）。',
                ].join('\n'),
              };
            }
          }
        }
      }

      const waitDecision = evaluateWaitForbidden({ name: toolName });
      if (waitDecision !== undefined) {
        ctx.logger?.info?.('commander-mode: 拒绝 wait_agent（禁止等待，无开关，整条链生效）');
        return waitDecision;
      }

      // 7.13.0「不许用轮询代替等待」：`wait_agent` 被禁之后，实测模型会改用反复查状态来"等"
      // （`b013bfbf`：turn 1 查 2 次、turn 3 查 3 次，间隔约 4 分钟）。
      // 判据是**连续**只查状态：一旦调用了非查询类工具就重置——"查一次然后去干活"是正常的，
      // "连着查好几次不干活"才是轮询。
      try {
        const pollAgent = exec?.agent;
        const pollSession = sessionIdOf(pollAgent);
        if (pollSession !== undefined) {
          if (STATE_POLL_TOOLS.includes(toolName)) {
            const count = (statePollCounts.get(pollSession) ?? 0) + 1;
            statePollCounts.set(pollSession, count);
            const pollDecision = evaluatePollingGuard({ name: toolName, count });
            if (pollDecision !== undefined) {
              ctx.logger?.info?.('commander-mode: 拒绝轮询状态（%s 第 %d 次）', toolName, count);
              return pollDecision;
            }
          } else {
            // 任何"干活"的调用都把计数清零：轮询的定义是**连续**查而不做。
            statePollCounts.delete(pollSession);
          }
        }
      } catch (error) {
        ctx.logger?.debug?.('commander-mode: 轮询门禁异常（按放行处理）：%o', error);
      }

      // 7.17.0「不许重复建人」：已有功能相同的小组长时，必须复用（send_message），不许新建。
      // 现场：01:24 建 feedback-1117-lead 做「11月17日客户反馈分析」→ 02:53 又新建
      // feedback-doc-lead 做「补出 11/17 客户反馈清单」→ 用户纠正「不是应该安排
      // feedback-1117-lead 吗？」→ 94 秒后它改成 send_message，说明复用完全可行。
      // 运行时对**同名**是硬拒的，所以它换名绕过（ordinal-detect-lead → ordinal-scheme-lead）。
      if ((toolName === 'subagent' || toolName === 'subagent_fork') && !isDelegatedAgent(exec?.agent)) {
        const duplicate = evaluateDuplicateLead({
          prompt: exec?.arguments?.prompt,
          knownLeads: leadRolesOf(exec.agent),
        });
        if (duplicate !== undefined) {
          ctx.logger?.info?.('commander-mode: 拒绝重复建小组长（已有同定位的小组长）');
          return duplicate;
        }
      }

      // 0.7.0 异步容量：一次性 specialist 在飞数量达上限时**在启动前**拒绝，
      // 避免"先启动 child、再发现超限"或"先记 Assignment 再失败"。
      // 异步容量只约束**名册生成的一次性专家**（`subagent_<id>`）；`subagent_fork` 是 Team 通道。
      if (isSpecialistDispatchTool(toolName) && readOptions().asyncDelegation !== false) {
        const capacityReason = asyncCapacityReason(exec?.agent);
        if (typeof capacityReason === 'string' && capacityReason !== '') {
          ctx.logger?.info?.('commander-mode: 异步派发达到上限，拒绝 %s', toolName);
          return { kind: 'deny', reason: capacityReason };
        }
      }

      // 0.6.0 派发门禁：没有计划授权 / 没有工单 → 确定性拒绝。
      // 只对指挥者本人生效；子代理、缺失账本、身份不明一律放行（宁可漏拦）。
      if (ledgerEnabled()) {
        const options = readOptions();
        const mandateDecision = await evaluateDispatchGate({
          agent: exec?.agent,
          name: toolName,
          args: exec?.arguments,
          requireMandate: options.requireMandate !== false,
          requireTicket: options.requireTicket !== false,
          ledger: getLedger(),
          // 1.2.0 D：Team 通道必须落在共享任务板上；没有 Agent Teams 时适配器为 undefined → 整段跳过。
          requireTeamTask: options.requireTeamTask !== false,
          requireTeamTaskMarker: options.requireTeamTaskMarker === true,
          // 9.1.0：并发控制（同区域并行 / 单会话活跃上限）——门禁需要读到这两个开关。
          options: {
            maxActiveTasks: options.maxActiveTasks,
            sameAreaParallel: options.sameAreaParallel,
          },
          teamBoard: teamBoardFor(exec?.agent),
          // 3.4.0 降级：没有 `ask_user_question` 的部署永远无法记录计划授权，
          // 门禁据此跳过授权检查（否则整个模式派不出活）。工具视图读不到时按"有"处理。
          availableTools: agentToolNames(exec?.agent),
          // 3.3.0 自愈：缺投影时由插件补建，而不是让模型去调一个可能被层级门禁禁止的动作
          // （会话 def6609d 的"两条门禁互相矛盾"就是这么来的）。
          ensureTeamTask: async (gateAgent, gateTicket) => {
            try {
              const projected = await teamBridge.createProjection(gateAgent, gateTicket);
              if (projected?.taskId !== undefined) return projected.taskId;
              // 1.78.1 自愈：**补建失败时先补开 Team 模式，再重试一次**。
              //
              // 为什么需要：`agent/created` 只对**新建** agent 触发，已有的长会话（如 8ec2b056）
              // 不会重放它——所以修好判据后，老会话仍然开不了 Team、投影仍然建不出来。
              // 这里在真正需要投影的那一刻懒修复：开 Team → 立刻重试补建。
              await ensureTeamMode(gateAgent);
              const retried = await teamBridge.createProjection(gateAgent, gateTicket);
              if (retried?.taskId !== undefined) {
                ctx.logger?.info?.('commander-mode: 补开 Team 模式后投影补建成功（%s）', gateTicket?.id ?? '?');
              }
              return retried?.taskId;
            } catch (error) {
              ctx.logger?.warn?.('commander-mode: 任务板投影补建失败：%o', error);
              return undefined;
            }
          },
        });
        if (mandateDecision !== undefined) {
          ctx.logger?.info?.('commander-mode: 派发被计划授权/工单门禁拒绝（%s）', toolName);
          return mandateDecision;
        }
      }
      // 1.96.1：**分支上限硬门禁**放在授权/工单门禁**之后**——被授权门禁拒掉的尝试没有真的
      // 派出去，不能占额度；这个位置之后只剩「记 Assignment」与 `next()`，放行即代表真要建人。
      {
        const branchDecision = await evaluateBranchGate(exec);
        if (branchDecision !== undefined) return branchDecision;
      }
      if (ledgerEnabled()) {
        // 门禁通过后记一次 Assignment（写失败不影响派发）。
        observeAssignment(exec);
      }
    } catch (error) {
      // 门禁自己出错时绝不能让工具调用失败——放行，交回默认行为。
      ctx.logger?.warn?.('commander-mode: 门禁判定失败，已放行：%o', error);
    }
    return typeof next === 'function' ? next() : undefined;
  });

  // ---------------------------------------------------------------- skill ---

  if (typeof ctx.inject === 'function') {
    ctx.inject(['skills'], (skillCtx) => {
      // `registerSkill` 是加载期开关：拿不到配置服务时按默认（注册）处理。
      const enabled = (() => {
        try {
          return readSettings()?.options?.().registerSkill !== false;
        } catch {
          return true;
        }
      })();
      if (!enabled) return;
      try {
        skillCtx.effect(
          () =>
            skillCtx.skills.register({
              name: SKILL_NAME,
              description: SKILL_DESCRIPTION,
              whenToUse: SKILL_WHEN_TO_USE,
              source: 'runtime',
              content: COMMANDER_PROTOCOL,
              invocation: { modelInvocable: true, userInvocable: true },
            }),
          `commander-mode: skill ${SKILL_NAME}`,
        );
      } catch (error) {
        ctx.logger?.warn?.('commander-mode: 无法注册 %s skill：%o', SKILL_NAME, error);
      }
    });
  }

  // ------------------------------------------------------------ specialist ---

  /**
   * specialist 的安装与重建。
   *
   * 配置在配置行里、名册是 volatile：设置页保存后 Loader 只热更新配置行的引用，然后配置行
   * 通过服务广播。这里订阅该广播，释放旧 preset/工具、按新名册重新注册。已经打开的会话保留
   * 它启动时的工具（DSH 的既定语义，设置页文案里也写明）。
   *
   * 缺服务时的降级：`tools` / `subagents` / `agentPresets` / `commanderSettings` 任何一个
   * 不存在，就只注册协议与门禁、不注册 specialist 工具 —— 模式退化为「只会做协议的普通
   * agent」，而不是把会话弄挂。
   */
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools', 'subagents', 'agentPresets', 'commanderSettings'], (toolCtx) => {
      try {
        /** 已安装 specialist 的异步释放函数。 */
        let disposers = [];
        /** 串行化重建，避免两次通知交错注册。 */
        let queue = Promise.resolve();
        /** 子级作用域已销毁。 */
        let disposed = false;

        const settings = toolCtx.commanderSettings;

        /**
         * 取 `subagents` 服务（可能晚于本行出现）。
         *
         * @returns {object | undefined} 服务实例。
         */
        const getSubagents = () => {
          try {
            return typeof toolCtx.get === 'function' ? toolCtx.get('subagents') : toolCtx.subagents;
          } catch {
            return undefined;
          }
        };

        /** 释放当前已安装的全部 specialist（失败不阻断其余释放）。 */
        const releaseAll = async () => {
          const previous = disposers;
          disposers = [];
          for (const dispose of previous) {
            try {
              await dispose();
            } catch (error) {
              toolCtx.logger?.warn?.('commander-mode: 释放 specialist 失败：%o', error);
            }
          }
        };

        /** 按当前名册重建 specialist preset 与工具。 */
        const rebuild = () => {
          queue = queue.then(async () => {
            if (disposed) return;
            await releaseAll();
            // 先清空协议视图：重建期间旧工具已经释放，此时协议不能还点名它们。
            installedRoster = [];
            const roster = settings.specialists();
            const enabled = new Set(roster.map((specialist) => specialist.id));
            const installed = [];
            for (const specialist of roster) {
              try {
                disposers.push(
                  await installSpecialist({
                    ctx: toolCtx,
                    specialist,
                    getSubagents,
                    isEnabled: () => enabled.has(specialist.id) && settings.specialists().some((entry) => entry.id === specialist.id),
                    // 0.7.0：默认异步派发（工具立即返回，完成通知 steer 唤醒指挥者）；
                    // 配置 asyncDelegation:false 回退 0.5.0 的前台阻塞行为。
                    asyncMode: readOptions().asyncDelegation !== false,
                    onAsyncStarted: asyncStarted,
                    asyncCapacityReason,
                    asyncSignal: () => asyncController.signal,
                  }),
                );
                installed.push(specialist);
              } catch (error) {
                // 单个 specialist 注册失败（例如 preset id 冲突）不应拖垮整个模式，也不能
                // 留在协议里 —— 协议点名一个没挂上的工具会让模型当场卡住。
                toolCtx.logger?.warn?.('commander-mode: 安装 specialist "%s" 失败：%o', specialist.id, error);
              }
            }
            installedRoster = installed;
            toolCtx.logger?.info?.('commander-mode: 已安装 %d 个 specialist 工具', installed.length);
          }).catch((error) => {
            toolCtx.logger?.warn?.('commander-mode: 重建 specialist 失败：%o', error);
          });
          return queue;
        };

        // 配置行广播"名册变了" → 重建。退订函数跟着本行作用域释放。
        toolCtx.effect(() => settings.subscribe(() => void rebuild()), 'commander-mode: roster subscription');

        toolCtx.effect(() => {
          void rebuild();
          return () => {
            disposed = true;
            void queue.then(releaseAll).catch(() => {});
          };
        }, 'commander-mode: specialist tools');
      } catch (error) {
        // 接线层自己出错时只损失 specialist 通道，**不能**让整行 broken ——
        // 那会让指挥者协议与门禁一起消失，模式整个失效。
        ctx.logger?.warn?.('commander-mode: specialist 接线失败，本会话退化为无 specialist 通道：%o', error);
      }
    });
  }

  // ------------------------------------------------------------ 工单工具 ---

  // 0.6.0：把工单账本暴露成三个模型可见工具。注册失败只损失工单通道，不影响模式本身。
  //
  // 7.0.0：**Worker Session 通道下线**（用户硬要求「不能另辟蹊径开子智能体」，
  // 口径明确「连 Worker Session 一起禁」）；**7.0.1 起实现已删除**
  // （`lib/worker-tools.js` / `lib/worker-sessions.js` 已从仓库移除）。这里只剩工单工具；
  // 账本里的历史 `execution` 字段仍按旧数据读出（`lib/ledger.js` 的 `sanitizeExecution`），
  // 但不再有任何写入方。
  if (typeof ctx.inject === 'function' && readOptions().ledger !== false) {
    ctx.inject(['tools'], (toolCtx) => {
      try {
        toolCtx.effect(() => {
          const disposers = [];
          const definitions = [
            // 工单工具（既有）
            ...buildTicketTools({ getLedger, getOptions: readOptions, getTeamBridge: () => teamBridge, markLeadBlocked }),
            // 1.98.0 工作流编排工具。
            //
            // 为什么**并进这个数组**而不是在 effect 里再调一次 tools.register：
            // 2026-12-10 E2E 实测，同一个 effect 里「第二批」注册（连一个极简探针）**不生效**
            // ——工具永远不出现在 agent 工具表里，而第一批（本数组）全部正常。
            // 也就是说可用的注册路径是"随这批一起注册"，不是"之后再注册一次"。
            // 引擎由根行（workflow-host）通过 commanderWorkflow 服务提供。
            createWorkflowTool({
              getEngine: (agent) => {
                const service = typeof toolCtx.get === 'function' ? toolCtx.get('commanderWorkflow') : undefined;
                if (service === undefined || service === null) {
                  throw new Error(
                    '工作流服务没有就绪（commander-workflow 行未激活或加载失败）：编排能力暂时不可用。'
                      + '请联系用户检查「设置 → 插件」里 commander-workflow 这一行。',
                  );
                }
                return service.engineForAgent(agent);
              },
            }),
          ];
          for (const definition of definitions) {
            try {
              // 编排工具只给指挥者本人（小组长不该自己开工作流）；工单工具保持原样不带 when。
              const isWorkflowTool = definition.name === 'commander_workflow';
              disposers.push(toolCtx.tools.register(
                definition,
                isWorkflowTool
                  ? { when: ({ agent } = {}) => (agent === undefined ? false : isDelegatedAgent(agent) !== true) }
                  : undefined,
              ));
            } catch (error) {
              toolCtx.logger?.warn?.('commander-mode: 注册工具 %s 失败：%o', definition.name, error);
            }
          }
          // 1.97.0：**执行者窄回报通道**（`commander_ticket_report`）。
          //
          // 只对 delegated 可见（`when`）；指挥者仍用 `commander_ticket_update` 结算/验收。
          // 工具执行体里还有第二道角色闸门（防止 when 被部署差异绕过）。
          // `getRootSessionId` 由本文件注入：账本按指挥者会话分区，子会话必须上溯到根。
          try {
            disposers.push(toolCtx.tools.register(
              ticketReportTool({
                getLedger,
                getOptions: readOptions,
                getTeamBridge: () => teamBridge,
                getRootSessionId: (agent) => rootSessionIdOf(agent),
              }),
              { when: ({ agent } = {}) => (agent === undefined ? true : isDelegatedAgent(agent) === true) },
            ));
          } catch (error) {
            toolCtx.logger?.warn?.('commander-mode: 注册 commander_ticket_report 失败：%o', error);
          }

          return () => {
            for (const dispose of disposers.splice(0).reverse()) {
              try {
                dispose?.();
              } catch {
                // 工具可能已随作用域销毁。
              }
            }
          };
        }, 'commander-mode: ticket tools');
        toolCtx.logger?.info?.('commander-mode: 工单工具已注册（commander_ticket_create/update/list + 执行者窄回报 commander_ticket_report）');

      } catch (error) {
        ctx.logger?.warn?.('commander-mode: 工单工具接线失败，本会话没有工单通道：%o', error);
      }
    });
  }

  ctx.logger?.info?.('commander-mode: 模式行就绪（配置来自 commanderSettings 服务）');
}
