/**
 * **监督器执行器**：把 `lib/supervisor-rules.js` 判定出的动作真正落地。
 *
 * ## 职责边界（契约 §7.3）
 *
 * 规则层只回答"现在该做什么"，执行层只允许三种落地方式：
 *
 * | 动作 | 落地 |
 * |---|---|
 * | `wake` | `agent.steer()`（会唤醒空闲 agent） |
 * | `notify` | `ledger.queuePendingNotice()`（入待投递队列，下次上下文补投） |
 * | `record` | `ledger.*` 写账本（状态 / owner 回写） |
 * | `context` | 存进内存，由 {@link TaskSupervisor.buildContext} 渲染进运行时上下文 |
 *
 * **不直接调** `subagents` / `agentTeams` 的写 API：那几个服务的写操作属于模型与运行时，
 * 插件替它们改会绕过真实的任务语义。
 *
 * ## 巡检与代价
 *
 * `agent.js` 用 `setInterval` 每 `supervisor.intervalMs`（默认 30 秒）调一次 {@link TaskSupervisor.tick}。
 * 每次 tick 对每个被跟踪的会话：收事实源（`collectSources`）→ 对账（`reconcileWithBoard`）→
 * 评估规则 → 执行动作。事实源按 `ttlMs` 缓存，规则层的 wake/notify 有冷却与预算，
 * 所以"每 30 秒巡检一次"不等于"每 30 秒打扰一次"。
 *
 * ## 所有方法都不许抛
 *
 * tick 跑在定时器里：抛一次就可能把整个巡检循环打死（而且用户看不到任何报错）。所以每个
 * 步骤都单独 try/catch，失败只 `warn` 一次并继续。
 *
 * @module dsh-commander-mode/lib/supervisor
 */

import { randomUUID } from 'node:crypto';

import { checkEvidence, collectSources, createSourceCache, reconcileWithBoard } from './task-sources.js';
import { evaluateSupervisorRules } from './supervisor-rules.js';
import { TASK_CONTEXT_MAX_CHARS, renderTaskRegisterContext } from './task-context.js';
import { buildMigrationNotice, renderResumeBriefText, shouldRequestResumeBrief } from './task-recovery.js';
import { nextGoalMonitor } from './goal-bridge.js';
import { renderPendingNotices } from './pending-notices.js';
import { buildPendingDispatchAdvisory } from './sync.js';
import { isTerminalTask } from './task-register.js';
import {
  createTimelineSource,
  emptyPlan,
  isTimelineTool,
  planFromTodo,
  renderPlanContext,
} from './timeline-source.js';

/** 计划快照在运行时上下文里的字符上限（超了截断，不占满注意力面）。 */
export const PLAN_CONTEXT_MAX_CHARS = 1200;

/** 监督器默认巡检间隔（毫秒）。 */
export const DEFAULT_SUPERVISOR_INTERVAL_MS = 30000;

/** 写保护提示（账本未迁移时不落盘；与 `index.js` 的启动日志同一口径）。 */
export const WRITE_PROTECTED_WARNING = '⚠️ 账本未迁移（schemaVersion 1）：本次运行不落盘。运行 `node bin/commander-migrate.mjs --apply` 修复后重启。';

/** 唤醒消息里的摘要上限。 */
const WAKE_SUMMARY_MAX = 60;

/** 每次 tick 在**所有会话之间**共享的 wake/notify 预算（契约 §7.1 的"同一 tick 最多 3 条"）。 */
const TICK_WAKE_BUDGET = 3;

/**
 * 插件启动后的静默窗口（1.79.0，默认 3 分钟）。
 *
 * 应用重启会让所有 agent 重新创建、小组长暂时失联——巡检第一轮会把"刚重启"误判成
 * "任务停滞 / owner 失联"，于是用户刚开机就被催办、被补投通知轰炸。窗口内只写上下文，
 * 不唤醒、不发待投递通知。
 */
export const DEFAULT_BOOT_GRACE_MS = 3 * 60_000;

/** 1.57.0：算作「推进」的工具（派新执行者 / 建任务 / 改任务状态）。 */
const ADVANCE_TOOLS = new Set(['subagent', 'subagent_fork', 'commander_ticket_create', 'commander_ticket_update', 'team_task_create', 'team_task_update']);

/**
 * 1.60.0：算作「巡检」的工具——它们是回合成本，不是推进。
 *
 * 实测（Boardmate 会话 454 回合）：`pwsh` 466 次、`grep` 267 次、`read` 266 次，
 * 而纯自查回合 31 个（63 分钟）。指挥官自己反复查进程/文件，是在替执行者干活。
 */
const INSPECT_TOOLS = new Set(['pwsh', 'read', 'grep', 'glob', 'ssh_exec', 'ssh_host', 'list_agents', 'commander_tickets', 'team_task_list', 'session_read', 'session_overview', 'job_output', 'terminal_read']);

/**
 * 1.57.0：记录一次「推进」动作。
 *
 * 判据只用工具名与参数里的任务/执行者标识：同一个任务被改两次算一件，派两个人才算两件。
 * 催办（`send_message`）、自查（`pwsh`/`read`/`grep`）**一律不算**——它们是回合成本，不是推进。
 *
 * @param {object} entry - 监督器的会话跟踪记录。
 * @param {string} name - 工具名。
 * @param {unknown} args - 工具参数。
 * @returns {void}
 */
function recordAdvance(entry, name, args) {
  try {
    if (entry === null || typeof entry !== 'object') return;
    if (typeof name !== 'string' || !ADVANCE_TOOLS.has(name)) return;
    const runtime = entry.runtime;
    if (runtime === null || typeof runtime !== 'object') return;
    if (!(runtime.advances instanceof Set)) runtime.advances = new Set();
    const parsed = typeof args === 'string' ? (() => { try { return JSON.parse(args); } catch { return null; } })() : args;
    const bag = parsed !== null && typeof parsed === 'object' ? parsed : {};
    const id = [bag.task, bag.taskId, bag.ticket, bag.ticketId, bag.jobId, bag.agent, bag.name, bag.package]
      .find((value) => typeof value === 'string' && value.trim() !== '');
    runtime.advances.add(`${name}:${String(id ?? '').trim()}`);
  } catch {
    // 统计失败不影响主流程。
  }
}

/**
 * 1.60.0：记录一次「巡检」动作（自查/只读侦察）。
 *
 * 只计数，不参与「推进」判定：一个回合里查了 10 次、推进了 0 件，就是纯空转。
 *
 * @param {object} entry - 监督器的会话跟踪记录。
 * @param {string} name - 工具名。
 * @returns {void}
 */
function recordInspect(entry, name) {
  try {
    if (entry === null || typeof entry !== 'object') return;
    if (typeof name !== 'string' || !INSPECT_TOOLS.has(name)) return;
    const runtime = entry.runtime;
    if (runtime === null || typeof runtime !== 'object') return;
    runtime.inspects = (Number(runtime.inspects) || 0) + 1;
  } catch {
    // 统计失败不影响主流程。
  }
}

/**
 * 任务登记册的监督器。
 *
 * 每个指挥者 agent 一份跟踪记录（按 `sessionId` 去重）；`agent.js` 在 agent 创建时
 * {@link track}、销毁时 {@link untrack}。
 */
export class TaskSupervisor {
  /**
   * @param {object} options - 构造参数。
   * @param {(name: string) => object | undefined} options.getService - 服务读取器（`ctx.get`）。
   * @param {object} [options.logger] - 日志器。
   * @param {() => number} [options.now] - 时钟（测试注入）。
   * @param {(sessionId: string) => boolean} [options.isUserQuiet] - 该会话是否刚被用户主动停止
   *   （1.62.0：用户停手后监督器不再主动唤醒 / 发提醒）。
   * @param {number} [options.bootGraceMs] - **插件启动后的静默窗口**（1.79.0，默认 3 分钟）。
   *   应用重启会让所有 agent 重新创建、所有小组长暂时失联，此时立刻巡检必然把"刚重启"误判成
   *   "任务停滞"，于是用户一开机就被监督器催办/被补投通知轰炸。窗口内只写上下文、不唤醒不发通知。
   * @param {(sessionId: string) => boolean} [options.isSessionDormant] - **本次启动以来用户还没说过话**
   *   （1.82.0）。用户硬要求「重启后除非用户唤醒否则不要出现看门狗」——3 分钟窗口不够，
   *   用户可能很久才回来看会话；这个判据一直为真到用户开口。
   * @param {object} [options.planSource] - 时间线计划读取器（`createTimelineSource()`；2.1.0）。
   *   缺省按 `getService` 自建一个——测试可以直接注入假的，不碰真实服务。
   */
  constructor({
    getService,
    logger,
    now = () => Date.now(),
    isUserQuiet,
    bootGraceMs = DEFAULT_BOOT_GRACE_MS,
    isSessionDormant,
    planSource,
  } = {}) {
    this.getService = typeof getService === 'function' ? getService : () => undefined;
    this.logger = logger;
    this.now = typeof now === 'function' ? now : () => Date.now();
    this.isUserQuiet = typeof isUserQuiet === 'function' ? isUserQuiet : () => false;
    this.isSessionDormant = typeof isSessionDormant === 'function' ? isSessionDormant : () => false;
    // 2.1.0：计划事实源 = 时间线。读不到时退回 todo 快照（见 collectSources 的 resolvePlan）。
    this.planSource = planSource !== undefined && planSource !== null && typeof planSource.read === 'function'
      ? planSource
      : createTimelineSource({ getService: this.getService, logger: this.logger, now: this.now });
    /** 1.79.0：插件启动时刻与静默窗口——重启后的第一轮巡检不得主动打扰用户。 */
    this.startedAt = Number(this.now()) || 0;
    this.bootGraceMs = Number.isFinite(Number(bootGraceMs)) && Number(bootGraceMs) >= 0
      ? Number(bootGraceMs)
      : DEFAULT_BOOT_GRACE_MS;
    /** @type {Map<string, object>} sessionId → 跟踪记录。 */
    this.entries = new Map();
    this.disposed = false;
  }

  /**
   * 当前是否处于「刚启动」的静默窗口内（1.79.0）。
   *
   * @returns {boolean} true = 不唤醒、不发通知（只允许降级为上下文）。
   */
  inBootGrace() {
    if (this.bootGraceMs <= 0) return false;
    const now = Number(this.now()) || 0;
    if (now <= 0 || this.startedAt <= 0) return false;
    return (now - this.startedAt) < this.bootGraceMs;
  }

  // ------------------------------------------------------------ 生命周期 ---

  /**
   * 开始跟踪一个 agent（按 sessionId 去重）。
   *
   * @param {object} agent - 指挥者 agent（活对象）。
   * @returns {void}
   */
  track(agent) {
    try {
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return;
      const existing = this.entries.get(sessionId);
      if (existing !== undefined) {
        // 同一会话重挂（例如 preset 重新组装）：只换 agent 引用，保留运行时与去重状态。
        existing.agent = agent;
        return;
      }
      this.entries.set(sessionId, {
        agent,
        sessionId,
        cache: createSourceCache(),
        sources: undefined,
        drift: [],
        /** 上次规则产出的 `context` 动作（下一轮上下文里展示）。 */
        contextActions: [],
        /** 运行时会话状态（部分会持久化到账本 sessionRuntime）。 */
        runtime: {
          lastActivityAt: 0,
          turnRunning: false,
          lastAttentionDigestAt: 0,
          goalMonitor: null,
          /** taskId → { since, rounds }：blocked 任务的跨轮计数（orphan-attention 用）。 */
          blockerSeen: {},
          /** 1.57.0：本回合已推进的动作（派新执行者 / 建任务 / 改任务状态）；催办与自查不计入。 */
          advances: new Set(),
        },
        /** 去重：dedupeKey → 上次 wake/notify 的时间。 */
        dedupe: new Map(),
        /** 是否需要在下一次上下文里注入 Resume Brief。 */
        resumeBriefPending: true,
        /** 迁移提示是否已注入过。 */
        migrationNotified: false,
      });
    } catch (error) {
      this.logger?.debug?.('commander-mode: 监督器 track 失败：%o', error);
    }
  }

  /**
   * 回合收尾时给出「吞吐不足」提醒（1.57.0）。
   *
   * 判据：本回合推进的动作 < `minTurnAdvances`（默认 2），且活跃任务 ≥ 2 条。
   * 指挥官天生要并行推进多条任务；整回合只做一件事（甚至只催办）就该被点名。
   *
   * @param {{ agent: object, turn: number }} [input] - 输入。
   * @returns {string} 提醒文本；不需要提醒时为空串。
   */
  noteTurnStopping({ agent, turn } = {}) {
    try {
      const entry = this.entryOf(agent);
      if (entry === undefined) return '';
      const advances = entry.runtime.advances instanceof Set ? entry.runtime.advances : new Set();
      const advanced = advances.size;
      entry.runtime.advances = new Set();
      // 1.60.0：本回合的自查/巡检次数（pwsh/read/grep/ssh_exec…）。它们是回合成本，不是推进。
      const inspects = Number(entry.runtime.inspects) || 0;
      entry.runtime.inspects = 0;
      const settings = this.service('commanderSettings');
      const option = Number(settings?.options?.()?.minTurnAdvances);
      const target = Number.isFinite(option) && option >= 1 ? Math.floor(option) : 2;
      if (target <= 1) return '';
      const ledger = this.service('commanderLedger');
      if (ledger === null || ledger === undefined) return '';
      const tasks = this.readTasks(ledger, entry.sessionId);
      const active = tasks.filter((task) => task !== null && typeof task === 'object' && !isTerminalTask(task));
      if (active.length < 2) return '';
      if (advanced >= target) return '';
      const why = advanced === 0
        ? '本回合没有推进任何任务（派新执行者 / 建任务 / 改状态都算推进；催办与自查不算）'
        : `本回合只推进了 ${advanced} 件任务`;
      const inspectText = inspects >= 6
        ? `本回合光自查/巡检就用了 ${inspects} 次（pwsh/read/grep 这类），却只推进了 ${advanced} 件——这是替执行者干活。`
        : '';
      const turnText = String(turn ?? '?');
      return `【并行推进】${why}，但登记册里有 ${active.length} 条活跃任务（turn ${turnText}）。`
        + inspectText
        + `指挥官默认并行推进：下一回合至少同时推进 ${target} 条互不依赖的任务——`
        + '一条派新执行者、一条验收或结算、一条换人接管，不要整个回合只盯一条（更不要只发一句催办）。'
        + (inspects >= 6 ? '需要看状态就让对应的组长/执行者贴上原始输出，不要自己开一堆命令去查。' : '')
        + '确实卡在同一条任务上时，把它标 `blocked` 并说明原因，而不是反复催。';
    } catch (error) {
      this.logger?.debug?.('commander-mode: 吞吐提醒失败（忽略）：%o', error);
      return '';
    }
  }

  /**
   * 解除跟踪。
   *
   * @param {object} agent - agent。
   * @returns {void}
   */
  untrack(agent) {
    try {
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return;
      const entry = this.entries.get(sessionId);
      // 只有当前登记的就是这个 agent 时才删除（避免旧实例的 untrack 误删新实例）。
      if (entry !== undefined && (entry.agent === agent || entry.agent === undefined)) this.entries.delete(sessionId);
    } catch (error) {
      this.logger?.debug?.('commander-mode: 监督器 untrack 失败：%o', error);
    }
  }

  /** 停止一切（作用域销毁时调用）。 */
  dispose() {
    this.disposed = true;
    this.entries.clear();
  }

  // ---------------------------------------------------------------- 巡检 ---

  /**
   * 跑一轮巡检：对每个被跟踪的会话串行执行，单个失败不影响其它。
   *
   * @returns {Promise<void>} 巡检完成。
   */
  async tick() {
    if (this.disposed) return;
    let wakeUsed = 0;
    for (const entry of [...this.entries.values()]) {
      if (this.disposed) return;
      try {
        wakeUsed = await this.tickOne(entry, wakeUsed);
      } catch (error) {
        this.logger?.warn?.('commander-mode: 监督器巡检失败（会话 %s）：%o', entry?.sessionId, error);
      }
    }
  }

  /**
   * 巡检单个会话。
   *
   * @param {object} entry - 跟踪记录。
   * @param {number} wakeUsed - 本 tick 已用掉的 wake/notify 预算。
   * @returns {Promise<number>} 更新后的预算用量。
   */
  async tickOne(entry, wakeUsed) {
    if (entry === undefined || entry.agent === undefined) return wakeUsed;
    // 1.62.0：用户主动停止后的静默窗口内，监督器不评估、不唤醒、不发提醒。
    // 用户要它停，插件就不该替它接着动（否则表现为"我停了它又跑起来"）。
    try {
      if (this.isUserQuiet(entry.sessionId) === true) {
        this.logger?.debug?.('commander-mode: 用户刚停止（会话 %s），本轮监督跳过', entry.sessionId);
        return wakeUsed;
      }
      // 1.82.0：**重启后用户还没开口 → 整轮跳过**。
      // 用户硬要求「重启后除非用户唤醒否则不要出现看门狗」；这只影响"主动打扰"，
      // 用户一说话就恢复巡检，所以不会让该催的事永远不催。
      if (this.isSessionDormant(entry.sessionId) === true) {
        this.logger?.debug?.('commander-mode: 本次启动后用户尚未唤醒（会话 %s），本轮监督跳过', entry.sessionId);
        return wakeUsed;
      }
    } catch {
      // 判定失败按"没停"处理：宁可多发一次提醒，也不要永远沉默。
    }
    const now = Number(this.now()) || 0;
    const ledger = this.service('commanderLedger');
    if (ledger === null || ledger === undefined) return wakeUsed;

    // ① 任务登记册快照。
    const tasks = this.readTasks(ledger, entry.sessionId);

    // ② 事实源（每个来源独立降级；读不到就是 undefined + missing）。
    let sources = { tasks, missing: ['board', 'goal', 'members'] };
    try {
      sources = await collectSources({
        services: {
          agentTeams: this.service('agentTeams'),
          goals: this.service('goals'),
          subagents: this.service('subagents'),
          sessionQuery: this.service('sessionQuery'),
        },
        agent: entry.agent,
        // 2.1.0：计划事实源 = 时间线（`entry.agent.session` 是它的作用域键）。
        session: entry.agent?.session,
        planSource: this.planSource,
        sessionId: entry.sessionId,
        cache: entry.cache,
        now,
        tasks,
      });
    } catch (error) {
      this.logger?.debug?.('commander-mode: 收事实源失败（按未知处理）：%o', error);
    }
    entry.sources = sources;

    // ③ 与共享任务板对账（board 是权威，但只回写它表达得了的字段）。
    let drift = [];
    try {
      const reconciled = reconcileWithBoard({ tasks, board: sources?.board, now });
      drift = Array.isArray(reconciled?.drift) ? reconciled.drift : [];
      this.applyPatches(ledger, entry.sessionId, reconciled?.patches ?? []);
    } catch (error) {
      this.logger?.debug?.('commander-mode: 任务板对账失败（按无差异处理）：%o', error);
    }
    entry.drift = drift;

    // ④ 运行时会话状态（持久化面板 + 内存计数）。
    const persisted = this.readSessionRuntime(ledger, entry.sessionId);
    const blockerRounds = this.countBlockerRounds(entry, tasks, now);
    const runtime = {
      leadRoles: persisted.leadRoles ?? {},
      dispatchTargets: persisted.dispatchTargets ?? {},
      lastAttentionDigestAt: persisted.lastAttentionDigestAt ?? entry.runtime.lastAttentionDigestAt,
      goalMonitor: persisted.goalMonitor ?? entry.runtime.goalMonitor,
      lastActivityAt: entry.runtime.lastActivityAt,
      blockerRounds,
    };

    // ⑤ 证据回查（只对 ready / done 的任务做；读不到按"未知"处理，不触发降级）。
    const evidenceChecks = await this.computeEvidenceChecks(entry, tasks);

    // ⑥ 评估规则。
    const evaluation = evaluateSupervisorRules({
      now,
      sessionId: entry.sessionId,
      config: this.supervisorOptions(),
      agent: {
        idle: this.isIdle(entry.agent),
        turnRunning: entry.runtime.turnRunning,
        depth: this.depthOf(entry.agent),
      },
      tasks,
      sources,
      runtime,
      dedupe: { lastAt: (key) => entry.dedupe.get(key) },
      evidenceChecks,
      drift,
    });
    const actions = Array.isArray(evaluation?.actions) ? evaluation.actions : [];

    // ⑦ 执行动作（跨会话共享 wake/notify 预算）。
    const contextActions = [];
    for (const action of actions) {
      try {
        const outcome = this.execute(entry, ledger, action, now, wakeUsed);
        wakeUsed = outcome.wakeUsed;
        if (outcome.context !== undefined) contextActions.push(outcome.context);
      } catch (error) {
        this.logger?.debug?.('commander-mode: 执行监督器动作失败（%s）：%o', action?.code, error);
      }
    }
    entry.contextActions = contextActions;

    // ⑧ 更新运行时面板（goal 监视器、摘要窗口、blocker 计数）。
    entry.runtime.lastAttentionDigestAt = actions.some((action) => action.code === 'waiting-person-digest')
      ? now
      : runtime.lastAttentionDigestAt;
    try {
      const monitor = nextGoalMonitor({ monitor: runtime.goalMonitor, goal: sources?.goal, tasks, now });
      entry.runtime.goalMonitor = monitor;
      if (typeof ledger.patchSessionRuntime === 'function') {
        ledger.patchSessionRuntime(entry.sessionId, {
          goalMonitor: monitor,
          lastAttentionDigestAt: entry.runtime.lastAttentionDigestAt,
        });
      }
    } catch (error) {
      this.logger?.debug?.('commander-mode: 写会话运行时快照失败：%o', error);
    }
    return wakeUsed;
  }

  // ---------------------------------------------------------------- 工具后 ---

  /**
   * 工具调用之后对账（`tools/post-execute` 里调用）。
   *
   * 只做"让下一次判定看到最新事实"：让事实源缓存失效，并在任务/任务板被改动时立刻
   * 跑一次对账——而不是等下一个 tick（巡检间隔最长 10 分钟，等不起）。
   *
   * @param {object} input - 输入。
   * @param {object} [input.agent] - 调用工具的 agent。
   * @param {string} [input.name] - 工具名。
   * @param {unknown} [input.args] - 工具参数（保留给将来细化）。
   * @param {unknown} [input.result] - 工具结果（保留）。
   * @returns {Promise<void>} 对账完成。
   */
  async noteToolCall({ agent, name, args, result } = {}) {
    void result;
    try {
      const entry = this.entryOf(agent);
      if (entry === undefined) return;
      entry.runtime.lastActivityAt = Number(this.now()) || 0;
      // 1.57.0：累计「本回合推进了几件事」——派新执行者 / 建任务 / 改任务状态才算推进，
      // 催办与自查不算（现场：120 个纯催办回合 = 324 分钟零推进）。
      recordAdvance(entry, name, args);
      recordInspect(entry, name);
      // 1.56.0：记录「指挥官催了谁、催了几次」。
      // 现场（Boardmate 会话 454 回合）：120 个回合是纯催办、合计 324 分钟，同一个 lead 被催 17 次——
      // 催办本身不产生推进，但指挥官没有"我已经催过 N 次"这个事实，就会一遍遍重复。
      if (name === 'send_message') {
        const parsed = typeof args === 'string' ? (() => { try { return JSON.parse(args); } catch { return null; } })() : args;
        const target = parsed !== null && typeof parsed === 'object' && typeof parsed.agent === 'string' ? parsed.agent.trim() : '';
        if (target !== '') {
          const stamp = Number(this.now()) || 0;
          entry.runtime.chaseCounts = entry.runtime.chaseCounts ?? {};
          entry.runtime.chaseLastAt = entry.runtime.chaseLastAt ?? {};
          entry.runtime.chaseCounts[target] = (Number(entry.runtime.chaseCounts[target]) || 0) + 1;
          entry.runtime.chaseLastAt[target] = stamp;
        }
      }
      // 任何工具调用都可能改变事实源：让缓存整体过期，下一次收集重新读。
      for (const key of ['board', 'members', 'goal', 'tasks']) {
        try {
          entry.cache.invalidate(key);
        } catch {
          // 缓存实现不可用不影响对账。
        }
      }
      // 2.1.0：时间线工具写入后，计划快照必须**立刻**重读（否则上下文里会显示旧树）。
      if (isTimelineTool(name)) {
        try {
          this.planSource.invalidate(entry.sessionId);
        } catch {
          // 缓存失效失败只会让快照晚一个 TTL 更新，不影响正确性。
        }
      }
      if (typeof name === 'string' && (name.startsWith('commander_ticket_') || name.startsWith('team_task_'))) {
        await this.reconcileNow(entry);
      }
    } catch (error) {
      this.logger?.debug?.('commander-mode: 工具后对账失败：%o', error);
    }
  }

  /**
   * 记录一次 `todo_write` 快照（**退回路径**，2.1.0 起计划事实源是时间线）。
   *
   * 只有用户把 `tool-todo` 手动加回 preset、或时间线服务缺失时，这份快照才会被
   * `collectSources()` 读到（见 `lib/timeline-source.js` 的 `planFromTodo`）。
   * `supervisor.todoProjection: false` 时不再记录——这个开关 2.1.0 才真正被消费
   * （9.0.0 起它一直是个只声明、没人读的配置键）。
   *
   * @param {object} input - 输入。
   * @param {object} [input.agent] - 调用者。
   * @param {unknown} [input.args] - `todo_write` 的参数（`{ todos: [{content,status}] }`）。
   * @returns {void}
   */
  noteTodoWrite({ agent, args } = {}) {
    try {
      const entry = this.entryOf(agent);
      if (entry === undefined) return;
      const settings = this.service('commanderSettings');
      const options = typeof settings?.options === 'function' ? settings.options() : undefined;
      if (options?.supervisor?.todoProjection === false) return;
      const raw = args !== null && typeof args === 'object' && Array.isArray(args.todos) ? args.todos : [];
      const items = raw
        .filter((item) => item !== null && typeof item === 'object' && typeof item.content === 'string')
        .map((item) => ({
          content: item.content.trim().slice(0, 300),
          status: typeof item.status === 'string' ? item.status : 'pending',
        }))
        .filter((item) => item.content !== '');
      entry.cache.set('todo', { items, at: Number(this.now()) || 0 });
      entry.runtime.lastActivityAt = Number(this.now()) || 0;
    } catch (error) {
      this.logger?.debug?.('commander-mode: 记录 todo 快照失败：%o', error);
    }
  }

  /**
   * 读本会话当前的**计划快照**（2.1.0：时间线优先，todo 快照退回）。
   *
   * 与 {@link TaskSupervisor.buildContext} 共用同一条读取路径，供 `agent.js` 的
   * 「派活前先建树」提醒判定使用（那里读不到 agent 的 runtime 上下文）。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {object} 计划快照（从不抛错；读不到就是 `source: none`）。
   */
  readPlan(agent) {
    const sessionId = sessionIdOf(agent);
    const at = Number(this.now()) || 0;
    try {
      const session = agent?.session;
      if (session === undefined) return emptyPlan({ reason: 'no-session', sessionId: sessionId ?? '', at });
      const plan = this.planSource.read(session);
      if (plan !== null && typeof plan === 'object' && plan.available === true) return plan;
      // 时间线不可用：退回 todo 快照（若这份部署还留着 tool-todo）。
      const entry = sessionId === undefined ? undefined : this.entries.get(sessionId);
      const todo = entry?.cache !== undefined && typeof entry.cache.get === 'function'
        ? entry.cache.get('todo')
        : undefined;
      const fallback = planFromTodo(todo, { sessionId: sessionId ?? '', at });
      if (fallback.hasPlan === true) return fallback;
      return plan ?? fallback;
    } catch (error) {
      this.logger?.debug?.('commander-mode: 读计划快照失败：%o', error);
      return emptyPlan({ reason: 'read-failed', sessionId: sessionId ?? '', at });
    }
  }

  /**
   * 会话事件观察（`session/event` 里调用）。
   *
   * - `compaction/*` → 标记 Resume Brief 待注入（压缩后模型会丢任务线索）；
   * - `turn/start` / `turn/end` → 记活跃时间与"当前有没有回合在跑"。
   *
   * @param {object} input - 输入。
   * @param {object} [input.agent] - 会话所属 agent。
   * @param {object} [input.event] - 会话事件。
   * @returns {void}
   */
  noteSessionEvent({ agent, event } = {}) {
    try {
      const entry = this.entryOf(agent);
      if (entry === undefined) return;
      const type = eventTypeOf(event);
      if (type === '') return;
      const now = Number(this.now()) || 0;
      if (type === 'turn/start') {
        entry.runtime.turnRunning = true;
        entry.runtime.lastActivityAt = now;
        return;
      }
      if (type === 'turn/end') {
        entry.runtime.turnRunning = false;
        entry.runtime.lastActivityAt = now;
        return;
      }
      if (type.startsWith('compaction') && shouldRequestResumeBrief({ trigger: 'compaction' })) {
        // 压缩是**要恢复上下文**的信号：下一次上下文里补一份登记册简报。
        entry.resumeBriefPending = true;
      }
    } catch (error) {
      this.logger?.debug?.('commander-mode: 处理会话事件失败：%o', error);
    }
  }

  // ------------------------------------------------------------ 上下文渲染 ---

  /**
   * 渲染「任务登记册」运行时上下文（同步）。
   *
   * 内容顺序：待投递通知 → 上次规则产出的 context 动作 → 登记册（写保护 / 迁移提示 /
   * 任务行 / attention / Resume Brief）。任何一步读不到都降级为"这一段没有"，绝不返回
   * 会让整轮上下文失败的东西。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {string} 上下文文本；没有可报内容时 `''`。
   */
  buildContext(agent) {
    try {
      const sessionId = sessionIdOf(agent);
      const ledger = this.service('commanderLedger');
      if (sessionId === undefined || ledger === null || ledger === undefined) return '';
      const entry = this.entries.get(sessionId);
      const now = Number(this.now()) || 0;
      const tasks = this.readTasks(ledger, sessionId);

      const parts = [];

      // ① 待投递通知（notify 动作 + 子智能体结算补投都在这条队列里）。
      const notices = this.drainNotices(ledger, sessionId);
      if (notices !== '') parts.push(notices);

      // ② 上次规则产出的 context 动作。
      if (entry !== undefined && Array.isArray(entry.contextActions) && entry.contextActions.length > 0) {
        parts.push(entry.contextActions.map((action) => action.text).join('\n'));
      }

      // ③ 写保护 / 迁移提示。
      const writeProtectedWarning = ledger.writeProtected === true ? WRITE_PROTECTED_WARNING : '';
      let migrationNotice = '';
      if (entry !== undefined && entry.migrationNotified !== true) {
        try {
          const report = typeof ledger.migrationReport === 'function' ? ledger.migrationReport() : null;
          if (report !== null && report !== undefined) {
            if (typeof ledger.migrationNotified !== 'function' || ledger.migrationNotified(sessionId) !== true) {
              migrationNotice = buildMigrationNotice({ report, sessionId });
              if (migrationNotice !== '') {
                entry.migrationNotified = true;
                if (typeof ledger.markMigrationNotified === 'function') ledger.markMigrationNotified(sessionId);
              }
            } else {
              entry.migrationNotified = true;
            }
          }
        } catch {
          // 读迁移报告失败只是少一条提示。
        }
      }

      // ④ Resume Brief（压缩/重启/fork 后注入一次）。
      let resumeBrief = '';
      if (entry !== undefined && entry.resumeBriefPending === true) {
        // 1.70.0：把「当前活着的会话」传进去，让简报能确定性点名"owner 已失联"。
        // 重启后小组长的 agent 全部消失，若简报不提这一点，指挥官只能自己
        // list_agents / grep / read 去摸现场（实测恢复后前 3 轮 25-37 次工具调用）。
        resumeBrief = renderResumeBriefText({ tasks, now, liveOwnerSessions: this.readLiveSessions() });
        if (resumeBrief !== '') entry.resumeBriefPending = false;
      }

      // ⑤ 计划快照（2.1.0：时间线）。放在登记册**之前**——先看"计划与下一步"，
      //    再看"每张单的状态"，顺序符合"我要推进什么 → 它现在到哪了"。
      const planText = renderPlanContext(this.readPlan(agent), { maxChars: PLAN_CONTEXT_MAX_CHARS });
      if (planText !== '') parts.push(planText);

      // ⑥ 登记册。
      const attention = this.readAttention(ledger, sessionId, now);
      const register = renderTaskRegisterContext({
        tasks,
        attention,
        now,
        maxChars: TASK_CONTEXT_MAX_CHARS,
        migrationNotice,
        writeProtectedWarning,
        resumeBrief,
        chases: entry?.runtime?.chaseCounts ?? {},
        chaseLastAt: entry?.runtime?.chaseLastAt ?? {},
      });
      if (register !== '') parts.push(register);

      return parts.filter((part) => typeof part === 'string' && part !== '').join('\n');
    } catch (error) {
      this.logger?.warn?.('commander-mode: 渲染任务登记册上下文失败：%o', error);
      return '';
    }
  }

  /**
   * 回合收尾提醒（同步）：attention 摘要 + 「建单未派」advisory。
   *
   * @param {object} agent - 指挥者 agent。
   * @returns {string} 提醒文本；无内容时 `''`。
   */
  buildTurnNotice(agent, options = {}) {
    try {
      const sessionId = sessionIdOf(agent);
      const ledger = this.service('commanderLedger');
      if (sessionId === undefined || ledger === null || ledger === undefined) return '';
      const now = Number(this.now()) || 0;
      const tasks = this.readTasks(ledger, sessionId);
      const parts = [];
      // 1.99.21：把「额度是否已满 + 可复用名单」传给 advisory——满额时不要再教它建人。
      const advisory = buildPendingDispatchAdvisory(tasks, { now, quota: options?.quota });
      if (advisory !== '') parts.push(advisory);
      const attention = this.readAttention(ledger, sessionId, now);
      if (attention.length > 0) {
        const lines = attention.slice(0, 6).map((item) => {
          const id = typeof item.id === 'string' ? item.id : '?';
          const detail = typeof item.detail === 'string' ? item.detail : (typeof item.code === 'string' ? item.code : '');
          return `- \`${id}\`：${detail}`;
        });
        parts.push([`【attention】${attention.length} 项待处理：`, ...lines].join('\n'));
      }
      return parts.join('\n');
    } catch (error) {
      this.logger?.debug?.('commander-mode: 渲染回合收尾提醒失败：%o', error);
      return '';
    }
  }

  // ---------------------------------------------------------------- 内部 ---

  /** 读服务（`getService` 可能抛）。 */
  service(name) {
    try {
      return this.getService(name);
    } catch {
      return undefined;
    }
  }

  /** 读监督器配置（读不到用空对象 = 全部默认值）。 */
  supervisorOptions() {
    try {
      const settings = this.service('commanderSettings');
      const options = typeof settings?.options === 'function' ? settings.options() : undefined;
      const supervisor = options?.supervisor;
      return supervisor !== null && typeof supervisor === 'object' ? supervisor : {};
    } catch {
      return {};
    }
  }

  /** 取（或补建）某个 agent 的跟踪记录。 */
  entryOf(agent) {
    const sessionId = sessionIdOf(agent);
    if (sessionId === undefined) return undefined;
    let entry = this.entries.get(sessionId);
    if (entry === undefined) {
      this.track(agent);
      entry = this.entries.get(sessionId);
    }
    if (entry !== undefined && entry.agent === undefined) entry.agent = agent;
    return entry;
  }

  /** 读该会话的任务（读不到返回空数组）。 */
  readTasks(ledger, sessionId) {
    try {
      if (typeof ledger.listTasks !== 'function') return [];
      const rows = ledger.listTasks(sessionId, { includeEnded: false });
      return Array.isArray(rows) ? rows.filter((task) => task !== null && typeof task === 'object') : [];
    } catch {
      return [];
    }
  }

  /**
   * 读当前**活着的会话 id 集合**（1.70.0）。
   *
   * 用途：判定工单里记了 `owner.sessionId` 的执行者是否已随重启消失。
   * 读不到就返回空 Set —— 此时 `isOwnerLost` 不会误报（空集合会让"记了 sessionId 的任务"全判失联，
   * 所以这里宁可返回 **undefined** 表示"未知"，让简报退化成旧行为，不猜）。
   *
   * @returns {Set<string> | undefined} 活会话集合；读不到返回 undefined。
   */
  readLiveSessions() {
    try {
      const agents = typeof this.getService === 'function' ? this.getService('agents') : undefined;
      if (agents === undefined || agents === null || typeof agents.list !== 'function') return undefined;
      const rows = agents.list();
      if (!Array.isArray(rows)) return undefined;
      const ids = new Set();
      for (const agent of rows) {
        const id = String(agent?.session?.id ?? '');
        if (id !== '') ids.add(id);
      }
      return ids;
    } catch {
      return undefined;
    }
  }

  /** 读 attention（读不到返回空数组）。 */
  readAttention(ledger, sessionId, now) {
    try {
      if (typeof ledger.attention !== 'function') return [];
      const rows = ledger.attention(sessionId, now);
      return Array.isArray(rows) ? rows.filter((row) => row !== null && typeof row === 'object') : [];
    } catch {
      return [];
    }
  }

  /** 读持久化的会话运行时（读不到返回空对象）。 */
  readSessionRuntime(ledger, sessionId) {
    try {
      if (typeof ledger.getSessionRuntime !== 'function') return {};
      const runtime = ledger.getSessionRuntime(sessionId);
      return runtime !== null && typeof runtime === 'object' ? runtime : {};
    } catch {
      return {};
    }
  }

  /**
   * 统计 blocked 任务「同一个 blocker 跨了几轮」。
   *
   * `orphan-attention` 需要"跨 ≥2 轮未变"这个事实；轮数只能在执行层累计（规则层不许记状态）。
   *
   * @param {object} entry - 跟踪记录。
   * @param {object[]} tasks - 任务数组。
   * @param {number} now - 当前时间。
   * @returns {Record<string, number>} taskId → 轮数。
   */
  countBlockerRounds(entry, tasks, now) {
    void now;
    const seen = entry.runtime.blockerSeen !== null && typeof entry.runtime.blockerSeen === 'object' ? entry.runtime.blockerSeen : {};
    const next = {};
    const rounds = {};
    for (const task of tasks) {
      if (task.state !== 'blocked') continue;
      const since = Number.isFinite(task.blocker?.since) ? task.blocker.since : 0;
      const previous = seen[task.id];
      const same = previous !== undefined && previous.since === since;
      next[task.id] = { since, rounds: same ? previous.rounds + 1 : 1 };
      rounds[task.id] = next[task.id].rounds;
    }
    entry.runtime.blockerSeen = next;
    return rounds;
  }

  /**
   * 对 ready / done 任务做证据回查。
   *
   * 读不到（没有服务 / 抛错）时 `ok: null`（未知），规则层只在 `ok === false` 时动作。
   *
   * @param {object} entry - 跟踪记录。
   * @param {object[]} tasks - 任务数组。
   * @returns {Promise<Array<{ taskId: string, ok: boolean|null, reason: string }>>} 核查结果。
   */
  async computeEvidenceChecks(entry, tasks) {
    try {
      const targets = tasks.filter((task) => task.assignment?.report === 'ready' || task.state === 'done');
      if (targets.length === 0) return [];
      const sessionQuery = this.service('sessionQuery');
      const cwd = cwdOf(entry.agent);
      const checks = [];
      for (const task of targets) {
        try {
          const result = await checkEvidence({
            evidence: Array.isArray(task.evidence) ? task.evidence : [],
            cwd,
            sessionQuery,
            sessionId: entry.sessionId,
          });
          checks.push({
            taskId: task.id,
            ok: result !== null && typeof result === 'object' && typeof result.ok === 'boolean' ? result.ok : null,
            reason: result !== null && typeof result === 'object' && typeof result.reason === 'string' ? result.reason : '',
          });
        } catch {
          checks.push({ taskId: task.id, ok: null, reason: '' });
        }
      }
      return checks;
    } catch {
      return [];
    }
  }

  /**
   * 立刻对账一次（工具后调用）。
   *
   * @param {object} entry - 跟踪记录。
   * @returns {Promise<void>} 对账完成。
   */
  async reconcileNow(entry) {
    try {
      const ledger = this.service('commanderLedger');
      if (ledger === null || ledger === undefined) return;
      const now = Number(this.now()) || 0;
      const tasks = this.readTasks(ledger, entry.sessionId);
      const sources = await collectSources({
        services: {
          agentTeams: this.service('agentTeams'),
          goals: this.service('goals'),
          subagents: this.service('subagents'),
          sessionQuery: this.service('sessionQuery'),
        },
        agent: entry.agent,
        session: entry.agent?.session,
        planSource: this.planSource,
        sessionId: entry.sessionId,
        cache: entry.cache,
        now,
        tasks,
      });
      entry.sources = sources;
      const reconciled = reconcileWithBoard({ tasks, board: sources?.board, now });
      this.applyPatches(ledger, entry.sessionId, reconciled?.patches ?? []);
      entry.drift = Array.isArray(reconciled?.drift) ? reconciled.drift : [];
    } catch (error) {
      this.logger?.debug?.('commander-mode: 立即对账失败：%o', error);
    }
  }

  /**
   * 执行一条规则动作。
   *
   * @param {object} entry - 跟踪记录。
   * @param {object} ledger - 账本服务。
   * @param {object} action - 规则动作。
   * @param {number} now - 当前时间。
   * @param {number} wakeUsed - 本 tick 已用预算。
   * @returns {{ wakeUsed: number, context?: object }} 预算用量与（若降级/本就是 context）context 动作。
   */
  execute(entry, ledger, action, now, wakeUsed) {
    if (action === null || typeof action !== 'object') return { wakeUsed };
    const kind = action.kind;

    if (kind === 'wake' || kind === 'notify') {
      // 1.79.0：**应用刚重启时不要主动打扰**。
      //
      // 重启会让所有 agent 重新创建、所有小组长暂时失联——巡检第一轮必然看到"任务停滞/owner 失联"，
      // 于是用户刚开机就被催办、被补投通知轰炸。而真相只是"刚启动，还没恢复"。
      // 窗口内一律降级为 context（下一轮上下文里能看到，但不唤醒、不发待投递通知）。
      if (this.inBootGrace()) {
        this.logger?.debug?.('commander-mode: 启动静默窗口内，%s 降级为上下文（不唤醒/不通知）', action.code);
        return { wakeUsed, context: { code: action.code, text: action.text } };
      }
      // 全 tick 预算：超了降级为 context（下一轮上下文出现，不额外唤醒）。
      if (wakeUsed >= TICK_WAKE_BUDGET) {
        return { wakeUsed, context: { code: action.code, text: action.text } };
      }
      if (kind === 'wake') {
        const woke = this.steer(entry.agent, action);
        if (!woke) return { wakeUsed, context: { code: action.code, text: action.text } };
      } else {
        this.queueNotice(ledger, entry.sessionId, action, now);
      }
      entry.dedupe.set(action.dedupeKey, now);
      return { wakeUsed: wakeUsed + 1 };
    }

    if (kind === 'context') {
      return { wakeUsed, context: { code: action.code, text: action.text } };
    }

    // `record`：事实已被写进账本（对账时完成），这里只记去重时间，避免同一 tick 反复写。
    if (kind === 'record' && typeof action.dedupeKey === 'string') entry.dedupe.set(action.dedupeKey, now);
    return { wakeUsed };
  }

  /**
   * 用一条运行时通知唤醒 agent（`agent.steer` 会唤醒空闲 agent；`inject` 只写历史）。
   *
   * @param {object} agent - 目标 agent。
   * @param {object} action - 规则动作。
   * @returns {boolean} 是否投递成功。
   */
  steer(agent, action) {
    try {
      if (agent === null || typeof agent !== 'object' || typeof agent.steer !== 'function') return false;
      const summary = `监督器：${action.code}`.slice(0, WAKE_SUMMARY_MAX);
      agent.steer({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: action.text }],
        source: { kind: 'dsh-commander-mode', form: 'notice', summary },
      });
      return true;
    } catch (error) {
      this.logger?.warn?.('commander-mode: 监督器唤醒失败（会话可能已关闭）：%o', error);
      return false;
    }
  }

  /**
   * 把一条 `notify` 动作入待投递队列。
   *
   * 形状带 `kind: 'supervisor'` 与正文：`buildContext` 自己渲染它；子智能体结算通知
   * （`childId` + `name`）仍走 `renderPendingNotices` 的既有格式。
   *
   * @param {object} ledger - 账本服务。
   * @param {string} sessionId - 会话 id。
   * @param {object} action - 规则动作。
   * @param {number} now - 当前时间。
   * @returns {void}
   */
  queueNotice(ledger, sessionId, action, now) {
    try {
      if (typeof ledger.queuePendingNotice !== 'function') return;
      ledger.queuePendingNotice(sessionId, {
        // 用 dedupeKey 当 childId：账本按它去重，同一个事实不会在队列里堆多份。
        childId: `supervisor:${action.dedupeKey}`,
        name: `监督器：${action.code}`,
        stopReason: '',
        at: now,
        kind: 'supervisor',
        code: action.code,
        text: action.text,
      });
    } catch (error) {
      this.logger?.debug?.('commander-mode: 入队监督器通知失败：%o', error);
    }
  }

  /**
   * 取出并渲染本会话的待投递通知（破坏性：交付一次）。
   *
   * 两类通知：
   * - 监督器通知（`kind === 'supervisor'`）：直接用它的正文；
   * - 子智能体结算通知（`childId` + `name`）：用 `lib/pending-notices.js` 的既有渲染。
   *
   * @param {object} ledger - 账本服务。
   * @param {string} sessionId - 会话 id。
   * @returns {string} 渲染文本；无通知时 `''`。
   */
  drainNotices(ledger, sessionId) {
    try {
      if (typeof ledger.drainPendingNotices !== 'function') return '';
      const rows = ledger.drainPendingNotices(sessionId);
      if (!Array.isArray(rows) || rows.length === 0) return '';
      const supervisorLines = [];
      const others = [];
      for (const row of rows) {
        if (row === null || typeof row !== 'object') continue;
        if (row.kind === 'supervisor' && typeof row.text === 'string' && row.text !== '') supervisorLines.push(row.text);
        else others.push(row);
      }
      const parts = [];
      if (supervisorLines.length > 0) parts.push(supervisorLines.join('\n'));
      const rendered = renderPendingNotices(others);
      if (rendered !== '') parts.push(rendered);
      return parts.join('\n');
    } catch (error) {
      this.logger?.debug?.('commander-mode: 渲染待投递通知失败：%o', error);
      return '';
    }
  }

  /**
   * 把对账补丁写回账本（每个补丁独立 try/catch）。
   *
   * @param {object} ledger - 账本服务。
   * @param {string} sessionId - 会话 id。
   * @param {object[]} patches - `reconcileWithBoard().patches`。
   * @returns {void}
   */
  applyPatches(ledger, sessionId, patches) {
    const rows = Array.isArray(patches) ? patches : [];
    for (const entry of rows) {
      try {
        if (entry === null || typeof entry !== 'object') continue;
        const taskId = typeof entry.taskId === 'string' ? entry.taskId : '';
        if (taskId === '') continue;
        const patch = entry.patch !== null && typeof entry.patch === 'object' ? entry.patch : {};
        if (typeof patch.state === 'string' && typeof ledger.setState === 'function') {
          ledger.setState(taskId, sessionId, patch.state, {
            reason: typeof patch.endReason === 'string' ? patch.endReason : 'board-sync',
            summary: '按共享任务板对账回写',
          });
        }
        const ownerName = typeof patch.owner?.name === 'string'
          ? patch.owner.name
          : (typeof patch.ownerName === 'string' ? patch.ownerName : '');
        if (ownerName !== '' && typeof ledger.setOwner === 'function') {
          ledger.setOwner(taskId, sessionId, { sessionId: patch.owner?.sessionId ?? null, name: ownerName, alive: null });
        }
        if (typeof patch.boardTaskId === 'string' && typeof ledger.attachBoardSource === 'function') {
          ledger.attachBoardSource(taskId, sessionId, {
            boardTaskId: patch.boardTaskId,
            boardRevision: Number.isFinite(patch.boardRevision) ? patch.boardRevision : 0,
          });
        }
      } catch (error) {
        this.logger?.debug?.('commander-mode: 回写对账补丁失败（%o）：%o', entry?.taskId, error);
      }
    }
  }

  /** agent 是否空闲（运行时 `status === 'idle'`；读不到按"不空闲"处理，宁可不叫）。 */
  isIdle(agent) {
    try {
      return agent?.status === 'idle';
    } catch {
      return false;
    }
  }

  /** agent 的委派深度（根 = 0）。 */
  depthOf(agent) {
    try {
      const header = agent?.session?.header;
      if (header === null || header === undefined || typeof header !== 'object') return 0;
      if (Number.isFinite(header.delegationDepth) && header.delegationDepth >= 0) return header.delegationDepth;
      if (header.parentSession !== undefined && header.parentSession !== null) return 1;
      if (header.origin === 'subagent') return 1;
      return 0;
    } catch {
      return 0;
    }
  }
}

/**
 * 读 agent 的会话 id。
 *
 * @param {unknown} agent - agent。
 * @returns {string | undefined} 会话 id。
 */
function sessionIdOf(agent) {
  try {
    const id = agent?.session?.id;
    return typeof id === 'string' && id !== '' ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 读 agent 的工作目录（证据回查用）。
 *
 * 读不到返回 `undefined`：`checkEvidence` 会按"无法判定"处理，而不是判失败。
 *
 * @param {unknown} agent - agent。
 * @returns {string | undefined} 工作目录。
 */
function cwdOf(agent) {
  try {
    const header = agent?.session?.header;
    if (header !== null && typeof header === 'object') {
      if (typeof header.cwd === 'string' && header.cwd !== '') return header.cwd;
      if (typeof header.workingDirectory === 'string' && header.workingDirectory !== '') return header.workingDirectory;
    }
    if (typeof agent?.session?.cwd === 'string' && agent.session.cwd !== '') return agent.session.cwd;
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * 从会话事件里读事件类型。
 *
 * 事件可能被包了一层（`{ type: 'session/event', event: {...} }`），所以逐层往下找。
 *
 * @param {unknown} event - 会话事件。
 * @returns {string} 事件类型；读不到 `''`。
 */
function eventTypeOf(event) {
  try {
    if (event === null || typeof event !== 'object') return '';
    if (typeof event.type === 'string' && event.type !== '') return event.type;
    if (event.event !== null && typeof event.event === 'object' && typeof event.event.type === 'string') return event.event.type;
    return '';
  } catch {
    return '';
  }
}
