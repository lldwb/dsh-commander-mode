/**
 * 时间线**计划事实源**（2.1.0）。
 *
 * ## 它取代了什么
 *
 * 9.0.0 起，本插件把「计划清单」当事实源之一：`todo_write` 成功后记一份快照到监督器的
 * 事实源缓存（`noteTodoWrite` → `cache.set('todo')`），`collectSources()` 读它。
 *
 * 问题有两个：
 *
 * 1. **它是会话内的易失缓存**：只活在监督器 entry 里，重启 / 进程级重建就没了；而模型
 *    真正写过的计划在**时间线**里——它落 Session 日志（`plugin:timeline/*` 记录），跨回合、
 *    跨压缩、跨重启都在。
 * 2. **同一件事有两个账本**：`todo_write` 与 `timeline_*` 都在表达"计划与进度"，口径一旦
 *    并存，模型按多数走，两套都会漂移（真实教训：长会话里 `todo_write` 只调了 5 次，清单
 *    停在 +61 分钟不动，任务板却一直在动）。
 *
 * 所以 2.1.0 把计划事实源**换成时间线**：`todo_write` 从 preset 能力行里移除，计划与进度
 * 只由 `timeline_*` 五件表达；本模块把时间线的只读状态归一化成一份**计划快照**，供
 * 监督器 / 事实源 / 运行时上下文 / 续跑判定共用。
 *
 * ## 运行时契约（读源码确认，0.3.0-rc.1）
 *
 * - 服务名 `timeline`，由 `@deepseek-ai/dsh-timeline` 的 `TimelineStorage extends Service('timeline')`
 *   注册；本插件用 `ctx.inject(['timeline'], …)` 或 `ctx.get('timeline')` 取。
 * - 公开只读方法：`available(session)`（该会话是否可写时间线：活会话 + 有持久化）、
 *   `stateOf(session)`（只读投影状态，含 `view.trees` / `view.activeTreeId` /
 *   `view.annotations`）。**`edit()` 是客户端维护型入口，插件不调用**——模型的写路径是
 *   `timeline_*` 工具，本插件只读。
 * - 任务状态取值：`pending` / `active` / `paused` / `blocked` / `done` / `retired`；
 *   优先级 `P0..P3` 或 `null`；`done` 是 `[已完成权重, 总权重]` 二元组。
 *
 * ## 三条硬约束
 *
 * - **绝不抛错**：服务缺失、`available()` 为假、`stateOf()` 抛错，都降级成
 *   `{ available: false, reason }`，调用方退回 todo 快照；绝不让插件激活失败。
 * - **不写时间线**：本模块只有读；写由模型通过 `timeline_*` 工具做（那是它自己的账本）。
 * - **节流**：`stateOf()` 是投影读（本身不慢），但运行时上下文每步都会渲染，且监督器每
 *   30 秒 tick 一次。按 `sessionId` 缓存 `ttlMs`（默认 15 秒），时间线工具写入后由调用方
 *   `invalidate()`，既保证"刚写完就能读到"，又不在热路径反复读大状态。
 *
 * @module dsh-commander-mode/lib/timeline-source
 */

/** 时间线工具名（判断"这次工具调用会改计划"用；与运行时注册的五个一致）。 */
export const TIMELINE_TOOL_NAMES = Object.freeze([
  'timeline_tree',
  'timeline_tasks',
  'timeline_pull',
  'timeline_read',
  'timeline_reply',
]);

/** 计划来源标记（快照里的 `source` 字段）。 */
export const PLAN_SOURCE = Object.freeze({
  TIMELINE: 'timeline',
  TODO: 'todo',
  NONE: 'none',
});

/** 默认节流窗口（毫秒）。 */
export const DEFAULT_PLAN_TTL_MS = 15_000;

/** 时间线任务状态（与 `records.ts` 的 `statuses` 一致）。 */
const TIMELINE_STATUSES = Object.freeze(['pending', 'active', 'paused', 'blocked', 'done', 'retired']);

/** 参与"未完成"统计的状态（`retired` 是被删除/回收，不算活任务）。 */
const OPEN_STATUSES = Object.freeze(['pending', 'active', 'paused', 'blocked']);

/**
 * 是否为本插件认识的时间线工具名。
 *
 * @param {unknown} name - 工具名。
 * @returns {boolean} 是否是时间线工具。
 */
export function isTimelineTool(name) {
  return typeof name === 'string' && TIMELINE_TOOL_NAMES.includes(name);
}

/**
 * 空快照（`source: none`）。
 *
 * @param {object} [options] - 参数。
 * @param {string} [options.reason] - 为什么没有计划。
 * @param {string} [options.sessionId] - 会话 id。
 * @param {number} [options.at] - 时间戳。
 * @returns {object} 计划快照。
 */
export function emptyPlan({ reason = '', sessionId = '', at = 0 } = {}) {
  return {
    source: PLAN_SOURCE.NONE,
    available: null,
    reason,
    sessionId,
    at,
    ageMs: 0,
    cached: false,
    activeTreeId: null,
    trees: [],
    counts: { trees: 0, total: 0, done: 0, unfinished: 0, active: 0, blocked: 0, paused: 0, pending: 0 },
    openAnnotations: 0,
    items: [],
    hasPlan: false,
    nextAction: '',
  };
}

/**
 * 不可用快照：明确 `available: false`（`emptyPlan()` 的 `null` 是"还不知道"，两者语义不同）。
 *
 * 消费方靠 `available === false` 判断"这条路走不通、要退回 todo"，所以不能留 `null`：
 * `null` 会让 `renderPlanContext` 走"未知"分支（不注入），而"服务缺失"其实有确定的说法。
 *
 * @param {string} reason - 原因码。
 * @param {string} sessionId - 会话 id。
 * @param {number} at - 时间戳。
 * @returns {object} 计划快照。
 */
function unavailablePlan(reason, sessionId, at) {
  return { ...emptyPlan({ reason, sessionId, at }), available: false };
}

/**
 * 归一化一个时间线任务。
 *
 * @param {object} task - `tree.tasks[]` 的一项。
 * @returns {object | undefined} 归一化任务；形状不合法时 `undefined`。
 */
function normalizeTask(task) {
  if (task === null || typeof task !== 'object') return undefined;
  const id = typeof task.id === 'string' ? task.id : '';
  if (id === '') return undefined;
  const status = TIMELINE_STATUSES.includes(task.status) ? task.status : 'pending';
  const done = Array.isArray(task.done) && task.done.length === 2
    && Number.isFinite(Number(task.done[0])) && Number.isFinite(Number(task.done[1]))
    ? [Number(task.done[0]), Number(task.done[1])]
    : [0, 1];
  const total = done[1] > 0 ? done[1] : 1;
  const parent = typeof task.parent === 'string' && task.parent !== '' ? task.parent : null;
  return {
    id,
    parent,
    title: typeof task.title === 'string' ? task.title : '',
    status,
    priority: typeof task.priority === 'string' && task.priority !== '' ? task.priority : null,
    progress: Math.max(0, Math.min(1, done[0] / total)),
    note: typeof task.note === 'string' ? task.note : '',
    open: OPEN_STATUSES.includes(status),
  };
}

/**
 * 归一化一棵计划树。
 *
 * @param {object} tree - `view.trees[]` 的一项。
 * @param {string | null} activeTreeId - 当前选中的树。
 * @returns {object | undefined} 归一化树；形状不合法时 `undefined`。
 */
function normalizeTree(tree, activeTreeId) {
  if (tree === null || typeof tree !== 'object') return undefined;
  const id = typeof tree.id === 'string' ? tree.id : '';
  if (id === '') return undefined;
  const tasks = Array.isArray(tree.tasks)
    ? tree.tasks.map(normalizeTask).filter((task) => task !== undefined)
    : [];
  const counts = { total: tasks.length, done: 0, unfinished: 0, active: 0, blocked: 0, paused: 0, pending: 0 };
  for (const task of tasks) {
    if (task.status === 'done') counts.done += 1;
    else if (task.status === 'retired') continue;
    else counts.unfinished += 1;
    if (task.status === 'active') counts.active += 1;
    else if (task.status === 'blocked') counts.blocked += 1;
    else if (task.status === 'paused') counts.paused += 1;
    else if (task.status === 'pending') counts.pending += 1;
  }
  return {
    id,
    title: typeof tree.title === 'string' ? tree.title : '',
    description: typeof tree.description === 'string' ? tree.description : '',
    active: id === activeTreeId,
    counts,
    tasks,
  };
}

/**
 * 把时间线投影状态归一化成**计划快照**。
 *
 * 纯函数（不读服务、不看时钟），单测直接喂 `stateOf()` 的返回值。
 *
 * @param {object} state - `timeline.stateOf(session)` 的返回值（`{ view: { trees, activeTreeId, annotations } }`）。
 * @param {object} [options] - 参数。
 * @param {string} [options.sessionId] - 会话 id。
 * @param {number} [options.at] - 快照时间（ms）。
 * @returns {object} 计划快照（形状与 {@link emptyPlan} 一致，`source` 为 `timeline`）。
 */
export function normalizeTimelinePlan(state, { sessionId = '', at = 0 } = {}) {
  const view = state !== null && typeof state === 'object' && state.view !== null && typeof state.view === 'object'
    ? state.view
    : {};
  const activeTreeId = typeof view.activeTreeId === 'string' && view.activeTreeId !== '' ? view.activeTreeId : null;
  const trees = Array.isArray(view.trees)
    ? view.trees.map((tree) => normalizeTree(tree, activeTreeId)).filter((tree) => tree !== undefined)
    : [];
  const annotations = Array.isArray(view.annotations) ? view.annotations : [];
  // 未处理的留言：还没回复、且（没有控制请求 或 请求还没结果）。与时间线自己的判据一致。
  const openAnnotations = annotations.filter((annotation) => annotation !== null && typeof annotation === 'object'
    && annotation.reply === null
    && (annotation.control === undefined || annotation.control === null || annotation.control.outcome === null)).length;
  const counts = { trees: trees.length, total: 0, done: 0, unfinished: 0, active: 0, blocked: 0, paused: 0, pending: 0 };
  for (const tree of trees) {
    for (const key of Object.keys(tree.counts)) counts[key] += tree.counts[key];
  }
  const items = [];
  for (const tree of trees) {
    for (const task of tree.tasks) {
      if (task.status === 'retired') continue;
      items.push({ content: task.title, status: task.status });
    }
  }
  const hasPlan = trees.length > 0;
  return {
    source: PLAN_SOURCE.TIMELINE,
    available: true,
    reason: '',
    sessionId,
    at,
    ageMs: 0,
    cached: false,
    activeTreeId,
    trees,
    counts,
    openAnnotations,
    items,
    hasPlan,
    nextAction: hasPlan ? '' : '还没有计划树：派活前先 `timeline_tree` 建树（目标 → 可交付 → 可验收的子任务）。',
  };
}

/**
 * 把 todo 快照转换成**同样形状**的计划快照（时间线不可用时的退回路径）。
 *
 * 这是 2.1.0 之前的旧口径：`noteTodoWrite` 记下来的 `{ items: [{content,status}] }`。
 * 它没有树结构，所以映射成一棵虚拟树（`tree.todo`），让所有消费方只有一套读取代码。
 *
 * @param {{ items?: object[], at?: number } | undefined} todo - 旧 todo 快照。
 * @param {object} [options] - 参数。
 * @param {string} [options.sessionId] - 会话 id。
 * @param {number} [options.at] - 快照时间（ms）。
 * @returns {object} 计划快照（`source` 为 `todo` 或 `none`）。
 */
export function planFromTodo(todo, { sessionId = '', at = 0 } = {}) {
  const raw = Array.isArray(todo?.items) ? todo.items : [];
  const tasks = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue;
    const content = typeof item.content === 'string' ? item.content.trim() : '';
    if (content === '') continue;
    const status = TIMELINE_STATUSES.includes(item.status) ? item.status : 'pending';
    tasks.push({
      id: `todo-${tasks.length + 1}`,
      parent: null,
      title: content.slice(0, 120),
      status,
      priority: null,
      progress: status === 'done' ? 1 : 0,
      note: '',
      open: OPEN_STATUSES.includes(status),
    });
  }
  if (tasks.length === 0) {
    return emptyPlan({ reason: 'todo-snapshot-empty', sessionId, at });
  }
  const base = normalizeTimelinePlan({ view: { trees: [{ id: 'todo', title: 'todo_write 快照（旧口径）', tasks }], activeTreeId: 'todo', annotations: [] } }, { sessionId, at });
  return { ...base, source: PLAN_SOURCE.TODO, available: false, reason: 'timeline-unavailable' };
}

/**
 * 造一个**带节流**的时间线计划读取器。
 *
 * @param {object} [options] - 依赖。
 * @param {(name: string) => object | undefined} [options.getService] - 服务读取器（`ctx.get`）。
 * @param {object} [options.logger] - 日志器（`{ debug?, info?, warn? }`）。
 * @param {() => number} [options.now] - 时钟（测试注入）。
 * @param {number} [options.ttlMs] - 缓存 TTL（ms，默认 {@link DEFAULT_PLAN_TTL_MS}）。
 * @returns {{ read: (session: object) => object, invalidate: (sessionId: string) => void, status: () => object }}
 *   `read(session)` 返回计划快照（**从不抛错**）；`invalidate(sessionId)` 让该会话的缓存失效；
 *   `status()` 给诊断用（命中/未命中/失败计数）。
 */
export function createTimelineSource({
  getService,
  logger,
  now = () => Date.now(),
  ttlMs = DEFAULT_PLAN_TTL_MS,
} = {}) {
  const ttl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) >= 0 ? Number(ttlMs) : DEFAULT_PLAN_TTL_MS;
  /** @type {Map<string, { plan: object, at: number }>} sessionId → 缓存。 */
  const cache = new Map();
  const stats = { hits: 0, misses: 0, failures: 0, unavailable: 0 };
  const logged = new Set();

  /** 取服务（读不到返回 undefined，不抛）。 */
  const service = () => {
    try {
      if (typeof getService !== 'function') return undefined;
      return getService('timeline');
    } catch {
      return undefined;
    }
  };

  /** 同一原因只记一次日志（避免每步刷屏）。 */
  const logOnce = (key, level, message, ...args) => {
    if (logged.has(key)) return;
    logged.add(key);
    const write = typeof logger?.[level] === 'function' ? logger[level].bind(logger) : undefined;
    write?.(message, ...args);
  };

  /**
   * 读一次（可能命中缓存）。
   *
   * @param {object} session - 会话对象（`agent.session`）。
   * @returns {object} 计划快照。
   */
  const read = (session) => {
    const sessionId = typeof session?.id === 'string' ? session.id : '';
    const at = Number(now()) || 0;
    if (sessionId === '') {
      return emptyPlan({ reason: 'no-session', at });
    }
    const cached = cache.get(sessionId);
    if (cached !== undefined && (at - cached.at) < ttl) {
      stats.hits += 1;
      return { ...cached.plan, cached: true, ageMs: Math.max(0, at - cached.at) };
    }
    stats.misses += 1;
    const remember = (plan) => {
      // 失败也缓存：热路径里每步都重试一次"读不到"没有意义；invalidate() 会清掉。
      cache.set(sessionId, { plan, at });
      if (cache.size > 256) {
        const first = cache.keys().next();
        if (first.done !== true) cache.delete(first.value);
      }
      return plan;
    };

    const timeline = service();
    if (timeline === null || timeline === undefined || typeof timeline !== 'object') {
      stats.unavailable += 1;
      logOnce('service-missing', 'debug',
        'commander-mode: 没有 timeline 服务，计划事实源退回 todo 快照（不影响插件激活）');
      return remember(unavailablePlan('service-missing', sessionId, at));
    }
    if (typeof timeline.stateOf !== 'function') {
      stats.unavailable += 1;
      logOnce('state-of-missing', 'warn',
        'commander-mode: timeline 服务没有 stateOf()，计划事实源退回 todo 快照');
      return remember(unavailablePlan('state-of-missing', sessionId, at));
    }
    // `available()` 的语义是"这个会话能不能写时间线"（活会话 + 有持久化）。读不到就当可用，
    // 因为 `stateOf()` 本身能读历史投影；只有明确为 false 才降级（与时间线自己的 guidance 一致）。
    try {
      if (typeof timeline.available === 'function' && timeline.available(session) === false) {
        stats.unavailable += 1;
        logOnce('not-available', 'debug',
          'commander-mode: 该会话的 timeline 不可用（非活会话或缺持久化），计划事实源退回 todo 快照');
        return remember(unavailablePlan('not-available', sessionId, at));
      }
    } catch (error) {
      logOnce('available-threw', 'debug', 'commander-mode: timeline.available() 抛错（按可用处理）：%o', error);
    }

    let state;
    try {
      state = timeline.stateOf(session);
    } catch (error) {
      stats.failures += 1;
      logOnce('state-of-threw', 'warn', 'commander-mode: 读时间线状态失败，计划事实源退回 todo 快照：%o', error);
      return remember(unavailablePlan('read-failed', sessionId, at));
    }
    const plan = normalizeTimelinePlan(state, { sessionId, at });
    return remember(plan);
  };

  /**
   * 让某个会话的计划缓存失效（时间线工具写入后调用）。
   *
   * @param {string} sessionId - 会话 id。
   * @returns {void}
   */
  const invalidate = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId === '') return;
    cache.delete(sessionId);
  };

  return {
    read,
    invalidate,
    status: () => ({ ...stats, size: cache.size, ttlMs: ttl }),
  };
}

/**
 * 渲染计划快照成**运行时上下文**里的一段文本。
 *
 * 两条判据：
 *
 * - **有树**：给出树名、任务数、未完成/进行中/阻塞，以及当前树里未完成的任务（最多
 *   `maxTasks` 条，带 `P0` 这类优先级）。它让"下一步做什么"每回合都在眼前。
 * - **没树**：给一句确定性的下一步（`timeline_tree` 建树），而不是沉默——沉默会让模型
 *   以为"没有计划也没关系"。
 *
 * 空快照（`source: none`，例如 timeline 与 todo 都没有）返回空串：没有信息时不占上下文。
 *
 * @param {object} plan - 计划快照。
 * @param {object} [options] - 参数。
 * @param {number} [options.maxTasks] - 每棵树最多列几个未完成任务（默认 6）。
 * @param {number} [options.maxChars] - 文本上限（默认 1200；超出截断并标注）。
 * @returns {string} 渲染文本（`''` = 不注入）。
 */
export function renderPlanContext(plan, { maxTasks = 6, maxChars = 1200 } = {}) {
  if (plan === null || typeof plan !== 'object') return '';
  if (plan.source === PLAN_SOURCE.NONE && plan.reason === 'no-session') return '';
  const lines = [];
  if (plan.hasPlan === true) {
    const counts = plan.counts ?? {};
    const from = plan.source === PLAN_SOURCE.TODO ? '（todo_write 快照：时间线不可用时的退回口径）' : '';
    lines.push(`【时间线·计划】${counts.trees ?? 0} 棵树 / ${counts.total ?? 0} 个任务：`
      + `${counts.done ?? 0} 完成、${counts.active ?? 0} 进行、${counts.pending ?? 0} 待做、`
      + `${counts.blocked ?? 0} 阻塞、${counts.paused ?? 0} 暂停${from}`);
    // 当前树优先：时间线的 `activeTreeId` 就是"现在在推进哪棵"。
    const active = plan.trees.find((tree) => tree.active === true) ?? plan.trees[0];
    if (active !== undefined) {
      const open = active.tasks.filter((task) => task.open === true && task.status !== 'retired');
      const ordered = [...open].sort((a, b) => String(a.priority ?? 'P4').localeCompare(String(b.priority ?? 'P4')));
      const shown = ordered.slice(0, Math.max(0, maxTasks));
      const head = `当前树「${active.title || active.id}」（${active.counts.done}/${active.counts.total} 完成`
        + `${active.counts.unfinished > 0 ? `，${active.counts.unfinished} 项未完成` : ''}）`;
      lines.push(head);
      for (const task of shown) {
        lines.push(`- \`${task.id}\` ${task.priority === null ? '' : `[${task.priority}] `}${task.title}（${task.status}）`);
      }
      if (ordered.length > shown.length) lines.push(`- …还有 ${ordered.length - shown.length} 项未列`);
    }
    if (plan.openAnnotations > 0) {
      lines.push(`有 ${plan.openAnnotations} 条未处理留言：\`timeline_read\` 读全文，\`timeline_reply\` 回复。`);
    }
    lines.push('计划与进度只写时间线（`timeline_tree` / `timeline_tasks`），派活前把 `Timeline: tree=<id>; tasks=<ids>` 写进任务书。');
  } else if (plan.available === true) {
    lines.push('【时间线·未建树】这个会话还没有计划树。派活前先 `timeline_tree` 建树'
      + '（目标 → 可交付 → 可验收的子任务），再用 `timeline_tasks` 更新进度；'
      + '`todo_write` 在本模式不存在，不要找它。');
  } else {
    // 其它情形一律不注入：
    // - 服务缺失（部署级事实，`createTimelineSource` 已记一次日志；每轮重复一遍只是噪音，
    //   而且模型对它无能为力——它该做的是"没有时间线就把计划写进任务书"，长文里已经写了）；
    // - 非活会话 / 读失败 / 没有 planSource（不知道有没有树，猜就会给错指令）。
    // 空串 = 不占上下文（fail-open）。
    return '';
  }
  const text = lines.join('\n');
  const limit = Number.isFinite(Number(maxChars)) && Number(maxChars) > 0 ? Number(maxChars) : 1200;
  return text.length <= limit ? text : `${text.slice(0, limit)}…（计划快照已截断）`;
}

/**
 * 「派活前先建树」的一次性提醒（2.1.0）。
 *
 * 判据只有一条：**这次要新建工作（`subagent` / `subagent_fork` / `commander_workflow`），
 * 而本会话还没有任何计划树**。用户/任务里已经说清了计划也不需要它——所以它只是**可读提醒**，
 * 不是硬拒绝：时间线缺失、读不到状态、不是指挥者，一律静默放行（fail-open）。
 *
 * 同一会话只提醒一次：重复提醒会把上下文变成噪音，而模型第一次就该建树了。
 *
 * @param {object} [options] - 依赖。
 * @param {object} [options.planSource] - `createTimelineSource()` 的返回值。
 * @param {object} [options.logger] - 日志器。
 * @returns {{ shouldRemind: (session: object) => boolean, markReminded: (sessionId: string) => void, forget: (sessionId: string) => void }}
 *   提醒器。
 */
export function createPlanReminder({ planSource, logger } = {}) {
  /** 已提醒过的会话 id（进程内；重启后允许再提醒一次，那是合理的新起点）。 */
  const reminded = new Set();
  return {
    /**
     * 这次派活要不要插入提醒。
     *
     * @param {object} session - 会话对象。
     * @returns {boolean} true = 提醒（且调用方应随后 `markReminded`）。
     */
    shouldRemind: (session) => {
      try {
        if (planSource === null || typeof planSource !== 'object' || typeof planSource.read !== 'function') return false;
        const sessionId = typeof session?.id === 'string' ? session.id : '';
        if (sessionId === '' || reminded.has(sessionId)) return false;
        const plan = planSource.read(session);
        if (plan === null || typeof plan !== 'object') return false;
        // 时间线不可用时不提醒：它建不了树，提醒只会变成"做不到的指令"。
        if (plan.available !== true) return false;
        return plan.hasPlan !== true;
      } catch (error) {
        logger?.debug?.('commander-mode: 判断"是否需要建树提醒"失败（忽略）：%o', error);
        return false;
      }
    },
    /**
     * 标记某会话已提醒（同一会话不再重复）。
     *
     * @param {string} sessionId - 会话 id。
     * @returns {void}
     */
    markReminded: (sessionId) => {
      if (typeof sessionId !== 'string' || sessionId === '') return;
      reminded.add(sessionId);
      if (reminded.size > 512) reminded.clear();
    },
    /**
     * 忘掉某会话的提醒状态（测试 / 会话重置用）。
     *
     * @param {string} sessionId - 会话 id。
     * @returns {void}
     */
    forget: (sessionId) => {
      if (typeof sessionId !== 'string') return;
      reminded.delete(sessionId);
    },
  };
}

/** 「派活前先建树」提醒的正文（一次性注入；短、可执行、不重复协议）。 */
export const PLAN_REMINDER_TEXT = '【时间线·提醒】你正在派活，但这个会话还没有计划树。'
  + '先 `timeline_tree` 把计划落成树（目标 → 可交付 → 可验收的子任务），'
  + '再在任务书里写上 `Timeline: tree=<id>; tasks=<ids>`；进度用 `timeline_tasks` 更新。'
  + '`todo_write` 在本模式不存在。';
