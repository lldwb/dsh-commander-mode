# 指挥官模式 4.0 开发复盘：经验与教训

范围：`dsh-commander-mode` 4.0.0 → 5.0.2，以及由本轮实践反哺的 `dsh-plugin-devkit` 开发约定。
目的：把这次付过代价的问题写成**下次动手前的判据**，而不只是记在变更历史里。

## 一句话结论

一个「长期运行的插件」是否可靠，不取决于提示词写得多细，而取决于：
**状态有没有单一真源与持久化、门禁是否接在真实运行时的正确 seam 上、清理是否走官方语义且可验证、验收证据是否来自真实 Loader / 真实请求而不是模型自述。**
本轮 4.0 的核心动作就是把「提示词纪律 + 多条派发通道 + 多处账本」收敛为「单根会话 + Timeline 单账本 + 确定性门禁 + 自动生命周期」。

## 教训 1：多通道 / 双账本会互相污染，清理必须一次收口

- **现象**：`commander_workflow` 独立会话通道与「单根会话」目标冲突；旧协议里残留 `commander_workflow` / `reassign` / 旧工具字段；测试与提示词口径互相矛盾。
- **根因**：每加一条通道就多一份白名单、协议、工具与测试；删除系统时只删了局部，没有按**能力**逐条核对 prompt、门禁、注册表、README、测试。
- **正确做法**：先写死「唯一通道」并让 schema/提示词/门禁三者同一次修改；删除功能时同步删除其测试与导出，但必须为替代机制补**接线级测试**；模型可见文本里的每个工具名/字段都要有契约测试。
- **本次落地**：删除 `workflow-host.js` / `workflow-orchestrator.js` / `lib/workflow-*.js` / 根行 / 导出 / 旧测试；新增 `test/34-v4.test.mjs` 的 prompt-schema 契约测试；真实请求头工具表确认无 `commander_workflow`。

## 教训 2：「静默失效」比报错更贵——删实现留调用、空 catch、未声明变量都看不见

- **现象**：三处未使用/未声明的标识符 `statePollCounts` / `nudgedTurns` / `planReminder` 与未接线的 `createTimelineSource`，导致轮询门禁、收尾提醒、建树提醒静默失效；`catch` 返回空串把渲染失败伪装成「没有内容」；此前多次出现「删实现留调用」被 `try/catch` 吞掉、单测全绿而功能从未生效。
- **根因**：纯函数单测看不到接线；`catch` 里返回空值让故障不可见；`node --check` 查不出未定义的同文件函数调用。
- **正确做法**：每个 `ctx.on(...)` 至少一条真的 `apply()` 并 fire 事件的接线用例；prompt/context 的 catch 必须返回可读降级文案（带原因码）并 warn，不能返回空串；用 `devkit_lint`（`undefined-local-call` / `prompt-render-silent-empty`）当门禁。
- **本次落地**：补回声明与接线；4.0.1 把 4 个 prompt/context 的 catch 空串改成明确降级文案，`devkit_lint` 达到 **0 错误 0 警告**。

## 教训 3：门禁状态必须持久化；进程内 Map 在 Host 重启后就是新的漏洞/误拦

- **现象**：4.0.0 计划确认签名 (`planApprovals`) 与独立验收报告 (`taskReports`) 只存在进程内 Map；Host 重启后已确认的计划会被重新拦下，已完成的独立验收需要重新提交；这是 4.0.0 交付时明确记录的已知限制。
- **根因**：确定性门禁只考虑了单进程时序，没有定义「状态的持久性契约」。
- **正确做法**：需要跨回合/重启存活的门禁状态按根会话落到 `stateDir`；写盘原子化（临时文件 + rename）；损坏/读取失败时 warn 并退回空状态，不能静默清空；测试用临时 `stateDir`/`DSH_HOME` 隔离，别写用户真实状态目录。
- **本次落地（4.0.1）**：新增 `lib/gate-state.js`，计划确认签名与任务报告持久化到 `<stateDir>/gate-state/<rootSessionId>.json`；新增跨实例读取与重启后不丢批准的接线测试。

## 教训 4：生命周期清理要走官方服务的真实语义，先归档后删除且 fail-closed

- **现象**：长会话积累 157 个任务 / 31 个未完成 / 27 棵树；Timeline 默认单树 500 任务、每会话 30 棵树；历史清理缺失导致窗口和状态膨胀。
- **根因**：只在提示词里要求「收尾」，没有事件/定时驱动、没有过期策略、没有真实删除路径。
- **关键语义**：官方 `timeline.edit({ action: 'remove' })` 会产生用户消息/唤醒，不能在后台静默清理里用；官方 `timeline` 服务 `append(session, 'plugin:timeline/remove', { version: 1, sessionId, treeId })` 才是无唤醒的物理删除；任务板 `delete` 是 tombstone，必须先归档摘要。
- **正确做法**：纯函数选择 + 控制器；已关闭树先归档并读回校验，失败 fail-closed 不删除；不把任何任务自动标 `done`（只能 retired/release/delete）；自动动作不影响用户未暂停的任务；测试覆盖「归档失败不删」「不调用 edit(remove)」。
- **本次落地**：`lib/hygiene.js` + `test/34-v4.test.mjs` 覆盖超期退休、失联 owner 回收、任务板清理、树归档与 `append(remove)`、归档失败保护。**仍待办**：单棵活动树接近 500 任务时的自动滚动拆树尚未实现（已在 README 的已知限制中注明）。

## 教训 5：限额要分口径；累计额度不是上下文优化，更不该锁死长会话

- **现象**：旧实现用「累计小组长数」同时兼职防 churn 与省上下文，导致 5 天长会话被小默认值锁死；真正的大头是每轮运行时上下文、长回传和重复通知。
- **正确做法**：并发（官方 `maxActiveSubagents`）/ 累计兜底（`maxTeammates` / `maxFanoutPerLead`）/ 活跃预算（`maxActiveLeads` / `maxOpenTasks` / `maxOpenBoardTasks`）/ 体量（`runtimeContextBudget` ≤1500、回传预算、单回合 `send_message` 上限）分开；重启恢复只唤醒仍持有未完成任务的下级；每轮注入与常驻协议有字符预算（`renderCommanderSection` ≤6000，实测约 2.4K）。
- **本次落地**：活跃预算、消息上限、回传预算、重启过滤、精简协议与 L1 角色块；`hygiene` 测试与 `context-budget` / `plugin.test` 覆盖。

## 教训 6：真实 Loader / 回放验收先列部署依赖，缺口要和插件失败分开

- **现象**：web sandbox 模板没有 `timeline-experimental` 行，真实请求头自然没有 `timeline_*`（即使代码/单测全绿）；回放 `session-226682a2` 导入 34,338 事件成功却被 `session uses agent preset "cordis"` 拦住（沙箱未装该 preset）；另一份导出回放遇到 UI 点击会话时序竞态，提示词没进目标会话。这些都不是插件逻辑失败。
- **根因**：验收环境不是「已装齐依赖的桌面 profile」；把部署缺口当成插件缺陷会改错方向。
- **正确做法**：跑 Loader/回放前检查 provider/preset 插件、timeline bundle、附件、压缩栈、凭据；失败分为**部署缺口 → notes / 环境 / 插件 problems**；可见性证据用会话日志 `request/header.data.header.tools`（`scripts/session-tool-table.mjs`），不要拿模型自述或 UI 文案当工具表证据；UI 操作前后做状态断言，不假设点击已渲染。
- **本次落地**：真实 Loader web UI 成功选择指挥官模式并得到回复，请求头 12 个工具，无 `commander_workflow` / `cua_run_code` / `read` / `grep` / `glob`；导出回放限制如实记录。**后续**：devkit 的 web 模板/回放前置检查可继续补齐 `timeline` 与 `cordis` preset 的自动探索。

## 教训 7：同一事实只留一处；新增配置要四处同步，嵌套 volatile 也要显式声明

- **现象**：`blockedTools` 曾在包内 patch 与代码各有一份清单；新增 `hygiene` 配置时 schema 漏了 `.volatile()`，导致设置页/volatileKeys 断言不一致。
- **正确做法**：默认值/白名单/版本/词典单一来源；新增配置键依次检查 schema（含 `.volatile()`）、`resolveConfig` 的 options 白名单、`KNOWN_CONFIG_KEYS`、README/CHANGELOG/测试；allow-list 硬边界不能被 `blockedTools` 清空反向放开。
- **本次落地**：删除 patch 的 `blockedTools` 清单；`hygiene` 补 `.volatile()`；host 配置测试与 `27-config-reachability` 锁住。

## 教训 8：发布门禁要查「用户看得见的产物」，并且 `--remote --github` 才算完成

- **现象**：README 曾膨胀成版本史/验证日志；22 个仓库曾无 tag/About 过期；本轮合并后 tag `v4.0.0` 与 GitHub About 必须显式核对才完整。
- **正确做法**：README 只描述当前版本；每次发版同步版本号、CHANGELOG、annotated tag、推送、GitHub About；跑 `check-plugin-release --remote --github` 与 locale/toolname/client/lint 门禁；`git status` 必须干净并与远程一致。
- **本次落地**：4.0.0 已完成并推送（commit `b7be5f6`、tag `v4.0.0`）；本文件与 4.0.1 改动按同一流程交付。

## 据此对后续插件开发的固化

已同步到 `dsh-plugin-devkit/conventions.md` 的新章节（生命周期门禁与长期会话插件）以及
`skills/dsh-plugin-development/references/` 的复盘参考：把上面的判据做成动手前清单与反例；
后续涉及长期运行、门禁、清理/归档、预算与真实 Loader 验收的插件，按同一口径执行。

## 补充（4.0.2）：两个 ID 命名空间不等于一个 ID，拒绝路径测试不等于放行路径测试

- **现象**：真实会话 `session-b0c2f3fd` 里，L1 按任务书 `[task:task-1]` 用
  `commander_task_report` 提交了 `task_id=task-1/7/8/10/11`，但 `timeline_tasks` 标 `done` 时
  门禁按时间线 id `recon/doc-audit/...` 查报告，永远查不到；`gate-state` 只有团队 id，
  20 个时间线任务停在 `pending/active`、progress=0。同批 `timeline_tasks` 只因第一个 `done`
  被拒就整批未生效，而模型不知道要拆批重试，后续只重发了状态更新，已完成项一直留在 pending。
- **根因**：同一业务对象在官方团队任务板（`task-N`）与时间线（`recon/doc-audit`）各有一套 id；
  报告工具描述写「时间线/团队任务 id」含糊其辞，门禁只按调用处的那一种 id 查；团队任务的
  `Timeline: tree-…; tasks=…` 描述里其实有现成映射却没被使用。原有测试只覆盖「无报告 → 拒绝」，
  **没有一条用真实两套 id 走通「ready + verdict → 放行」**，所以 721 项测试全绿也没发现。
- **正确做法**：门禁在查报告/完成前，先按任务板任务描述解析 `Timeline: ... tasks=...`
  建立别名并合并 ready/verdict 后判定（4.0.2 已实现，`test/34` + `test/plugin.test` 正反覆盖）；
  同时让工具描述、协议与拒绝文案都明确两种 id 可互认。整批 atomic 的写操作，拒绝文案必须写
  「整批未生效 + 怎么拆批重试」，否则模型会以为部分成功。
- **一般化判据**：当系统里两个官方对象各有 id 且由文案互相引用时，**测试必须用两套真实 id
  交叉走一遍完整成功路径**；只有拒绝用例的测试不算覆盖门禁。此外，拒绝之后要观察模型是否能
  恢复（本次它没有，留下 0% 的假进度）。
- **该会话还有两个不是 ID bug 的现象**：① 单活动树约束下，数据导出主树一直未关闭，后续 Word
  交付/鸡冠选图/术语纠错三个无关项目被作为子树挂进同一棵树（20 任务、10 active、0 done，
  树标题仍是数据导出），进度语义被污染；需要产品决策——允许同一会话多棵独立活动树，或在
  单树约束下明确要求「新项目另开根会话/先收尾旧树」。② 模型把时间线任务的 title/description
  当作需求变更日志反复覆盖（15 次 `timeline_tasks`、13 次树快照，任务数只增不减），并因
  `timeline_tasks` 无 `blocked_by` 字段往 description 里塞「前置：…」；任务描述应保持简短，
  需求变更写文件/回复，依赖用 team_task 的 `blocked_by`。

## 仍需关注

1. 单棵活动 Timeline 树接近 500 任务的自动滚动/拆树（当前仅归档删除关闭树，不自动迁移活跃任务）。
2. 回放沙箱的 `cordis` preset 与 timeline bundle 自动装配（devkit 后续改进）。
3. 计划确认/验收报告持久化文件损坏时目前退回空状态（会重新拦一次，偏安全；可后续加修复命令）。

## 补充（4.0.3）：并行拆线不能靠用户提醒；一次建齐、一次确认

- **现象**：`session-3d5d5fac` 的历史会话侦察报告（12:06 产出）已列出四条剩余工作：1.9.38 发版、115
  分区全量、甲方 17 条规则能力补齐、GUI 目录读取 461.2s 独立缺陷。但指挥官把「继续任务」写成单个
  笼统的 `execute` 叶子交给唯一执行小组长 `continuation-lead`：发版后先做 F→D 临时数据切换，再做
  四目录审计/清理；规则线与 GUI 线直到 16:36 用户说「可以并发干的啊」才在 16:37 新增时间线任务、
  16:38 才派 `rules-lead` / `gui-dir-lead`。115 全线也到 16:34 用户贴出时间线并说「继续之前会话的
  任务啊」后才建 task-7 启动。
- **根因**：①侦察后没有按独立工作流拆任务，团队形状默认「1 条链 1 位统筹小组长」被扩大成「所有
  剩余工作 1 位小组长串行」；②用户的临时请求（D 盘切换、四目录清理）依次占用同一执行者，未把
  其它独立线并行派给可用小组长；③新增时间线叶子会改变计划签名，必须重新确认，而指挥官每次只
  增量加一两条任务，导致反复确认/等待；④早期另有模型/配置与 429 错误造成用户两次「继续任务」。
  全程没有活跃上限/累计额度/子代理容量拒绝样本（`maxActiveLeads=4`，实际同时执行小组长 1–2 位）。
- **正确做法**：侦察/读回结果后先列全部剩余工作，按「不同问题/交付物、不共享前置、写作用域不重叠」
  拆独立线（同一交付物的阶段/切片不算独立线，仍由一位统筹小组长扇出 L2）；每条独立线单独叶子 +
  团队任务 + 小组长，活跃预算内一次派发。新增并行叶子时本回合一次建齐，只用一次
  `ask_user_question` 确认，确认后立即派发，不等用户提醒。忙线（如清理/审计）不应长期占用可用
  小组长而让空闲额度空转。
- **落地**：4.0.3 常驻 section 增加「并行拆线」「一次确认」，团队形状口径明确「独立工作流各 1 位
  小组长」；`COMMANDER_PROTOCOL` 增加「并行拆分与一次确认」节；测试锁定这些短语并在时间线不可用时
  不点名 `timeline_*`。后续插件开发按同一口径写并行规则，避免“默认一个小组长”压过独立工作流拆分。

## 补充（5.0.2）：独立验收要两个不同报告者；字段预算与任务书映射要写进协议

- **现象 A（自查放行漏洞，代码缺陷）**：4.0.2 的别名合并让团队任务 id 与时间线 id 互通，但只校验
  「verdict 报告者 ≠ 执行 complete 的调用者」。`3d5d5fac` 中 `task-4`（1.9.38 发版验收）被错误映射
  到 `execute,accept`，verifier 同时提交了 `task-4` 的 `ready` 与 `verdict=pass`；若指挥官调用
  `timeline_tasks done` 标 `execute`/`accept`，actor 是 root，verifier ≠ root，旧逻辑会放行——尽管
  115 全量未开始、最终验收未做。根因：同一 verifier 连交 ready+verdict 被当成“执行者 ready +
  独立 verifier verdict”。修复（5.0.2）：ready 须带非空 reporter，且 verdict 报告者必须不同于
  至少一条有效 ready 报告者（与 actor 不同仍保留）；同一报告者连交两条被拒。`3d5d5fac` 的
  `task-4` 两条都来自 `cc729175`，修复后不再能解锁 `execute`/`accept`；`recon`（`task-1` ready 来自
  continuation-lead、verdict 来自 `cc729175`）仍能正常通过。**边界**：5.0.2 只封堵「同一报告者
  自查直接满足 ready+verdict」；若错误映射把其它任务的 ready（例如 `task-5` 的 `dir-audit-lead`
  ready）也挂到 `execute` 叶子，仍可与 `task-4` verifier 的 verdict 凑成不同报告者组合。代码无法
  从报告判断映射意图，所以同时要求任务书精确映射且执行叶子必须拆到可验收粒度；现存会话要由
  指挥官修正映射后再标 done。
- **现象 B（字段超长，协议缺预算）**：`3d5d5fac` 中 `note` 超 400 两次（seq582、867）、
  `description` 超 320 一次（seq620）；`b0c2f3fd` 也有 description 超 320。模型把整段验收报告
  复制进时间线字段，靠试错得知上限。修复：常驻协议、手册、README 显式写入 `description ≤320`、
  `note ≤400`，长报告写文件/回复正文，字段只留状态、下一步与证据路径。
- **现象 C（任务书映射写错）**：`3d5d5fac` 的 `task-2` 映射 `recon,accept`、`task-4` 映射
  `execute,accept`、`task-5` 映射 `temp-relocate,execute`（实际是 `dir-audit`），`temp-relocate`
  没有自己的团队任务，`dir-audit` 不在任何映射里；结果有的叶子永远结不清，有的总括叶子被
  子阶段验收报告误放行。修复：协议/手册要求每个团队任务只映射自己实际负责的叶子，验收任务
  只映射被验收的那个叶子、不得写 `accept`/总括/无关叶子；新增时间线叶子同步建团队任务。
- **教训归纳**：
  1. 别名合并只是把两套 id 接上，**不校验报告者角色**会把“验收任务的 ready”当成“执行任务的 ready”；
     独立验收的判据必须是「执行者 ready + 另一位 verifier pass」，不是“有 ready + 有 pass”。
  2. 门禁放宽（别名合并）后必须立刻回放**误放行方向**的反例；只测「合法组合能过」不够，要测
     「非法组合必须被拒」。本次新增测试直接复现 `task-4` 自查放行场景。
  3. 任何官方 schema 的字符上限都应写进模型可见协议，别让模型靠试错；长报告链接化。
  4. 任务书中的映射是机器读取的契约（`Timeline: …; tasks=…`），不是备注；每个叶子都要有
     正确映射的团队任务，否则门禁不是太严就是太松。
