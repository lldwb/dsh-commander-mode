/**
 * `dsh-commander-mode` 的配置：schema、默认值、读取器。
 *
 * ## 为什么这里终于声明了 `Config`
 *
 * 0.1.x 故意不声明 schema（零依赖）。0.2.0 加了「可配置的多模型 specialist 名册」，
 * 而 DSH 的规则是：**只有声明了 `Config` 的行才会出现在「设置 → 插件」里**，只有打了
 * `.volatile()` 的字段才能被设置页读写。所以名册必须走 schema。
 *
 * 代价是引入唯一一个依赖 `@deepseek-ai/schemastery`（装进本包 `node_modules` —— profile
 * 下解析不到随附包，见 `dsh-plugin-settings-page` skill §5）。其余能力仍然全部通过
 * `ctx` 拿，不 import 任何随附包。
 *
 * ## 两条硬约束
 *
 * 1. **`cordis.patch.yml` 里写过的每个键这里都必须声明**：按 id 定向的 patch 会**整块
 *    替换** `config`，不做深合并；而声明了 schema 之后，未知键会被 schema 拒绝。
 * 2. **`.volatile()` 只能加在数组这一层**：schemastery 禁止 volatile 嵌套 volatile，
 *    名册元素里的字段不能再各自 volatile。
 *
 * ## 读 volatile 字段要宽容
 *
 * 解析后的 volatile 字段是**引用**（有 `.get()`），但单测与手写解析路径拿到的是普通值。
 * `readSpecialists()` / `readMaxSpecialists()` 同时接受两种形态。
 *
 * @module dsh-commander-mode/lib/config
 */

import z from '@deepseek-ai/schemastery';

import { DEFAULT_BLOCKED_TOOLS } from './guard.js';
import { cloneDefaultSpecialists } from './presets.js';
import { normalizeHygieneConfig } from './hygiene.js';

// 等待门禁相关常量（`MIN_MAX_WAIT_MS` / `MAX_MAX_WAIT_MS` / `maxWaitMs`）已随
// 「禁止等待子智能体、不设开关」整体移除 —— 见 `lib/guard.js` 的 `evaluateWaitForbidden()`。

// ---------------------------------------------------------------- schema ---

/**
 * 一个 specialist 的配置形状。
 *
 * `id` 同时是工具名的后缀（`subagent_<id>`），所以限制成 kebab/snake 风格的小写标识符：
 * 它要能出现在工具名里，也要能被人一眼认出来是谁。
 *
 * ## provider / model 是可空的
 *
 * 出厂预置名册里这两栏是空串，语义 = **继承指挥者（父会话）的模型路由**。原因很实际：
 * 预置名册不能硬编码任何 provider/model —— 不同部署可用的模型完全不同，写死了在别人的
 * 部署里就是一条坏配置。用户想给某个专家绑定专属模型时，在设置页把两栏都填上。
 *
 * 校验上要求**两栏要么都空、要么都填**（一半填一半空 = 路由不完整）：schema 表达不了
 * 这种跨字段约束，由 `lib/specialists.js` 的 `normalizeRoster()` 兜底。
 */
export const SpecialistSchema = z.object({
  id: z.string().required().pattern(/^[a-z][a-z0-9_-]{0,47}$/),
  provider: z.string().default(''),
  model: z.string().default(''),
  description: z.string().required(),
  persona: z.string(),
  reasoningEffort: z.string(),
  maxTokens: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER),
});

/**
 * 本插件 Loader 行的完整配置。
 *
 * `specialists` 是**唯一**的 volatile 字段：设置页只编辑它，其余都是加载期配置
 * （改它们要改 profile patch / 重新加载）。
 *
 * `specialists` 的默认值是**出厂预置名册**（`lib/presets.js`，按主流软件开发生命周期
 * 划分的 6 个专家，模型继承指挥者）。用户要开箱为空，可以在 profile patch 里显式写
 * `specialists: []`。
 */
export const Config = z.object({
  /**
   * 任务监督者（1.66.0，参考 OpenClaw 的 Advisor）：按时间/工具调用次数审查指挥者是否跑偏，
   * 命中就注入**一句**纠正；在正轨上不干预。**默认关闭**（与 Advisor 一致：每次审查多一次判断成本）。
   *
   * 判据是确定性的（零模型成本）：重复失败步骤、等待已完成的工作、范围外改动、报 ready 无证据。
   */
  specialists: z.array(SpecialistSchema).default(cloneDefaultSpecialists()).volatile(),

  /** 名册条数上限（防御性：每个 specialist 都意味着一个 preset + 一个工具）。 */
  maxSpecialists: z.number().step(1).min(0).default(20),

  /** 是否强制"规划/拆分完成后先让用户确认"——本模式的核心要求。 */
  confirmPlan: z.boolean().default(true),

  /**
   * 「一次只问一个问题」硬门禁（1.99.17，默认开）。
   *
   * `ask_user_question` 的 `questions` 一次只放 1 个；≥2 个会被 `tools/pre-execute`
   * 直接拒绝，并给可执行出路（保留第 1 个重试，或合并成一个决策用选项表达）。
   * 起因（用户提供的教程要点）：一次抛多个问题，用户会漏答、答错，方向修正成本更高。
   * 关掉（false）退回只靠协议文字约束——留给确实需要批量提问的部署。
   */
  oneQuestionAtATime: z.boolean().default(true),

  /** 是否强制"子代理之间有分歧时交回用户"。 */
  escalateOnConflict: z.boolean().default(true),

  /**
   * 一位**指挥官**最多允许**累计创建**多少个小组长（1.87.1 起是硬门禁；默认 16，0 = 不限）。
   *
   * 额度口径（1.89.0，用户 2026-12-07）：按**本会话累计创建**数计，只增不减——下级结束/被运行时回收
   * 也**不**归还额度（「自动结束也不应该释放额度，否则就是越来越多」）。累计数按官方子智能体记录
   * （持久 catalog，含已完成/已回收）统计，**跨重启保留**；只有删除会话/记录才会清零。
   * 当前活着的集合只用于 1.88.0 的「超限存量只读」判定（前 n 个按最近活跃可用、其余只读）。
   * 1.87.1 之前它只是写进协议的建议值，没有门禁；现在配置值既是建议也是硬上限。
   *
   * 1.91.0：**可配范围**上限 16 → **64**（累计额度对长会话 16 太小）；并修掉包内
   * `cordis.patch.yml` 写死的 `maxTeammates: 16`（它覆盖默认值，导致「设置页显示 8、门禁实际 16」）。
   * 3.1.0：**默认值** 8 → **16**（用户 2026-12-13 选 A：长会话里 8 位小组长不够用，
   * 每多一位就多一轮"额度已满、只能复用"的误伤）。这是"防失控的兜底"，不是上下文优化手段。
   * ⚠️ 包内 patch **不得**再显式写这三个限额键（回归测试 `default-config-consistency` 会拦）。
   */
  maxTeammates: z.number().step(1).min(0).max(64).default(16).volatile(),

  /**
   * 允许指挥者在**子树规模不大**时使用 `list_agents`（1.99.4 引入，1.99.5 起**默认开**）。
   *
   * 背景：1.80.0 起 `list_agents` 对指挥者**无条件拒绝**（大会话上实测 p50 518 秒）。
   * 1.96.1 有累计额度门禁后重新评估，结论是"可以按规模放宽，但不能直接解禁"：
   * 历史大树不缩、用户可把上限调到 64/64、且单节点成本与规模无关。
   *
   * 为什么会有一条"默认开"的历史：1.99.4 首次放宽时**默认关**——真机验证发现放行后
   * `list_agents` 在指挥者模式抛 `Cannot read properties of undefined (reading 'kind')`。
   * 根因随后定位：是本插件自己的 pre-execute 门禁在"放行"分支写了 `return undefined`，
   * 而运行时（`dsh-tools/lib/pipeline.js` 的 `prepare`）把 waterfall 结果直接当决策对象读
   * `decision.kind`。改成 `return next()` 后真机通过，1.99.5 起默认开。
   *
   * 打开后：估算后代数 ≤ `LIST_AGENTS_NODE_BUDGET`（默认 40，与默认上限 8×4 对齐）时放行，
   * 超预算仍拒绝并附快照。
   *
   * **故意不 volatile**：这是运维逃生阀（出问题时可写 `relaxListAgents: false` 退回浏览器硬拦），
   * 不是日常配置项——放上设置页只会增加误点面。
   */
  relaxListAgents: z.boolean().default(true),

  /**
   * 分支额度是否**放行即记账**（1.99.6 引入，1.99.8 起**默认开**）。
   *
   * 这是修复「上限 8 却建成 10 个」的核心（见 lib/branch-ledger.js）：旧实现靠
   * `agent/created` 计数，而那一刻 `requestHeader()` 还不可用，**额度从没记过一笔**。
   * 改成放行即记账 + 落盘账本后，额度不再依赖那个时刻。
   *
   * 1.99.8 才敢默认开的原因：落盘曾是**整份覆盖**，而 `apply()` 在同一进程会被调两次
   * （顶层行 + preset 子行），两个实例互相覆盖 → 「内存 2、落盘 1」，重启少算 1。
   * 现在写盘前先读回做**单调并集合并**（`mergeInto`），跨实例不再丢数据，真机实测
   * 上限 2 时恰好建成 2 个、落盘 count=2。
   *
   * 打开后：放行即 `bumpQuota`（落盘、单调），工具失败时返还；
   * 额度不再依赖 `agent/created`（那一刻 `requestHeader()` 是 undefined，永远不计数）。
   */
  countQuotaOnAllow: z.boolean().default(true),

  // ---------------------------------------------- 三层指挥链（3.0.0） ---

  /**
   * 是否启用「只有小组长改进度与排期」的确定性门禁（默认开启）。
   *
   * 开启时 `lib/guard.js` 的三条门禁在 `tools/pre-execute` 上生效，只拦**指挥官本人**：
   *
   * - `team_task_update` 的 `claim` / `release` / `complete` / `reopen` / `set_dependencies`
   *   （`evaluateBoardWrite`）；`reassign` / `edit` / `delete` 仍由指挥官做；
   * - `commander_ticket_update` 的六态回报 `progress` / `waiting` / `ready` / `blocked` /
   *   `failed`（`evaluateTicketWrite`，它会投影到共享任务板，绕道同样算改进度）。
   *   执行者的正常回报走 `commander_ticket_report`（同一投影路径；1.97.0）。
   *
   * 关掉后退化为**只靠协议约束**（2.x 的行为）：文本仍在，但没有硬拦截。子级
   * （小组长 / 子智能体）与身份读不出来的调用一律放行——门禁的默认方向是"宁可漏拦"。
   *
   * ## ⚠️ 7.0.0：它**不能**放开派发通道硬规则
   *
   * `workflow` / 名册生成的一次性专家（`subagent_<id>`）/ Worker Session（`commander_worker_*`）
   * 对指挥官是**不可配置的硬门禁**（用户硬要求，见 `lib/guard.js` 的
   * `evaluateCommanderChannels()`）。本开关只控制"任务板写入 / 工单推进状态"这两条，
   * 设成 `false` 也**不会**让指挥官能换派发通道。
   */
  delegationHierarchy: z.boolean().default(true),

  /**
   * 任务登记册与监督器（9.0.0）。
   *
   * 登记册是跨回合/压缩/重启的任务状态事实源；监督器按 12 条规则主动催办、续跑、
 * 3.0.0：这段说明属于已删除的监督器（自建任务跟进系统），保留只为提醒后来者别再引回。
   *
   * 旧的 `syncGuard`（结算同步看板）与 `stallWatchdog`（停滞看门狗）在 9.0.0 被
   * 这套机制取代：看板换成登记册上下文，看门狗换成监督器的 `idle-open-work` 规则。
   * 旧 profile patch 里的这两个键仍会被接受（进 `DEPRECATED_CONFIG_KEYS`，只 warning）。
   */
  /**
   * 启动时自动把 schemaVersion 1 的旧账本迁移到 v2（默认开）。
   *
   * 开：启动前备份 `.bak-<时间戳>` → 迁移 → 原子写回；失败则**不碰原文件**，
   * 进入「写保护」（本次运行内存里继续工作、但不落盘），并在上下文提示手动修复。
   * 关：旧账本存在时同样进入写保护，等用户运行 `commander-migrate`。
   */
  /**
   * 账本最多保留多少条任务（超出后裁剪最老的已结束任务；未结束任务永远保留）。
   *
   * 9.0.0 起取代旧的 `maxTickets`（旧键仍可被接受，只产生 deprecation warning）。
   */
  /**
   * 同一会话**同时进行**的任务上限（`working` 计数）。默认 **8**（1.68.0 起；此前是 4）。
   * `0` = 不限。协议文本里不再写死具体数字——只描述配置项与"看门禁拒因取当前值"。
   *
   * 「派出的人太多」是互相覆盖的第一原因：并行线越多，验收与通知越串不起来，写同一批文件
   * 的概率也越高。超过上限时派发门禁会拒绝，要求先收口/取消已有任务。
   */
  /**
   * 是否允许**同一工作区域**内并行派发（默认 false）。
   *
   * 判据是写作用域的公共目录前缀（至少 2 段，如 `应用/runs`）。默认拒绝：同区域并行几乎
   * 必然互相覆盖；换人请用 `commander_ticket_create` 的 `supersedes` 显式接管旧任务。
   */
  /**
   * 一个回合至少要推进几件任务（1.57.0，默认 2；设为 1 等于关闭该提醒）。
   *
   * 指挥官天生并行推进多条任务；只做一件（或只发一条催办）就结束回合，会在收尾时被点名。
   * 判据只认派新执行者 / 建任务 / 改任务状态，催办与自查不算推进。
   */
  minTurnAdvances: z.number().step(1).min(1).max(8).default(2),

  /**
   * 一位小组长最多允许**同时存在**几个子智能体（1.58.0 建议值，1.87.1 起是硬门禁；默认 6，0 = 不限）。
   *
   * 额度口径同 `maxTeammates`：按**本会话累计创建**数计（1.90.0），下级结束也不归还；
 * 累计数按官方持久记录统计，**跨重启保留**。
   * 实测（8ec2b056）：100 位小组长里 39 位一个都没派（自己干），而有一位派了 34 个——
   * 两个极端都低效。超过这个数应当拆成多张任务。
   *
   * 3.1.0：默认 4 → **6**（同一批场景里"一位组长扇 4 个"经常刚好卡住合理的并行切片）。
   */
  maxFanoutPerLead: z.number().step(1).min(0).max(64).default(6).volatile(),

  /** 4.0.0：活跃团队/任务预算（0 = 不限；累计额度仍由 maxTeammates/maxFanoutPerLead 兜底）。 */
  maxActiveLeads: z.number().step(1).min(0).max(64).default(4).volatile(),
  maxOpenTasks: z.number().step(1).min(0).max(1000).default(30).volatile(),
  maxOpenBoardTasks: z.number().step(1).min(0).max(500).default(20).volatile(),

  /** 4.0.0：会话内自动清理/归档/过期策略（默认全自动；键值见 lib/hygiene.js）。 */
  hygiene: z.object({
    enabled: z.boolean().default(true),
    sweepIntervalMs: z.number().step(1).min(1000).max(3_600_000).default(60_000),
    ownerReclaimMs: z.number().step(1).min(1000).default(1_800_000),
    stalePendingMs: z.number().step(1).min(1000).default(86_400_000),
    staleActiveMs: z.number().step(1).min(1000).default(259_200_000),
    staleBlockedMs: z.number().step(1).min(1000).default(604_800_000),
    completedRetentionMs: z.number().step(1).min(1000).default(604_800_000),
    closedTreeRetentionMs: z.number().step(1).min(0).default(86_400_000),
    autoRemoveClosedTrees: z.boolean().default(true),
  }).default({}).volatile(),

  /**
   * 退化输出看门狗（7.22.0，默认开）。
   *
   * 模型陷入重复循环（如 `Emit. Now. OK.` 无限重复）时，**在生成中途掐断**当前回合，
   * 并把"改用工具、分段写文件"的说明排给下一回合。
   * 实测一次退化烧掉 322,334 字输出才被 max-tokens 截断。
   */
  degenerationGuard: z.boolean().default(true),

  /** 指挥者**不许自己调用**的工具名；传 `[]` 只留协议约束。 */
  blockedTools: z.array(z.string()).default([...DEFAULT_BLOCKED_TOOLS]),

  /**
   * 注意力面（1.93.0）：只裁剪**指挥者本人**的工具表与提示词，小组长 / 子智能体不受影响。
   *
   * 依据（用户 2026-12-07）：LLM 的注意力是稀缺资源，内容越杂效果越差；极简模式（minimal）
   * 只有 2 个模型工具、46 字符人设，效果最好。指挥者需要的是判断与调度，不是全套执行工具。
   *
   * - `leanTools`：把保留清单之外的工具从指挥者工具表里摘掉（默认开）；
   * - `leanPrompt`：把 devkit 工作区约定在指挥者模式里换成精简备忘，并摘掉被隐藏工具的
   *   guidance 段落（默认开）；
   * - `leanDelegated`：同一套注意力面是否也作用于小组长 / 子智能体（默认开；关闭后它们恢复
   *   完整工具集与完整约定）；
   * - `keepTools`：在默认保留清单之外再追加保留的工具名；
   * - `hideTools`：强制隐藏的工具名（优先级高于保留清单）。
   */
  attention: z.object({
    leanTools: z.boolean().default(true),
    leanPrompt: z.boolean().default(true),
    leanDelegated: z.boolean().default(true),
    keepTools: z.array(z.string()).default([]),
    hideTools: z.array(z.string()).default([]),
  }).default({}),

  /** 是否把长文协议注册成 skill（`commander-mode`）。 */
  registerSkill: z.boolean().default(true),

  // ------------------------------------------------ 上下文与回传预算（3.1.0） ---

  /**
   * 每轮注入的**运行时上下文**字符硬上限（3.1.0；默认 **1500**，`0` = 不限）。
   *
   * ## 为什么需要
   *
   * 实测两份长会话（`session-226682a2` / `session-333917ef`）：每轮注入的 runtime-context
   * **p50 2.4–3.0K**、累计 **310–548 万字符**。它每轮都在模型眼前，而真正需要"每轮提醒"的
   * 内容（额度已满、离线下级、谷峰暂停）通常只有几十到几百字符——超出的部分全是**明细**：
   * 每个下级的名字/状态/恢复建议逐条铺开。这些明细让模型每轮多读几千字符，却几乎不改决策。
   *
   * ## 怎么裁
   *
   * 超预算时按**优先级**从低到高把次要段落替换成它自己的摘要（保留段标题、计数与"下一步"），
   * 并在末尾固定附一行「上下文预算：已压缩 N 项……」告诉模型明细去哪读。裁剪逻辑在
   * `lib/context-budget.js`（纯函数，三态单测）。
   *
   * `0` = 不限（退回 3.0.1 行为）。它**不**影响协议 section（那是 `renderCommanderSection`）。
   */
  runtimeContextBudget: z.number().step(1).min(0).max(20_000).default(1_500).volatile(),

  /**
   * 宿主重启后**自动唤醒**离线下级（3.2.0；默认开）。
   *
   * ## 为什么必须有确定性动作
   *
   * `lib/reboot-resume.js` 每轮都会列出「离线但仍在册」的下级，但 2026-12-13 的现场
   * （`session-226682a2`）里，宿主 17:20 重启后指挥者只唤醒了 3 个，把其余 10 个当成
   * 「已完成，不用恢复」，并行度停在 3/16；而且提示让它调用的
   * `session_resume_subagents` 被本插件自己拒绝。
   *
   * 所以首回合由插件**直接**用 `subagents.sendMessage` 冷恢复离线的直属下级（只读一次
   * `subagentCatalog`，不遍历整棵树），按 `capacityOf()` 的剩余名额截断。唤醒发的是中性
   * 续做消息：没做完就接着做、做完就回报并停下。它**不新建**任何会话，也不占累计额度。
   *
   * 关掉（false）退回 3.1.0 的行为：只提示，由模型自己决定唤醒谁。
   */
  autoResumeOnRestart: z.boolean().default(true).volatile(),

  /**
   * 子代理**每次响应**的输出 token 上限（3.1.0；默认 **0 = 不设**）。
   *
   * ## 这是唯一能硬控"完成通知体量"的官方杠杆
   *
   * 完成通知（`subagent-settled`）正文里带着子代理的最终答复**原文**，实测 p50 1.77K、
   * **max 16.5K**、累计 42–78 万字符；而官方 subagent **没有任何通知体量配置项**，插件也
   * **无法改写已投递的通知**。唯一能压它的是子代理自己的输出上限——官方 `tool-subagent`
   * 行的 `agentOptions.maxTokens`。
   *
   * ## 副作用（默认关的理由）
   *
   * 它限制的是子代理**所有**响应，不只是最终答复：长报告、长代码、长日志转写都会被截断，
   * 甚至可能让它在半句话上停下。所以默认 **0（不设）**，优先用协议约束（派活时要求
   * ≤1500 字符摘要、详情写文件给路径）。
   *
   * > 0 时的落点：`lib/capabilities.js` 会把 `agentOptions: { maxTokens }` 写进 delegation 组的
   * `tool-subagent` / `tool-subagent-fork` 两行配置（preset 在加载时拼装）。**改完要重启**
   * ——preset 组合是加载期算好的。
   */
  delegateMaxOutputTokens: z.number().step(1).min(0).max(1_000_000).default(0),

  // ---------------------------------------------------------- 0.6.0 工单账本 ---

  /**
   * 是否启用工单账本（`commander_ticket_*` 工具 + 看板 + 计划授权门禁）。
   *
   * 关掉后退化为 0.5.0 的行为：只有同步看板与协议，没有工单、没有 Mandate 门禁。
   */
  /**
   * 账本文件位置。空 = 默认 `<DSH_HOME>/commander/<profile>.json`。
   *
   * 相对路径以 `DSH_HOME` 为基准；以 `.json` 结尾视为文件，否则视为目录（里面放
 * `branch-ledger.json`）。额度是"跨会话的累计状态"，不要放进临时目录。
   */
  stateDir: z.string().default(''),

  /**
   * 派发新工作前是否必须有用户确认的计划授权（Mandate）。
   *
   * 开启时：没有 `ask_user_question`（问题 id=`commander-plan`，选项「确认，开始执行」）
   * 的确认，派发 specialist / workflow / subagent / subagent_fork 会被**确定性拒绝**。
   *
   * **5.0.0 起默认关闭**：合并成一个模式后，计划授权属于"严格指挥流程"的可选项——
 * 3.0.0：派发不再依赖工单或计划授权——计划写时间线，协作写官方团队任务板。
   * 都先拿授权。需要旧版指挥者的严格流程时把它打开。
   */
  /**
   * 是否要求每次派发都带工单 id（`[ticket:t-N]` 或 specialist 的 ticket 参数）。
   *
   * **5.0.0 起默认关闭**（同上）：工单是可选记账工具，不是每次派活的门槛。
   */
  // ------------------------------------------------- 共享任务板投影（1.2.0） ---

  /**
   * 是否把工单自动投影到 Agent Teams 共享任务板（B）。
   *
   * 只在部署里有 `agentTeams` 服务、且当前 agent 是 Team 成员时生效；否则所有投影
   * 都是 no-op，行为与 1.1.x 完全一致。
   */
  /**
   * Team 通道（`subagent` / `subagent_fork` 建小组长）是否要求工单已有有效投影任务（D-1）。
   *
   * 没有 Agent Teams 时自动跳过；投影创建失败时拒绝会让派发卡住，所以可关掉。
   */
  /**
   * Team 通道派发是否要求 prompt 首行带 `[task:task-N]` 且与投影一致（D-2）。
   *
   * 默认关闭：投影已由插件自动建立，强制模型复述 task id 只会增加一轮重试。
   */
  /**
   * 一次性 specialist 是否**异步派发**（0.7.0 默认开）。
   *
   * 开启时工具立即返回 childId；结算时插件用 `agent.steer()` 发一条
   * 「【指挥者·派工完成】」通知唤醒**调用者**（并写账本）。关掉回退 0.5.0 的前台阻塞行为。
   *
   * ⚠️ 7.0.0：这条配置只影响**小组长**调用 `subagent_<id>` 时的行为（L1→L2）；指挥官调用
   * 这些工具会被 `evaluateCommanderChannels()` 硬门禁拒绝，所以它不再渲染进指挥官的协议。
   */
  asyncDelegation: z.boolean().default(true),

  /** 同一会话同时在飞的一次性 specialist 上限（1–16）。7.0.0：只约束小组长的调用。 */
  // 3.0.0：8 → 16。与运行时「子智能体」并行上限对齐（规则 2）；一次性 specialist 是
  // "单点交付"最快的通道，人为压低只会让独立工作流排队。
  maxAsyncTasks: z.number().step(1).min(1).max(16).default(16),

  // --------------------------- Worker Session（0.8.0；7.0.0 废弃，7.0.1 实现删除） ---
  //
  // ⚠️ 这五个字段**必须留在 schema 里**：按 id 定向的 patch 会**整块替换** `config`，
  // 删字段会让已有 profile patch（用户那里写着 `workerSessions: true`）报未知键。
  // 它们现在全部是 **no-op**：
  //   - `resolveConfig()` **不再输出**这些键（7.0.1 起），任何调用方都不该再读；
  //   - Worker Session 的实现（`lib/worker-tools.js` / `lib/worker-sessions.js`）已在
  //     7.0.1 删除，没有工具、没有服务、没有运行路径。
  // 保留它们只为「旧配置还能被接受、不报未知键」。

  /**
   * ⚠️ **7.0.0 起废弃，7.0.1 起实现已删除**：字段仅兼容旧 profile 配置，**no-op**。
   *
   * Worker Session 曾是第三种执行通道（每工单独立 DSH Session + 目录）。用户 2026-11-12
   * 的硬要求是「不能出现这种另辟蹊径开子智能体的方法，需要把这种指挥官->小组长->小组长
   * 的手下 这种分发没问题」，口径明确：**连 Worker Session 一起禁**。
   */
  workerSessions: z.boolean().default(false),

  /** ⚠️ 7.0.0 废弃 / 7.0.1 实现删除：仅兼容旧配置，no-op。 */
  workRoot: z.string().default(''),

  /** ⚠️ 7.0.0 废弃 / 7.0.1 实现删除：仅兼容旧配置，no-op。 */
  maxWorkers: z.number().step(1).min(1).max(12).default(6),

  /** ⚠️ 7.0.0 废弃 / 7.0.1 实现删除：仅兼容旧配置，no-op。 */
  prepareCommand: z.string().default(''),

  /** ⚠️ 7.0.0 废弃 / 7.0.1 实现删除：仅兼容旧配置，no-op。 */
  workerPermission: z.string().default('danger-full-access'),

// 3.0.0：`ticketStallMs` / `maxTickets` / `maxTasks` / `supervisor.*` 都已删除——自建任务跟进系统整体移除。
  // 取代。旧 profile patch 里残留的这两个键仍会被接受（DEPRECATED_CONFIG_KEYS → 只 warning），
  // 绝不因此报错或让插件不激活。

  // -------------------------------------------- 外部事件（1.1.0） ---

  /**
   * 是否启用外部事件投递（**默认开启**）。
   *
   * 外部系统往 `<stateDir>/events/inbox/` 写 JSON 事件，配置行轮询取走并 `steer` 对应
   * 指挥者会话（空闲会被唤醒）。关掉后轮询不启动、事件文件原样留在 inbox。
   * 它不创建会话/工单，也不替指挥者做决定。
   */
  eventInbox: z.boolean().default(true),

  /** 外部事件轮询间隔（ms；1.1.0 默认 15 秒，最小 1000）。 */
  eventPollMs: z.number().step(1).min(1000).max(600_000).default(15_000),

  // `maxWaitMs` 已移除。用户 2026-11-11 补充要求「禁止等待子智能体、不设开关」，
  // 所以 `wait_agent` 是硬禁用（`lib/guard.js` 的 `evaluateWaitForbidden()`，整条链生效），
  // 不存在任何配置项可以放开——2.0.0 的「等待上限门禁」整体下线。
});

// ---------------------------------------------------------------- 读取 ---

/** 取引用或普通值背后的真实值。 */
function liveValue(value) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') return value.get();
  return value;
}

/**
 * 读当前名册（未经清洗，保持用户写入的原样）。
 *
 * @param {unknown} config - `apply` 收到的配置对象（字段可能是引用）。
 * @returns {object[]} 名册数组；不是数组时返回 `[]`。
 */
export function readSpecialists(config) {
  const value = liveValue(config?.specialists);
  return Array.isArray(value) ? value : [];
}

/**
 * 读名册条数上限。
 *
 * @param {unknown} config - `apply` 收到的配置对象。
 * @returns {number} 上限（非负整数，异常时 20）。
 */
export function readMaxSpecialists(config) {
  const value = liveValue(config?.maxSpecialists);
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 20;
}

/**
 * 读一个布尔开关。
 *
 * @param {unknown} value - 引用或普通值。
 * @param {boolean} fallback - 缺省值。
 * @returns {boolean} 开关值。
 */
export function readFlag(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * 读 `blockedTools`：非空字符串数组，去重保序；非法值退回默认清单。
 *
 * @param {unknown} value - 引用或普通值。
 * @param {string[]} [fallback] - 回退清单。
 * @returns {{ tools: string[], warning: string | undefined }} 工具名与（可选的）解析警告。
 */
export function readBlockedTools(value, fallback = [...DEFAULT_BLOCKED_TOOLS]) {
  const live = liveValue(value);
  if (live === undefined || live === null) return { tools: fallback, warning: undefined };
  if (!Array.isArray(live)) return { tools: fallback, warning: `blockedTools 必须是字符串数组；已改用默认拦截清单` };
  const tools = [];
  for (const entry of live) {
    if (typeof entry !== 'string' || entry.trim() === '') continue;
    if (!tools.includes(entry.trim())) tools.push(entry.trim());
  }
  return { tools, warning: undefined };
}

/**
 * 读 `maxTeammates`：夹到 0–64（**硬门禁**：一位指挥者**本会话累计创建**的小组长额度上限；0 = 不限）。
 *
 * 口径是「累计创建」的**额度**（1.90.0 起），不是「同时存在」也不是「正在跑回合」的数量。
 *
 * @param {unknown} value - 引用或普通值。
 * @returns {number} 总量上限；0 表示不限。
 */
export function readMaxTeammates(value) {
  const live = liveValue(value);
  // null 按"未配置"处理：手写 patch 里留空一行会得到 YAML null，而 Number(null) === 0
  // 会让协议静默变成"建议并行 1 个"，与 undefined/NaN 的默认值不一致。
  // 6.0.0：兜底与 schema 默认值统一为 8（rc.2 的 `subagent.maxActiveSubagents` 默认 8）。
  // 3.1.0：默认 8 → **16**（用户 2026-12-13 选 A）。schema 默认值必须与这里同值，
  // 否则「设置页显示 A、门禁实际 B」（1.91.0 的老坑）。
  if (live === undefined || live === null) return 16;
  const number = typeof live === 'number' ? live : Number(live);
  if (!Number.isFinite(number)) return 16;
// 0 = **不限**（与 `maxTeammates` 同口径），所以下界放到 0。
  // ⚠️ 但**负数必须回退默认值**，不能夹到 0——否则一个 `-1` 的笔误会被读成"不限"，
  // 把整道门禁悄悄放开，比报错更难发现。
  if (number < 0) return 16;
  // 1.91.0：与 schema 上限对齐（16 → 64）。
  return Math.min(64, Math.round(number));
}

/**
 * 已知的配置键（= `Config` 声明的全部字段）。
 *
 * schemastery 对未知键是**保留**而不是拒绝（实测：`Config({nope:1})` 的结果里仍有
 * `nope`），所以拼错的键会静默存在。这里显式列出来，让 `resolveConfig` 能把它报成
 * warning —— 配置拼错时"看起来没生效"是最难查的一类问题。
 */
export const KNOWN_CONFIG_KEYS = Object.freeze([
  'specialists',
  'maxSpecialists',
  'confirmPlan',
  'oneQuestionAtATime',
  'escalateOnConflict',
  'maxTeammates',
  'relaxListAgents',
  'countQuotaOnAllow',
  'delegationHierarchy',
  'minTurnAdvances',
  'maxFanoutPerLead',
  'maxActiveLeads',
  'maxOpenTasks',
  'maxOpenBoardTasks',
  'hygiene',
  'degenerationGuard',
  'blockedTools',
  'attention',
  'registerSkill',
  // 3.1.0：上下文/回传预算
  'runtimeContextBudget',
  'delegateMaxOutputTokens',
  'autoResumeOnRestart',
  'stateDir',
  'asyncDelegation',
  'maxAsyncTasks',
  // 1.66.0：任务监督者（参考 OpenClaw 的 Advisor）——**顶层**键。
  // （本清单只列顶层键，`test/config.test.mjs` 会与 `Config` 的顶层字段严格比对）。
  // 实现已删除、`resolveConfig()` 不再输出它们。
  'workerSessions',
  'workRoot',
  'maxWorkers',
  'prepareCommand',
  'workerPermission',
  'eventInbox',
  'eventPollMs',
]);

/**
 * **已废弃但继续接受**的配置键（9.0.0）。
 *
 * profile patch 是按 id 定向、**整块替换** config 的，所以用户那里还留着 8.x 写的
 * `syncGuard` / `stallWatchdog` / `ticketStallMs` / `maxTickets` 是正常现象。
 * 删字段不能让旧 patch 报错（更不能让整行不激活），所以：schema 不再声明它们，
 * 但这里列出来，`resolveConfig()` 只产生一条 deprecation warning —— 用户会知道
 * 它被哪个新键取代，而不是收到"未知配置键"的噪音。
 */
export const DEPRECATED_CONFIG_KEYS = Object.freeze([
  'syncGuard',
  'stallWatchdog',
  'ticketStallMs',
  'maxTickets',
]);

/**
 * 读 `attention` 配置组（1.93.0）。
 *
 * 非布尔值一律回落默认值（不放大）；数组里只保留非空字符串。别名键拼错不应把
 * 「注意力精简」悄悄关掉，所以非法值走默认（开）。
 *
 * @param {unknown} value - 引用或普通值。
 * @returns {{ leanTools: boolean, leanPrompt: boolean, keepTools: string[], hideTools: string[] }} 归一化配置。
 */
export function readAttention(value) {
  const live = liveValue(value);
  const source = live !== null && typeof live === 'object' ? live : {};
  const readList = (input) => (Array.isArray(input)
    ? input.filter((entry) => typeof entry === 'string' && entry.trim() !== '').map((entry) => entry.trim())
    : []);
  return {
    leanTools: readFlag(liveValue(source.leanTools), true),
    leanPrompt: readFlag(liveValue(source.leanPrompt), true),
    leanDelegated: readFlag(liveValue(source.leanDelegated), true),
    keepTools: readList(liveValue(source.keepTools)),
    hideTools: readList(liveValue(source.hideTools)),
  };
}

/**
 * 把配置解析成插件运行时使用的选项对象。
 *
 * 与 0.1.x 的区别：`specialists` 不再在这里清洗（它随设置页实时变化，见
 * `lib/specialists.js` 的 `resolveRoster()`），这里只给出稳定的加载期选项与警告。
 *
 * @param {unknown} raw - `apply` 收到的配置对象。
 * @returns {{ options: object, warnings: string[] }} 选项与非致命问题。
 */
export function resolveConfig(raw) {
  const warnings = [];
  const config = raw !== null && typeof raw === 'object' ? raw : {};
  if (raw !== undefined && raw !== null && typeof raw !== 'object') {
    warnings.push(`config 必须是对象，实际是 ${typeof raw}；改用默认值`);
  }

  const unknown = Object.keys(config).filter((key) => !KNOWN_CONFIG_KEYS.includes(key) && !DEPRECATED_CONFIG_KEYS.includes(key));
  if (unknown.length > 0) {
    warnings.push(`未知配置键 ${unknown.join(', ')} —— 已知键：${KNOWN_CONFIG_KEYS.join(', ')}`);
  }
  const deprecated = Object.keys(config).filter((key) => DEPRECATED_CONFIG_KEYS.includes(key));
  if (deprecated.length > 0) {
    warnings.push(
      `配置键 ${deprecated.join(', ')} 已废弃并被忽略`
        + '（它们属于已删除的自建任务跟进系统：工单/账本/监督器/看板都已移除）。'
        + '请从 profile patch 里删掉旧键，避免以后误以为它们还在生效。',
    );
  }

  const blocked = readBlockedTools(config.blockedTools);
  if (blocked.warning !== undefined) warnings.push(blocked.warning);

  const confirmPlan = readFlag(liveValue(config.confirmPlan), true);
  return {
    options: {
      confirmPlan,
      // 1.99.17：`oneQuestionAtATime` 必须出现在这里（`resolveConfig` 是显式白名单）——
      // 漏了的话 `readOptions().oneQuestionAtATime` 恒为 undefined，门禁看似默认开、
      // 实际读不到开关；`test/27-config-reachability.test.mjs` 会拦。
      oneQuestionAtATime: readFlag(liveValue(config.oneQuestionAtATime), true),
      escalateOnConflict: readFlag(liveValue(config.escalateOnConflict), true),
      registerSkill: readFlag(liveValue(config.registerSkill), true),
      maxTeammates: readMaxTeammates(config.maxTeammates),
      // 1.99.4：`list_agents` 的实验放宽开关（默认关）。**必须出现在这里**——
      // `resolveConfig` 是显式白名单，schema 里声明了但这里没读的键，调用方拿到的永远是
      // `undefined`，开关也就永远不可能生效（本次就是这样被现场抓到的）。
      // 1.99.11：**必须在这里读出来**——`agent.js` 读 `readOptions().degenerationGuard`，
      // 而 resolveConfig 是显式白名单。漏了这一行 → 调用方永远拿到 undefined，
      // 于是 `=== false` 恒为 false，**退化看门狗从来没启用过**（它本该默认开）。
      // 这就是「schema 声明 ≠ 运行时可读」那个坑的第二次发作（第一次是 countQuotaOnAllow）。
      degenerationGuard: readFlag(liveValue(config.degenerationGuard), true),
      relaxListAgents: readFlag(liveValue(config.relaxListAgents), true),
      countQuotaOnAllow: readFlag(liveValue(config.countQuotaOnAllow), true),
      delegationHierarchy: readFlag(liveValue(config.delegationHierarchy), true),
      minTurnAdvances: readPositiveNumber(config.minTurnAdvances, 2, 1),
      // 1.87.2：0 = 不限（与另两项同口径）。3.1.0：默认 4 → 6。
      maxFanoutPerLead: Math.min(64, readPositiveNumber(config.maxFanoutPerLead, 6, 0)),
      maxActiveLeads: readLimit(config.maxActiveLeads, 4, 64),
      maxOpenTasks: readLimit(config.maxOpenTasks, 30, 1000),
      maxOpenBoardTasks: readLimit(config.maxOpenBoardTasks, 20, 500),
      hygiene: normalizeHygieneConfig(config.hygiene),
      blockedTools: blocked.tools,
      attention: readAttention(config.attention),
      maxSpecialists: readMaxSpecialists(config),
      // 3.1.0：运行时上下文字符预算（0 = 不限）。**必须在这里读出来**——`resolveConfig` 是
      // 显式白名单，schema 里声明了但这里没读的键，`readOptions()` 拿到的永远是 undefined，
      // 于是 `Math.min(Number(undefined) || 1500, …)` 之类的兜底会把用户设的 0 当成"未配置"。
      runtimeContextBudget: readBudget(config.runtimeContextBudget, 1_500),
      // 3.2.0：重启后自动唤醒离线下级（默认开）。**必须在这里读出来**——`resolveConfig`
      // 是显式白名单，schema 里声明了但这里没读的键，`readOptions()` 永远拿到 undefined，
      // 开关就永远打不开/关不掉（与 degenerationGuard 同一个坑）。
      autoResumeOnRestart: readFlag(liveValue(config.autoResumeOnRestart), true),
      // 3.1.0：子代理每响应输出上限（0 = 不设）。**加载期**配置：它决定 preset 里
      // delegation 行的 `agentOptions.maxTokens`，改完要重启。
      delegateMaxOutputTokens: readPositiveNumber(config.delegateMaxOutputTokens, 0, 0),
      stateDir: readString(config.stateDir, ''),
      asyncDelegation: readFlag(liveValue(config.asyncDelegation), true),
      maxAsyncTasks: readPositiveNumber(config.maxAsyncTasks, 16, 1),
      // 7.0.1：Worker Session 相关键**不再输出**（实现已删除）。schema 里仍保留
      // `workerSessions` / `workRoot` / `maxWorkers` / `prepareCommand` / `workerPermission`
      // 五个字段，只为让旧 profile patch 不报未知键；这里刻意不读它们 —— 调用方读不到
      // 就不会有人误以为 Worker 通道还在。
      eventInbox: readFlag(liveValue(config.eventInbox), true),
      eventPollMs: readPositiveNumber(config.eventPollMs, 15_000, 1000),
    },

    warnings,
  };
}

/**
 * 读字符串配置（空白按缺省值处理）。
 *
 * @param {unknown} value - 引用或普通值。
 * @param {string} fallback - 缺省值。
 * @returns {string} 字符串。
 */
export function readString(value, fallback = '') {
  const live = liveValue(value);
  return typeof live === 'string' ? live.trim() : fallback;
}

/**
 * 读正数配置（夹到最小值）。
 *
 * @param {unknown} value - 引用或普通值。
 * @param {number} fallback - 缺省值。
 * @param {number} minimum - 最小值。
 * @returns {number} 数值。
 */
export function readPositiveNumber(value, fallback, minimum) {
  const live = liveValue(value);
  const number = typeof live === 'number' ? live : Number(live);
  if (!Number.isFinite(number) || number < minimum) return fallback;
  return Math.round(number);
}

/**
 * 读 0 = 不限的额度配置（负值/非法回落默认值，上限 max）。
 * @param {unknown} value - 引用或普通值。
 * @param {number} fallback - 缺省值。
 * @param {number} maximum - 上限。
 * @returns {number} 数值。
 */
export function readLimit(value, fallback, maximum) {
  const live = liveValue(value);
  const number = typeof live === 'number' ? live : Number(live);
  if (!Number.isFinite(number) || number < 0) return fallback;
  return Math.min(maximum, Math.round(number));
}

/**
 * 读「字符预算」配置（3.1.0）：`0` = 不限，负数/非法回落默认值，上限 20,000。
 *
 * 为什么单独一个读取器而不是复用 `readPositiveNumber`：两者的「0」语义不同——
 * `readPositiveNumber` 的 `minimum` 通常 ≥1，`0` 会被它当非法值吞掉；而预算的
 * `0` 是**有效配置**（不限）。宁可多一个 8 行的函数，也不要让用户显式设 0 想放开、
 * 结果被静默夹回 1500（这正是 §9 里「显式 0 被夹回默认值」那类老毛病）。
 *
 * @param {unknown} value - 引用或普通值。
 * @param {number} fallback - 缺省值（正数）。
 * @returns {number} 预算字符数；0 = 不限。
 */
export function readBudget(value, fallback) {
  const live = liveValue(value);
  const number = typeof live === 'number' ? live : Number(live);
  if (!Number.isFinite(number) || number < 0) return fallback;
  return Math.min(20_000, Math.round(number));
}

// `readWaitCap()` 已删除。等待上限配置随「禁止等待子智能体、不设开关」整体下线，
// `wait_agent` 由 `lib/guard.js` 的 `evaluateWaitForbidden()` 无条件拒绝。
