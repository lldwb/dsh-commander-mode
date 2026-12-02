/**
 * 指挥链分层压缩策略：给 `dsh-session-enhance` 的压缩逻辑提供「这一层该压多少、摘要要保什么」。
 *
 * ## 为什么按层分
 *
 * 指挥链三层在同一时刻关心的东西完全不同，用一套阈值/摘要口径会让两头都吃亏：
 *
 * | 层 | 上下文里真正该留的 | 可以大量丢的 |
 * |---|---|---|
 * | 指挥官（depth 0） | 用户原始需求、任务清单与 owner、待决问题、验收结论 | 工具调用的原始输出、文件内容细节 |
 * | 小组长（depth 1） | 任务书（objective/acceptance）、已改文件路径、验证输出、下级状态 | 大段源码、重复的报错堆栈 |
 * | 子智能体（depth 2） | 任务提示、最近的编辑与命令输出 | 与它无关的其它线 |
 *
 * 另外两层的**压缩时机**也不同：指挥官回合多、每回合增量小，可以更早压（0.62）；
 * 子智能体生命周期短、上下文小，压得太早会丢掉它刚读到的关键代码（0.72）。
 *
 * ## 契约
 *
 * 服务名固定为 {@link COMMANDER_COMPACTION_SERVICE}，形态：
 *
 * ```js
 * { policyFor(agent) → { level, pruneRatio, compactRatio, warningRatio, summaryFocus, keepNotes } }
 * ```
 *
 * `dsh-session-enhance` 通过 `agentPresets.serviceFor(agent, 'commanderCompaction')` 取它
 * （拿不到就用自己的默认值——两个插件互不依赖也能工作）。
 *
 * @module dsh-commander-mode/lib/compaction-policy
 */

/** 服务名（跨插件契约，改动即破坏兼容）。 */
export const COMMANDER_COMPACTION_SERVICE = 'commanderCompaction';

/**
 * 官方 `compaction-basic` 的默认触发比例：**任何层都不允许比它更早**。
 *
 * 为什么写死：阈值前移会让压缩更频繁地打断工作、丢上下文、并反复重放历史；
 * 真实事故里"提前压"并没有解决问题，只是把失败点挪前——摘要请求本身仍可能超窗，
 * 那要靠请求侧预算（`dsh-session-enhance` 1.33.0）解决。
 * 所以分层**不改触发时机**，只改「该保留什么」。
 */
export const OFFICIAL_PRUNE_RATIO = 0.6;
export const OFFICIAL_COMPACT_RATIO = 0.8;

/** 三层标识。 */
export const COMPACTION_LEVEL = Object.freeze({
  COMMANDER: 'commander',
  LEAD: 'lead',
  WORKER: 'worker',
});

/**
 * 每层的压缩策略。
 *
 * - `pruneRatio` / `compactRatio` / `warningRatio`：占**有效窗口**的比例；
 * - `summaryFocus`：拼进摘要指令的「必须保留」清单；
 * - `keepNotes`：给模型的一句话提醒（写进 checkpoint 可读性更好）。
 */
export const LEVEL_POLICIES = Object.freeze({
  [COMPACTION_LEVEL.COMMANDER]: Object.freeze({
    level: COMPACTION_LEVEL.COMMANDER,
    label: '指挥官',
    // 回合多、增量小，早压不心疼；但压完必须还能接着派活与验收。
    pruneRatio: OFFICIAL_PRUNE_RATIO,
    compactRatio: OFFICIAL_COMPACT_RATIO,
    warningRatio: 0.9,
    summaryFocus: '用户最初与最近的需求、每条任务的 id/状态/owner/验收结论、待用户决定的问题、下一步计划',
    keepNotes: '不要保留工具调用的原始输出与文件内容；只要结论、任务 id、owner 与验收状态。',
    rationale: '回合多、每回合增量小：压缩时最该留住的是「决策与状态」，原始输出早就可以丢。',
  }),
  [COMPACTION_LEVEL.LEAD]: Object.freeze({
    level: COMPACTION_LEVEL.LEAD,
    label: '小组长',
    pruneRatio: OFFICIAL_PRUNE_RATIO,
    compactRatio: OFFICIAL_COMPACT_RATIO,
    warningRatio: 0.9,
    summaryFocus: '任务书（目标 + 验收判据）、已修改的文件路径与关键改动、验证命令与结果、子任务进度',
    keepNotes: '保留文件路径与验收判据原文；大段源码与重复堆栈可以丢。',
    rationale: '既要接着干、又要能交差：任务书与验收判据必须逐字可查，源码细节可以让位。',
  }),
  [COMPACTION_LEVEL.WORKER]: Object.freeze({
    level: COMPACTION_LEVEL.WORKER,
    label: '子智能体',
    pruneRatio: OFFICIAL_PRUNE_RATIO,
    compactRatio: OFFICIAL_COMPACT_RATIO,
    warningRatio: 0.9,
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
  // 1.63.0：出口统一夹取——任何层都不许比官方默认更早触发。
  // 这是**防回退**：以后若有人按层写 0.45/0.62 之类的"提前压"，会在出口被夹回 0.6/0.8。
  return {
    ...policy,
    pruneRatio: clampToOfficial(policy.pruneRatio, OFFICIAL_PRUNE_RATIO),
    compactRatio: clampToOfficial(policy.compactRatio, OFFICIAL_COMPACT_RATIO),
  };
}

/**
 * 把某个比例夹到「不低于官方默认」。
 *
 * @param {unknown} value - 候选比例。
 * @param {number} official - 官方默认比例。
 * @returns {number} 夹取后的比例（≥ official）。
 */
export function clampToOfficial(value, official) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return official;
  return Math.max(official, numeric);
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
     * @returns {object} 该层策略（含 `level` / `label` / 三个比例 / `summaryFocus` / `keepNotes`）。
     */
    policyFor(agent) {
      return policyOf(detectLevel(agent));
    },
  };
}
