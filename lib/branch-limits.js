/**
 * 「一个 agent 最多带几个下级」的分支上限（1.87.0）。
 *
 * ## 用户要求（2026-12-04）
 *
 * > 每个指挥官最多只能有 16 个小组长，每个小组长最多只能有 16 个子智能体。
 *
 * 改动前这两条只是**协议里的建议值**（`maxTeammates` / `maxFanoutPerLead` 写进提示词），
 * 没有任何门禁——模型照协议写"建议不超过 8 个"，但真要开 30 个也没人拦。
 * 本模块把它变成**确定性门禁**。
 *
 * ## 额度口径：**本会话累计创建数**（1.89.0，用户 2026-12-07 指定）
 *
 * 用户原话：「自动结束也不应该释放额度，否则就是越来越多」。
 * 所以额度 = 某个父会话**累计创建过**的下级数（`createdCount`），**只增不减**：
 * 下级自然结束、被运行时回收、被 `interrupt_agent` 停掉，都**不**归还额度。
 * 用完 n 个后本会话不能再新建；恢复只能靠「复用已有下级（`send_message`，含对已结束会话的冷恢复）」
 * 或「调大设置里的上限」。
 *
 * **跨重启保留**（用户 2026-12-07：「原来创建的还可以查询到」）：累计数不自己落账，
 * 而是按运行时**持久的子智能体 catalog** 统计（`subagents.listDescendants()`，
 * 已完成/已回收的子会话也在里面）；只有会话/记录被删除才会减少。
 *
 * 注册表因此维护两份集合：
 * - `everCreated`：累计创建（额度口径，只增不减）；
 * - `children`：当前活着（只用于 1.88.0 的超限存量只读判定与展示）。
 *
 * ## 1.88.0：超限存量不是全废——前 n 个（最近活跃）可用，其余只读
 *
 * 用户 2026-12-07：「历史已经超过上限的小组长或子智能体，只能使用前 n 个，n 个后的只读」。
 * 判定：活子数 > 上限时（只可能来自插件热挂载前的存量、或运行中把上限调小），
 * 按 `touchedAt`（最近活跃）取前 `cap` 个为可用；其余只读，`send_message` 打过去会被
 * `evaluateOverLimitMessage()` 拒绝。注意：只读成员结束后也**不**归还额度（累计口径）。
 *
 * ## 计数来源
 *
 * 只靠运行时事件（`agent/created` / `agent/disposed`）维护，**不遍历子会话树**。
 * 这是刻意的：本插件的三次"卡死"事故（`team_task_update reassign` 408s、
 * `session_resume_subagents` 530s、`list_agents` 518s）全是遍历子树导致的，
 * 一个用来做限流的判定绝不能自己变成慢操作。
 *
 * @module dsh-commander-mode/lib/branch-limits
 */

/**
 * 分支上限的默认值（1.87.1：**建议值即上限**）。
 *
 * 1.87.0 曾保留「协议建议 8/4、硬上限 16/16」两套数——用户指出这正是**同一个概念写两个数**，
 * 与 §2 教训里「文案与配置不一致」同源。现在只有一套：配置里的值既是建议、也是硬上限。
 *
 * 默认 8 / 4 的依据（1.92.0 曾计划改 16，但**代码与测试一直是 8**——2026-12-10 核对时
 * 发现注释漂移，已按实际值修正）：
 * - 指挥官带 16 位小组长 ≈ 16 条验收流——长会话里「一位组长一章」的写法要放得下；
 * - 一位小组长带 4 个子智能体与协议原有分工口径一致（超过 4 就该拆成多张任务）。
 *
 * 想要更大的扇出就在设置页把这两个数调大（上限 64），代码里不再另存一份"建议值"。
 */
export const DEFAULT_MAX_LEADS = 8;
export const DEFAULT_MAX_SUBAGENTS_PER_LEAD = 4;

/**
 * 活子计数注册表。
 *
 * 形状：`parentSessionId → Map<childSessionId, { createdAt, touchedAt }>`。
 * 用 Map 而不是计数：重复的 `agent/created`（同一会话被 resume）不会把额度加两次；
 * 同时记**创建时间**与**最近活跃时间**（1.88.0：超限存量里按「最近活跃」挑可用的前 n 个）。
 *
 * `touchedAt` 由插件在几处刷新：子会话的任意 `session/event`、`subagent/end`、
 * 以及指挥官对它的 `send_message`。它不做任何树遍历，只是一次 Map 查找。
 *
 * @returns {object} 注册表 API。
 */
export function createBranchRegistry() {
  /** @type {Map<string, Map<string, { createdAt: number, touchedAt: number }>>} */
  const children = new Map();
  /** @type {Map<string, string>} childSessionId → parentSessionId（便于 disposed 时反查） */
  const parentOf = new Map();
  /**
   * **本会话累计创建过**的下级（1.89.0，用户 2026-12-07：额度不随结束回收）。
   * `parentSessionId → Set<childSessionId>`；只增不减，子会话被销毁/重开也不移除。
   * @type {Map<string, Set<string>>}
   */
  const everCreated = new Map();

  return {
    /**
     * 记一个子会话（`agent/created` 时调用）。
     *
     * 同一 childId 重复出现（resume / 热挂载补记）不会重复计入累计额度。
     *
     * @param {string} parentSessionId - 父会话 id。
     * @param {string} childSessionId - 子会话 id。
     * @param {number} [now] - 时间戳（测试注入，默认 `Date.now()`）。
     * @returns {boolean} 是否首次记录（resume 的重复事件返回 false）。
     */
    add(parentSessionId, childSessionId, now = Date.now()) {
      if (typeof parentSessionId !== 'string' || parentSessionId === '') return;
      if (typeof childSessionId !== 'string' || childSessionId === '') return;
      const at = Number.isFinite(now) ? now : Date.now();
      const existingParent = parentOf.get(childSessionId);
      if (existingParent !== undefined && existingParent !== parentSessionId) {
        // 极端情况：同一个会话被重新挂到别的父级。先从旧父级摘掉，避免两边都算。
        children.get(existingParent)?.delete(childSessionId);
      }
      parentOf.set(childSessionId, parentSessionId);
      let created = everCreated.get(parentSessionId);
      if (created === undefined) {
        created = new Set();
        everCreated.set(parentSessionId, created);
      }
      // 1.96.1：resume 会重复 add 同一个 childId —— 额度只按首次记，所以把「是否首次」返回给调用方。
      const firstSeen = !created.has(childSessionId);
      created.add(childSessionId);
      let rows = children.get(parentSessionId);
      if (rows === undefined) {
        rows = new Map();
        children.set(parentSessionId, rows);
      }
      const existing = rows.get(childSessionId);
      if (existing === undefined) {
        rows.set(childSessionId, { createdAt: at, touchedAt: at });
      } else {
        // 重复 add（resume 场景）：保留最早的 createdAt，只推进 touchedAt。
        existing.touchedAt = Math.max(existing.touchedAt, at);
      }
      return firstSeen;
    },

    /**
     * 刷新一个子会话的「最近活跃」（不是它就不做，代价一次 Map 查找）。
     *
     * @param {string} childSessionId - 子会话 id。
     * @param {number} [now] - 时间戳（测试注入，默认 `Date.now()`）。
     * @returns {boolean} 是否命中一个登记过的子会话。
     */
    touch(childSessionId, now = Date.now()) {
      if (typeof childSessionId !== 'string' || childSessionId === '') return false;
      const parentSessionId = parentOf.get(childSessionId);
      if (parentSessionId === undefined) return false;
      const row = children.get(parentSessionId)?.get(childSessionId);
      if (row === undefined) return false;
      const at = Number.isFinite(now) ? now : Date.now();
      if (at > row.touchedAt) row.touchedAt = at;
      return true;
    },

    /**
     * 移除一个子会话（`agent/disposed` 时调用）。
     *
     * @param {string} childSessionId - 子会话 id。
     * @returns {void}
     */
    remove(childSessionId) {
      if (typeof childSessionId !== 'string' || childSessionId === '') return;
      const parentSessionId = parentOf.get(childSessionId);
      if (parentSessionId === undefined) return;
      parentOf.delete(childSessionId);
      const rows = children.get(parentSessionId);
      if (rows === undefined) return;
      rows.delete(childSessionId);
      if (rows.size === 0) children.delete(parentSessionId);
    },

    /**
     * 当前活着的直接下级数（只用于「超限存量只读」判定与展示）。
     *
     * @param {string} parentSessionId - 父会话 id。
     * @returns {number} 数量（0 表示没有）。
     */
    count(parentSessionId) {
      if (typeof parentSessionId !== 'string' || parentSessionId === '') return 0;
      return children.get(parentSessionId)?.size ?? 0;
    },

    /**
     * **本会话累计创建过的**直接下级数（1.89.0 的额度口径：只增不减）。
     *
     * 用户 2026-12-07：「自动结束也不应该释放额度，否则就是越来越多」——所以额度按累计创建计，
     * 子会话结束/销毁也**不**归还；累计数按官方持久 catalog 统计，**跨重启保留**。
     *
     * @param {string} parentSessionId - 父会话 id。
     * @returns {number} 累计创建数（0 表示没有）。
     */
    createdCount(parentSessionId) {
      if (typeof parentSessionId !== 'string' || parentSessionId === '') return 0;
      return everCreated.get(parentSessionId)?.size ?? 0;
    },

    /**
     * **累计创建过**的直接下级 id 列表（1.99.4：给"子树规模估算"用）。
     *
     * 为什么要 id 列表而不是只给个数：估算代价需要把**每个下级自己的累计创建数**加起来
     * （组长 → 子智能体那一层），否则只能数到 L1，看不到 L2 的规模。
     * 与 `createdCount` 同源（`everCreated`），纯内存、零 IO。
     *
     * @param {string} parentSessionId - 父会话 id。
     * @returns {string[]} 下级会话 id（只增不减）。
     */
    createdIds(parentSessionId) {
      if (typeof parentSessionId !== 'string' || parentSessionId === '') return [];
      const rows = everCreated.get(parentSessionId);
      return rows === undefined ? [] : [...rows];
    },

    /**
     * 当前活着的直接下级明细（创建顺序）。
     *
     * @param {string} parentSessionId - 父会话 id。
     * @returns {{ childId: string, createdAt: number, touchedAt: number }[]} 明细。
     */
    entries(parentSessionId) {
      if (typeof parentSessionId !== 'string' || parentSessionId === '') return [];
      const rows = children.get(parentSessionId);
      if (rows === undefined) return [];
      return [...rows.entries()].map(([childId, row]) => ({ childId, createdAt: row.createdAt, touchedAt: row.touchedAt }));
    },

    /** 清空（测试/卸载用）。 */
    clear() {
      children.clear();
      parentOf.clear();
      everCreated.clear();
    },
  };
}

/**
 * 从**官方子智能体记录**统计某个父会话的直属下级数（1.90.0）。
 *
 * 用户 2026-12-07：「原来创建的还可以查询到」——所以「累计创建」不自己落账，
 * 直接按运行时持久化的子智能体 catalog 统计：`subagents.listDescendants(parent)` 返回的
 * 直属子行（`kind === 'child'` 且 `parentId === parent`）。已完成/已回收的子会话也在 catalog 里，
 * 因此重启后这个数**不会**归零。
 *
 * @param {object[]} rows - `subagents.listDescendants()` 的返回行。
 * @param {string} parentSessionId - 父会话 id。
 * @returns {number} 直属下级数（按 id 去重）。
 */
export function countDirectChildrenFromRows(rows, parentSessionId) {
  if (!Array.isArray(rows) || typeof parentSessionId !== 'string' || parentSessionId === '') return 0;
  const ids = new Set();
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    if (row.kind !== 'child') continue;
    if (row.parentId !== parentSessionId) continue;
    if (typeof row.id !== 'string' || row.id === '') continue;
    ids.add(row.id);
  }
  return ids.size;
}

/**
 * 超限存量里「哪些可用、哪些只读」（1.88.0，用户 2026-12-07）。
 *
 * 规则：活着的下级数 > 上限时，按**最近活跃**（`touchedAt` 降序，同刻按 `createdAt` 降序、
 * 再按 id 升序保证确定性）取前 `cap` 个为**可用**，其余为**只读**。
 * 未超限（数量 ≤ cap，或 cap = 0 不限）时没有只读成员。
 *
 * @param {object} input - 判定输入。
 * @param {{ childId: string, createdAt?: number, touchedAt?: number }[]} input.children - 活着的直接下级。
 * @param {number} input.cap - 上限（0 = 不限）。
 * @returns {{ over: boolean, cap: number, usable: string[], readOnly: string[] }} 划分结果。
 */
export function partitionOverLimitChildren({ children, cap } = {}) {
  const rows = (Array.isArray(children) ? children : [])
    .filter((row) => row !== null && typeof row === 'object' && typeof row.childId === 'string' && row.childId !== '');
  const limit = Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : 0;
  if (limit === 0 || rows.length <= limit) {
    return { over: false, cap: limit, usable: rows.map((row) => row.childId), readOnly: [] };
  }
  const sorted = rows.slice().sort((left, right) => {
    const byTouched = (Number(right.touchedAt) || 0) - (Number(left.touchedAt) || 0);
    if (byTouched !== 0) return byTouched;
    const byCreated = (Number(right.createdAt) || 0) - (Number(left.createdAt) || 0);
    if (byCreated !== 0) return byCreated;
    return left.childId.localeCompare(right.childId);
  });
  return {
    over: true,
    cap: limit,
    usable: sorted.slice(0, limit).map((row) => row.childId),
    readOnly: sorted.slice(limit).map((row) => row.childId),
  };
}

/**
 * `send_message` 是否打在「历史超限的只读成员」上（1.88.0）。
 *
 * 只读成员只能 `list_agents` / 读会话，不能再派活或续做；可用成员不受 1.88.0 这条限制。
 * 注意：只读成员结束后也**不**归还额度（1.89.0 累计口径）。
 * 未超限、目标不在登记册、读不到目标 id 时一律放行（fail-open）。
 *
 * @param {object} input - 判定输入。
 * @param {{ childId: string, createdAt?: number, touchedAt?: number }[]} input.children - 活着的直接下级。
 * @param {number} input.cap - 上限（0 = 不限）。
 * @param {string} input.targetSessionId - 本次要发消息的目标会话 id。
 * @param {string} [input.targetLabel] - 目标名字（写进拒因）。
 * @param {string} [input.ownerLabel] - 归属者（指挥官本人 / 小组长 `x`）。
 * @param {'lead' | 'subagent'} [input.kind] - 目标这一层的种类。
 * @returns {{ kind: 'deny', reason: string } | undefined} 拒绝决策或放行。
 */
export function evaluateOverLimitMessage({ children, cap, targetSessionId, targetLabel = '', ownerLabel = '', kind = 'lead' } = {}) {
  if (typeof targetSessionId !== 'string' || targetSessionId === '') return undefined;
  const partition = partitionOverLimitChildren({ children, cap });
  if (!partition.over) return undefined;
  const index = partition.readOnly.indexOf(targetSessionId);
  if (index < 0) return undefined;
  const rows = Array.isArray(children) ? children.filter((row) => row !== null && typeof row === 'object') : [];
  const rank = partition.cap + index + 1;
  const what = kind === 'subagent' ? '子智能体' : '小组长';
  const who = ownerLabel === '' ? '该指挥者' : ownerLabel;
  const shown = typeof targetLabel === 'string' && targetLabel !== '' ? `（\`${targetLabel}\`）` : '';
  return {
    kind: 'deny',
    reason: [
      `**该${what}是历史超限的只读成员**${shown}：${who} 当前活着 ${rows.length} 个${what}，超过上限 ${partition.cap}；`
        + `按「最近活跃」排序它排第 ${rank} 位——前 ${partition.cap} 位可继续派活/续做，之后为只读。`,
      '只读成员只能 `list_agents` / 读会话，**不能再 `send_message` 派活或续做**。',
      '',
      '处理（选一）：',
      `1. **改用最近活跃的前 ${partition.cap} 个**：本回合先给它们派活/续做；`,
      '2. **等它自然结束**：本地子代理跑完会被运行时回收，但按 1.89.0 的累计口径'
        + '**不归还额度**（自动结束也不释放）；也可 `interrupt_agent` 停掉不再需要的线（同样不归还额度）；',
      '3. **要恢复额度**：只能让用户调大「设置 → 插件 → 指挥者模式 → 限额」'
        + '（额度按官方子智能体记录统计，**跨重启保留**；新建在恢复前一律被拒）。',
    ].join('\n'),
  };
}

/**
 * 判定一次「新建下级」是否超限。
 *
 * @param {object} input - 判定输入。
 * @param {'lead' | 'subagent'} input.kind - 这次建的是「小组长」（指挥官的直属下级）还是「子智能体」。
 * @param {string} input.parentSessionId - 父会话 id。
 * @param {number} input.current - **本会话累计创建**的直属下级数（额度口径，只增不减）。
 * @param {number} input.limit - 该层的上限。
 * @param {string} [input.ownerLabel] - 便于文案：例如「指挥官」「小组长 `x`」。
 * @returns {{ kind: 'allow' } | { kind: 'deny', reason: string }} 判定结果。
 */
export function evaluateBranchLimit({ kind, parentSessionId, current, limit, ownerLabel }) {
  const count = Number.isFinite(current) ? current : 0;
  // 1.87.2：**0 = 不限**（三处同口径）。注意不能把它当成"未配置"回退默认值，
  // 否则用户显式设 0 想放开，反而被夹回 8/4——这正是"配置与行为不一致"的老毛病。
  if (Number.isFinite(limit) && Math.floor(limit) === 0) return { kind: 'allow' };
  const cap = Number.isFinite(limit) && limit > 0
    ? Math.floor(limit)
    : (kind === 'lead' ? DEFAULT_MAX_LEADS : DEFAULT_MAX_SUBAGENTS_PER_LEAD);
  // 拿不到父会话 id 时放行：门禁不能因为读不到身份就把整条链掐死。
  if (typeof parentSessionId !== 'string' || parentSessionId === '') return { kind: 'allow' };
  if (count < cap) return { kind: 'allow' };

  const who = typeof ownerLabel === 'string' && ownerLabel !== '' ? ownerLabel : (kind === 'lead' ? '指挥官' : '小组长');
  const what = kind === 'lead' ? '小组长' : '子智能体';
  // 1.87.3：区分「刚好到顶」与「已经超限」——后者只可能来自**老会话遗留**或**刚把上限调小**，
  // 处理方式不同（不是"先收口再派"，而是"必须先把额度腾出来"）。
  const overNote = count > cap
    ? [
      '',
      `⚠️ 你已经**超出**上限 ${count - cap} 个（${count} > ${cap}）。这不是本次新建造成的，`,
      '常见原因是「插件热挂载前就有一批下级」或「刚在设置里把上限调小」。',
      '在这种状态下**任何新建都会被拒**——而且累计额度**不会**因为下级结束而下降',
      '（用户 2026-12-07 指定：自动结束也不释放额度，避免越建越多），',
      '所以只有「调大上限」能让新的创建通过——累计额度**跨重启保留**'
      + '（按官方子智能体记录统计，重启不会清零）；',
      `但**存量成员不是全废**：按「最近活跃」排序的**前 ${cap} 个仍可 \`send_message\` 派活/续做**，`,
      `其余（第 ${cap + 1} 个起）为**只读**（只能 \`list_agents\` / 读会话，不能派活）。`,
    ]
    : [];
  const detail = kind === 'lead'
    ? [
      `**${who}本会话已累计创建 ${count} 个小组长（上限 ${cap}）**，再建新的会被拒绝。`,
      '注意口径：额度按**本会话累计创建**计算（不是「同时活着」也不是「正在跑回合」）；'
        + '**下级结束/被回收也**不**归还额度**（用户 2026-12-07：自动结束也不释放，避免越建越多）。',
      ...overNote,
      '',
      '这不是速度问题，是**额度**问题：每条线都要占模型并发、上下文与验收责任，',
      '超过这个数你无法逐条验收，最后只会得到一堆"看起来在跑、实际没人管"的线。',
      '',
      '处理方式（选一，**都不需要绕过门禁**）：',
      '1. **复用已有小组长**：`send_message` 给它加一件事（已结束的会自动冷恢复）——不占新额度，立刻可用；',
      '2. **需要更多额度**：让用户在「设置 → 插件 → 指挥者模式 → 限额」里调大「小组长上限」（0 = 不限）；',
      '3. 或者**调大上限**：额度按官方子智能体记录统计，**跨重启保留**（重启不会清零）。'
        + '注意 `interrupt_agent` 只停当前工作，**不**释放额度。',
    ]
    : [
      `**${who}本会话已累计创建 ${count} 个子智能体（上限 ${cap}）**，再建新的会被拒绝。`,
      '注意口径：额度按**本会话累计创建**计算（不是「同时活着」也不是「正在跑回合」）；'
        + '**下级结束/被回收也**不**归还额度**（用户 2026-12-07：自动结束也不释放，避免越建越多）。',
      ...overNote,
      '',
      '一个小组长的下级是**并行执行位**，不是越多越好：自己只有一双手，',
      '扇出超过上限时验收会变成走过场。',
      '',
      '处理方式（选一）：',
      '1. 等已有下级回报后**复用**（`send_message`，含冷恢复），不要重复建人；',
      '2. 把任务**合并**成一单，交给一位下级；',
      '3. 真需要更大扇出时，让用户调「每位小组长的子智能体上限」（0 = 不限）；'
        + '额度按官方记录统计，跨重启保留。',
    ];
  return { kind: 'deny', reason: detail.join('\n') };
}

/**
 * 1.96.1：**累计额度读不到**时的拒绝文案（硬门禁 fail-closed）。
 *
 * 为什么不再 fail-open：现场（session-af588779，2026-12-09）`listDescendants()` 超时后被
 * 当成「读不到 → 放行」，23 个小组长全部越过了上限 8。硬门禁的语义是「不确定就不放行」，
 * 但必须给可恢复的路径（重试 / 复用现有成员 / 调上限），否则会卡死正常的派发。
 *
 * @param {object} input - 判定输入。
 * @param {'lead' | 'subagent'} [input.kind] - 这一层建的是小组长还是子智能体。
 * @param {number} [input.limit] - 当前上限（0 = 不限，不会走到这里）。
 * @param {string} [input.ownerLabel] - 归属者文案（「指挥官本人」/「小组长 `x`」）。
 * @returns {{ kind: 'deny', reason: string }} 拒绝决策。
 */
export function evaluateBranchLimitUnavailable({ kind, limit, ownerLabel } = {}) {
  const isSubagent = kind === 'subagent';
  const what = isSubagent ? '子智能体' : '小组长';
  const who = typeof ownerLabel === 'string' && ownerLabel !== '' ? ownerLabel : (isSubagent ? '小组长' : '指挥官');
  const cap = Number.isFinite(limit) && limit > 0
    ? Math.floor(limit)
    : (isSubagent ? DEFAULT_MAX_SUBAGENTS_PER_LEAD : DEFAULT_MAX_LEADS);
  const setting = isSubagent ? '「每位小组长的子智能体累计上限」' : '「小组长累计上限」';
  return {
    kind: 'deny',
    reason: [
      `**暂时无法校验${who}的${what}累计额度（上限 ${cap}）**：读不到官方子智能体目录（会话目录读取超时或不可用）。`,
      '硬门禁**不会**在「读不到」时静默放行——那等于没有上限（现场：23 个小组长越过上限 8）。',
      '',
      '处理（选一）：',
      '1. **稍后重试**：基线读取失败后有约 30 秒冷却，之后会自动重试；通常第二次就能成功；',
      `2. **复用现有${what}**：\`send_message\` 给它加活（已结束的会冷恢复），不占新额度；`,
      `3. 确实需要更大额度：让用户在「设置 → 插件 → 指挥者模式 → 限额」里调大${setting}（0 = 不限）。`,
    ].join('\n'),
  };
}

/**
 * 额度已满时，**每回合**摆到指挥官眼前的「只能复用、不能新建」提示（1.99.21）。
 *
 * ## 现场（session-226682a2，用户 2026-12-12）
 *
 * 用户在界面里只看到一句「小组长配额已经用满，达到 13 个，上限为 8 个；因此无法新建小组长」，
 * 于是追问「不是可以复用吗？还有其他的小组长啊」。
 *
 * 事实：额度拒绝原文（`evaluateBranchLimit` 的 reason）里**第 1 条出路就是复用**，
 * 而且该会话的压缩摘要也保留了 `must reuse existing leads via send_message`。
 * 但**可复用名单不在每回合上下文里**：模型要么靠记忆（压缩后只剩一句），要么得自己想起
 * 去调 `list_agents`（而指挥者的 `list_agents` 默认被插件拦）。于是汇报里只剩"不能新建"。
 *
 * 所以这里把**额度状态 + 可复用名单 + 汇报要求**做成确定性注入：
 * 只要累计额度已满，`systemPrompt.context` 每回合都带着它，不再依赖模型记忆。
 *
 * ## 为什么包含「向用户汇报」这一条
 *
 * 用户要的不是"插件说过了"，而是"**我看到不能新建时，同时看到可以复用**"。
 * 汇报发生在模型侧，插件能做的是把要求写进它每回合都看得见的那段文本里。
 *
 * @param {object} input - 渲染输入。
 * @param {number} input.created - 本会话累计已创建的小组长数（额度口径，只增不减）。
 * @param {number} input.cap - 小组长上限（0 = 不限，调用方不应传 0）。
 * @param {{ name: string, status?: string }[]} [input.leads] - 直接下级快照（名字 + 状态）。
 * @param {number} [input.maxNames] - 名单最多列几个名字（默认 10）。
 * @returns {string} 上下文文本；额度未满 / 参数不合法时返回空串（不占 token）。
 */
export function renderQuotaExhaustedNotice({ created, cap, leads = [], maxNames = 10 } = {}) {
  const limit = Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : 0;
  const used = Number.isFinite(created) && created > 0 ? Math.floor(created) : 0;
  if (limit === 0 || used < limit) return '';
  const rows = (Array.isArray(leads) ? leads : [])
    .filter((row) => row !== null && typeof row === 'object' && typeof row.name === 'string' && row.name !== '')
    .map((row) => ({ name: row.name, status: typeof row.status === 'string' ? row.status : '' }));
  const shown = rows.slice(0, Math.max(1, Math.floor(Number(maxNames) || 10)));
  const lines = [
    '## 小组长额度已满：**只能复用，不能新建**',
    `本会话累计已创建 **${used} / ${limit}** 个小组长（额度只增不减：下级结束、被停、被回收都**不**归还）。`,
    '- **不要再调用 `subagent` / `subagent_fork` 建人**：会被门禁直接拒绝，白费一次回合；',
    '- 派活一律用 `send_message` **复用已有小组长**（不占新额度）：inactive / 离线的会被**冷恢复**，冷恢复失败再试 `session_resume_subagents`。',
  ];
  if (shown.length > 0) {
    const names = shown.map((row) => {
      const label = row.status === 'running' ? 'running' : (row.status === '' ? '' : row.status);
      return label === '' ? `\`${row.name}\`` : `\`${row.name}\`（${label}）`;
    }).join('、');
    lines.push(`可复用名单（${rows.length} 个）：${names}${rows.length > shown.length ? ` …还有 ${rows.length - shown.length} 个` : ''}`);
  } else {
    lines.push('可复用名单还没刷新出来：用 `team_task_list` 看各任务的 owner（owner 就是可复用的小组长），或直接 `send_message` 试（投递成功即证明可达）。');
  }
  lines.push('若某个小组长被判定为「历史超限的只读成员」而拒绝，按拒因改用最近活跃的前几个。');
  lines.push('');
  lines.push('**向用户汇报时，不要只说「无法新建 / 没有可派对象」**：必须同时给出「可复用谁」或「为什么确实没人可复用」——只说限制、不说出路，就是汇报不完整（用户 2026-12-12 当场追问过）。');
  return lines.join('\n');
}

/**
 * 「额度已满」提示的**摘要版**（3.1.0 上下文预算用）。
 *
 * 与 {@link renderQuotaExhaustedNotice} 同源：保留**计数**（`已创建 / 上限`）、
 * 「只能复用、不能新建」的结论、以及可执行的下一步（`send_message` 复用 / 名单去哪读），
 * 只压掉名单与展开说明。两函数同模块，避免改一处漏另一处。
 *
 * @param {object} input - 渲染输入（与完整版同参）。
 * @param {number} input.created - 本会话累计已创建的小组长数。
 * @param {number} input.cap - 小组长上限（0 = 不限，调用方不应传 0）。
 * @param {{ name: string, status?: string }[]} [input.leads] - 直接下级快照。
 * @param {number} [input.maxNames] - 名单最多列几个名字（摘要只列 3 个）。
 * @returns {string} 摘要文本；额度未满 / 参数不合法时返回空串。
 */
export function renderQuotaExhaustedSummary({ created, cap, leads = [], maxNames = 10 } = {}) {
  const limit = Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : 0;
  const used = Number.isFinite(created) && created > 0 ? Math.floor(created) : 0;
  if (limit === 0 || used < limit) return '';
  const rows = (Array.isArray(leads) ? leads : [])
    .filter((row) => row !== null && typeof row === 'object' && typeof row.name === 'string' && row.name !== '');
  const shown = rows.slice(0, Math.max(1, Math.floor(Number(maxNames) || 10)));
  const names = shown.map((row) => `\`${row.name}\``).join('、');
  const reusable = names === ''
    ? '可复用名单未刷新：用 `team_task_list` 看 owner，或直接 `send_message` 试。'
    : `可复用（${rows.length} 个）：${names}${rows.length > shown.length ? ` …还有 ${rows.length - shown.length} 个` : ''}。`;
  return [
    '## 小组长额度已满：**只能复用，不能新建**',
    `本会话累计已创建 **${used} / ${limit}** 个小组长（额度只增不减）。`,
    `- 不要再 ` + '`subagent` / `subagent_fork`' + ` 建人（会被拒绝，白费一回合）；`,
    `- 派活一律用 ` + '`send_message`' + ` 复用已有小组长（inactive / 离线的会冷恢复）；${reusable}`,
  ].join('\n');
}

/**
 * \`list_agents\` 这条工具的**节点预算**（1.99.4）。
 *
 * ## 为什么按规模放宽，而不是按"上限已生效"直接解禁
 *
 * \`list_agents\` 的代价模型（读运行时源码确认）：\`subagents.listDescendants(root)\` 会
 * **对树里每个节点各做一次 \`sessionQuery.observeSession(id)\`**——活会话走内存投影，
 * 冷会话要重放日志。所以代价 ≈ Σ(节点读取成本)，而历史大树的冷子会话日志很大，
 * 实测 325 个节点时 p50 518 秒。
 *
 * 分支上限（\`maxTeammates\` / \`maxFanoutPerLead\`）只约束**新建**，它解决不了三件事：
 *
 * 1. **历史大树不会缩**：额度是累计口径（只增不减），升级前建过的 325 个永远在树里；
 * 2. **用户可以调大上限**（0–64 / 0–64）：调到 64/64 时理论树 4161 个节点，比 325 更糟；
 * 3. **单节点成本与规模无关**：一个 8 组长的树，如果某个子会话日志几十万事件，仍然慢。
 *
 * 所以放宽的判据是**估算的节点数**（零 IO，见 \`estimateSubtreeSize\`），而不是"上限生效了"。
 * 预算取 40：默认上限（8 组长 × 每人最多 4 个 = 1 + 8 + 32 = 41）刚好落在边界附近，
 * 也就是说**默认配置下的正常会话可以放开**，而历史 325 的、或用户把上限调到很大的会话
 * 仍然走快照路径。
 */
export const LIST_AGENTS_NODE_BUDGET = 40;

/**
 * 估算某会话的**后代节点总数上界**（零 IO，纯内存）。
 *
 * 口径 = 累计直接下级数 + Σ(每个直接下级自己的累计创建数)。用**累计**（\`everCreated\`）
 * 而不是「当前活着」，因为 \`listDescendants\` 遍历的是持久 catalog——**已结束/已回收的
 * 子会话也在里面**，它们同样要各读一次。
 *
 * 为什么不用 \`listDescendants\` 本身来数：那正是要避免的慢操作（本模块存在的理由）。
 * 这里的每一步都是 Map 查找，几十个下级也是微秒级。
 *
 * @param {object} registry - \`createBranchRegistry()\` 的实例。
 * @param {string} rootSessionId - 根会话 id。
 * @returns {{ total: number, direct: number, byLead: { childId: string, descendants: number }[] }} 估算结果。
 */
export function estimateSubtreeSize(registry, rootSessionId) {
  const empty = { total: 0, direct: 0, byLead: [] };
  if (registry === null || typeof registry !== 'object') return empty;
  if (typeof rootSessionId !== 'string' || rootSessionId === '') return empty;
  if (typeof registry.createdIds !== 'function' || typeof registry.createdCount !== 'function') return empty;
  let direct = 0;
  try {
    direct = registry.createdCount(rootSessionId);
  } catch {
    return empty;
  }
  const byLead = [];
  let total = direct;
  let ids = [];
  try {
    ids = registry.createdIds(rootSessionId);
  } catch {
    ids = [];
  }
  for (const childId of ids) {
    let descendants = 0;
    try {
      descendants = registry.createdCount(childId);
    } catch {
      descendants = 0;
    }
    if (descendants > 0) byLead.push({ childId, descendants });
    total += descendants;
  }
  return { total, direct, byLead };
}
