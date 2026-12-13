/**
 * 指挥链分层压缩策略：告诉 `dsh-session-enhance`「这一层的摘要要保住什么」。
 *
 * ## 为什么按层分
 *
 * 指挥链三层在同一时刻关心的东西完全不同，用一套摘要口径会让两头都吃亏：
 *
 * | 层 | 上下文里真正该留的 | 可以大量丢的 |
 * |---|---|---|
 * | 指挥官（depth 0） | 用户原始需求、任务清单与 owner、待决问题、验收结论 | 工具调用的原始输出、文件内容细节 |
 * | 小组长（depth 1） | 任务书（objective/acceptance）、已改文件路径、验证输出、下级状态 | 大段源码、重复的报错堆栈 |
 * | 子智能体（depth 2） | 任务提示、最近的编辑与命令输出 | 与它无关的其它线 |
 *
 * ## 1.93.0：不返回比例了（修复「静默覆盖用户配置」）
 *
 * 1.61.0 起本服务返回每层的 `pruneRatio` / `compactRatio`；1.63.0 又把它们统一夹回官方
 * 默认（0.6 / 0.8）。审计（2026-12-07）发现这带来一个真实缺陷：`dsh-session-enhance`
 * 的 `tierOptions()` 是「层里有值就用层」——**只要本服务在，用户在 session-enhance 设置里
 * 配的 prune/compact 比例就被静默忽略**，而且三层的值其实完全相同（夹取后），
 * 「分层」只剩一个名义。
 *
 * 所以 1.93.0 起：**本服务只负责摘要要点**（`summaryFocus` / `keepNotes`），不返回任何
 * 比例——阈值完全交给 `dsh-session-enhance` 的全局配置（用户可调，默认 0.6 / 0.8，
 * 与 `compaction-basic` 一致）。这也就与「极简模式」的压缩行为对齐：极简模式在压缩配置上
 * 没有任何额外覆盖，用的就是官方默认。
 *
 * 为什么不借注意力之名把阈值提前：`blockedTools` / 工作区约定的审计结论是「提前压并不会
 * 解决问题，只是把失败点挪前」；极小化的收益应来自**工具面与提示词**（见
 * `lib/attention-surface.js`），而不是更频繁地摘要。
 *
 * ## 契约
 *
 * 服务名固定为 `commanderCompaction`，形态：
 *
 * ```js
 * { policyFor(agent) → { level, label, summaryFocus, keepNotes, rationale } }
 * ```
 *
 * `dsh-session-enhance` 通过 `agentPresets.serviceFor(agent, 'commanderCompaction')` 取它；
 * 拿不到就用它自己的默认值——两个插件互不依赖也能工作。
 *
 * @module dsh-commander-mode/lib/compaction-policy
 */

/** 服务名（跨插件契约，改动即破坏兼容）。 */
export const COMMANDER_COMPACTION_SERVICE = 'commanderCompaction';

/** 官方 `compaction-basic` 的默认触发比例（仅作文档基线；本服务不再覆盖比例）。 */
export const OFFICIAL_PRUNE_RATIO = 0.6;
export const OFFICIAL_COMPACT_RATIO = 0.8;

/** 三层标识。 */
export const COMPACTION_LEVEL = Object.freeze({
  COMMANDER: 'commander',
  LEAD: 'lead',
  WORKER: 'worker',
});

/**
 * 每层的摘要策略。
 *
 * - `summaryFocus`：拼进分块摘要指令的「必须保留」清单；
 * - `keepNotes`：给模型的一句话提醒（写进 checkpoint 可读性更好）；
 * - `rationale`：为什么这一层要这么保。
 *
 * **不含任何比例字段**：阈值归 `dsh-session-enhance` 的用户配置管（见模块注释）。
 */
export const LEVEL_POLICIES = Object.freeze({
  [COMPACTION_LEVEL.COMMANDER]: Object.freeze({
    level: COMPACTION_LEVEL.COMMANDER,
    label: '指挥官',
    summaryFocus: '用户最初与最近的需求、每条任务的 id/状态/owner/验收结论、待用户决定的问题、被拒绝的方案、下一步计划',
    keepNotes: '不要保留工具调用的原始输出与文件内容；只要结论、任务 id、owner、验收结论与待决问题。',
    rationale: '状态由官方时间线落进会话日志（计划/进度）与团队任务板（协作），摘要只需要保住「决策与状态」；原始输出早就可以丢。',
  }),
  [COMPACTION_LEVEL.LEAD]: Object.freeze({
    level: COMPACTION_LEVEL.LEAD,
    label: '小组长',
    summaryFocus: '任务书（目标 + 验收判据）、已修改的文件路径与关键改动、验证命令与结果、子任务进度',
    keepNotes: '保留文件路径与验收判据原文；大段源码与重复堆栈可以丢。',
    rationale: '既要接着干、又要能交差：任务书与验收判据必须逐字可查，源码细节可以让位。',
  }),
  [COMPACTION_LEVEL.WORKER]: Object.freeze({
    level: COMPACTION_LEVEL.WORKER,
    label: '子智能体',
    summaryFocus: '分到的任务原文、最近读到的关键代码/配置、已执行的命令与输出摘要、当前进度',
    keepNotes: '生命周期短：优先保留最近的工作现场，不要为了省 token 丢掉刚读到的关键细节。',
    rationale: '生命周期短、上下文小：通常根本到不了阈值；真要压时，最近的工作现场最贵。',
  }),
});

/**
 * 判定 agent 在指挥链里的层级。
 *
 * 判据顺序：`delegationDepth`（0/1/2）→ `isDelegatedAgent` 布尔 → 默认指挥官。
 * 读不到身份时按**指挥官**处理：漏压比错压安全（错压会丢掉待决问题）。
 *
 * @param {{ session?: { header?: () => any, requestHeader?: () => any } }} [agent] - Agent。
 * @returns {string} 层级标识（`commander` / `lead` / `worker`）。
 */
export function detectLevel(agent) {
  try {
    let header;
    const session = agent?.session;
    if (typeof session?.requestHeader === 'function') header = session.requestHeader();
    if (header === undefined && typeof session?.header === 'function') header = session.header();
    const depth = Number(header?.delegationDepth);
    if (Number.isSafeInteger(depth) && depth >= 0) {
      if (depth === 0) return COMPACTION_LEVEL.COMMANDER;
      if (depth === 1) return COMPACTION_LEVEL.LEAD;
      return COMPACTION_LEVEL.WORKER;
    }
  } catch {
    // 读不到就走默认。
  }
  return COMPACTION_LEVEL.COMMANDER;
}

/**
 * 取某一层的策略（不可变拷贝，调用方改不动）。
 *
 * @param {string} level - 层级标识。
 * @returns {object} 策略。
 */
export function policyOf(level) {
  const policy = LEVEL_POLICIES[level] ?? LEVEL_POLICIES[COMPACTION_LEVEL.COMMANDER];
  return { ...policy };
}

/**
 * 构造对外的服务对象。
 *
 * @returns {{ policyFor: (agent?: object) => object }} 服务。
 */
export function createCompactionPolicyService() {
  return {
    /**
     * 给某个 agent 的压缩策略。
     *
     * @param {object} [agent] - Agent。
     * @returns {object} 该层策略（`level` / `label` / `summaryFocus` / `keepNotes` / `rationale`）。
     */
    policyFor(agent) {
      return policyOf(detectLevel(agent));
    },
  };
}
