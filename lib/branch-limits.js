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
 * ## 为什么按「活着的下级数」而不是「此生创建过多少个」
 *
 * 语义是**同时存在的总量**（不是「正在跑回合」的数量）：一个小组长已经带了 16 个活着的下级
 * （含空闲但还没被运行时回收的），再开就该拒绝；那些已经结束（disposed）的不该继续占额度，
 * 否则长会话跑几轮就永久卡死。所以注册表只记**当前活着**的子会话，`agent/disposed` 时移除。
 *
 * 名额是**自动**释放的：本地子代理跑完且收件箱无待办时，运行时会 settle 并销毁它
 * （`subagent` manager 的 natural settlement → `handle.dispose()`）；`interrupt_agent`
 * 只是取消当前回合（官方原文：可稍后 `send_message` 继续），本地子代理停稳后同样走这条回收路径，
 * 外部执行（CC/Codex/ACP）则会 abort 后直接 dispose。**没有单独的「解散」操作**。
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
 * 默认 8 / 4 的依据：
 * - 指挥官带 8 位小组长 ≈ 8 条验收流，且 8×2 个活跃子级 ≈ 宿主 `maxActiveSubagents`（16）；
 * - 一位小组长带 4 个子智能体与协议原有分工口径一致（超过 4 就该拆成多张任务）。
 *
 * 想要更大的扇出就在设置页把这两个数调大（上限 16），代码里不再另存一份"建议值"。
 */
export const DEFAULT_MAX_LEADS = 8;
export const DEFAULT_MAX_SUBAGENTS_PER_LEAD = 4;

/**
 * 活子计数注册表。
 *
 * 形状：`parentSessionId → Set<childSessionId>`。用 Set 而不是计数，
 * 这样重复的 `agent/created`（同一会话被 resume）不会把额度加两次。
 *
 * @returns {object} 注册表 API。
 */
export function createBranchRegistry() {
  /** @type {Map<string, Set<string>>} */
  const children = new Map();
  /** @type {Map<string, string>} childSessionId → parentSessionId（便于 disposed 时反查） */
  const parentOf = new Map();

  return {
    /**
     * 记一个子会话（`agent/created` 时调用）。
     *
     * @param {string} parentSessionId - 父会话 id。
     * @param {string} childSessionId - 子会话 id。
     * @returns {void}
     */
    add(parentSessionId, childSessionId) {
      if (typeof parentSessionId !== 'string' || parentSessionId === '') return;
      if (typeof childSessionId !== 'string' || childSessionId === '') return;
      const existingParent = parentOf.get(childSessionId);
      if (existingParent !== undefined && existingParent !== parentSessionId) {
        // 极端情况：同一个会话被重新挂到别的父级。先从旧父级摘掉，避免两边都算。
        children.get(existingParent)?.delete(childSessionId);
      }
      parentOf.set(childSessionId, parentSessionId);
      let set = children.get(parentSessionId);
      if (set === undefined) {
        set = new Set();
        children.set(parentSessionId, set);
      }
      set.add(childSessionId);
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
      const set = children.get(parentSessionId);
      if (set === undefined) return;
      set.delete(childSessionId);
      if (set.size === 0) children.delete(parentSessionId);
    },

    /**
     * 当前活着的直接下级数。
     *
     * @param {string} parentSessionId - 父会话 id。
     * @returns {number} 数量（0 表示没有）。
     */
    count(parentSessionId) {
      if (typeof parentSessionId !== 'string' || parentSessionId === '') return 0;
      return children.get(parentSessionId)?.size ?? 0;
    },

    /** 清空（测试/卸载用）。 */
    clear() {
      children.clear();
      parentOf.clear();
    },
  };
}

/**
 * 判定一次「新建下级」是否超限。
 *
 * @param {object} input - 判定输入。
 * @param {'lead' | 'subagent'} input.kind - 这次建的是「小组长」（指挥官的直属下级）还是「子智能体」。
 * @param {string} input.parentSessionId - 父会话 id。
 * @param {number} input.current - 当前活着的直属下级数。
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
      `⚠️ 你已经**超出**上限 ${count - cap} 个（${count} > ${cap}）。这不是本次操作造成的，`,
      '常见原因是「老会话里已有一批活着的小组长」或「刚在设置里把上限调小」。',
      '在这种状态下**任何新建都会被拒**，直到活着的人数降到上限以下。',
      '额度只按**当前进程里活着**的下级计算：历史已结束的会话不占额度，重启后计数也从 0 开始。',
    ]
    : [];
  const detail = kind === 'lead'
    ? [
      `**${who}已经有 ${count} 个活着的小组长（总量上限 ${cap}）**，再建新的会被拒绝。`,
      '注意口径：这里算的是**同时存在（活着）**的下级**总量**（含空闲但还没被运行时回收的），不是「正在跑回合」的数量。'
        + '名额**自动**释放：下级跑完且无排队消息时，运行时会销毁它；想提前停一条线用 `interrupt_agent`'
        + '（停稳后走同一回收路径）。没有单独的「解散」操作。',
      ...overNote,
      '',
      '这不是速度问题，是**并发额度**问题：每条线都要占模型并发、上下文与验收责任，',
      '超过这个数你无法逐条验收，最后只会得到一堆"看起来在跑、实际没人管"的线。',
      '',
      '处理方式（选一，**都不需要绕过门禁**）：',
      '1. **复用已有小组长**：`send_message` 给它加一件事——最省额度，立刻可用；',
      '2. **释放额度**：让已完成的线回报并结算（`commander_ticket_update` done/cancelled），',
      '   或用 `interrupt_agent` 停掉确实不再需要的线（停稳后会被回收，额度随之释放）；',
      '3. 确实需要更大扇出时，让用户在「设置 → 插件 → 指挥者模式 → 限额」里调大',
      '   「小组长上限」（设为 0 = 不限）。',
    ]
    : [
      `**${who}已经有 ${count} 个活着的子智能体（总量上限 ${cap}）**，再建新的会被拒绝。`,
      '注意口径：这里算的是**同时存在（活着）**的下级**总量**（含空闲但还没被运行时回收的），不是「正在跑回合」的数量。'
        + '名额**自动**释放：下级跑完且无排队消息时，运行时会销毁它；想提前停一条线用 `interrupt_agent`'
        + '（停稳后走同一回收路径）。没有单独的「解散」操作。',
      ...overNote,
      '',
      '一个小组长的下级是**并行执行位**，不是越多越好：自己只有一双手，',
      '扇出超过上限时验收会变成走过场。',
      '',
      '处理方式（选一）：',
      '1. 等已有下级回报后**复用**（`send_message`），不要重复建人；',
      '2. 把任务**合并**成一单，交给一位下级；',
      '3. 真需要更大扇出时，让用户调「每位小组长的子智能体上限」（设为 0 = 不限）。',
    ];
  return { kind: 'deny', reason: detail.join('\n') };
}
