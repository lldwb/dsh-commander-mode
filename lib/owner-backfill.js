/**
 * owner 会话自动回填（1.71.0）。
 *
 * ## 为什么需要
 *
 * 1.70.0 让**新派**的任务带上 `owner.sessionId`，但历史账本里 201 张任务全是 `owner.sessionId: null`，
 * 只有名字。按「保守判定」它们既不会被判失联、也不会被 Resume Brief 点名，于是重启后
 * 指挥官仍得自己摸现场——升级的收益只对新单生效。
 *
 * ## 回填规则（保守、可解释）
 *
 * 对每个**未结算**任务：
 *
 * 1. 取候选名字：`owner.name` 优先，其次 `assignment.ref`。
 * 2. 若该名字在**当前活着的 agent**里找到 → 写入它的 `sessionId`，`alive: true`（绑定成功）。
 * 3. 若当前有活 agent 列表（说明我们确实观察到了现场）但**找不到**这个名字：
 *    - 原 `sessionId` 已有且仍在活集合 → 保持（什么都不做）；
 *    - 否则 `alive: false`（**确定失联**，让 Resume Brief 能点名）。
 * 4. 读不到活 agent 列表 → **什么都不做**（`skippedUnknown`），不猜。
 *
 * 第 3 步是关键取舍：`alive: false` 是"我们观察过、它确实不在"，而不是"未知"。
 * 只有能读到现场时才敢下这个结论，否则一次加载顺序问题就会把全部任务标成失联。
 *
 * @module dsh-commander-mode/lib/owner-backfill
 */

/** 终态集合：这些任务不需要 owner。 */
const TERMINAL_STATES = new Set(['done', 'cancelled', 'failed', 'dropped']);

/**
 * 泛名黑名单：这些名字指的是**指挥者自己**或占位符，绝不能拿来匹配活 agent。
 *
 * 真实误判（干跑发现）：`6b630cba` 的任务 `owner.name` 写的是 `lead`，而根 agent 也叫 `lead`，
 * 于是一次回填把 2 张「小组长已失联」的任务**绑到了根会话自己身上**——比不修更糟。
 * 泛名只说明"有人接了"，不说明是哪一个，所以必须跳过。
 */
const GENERIC_OWNER_NAMES = new Set(['lead', 'root', 'commander', 'main', 'self', 'agent', 'owner', 'unknown', '?', '-']);

/**
 * 归一化名字（去空白、小写；用于与 agent 名比对）。
 *
 * @param {unknown} value - 原始值。
 * @returns {string} 归一化名字；非法返回空串。
 */
export function normalizeOwnerName(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * 把活 agent 列表变成 `名字 → sessionId` 的映射。
 *
 * @param {Array<{ name?: unknown, session?: { id?: unknown } }>} [agents] - 活 agent 列表。
 * @returns {Map<string, string>} 归一化名字 → sessionId。
 */
export function liveSessionsByName(agents) {
  const map = new Map();
  for (const agent of Array.isArray(agents) ? agents : []) {
    const name = normalizeOwnerName(agent?.name);
    const sessionId = typeof agent?.session?.id === 'string' ? agent.session.id : '';
    if (name === '' || sessionId === '') continue;
    if (!map.has(name)) map.set(name, sessionId);
  }
  return map;
}

/**
 * 计算回填计划（**纯函数**，不改任务）。
 *
 * @param {{ tasks?: object[], liveByName?: Map<string, string>, liveSessions?: Set<string>, observed?: boolean }} input - 输入。
 * @returns {{ patches: Array<{ taskId: string, owner: { sessionId: string | null, name: string | null, alive: boolean } }>, bound: number, markedLost: number, skipped: number }} 计划。
 */
export function planOwnerBackfill({ tasks, liveByName, liveSessions, observed } = {}) {
  const patches = [];
  let bound = 0;
  let markedLost = 0;
  let skipped = 0;
  // `observed === false` 表示"没看到现场"（读不到 agent 列表）——一律不动作。
  if (observed !== true) return { patches, bound, markedLost, skipped };
  const byName = liveByName instanceof Map ? liveByName : new Map();
  const live = liveSessions instanceof Set ? liveSessions : new Set();

  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (task === null || typeof task !== 'object') continue;
    const taskId = typeof task.id === 'string' ? task.id : '';
    if (taskId === '') continue;
    if (TERMINAL_STATES.has(String(task.state))) continue;

    const ownerSessionId = typeof task.owner?.sessionId === 'string' && task.owner.sessionId !== ''
      ? task.owner.sessionId
      : null;
    // 已经绑到活会话：无需动作。
    if (ownerSessionId !== null && live.has(ownerSessionId)) continue;

    // 泛名（lead / root / commander…）只说明"有人接了"，不说明是哪一个，不参与匹配。
    const candidates = [normalizeOwnerName(task.owner?.name), normalizeOwnerName(task.assignment?.ref)]
      .filter((name) => name !== '' && !GENERIC_OWNER_NAMES.has(name));
    if (candidates.length === 0) { skipped += 1; continue; }

    let matchedSessionId = '';
    let matchedName = '';
    for (const candidate of candidates) {
      const sessionId = byName.get(candidate);
      if (typeof sessionId === 'string' && sessionId !== '') { matchedSessionId = sessionId; matchedName = candidate; break; }
    }
    if (matchedSessionId !== '') {
      // 只在 sessionId 真的变了才写（避免每轮重复落盘）。
      if (ownerSessionId === matchedSessionId && task.owner?.alive === true) continue;
      patches.push({
        taskId,
        owner: {
          sessionId: matchedSessionId,
          name: typeof task.owner?.name === 'string' && task.owner.name !== '' ? task.owner.name : matchedName,
          alive: true,
        },
      });
      bound += 1;
      continue;
    }

    // 观察过现场、但这个名字不在活 agent 里 → 确定失联。
    if (task.owner?.alive === false) continue;
    patches.push({
      taskId,
      owner: {
        sessionId: ownerSessionId,
        name: typeof task.owner?.name === 'string' && task.owner.name !== '' ? task.owner.name : null,
        alive: false,
      },
    });
    markedLost += 1;
  }

  return { patches, bound, markedLost, skipped };
}
