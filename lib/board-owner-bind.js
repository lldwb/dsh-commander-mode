/**
 * 「派发即认主」——把官方团队任务板的 owner 在**派发成功那一刻**绑到目标小组长。
 *
 * ## 为什么需要它（3.0.0 迁移丢的能力）
 *
 * 2.x 的自建工单账本有 `ledger.setOwner()` + `bindOwnerSession()`：`subagent` / `send_message`
 * 派发时自动把 owner 记到目标执行者名下（当时叫「派发即认主」，见旧版 guard 文案）。
 * 3.0.0 把任务跟进整体切到官方 `agent-team` 任务板，**这套自动绑定没有重新实现**，只留下
 * 协议文字「建任务后立刻用 `team_task_update reassign` 指派 owner」——而 `reassign` 又被本插件
 * 的 pre-execute 硬拒绝（它要解析 owner 名字到 session id，会遍历子树，实测 p50 35 秒）。
 *
 * 结果（现场 `session-226682a2`，seq 29759–29766）：
 * - 指挥官建的 `task-146` / `task-147` **没有 owner**（`team_task_create` 本身没有 owner 字段）；
 * - 它尝试 `reassign` 两次，被自己插件的门禁拒绝；
 * - 最后它说「那我就不改 owner 了，任务板只记状态」——板子从此不再更新。
 *
 * ## 怎么绑
 *
 * 1. 任务书（`subagent` 的 prompt / `send_message` 的 message）里必须带团队任务 id
 *    `[task:task-N]`（协议要求；时间线 id 是 `t-...`，不会混淆）；
 * 2. 工具成功后，用插件自己的**直属下级快照**把目标名字解析成 session id（O(1)，
 *    不走运行时的 `resolveName` 子树遍历）；
 * 3. 调官方 `agentTeams.updateTask(agent, { action: 'reassign', owner: sessionId })`——
 *    这是服务层直接调用，不经过 `tools/pre-execute` 的 reassign 门禁。
 *
 * 失败一律静默（记 debug）：绑不上最多是"owner 空着、让小组长自己 claim"，绝不能让派发失败。
 *
 * @module dsh-commander-mode/lib/board-owner-bind
 */

/** 会派活给小组长的工具。 */
export const DISPATCH_TOOLS = Object.freeze(['subagent', 'subagent_fork', 'send_message']);

/** 团队任务 id 的形态（官方 `task-N`；时间线是 `t-N`，不匹配）。 */
const TASK_ID_PATTERNS = Object.freeze([
  /\[task:(task-\d+)\]/iu,
  /\b(task-\d+)\b/iu,
]);

/**
 * 解析工具参数（可能是 JSON 字符串或对象）。
 *
 * @param {unknown} raw - `exec.arguments`。
 * @returns {Record<string, unknown>} 参数对象；解析失败返回空对象。
 */
export function parseToolArguments(raw) {
  if (raw !== null && typeof raw === 'object') return /** @type {Record<string, unknown>} */ (raw);
  if (typeof raw !== 'string' || raw.trim() === '') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * 从任务书文本里取团队任务 id。
 *
 * 优先认 `[task:task-N]` 这种显式标记；没有时退回正文里第一个 `task-N`
 * （指挥官常把 id 写在"任务：task-146"里）。
 *
 * @param {unknown} text - 任务书 / 消息正文。
 * @returns {string | undefined} `task-N`；没有返回 undefined。
 */
export function extractTeamTaskId(text) {
  if (typeof text !== 'string' || text === '') return undefined;
  for (const pattern of TASK_ID_PATTERNS) {
    const match = text.match(pattern);
    if (match !== null && typeof match[1] === 'string') return match[1].toLowerCase();
  }
  return undefined;
}

/**
 * 从 `team_task_create` 的工具结果里取新建任务的 id。
 *
 * 工具结果在不同运行时里可能是 `{ content: [text] }`、`{ message: { content: [...] } }`、
 * 字符串或已经解析好的对象；统一按"拼成文本 → 找 `"id":"task-N"` / 第一个 `task-N`"处理。
 *
 * @param {unknown} result - `tools/post-execute` 的结果。
 * @returns {string | undefined} `task-N`；取不到返回 undefined。
 */
export function extractCreatedTaskId(result) {
  if (result === null || result === undefined) return undefined;
  const parts = [];
  const pushContent = (content) => {
    if (typeof content === 'string') {
      parts.push(content);
      return;
    }
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (block === null || typeof block !== 'object') continue;
      if (typeof block.text === 'string') parts.push(block.text);
    }
  };
  pushContent(result?.content);
  pushContent(result?.message?.content);
  if (typeof result === 'string') parts.push(result);
  else {
    if (typeof result?.id === 'string') parts.push(result.id);
    try {
      parts.push(JSON.stringify(result));
    } catch {
      // 循环引用等异常忽略：下面仍可凭 content 文本判断。
    }
  }
  const text = parts.join('\n');
  const explicit = text.match(/"id"\s*:\s*"(task-\d+)"/iu);
  if (explicit !== null) return explicit[1].toLowerCase();
  return extractTeamTaskId(text);
}

/**
 * 取这次派发的目标名字（`subagent` 用 `name`，`send_message` 用 `agent`）。
 *
 * @param {string} tool - 工具名。
 * @param {Record<string, unknown>} args - 参数。
 * @returns {string} 目标名字；没有返回空串。
 */
export function dispatchTargetName(tool, args) {
  const raw = tool === 'send_message' ? args?.agent : args?.name;
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * 在直属下级行里按名字找 session id。
 *
 * 行的名字可能是 `reviewer` 或相对根的完整路径 `lead-a/worker`；派发用的是单段名字，
 * 所以同时比较完整名、最后一段与 id。只匹配直属行（调用方只传直属快照）。
 *
 * @param {{ id?: string, name?: string }[]} rows - 直属下级行。
 * @param {string} target - 派发目标名。
 * @returns {{ id: string, name: string } | undefined} 命中行。
 */
export function matchChildByName(rows, target) {
  const wanted = typeof target === 'string' ? target.trim() : '';
  if (wanted === '') return undefined;
  const list = Array.isArray(rows) ? rows : [];
  for (const row of list) {
    if (row === null || typeof row !== 'object') continue;
    const id = typeof row.id === 'string' ? row.id : '';
    const name = typeof row.name === 'string' ? row.name : '';
    if (id === '') continue;
    if (name === wanted || name.split('/').pop() === wanted || id === wanted) return { id, name };
  }
  return undefined;
}

/**
 * 派发成功后把任务 owner 绑到目标小组长（失败静默）。
 *
 * @param {object} input - 参数。
 * @param {object} input.agent - 指挥官 agent。
 * @param {string} input.tool - 工具名。
 * @param {unknown} input.args - 工具参数（字符串或对象）。
 * @param {{ isError?: boolean }} [input.result] - 工具结果（失败不绑）。
 * @param {object | undefined} input.agentTeams - `ctx.get('agentTeams')`。
 * @param {() => Promise<{ id: string, name: string }[]>} input.readRows - 读直属下级快照。
 * @param {string} [input.fallbackTaskId] - 任务书里没写 id 时的兜底（调用方保证只有一个候选）。
 * @param {(ms: number) => Promise<void>} [input.delay] - 重试等待（测试注入）。
 * @param {number} [input.attempts] - 读快照的次数（默认 3）。
 * @param {object} [input.logger] - 日志器。
 * @returns {Promise<{ bound: boolean, reason: string, taskId?: string, owner?: string }>} 结果（不抛）。
 */
export async function bindTaskOwnerOnDispatch({
  agent,
  tool,
  args,
  result,
  agentTeams,
  readRows,
  fallbackTaskId,
  delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
  attempts = 3,
  logger,
} = {}) {
  const fail = (reason, extra = {}) => ({ bound: false, reason, ...extra });
  try {
    if (!DISPATCH_TOOLS.includes(tool)) return fail('not-a-dispatch-tool');
    if (result?.isError === true) return fail('dispatch-failed');
    if (agent === undefined || agent === null) return fail('no-agent');
    if (agentTeams === undefined || agentTeams === null) return fail('service-unavailable');
    if (typeof agentTeams.getTask !== 'function' || typeof agentTeams.updateTask !== 'function') {
      return fail('service-unavailable');
    }
    const parsed = parseToolArguments(args);
    const explicitTaskId = extractTeamTaskId(parsed?.prompt ?? parsed?.message);
    const fallback = typeof fallbackTaskId === 'string' && /^task-\d+$/iu.test(fallbackTaskId)
      ? fallbackTaskId.toLowerCase()
      : undefined;
    const taskId = explicitTaskId ?? fallback;
    if (taskId === undefined) return fail('no-task-id');
    const target = dispatchTargetName(tool, parsed);
    if (target === '') return fail('no-target', { taskId });

    let task;
    try {
      task = agentTeams.getTask(agent, taskId);
    } catch {
      return fail('task-unavailable', { taskId });
    }
    if (task === undefined || task === null) return fail('task-unavailable', { taskId });
    if (typeof task.ownerId === 'string' && task.ownerId !== '') {
      return fail('already-owned', { taskId });
    }

    let child;
    const tries = Number.isFinite(attempts) && attempts > 0 ? Math.floor(attempts) : 1;
    for (let attempt = 0; attempt < tries && child === undefined; attempt += 1) {
      try {
        const rows = await readRows();
        child = matchChildByName(rows, target);
      } catch (error) {
        logger?.debug?.('commander-mode: 派发认主读下级快照失败（重试）：%o', error);
      }
      if (child === undefined && attempt + 1 < tries) await delay(attempt === 0 ? 0 : 400);
    }
    if (child === undefined) return fail('child-not-found', { taskId });

    try {
      await agentTeams.updateTask(agent, {
        taskId,
        expectedRevision: task.revision,
        action: 'reassign',
        owner: child.id,
      });
    } catch (error) {
      logger?.debug?.('commander-mode: 派发认主写任务板失败（忽略）：%o', error);
      return fail('update-failed', { taskId, owner: child.id });
    }
    logger?.info?.('commander-mode: 派发即认主：%s → owner=%s（%s）', taskId, target, child.id);
    return { bound: true, reason: 'bound', taskId, owner: child.id };
  } catch (error) {
    logger?.debug?.('commander-mode: 派发认主异常（忽略）：%o', error);
    return fail('failed');
  }
}
