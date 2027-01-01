# dsh-commander-mode

DeepSeek Harness（dsh）的**指挥者模式**（agent preset）：指挥官只负责接单、定目标与验收标准、拆计划、派活、接收与退回；具体方案、实现、测试和独立验证全部交给小组长（L1）及其子智能体（L2）。

- 根会话可以长期运行；同一个用户入口内完成计划、派发、执行、验收与归档。
- 计划与进度**只写官方时间线**（单一账本）；官方团队任务板用于派发/owner 协作，不再让模型手工维护两套互相矛盾的状态。
- 边界、独立验收、自动清理和预算都是确定性门禁，不是只靠提示词；计划写进时间线后直接派发，不因「确认计划」频繁打断用户。
- 内置按需调研方法论 `investigation-report`：面向事实核查、取证、议题评估与正式调查报告，覆盖五阶段计划、证据分级与来源登记、独立基线先行的对抗性审查、候选冻结与交付复验。
- 仓库：<https://github.com/lldwb/dsh-commander-mode>（公开）
- 许可：[MIT](./LICENSE)；变更历史见 [`CHANGELOG.md`](./CHANGELOG.md)

## 加载方式

加载方式：按需（挂载点：声明「指挥者模式」agent preset——`commander:mode` 战术协议 section、`commander:task-presets` 任务预设目录 section、`commander:lead-role` 小组长角色 section、`commander_task_report` 结构化报告工具，以及每轮运行时上下文（时间线计划快照与自动清理摘要），都由 preset 内的行注册；顶层配置行只做配置与服务；未选中该模式时不加载这些能力。本包不提供全局侧栏面板：子代理、共享任务与后台任务看原生 Session Panel。硬依赖：`@deepseek-ai/dsh-agent-team` 与 `@deepseek-ai/dsh-timeline`——后者由 `lib/timeline-mode.js` 在运行时确保 Loader 行已启用）

## 生效方式

- **Host 半**（`index.js` / `agent.js` / `lib/**` / `cordis.patch.yml` / 工具注册）：需要让新代码生效时重启 DSH 应用或重载 profile 对应进程。重启会 dispose 正在跑的小组长与子智能体（该轮 interrupted/disposed、不产生完成通知），先等它们收尾或接受中断。
- **浏览器半**（`client.js`、界面文案）：桌面版按 **F12** 打开 DevTools → Console 执行 `location.reload()`（或焦点在 DevTools 按 Ctrl+R）；只重载渲染进程，不中断会话与子代理。`dsh web` 刷新页面即可；装/卸插件的 client 清单需要重启 server。
- **任务运行期间**：根会话不需要因为普通任务而关闭或重启；计划更新、直接派发与自动清理都在当前根会话内完成。

## 它做什么

1. **接单与规划**：指挥官与用户澄清必要信息，用 `timeline_tree` 建活动计划树，用 `timeline_tasks` 写清目标、验收判据与可验收子任务。
2. **直接派发**：计划写好后**直接**用 `subagent` / `subagent_fork` 建小组长、用 `send_message` 派活或续做；不再要求用户确认计划、也不因新增/调整任务而重新确认。用户已说清要做的事或说「你自己安排/你决定/继续」即视为已授权；只有真正的需求歧义、方案取舍、高风险授权或小组长报回 BLOCKER 才用 `ask_user_question` 问用户。任务书带 `[task:task-N]` 与 `Timeline: tree=<id>; tasks=<ids>`，插件在派发成功后自动绑定 owner（派发即认主）。
3. **执行**：小组长自己读代码、做方案、实现、跑测试，也可以继续派 L2 子智能体；派发前参考任务预设目录调整职责与任务书。
4. **独立验收**：执行者用 `commander_task_report` 提交 `kind=ready` + `evidence`；另一位 verifier 小组长提交 `kind=verdict, verdict=pass` + `evidence`；缺任一项，任务完成调用会被拒绝。`task_id` 可填团队任务 id（`task-N`）或时间线叶子 id，插件按任务书的 `Timeline: tree=…; tasks=…` 映射互认。指挥官只接收/退回，不替执行者盖章。
5. **收尾与归档**：所有必需叶子 `done` 或 `retired` 后，树进入关闭状态，插件写归档并在保留期后自动移除；过期任务、失联 owner 与陈旧任务板条目自动回收。

## 角色分工

- **指挥官（根会话）**：只安排任务、向用户汇报、在方案之间让用户拍板、接收/退回结果。不能读源码、写文件、跑命令或做独立验收。
- **小组长（L1）**：收到专属角色块，负责具体方案、实现、测试与证据；可派 L2（按成员岗位职位模板调整任务书）；会收到回传预算提示。
- **子智能体（L2）**：执行被分配的单一内聚任务并回传摘要与证据路径。
- **verifier**：由指挥官派出的独立小组长；不能与执行者在同一会话，必须提交独立证据与 `verdict=pass`。调研/评估报告类任务中先做独立原始材料基线，再对冻结候选稿做 Tier A/B/C 对抗性审查，并复核最终交付件。
- **auditor**（按需）：由指挥官另派的独立审计员（与撰写方、verifier 都不同会话，只写 `audit/`）；审计 verifier 的审查过程（独立基线时点、打回-复验闭环、是否独立重算、写作用域），并给验证任务本身一个 verdict。

所有 L1/L2 都是根会话内部的子代理会话；不再存在工作区级独立节点编排引擎。唯一派发通道是 `subagent` / `subagent_fork` + `send_message`。

## 工具与协议

| 来源 | 工具 |
|---|---|
| 官方时间线 | `timeline_tree` / `timeline_tasks` / `timeline_pull` / `timeline_read` / `timeline_reply` |
| 官方团队任务板 | `team_task_create`（subject / description / blocked_by / write_scopes）/ `team_task_list` / `team_task_get` / `team_task_update` |
| 派发与沟通 | `subagent` / `subagent_fork` / `send_message` / `list_agents` / `interrupt_agent` / `list_subagent_models` / `ask_user_question` / `skill` |
| 本插件 | `commander_task_report`（L1 / verifier 结构化报告） |

指挥官的可用工具由 `lib/commander-allowlist.js` 的 allow-list 固定：源码侦察（`read` / `grep` / `glob`）、写文件、shell、`cua` / `cua_run_code`、文档/SSH/浏览器/终端执行工具都不在清单里，`tools/pre-execute` 每次调用都会拒绝（即使 skill 动态加载出新工具，或把 `blockedTools` 清空也无法放开）。`blockedTools` 只是额外加严的配置（默认执行类清单在 `lib/guard.js`），allow-list 的唯一来源是 `lib/commander-allowlist.js`。

## 生命周期与确定性门禁

- **单活动树**：同一会话同时只允许一棵还有未完成/未归档叶子的计划树；新建第二棵会被拒绝。旧树关闭并归档移除后才开始新项目/阶段。
- **计划树门槛与免确认派发**：派发前必须已有计划树（先建树写清目标、验收判据与子任务），否则 `subagent` / `subagent_fork` / `send_message` 会被拒绝；建好树后直接派发，**不再要求用户确认计划**、不绑定计划结构签名，新增并行叶子/清理/重启后也不需重新确认。`confirmPlan` 配置键已废弃并被忽略（旧 profile 写入只产生废弃告警）；旧习惯的 `commander-plan` 计划确认提问会被门禁拒绝并指引直接派发。
- **主动并行拆线**：侦察/读回结果或收到用户新问题/新需求后，先列出全部独立工作流（不同问题/交付物、不共享前置、写作用域不重叠）；只要有 ≥2 条就立刻每条线单独建任务并派一位小组长并行推进（活跃上限内），同一交付物的阶段/切片仍归一位统筹小组长。不要等用户提醒「可以并发/多开小组长」才拆，不要把多条独立线塞进一个笼统任务或现有小组长的串行队列；独立验收/QA 可在被验收对象部分就绪时提前启动。常驻协议与手册都显式包含这些规则。
- **独立验收完成门禁**：`team_task_update complete` 与 `timeline_tasks` 把任务标 `done` 前，必须已有带证据的 `ready` 报告和另一位 agent 的 `verdict=pass` 报告；ready 与 verdict 必须来自不同会话（同一报告者连交两条只是自查），verdict 报告者也不能等于执行完成的调用者。团队任务 id（`task-N`）与时间线叶子 id（如 `recon`）按任务板描述的 `Timeline: tree=…; tasks=…` 互认并合并判定。`timeline_tasks` 校验是整批原子的：任一 `done` 未过门禁会整批拒绝，需把 `done` 更新与其它状态更新拆成两次调用重试。
- **任务书映射与字段预算**：团队任务的 `Timeline: …; tasks=…` 只写它实际执行/验收的叶子；验收任务只映射被验收的那个叶子，不要写 `accept` 或无关叶子，新增时间线叶子时同步建对应团队任务（否则门禁查不到报告，或把只验收子阶段的 verdict 误算成总括任务/最终交付通过）。`timeline_tasks` 的 `description` ≤320 字符、`note` ≤400 字符，字段只写状态、下一步与证据路径，长报告写到文件或回复正文。
- **禁止等待**：`wait_agent` 全链硬拒绝；同一回合连续查询状态的门禁与派活前建树提醒已接线生效。
- **派发权限**：指挥官只能建小组长/发消息，不能自己做执行；小组长可再派 L2；小组长不能加载 `commander-mode` 技能。
- **重启恢复**：宿主启动后与根会话首个回合都会恢复**可续做的**离线直属下级（`mode: 'continuable'`；`one-shot` / `external` / 未知不进入自动恢复）：命中「最近回合被重启打断（未闭合 / `interrupted` / `aborted + disposed`；优雅关停时被取消的 `aborted + parent` 仅在上次关停时间戳窗口内计入，避免误唤醒 `interrupt_agent` 主动中断的子级）」或「仍持有未完成团队任务（`pending` / `in_progress`）」的下级，按剩余并发名额用 `send_message` 冷恢复（附带续做提示：核对进度、没做完接着做、做完回报并停下）；`completed` 且无未完成任务的离线下级不唤醒。启动时目录/投影尚未就绪时，空结果会二次确认并按轮或退避重试，不因一次空读消耗机会；启动扫描按 `<stateDir>/restart-recovery-roots.json` 中登记的近期指挥者根会话进行（根索引在指挥者根会话每次 `turn/start`、插件加载（apply）与宿主优雅关停时对在线指挥官根做快照时登记；归档会话跳过，同一状态目录同一进程只跑一个扫描控制器）。扫描先从根会话的 `subagentCatalog` 与 `agentTeam` 投影判断：有被打断下级或未完成任务 owner 时冷恢复这些下级；没有可恢复的下级、但任务板仍有 `pending` / `in_progress` 任务且根会话上一回合已 `completed` 时，向该空闲指挥官根会话注入一条「宿主重启后自动恢复」提示（列出未完成任务，每个根每进程最多一次；根回合仍开放/被打断时留给官方 `session-auto-resume`，`aborted` 不猜原因、不主动唤醒）。没有被打断候选且任务板没有未完成任务时不会为恢复而冷启动根会话。`autoResumeOnRestart=false` 关闭主动恢复，仅保留离线提示。
- **门禁状态持久化**：独立验收报告按根会话写入 `<stateDir>/gate-state/<rootSessionId>.json`；Host 重启后仍然有效，无需重交。文件损坏/不可读时 warn 并退回空状态（需要重新提交，偏安全）。

## 调研与评估报告

本包提供一个按需加载的方法 skill `investigation-report`（工作流索引里列为「调研报告（跨阶段按需）」），用于事实核查、取证、舆情/传播链分析、法律边界评估与正式调查报告项目：

- **五阶段计划树**：`source-baseline`（资料基线）→ `evidence-probe`（外部取证）→ `draft-report`（报告撰写）→ `independent-verify`（独立核验）→ `final-delivery`（定稿交付），五个叶子各有可验收产物与写作用域。
- **参照物复刻型任务**：任务说「类似某份报告 / 参照这份报告」时，先做 `reference-spec` 参照物解析（体裁、分析框架、逐页版式测量，产出「必须复刻 / 可适配 / 不要照搬」与页数/字数/字体/目录页码等阈值），把版式保真纳入验收；沿用框架时声明是否由参照体例重建，不冒充原作者私有框架。
- **角色与写作用域分离**：`project-lead` 统筹基线、取证、成稿与交付；独立 `verifier` 只写 `qa/`，在候选稿出现前先做独立原始材料基线，候选冻结后按 Tier A/B/C 清单做对抗性审查并给 pass/fail；需要时另派独立 `auditor` 只写 `audit/`，审计审查过程并给验证任务 verdict。
- **证据纪律**：A/B/C 证据等级与防通胀规则（AI 生成内容最高 C 级）、`S01…` 来源登记表作为唯一引注表、证据矩阵含反方与局限、时间线单列伪节点、检索日志与访问限制随报告保留、用户假设拆成可检验命题。
- **内部/公开分离与多轮复验**：内部工作区（`report-work/` 等）保存底稿、raw 与验收记录，公开 `deliverables/<报告子目录>/` 只放脱敏成品与公开版说明；大型项目按「主件→公开附件→最终交付包」多轮验收，每轮可 fail→修订→复验并配独立 `auditor`；单字修订也要重打 zip、重算 `SHA256SUMS.txt`、重做冻结并定点复验。
- **冻结与交付复核**：冻结清单 TSV 记路径/bytes/SHA-256/mtime_ns；审查通过后交付目录含主 PDF/DOCX/MD、脱敏证据附件包（散件 + zip）、交付说明与 `SHA256SUMS.txt`（条数 = 文件数 − 1）；README 计数、zip 与散件逐项一致；交付根已有无关既有文件时不删改它们，报告放专属子目录；DOCX→官方转换与两遍静态目录，目录页码=标题实际页=书签页，DOCX→PDF 文本 100% 一致，全部页面逐页渲染目视；最终交付件由 verifier 做哈希/zip/README/脱敏全量复核。
- 由小组长/项目负责人在任务中按需用 `skill` 加载（`project-lead`、`analyst`、`reviewer`、`writer` 的岗位提示里也有入口）；纯代码/文档任务不需要加载。参考细则在 `skills/investigation-report/references/`。

## 自动清理、归档与过期

卫生控制器（`lib/hygiene.js`）在会话事件（回合结束、派发、时间线/任务板写入、agent 回收）与 60 秒节流定时器上运行；写操作离开 append 发布窗口，不直接改会话日志。

| 条件（默认值可在 `hygiene` 配置中调整） | 自动动作 |
|---|---|
| 失联 owner 超过 30 分钟 | 任务板 `release` 回未认领；时间线任务标 `blocked` 并注明 owner 离线；释放活跃小组长名额 |
| 无主且无依赖的 `pending` 任务超过 24 小时 | 归档摘要 → 时间线 `retired` → 任务板 `delete`（官方 tombstone） |
| `active` 无进展超过 72 小时 / `blocked` 超过 7 天 | 同上自动归档退出活动计划；`paused`（用户显式暂停）不自动过期 |
| 任务板 `completed` 超过 7 天 | 归档摘要 → 官方 `agentTeams.updateTask` `delete`，释放未删除任务名额 |
| 树的所有叶子均 `done` / `retired` | 标记关闭；超过 24 小时保留期后写归档并**全自动物理删除** |

**已关闭树的自动删除不产生用户消息、不触发额外唤醒**：插件通过 `ctx.get('timeline')` 的官方服务 `append(session, 'plugin:timeline/remove', { version: 1, sessionId, treeId })` 写入官方 remove 记录，由官方投影删除树并重选活动树；不调用会产生 “User removed…” 用户消息的 `timeline.edit({ action: 'remove' })`，也不手写会话日志。归档写盘并读回校验失败时不会删除树（fail-closed）。

归档文件位于插件状态目录的 `archive/<rootSessionId>.jsonl`，包含树/任务快照、验收证据与讨论记录；默认状态目录为 `<DSH_HOME>/commander`。自动动作**不会**把任何任务标成 `done`：只做 retired / release / delete / 树归档与移除。

## 任务预设

任务预设是给指挥官/小组长参考与改写的**通用职位库 + 团队编制**，不注册任何工具，也不自带模型路由：

- **职位库**：职位是跨团队复用的通用能力/职责单元，分两类运行时派出层级——「负责人岗位」（由指挥官用 `subagent`/`subagent_fork` 建人，承接任务并统筹）与「成员岗位」（由负责人/小组长派 L2）。每个职位有职责、岗位提示词与建议推理等级；同一职位可出现在多个团队，新任务类型优先组合或改写现有职位，而不是新增任务专属职位。
- **团队编制**：按任务把「一位负责人岗位 + 一个或多个成员岗位」组合成团队编制（至少一个成员岗位）；编制可直接参考，也可拆开单独使用职位，或按任务改写/组合。
- **默认预置保持精简**：按小项目最小可用集合配置，面向常见协作与工作文档处理（2 个负责人岗位 + 5 个成员岗位 + 4 个团队编制）；职责重叠的岗位会合并、团队模板精简，不预置企业全职能岗位体系；不需要的职位/团队可在设置页增删，默认名单外的岗位按需添加。
- 每次请求的任务预设目录写在 `commander:task-presets` section 中（指挥官看团队编制与全部职位；L1 看成员岗位；L2 不重复注入），标题为「任务预设（职位库 + 团队编制）」，按团队编制 / 负责人岗位 / 成员岗位分段。指挥官/小组长选中模板后按任务改写职责与任务书再派发；**没有合适的模板就自己按目标、验收判据、写作用域与回报格式编写**。
- **推理等级与模型路由怎样生效**：职位的 `reasoningEffort`/`provider`/`model` 只是模板默认建议，Agent 可按任务改写或覆盖（设置页里的值只是模板预配；`maxTokens` 仅模板备注、当前不传给运行时）。官方 `subagentModelSelection` 开启「允许 Agent 为子智能体选择模型」时，指挥官可用 `subagent` 为小组长（L1）与团队配套子智能体（L2）配置/覆盖 `provider`、`model`、`reasoning_effort`，小组长也可为自己派的 L2 同样配置；未覆盖则继承。调用 `subagent` 覆盖时三参数必须同传：只传 `provider`+`model` 而省略 `reasoning_effort` 会用所选模型默认等级（不是继承父等级），三参数都不传才继承父会话路由/等级（或官方默认模型）；仅传 `reasoning_effort` 会被运行时拒绝。显式选路由前用 `list_subagent_models` 查当前授权路由与各模型支持的档位：开关开启时只能使用 `allowedModels` 内的精确路由（当前父路由不一定在列表，不在列表会被拒）；开关关闭/服务缺失时显式路由只允许当前父路由，或直接继承；不要猜未授权路由。`subagent_fork` 未开启模型选择，始终继承父会话路由/等级，不能覆盖，需要覆盖时改用 `subagent`。
- 默认职位库（2 个负责人岗位 + 5 个成员岗位，`provider`/`model` 留空 = 模板默认，不覆盖时继承当前路由）：
  - 负责人岗位：`project-lead` 项目负责人（xhigh）、`tech-lead` 技术负责人（high）。
  - 成员岗位：`engineer` 研发工程师（high，实现/修复/重构/自动化，兼部署、环境配置、数据整理备份、迁移清理与故障支持）、`analyst` 调研分析师（high，调研报告任务按证据等级与 S 码来源登记取证）、`reviewer` 质量审查员（high，独立审查兼测试验证/回归/E2E/真机验证/缺陷重现/验收，不放宽断言；调研报告审查先做独立原始材料基线、Tier A/B/C 清单与交付复核）、`writer` 文档工程师（low，报告结构/引注/限制/脱敏）、`intern` 实习生（打杂）（low，通用辅助岗位：数据标注、数据整理录入、工作文档处理、表格填写汇总、文件归档、资料检索与其他临时性支持任务；处理收款单、报价单、对账单、台账、汇总表等工作文档/单据时按规范核对金额与字段、排版归档；与负责撰写/编辑文档报告的 `writer` 分工）。
- 默认团队编制（4 个，成员岗位跨团队复用）：
  - `engineering-delivery` 工程交付团队：`tech-lead` + `engineer`、`reviewer`
  - `investigation` 调研诊断团队：`project-lead` + `analyst`、`reviewer`、`writer`（调研报告按五阶段组织基线、取证、独立审查与交付复核）
  - `ops-migration` 运维迁移团队：`tech-lead` + `engineer`、`intern`
  - `docs-report` 文档报告团队：`project-lead` + `writer`、`intern`、`analyst`
- 设置页「任务预设职位 / 任务预设团队编制」可增删改职位与团队编制，保存到 `taskPresets`（`{ roles, teams }`）；负责人岗位用下拉单选，成员岗位用 `subagents` 数组引用一个或多个职位（至少一个、不重复），设置页以复选框多选。旧版单数 `subagent` 字段会自动迁移为单元素 `subagents` 数组。
- 旧版 `specialists` 配置在未提供 `taskPresets` 时迁移为成员岗位：`implementer`→`engineer`、`researcher`→`analyst`、`reviewer`→`reviewer`、`doc-writer`→`writer`；原测试/运维旧条目分别并入 `reviewer` 与 `engineer`（多个旧条目映射到同一新职位时保留第一个，未知 id 保留原名）；保留原 `provider`/`model`/职责/岗位提示词，`title` 为空时回落到新职位默认名称；随后按可用成员岗位收窄团队编制（至少保留一员的团队）。**已保存的旧版 `taskPresets` 保持原样、不会被重写**；需要切到新版职位库与团队编制时，在设置页点「恢复预置任务预设」再保存。旧的一次性专家工具与独立专家 preset 已移除。

## 预算与上下文

- **累计兜底**：`maxTeammates`（默认 16）与 `maxFanoutPerLead`（默认 6）按会话累计创建数计，只增不减；`maxTeammates=0` 表示不限。
- **活跃预算**：`maxActiveLeads`（默认 6，活跃 = **正在运行**的直属小组长；已空闲/退出的不计，随时可用 `send_message` 复用）、`maxOpenTasks`（默认 30，未完成时间线叶子）、`maxOpenBoardTasks`（默认 30，`pending` + `in_progress` 团队任务）。达到上限时拒绝新增对应对象并给出复用/收尾/调大配置的出路。
- **上下文预算**：`runtimeContextBudget`（默认 1500 字符）限制每轮注入的时间线计划快照、额度、重启与清理摘要；超出时压缩为摘要并保留计数与指针。常驻协议 section 保持在 6000 字符以内，完整手册按需加载为 `commander-mode` skill。
- **派发消息预算**：指挥官单回合最多 24 条 `send_message`；超限先等下级结算或合并派发，禁止用重复催办填满回合。
- **回传预算**：子代理每轮看到最终答复预算提示（≤1500 字符摘要 + 证据路径）；`delegateMaxOutputTokens` 是可选的每响应输出硬上限（默认 0 不设）。官方结算通知仍可能携带最终答复原文，这是当前运行时的限制；降低回传体量主要靠角色提示与任务书模板。

## 配置

配置行 id 为 `commander-mode`（设置页命名空间与 Loader 行 id 一致）；设置卡片注册在「设置 → 插件 → 指挥者模式」行的配置页（`plugins.row.config`，键 `dsh-commander-mode#commander-mode`）。`taskPresets` 是可在设置页编辑的任务预设（角色 + 团队，默认出厂值见 `lib/presets.js`）。常用键：

| 键 | 默认 | 说明 |
|---|---|---|
| `oneQuestionAtATime` | `true` | `ask_user_question` 一次只允许一个问题 |
| `maxTeammates` | `16` | 本会话累计创建小组长上限，0=不限 |
| `maxFanoutPerLead` | `6` | 每位小组长累计创建下级上限，0=不限 |
| `maxActiveLeads` | `6` | 正在运行的活跃小组长上限，0=不限 |
| `maxOpenTasks` | `30` | 未完成时间线叶子上限，0=不限 |
| `maxOpenBoardTasks` | `30` | 打开团队任务上限，0=不限 |
| `runtimeContextBudget` | `1500` | 每轮运行时上下文字符预算，0=不限 |
| `delegateMaxOutputTokens` | `0` | 子代理每响应输出 maxTokens，0=不设（加载期配置） |
| `autoResumeOnRestart` | `true` | 重启后自动恢复离线直属下级与仍有未完成任务的空闲指挥官根（被打断或持有未完成任务；启动扫描 + 首回合重试；`false` 只提示） |
| `registerSkill` | `true` | 是否注册按需的 `commander-mode` skill |
| `stateDir` | `''` | 插件状态目录（空 = `<DSH_HOME>/commander`；分支额度、清理状态、归档、`gate-state`、重启恢复根索引与关停标记都按此目录解析） |
| `eventInbox` / `eventPollMs` | `true` / `15000` | 外部事件队列（CI/告警等 steer 会话） |
| `attention` | 默认开 | `leanTools` / `leanPrompt` / `keepTools` / `hideTools` 等提示与工具面精简 |
| `hygiene` | 见下表 | 自动清理/归档/过期策略 |

`confirmPlan` 为已废弃键：计划确认不再是派发门禁，旧 profile 里保留它会被接受并忽略（只产生一条废弃告警）。

`hygiene` 字段默认值：

| 字段 | 默认（毫秒） | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `sweepIntervalMs` | `60000` | 定时扫描节流间隔 |
| `ownerReclaimMs` | `1800000` | 失联 owner 回收时限（30 分钟） |
| `stalePendingMs` | `86400000` | 无主 pending 任务过期（24 小时） |
| `staleActiveMs` | `259200000` | active 无进展过期（72 小时） |
| `staleBlockedMs` | `604800000` | blocked 过期（7 天） |
| `completedRetentionMs` | `604800000` | 已完成任务板任务保留期（7 天） |
| `closedTreeRetentionMs` | `86400000` | 已关闭树保留期（24 小时），之后自动归档并移除 |
| `autoRemoveClosedTrees` | `true` | 已关闭树到期自动物理删除（通过官方 timeline 服务 append remove） |

`blockedTools` 仍可作为额外加严项配置，但**不能**清空 allow-list；allow-list 唯一定义在 `lib/commander-allowlist.js`，默认执行类拦截清单在 `lib/guard.js`。

## 已知限制与边界

- 官方时间线硬上限：单树 500 个任务、每会话 30 棵树（默认配置）；已关闭树会被自动归档移除，但**单棵仍然活跃的超大树不会自动滚动拆树**——接近上限前应关闭当前阶段并开启新树。
- 独立验收报告持久化在 `<stateDir>/gate-state/<rootSessionId>.json`（Host 重启不丢；若文件损坏/不可读会 warn 并退回空状态，需要重新提交）。旧版本写入的 `planApproval` 字段会被忽略。任务板与时间线本身持久化在会话日志中。
- **重启恢复根索引的登记时点**：根索引在指挥者根会话每次 `turn/start`、插件加载（apply）与宿主优雅关停时对在线指挥官根做快照时登记；从未产生过根回合且未被 apply/关停快照覆盖到的旧冷会话不会被启动扫描主动恢复（产生一次根回合后会进入索引；官方续跑或用户打开触发的首回合恢复仍在该回合生效）。宿主崩溃或被强杀时不会执行优雅关停快照，根索引仍由每次根回合 `turn/start`（及插件加载时的在线快照）维护。
- 根会话长期运行依赖部署里启用压缩栈（官方 `compaction-basic` 或 `dsh-session-enhance`）；本插件只提供压缩策略提示与子代理侧收尾触发，不替代压缩器。
- 子代理仍是独立的内部会话（供小组长/子智能体执行与回传）；只有一个用户入口根会话。
- 官方团队任务板的 `delete` 是 tombstone（记录保留在会话日志里）；归档摘要在插件状态目录的 JSONL 中，不跨机器同步。
- Host 半代码变更后必须重启 DSH 才生效（会中断正在运行的子代理）；不是任务运行期的要求。
- **电脑操作（CUA）与指挥者工具表**：运行时启用 `ui-cua`（当前 DSH 默认启用）时，会为每个非 `ptc` 预设的 Agent 直接注册 `cua_run_code`（若提供方 `agentPreset` 改指向本预设或设为 `false`，则是原始 `cua`）。该注册在 Agent 自身作用域层，`tools.restrict()` 只约束继承工具，无法把它从指挥者工具表 schema 中摘除；因此指挥者的请求里可能仍列出 `cua_run_code`，但调用一律被 pre-execute allow-list 拒绝。指挥者根会话的 `computer-use:*` 系统提示段会被过滤（不收到 CUA 操作指引）；小组长 / 子智能体保留该指引与 `cua_run_code` 并负责实际桌面操作。
- **委派子代理不能发起 CUA 授权**：应用访问授权与系统输入授权只接受非委派根 Agent 发起；小组长 / 子智能体调用需要新授权的应用会得到 `APP_APPROVAL_UNAVAILABLE`（系统输入为 `SYSTEM_INPUT_UNAVAILABLE`）。在指挥者模式下，新应用需先在非委派会话（如标准模式）中授权并选中「Always allow」持久授权，或由用户在 profile 关闭 `ui-cua.enabled`；**不要**把 `cua` / `cua_run_code` 加入指挥官 allow-list 作为绕过。CUA 的 30 秒审批超时与首次使用提示只对能触发卡片的非委派根 Agent 生效。

## 安装

在 DSH 插件的「设置 → 插件」中安装本包或使用插件管理器安装本地 bundle；安装后在模式菜单选择「指挥者模式」。硬依赖为官方 `agent-team` 与 `timeline`，插件启动时会确保时间线 Loader 行启用。

## 开发与测试

```powershell
node --test "test/**/*.test.mjs"   # 单测与接线测试
node scripts/sync-client-presets.mjs          # 从 lib/presets.js 同步 client.js 默认任务预设
node scripts/sync-client-presets.mjs --check  # 只检查双源是否漂移（测试也跑）
node bin/commander-event.mjs       # 外部事件 CLI
```

主要文件：

| 文件 | 作用 |
|---|---|
| `index.js` / `cordis.patch.yml` | 顶层配置行、设置服务、强制团队/时间线、事件队列 |
| `agent.js` | 指挥者模式行：协议 section、运行时上下文、门禁接线、预算、L1 角色、报告工具与卫生调度 |
| `lib/commander-allowlist.js` | 指挥官工具 allow-list（安排与沟通类） |
| `lib/guard.js` | 执行边界、任务板角色、禁止等待、轮询、一次一问、分支硬门禁 |
| `lib/hygiene.js` | 自动清理/归档/过期控制器（超期任务、任务板、失联 owner、已关闭树自动删除） |
| `lib/gate-state.js` | 独立验收报告的按根会话持久化存储（`<stateDir>/gate-state/*.json`） |
| `lib/session-budget.js` | 活跃小组长/打开任务预算与去重辅助 |
| `lib/task-report.js` | `commander_task_report` 工具与独立 verifier 完成门禁 |
| `lib/protocol.js` | 精简常驻协议与按需 `commander-mode` skill 手册 |
| `lib/timeline-source.js` | 时间线计划事实源、计划快照与建树提醒 |
| `lib/lead-role.js` | L1 小组长角色块 |
| `lib/presets.js` / `lib/task-presets.js` | 出厂职位库/团队编制、规范化/迁移与目录渲染 |
| `lib/startup-recovery.js` | 重启恢复：根会话索引（`<stateDir>/restart-recovery-roots.json`）、优雅关停标记（`<stateDir>/restart-recovery-shutdown.json`）、被打断/未完成任务判定、启动扫描与重试、冷恢复投递 |
| `lib/restart-recovery.js` | 重启恢复名额规划、恢复投递与报告渲染、跨实例共享状态 |
| `lib/branch-ledger.js` | 分支累计额度持久化账本 |

`dsh-commander-mode/workflow` 组件（preset 子行 `project-dev-workflow`）只注册按需的六段开发方法 skill，不包含节点引擎；本包 `skills/` 目录另有 21 个方法 skill（含调研方法论 `skills/investigation-report/`），由指挥者模式行的 skill-filesystem 注入。

## 兼容性与依赖

- 需要 Node.js ≥ 20，依赖 `@deepseek-ai/schemastery`。
- 适用 DSH 0.4.0-rc.1（没有旧版兼容分支）。
- 使用当前 DSH 运行时的 `timeline` 服务（`stateOf` / `append` 等）与 `agentTeams` 服务接口；不 import 随附 `@deepseek-ai/*` 内部模块。
- 本项目默认遵循 DSH 官方插件风格；`lib/hygiene.js` 对官方 timeline 记录的直接服务调用仅限官方 `append('plugin:timeline/tree' | 'plugin:timeline/remove')`，不直接写会话原始日志。
