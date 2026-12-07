/**
 * 派发门禁 —— 把「任务质量」「计划确认后才派活」「每件活有任务」从提示词升级为确定性检查。
 *
 * ## 为什么是代码
 *
 * README 自己承认：「规划后先确认」「分歧上报」由协议保证，模型偶尔会跳过。0.4/0.5 的
 * 事故里最贵的一种正是"没确认就派了一堆活"。这里用与「指挥者不执行」相同的机制
 * （`tools/pre-execute` 返回 deny）把它变成可测试的规则。
 *
 * ## 9.0.0：从"工单"升级到"任务登记册"
 *
 * 判据全部改读 v2 任务记录（`Task`）：
 *
 * - 没有**有效的计划授权（Mandate）** → 拒绝派发；
 * - 有授权但派发没带**任务 id** → 拒绝（要求先 `commander_ticket_create`）；
 * - 任务不存在 / 已结束 / 缺验收判据 / 缺写作用域 / 依赖未完成 / 与在飞任务目标重复
 *   → 拒绝，且理由逐项写清"怎么补"（契约 §9.3）。
 *
 * ## 必须放行的情形（与 `lib/guard.js` 同一原则：宁可漏拦，不可拦死）
 *
 * - 子代理（teammate/subagent）自己调用派发工具：它们不是指挥者，不该被指挥者的门禁拦；
 * - 这个部署没有账本服务：降级回"只靠协议"；
 * - 读不到会话 id / 读不到任务：当作"未知"放行（新增检查全部只在能读到任务时生效）；
 * - `requireMandate: false`：用户显式关掉这套规则。
 *
 * ## 哪些工具有"新工作"语义
 *
 * 只有**开启一件新活**的工具受门禁约束：Team 通道的建人动作 `subagent` / `subagent_fork`，
 * 以及历史通道 `workflow`（对指挥官已被硬门禁关闭，保留在清单里只为旧账本/旧会话的
 * 兼容记账）。`send_message` 是对已有小组长的追加/续做，不算新工作；
 * `wait_agent` / `list_agents` / `team_task_*` 是等待与状态操作，也不拦。
 *
 * @module dsh-commander-mode/lib/dispatch-gate
 */

import { isDelegatedAgent } from './guard.js';
import { isTerminalTask, sharedWriteArea, unmetDependencies } from './task-register.js';
import { PLAN_CONFIRM_LABEL, PLAN_QUESTION_ID } from './tickets.js';

/** 具有"开启新工作"语义的工具（名册生成的一次性专家工具按 `subagent_` 前缀识别）。 */
export const NEW_WORK_TOOLS = Object.freeze([
  'subagent',
  'subagent_fork',
  // `workflow` 对指挥官已被硬门禁关闭（evaluateCommanderChannels）；保留在清单里
  // 只为升级前已在飞的派发做兼容记账。
  'workflow',
]);

/** 任务标记：`[ticket:t-1]`（Team 工具没有 task 参数，只能靠 prompt 标记）。 */
export const TICKET_MARKER = /\[ticket:([A-Za-z0-9_.-]+)\]/;

/**
 * 判断一次工具调用是否属于"派发新工作"。
 *
 * @param {string} name - 工具名。
 * @returns {boolean} 是否需要 Mandate/任务。
 */
export function isNewWorkTool(name) {
  const toolName = typeof name === 'string' ? name : '';
  if (toolName === '') return false;
  if (NEW_WORK_TOOLS.includes(toolName)) return true;
  return toolName.startsWith('subagent_');
}

/**
 * 从派发参数里提取任务 id。
 *
 * 两条来源（按优先级）：
 * 1. 工具参数 `ticket`（本插件给 specialist 工具加的字段）；
 * 2. task/prompt/message 文本里的 `[ticket:t-N]` 标记（Team 工具只有自由文本）。
 *
 * 参数名保持 `ticket`（工具 schema 与旧提示词都在用），但语义已经是 v2 的 task id。
 *
 * @param {unknown} args - 工具参数。
 * @returns {string | undefined} 任务 id。
 */
export function ticketFromDispatchArgs(args) {
  if (args === null || typeof args !== 'object') return undefined;
  if (typeof args.ticket === 'string' && args.ticket.trim() !== '') return args.ticket.trim();
  for (const key of ['task', 'prompt', 'message', 'description']) {
    const value = args[key];
    if (typeof value !== 'string') continue;
    const match = TICKET_MARKER.exec(value);
    if (match !== null) return match[1];
  }
  return undefined;
}

/**
 * 任务书是否缺「最小可交付产物」声明（1.69.0）。
 *
 * 现场（8ec2b056）：133 个子会话里 **395 次正常结束**、只有 22 interrupted + 17 aborted，
 * 也就是执行者多数"跑完了"，但产物没落地——簇级去重换 3 任、10 张图 md 换 2 任、
 * 农场跑批换 2 任、应用接入换 2 任，全部卡在同一个形状上：
 * **先写全套脚本 → 跑批 → 卡住 → 换人重来**。
 *
 * 判据（保守，只提示不拒绝）：
 * - 任务书里出现"重交付"信号（批量 / 跑批 / 全量 / 生成 N 张 / 逐个 / 采集 / 转码 …）；
 * - 却**没有**任何"最小/先交/一个数/一个文件/一条命令/后台/分批/增量"这类降风险表述。
 *
 * 命中的含义不是"任务书错了"，而是"再补一句话就能避免换人重来"。
 *
 * @param {unknown} brief - 任务书文本（prompt / description / objective）。
 * @returns {{ matched: string, hint: string } | undefined} 命中则返回信号与建议。
 */
export function minimalDeliveryGap(brief) {
  const body = typeof brief === 'string' ? brief : '';
  if (body.trim() === '') return undefined;
  const heavy = /批量|跑批|全量|逐个|全站|全部生成|生成\s*\d+\s*张|导出全部|采集全部|转码|重跑|批量导入/u;
  const match = heavy.exec(body);
  if (match === null) return undefined;
  const mitigating = /最小|先交|先给|先报|先跑通|一个数字|一个数|一个文件|一条命令|产出物|后台|ssh_job|terminal_open|分批|分三批|分两批|分\s*\d+\s*批|每批|增量|逐步|分步/u;
  if (mitigating.test(body)) return undefined;
  return {
    matched: match[0],
    hint: `任务书里出现了「${match[0]}」这类重交付，但没有写**最小可交付产物**。`
      + '补一句就能避免换人重来：先要「一个数字 / 一个文件 / 一条命令的原始输出」，'
      + '拿到之后再谈完善；长跑用 `ssh_job` / `terminal_open` 起后台，'
      + '不要在同一次调用里既写全套脚本又跑完整批。'
      + '（现场：这条线已经换过 2-3 任执行者，都倒在这一步。）',
  };
}

/**
 * 从派发参数里提取共享任务标记 `[task:task-N]`。
 *
 * Team 工具没有 `task` 参数，只能靠 prompt 首行的标记；与 `[ticket:t-N]` 同一约定。
 *
 * @param {unknown} args - 工具参数。
 * @returns {string | undefined} 任务 id。
 */
export function taskFromDispatchArgs(args) {
  if (args === null || typeof args !== 'object') return undefined;
  for (const key of ['prompt', 'task', 'message', 'description']) {
    const value = args[key];
    if (typeof value !== 'string') continue;
    const match = /\[task:(task-\d+)\]/u.exec(value);
    if (match !== null) return match[1];
  }
  return undefined;
}

/**
 * 找一张**同会话、非终态、objective 归一化后相同**的其它任务。
 *
 * 用途（契约 §9.3 第 4 条）：派发前发现"已经有同目标的任务在跑"，提示改成给那位 owner 续做，
 * 而不是另起一张单、再建一个人干同一件事。
 *
 * @param {object | null | undefined} task - 当前任务。
 * @param {object[]} [tasks] - 全部任务。
 * @returns {object | undefined} 命中的另一张任务；没有返回 `undefined`。
 */
export function duplicateObjectiveTask(task, tasks) {
  try {
    if (task === null || task === undefined || typeof task !== 'object') return undefined;
    if (typeof task.objective !== 'string' || task.objective.trim() === '') return undefined;
    const normalized = normalizeObjective(task.objective);
    if (normalized === '') return undefined;
    const rows = Array.isArray(tasks) ? tasks : [];
    return rows.find((other) => {
      if (other === null || typeof other !== 'object') return false;
      if (other.id === task.id) return false;
      if (other.sessionId !== task.sessionId) return false;
      if (isTerminalTask(other)) return false;
      if (typeof other.objective !== 'string' || other.objective.trim() === '') return false;
      return normalizeObjective(other.objective) === normalized;
    });
  } catch {
    return undefined;
  }
}

/**
 * 判断一次派发是否通过门禁。
 *
 * ## 自愈，而不是把矛盾甩给模型
 *
 * 会话 def6609d 的现场：任务没有任务板投影 → 这里拒绝 `subagent` 并让模型"更新任务状态
 * （例如 progress）触发投影"；而 v2 的门禁链条里指挥官改推进状态同样受限 →
 * **两条门禁互相矛盾**，Team 通道永久不可用。
 *
 * 现在改为：缺投影时调用 `ensureTeamTask`（由插件提供，内部走投影器**自己补建**），
 * 成功就直接放行；只有补建失败才拒绝，且拒绝理由只给**当前实现允许**的动作。
 *
 * 因为补建是异步的，本函数是 **async**。
 *
 * @param {object} input - 判定输入。
 * @param {unknown} input.agent - 发起调用的 agent。
 * @param {string} input.name - 工具名。
 * @param {unknown} input.args - 工具参数。
 * @param {boolean} input.requireMandate - 是否要求计划授权（false = 整套门禁关闭）。
 * @param {boolean} input.requireTicket - 是否要求任务归属。
 * @param {object | undefined} input.ledger - `commanderLedger` 服务（可能缺失）。
 * @param {boolean} [input.requireTeamTask] - Team 通道派发要求任务已有有效投影（默认开）。
 * @param {boolean} [input.requireTeamTaskMarker] - 要求 prompt 带 `[task:task-N]`（默认关）。
 * @param {{ getTask: (taskId: string) => object | undefined } | undefined} [input.teamBoard]
 *   - 当前 agent 可用的任务板适配器；`undefined` = 本部署没有 Agent Teams（整段跳过）。
 * @param {(agent: unknown, task: object) => Promise<string | undefined>} [input.ensureTeamTask]
 *   - 自愈：补建任务的任务板投影，返回任务 id（失败返回 `undefined`）。
 * @param {string[]} [input.availableTools] - 该 agent 实际可用的工具名（降级判定用）。
 *   `undefined` 表示读不到视图，按"都有"处理。
 * @param {object | null | undefined} [input.task] - 目标任务记录（由 pre-execute 从账本读取；
 *   `undefined` = 调用方没读 → 本函数自己读一次，读不到就跳过新增检查）。
 * @param {object} [input.options] - 选项（`{ supervisor: { requireEvidence } }`，本门禁当前
 *   不使用证据项，保留给调用方统一传参）。
 * @returns {Promise<{ kind: 'deny', reason: string } | undefined>} 拒绝决策或放行。
 */
export async function evaluateDispatchGate({
  agent,
  name,
  args,
  requireMandate,
  requireTicket,
  ledger,
  requireTeamTask,
  requireTeamTaskMarker,
  teamBoard,
  ensureTeamTask,
  availableTools,
  task,
  options,
} = {}) {
  if (requireMandate !== true) return undefined;
  if (isDelegatedAgent(agent)) return undefined;
  if (!isNewWorkTool(name)) return undefined;
  if (ledger === undefined || ledger === null) return undefined; // 降级：没有账本只靠协议。
  void options;

  const sessionId = sessionIdOf(agent);
  if (sessionId === undefined) return undefined; // 身份不明 → 放行（宁可漏拦）。

  let mandate;
  let tasks;
  try {
    mandate = typeof ledger.activeMandate === 'function' ? ledger.activeMandate(sessionId) : null;
    tasks = typeof ledger.listTasks === 'function' ? ledger.listTasks(sessionId, { includeEnded: true }) : [];
  } catch {
    return undefined; // 读不到状态不拦。
  }
  const taskRows = Array.isArray(tasks) ? tasks : [];

  if (mandate === null || mandate === undefined) {
    // 降级放行：拿不到 `ask_user_question` 时**永远无法记录授权**（Mandate 只从这个工具的
    // post-execute 结果里记录）。此时若仍拒绝派发，整个模式会死锁。
    // 判据：工具视图可读且确实没有 `ask_user_question`。读不到视图（`undefined`）按"有"处理。
    const canAskUser = !Array.isArray(availableTools) || availableTools.includes('ask_user_question');
    if (canAskUser) {
      return {
        kind: 'deny',
        reason: [
          '指挥者模式：派发新工作之前必须先让用户确认计划（没有有效的计划授权）。',
          `请先调用 \`ask_user_question\`，并把问题 id 精确写成 \`${PLAN_QUESTION_ID}\`；问题正文里列出计划（目标、拆分、每步产出物、验收判据、分工形态——默认「1 位小组长统筹全链条，由它扇出子智能体」；确实拆成多位并列小组长时写明为什么不能一个人统筹）；`,
          `选项第一项 label 精确写成「${PLAN_CONFIRM_LABEL}」。用户选择它之后，本次派发才会被允许。`,
          '不要重试本工具；不要自己假装用户已确认。',
        ].join('\n'),
      };
    }
    // 没有 ask_user_question：跳过授权门禁（协议仍要求先把计划讲给用户）。
  }

  const taskId = ticketFromDispatchArgs(args);
  if (taskId === undefined) {
    if (requireTicket !== true) return undefined;
    const openIds = taskRows.filter((row) => !isTerminalTask(row)).map((row) => row.id);
    return {
      kind: 'deny',
      reason: [
        '指挥者模式：每一次派发都必须挂在一张任务上（任务登记册里"一件被授权的活"）。',
        openIds.length === 0
          ? '当前会话还没有任务：先调用 `commander_ticket_create` 建任务（标题 + 验收判据 + 写作用域）。'
          : `当前会话未结算的任务：${openIds.join('、')}。先确认这次派发属于哪一张（一张任务可多次派发）；需要新任务就调用 \`commander_ticket_create\`。`,
        '派发时带上任务：Team 的 `subagent` / `subagent_fork` 在 task/prompt 首行写 `[ticket:t-N]`。',
        '不要重试本工具。',
      ].join('\n'),
    };
  }

  // 目标任务：调用方可能已经读过（契约 §9.3 的 `task` 入参）；没传就自己读一次。
  let target = task !== null && task !== undefined && typeof task === 'object' ? task : undefined;
  if (target === undefined) {
    try {
      if (typeof ledger.getTask === 'function') {
        target = ledger.getTask(taskId, sessionId, { allowMissing: true }) ?? undefined;
      }
    } catch {
      target = undefined;
    }
  }
  if (target === undefined && typeof ledger.getTask !== 'function') {
    // 账本实现没有 task 语义（旧版）：跳过所有任务质量检查，退化成"只做任务板检查"。
    target = undefined;
  }

  if (target !== undefined) {
    if (target.id !== taskId) {
      // 读到的不是这张任务（调用方传错）→ 按"读不到"处理，避免误拒。
      target = undefined;
    }
  }

  if (target === undefined) {
    // 只有"账本本来就没有这张任务"才拒绝；如果账本没有 getTask（降级实现），按读不到放行。
    if (typeof ledger.getTask !== 'function') return undefined;
    const missingDecision = await checkTeamTask({ name, args, requireTeamTask, requireTeamTaskMarker, teamBoard, ensureTeamTask, agent, taskId, taskRecord: undefined });
    if (missingDecision !== undefined) return missingDecision;
    return {
      kind: 'deny',
      reason: [
        `找不到任务 \`${taskId}\`（或它不属于当前会话）。`,
        '先用 `commander_tickets` 查看当前会话的任务；需要新建就调用 `commander_ticket_create`。',
        '不要重试本工具。',
      ].join('\n'),
    };
  }

  if (isTerminalTask(target)) {
    return {
      kind: 'deny',
      reason: `任务 \`${target.id}\` 已结束（${target.state}），不能再往它上面派活。需要继续就新建任务，并在计划里说明为什么重开。`,
    };
  }

  // ------------------------------------------------- 契约 §9.3 任务质量 ---
  // 1.69.0：把任务书文本经 `options.brief` 传进去——`evaluateTaskQuality` 没有 `args` 作用域，
  // 直接引用 args 会抛 ReferenceError 并被它自己的 try/catch 吞成"放行"（比原来更危险）。
  const brief = typeof args?.prompt === 'string' ? args.prompt
    : typeof args?.description === 'string' ? args.description
      : typeof args?.task === 'string' ? args.task
        : String(target?.objective ?? '');
  const quality = evaluateTaskQuality({ task: target, tasks: taskRows, options: { ...options, brief } });
  if (quality !== undefined) return quality;

  // ------------------------------------------------------------ 任务板投影 ---
  const teamDecision = await checkTeamTask({
    name,
    args,
    requireTeamTask,
    requireTeamTaskMarker,
    teamBoard,
    ensureTeamTask,
    agent,
    taskId,
    taskRecord: target,
  });
  if (teamDecision !== undefined) return teamDecision;

  return undefined;
}

/**
 * 远程任务的**主机信号**（最强）：出现就说明活要落到另一台机器上。
 *
 * 现场（session-f731d296）：旧判据把 `远程|远端` 本身当远程任务，于是 **7 次拒绝全是误判**——
 * t-1297/1375/1376/1374/1384 五张单全是本机 git 操作，命中词只是「远端 HEAD」「与远端 0/0」
 * 「Git 远程」。模型为了过门禁把「远端」改写成「origin」（seq 8572 / 8809），事实反而被写模糊。
 */
const REMOTE_HOST_HINTS = /(?:远程主机|远端主机|远程服务器|远端服务器|远程机器|远端机器|云主机|gpu\s*(?:机器|服务器|节点)|租(?:的)?机器|另一台(?:机器|电脑|服务器)|(?<!不)(?<!别)(?<!无需)(?:登录|登进|连上)[^。；\n]{0,4}(?:服务器|主机|机器)|ssh\s*[^。；\n]{0,8}(?:服务器|主机|机器)|remote\s+host)/iu;

/**
 * SSH 信号：`ssh_exec` 等工具名 / 「用 ssh」/「ssh 到」/「ssh <IP>」。
 *
 * ⚠️ 单独出现**不判远程**（复核 P2-2）：本机插件开发任务（如「给 `ssh_exec` 补超时保护」）
 * 会提到工具名，误判后在新规则「禁止改词」下没有合法出路。必须同时有执行/传输动作。
 */
const REMOTE_SSH_HINTS = /(?:\bssh_(?:exec|job|upload|download|fetch|host)\b|通过\s*ssh|用\s*ssh|ssh\s*(?:到|进|上|登录)|ssh\s*\d{1,3}(?:\.\d{1,3}){3})/iu;

/** SSH / 弱信号成立所需的「执行或传输」动作（不含 ssh / GPU，避免自己把自己判成远程）。 */
const REMOTE_EXEC_ACTIONS = /(?:跑|执行|部署|训练|安装|上传|下载|传输|登录|命令|退出码|scp|rsync|启动|重启)/iu;

/** 弱信号：`远程 / 远端` 单独出现不足以判定。 */
const REMOTE_WEAK_HINTS = /(?:远程|远端)/u;

/** 弱信号旁边的「执行 / 传输」动作。 */
const REMOTE_ACTION_HINTS = /(?:跑|执行|部署|训练|安装|上传|下载|传输|登录|ssh|scp|rsync|命令|退出码|nvidia|GPU)/iu;

/**
 * 明确的 Git / 盘符语境：这里的「远程 / 远端」是 Git 术语或映射盘，不是远程主机。
 *
 * ⚠️ 不含「目录 / 路径 / 同步」：复核 P2-3 指出「在远端目录执行」被这些词挡成非远程。
 */
const GIT_OR_PATH_CONTEXT = /(?:git|origin|remote\.|仓库|分支|HEAD|推送|拉取|clone|annex|盘符|映射|备份)/iu;

/**
 * 「本机任务」显式声明：只有**陈述事实**的声明才生效（如开发 `dsh-ssh` 插件本身）。
 *
 * 复核 P2-2：本机代码任务可能提到 `ssh_exec` 工具名而被判远程；新规则又禁止改词，
 * 于是没有合法出路。给一条可执行的事实声明（不是绕词）：写明「本机任务 / 不登录任何主机」即可。
 *
 * ⚠️ 复核轮 2 修：声明按子串匹配会吞掉否定句（「这**不是**本机任务…」）与真主机信号；
 * 因此 ① 加否定 lookbehind；② 判定顺序改为「主机信号优先，声明只压 SSH/弱信号」。
 */
const LOCAL_TASK_DECLARATION = /(?<!不是)(?<!并非)(?<!非)(?:本机任务|仅本机|只改本机|不登录(?:任何)?(?:主机|服务器|机器)|无需远程执行|非远程任务)/u;

/**
 * 判定是否属于远程任务（语义版）。
 *
 * 顺序：主机信号（最强，声明压不住）→ 本机声明 →（SSH 信号 + 执行动作）→ 弱信号。
 *
 * @param {object} task - 任务记录。
 * @returns {boolean} true = 远程任务。
 */
function looksRemote(task) {
  try {
    const parts = [task?.title, task?.objective];
    if (Array.isArray(task?.acceptance)) {
      for (const item of task.acceptance) parts.push(item?.text);
    }
    const text = parts.filter((value) => typeof value === 'string').join('\n');
    if (text === '') return false;
    if (REMOTE_HOST_HINTS.test(text)) return true;
    if (LOCAL_TASK_DECLARATION.test(text)) return false;
    if (REMOTE_SSH_HINTS.test(text) && REMOTE_EXEC_ACTIONS.test(text)) return true;
    // 按句切开判弱信号：Git 术语出现在别的句子里，不会把整份任务书污染成"远程任务"。
    return text.split(/[\n。；;！!？?]/u).some((segment) => REMOTE_WEAK_HINTS.test(segment)
      && REMOTE_ACTION_HINTS.test(segment)
      && !GIT_OR_PATH_CONTEXT.test(segment));
  } catch {
    return false;
  }
}

/**
 * 读任务书里的「分工计划」：返回要扇出多少个，`0` = 自己干；没写返回 `null`。
 *
 * 认可两种写法：
 * - 明确宣布自己干：`自己干` / `无需扇出` / `不派子智能体`；
 * - 加分出数量：`扇出 3 个` / `派 2 个小组长` / `拆成 4 个子智能体` / `subagent × 3`。
 *
 * 实测（8ec2b056）：任务书写"可自行扇出（建议：…）"时，39% 的小组长选择不扇出、整包自己干。
 * 只有**写成数字**的计划才能被核对，所以这里要求一个明确的数。
 *
 * @param {object} task - 任务记录。
 * @returns {number | null} 扇出数量；没写计划返回 null。
 */
function readFanoutPlan(task) {
  try {
    const parts = [
      task?.objective,
      task?.title,
      ...(Array.isArray(task?.acceptance) ? task.acceptance.map((item) => item?.text) : []),
      task?.nextAction,
      task?.dispatchNote,
    ];
    const text = parts.filter((value) => typeof value === 'string').join('\n');
    if (text === '') return null;
    // 1.87.4：判据要接受模型真会写的说法，不能只认固定短语。
    // - 「拆成 5 小步」曾被当成「扇出 5 个」（t-1377，seq 8095）→ 数量必须带「个 / 位」，
    //   且「拆成 N 个阶段 / N 步」是**串行步骤**不是扇出；
    // - 「不派**任何**子智能体」曾被判成"没有计划"（seq 8106）→ 自述判据要容忍修饰词。
    const self = /(?:自己干|无需扇出|不扇出|不拆|单点小改|单点串行|不派[^。；\n]{0,10}(?:子智能体|下级|子代理))/u;
    // 数量词放宽到「个 / 位 / 人 / 名」（复核 P2-1）；动词补「派给 / 分派 / 派出 / 分成」，
    // 并接受「子智能体 × 3」这种写法。
    const count = /(?:扇出|分派|派给|派出|分给|派|subagent\s*[×x*])\s*(\d+)\s*(?:个|位|人|名)/iu;
    // 「子智能体 × 3」没有量词，单独认（复核 P2-1）。
    const multiply = /(?:子智能体|子代理|subagent)\s*[×x*]\s*(\d+)/iu;
    // 「拆成 3 个小组长」「分成 3 名执行者」算扇出 3；「拆成 3 个阶段」不算（见 serialSteps）。
    const fanoutBySplit = /(?:拆成|分成)\s*(\d+)\s*(?:个|位|人|名)\s*(?:小组长|子智能体|子代理|执行者|lead)/iu;
    const serialSteps = /(?:拆成|分成|分|按)\s*\d+\s*(?:个)?\s*(?:小?步|阶段|环节)/u;
    // 复核 P3-1：「拆成 9 个阶段，每个阶段一个小组长」实际是 9 个小组长，不能按 0 放过。
    const serialPerLead = /每\s*(?:个)?\s*(?:阶段|步|环节)[^。；\n]{0,10}(?:一个|1\s*个)?\s*(?:小组长|子智能体|子代理|执行者|lead)/iu;
    const match = count.exec(text);
    if (match !== null) {
      const value = Number(match[1]);
      return Number.isSafeInteger(value) && value >= 0 ? value : null;
    }
    const multiplied = multiply.exec(text);
    if (multiplied !== null) {
      const value = Number(multiplied[1]);
      return Number.isSafeInteger(value) && value >= 0 ? value : null;
    }
    const split = fanoutBySplit.exec(text);
    if (split !== null) {
      const value = Number(split[1]);
      return Number.isSafeInteger(value) && value >= 0 ? value : null;
    }
    if (self.test(text)) return 0;
    const serial = serialSteps.exec(text);
    if (serial !== null) {
      if (serialPerLead.test(text)) {
        const value = Number(/(\d+)/u.exec(serial[0])?.[1]);
        return Number.isSafeInteger(value) && value >= 0 ? value : null;
      }
      return 0;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 验收判据里是否有「能在远端取证」的一条（必须同时含远程语义 + 可验证动作）。
 *
 * @param {object} task - 任务记录。
 * @returns {boolean} true = 有远端验收判据。
 */
function hasRemoteAcceptance(task) {
  try {
    const items = Array.isArray(task?.acceptance) ? task.acceptance : [];
    for (const item of items) {
      const text = typeof item?.text === 'string' ? item.text : '';
      if (text === '') continue;
      // 1.87.4 复核 P3-2：`git remote -v` / `git ls-remote` 不是"远端取证"——
      // 排除 `remote.` 前缀、`ls-remote` 里的连字符，以及被 `git ` 引导的 remote。
      const remote = /(?:远程|远端|\bssh|主机|(?<![\w.-])(?<!git\s)remote(?!\.))/iu.test(text);
      const verifiable = /(?:命令|输出|退出码|exit code|路径|存在|大小|日志|stdout|stderr|跑通|执行|\bssh_exec\b|\bssh_job\b)/iu.test(text);
      if (remote && verifiable) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 契约 §9.3 的四条新增拒绝条件（只在能读到任务记录时生效）。
 *
 * @param {object} input - 输入。
 * @param {object} input.task - 目标任务记录。
 * @param {object[]} input.tasks - 全部任务。
 * @returns {{ kind: 'deny', reason: string } | undefined} 拒绝决策或放行。
 */
function evaluateTaskQuality({ task, tasks, options }) {
  try {
    const problems = [];

    // ① 建单缺验收判据。
    const acceptance = Array.isArray(task.acceptance) ? task.acceptance : [];
    if (acceptance.length === 0) {
      problems.push('建单缺**验收判据**（`acceptance` 为空）：没有判据就没法验收，也就没法结算。先用 `commander_ticket_update` 的 `acceptance` 补（字符串数组，至少 1 条，写清"怎么算做完"），再派发。');
    }

    // ② 建单缺写作用域。
    const scopes = Array.isArray(task.writeScopes) ? task.writeScopes : [];
    if (scopes.length === 0) {
      problems.push('建单缺**写作用域**（`writeScopes` 为空）：不写清楚谁改哪些路径，多路并行时必然互相覆盖。先用 `commander_ticket_update` 的 `scope` 补（路径/目录数组），再派发。');
    }

    // ③ 依赖未完成。
    const unmet = unmetDependencies(task, tasks);
    if (unmet.length > 0) {
      problems.push(`**前置依赖还没完成**：${unmet.slice(0, 6).map((dep) => `${dep.id}（${dep.state}）`).join('、')}。先让依赖收口；确实不再需要就改掉 \`deps\`，不要带依赖硬派。想提前做只读侦察就单独建一张**无 deps** 的侦察单，不要挂在这张单上。`);
    }

    // ④ 同目标去重提示：本任务排队中、对方已在跑且有 owner → 拒绝（改派对方）。
    const duplicate = duplicateObjectiveTask(task, tasks);
    if (duplicate !== undefined && task.state === 'queued' && duplicate.state === 'working' && hasOwner(duplicate)) {
      problems.push(`已经有一张**同目标的任务正在跑**：\`${duplicate.id}\`（owner：${duplicate.owner.name}）。`
        + `不要另起一个执行者干同一件事——用 \`send_message\` 给 \`${duplicate.owner.name}\` 追加要求；`
        + '确实要换人，就先让旧的那张结算或取消。');
    }

    // ⑤ 远程任务必须写「远端验收」判据（现场：远程训练/装机任务只写"改完"，验收全靠人问）。
    if (looksRemote(task) && !hasRemoteAcceptance(task)) {
      problems.push(
        '这是**远程任务**（要登录另一台机器执行/读取：ssh / 远程主机 / GPU 机器等），但验收判据里没有一条能在远端取证：'
        + '请补成「远端命令 + 期望输出/退出码」或「远端产物路径」，例如：在 remote 上跑 nvidia-smi 且退出码 0；'
        + '远端产物 /data/runs/x/model.pt 存在且大小大于 0。'
        + '只有本机"改好了"的判据不算远程任务完成；长任务还应在任务书里写明用 ssh_job 起、status/log 查。'
        + '（Git 远程仓库 / `remote.origin` / 远端分支 / 映射盘**不算**远程任务；若你确认是本机任务被误判，'
        + '**不要改写事实去规避**——按事实写，并在回复里说明误判。）',
      );
    }

    // ⑧ 分工计划：任务书必须写明「谁干、扇出几个」。
    // 现场（8ec2b056 会话，100 位小组长）：39 位（39%）一个子智能体都没派，自己跑了 4561 次 pwsh；
    // 另一位派了 34 个。原因是任务书里「可自行扇出子智能体（建议…）」只是**建议**，没人核对。
    // 所以这里要求：任务书里出现明确的扇出声明，且数量落在 0..maxFanoutPerLead 之内。
    const fanout = readFanoutPlan(task);
    const maxFanout = Number.isFinite(options?.maxFanoutPerLead) ? Math.floor(options.maxFanoutPerLead) : 4;
    // 1.87.2：0 = 不限 → 不校验扇出上限（但仍要求任务书写明分工计划）。
    const fanoutUnlimited = maxFanout === 0;
    // 只对**大任务**要求分工计划：多写作用域 / 多条验收 = 值得拆的活。
    // 单文件小改不该被这道门拦（那才是过度管理）。
    const scopeCount = Array.isArray(task?.writeScopes) ? task.writeScopes.filter((value) => typeof value === 'string' && value !== '').length : 0;
    const acceptanceCount = Array.isArray(task?.acceptance) ? task.acceptance.length : 0;
    const worthFanout = scopeCount >= 2 || acceptanceCount >= 2;
    if (worthFanout && fanout === null) {
      problems.push(
        '任务书没有**分工计划**：在 `objective` 里写一段，三选一——`自己干（单点小改）` / `不扇出` / `扇出 N 个，各自负责：…`。'
        + '数量必须带「个 / 位 / 人」（写「拆成 5 小步」这种步骤数不算扇出）。'
        + `实测：不写分工时 39% 的小组长会整包自己干（自己跑几十次 pwsh），而少数会扇出 9~34 个，两种都低效。`
        + `经验判据：单文件/单函数 → 自己干；2~${maxFanout} 个互不重叠的写作用域 → 一次扇出对应数量；`
        + `超过 ${maxFanout} 个就该拆成多张任务，而不是一个人管一大片。`,
      );
    } else if (!fanoutUnlimited && fanout > maxFanout) {
      problems.push(
        `分工计划要扇出 ${fanout} 个，超过上限 ${maxFanout}：一个人管这么多子智能体，汇报与验收会串不起来。`
        + `拆成多张任务（每张 ${maxFanout} 个以内），或让子智能体之间串行复用。`,
      );
    }

    // ⑨ 同区域并行：两张任务在同一个工作区域（公共目录前缀够深）且都在跑 → 必然互相覆盖。
    // 这是「派出的人太多导致互相覆盖」的确定性门禁：要么串行、要么显式接管（换人）。
    const active = (Array.isArray(tasks) ? tasks : [])
      .filter((row) => row !== null && typeof row === 'object')
      .filter((row) => row.id !== task.id && row.state === 'working');
    if (options?.sameAreaParallel !== true) {
      const areaDepth = Number.isFinite(options?.parallelAreaDepth) ? options.parallelAreaDepth : 2;
      for (const other of active) {
        const area = sharedWriteArea(task.writeScopes, other.writeScopes, { areaDepth });
        if (area === '') continue;
        const owner = typeof other.owner?.name === 'string' && other.owner.name !== ''
          ? other.owner.name
          : (typeof other.assignment?.ref === 'string' ? other.assignment.ref : '');
        problems.push(`**同一工作区域已经有任务在跑**：\`${other.id}\`（owner：${owner || '未记录'}），`
          + `两者都落在 \`${area}\` 下，同时跑会互相覆盖文件。`
          + `处理办法（三选一）：① 先让它收口（\`commander_ticket_update\` 结算/取消）；② 换人就用 \`commander_ticket_create\` 的 \`supersedes: "${other.id}"\` 显式接管（会把旧单标 cancelled）；③ 把本任务的 scope 收窄到独立子目录。`);
        break;
      }
    }

    // ⑩ 单会话活跃任务上限（1.68.0 起**默认关闭**）。
    //
    // 现场（session-6b630cba）：协议与团队模型都写着「并行上限由宿主
    // `subagent.maxActiveSubagents` 决定（默认 8），插件不自己压低」，
    // 但这里默认 4 的硬门禁把 `t-1046` 拦下了——**嘴上说不限、手上压到 4**。
    // 用户要求移除该限制，所以默认改为 0（不限）；只有显式配置
    // `maxActiveTasks: N`（N>0）时才生效。
    // 1.87.4：回退值与 schema 默认（6）对齐——旧值 8 是 1.87.2 之前的代码默认，
    // 留着会让"配置缺失"分支与协议文案再次对不上（1.86.0 的三层数字打架）。
    const maxActive = Number.isFinite(options?.maxActiveTasks) ? Math.floor(options.maxActiveTasks) : 6;
    if (maxActive > 0) {
      const activeCount = (Array.isArray(tasks) ? tasks : []).filter((row) => row !== null && typeof row === 'object' && row.state === 'working').length;
      if (activeCount >= maxActive) {
        problems.push(`本会话已有 ${activeCount} 张**在跑**的任务（上限 ${maxActive}）：再派人只会让几条线互相覆盖、验收也串不起来。先让已开的那几张收口/取消，再派新的；确实要并行就调大 \`maxActiveTasks\`。`);
      }
    }

    // ⑪ 最小可交付产物（1.69.0，**只提示不拒绝**）。
    //
    // 现场（8ec2b056）：执行者多数能正常跑完（395 completed），但产物没落地——
    // 同一批任务换 2-3 任执行者、全部倒在"写全套脚本 → 跑批 → 卡住"。
    // 这里不改判据、不改状态，只把"补一句最小交付物"的建议挂到派发结果上。
    const briefGap = minimalDeliveryGap(options?.brief);

    if (problems.length === 0) {
      if (briefGap === undefined) return undefined;
      // 没有硬问题，但有软建议：返回一条**不拦**的提示（kind: advise）。
      return { kind: 'advise', reason: `⚠️ ${briefGap.hint}` };
    }
    return {
      kind: 'deny',
      reason: [
        `任务 \`${task.id}\` 还不能派发：`,
        ...problems.map((line, index) => `${index + 1}. ${line}`),
        ...(briefGap === undefined ? [] : ['', `⚠️ 另外：${briefGap.hint}`]),
        '',
        '⚠️ 补齐后用原来的工具重试；不要绕过门禁换通道。',
        '⚠️ 判据与事实不符时（例如只是 Git 远程仓库 / 远端分支），**不要改写事实表述去规避**——按事实写，并在回复里说明是哪条判据误判。',
      ].join('\n'),
    };
  } catch {
    return undefined;
  }
}

/**
 * Team 通道的任务板投影检查（缺投影时尽力自愈补建）。
 *
 * @param {object} input - 输入。
 * @param {string} input.name - 工具名。
 * @param {unknown} input.args - 工具参数。
 * @param {boolean | undefined} input.requireTeamTask - 是否要求有效投影。
 * @param {boolean | undefined} input.requireTeamTaskMarker - 是否要求 `[task:task-N]` 标记。
 * @param {{ getTask: (taskId: string) => object | undefined } | undefined} input.teamBoard - 任务板适配器。
 * @param {((agent: unknown, task: object) => Promise<string | undefined>) | undefined} input.ensureTeamTask - 补建钩子。
 * @param {unknown} input.agent - 发起派发的 agent。
 * @param {string} input.taskId - 任务 id。
 * @param {object | undefined} input.taskRecord - 任务记录（可能读不到）。
 * @returns {Promise<{ kind: 'deny', reason: string } | undefined>} 拒绝决策或放行。
 */
async function checkTeamTask({
  name,
  args,
  requireTeamTask,
  requireTeamTaskMarker,
  teamBoard,
  ensureTeamTask,
  agent,
  taskId,
  taskRecord,
}) {
  if (name !== 'subagent' && name !== 'subagent_fork') return undefined;
  if (requireTeamTask === false) return undefined;
  if (teamBoard === undefined) return undefined;

  const mapped = taskRecord?.sources?.boardTaskId;
  let boardTaskId = typeof mapped === 'string' && /^task-\d+$/u.test(mapped) ? mapped : null;

  // 自愈：缺投影时**插件自己补建**，而不是让模型去触发。
  let createdNow = false;
  if (boardTaskId === null && typeof ensureTeamTask === 'function' && taskRecord !== undefined) {
    try {
      const ensured = await ensureTeamTask(agent, taskRecord);
      if (typeof ensured === 'string' && /^task-\d+$/u.test(ensured)) {
        boardTaskId = ensured;
        createdNow = true;
      }
    } catch {
      // 自愈失败 → 走下面的拒绝分支（带可执行的替代路径）。
    }
  }

  if (boardTaskId === null) {
    return {
      kind: 'deny',
      reason: [
        `任务 \`${taskId}\` 还没有共享任务板投影，Team 通道暂时不可用（插件已尝试自动补建，未成功）。`,
        '先尝试让投影重建：用 `commander_ticket_update` **只改描述字段**（title / objective / acceptance / scope，**不要带 status**），然后重新派发。',
        '仍然不行说明这个部署的任务板不可用：先只读核对产物，把情况标 `blocked` 并上报用户——**不要换通道**（workflow / 一次性专家 / Worker Session 都不是指挥官的通道）。',
        '⚠️ 不要用 `commander_ticket_update` 的 status（progress 等）来触发投影：推进状态属于小组长，指挥官调用会被层级门禁拒绝。',
        '不要重复派同一任务。',
      ].join('\n'),
    };
  }

  // 刚补建的任务一定存在且是 pending，不需要再读板校验；只有复用旧投影时才校验。
  if (!createdNow) {
    const view = teamBoard.getTask(boardTaskId);
    if (view === undefined) {
      return {
        kind: 'deny',
        reason: [
          `任务 \`${taskId}\` 的投影任务 \`${boardTaskId}\` 不存在（可能被删除）。`,
          '用 `commander_ticket_update` **只改描述字段**（不带 status）让它重建，再重新派发；',
          '仍然不行就把情况标 `blocked` 上报用户——**不要换通道**。不要用 status 触发（会被层级门禁拒绝）。',
        ].join('\n'),
      };
    }
    if (view.status === 'completed' || view.status === 'deleted') {
      return {
        kind: 'deny',
        reason: [
          `任务 \`${taskId}\` 的投影任务 \`${boardTaskId}\` 已结束（${view.status}），不能再往这张任务派小组长。`,
          '需要继续就新建任务，并在计划里说明为什么重开。',
        ].join('\n'),
      };
    }
  }

  if (requireTeamTaskMarker === true) {
    const marker = taskFromDispatchArgs(args);
    if (marker === undefined) {
      return {
        kind: 'deny',
        reason: [
          'Team 通道派发必须在 prompt 首行带 `[task:task-N]`（任务 id 见 `commander_ticket_create` 返回的投影任务）。',
          `本任务的投影是 \`${boardTaskId}\`；把它写进 prompt，例如 \`[ticket:${taskId}] [task:${boardTaskId}]\`。`,
          '不要重试本工具。',
        ].join('\n'),
      };
    }
    if (marker !== boardTaskId) {
      return {
        kind: 'deny',
        reason: [
          `prompt 里的 \`[task:${marker}]\` 与这张任务的投影（\`${boardTaskId}\`）不一致。`,
          `改用 \`[task:${boardTaskId}]\`，或先调用 \`commander_ticket_update\` 重建投影。`,
          '不要重试本工具。',
        ].join('\n'),
      };
    }
  }

  return undefined;
}

/** 任务是否有 owner 名。 */
function hasOwner(task) {
  return typeof task?.owner?.name === 'string' && task.owner.name !== '';
}

/**
 * objective 归一化：trim + 折叠空白 + 小写。
 *
 * @param {string} text - 原文。
 * @returns {string} 归一化结果。
 */
function normalizeObjective(text) {
  return String(text ?? '').trim().replace(/\s+/gu, ' ').toLowerCase();
}

/** 从 agent 读会话 id；读不到返回 undefined。 */
export function sessionIdOf(agent) {
  try {
    const id = agent?.session?.id;
    if (typeof id !== 'string' || id.trim() === '') return undefined;
    return id;
  } catch {
    return undefined;
  }
}

/** 供工具描述复用：一段简短的授权说明。 */
export const MANDATE_NOTE = '派发前必须已有用户确认的计划（`ask_user_question` 的问题 id = `commander-plan`），且每次派发都带任务 id。';
