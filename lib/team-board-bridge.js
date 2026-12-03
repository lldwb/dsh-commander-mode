/**
 * 任务 → Agent Teams 共享任务板的**投影器**（9.0.0，接续 8.x 的工单投影）。
 *
 * ## 它解决什么
 *
 * 任务登记册是权威（跨会话 JSON、门禁的同步数据源），但用户在「智能体团队」面板里看不到
 * 它。这一层把每个任务**确定性**地镜像成任务板上的一张任务：登记册继续负责状态/验收/
 * 证据，任务板负责"一块看得见的板"。
 *
 * ## 三条铁律
 *
 * 1. **单向**：只从登记册流向任务板；板上的改动不回写（协议要求改进度用
 *    `commander_ticket_update`，板侧的漂移由 `lib/task-sources.js` 的
 *    `reconcileWithBoard()` 统一对账 —— 那是监督器的事，不是本文件的事）。
 * 2. **尽力而为**：任何一步失败都只记日志、返回 `undefined`，**绝不向调用方抛错** ——
 *    投影坏掉不能影响工具调用、门禁与派发本身。
 * 3. **零硬依赖**：`ctx.get('agentTeams')` 不存在 / 当前 agent 不是成员 / 方法缺失
 *    → 全部 no-op。
 *
 * ## 为什么板上的状态只有 4 个
 *
 * 随附包的任务只有 `pending / in_progress / completed / deleted`。任务的
 * `waiting_person / blocked / failed` 在板上没有对应状态，所以：
 *
 * - 任务 status 只表达"在板上所处阶段"；
 * - **真实任务状态**写进描述的 `[commander:status=...]` 行，读板的人永远能看到真实状态。
 *
 * ## 标记为什么还叫 ticket
 *
 * 描述第一行的标记是 `[commander:ticket=t-N]`（8.x 起沿用）。9.0.0 内部改叫任务，但
 * **标记文本不变**：它出现在用户已经建好的旧任务里，协议、`task-sources.js` 的回填逻辑
 * 与用户的既有认知都依赖这个字面量。改标记等于让所有历史投影一次性失联。
 *
 * @module dsh-commander-mode/lib/team-board-bridge
 */

/** 投影标记前缀（描述第一行）。 */
export const PROJECTION_PREFIX = '[commander:ticket=';

/** 任务板上限（与随附包默认值一致，用于截断描述）。 */
export const MAX_TASK_DESCRIPTION = 16_384;

/** 描述第一行的识别正则。 */
const PROJECTION_RE = /^\[commander:ticket=(t-\d+)\]/u;

/** 合法任务 id。 */
const TASK_ID_RE = /^task-\d+$/u;

/** 我们生成的描述里一定包含的一节。 */
const ACCEPTANCE_HEADING = '## 验收判据';

/**
 * 通道取值（与任务的 `assignment.channel` 对齐）。
 *
 * `worker` 仅用于**读取旧账本迁移来的任务**（Worker Session 实现早已删除），保留只是为了
 * 把历史投影任务的描述渲染得出来。
 */
const CHANNELS = new Set(['team', 'specialist', 'one-shot', 'worker']);

/**
 * 读错误码（真实 `TeamError` 与测试替身都带 `code`；有的实现放在 `cause` 上）。
 *
 * @param {unknown} error - 错误。
 * @returns {string} 错误码；拿不到返回空串。
 */
export function teamErrorCode(error) {
  if (error === null || error === undefined || typeof error !== 'object') return '';
  const direct = error.code;
  if (typeof direct === 'string') return direct;
  const caused = error.cause;
  if (caused !== null && caused !== undefined && typeof caused === 'object' && typeof caused.code === 'string') {
    return caused.code;
  }
  return '';
}

/**
 * 这个任务是不是本插件投影出来的。
 *
 * @param {unknown} task - `agentTeams.listTasks()` 的视图。
 * @returns {boolean} 是否投影任务。
 */
export function isProjectedTask(task) {
  return task !== null
    && typeof task === 'object'
    && typeof task.description === 'string'
    && PROJECTION_RE.test(task.description);
}

/**
 * 从投影任务里读回任务 id。
 *
 * @param {unknown} task - 任务视图。
 * @returns {string | null} `t-N` 或 null。
 */
export function projectedTicketId(task) {
  if (task === null || typeof task !== 'object' || typeof task.description !== 'string') return null;
  const match = PROJECTION_RE.exec(task.description);
  return match === null ? null : match[1];
}

/**
 * 任务当前派发走的通道。
 *
 * @param {object} task - 任务记录。
 * @returns {'team'|'specialist'|'one-shot'|'worker'|'none'} 通道。
 */
export function channelOf(task) {
  const channel = task?.assignment?.channel;
  return CHANNELS.has(channel) ? channel : 'none';
}

/**
 * 「执行者」那一段的文案。
 *
 * @param {object} task - 任务记录。
 * @param {string} channel - `channelOf()` 的结果。
 * @returns {string} 一行文案。
 */
function executorLine(task, channel) {
  const ref = typeof task?.assignment?.ref === 'string' && task.assignment.ref !== '' ? task.assignment.ref : '';
  const toolName = typeof task?.assignment?.toolName === 'string' && task.assignment.toolName !== ''
    ? task.assignment.toolName
    : '未知工具';
  const ownerName = typeof task?.owner?.name === 'string' && task.owner.name !== '' ? task.owner.name : '';
  const who = ownerName !== '' ? ownerName : (ref !== '' ? ref : '');
  if (channel === 'team') return `Team 通道：owner 由插件自动绑定（队友用 \`team_task_list\` 可看到自己名下的任务）${who === '' ? '' : `；当前 owner：${who}`}`;
  if (channel === 'worker') return `Worker Session（历史任务）：${who === '' ? '（未记录）' : who}`;
  if (channel === 'specialist') return `一次性 specialist：${toolName}${who === '' ? '' : `（${who}）`}`;
  if (channel === 'one-shot') return `一次性子代理：${toolName}${who === '' ? '' : `（${who}）`}`;
  return '未指派';
}

/**
 * 纯函数：把写作用域清洗成**合法的工作区相对路径**。
 *
 * 运行时 `agentTeams.createTask()` 对 `writeScopes` 的校验是：把 `\` 换成 `/`、去掉前导 `./`
 * 与尾随 `/` 之后，**不能以 `/` 开头、不能是 `E:` 这种盘符开头、不能有空段 / `.` / `..` 段**。
 * 而任务的写作用域经常是 Windows 绝对路径（`E:\repo\src`）——原样透传会让 createTask 抛
 * `TEAM_INVALID_WRITE_SCOPE`，投影静默失败，Team 通道被派发门禁挡死。
 *
 * 所以这里**只保留合法的相对路径**，绝对路径一律丢弃：`writeScopes` 只是 advisory
 * （板上"写作用域重叠"提示用），任务本身仍保留完整写作用域，描述里也有背景说明。
 *
 * @param {unknown} scopes - 写作用域（任意值）。
 * @param {number} [limit] - 最多保留多少条（默认 40）。
 * @returns {string[]} 清洗后的相对路径（去重、保序）。
 */
export function sanitizeWriteScopes(scopes, limit = 40) {
  const out = [];
  const seen = new Set();
  const cap = Number.isSafeInteger(limit) && limit > 0 ? limit : 40;
  for (const raw of Array.isArray(scopes) ? scopes : []) {
    const text = String(raw ?? '').trim();
    if (text === '') continue;
    const normalized = text.replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/+$/u, '');
    if (normalized === '') continue;
    if (normalized.startsWith('/')) continue;
    if (/^[a-z]:/iu.test(normalized)) continue;
    const segments = normalized.split('/');
    if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * 纯函数：任务 → 任务板内容。
 *
 * @param {object} task - 任务记录（含 title/objective/acceptance/writeScopes/state）。
 * @returns {{ subject: string, description: string, writeScopes: string[], channel: string, status: string }} 内容。
 */
export function projectContent(task) {
  const title = String(task?.title ?? '').trim();
  const state = String(task?.state ?? 'queued');
  const channel = channelOf(task);
  const objective = String(task?.objective ?? '').trim();
  const acceptance = (Array.isArray(task?.acceptance) ? task.acceptance : [])
    .map((item) => (typeof item === 'string' ? item : (typeof item?.text === 'string' ? item.text : '')))
    .map((item) => item.trim())
    .filter((item) => item !== '');
  const nextAction = typeof task?.nextAction === 'string' ? task.nextAction.trim() : '';
  const deps = Array.isArray(task?.deps) && task.deps.length > 0 ? task.deps.map(String) : [];
  const lines = [
    `${PROJECTION_PREFIX}${String(task?.id ?? '')}]`,
    `[commander:channel=${channel}]`,
    `[commander:status=${state}]`,
    '',
    objective === '' ? '（无背景说明）' : objective,
    '',
    ACCEPTANCE_HEADING,
    ...(acceptance.length > 0 ? acceptance.map((item) => `- ${item}`) : ['- （未填写）']),
    ...(nextAction === '' ? [] : ['', '## 下一步', nextAction]),
    ...(deps.length === 0 ? [] : ['', '## 依赖', ...deps.map((id) => `- ${id}`)]),
    '',
    '## 执行者',
    executorLine(task, channel),
  ];
  return {
    subject: (title === '' ? '未命名任务' : title).slice(0, 200),
    description: lines.join('\n').slice(0, MAX_TASK_DESCRIPTION),
    writeScopes: sanitizeWriteScopes(task?.writeScopes ?? task?.scope),
    channel,
    status: state,
  };
}

/**
 * 计算描述该怎么写。
 *
 * - 描述为空 → 用完整模板；
 * - 描述已是**我们生成的**（有标记且有验收判据节）→ 全量刷新（让 objective/acceptance 的修改生效）；
 * - 描述是**收养来的**（有标记但没有我们的验收节）→ 只刷新前三行标记，保留正文；
 * - 描述不是投影（模型自己建的）→ 标记插到最前，保留正文。
 *
 * @param {string} current - 当前描述。
 * @param {{ description: string, channel: string, status: string }} content - `projectContent()` 结果。
 * @param {string} taskId - 任务 id。
 * @returns {string} 新描述。
 */
export function mergeDescription(current, content, taskId) {
  if (typeof current !== 'string' || current === '') return content.description;
  const header = `${PROJECTION_PREFIX}${taskId}]\n[commander:channel=${content.channel}]\n[commander:status=${content.status}]`;
  if (!current.startsWith(PROJECTION_PREFIX)) {
    return `${header}\n\n${current}`.slice(0, MAX_TASK_DESCRIPTION);
  }
  if (current.includes(ACCEPTANCE_HEADING)) return content.description;
  const body = current.replace(/^(?:\[commander:[^\]]*\]\n)+/u, '').replace(/^\n+/u, '');
  return `${header}\n\n${body}`.slice(0, MAX_TASK_DESCRIPTION);
}

/**
 * 任务描述里是否提到了某个任务（收养旧任务用）。
 *
 * @param {string} description - 描述。
 * @param {string} taskId - `t-N`。
 * @returns {boolean} 是否提到。
 */
function mentionsTask(description, taskId) {
  if (typeof description !== 'string' || description === '') return false;
  if (description.includes(`[commander:ticket:${taskId}]`) || description.includes(`[ticket:${taskId}]`)) return true;
  const escaped = taskId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(?:任务|工单)\\s*${escaped}(?![0-9])`, 'u').test(description);
}

/**
 * 创建投影器。
 *
 * @param {object} deps - 依赖。
 * @param {() => object | undefined} deps.getService - 取任意可选服务（`ctx.get`）。
 * @param {object} [deps.logger] - Cordis logger。
 * @returns {object} 投影器 API（`available` / `readTask` / `createProjection` / `syncProjection` / `bindOwner`）。
 */
export function createTeamBoardBridge({ getService, logger } = {}) {
  /** 1.78.0：`warnOnce` 的去重集合（每个 key 每进程只告警一次）。 */
  const warnedKeys = new Set();

  /** 只在 debug 记失败：投影失败是预期内的降级路径。 */
  const debug = (message, ...args) => {
    try {
      logger?.debug?.(message, ...args);
    } catch {
      // logger 自己出错也不能影响调用方。
    }
  };

  /**
   * 投影失败时记 **warn**：投影失败不是无害的降级——派发门禁要求任务已有投影，
   * 失败原因（尤其是 `TEAM_INVALID_WRITE_SCOPE` 这类参数错误）必须能在日志里看到。
   *
   * @param {string} what - 失败动作。
   * @param {unknown} error - 原始错误。
   * @returns {void}
   */
  const warnFailure = (what, error) => {
    try {
      const code = teamErrorCode(error);
      logger?.warn?.('commander-mode: %s共享任务板投影失败（%s）：%o', what, code === '' ? 'unknown' : code, error);
    } catch {
      // logger 自己出错也不能影响调用方。
    }
  };

  /**
   * 去重告警（1.78.0）：同一个 key 每个进程只记一次。
   * 为什么需要：投影路径每回合都会走，`isEnabled !== true` 这类"配置性"原因若每条都告警，
   * 会把日志刷成噪音（本工作区有过 98 次误报刷屏、25 次掐断锁死会话的教训）。
   * 去重后既保留了可诊断性，又不会淹没其它信息。
   *
   * @param {string} key - 去重键。
   * @param {string} message - 告警正文。
   * @returns {void}
   */
  const warnOnce = (key, message) => {
    try {
      if (warnedKeys.has(key)) return;
      warnedKeys.add(key);
      logger?.warn?.('commander-mode: %s', message);
    } catch {
      // logger 自己出错也不能影响调用方。
    }
  };

  /**
   * 取可用的 `agentTeams` 服务（方法齐全 + 当前会话的 Team 模式已开启）。
   *
   * @param {object} agent - 调用方 agent。
   * @returns {object | undefined} 服务实例；不可用时 undefined。
   */
  const available = (agent) => {
    let service;
    try {
      service = typeof getService === 'function' ? getService('agentTeams') : undefined;
    } catch {
      return undefined;
    }
    if (service === null || service === undefined || typeof service !== 'object') return undefined;
    try {
      // 1.78.0：**Team 模式没开时要说出来**，不要静默返回 undefined。
      // 现场（session-8ec2b056）：`t-1152` 的投影一直建不出来，而 bridge 全程无日志，
      // 指挥官只能推断"投影坏了"。根因是 `isEnabled` 判据要求
      // `stateOf(root.session).enabled === true`，默认却是 false——不告警就永远查不到。
      if (typeof service.isEnabled === 'function' && service.isEnabled(agent) !== true) {
        warnOnce('team-disabled', '共享任务板投影被跳过：本会话的 Team 模式未开启（`agentTeams.isEnabled !== true`）。'
          + '指挥者模式应在 agent 创建时自动开启（1.78.0）；若仍出现本条，请检查 `agent-team` 行是否被禁用。');
        return undefined;
      }
    } catch (error) {
      warnOnce('team-isEnabled-threw', `读取 Team 模式状态失败，投影跳过：${String(error).slice(0, 160)}`);
      return undefined;
    }
    for (const method of ['createTask', 'getTask', 'listTasks', 'updateTask']) {
      if (typeof service[method] !== 'function') return undefined;
    }
    return service;
  };

  /**
   * 安全读一个任务（不存在/已删返回 undefined）。
   *
   * @param {object} service - `agentTeams` 服务。
   * @param {object} agent - 调用方 agent。
   * @param {string} taskId - `task-N`。
   * @returns {object | undefined} 任务视图。
   */
  const readTask = (service, agent, taskId) => {
    try {
      return service.getTask(agent, taskId);
    } catch (error) {
      const code = teamErrorCode(error);
      if (code === 'TEAM_TASK_NOT_FOUND' || code === 'TEAM_TASK_DELETED') return undefined;
      throw error;
    }
  };

  /**
   * 安全列任务。
   *
   * @param {object} service - 服务。
   * @param {object} agent - agent。
   * @returns {object[]} 任务视图数组（失败为空数组）。
   */
  const listTasks = (service, agent) => {
    try {
      const tasks = service.listTasks(agent);
      return Array.isArray(tasks) ? tasks : [];
    } catch (error) {
      debug('commander-mode: 读取任务板失败：%o', error);
      return [];
    }
  };

  /**
   * CAS 更新，遇到 `TEAM_TASK_STALE_REVISION` 重读重试一次；其余错误直接放弃。
   *
   * @param {object} service - 服务。
   * @param {object} agent - agent。
   * @param {string} taskId - 任务 id。
   * @param {(view: object) => object} buildRequest - 根据最新视图构造 update 请求。
   * @returns {Promise<object | undefined>} 新视图；失败 undefined。
   */
  const safeUpdate = async (service, agent, taskId, buildRequest) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const view = readTask(service, agent, taskId);
      if (view === undefined) return undefined;
      try {
        // 服务端要求每次变更带 expectedRevision（CAS）；调用方可以用 buildRequest 覆盖。
        return await service.updateTask(agent, { taskId, expectedRevision: view.revision, ...buildRequest(view) });
      } catch (error) {
        const code = teamErrorCode(error);
        if (code === 'TEAM_TASK_STALE_REVISION' && attempt === 0) continue;
        warnFailure(`更新任务 ${taskId} `, error);
        return undefined;
      }
    }
    return undefined;
  };

  /**
   * 收养已存在的任务（模型按旧协议自己建的）或新建一个。
   *
   * @param {object} service - 服务。
   * @param {object} agent - agent。
   * @param {object} record - 任务记录。
   * @returns {Promise<{ taskId: string, task: object } | undefined>} 结果。
   */
  const adoptOrCreate = async (service, agent, record) => {
    const content = projectContent(record);
    const tasks = listTasks(service, agent);
    const own = tasks.find((task) => projectedTicketId(task) === record.id);
    if (own !== undefined) return { taskId: own.id, task: own };

    const legacy = tasks.find((task) => !isProjectedTask(task) && mentionsTask(task.description, record.id));
    if (legacy !== undefined) {
      const description = mergeDescription(legacy.description, content, record.id);
      const edited = await safeUpdate(service, agent, legacy.id, () => ({ action: 'edit', description }));
      if (edited !== undefined) return { taskId: edited.id, task: edited };
      return undefined;
    }

    try {
      const created = await service.createTask(agent, {
        subject: content.subject,
        description: content.description,
        writeScopes: content.writeScopes,
      });
      if (created === null || created === undefined || typeof created.id !== 'string') return undefined;
      return { taskId: created.id, task: created };
    } catch (error) {
      warnFailure('创建共享任务：', error);
      return undefined;
    }
  };

  /**
   * 确保任务存在：有映射就复用；被删除且任务未结束则重建。
   *
   * @param {object} service - 服务。
   * @param {object} agent - agent。
   * @param {object} record - 任务记录。
   * @returns {Promise<{ taskId: string, task: object } | undefined>} 结果。
   */
  const ensureTask = async (service, agent, record) => {
    const mapped = typeof record.sources?.boardTaskId === 'string' && TASK_ID_RE.test(record.sources.boardTaskId)
      ? record.sources.boardTaskId
      : undefined;
    if (mapped !== undefined) {
      const view = readTask(service, agent, mapped);
      if (view !== undefined && view.status !== 'deleted') return { taskId: mapped, task: view };
      // 任务被删除：终态任务不再重建（避免复活已结束的活）。
      const terminal = record.state === 'done' || record.state === 'cancelled';
      if (terminal) return undefined;
    }
    return await adoptOrCreate(service, agent, record);
  };

  /**
   * 把任务 status 推到与登记册一致（只能表达 4 个状态，其余靠描述 marker）。
   *
   * @param {object} service - 服务。
   * @param {object} agent - agent。
   * @param {object} record - 任务记录。
   * @param {object} view - 当前任务视图。
   * @returns {Promise<object | undefined>} 更新后的视图；任务应被删除/无法处理时 undefined。
   */
  const applyStatus = async (service, agent, record, view) => {
    if (record.state === 'cancelled') {
      if (view.status === 'deleted') return undefined;
      // 删除失败（例如还有依赖者）不重试；登记册侧仍是权威。
      return (await safeUpdate(service, agent, view.id, () => ({ action: 'delete' }))) ?? view;
    }
    if (record.state === 'done') {
      if (view.status === 'completed') return view;
      if (view.status === 'deleted') return undefined;
      if (view.status === 'pending') {
        // 任务板要求 completed 只能从 in_progress 进入：Lead 先认领再完成。
        const claimed = await safeUpdate(service, agent, view.id, () => ({ action: 'claim' }));
        if (claimed === undefined) return view;
        return (await safeUpdate(service, agent, view.id, () => ({ action: 'complete' }))) ?? claimed;
      }
      return (await safeUpdate(service, agent, view.id, () => ({ action: 'complete' }))) ?? view;
    }
    // 非终态任务：任务已被别人标成 completed → 重开，避免板在说谎。
    if (view.status === 'completed') {
      return (await safeUpdate(service, agent, view.id, () => ({ action: 'reopen' }))) ?? view;
    }
    // 板是 pending、登记册已在 working/waiting_person → 认领，板上显示"有人在做"。
    if (view.status === 'pending' && record.state !== 'queued') {
      return (await safeUpdate(service, agent, view.id, () => ({ action: 'claim' }))) ?? view;
    }
    return view;
  };

  /**
   * 同步描述/标题/写作用域（只在变化时写，避免日志膨胀）。
   *
   * @param {object} service - 服务。
   * @param {object} agent - agent。
   * @param {object} record - 任务记录。
   * @param {object} view - 当前任务视图。
   * @returns {Promise<object | undefined>} 更新后的视图。
   */
  const applyContent = async (service, agent, record, view) => {
    const content = projectContent(record);
    const description = mergeDescription(view.description, content, record.id);
    const currentScopes = Array.isArray(view.writeScopes) ? view.writeScopes.map(String) : [];
    const sameScopes = currentScopes.length === content.writeScopes.length
      && content.writeScopes.every((scope, index) => currentScopes[index] === scope);
    if (description === view.description && view.subject === content.subject && sameScopes) return view;
    const next = await safeUpdate(service, agent, view.id, () => ({
      action: 'edit',
      subject: content.subject,
      description,
      writeScopes: content.writeScopes,
    }));
    return next ?? view;
  };

  /**
   * 把一个已存在的任务绑定给某个队友（Lead 权限的 reassign）。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {object} record - 任务记录（需已有 `sources.boardTaskId`）。
   * @param {string} ownerName - 队友名（`subagent` 返回的 name）。
   * @returns {Promise<object | undefined>} 任务视图；跳过/失败时 undefined。
   */
  const bindOwner = async (agent, record, ownerName) => {
    try {
      if (typeof ownerName !== 'string' || ownerName.trim() === '') return undefined;
      const service = available(agent);
      if (service === undefined) return undefined;
      const boardTaskId = record?.sources?.boardTaskId;
      if (typeof boardTaskId !== 'string' || !TASK_ID_RE.test(boardTaskId)) return undefined;
      const view = readTask(service, agent, boardTaskId);
      if (view === undefined || view.status === 'deleted' || view.status === 'completed') return undefined;
      if (view.ownerName === ownerName.trim()) return view;
      return await safeUpdate(service, agent, boardTaskId, (current) => ({
        action: 'reassign',
        expectedRevision: current.revision,
        owner: ownerName.trim(),
      }));
    } catch (error) {
      debug('commander-mode: 绑定任务 owner 失败：%o', error);
      return undefined;
    }
  };

  /**
   * 建投影（任务创建后调用一次）。已有映射时直接返回。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {object} record - 任务记录。
   * @returns {Promise<{ taskId: string, task: object } | undefined>} 任务 id 与视图。
   */
  const createProjection = async (agent, record) => {
    try {
      if (record === null || typeof record !== 'object') return undefined;
      const service = available(agent);
      if (service === undefined) return undefined;
      const mapped = record.sources?.boardTaskId;
      if (typeof mapped === 'string' && TASK_ID_RE.test(mapped)) {
        const view = readTask(service, agent, mapped);
        if (view !== undefined && view.status !== 'deleted') return { taskId: view.id, task: view };
      }
      return await adoptOrCreate(service, agent, record);
    } catch (error) {
      warnFailure('创建任务投影', error);
      return undefined;
    }
  };

  /**
   * 同步投影（任何任务变更后调用）。会自动创建缺失的任务。
   *
   * @param {object} agent - 指挥者 agent。
   * @param {object} record - 任务记录。
   * @returns {Promise<{ taskId: string, task: object } | undefined>} 任务 id 与视图。
   */
  const syncProjection = async (agent, record) => {
    try {
      if (record === null || typeof record !== 'object') return undefined;
      const service = available(agent);
      if (service === undefined) return undefined;
      let current = await ensureTask(service, agent, record);
      if (current === undefined) return undefined;
      current = { taskId: current.taskId, task: (await applyStatus(service, agent, record, current.task)) ?? current.task };
      if (current.task.status === 'deleted') return { taskId: current.taskId, task: current.task };
      const updated = await applyContent(service, agent, record, current.task);
      return { taskId: current.taskId, task: updated ?? current.task };
    } catch (error) {
      warnFailure('同步任务投影', error);
      return undefined;
    }
  };

  return {
    available,
    readTask: (agent, taskId) => {
      const service = available(agent);
      if (service === undefined) return undefined;
      try {
        return readTask(service, agent, taskId);
      } catch (error) {
        debug('commander-mode: 读取投影任务失败：%o', error);
        return undefined;
      }
    },
    createProjection,
    syncProjection,
    bindOwner,
  };
}
