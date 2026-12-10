/**
 * 监督器的**规则层**：12 条确定性规则 + 门禁谓词（纯函数，无 I/O，不读时钟）。
 *
 * ## 为什么规则必须是纯函数
 *
 * 监督器每个 tick 都要对每个在跟踪的会话跑一遍判定。如果判定里掺了 `Date.now()`、
 * 服务调用或随机数，同一个状态在不同时刻会得出不同结论——那既无法单测，也无法解释
 * 「为什么刚才提醒了、现在没提醒」。所以这里只接受调用方传进来的**事实快照**：
 * 时间（`now`）、任务（`tasks`）、外部事实源（`sources`）、会话运行时（`runtime`），
 * 输出一组动作。执行（steer / 入队 / 写账本）全部留给 `lib/supervisor.js`。
 *
 * ## 动作与预算
 *
 * 每条动作的形状见契约：
 *
 * ```js
 * { code, kind: 'record'|'context'|'wake'|'notify'|'gate', taskIds, text, dedupeKey, severity }
 * ```
 *
 * `wake` 会真的叫醒模型、`notify` 会入待投递队列，两者都有打扰成本，所以**同一次评估
 * 最多 3 条**，其余降级成 `context`（下一轮上下文里出现，不额外唤醒）。`gate` 不进动作流：
 * 它由 {@link evaluateTaskWriteGate} 以谓词形式提供给 `lib/guard.js`，在工具调用口直接拒绝。
 *
 * ## 去重
 *
 * 规则自己**不记时间**，只读调用方给的 `dedupe.lastAt(dedupeKey)`：同一个 key 在冷却窗口
 * 内已经发过就跳过。冷却窗口按 `max(2 × intervalMs, 5 分钟)` 算——比巡检间隔长一倍，
 * 保证同一个事实不会每 tick 都唤醒一次；`waiting-person-digest` 另有专属窗口
 * （`attentionDigestMs`，默认 10 分钟）。
 *
 * @module dsh-commander-mode/lib/supervisor-rules
 */

import {
  TASK_STATE,
  hasVerifiableEvidence,
  isStalled,
  isTerminalTask,
  missingAcceptance,
  needsPerson,
  unmetDependencies,
} from './task-register.js';

/** 12 条规则的 code（契约固定，顺序与文档表一致）。 */
export const SUPERVISOR_RULE_CODES = Object.freeze([
  'task-stale',
  'task-claimed-idle',
  'task-ready-unverified',
  'task-done-without-evidence',
  'task-drift',
  'task-dep-blocked',
  'waiting-person-digest',
  'idle-open-work',
  'goal-progress-stalled',
  'goal-completable',
  'orphan-attention',
  'evidence-suspect',
]);

/** 一次评估里允许的 `wake`/`notify` 条数（其余降级为 `context`）。 */
export const SUPERVISOR_WAKE_BUDGET = 3;

/** 任务多久没有活动算停滞（默认 12 分钟；配置项 `supervisor.taskStaleMs`）。 */
export const DEFAULT_TASK_STALE_MS = 12 * 60 * 1000;

/** 单回合静默的判定阈值（默认 10 分钟；配置项 supervisor.leadSilentMs）。 */
export const DEFAULT_LEAD_SILENT_MS = 10 * 60 * 1000;

/** 心跳回报间隔（默认 10 分钟；配置项 `supervisor.heartbeatMs`）。 */
export const DEFAULT_HEARTBEAT_MS = 10 * 60 * 1000;

/** 等人摘要的默认合并窗口（10 分钟；配置项 `supervisor.attentionDigestMs`）。 */
export const DEFAULT_ATTENTION_DIGEST_MS = 10 * 60 * 1000;

/** 唤醒/通知的最小冷却窗口（5 分钟）；实际值取 `max(2 × intervalMs, 该值)`。 */
export const MIN_WAKE_COOLDOWN_MS = 5 * 60 * 1000;

/** 空闲有活时的宽限期：沿用停滞看门狗的 90 秒（回合收尾本身在同一回合内完成）。 */
export const IDLE_OPEN_WORK_GRACE_MS = 90 * 1000;

/** 动作正文的硬上限（契约要求 ≤800 字符）。 */
const MAX_ACTION_TEXT = 800;

/** 一条列表里最多点名几个任务 id。 */
const MAX_LISTED_TASKS = 6;

/**
 * 读「是否必须带可回查证据」开关。
 *
 * 两种传参形状都接受：
 * - 门禁内部直接传 `{ requireEvidence: false }`（契约 §9.2 的写法）；
 * - `agent.js` 传整份 options，即 `{ supervisor: { requireEvidence: false } }`。
 *
 * 没写时按 `true`（默认要求证据）——监督器的目的就是"完成必须有证据"。
 *
 * @param {object | undefined} options - 选项。
 * @returns {boolean} 是否要求证据。
 */
export function requireEvidenceFrom(options) {
  if (options === null || typeof options !== 'object') return true;
  if (typeof options.requireEvidence === 'boolean') return options.requireEvidence;
  const nested = options.supervisor;
  if (nested !== null && typeof nested === 'object' && typeof nested.requireEvidence === 'boolean') {
    return nested.requireEvidence;
  }
  return true;
}

/**
 * 任务是否**停滞**：`working` 且距离最后一次活动超过阈值。
 *
 * 实现委托给任务登记册的 `isStalled()`（同一套"状态 + 活动时间"判据），避免监督器与
 * 登记册对"停滞"给出两个不同定义。
 *
 * @param {object} task - 任务记录。
 * @param {number} now - 当前时间戳。
 * @param {number} taskStaleMs - 阈值（毫秒）。
 * @returns {boolean} 是否停滞。
 */
export function isTaskStale(task, now, taskStaleMs) {
  try {
    return isStalled(task, now, taskStaleMs);
  } catch {
    return false;
  }
}

/**
 * 状态迁移是否合法（契约 §3.2）。
 *
 * 直接转发任务登记册的 `isValidTransition()`：状态机只有一份定义，监督器不重复实现。
 */
export { isValidTransition } from './task-register.js';

/**
 * 一组任务是否全部收口（`goal-completable` 的判据）。
 *
 * 要求：至少一条任务；每条都是终态；`done` 的任务还必须验收判据全过且有可回查证据——
 * 这样才能回答"目标能不能标完成"，而不是"任务板空了"。
 *
 * @param {object[]} tasks - 任务数组。
 * @returns {boolean} 是否全部完成且证据齐。
 */
export function minTaskStateSet(tasks) {
  try {
    const rows = Array.isArray(tasks)
      ? tasks.filter((task) => task !== null && typeof task === 'object' && typeof task.id === 'string')
      : [];
    if (rows.length === 0) return false;
    return rows.every((task) => {
      if (!isTerminalTask(task)) return false;
      if (task.state !== TASK_STATE.DONE) return true; // cancelled 也是收口
      return missingAcceptance(task).length === 0 && hasVerifiableEvidence(task);
    });
  } catch {
    return false;
  }
}

// ------------------------------------------------------------ 门禁谓词 ---

/**
 * 「能不能把这张任务写成目标状态」的纯谓词（契约 §7.2 的 rule 4 + 6）。
 *
 * 由 `lib/guard.js` 的 `evaluateTaskWrite` 与 `evaluateTicketSettle` 复用；监督器本身
 * 不调用它（`gate` 类规则不进动作流）。
 *
 * 判据：
 * - 目标 `done`：验收判据必须**全过**；`requireEvidence !== false` 时必须有可回查证据；
 *   依赖必须全部完成；
 * - 目标 `queued` / `working`（派发/认领）：依赖必须全部完成；legacy 且待用户确认的任务
 *   必须先确认；
 * - 其它目标状态：放行。
 *
 * 一次把所有违规都列出来（不是只报第一条）：模型照着理由一次就能补齐，不用来回撞门禁。
 *
 * @param {object} input - 判定输入。
 * @param {object | null | undefined} input.task - 目标任务记录。
 * @param {string} [input.targetState] - 目标状态。
 * @param {object[]} [input.tasks] - 全部任务（算依赖用）。
 * @param {object} [input.options] - 选项（`requireEvidence`）。
 * @returns {{ kind: 'deny', code: string, reason: string } | undefined} 拒绝决策或放行。
 */
export function evaluateTaskWriteGate({ task, targetState, tasks, options } = {}) {
  try {
    if (task === null || task === undefined || typeof task !== 'object') return undefined;
    const target = typeof targetState === 'string' ? targetState : '';
    if (target === '') return undefined;
    if (isTerminalTask(task)) return undefined; // 终态不再改，交给上层按"原样返回"处理。

    const problems = [];

    if (target === TASK_STATE.DONE) {
      // ① 验收判据必须全过。
      const missing = missingAcceptance(task);
      if (missing.length === 0 && (!Array.isArray(task.acceptance) || task.acceptance.length === 0)) {
        problems.push('这张任务**没有任何验收判据**：先用 `commander_ticket_update` 的 `acceptance` 补上（至少 1 条，写清"怎么算做完"）。');
      } else if (missing.length > 0) {
        const shown = missing.slice(0, MAX_LISTED_TASKS).map((entry) => {
          const id = typeof entry?.id === 'string' && entry.id !== '' ? entry.id : '(无 id)';
          const text = typeof entry?.text === 'string' && entry.text !== '' ? entry.text : '';
          return text === '' ? `\`${id}\`` : `\`${id}\`（${text.slice(0, 40)}）`;
        });
        const tail = missing.length > shown.length ? ` 等 ${missing.length} 条` : '';
        problems.push(`验收判据还没过：${shown.join('、')}${tail}。用 \`commander_ticket_update\` 的 \`acceptance_results\` 逐条写 \`pass\`（确实没做到就写 \`fail\` 并说明）。`);
      }
      // ② 至少一条可回查证据（`note` 不算）。
      if (requireEvidenceFrom(options) && !hasVerifiableEvidence(task)) {
        problems.push('没有任何**可回查证据**（`commit` / `test` / `file` / `review` / `legacy-ticket` 里至少一条带 ref 的）。用 `commander_ticket_update` 的 `evidence` 补：提交哈希、测试命令与原始输出、产物路径都算。');
      }
      // ④ 依赖必须全部完成。
      const unmet = unmetDependencies(task, tasks);
      if (unmet.length > 0) {
        problems.push(`前置依赖还没完成：${unmet.slice(0, MAX_LISTED_TASKS).map((dep) => `${dep.id}（${dep.state}）`).join('、')}。先让依赖收口，或把依赖关系改掉（确实不再需要时）。`);
      }
    } else if (target === TASK_STATE.QUEUED || target === TASK_STATE.WORKING) {
      // legacy 任务先要用户确认继续（迁移时伪造不了"已完成"，只能待人拍板）。
      if (task.legacy === true && task.requires_human_confirm === true) {
        problems.push('这是从 8.x 迁移来的旧任务，**需要用户先确认是否继续**。先调用 `ask_user_question` 问清楚；用户同意后用 `commander_ticket_update` 的 `confirmed_by_user:true` 确认，再派发/认领。');
      }
      // ⑥ 依赖必须全部完成。
      const unmet = unmetDependencies(task, tasks);
      if (unmet.length > 0) {
        problems.push(`前置依赖还没完成：${unmet.slice(0, MAX_LISTED_TASKS).map((dep) => `${dep.id}（${dep.state}）`).join('、')}。先完成依赖，或把不必要的依赖从 \`deps\` 里去掉。`);
      }
      if (problems.length > 0) {
        return {
          kind: 'deny',
          code: 'task-dep-blocked',
          reason: buildGateReason(task, target, problems),
        };
      }
      return undefined;
    } else {
      return undefined;
    }

    if (problems.length === 0) return undefined;
    return {
      kind: 'deny',
      code: 'task-done-without-evidence',
      reason: buildGateReason(task, target, problems),
    };
  } catch {
    // 谓词自己出错时放行：门禁只是行为约束，不能让工具调用整体失败。
    return undefined;
  }
}

/**
 * 把多条违规拼成一段可执行的拒绝理由。
 *
 * @param {object} task - 任务记录。
 * @param {string} target - 目标状态。
 * @param {string[]} problems - 逐条违规。
 * @returns {string} 拒绝理由。
 */
function buildGateReason(task, target, problems) {
  const id = typeof task.id === 'string' && task.id !== '' ? task.id : '(未知任务)';
  const title = typeof task.title === 'string' ? task.title.trim().slice(0, 60) : '';
  return clipText([
    `任务 \`${id}\`${title === '' ? '' : `（${title}）`}不能写成 \`${target}\`：`,
    ...problems.map((line, index) => `${index + 1}. ${line}`),
    '',
    '⚠️ 不要重试本次调用：先把上面列出的项补完，再改状态。',
  ].join('\n'), MAX_ACTION_TEXT);
}

// ------------------------------------------------------------ 规则全集 ---

/**
 * 评估一次监督器规则。
 *
 * ## 输入
 *
 * ```js
 * {
 *   now, sessionId, config,          // config = options.supervisor（可缺省，用默认值）
 *   agent: { idle, turnRunning, depth },
 *   tasks,                           // 任务登记册快照
 *   sources: { board, goal, members, todo },
 *   runtime: { leadRoles, dispatchTargets, lastAttentionDigestAt, goalMonitor,
 *              lastActivityAt, blockerRounds },
 *   dedupe: { lastAt(dedupeKey) },   // 纯读：冷却窗口内已发过的时间
 *   evidenceChecks,                  // 可选：执行器预先算好的证据核查结果 [{ taskId, ok, reason }]
 *   drift                            // 可选：reconcileWithBoard().drift 的结果
 * }
 * ```
 *
 * ## 输出
 *
 * `{ actions, stats: { evaluated, byCode } }`。同样的输入必得同样的动作与顺序。
 *
 * @param {object} [input] - 评估输入。
 * @returns {{ actions: object[], stats: { evaluated: number, byCode: object } }} 动作与统计。
 */
export function evaluateSupervisorRules(input = {}) {
  const now = Number.isFinite(input?.now) ? input.now : 0;
  const sessionId = typeof input?.sessionId === 'string' ? input.sessionId : '';
  const config = input?.config !== null && typeof input?.config === 'object' ? input.config : {};
  const agent = input?.agent !== null && typeof input?.agent === 'object' ? input.agent : {};
  const sources = input?.sources !== null && typeof input?.sources === 'object' ? input.sources : {};
  const runtime = input?.runtime !== null && typeof input?.runtime === 'object' ? input.runtime : {};
  const tasks = Array.isArray(input?.tasks) ? input.tasks.filter(isTaskRecord) : [];
  const dedupe = typeof input?.dedupe?.lastAt === 'function' ? input.dedupe : { lastAt: () => undefined };

  const intervalMs = Number.isFinite(config.intervalMs) ? config.intervalMs : 30_000;
  const cooldownMs = Math.max(2 * intervalMs, MIN_WAKE_COOLDOWN_MS);
  const taskStaleMs = Number.isFinite(config.taskStaleMs) ? config.taskStaleMs : DEFAULT_TASK_STALE_MS;
  const leadSilentMs = Number.isFinite(config.leadSilentMs) ? config.leadSilentMs : DEFAULT_LEAD_SILENT_MS;
  const heartbeatMs = Number.isFinite(config.heartbeatMs) ? config.heartbeatMs : DEFAULT_HEARTBEAT_MS;
  const digestMs = Number.isFinite(config.attentionDigestMs) ? config.attentionDigestMs : DEFAULT_ATTENTION_DIGEST_MS;
  const quiet = (key) => withinCooldown(dedupe, key, now, cooldownMs);

  const actions = [];
  const push = (action) => {
    actions.push({
      code: action.code,
      kind: action.kind,
      taskIds: Array.isArray(action.taskIds) ? action.taskIds.filter((id) => typeof id === 'string') : [],
      text: clipText(action.text ?? '', MAX_ACTION_TEXT),
      dedupeKey: typeof action.dedupeKey === 'string' && action.dedupeKey !== '' ? action.dedupeKey : `${action.code}:${sessionId}`,
      severity: action.severity === 'critical' || action.severity === 'warn' ? action.severity : 'info',
    });
  };

  // ------------------------------------------------ 规则 1：task-stale ---
  for (const task of tasks) {
    if (task.legacy === true) continue; // legacy 不打扰（只在 attention / Resume Brief 里出现）
    if (!isTaskStale(task, now, taskStaleMs)) continue;
    const key = `task-stale:${task.id}`;
    if (quiet(key)) continue;
    const owner = ownerNameOf(task);
    const last = lastActivityOf(task);
    const idleMinutes = last === null ? 0 : Math.max(0, Math.round((now - last) / 60000));
    const attempts = Number(task.assignment?.attempts) || 0;
    const escalated = attempts >= 2;
    // 1.59.0：单回合静默——只跑过一个回合就停、也没有 ready/progress 回报的线，催办没用。
    // 实测（8ec2b056）：近 12 小时创建的 16 位小组长全部只跑过 1 个回合就静默 >15 分钟，
    // 最后动作几乎都是 `pwsh`（长命令死等）。这种情况下应当换人或自己接手。
    const reported = task.assignment?.report === 'ready' || task.assignment?.report === 'progress';
    const singleAttempt = attempts <= 1 && !reported;
    // 1.64.0：**心跳超时**——已经派出去的线，超过 heartbeatMs 没有 lastReportAt 回报。
    // 与「单回合静默」互补：那条抓"只跑一回合就停"，这条抓"一直在动但从不给结论"。
    // 实测 379 位小组长里 54% 全程零回报，指挥官只能自己读文件/查 git 猜进度。
    const reportedAt = Number(task.assignment?.lastReportAt) || 0;
    // 1.64.0：心跳超时不单独发动作，而是把"上次回报多久前"写进停滞文案——
    // 同一任务同一回合只产出一条动作（不抢规则、不重复打扰）。
    const hadReport = reportedAt > 0 || task.assignment?.report === 'progress';
    const silentFor = reportedAt > 0 ? now - reportedAt : (last === null ? 0 : now - last);
    const heartbeatOverdue = hadReport && silentFor >= heartbeatMs;
    if (singleAttempt && last !== null && now - last >= leadSilentMs) {
      push({
        code: 'task-stale',
        kind: 'notify',
        taskIds: [task.id],
        severity: 'critical',
        dedupeKey: key,
        text: `【单回合静默】\`${task.id}\` 只派发过 ${Math.max(1, attempts)} 次，owner（${owner ?? '未知'}）跑了 ${idleMinutes} 分钟没有新动作、也没有回报。`
          + '这不是"在跑"，是**一个回合就停了**（现场最常见的卡死形态：用 `pwsh`/`ssh_exec` 死等长命令）。'
          + `处理：不要再催——直接换一位小组长接管（\`commander_ticket_create\` 带 \`supersedes: "${task.id}"\`），`
          + '并在新任务书里写明「长任务先起后台（`ssh_job`/`terminal_open`/子智能体）再继续」。'
          + '如果这条线本身就是你自己能干完的小活，标 `blocked` 说明并自己接手。',
      });
      continue;
    }
    push({
      code: 'task-stale',
      kind: escalated ? 'notify' : 'wake',
      taskIds: [task.id],
      severity: escalated ? 'critical' : 'warn',
      dedupeKey: key,
      text: escalated
        ? `【任务停滞】\`${task.id}\` 已派发 ${attempts} 次，最近 ${idleMinutes} 分钟没有任何新活动（owner：${owner ?? '未知'}）。`
          + '这已经不是"慢"，是卡住了：现在把它标 `blocked` 并向用户说明卡在哪、需要什么决定；或换一位小组长接管（旧的不再使用）。'
        : `【任务停滞】\`${task.id}\` 处于 working 但最近 ${idleMinutes} 分钟没有新回报（owner：${owner ?? '未知'}）。`
          + (owner === null
            ? '它还没有明确 owner：先派给一位小组长（`subagent` 建人 / `send_message`），或标 `blocked` 上报。'
            : heartbeatOverdue
              // 1.64.0：已回报过的线超心跳间隔 → 直接点明"该它回报了"，别让指挥官去读文件猜。
              ? `它上一次回报在 ${Math.round(silentFor / 60000)} 分钟前，已超过 ${Math.round(heartbeatMs / 60000)} 分钟的心跳间隔——`
                + '不要自己去读文件/查 git 核对进度：定向要求它**立刻**用 `commander_ticket_report` 回报一次'
                + '（ticket=t-N、status=progress；没有该工具就回消息写 `STATUS: progress` 三行，'
                + '带文件路径或命令原始输出）；连续两次心跳超时就换人接管。'
              : '用 `send_message` 定向催办 owner，并**把最后一段写死在消息里**：'
                + '要它立刻贴出「验证命令 + 原始输出/退出码 + 产物路径（含版本/出包）」，'
                + '不要只回一句"改完了"——改完 ≠ 完成。'),
    });
  }

  // ----------------------------------------- 规则 2：task-claimed-idle ---
  const members = Array.isArray(sources.members) ? sources.members.filter((row) => row !== null && typeof row === 'object') : null;
  if (members !== null) {
    for (const task of tasks) {
      if (task.legacy === true) continue;
      if (task.state !== TASK_STATE.WORKING) continue;
      const owner = ownerNameOf(task);
      if (owner === null) continue;
      const subtree = members.filter((row) => {
        const path = typeof row.path === 'string' && row.path !== '' ? row.path : (typeof row.name === 'string' ? row.name : '');
        return path === owner || path.startsWith(`${owner}/`);
      });
      if (subtree.length === 0) continue; // owner 不在快照里 → 读不到，不判
      if (subtree.some((row) => row.activity === 'running' || row.status === 'running')) continue;
      const key = `task-claimed-idle:${task.id}`;
      if (quiet(key)) continue;
      push({
        code: 'task-claimed-idle',
        kind: 'wake',
        taskIds: [task.id],
        severity: 'warn',
        dedupeKey: key,
        text: `【owner 已停手】\`${task.id}\` 的 owner（${owner}）在成员快照里全部 inactive、没有 running 下级，但任务仍是 working。`
          + '这不是"在跑"，是"人停了活没结"。先冷唤醒它（`session_resume_subagents` 或 `send_message` 续做）要结论；'
          + '唤不醒就换一位小组长接管同一张任务，并把旧 owner 的产物路径带过去。',
      });
    }
  }

  // -------------------------------------- 规则 3：task-ready-unverified ---
  for (const task of tasks) {
    if (isTerminalTask(task)) continue;
    if (task.assignment?.report !== 'ready') continue;
    const missing = missingAcceptance(task);
    const hasEvidence = hasVerifiableEvidence(task);
    if (missing.length === 0 && hasEvidence) continue;
    const key = `task-ready-unverified:${task.id}`;
    if (quiet(key)) continue;
    const parts = [];
    if (missing.length > 0) {
      parts.push(`验收判据还差 ${missing.length} 条：${missing.slice(0, MAX_LISTED_TASKS).map((entry) => entry?.id ?? '?').join('、')}`);
    }
    if (!hasEvidence) parts.push('没有任何可回查证据');
    push({
      code: 'task-ready-unverified',
      // 9.2.0：从 context 升为 wake —— 现场反复出现「改完就停」：owner 报了 ready 就停手，
      // 只有运行时上下文里的一条提示，agent 空闲时没人叫醒它，最后一段（验证/出包）永远不推进。
      kind: 'wake',
      taskIds: [task.id],
      severity: 'warn',
      dedupeKey: key,
      text: `【报 ready 但未验证】\`${task.id}\` 被 owner 报为 ready，但${parts.join('；')}。`
        + '验收前先补：要么让 owner 补齐（`commander_ticket_update` 的 `acceptance_results` / `evidence`），'
        + '要么派一位**独立验证者**按验收判据复核；不要直接标 done。',
    });
  }

  // ----------------------------------------------- 规则 5：task-drift ---
  const drift = Array.isArray(input?.drift) ? input.drift.filter((row) => row !== null && typeof row === 'object' && typeof row.taskId === 'string') : [];
  if (drift.length > 0) {
    const key = `task-drift:${sessionId}`;
    if (!quiet(key)) {
      push({
        code: 'task-drift',
        kind: 'record',
        taskIds: [...new Set(drift.map((row) => row.taskId))].slice(0, MAX_LISTED_TASKS),
        severity: 'info',
        dedupeKey: key,
        text: `【登记册与任务板不一致】${drift.length} 处差异已被记录（以任务板为准回写能表达的字段）。`
          + `涉及：${[...new Set(drift.map((row) => row.taskId))].slice(0, MAX_LISTED_TASKS).join('、')}。`
          + '后续以登记册为准继续推进；不用手工对账。',
      });
    }
  }

  // ------------------------------------ 规则 7：waiting-person-digest ---
  // 状态过滤复用登记册的 needsPerson（waiting_person / blocked / failed）；规则层只额外回答
  // "是不是真的需要一个用户决定"（等外部输入的那种不算）。
  const needsPersonTasks = tasks.filter((task) => needsPerson(task) && needsUserDecision(task));
  if (needsPersonTasks.length > 0) {
    const lastDigest = Number.isFinite(runtime.lastAttentionDigestAt) ? runtime.lastAttentionDigestAt : 0;
    const outsideWindow = lastDigest <= 0 || now - lastDigest >= digestMs;
    const key = `waiting-person-digest:${sessionId}`;
    if (!quiet(key)) {
      const lines = needsPersonTasks.slice(0, MAX_LISTED_TASKS).map((task) => `- \`${task.id}\`（${task.state}）：${describeDecision(task)}`);
      const tail = needsPersonTasks.length > lines.length ? `\n- …另有 ${needsPersonTasks.length - lines.length} 项` : '';
      push({
        code: 'waiting-person-digest',
        // 窗口外才主动打扰（notify）；窗口内已经在上下文里出现过，降级成 context。
        kind: outsideWindow ? 'notify' : 'context',
        taskIds: needsPersonTasks.slice(0, MAX_LISTED_TASKS).map((task) => task.id),
        severity: 'warn',
        dedupeKey: key,
        text: `【等你决定的 ${needsPersonTasks.length} 项】这些任务停在需要你拍板的状态：\n${lines.join('\n')}${tail}`,
      });
    }
  }

  // ------------------------------------------ 规则 8：idle-open-work ---
  if (agent.idle === true && agent.turnRunning !== true) {
    // 1.97.0：`members === null` 表示「读不到成员快照」（慢会话 listDescendants 超时 / 服务缺失），
    // **不等于**「没有下级在跑」——旧代码把未知当成没有，于是误报
    // （session-3d42f633：17:20 提醒说"没有下级在跑"，实际 upstreamquota-lead 正在跑，17:29 才结束）。
    const runningChildren = members !== null && members.some((row) => row.activity === 'running' || row.status === 'running');
    const lastActivity = Number.isFinite(runtime.lastActivityAt) ? runtime.lastActivityAt : 0;
    const advanceable = tasks.filter((task) => isAdvanceable(task));
    if (members !== null && !runningChildren && lastActivity > 0 && now - lastActivity >= IDLE_OPEN_WORK_GRACE_MS && advanceable.length > 0) {
      const key = `idle-open-work:${sessionId}`;
      if (!quiet(key)) {
        const agenda = advanceable.slice(0, MAX_LISTED_TASKS).map((task) => {
          const next = typeof task.nextAction === 'string' && task.nextAction.trim() !== '' ? task.nextAction.trim() : '（没写下一步，先定一个）';
          return `- \`${task.id}\`[${task.state}] ${next}`;
        });
        push({
          code: 'idle-open-work',
          kind: 'wake',
          taskIds: advanceable.slice(0, MAX_LISTED_TASKS).map((task) => task.id),
          severity: 'warn',
          dedupeKey: key,
          text: `【你空闲了，但还有 ${advanceable.length} 项可推进】没有下级在跑，不会有完成通知来叫醒你：\n${agenda.join('\n')}\n`
            + '现在就推进（派发 / 续做 / 追问）；确实只能等外部输入，就在回复里写明"等什么、由谁解除"。',
        });
      }
    }
  }

  // ------------------------------------- 规则 9：goal-progress-stalled ---
  const goal = sources.goal !== null && typeof sources.goal === 'object' ? sources.goal : undefined;
  if (goal !== undefined && goal.phase === 'active') {
    const monitor = runtime.goalMonitor !== null && typeof runtime.goalMonitor === 'object' ? runtime.goalMonitor : undefined;
    const unchanged = Number.isFinite(monitor?.unchangedRounds) ? monitor.unchangedRounds : 0;
    if (unchanged >= 3) {
      const key = `goal-progress-stalled:${goal.id ?? sessionId}`;
      if (!quiet(key)) {
        push({
          code: 'goal-progress-stalled',
          kind: 'context',
          taskIds: [],
          severity: 'warn',
          dedupeKey: key,
          text: `【目标连续 ${unchanged} 轮没进展】目标「${clipText(String(goal.objective ?? ''), 60)}」仍是 active，但任务状态连续 ${unchanged} 轮没有变化。`
            + '如果确实被外部条件卡住，建议调用 `update_goal` 标 `blocked` 并写明阻塞原因（插件只给建议，不替你改 goal）。',
        });
      }
    }
  }

  // ----------------------------------------- 规则 10：goal-completable ---
  if (goal !== undefined && goal.phase === 'active' && tasks.length > 0 && minTaskStateSet(tasks)) {
    const key = `goal-completable:${goal.id ?? sessionId}`;
    if (!quiet(key)) {
      push({
        code: 'goal-completable',
        kind: 'context',
        taskIds: tasks.map((task) => task.id).slice(0, MAX_LISTED_TASKS),
        severity: 'info',
        dedupeKey: key,
        text: `【目标可以收口】目标「${clipText(String(goal.objective ?? ''), 60)}」下的 ${tasks.length} 项任务都已是终态、`
          + 'done 的验收与证据齐。建议调用 `update_goal` 标 `complete`（插件只给建议，不替你改 goal）。',
      });
    }
  }

  // --------------------------------------- 规则 11：orphan-attention ---
  const blockerRounds = runtime.blockerRounds !== null && typeof runtime.blockerRounds === 'object' ? runtime.blockerRounds : {};
  for (const task of tasks) {
    if (task.state !== TASK_STATE.BLOCKED) continue;
    const rounds = Number(blockerRounds[task.id]);
    if (!Number.isFinite(rounds) || rounds < 2) continue;
    const key = `orphan-attention:${task.id}`;
    if (quiet(key)) continue;
    push({
      code: 'orphan-attention',
      kind: 'notify',
      taskIds: [task.id],
      severity: 'warn',
      dedupeKey: key,
      text: `【受阻已跨 ${rounds} 轮】\`${task.id}\` 停在 blocked 且 blocker 没有变化：${describeDecision(task)}。`
        + '这需要你（用户/上级）给一个决定；在拿到决定前不要反复重试同一动作。',
    });
  }

  // --------------------------------------- 规则 12：evidence-suspect ---
  const checks = Array.isArray(input?.evidenceChecks) ? input.evidenceChecks.filter((row) => row !== null && typeof row === 'object') : [];
  for (const task of tasks) {
    if (task.assignment?.report !== 'ready' && task.state !== TASK_STATE.DONE) continue;
    const check = checks.find((row) => row.taskId === task.id);
    if (check === undefined || check.ok !== false) continue;
    const key = `evidence-suspect:${task.id}`;
    if (quiet(key)) continue;
    push({
      code: 'evidence-suspect',
      kind: 'wake',
      taskIds: [task.id],
      severity: 'critical',
      dedupeKey: key,
      text: `【证据可疑】\`${task.id}\` 的证据回查失败${typeof check.reason === 'string' && check.reason !== '' ? `：${check.reason}` : ''}。`
        + '不要接受这个结论：把任务降回 `working` 重新验证（让 owner 补原始输出，或派独立验证者复核），'
        + '缺失/失败的证据要如实记进 `evidence`。',
    });
  }

  // ------------------------------------------------ 预算与统计 ---
  applyWakeBudget(actions);

  const byCode = {};
  for (const action of actions) byCode[action.code] = (byCode[action.code] ?? 0) + 1;
  return {
    actions,
    stats: { evaluated: tasks.length, byCode },
  };
}

// ---------------------------------------------------------------- 内部 ---

/**
 * 只接受"像任务记录"的对象（防止把视图/脏数据带进规则）。
 *
 * @param {unknown} value - 候选值。
 * @returns {boolean} 是否是任务记录。
 */
function isTaskRecord(value) {
  return value !== null && typeof value === 'object' && typeof value.id === 'string' && typeof value.state === 'string';
}

/** 读 owner 名；没有返回 null。 */
function ownerNameOf(task) {
  const name = task?.owner?.name;
  return typeof name === 'string' && name !== '' ? name : null;
}

/** 读最后一次活动时间；没有返回 null。 */
function lastActivityOf(task) {
  const assignment = task?.assignment;
  if (assignment === null || typeof assignment !== 'object') return null;
  if (Number.isFinite(assignment.lastActivityAt)) return assignment.lastActivityAt;
  if (Number.isFinite(assignment.dispatchedAt)) return assignment.dispatchedAt;
  return null;
}

/**
 * 这条任务是否"可以推进"（`idle-open-work` 的候选）。
 *
 * - `queued`：建了单还没派；
 * - `working` 但没有 owner：派了却没主人，属于半途掉线；
 * - `failed`：失败了等重派。
 *
 * 刻意**不含** `waiting_person` / `blocked`：那些在等用户或外部输入，叫醒也没用。
 */
function isAdvanceable(task) {
  if (task.legacy === true) return false;
  if (task.state === TASK_STATE.QUEUED) return true;
  if (task.state === TASK_STATE.FAILED) return true;
  if (task.state === TASK_STATE.WORKING) return ownerNameOf(task) === null;
  return false;
}

/**
 * 这条任务是否真的需要用户决定（避免把"等外部输入"也算成要拍板）。
 *
 * @param {object} task - 任务记录。
 * @returns {boolean} 是否需要用户决定。
 */
function needsUserDecision(task) {
  if (task.state === TASK_STATE.BLOCKED) return true;
  if (task.state === TASK_STATE.FAILED) return true;
  const question = typeof task.assignment?.question === 'string' ? task.assignment.question.trim() : '';
  if (question !== '') return true;
  if (task.assignment?.report === 'ready') return true; // ready = 等验收结论
  return task.legacy === true && task.requires_human_confirm === true;
}

/**
 * 一句话说清"用户要决定什么"。
 *
 * @param {object} task - 任务记录。
 * @returns {string} 决定点。
 */
function describeDecision(task) {
  const question = typeof task.assignment?.question === 'string' ? task.assignment.question.trim() : '';
  if (question !== '') return clipText(question, 120);
  const blocker = task.blocker !== null && typeof task.blocker === 'object' && typeof task.blocker.message === 'string'
    ? task.blocker.message.trim()
    : '';
  if (blocker !== '') return clipText(blocker, 120);
  if (task.assignment?.report === 'ready') return '验收结论：通过就标 done，不通过就退回 working 并写明缺什么';
  if (typeof task.nextAction === 'string' && task.nextAction.trim() !== '') return `下一步：${clipText(task.nextAction.trim(), 100)}`;
  return '需要你给一个明确决定（继续 / 改方向 / 放弃）';
}

/**
 * 同一 key 是否还在冷却窗口内。
 *
 * @param {{ lastAt: (key: string) => number | undefined }} dedupe - 去重查询。
 * @param {string} key - 去重 key。
 * @param {number} now - 当前时间。
 * @param {number} cooldownMs - 冷却窗口。
 * @returns {boolean} 冷却中则 true。
 */
function withinCooldown(dedupe, key, now, cooldownMs) {
  try {
    const last = dedupe.lastAt(key);
    if (!Number.isFinite(last) || last <= 0) return false;
    return now - last < cooldownMs;
  } catch {
    return false;
  }
}

/**
 * 执行"最多 3 条 wake/notify"的预算：按严重度优先保留，其余降级成 `context`。
 *
 * 顺序稳定：严重度相同按原始顺序——同样的输入必得同样的动作序列。
 *
 * @param {object[]} actions - 动作数组（就地修改 kind）。
 * @returns {void}
 */
function applyWakeBudget(actions) {
  const rank = { critical: 2, warn: 1, info: 0 };
  const candidates = [];
  actions.forEach((action, index) => {
    if (action.kind === 'wake' || action.kind === 'notify') candidates.push({ index, action });
  });
  if (candidates.length <= SUPERVISOR_WAKE_BUDGET) return;
  candidates.sort((left, right) => {
    const delta = (rank[right.action.severity] ?? 0) - (rank[left.action.severity] ?? 0);
    return delta === 0 ? left.index - right.index : delta;
  });
  const allowed = new Set(candidates.slice(0, SUPERVISOR_WAKE_BUDGET).map((entry) => entry.index));
  actions.forEach((action, index) => {
    if (action.kind !== 'wake' && action.kind !== 'notify') return;
    if (!allowed.has(index)) action.kind = 'context';
  });
}

/**
 * 截断长文本（动作正文 ≤800 字符）。
 *
 * @param {string} text - 原文。
 * @param {number} max - 上限。
 * @returns {string} 截断后的文本。
 */
function clipText(text, max) {
  const value = typeof text === 'string' ? text : String(text ?? '');
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}
