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
   → 建任务板 → 派给小组长 → 逐项验收；需要完整交付链时让它加载 skill project-dev-workflow
   （想调专家？设置 → 插件 → 指挥官模式设置：增删、改定位、绑模型、一键恢复预置）
```

- 仓库：<https://github.com/lldwb/dsh-commander-mode>（公开）
- 许可：[MIT](./LICENSE)
- 变更历史见 [`CHANGELOG.md`](./CHANGELOG.md)

## 加载方式

加载方式：按需（挂载点：声明「指挥者模式」agent preset——任务工具（`commander_ticket_create` / `commander_ticket_update` / `commander_tickets` + 执行者窄回报 `commander_ticket_report`）、工作流编排工具 `commander_workflow`、每位专家一个 `subagent_<id>`（出厂模板 6 位），以及 `commander:mode` 协议 section、`commander:specialist` 人设 section 与 `commander:tasks` 每轮任务登记册上下文，都由 preset 内的行注册；宿主行只做事件队列/门禁与工作区级编排引擎，未选中该模式时不加载这些工具。左侧栏「指挥官看板」是全局界面入口（root 槽位，不绑会话，任何模式都能看见；它只读工作区里的 `.commander/run.json`）。硬依赖：`@deepseek-ai/dsh-agent-team` 与 `@deepseek-ai/dsh-timeline`——后者由 `lib/timeline-mode.js` 在运行时确保 Loader 行已启用）

> 加载方式是 DSH 插件开发的必答项（工作区约定 §10.0）：按需的必须有入口与退路，
> 常驻的必须写理由。这条标记行供人工审阅与将来做门禁。

## 生效方式

- **Host 半**（协议 / 派发门禁 / 工具注册，本插件主体）：**完全退出 DSH 再重开**——
  preset 与协议文本在启动时注册，热挂载不会让新协议生效。
- **浏览器半**（设置页 / 面板等 `client.js` 内容）：桌面版按 **F12** 打开 DevTools → Console 执行
  `location.reload()`（或焦点在 DevTools 里按 Ctrl+R）即可重载渲染进程，不中断会话与子代理。
- **`dsh web`**：刷新页面即可；但装 / 卸插件的 client 清单是服务器启动时的快照，需要重启 server。

⚠️ 重启会 `dispose` 正在跑的小组长与子智能体（该轮 aborted/disposed，**不产生完成通知**）——
重启前先等它们收尾，或接受这一轮被中断。

## 它做什么

在输入框上方的模式菜单里选中「指挥者模式」后，当前会话的 agent 变成**指挥者**：

| 它做 | 它不做 |
|---|---|
| 只读侦察（`read` / `glob` / `grep` / `web_search`） | 写文件、改文件（`write` / `edit`） |
| 规划与拆分、维护时间线（`timeline_tree` / `timeline_tasks`） | 跑命令（`pwsh` / `bash`） |
| 建任务板、派发给小组长（`subagent` / `subagent_fork`） | 杀作业（`job_kill`） |
| 结算任务登记册；时间线 / 任务板 / 登记册三本账各管一件事 | 装插件（`plugin_manager`） |
| 读状态（`list_agents` / 任务板）、核对验收判据 | 替用户拍板 |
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
`git_status` / 跑测试都被执行边界拦着），所以 `done` 前必须由**专职核对小组长**（建议名字
`verifier`，整会话复用、批量核对）给出逐单结论 `VERDICT t-N: pass|fail — 证据：<命令/文件/行号>`，
并把它记成 `evidence` 里 `kind: "review"`、`ref` 非空、`summary` 含该 VERDICT 的一条；
**没有核对 VERDICT 的工单结算会被门禁拒绝**。核对者只核对、不改产物；`fail` 的任务退回原执行者重做。

**问用户前先排查**：只有指挥官能问用户——执行者调用 `ask_user_question` 会被运行时
直接拒绝（`DELEGATED_CALLER`），必须把歧义与证据报给指挥官。指挥官问之前，本回合至少要有
**2 次工具结果**（门禁硬性检查），并写清「已确认 / 已尝试 / 为什么必须由用户决定」；
选库、命名、目录结构、先做哪一半这类**设计选择不许问**，只有用户偏好/取舍、授权与风险、
只有用户知道的外部事实、需求歧义才问。

## 一个模式

模式菜单里只有一个条目：**指挥者模式**（`commander`，`order: 7`）。它是一份完整组合
（能力行 + 协议 + 门禁 + 任务登记册），小组长这一层的下级是标准 DSH 子智能体
（可 `send_message` 续做、可读任务板），递归深度上限 2。

**不再有「指挥者 · CC 模式」**：旧版本曾提供一个把小组长下级换成 Claude Code 会话的变体，
现已移除。需要 Claude Code 的场景请在**标准模式**里直接用官方的 Claude Code 子智能体 bundle。

## 时间线是硬依赖

本模式把 **`@deepseek-ai/dsh-timeline`** 当作硬依赖：计划与进度落在时间线
（`timeline_tree` / `timeline_tasks` / `timeline_pull` / `timeline_read` / `timeline_reply`），
不靠聊天记。**本模式不提供 `todo_write`**（`@deepseek-ai/dsh-tool-todo` 能力行已从 preset 移除）：
计划账本只有时间线一份，两套并存的后果是模型按多数走、两套都漂移。

- **随附包里就有它**（bundle 名 `@deepseek-ai/dsh-timeline`）。插件会在启动、
  指挥官会话创建、切到本模式、以及每回合（节流 30 秒）检查这一行是否启用；
- **行被禁用** → 自动重新启用并记一条 info；
- **bundle 没装** → 记 `error`（硬依赖缺失），请在「设置 → 插件」里启用
  `@deepseek-ai/dsh-timeline`；没有它时 `timeline_*` 工具不存在，模式仍能工作但失去计划主账本。

### 计划事实源是怎么读的

`lib/timeline-source.js` 用 `ctx.timeline.stateOf(session)` 读时间线的**只读投影**（不调
`edit()`，那是客户端入口），归一化成一份**计划快照**：树标题、任务 id/标题/状态/优先级、
未完成/进行中/阻塞计数、当前树、未处理留言数。这份快照有三个用途：

1. **每轮运行时上下文**（`supervisor.buildContext`）在登记册**之前**渲染它——"接下来推进什么"
   永远在眼前；没有树时给一句确定性的下一步（先 `timeline_tree` 建树）；
2. **监督器事实源**（`collectSources().plan`），与任务板 / goal / 成员并列，供规则与诊断使用；
3. **派活前提醒**：要新建工作（`subagent` / `subagent_fork` / `commander_workflow`）而本会话
   还没有计划树时，注入**一次**可读提醒（同一会话只一次，**不拒绝**调用）。

读取按会话 id 节流（默认 15 秒），时间线工具写入后立即失效，所以"刚更新就看到"。
时间线不可用（服务缺失 / 非活会话 / 读取失败）时**退回**旧的 todo 快照形状并记一次日志，
绝不影响插件激活；`supervisor.todoProjection: false` 可关掉这条退回路径。

三本账的分工是固定的：

| 账本 | 管什么 | 谁看得见 |
|---|---|---|
| 时间线（`timeline_*`） | 计划与进度：目标 → 可交付 → 可验收子任务 | 你与用户（界面上一棵树） |
| 团队任务板（`team_task_*`） | 分发与协作：谁负责哪块、依赖、状态 | 全团队（跨 agent） |
| 任务登记册（`commander_ticket_*`） | 验收与结算：判据、证据、完成门禁 | 本插件（跨回合 / 压缩 / 重启） |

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
  提前串行化。`maxTeammates` 是**本插件自己的硬门禁**（**本会话累计创建额度**，只增不减；0 = 不限），
  与宿主的活跃并发上限是两回事，别混。
- 这两个数字写在协议正文里（模型读不到运行时配置）：文本与运行时不一致时以本节口径为准。

### 完成语义：子未完成 ≠ 父完成

小组长的"完成"只由它的下级收尾来证明：子智能体还有 `running`、失败、或产物没回填，
它的交付就还缺件，只能报 `progress` / `blocked`。`STATUS: progress` ≠ `ready`。

这条有确定性门禁兜底（`evaluateTicketSettle`）：工单 `done` 时若小组长子树里还有 `running`
的行，`commander_ticket_update` 会被直接拒绝并给出纠正阶梯；门禁只认正面证据，
读不到就放行。

### 重启后续做

宿主重启/崩溃时正在跑的小组长与子智能体被 `dispose`——**会话还在磁盘、Agent 没了**。
指挥官下次被唤醒时如果看到"空团队"，很自然会再建一批：同一份活做两遍。

所以每轮运行时上下文里，若本会话有**离线但仍在册的可续做下级**
（`subagents.listDescendants()` 里 `kind=child`、`depth=1`，用 `agents.get()` 判在线），
插件就列出名单 + 会话 id，并给出处置顺序：

1. `session_resume_subagents`（先 `dryRun: true` 看清单）→ **只 resume 没做完的**；
2. 没有可复用的才新建；
3. 新建时写清「上一棒是谁、做到哪、产物在哪」。

**离线 ≠ 被中断**：正常做完的子代理也会离线，所以插件**只报事实**（"你有 N 个离线下级"），
不替模型断定谁被中断——已完成并结算的不需要 resume。没有离线下级时**一个字都不输出**；
部署里没有 `session_resume_subagents` 时提示换成"不要另开一批做同一件事，先问用户"，
并且不点名一个不存在的工具。

### 谷峰暂停后续做

`dsh-session-enhance` 的「谷峰」会在高峰时段把正在跑的小组长/子智能体 `cancel` 掉
（`turn/end` 的 reason 是 `aborted + hook + offpeak-pause`）。它们**不是失败**：会话与上下文都在，
进入空闲时段或用户关掉谷峰后会自动续跑。

但指挥官看不到"它只是被暂停"，很容易当成失败重派。所以每轮运行时上下文里，若发现有
**被谷峰暂停的直接下级**（`kind=child`、`depth=1`、当前不在跑、且最后一个 `turn/end`
是 `offpeak-pause`；判定结果按会话缓存 60 秒），插件渲染一段：

- 列出被暂停的下级（名字 + 会话 id，最多 8 个）；
- 明确三条处置口径：**不要重新派一批替代**、**不要当失败追责/报错**、**需要立刻推进才
  `session_resume_subagents`，否则等它们自己恢复**。

没有这类下级时一个字都不输出；部署里没有 `session_resume_subagents` 时提示改为「等它们自己恢复」。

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
3. **真串行**：切不开就暂停一方的写入步骤（或 `blocked_by` 等前单结算），由 owner 最后统一落盘。

禁止"按目录/按章节切分"就宣布不冲突；也禁止两个 agent 同时打开同一文件写。

### git 写操作唯一窗口

- 同一仓库同一时刻只允许一个 agent 执行**任何** git 写操作：`add` / `restore --staged` /
  `commit` / `reset` / `checkout` / `stash` / `merge` / `rebase` 都算，不只是 commit。
- 派单时写清**提交窗口**顺序（或要求执行者先申请窗口）；**子智能体默认没有提交权**，
  提交由小组长或提交专员做。
- 并行暂存需要时用隔离索引 `GIT_INDEX_FILE`；commit 仍串行（ref lock 无法隔离）。

### 提交边界自检

- 逐路径 `git add -- <路径>`；**禁止 `git add -A` / `git add .`**。
- 提交前用 `git diff --cached --name-status` 核对暂存集只含本工单文件；发现混入他人，
  只 `git restore --staged <自己的路径>`。
- **禁止** `reset --hard` / `checkout -- .` / 删 `.git/index.lock` 把问题甩给锁。
- 提交后报告 commit 短哈希 + 文件清单 + 剩余工作区，并明说"工作区只剩他人文件"。

### 冲突与失败阶梯

- `index.lock` 被占 → 退避重试、报告、申请提交窗口；不删锁、不并行硬上。
- 同一单**连续两次提交失败** → 改派**只做提交的专员**（不改代码，只暂存 + 提交 + 自查）。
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
2. 每个共享文件指定唯一 owner（写进计划与工单 `scope`）；
3. 非 owner 的任务书写"只交片段 + 不可写清单"；
4. 每个仓库指定 git 提交窗口顺序（或要求执行者先申请窗口）；
5. 验收时核对每个提交的文件清单与工作区残留。

### 确定性预警

- `commander_ticket_create` / `commander_ticket_update` 的返回会带**同文件冲突预警**：
  用 `findScopeConflicts` 把本工单与同会话未结算工单比对（文件级判据）。有重叠时给出
  `scope_conflicts: [{ ticket, paths, in_flight }]` 与可执行的 `scope_conflict_warning`；
  无重叠或冲突对象已结束时不输出。读不到账本时静默降级，不影响建单/更新。
- 看板 `scope-conflict` 告警只在**双方都在跑**时出现，文案直接给处置（唯一 owner /
  文件名前缀切分 / 真串行 + git 提交窗口）；同一冲突对**只报一次**，冲突对消失后重置。

## 确定性门禁

门禁都在 `tools/pre-execute` 上，挂在 preset scope 里，**只影响本模式**。
下面的"能否配置"列就是全部可调范围——写"无开关"的门禁没有任何配置项能放开。

| # | 门禁 | 拦什么 | 能否配置 |
|---|---|---|---|
| 1 | 执行边界（`evaluatePreExecute`） | 指挥者调用"会改变状态"的工具（见下表） | `blockedTools` |
| 2 | 禁止等待（`evaluateWaitForbidden`） | `wait_agent`——**整条链**无条件拒绝，传什么 `timeout_ms` 都一样 | 无开关 |
| 3 | 禁止轮询（`evaluatePollingGuard`） | 同一回合内反复读状态：`list_agents` / `team_task_list` / `team_task_get` / `commander_tickets` 累计超过 4 次即拒绝 | 无开关 |
| 4 | 派发通道硬门禁（`evaluateCommanderChannels`） | 指挥者调用 `workflow`、专家模板里的 `subagent_<id>`（一次性专家）、`commander_worker_*` 前缀 | 无开关（`delegationHierarchy: false` 也拦） |
| 5 | 任务板写入（`evaluateBoardWrite`） | 指挥者调 `team_task_update` 的 `claim` / `release` / `complete` / `reopen` / `set_dependencies`（`reassign` / `edit` / `delete` 仍由指挥官做） | `delegationHierarchy` |
| 6 | 工单推进状态（`evaluateTicketWrite`） | 指挥者用 `commander_ticket_update` 报 `progress` / `waiting` / `ready` / `blocked` / `failed`（`done` / `cancelled` 仍是指挥官的验收动作）；执行者的正常进度走 `commander_ticket_report`（同一投影路径，只对 delegated 可见） | `delegationHierarchy` |
| 7 | 结算门禁（`evaluateTicketSettle`） | 工单 `done` 时小组长子树里还有 `running` | 无开关 |
| 8 | 派发门禁（`evaluateDispatchGate`） | 没有计划授权 / 不带工单 / 工单不属于本会话或建立在旧授权下 / Team 通道缺任务板投影 | `requireMandate` / `requireTicket` / `requireTeamTask` / `requireTeamTaskMarker` |
| 9 | 重复建小组长（`evaluateDuplicateLead`） | `subagent` 的定位与已知小组长定位最长公共子串 ≥ 4 字（同功能的活应 `send_message` 复用，inactive 也能冷恢复） | 无单独开关 |
| 10 | 一次只问一个问题（`evaluateOneQuestionAtATime`） | 指挥者调 `ask_user_question` 时 `questions` 数组 ≥ 2 个 | `oneQuestionAtATime`（默认开） |

`delegationHierarchy: false` 只关闭第 5、6 两条（回到"只靠协议"），**放不开**第 4 条。
第 1 条另有一条逃生门：如果真的一件可用派发工具都没有（连 `subagent` / `subagent_fork` /
`send_message` 都被禁），执行边界会放行你自己动手，避免"既不能动手也不能派活"的死锁。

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
| 远程执行 | `ssh_exec` `ssh_job` `ssh_upload` `ssh_download` `ssh_fetch` |
| 桌面注入 | `cua_run_code`（运行时自带 Computer Use：截图 / 鼠标 / 键盘 / 窗口 / 无障碍；本机桌面不再由插件提供） |
| 浏览器改动 | `browser_connect` `browser_disconnect` `browser_navigate` `browser_click` `browser_type` `browser_fill` `browser_press_key` `browser_hover` `browser_drag` `browser_upload_file` `browser_handle_dialog` `browser_evaluate` `browser_close_page` |
| 模拟器控制 | `android_avd_create` `android_emulator_start` `android_emulator_stop` `android_apk_install` `android_app_launch` `android_app_stop` `android_ui_tap` `android_ui_swipe` `android_ui_input` `android_ui_key` |
| 持久终端 | `terminal_open` `terminal_send` `terminal_signal` `terminal_close` |
| 仓库状态 | `git_worktree`（管理）；进入/退出用官方 `enter_worktree` / `exit_worktree` |
| 沙箱执行（devkit） | `devkit_sandbox_create` `devkit_sandbox_install` `devkit_sandbox_run` `devkit_sandbox_destroy` `devkit_ui_open` `devkit_ui_act` `devkit_ui_close` |

**只读侦察不受限**（不在清单里）：`read` / `glob` / `grep` / `read_image` / `web_*` /
`skill` / `session_*`、`ssh_host`、
`browser_status` / `browser_snapshot` /
`browser_screenshot` / `browser_console` / `browser_network` / `browser_list_pages` /
`browser_ping` / `browser_wait_for`、`android_status` / `android_screenshot` /
`android_ui_dump` / `android_ui_wait` / `android_logcat`、`terminal_read` / `terminal_list`、
`job_output` / `job_list`、`devkit_status` / `devkit_sandbox_list` / `devkit_sandbox_compose`、
以及全部调度与任务板工具。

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
  清单**：读写/命令/job/Office/git/annex/情境工具包（ssh/浏览器/桌面/安卓/视频，skill 门控）/
  动态 `subagent_<id>` / devkit / 任务板都保留；只摘掉纯指挥向的 `session_*`、`schedule_*`、
  goal、ralph、`preset_audit`、`orphan_recovery_*`、`wait_agent`、
  `commander_ticket_create` / `commander_ticket_update` / `commander_tickets`（**保留
  `commander_ticket_report`** 作为执行者的窄回报通道）、`ask_user_question` 等。**执行者不叠加
  `blockedTools`**（那是"指挥官不许执行"的边界）。
- L2 专家 preset 里由轻量行 `dsh-commander-mode/executor` 承载同一套限制（专家 preset 不挂
  模式行，原先覆盖不到）。

提示词同样按层处理（`attention.leanPrompt`，默认开）：

- devkit 的 `devkit:workspace-conventions`（完整工作区约定，约 9.5 万字符）在三层都替换成
  一段**指针 + 关键门禁**的精简备忘；
- `dsh-office` 注册的 `office:*` section 与 context **只从根会话丢弃**（小组长 / 子智能体要干
  Office 活，保留规范）；
- 被该层隐藏工具的 `tool:<name>` guidance 段落一并摘掉。

想再收窄 / 放宽：`attention.keepTools`（追加保留）、`attention.hideTools`（强制隐藏），两层同时
生效；`leanDelegated: false` 可只恢复小组长 / 子智能体的完整工具集与完整约定。

上下文压缩：分层策略（`lib/compaction-policy.js`）只提供**摘要要点**，阈值由
`dsh-session-enhance` 的全局配置决定（本包不再用常量覆盖用户配置）；工具结果修剪阈值
`12288 / 8192 / 2048`，保证 12K 的子代理验收报告不被腰斩。

运行时没有 `agent.ctx.tools.restrict`（旧版本）时，工具表精简自动退回执行期拒绝，
提示词过滤跳过，不影响模式可用性。工具表限制在 `session/event` 的 `turn/start` 应用
（必须在 `tools.resolve()` 之前；`agent/created` 在本运行时收不到、`agent/pre-step` 太晚）。

### 禁止等待、禁止轮询

`wait_agent` 在**整条链**上被硬禁用：指挥官、小组长、子智能体一视同仁（身份读不到也拒绝）——
**不要等下级，也不要等上级**。没有 `maxWaitMs` 之类的开关，传什么 `timeout_ms` 都没用，
不存在"短等"与"超时"这两个动作。

同一回合反复读状态也会被拒（`list_agents` / `team_task_list` / `team_task_get` /
`commander_tickets` 超过 4 次）：那是"等"的另一种写法，只是额外烧轮次。拒因给两条路——
**推进**（`send_message` 追问/追加指令、`interrupt_agent` 纠偏、去干下一件可并行的活）或
**收尾**（一句话阶段汇报后结束回合）。

不等之后靠什么：

1. **完成通知会自己回来**：下级结算时用「【派工完成】」通知**主动唤醒**它的调用者；
   有在飞下级时**不得结束回合**，没有才可收尾等外部输入。
2. **要看状态**：`list_agents` / `team_task_list` / `team_task_get`（读一次，不挂起）。
3. **要推进**：`send_message` 追问或追加指令；疑似停滞用 `interrupt_agent` 纠偏或换人。
4. **没有可推进的事**：给用户（或上级）一句话阶段汇报并结束回合，等通知唤醒。

**派活时要把这条写进 prompt**：小组长也不许等它的下级——不写这句，它那一层就等于没生效。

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

## 任务登记册与监督器

任务状态不靠模型记忆：每条任务是一份**落盘**的记录，跨回合、压缩、重启都在。

### 任务登记册

每条任务记录包含：`id` / `title` / `objective` / `acceptance[]` / `state` / `owner` /
`assignment`（派发时间、次数、通道、工具、执行者、最近回报）/ `deps` / `writeScopes` /
`priority` / `evidence[]` / `nextAction` / `blocker` / `history[]` / `sources` / `legacy`。

**七态**：`queued`（已建未派）、`working`（已派在跑）、`waiting_person`（等人验收 / 等人回答）、
`blocked`（受阻）、`failed`（失败，可重派）、`done`、`cancelled`。

六态回报映射：`progress → working`、`waiting → waiting_person`、`ready → waiting_person`、
`blocked → blocked`、`failed → failed`、`dropped → cancelled`。

**验收判据**逐项记录 `pending | pass | fail`；**证据**六种（`commit` / `test` / `file` /
`review` / `legacy-ticket` / `note`），其中 `note` 不可回查，其余要求 `ref` 非空。

**完成门禁**：`done` 必须同时满足——① 验收判据全部 `pass`；② 至少一条可回查证据
（`requireEvidence: false` 可关掉这一项）；③ 子树没有 `running` 下级；④ 依赖任务都已完成。
任一条不满足都会被拒绝，并逐项列出缺什么、怎么补。

**完成三段式：改完 ≠ 完成**。一条任务要算完成，必须同时拿出 ①改动、②验证
（命令 + 原始输出/退出码）、③交付物（产物路径 / 版本 / 出包）。只报"改完"按未完成处理：
报 `ready` 但验收未过或无证据时，监督器会在 owner 空闲时**主动唤醒**它补最后一段
（`task-ready-unverified`），而不是等人工催；停滞判据也以「最近一次回报」为准，
不再被零碎工具调用掩盖。

**有界**：活跃任务上限 100、总任务保留上限由 `maxTasks` 控制；已完成任务保留 14 天后可裁剪；
历史/证据/验收/依赖各有条数上限。

### 监督器（12 条确定性规则）

| 规则 | 触发 | 动作 |
|---|---|---|
| `task-stale` | `working` 超过 `taskStaleMs` 没有活动 | 定向催办 owner；连续停滞升级为受阻并上报 |
| `task-claimed-idle` | owner 存在但成员树里全 `inactive` | 冷唤醒 owner 或换人重派 |
| `task-ready-unverified` | 回报 `ready` 但验收未全 pass / 缺证据 | 要求补证或派独立验证者 |
| `task-done-without-evidence` | 目标 `done` 但判据/证据/子树/依赖不满足 | 由完成门禁确定性拒绝 |
| `task-drift` | 登记册与共享任务板不一致 | 以板为权威回写并记 drift |
| `task-dep-blocked` | 依赖未完成却被派发 / 认领 | 由派发门禁拒绝并点名依赖 |
| `waiting-person-digest` | 有等人决定的任务 | 合并成一条 attention 摘要（按 `attentionDigestMs` 去重） |
| `idle-open-work` | 空闲 + 无在飞下级 + 有可推进任务 | NextActionBrief 续跑（沿用 90 秒宽限 / 20 分钟冷却语义） |
| `goal-progress-stalled` | goal 连续多轮没有进展 | 建议 `update_goal blocked`（只建议，不改 goal） |
| `goal-completable` | goal active 且任务全部完成且证据齐 | 建议 `update_goal complete` |
| `orphan-attention` | 受阻任务跨 ≥2 轮没有变化 | 升级成一条用户摘要（一次） |
| `evidence-suspect` | 证据回查失败（commit / 文件不存在） | 降级重验并要求补证据 |

同一判定有稳定去重键与冷却窗口，每轮最多 3 条 `wake`/`notify`（其余降级为上下文提示），
同一状态不重复发。**legacy 任务（迁移来的旧单）不自动唤醒、不自动催办**，只出现在恢复简报与
attention 摘要里，等用户确认。

### 续跑与恢复

- **NextActionBrief**：空闲但有可推进任务时注入一次「任务 × 下一步 × 该催谁 / 派谁 / 验收谁」，
  由插件唤醒，不是让 agent 轮询。
- **Resume Brief**：启动、恢复、fork、压缩之后注入一次未完成任务简报（做到哪 / 证据 / 下一步 /
  阻塞），不重复已完成项。
- **压缩后**：登记册上下文仍然完整（它每轮从账本重算，不依赖对话历史）。

### 通知补投与冷唤醒

运行时的结算通知在父级回合不在跑时会**静默丢弃**（既不生成、不排队、也不唤醒）。插件的补救分三层：

1. **入队 + 补投**（`lib/pending-notices.js`）：送不到的通知入账本队列（同一子会话只留一条、
   TTL 6 小时、上限 20 条），父级下次渲染上下文时补投并清空，不重复轰炸；会话开场 /
   被冷唤醒时也会主动投一次。
2. **冷唤醒**（`lib/wake-chain.js`）：父级不活时不再放弃——L1 活父级就 `steer`；
   L2 拿不到活父级就 `sessionController.prompt()` 冷唤醒父会话；L3 因 subagent ownership
   失败时沿父子链上溯到 root 指挥者投一条极短升级通知。同一 childId 只唤醒一次，
   全程 fail-open（失败只记日志，通知仍在队列里等下次醒来）。
3. **结束回合条件化**：有在飞下级时不得结束回合；`agent/turn-stopping` 对被委派的 agent
   额外看一次成员快照，仍有 `running` 下级就注入 advisory（不硬拦、同 turn 一次）。

### 退化输出看门狗（`degenerationGuard`）

模型陷入重复循环（例如 `Emit. Now. OK.` 无限重复）时，**在生成中途掐断**当前回合，并把
"改用工具、长文档分段写、不要复述计划"的说明排给下一回合：
`agent.cancel({ kind: 'hook', reason: 'degeneration' }, { keepInbox: true })`。

判据：末尾**连续重复** ≥ 20 次（≥ 8 字符单元）+ 周期搜索（末尾连续 3 个周期全等），
只取语义明确的正文增量（不拿 frame 元数据当正文），**宁可漏报不可误报**。
另加**熔断**：60 秒内最多掐 3 次，超过只 warn 不再 cancel，交给 `max-tokens` 自然收场。

## 并发门禁：同区域串行、换人先接管

派出去的人越多，越容易出现「两个人改同一批文件、互相覆盖」。因此把这三种情况做成确定性拒绝：

| 判据 | 行为 |
|---|---|
| **同区域并行** | 新任务的写作用域与一张 `working` 任务有足够深的公共目录前缀（默认 ≥2 段）→ 拒绝；给出三条出路：先收口旧任务 / 用 `supersedes` 显式接管 / 把 scope 收窄到独立子目录 |
| **换人** | `commander_ticket_create` 传 `supersedes: "t-旧"`：新任务创建后旧任务标 `cancelled`（`reason=superseded`）；仍要先 `send_message` 让旧 owner 停手 |
| **活跃上限** | 本会话 `working` 任务数达 `maxActiveTasks`（默认 **6**，与配置 schema 默认一致）→ 拒绝派发，先收敛再派；`0` = 不限 |

配置：`maxActiveTasks`（默认 **6**、`0` = 不限）、`sameAreaParallel`（默认 false；`true` 时允许同区域并行）。
判据只读登记册，不读文件系统；读不到状态时放行（沿用「宁可漏拦，不可拦死」）。

### 三个限额的口径（别混）

| 限额 | 计的是什么 | 口径 |
|---|---|---|
| `maxActiveTasks`（默认 6） | 本会话**处于 `working`**（未结算）的任务数 | **活跃数**（同时在跑）；结算/取消后空出名额 |
| `maxTeammates`（默认 8） | 一位指挥者**累计创建**过的小组长数 | **额度**（只增不减）：下级结束也不归还；按官方持久记录统计，**跨重启保留** |
| `maxFanoutPerLead`（默认 4） | 一位小组长**累计创建**过的子智能体数 | **额度**（只增不减）：下级结束也不归还；按官方持久记录统计，**跨重启保留** |

`maxTeammates` / `maxFanoutPerLead` 是**本会话的累计额度**，不是并发数：用完 n 个后不能再新建，
只能**复用已有成员**（`send_message`，含对已结束会话的冷恢复）或调大上限。
`maxActiveTasks` 则是活跃数口径（结算/取消后空出名额）。

**累计额度的计数来源**（两路取较大值）：① 本进程的**全局事件计数**——`agent/created` / `agent/disposed`
带 `{ global: true }` 监听（preset 子行的普通监听收不到别的 agent 的事件，所以计数必须全局）；
② 首次判定时读一次运行时**官方子智能体记录**作为基线——只读根会话的 `subagentCatalog` 投影
（与运行时 `listChildren()` 同源），不递归读整棵树；含已完成/已回收的子会话，所以**重启 DSH 不会清零**。

基线读不到时**不会静默放行**：门禁拒绝本次新建，并提示「稍后重试 / 复用现有成员 / 调大上限」；
失败后有约 30 秒冷却，避免每次派发都付一次超时。只有删除会话/记录才会让累计额度减少。

**超限存量（插件热挂载前已有下级 / 运行中把上限调小）怎么处理**：新建会被拒；但存量成员不是全废——
按「最近活跃」排序，前 n 个仍可 `send_message` 派活/续做，第 n+1 个起为**只读**（只能 `list_agents` / 读会话，不能派活）。
只读成员结束后也**不**归还额度（累计口径）；要恢复只能调大上限。

### 派发前的任务书检查（`evaluateTaskQuality`）

派发门禁同时核任务书本身；**大任务的分工计划与远程任务的远端判据**写漏会被打回（拒绝理由里带补法），其余按提示补：

- **分工计划**：多写作用域 / 多验收判据的任务，`objective` 必须写明「自己干 / 不扇出」或「扇出 N 个，各自负责」；
  数量可带「个 / 位 / 人 / 名」（「拆成 5 小步」这类步骤数不算扇出；「拆成 N 个阶段、每阶段一个小组长」按 N 个小组长算），
  超过 `maxFanoutPerLead` 会被拒。
- **最小可交付产物**（只提示不拒绝）：任务书出现「全量 / 跑批 / 重跑」这类重交付词、却没写最小产物时，
  在派发结果上附一句建议。
- **远程判据**：只有**要登录另一台机器执行 / 读取**的活才算远程任务（`ssh_*` / 远程主机 / GPU 机器 / 云主机），
  其验收判据必须含远端命令、退出码或产物路径。**Git 远程仓库、`remote.origin`、远端分支、映射盘不算远程任务**；
  本机代码 / 配置任务（如开发 `dsh-ssh` 插件）在 `objective` 写「本机任务：不登录任何主机」即可，判据据此不判远程。
  判据是语义而不是关键词，避免把本机 git 操作误判成远程。
- **依赖 / 同区域 / 活跃上限**：见上一节；有 `deps` 的工单在依赖 `done` 前不得派发。
- 门禁拒绝时只补**事实**，不要改写事实表述去规避判据；确认判据误判就在回复里说明。

## 任务监督者（防止任务跑偏）

参考 OpenClaw 的 **Advisor**：一个独立评审层，按**时间**（默认 20 分钟）或**工具调用次数**（默认关）
审查指挥者是否跑偏，命中就注入**一句**纠正，在正轨上不干预。**advisory only**：不改任务状态、不建单、不取消任何东西。

| 判据（确定性，零模型成本） | 触发条件 |
|---|---|
| **重复失败步骤** | 同一「工具 + 关键参数」连续失败 ≥ 3 次 |
| **等待已完成的工作** | 任务 owner 及其子树全部 inactive，任务仍是 working |
| **偏离声明范围** | 写入路径落在任务 `writeScopes` 之外 |
| **虚报工具结果** | 报 `ready` 但没有任何可回查证据 |

有界（与 Advisor 同款约束）：注入后 `immuneTurns`（默认 3）轮冷却、每小时最多 `maxAdvicePerHour`（默认 4）条、
失败一律静默、只审查指挥者本身（子智能体直接跳过，不递归）。
**默认关闭**（每次审查多一次判断成本），配置：
`taskAdvisor: { enabled, everyMinutes, everyToolCalls, immuneTurns, maxAdvicePerHour, repeatFailureThreshold }`。

## 任务工具与计划授权

把"派活"从一段文本变成**有状态、可审计、可恢复**的任务。四个工具（3 个指挥者 + 1 个执行者窄回报）：

| 工具 | 用途 | 关键参数 |
|---|---|---|
| `commander_ticket_create` | 建任务 | `title`（必填）、`objective`、`acceptance`（**必填**，字符串数组 ≥1）、`scope`（**必填**，写作用域数组 ≥1）、`deps`、`priority` |
| `commander_ticket_update` | 改状态 / 结算 / 改描述 | `ticket`（必填）、`status`（六态 + `done` / `cancelled`）、`summary`、`question`、`reason`、`evidence[]`、`next_action`、`acceptance_results[]`、`confirmed_by_user`、描述字段 |
| `commander_ticket_report` | 执行者窄回报（只对小组长 / 子智能体可见） | `ticket`（必填）、`status`（**非终态五种**：progress / waiting / ready / blocked / failed，不含 `done` / `cancelled` / `dropped`）、`summary`、`question`、`next_action`；不能改描述 / 证据 / owner / 结算 |
| `commander_tickets` | 只读查看登记册 | 返回当前会话的任务视图（状态 / owner / 下一步 / 证据 / attention / legacy 标记）、授权与迁移信息；`include_ended` 可含已结束 |

刚建任务的返回里 `note` 会明确写「下一步必须派活」，因为**建单不等于派活**；
同目标的未结束任务会以 `duplicate_of` 提示（优先改派/推进已有任务，而不是并行开新的一份）。

**执行者回报通道**：`commander_ticket_report` 只接受**非终态五种**（`done` / `cancelled` /
`dropped` 会改变任务终态，只能由指挥官结算），也不接受证据 / 描述字段（schema 层就没有这些
参数）。它把回报写进**指挥者会话**的登记册（插件从子会话沿 `parentSession` 上溯到根），并
同步任务板投影；`lastReportAt` 随之更新，监督器不再误报"尚未回报"。没有该工具的部署（如 CC
变体）退化为回消息写 `STATUS:` 三行——`send_message` 本身也会被插件自动记一次 progress。

**闭环**：

1. **计划确认有固定格式**：必须用 `ask_user_question`，问题 id 精确写成 `commander-plan`，
   选项第一项 label 精确写成「确认，开始执行」，第二项「需要调整」。只有选中第一项
   （或自定义答案以"确认"开头）才算拿到**计划授权（Mandate）**。
2. **建单即派**：计划确认后，每一项要交付的活用 `commander_ticket_create` 建任务，
   **建单后必须在同一回合内完成派活**（`team_task_update action:"reassign"` + `send_message`，
   prompt 首行写 `[ticket:t-N]`）；做不到就在回复里说明为什么先不派。
3. **回报必须结构化**：执行者（小组长）最终答复最后一行写
   `STATUS: progress|waiting|ready|blocked|failed|dropped`，并用 `commander_ticket_report`
   回报推进状态（该工具只收**非终态五种**；`dropped` 只写在 STATUS 行、由指挥官决定是否取消；
   没有该工具就回 `STATUS:` 文本；`send_message` 也会被自动记一次 progress）；
   指挥官只核对、验收后才 `done` / `cancelled`。
4. **Team 通道**可另带 `[task:task-N]` marker（`requireTeamTaskMarker` 默认关，
   投影已由插件自动建立，强制模型复述 task id 只会增加一轮重试）。

### 任务板投影

装了「智能体团队」时，每条任务会被**单向投影**成共享任务板上的一张任务：账本仍是权威，
任务板是它的可见层。投影任务描述的前三行是机器 marker：

```text
[commander:ticket=t-17]
[commander:channel=team]
[commander:status=working]
```

- **自动绑定 owner**：`subagent` 成功后插件把投影任务 `reassign` 给该队友。
- **写作用域清洗**：任务的 `writeScopes` 经清洗后才进板上 `writeScopes`——只接受工作区相对
  路径，绝对路径 / 空段 / `.` / `..` 段丢弃（运行时会拒绝这些值并抛 `TEAM_INVALID_WRITE_SCOPE`）。
- **对照**：登记册与板不一致时以板为权威回写并记 drift；任务的进度由执行者用
  `commander_ticket_report` 写、指挥者只写终态与描述，直接改投影任务会被下次同步覆盖。
- **降级**：没有 `agentTeams` 服务 / 当前 agent 不是 Team 成员 / 方法缺失 → 全部 no-op，
  登记册、门禁、派发照常工作。

## 迁移与升级

账本从 schemaVersion 1（工单）升级到 2（任务登记册）。**升级是破坏性的**，但数据自动迁移：

- **启动时自动迁移**：插件宿主行在创建账本服务之前检测旧 schema → 先备份
  `<账本文件>.bak-<时间戳>` → 迁移 → 原子写回 → 回读校验；幂等（已是 v2 直接跳过）。
- **失败绝不改原文件**：迁移失败 / 用户关掉 `autoMigrate` 时，本次运行进入**写保护**
  （内存里照常工作、但不落盘），并在运行时上下文顶部提示手动修复命令。
- **旧任务保留原状态**：已完成的旧工单迁为 `done` + `legacy-ticket` 证据；未完成的保留状态并标
  `legacy`，**不自动唤醒**，恢复会话时提示「旧任务已自动迁移：N 张单 / M 项计划」。
- **独立 CLI**（默认 dry-run）：

  ```powershell
  node <本插件目录>\bin\commander-migrate.mjs                 # 只看报告，不写盘
  node <本插件目录>\bin\commander-migrate.mjs --apply         # 备份后写回
  node <本插件目录>\bin\commander-migrate.mjs --out <path>    # 写副本，原文件不动
  ```

账本位置：默认 `<DSH_HOME>/commander/<profile>.json`；配置 `stateDir` 可改（相对路径以
`DSH_HOME` 为基准；`.json` 结尾视为文件，否则视为目录）。账本只存任务 / 授权 / 派发 / 回报 /
通知这类状态事实，**不存**会话正文或子代理输出；写盘失败降级为"内存继续 + warning"。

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
执行会话按任务书干活并调用 `commander_node_report` 交票，引擎收到 `turn/end` 后按票结算。

三条需要知道的判据：

- **回合结束不算完成**：只有 `report.json`（且 `status` / `summary` 合法）才算；没有票的节点
  变 `needs_attention`，要人重试或取消。
- **重试会清掉旧票**：否则重试会被旧票"秒完成"。
- **重启对账**：`running` 但执行会话已不在的节点标 `interrupted`（可重试）；
  "已交票但没写状态"的节点直接按票结算。

### 指挥官看板

左侧栏的「指挥官看板」是这条通道的界面：概览（运行 / 模式 / 并发 / 进度 / 下一步）、
节点表（状态 / 依赖 / 执行会话 / 交票摘要 / 重试 / 跳过）、历史运行、设置（记录目录与可用动作）。

- 入口是**全局**的（不绑会话、任何模式都能打开），因为看板看的是工作区而不是会话；
- 它**只读** `run.json`，动作只发引擎已支持的那几个（`advance / pause / resume / cancel /
  retry / skip`），不直接写记录——所有状态变更都过引擎，否则会绕过幂等与写保护；
- 数据通路是 Host 的 `/commander-board` 路由（3 秒轮询，页面隐藏时不发请求）。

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
- 每个任务结束三件事：git 分类提交（**未提交视为该任务未完成**）、任务板结算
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
3. 于是指挥者模式的 scope 里就有：12 个 `devkit_*` 工具、`devkit:workspace-conventions`
   prompt section、以及 devkit 的三个开发 skill（`dsh-plugin-development` /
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
`dsh-plugin-devkit/preset-component` 行，工具集里有 12 个 `devkit_*`；新会话里调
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
  --ticket t-3 --kind ci-failed `
  --summary "build #42 失败：test/auth 3 个用例" `
  --detail "https://ci.example.com/builds/42" --source github-actions
```

- 路由用 `--ticket`（反查该工单所属的指挥者会话）或 `--session`（直接指定会话，优先）；
- `--id` 可指定事件 id，让"至少一次投递"的外部系统重试时保持幂等（重复写入只算成功、不覆盖）；
- `--list` 列出待投递事件；`--json` 机器可读；
- 退出码：`0` 已写入/列出，`2` 用法错误，`1` 写盘失败。

事件落到 `<账本所在目录>/events/inbox/<id>.json`（空 `stateDir` 时 =
`<DSH_HOME>/commander/events/`）。插件每 `eventPollMs`（默认 15 秒）扫一次：能路由到会话
就投递（`steer`，空闲会话会被唤醒），成功移进 `delivered/`；格式坏了移进 `rejected/`；
目标会话暂时不在就**留在 inbox 等下次重试**——不会静默丢事件，待投递数量在
`commander-status` 的 `events_pending` 里可见。

事件文件就是契约（外部系统也可以直接写文件）：

```json
{
  "version": 1,
  "id": "evt-1793787000000-ab12",
  "kind": "ci-failed",
  "summary": "build #42 失败：test/auth 3 个用例",
  "detail": "https://ci.example.com/builds/42",
  "ticket": "t-3",
  "source": "github-actions",
  "createdAt": 1793787000000
}
```

`kind` / `summary` 必填；`ticket` 与 `session` 至少一个。指挥者收到的是
「【指挥者·外部事件】…」，消息里明确写着**这不是用户消息**，要它先只读核对再决定
（更新工单 / 派活 / 标记受阻），需要用户决定时用 `ask_user_question`。

典型接法：CI 失败分支跑一条 `commander-event`（没有 dsh 凭据也能跑——事件只是文件）；
Windows 任务计划程序定时检查健康端点，失败时写一条 `kind: alert`；用 DSH 的定时任务
（`schedule_create` / `schedule_edit`）在日常 profile 里定时跑一条命令并把结果写成事件。

**边界**：投递需要 dsh 进程在跑（文件是队列，不是守护进程）；只投递给**已存在 / 可恢复**
的会话，不会新建会话或工单；不做鉴权（能写这个目录就等于能指挥，单机场景可接受，
多用户/共享目录部署要自己限制目录权限）；`eventInbox: false` 可整体关闭。

## 运维巡检

账本是文件，所以可以在**指挥者进程之外**巡检：

```powershell
node <本插件目录>\bin\commander-status.mjs --profile desktop
# 或指定账本文件：--ledger <path>；机器可读：--json；停滞阈值：--stall-minutes 10（或 --stall-ms 600000）
```

| 退出码 | 含义 |
|---|---|
| `0` | 没有未结束任务（空闲） |
| `1` | 有未结束任务，但没有待人工项（在跑） |
| `2` | 有待人工项（待验收 / 受阻 / 失败 / 等回答 / 停滞）——需要人 |
| `3` | 账本不可读或需要迁移（损坏 / 读失败 / schemaVersion 1）——需要人检查 |

`--json` 输出含 `ledger` / `schema_version` / `open` / `tasks` / `attention` /
`events_pending`。旧账本（schemaVersion 1）会以退出码 3 提示先跑 `commander-migrate --apply`。
它**只读**：不写账本、不清理、不备份损坏文件，适合被 schedule / 任务计划程序 / CI cron 调用，
按退出码决定"沉默 / 提醒 / 报告"。

定时巡检配方（可选，不自动改状态）——在**你日常用的 profile**（不是指挥者会话）里建一个
定时任务，提示词示例：

```text
检查指挥者账本：运行
node <本插件目录>/bin/commander-status.mjs --profile desktop --json
退出码 0：什么都不说。
退出码 1：只说一句"指挥者在做 N 项"。
退出码 2：把 attention 明细逐条列出来提醒我。
退出码 3：报告账本损坏，让我检查（不要自己改账本）。
不要自动重启 dsh，不要修改或删除账本。
```

**不要把巡检放进被监督的指挥者进程**：进程挂掉时它也不会跑。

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
默认值。只有 `specialists` 是 volatile：设置页保存后 Loader 热更新运行中的引用（不重载行），
配置行通过 `commanderSettings` 服务广播，模式行据此重建 specialist preset 与工具。
其余字段是加载期配置，改它们要改 profile patch 并重载。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `specialists` | 出厂预置六位（**volatile**） | 多模型 specialist 模板，由设置页编辑 |
| `maxSpecialists` | `20` | 模板条数上限（每项 = 一个 preset + 一个工具） |
| `confirmPlan` | `true` | 是否强制"规划/拆分完成后先让用户确认" |
| `escalateOnConflict` | `true` | 是否强制"子代理之间有分歧时交回用户" |
| `maxTeammates` | `8` | 一位指挥者**累计创建**的小组长**额度上限**（0–64，0 = 不限；硬门禁；下级结束不归还，按官方记录统计、跨重启保留） |
| `delegationHierarchy` | `true` | 是否启用"任务板写入 / 工单推进状态"两条层级门禁；`false` 只留协议。**放不开派发通道硬门禁** |
| `supervisor` | `{ enabled: true, intervalMs: 30000, taskStaleMs: 720000, requireEvidence: true, resumeBrief: true, todoProjection: true, attentionDigestMs: 600000 }` | 监督器：12 条规则的开关、巡检间隔、停滞阈值、是否要求证据、恢复简报、todo 退回路径、attention 摘要去重窗口 |
| `autoMigrate` | `true` | 启动时自动把 schemaVersion 1 账本迁移到 2（备份 + 原子写；失败进入写保护） |
| `maxTasks` | `200` | 账本最多保留任务数（超出裁剪最老的已结束任务；未结束任务永远保留） |
| `degenerationGuard` | `true` | 退化输出看门狗：重复循环时在生成中途掐断；`false` 完全关闭 |
| `blockedTools` | 56 项（见「执行边界」） | 指挥者不许自己调用的工具；传 `[]` 可只留协议约束。别把唯一的派发通道一起禁掉（禁掉也不会死锁，执行边界会放行你自己动手） |
| `attention` | `{ leanTools: true, leanPrompt: true, leanDelegated: true, keepTools: [], hideTools: [] }` | 三层注意力面：根会话用指挥者保留清单、小组长/子智能体用执行者保留清单；devkit 约定换精简备忘；Office section 只从根会话摘；被隐藏工具的 guidance 摘除。`leanDelegated: false` 只恢复执行者完整工具集与约定 |
| `registerSkill` | `true` | 是否把长文协议注册成 `commander-mode` skill |
| `ledger` | `true` | 任务登记册（`commander_ticket_create` / `commander_ticket_report` / `commander_ticket_update` / `commander_tickets` + 登记册上下文 + 计划授权门禁）；关掉退化为"只有协议" |
| `stateDir` | `''` | 账本位置；空 = `<DSH_HOME>/commander/<profile>.json`。相对路径以 `DSH_HOME` 为基准 |
| `requireMandate` | `true` | 派发新工作前必须有用户确认的计划授权（`commander-plan`） |
| `requireTicket` | `true` | 每次派发必须带任务（Team 的 `[ticket:t-N]` / 小组长的 `ticket` 参数） |
| `teamTaskProjection` | `true` | 工单自动投影到共享任务板；没有团队服务时 no-op |
| `requireTeamTask` | `true` | Team 通道派发要求工单已有有效投影（缺投影时插件先自愈补建） |
| `requireTeamTaskMarker` | `false` | Team 通道派发要求 prompt 带 `[task:task-N]` 且与投影一致 |
| `asyncDelegation` | `true` | 小组长的一次性 specialist 异步派发：工具立即返回，完成通知唤醒调用者；`false` 回退前台阻塞 |
| `maxAsyncTasks` | `16` | 同一会话同时在飞的一次性 specialist 上限（1–16） |
| `eventInbox` | `true` | 外部事件投递：轮询 `events/inbox/` 并 `steer` 对应指挥者会话 |
| `eventPollMs` | `15000` | 外部事件轮询间隔（ms，≥1000） |

`requireMandate` / `requireTicket` 是本包 patch 写定的严格流程默认值；如果你自定义的行里
不写这两个键，schema 兜底是 `false`（工单退化成可选记账工具）。两者与 `confirmPlan`
是同一个决策的两面：`confirmPlan: false` 时 `requireMandate` 会被自动视为 `false`
（否则授权永远记录不到、所有派发被永久拒绝），并给一条 warning。同理
`teamTaskProjection: false` 时 `requireTeamTask` 会被自动视为 `false`（否则 Team 通道永远
派不出去）。

**兼容字段（no-op）**：`workerSessions` / `workRoot` / `maxWorkers` / `prepareCommand` /
`workerPermission` 五个键仍在 schema 里，只为让旧 profile patch 不报未知键——写什么值都不
会启用任何东西（没有对应工具、没有服务）。

profile 层覆盖时注意：按 id 定向的 patch 会**整块替换** `config`，所以覆盖
`preset-commander` 必须重述 `id` / `name` / `description` / `order`
（`plugins` 由 `lib/preset-plugins.js` 注入，YAML 覆盖它不会生效）；覆盖 `commander-mode`
（配置行）必须重述全部 config 键。

## 已知限制

- **投影是单向且尽力而为的。** 任务板上的改动不会回写工单；投影任何一步失败只记日志，
  工单、门禁、派发照常工作。任务板被手动改坏时，下一次工单变更会把它同步回来。
- **投影任务表达不了 7 个状态。** `waiting_person / blocked / failed` 等在板上显示为
  `in_progress` 或 `pending`，真实状态在描述里的 `[commander:status=...]`；完整视图看
  运行时上下文里的【任务登记册】。
- **一次性 specialist 的投影任务没有 owner。** 它不是 Team 成员，板上只能保持 `pending`；
  Team 通道的任务由插件自动绑定 owner。
- **投影任务不参与登记册的催办。** 监督器只看登记册里的任务，投影只是可见层；
  任务的推进与验收以登记册为准。
- **模板改动对新会话生效。** 已打开的会话保持启动时的工具清单；旧工具执行时会检查模板，
  发现 specialist 已被移除就给出可执行的错误（提示重新规划），而不是静默派给旧配置。
- **模板为空时协议走降级段。** 不点名不存在的工具：让小组长自己执行，或改用 Team 通道按
  同样定位新开队友。
- **安装失败只降级。** 某个 specialist 的 preset/工具注册失败时，插件记 warning 并把它从协议里
  剔除（避免点名不存在的工具）；其余 specialist 与整个模式照常工作。
- **`inactive` ≠ 做完了。** 它只表示"当前没有轮次在执行"。判断结果要看它报回来的内容与
  验收判据——协议里写明了，但这是模型行为，不是代码保证。
- **成员状态来自异步快照。** 成员状态用 `ctx.subagents.listDescendants()` **异步**读取，
  监督器用的是缓存快照，最多过期十几秒。
- **收尾提醒最多每回合一次。** 回合收尾时只把 attention 摘要与「建单未派」注入一次；
  内容为空就不注入（留给下一步的运行时上下文承载），不会卡住回合。
- **协议 section 不再注入给小组长。** 子级返回空串以省 token（执行者有自己的任务书与回报纪律）。
  副作用：小组长看不到「结算同步」等条款——它们不需要，指挥官负责。
- **规则是提示，门禁才是强拦。** 12 条规则里 `wake / notify / context` 类只催办与提示，
  不拦回合；`done` 四条件与派发质量检查由门禁确定性拒绝。阈值在 `supervisor` 配置里。
- **派发记录按会话持久化。** `noteDelegation` 把派发目标计数写进 `sessionRuntime`，
  重启后仍可读；它只用于「是否复用同一小组长」的判断，不是配额。
- **门禁只覆盖 DSH 工具调用。** 如果某个插件通过别的途径派活（例如自定义工具自己起子代理），
  本插件的 `tools/pre-execute` 看不到；`blockedTools` 可用来补。
- **任务是"状态"不是"锁"。** 任务的 `writeScopes`（写作用域）只是提示；执行环境仍共享 cwd，
  没有 worktree / 文件锁，`writeScopes` 也只是 advisory——Bash、formatter、代码生成器与
  直接外部写入都能绕过它。最终 diff 仍需人（或指挥者的只读核对）来看。
- **子树判据有 2.5 秒超时。** 「下级还在跑」要读 `subagents.listDescendants()`，
  冷子会话需要整读日志，大工程上会很慢；超时按「读不到」处理（这一项不拦），
  并在 60 秒内不再重试。要严格拦，可在 `supervisor` 巡检里复核，或调长超时后重启。
- **停滞只是代理指标。** "派发后 `taskStaleMs` 没有活动"不等于任务没进展，也不等于失败；
  监督器只提示"先只读核对产物，再决定问用户 / 补派 / 标记受阻"，**不自动改状态**。
- **账本是单进程文件。** 同一 profile 下多进程写同一 `stateDir` 没有锁；正常部署只有一个
  桌面进程，不构成问题。账本 JSON 损坏时旧文件会被改名为 `*.corrupt-<时间戳>` 保留（不会被
  静默覆盖），插件以空账本继续运行。
- **没有计划授权也能建任务。** `commander_ticket_create` 不要求授权；门禁在**派发**时检查。
  这样规划阶段可以先建任务，但"建了任务 ≠ 可以派活"。
- **任务工具依赖配置行的账本服务。** 账本初始化失败 / `ledger: false` 时工具不可用或报
  可执行错误，模式其余部分（门禁、协议）仍工作。
- **异步完成通知依赖调用者 agent 仍存活。** 会话关闭后再结算：账本仍会写入，但 `steer`
  投递失败（只记 warning），通知丢失——该工单属于旧会话，新会话的看板看不到它。这是
  "会话内模式"的边界，不是队列；重启后靠「重启后续做」提示 + `session_resume_subagents`
  人工续做，未结算的 assignment 不会自动恢复。
- **`maxAsyncTasks` 只限制一次性 specialist。** Team 通道不受这个上限约束；真实并行上限是
  宿主 `subagent.maxActiveSubagents`；本插件的 `maxTeammates` 是另一回事——**本会话累计创建额度**的硬门禁（结束后不归还）。
- **完成通知 ≠ 验收。** 通知只把结果与 `STATUS:` 送到眼前；是否完成仍要指挥者按验收判据核对，
  再 `commander_ticket_update`。没有 STATUS 的结算按 progress 记录，不能当完成。
- **任务板写入权只判断"调用者是不是指挥官"。** 门禁不校验 owner 归属：指挥官 `reassign`
  给某个 teammate 后，那个 teammate 就能 claim / complete。owner 指错人时进度会卡在
  "无人结算"——看板会提示，门禁不会替你修。
- **没有「智能体团队」的部署：三层指挥链退化为协议。** 没有 `subagent` / `subagent_fork` /
  `send_message` 就建不出小组长：协议会把任务连同验收判据写进正文、请用户决定。
  这条退化**不会放宽**派发通道——`workflow` / 一次性专家照旧被拒（它们不是"没有 Team 时的
  替代通道"）。
- **没有 `ask_user_question` 的部署：计划授权门禁自动跳过。** 授权只能由它记录，没有它时
  若仍拒绝派发整个模式会死锁；所以门禁跳过，协议仍要求先把计划讲给用户。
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
- **外部事件不做鉴权，且是"至少一次"投递。** 跨进程重启后同一事件 id 仍可能被投递第二次，
  事件正文本身应幂等。

## 开发与测试

```powershell
cd <本插件目录>
pnpm install      # 只为 @deepseek-ai/schemastery
node --test "test/**/*.test.mjs"
```

| 文件 | 职责 |
|---|---|
| `index.js` | **配置行**（profile 顶层）：导出 `Config`、提供 `commanderSettings` / `commanderLedger` 服务、关掉自动设置页 |
| `agent.js` | **指挥者模式行**（preset 内）：协议 section、执行门禁、派发/计划授权门禁、工单工具、skill、specialist 安装与重建、看板与看门狗接线 |
| `workflow.js` | **工作流组件**（preset 内）：只注册 skill `project-dev-workflow`，手册正文在 `lib/workflow.js` |
| `preset-commander.js` / `preset-commander/` | 指挥者模式的声明器 + locale + icon（行是 `dsh-commander-mode/preset-commander`） |
| `specialist.js` | specialist preset 里的人设 section（`dsh-commander-mode/specialist`） |
| `client.js` | 设置页（手写 ModuleLoader bundle，无构建） |
| `cordis.patch.yml` | 配置行 + 模式行的**声明元数据**（`id / name / description / order`）；`plugins` 由 JS 注入 |
| `lib/capabilities.js` | **能力行唯一真源**（`CAPABILITY_ROWS` + `capabilityEntries()`）：模式与每个 specialist preset 都从这里展开 |
| `lib/preset-plugins.js` | 模式的**完整 plugins 组合**（能力行 + 模式行 + 可选的同伴包组件行） |
| `lib/preset-components.js` | 同伴包预设组件的发现与校验（fail-closed 软依赖） |
| `lib/preset-declaration.js` | 自带的 agent preset 声明器（语义等价于随附实现） |
| `lib/preset-catalog.js` | 把内部 specialist preset 从模式菜单目录里过滤掉（注册与挂载不变） |
| `lib/protocol.js` | 指挥者协议（紧凑版注入 system prompt，长文注册成 skill） |
| `lib/team-model.js` | 团队模型的**唯一正文来源**（三层职责 + 十条规则，含团队形状与完成语义） |
| `lib/timeline-mode.js` | 时间线硬依赖：找到 `@deepseek-ai/dsh-timeline` 的 Loader 行，被禁用就重新启用 |
| `lib/timeline-source.js` | 时间线**计划事实源**：`stateOf()` → 计划快照（树/任务/计数/留言），按会话节流、写入即失效、fail-open 退回 todo、以及「派活前先建树」提醒器 |
| `lib/discipline.js` | 工作纪律的**唯一真源**（Team 优先 / 禁止等待 / 禁人日 / git 分类提交与版本号 / 经验教训） |
| `lib/settings-service.js` | 配置行与模式行之间的桥：读配置/模板、广播 volatile 变化 |
| `lib/specialists.js` | 模板清洗、人设渲染、specialist preset 定义、`subagent_<id>` 工具的自实现 |
| `lib/presets.js` | 出厂预置模板（`DEFAULT_SPECIALISTS`） |
| `lib/task-register.js` | 任务登记册 v2：Task 记录清洗、七态状态机、验收/证据/依赖/有界裁剪、`taskView`（JSON-lossless） |
| `lib/task-sources.js` | 事实源采集与对账：团队任务板、goal、成员树、**时间线计划快照**（todo 快照作退回路径），容错降级、以板为权威回写 |
| `lib/ledger-migrate.js` | schema 1 → 2 迁移（备份、原子写、回读校验、幂等）与启动时自动迁移 |
| `lib/ledger.js` / `lib/ledger-service.js` | 账本存储层（原子写、损坏备份、schema 清洗、路径解析、写保护）与 `commanderLedger` 服务 |
| `lib/supervisor-rules.js` | 12 条监督规则的纯函数（时间从 `now` 传入、无 I/O、确定性） |
| `lib/supervisor.js` | 监督器执行器：巡检、去重/冷却/预算、三条落地通道（steer / 通知队列 / 写账本） |
| `lib/task-context.js` | 每轮登记册上下文渲染（≤2200 字符硬上限 + attention 摘要） |
| `lib/task-recovery.js` | Resume Brief 与迁移提示的渲染 |
| `lib/goal-bridge.js` | goal 只读桥与建议（不改 goal） |
| `lib/guard.js` | 全部确定性门禁的纯函数：执行边界、禁止等待、禁止轮询、派发通道硬门禁、任务板/任务写入、完成门禁（验收 / 证据 / 依赖）、重复建小组长、CC 两条门禁，以及 `blockedTools` 默认清单 |
| `lib/dispatch-gate.js` | 派发门禁：计划授权 / 任务 / 任务板投影 / 建单质量（验收、写作用域、依赖、同目标重复），含缺投影自愈 |
| `lib/ticket-tools.js` | 三个任务工具（create / update / list）的 schema、执行与错误文案 |
| `lib/tickets.js` | 计划授权判定与 `STATUS:` 回报解析（纯函数） |
| `lib/sync.js` | 建单未派 advisory、写作用域冲突检测、执行者看板渲染等无状态纯函数 |
| `lib/team-board-bridge.js` | 任务 → 共享任务板的单向投影（best-effort，永不抛错） |
| `lib/team-mode.js` | 强制开启智能体团队（三条通道） |
| `lib/degeneration-guard.js` | 退化输出看门狗（生成中途掐断 + 熔断） |
| `lib/wake-chain.js` / `lib/pending-notices.js` | 冷唤醒三级降级与通知补投队列 |
| `lib/reboot-resume.js` | 重启后续做的离线可续做下级提示 |
| `lib/event-inbox.js` / `lib/events.js` | 外部事件文件队列与投递 |
| `lib/in-flight-advisory.js` | 有在飞下级时的收尾提醒 |
| `lib/config.js` | schemastery `Config`、默认值、宽容读取器 |
| `bin/commander-status.mjs` / `bin/commander-event.mjs` / `bin/commander-migrate.mjs` | 运维巡检 / 外部事件 / 账本迁移 CLI |

### 图标

包根 `icon.svg` 按 dsh 官方插件的矢量语言手绘：36×36 透明底、官方 artwork 调色板、一个意象。

同一份图标在**三处界面**生效：

| 位置 | 来源 |
|---|---|
| 插件页卡片 / 详情页头图 / 「包含的组件」行 | `package.json` 的 `"icon": "./icon.svg"`（Host 读包清单，声明即可） |
| 「设置 → 插件 → 内置插件配置」卡片插画 | client 半把同一份字节以 data URI 登记进 `globalThis.__DSH_PLUGIN_ITEM_ARTWORK__['commander-mode']`；**需要** dsh-plugin-devkit 的 `scripts/patch-plugin-item-artwork.mjs --apply` 给随附的插件管理页补一次查询逻辑，否则回落官方默认插画 |

改图标的正确顺序：改 `icon.svg` → `node <devkit>/scripts/embed-plugin-artwork.mjs .`
（同步 `client.js` 里的 `ITEM_ARTWORK_URI`）→ 跑本包测试。图标规范全文见
dsh-plugin-devkit 的 skill `dsh-plugin-development/references/icon-design-language.md`。

## 兼容性与依赖

- 要求 DSH 具备 `agentPresets` / `agentTeams` / `subagents` / `systemPrompt` / `tools` /
  `skills` 这些面，并按「Team 成员 = 可续做的标准 subagent」的口径工作；
  工具注册使用「按 Agent 可见的工具层」（`ctx.tools.include()`），不依赖已移除的
  `register(def, { when })`。
- 兼容 DSH 0.3.0-rc.1。
- Node ≥ 20（`package.json` 的 `engines`）。
- 唯一运行时依赖：`@deepseek-ai/schemastery`（声明 `Config` 所需，装进本包 `node_modules`）。
- 可选：dsh-plugin-devkit（预设组件，软依赖）。
- 随附依赖（本模式当硬依赖使用）：`@deepseek-ai/dsh-timeline`（时间线与 `timeline_*` 工具）、
  `@deepseek-ai/dsh-agent-team`（团队与 `team_task_*`）。两者都随附在 DSH 里；缺失时插件记
  `error` 并给出启用路径。
