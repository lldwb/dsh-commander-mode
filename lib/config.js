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

// 3.1.0：等待门禁相关常量（`MIN_MAX_WAIT_MS` / `MAX_MAX_WAIT_MS` / `maxWaitMs`）已随
// 「禁止等待子智能体、不设开关」整体移除 —— 见 `lib/guard.js` 的 `evaluateWaitForbidden()`。

// ---------------------------------------------------------------- schema ---

/**
 * 监督器配置组（9.0.0）。
 *
 * 监督器是「任务登记册」的执行器：按 12 条确定性规则催办/续跑/汇总/门禁。
 * 全部字段都是加载期配置（非 volatile）：改它们要改 profile patch 或重载插件。
 *
 * `intervalMs` 只决定巡检频率；真正的防噪在规则侧（`taskStaleMs` 停滞阈值、
 * `attentionDigestMs` 等人摘要去重、以及执行器自己的冷却窗口）。
 */
export const SupervisorSchema = z.object({
  /** 总开关。关掉后：登记册与门禁仍工作，但没有主动催办/续跑/摘要。 */
  enabled: z.boolean().default(true),

  /** 巡检间隔（ms）。默认 30 秒。 */
  intervalMs: z.number().step(1).min(5000).max(600_000).default(30_000),

  /** `working` 任务超过这么久没有活动算「停滞」（默认 12 分钟 → 定向催办）。 */
  taskStaleMs: z.number().step(1).min(60_000).default(12 * 60 * 1000),

  /**
   * 只跑过一个回合就静默的判定阈值（1.59.0，默认 10 分钟）。
   *
   * 实测（8ec2b056）：近 12 小时创建的 16 位小组长全部只跑过 1 个回合就静默 >15 分钟。
   * 这种线催办没用，应当直接换人接管或自己接手；阈值比 `taskStaleMs` 更早触发。
   */
  leadSilentMs: z.number().step(1).min(60_000).default(10 * 60 * 1000),

  /**
   * 心跳回报间隔（1.64.0，默认 10 分钟）。
   *
   * 实测（Boardmate 会话 379 位小组长）：只有 46% 主动回报过，首次回报延迟 p50=19 分钟，
   * 而生命周期 p50 只有 41 分钟。超过这个间隔没有回报的线会被点名要求立刻回报。
   */
  heartbeatMs: z.number().step(1).min(60_000).default(10 * 60 * 1000),


  /** 完成门禁是否要求可回查证据（默认开；关掉只降级证据一项，验收判据仍必须全 pass）。 */
  requireEvidence: z.boolean().default(true),

  /** 启动/恢复/压缩后是否注入一次 Resume Brief（默认开）。 */
  resumeBrief: z.boolean().default(true),

  /**
   * **退回路径**开关：是否把 `todo_write` 快照当计划事实源（2.1.0 起默认事实源是时间线）。
   *
   * 2.1.0 把 `tool-todo` 从能力行移除、计划改由时间线承载；这个键只在"用户手动把
   * `@deepseek-ai/dsh-tool-todo` 加回组合、且时间线不可用"时才起作用（`collectSources` 的
   * `planFromTodo`）。`false` = 连退回路径也不用。
   */
  todoProjection: z.boolean().default(true),

  /** 等人决定的项合并成一条摘要的去重窗口（ms，默认 10 分钟）。 */
  attentionDigestMs: z.number().step(1).min(60_000).default(10 * 60 * 1000),
});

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
  taskAdvisor: z.object({
    enabled: z.boolean().default(false),
    everyMinutes: z.number().step(1).min(1).max(1440).default(20),
    everyToolCalls: z.number().step(1).min(0).max(500).default(0),
    immuneTurns: z.number().step(1).min(1).max(20).default(3),
    maxAdvicePerHour: z.number().step(1).min(1).max(20).default(4),
    repeatFailureThreshold: z.number().step(1).min(2).max(10).default(3),
  }).default({}),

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
   * 一位**指挥官**最多允许**累计创建**多少个小组长（1.87.1 起是硬门禁；默认 8，0 = 不限）。
   *
   * 额度口径（1.89.0，用户 2026-12-07）：按**本会话累计创建**数计，只增不减——下级结束/被运行时回收
   * 也**不**归还额度（「自动结束也不应该释放额度，否则就是越来越多」）。累计数按官方子智能体记录
   * （持久 catalog，含已完成/已回收）统计，**跨重启保留**；只有删除会话/记录才会清零。
   * 当前活着的集合只用于 1.88.0 的「超限存量只读」判定（前 n 个按最近活跃可用、其余只读）。
   * 1.87.1 之前它只是写进协议的建议值，没有门禁；现在配置值既是建议也是硬上限。
   *
   * 1.91.0：上限 16 → **64**（累计额度对长会话 16 太小）；并修掉包内 `cordis.patch.yml` 写死的
   * `maxTeammates: 16`（它覆盖默认 8，导致「设置页显示 8、门禁实际 16」）。
   * 1.92.0 的注释曾写「默认值 8 → 16」，但**代码与测试一直是 8**；2026-12-10 核对发现这处
   * 注释漂移并修正（长会话要更多小组长请自行调大，配置值即上限）。
   * ⚠️ 包内 patch **不得**再显式写这三个限额键（回归测试 `default-config-consistency` 会拦）。
   */
  maxTeammates: z.number().step(1).min(0).max(64).default(8).volatile(),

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
   * 汇总等人项。子字段见 {@link SupervisorSchema}。
   *
   * 旧的 `syncGuard`（结算同步看板）与 `stallWatchdog`（停滞看门狗）在 9.0.0 被
   * 这套机制取代：看板换成登记册上下文，看门狗换成监督器的 `idle-open-work` 规则。
   * 旧 profile patch 里的这两个键仍会被接受（进 `DEPRECATED_CONFIG_KEYS`，只 warning）。
   */
  supervisor: SupervisorSchema.default({}),

  /**
   * 启动时自动把 schemaVersion 1 的旧账本迁移到 v2（默认开）。
   *
   * 开：启动前备份 `.bak-<时间戳>` → 迁移 → 原子写回；失败则**不碰原文件**，
   * 进入「写保护」（本次运行内存里继续工作、但不落盘），并在上下文提示手动修复。
   * 关：旧账本存在时同样进入写保护，等用户运行 `commander-migrate`。
   */
  autoMigrate: z.boolean().default(true),

  /**
   * 账本最多保留多少条任务（超出后裁剪最老的已结束任务；未结束任务永远保留）。
   *
   * 9.0.0 起取代旧的 `maxTickets`（旧键仍可被接受，只产生 deprecation warning）。
   */
  maxTasks: z.number().step(1).min(1).default(200),

  /**
   * 同一会话**同时进行**的任务上限（`working` 计数）。默认 **8**（1.68.0 起；此前是 4）。
   * `0` = 不限。协议文本里不再写死具体数字——只描述配置项与"看门禁拒因取当前值"。
   *
   * 「派出的人太多」是互相覆盖的第一原因：并行线越多，验收与通知越串不起来，写同一批文件
   * 的概率也越高。超过上限时派发门禁会拒绝，要求先收口/取消已有任务。
   */
  // **活跃数**口径：同一会话里处于 `working`（未结算）的任务数；结算/取消后空出名额。
  // （与 maxTeammates / maxFanoutPerLead 的「同时存在总量」口径不同，别混。）
  //
  // 1.87.2 用户把默认从 8 改成 **6**（三项限额统一 0–16，0 = 不限）。
  // 1.92.0：默认回到 **8**（用户 2026-12-07 指定：活跃任务上限 8）。
  // 历史（session-6b630cba）：曾被默认 4 拦下，而协议写「宿主默认 8」，嘴上说不限手上压到 4。
  maxActiveTasks: z.number().step(1).min(0).max(16).default(6).volatile(),

  /**
   * 是否允许**同一工作区域**内并行派发（默认 false）。
   *
   * 判据是写作用域的公共目录前缀（至少 2 段，如 `应用/runs`）。默认拒绝：同区域并行几乎
   * 必然互相覆盖；换人请用 `commander_ticket_create` 的 `supersedes` 显式接管旧任务。
   */
  sameAreaParallel: z.boolean().default(false),

  /**
   * 一个回合至少要推进几件任务（1.57.0，默认 2；设为 1 等于关闭该提醒）。
   *
   * 指挥官天生并行推进多条任务；只做一件（或只发一条催办）就结束回合，会在收尾时被点名。
   * 判据只认派新执行者 / 建任务 / 改任务状态，催办与自查不算推进。
   */
  minTurnAdvances: z.number().step(1).min(1).max(8).default(2),

  /**
   * 一位小组长最多允许**同时存在**几个子智能体（1.58.0 建议值，1.87.1 起是硬门禁；默认 4，0 = 不限）。
   *
   * 额度口径同 `maxTeammates`：按**本会话累计创建**数计（1.90.0），下级结束也不归还；
 * 累计数按官方持久记录统计，**跨重启保留**。
   * 实测（8ec2b056）：100 位小组长里 39 位一个都没派（自己干），而有一位派了 34 个——
   * 两个极端都低效。超过这个数应当拆成多张任务。
   */
  maxFanoutPerLead: z.number().step(1).min(0).max(64).default(4).volatile(),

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

  // ---------------------------------------------------------- 0.6.0 工单账本 ---

  /**
   * 是否启用工单账本（`commander_ticket_*` 工具 + 看板 + 计划授权门禁）。
   *
   * 关掉后退化为 0.5.0 的行为：只有同步看板与协议，没有工单、没有 Mandate 门禁。
   */
  ledger: z.boolean().default(true),

  /**
   * 账本文件位置。空 = 默认 `<DSH_HOME>/commander/<profile>.json`。
   *
   * 相对路径以 `DSH_HOME` 为基准；以 `.json` 结尾视为文件，否则视为目录（里面放
   * `ledger.json`）。工单是"跨会话的进度状态"，不要放进临时目录。
   */
  stateDir: z.string().default(''),

  /**
   * 派发新工作前是否必须有用户确认的计划授权（Mandate）。
   *
   * 开启时：没有 `ask_user_question`（问题 id=`commander-plan`，选项「确认，开始执行」）
   * 的确认，派发 specialist / workflow / subagent / subagent_fork 会被**确定性拒绝**。
   *
   * **5.0.0 起默认关闭**：合并成一个模式后，计划授权属于"严格指挥流程"的可选项——
   * 工单账本与 `commander_ticket_*` 工具仍在（`ledger: true`），但不再强制每次派活
   * 都先拿授权。需要旧版指挥者的严格流程时把它打开。
   */
  requireMandate: z.boolean().default(false),

  /**
   * 是否要求每次派发都带工单 id（`[ticket:t-N]` 或 specialist 的 ticket 参数）。
   *
   * **5.0.0 起默认关闭**（同上）：工单是可选记账工具，不是每次派活的门槛。
   */
  requireTicket: z.boolean().default(false),

  // ------------------------------------------------- 共享任务板投影（1.2.0） ---

  /**
   * 是否把工单自动投影到 Agent Teams 共享任务板（B）。
   *
   * 只在部署里有 `agentTeams` 服务、且当前 agent 是 Team 成员时生效；否则所有投影
   * 都是 no-op，行为与 1.1.x 完全一致。
   */
  teamTaskProjection: z.boolean().default(true),

  /**
   * Team 通道（`subagent` / `subagent_fork` 建小组长）是否要求工单已有有效投影任务（D-1）。
   *
   * 没有 Agent Teams 时自动跳过；投影创建失败时拒绝会让派发卡住，所以可关掉。
   */
  requireTeamTask: z.boolean().default(true),

  /**
   * Team 通道派发是否要求 prompt 首行带 `[task:task-N]` 且与投影一致（D-2）。
   *
   * 默认关闭：投影已由插件自动建立，强制模型复述 task id 只会增加一轮重试。
   */
  requireTeamTaskMarker: z.boolean().default(false),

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

  // 9.0.0：`ticketStallMs` / `maxTickets` 已删除，由 `supervisor.taskStaleMs` / `maxTasks`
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

  // 3.1.0：`maxWaitMs` 已移除。用户 2026-11-11 补充要求「禁止等待子智能体、不设开关」，
  // 所以 `wait_agent` 是硬禁用（`lib/guard.js` 的 `evaluateWaitForbidden()`，3.2.0 起整条链生效），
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
/**
 * 读 `maxActiveTasks`：单会话「在跑」任务上限，**0 = 不限**（1.68.0 引入；1.87.2 默认 8 → 6；
 * 1.92.0 回到 **8**）。
 *
 * 这里、`dispatch-gate.js` 的回退值与协议文案必须与 **schema 默认**保持一致
 * ——1.86.0 的现场就是「patch 写 4、代码默认 8、协议说 8」三层数字打架。
 *
 * `0` = 不限（显式选择，给需要无限并发的场景）；`>0` = 收紧。
 * 负数/非法值回落到默认 8——既不让一个笔误把派发全掐死，也不悄悄变成"不限"。
 *
 * @param {unknown} value - 原始配置。
 * @returns {number} 上限；0 表示不限。
 */
export function readMaxActiveTasks(value) {
  const live = liveValue(value);
  if (live === undefined || live === null) return 6;
  const number = typeof live === 'number' ? live : Number(live);
  if (!Number.isFinite(number)) return 6;
  if (number === 0) return 0;
  if (number < 0) return 6;
  // 1.92.0：与 schema 上限（16）对齐——此前夹到 32，会让显式写 20 的值绕过 schema 那道 16。
  return Math.min(16, Math.round(number));
}

export function readMaxTeammates(value) {
  const live = liveValue(value);
  // null 按"未配置"处理：手写 patch 里留空一行会得到 YAML null，而 Number(null) === 0
  // 会让协议静默变成"建议并行 1 个"，与 undefined/NaN 的默认值不一致。
  // 6.0.0：兜底与 schema 默认值统一为 8（rc.2 的 `subagent.maxActiveSubagents` 默认 8）。
  // 1.92.0：默认 8 → **16**（用户 2026-12-07 指定）。
  if (live === undefined || live === null) return 8;
  const number = typeof live === 'number' ? live : Number(live);
  if (!Number.isFinite(number)) return 8;
  // 1.87.2：0 = **不限**（与 maxActiveTasks 同一口径），所以下界放到 0。
  // ⚠️ 但**负数必须回退默认值**，不能夹到 0——否则一个 `-1` 的笔误会被读成"不限"，
  // 把整道门禁悄悄放开，比报错更难发现。
  if (number < 0) return 8;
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
  'supervisor',
  'autoMigrate',
  'maxTasks',
  'maxActiveTasks',
  'sameAreaParallel',
  'minTurnAdvances',
  'maxFanoutPerLead',
  'degenerationGuard',
  'blockedTools',
  'attention',
  'registerSkill',
  'ledger',
  'stateDir',
  'requireMandate',
  'requireTicket',
  'teamTaskProjection',
  'requireTeamTask',
  'requireTeamTaskMarker',
  'asyncDelegation',
  'maxAsyncTasks',
  // 1.66.0：任务监督者（参考 OpenClaw 的 Advisor）——**顶层**键。
  // 注意：`leadSilentMs` / `heartbeatMs` 属于 `supervisor` 的嵌套字段，不在此清单里
  // （本清单只列顶层键，`test/config.test.mjs` 会与 `Config` 的顶层字段严格比对）。
  'taskAdvisor',
  // 7.0.1：以下五个 Worker Session 键只保留在 schema / 已知键清单里（兼容旧 profile patch），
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
      `配置键 ${deprecated.join(', ')} 已在 9.0.0 废弃并被忽略`
        + '（syncGuard/stallWatchdog → supervisor；ticketStallMs → supervisor.taskStaleMs；maxTickets → maxTasks）。'
        + '请从 profile patch 里删掉旧键，避免以后误以为它们还在生效。',
    );
  }

  const blocked = readBlockedTools(config.blockedTools);
  if (blocked.warning !== undefined) warnings.push(blocked.warning);

  const confirmPlan = readFlag(liveValue(config.confirmPlan), true);
  // 3.4.0：`confirmPlan: false` 与 `requireMandate: true` 会**互相堵死** ——
  // 关掉"规划后确认"会让协议不再让模型调用 `ask_user_question`（id=commander-plan），
  // 而 Mandate 只能从那个工具的结果里记录；于是永远没有授权，所有派发被永久拒绝。
  // 两者是同一个决策的两面：既然不要求确认，就不能再要求"已确认的授权"。
  let requireMandate = readFlag(liveValue(config.requireMandate), false);
  if (!confirmPlan && requireMandate) {
    requireMandate = false;
    warnings.push(
      'confirmPlan: false 与 requireMandate: true 冲突（关掉计划确认后无法记录计划授权，'
        + '会让所有派发被永久拒绝）→ 已自动把 requireMandate 视为 false。',
    );
  }

  // 3.4.0：`teamTaskProjection: false` 与 `requireTeamTask: true` 也会**互相堵死** ——
  // 关掉投影后工单不会出现在共享任务板上，而 D-1 要求 `subagent` 前工单已有投影，
  // 于是 Team 通道永远派不出去（和会话 def6609d 的死锁同一个形状，只是开关不同）。
  // 既然不投影，就不能再要求"已有投影"。
  const teamTaskProjection = readFlag(liveValue(config.teamTaskProjection), true);
  let requireTeamTask = readFlag(liveValue(config.requireTeamTask), true);
  if (!teamTaskProjection && requireTeamTask) {
    requireTeamTask = false;
    warnings.push(
      'teamTaskProjection: false 与 requireTeamTask: true 冲突（不投影就不可能"已有投影"，'
        + '会让 Team 通道永远派不出去）→ 已自动把 requireTeamTask 视为 false。',
    );
  }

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
      supervisor: readSupervisor(config.supervisor),
      // 1.66.0：任务监督者（顶层键，参考 OpenClaw 的 Advisor）。
      taskAdvisor: readTaskAdvisor(config.taskAdvisor),
      autoMigrate: readFlag(liveValue(config.autoMigrate), true),
      // 9.0.0：`maxTickets` 改名 `maxTasks`；旧键被忽略（见 DEPRECATED_CONFIG_KEYS），
      // 万一用户同时写了两个，以新键为准。
      maxTasks: readPositiveNumber(config.maxTasks, 200, 1),
    maxActiveTasks: readMaxActiveTasks(config.maxActiveTasks),
    sameAreaParallel: readFlag(liveValue(config.sameAreaParallel), false),
    minTurnAdvances: readPositiveNumber(config.minTurnAdvances, 2, 1),
    // 1.87.2：0 = 不限（与另两项同口径）。
    maxFanoutPerLead: readPositiveNumber(config.maxFanoutPerLead, 4, 0),
      blockedTools: blocked.tools,
      attention: readAttention(config.attention),
      maxSpecialists: readMaxSpecialists(config),
      ledger: readFlag(liveValue(config.ledger), true),
      stateDir: readString(config.stateDir, ''),
      requireMandate,
      requireTicket: readFlag(liveValue(config.requireTicket), false),
      teamTaskProjection,
      requireTeamTask,
      requireTeamTaskMarker: readFlag(liveValue(config.requireTeamTaskMarker), false),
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
 * 读监督器配置组（9.0.0，默认值内联在这里，保证单测/手写 patch 与协议读取一致）。
 *
 * 与 `readPositiveNumber` 的区别：`intervalMs` 还要夹上限（schema 里 max 600000，
 * 手写 patch 绕得过 schema，所以读取侧也夹一次）。
 *
 * @param {unknown} value - 引用或普通值。
 * @returns {{ enabled: boolean, intervalMs: number, taskStaleMs: number, requireEvidence: boolean,
 *   resumeBrief: boolean, todoProjection: boolean, attentionDigestMs: number }} 监督器配置。
 */
export function readSupervisor(value) {
  const live = liveValue(value);
  const source = live !== null && typeof live === 'object' ? live : {};
  return {
    enabled: readFlag(liveValue(source.enabled), true),
    intervalMs: Math.min(600_000, readPositiveNumber(source.intervalMs, 30_000, 5000)),
    taskStaleMs: readPositiveNumber(source.taskStaleMs, 12 * 60 * 1000, 60_000),
    leadSilentMs: readPositiveNumber(source.leadSilentMs, 10 * 60 * 1000, 60_000),
    heartbeatMs: readPositiveNumber(source.heartbeatMs, 10 * 60 * 1000, 60_000),
    requireEvidence: readFlag(liveValue(source.requireEvidence), true),
    resumeBrief: readFlag(liveValue(source.resumeBrief), true),
    todoProjection: readFlag(liveValue(source.todoProjection), true),
    attentionDigestMs: readPositiveNumber(source.attentionDigestMs, 10 * 60 * 1000, 60_000),
  };
}

/**
 * 读任务监督者配置（1.66.0）。默认关闭；非布尔/非数值一律回落默认值（不放大）。
 *
 * @param {unknown} value - 原始配置。
 * @returns {{ enabled: boolean, everyMinutes: number, everyToolCalls: number, immuneTurns: number, maxAdvicePerHour: number, repeatFailureThreshold: number }} 配置。
 */
export function readTaskAdvisor(value) {
  const live = liveValue(value);
  const source = live !== null && typeof live === 'object' ? live : {};
  return {
    enabled: liveValue(source.enabled) === true,
    everyMinutes: readPositiveNumber(source.everyMinutes, 20, 1),
    everyToolCalls: Number.isFinite(Number(source.everyToolCalls)) && Number(source.everyToolCalls) >= 0
      ? Math.floor(Number(source.everyToolCalls))
      : 0,
    immuneTurns: readPositiveNumber(source.immuneTurns, 3, 1),
    maxAdvicePerHour: readPositiveNumber(source.maxAdvicePerHour, 4, 1),
    repeatFailureThreshold: readPositiveNumber(source.repeatFailureThreshold, 3, 2),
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

// 3.1.0：`readWaitCap()` 已删除。等待上限配置随「禁止等待子智能体、不设开关」整体下线，
// `wait_agent` 由 `lib/guard.js` 的 `evaluateWaitForbidden()` 无条件拒绝。
