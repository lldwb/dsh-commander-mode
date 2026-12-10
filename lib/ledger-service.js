/**
 * `commanderLedger` 服务 —— 任务登记册的唯一写者（9.0.0）。
 *
 * ## 谁在用
 *
 * - **模式行**（`agent.js`）：每轮上下文读它（登记册摘要 / attention / 迁移提示）；
 *   `tools/pre-execute` / `post-execute` 用它做派发记账、回报、结算；
 * - **工单工具**（`lib/ticket-tools.js`）：`commander_ticket_create/update/tickets`；
 * - **监督器**（`lib/supervisor.js`）：按规则读取任务、写入 history / 会话运行时。
 *
 * ## 作用域
 *
 * 一个 profile 一个账本文件，但**每个会话只看自己的任务**（`task.sessionId`）。这样同一
 * 部署里开多个指挥者会话不会互相串账。授权（Mandate）也按会话记录。
 *
 * ## 失败策略
 *
 * - **读/写失败不弄挂模式**：载入失败用空账本 + warning；写失败保留内存、记 warning，
 *   下一次操作重试。
 * - **非法写入抛可执行错误**：工具层会把消息原样交给模型，所以消息必须说明"下一步做什么"。
 * - **写保护**（旧 schema 未迁移）：内存态继续工作，但 `persist()` 直接跳过并只记一次
 *   warning —— 绝不用空 v2 覆盖用户的 v1 数据。
 *
 * @module dsh-commander-mode/lib/ledger-service
 */

import {
  MAX_PENDING_NOTICES_TOTAL,
  emptyLedger,
  loadLedgerFile,
  saveLedgerFile,
} from './ledger.js';
import {
  TASK_LIMITS,
  activeTaskCount,
  addEvidence as addEvidencePure,
  applyAcceptanceResults,
  applyAssignment,
  applyDependencies,
  applyReport,
  applyState,
  attachBoardSource as attachBoardSourcePure,
  createTaskRecord,
  isOpenTask,
  isStalled,
  isTerminalTask,
  markConfirmed,
  needsPerson,
  normalizeAcceptance,
  pruneTasks,
  sanitizeTaskRecord,
  setNextAction,
  setOwner as setOwnerPure,
  settleAssignment,
  taskSummary,
  taskView,
  taskViews,
  tasksOfSession,
} from './task-register.js';

/** 服务名。 */
export const LEDGER_SERVICE_NAME = 'commanderLedger';

/** 默认最多保留多少条任务（超出后裁剪最老的已结束任务）。 */
export const DEFAULT_MAX_TASKS = 200;

/** attention 的默认停滞阈值（与 `supervisor.taskStaleMs` 默认值一致：12 分钟）。 */
export const DEFAULT_TASK_STALE_MS = 12 * 60 * 1000;

/** 写保护时只记一次的那条 warning。 */
export const WRITE_PROTECTED_WARNING = '账本处于写保护（旧 schema 未迁移）：本次运行不落盘；运行 commander-migrate --apply 修复';

/** 活跃任务超限时的可执行错误文案。 */
const MAX_ACTIVE_TASKS_ERROR =
  `同一会话同时可推进的任务太多（上限 ${TASK_LIMITS.MAX_ACTIVE_TASKS}）。`
  + '先把已完成的结算掉、或把已取消的清理掉，再建新任务；不要把一张大活拆成几十张并行的小单。';

/**
 * 任务登记册服务。
 */
export class CommanderLedger {
  /**
   * @param {object} options - 构造参数。
   * @param {string} options.file - 账本文件路径。
   * @param {object} [options.logger] - Cordis logger。
   * @param {() => number} [options.now] - 时钟（测试可注入）。
   * @param {number} [options.maxTasks] - 保留上限（默认 200）。
   * @param {object | null} [options.migration] - 自动迁移报告。
   * @param {boolean} [options.writeProtected] - 是否禁止落盘（旧 schema 未迁移）。
   * @param {(file: string) => object} [options.load] - 载入函数（测试注入）。
   * @param {(file: string, state: object) => void} [options.save] - 保存函数（测试注入）。
   */
  constructor({ file, logger, now = () => Date.now(), maxTasks = DEFAULT_MAX_TASKS, migration = null, writeProtected = false, load, save } = {}) {
    /** @type {string} */
    this.file = String(file ?? '');
    this.logger = logger;
    this.now = typeof now === 'function' ? now : () => Date.now();
    this.maxTasks = Number.isSafeInteger(maxTasks) && maxTasks >= 1 ? maxTasks : DEFAULT_MAX_TASKS;
    this.migration = migration === null || migration === undefined ? null : migration;
    this.writeProtected = writeProtected === true;
    this._load = typeof load === 'function' ? load : (target) => loadLedgerFile({ file: target, logger: this.logger, now: this.now() });
    this._save = typeof save === 'function' ? save : (target, state) => saveLedgerFile({ file: target, state, logger: this.logger });
    /** @type {object} */
    this.state = emptyLedger();
    /** @type {string[]} */
    this.warnings = [];
    /** @type {string | undefined} */
    this.lastPersistError = undefined;
    /** 上次载入是否成功（诊断用）。 */
    this.loaded = false;
    /** 读到的非 v2 schema 版本（1 = 8.x 工单账本，需要迁移）。 */
    this.foreignSchema = null;
    /** 写保护 warning 只记一次（避免每次 persist 刷日志）。 */
    this._writeProtectedWarned = false;
  }

  /**
   * 当前账本 schema 版本（读不到时按 v2 报）。
   *
   * @returns {number} schemaVersion。
   */
  get schemaVersion() {
    return Number(this.state?.schemaVersion) || 2;
  }

  /**
   * 载入账本（配置行启动时调用一次）。
   *
   * @returns {{ loaded: boolean, warnings: string[] }} 载入结果。
   */
  load() {
    try {
      const result = this._load(this.file);
      this.state = result?.state ?? emptyLedger();
      this.foreignSchema = result?.foreignSchema ?? null;
      this.warnings = [];
      if (typeof result?.warning === 'string' && result.warning !== '') this.warnings.push(result.warning);
      this.loaded = true;
      return { loaded: true, warnings: [...this.warnings] };
    } catch (error) {
      this.state = emptyLedger();
      this.foreignSchema = null;
      this.warnings = [`账本载入失败，已用空账本启动：${errorMessage(error)}`];
      this.loaded = false;
      this.logger?.warn?.('commander-mode: 任务登记册载入失败：%o', error);
      return { loaded: false, warnings: [...this.warnings] };
    }
  }

  /** 当前文件路径（诊断）。 */
  get filePath() {
    return this.file;
  }

  // ------------------------------------------------------------ 授权 ---

  /**
   * 某会话当前生效的计划授权（最近一条 active）。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {object | null} 授权记录或 null。
   */
  activeMandate(sessionId) {
    const id = String(sessionId ?? '');
    if (id === '') return null;
    for (let index = this.state.mandates.length - 1; index >= 0; index -= 1) {
      const mandate = this.state.mandates[index];
      if (mandate.sessionId === id && mandate.status === 'active') return { ...mandate };
    }
    return null;
  }

  /**
   * 记录一次计划确认（新授权取代旧授权）。
   *
   * @param {object} input - 参数。
   * @param {string} input.sessionId - 会话 id。
   * @param {string} input.planHash - 计划哈希。
   * @param {string} [input.planSummary] - 计划摘要（给看板/审计）。
   * @returns {object} 新授权。
   */
  recordMandate({ sessionId, planHash, planSummary = '' }) {
    const session = requireSessionId(sessionId);
    const at = this.now();
    for (const mandate of this.state.mandates) {
      if (mandate.sessionId === session && mandate.status === 'active') mandate.status = 'superseded';
    }
    const mandate = {
      id: `m-${this.state.nextMandate}`,
      sessionId: session,
      planHash: String(planHash),
      planSummary: String(planSummary).slice(0, 4000),
      confirmedAt: at,
      status: 'active',
    };
    this.state.nextMandate += 1;
    this.state.mandates.push(mandate);
    this.persist();
    return { ...mandate };
  }

  /**
   * 撤销当前授权（用户明确叫停计划时）。
   *
   * @param {string} sessionId - 会话 id。
   * @param {string} [reason] - 原因。
   * @returns {object | null} 被撤销的授权。
   */
  revokeMandate(sessionId, reason = '') {
    const session = requireSessionId(sessionId);
    const at = this.now();
    for (let index = this.state.mandates.length - 1; index >= 0; index -= 1) {
      const mandate = this.state.mandates[index];
      if (mandate.sessionId !== session || mandate.status !== 'active') continue;
      mandate.status = 'revoked';
      mandate.revokedAt = at;
      if (reason !== '') mandate.planSummary = `${mandate.planSummary}（撤销：${String(reason).slice(0, 200)}）`;
      this.persist();
      return { ...mandate };
    }
    return null;
  }

  // ------------------------------------------------------------ 任务 ---

  /**
   * 创建任务。
   *
   * 校验（失败一律抛**可执行**错误，消息里写清补法）：
   * - `title` 非空且 ≤200；
   * - `acceptance` 非空（≥1，≤40）；
   * - `scope` 非空（≥1，≤40）；
   * - `deps` 必须存在且不成环；
   * - 该会话活跃任务数 ≤ `MAX_ACTIVE_TASKS`（超限先 `pruneTasks()` 裁已结束的旧任务）。
   *
   * @param {object} input - 参数。
   * @param {string} input.sessionId - 会话 id。
   * @param {string} input.title - 一句话交付物。
   * @param {string} [input.objective] - 目标与背景。
   * @param {unknown} [input.acceptance] - 验收判据。
   * @param {unknown} [input.scope] - 写作用域。
   * @param {unknown} [input.origin] - 用户原话。
   * @param {string} [input.priority] - 优先级。
   * @param {unknown} [input.deps] - 依赖任务 id。
   * @returns {object} 任务视图（`taskView`）。
   */
  createTask({ sessionId, title, objective = '', acceptance = [], scope = [], origin, priority, deps }) {
    const session = requireSessionId(sessionId);
    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    if (cleanTitle === '') {
      throw new Error('任务标题不能为空：用一句话写清这件活要交付什么（≤200 字符）。');
    }
    if (cleanTitle.length > 200) {
      throw new Error('任务标题过长（≤200 字符）：把细节写进 objective（目标与背景）。');
    }
    const cleanAcceptance = normalizeAcceptance(acceptance, { at: this.now() });
    if (cleanAcceptance.length === 0) {
      throw new Error(
        '建任务缺验收判据（acceptance ≥1 条）：没有判据就无法判断"做完了没有"，'
          + '门禁也会拒绝结算 done。补法：传 acceptance: ["可验证的判据 1", "判据 2"]。',
      );
    }
    const cleanScope = normalizeScope(scope);
    if (cleanScope.length === 0) {
      throw new Error(
        '建任务缺写作用域（scope ≥1 条）：没有作用域就无法判断并行任务会不会改同一批文件。'
          + '补法：传 scope: ["lib/", "test/"]（工作区相对路径或说明性文本）。',
      );
    }

    // 先裁剪（把已结束的旧任务裁掉），再看活跃上限。
    this.state.tasks = pruneTasks(this.state.tasks, { maxTasks: this.maxTasks, now: this.now() });
    if (activeTaskCount(this.state.tasks, session) >= TASK_LIMITS.MAX_ACTIVE_TASKS) {
      throw new Error(MAX_ACTIVE_TASKS_ERROR);
    }

    const at = this.now();
    let record = createTaskRecord({
      id: `t-${this.state.nextTask}`,
      sessionId: session,
      title: cleanTitle,
      objective,
      acceptance: cleanAcceptance,
      scope: cleanScope,
      origin,
      priority,
      deps: [],
      at,
    });
    if (Array.isArray(deps) && deps.length > 0) {
      record = applyDependencies(record, deps, this.state.tasks);
    }
    record.updatedAt = at;
    this.state.nextTask += 1;
    this.state.tasks.push(record);
    this.persist();
    return taskView(record);
  }

  /**
   * 取任务（可按会话校验归属）。
   *
   * @param {string} taskId - 任务 id（`t-N`）。
   * @param {string} [sessionId] - 期望归属会话；不匹配时按"找不到"处理。
   * @param {object} [options] - 选项。
   * @param {boolean} [options.allowMissing] - 不存在/不属于该会话时返回 null 而不是抛错（内部观察器用）。
   * @returns {object | null} 任务记录**副本**（内部形状）或 null。
   */
  getTask(taskId, sessionId, { allowMissing = false } = {}) {
    const id = String(taskId ?? '').trim();
    const record = this.state.tasks.find((item) => item.id === id) ?? null;
    if (record === null) {
      if (allowMissing) return null;
      throw new Error(
        `找不到任务 ${id === '' ? '(空)' : id}：先用 commander_tickets 看当前会话的任务 id（t-N），`
          + '还没有就先用 commander_ticket_create 建一个。',
      );
    }
    if (sessionId !== undefined && String(record.sessionId) !== String(sessionId)) {
      if (allowMissing) return null;
      throw new Error(`任务 ${id} 不属于当前会话，不能在这里操作。先用 commander_tickets 看当前会话的任务。`);
    }
    return sanitizeTaskRecord(record) ?? { ...record };
  }

  /**
   * 某会话的任务列表（默认只含未结束；按 createdAt 升序）。
   *
   * @param {string} sessionId - 会话 id。
   * @param {object} [options] - 选项。
   * @param {boolean} [options.includeEnded] - 是否包含终态任务。
   * @returns {object[]} 任务记录副本数组。
   */
  listTasks(sessionId, { includeEnded = false } = {}) {
    return tasksOfSession(this.state.tasks, sessionId, { includeEnded })
      .map((record) => sanitizeTaskRecord(record))
      .filter((record) => record !== null);
  }

  /**
   * 更新任务（描述字段 / 依赖 / 证据 / 验收结果 / 用户确认）。
   *
   * @param {string} taskId - 任务 id。
   * @param {string} sessionId - 会话 id（校验归属）。
   * @param {object} patch - 补丁。
   * @param {string} [patch.title] - 标题。
   * @param {string} [patch.objective] - 目标与背景。
   * @param {unknown} [patch.acceptance] - 验收判据（字符串数组 → 重建，未改文本保留原状态）。
   * @param {unknown} [patch.scope] - 写作用域。
   * @param {string} [patch.nextAction] - 下一步动作。
   * @param {string} [patch.priority] - 优先级。
   * @param {unknown} [patch.deps] - 依赖。
   * @param {unknown} [patch.evidence] - 追加证据。
   * @param {unknown} [patch.acceptanceResults] - 验收结果 `[{id,state}]`。
   * @param {boolean} [patch.confirmedByUser] - 用户确认继续（legacy 任务解锁）。
   * @returns {object} 任务视图。
   */
  updateTask(taskId, sessionId, patch = {}) {
    const record = this.getTask(taskId, sessionId);
    if (isTerminalTask(record)) {
      throw new Error(`任务 ${record.id} 已结束（state=${record.state}），不能再修改。要接着做就新建一个任务。`);
    }
    const at = this.now();
    let next = record;
    if (typeof patch.title === 'string' && patch.title.trim() !== '') next.title = patch.title.trim().slice(0, 200);
    if (typeof patch.objective === 'string') next.objective = patch.objective.trim().slice(0, 4000);
    if (Array.isArray(patch.acceptance)) next.acceptance = rebuildAcceptance(next.acceptance, patch.acceptance);
    if (Array.isArray(patch.scope)) {
      const scopes = normalizeScope(patch.scope);
      if (scopes.length === 0) {
        throw new Error('写作用域不能改成空（scope ≥1 条）：没有作用域就无法判断并行任务会不会改同一批文件。');
      }
      next.writeScopes = scopes;
    }
    if (Array.isArray(patch.deps)) next = applyDependencies(next, patch.deps, this.state.tasks);
    if (patch.confirmedByUser === true) next = markConfirmed(next, at);
    if (Array.isArray(patch.acceptanceResults)) next = applyAcceptanceResults(next, patch.acceptanceResults, at);
    if (Array.isArray(patch.evidence)) next = addEvidencePure(next, patch.evidence, at);
    if (typeof patch.nextAction === 'string') next = setNextAction(next, patch.nextAction);
    if (typeof patch.priority === 'string' && ['high', 'normal', 'low'].includes(patch.priority)) next.priority = patch.priority;
    next.updatedAt = at;
    this.replaceTask(next);
    this.persist();
    return taskView(next);
  }

  /**
   * 记录一次结构化回报（六态 → 七态）。
   *
   * @param {string} taskId - 任务 id。
   * @param {string} sessionId - 会话 id。
   * @param {object} report - 回报。
   * @param {string} report.status - 六态之一。
   * @param {string} [report.summary] - 发生了什么。
   * @param {string} [report.question] - 需要人回答什么。
   * @returns {object} 任务视图。
   */
  recordReport(taskId, sessionId, report) {
    const record = this.getTask(taskId, sessionId);
    const next = applyReport(record, { ...report, at: this.now() });
    this.replaceTask(next);
    this.persist();
    return taskView(next);
  }

  /**
   * 直接设置状态（终态 / 合法迁移校验）。
   *
   * @param {string} taskId - 任务 id。
   * @param {string} sessionId - 会话 id。
   * @param {string} state - 目标状态（七态之一）。
   * @param {object} [options] - 选项。
   * @param {string} [options.reason] - 结束原因。
   * @param {string} [options.summary] - 摘要（写进历史）。
   * @returns {object} 任务视图。
   */
  setState(taskId, sessionId, state, { reason = '', summary = '' } = {}) {
    const record = this.getTask(taskId, sessionId);
    const next = applyState(record, state, { reason, summary, at: this.now() });
    this.replaceTask(next);
    this.persist();
    return taskView(next);
  }

  /**
   * 记录一次派发（`attempts++`、进入 working）。
   *
   * @param {string} taskId - 任务 id。
   * @param {string} sessionId - 会话 id。
   * @param {object} input - 派发信息。
   * @param {string} [input.channel] - 通道。
   * @param {string} [input.toolName] - 工具名。
   * @param {string} [input.ref] - 执行者引用（可后补）。
   * @returns {object} 任务视图。
   */
  recordAssignment(taskId, sessionId, { channel, toolName, ref } = {}) {
    const record = this.getTask(taskId, sessionId);
    if (isTerminalTask(record)) {
      throw new Error(`任务 ${record.id} 已结束，不能再派发。需要继续就新建一个任务（并在 objective 里说明是续做）。`);
    }
    const next = applyAssignment(record, { channel, toolName, ref, at: this.now() });
    this.replaceTask(next);
    this.persist();
    return taskView(next);
  }

  /**
   * 1.99.14：**记录 owner 会话的轨迹活动**（停滞判据的第二条证据）。
   *
   * ## 为什么需要（现场 session-226682a2 的 build-lead）
   *
   * 9.2.0 把停滞判据从"最近活动"改成"最近回报"，因为当时 owner 只零碎调工具、没有新产物。
   * 但这次相反：build-lead **真在推进**（写预检文档、跑构建、装机成功 `BUILD87_DEBUG_DONE`），
   * 只是没调交票工具 → 被判"失联 14 分钟"、被催 23 次。用户当场质疑：
   * 「这个小组长没有堵塞啊，看轨迹没问题」。
   *
   * 所以补这条证据：**owner 会话只要还在产生事件，就不算停滞**（卡死的特征是"没有事件"）。
   * 由父行在 `session/event` 里按 `owner.sessionId` 调用；只写一个时间戳，不做其它判断。
   *
   * 节流交给调用方（本方法只在时间戳确实前进时 persist）。
   *
   * @param {string} taskId - 任务 id。
   * @param {string} sessionId - 任务所属（指挥者）会话 id。
   * @param {number} at - 事件时间（ms）。
   * @returns {boolean} 是否真的写入（已终态 / 无 assignment / 时间未前进时返回 false）。
   */
  touchOwnerActivity(taskId, sessionId, at) {
    let record;
    try {
      record = this.getTask(taskId, sessionId);
    } catch {
      return false;
    }
    if (record === null || typeof record !== 'object') return false;
    if (isTerminalTask(record)) return false;
    const assignment = record.assignment !== null && typeof record.assignment === 'object' ? record.assignment : null;
    if (assignment === null) return false;
    const stamp = Number.isFinite(at) ? at : this.now();
    const previous = Number(assignment.lastOwnerEventAt ?? 0);
    if (Number.isFinite(previous) && previous > 0 && stamp <= previous) return false;
    const next = {
      ...record,
      assignment: { ...assignment, lastOwnerEventAt: stamp },
    };
    this.replaceTask(next);
    this.persist();
    return true;
  }

  /**
   * 结算最后一次派发（补写执行者引用与最后活动时间）。
   *
   * @param {string} taskId - 任务 id。
   * @param {string} sessionId - 会话 id。
   * @param {string} [ref] - 执行者引用。
   * @returns {object} 任务视图。
   */
  markAssignmentSettled(taskId, sessionId, ref) {
    const record = this.getTask(taskId, sessionId);
    const next = settleAssignment(record, this.now(), ref);
    this.replaceTask(next);
    this.persist();
    return taskView(next);
  }

  /**
   * 设置 owner（`alive` 由成员快照补；null = 未知）。
   *
   * @param {string} taskId - 任务 id。
   * @param {string} sessionId - 会话 id。
   * @param {object} owner - `{ sessionId, name, alive }`。
   * @returns {object} 任务视图。
   */
  setOwner(taskId, sessionId, owner) {
    const record = this.getTask(taskId, sessionId);
    const next = setOwnerPure(record, owner);
    next.updatedAt = this.now();
    this.replaceTask(next);
    this.persist();
    return taskView(next);
  }

  /**
   * 绑定共享任务板投影。
   *
   * @param {string} taskId - 任务 id。
   * @param {string} sessionId - 会话 id。
   * @param {object} source - `{ boardTaskId, boardRevision }`。
   * @returns {object} 任务视图。
   */
  attachBoardSource(taskId, sessionId, { boardTaskId, boardRevision = 0 } = {}) {
    const record = this.getTask(taskId, sessionId);
    const next = attachBoardSourcePure(record, { boardTaskId, boardRevision });
    next.updatedAt = this.now();
    this.replaceTask(next);
    this.persist();
    return taskView(next);
  }

  /**
   * 追加证据。
   *
   * @param {string} taskId - 任务 id。
   * @param {string} sessionId - 会话 id。
   * @param {unknown} evidence - 证据条目数组。
   * @returns {object} 任务视图。
   */
  addEvidence(taskId, sessionId, evidence) {
    const record = this.getTask(taskId, sessionId);
    const next = addEvidencePure(record, evidence, this.now());
    this.replaceTask(next);
    this.persist();
    return taskView(next);
  }

  // ------------------------------------------------------------ 查询 ---

  /**
   * 待人工项（由 `needsPerson` / `isStalled` 派生）。
   *
   * @param {string} sessionId - 会话 id。
   * @param {number} [now] - 当前时间（ms）。
   * @param {number} [staleMs] - 停滞阈值（ms，默认 12 分钟）。
   * @returns {{ id: string, code: string, detail: string, severity: string }[]} 待人工项。
   */
  attention(sessionId, now = this.now(), staleMs = DEFAULT_TASK_STALE_MS) {
    const at = Number.isFinite(now) ? now : this.now();
    const rows = this.listTasks(sessionId);
    const out = [];
    for (const task of rows) {
      if (needsPerson(task)) {
        const report = task.assignment?.report;
        const detail = attentionDetailOf(task, report);
        out.push({
          id: task.id,
          code: task.state === 'blocked' ? 'blocked' : task.state === 'failed' ? 'failed' : 'waiting-person',
          detail,
          severity: task.state === 'blocked' || task.state === 'failed' ? 'warn' : 'info',
        });
        continue;
      }
      if (isStalled(task, at, staleMs)) {
        // 1.65.0：区分「从未回报」与「回报过但停了」——两者的下一步动作不同：
        // 前者要它先报一次（可能任务根本没派出去），后者要么催、要么换人。
        const reportedAt = Number(task.assignment?.lastReportAt) || 0;
        const owner = typeof task.owner?.name === 'string' && task.owner.name !== '' ? task.owner.name : '';
        const who = owner === '' ? '' : `（owner：${owner}）`;
        out.push({
          id: task.id,
          code: 'stalled',
          detail: reportedAt > 0
            ? `${task.id}${who} 已派发、上次回报在 ${Math.round((at - reportedAt) / 60000)} 分钟前，超过 ${Math.round(staleMs / 60000)} 分钟没有新回报`
            : `${task.id}${who} 已派发但从未回报过，超过 ${Math.round(staleMs / 60000)} 分钟没有新动静`,
          severity: 'warn',
        });
      }
    }
    return out;
  }

  /**
   * 会话摘要（工具输出 / 诊断）。
   *
   * @param {string} sessionId - 会话 id。
   * @param {object} [options] - 选项。
   * @param {boolean} [options.includeEnded] - 是否包含终态任务。
   * @returns {object} 摘要。
   */
  summary(sessionId, { includeEnded = false } = {}) {
    const tasks = this.listTasks(sessionId, { includeEnded });
    const open = includeEnded ? tasks.filter(isOpenTask) : tasks;
    const counts = {};
    for (const task of tasks) counts[task.state] = (counts[task.state] ?? 0) + 1;
    const mandate = this.activeMandate(sessionId);
    return {
      session_id: String(sessionId ?? ''),
      open: open.length,
      counts,
      summary: taskSummary(tasks),
      mandate: mandate === null ? null : {
        id: mandate.id,
        confirmed_at: mandate.confirmedAt,
        plan_hash: mandate.planHash,
        plan_summary: mandate.planSummary.slice(0, 500),
      },
      tasks: taskViews(tasks),
      attention: this.attention(sessionId),
      state_file: this.file,
      loaded: this.loaded,
      warnings: [...this.warnings],
      migration: this.migrationReportFor(sessionId),
      write_protected: this.writeProtected,
    };
  }

  /**
   * 按任务 id 查它所属的指挥者会话（外部事件路由用）。
   *
   * @param {string} taskId - 任务 id。
   * @returns {string | null} 会话 id。
   */
  sessionOfTask(taskId) {
    const id = String(taskId ?? '').trim();
    if (id === '') return null;
    const record = this.state.tasks.find((item) => item.id === id);
    if (record === undefined) return null;
    const sessionId = String(record.sessionId ?? '');
    return sessionId === '' ? null : sessionId;
  }

  /**
   * `sessionOfTask` 的**兼容别名**（8.x 名字；`lib/event-inbox.js` 的旧调用点仍可能用它）。
   *
   * @param {string} taskId - 任务 id。
   * @returns {string | null} 会话 id。
   */
  sessionOfTicket(taskId) {
    return this.sessionOfTask(taskId);
  }

  /** 诊断（不抛错）。 */
  diagnostics() {
    return {
      file: this.file,
      loaded: this.loaded,
      write_protected: this.writeProtected,
      foreign_schema: this.foreignSchema,
      warnings: [...this.warnings],
      last_persist_error: this.lastPersistError,
      tasks: this.state.tasks.length,
      mandates: this.state.mandates.length,
      migration: this.migrationReport(),
    };
  }

  // ------------------------------------------------ 会话运行时（持久化） ---

  /**
   * 读某个会话的运行时记录（不存在时返回默认值，不落盘）。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {object} 运行时记录（副本）。
   */
  getSessionRuntime(sessionId) {
    const id = String(sessionId ?? '');
    const entry = this.state.sessionRuntime.find((item) => item.sessionId === id);
    if (entry === undefined) return emptySessionRuntime(id);
    return {
      ...entry,
      leadRoles: { ...entry.leadRoles },
      dispatchTargets: { ...entry.dispatchTargets },
      goalMonitor: entry.goalMonitor === null ? null : { ...(entry.goalMonitor ?? {}) },
    };
  }

  /**
   * 浅合并会话运行时（对象字段做条目合并；`goalMonitor` 直接覆盖，null 清空）。
   *
   * @param {string} sessionId - 会话 id。
   * @param {object} patch - 补丁。
   * @returns {object} 合并后的运行时记录（副本）。
   */
  patchSessionRuntime(sessionId, patch = {}) {
    const id = requireSessionId(sessionId);
    const at = this.now();
    const current = this.getSessionRuntime(id);
    const next = { ...current, sessionId: id, updatedAt: at };
    if (Object.hasOwn(patch, 'leadRoles')) {
      next.leadRoles = { ...current.leadRoles };
      if (patch.leadRoles !== null && typeof patch.leadRoles === 'object') {
        for (const [name, role] of Object.entries(patch.leadRoles)) {
          if (typeof name !== 'string' || name === '') continue;
          if (typeof role !== 'string' || role === '') continue;
          next.leadRoles[name] = role.slice(0, 200);
        }
      }
    }
    if (Object.hasOwn(patch, 'dispatchTargets')) {
      next.dispatchTargets = { ...current.dispatchTargets };
      if (patch.dispatchTargets !== null && typeof patch.dispatchTargets === 'object') {
        for (const [target, count] of Object.entries(patch.dispatchTargets)) {
          if (typeof target !== 'string' || target === '') continue;
          const value = Number(count);
          if (!Number.isFinite(value)) continue;
          next.dispatchTargets[target] = Math.max(0, Math.trunc(value));
        }
      }
    }
    if (Object.hasOwn(patch, 'turns')) next.turns = Math.max(0, Math.trunc(Number(patch.turns) || 0));
    if (Object.hasOwn(patch, 'resumeBriefAt')) next.resumeBriefAt = Math.max(0, Number(patch.resumeBriefAt) || 0);
    if (Object.hasOwn(patch, 'lastAttentionDigestAt')) {
      next.lastAttentionDigestAt = Math.max(0, Number(patch.lastAttentionDigestAt) || 0);
    }
    if (Object.hasOwn(patch, 'goalMonitor')) {
      next.goalMonitor = patch.goalMonitor === null || patch.goalMonitor === undefined ? null : { ...patch.goalMonitor };
    }
    this.writeSessionRuntime(next);
    this.persist();
    return { ...next, leadRoles: { ...next.leadRoles }, dispatchTargets: { ...next.dispatchTargets } };
  }

  /**
   * 记录一次派发**目标**计数（`dispatchTargets[target]++`；`leadRoles` 不变）。
   *
   * @param {string} sessionId - 会话 id。
   * @param {string} kind - 派发类别（team / one-shot / specialist…，仅用于日志语义）。
   * @param {string} tool - 工具名（仅用于日志语义）。
   * @param {string} target - 目标名（空目标跳过）。
   * @returns {void}
   */
  noteDelegation(sessionId, kind, tool, target) {
    void kind;
    void tool;
    const name = typeof target === 'string' ? target.trim() : '';
    if (name === '') return;
    const session = String(sessionId ?? '');
    if (session === '') return;
    const current = this.getSessionRuntime(session);
    const dispatchTargets = { ...current.dispatchTargets };
    dispatchTargets[name] = Math.max(0, Math.trunc(Number(dispatchTargets[name]) || 0)) + 1;
    this.writeSessionRuntime({ ...current, sessionId: session, dispatchTargets, updatedAt: this.now() });
    this.persist();
  }

  /**
   * 记录小组长的功能定位（已有不覆盖）。
   *
   * @param {string} sessionId - 会话 id。
   * @param {string} name - 小组长名。
   * @param {string} role - 定位（一句话）。
   * @returns {void}
   */
  noteLeadRole(sessionId, name, role) {
    const leadName = typeof name === 'string' ? name.trim() : '';
    const leadRole = typeof role === 'string' ? role.trim() : '';
    const session = String(sessionId ?? '');
    if (session === '' || leadName === '' || leadRole === '') return;
    const current = this.getSessionRuntime(session);
    if (typeof current.leadRoles[leadName] === 'string' && current.leadRoles[leadName] !== '') return;
    const leadRoles = { ...current.leadRoles, [leadName]: leadRole.slice(0, 200) };
    this.writeSessionRuntime({ ...current, sessionId: session, leadRoles, updatedAt: this.now() });
    this.persist();
  }

  /**
   * 读小组长定位表（副本）。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {object} `{ name: role }`。
   */
  leadRoles(sessionId) {
    return { ...this.getSessionRuntime(sessionId).leadRoles };
  }

  // ------------------------------------------------------------ 迁移状态 ---

  /**
   * 自动迁移报告（未迁移过为 null）。
   *
   * @returns {object | null} 报告。
   */
  migrationReport() {
    return this.migration === null ? null : { ...this.migration };
  }

  /**
   * 某会话的迁移计数（该会话在 `migration.sessions` 里的条目）。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {{ tasks: number, planItems: number } | null} 计数；本会话没有迁移记录时 null。
   */
  migrationReportFor(sessionId) {
    const session = String(sessionId ?? '');
    if (session === '' || this.migration === null) return null;
    const rows = Array.isArray(this.migration.sessions) ? this.migration.sessions : [];
    const entry = rows.find((item) => item?.sessionId === session);
    if (entry === undefined) return null;
    return { tasks: Number(entry.tickets) || 0, planItems: Number(entry.planItems) || 0 };
  }

  /**
   * 标记"已向该会话提示过迁移"（幂等）。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {void}
   */
  markMigrationNotified(sessionId) {
    const session = String(sessionId ?? '');
    if (session === '') return;
    if (!Array.isArray(this.state.notifiedSessions)) this.state.notifiedSessions = [];
    if (this.state.notifiedSessions.includes(session)) return;
    this.state.notifiedSessions.push(session);
    this.persist();
  }

  /**
   * 该会话是否已提示过迁移。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {boolean} 是否已提示。
   */
  migrationNotified(sessionId) {
    const session = String(sessionId ?? '');
    if (session === '') return false;
    return Array.isArray(this.state.notifiedSessions) && this.state.notifiedSessions.includes(session);
  }

  // -------------------------------------------- 待投递结算通知（不变） ---

  /**
   * 往某个会话的**待投递结算通知**队列里加一条。
   *
   * 运行时在父级回合不跑时会静默丢弃子智能体完成通知；这条队列把它们存下来，由父级下次
   * 渲染上下文时 {@link drainPendingNotices} 带走。
   *
   * @param {string} sessionId - 父会话 id。
   * @param {{ childId: string, name?: string, stopReason?: string, at?: number }} notice - 通知。
   * @returns {boolean} 是否入队成功。
   */
  queuePendingNotice(sessionId, notice) {
    try {
      const id = String(sessionId ?? '');
      const childId = typeof notice?.childId === 'string' ? notice.childId.trim() : '';
      if (id === '' || childId === '') return false;
      if (!Array.isArray(this.state.pendingNotices)) this.state.pendingNotices = [];
      const rows = this.state.pendingNotices;
      // 同一子会话只留一条。
      const kept = rows.filter((item) => !(item?.sessionId === id && item?.childId === childId));
      kept.push({
        sessionId: id,
        childId,
        name: typeof notice?.name === 'string' ? notice.name.slice(0, 120) : '',
        stopReason: typeof notice?.stopReason === 'string' ? notice.stopReason.slice(0, 40) : '',
        at: Number.isFinite(notice?.at) ? notice.at : this.now(),
      });
      this.state.pendingNotices = kept.slice(-MAX_PENDING_NOTICES_TOTAL);
      this.persist();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 只看某个会话的待投递结算通知，**不取出**（看门狗判断"要不要叫醒它"用）。
   *
   * @param {string} sessionId - 父会话 id。
   * @returns {object[]} 通知（按时间升序）；没有时返回空数组。
   */
  peekPendingNotices(sessionId) {
    try {
      const id = String(sessionId ?? '');
      if (id === '') return [];
      if (!Array.isArray(this.state.pendingNotices)) return [];
      return this.state.pendingNotices
        .filter((item) => item?.sessionId === id)
        .sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    } catch {
      return [];
    }
  }

  /**
   * 取出并清空某个会话的待投递结算通知。
   *
   * @param {string} sessionId - 父会话 id。
   * @returns {object[]} 通知（按时间升序）；没有时返回空数组。
   */
  drainPendingNotices(sessionId) {
    try {
      const id = String(sessionId ?? '');
      if (id === '') return [];
      if (!Array.isArray(this.state.pendingNotices)) return [];
      const rows = this.state.pendingNotices;
      const mine = rows.filter((item) => item?.sessionId === id);
      if (mine.length === 0) return [];
      this.state.pendingNotices = rows.filter((item) => item?.sessionId !== id);
      this.persist();
      return mine.sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    } catch {
      return [];
    }
  }

  // ------------------------------------------------------------ 内部 ---

  /**
   * 用新记录替换旧记录（不存在则追加）。
   *
   * @param {object} next - 新记录。
   * @returns {void}
   */
  replaceTask(next) {
    const index = this.state.tasks.findIndex((task) => task.id === next.id);
    if (index >= 0) this.state.tasks[index] = next;
    else this.state.tasks.push(next);
  }

  /**
   * 写一条会话运行时记录（按 sessionId 覆盖，最多保留 MAX_SESSION_RUNTIME 条）。
   *
   * @param {object} entry - 运行时记录。
   * @returns {void}
   */
  writeSessionRuntime(entry) {
    if (!Array.isArray(this.state.sessionRuntime)) this.state.sessionRuntime = [];
    const rows = this.state.sessionRuntime;
    const index = rows.findIndex((item) => item.sessionId === entry.sessionId);
    if (index >= 0) rows[index] = entry;
    else rows.push(entry);
    if (rows.length > 20) {
      rows.sort((a, b) => (Number(a.updatedAt) || 0) - (Number(b.updatedAt) || 0));
      rows.splice(0, rows.length - 20);
    }
  }

  /**
   * 保存；失败降级为 warning（内存仍是最新）。写保护时直接跳过（只记一次）。
   *
   * @returns {void}
   */
  persist() {
    if (this.writeProtected) {
      if (!this._writeProtectedWarned) {
        this._writeProtectedWarned = true;
        this.logger?.warn?.('commander-mode: %s', WRITE_PROTECTED_WARNING);
      }
      return;
    }
    try {
      this._save(this.file, this.state);
      this.lastPersistError = undefined;
    } catch (error) {
      this.lastPersistError = errorMessage(error);
      this.logger?.warn?.('commander-mode: 任务登记册保存失败，本回合在内存中继续：%s', this.lastPersistError);
    }
  }
}

/** 校验会话 id。 */
function requireSessionId(sessionId) {
  const value = String(sessionId ?? '').trim();
  if (value === '') {
    throw new Error('无法定位当前会话：任务必须属于一个指挥者会话（agent.session.id 为空）。');
  }
  return value;
}

/** 统一错误文案。 */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 归一化写作用域（去空、去重、有界）。
 *
 * @param {unknown} scope - 任意输入。
 * @returns {string[]} 写作用域数组。
 */
function normalizeScope(scope) {
  const out = [];
  for (const raw of Array.isArray(scope) ? scope : []) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value === '' || out.includes(value)) continue;
    out.push(value.slice(0, 500));
    if (out.length >= TASK_LIMITS.MAX_ACCEPTANCE) break;
  }
  return out;
}

/**
 * 重建验收判据：未改文本的保留原状态与 id，新文本追加（state=pending）。
 *
 * @param {object[]} current - 当前判据。
 * @param {unknown} input - 新判据（字符串数组，或 `{text,state}`）。
 * @returns {object[]} 新判据数组。
 */
function rebuildAcceptance(current, input) {
  const existing = Array.isArray(current) ? current : [];
  const out = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const text = typeof raw === 'string' ? raw.trim() : (typeof raw?.text === 'string' ? raw.text.trim() : '');
    if (text === '') continue;
    const previous = existing.find((item) => item.text === text);
    out.push({
      id: `ac-${out.length + 1}`,
      text: text.slice(0, 500),
      state: previous === undefined ? 'pending' : previous.state,
      evidenceRefs: previous === undefined ? [] : [...(previous.evidenceRefs ?? [])],
    });
    if (out.length >= TASK_LIMITS.MAX_ACCEPTANCE) break;
  }
  return out;
}

/**
 * 空会话运行时。
 *
 * @param {string} sessionId - 会话 id。
 * @returns {object} 默认运行时记录。
 */
function emptySessionRuntime(sessionId) {
  return {
    sessionId,
    leadRoles: {},
    dispatchTargets: {},
    turns: 0,
    resumeBriefAt: 0,
    lastAttentionDigestAt: 0,
    goalMonitor: null,
    updatedAt: 0,
  };
}

/**
 * 一条 attention 的可执行说明。
 *
 * @param {object} task - 任务记录。
 * @param {string | null} report - 最后一次回报状态。
 * @returns {string} 说明文本。
 */
function attentionDetailOf(task, report) {
  const question = typeof task.assignment?.question === 'string' ? task.assignment.question.trim() : '';
  const summary = typeof task.assignment?.reportSummary === 'string' ? task.assignment.reportSummary.trim() : '';
  const tail = question !== '' ? `：${truncate(question, 80)}` : (summary !== '' ? `：${truncate(summary, 80)}` : '');
  if (task.requires_human_confirm === true) return `${task.id}（旧任务）待你确认是否继续${tail}`;
  if (task.state === 'blocked') return `${task.id} 报回受阻${tail}`;
  if (task.state === 'failed') return `${task.id} 报回失败${tail}`;
  if (report === 'ready') return `${task.id} 可验收${tail}`;
  return `${task.id} 等你决定${tail}`;
}

/**
 * 截断文本并加省略号。
 *
 * @param {string} text - 原文。
 * @param {number} max - 最大长度。
 * @returns {string} 截断结果。
 */
function truncate(text, max) {
  const value = typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '';
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}
