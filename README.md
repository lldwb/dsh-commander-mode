# dsh-commander-mode

DeepSeek Harness（dsh）的**一个模式**（agent preset）加**一个可选工作流组件**：
**指挥者模式**。指挥者接单、只读侦察、按任务形状拆分，把执行全部派给**小组长**
（可续做的标准 `subagent`，它可以自己执行，也可以再交下级子智能体），然后逐项验收；
**它自己不执行任何改变状态的操作**。

适合的场景：你只想做判断与决策，希望有人替你拆分、派活、盯进度、逐项验收；同时要求
这些边界**不是靠提示词自觉**，而是有确定性门禁兜底——越权调用会被直接拒绝并给出纠正指令。

**一句话**：你只做判断，小组长做执行；流程按任务形状定，不套模板。

```text
30 秒上手
1) 插件页安装本包，重启桌面版
2) 新建会话，模式菜单选「指挥者模式」
3) 把任务丢给它 → 只读侦察 → 按任务形状拆 → 用 ask_user_question 让你确认计划
   → 在时间线建计划树、用团队任务板派活 → 逐项验收；需要完整交付链时让它加载 skill project-dev-workflow
   （想调专家？设置 → 插件 → 指挥官模式设置：增删、改定位、绑模型、一键恢复预置）
```

- 仓库：<https://github.com/lldwb/dsh-commander-mode>（公开）
- 许可：[MIT](./LICENSE)
- 变更历史见 [`CHANGELOG.md`](./CHANGELOG.md)

## 加载方式

加载方式：按需（挂载点：声明「指挥者模式」agent preset——工作流编排工具 `commander_workflow`、正在跑工作流节点的会话才注册的交票工具 `commander_node_report`、每位专家一个 `subagent_<id>`（出厂模板 6 位），以及 `commander:mode` 协议 section、`commander:specialist` 人设 section 与每轮运行时上下文（时间线计划快照），都由 preset 内的行注册；宿主行只做配置与服务、事件投递与工作区级编排引擎，未选中该模式时不加载这些工具。本包不提供全局侧栏面板：子代理、共享任务与后台任务看原生 Session Panel。硬依赖：`@deepseek-ai/dsh-agent-team` 与 `@deepseek-ai/dsh-timeline`——后者由 `lib/timeline-mode.js` 在运行时确保 Loader 行已启用）

> 加载方式是 DSH 插件开发的必答项（工作区约定 §10.0）：按需的必须有入口与退路，
> 常驻的必须写理由。这条标记行供人工审阅与将来做门禁。

## 生效方式

- **Host 半**（协议 / 门禁 / 工具注册，本插件主体）：**完全退出 DSH 再重开**——
  preset 与协议文本在启动时注册，热挂载不会让新协议生效。
- **浏览器半**（设置页等 `client.js` 内容）：桌面版按 **F12** 打开 DevTools → Console 执行
  `location.reload()`（或焦点在 DevTools 里按 Ctrl+R）即可重载渲染进程，不中断会话与子代理。
- **`dsh web`**：刷新页面即可；但装 / 卸插件的 client 清单是服务器启动时的快照，需要重启 server。

⚠️ 重启会 `dispose` 正在跑的小组长与子智能体（该轮 aborted/disposed，**不产生完成通知**）——
重启前先等它们收尾，或接受这一轮被中断。

## 它做什么

在输入框上方的模式菜单里选中「指挥者模式」后，当前会话的 agent 变成**指挥者**：

| 它做 | 它不做 |
|---|---|
| 只读侦察（`read` / `glob` / `grep` / `web_search`） | 写文件、改文件（`write` / `edit`） |
| 规划与拆分、维护计划（`timeline_tree` / `timeline_tasks`） | 跑命令（`pwsh` / `bash`） |
| 建团队任务、派发给小组长（`team_task_create` / `subagent` / `subagent_fork`） | 杀作业（`job_kill`） |
| 核对时间线叶子与验收判据、结算计划 | 装插件（`plugin_manager`） |
| 读状态（`list_agents` / `team_task_list`）、核对验收判据 | 替用户拍板 |
| 用 `ask_user_question` 让用户确认计划、上报分歧 | |

「指挥者不执行操作」有**两道**保障，一道概率性、一道确定性：

1. **协议**（system-prompt section，`order: 650`，每轮重新求值）——告诉模型它是指挥者、
   该派活。它不会被遗忘，也不会被上下文压缩掉。
2. **门禁**（`tools/pre-execute` waterfall）——指挥者自己调用执行类工具会被**直接拒绝**，
   拒绝理由就是纠正指令（"先用 `ask_user_question` 确认计划 → 派给小组长"）。

门禁挂在 preset scope 上，所以**只对指挥者模式下的 agent 生效**，别的模式完全不受影响。

**两次必须问用户**（写进协议）：

1. **规划/拆分完成后**——必须停下来用 `ask_user_question` 把计划摆给用户，问是否有问题、
   是否需要调整。**用户确认之前不派任何活**。
2. **出现分歧或不确定时**——小组长之间结论冲突、需求有歧义、必须做取舍、
   要动高风险的东西、小组长报回 BLOCKER，都交回用户选。

**验收交给独立核对小组长**：指挥官自己没有核验工具（Office 解包 / `pdf_inspect` /
`git_status` / 跑测试都被执行边界拦着），所以报完成前必须由**专职核对小组长**（建议名字
`verifier`，整会话复用、批量核对）给出逐任务结论
`VERDICT <任务 id>: pass|fail — 证据：<命令/文件/行号>`，并把结论写回时间线的对应任务
（`timeline_tasks`）；核对者只核对、不改产物，`fail` 的任务退回原执行者重做。
这条由协议要求，没有确定性门禁兜底（见「已知限制」）。

**问用户前先排查**：只有指挥官能问用户——执行者调用 `ask_user_question` 会被运行时
直接拒绝（`DELEGATED_CALLER`），必须把歧义与证据报给指挥官。指挥官问之前，本回合至少要有
**2 次工具结果**（门禁硬性检查），并写清「已确认 / 已尝试 / 为什么必须由用户决定」；
选库、命名、目录结构、先做哪一半这类**设计选择不许问**，只有用户偏好/取舍、授权与风险、
只有用户知道的外部事实、需求歧义才问。

## 一个模式

模式菜单里只有一个条目：**指挥者模式**（`commander`，`order: 7`）。它是一份完整组合
（能力行 + 协议 + 门禁 + 团队与时间线），小组长这一层的下级是标准 DSH 子智能体
（可 `send_message` 续做、可读团队任务板），递归深度上限 2。

**没有「指挥者 · CC 模式」**：把小组长下级换成 Claude Code 会话的变体已移除。需要
Claude Code 的场景请在**标准模式**里直接用官方的 Claude Code 子智能体 bundle。

## 时间线是硬依赖

本模式把 **`@deepseek-ai/dsh-timeline`** 当作硬依赖：计划与进度落在时间线
（`timeline_tree` / `timeline_tasks` / `timeline_pull` / `timeline_read` / `timeline_reply`），
不靠聊天记。**本模式不提供 `todo_write`**（`@deepseek-ai/dsh-tool-todo` 能力行已从 preset 移除）：
计划账本只有时间线一份，两套并存的后果是模型按多数走、两套都漂移。

- **随附包里就有它**（bundle 名 `@deepseek-ai/dsh-timeline`）。插件会在启动、
  指挥官会话创建、切到本模式、以及每回合（节流 30 秒）检查这一行是否启用；
- **行被禁用** → 自动重新启用并记一条 info；
- **bundle 没装** → 记 `error`（硬依赖缺失），请在「设置 → 插件」里启用
  `@deepseek-ai/dsh-timeline`；没有它时 `timeline_*` 工具不存在，模式仍能工作但失去计划账本。

### 计划事实源是怎么读的

`lib/timeline-source.js` 用 `ctx.timeline.stateOf(session)` 读时间线的**只读投影**（不调
`edit()`，那是客户端入口），归一化成一份**计划快照**：树标题、任务 id/标题/状态/优先级、
未完成/进行中/阻塞计数、当前树、未处理留言数。这份快照有两个用途：

1. **每轮运行时上下文**把它渲染在「下级到哪」之前——"接下来推进什么"永远在眼前；
   没有树时给一句确定性的下一步（先 `timeline_tree` 建树）；
2. **派活前提醒**：要新建工作（`subagent` / `subagent_fork` / `commander_workflow`）而本会话
   还没有计划树时，注入**一次**可读提醒（同一会话只一次，**不拒绝**调用）。

读取按会话 id 节流（默认 15 秒），时间线工具写入后立即失效，所以"刚更新就看到"。
时间线不可用（服务缺失 / 非活会话 / 读取失败）时**只记一次日志**并退化为空快照，
绝不影响插件激活。

## 官方账本：时间线与团队任务板

计划与进度用运行时自带的时间线，协作与派活用官方「智能体团队」的共享任务板。
两套账本都是官方的，插件只负责把纪律写进协议、在派活前提醒建树，
并把计划状态渲染进运行时上下文。

| 账本 | 管什么 | 工具 | 谁看得见 |
|---|---|---|---|
| **时间线** | 计划与进度：目标 → 可交付 → 可验收的子任务 | `timeline_tree` / `timeline_tasks` / `timeline_pull` / `timeline_read` / `timeline_reply` | 你与用户（会话里是一棵树；落会话日志，跨压缩 / 重启） |
| **团队任务板** | 协作与派发：谁负责哪块、依赖、状态 | `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update` | 全团队（跨 agent；原生 Session Panel 里可见） |

派活时任务书带 `Timeline: tree=<id>; tasks=<ids>`，执行者按同一棵树回报进展。

**派发即认主（3.3.0）**：`team_task_create` 没有 owner 字段；建任务后把返回的 `task-N`
写进 `subagent` prompt / `send_message` message 的**首行 `[task:task-N]`**，工具成功后插件
用直属下级快照把 owner 自动绑到目标小组长（服务层直写，不走 `reassign` 的慢路径）。
小组长每轮会看到「先 `team_task_get` 读 revision → `team_task_update claim` → 完成 `complete`」
的确定性指令；指挥者对任务板只读（`claim` / `complete` / `reassign` 会被门禁拒绝）。

**完成语义**：任务的完成以时间线叶子 `done` + 可回查证据为准；子树里还有运行中的下级时，
由你核对后再说完成，不要凭记忆报状态。

### 旧版本留下的东西

- 旧的工单账本（`<DSH_HOME>/commander/<profile>.json` 及其 `.bak-*`）**不再读取**，可留可删；
  分支额度账本 `branch-ledger.json` 保留、路径不变，已累计的额度不会丢。
- profile patch 里如果还写着已删除的配置键，启动会提示「未知配置键 …」——从 patch 删掉那几行即可。
- 外部事件脚本改用 `--session` 路由（事件里的 `ticket` 字段只是外部单据号）。
- 改动的是 Host 半：**重启 DSH 后生效**。
- 具体删了什么、替代是什么，见 `CHANGELOG.md` 的 3.0.0 条目。

## 三层指挥链：指挥官 → 小组长 → 子智能体

### 三层职责

- **L0 指挥官**（主会话 / Lead）：目标、拆分、派单、验收、与用户沟通。它不执行操作，
  也不越过小组长用别的通道派活（`workflow` / 一次性专家 / Worker 通道对它是硬门禁）。
- **L1 小组长**（`subagent` / `subagent_fork` 建出的具名子代理，可续做）：各背**一个团队任务**，
  可以**自己执行**（它继承同一 preset scope，有写文件与跑命令的能力），也可以把子任务交给
  **下级子智能体**；**任务进展与排期由它写**。L1→L2 不受派发通道硬门禁限制。
- **L2 子智能体**（小组长派出的 `subagent_<id>` / `subagent` / `workflow` 子代理）：只负责执行，
  **不再向下派**（运行时递归深度上限 2）。

### 团队形状：一条任务链默认 1 位小组长统筹

**判据是「这件事是否服务于同一个下游目标」**，不是"能不能并行"，也不是"每份产出是不是
独立文件"（A 写报告、B 写清单，只要都喂给同一次根因定位/修复/发版，就是同一条工作流的切片）。

计划里的 A/B/C/D/E 是**阶段**，不是小组长数量：由一位统筹小组长扇出子智能体跑各阶段，
**扇出者负责扇入**。只有产出彼此独立**且不喂给同一个下游目标**、或需要**独立视角**角色
（审查 / 测试 / 安全，必须与被审对象并列）时才拆多个并列小组长。

自检问题：拆成 N 个小组长之后，若还得有人对"整体结论"负责——那个人就该是统筹的小组长，
不该拆。

**并行还是串行是技术判断**：先核实写作用域是否真的不冲突、有没有真实依赖，自己决定，
不要拿这个问题去问用户。

### 运行限制

- **最大递归深度 2**：`subagent.maxDepth = 2`。小组长是 L1、子智能体是 L2；L2 再向下派会被
  运行时拒绝，硬试只是白烧轮次。
- **并行上限由宿主决定**：`subagent.maxActiveSubagents`（默认 **8**）。
  互不依赖的工作流各开一个小组长并行推进；**真到上限才排队或复用**，不要因为"怕撞上限"
  提前串行化。`maxTeammates` 是**本插件自己的硬门禁**（**本会话累计创建额度**，默认 **16**，只增不减；0 = 不限），
  与宿主的活跃并发上限是两回事，别混。
- **一位小组长的扇出另有额度**：`maxFanoutPerLead`（默认 **6**，0 = 不限），按本会话累计创建计，
  下级结束不归还。
- 这些数字写在协议正文里（模型读不到运行时配置）：文本与运行时不一致时以本节口径为准。

### 完成语义：子未完成 ≠ 父完成

小组长的"完成"只由它的下级收尾来证明：子智能体还有 `running`、失败、或产物没回填，
它的交付就还缺件，只能报 `progress` / `blocked`。汇报文本里的 `progress` ≠ `ready`。

这条由协议与独立核对小组长保证；**没有确定性结算门禁**——报完成前先读一次子树与产物，
再写时间线。

### 重启后续做（首回合自动唤醒 + 冷恢复）

宿主重启/崩溃时正在跑的小组长与子智能体被 `dispose`——**会话还在磁盘、Agent 没了**。
指挥官下次被唤醒时如果看到"空团队"，很自然会再建一批：同一份活做两遍。

**首回合自动唤醒。** 宿主重启后，指挥者的第一次回合会触发一次确定性恢复：插件读一次
**直属下级目录**（`subagentCatalog` 投影，不遍历整棵树），对**离线且可续做**的直属下级调用
`subagents.sendMessage`——这正是运行时的冷恢复通道，冷目标会回来接着上一轮做，
**不新建会话、不占累计额度**。按 `subagents.capacityOf()` 的剩余并行名额截断；一次唤醒不完的
留给模型用 `send_message` 补。每个进程每个会话只做一次；开关是 `autoResumeOnRestart`（默认开）。

唤醒正文是中性续做消息：没做完就接着做、做完就回报 `STATUS: ready` 并停下，不是重派新活。

**每轮清单。** 每轮运行时上下文仍列出**尚未唤醒**的离线下级（名字 + 会话 id），并给出处置顺序：

1. 用 `send_message` 给离线下级发一条——冷目标会被**冷恢复**；
2. 只唤醒任务确实没做完的（看团队任务板 / 时间线 / 产物）；
3. 确认没有可复用的（或冷恢复失败）才新建；
4. 新建时写清「上一棒是谁、做到哪、产物在哪」。

**离线 ≠ 完成任务**：正常做完的子代理也会离线；是否完成只能看任务板 / 时间线 / 产物，
不能拿"离线"当完成证据。没有离线下级时**一个字都不输出**。

> 本模式**禁用** `session_resume_subagents`（它会遍历整棵子树，大会话要几分钟），
> 由 `tools/pre-execute` 硬拒绝；恢复一律走 `send_message` 冷恢复。

### 谷峰暂停后续做

`dsh-session-enhance` 的「谷峰」会在高峰时段把正在跑的小组长/子智能体 `cancel` 掉
（`turn/end` 的 reason 是 `aborted + hook + offpeak-pause`）。它们**不是失败**：会话与上下文都在，
进入空闲时段或用户关掉谷峰后会自动续跑。

但指挥官看不到"它只是被暂停"，很容易当成失败重派。所以每轮运行时上下文里，若发现有
**被谷峰暂停的直接下级**（`kind=child`、`depth=1`、当前不在跑、且最后一个 `turn/end`
是 `offpeak-pause`；判定结果按会话缓存 60 秒），插件渲染一段：

- 列出被暂停的下级（名字 + 会话 id，最多 8 个）；
- 明确三条处置口径：**不要重新派一批替代**、**不要当失败追责/报错**、**需要立刻推进就用
  `send_message` 发一条（会排队），否则等它们自己恢复**。

没有这类下级时一个字都不输出。

### 上下文预算（每轮注入 ≤ `runtimeContextBudget` 字符）

运行时上下文是**每轮**随请求下发的那段文字（`systemPrompt.context`）。长会话里它会被
几十条明细撑大——p50 可达 **2.4–3.0K 字符/轮**，累计数百万字符。
而真正需要"每轮提醒"的只有结论级信息（额度是否已满、哪些下级离线可续做、哪些被谷峰暂停），
明细对当轮决策的边际价值很低。

所以插件给这段文字上了**字符硬上限**（`runtimeContextBudget`，默认 **1500**，`0` = 不限）：

- 超预算时按**优先级**把整段换成它自己的**摘要**（不是把句子砍一半）：优先级从低到高是
  「谷峰暂停」→「重启后续做」→「额度已满」；
- 摘要保留该段的**标题、计数与下一步**（例如「8 个下级会话离线但仍在册 …… 用
  `send_message` 冷恢复没做完的」）；
- 发生过压缩就在末尾固定附一行
  「`上下文预算：已压缩 N 项；明细用 timeline_read / list_agents / session_read 查。`」，
  让模型知道这里不是全部信息，也让事后从会话日志一眼看出这一轮被压过。

设置页「限额」卡片可直接调这个数值（volatile，保存即生效）；它只影响运行时上下文，
不影响协议 section（那是 `renderCommanderSection`，有自己的预算门禁）。

### 回传预算（子代理的最终答复 ≤1500 字符）

完成通知（`subagent-settled`）会把子代理的**最终答复原文**带回来（p50 约 1.7K、
最长可到 16K 以上）。它一旦进来就永久留在上级上下文里，而**官方 subagent
没有任何通知体量配置、插件也无法改写已投递的通知**——只能在源头约定。

所以协议与派活模板要求：每次 `subagent` / `subagent_fork` / `send_message` 的 prompt
**第一行**都写
`回传预算：最终回复 ≤1500 字符（结论 + 证据路径 + 未完成项），超长写文件给路径，详情留在自己会话`；
上级要看细节就读子会话（`session_read`），**不得把下级原文粘进回复**。

为了让这条不依赖模型记性，插件还给**每个被委派 agent**（L1 小组长与 L2 子智能体）
每轮注入一段确定性的「回传预算」上下文，明确三条：这是**最终回复**的预算、**不是工作过程**
的预算（中间可以随便写文件/跑长命令）、超长结论写文件给路径。

想上硬闸时把 `delegateMaxOutputTokens` 设成 >0：它会把 `agentOptions.maxTokens` 写进
delegation 两行，限制子代理**每次响应**的输出。代价是长报告/长代码可能被截断（不只最终答复），
所以默认 `0`（不设），优先用协议约束。改它要重启。

## 共享文件与 git 协作（多小组长 / 多子智能体）

多个小组长/子智能体共用一个工作目录与同一个 `.git`，所以"写作用域不重叠"不能靠目录粒度糊过去，
git 写操作也不能各做各的。协议、纪律与工具三层一起把这件事钉死。

### 文件级写者

- 写作用域的最小判据是**文件**；`scope` 里写目录只代表"这个区域会碰"，**不构成不冲突的证明**。
- 同一文件同一时刻只有一个写者，任何层级（指挥官 / 小组长 / 子智能体）都一样。

### 共享文件的三种处置（按优先级）

1. **唯一 owner**：`README` / `CHANGELOG` / 索引文件 / `package.json` / 路由或工具注册表 /
   测试入口 / 生成物清单这类"多人都会改"的文件，在计划里指定唯一 owner；其他人只交
   "待合并片段"，不直接写。
2. **文件名前缀认领**：共享目录按文件名/前缀切开（例如 `test_scale7_fusion_*.py`），
   任务书写死**不可写清单**（明确列出不许动的既有文件）。
3. **真串行**：切不开就暂停一方的写入步骤（或在团队任务板上设 `blocked_by` 等前单结算），
   由 owner 最后统一落盘。

禁止"按目录/按章节切分"就宣布不冲突；也禁止两个 agent 同时打开同一文件写。

### git 写操作唯一窗口

- 同一仓库同一时刻只允许一个 agent 执行**任何** git 写操作：`add` / `restore --staged` /
  `commit` / `reset` / `checkout` / `stash` / `merge` / `rebase` 都算，不只是 commit。
- 派单时写清**提交窗口**顺序（或要求执行者先申请窗口）；**子智能体默认没有提交权**，
  提交由小组长或提交专员做。
- 并行暂存需要时用隔离索引 `GIT_INDEX_FILE`；commit 仍串行（ref lock 无法隔离）。

### 提交边界自检

- 逐路径 `git add -- <路径>`；**禁止 `git add -A` / `git add .`**。
- 提交前用 `git diff --cached --name-status` 核对暂存集只含本任务文件；发现混入他人，
  只 `git restore --staged <自己的路径>`。
- **禁止** `reset --hard` / `checkout -- .` / 删 `.git/index.lock` 把问题甩给锁。
- 提交后报告 commit 短哈希 + 文件清单 + 剩余工作区，并明说"工作区只剩他人文件"。

### 冲突与失败阶梯

- `index.lock` 被占 → 退避重试、报告、申请提交窗口；不删锁、不并行硬上。
- 同一任务**连续两次提交失败** → 改派**只做提交的专员**（不改代码，只暂存 + 提交 + 自查）。
- 重启/中断后先核对磁盘产物再提交，不要重做。
- 每单完成即提交，缩短未提交窗口；收尾汇报写清"是否还有未提交内容"、"剩下的是不是他人文件"。

### 外部并发写者

工作区里还可能有**本 agent 树之外**的写者：其他会话、其他进程、或用户手动改动。规则：

- **不假设**它遵守你的写作用域或提交窗口；
- 提交前**重读**共享文件，用**隔离索引**（`GIT_INDEX_FILE`）+ **路径限定**（`git add -- <路径>`）
  只提交自己的文件；
- **绝不**提交、`restore`、`stash`、`checkout` 或删除别人的改动；发现共享文件被外部改动 →
  **停并上报**，不覆盖；
- **版本冲突**：外部写者已经升版本并提交 → 在它的提交之上追加**更高且符合版本档位**
  的合适版本（项目版本规范优先；没有额外要求时按 dsh-plugin-devkit 的插件版本约定——
  小功能 / 修复走补丁档，新增工具 / 组件 / 能力或改变既有默认行为走功能改造档），
  不降级、不覆盖；**不替别人的版本补 tag**（发版责任归属对方）；
  合并以对方的提交为基线、追加自己的内容，不撤销对方的条目；
- 最终汇报写明"工作区剩下的都是他人文件"。

### 派单五步

1. 列共享文件清单；
2. 每个共享文件指定唯一 owner（写进计划与任务书）；
3. 非 owner 的任务书写"只交片段 + 不可写清单"；
4. 每个仓库指定 git 提交窗口顺序（或要求执行者先申请窗口）；
5. 验收时核对每个提交的文件清单与工作区残留。

## 确定性门禁

门禁都在 `tools/pre-execute` 上，挂在 preset scope 里，**只影响本模式**。
下面的"能否配置"列就是全部可调范围——写"无开关"的门禁没有任何配置项能放开。

| # | 门禁 | 拦什么 | 能否配置 |
|---|---|---|---|
| 1 | 执行边界（`evaluatePreExecute`） | 指挥者调用"会改变状态"的工具（见下表） | `blockedTools` |
| 2 | 禁止等待（`evaluateWaitForbidden`） | `wait_agent`——**整条链**无条件拒绝，传什么 `timeout_ms` 都一样 | 无开关 |
| 3 | 禁止轮询（`evaluatePollingGuard`） | 同一回合内反复读团队任务板：`team_task_list` / `team_task_get` 累计超过 4 次即拒绝（`list_agents` 归「慢遍历预算」那条） | 无开关 |
| 4 | 派发通道硬门禁（`evaluateCommanderChannels`） | 指挥者调用 `workflow`、专家模板里的 `subagent_<id>`（一次性专家）、`commander_worker_*` 前缀 | 无开关（`delegationHierarchy: false` 也拦） |
| 5 | 团队任务板写入（`evaluateBoardWrite`） | 指挥者调 `team_task_update` 的 `claim` / `release` / `complete` / `reopen` / `set_dependencies`（`edit` / `delete` 仍由指挥官做；`reassign` 另被慢路径门禁拒绝，owner 由「派发即认主」自动绑定） | `delegationHierarchy` |
| 6 | 重复建小组长（`evaluateDuplicateLead`） | `subagent` 的定位与已知小组长定位最长公共子串 ≥ 4 字（同功能的活应 `send_message` 复用，inactive 也能冷恢复） | 无单独开关 |
| 7 | 问用户前先排查（`evaluateAskAfterInvestigation`） | 指挥官本回合没有任何工具结果就调 `ask_user_question` | 无开关 |
| 8 | 一次只问一个问题（`evaluateOneQuestionAtATime`） | 指挥官调 `ask_user_question` 时 `questions` 数组 ≥ 2 个 | `oneQuestionAtATime`（默认开） |

`delegationHierarchy: false` 只关闭第 5 条（回到"只靠协议"），**不关**执行边界、`wait_agent`
拒绝、慢遍历工具拒绝、分支额度，也不放开第 4 条。第 1 条另有一条逃生门：如果真的一件可用
派发工具都没有（连 `subagent` / `subagent_fork` / `send_message` 都被禁），执行边界会放行你
自己动手，避免"既不能动手也不能派活"的死锁。

### 面向用户的沟通

每轮注入的协议带三条固定规则：

- **动手前先复述对齐**：收到实质性新需求（不是追问/确认/纯执行）时，第一段固定三行
  「我理解的目标 / 要解决的问题 / 明确不做的」，复述完再规划、派活。
- **一次只问一个问题**：澄清一律用 `ask_user_question`，`questions` **只放 1 个**；多个疑点先问
  最影响方向的那个。`questions` ≥ 2 会被门禁 `evaluateOneQuestionAtATime` 直接拒绝（默认开，
  `oneQuestionAtATime: false` 可关），拒因会点明问题数并给出「先问第 1 个 / 合并成一个决策」的出路。
- **说人话，并写清需要你拍板什么**：面向用户的汇报固定三段——**进展**（一句人话，不写实现黑话；
  工具名与日志原文只放"证据"）→ **需要你拍板**（最多 1 项，2–3 个选项 + 推荐；没有写"不需要"）
  → **不需要你做什么**（可选）。

### 执行边界：什么算「执行操作」

判据不是"是不是本地文件操作"，而是**"会不会改变工作区 / 宿主 / 外部系统的状态"**。
默认拦截 **56 项**：

| 类别 | 工具 |
|---|---|
| 本地执行 | `write` `edit` `pwsh` `bash` `job_kill` `plugin_manager` |
| 远程执行 | `ssh_exec` `ssh_job` `ssh_upload` `ssh_download` `ssh_fetch` `ssh_deps` |
| 桌面注入 | `desktop_mouse_move` `desktop_mouse_click` `desktop_mouse_drag` `desktop_mouse_scroll` `desktop_key_press` `desktop_type_text` `desktop_ui_invoke` `desktop_ui_set_value` `desktop_window_focus` |
| 浏览器改动 | `browser_connect` `browser_disconnect` `browser_navigate` `browser_click` `browser_type` `browser_fill` `browser_press_key` `browser_hover` `browser_drag` `browser_upload_file` `browser_handle_dialog` `browser_evaluate` `browser_close_page` |
| 模拟器控制 | `android_avd_create` `android_emulator_start` `android_emulator_stop` `android_apk_install` `android_app_launch` `android_app_stop` `android_ui_tap` `android_ui_swipe` `android_ui_input` `android_ui_key` |
| 持久终端 | `terminal_open` `terminal_send` `terminal_signal` `terminal_close` |
| 仓库状态 | `create_worktree`（进入 / 退出用官方 `enter_worktree` / `exit_worktree`，不在默认清单） |
| 沙箱执行（devkit） | `devkit_sandbox_create` `devkit_sandbox_install` `devkit_sandbox_run` `devkit_sandbox_destroy` `devkit_ui_open` `devkit_ui_act` `devkit_ui_close` |

**只读侦察不受限**（不在清单里）：`read` / `glob` / `grep` / `read_image` / `web_*` /
`skill` / `session_*`、`ssh_host`、
`browser_status` / `browser_snapshot` /
`browser_screenshot` / `browser_console` / `browser_network` / `browser_list_pages` /
`browser_ping` / `browser_wait_for`、`android_status` / `android_screenshot` /
`android_ui_dump` / `android_ui_wait` / `android_logcat`、`terminal_read` / `terminal_list`、
`job_output` / `job_list`、`devkit_status` / `devkit_sandbox_list` / `devkit_sandbox_compose`、
以及全部调度与任务板工具。完整清单以 `lib/guard.js` 的 `DEFAULT_BLOCKED_TOOLS` 为准。

**为什么不干脆把 `write` 从 preset 里裁掉**：裁不掉，这是硬约束。子代理通过
`agentPresets.composeFrom()` 加入**父会话的同一个 preset scope**，而 per-child 的工具限制
只能**收紧**、不能扩展。一旦把 `tool-fs` / `tool-pwsh` 从 preset 里删掉，小组长与子智能体
也会一起失去这些能力，模式就彻底干不了活了。所以能力行必须保留，边界落在"**谁可以调用**"
这一层——这也正是 `tools/pre-execute` 存在的意义。

### 注意力面：三层（指挥者 / 小组长 / 子智能体）都精简

工具表在「执行边界」之上还有一层**注意力精简**，按层使用不同保留清单：

- **指挥官（根会话）**：`attention.leanTools`（默认开）。只保留判断 / 调度 / 只读侦察需要的
  工具，其余（Office、终端、schedule、goal、jobs、git、annex、devkit 执行类……）从工具表
  摘掉——模型看不到，就不必花注意力去"记住自己不能用"。
- **小组长 / 子智能体（delegated）**：`attention.leanDelegated`（默认开）。使用**执行者保留
  清单**：读写 / 命令 / job / Office / git / annex / 情境工具包（ssh/浏览器/桌面/安卓/视频，
  skill 门控）/ 动态 `subagent_<id>` / devkit / 团队任务板都保留；只摘掉纯指挥向的
  `session_*`、`schedule_*`、goal、ralph、`preset_audit`、`orphan_recovery_*`、`wait_agent`、
  `ask_user_question` 等。**执行者不叠加 `blockedTools`**（那是"指挥官不许执行"的边界）。
- L2 专家 preset 里由轻量行 `dsh-commander-mode/executor` 承载同一套限制（专家 preset 不挂
  模式行，原先覆盖不到）。

提示词同样按层处理（`attention.leanPrompt`，默认开）：

- devkit 的 `devkit:workspace-conventions`（完整工作区约定）在三层都替换成
  一段**指针 + 关键门禁**的精简备忘；
- `dsh-office` 注册的 `office:*` section 与 context **只从根会话丢弃**（小组长 / 子智能体要干
  Office 活，保留规范）；
- 被该层隐藏工具的 `tool:<name>` guidance 段落一并摘掉。

想再收窄 / 放宽：`attention.keepTools`（追加保留）、`attention.hideTools`（强制隐藏），两层同时
生效；`leanDelegated: false` 可只恢复小组长 / 子智能体的完整工具集与完整约定。

上下文压缩：分层策略（`lib/compaction-policy.js`）只提供**摘要要点**，阈值由
`dsh-session-enhance` 的全局配置决定（本包不用常量覆盖用户配置）；工具结果修剪阈值
`12288 / 8192 / 2048`，保证 12K 的子代理验收报告不被腰斩。

运行时没有 `agent.ctx.tools.restrict`（旧版本）时，工具表精简自动退回执行期拒绝，
提示词过滤跳过，不影响模式可用性。工具表限制在 `session/event` 的 `turn/start` 应用
（必须在 `tools.resolve()` 之前；`agent/created` 在本运行时收不到、`agent/pre-step` 太晚）。

### 禁止等待、禁止轮询

`wait_agent` 在**整条链**上被硬禁用：指挥官、小组长、子智能体一视同仁（身份读不到也拒绝）——
**不要等下级，也不要等上级**。没有 `maxWaitMs` 之类的开关，传什么 `timeout_ms` 都没用，
不存在"短等"与"超时"这两个动作。

同一回合反复读团队任务板也会被拒（`team_task_list` / `team_task_get` 超过 4 次）：
那是"等"的另一种写法，只是额外烧轮次。拒因给两条路——**推进**（`send_message` 追问/追加指令、
`interrupt_agent` 纠偏、去干下一件可并行的活）或**收尾**（一句话阶段汇报后结束回合）。

不等之后靠什么：

1. **完成通知会自己回来**：下级结算时用「【派工完成】」通知**主动唤醒**它的调用者；
   有在飞下级时**不得结束回合**，没有才可收尾等外部输入。
2. **要看状态**：`list_agents` / `team_task_list` / `team_task_get`（读一次，不挂起）。
3. **要推进**：`send_message` 追问或追加指令；疑似停滞用 `interrupt_agent` 纠偏或换人。
4. **没有可推进的事**：给用户（或上级）一句话阶段汇报并结束回合，等通知唤醒。

**派活时要把这条写进 prompt**：小组长也不许等它的下级——不写这句，它那一层就等于没生效。

**慢遍历工具在指挥官侧被拦**：`list_agents` 要遍历整棵子代理树，规模大时很慢。
`relaxListAgents`（默认开）在估算后代数不超过 `LIST_AGENTS_NODE_BUDGET`（40）时放行，
超预算仍拒绝并附**缓存的小组长清单**（只列直接下级、15 秒 TTL）；被拒后不要换工具硬遍历。

### 判错方向：宁可漏拦，不可拦死

门禁最怕的不是漏拦，而是**拦到子代理**。所以 `lib/guard.js` 里每个"拿不准"的分支都走放行：

- 读不出 agent 身份（没有 `session.header`）→ 当作子代理，放行；
- 判定过程抛错 → 放行，并让工具调用继续；
- 确认是**指挥官本人**时，第 4 条硬门禁一律拒绝，但身份读不到同样放行
  （拦错小组长会让 L1→L2 断链；指挥官的身份在正常部署里总是可读的）。

**唯一的两个例外**是「禁止等待」与「禁止轮询」：它们不按身份判定、也不"拿不准就放行"——
理由是等待不是完成工作所必需的动作，拦错的代价只是少一条捷径。

身份判别的三个证据都来自 `childSessionMeta()`：`header.parentSession`、
`header.origin === 'subagent'`、`header.delegationDepth > 0`。

## 专家模板（多模型 specialist）

模板里的每个 specialist 是一个独立工具（`subagent_<id>`）+ 一份独立 agent preset
（承载人设）。**这些工具归小组长使用**（L1→L2）；指挥官直调会被派发通道硬门禁拒绝。

出厂预置六位（按主流软件开发生命周期划分，装好即可派活）：

| id | 定位 |
|---|---|
| `architect` | 系统架构与拆分：需求拆解、技术方案、接口与数据模型设计（不直接写实现） |
| `implementer` | 代码实现：按既定方案写/改代码，补齐边界处理，产出可运行改动与自检结果 |
| `reviewer` | 代码审查：正确性、可维护性、风格一致性与潜在缺陷，按严重程度给意见 |
| `tester` | 测试：设计并补齐覆盖改动的测试，运行验证并报告通过/失败明细；把缺陷缩成最小可重放的步骤 |
| `security-auditor` | 安全审计：依赖漏洞、注入与越权、密钥与敏感信息泄漏、不安全默认值 |
| `doc-writer` | 文档：README、API 说明、使用与迁移文档 |

预置专家的 `provider` / `model` 是**空的**，语义是**继承指挥者（父会话）的模型**——不同
部署可用的模型完全不同，预置模板不能硬编码任何模型 id。想给某个专家绑定专属模型时，
在设置页把两栏都填上（两栏必须同时填或同时留空）。

于是同一个会话里，小组长可以把"实现"交给跑在小模型上的 `subagent_implementer`、把"审查"
交给跑在强模型上的 `subagent_reviewer`，而不是所有子代理都继承父会话的模型。

**专家是"一次性"通道**：没有持续对话、任务板、后台通知；要那些语义就用 Team 通道。
它也没有"问用户"的通道，遇到需要用户决定的事只能报回指挥者。

### 在设置页里调整模板

「设置 → 插件 → 指挥官模式设置」。**专家行默认折叠**（只显示 `id` + 模型路由与职责摘要），
点击标题栏展开编辑、再点收起。新增行会自动展开；点保存时若某行校验失败，出错行也会自动展开。

| 字段 | 必填 | 含义 |
|---|---|---|
| `id` | 是 | `^[a-z][a-z0-9_-]{0,47}$`，模板内唯一；工具名就是 `subagent_<id>` |
| `provider` / `model` | 否 | 该专家的模型路由；**两栏都空 = 继承指挥者的模型**（要么都填、要么都空） |
| `description` | 是 | 展示给指挥者的职责摘要（= 定位），用来选人 |
| `persona` | 否 | 追加到该专家人设末尾的专属提示词（预置项都有） |
| `reasoningEffort` | 否 | 该模型支持的推理等级 |
| `maxTokens` | 否 | 该专家的输出上限 |

「**恢复预置模板**」按钮把草稿恢复成出厂清单——**只改草稿，仍需点「保存」才落盘**，
点「放弃」可还原。保存后**新会话**立刻拿到新的 `subagent_<id>` 工具；已打开的会话保持
启动时的模板。

模板条数上限 `maxSpecialists`（默认 20，每项 = 一个 preset + 一个工具）。专家 preset 不会
出现在模式菜单里：插件把它们从 preset 目录读取（`agentPresets.remoteExportList`）里过滤掉了，
**只隐藏目录条目，注册与挂载不变**，诊断通道仍能看到它们。

### 建议的小组长名字

`architect-lead`、`implementer-lead`、`reviewer-lead`、`tester-lead`、`security-lead`、
`doc-writer-lead`。小组长的定位写在它的 `description` 与 `prompt` 里；派活前先拿任务性质
去对（领域、产出类型、需要的技能）：落在定位内就派，差距大就换人或新开一位小组长
（`subagent` / `subagent_fork`），一个任务里混着两种定位就拆成两个任务。
**"这是另一类工作"必须换人**；顺带多做一点同领域的小事可以接受。

## 工作流编排（工作区级）

除了"派给小组长"，本模式还有一条**工作流编排**通道：把一件大活拆成有依赖的节点，
由引擎按图**串行 / 并行**派发，并用磁盘上的交票判完成。

它与子代理通道的区别是**状态存在工作区里而不是某个会话里**：`.commander/run.json`
记节点表、状态与执行会话绑定，关掉会话、压缩上下文、重启宿主都不会丢；换一个会话打开
同一工作区也能接着看。

```
<workspace>/.commander/
  run.json                    当前运行（节点 / 依赖 / 状态 / 执行会话 / 交票）
  nodes/<node-id>/brief.md    派发时交给执行会话的任务书（冻结）
  nodes/<node-id>/report.json 执行会话交的票（**完成判据**）
  runs/<run-id>.json          历史运行（归档）
  run.lock                    跨进程写锁
```

模型侧只有一个工具 `commander_workflow{verb}`（指挥者本人可见）：

| 动词 | 作用 |
|---|---|
| `plan` | 提交节点表（每节点 `deps[]` 表示依赖；坏行 / 成环 / 同写作用域未排序会**整批拒绝**） |
| `start` / `advance` | 启动 / 推进一轮（按并发上限派发可跑节点） |
| `status` | 读当前运行、统计与下一步 |
| `pause` / `resume` / `cancel` | 暂停 / 继续 / 终止整条运行 |
| `node`（`reason=retry\|skip\|cancel`） | 处理单个节点 |
| `attach` | 把已有会话挂到一个 `todo` 节点上 |

节点执行体是**独立会话**（不是当前会话的子代理）：引擎建会话、把任务书写进磁盘、发提示，
执行会话按任务书干活并调用 `commander_node_report` 交票（`status` 是
`completed` / `failed` / `blocked`），引擎收到 `turn/end` 后按票结算。

三条需要知道的判据：

- **回合结束不算完成**：只有 `report.json`（且 `status` / `summary` 合法）才算；没有票的节点
  变 `needs_attention`，要人重试或取消。
- **重试会清掉旧票**：否则重试会被旧票"秒完成"。
- **重启对账**：`running` 但执行会话已不在的节点标 `interrupted`（可重试）；
  "已交票但没写状态"的节点直接按票结算。

## 分支额度上限的真机回归

额度记账同时依赖预留位、`finally` 释放、失败 `refund` 与跨模块实例的落盘账本，
**真实时序由工具执行流水线决定**，所以在 mock ctx 里写单测会得到与真机相反的结论。
验收方式是「跑一次真实会话，再对它的产物做断言」：

```powershell
node scripts/quota-regression.mjs --sandbox <沙箱目录> --cap 2
```

四条判据：拒绝样本计数准确（`N === cap`）、成功创建数 `=== cap`、落盘额度 `=== cap`、
账本 key 都是真实会话 id。用法与判据见
[`docs/lessons-quota-and-config.md`](./docs/lessons-quota-and-config.md) 第十节。

## 六段工作流（可选组件）

本模式附带可选组件 `dsh-commander-mode/workflow`：它**只注册一个 skill**——
`project-dev-workflow`，不注入常驻 prompt section。指挥者与专家小组长都可以用 `skill`
按需加载，**也可以只读需要的那一段**；不加载也能正常干活。

手册内容：每段的**目的 / 必做动作 / 必须落盘的产物 / 验收判据 / 失败后的补救规则 /
对应专家与团队用法**。

每段的专家小组长都可以把该段的子任务交给下级一次性专家（`subagent_<id>`，例如架构段
`subagent_architect`、实现段 `subagent_implementer`、安全段 `subagent_security-auditor`）。

| 阶段 | 对应小组长 | 产出 |
|---|---|---|
| 架构 | `architect-lead` | 需求 → 方案 + 任务拆分（写作用域、验收判据、依赖） |
| 实现 | `implementer-lead` | 按方案产出可运行改动 + 自检证据 |
| 审查 | `reviewer-lead`（**必须独立于实现者**） | 按严重程度给可定位意见 |
| 测试 | `tester-lead`（**必须独立于实现者**） | 真实执行用例并保留原始输出 |
| 安全 | `security-lead` | 按攻击面排查，带证据与风险等级 |
| 文档 | `doc-writer-lead` | 文档与最终实现一致，可直接照做 |

**它不是流水线**：不预设"每单必走六段"。发版打包、交接、单点修复、排障各有自己的拆法，
只有从零开发或大改造才值得按六段推进。

它同时是 **20 个方法 skill 的阶段索引**——这些 skill 在本包 `skills/` 目录里，
由 `skill-filesystem.config.customSkillDirs` 加载：

| 阶段 | 该用哪个 skill |
|---|---|
| 开工前 / 跨阶段 | `file-location-alignment`、`skill-router`、`repo-init`、`spec-route`、`project-explain` |
| 架构 | `task-commander`、`check-rule-extract` |
| 实现 | `feature-dev`、`bug-fix`、`refactor`、`code-optimize`、`comment-supplement`、`i18n-transform`、`module-batch`、`opencode-batch` |
| 审查 | `code-review` |
| 测试 | `unit-test` |
| 文档 / 收尾 | `doc-sync`、`app-packaging`、`session-summary` |

**边界**：skill 是工作方法，**不替代验收证据**。加载了方法仍要按该段的「必须落盘的产物」与
「验收判据」交证据；没有证据 = 这一段没做。工作流组件不持有配置、不注册工具、不读账本，
skill 注册失败只记 warning。

### 无论走不走六段都成立的硬要求

- 每个任务有**可观察的验收判据**，完成必须有**落盘证据**；
- 需要独立审查或独立测试的必须派**独立于实现者**的小组长；
- **不为了走流程制造依赖**（不要为了"顺序"给每张任务加 `blocked_by`）；
- 每个任务结束三件事：git 分类提交（**未提交视为该任务未完成**）、团队任务板结算
  （由该任务小组长 `complete`，指挥官只核对）、证据归档；
- 最终汇报列提交分类与短哈希、是否还有未提交内容；
- **版本号**：项目自身版本 / 发版规范优先；没有额外要求时按 dsh-plugin-devkit 的插件版本
  约定（补丁 / 功能改造 / 整体变化三档，升版与改动同一次提交，发版打 `v<version>` tag）；
- 不做人日 / 人天 / 工期估算：用「步骤 + 验收判据 + 依赖」表达计划。

## 插件开发：通过预设组件接入 dsh-plugin-devkit

preset 是**完整组合**——一个模式能拿到什么，只取决于它自己的 `config.plugins`。
devkit 的 patch 只能按 id 覆盖创造模式（`preset-cordis`），也无法把行插进本包的 preset
（`insert` 只对 `group: true` 的行有效），更不该把 `devkit_*` 挂成全局行（那会让标准模式等
所有模式泄漏沙箱工具）。所以链路是「提供方声明、消费方发现」：

1. devkit 在自己的 `package.json` 里**声明**预设组件：
   `dsh.presetComponent = { id, module, skillDirs }`；
2. 本包在声明 preset 前用 `lib/preset-components.js` 从 Loader 起点（`ctx.baseUrl` = profile
   目录的 file URL）解析它，把 `module` 这一行追加到组合末尾、把 `skillDirs` 并进
   `skill-filesystem.customSkillDirs`；
3. 于是指挥者模式的 scope 里就有：`devkit_*` 工具、`devkit:workspace-conventions`
   prompt section、以及 devkit 的开发 skill（`dsh-plugin-development` /
   `dsh-plugin-settings-page` / `dsh-plugin-debugging`）。

**它是软依赖**：devkit 没装 / 不在 `dsh.profile.bundles` / 清单字段不合法 / 入口解析不到 →
跳过并 `warn`，指挥者模式照旧声明。发现逻辑 fail-closed——preset 的实例审计是"一行挂不上
⇒ 整个模式判坏"，所以宁可少一个组件，也不能把注定挂不上的行塞进来。

**指挥官自己仍然不执行**：devkit 的执行类工具已补进默认 `blockedTools`（见「执行边界」表）；
只读的 `devkit_status` / `devkit_sandbox_list` / `devkit_sandbox_compose` 放行。
小组长 / 子智能体不受 `blockedTools` 影响，照常能用全套。

**注意力面**：指挥者根会话与小组长 / 子智能体都会把 devkit 的完整约定 section 换成精简备忘
（见「注意力面」）；Office 规范只从根会话摘。

**怎么确认挂上了**：`preset_audit { preset: "commander" }` 应出现
`dsh-plugin-devkit/preset-component` 行，工具集里有对应的 `devkit_*`；新会话里调
`devkit_status` 应看到 `conventionsSection` 为 `devkit:workspace-conventions`。
插件页的「包含的组件」**看不到**这一行——预设子行是运行时挂载的 fiber，不在 Loader 的
entry 树里，别用插件页判断"挂没挂上"。

## 智能体团队

Team 成员就是**可续做的标准 subagent**，所以建人/续做用的是标准工具：

| 动作 | 工具 |
|---|---|
| 建小组长（不继承对话） | `subagent({ name, description, prompt })` |
| 建小组长（继承已完成轮次） | `subagent_fork({ description, prompt })` |
| 续做 / 追加指令 | `send_message({ agent, message })`（`agent` 用 `list_agents` 里的名字） |
| 看整棵树 | `list_agents({})` |
| 纠偏 | `interrupt_agent({ agent })` |
| 共享任务板 | `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update` |

四个 `team_task_*` 由 base bundle 提供，不在 preset 里声明。`agent-team` 只接受
`maxTasks` / `defaultEnabled` 两个键（旧键会抛 `TEAM_INVALID_CONFIG`）。

### 团队默认启用且不可关闭

本模式的三层指挥链完全建立在 Team 上，而 Team 模式是按根会话选择的（`team/mode` 事件），
新会话默认关闭——所以插件**强制开启**，三条通道缺一不可：

- **创建即开启**：`agent/created` 里，对根 agent 且当前 preset 是本模式家族的会话调用
  `agentTeams.setEnabled(agent, true)`（当前 preset 优先读 `agentPresets.presetForSession()`
  的投影、回退 `session.header.agentPreset`）；
- **切到本模式即开启**：输入框里切模式走 `agentPresets.select(liveAgent, …)`，
  **不会**产生新的 `agent/created`，所以还要监听 `session/event` 的 `agent-preset/selected`；
- **被关掉即重开**：监听 `session/event` 的 `team/mode`，本模式会话出现 `enabled: false`
  时立刻重开并记日志。

**没有任何"关闭团队"的配置项**——这是硬约束，不是可调选项。`agentTeams` 是硬依赖：
读不到时记 `error` 日志，不静默降级。

## 时间线的强制启用

与团队同一套写法（`lib/timeline-mode.js`）：启动、指挥官会话创建、切到本模式、
以及每回合（节流 30 秒）各检查一次 Loader 里的 `@deepseek-ai/dsh-timeline` 行。

- 找到且启用 → 静默；
- 找到但被禁用 → `loader.update(id, { disabled: false })` 重新启用并记 `info`；
- 找不到 → 记 `error` 并给可执行修复（「设置 → 插件」启用该 bundle）；
- 部署没有 `loader` 服务（headless 等）→ 记 `warn`，不阻断插件。

## 外部事件接入

外部系统（CI、告警、Issue 评论、定时巡检结果）可以把事件**推进**指挥者会话——空闲的
指挥者会被唤醒，不需要人先说话。

```powershell
node <本插件目录>\bin\commander-event.mjs --profile desktop `
  --session session-<uuid> --kind ci-failed `
  --summary "build #42 失败：test/auth 3 个用例" `
  --detail "https://ci.example.com/builds/42" --source github-actions
```

- 路由只认 `--session`（直接指定指挥者会话）。`--ticket` 仍可作为载荷字段写进事件
  （`ticket` 是对外契约的一部分），但它**不参与路由**——不要指望它反查会话；
- `--id` 可指定事件 id，让"至少一次投递"的外部系统重试时保持幂等（重复写入只算成功、不覆盖）；
- `--dir` 覆盖事件目录；`--list` 列出待投递事件；`--json` 机器可读；
- 退出码：`0` 已写入/列出，`2` 用法错误，`1` 写盘失败。

事件落到 `<stateDir>/events/inbox/<id>.json`（空 `stateDir` 时 =
`<DSH_HOME>/commander/events/`）。插件每 `eventPollMs`（默认 15 秒）扫一次：能路由到会话
就投递（`steer`，空闲会话会被唤醒），成功移进 `delivered/`；格式坏了移进 `rejected/`；
目标会话暂时不在就**留在 inbox 等下次重试**——不会静默丢事件，待投递数量在事件目录里可直接看到。

事件文件就是契约（外部系统也可以直接写文件）：

```json
{
  "version": 1,
  "id": "evt-1793787000000-ab12",
  "kind": "ci-failed",
  "summary": "build #42 失败：test/auth 3 个用例",
  "detail": "https://ci.example.com/builds/42",
  "session": "session-<uuid>",
  "source": "github-actions",
  "createdAt": 1793787000000
}
```

`kind` / `summary` / `session` 必填。指挥者收到的是
「【指挥者·外部事件】…」，消息里明确写着**这不是用户消息**，要它先只读核对再决定
（更新计划 / 派活 / 标记受阻），需要用户决定时用 `ask_user_question`。

典型接法：CI 失败分支跑一条 `commander-event`（没有 dsh 凭据也能跑——事件只是文件）；
Windows 任务计划程序定时检查健康端点，失败时写一条 `kind: alert`；用 DSH 的定时任务
（`schedule_create` / `schedule_edit`）在日常 profile 里定时跑一条命令并把结果写成事件。

**边界**：投递需要 dsh 进程在跑（文件是队列，不是守护进程）；只投递给**已存在 / 可恢复**
的会话，不会新建会话或任务；不做鉴权（能写这个目录就等于能指挥，单机场景可接受，
多用户/共享目录部署要自己限制目录权限）；`eventInbox: false` 可整体关闭。

## 安装

```powershell
# 桌面版：用 plugin_manager 工具安装本目录（把 <本目录> 换成你 clone 下来的绝对路径）
plugin_manager { action: "install_bundle", target: "<本目录的绝对路径>" }

# 或命令行
dsh plugin --profile desktop add -w <本目录的绝对路径>
```

⚠️ **依赖必须自己装一次**：`dsh plugin add` 对本地目录用 `link:` 安装，**不会**给被链的包
装依赖。本包需要 `@deepseek-ai/schemastery` 在自己 `node_modules` 里（profile 下解析不到
随附包）：

```powershell
cd <本目录>
pnpm install     # 或 node <dsh>/runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs install
```

**装完必须重启桌面版**：preset 与协议文本都在启动时注册，热挂载不会让新模式出现。
模式在**新会话**里选择，已有会话的 preset 在第一轮之前就已绑定。

本包自带**等效的 preset 声明器**（`dsh-commander-mode/preset-commander`，实现见
`lib/preset-declaration.js`，语义等价于随附的 `@deepseek-ai/dsh-agent-preset`），只依赖随附的
`agentPresets` 服务。所以**随附的「Agent 预设定义」那一行被禁用 / 缺失时，本包的模式照常
出现**。自带一份的目的是让插件页「包含的组件」的组件行标题显示**「指挥者模式」**，
而不是通用的「Agent 预设定义」。

`skills/` 下的 20 个方法 skill 由本模式的 `skill-filesystem.config.customSkillDirs` 加载
（按包名定位包目录，不写死绝对路径）；`link:` 安装的目录随包在工作区里，不需要额外构建。

### 为什么拆成两行

preset 子行是运行时挂载的 Cordis fiber，**不在 Loader 的 entry 树里**，而设置页的
`Config.listConfigs` 与 `settings.describe()` 读的都是那棵树。把 `Config` 放在 preset 子行上，
设置命名空间不可达、设置页卡片**静默消失**。所以配置行必须是 profile 顶层行
（行 id = `commander-mode` = 设置命名空间）。

配置行的 `name` 还必须是**裸包名**：`dsh-client-modules` 判定一个 Loader 行有没有 client 半时，
要求 `name` 是不含 `/` 的裸包说明符——写成 `dsh-commander-mode/host` 会让 client 半永远进不了
页面清单。所以模式行用子路径出口 `dsh-commander-mode/agent`（preset 子行不需要被 client 扫描）。

## 配置

配置挂在**顶层行 `commander-mode`**（`dsh-commander-mode`）上，`cordis.patch.yml` 里已写好
默认值。`specialists`、`maxTeammates`、`maxFanoutPerLead`、`runtimeContextBudget`、
`autoResumeOnRestart` 是 volatile：设置页保存后 Loader
热更新运行中的引用（不重载行）；`specialists` 的变化通过 `commanderSettings` 服务广播，
模式行据此重建专家 preset 与工具。其余字段是加载期配置，改它们要改 profile patch 并重载。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `specialists` | 出厂预置六位（**volatile**） | 多模型专家模板，由设置页编辑；每项 = 一个 preset + 一个 `subagent_<id>` 工具 |
| `maxSpecialists` | `20` | 模板条数上限 |
| `confirmPlan` | `true` | 协议是否强制"规划/拆分完成后先让用户确认" |
| `escalateOnConflict` | `true` | 协议是否强制"子代理之间有分歧时交回用户" |
| `oneQuestionAtATime` | `true` | 门禁：`ask_user_question` 一次只许 1 个问题 |
| `maxTeammates` | `16`（**volatile**，0–64，0 = 不限） | 一位指挥者**本会话累计创建**的小组长额度上限（硬门禁；下级结束不归还；跨重启保留） |
| `maxFanoutPerLead` | `6`（**volatile**，0 = 不限） | 一位小组长最多**同时存在**几个子智能体（硬门禁；同样按累计创建计、跨重启） |
| `runtimeContextBudget` | `1500`（**volatile**，0–20000，0 = 不限） | 每轮注入的运行时上下文字符硬上限：超预算时把次要段落换成摘要并附一行「上下文预算：已压缩 N 项」，明细留给 `timeline_read` / `list_agents` / `session_read` |
| `autoResumeOnRestart` | `true`（**volatile**） | 宿主重启后**首回合自动冷恢复**离线的直属下级（一次 `subagentCatalog` 读取，不遍历子树；按 `capacityOf()` 剩余名额截断；每进程每会话一次）。关掉退回"只提示、由模型决定" |
| `delegateMaxOutputTokens` | `0`（加载期，0 = 不设） | >0 时写进 delegation 两行的 `agentOptions.maxTokens`（子代理**每次响应**的输出上限）。这是唯一能压「完成通知里带子代理答复原文」的官方杠杆，但会截断子代理所有长输出——默认关 |
| `relaxListAgents` | `true` | 慢遍历工具 `list_agents` 的放行阀：估算后代数 ≤ 40 时放行，超预算仍拒绝并附缓存快照；`false` 退回一律硬拦（运维逃生阀，不上设置页） |
| `countQuotaOnAllow` | `true` | 分支额度"放行即记账"（落盘、单调合并；工具失败返还），不依赖 `agent/created` 时刻 |
| `delegationHierarchy` | `true` | 团队任务板写入门禁（第 5 条）；关掉只留协议约束。**不放开**派发通道硬门禁 |
| `minTurnAdvances` | `2` | 回合收尾提醒：至少推进几件任务（派新执行者 / 建团队任务 / 改状态；催办与自查不算）；`1` = 关闭提醒 |
| `degenerationGuard` | `true` | 退化输出看门狗：模型陷入重复循环时在生成中途掐断当前回合 |
| `blockedTools` | 56 项（见「执行边界」） | 指挥者不许自己调用的工具；传 `[]` 可只留协议约束。别把唯一的派发通道一起禁掉（禁掉也不会死锁，执行边界会放行你自己动手） |
| `attention` | `{ leanTools: true, leanPrompt: true, leanDelegated: true, keepTools: [], hideTools: [] }` | 三层注意力面：根会话用指挥者保留清单、小组长/子智能体用执行者保留清单；devkit 约定换精简备忘；Office section 只从根会话摘；被隐藏工具的 guidance 摘除 |
| `registerSkill` | `true` | 是否把长文协议注册成 `commander-mode` skill |
| `stateDir` | `''` | 状态目录：空 = `<DSH_HOME>/commander`（内含 `branch-ledger.json` 与 `events/`）；相对路径以 `DSH_HOME` 为基准；以 `.json` 结尾视为文件，否则视为目录 |
| `asyncDelegation` | `true` | 小组长的一次性专家异步派发：工具立即返回，完成通知唤醒调用者；`false` 回退前台阻塞 |
| `maxAsyncTasks` | `16` | 同一会话同时在飞的一次性专家上限（1–16） |
| `eventInbox` | `true` | 外部事件投递：轮询 `events/inbox/` 并 `steer` 目标会话 |
| `eventPollMs` | `15000` | 外部事件轮询间隔（ms，≥1000） |

**已移除的配置键**：`supervisor`（整块）、`taskAdvisor`、`autoMigrate`、`maxTasks`、
`maxActiveTasks`、`sameAreaParallel`、`ledger`、`requireMandate`、`requireTicket`、
`teamTaskProjection`、`requireTeamTask`、`requireTeamTaskMarker`。profile patch 里保留旧键会得到
一条「未知配置键 …」警告，从 patch 删掉即可。极旧的 `syncGuard` / `stallWatchdog` /
`ticketStallMs` / `maxTickets` 只产生 deprecation warning，不报未知键。

**兼容字段（no-op）**：`workerSessions` / `workRoot` / `maxWorkers` / `prepareCommand` /
`workerPermission` 五个键仍在 schema 里，只为让旧 profile patch 不报未知键——写什么值都不会
启用任何东西（没有对应工具、没有服务，`resolveConfig()` 也不输出它们）。

profile 层覆盖时注意：按 id 定向的 patch 会**整块替换** `config`，所以覆盖
`preset-commander` 必须重述 `id` / `name` / `description` / `order`
（`plugins` 由 `lib/preset-plugins.js` 注入，YAML 覆盖它不会生效）；覆盖 `commander-mode`
（配置行）必须重述全部 config 键。

## 已知限制

- **完成语义没有确定性结算门禁。** 运行时不存在"结算"这类硬门禁；"子树里还有 `running` 就不许报 done"
  由协议与独立核对小组长保证，不是代码强制。报完成前先读子树与产物，再写时间线。
- **团队任务板是协作层，不是真相层。** 插件不写板、也不把时间线投影到板上；板上状态与
  真实进度可能不同步，验收以时间线叶子与产物为准。
- **时间线是硬依赖。** 行被禁用会被插件开回来；bundle 缺失时记 `error`，`timeline_*` 工具
  不存在，模式仍可用但失去计划账本。计划读取按会话节流 15 秒，时间线工具调用后立即失效。
- **工作流节点的完成只认 `report.json`。** 回合结束不算完成；重试会清旧票；重启时
  `running` 但执行会话不在的节点标 `interrupted`，"已交票但没写状态"的节点按票结算。
  节点执行体是**独立会话**，不是当前会话的子代理，不能用 `send_message` 以子代理方式续做。
- **外部事件只按 `session` 路由。** 载荷里的 `ticket` 字段保留，但不解析目标会话；
  "至少一次"投递，重启后同一事件 id 仍可能被投递第二次，事件正文应幂等；不做鉴权，
  能写事件目录就等于能指挥；投递需要 dsh 进程在跑。
- **一次性专家的异步完成通知依赖调用者 agent 仍存活。** 会话关闭后再结算，通知投递失败只记
  warning，通知丢失；靠「重启后续做」提示、首回合自动唤醒与 `send_message` 冷恢复补上。
- **`maxAsyncTasks` 只限制一次性专家。** Team 通道不受它约束；真实并行上限是宿主
  `subagent.maxActiveSubagents`；`maxTeammates` / `maxFanoutPerLead` 是另一套**累计创建额度**
  硬门禁（下级结束不归还、跨重启保留）。
- **额度已满的旧会话重启后会立刻拒绝新派。** 额度只增不减；要继续派要么调大配置，
  要么开新会话（额度按会话分区）。
- **模板改动对新会话生效。** 已打开的会话保持启动时的工具清单；旧工具执行时会检查模板，
  发现专家已被移除就给出可执行的错误（提示重新规划），而不是静默派给旧配置。
- **模板为空时协议走降级段。** 不点名不存在的工具：让小组长自己执行，或改用 Team 通道按
  同样定位新开队友。
- **安装失败只降级。** 某个专家的 preset/工具注册失败时，插件记 warning 并把它从协议里
  剔除（避免点名不存在的工具）；其余专家与整个模式照常工作。
- **`inactive` ≠ 做完了。** 它只表示"当前没有轮次在执行"。判断结果要看它报回来的内容与
  验收判据——协议里写明了，但这是模型行为，不是代码保证。
- **子树判据有 2.5 秒超时。** 「下级还在跑」要读 `subagents.listDescendants()`，
  冷子会话需要整读日志，大工程上会很慢；超时按「读不到」处理（这一项不拦），
  并在 60 秒内不再重试。要严格拦，请把判据写进任务书、由核对小组长复核。
- **门禁只覆盖 DSH 工具调用。** 如果某个插件通过别的途径派活（例如自定义工具自己起子代理），
  本插件的 `tools/pre-execute` 看不到；`blockedTools` 可用来补。
- **写作用域只是提示。** 执行环境仍共享 cwd，没有 worktree / 文件锁，`writeScopes` 是
  advisory——Bash、formatter、代码生成器与直接外部写入都能绕过它。最终 diff 仍需人
  （或核对小组长）来看。
- **分支额度账本是单进程文件。** 同一 profile 下多进程写同一 `stateDir` 没有锁；正常部署只有
  一个桌面进程，不构成问题。账本 JSON 损坏时旧文件会被改名为 `*.corrupt-<时间戳>` 保留
  （不会被静默覆盖），插件以空账本继续运行。
- **没有「智能体团队」的部署：三层指挥链退化为协议。** 没有 `subagent` / `subagent_fork` /
  `send_message` 就建不出小组长：协议会把任务连同验收判据写进正文、请用户决定。
  这条退化**不会放宽**派发通道——`workflow` / 一次性专家照旧被拒（它们不是"没有 Team 时的
  替代通道"）。
- **没有 `ask_user_question` 的部署：两条问答门禁自动跳过。** 问用户前排查与一次一问都依赖它；
  没有它时若仍拒绝整个模式会死锁，所以跳过，协议仍要求先把计划讲给用户。
- **降级判据是"工具视图可读且确实没有"。** 视图读不到（`undefined`）时按"有"处理——
  保持原门禁，宁可漏拦也不因为读不到而放宽。
- **深度 2 是运行时限制，不是插件限制。** 插件只把 `subagent.maxDepth=2` 写进协议文本；
  L2 再向下派由运行时拒绝。想加深要改运行时「子智能体」设置。
- **声明器是自带的等效实现，代价是没有 `EntryGroup` 标记。** Loader 会在加载期递归求值
  `plugins` 里的 `!!js`（子行拿到的是已求值的布尔/字符串，而不是惰性表达式）；随附声明器则
  把它们留给子行自己求值。对本包的能力行（平台二选一、`customSkillDirs`）两者等价——
  平台在进程生命周期内不变，`baseUrl` 在加载期同样可用。若将来 DSH 给声明器增加新字段，
  `PresetDeclarationConfig`（`z.object`）需要跟着补；这是刻意的：宁可显式报错，也不要静默丢字段。
- **`skills/` 目录缺失或文件损坏只影响 skill 加载**，不影响协议 section 与门禁。
- **协议是概率性的。** "规划后先确认"与"分歧上报"由协议保证，模型偶尔可能跳过。
  门禁兜住的是"不执行操作"与几条"谁来做"边界——那些是确定性的。
- **注意力面依赖运行时工具视图。** 没有 `ctx.tools.include()` 的运行时上，工具表精简退回
  执行期拒绝，提示词过滤跳过，不影响模式可用性。

## 开发与测试

```powershell
cd <本插件目录>
pnpm install      # 只为 @deepseek-ai/schemastery
node --test "test/**/*.test.mjs"
node bin/commander-event.mjs --list   # 外部事件队列自检
```

分支额度与停滞判据各有一个可复跑的取证脚本：`scripts/quota-regression.mjs`、
`scripts/stall-replay.mjs`（用法见脚本头注释）。

| 文件 | 职责 |
|---|---|
| `index.js` | **配置行**（profile 顶层）：导出 `Config`、提供 `commanderSettings` / `commanderCompaction` 服务、外部事件投递、强制团队与时间线；关掉自动设置页。不注册工具 |
| `agent.js` | **指挥者模式行**（preset 内）：协议 section、执行门禁、分支额度、注意力面、专家安装与重建、工作流工具、时间线计划事实源、唤醒链与看门狗接线 |
| `workflow.js` | **工作流组件**（preset 内）：只注册 skill `project-dev-workflow`，手册正文在 `lib/workflow.js` |
| `workflow-host.js` / `workflow-orchestrator.js` | 工作区级编排引擎与节点交票工具 `commander_node_report` |
| `preset-commander.js` / `preset-commander/` | 指挥者模式的声明器 + locale + icon（行是 `dsh-commander-mode/preset-commander`） |
| `specialist.js` | 专家 preset 里的人设 section（`dsh-commander-mode/specialist`） |
| `executor.js` | L2 专家 preset 的注意力面轻量行（沿用执行者保留清单；不叠加 `blockedTools`） |
| `client.js` | 设置页（手写 ModuleLoader bundle，无构建） |
| `cordis.patch.yml` | 配置行、工作流引擎行、模式声明行的**声明元数据**（`id / name / description / order`）；模式 `plugins` 由 JS 注入 |
| `lib/capabilities.js` | **能力行唯一真源**（`CAPABILITY_ROWS` + `capabilityEntries()`）：模式与每个专家 preset 都从这里展开 |
| `lib/preset-plugins.js` | 模式的**完整 plugins 组合**（能力行 + 模式行 + 可选的同伴包组件行） |
| `lib/preset-components.js` | 同伴包预设组件的发现与校验（fail-closed 软依赖） |
| `lib/preset-declaration.js` | 自带的 agent preset 声明器（语义等价于随附实现） |
| `lib/preset-catalog.js` | 把内部专家 preset 从模式菜单目录里过滤掉（注册与挂载不变） |
| `lib/protocol.js` | 指挥者协议（紧凑版注入 system prompt，长文注册成 skill） |
| `lib/team-model.js` | 团队模型的**唯一正文来源**（三层职责 + 十条规则，含团队形状与完成语义） |
| `lib/timeline-mode.js` | 时间线硬依赖：找到 `@deepseek-ai/dsh-timeline` 的 Loader 行，被禁用就重新启用 |
| `lib/timeline-source.js` | 时间线**计划事实源**：`stateOf()` → 计划快照（树/任务/计数/留言），按会话节流、写入即失效、以及「派活前先建树」提醒器 |
| `lib/discipline.js` | 工作纪律的**唯一真源**（Team 优先 / 禁止等待 / 禁人日 / git 分类提交与版本号 / 经验教训） |
| `lib/settings-service.js` | 配置行与模式行之间的桥：读配置/模板、广播 volatile 变化 |
| `lib/specialists.js` | 模板清洗、人设渲染、专家 preset 定义、`subagent_<id>` 工具的自实现（含异步派发） |
| `lib/presets.js` | 出厂预置模板（`DEFAULT_SPECIALISTS`） |
| `lib/guard.js` | 全部确定性门禁的纯函数：执行边界、禁止等待、禁止轮询、派发通道硬门禁、团队任务板写入、重复建小组长、问用户前排查、一次一问 |
| `lib/branch-limits.js` / `lib/branch-ledger.js` | 分支额度判定（组长数 / 扇出数 / 慢遍历预算）与落盘账本（单调合并、放行即记账） |
| `lib/team-mode.js` | 强制开启智能体团队（三条通道） |
| `lib/degeneration-guard.js` | 退化输出看门狗（生成中途掐断 + 熔断） |
| `lib/wake-chain.js` | 冷唤醒三级降级（`steer` / 通知 / 冷恢复）与完成通知处理 |
| `lib/reboot-resume.js` | 重启后续做的离线可续做下级提示 |
| `lib/restart-recovery.js` | 重启后首回合**自动冷恢复**离线下级：名额截断、进程内一次、失败不抛 |
| `lib/event-inbox.js` / `lib/events.js` | 外部事件文件队列与投递 |
| `lib/in-flight-advisory.js` | 有在飞下级时的收尾提醒 |
| `lib/offpeak-paused.js` | 被谷峰暂停的下级提示 |
| `lib/compaction-policy.js` | 三层分层的压缩摘要策略（供 `dsh-session-enhance` 消费） |
| `lib/config.js` | schemastery `Config`、默认值、宽容读取器（含未知键/废弃键警告） |
| `bin/commander-event.mjs` | 外部事件 CLI（写入 / 列出事件） |

### 图标

包根 `icon.svg` 按 dsh 官方插件的矢量语言手绘：36×36 透明底、官方 artwork 调色板、一个意象。

同一份图标在**两处界面**生效：

| 位置 | 来源 |
|---|---|
| 插件页卡片 / 详情页头图 / 「包含的组件」行 | `package.json` 的 `"icon": "./icon.svg"`（Host 读包清单，声明即可） |
| 「设置 → 插件 → 内置插件配置」卡片插画 | client 半把同一份字节以 data URI 登记进 `globalThis.__DSH_PLUGIN_ITEM_ARTWORK__['commander-mode']`；**需要** dsh-plugin-devkit 的 `scripts/patch-plugin-item-artwork.mjs --apply` 给随附的插件管理页补一次查询逻辑，否则回落官方默认插画 |

改图标的正确顺序：改 `icon.svg` → `node <devkit>/scripts/embed-plugin-artwork.mjs .`
（同步 `client.js` 里的 `ITEM_ARTWORK_URI`）→ 跑本包测试。图标规范全文见
dsh-plugin-devkit 的 skill `dsh-plugin-development/references/icon-design-language.md`。

## 兼容性与依赖

- 要求 DSH 具备 `agentPresets` / `agentTeams` / `subagents` / `systemPrompt` / `tools` /
  `skills` / `timeline` 这些面，并按「Team 成员 = 可续做的标准 subagent」的口径工作；
  工具注册使用「按 Agent 可见的工具层」（`ctx.tools.include()`），不依赖已移除的
  `register(def, { when })`。
- 兼容 DSH 0.3.0-rc.2。
- Node ≥ 20（`package.json` 的 `engines`）。
- 唯一运行时依赖：`@deepseek-ai/schemastery`（声明 `Config` 所需，装进本包 `node_modules`）。
- 可选：dsh-plugin-devkit（预设组件，软依赖）。
- 随附依赖（本模式当硬依赖使用）：`@deepseek-ai/dsh-timeline`（时间线与 `timeline_*` 工具）、
  `@deepseek-ai/dsh-agent-team`（团队与 `team_task_*`）。两者都随附在 DSH 里；缺失时插件记
  `error` 并给出启用路径。
