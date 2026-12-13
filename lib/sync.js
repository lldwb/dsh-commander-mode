/**
 * 指挥者/执行者共用的**纯函数小工具**（9.0.0 大幅收窄）。
 *
 * ## 为什么只剩这些
 *
 * 7.x 这里是一整套"同步看板"：任务板快照、计划清单镜像、epoch 比较、长会话体检、淘汰
 * 告警……它的前提是"计划清单与工单是两套需要人工对账的账本"。9.0.0 把任务状态收进**任务
 * 登记册**（唯一事实源，落盘、跨回合、跨重启），看板/镜像/体检整体删除。2.1.0 又把**计划**
 * 收进**时间线**（`lib/timeline-source.js`）——两份账本各有明确归属，不再需要同步状态机。
 *
 * 保留下来的都是**没有状态**、agent 层与工具层仍然真正调用的函数：
 *
 * - 建单未派的提醒（`pendingDispatchTasks` / `buildPendingDispatchAdvisory`）；
 * - 写作用域冲突与在飞判定（`findScopeConflicts` / `isTaskInFlight`）；
 * - 任务板描述里的状态 marker（`parseTicketStatusMarker`，投影器与读取方共用）；
 * - 执行者看板（`renderExecutorBoard`，小组长 / 子智能体的自我约束）；
 * - 会话运行时的角色与派发计数（`knownLeadRoles` / `recordLeadRole` / `recordDelegation`）。
 *
 * @module dsh-commander-mode/lib/sync
 */

/** 派发通道类别：Team 通道（小组长 + 任务板）与一次性 specialist。 */
export const DELEGATION_CHANNELS = Object.freeze({
  TEAM: 'team',
  ONE_SHOT: 'one-shot',
});

/**
 * 「建单未派」的宽限期（2 分钟）。
 *
 * 刚建出来的单可能是模型**下一步**就要派，不能立刻报；实测现场的漏派都发生在建单后
 * 继续处理别的输入、直到回合结束都没派，所以 2 分钟足够区分「正在同一回合里连续动作」
 * 与「被别的事情带走」。
 */
export const PENDING_DISPATCH_GRACE_MS = 2 * 60 * 1000;

/** 不再需要"派活"提醒的终态。 */
const DISPATCH_EXEMPT_STATES = Object.freeze(['done', 'cancelled']);

/** 合理等待外部输入的中间态（不该被催派）。 */
const DISPATCH_WAITING_STATES = Object.freeze(['waiting_person', 'blocked']);

/** 看板里最多点名几个任务，避免一行撑爆。 */
const MAX_LISTED_TASKS = 4;

/**
 * 找出「已建任务、但还没有任何派发记录、且超过宽限期」的任务。
 *
 * 现场（`session-1d8c8c60`）至少 5 次：`commander_ticket_create` 成功返回 id 后，模型把
 * 「登记完成」当成「已派活」，接着处理别的输入，回合结束时这张单的 `assignment.dispatchedAt`
 * 仍是 `null`——直到用户问「安排给谁了」。
 *
 * 这条判定把「建单未派」变成**可被行动消除**的告警：派活后 `dispatchedAt` 非空即消失。
 *
 * 判据（缺一不报）：
 *
 * 1. 非终态（`done` / `cancelled` 不催）；
 * 2. `assignment.dispatchedAt === null`（派过就不算"没派"）；
 * 3. 排除等待外部输入的中间态（`waiting_person` / `blocked`）；
 * 4. 非 legacy（迁移来的旧任务等用户确认，催派没有意义）；
 * 5. `now - createdAt >= graceMs`（刚建的单给模型下一步的机会）；
 * 6. **依赖未完成的不催**（1.87.4）：依赖没 `done` 时派发门禁会拒绝，催了也消除不掉——
 *    现场（session-a112bb06，seq 303）模型建了 t-1386→t-1389 的依赖链，advisory 却催它
 *    「4 张建单未派」，而它只能等前序收口，提醒与门禁互相拉扯。
 *
 * @param {object[]} tasks - 任务记录数组。
 * @param {object} [options] - 判定参数。
 * @param {number} [options.now] - 当前时间戳（毫秒；测试注入，默认 `Date.now()`）。
 * @param {number} [options.graceMs] - 宽限期（默认 {@link PENDING_DISPATCH_GRACE_MS}）。
 * @returns {object[]} 命中「建单未派」的任务。
 */
export function pendingDispatchTasks(tasks, options = {}) {
  if (!Array.isArray(tasks)) return [];
  const now = Number.isFinite(options?.now) ? options.now : Date.now();
  const graceMs = Number.isFinite(options?.graceMs) ? options.graceMs : PENDING_DISPATCH_GRACE_MS;
  const byId = new Map();
  for (const row of tasks) {
    if (row !== null && typeof row === 'object' && typeof row.id === 'string' && row.id !== '') byId.set(row.id, row);
  }
  return tasks.filter((task) => {
    if (task === null || typeof task !== 'object') return false;
    if (typeof task.id !== 'string' || task.id === '') return false;
    if (task.legacy === true) return false;
    const state = typeof task.state === 'string' ? task.state : '';
    if (DISPATCH_EXEMPT_STATES.includes(state)) return false;
    if (DISPATCH_WAITING_STATES.includes(state)) return false;
    const dispatchedAt = task.assignment !== null && typeof task.assignment === 'object'
      ? task.assignment.dispatchedAt
      : null;
    if (dispatchedAt !== null && dispatchedAt !== undefined) return false;
    const createdAt = Number.isFinite(task.createdAt) ? task.createdAt : NaN;
    if (!Number.isFinite(createdAt)) return false;
    if (hasUnmetDeps(task, byId)) return false;
    return now - createdAt >= graceMs;
  });
}

/**
 * 任务的依赖是否还没完成。
 *
 * ⚠️ 复核发现（P1）：调用方 `supervisor.readTasks()` 用的是
 * `ledger.listTasks(sessionId, { includeEnded: false })`——**已完成的依赖根本不在数组里**。
 * 所以「查不到」不能当成「未完成」，否则带 `deps` 的任务永远不会被提醒（提醒被静默关掉）。
 * 这里只拦**读得到且确实没 done** 的依赖；读不到按已完成处理（advisory 宁可少报）。
 *
 * @param {object} task - 任务记录。
 * @param {Map<string, object>} byId - 可见任务（id → 记录）。
 * @returns {boolean} true = 还不能派发。
 */
function hasUnmetDeps(task, byId) {
  const deps = Array.isArray(task?.deps) ? task.deps : [];
  if (deps.length === 0) return false;
  return deps.some((id) => {
    const dep = byId.get(id);
    return dep !== undefined && dep.state !== 'done';
  });
}

/**
 * 构造「建单未派」的回合收尾提醒文本（供 `agent/turn-stopping` 注入）。
 *
 * 措辞要求：**点名任务** + **给出下一步具体动作** + **允许合理解释**（确实要等外部输入
 * 时说明原因即可，不硬拦）。无命中时返回 `''`，调用方据此决定不注入。
 *
 * @param {object[]} tasks - 任务记录数组。
 * @param {object} [options] - 判定参数（同 {@link pendingDispatchTasks}）。
 * @returns {string} 提醒文本；无命中时 `''`。
 */
export function buildPendingDispatchAdvisory(tasks, options = {}) {
  const pending = pendingDispatchTasks(tasks, options);
  if (pending.length === 0) return '';
  const ids = pending.map((task) => task.id);
  const shown = ids.slice(0, MAX_LISTED_TASKS);
  const tail = ids.length > shown.length ? ` 等 ${ids.length} 张` : '';
  // 1.99.21：额度已满时**不要**再教它"缺人就建人"——那句话在满额状态下是必然被拒的动作，
  // 而模型会把它抄给用户（现场 session-226682a2：用户只看到"无法新建"，追问"不是可以复用吗"）。
  const quota = options?.quota !== null && typeof options?.quota === 'object' ? options.quota : undefined;
  // 判据与门禁同口径：上限 > 0 且累计已建 >= 上限。不另造 `exhausted` 字段，
  // 避免"视图里多一个布尔、与 created/cap 漂移"（§14.1 单一事实源）。
  const quotaExhausted = quota !== undefined
    && Number(quota.cap) > 0
    && Number(quota.created) >= Number(quota.cap);
  const dispatchedLine = quotaExhausted
    ? (() => {
      const names = (Array.isArray(quota.leads) ? quota.leads : [])
        .filter((row) => row !== null && typeof row === 'object' && typeof row.name === 'string' && row.name !== '')
        .slice(0, 8)
        .map((row) => `\`${row.name}\``);
      return '**建单即派**：现在就用 `send_message` 派给**已有**小组长——**不要再 `subagent` 建人**：'
        + `本会话小组长额度已满（${Number(quota.created) || 0} / ${Number(quota.cap) || 0}），新建会被门禁直接拒绝。`
        + (names.length > 0
          ? `可复用：${names.join('、')}（inactive / 离线会话会自动冷恢复）。`
          : '可复用名单见运行时上下文，或用 `commander_tickets` 看各单 owner。');
    })()
    : ('**建单即派**：现在就用 `send_message` 派给小组长（缺人就 `subagent` 建人；一次性专家传 `ticket` 参数），'
      + 'prompt 首行带 `[ticket:<id>]`——不派活等于这张单还没开始。');
  return [
    `【指挥者·建单未派】你还有 ${ids.length} 张任务已建但未派：${shown.join('、')}${tail}。`,
    dispatchedLine,
    '确实要等用户/外部输入才能派，就在回复里写明"为什么先不派、等什么"。',
  ].join('\n');
}

/**
 * 找出写作用域**真正会撞**的任务对。
 *
 * 判据（从 7.x 保留）：路径完全相同，或一方是以 `/` 结尾的目录、另一方是它下面的文件。
 * 目录与目录之间的嵌套**不算冲突**——"都改这个代码库"不等于"会改同一个文件"，
 * 按目录前缀判会把检测变成噪声（历史实测 43 张单算出 426 对"冲突"）。
 *
 * @param {{ id: string, writeScopes?: string[], scope?: string[] }[]} items - 任务或视图项
 *   （`writeScopes` 是 v2 字段；`scope` 为兼容旧数据）。
 * @returns {Array<{ a: string, b: string, paths: string[] }>} 冲突对（含共同路径）。
 */
export function findScopeConflicts(items) {
  try {
    const rows = (Array.isArray(items) ? items : [])
      .filter((item) => item !== null && typeof item === 'object')
      .map((item) => {
        const raw = Array.isArray(item.writeScopes) ? item.writeScopes : (Array.isArray(item.scope) ? item.scope : []);
        return {
          id: typeof item.id === 'string' ? item.id : '',
          paths: raw.filter((path) => typeof path === 'string' && path.trim() !== '').map((path) => path.trim()),
        };
      })
      .filter((row) => row.id !== '' && row.paths.length > 0);

    const overlaps = [];
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const shared = [];
        for (const left of rows[i].paths) {
          for (const right of rows[j].paths) {
            if (scopeTargetsOverlap(left, right)) shared.push(left.length <= right.length ? left : right);
          }
        }
        if (shared.length > 0) {
          overlaps.push({ a: rows[i].id, b: rows[j].id, paths: [...new Set(shared)].slice(0, 3) });
        }
      }
    }
    return overlaps;
  } catch {
    return [];
  }
}

/**
 * 任务是否**在飞**：正在 working、还没有到达"等验收"的报告。
 *
 * `assignment.report === 'ready'` 表示执行者已交活、等验收——那不算在飞（否则同一对任务
 * 会永远被报成"同时写同一批文件"）。`done` / `cancelled` 天然不在飞。
 *
 * @param {object} task - 任务记录。
 * @returns {boolean} 是否在飞。
 */
export function isTaskInFlight(task) {
  if (task === null || typeof task !== 'object') return false;
  if (task.state !== 'working') return false;
  const report = task.assignment !== null && typeof task.assignment === 'object' ? task.assignment.report : null;
  return report !== 'ready';
}

/**
 * 两个写作用域路径是否指向同一目标。
 *
 * @param {string} left - 路径 A。
 * @param {string} right - 路径 B。
 * @returns {boolean} 是否重叠。
 */
function scopeTargetsOverlap(left, right) {
  if (left === right) return true;
  const isDir = (path) => path.endsWith('/');
  if (isDir(left) && isDir(right)) return false;
  if (isDir(left)) return isFileUnder(right, left);
  if (isDir(right)) return isFileUnder(left, right);
  return false;
}

/**
 * 路径 `file` 是否位于目录 `dir`（以 `/` 结尾）之下。
 *
 * @param {string} file - 文件路径。
 * @param {string} dir - 以 `/` 结尾的目录路径。
 * @returns {boolean} 是否包含。
 */
function isFileUnder(file, dir) {
  if (!file.startsWith(dir)) return false;
  const rest = file.slice(dir.length);
  return rest !== '' && !rest.startsWith('/');
}

/**
 * 从任务板任务的描述里读真实任务状态（`[commander:status=waiting]` 这类 marker）。
 *
 * 为什么需要它：任务板状态只有 `pending / in_progress / completed / deleted`，而登记册有
 * 七态。`waiting_person`（等用户）与 `blocked`（受阻）在板上都显示成 `in_progress`——
 * 单看看板分不出"还有活要干"和"在等用户拍板"。
 *
 * @param {unknown} description - 任务描述（可能不存在）。
 * @returns {string} 状态（小写）；读不到返回 `''`。
 */
export function parseTicketStatusMarker(description) {
  if (typeof description !== 'string' || description === '') return '';
  const match = description.match(/\[commander:status=([a-z-]+)\]/iu);
  return match === null ? '' : match[1].toLowerCase();
}

/**
 * 「执行者看板」：给**小组长 / 子智能体**看的紧凑状态。
 *
 * 规则只放在指挥官那一层等于只治症状：实测小组长层并发均值 0.58、55.2% 采样点无人，
 * 3/4 位小组长一个子智能体都没派。所以给执行者一份最小的自我约束：
 *
 * - **小组长**：下级状态一览 + 「多步骤活先拆再扇出」+「0 个在跑就现在派」；
 * - **子智能体（L2）**：不再向下派 + 不等待/不轮询 + 结论写进最终答复。
 *
 * 设计约束：**每条都必须可被行动消除**——"没有下级"能被"派一个"消除、"0 个在跑"能被
 * "现在派"消除；不可消除的历史事实一律不提。
 *
 * @param {object} [input] - 参数。
 * @param {number} [input.depth] - agent 的委派深度（1 = 小组长，≥2 = 子智能体）。
 * @param {object[]} [input.members] - **该 agent 自己**的 `listDescendants()` 结果（相对它的子树）。
 * @param {boolean} [input.selfRunning] - 它当前是否在跑。
 * @returns {string} 看板文本；无可报内容时 `''`。
 */
export function renderExecutorBoard({ depth = 1, members = [], selfRunning = true } = {}) {
  try {
    const rows = Array.isArray(members) ? members : [];
    const children = rows.filter((row) => row !== null && typeof row === 'object'
      && typeof row.name === 'string' && Number.isFinite(row.depth) && row.depth === 1);
    const runningChildren = children.filter((row) => row.status === 'running').length;

    // L2 子智能体：不再向下派，只给三条行为约束（它们是最容易踩"等/轮询"的那一层）。
    if (Number(depth) >= 2) {
      return [
        '【执行者·自查】你是 L2 子智能体：',
        '- **不再向下派**（深度到 2 为止，硬试会被运行时拒绝）；',
        '- **不等待**：`wait_agent` 硬禁用；**也不要反复查状态**（`list_agents` 连续查 >4 次会被拒）；',
        '- 做完把**结论与证据写进最终答复**——上级只收到它，不看你的过程。',
      ].join('\n');
    }

    // 小组长（L1）
    const lines = [];
    if (children.length === 0) {
      if (!selfRunning) return '';
      lines.push(
        '【执行者·自查】你是小组长，**目前还没有派下级**。',
        '- 多步骤活**先拆再扇出**：能拆出 ≥2 个互不依赖的子任务就派下级并行（`subagent` / 一次性专家 / `workflow`）；',
        '- 只有**真正的单点活**（一步就能交付）才自己干。**独干是最隐蔽的浪费**——不报错、进度也在动，只是把可并行的活做成了串行。',
      );
      return lines.join('\n');
    }

    lines.push(`【执行者·自查】你是小组长，下级 ${children.length} 人：${runningChildren} 个在跑、${children.length - runningChildren} 个已停。`);
    if (selfRunning && runningChildren === 0 && children.length >= 2) {
      // 可被行动消除：现在派 2-3 条，这条就消失。
      lines.push(
        `- ⚠️ **现在 0 个下级在跑，而你还有 ${children.length} 个**——要并行就**现在派 2-3 条同时跑**（\`send_message\` 续做 / \`subagent\` 建人），不要一条做完再派下一条；并行上限是宿主的 \`subagent.maxActiveSubagents\`（默认 8）。`,
      );
    }
    lines.push(
      '- **收齐下级再报 ready**：下级里还有 `running` 或产物没回填时，你只能报 `progress`/`blocked`（把"还剩谁"写清）。',
      '- **不等待、不轮询**：`wait_agent` 硬禁用；反复查状态也不是推进——看一眼就够，然后推进或结束回合（下级结算时运行时会唤醒你）。',
    );
    return lines.join('\n');
  } catch {
    return '';
  }
}

/**
 * 记一个小组长的功能定位。
 *
 * 数据落在会话运行时（`ledger.getSessionRuntime()` 的 `leadRoles`），duplicate-lead 门禁
 * 靠它判断"新派的人是不是在做同一件事"。
 *
 * @param {object} ledgerRuntime - 会话运行时对象（会就地改写 `leadRoles`）。
 * @param {string} name - 小组长名字。
 * @param {string} role - 定位（`prompt` 里「你是「X」」的 X）。
 * @returns {void}
 */
export function recordLeadRole(ledgerRuntime, name, role) {
  try {
    if (ledgerRuntime === null || typeof ledgerRuntime !== 'object') return;
    if (typeof name !== 'string' || name === '') return;
    if (typeof role !== 'string' || role === '') return;
    if (ledgerRuntime.leadRoles === undefined || ledgerRuntime.leadRoles === null || typeof ledgerRuntime.leadRoles !== 'object') {
      ledgerRuntime.leadRoles = {};
    }
    ledgerRuntime.leadRoles[name] = role;
  } catch {
    /* 记录失败不影响派发 */
  }
}

/**
 * 取已知小组长的定位表。
 *
 * @param {object} ledgerRuntime - 会话运行时对象（`{ leadRoles }`）。
 * @returns {Map<string, string>} 名字 → 定位。
 */
export function knownLeadRoles(ledgerRuntime) {
  try {
    const raw = ledgerRuntime?.leadRoles;
    if (raw === null || typeof raw !== 'object') return new Map();
    return new Map(Object.entries(raw).filter(([key, value]) => typeof key === 'string' && typeof value === 'string' && value !== ''));
  } catch {
    return new Map();
  }
}

/**
 * 记一次派发（按目标累计，用于"派活是否过度集中"这类判定）。
 *
 * 只统计**派活**动作，不统计读状态（`list_agents` / `team_task_list`）——后者恰恰是要被
 * 替代掉的轮询。
 *
 * @param {object} ledgerRuntime - 会话运行时对象（会就地改写 `dispatchTargets`）。
 * @param {string} kind - `'team'` 或 `'one-shot'`。
 * @param {string} [tool] - 工具名（诊断用；当前不落盘）。
 * @param {string} [target] - 派发目标（小组长名 / 专家 id）。
 * @returns {void}
 */
export function recordDelegation(ledgerRuntime, kind, tool = '', target = '') {
  try {
    if (ledgerRuntime === null || typeof ledgerRuntime !== 'object') return;
    if (kind !== DELEGATION_CHANNELS.TEAM && kind !== DELEGATION_CHANNELS.ONE_SHOT) return;
    const where = typeof target === 'string' ? target.trim() : '';
    if (where === '') return;
    if (ledgerRuntime.dispatchTargets === undefined || ledgerRuntime.dispatchTargets === null || typeof ledgerRuntime.dispatchTargets !== 'object') {
      ledgerRuntime.dispatchTargets = {};
    }
    const current = Number.isFinite(ledgerRuntime.dispatchTargets[where]) ? ledgerRuntime.dispatchTargets[where] : 0;
    ledgerRuntime.dispatchTargets[where] = current + 1;
    void tool;
  } catch {
    /* 记录失败不影响派发 */
  }
}
