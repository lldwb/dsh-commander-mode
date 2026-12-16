/**
 * `dsh-commander-mode/agent` —— 「指挥者模式」的**模式行**（agent preset 子行）。
 *
 * ## 它是什么
 *
 * 一个按会话生效的 agent preset 子行，把该会话的 agent 变成**指挥者**：接到任务先分析
 * 与侦察（只读），然后规划、拆分，再把执行派给子代理；自己不动手写文件、不跑命令，
 * 遇到分歧或不确定就回头问用户。
 *
 * ## 3.0.0：任务跟进切到官方设施
 *
 * 2.x 曾自带一套任务跟进系统（工单工具 + 任务登记册账本 + 监督器 + 派发/结算门禁 +
 * 客户端「指挥官看板」）。3.0.0 把它整体删掉，改用 DSH 官方的两套设施：
 *
 * | 关注点 | 谁承载 | 工具 |
 * |---|---|---|
 * | 计划与进度 | `@deepseek-ai/dsh-timeline` | `timeline_tree` / `timeline_tasks` / `timeline_pull` / `timeline_read` / `timeline_reply` |
 * | 协作与派活 | `agent-team` 共享任务板 | `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update` |
 * | 子代理 / 后台任务状态 | 原生 Session Panel | 界面，无工具 |
 *
 * 所以本行剩下的职责只有四类：**协议文本**、**执行边界**、**分支额度**、**团队/时间线接线**。
 * 状态一律不落插件自己的账本——时间线进会话日志，团队任务板跨 agent 存在运行时里。
 *
 * ## 派发通道（7.0.0 起指挥官只有一条，3.0.0 不变）
 *
 * 1. **建小组长**（唯一通道）：`subagent` / `subagent_fork` 建人 + `send_message` 派活/续做
 *    + `team_task_*` 管板 + `list_agents` 读状态；`interrupt_agent` 纠偏。
 * 2. **小组长的通道**（L1→L2）：名册生成的 `subagent_<id>` 一次性专家、`workflow` 扇出、
 *    再开下级 —— 由**小组长自己**调用，指挥官调用会被硬门禁拒绝。
 *
 * 见 `lib/guard.js` 的 `evaluateCommanderChannels()`。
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
 * 另外三条**只对指挥官**生效的门禁：`team_task_update` 的「谁改进度」、`wait_agent` 无条件
 * 拒绝、慢遍历工具（`list_agents` / `session_resume_subagents` / `reassign`）按估算规模拒绝。
 * 判定逻辑在 `lib/guard.js`，这里只负责接线与顺序。
 *
 * ## 团队与时间线是硬依赖
 *
 * - `installForcedTeamMode()`（配置行）保证指挥官会话的 Team 模式**开着且关不掉**；
 * - `installTimelineMode()`（配置行）保证时间线 Loader 行**存在且启用**；
 * - 本行在首次派活前做一次「先建树」提醒（`lib/timeline-source.js` 的 `createPlanReminder`）。
 *
 * ## 为什么要按 agent 判定 prompt section
 *
 * teammate / specialist 与指挥者共用同一个 preset scope，所以在这个 scope 上注册的
 * prompt section 也会进它们的系统提示（实测执行者被灌了整份"你不执行操作"）。section 的
 * text 按 agent 判定，子级一律返回空串：既省 token，也不再和它们的人设打架。
 * 为什么不把工具从 preset 里裁掉：队友通过 `agentPresets.composeFrom()` 加入**父会话的
 * 同一个 preset scope**，裁剪会连它们一起废掉（per-child 的工具限制只能收紧、不能扩展）。
 * 而 specialist 走**独立 preset**（`lib/specialists.js`），根本看不到指挥者协议。
 *
 * @module dsh-commander-mode/agent
 */

import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import {
  COMMANDER_PROTOCOL,
  DELEGATE_BOARD_CONTEXT_TEXT,
  PLAN_CONFIRM_LABEL,
  PLAN_QUESTION_ID,
  SKILL_DESCRIPTION,
  SKILL_NAME,
  SKILL_WHEN_TO_USE,
  renderModeOpening,
  renderReturnBudget,
} from './lib/protocol.js';
import { DISPATCH_TOOLS, bindTaskOwnerOnDispatch, extractCreatedTaskId, parseToolArguments } from './lib/board-owner-bind.js';
import { resolveConfig } from './lib/config.js';
import { applyAttentionRestriction, installPromptSurface } from './lib/attention-surface.js';
import { commanderAllowDenial, isCommanderToolAllowed } from './lib/commander-allowlist.js';
import { createHygieneController, renderHygieneSummary } from './lib/hygiene.js';
import { createGateState } from './lib/gate-state.js';
import { LEAD_ROLE_TEXT } from './lib/lead-role.js';
import { createTaskReportTool, TASK_REPORT_TOOL_NAME, timelineTaskIdsFromDescription } from './lib/task-report.js';
import {
  buildActiveLeadBudgetDenial,
  buildMessageBudgetDenial,
  buildOpenTaskBudgetDenial,
  collectActiveLeadIds,
  countOpenBoardTasks,
  countOpenTimelineLeaves,
  timelineArgsAddOpenLeaf,
  MAX_DISPATCH_MESSAGES_PER_TURN,
} from './lib/session-budget.js';
import { installHousekeeping } from './lib/housekeeping.js';
import {
  DEFAULT_BLOCKED_TOOLS,
  STATE_POLL_TOOLS,
  agentToolNames,
  evaluateAskAfterInvestigation,
  evaluateBoardWrite,
  evaluateCommanderChannels,
  evaluateDuplicateLead,
  evaluateOneQuestionAtATime,
  evaluatePollingGuard,
  evaluatePreExecute,
  evaluateWaitForbidden,
  extractLeadRole,
  hasUsableDispatchChannel,
  isDelegatedAgent,
  isSpecialistDispatchTool,
} from './lib/guard.js';
import { isNewWorkTool, sessionIdOf } from './lib/agent-utils.js';
import {
  createBranchRegistry,
  countDirectChildrenFromRows,
  DEFAULT_MAX_LEADS,
  DEFAULT_MAX_SUBAGENTS_PER_LEAD,
  evaluateBranchLimit,
  evaluateBranchLimitUnavailable,
  evaluateOverLimitMessage,
  LIST_AGENTS_NODE_BUDGET,
  estimateSubtreeSize,
  renderQuotaExhaustedNotice,
  renderQuotaExhaustedSummary,
} from './lib/branch-limits.js';
import { applyContextBudget } from './lib/context-budget.js';
import {
  BRANCH_SEED_FAILURE_COOLDOWN_MS,
  BRANCH_SEED_TIMEOUT_MS,
  LIST_DESCENDANTS_TIMEOUT_MS,
  isSlowSession,
  markSlowSession,
  withTimeout,
} from './lib/with-timeout.js';
import { PLAN_REMINDER_TEXT, createPlanReminder, createTimelineSource, renderPlanContext } from './lib/timeline-source.js';
import { resolveRootSessionId } from './lib/root-session.js';
import {
  BRANCH_LEDGER_FILE,
  bumpQuota,
  emptyBranchLedger,
  loadBranchLedger,
  quotaOf,
  raiseBase,
  refundQuota,
  saveBranchLedger,
} from './lib/branch-ledger.js';
import { resolveStateDir } from './lib/state-dir.js';
import { createUserStopRegistry } from './lib/user-stop.js';
import { DEGENERATION_FIRE_LIMIT, DEGENERATION_FIRE_WINDOW_MS, DegenerationTracker, buildDegenerationNotice } from './lib/degeneration-guard.js';
import { createColdWaker, handleSettlement, parseSettlement, steerParent } from './lib/wake-chain.js';
import { buildInFlightAdvisory } from './lib/in-flight-advisory.js';
import { installSpecialist, outputText, MAX_RESULT_CHARS } from './lib/specialists.js';
// 3.0.0：自建任务登记册已删除。运行时上下文只需要两个常量（section 名与排序）。
export const TASK_CONTEXT_NAME = 'devkit:commander-task-context';
export const TASK_CONTEXT_ORDER = 640;
/** 3.1.0：被委派 agent（L1 / L2）每轮看到的**回传预算**上下文名。 */
export const DELEGATE_BUDGET_CONTEXT_NAME = 'commander:delegate-return-budget';
/** 3.3.0：被委派 agent（L1 / L2）每轮看到的**团队任务板**操作上下文名。 */
export const DELEGATE_BOARD_CONTEXT_NAME = 'commander:delegate-team-board';
// 7.28.0 重启后续做：识别离线可续做下级，提示先复用而不是新开。
import { renderRebootResumeNotice, renderRebootResumeSummary, snapshotChildren } from './lib/reboot-resume.js';
// 3.2.0 重启自动恢复：首回合直接冷恢复离线的直属下级，不再只靠一句提示。
import {
  excludeWoken,
  planAutoResume,
  renderAutoResumeNotice,
  renderAutoResumeSummary,
  resumeOfflineChildren,
} from './lib/restart-recovery.js';
// 谷峰暂停后续做：识别「被高峰暂停打断」的下级，提示它们会自己恢复、别当失败重派。
import {
  collectOffpeakPaused,
  isOffpeakPausedSession,
  renderOffpeakPausedNotice,
  renderOffpeakPausedSummary,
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
 * 3.0.0：**分支额度账本必须是模块级单例**。
 *
 * 现场（真机探针）：同一个进程里 `apply()` 会被调用**两次**（顶层 `commander-mode` 行
 * 与 preset 里的 `dsh-commander-mode/agent` 行各挂一次）。如果账本状态放在 `apply` 的闭包里，
 * 就是**两套内存账本**：两边各自从磁盘加载、各自 bump、**后写的覆盖前写的**——真机表现是
 * 「内存里 count=2，落盘却只有 1」，重启后少算 1 个额度。
 *
 * 所以放到模块级：同进程的所有实例共用同一份（按额度文件路径分区）。
 * 模块本身按 URL 加载一次，`apply` 跑几次都只有这一份。
 *
 * @type {Map<string, object>}
 */
const SHARED_BRANCH_LEDGERS = new Map();

/**
 * 注册模式行。
 *
 * @param {object} ctx - Cordis 插件上下文（preset scope）。
 */
export function apply(ctx) {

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

  // ------------------------------------------------ 团队快照（异步刷新 + 同步读） ---
  //
  // ## 3.1.0：这块基础设置曾被 3.0.0 的重构**删掉了，但调用点留着**
  //
  // 现场（本次 3.1.0 沙箱验收中发现）：`readChildSnapshot` / `readBranchQuotaView` /
  // `readExecutorMembers` / `refreshTeamMembers` 四个函数在 3.0.0（提交 354dbe6）随
  // 「自建任务系统」一起被删，但**四处调用点仍在 `apply()` 里**。后果是运行时上下文每次
  // 渲染都在第一个 `readBranchQuotaView` 处抛 `ReferenceError`，被 catch 成一条 warn 后
  // 返回空串 —— 于是「额度已满 / 重启后续做 / 谷峰暂停」三段从 3.0.0 起**一次都没注入过**，
  // 而 786 个单测全绿（它们用的是自己构造的上下文，不走这条真实渲染路径）。
  //
  // 这正是 §13 那类「门禁/上下文从没生效」的缺陷：**接线坏了，逻辑全对**。3.1.0 的
  // 上下文预算（`runtimeContextBudget`）必须跑在这条路径上，所以先把这块基建恢复。
  //
  // ## 为什么是「异步刷新 + 同步读缓存」
  //
  // `systemPrompt.context` 的 `text` 是**同步**渲染，而 `subagents.listDescendants()` 是异步的。
  // 所以：后台刷新快照（15 秒 TTL），同步渲染只读最近一份（过期就顺手再触发一次刷新）。
  // 快照过期最多让提示晚一轮，不会给出错误结论。

  /** 团队成员快照：agent → `{ members, at }`（只读 L1，见 `refreshTeamMembers`）。 */
  const teamMembers = new WeakMap();
  /** 快照有效期（毫秒）。过期只触发后台刷新，不阻塞本回合。 */
  const TEAM_MEMBERS_MAX_AGE_MS = 15_000;
  /** 「可续做下级」的离线/在线/暂停分组：agent → `{ offline, online, paused, at }`。 */
  const childSnapshot = new WeakMap();
  /** 谷峰暂停判定缓存：子会话 id → `{ paused, at }`（避免每轮重读整份日志）。 */
  const offpeakPausedCache = new Map();
  /** 谷峰暂停判定的缓存有效期。 */
  const OFFPEAK_READ_TTL_MS = 60 * 1000;

  /**
   * 只读**直属下级**目录（一次 `observeSession(root)`，不递归）。
   *
   * 大树场景的降级路径：`listDescendants()` 会对**每个节点**各做一次 `observeSession`，
   * 325 个节点时 p50 518 秒（见 `lib/branch-limits.js` 的 `LIST_AGENTS_NODE_BUDGET`）。
   * 快照只需要 L1，所以超预算时改读根会话一次，取 `subagentCatalog`（与运行时
   * `listChildren()` 同源）。
   *
   * @param {string} sessionId - 父会话 id。
   * @returns {Promise<object[] | undefined>} 直属下级行（形状兼容 `listDescendants`）；读不到返回 undefined。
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

  /** 触发一次后台刷新（同一 agent 不并发刷新）。 */
  const refreshingTeams = new WeakSet();

  /**
   * 找出「被谷峰高峰暂停打断」的直接下级。
   *
   * 读不到 `sessionQuery` / 日志损坏时按「不是暂停」处理——宁可少提示一次，也不要把正常
   * 下级误报成暂停。结果按会话 id 缓存 `OFFPEAK_READ_TTL_MS`，避免每 15 秒整读一遍。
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
      ttlMs: OFFPEAK_READ_TTL_MS,
    });
  };

  /**
   * 异步刷新某个指挥者的团队快照（成员分组 + 可续做下级 + 谷峰暂停）。
   *
   * 失败静默、按「未知」处理：快照缺失只会让提示晚一轮，绝不能因此阻断回合。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {Promise<void>} 刷新完成。
   */
  const refreshTeamMembers = async (agent) => {
    const subagents = getService('subagents');
    if (subagents === undefined || typeof subagents.listDescendants !== 'function') return;
    if (refreshingTeams.has(agent)) return;
    const sessionId = sessionIdOf(agent);
    if (sessionId === undefined) return;
    refreshingTeams.add(agent);
    try {
      // 大树降级：只读直属下级，避免每 15 秒重复一次昂贵的全树遍历。
      const estimate = estimateSubtreeSize(branchRegistry, sessionId);
      const rows = estimate.total > LIST_AGENTS_NODE_BUDGET
        ? await readDirectChildrenCatalog(sessionId)
        : await subagents.listDescendants(sessionId);
      const members = (Array.isArray(rows) ? rows : [])
        .filter((row) => row !== null && typeof row === 'object' && row.kind === 'child')
        .map((row) => ({
          // `list_agents` 的名字是相对根的完整路径（`reviewer/checker`）；无名历史用会话 id。
          name: typeof row.path === 'string' && row.path !== '' ? row.path : String(row.id ?? ''),
          status: row.activity === 'running' ? 'running' : 'inactive',
          role: 'member',
          depth: typeof row.depth === 'number' ? row.depth : 1,
        }));
      teamMembers.set(agent, { members, at: Date.now() });
      const paused = await readOffpeakPausedChildren(rows);
      childSnapshot.set(agent, {
        ...snapshotChildren(rows, (id) => getService('agents')?.get?.(id) !== undefined),
        paused,
        at: Date.now(),
      });
    } catch (error) {
      // 读不到名册按「未知」处理：提示只会在证据充分时报。
      ctx.logger?.debug?.('commander-mode: 读取 subagent 成员快照失败（按未知处理）：%o', error);
    } finally {
      refreshingTeams.delete(agent);
    }
  };

  /**
   * 同步读成员快照（`readExecutorMembers` 的 3.1.0 恢复版）。
   *
   * @param {object} agent - 任意 agent（指挥者 / 小组长）。
   * @param {{ refresh?: boolean }} [options] - `refresh: false` 时**只读缓存不触发刷新**：
   *   门禁路径（`tools/pre-execute`）必须零 IO，否则一次派发要等一次子树遍历。
   * @returns {object[]} 成员行；读不到返回空数组。
   */
  function readExecutorMembers(agent, { refresh = true } = {}) {
    try {
      const cached = teamMembers.get(agent);
      if (refresh && (cached === undefined || Date.now() - cached.at > TEAM_MEMBERS_MAX_AGE_MS)) {
        // 同步渲染不能 await：触发后台刷新，本轮先用已有缓存（可能为空）。
        void refreshTeamMembers(agent);
      }
      const rows = teamMembers.get(agent)?.members;
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  }

  /**
   * 同步读「可续做下级」的离线 / 在线 / 谷峰暂停分组。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {{ offline: object[], online: object[], paused: object[] }} 分组；读不到返回三个空数组。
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
   * 读「小组长额度是否已满 + 可复用名单」。
   *
   * ## 口径（3.1.0 适配）
   *
   * - 额度用 `branchRegistry.createdCount(sessionId)`：与**门禁同一份**内存计数
   *   （本会话累计创建、只增不减）；3.0.0 删掉了旧的落盘账本，不能再用 `quotaOf`。
   * - 名单读 `teamMembers` 后台快照（15s TTL，过期顺手触发刷新，本轮先用旧快照）。
   *
   * 为什么这条值得每轮注入：用户 2026-12-12 在 `session-226682a2` 里只看到「不能新建」，
   * 追问「不是可以复用吗」。可复用名单不在上下文里，模型就只能靠记忆。
   *
   * @param {object} agent - 指挥者 agent。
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
      const created = branchRegistry.createdCount(sessionId);
      if (!Number.isFinite(created) || created < cap) return undefined;
      const members = readExecutorMembers(agent);
      const leads = members
        .filter((row) => row !== null && typeof row === 'object' && (row.depth ?? 1) === 1)
        .map((row) => ({
          name: typeof row.name === 'string' ? row.name : '',
          status: typeof row.status === 'string' ? row.status : '',
        }))
        .filter((row) => row.name !== '');
      return { created, cap, leads };
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 读取小组长额度视图失败（忽略）：%o', error);
      return undefined;
    }
  }

  // ------------------------------------------------ 重启自动恢复（3.2.0） ---
  //
  // 现场（2026-12-13，`session-226682a2`）：宿主 17:20 重启后，指挥者的运行时上下文每轮都
  // 列着 10–13 个「离线但仍在册」的下级，但它 25 分钟里只唤醒了 3 个，把其余当成「已完成，
  // 不用恢复」，用户看到并行度 3/16。提示本身还有两处自伤：让模型调用的
  // `session_resume_subagents` 被本插件自己硬拒绝；最后一句「已完成并结算过的子代理也会
  // 离线——它们不需要 resume」给了「离线 = 完成」的错误依据。
  //
  // 修法是确定性动作：**首回合由插件直接冷恢复离线的直属下级**（运行时的 `sendMessage`
  // 通道，不新建会话、不占累计额度），按剩余并行名额截断，只做一次。
  //
  // 标记放 `globalThis`：`apply()` 可能被同一进程调用两次，HMR 也会换模块实例；放在闭包里
  // 会在换模块后重复唤醒。真正的宿主重启会清空 globalThis，所以「重启后」语义仍然成立。

  /** 进程级标记：已尝试自动恢复的指挥者会话 / 已成功唤醒的下级。 */
  const AUTO_RESUME_STATE_KEY = Symbol.for('dsh-commander-mode.restart-auto-resume.v1');
  const autoResumeState = (() => {
    const existing = globalThis[AUTO_RESUME_STATE_KEY];
    if (existing !== null && typeof existing === 'object' && existing.sessions instanceof Set && existing.woken instanceof Set) {
      return existing;
    }
    const created = { sessions: new Set(), woken: new Set() };
    globalThis[AUTO_RESUME_STATE_KEY] = created;
    return created;
  })();

  /** 每个指挥者 agent 最近一次自动恢复报告（运行时上下文渲染用）。 */
  const autoResumeReports = new WeakMap();

  /**
   * 执行一次自动恢复（只由 {@link scheduleRestartAutoResume} 调度）。
   *
   * 失败一律不抛：自动恢复失败不能让回合挂掉；结果写进报告，下一轮提示里可见。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {string} sessionId - 指挥者会话 id。
   * @returns {Promise<void>} 完成。
   */
  const runRestartAutoResume = async (agent, sessionId) => {
    try {
      const subagents = getService('subagents');
      if (subagents === undefined || typeof subagents.sendMessage !== 'function') return;
      const agentsService = getService('agents');
      let offline = [];
      // 优先读直属目录（一次 observeSession，不递归）；读不到再退回 15s 快照。
      let rows;
      try {
        rows = await readDirectChildrenCatalog(sessionId);
      } catch {
        rows = undefined;
      }
      if (Array.isArray(rows)) {
        offline = rows
          .filter((row) => row !== null && typeof row === 'object' && typeof row.id === 'string' && row.id !== '')
          .filter((row) => row.activity !== 'running')
          .filter((row) => {
            try {
              return agentsService?.get?.(row.id) === undefined;
            } catch {
              return true;
            }
          })
          .map((row) => ({ id: row.id, name: typeof row.path === 'string' && row.path !== '' ? row.path : row.id }));
      } else {
        offline = readChildSnapshot(agent).offline;
      }
      offline = excludeWoken(offline, [...autoResumeState.woken]);
      if (offline.length === 0) return;
      // 4.0.0：只唤醒仍持有未完成团队任务的下级；已完成/无任务的离线下级不再被叫醒。
      try {
        const board = getService('agentTeams');
        if (board !== undefined && typeof board.listTasks === 'function') {
          const tasks = await Promise.resolve(board.listTasks(agent));
          if (Array.isArray(tasks)) {
            const openOwners = new Set(tasks
              .filter((task) => ['pending', 'in_progress'].includes(task?.status))
              .map((task) => task?.ownerId)
              .filter((owner) => typeof owner === 'string' && owner !== ''));
            offline = offline.filter((row) => openOwners.has(row.id));
          }
        }
      } catch (error) {
        ctx.logger?.debug?.('commander-mode: 重启恢复读取未完成任务失败（忽略）：%o', error);
      }
      if (offline.length === 0) return;

      let capacity = { running: 0, limit: 0 };
      try {
        const observed = typeof subagents.capacityOf === 'function' ? subagents.capacityOf(agent) : undefined;
        if (observed !== undefined && observed !== null) {
          capacity = {
            running: Number.isFinite(observed.running) ? observed.running : 0,
            limit: Number.isFinite(observed.limit) ? observed.limit : 0,
          };
        }
      } catch (error) {
        ctx.logger?.debug?.('commander-mode: 读取子代理容量失败（按不限处理）：%o', error);
      }

      const plan = planAutoResume({
        offline,
        running: capacity.running,
        limit: capacity.limit,
        alreadyWoken: autoResumeState.woken,
      });
      if (plan.targets.length === 0 && plan.waiting.length === 0) return;
      const result = await resumeOfflineChildren({
        sender: agent,
        targets: plan.targets,
        sendMessage: (sender, targetId, content, options) => subagents.sendMessage(sender, targetId, content, options),
        woken: autoResumeState.woken,
      });
      const report = { ...result, waiting: plan.waiting, capacity };
      autoResumeReports.set(agent, report);
      // 快照有 15s TTL；立刻刷一次，避免同一批人既出现在「已唤醒」又出现在「离线」清单里。
      void refreshTeamMembers(agent);
      if (result.woken.length > 0) {
        ctx.logger?.info?.(
          'commander-mode: 重启后自动唤醒 %d 个离线下级（容量 %d/%d，剩余 %d）',
          result.woken.length, capacity.running, capacity.limit, plan.waiting.length,
        );
      }
      if (result.failed.length > 0) {
        ctx.logger?.warn?.(
          'commander-mode: 重启后自动唤醒失败 %d 个：%s',
          result.failed.length,
          result.failed.map((row) => `${row.name}(${row.reason})`).join('; '),
        );
      }
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 重启自动恢复失败（忽略）：%o', error);
    }
  };

  /**
   * 首回合调度一次自动恢复（每个会话在每个进程里只调度一次）。
   *
   * @param {object} agent - 当前回合的 agent。
   * @returns {void}
   */
  const scheduleRestartAutoResume = (agent) => {
    try {
      if (readOptions()?.autoResumeOnRestart === false) return;
      // 只给指挥者：小组长/子智能体的上下文由它自己的父级恢复（避免整棵树每层各唤醒一遍）。
      if (isDelegatedAgent(agent)) return;
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return;
      if (autoResumeState.sessions.has(sessionId)) return;
      autoResumeState.sessions.add(sessionId);
      // 放到下一个宏任务：不要在 turn/start 的同步派发栈里做投递。
      setTimeout(() => { void runRestartAutoResume(agent, sessionId); }, 0);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 调度重启自动恢复失败（忽略）：%o', error);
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

  // ------------------------------------------------ 4.0.0：事实源 / 门禁状态 / 自动清理 ---
  const statePollCounts = new Map();
  const nudgedTurns = new Set();
  const timelineSource = createTimelineSource({ getService, logger: ctx.logger });
  const planReminder = createPlanReminder({ planSource: timelineSource, logger: ctx.logger });
  const dispatchMessageCounts = new Map();
  let hygieneStateDir;
  try {
    hygieneStateDir = resolveStateDir({ stateDir: readOptions().stateDir });
  } catch {
    hygieneStateDir = undefined;
  }
  // 4.0.1：计划确认签名与独立验收报告按根会话持久化；Host 重启后不丢。
  const gateState = createGateState({ stateDir: hygieneStateDir, logger: ctx.logger });
  const taskReports = gateState;
  const hygiene = createHygieneController({
    ctx,
    getOptions: () => readOptions(),
    getService,
    logger: ctx.logger,
    stateDir: hygieneStateDir,
    archiveDir: hygieneStateDir === undefined ? undefined : join(hygieneStateDir, 'archive'),
  });
  const hygieneRunning = new WeakSet();
  const scheduleHygieneSweep = (agent) => {
    try {
      if (agent === undefined || agent === null) return;
      if (isDelegatedAgent(agent)) return;
      if (hygieneRunning.has(agent)) return;
      hygieneRunning.add(agent);
      const timer = setTimeout(() => {
        try {
          void hygiene.sweep(agent)
            .catch((error) => ctx.logger?.warn?.('commander-mode: 自动清理失败（忽略）：%o', error))
            .finally(() => hygieneRunning.delete(agent));
        } catch (error) {
          hygieneRunning.delete(agent);
          ctx.logger?.debug?.('commander-mode: 自动清理调度异常（忽略）：%o', error);
        }
      }, 0);
      timer.unref?.();
    } catch {
      // 调度失败不能影响主流程。
    }
  };
  const resultTextOf = (value) => {
    const parts = [];
    const push = (item) => {
      if (typeof item === 'string') {
        parts.push(item);
        return;
      }
      if (Array.isArray(item)) {
        for (const entry of item) push(entry);
        return;
      }
      if (item !== null && typeof item === 'object') {
        if (typeof item.text === 'string') parts.push(item.text);
        if (item.content !== undefined) push(item.content);
        if (item.message?.content !== undefined) push(item.message.content);
        if (item.answer !== undefined) push(item.answer);
      }
    };
    try {
      push(value);
      parts.push(JSON.stringify(value));
    } catch {
      // 循环引用等忽略：已有文本仍可用于判定。
    }
    return parts.join('\n');
  };
  const planSignatureOf = (agent) => {
    try {
      const timeline = getService('timeline');
      if (timeline === undefined || typeof timeline.stateOf !== 'function') return '';
      const state = timeline.stateOf(agent?.session);
      const trees = Array.isArray(state?.view?.trees) ? state.view.trees : [];
      if (trees.length === 0) return '';
      return JSON.stringify(trees.map((tree) => ({
        id: tree.id,
        title: tree.title,
        tasks: (Array.isArray(tree.tasks) ? tree.tasks : []).map((task) => ({
          id: task.id,
          title: task.title,
          parent: task.parent ?? null,
        })),
      })));
    } catch {
      return '';
    }
  };
  const evaluateTimelineTreeGate = (exec, toolName) => {
    try {
      if (toolName !== 'timeline_tree' || isDelegatedAgent(exec?.agent)) return undefined;
      const args = parseToolArguments(exec?.arguments);
      if (args?.action !== 'start') return undefined;
      const timeline = getService('timeline');
      if (timeline === undefined || typeof timeline.stateOf !== 'function') return undefined;
      const state = timeline.stateOf(exec.agent.session);
      const trees = Array.isArray(state?.view?.trees) ? state.view.trees : [];
      const open = trees.find((tree) => (Array.isArray(tree.tasks) ? tree.tasks : [])
        .some((task) => !['done', 'retired'].includes(task.status)));
      if (open === undefined) return undefined;
      return {
        kind: 'deny',
        reason: [
          `**不能新建第二棵活动树**：当前树「${open.title || open.id}」还有未完成/未归档任务。`,
          '先把当前树的任务收口（done/retired）并关闭；清理器会归档并自动移除已关闭旧树后，再开始下一个项目/阶段。',
        ].join('\n'),
      };
    } catch {
      return undefined;
    }
  };
  const evaluatePlanConfirmGate = (exec, toolName) => {
    try {
      if (!DISPATCH_TOOLS.includes(toolName) || isDelegatedAgent(exec?.agent)) return undefined;
      if (readOptions().confirmPlan === false) return undefined;
      const timeline = getService('timeline');
      if (timeline === undefined || typeof timeline.stateOf !== 'function') return undefined;
      const state = timeline.stateOf(exec.agent.session);
      const trees = Array.isArray(state?.view?.trees) ? state.view.trees : [];
      if (trees.length === 0) {
        return {
          kind: 'deny',
          reason: [
            '**还没有计划树，不能派发**：先用 `timeline_tree` 建树、`timeline_tasks` 写清目标/验收/子任务；',
            `然后用 \`ask_user_question\`（问题 id \`${PLAN_QUESTION_ID}\`，推荐选项「${PLAN_CONFIRM_LABEL}」）让用户确认，再派发。`,
          ].join('\n'),
        };
      }
      const sessionId = sessionIdOf(exec.agent);
      const signature = planSignatureOf(exec.agent);
      if (sessionId !== undefined && signature !== '' && gateState.getPlanApproval(sessionId) === signature) return undefined;
      return {
        kind: 'deny',
        reason: [
          '**计划尚未获得用户确认**：确认之前不能派活。',
          `请先用 \`ask_user_question\` 问用户（问题 id 用 \`${PLAN_QUESTION_ID}\`，选项包含「${PLAN_CONFIRM_LABEL}」）；`,
          '用户确认后本会话会记录计划签名；若计划任务结构变化，需要重新确认。',
        ].join('\n'),
      };
    } catch {
      return undefined;
    }
  };
  const evaluateSessionBudgetGate = async (exec, toolName) => {
    try {
      if (isDelegatedAgent(exec?.agent)) return undefined;
      const options = readOptions();
      if (toolName === 'timeline_tasks') {
        const limit = Number(options.maxOpenTasks ?? 0);
        if (!(limit > 0)) return undefined;
        const timeline = getService('timeline');
        if (timeline === undefined || typeof timeline.stateOf !== 'function') return undefined;
        const state = timeline.stateOf(exec.agent.session);
        const args = parseToolArguments(exec.arguments);
        if (!timelineArgsAddOpenLeaf(state, args)) return undefined;
        const current = countOpenTimelineLeaves(state);
        if (current < limit) return undefined;
        return buildOpenTaskBudgetDenial({ limit, current, tool: toolName });
      }
      if (toolName === 'team_task_create') {
        const limit = Number(options.maxOpenBoardTasks ?? 0);
        if (!(limit > 0)) return undefined;
        const agentTeams = getService('agentTeams');
        if (agentTeams === undefined || typeof agentTeams.listTasks !== 'function') return undefined;
        const tasks = await Promise.resolve(agentTeams.listTasks(exec.agent));
        const current = countOpenBoardTasks(tasks);
        if (current < limit) return undefined;
        return buildOpenTaskBudgetDenial({ limit, current, tool: toolName });
      }
      if (toolName === 'subagent' || toolName === 'subagent_fork') {
        const limit = Number(options.maxActiveLeads ?? 0);
        if (!(limit > 0)) return undefined;
        const parentSessionId = sessionIdOf(exec?.agent);
        if (parentSessionId === undefined) return undefined;
        const agentsService = getService('agents');
        const agentTeams = getService('agentTeams');
        const agents = typeof agentsService?.list === 'function' ? agentsService.list() : [];
        let boardTasks = [];
        if (typeof agentTeams?.listTasks === 'function') {
          try {
            const listed = await Promise.resolve(agentTeams.listTasks(exec.agent));
            if (Array.isArray(listed)) boardTasks = listed;
          } catch {
            boardTasks = [];
          }
        }
        const active = collectActiveLeadIds({
          agents: Array.isArray(agents) ? agents : [],
          parentSessionId,
          boardTasks,
        });
        if (active.size < limit) return undefined;
        return buildActiveLeadBudgetDenial({ limit, current: active.size, activeIds: [...active], tool: toolName });
      }
      return undefined;
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 活跃预算判定异常（放行）：%o', error);
      return undefined;
    }
  };
  const evaluateDispatchMessageGate = (exec, toolName) => {
    try {
      if (toolName !== 'send_message' || isDelegatedAgent(exec?.agent)) return undefined;
      const sessionId = sessionIdOf(exec?.agent);
      if (sessionId === undefined) return undefined;
      const count = dispatchMessageCounts.get(sessionId) ?? 0;
      if (count >= MAX_DISPATCH_MESSAGES_PER_TURN) return buildMessageBudgetDenial({ count });
      dispatchMessageCounts.set(sessionId, count + 1);
      return undefined;
    } catch {
      return undefined;
    }
  };

  // 4.0.0：结构化任务报告 + 独立 verifier 完成门禁状态（4.0.1 起持久化到 gate-state）。
  const rootIdForAgent = (agent) => {
    try {
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return undefined;
      const agentsService = getService('agents');
      const resolved = resolveRootSessionId({
        agent,
        sessionId,
        getAgent: typeof agentsService?.get === 'function' ? (id) => agentsService.get(id) : undefined,
      });
      return typeof resolved === 'string' && resolved !== '' ? resolved : sessionId;
    } catch {
      return sessionIdOf(agent);
    }
  };
  /** 读取任务板任务，供完成门禁解析 task-N ↔ 时间线 id 映射；读取失败返回空列表。 */
  const readBoardTasksForGate = async (agent) => {
    try {
      const agentTeams = getService('agentTeams');
      if (typeof agentTeams?.listTasks !== 'function') return [];
      const listed = await Promise.resolve(agentTeams.listTasks(agent));
      return Array.isArray(listed) ? listed : [];
    } catch {
      return [];
    }
  };
  const evaluateVerificationGate = async (exec, toolName) => {
    try {
      if (isDelegatedAgent(exec?.agent) && toolName === TASK_REPORT_TOOL_NAME) return undefined;
      const args = parseToolArguments(exec?.arguments);
      const rootId = rootIdForAgent(exec?.agent);
      if (rootId === undefined) return undefined;
      const actorSessionId = sessionIdOf(exec?.agent) ?? '';
      if (toolName === 'team_task_update' && args?.action === 'complete' && typeof args?.task_id === 'string') {
        const boardTasks = await readBoardTasksForGate(exec?.agent);
        const boardTask = boardTasks.find((task) => task?.id === args.task_id);
        const aliases = boardTask === undefined ? [] : timelineTaskIdsFromDescription(boardTask.description);
        const verdict = taskReports.evaluateCompletion({ rootId, taskId: args.task_id, taskIds: aliases, actorSessionId });
        if (!verdict.ok) return { kind: 'deny', reason: verdict.reason };
      }
      if (toolName === 'timeline_tasks' && Array.isArray(args?.tasks)) {
        const doneIds = args.tasks.filter((task) => task?.status === 'done' && typeof task?.id === 'string').map((task) => task.id);
        if (doneIds.length === 0) return undefined;
        const boardTasks = await readBoardTasksForGate(exec?.agent);
        for (const taskId of doneIds) {
          const aliases = boardTasks
            .filter((task) => timelineTaskIdsFromDescription(task?.description).includes(taskId))
            .map((task) => task.id)
            .filter((id) => typeof id === 'string' && id !== '');
          const verdict = taskReports.evaluateCompletion({ rootId, taskId, taskIds: aliases, actorSessionId });
          if (!verdict.ok) {
            return {
              kind: 'deny',
              reason: [
                verdict.reason,
                '',
                '**本次 `timeline_tasks` 调用整批未生效**：请把 `done` 更新与其它任务的状态/说明更新拆成两次调用后重试；',
                '`commander_task_report` 的 `task_id` 可填团队任务 id（task-N）或时间线任务 id，插件按任务书的 `Timeline:` 映射互认。',
              ].join('\n'),
            };
          }
        }
      }
      return undefined;
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 验收门禁判定异常（放行）：%o', error);
      return undefined;
    }
  };

  /**
   */

  // ------------------------------------------------------ 异步派工（0.7.0） ---

  /**
   * 读本会话已有的小组长名册（name → 定位），供「不要重复建人」门禁使用。
   *
   * 3.0.0：自建账本已删除，名册改为从**团队快照**派生（`teamMembers` 的 15s 缓存）：
   * 成员名就是 `list_agents` 里的相对路径（`reviewer/checker`），取最后一段当名字。
   * 定位（role）在运行时不可读，所以这里用名字本身当定位——仍能拦住同名重复建人
   * （历史上最常见的那种）；代价是拦不住"换了名字的同定位"。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {Record<string, string>} 名册；读不到返回 `{}`（门禁照常放行）。
   */
  const leadRolesOf = (agent) => {
    try {
      // 3.1.0：**只读缓存、不触发刷新**。这条在 `tools/pre-execute` 上（每次派发都会走），
      // 而刷新一次快照要 `listDescendants` 或一次 `observeSession`——门禁路径不能做 IO。
      // 冷启动时拿到空名册 = 门禁放行（它的默认方向本来就是"宁可漏拦"）。
      const members = readExecutorMembers(agent, { refresh: false });
      const roles = {};
      for (const row of Array.isArray(members) ? members : []) {
        const full = typeof row?.name === 'string' ? row.name : '';
        if (full === '') continue;
        const name = full.includes('/') ? full.slice(full.lastIndexOf('/') + 1) : full;
        if (name === '') continue;
        roles[name] = name;
      }
      return roles;
    } catch {
      return {};
    }
  };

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
   * 只用于**展示与上限**。3.0.0 起不再写任何账本：计划在时间线、协作在官方团队任务板。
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
   * @param {string} info.toolName - 工具名。
   * @param {string} info.specialistId - specialist id。
   * @param {Promise<object>} info.result - activation 的结算 Promise。
   * @returns {void}
   */
  const asyncStarted = ({ agent, childId, toolName, specialistId, result }) => {
    const sessionId = sessionIdOf(agent);
    if (sessionId === undefined) throw new Error('无法定位指挥者会话（agent.session.id 为空）');
    const entry = { agent, sessionId, childId, toolName, specialistId, startedAt: Date.now() };
    inFlight.set(childId, entry);
    ctx.logger?.info?.('commander-mode: 异步派发已启动 %s（%s）', childId, specialistId);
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
      text = reason === 'completed' ? '（子代理没有留下收尾文本）' : '（没有收尾文本；停止原因：' + reason + '）';
    }
    if (text.length > MAX_RESULT_CHARS) text = text.slice(0, MAX_RESULT_CHARS) + '\n…（已截断，原始 ' + text.length + ' 字符）';
    return text;
  };

  /**
   * 异步结算成功：唤醒指挥者（派工完成通知）。
   *
   * 3.0.0：不再写任何自建账本——计划与进度以时间线为事实源，协作以官方团队任务板为事实源，
   * 这里只负责「把子代理的收尾文本送回指挥者」，其余判断交给模型 + 那两套官方设施。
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
      const notice = [
        `【指挥者·派工完成】${entry.toolName} 已结算（child ${entry.childId}，stopReason ${stopReason}）。`,
        '',
        text,
        '',
        '下一步：核对产物与验收判据 → 把进度写进时间线（`timeline_tasks`）；与其它 agent 协作'
          + '用官方 `team_task_*`；需要用户决策就 `ask_user_question`。不要用 `wait_agent` / `list_agents` 轮询。',
      ].join('\n');
      steerCommander(entry.agent, notice, `派工完成：${entry.toolName}`);
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 处理异步结算失败：%o', error);
    }
  };

  /**
   * 异步结算失败：唤醒指挥者（带错误原文）。
   *
   * @param {object} entry - 在飞记录。
   * @param {unknown} error - 错误。
   * @returns {void}
   */
  const asyncFailed = (entry, error) => {
    try {
      finishInFlight(entry);
      const message = error instanceof Error ? error.message : String(error);
      steerCommander(
        entry.agent,
        [
          `【指挥者·派工完成】${entry.toolName} 异步结算**失败**（child ${entry.childId}）。`,
          `错误：${message}`,
          '',
          '下一步：先只读核对产物；能继续就补派，需要用户决定就用 `ask_user_question` 上报。不要重复派同一任务。',
        ].join('\n'),
        `派工失败：${entry.toolName}`,
      );
    } catch (error_) {
      ctx.logger?.warn?.('commander-mode: 处理异步失败通知时出错：%o', error_);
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
        const agent = context?.agent;
        if (agent !== undefined && isDelegatedAgent(agent)) return '';
        return renderModeOpening({
          ...readOptions(),
          specialists: installedRoster,
          hasSpecialistTools: installedRoster.length > 0,
          // 3.0.0：时间线是硬依赖，但部署里可能没装（沙箱/精简 profile）。协议不能点名
          // 一个**不存在**的工具（§14.8），所以按服务是否可用来切换口径。
          timelineAvailable: getService('timeline') !== undefined,
        });
      } catch (error) {
        // prompt section 抛错会让该会话的每一步都失败，所以渲染失败就退化成
        // 明确的降级提示，而不是把会话弄挂或伪装成「没有内容」。
        ctx.logger?.warn?.('commander-mode: 渲染 prompt section 失败：%o', error);
        return '## 指挥者模式（协议降级）\n协议渲染失败（commander.render-failed）：本轮不要派发或执行，直接向用户说明并等待修复。';
      }
    },
  });

  // 4.0.0：L1 小组长专属角色块（与指挥官共用 preset scope，但职责相反）。
  ctx.systemPrompt.section({
    name: 'commander:lead-role',
    order: SECTION_ORDER + 1,
    text: (context) => {
      try {
        const agent = context?.agent;
        if (agent === undefined || agent === null) return '';
        if (!isDelegatedAgent(agent)) return '';
        const depth = agent?.session?.header?.delegationDepth;
        if (depth !== 1) return '';
        return LEAD_ROLE_TEXT;
      } catch (error) {
        ctx.logger?.warn?.('commander-mode: 渲染 L1 角色块失败：%o', error);
        return '【L1 角色块降级】commander.lead-role.render-failed：按任务书完成工作并回传证据。';
      }
    },
  });

  // ------------------------------------------------------ 运行时上下文 ---

  // `systemPrompt.context` 是**每轮**下发的运行时上下文（与用户请求同一条消息），
  // 实测比 section 的遵从率高得多。9.0.0 起它承载两样东西：
  //
  // 3.0.0：自建任务登记册已删除。这里只剩三样**与自建系统无关**的提醒：
  // 额度已满（只能复用）、重启后可续做的离线下级、被谷峰暂停的下级。
  if (typeof ctx.systemPrompt.context === 'function') {
    ctx.systemPrompt.context({
      name: TASK_CONTEXT_NAME,
      order: TASK_CONTEXT_ORDER,
      text: (context) => {
        try {
          const agent = context?.agent;
          if (agent === undefined) return '';
          // 被委派的 agent 不注入任何插件上下文（它有自己的执行者提示词）。

          // 3.0.0：被委派 agent 不再有插件注入的执行者看板（自建任务登记册已移除）。
          if (isDelegatedAgent(agent)) return '';
          // 3.1.0：每段都带一个**同源摘要**与**优先级**，超预算时由
          // `applyContextBudget` 按优先级把整段换成摘要（而不是砍半句话）。
          // 优先级：额度已满（当轮就必须照做）> 重启后续做（决定要不要新建）> 谷峰暂停（只读结论）。
          const sections = [];
          // 4.0.0：时间线计划快照 + 自动清理摘要（每轮只占一行/受预算裁剪）。
          {
            try {
              const plan = timelineSource.read(agent.session);
              const planText = renderPlanContext(plan, { maxTasks: 6, maxChars: 1200 });
              if (planText !== '') {
                sections.push({
                  key: 'plan',
                  text: planText,
                  summary: '时间线计划快照（明细见 timeline_read / timeline_pull）',
                  priority: 2,
                });
              }
            } catch (error) {
              ctx.logger?.debug?.('commander-mode: 渲染时间线计划快照失败（忽略）：%o', error);
            }
            try {
              const hygieneText = renderHygieneSummary(hygiene.lastSummary(sessionIdOf(agent)));
              if (hygieneText !== '') {
                sections.push({ key: 'hygiene', text: hygieneText, summary: hygieneText, priority: 2 });
              }
            } catch {
              // 清理摘要失败不影响上下文。
            }
          }
          // 1.99.21：额度已满时，把「只能复用、不能新建」+ 可复用名单摆到眼前。
          {
            const quotaView = readBranchQuotaView(agent);
            if (quotaView !== undefined) {
              const quotaText = renderQuotaExhaustedNotice(quotaView);
              if (quotaText !== '') {
                sections.push({
                  key: 'quota',
                  text: quotaText,
                  summary: renderQuotaExhaustedSummary(quotaView),
                  priority: 3,
                });
              }
            }
          }
          // 3.2.0：重启自动恢复的**结果**先摆出来（已唤醒谁 / 谁没唤醒 / 失败），
          // 再把「仍离线」的名单作为续做提示。两者都只认 `send_message` 冷恢复通道。
          {
            const report = autoResumeReports.get(agent);
            if (report !== undefined && report !== null) {
              const autoText = renderAutoResumeNotice({ report });
              if (autoText !== '') {
                sections.push({
                  key: 'auto-resume',
                  text: autoText,
                  summary: renderAutoResumeSummary({ report }),
                  // 与额度同级：它决定了"这一轮要不要新建/重派"。
                  priority: 3,
                });
              }
            }
            // 7.28.0 重启后续做：只剩「还没被自动唤醒」的离线下级时才报，避免同一批人
            // 既出现在「已唤醒」又出现在「离线」清单里。
            const { offline, online } = readChildSnapshot(agent);
            const remaining = excludeWoken(offline, report?.woken ?? []);
            if (remaining.length > 0) {
              const resumeInput = { offline: remaining, online };
              const resumeText = renderRebootResumeNotice(resumeInput);
              if (resumeText !== '') {
                sections.push({
                  key: 'reboot-resume',
                  text: resumeText,
                  summary: renderRebootResumeSummary(resumeInput),
                  priority: 2,
                });
              }
            }
          }
          // 谷峰暂停后续做：有「被高峰暂停打断」的下级时，明确告诉指挥官它们会自己恢复。
          {
            const { paused } = readChildSnapshot(agent);
            if (Array.isArray(paused) && paused.length > 0) {
              const pausedInput = { paused };
              const pausedText = renderOffpeakPausedNotice(pausedInput);
              if (pausedText !== '') {
                sections.push({
                  key: 'offpeak-paused',
                  text: pausedText,
                  summary: renderOffpeakPausedSummary(pausedInput),
                  priority: 1,
                });
              }
            }
          }
          // 3.1.0：每轮注入的运行时上下文有**字符硬上限**（`runtimeContextBudget`，
          // 默认 1500，0 = 不限）。实测基线 p50 2.4–3.0K、累计 310–548 万字符——明细
          // 每轮都在烧上下文。裁剪后末尾固定一行说明"已压缩 N 项、明细去哪读"。
          const budgeted = applyContextBudget({
            sections,
            budget: readOptions().runtimeContextBudget,
          });
          return budgeted.text;
        } catch (error) {
          // 运行时上下文抛错会让每个请求都失败；但不能伪装成「没有内容」。
          ctx.logger?.warn?.('commander-mode: 渲染运行时上下文失败：%o', error);
          return '【运行时上下文降级】渲染失败（commander.task-context.render-failed）；本轮先向用户确认当前状态，不要凭猜测继续派发。';
        }
      },
    });
  }

  // 3.1.0：**回传预算**——每轮注入给**被委派 agent**（L1 小组长 + L2 子智能体）的预算提醒。
  //
  // ## 为什么不能用"改写派发 prompt"来实现
  //
  // 运行时的 seam 都不允许改工具参数：`tools/pre-execute` 只能 allow / deny / cancel / ask，
  // `tools/execute` 只能换 `exec.signal`，`tool-subagent` 的 `agentOptions` 只认
  // provider / model / reasoningEffort / maxTokens。所以"在派发 prompt 头部自动加一句"
  // 只能靠协议让模型自己写（`lib/protocol.js` 的 A2A 规则 + 长文 skill 的派发模板）。
  //
  // 但协议遵从率不是 100%，而**下级知不知道自己的回传预算**这件事必须确定：完成通知里
  // 带的是它的最终答复**原文**（实测 p50 1.77K / max 16.5K），写长了就是给父级上下文
  // 持续加负。所以这里再补一道**确定性的**：所有被委派 agent 每轮都看得见这条预算。
  //
  // 判据用 `isDelegatedAgent`（parentSession / origin / delegationDepth>0 任一命中），
  // 所以 L1 与 L2 都覆盖，不依赖 `delegationDepth === 1`。
  if (typeof ctx.systemPrompt.context === 'function') {
    ctx.systemPrompt.context({
      name: DELEGATE_BUDGET_CONTEXT_NAME,
      order: TASK_CONTEXT_ORDER + 1,
      text: (context) => {
        try {
          const agent = context?.agent;
          if (agent === undefined || agent === null) return '';
          // 指挥者本人不注入（它看到的是协议里的「不许粘原文」，不是自己的预算）。
          if (!isDelegatedAgent(agent)) return '';
          return renderReturnBudget();
        } catch (error) {
          ctx.logger?.warn?.('commander-mode: 渲染回传预算失败：%o', error);
          return '【回传预算降级】最终答复 ≤1500 字符摘要 + 证据路径；完整报告写文件，不得把原文粘进回复。';
        }
      },
    });
  }

  // 3.3.0：被委派 agent 的**团队任务板**操作上下文。
  //
  // 现场（`session-226682a2`）：3.0.0 起指挥官只建任务与派发，进展由 owner 小组长写；
  // 但小组长上下文里从没有「你要 claim / complete」这句话，任务书里也没强制带 task id，
  // 于是板子上的任务停在无 owner / pending（指挥官自己又被门禁禁止改状态）。
  // 这里给所有被委派 agent 每轮注入三条确定动作；工具表里没有任务板工具时不注入。
  if (typeof ctx.systemPrompt.context === 'function') {
    ctx.systemPrompt.context({
      name: DELEGATE_BOARD_CONTEXT_NAME,
      order: TASK_CONTEXT_ORDER + 2,
      text: (context) => {
        try {
          const agent = context?.agent;
          if (agent === undefined || agent === null) return '';
          if (!isDelegatedAgent(agent)) return '';
          const names = agentToolNames(agent);
          if (Array.isArray(names) && !names.includes('team_task_update')) return '';
          return DELEGATE_BOARD_CONTEXT_TEXT;
        } catch (error) {
          ctx.logger?.warn?.('commander-mode: 渲染任务板上下文失败：%o', error);
          return '【任务板上下文降级】按任务书回报进度/证据，并以 commander_task_report 提交 ready/verdict。';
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
   * 执行者要上溯到指挥者根会话时用它（例如把结论写回父会话）。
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

  /**
   * 读 agent 的委派深度（0 = 指挥者/根；≥1 = 被委派）。
   *
   * ⚠️ 3.3.1 恢复：3.0.0 重构删掉了这个函数的**定义**，却留下两处调用
   * （`apply` 开场的根会话登记、`agent/turn-stopping` 的执行者收尾 advisory）。
   * 两处都在 try/catch 里，ReferenceError 被吞成 debug —— 根会话集合与
   * 执行者收尾提醒静默失效。devkit 新增的 `undefined-local-call` 规则抓到了它。
   *
   * @param {unknown} agent - 任意 agent。
   * @returns {number} 委派深度；读不到按 0（指挥者）处理。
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

  // ---------------------------------------------- 工具表屏蔽（3.2.0 恢复） ---
  //
  // ⚠️ 3.0.0（354dbe6）重构把 `restrictExecutorToolsFor` 的**定义**删掉了，却把三处调用
  // 留在 `apply` 开场、`agent/created`、`session/event`（turn/start）里。后果不是"屏蔽失效"
  // 这么局部：`session/event` 监听器每次 turn/start 第一行就抛 `ReferenceError`，被监听器
  // 的 try/catch 吞成 debug——**监听器后半段全部没执行**（用户唤醒记录、重启自动恢复、
  // 以及这里的工具表屏蔽本身）。单测一直全绿，因为没有一条用例真的 fire `session/event`；
  // 2026-12-13 的接线测试才把它抓出来（`test/restart-recovery-wiring.test.mjs`）。
  //
  // 语义按 1.99.x 恢复：只对**指挥者本人**摘执行类工具 + 注意力面；小组长 / 子智能体必须
  // 保留执行能力。`applyAttentionRestriction` 是同一份实现（含两套保留清单），3.0.0 之后
  // 一直没有调用点，这里接回来。

  /** 已经屏蔽过的 agent（一个 agent 只 restrict 一次）。 */
  const restrictedAgents = new WeakSet();

  /**
   * 把执行类 / 注意力面之外的工具从**这一个 agent** 的工具表里摘掉（只对指挥者生效）。
   *
   * @param {object} agent - agent 实例。
   * @returns {void}
   */
  function restrictExecutorToolsFor(agent) {
    try {
      if (agent === undefined || agent === null) return;
      if (restrictedAgents.has(agent)) return;
      // 小组长 / 子智能体必须保留执行工具：它们就是干活的。
      if (isDelegatedAgent(agent)) return;
      const outcome = applyAttentionRestriction(agent, { options: readOptions(), delegate: false });
      if (outcome?.skipped === true) return;
      if (outcome?.applied === true) {
        restrictedAgents.add(agent);
        ctx.logger?.info?.(
          'commander-mode: 已从指挥者工具表屏蔽 %d 个工具（跳过未知 %d 个；小组长/子智能体不受影响）',
          outcome.hidden, outcome.dropped,
        );
      } else if (outcome?.error !== undefined) {
        ctx.logger?.warn?.('commander-mode: 工具表屏蔽未生效（执行期拒绝仍由 blockedTools 兜底）：%s', outcome.error);
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 工具表屏蔽失败（忽略）：%o', error);
    }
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

    } catch (error) {
      ctx.logger?.warn?.('commander-mode: 开场补投失败（按跳过处理）：%o', error);
    }
  });

  // 9.0.0：监督器的运行时状态从这里更新——
  //   `agent/disposed` → 解除跟踪；
  //   `session/event`  → 活跃时间、回合是否在跑、压缩后是否要补 Resume Brief。
  // `session/event` 是 emit 观察者：只读不写、全程 try/catch。观测失败最多少一次提醒，
  // 绝不能让会话本身出错（append 重入保护也要求这里不写会话日志）。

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
   * 3.0.0 起官方团队任务板就是协作的权威载体，关掉它等于让整个派发链路没有共享状态。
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
        return '（小组长快照还在后台刷新，下一次调用就能看到；需要权威状态用 `team_task_list`。）';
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
      return '（小组长快照读不到；用 `team_task_list` 看官方任务板的 owner / 状态。）';
    }
  };

  /**
   * 用户在本会话里开口（3.0.0）。
   *
   * 只保留两个副作用，两者都是**别让插件先动**的门闩：
   * - 解除「用户刚点了停止」的静默（1.79.0）：用户再说话才恢复；
   * - 标记本会话已激活（1.82.0）：重启后直到用户开口之前，插件不主动唤醒它。
   *
   * 「反复提醒 → 规范落盘」那套检测已随自建任务跟进系统一起删除（它给的是提醒，不是状态）。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {void}
   */
  function noteUserMessage(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return;
    try {
      userStops.resume(sessionId);
      userActivated.add(sessionId);
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录用户开口失败（忽略）：%o', error);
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
   * 额度账本文件路径（跟 `stateDir` 走；3.0.0 起它与已删除的任务账本无关）。
   *
   * @returns {string} 路径；解析失败给空串（退化为内存账本，仍然可用）。
   */
  function branchLedgerFile() {
    if (branchLedgerFileCache !== undefined) return branchLedgerFileCache;
    try {
      const options = readOptions();
      const dir = resolveStateDir({
        stateDir: typeof options?.stateDir === 'string' ? options.stateDir : '',
      });
      branchLedgerFileCache = dir === '' ? '' : join(dir, BRANCH_LEDGER_FILE);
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

  ctx.on('session/event', (session, event) => {
    try {
      const sessionId = session?.id;
      if (sessionId === undefined) return;
      // 1.88.0：刷新「最近活跃」——超限存量按最近活跃挑前 n 个可用（只是一次 Map 查找）。
      branchRegistry.touch(sessionId);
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
      // 3.2.0：宿主重启后，指挥者的**第一次回合**自动冷恢复离线下级（每会话每进程一次）。
      // 只调度不阻塞：投递放到下一个宏任务，失败也不影响本回合。
      if (event?.type === 'turn/start') {
        scheduleRestartAutoResume(agent);
      }
      if (event?.type === 'user/message') {
        const source = event?.data?.source;
        if (source === undefined || source === null || source.kind === undefined || source.kind === 'user') {
          noteUserMessage(sessionId);
        }
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 会话事件观察失败（忽略）：%o', error);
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
  /**
   * 用户主动停止的记录表（1.62.0）。
   *
   * 用户点了停止之后，看门狗与收尾提醒就**不许**再动作（用户原话：用户触发的停止不能调用
   * 指挥官的看门狗）；用户下次开口时由 `noteUserMessage()` 解除静默。
   * 判据见 `lib/user-stop.js`。
   */
  const userStops = createUserStopRegistry();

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

  /**
   * 3.3.1：本会话最近新建的团队任务（`task-N` + 时间）。
   *
   * 模型偶尔会忘记在派活 prompt 里写 `[task:task-N]`；若本会话 10 分钟内**恰好只有一个**
   * 新建任务，派发成功后就用它兜底认主（多个候选不猜，避免把 owner 绑错任务）。
   */
  const recentCreatedTasks = new Map();
  const RECENT_TASK_TTL_MS = 10 * 60 * 1000;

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
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录计划清单失败：%o', error);
    }
    // 3.3.1：记住本会话最近新建的团队任务，供"任务书忘了写 [task:task-N]"时兜底认主。
    // 只保留 10 分钟内、且当前只有一个候选时才使用（多个候选宁可不绑，避免认错）。
    try {
      if (exec?.name === 'team_task_create' && _result?.isError !== true) {
        const createdTaskId = extractCreatedTaskId(_result);
        const ownerSessionId = sessionIdOf(exec?.agent);
        if (createdTaskId !== undefined && ownerSessionId !== undefined) {
          const now = Date.now();
          const list = (recentCreatedTasks.get(ownerSessionId) ?? [])
            .filter((entry) => now - entry.at < RECENT_TASK_TTL_MS);
          list.push({ taskId: createdTaskId, at: now });
          recentCreatedTasks.set(ownerSessionId, list);
        }
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 记录新建任务失败（忽略）：%o', error);
    }

    // 3.3.0：**派发即认主**——工具成功后把任务板 owner 绑到目标小组长。
    // 走 `agentTeams.updateTask` 服务直写，不经过 `tools/pre-execute` 的 reassign 门禁
    // （那个门禁拦的是"按名字解析 session id"的慢路径；这里用直属快照，O(1)）。
    // 失败静默：绑不上最多是 owner 空着、让小组长自己 claim，绝不能让派发失败。
    try {
      const agent = exec?.agent;
      if (
        agent !== undefined && agent !== null
        && !isDelegatedAgent(agent)
        && DISPATCH_TOOLS.includes(exec?.name)
        && _result?.isError !== true
      ) {
        const ownerSessionId = sessionIdOf(agent);
        const recent = ownerSessionId === undefined
          ? []
          : (recentCreatedTasks.get(ownerSessionId) ?? []).filter((entry) => Date.now() - entry.at < RECENT_TASK_TTL_MS);
        // 任务书没写 [task:task-N] 时，只有"恰好一个候选"才兜底（两个以上不猜）。
        const fallbackTaskId = recent.length === 1 ? recent[0].taskId : undefined;
        void bindTaskOwnerOnDispatch({
          agent,
          tool: exec.name,
          args: exec.arguments,
          result: _result,
          fallbackTaskId,
          agentTeams: getService('agentTeams'),
          readRows: async () => {
            // 优先读直属目录（一次 observeSession，能立刻看到刚建好的子级）；
            // 读不到再退回 15s 快照。
            const parentSessionId = sessionIdOf(agent);
            const rows = parentSessionId === undefined
              ? undefined
              : await readDirectChildrenCatalog(parentSessionId);
            if (Array.isArray(rows)) {
              return rows
                .filter((row) => row !== null && typeof row === 'object' && typeof row.id === 'string' && row.id !== '')
                .map((row) => ({
                  id: row.id,
                  name: typeof row.path === 'string' && row.path !== '' ? row.path : row.id,
                }));
            }
            const snapshot = readChildSnapshot(agent);
            return [...snapshot.online, ...snapshot.offline];
          },
          logger: ctx.logger,
        }).then((report) => {
          if (report?.bound === true && ownerSessionId !== undefined) {
            const list = (recentCreatedTasks.get(ownerSessionId) ?? []).filter((entry) => entry.taskId !== report.taskId);
            if (list.length === 0) recentCreatedTasks.delete(ownerSessionId);
            else recentCreatedTasks.set(ownerSessionId, list);
          }
        });
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 派发认主调度失败（忽略）：%o', error);
    }
    // 4.0.0：确认回答记录、计划缓存失效与自动清理调度。
    try {
      const agent = exec?.agent;
      if (exec?.name === 'ask_user_question' && agent !== undefined && agent !== null && !isDelegatedAgent(agent)) {
        if (resultTextOf(_result).includes(PLAN_CONFIRM_LABEL)) {
          const sig = planSignatureOf(agent);
          if (sig !== '') {
      gateState.setPlanApproval(sessionIdOf(agent), sig);
            ctx.logger?.info?.('commander-mode: 已记录计划确认（会话 %s）', String(sessionIdOf(agent)));
          }
        }
      }
      if (typeof exec?.name === 'string' && exec.name.startsWith('timeline_')) {
        timelineSource.invalidate(sessionIdOf(agent));
      }
      if (['timeline_tree', 'timeline_tasks', 'team_task_create', 'team_task_update', 'subagent', 'subagent_fork', 'send_message'].includes(exec?.name)) {
        scheduleHygieneSweep(agent);
      }
    } catch (error) {
      ctx.logger?.debug?.('commander-mode: 后置钩子异常（忽略）：%o', error);
    }
    return typeof next === 'function' ? next() : undefined;
  });

  // 回合要结束了、结算却还没同步 → 在同一个回合里补一次提醒（每回合最多一次）。
  // 3.0.0：只剩「在下级未收尾」aivisory —— 计划与协作状态由官方设施承载。
  ctx.on('agent/turn-stopping', (payload) => {
    try {
      const agent = payload?.agent;
      if (agent === undefined) return;
      if (payload?.signal?.aborted === true) return;
      // 1.62.0：用户主动停止的回合，收尾提醒（监督器摘要 / 吞吐点名 / 在飞下级 advisory）
      // 一律不注入——用户已经明确要它停，插件再补一句就是"我停了它又动"。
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

      // 4.0.0：指挥官工具 allow-list。不依赖启动时一次 restrict 快照，
      // skill 动态带出的执行工具（cua_run_code / document_* / ssh_* …）同样在这里被拒。
      {
        const waitDecision = evaluateWaitForbidden({ name: toolName });
        if (waitDecision !== undefined) return waitDecision;
      }
      if (toolName !== '' && !isDelegatedAgent(exec?.agent) && !isCommanderToolAllowed(toolName)) {
        ctx.logger?.info?.('commander-mode: 拒绝指挥官调用清单外工具 %s', toolName);
        return commanderAllowDenial(toolName);
      }
      // 小组长/子智能体不得加载指挥官技能（身份冲突）。
      if (toolName === 'skill' && isDelegatedAgent(exec?.agent)) {
        const args = parseToolArguments(exec?.arguments);
        if (args?.name === SKILL_NAME) {
          return {
            kind: 'deny',
            reason: '你是被委派的小组长/子智能体，不要加载 `commander-mode` 指挥官技能；你的职责是完成具体任务并回传证据，不是“不执行操作”。',
          };
        }
      }
      // 生命周期门禁：单活动树 / 计划确认 / 活跃团队与任务预算。
      {
        const treeGate = evaluateTimelineTreeGate(exec, toolName);
        if (treeGate !== undefined) return treeGate;
        const planGate = evaluatePlanConfirmGate(exec, toolName);
        if (planGate !== undefined) return planGate;
        const budgetGate = await evaluateSessionBudgetGate(exec, toolName);
        if (budgetGate !== undefined) return budgetGate;
        const messageGate = evaluateDispatchMessageGate(exec, toolName);
        if (messageGate !== undefined) return messageGate;
      }

  // 3.0.0：分支上限硬门禁在本监听尾部（放行之前才占额度）。
      // 原因：被授权门禁拒掉的尝试并没有真的派出去，不能占额度；而放行时的预留位必须在
      // 「一定会执行工具」之后才占。

      // 1.88.0 **超限存量只读规则**（用户 2026-12-07）：活子数 > 上限时，前 n 个（按最近活跃）
      // 仍可 `send_message` 派活/续做，其余为只读；新建仍由上一条分支门禁拒绝。
      {
        const readonlyDecision = await evaluateReadOnlyMessageGate(exec);
        if (readonlyDecision !== undefined) return readonlyDecision;
      }

      //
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

      // 3.0.0：**团队任务板写入门禁**——claim / release / complete / reopen /
      // set_dependencies 归**小组长**（它们才是执行者），指挥官只能读与派发。
      // 这条门禁用的是**官方** team_task_update，与已删除的工单系统无关，所以保留。
      // 受 `delegationHierarchy` 控制（false = 只留协议约束）。
      if (readOptions().delegationHierarchy !== false && toolName === 'team_task_update') {
        const boardDecision = evaluateBoardWrite({
          agent: exec?.agent,
          name: toolName,
          args: exec?.arguments,
          availableTools: agentToolNames(exec?.agent),
        });
        if (boardDecision !== undefined) {
          ctx.logger?.info?.('commander-mode: 拒绝指挥官自己写团队任务进度（%s）', toolName);
          return boardDecision;
        }
      }

      // 4.0.0：独立验收完成门禁（放在任务板写入角色门禁之后：指挥官仍先得到“进度归小组长”的拒因）。
      {
        const verificationGate = await evaluateVerificationGate(exec, toolName);
        if (verificationGate !== undefined) return verificationGate;
      }

      // 「禁止等待子智能体」：本模式里任何 agent 调 `wait_agent` **无条件拒绝**。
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
      // 而指挥者根本不需要它：owner 由**派发即认主**自动绑定（`lib/board-owner-bind.js`，
      // 用直属下级快照解析 session id，O(1)），换人用 `send_message` 通知或 `subagent` 建新人。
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
              'owner 由**派发即认主**自动绑定（O(1)，不解析子树）：',
              '1）建任务后拿 `task-N`，在 `subagent` prompt / `send_message` message **首行写 `[task:task-N]`**；',
              '2）工具成功后插件会把 owner 绑到目标小组长；',
              '3）进度与结算由 owner 小组长自己写（`claim` / `complete`），你只读板与核对；',
              '4）确实要换人：`send_message` 通知或 `subagent` 建新人，再按 1）派发。',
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
      // 指挥者不需要它：冷掉的小组长用 `send_message` **冷恢复**即可（运行时的续做通道），
      // 这也是 `lib/restart-recovery.js` 首回合自动唤醒用的通道。
      //
      // 3.2.0 纠正：旧文案写着「重启后的恢复本来就走新建 + 复用仍在的，不需要把旧会话捞回来」，
      // 被模型理解成「离线的旧小组长不用恢复」。现场 `session-226682a2` 重启后 10 个离线下级
      // 一个都没恢复，用户看到并行度 3/16。所以这里必须把正确通道说清楚。
      if (toolName === 'session_resume_subagents' && !isDelegatedAgent(exec?.agent)) {
        ctx.logger?.info?.('commander-mode: 拒绝指挥者的 session_resume_subagents（遍历子会话树，实测最长 21 分钟）');
        return {
          kind: 'deny',
          reason: [
            '**不要用 `session_resume_subagents`**：它要遍历整棵子会话树（`observeSession`），',
            '大会话上一次 **530 秒中位、最长 1279 秒**——跑的时候你的回合发不出任何东西。',
            '',
            '改用这条：',
            '1）离线下级：**直接用 `send_message` 发一条**——运行时会把它**冷恢复**，下一步接着做；',
            '2）重启后：插件已在首回合自动唤醒被中断的直属下级（见「重启自动恢复」段），',
            '   你只需要按它们的回报继续；没唤醒的用 `send_message` 补；',
            '3）确实没有可复用的，才用 `subagent` 新建，任务书里写清上一棒、产物路径与验收。',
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
  // 指挥者真正需要的是「谁在跑、谁空闲、谁失联」，这三样官方任务板都有：
  // - `team_task_list` 给出每个任务的 owner / 状态 / 依赖；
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
  // 修掉那个缺陷前保持现状：能力不退化（快照 + 团队任务板照常可用）。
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
            '1）`team_task_list` —— 官方团队任务板：谁在做、做到哪、依赖谁；',
            '2）`send_message` 直接派活或问一句 —— 投递成功本身就证明那个小组长可达；',
            '3）`timeline_tree` / `timeline_tasks` —— 计划与进度的事实源。',
            '',
            '判断「谁在跑」不要靠枚举：**任务板状态是权威，agent 状态只是它的投影**。',
          ].join('\n'),
        };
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

  // 3.0.0：**分支上限硬门禁**放在其它门禁之后——被别的门禁拒掉的尝试没有真的派出去，
      // 派出去，不能占额度；这个位置之后只剩「记 Assignment」与 `next()`，放行即代表真要建人。
      {
        const branchDecision = await evaluateBranchGate(exec);
        if (branchDecision !== undefined) return branchDecision;
      }
      // 2.1.0：**放行之后**才提醒「先建树」——被上面任何一道门禁拒掉的尝试不该收到它
      // （那句话会跟着一次失败的派发出现，看起来像是拒绝理由）。这里是"一定会执行工具"
      // 的位置，也是最接近"派活前"的时刻；提醒本身**不改变决策**（不 deny、不 delay）。
      if (!isDelegatedAgent(exec?.agent) && isNewWorkTool(toolName)) {
        try {
          const session = exec?.agent?.session;
          if (planReminder.shouldRemind(session)) {
            planReminder.markReminded(sessionIdOf(exec?.agent) ?? '');
            if (typeof exec.agent.inject === 'function') {
              exec.agent.inject({
                id: randomUUID(),
                role: 'user',
                content: [{ type: 'text', text: PLAN_REMINDER_TEXT }],
                // 插件提醒，不是用户发言：与其余注入保持同一 `source` 形状。
                source: { kind: 'dsh-commander-mode', form: 'notice', summary: '时间线建树提醒' },
              });
              ctx.logger?.info?.('commander-mode: 首个派发前注入「先建树」提醒（%s）', toolName);
            }
          }
        } catch (error) {
          // 提醒失败绝不能让派发失败。
          ctx.logger?.debug?.('commander-mode: 注入「先建树」提醒失败（忽略）：%o', error);
        }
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
                    // 3.1.0：子代理每次响应输出上限（0 = 不设）。specialist 的 preset 也走
                    // 同一套 delegation 行，所以这里必须一起带上，否则"配置了却没生效"。
                    delegateMaxOutputTokens: readOptions().delegateMaxOutputTokens,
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

  // 4.0.0：结构化任务报告工具（L1 / verifier 用；根会话被 allow-list 拦下）。
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['tools'], (toolCtx) => {
        try {
          const definition = createTaskReportTool({
            registry: taskReports,
            getRootId: (agent) => rootIdForAgent(agent),
            getSessionId: (agent) => sessionIdOf(agent),
          });
          if (typeof toolCtx.effect === 'function') {
            toolCtx.effect(() => toolCtx.tools.register(definition), 'commander-mode: task-report tool');
          } else if (typeof toolCtx.tools?.register === 'function') {
            toolCtx.tools.register(definition);
          }
        } catch (error) {
          ctx.logger?.warn?.('commander-mode: 注册 commander_task_report 失败（仅损失结构化报告通道）：%o', error);
        }
      });
    } catch (error) {
      ctx.logger?.warn?.('commander-mode: task-report 工具接线失败：%o', error);
    }
  }

  // 4.0.0：自动清理触发（事件 + 定时节流）。
  try {
    if (typeof ctx.on === 'function') {
      ctx.on('session/event', (session, event) => {
        try {
          if (event?.type === 'turn/start') {
            const id = typeof session?.id === 'string' ? session.id : '';
            if (id !== '') dispatchMessageCounts.delete(id);
            return;
          }
          if (event?.type !== 'turn/end') return;
          const sessionId = typeof session?.id === 'string' ? session.id : '';
          if (sessionId === '') return;
          const agentsService = getService('agents');
          const agent = typeof agentsService?.get === 'function' ? agentsService.get(sessionId) : undefined;
          if (agent !== undefined && agent !== null) scheduleHygieneSweep(agent);
        } catch {
          // 忽略清理调度错误。
        }
      });
    }
    const intervalMs = Math.max(1000, Number(readOptions().hygiene?.sweepIntervalMs) || 60_000);
    const timer = setInterval(() => {
      try {
        const agentsService = getService('agents');
        const list = typeof agentsService?.list === 'function' ? agentsService.list() : [];
        for (const agent of Array.isArray(list) ? list : []) {
          if (isDelegatedAgent(agent) === false) scheduleHygieneSweep(agent);
        }
      } catch {
        // 忽略。
      }
    }, intervalMs);
    timer.unref?.();
    if (typeof ctx.effect === 'function') ctx.effect(() => () => clearInterval(timer));
  } catch {
    // 自动清理接线失败不影响模式加载。
  }

  ctx.logger?.info?.('commander-mode: 模式行就绪（配置来自 commanderSettings 服务）');
}
