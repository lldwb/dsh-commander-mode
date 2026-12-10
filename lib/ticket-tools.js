/**
 * 任务登记册工具：`commander_ticket_create` / `commander_ticket_update` / `commander_tickets`
 * （指挥者专属）与 `commander_ticket_report`（1.97.0：执行者的窄回报通道）。
 *
 * ## 为什么做成工具而不是"模型自己记"
 *
 * 记忆是概率性的；登记册是确定性的。任务要跨回合、跨压缩、跨重启存在，必须落到账本服务。
 * 这些工具就是模型与登记册之间的**唯一合法入口**（账本服务不暴露给子代理）：
 * 三个指挥者工具负责建单 / 结算 / 查册，`commander_ticket_report` 是执行者**唯一**的窄写作
 * 入口——只能写非终态回报（五种，不含 `dropped`），不能建单、结算、验收或改描述（见该工具定义）。
 *
 * ## 工具名保持不变
 *
 * 8.x 就叫 `commander_ticket_*`，提示词与用户习惯都绑着这个名字。9.0.0 换了内部模型
 * （工单 → 任务），但**工具名不变**，避免用户与既有 profile patch 里的引用失效。
 *
 * ## 与协议的关系
 *
 * - 建任务：计划确认后、派发前（验收判据与写作用域是**必填** —— 没有它们就无法判定
 *   "做完了没有"与"会不会和别的任务改同一批文件"）；
 * - 更新任务：执行者回报后（或指挥者只读验收后）；
 * - 列任务：需要主动查状态时用；每轮的登记册摘要由 `systemPrompt.context` 渲染。
 *
 * @module dsh-commander-mode/lib/ticket-tools
 */

import { artifactRequirementError } from './artifact-requirement.js';
import { sessionIdOf } from './dispatch-gate.js';
import { isDelegatedAgent } from './guard.js';
import { GENERIC_OWNER_NAMES } from './owner-names.js';
import { PLAN_CONFIRM_LABEL, PLAN_QUESTION_ID } from './tickets.js';
import {
  REPORT_STATES,
  isOpenTask,
  isTerminalTask,
  missingAcceptance,
  taskViews,
} from './task-register.js';

/** 工具返回值的 schema（账本对象是开放的，只要求是对象）。 */
const OUTPUT_SCHEMA = Object.freeze({ type: 'object', additionalProperties: true });

/** 统一的渲染：JSON 文本。 */
const renderJson = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }];

/** 六态回报集合。 */
const REPORT_STATUSES = new Set(Object.keys(REPORT_STATES));

/**
 * 执行者窄回报允许的状态：六态去掉 `dropped`。
 *
 * `dropped` 在登记册里映射为 `cancelled`（终态）——放给执行者等于允许它**自取消**，
 * 与「终态只能由指挥官写」的边界冲突（1.97.0 独立审查意见）。执行者仍可在最终答复里写
 * `STATUS: dropped`，由指挥官核对后用 `commander_ticket_update` 决定是否取消。
 *
 * @type {readonly string[]}
 */
const REPORT_ONLY_STATUSES = Object.freeze([...REPORT_STATUSES].filter((status) => status !== 'dropped'));

/** `commander_ticket_update` 可接受的状态（六态 + 两个终态）。 */
const UPDATE_STATUSES = Object.freeze([...REPORT_STATUSES, 'done', 'cancelled']);

/** 优先级枚举。 */
const PRIORITIES = Object.freeze(['high', 'normal', 'low']);

/**
 * 取账本服务；缺失时给出可执行错误（而不是静默成功）。
 *
 * @param {() => object | undefined} getLedger - 读取服务。
 * @returns {object} 账本服务。
 */
function requireLedger(getLedger) {
  const ledger = typeof getLedger === 'function' ? getLedger() : undefined;
  if (ledger === undefined || ledger === null) {
    throw new Error(
      '任务登记册不可用（这个部署里没有 commanderLedger，或配置关闭了它）。'
        + '不要假装建过任务：请在正文里说明计划与步骤，靠任务板同步，或让用户检查插件是否加载成功。',
    );
  }
  return ledger;
}

/**
 * 校验调用者是指挥者本人。
 *
 * @param {object} exec - 工具执行上下文。
 * @returns {string} 会话 id。
 */
function requireCommander(exec) {
  if (isDelegatedAgent(exec?.agent)) {
    throw new Error(
      '只有指挥者本人能使用任务工具（建单 / 结算 / 验收 / 改描述）；'
        + '执行者请用 `commander_ticket_report` 回报**非终态五种**进度（done / cancelled / dropped 由指挥者结算），'
        + '没有该工具（例如 CC 变体）就回消息写 `STATUS: <六态>` 三行。',
    );
  }
  const sessionId = sessionIdOf(exec?.agent);
  if (sessionId === undefined) {
    throw new Error('无法定位当前会话（agent.session.id 为空），任务工具需要一个指挥者会话。');
  }
  return sessionId;
}

/**
 * 取可选的「任务板投影器」；没有注入或配置关掉投影时返回 undefined。
 *
 * @param {(() => object | undefined) | undefined} getTeamBridge - 取投影器。
 * @param {(() => object) | undefined} [getOptions] - 取当前配置。
 * @returns {object | undefined} 投影器。
 */
function bridgeOf(getTeamBridge, getOptions) {
  try {
    if (typeof getOptions === 'function') {
      const options = getOptions();
      if (options !== null && typeof options === 'object' && options.teamTaskProjection === false) return undefined;
    }
    return typeof getTeamBridge === 'function' ? getTeamBridge() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 读「是否要求计划授权」开关（默认 false；配置服务缺失时按默认）。
 *
 * @param {(() => object) | undefined} getOptions - 取配置。
 * @returns {boolean} 是否要求授权。
 */
function requireMandateOf(getOptions) {
  try {
    const options = typeof getOptions === 'function' ? getOptions() : undefined;
    return options?.requireMandate === true;
  } catch {
    return false;
  }
}

/**
 * 找同 objective 的**其它**非终态任务（重复建单提示）。
 *
 * @param {object} ledger - 账本服务。
 * @param {string} sessionId - 会话 id。
 * @param {{ objective: string, title: string, excludeId: string }} input - 新任务文本与自己的 id。
 * @returns {string[]} 重复任务 id（最多 3 个）。
 */
function duplicateTaskIds(ledger, sessionId, { objective, title, excludeId }) {
  try {
    const key = normalizeText(objective) || normalizeText(title);
    if (key === '') return [];
    return ledger.listTasks(sessionId)
      .filter((task) => isOpenTask(task) && task.id !== excludeId)
      .filter((task) => {
        const other = normalizeText(task.objective) || normalizeText(task.title);
        return other !== '' && other === key;
      })
      .map((task) => task.id)
      .slice(0, 3);
  } catch {
    return [];
  }
}

/**
 * 归一化比较文本（trim + 折叠空白 + 小写）。
 *
 * @param {unknown} value - 任意值。
 * @returns {string} 归一化文本。
 */
function normalizeText(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').toLowerCase() : '';
}

/**
 * 把「写保护」状态合并进工具返回（false 时不出现该字段，避免噪音）。
 *
 * @param {object} result - 结果。
 * @param {object} ledger - 账本服务。
 * @returns {object} 结果。
 */
function withWriteProtection(result, ledger) {
  return ledger.writeProtected === true ? { ...result, write_protected: true } : result;
}

/**
 * 把任务投影到共享任务板（尽力而为，失败不影响工具结果）。
 *
 * 返回值**统一是任务视图**（`taskView`）：投影成功时用 `attachBoardSource` 的返回值，
 * 否则退回原记录的视图 —— 调用方不必区分"有没有投影"。
 *
 * @param {object} deps - 依赖。
 * @param {object} deps.getTeamBridge - 取投影器。
 * @param {object} deps.getOptions - 取配置。
 * @param {object} ledger - 账本服务。
 * @param {object} exec - 工具执行上下文。
 * @param {object} record - 任务记录（内部形状）。
 * @returns {Promise<object>} 任务视图。
 */
/**
 * 后台同步任务板投影（**不阻塞工具返回**）。
 *
 * 1.74.0：这里原本是 `await`，实测把工具体调用拖到分钟级——
 * 2026-12-02 会话 6b630cba 的 turn 584 step 19：`commander_ticket_update` 与
 * `commander_ticket_create` 同时发出后 **10 分钟都没返回**，回合一直开不了口，
 * 用户看到的就是"又堵了"。
 *
 * 根因：插件的工单工具在返回前要等官方共享任务板（`syncProjection` → `ensureTask` /
 * `applyStatus` / `applyContent`）。而官方 team 服务在大会话上**每次操作几十秒到几分钟**
 * （实测 `team_task_update` p50 408 秒、max 698 秒）。
 *
 * 取舍：登记册是**权威**（本地账本，毫秒级）；任务板只是**投影**，晚几秒不影响正确性。
 * 所以改成后台异步 + 失败降级（与 `agent.js` 里那处 `void ...syncProjection` 一致）。
 *
 * @param {object} deps - 依赖。
 * @param {object} ledger - 账本。
 * @param {object} exec - 工具执行上下文。
 * @param {object} record - 任务记录。
 * @returns {object} 任务视图（同步返回，不等投影）。
 */
function projectTask({ getTeamBridge, getOptions }, ledger, exec, record) {
  const bridge = bridgeOf(getTeamBridge, getOptions);
  if (bridge === undefined) return taskViews([record])[0];
  try {
    void bridge.syncProjection(exec.agent, record).then((projected) => {
      try {
        if (projected === undefined || typeof projected.taskId !== 'string') return;
        if (record.sources?.boardTaskId === projected.taskId) return;
        ledger.attachBoardSource(record.id, record.sessionId, { boardTaskId: projected.taskId, boardRevision: 0 });
      } catch {
        // 映射写失败不影响投影本身；下次同步会重试。
      }
    }).catch(() => {
      // 投影失败只影响任务板显示，登记册是权威；不打扰工具调用。
    });
  } catch {
    // 同上：后台同步绝不影响工具返回。
  }
  return taskViews([record])[0];
}

/**
 * 回报工具返回的**精简任务视图**。
 *
 * 不返回整本账本，也不返回完整 taskView：执行者只需要确认「这次回报落在哪张任务、状态与
 * 最近回报时间是什么」，外加登记册给它的一句话下一步。字段名沿用设计文档
 * `docs/ticket-report-channel.md` §2.3 的窄视图（`assignment.lastReportAt` / `nextAction`），
 * 与 taskView 的 snake_case 不同，是刻意收窄的。
 *
 * @param {object} record - 任务记录（内部形状）。
 * @returns {object} 精简视图。
 */
function reportTaskView(record) {
  const view = taskViews([record])[0];
  return {
    id: view.id,
    state: view.state,
    title: view.title,
    owner: view.owner,
    assignment: {
      report: view.assignment.report,
      lastReportAt: view.assignment.last_report_at,
    },
    nextAction: view.next_action,
  };
}

/**
 * 本会话 attention 里**该任务**的条目。
 *
 * attention 是辅助信息：读失败不影响已经落账的回报（登记册才是权威），所以这里 fail-open。
 *
 * @param {object} ledger - 账本服务。
 * @param {string} sessionId - 根会话 id。
 * @param {string} taskId - 任务 id。
 * @returns {object[]} attention 条目（只含本任务）。
 */
function taskAttention(ledger, sessionId, taskId) {
  try {
    const rows = ledger.attention(sessionId);
    if (!Array.isArray(rows)) return [];
    return rows.filter((row) => row !== null && typeof row === 'object' && row.id === taskId);
  } catch {
    return [];
  }
}

/**
 * 解析调用者所属的**指挥者根会话**（写操作 fail-closed）。
 *
 * 根会话由 `agent.js` 注入的 `getRootSessionId` 向上走 parentSession 链得到；插件不在这里
 * 猜。任务 id 是全局序号，用子会话 id 查不到、用别的根会话 id 查会**跨会话写**——所以
 * 读不到就拒绝写账，而不是兜底放行。
 *
 * @param {((agent: object) => string | undefined) | undefined} getRootSessionId - 注入的解析器。
 * @param {object} agent - 调用者 agent。
 * @returns {string} 根会话 id。
 * @throws {Error} 解析器缺失 / 抛错 / 返回空时抛出可执行错误。
 */
function resolveRootSessionId(getRootSessionId, agent) {
  const failure = () => new Error(
    '无法定位所属指挥者会话（rootSessionId 读不到），本次回报未记录。'
      + '这是写操作：不确定任务归属就不写账。'
      + '补救：在最终答复里写 `STATUS: <六态>` 三行，让指挥者用 commander_ticket_update 记录。',
  );
  if (typeof getRootSessionId !== 'function') throw failure();
  let root;
  try {
    root = getRootSessionId(agent);
  } catch (error) {
    const wrapped = failure();
    wrapped.cause = error;
    throw wrapped;
  }
  if (typeof root !== 'string' || root.trim() === '') throw failure();
  return root.trim();
}

/**
 * `commander_ticket_create` 的定义。
 *
 * @param {object} deps - 依赖。
 * @param {() => object | undefined} deps.getLedger - 取账本服务。
 * @param {() => object} [deps.getOptions] - 取当前配置。
 * @param {() => object | undefined} [deps.getTeamBridge] - 取共享任务板投影器。
 * @returns {object} 工具定义。
 */
export function ticketCreateTool({ getLedger, getOptions, getTeamBridge }) {
  return {
    name: 'commander_ticket_create',
    description:
      '建一个任务（登记册条目）：本模式下**每一件被派出去的活**都必须挂在一个任务上。'
      + '用法：计划被用户确认之后、派发之前调用；一个任务可以对应多次派发（实现/返工/审查）。'
      + `前置条件：用户已确认计划（\`ask_user_question\` 的问题 id=\`${PLAN_QUESTION_ID}\`，选项「${PLAN_CONFIRM_LABEL}」）。`
      + '必填：title（一句话交付物，≤200）、acceptance（验收判据，≥1 条，能验证"做完了没有"）、'
      + 'scope（写作用域，≥1 条：允许执行者改哪些文件/目录）。缺 acceptance 或 scope 会**直接报错**——'
      + '因为缺了它们，完成门禁与并行冲突判断都没有依据。'
      + '**大任务（多写作用域 / 多验收判据）建单前把任务书五段写进 objective**（目标 / 分工计划 / 最小可交付产物 / 可取证验收 / scope+artifact）——'
      + '派发门禁会核「分工计划」与远程判据（写漏会被打回），其余按提示补。'
      + '建议：objective（目标与背景 ≤4000；大任务需五段全写）、deps（依赖的任务 id 数组，如 ["t-3"]）、priority（high/normal/low）。'
      + '返回 task（任务视图，含 id=t-N、state、acceptance、assignment 等）；'
      + '把 t-N 带在派发的 prompt 里（Team 通道写 `[ticket:t-N]`，可并列 `[task:task-N]`）。'
      + '返回里 duplicate_of 非空表示"同目标已有未结束任务"，先考虑改派那个而不是新建。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', description: '一句话说清这件活要交付什么（≤200 字符）。' },
        objective: { type: 'string', description: '目标与背景（≤4000 字符）：为什么做、边界在哪，并写全五段任务书（目标 / 分工计划 / 最小可交付产物 / 可取证验收 / scope+artifact）。' },
        // 兼容旧提示词：旧版参数名是 intent。description 里统一叫 objective。
        intent: { type: 'string', description: '（旧参数名，等同 objective；建议改用 objective。）' },
        acceptance: {
          type: 'array',
          items: { type: 'string' },
          description: '验收判据（必填，≥1 条）：怎样算完成，要能被验证。',
        },
        scope: {
          type: 'array',
          items: { type: 'string' },
          description: '写作用域（必填，≥1 条）：允许执行者改哪些文件/目录（只是提示，不是锁）。',
        },
        deps: {
          type: 'array',
          items: { type: 'string' },
          description: '依赖的任务 id（可选）：这些任务 done 之前不要派发本任务。',
        },
        priority: {
          type: 'string',
          enum: [...PRIORITIES],
          description: '优先级（可选，默认 normal）。',
        },
        supersedes: {
          type: 'string',
          description: '要接管（换人）的旧任务 id（可选）：新任务创建后会把旧任务标为 cancelled。'
            + '同一工作区域已有任务在跑时，用它显式换人，而不是直接再派一个人上去互相覆盖。',
        },
        artifact: {
          type: 'string',
          description: '产物落盘路径（1.76.0）：**知识类任务（评估/核查/判定/对比/结论…）必填**，'
            + '例如 `docs/<主题>/结论.md`。它保证会话消失后结论仍在磁盘上；'
            + '也可以在 objective/acceptance 里写出具体文件路径代替本参数。',
        },
      },
      required: ['title', 'acceptance', 'scope'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderJson },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const sessionId = requireCommander(exec);
      const ledger = requireLedger(getLedger);
      const acceptance = Array.isArray(args?.acceptance) ? args.acceptance : [];
      if (acceptance.length === 0) {
        throw new Error(
          '建任务缺验收判据（acceptance 必填，≥1 条）：没有判据就无法判断"做完了没有"，'
            + '完成门禁也会拒绝结算 done。补法：acceptance: ["可验证的判据 1", "判据 2"]。',
        );
      }
      const scope = Array.isArray(args?.scope) ? args.scope : [];
      if (scope.length === 0) {
        throw new Error(
          '建任务缺写作用域（scope 必填，≥1 条）：没有作用域就无法判断并行任务会不会改同一批文件。'
            + '补法：scope: ["lib/", "test/"]（工作区相对路径或说明性文本）。',
        );
      }
      const objective = typeof args?.objective === 'string'
        ? args.objective
        : (typeof args?.intent === 'string' ? args.intent : '');
      // 1.76.0：**知识类任务建单时就要求声明产物落盘路径**（用户要求更前置）。
      // 1.75.0 的门禁在结算时才拦，那时活已经干完；这里提前到建单：
      // 标题/目标命中「评估/核查/判定/对比/结论…」这类词，就必须给出 `artifact`
      // （或在 objective/acceptance 里写出具体文件路径）。
      const artifactError = artifactRequirementError({
        title: args?.title,
        objective,
        acceptance,
        artifact: args?.artifact,
      });
      if (artifactError !== '') throw new Error(artifactError);
      let task = ledger.createTask({
        sessionId,
        title: args?.title,
        objective,
        acceptance,
        scope,
        origin: {
          userQuote: typeof args?.origin === 'string' ? args.origin : '',
          at: Date.now(),
          sessionId,
        },
        priority: PRIORITIES.includes(args?.priority) ? args.priority : 'normal',
        deps: Array.isArray(args?.deps) ? args.deps : [],
      });
      // 9.1.0：显式接管（换人）。旧任务标 cancelled（reason=superseded），避免两个 owner 同时写同一批文件。
      let superseded;
      const supersedesId = typeof args?.supersedes === 'string' ? args.supersedes.trim() : '';
      if (supersedesId !== '') {
        let previous;
        try {
          previous = ledger.getTask(supersedesId, sessionId, { allowMissing: true });
        } catch {
          previous = null;
        }
        if (previous === null || previous === undefined) {
          throw new Error(
            "接管失败：找不到任务 `" + supersedesId + "`（或它不属于当前会话）。"
              + '先用 `commander_tickets` 确认旧任务 id；不需要接管就别传 supersedes。',
          );
        }
        if (previous.id === task.id) {
          throw new Error('接管失败：supersedes 不能指向刚新建的同一个任务。');
        }
        try {
          if (!isTerminalTask(previous)) {
            ledger.setState(previous.id, sessionId, 'cancelled', {
              reason: 'superseded',
              summary: "由 " + task.id + " 接管（supersedes）",
            });
          }
          superseded = { id: previous.id, previousState: previous.state };
        } catch {
          superseded = { id: previous.id, previousState: previous.state, warning: "旧任务未被取消（写账本失败），请手动核对" };
        }
      }
      // 投影到共享任务板（尽力而为；失败只影响"板上有没有任务"）。
      const record = ledger.getTask(task.id, sessionId, { allowMissing: true });
      if (record !== null) task = projectTask({ getTeamBridge, getOptions }, ledger, exec, record);
      const mandate = ledger.activeMandate(sessionId);
      const requireMandate = requireMandateOf(getOptions);
      const duplicates = duplicateTaskIds(ledger, sessionId, {
        objective: String(objective),
        title: String(args?.title ?? ''),
        excludeId: task.id,
      });
      return withWriteProtection({
        task,
        mandate_pending: mandate === null,
        mandate_required: mandate === null && requireMandate,
        note: (mandate !== null
          ? `已继承计划授权 ${mandate.id}；派发时带上 task id \`${task.id}\`。`
          : requireMandate
            ? `还没有计划授权：派发前先用 ask_user_question（id=\`${PLAN_QUESTION_ID}\`，确认选项「${PLAN_CONFIRM_LABEL}」）让用户确认计划。`
            : '本部署未开启计划授权门禁（requireMandate: false），建任务后可以直接派发；仍建议先把计划讲给用户确认。')
          + `下一步必须派活（subagent/send_message，prompt 里带 [ticket:${task.id}]），否则这个任务不算开始。`,
        ...(superseded === undefined ? {} : {
          superseded,
          superseded_note: "已接管 `" + superseded.id + "`（原状态 " + superseded.previousState + "）并标记 cancelled。"
            + '现在可以派新任务了；不要再让旧 owner 继续写同一批文件——它若还活着，先 send_message 让它停手。',
        }),
        ...(duplicates.length === 0
          ? {}
          : {
            duplicate_of: duplicates,
            duplicate_note: `同目标的未结束任务已存在（${duplicates.join('、')}）：优先改派/推进它，而不是并行开一份新的。`,
          }),
      }, ledger);
    },
  };
}

/**
 * `commander_ticket_update` 的定义。
 *
 * @param {object} deps - 依赖。
 * @param {() => object | undefined} deps.getLedger - 取账本服务。
 * @param {() => object} [deps.getOptions] - 取当前配置。
 * @param {() => object | undefined} [deps.getTeamBridge] - 取共享任务板投影器。
 * @returns {object} 工具定义。
 */
export function ticketUpdateTool({ getLedger, getOptions, getTeamBridge, markLeadBlocked }) {
  return {
    name: 'commander_ticket_update',
    description:
      '更新任务：记录执行者回报、指挥者验收/结算/取消，或补充证据/验收结果/下一步。'
      + '`status` 六态：progress（在推进）/ waiting（等外部触发）/ ready（可验收）/ blocked（受阻等用户）/ failed（失败）/ dropped（无需处理）；'
      + '另有 done（验收通过，结束）/ cancelled（取消，结束）。'
      + '结构约束：blocked/failed 时用 question 写清"需要用户决定什么"；ready 时用 summary 写"做了什么、怎么验证"。'
      + '验收：用 acceptance_results 逐条标记 `[{id:"ac-1",state:"pass"}]`；'
      + 'done 之前要求**验收判据全部 pass**且**至少一条可回查证据**（evidence 里 kind=commit/test/file/review，ref 必填）。'
      + 'evidence 例：[{"kind":"test","ref":"node --test test/x.test.mjs 全绿"}]、[{"kind":"file","ref":"lib/a.js:120"}]。'
      + 'next_action 写一句话下一步（会进登记册上下文，续跑时用）。'
      + 'confirmed_by_user=true 表示用户确认继续一个迁移来的旧任务（legacy 任务的解锁条件）。'
      + '不要用它替代执行者回报：执行者的最终答复里应带 `STATUS: <六态>` 行，指挥者核对后再更新任务。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ticket: { type: 'string', description: '任务 id（t-N；旧叫法 ticket，参数名保持不变）。' },
        status: { type: 'string', enum: [...UPDATE_STATUSES], description: '目标状态（可选；只改描述时不要传）。' },
        summary: { type: 'string', description: '发生了什么 / 做了什么（≤2000 字符）。' },
        question: { type: 'string', description: '需要用户回答的具体问题（blocked/failed 时用）。' },
        reason: { type: 'string', description: '结束原因（done/cancelled 时用）。' },
        evidence: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', enum: ['commit', 'test', 'file', 'review', 'legacy-ticket', 'note'] },
              ref: { type: 'string' },
              summary: { type: 'string' },
            },
            required: ['kind', 'ref'],
          },
          description: '可回查证据（done 之前至少一条 kind 非 note 且 ref 非空）。',
        },
        next_action: { type: 'string', description: '下一步动作（一句话，≤500 字符）。' },
        acceptance_results: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string', description: '验收判据 id（ac-N）。' },
              state: { type: 'string', enum: ['pending', 'pass', 'fail'] },
            },
            required: ['id', 'state'],
          },
          description: '逐条验收结果。',
        },
        confirmed_by_user: { type: 'boolean', description: '用户确认继续这个（迁移来的）任务。' },
        // 1.83.0：**把 owner 记到实际执行者名下**。
        //
        // 现场（session-3ddd97d9）：任务用 `send_message` 续做时 owner 不会绑定（只有
        // `subagent` 新建时 `bindOwnerSession` 才绑），于是 owner 一直停在默认的 `lead`。
        // 登记册随后一直报「t-1178/t-1180 stalled（owner：lead）」——因为"lead 是 owner
        // 却不报进度"确实符合停滞判据，而这个 owner 本来就是错的。
        // 模型试图修但**没有工具能改 owner**：`commander_ticket_update` 没有该字段、
        // `team_task_update reassign` 已被 1.72.0 禁用（p50 408 秒）。它试了
        // `{"owner":"git-nas-lead"}` 被静默忽略——最糟的一种失败：看起来成功、实际没生效。
        owner: {
          type: 'string',
          description: '把 owner 记到这个执行者名下（小组长名字）。'
            + '用于「用 send_message 续做导致 owner 停在 lead」的修正；'
            + '传空串表示清空 owner。只写名字，会话 id 由插件在小组长创建时自动补。',
        },
        title: { type: 'string', description: '修改标题（可选）。' },
        objective: { type: 'string', description: '修改目标与背景（可选）。' },
        acceptance: { type: 'array', items: { type: 'string' }, description: '修改验收判据（可选）。' },
        scope: { type: 'array', items: { type: 'string' }, description: '修改写作用域（可选）。' },
      },
      required: ['ticket'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderJson },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const sessionId = requireCommander(exec);
      const ledger = requireLedger(getLedger);
      const taskId = typeof args?.ticket === 'string' ? args.ticket.trim() : '';
      if (taskId === '') throw new Error('缺少 ticket 参数：传任务 id（t-N，先用 commander_tickets 查）。');

      // 终态任务：不抛错，返回原视图 + note（避免"已结束"变成一次工具失败）。
      const current = ledger.getTask(taskId, sessionId);
      if (isTerminalTask(current)) {
        return withWriteProtection({
          task: taskViews([current])[0],
          attention: ledger.attention(sessionId),
          note: `任务 ${current.id} 已结束（state=${current.state}），本次更新未生效。要接着做就新建一个任务（并在 objective 里说明是续做）。`,
        }, ledger);
      }

      // ① 描述字段（不改状态）。
      const descriptionPatch = {};
      for (const key of ['title', 'objective', 'acceptance', 'scope']) {
        if (args?.[key] !== undefined) descriptionPatch[key] = args[key];
      }
      if (Object.keys(descriptionPatch).length > 0) ledger.updateTask(taskId, sessionId, descriptionPatch);

      // ② 状态 / 回报。
      const status = typeof args?.status === 'string' ? args.status.toLowerCase() : undefined;
      // 1.75.0：**done 必须留下磁盘产物证据**（用户要求「这种任务尽可能都落盘」）。
      //
      // 现场（session-8ec2b056）：272 次 `done` 结算里 **254 次完全没有证据**、只有 18 次带
      // `file`、4 次带 `commit`。于是大量结论只存在于对话/压缩摘要里——用户原话：
      // 「我搜了 docs/，找不到一份系统记录…这些数字来自更早的会话，当前工作区没有对应文件
      // （我无法证实它们现在仍是准确的）」。会话一压缩/一丢，这些结论就只能从零重做。
      //
      // 之前的「至少一条可回查证据」只写在**工具描述**里，代码没有强制（dispatch-gate 的
      // 注释还明确写着"本门禁当前不使用证据项"）——所以它从来没拦住过任何一次结算。
      //
      // 现在做成硬门禁：done 时**至少一条**证据的 kind ∈ {file, commit} 且 ref 非空。
      // 只认这两类，因为只有它们指向**工作区里可回查的磁盘产物**（test/review/note 都可能是
      // 一次性口头结论）。要写结论又不改代码时，把它写进 `docs/<主题>/结论.md` 再引用即可。
      if (status === 'done') {
        const incoming = Array.isArray(args?.evidence) ? args.evidence : [];
        const existing = Array.isArray(current.evidence) ? current.evidence : [];
        const durable = [...existing, ...incoming].filter((row) => row !== null && typeof row === 'object'
          && (row.kind === 'file' || row.kind === 'commit')
          && typeof row.ref === 'string' && row.ref.trim() !== '');
        if (durable.length === 0) {
          throw new Error(
            `任务 ${taskId} 还不能结算为 done：**没有任何落在磁盘上的产物证据**。\n`
              + '这个门禁来自真实教训：上一个会话 272 次结算里 254 次零证据，结论只活在对话里，'
              + '会话一压缩就再也证实不了（用户搜遍 docs/ 找不到那份评估报告的现场）。\n'
              + '补一条即可（kind 只认 file / commit，ref 必填）：\n'
              + '  evidence: [{"kind":"file","ref":"docs/<主题>/结论.md:1-40"}]\n'
              + '  evidence: [{"kind":"commit","ref":"abc1234"}]\n'
              + '如果这条任务的产出**确实只有结论**（评估、核查、判定），就把结论写成一份文件'
              + '（例如 `docs/<主题>/结论.md`：结论 + 关键数字 + 证据来源），再引用它——'
              + '这正是"会话没了也不用从零开始"的唯一办法。',
          );
        }
      }
      // 1.75.0：**证据与验收结果必须在状态迁移之前落账**。
      // 否则 `done` 会先把状态锁成终态，随后写证据就被账本拒绝
      // （`任务已结束，不能再修改`）——这正是本版第一版引入的缺陷，被测试当场抓到。
      const prePatch = {};
      if (Array.isArray(args?.evidence)) prePatch.evidence = args.evidence;
      if (Array.isArray(args?.acceptance_results)) prePatch.acceptanceResults = args.acceptance_results;
      if (Object.keys(prePatch).length > 0) ledger.updateTask(taskId, sessionId, prePatch);

      // 1.83.0：显式改 owner（修「用 send_message 续做导致 owner 停在 lead」）。
      // 放在状态迁移之前：owner 是"谁负责"的事实，不该因为同一次调用结算成终态就丢掉。
      if (typeof args?.owner === 'string') {
        const ownerName = args.owner.trim();
        // 1.99.15：**换人 = 把旧 owner 标记为堵塞**（用户 2026-12-10 要求：
        // "小组长被判定为堵塞时，除了更换小组长，还要把它标记为堵塞状态"）。
        //
        // 判据是"被换下"这个动作本身，而不是去猜它是否真的卡死——换人的语义就是
        // "这条线不再由它负责"，而它积累的上下文（可能几百 K token 的排查过程）
        // 下次复用会白花掉，所以标记起来、复用时拦一次。
        try {
          const previous = typeof ledger.getTask === 'function' ? ledger.getTask(taskId, sessionId) : undefined;
          const previousOwner = previous?.owner;
          const nextName = ownerName.toLowerCase();
          const previousName = typeof previousOwner?.name === 'string' ? previousOwner.name.trim() : '';
          const previousSessionId = typeof previousOwner?.sessionId === 'string' ? previousOwner.sessionId : '';
          const switched = previousSessionId !== ''
            && (nextName === '' || previousName.toLowerCase() !== nextName);
          if (switched && typeof markLeadBlocked === 'function') {
            markLeadBlocked(previousSessionId, {
              taskId,
              reason: nextName === '' ? 'owner 被清空（换人/收口）' : `被换下，接管者 ${ownerName}`,
            });
          }
        } catch (error) {
          // 标记失败只损失一次提醒，不能影响换人本身。
          void error;
        }
        if (ownerName === '') {
          ledger.setOwner(taskId, sessionId, { sessionId: null, name: '', alive: null });
        } else {
          // 名字校验：不能是"我"这类不指向具体人的泛名——那正是本次问题的形态。
          if (GENERIC_OWNER_NAMES.has(ownerName.toLowerCase())) {
            throw new Error(
              `owner 不能是泛名「${ownerName}」：它不指向任何具体执行者，监督器会继续判它停滞。\n`
                + '写实际小组长的名字（例如 `git-nas-lead`、`scale5-lead`），或传空串清空。',
            );
          }
          ledger.setOwner(taskId, sessionId, { sessionId: null, name: ownerName, alive: null });
        }
      }

      if (status !== undefined) {
        if (REPORT_STATUSES.has(status)) {
          ledger.recordReport(taskId, sessionId, {
            status,
            summary: typeof args?.summary === 'string' ? args.summary : '',
            question: typeof args?.question === 'string' ? args.question : '',
          });
        } else if (status === 'done' || status === 'cancelled') {
          ledger.setState(taskId, sessionId, status, {
            reason: typeof args?.reason === 'string' ? args.reason : '',
            summary: typeof args?.summary === 'string' ? args.summary : '',
          });
        } else {
          throw new Error(`未知状态 ${status}；允许：${UPDATE_STATUSES.join(' / ')}。`);
        }
      }

      // ③ 证据与验收结果已在状态迁移前落账（见上）；这里只补 ④ 下一步 与 confirmed_by_user。
      const patch = {};
      if (typeof args?.next_action === 'string') patch.nextAction = args.next_action;
      if (args?.confirmed_by_user === true) patch.confirmedByUser = true;
      if (Object.keys(patch).length > 0) ledger.updateTask(taskId, sessionId, patch);

      // ⑥ 投影同步（状态/描述变化后让板上跟上；首次调用会新建投影）。
      const latest = ledger.getTask(taskId, sessionId, { allowMissing: true });
      if (latest !== null) projectTask({ getTeamBridge, getOptions }, ledger, exec, latest);

      const view = ledger.getTask(taskId, sessionId, { allowMissing: true });
      const missing = view === null ? [] : missingAcceptance(view);
      return withWriteProtection({
        task: view === null ? taskViews([current])[0] : taskViews([view])[0],
        attention: ledger.attention(sessionId),
        ...(status === 'done' && missing.length > 0
          ? { acceptance_pending: missing.map((item) => item.id) }
          : {}),
      }, ledger);
    },
  };
}

/**
 * `commander_ticket_report` 的定义（1.97.0：执行者窄回报通道）。
 *
 * ## 为什么需要它
 *
 * 事故（`session-3d42f633`）：34 个下级会话里 12 个被要求「用 `commander_ticket_update`
 * 回报」，实际调用 **0 次**。不是模型不听话，而是那条通道在执行者侧根本不存在：
 * `EXECUTOR_KEEP_TOOLS` 不含工单工具（工具表里看不见），执行体里 `requireCommander` 也会
 * 硬拒非指挥者。于是 `assignment.lastReportAt` 永远为空，监督器的 10 分钟心跳判据拿不到
 * 数据，只能误报「尚未回报 / 停滞」。
 *
 * ## 边界：这是"窄"通道
 *
 * 只能写非终态五种 `status`（progress / waiting / ready / blocked / failed）+ `summary` + `question` + `next_action`；
 * **不能**建单 / 结算 / 验收 / 写证据 / 改标题描述 / 换 owner —— schema 层就不给这些字段
 * （`additionalProperties: false`），而 `done` / `cancelled` 也不在枚举里。
 *
 * ## 注册方式
 *
 * 由 `agent.js` 单独注册（`when` 只对 delegated 可见），**不要**放进 {@link buildTicketTools}
 * 的返回数组：那个数组是指挥者的工具集，指挥者的注册没有 `when` 门控，会直接看见它。
 *
 * @param {object} deps - 依赖。
 * @param {() => object | undefined} deps.getLedger - 取账本服务。
 * @param {() => object} [deps.getOptions] - 取当前配置。
 * @param {() => object | undefined} [deps.getTeamBridge] - 取共享任务板投影器。
 * @param {(agent: object) => string | undefined} deps.getRootSessionId - 解析调用者所属的指挥者根会话。
 * @returns {object} 工具定义。
 */
export function ticketReportTool({ getLedger, getOptions, getTeamBridge, getRootSessionId }) {
  return {
    name: 'commander_ticket_report',
    description:
      '执行者（小组长 / 子智能体）把进度写进任务登记册：这是执行者**唯一**的登记册写入口。'
      + '`commander_ticket_update` 是指挥者专属（结算 / 验收 / 改描述），执行者调用会被拒绝。'
      + '用法：派发 prompt 里带 `[ticket:t-N]`，用那个 t-N 作 ticket。'
      + '`status` 只接受**非终态**五种：progress（在推进）/ waiting（等外部触发）/ ready（可验收）/ '
      + 'blocked（受阻等用户）/ failed（失败）。**不接受** `done` / `cancelled` / `dropped`——'
      + '它们会改变任务的终态，只能由指挥者结算；`STATUS: dropped` 写进最终答复即可。'
      + '`summary` 写三行：已完成 / 进行中 / 下一步。'
      + '`blocked` / `failed` 必须用 `question` 写清「需要用户决定什么」。'
      + '`next_action` 写一句话下一步。'
      + '返回精简任务视图（含 `assignment.lastReportAt`，可确认这次回报已落账）与 attention。'
      + '回报后继续干活；最终答复里仍要写 `STATUS: <六态>` 行——本工具不能结算任务。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ticket: { type: 'string', description: '任务 id（t-N；派发 prompt 里形如 `[ticket:t-N]`）。' },
        status: {
          type: 'string',
          enum: [...REPORT_ONLY_STATUSES],
          description: '非终态回报：progress / waiting / ready / blocked / failed（done/cancelled/dropped 只能由指挥官写）。',
        },
        summary: { type: 'string', description: '三行：已完成 / 进行中 / 下一步（≤2000 字符）。' },
        question: { type: 'string', description: 'status=blocked/failed 时必填：写清需要用户决定什么（≤2000 字符）。' },
        next_action: { type: 'string', description: '一句话下一步（≤500 字符）。' },
      },
      required: ['ticket', 'status'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderJson },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      // ① 角色闸门（defense-in-depth）：`when` 拦住"看不见"，这里拦住"绕过 when 调用"。
      if (isDelegatedAgent(exec?.agent) !== true) {
        throw new Error(
          '`commander_ticket_report` 是**执行者**（小组长 / 子智能体）的回报通道：'
            + '指挥官请用 `commander_ticket_update`（建单、结算、写证据、改描述都在那里）。',
        );
      }
      const ledger = requireLedger(getLedger);
      const taskId = typeof args?.ticket === 'string' ? args.ticket.trim() : '';
      if (taskId === '') {
        throw new Error('缺少 ticket 参数：传任务 id（t-N；派发 prompt 里形如 `[ticket:t-N]`）。');
      }
      const status = typeof args?.status === 'string' ? args.status.trim().toLowerCase() : '';
      // 只接受非终态五种：done / cancelled / dropped 都是**结算**，不属于回报通道。
      if (!REPORT_ONLY_STATUSES.includes(status)) {
        throw new Error(
          `未知的回报状态 ${status === '' ? '(空)' : status}；只接受：${REPORT_ONLY_STATUSES.join(' / ')}。`
            + 'done / cancelled / dropped 会改变任务终态，由指挥者用 `commander_ticket_update` 做'
            + '（要逐条验收、带证据）；你只需要在最终答复里写 `STATUS: <六态>`。',
        );
      }
      const summary = typeof args?.summary === 'string' ? args.summary : '';
      const question = typeof args?.question === 'string' ? args.question : '';
      const nextAction = typeof args?.next_action === 'string' ? args.next_action.trim() : '';
      if ((status === 'blocked' || status === 'failed') && question.trim() === '') {
        throw new Error(
          `status=${status} 时必须用 question 写清「需要用户决定什么」：`
            + '这条回报的唯一读者是指挥者，没有问题它没法替你问用户。',
        );
      }

      // ② 根会话（fail-closed）：读不到就不写账。
      const rootSessionId = resolveRootSessionId(getRootSessionId, exec?.agent);

      // ③ 归属：账本原文错误直接带出（任务不存在 / 不属于该会话）。
      const current = ledger.getTask(taskId, rootSessionId);

      // ④ 终态任务：不制造一次失败，返回原视图 + note（与 commander_ticket_update 一致）。
      if (isTerminalTask(current)) {
        return withWriteProtection({
          task: reportTaskView(current),
          attention: taskAttention(ledger, rootSessionId, taskId),
          note: `任务 ${current.id} 已结束（state=${current.state}），本次回报未记录。`
            + '要接着做就由指挥者新建一个任务（并在 objective 里说明是续做）。',
        }, ledger);
      }

      // ⑤ owner 归属：已绑定别人的任务禁止代报；未绑定则首次绑定到调用者。
      //
      // 1.97.2（真实 Loader E2E 发现）：**`exec.agent.name` 在真实运行时不可信**——现场一个
      // 由 `subagent` 派出的 lead，其 `agent.name` 既不是派发名（final-lead），也不是空串，
      // 而是泛名 `lead`。于是 1.97.1 的防抢绑把**合法 owner 的第一次回报**误拒（指挥官只能先
      // `commander_ticket_update` 重绑 owner 再重试）；"按真名修正"也从未生效（账本 owner.name
      // 一直停在泛名）。两条都只在 mock `agent.name` 的单测里显得正常。
      //
      // 新口径：
      // - `owner.sessionId` 是权威：相等 → 放行；已绑定且不等 → 拒绝（与名字无关）。
      // - 未绑定：**默认首次绑定**（主路径必须能用）。仅当调用者名字"可信"（非泛名）且与登记册
      //   里的具体 owner 名不一致时才拒绝（防抢绑在能识别身份时才生效）。
      // - 名字只在可信时采用/修正；不可信时保留登记册原值，不把泛名写回去。
      const callerSessionId = sessionIdOf(exec?.agent);
      const rawCallerName = typeof exec?.agent?.name === 'string' ? exec.agent.name.trim() : '';
      const callerNameTrusted = rawCallerName !== '' && !GENERIC_OWNER_NAMES.has(rawCallerName.toLowerCase());
      const ownerSessionId = typeof current.owner?.sessionId === 'string' && current.owner.sessionId !== ''
        ? current.owner.sessionId
        : null;
      if (ownerSessionId !== null && ownerSessionId !== callerSessionId) {
        const ownerName = typeof current.owner?.name === 'string' && current.owner.name !== ''
          ? current.owner.name
          : '(未命名)';
        throw new Error(
          `这张任务（${current.id}）的执行者是 ${ownerName}，你不是它的 owner；不要代报别人的任务。`
            + '如果确实由你接手，让指挥者用 `commander_ticket_update` 改 owner（或新建任务）。',
        );
      }
      if (callerSessionId !== undefined) {
        const currentName = typeof current.owner?.name === 'string' ? current.owner.name : '';
        const concreteOwnerName = currentName !== '' && !GENERIC_OWNER_NAMES.has(currentName.toLowerCase());
        const needsBind = ownerSessionId === null;
        // 防抢绑只在名字可信时生效；调用者名字不可信（空 / 泛名）→ 按首次绑定处理。
        if (needsBind && concreteOwnerName && callerNameTrusted && currentName !== rawCallerName) {
          throw new Error(
            `这张任务（${current.id}）登记在 ${currentName} 名下，你不是它；不要代报别人的任务。`
              + '如果确实由你接手，让指挥者用 `commander_ticket_update` 改 owner 后再回报。',
          );
        }
        const needsRename = !needsBind && callerNameTrusted && currentName !== rawCallerName;
        if (needsBind || needsRename) {
          // sessionId 只绑一次；名字只在可信时采用（不可信时保留登记册原值）。
          ledger.setOwner(taskId, rootSessionId, {
            sessionId: callerSessionId,
            name: callerNameTrusted ? rawCallerName : currentName,
            alive: typeof current.owner?.alive === 'boolean' ? current.owner.alive : undefined,
          });
        }
      }

      // ⑥ 落账（账本是权威，同步写，毫秒级）。
      ledger.recordReport(taskId, rootSessionId, { status, summary, question });

      // ⑦ next_action 单独落账；只对仍**未结束**的任务写（终态任务不能再 updateTask）。
      const afterReport = ledger.getTask(taskId, rootSessionId, { allowMissing: true });
      if (nextAction !== '' && afterReport !== null && !isTerminalTask(afterReport)) {
        ledger.updateTask(taskId, rootSessionId, { nextAction });
      }

      // ⑧ 任务板投影：后台尽力而为（登记册是权威，任务板只是投影，失败不影响回报）。
      const latest = ledger.getTask(taskId, rootSessionId, { allowMissing: true }) ?? current;
      projectTask({ getTeamBridge, getOptions }, ledger, exec, latest);

      const terminalNow = isTerminalTask(latest);
      return withWriteProtection({
        task: reportTaskView(latest),
        attention: taskAttention(ledger, rootSessionId, taskId),
        note: terminalNow
          ? `已记录；任务 ${latest.id} 已结束（state=${latest.state}），无需再回报。`
          : '已记录；继续干活，最终答复仍要写 `STATUS: <六态>` 行。',
      }, ledger);
    },
  };
}

/**
 * `commander_tickets` 的定义。
 *
 * @param {object} deps - 依赖。
 * @param {() => object | undefined} deps.getLedger - 取账本服务。
 * @returns {object} 工具定义。
 */
export function ticketsTool({ getLedger }) {
  return {
    name: 'commander_tickets',
    description:
      '查看当前会话的任务、计划授权、待人工项与迁移状态。默认只看未结束的任务；需要历史时传 include_ended=true。'
      + '用途：派发前确认 task id；验收/收尾前核对还有哪些没结算；用户问"进度如何"时据此回答'
      + '（不要用 list_agents / team_task_list 轮询）。'
      + '返回 tasks 是任务视图数组（state / acceptance / evidence / next_action / owner 都在里面）；'
      + 'attention 列出需要人决定的事项；migration 非空表示有旧任务是从 8.x 迁移来的（legacy 任务需确认后才继续）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        include_ended: { type: 'boolean', description: '是否包含已结束的任务（默认 false）。' },
      },
    },
    output: { schema: OUTPUT_SCHEMA, render: renderJson },
    isConcurrencySafe: () => true,
    execute(args, exec) {
      const sessionId = requireCommander(exec);
      const ledger = requireLedger(getLedger);
      const includeEnded = args?.include_ended === true;
      const summary = ledger.summary(sessionId, { includeEnded });
      // summary.tasks 已经是 taskView 数组（账本服务负责转换），不要再转一次。
      return withWriteProtection(summary, ledger);
    },
  };
}

/**
 * 一次性构造三个**指挥者**工具定义。
 *
 * ⚠️ 执行者的窄回报通道 `commander_ticket_report`（{@link ticketReportTool}）**不在这里**：
 * 它由 `agent.js` 带 `when` 单独注册（只对 delegated 可见）。指挥者的注册没有 `when`，
 * 塞进这个数组会让指挥官直接看见它。
 *
 * @param {object} deps - 依赖。
 * @param {() => object | undefined} deps.getLedger - 取账本服务。
 * @param {() => object} [deps.getOptions] - 取当前配置。
 * @param {() => object | undefined} [deps.getTeamBridge] - 取共享任务板投影器。
 * @returns {object[]} 工具定义数组。
 */
export function buildTicketTools({ getLedger, getOptions, getTeamBridge, markLeadBlocked }) {
  return [
    ticketCreateTool({ getLedger, getOptions, getTeamBridge }),
    ticketUpdateTool({ getLedger, getOptions, getTeamBridge, markLeadBlocked }),
    ticketsTool({ getLedger }),
  ];
}
