## 5.8.2 — 2027-01-01

**补丁**：固化本轮 5.8.0–5.8.1 开发与发版教训：补齐 `client.js` 默认任务预设的同步脚本与 `--check` 门禁；修正 README 触发过程词门禁的措辞；`docs/lessons-learned.md` 新增第 13 节；版本 5.8.1 → 5.8.2。

- **双源同步脚本（`scripts/sync-client-presets.mjs`）**：从 `lib/presets.js` 的 `DEFAULT_TASK_PRESETS` 生成 `client.js` 对应块（默认写入；`--check` 只检查、漂移时退出 1 并打印修复命令）；`client.js` 注释改为指向该脚本；`package.json` 增加 `sync:presets` / `check:presets` 并把 `scripts/*.mjs` 纳入 `files`；`test/task-presets.test.mjs` 新增执行 `--check` 的门禁用例（验证脚本存在、npm scripts 存在且当前无漂移）。
- **README / 经验教训**：`README.md`「逐页版式实测」改为「逐页版式测量」（消除 `readme-process-narrative` 警告），开发与测试节补充同步/检查命令；`docs/lessons-learned.md` 新增第 13 节（「脚本注入」缺真实脚本、模板字面量反引号、任务预设目录 4000 字符预算、README 过程词、CHANGELOG 待填占位、CRLF/JSON 重排、沙箱首屏遮罩、最终状态再验一次）。
- **测试/验证**：全量 `node --test "test/**/*.test.mjs"`：**719 项通过 / 0 失败**；静态门禁（locale / tool-names / client-bundle / components / lint）与 `devkit_lint` 通过；`sync-client-presets.mjs --check` 通过；`check-plugin-release --remote --github` 通过且无过程词警告。

## 5.8.1 — 2027-01-01

**补丁**：把第二轮调研报告项目（`session-fe39cb9a-379e-4013-8793-351b8bbc4bac`，`report-work` 内部工作区 + 专属交付子目录）的新做法补进 `investigation-report` 技能与任务书模板：参照物解析与版式保真、内部/公开分离与脱敏回验、多轮复验+独立 auditor、冻结 TSV 与交付包计数校验、DOCX→官方转换两遍静态目录、脱敏误伤引文教训；同步协议、README、测试与证据映射。

- **技能与参考件（`skills/investigation-report/`）**：
  - `SKILL.md`：新增「参照物前置线（`reference-spec`）」（实测体裁/框架/版式，产出必须复刻/可适配/不要照搬与阈值，版式保真纳入验收，框架声明「由参照体例与材料重建」）、「内部工作区 vs 公开交付」（`report-work/*` 底稿/raw/验收记录不进公开包）、多轮验收与冻结链（主件→公开附件→终包，每轮 fail→修订→复验，单字修订也重算 zip/SHA/冻结）、专用子目录与既有无关文件不删改、DOCX→官方转换 + 两遍静态目录 + 逐页渲染；反例新增脱敏全局替换误伤引文、参照物只照封面/照搬生成器痕迹、交付根混放与只验主报告。
  - `references/evidence-and-sources.md`：新增 §1.1 参照物解析与版式实测（身份/可读性、逐页结构表、明文框架 vs 推断、必须复刻/可适配/不要照搬、阈值）；新增 §10 内部工作区与公开包分离、公开版改写、脱敏定向替换与直引回验。
  - `references/review-and-audit.md`：新增「参照物保真」审查项、多轮验收轮次安排、冻结 TSV 开始/结束核对、脱敏误伤引文按应修处理、终包/多轮 auditor 审计要点与反例。
  - `references/delivery-and-verification.md`：新增冻结清单 TSV（路径/bytes/SHA-256/mtime_ns）、多轮与单点修订（未变文件继承哈希、重打包/重算/重冻结）、专用子目录与既有文件、README 计数/字节数精确、字节级发布保留 mtime、`published-freeze` 与候选逐字节一致、两遍静态目录与 100% 文本一致、卫生扫描与脱敏防误伤、真实教训（脱敏误伤引文、交付根混放、只验主报告、单字修订不重打包）。
  - `references/report-structure-and-task-books.md`：新增参照物复刻型报告结构（分析框架沿用/声明、版式阈值、不要照搬）；版本构建加入两遍静态目录与逐页渲染；四线并行开工（reference-spec / content-framework / render-toolchain / acceptance-baseline + 多轮任务）示例与 `report-work/` 内部布局；新增 5.7–5.11 任务书模板（参照物解析、内容框架、排版工具链、验收基线、专用子目录发布）并补多轮验收与终包冻结要求。
- **证据映射 `docs/research-methodology-evidence-2.md`**：第二轮会话新做法的逐条证据映射（四线分工、参照物解析与版式保真、内部/公开分离与脱敏误伤引文、三轮复验与 auditor、冻结 TSV 与交付包校验、不应照抄项）。
- **接入与文档**：`lib/protocol.js` 常驻协议与手册补充参照物解析/内部公开分离/多轮复验/专属子目录要点；`README.md` 调研与评估报告节同步；`package.json` 5.8.0 → 5.8.1、locale 中英文描述更新；`docs/lessons-learned.md` 新增第 12 条。
- **测试**：`test/investigation-report.test.mjs` 新增第二轮实践断言（参照物解析/内部公开分离/多轮复验/冻结链/交付包校验/脱敏误伤引文）。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**718 项通过 / 0 失败**。
- 静态门禁：`check-plugin-locale`、`check-tool-names`、`check-client-bundle`、`check-plugin-components`、`check-plugin-lint` 通过；`devkit_lint` 扫描 127 个源文件 0 问题。
- 真实 Loader 回归（devkit web 沙箱 `commander-research-regress2`，安装 5.8.1）：`devkit_sandbox_compose` 9 行匹配；`e2e-preset-ui.mjs` 切「指挥者模式」发提示词 `ok: true`、`failures: []`，真实会话日志 `systemChars=13282` 含「参照物解析」「多轮复验」、工具表 12 个；模型调用 `skill({name:"investigation-report"})` 后，`tool/result` 含「参照物前置线」与 `mtime_ns`，回复 `SECOND_ROUND_OK`。沙箱已关闭并删除。

## 5.8.0 — 2026-12-31

**功能改造**：把真实会话 `session-1177b69a-24b4-421d-8be5-40643ef0b0fc`（`wu-da-investigation` 调查报告项目）沉淀的调研/取证/评估方法论固化为按需 skill `investigation-report`，并接入常驻协议、六段工作流 skill 索引、L1 角色块、任务预设岗位提示与 README/locale/client。

- **新增 skill `skills/investigation-report/`**：`SKILL.md` 与四份 references（证据与来源 / 审查与审计 / 交付与复核 / 报告结构与任务书模板）。核心判据：五阶段计划树（`source-baseline` → `evidence-probe` → `draft-report` → `independent-verify` → `final-delivery`）与写作用域隔离（`research/source`、`research/evidence`、`report`、`qa`、`audit`、`deliverables`）；用户假设拆成可检验命题、五类信息分开、A/B/C 证据等级与防通胀四规则（AI 生成内容最高 C 级）、S 码来源登记为唯一引注表并给本地编号 crosswalk、证据矩阵 / 时间线（含伪节点）/ 检索日志与访问限制；独立 verifier 先做独立原始材料基线（候选前不读撰写方目录）→ 冻结候选 SHA-256 → Tier A/B/C 对抗性审查 → 阻断 / 应修 / 建议 → `fail` → 定点修订 → 同一清单复验 → `pass`；按需派独立 auditor 审审查过程并给验证任务 verdict；候选冻结后只做非内容收尾，交付包含主 PDF / DOCX / MD + 脱敏证据包（散件 + zip）+ 交付说明 + `SHA256SUMS.txt`，最终交付件由 verifier 做哈希 / zip / 脱敏全量复核。
- **证据映射文档 `docs/research-methodology-evidence.md`**：方法论到会话与产物证据的逐条映射（五阶段与角色时序、证据学、审查协议、交付协议、报告结构、真实打回样本 V-01/02/03、T2-F1/2/3、PR-01~05、B-1/B-2、可复用判据 M1–M20 与不应照抄噪音项）。
- **接入（`lib/workflow.js` / `lib/protocol.js` / `lib/lead-role.js` / `lib/presets.js` / `client.js`）**：工作流 `WORKFLOW_SKILLS` 由 20 → 21 个方法 skill 并在阶段索引新增「调研报告（跨阶段按需）」；常驻协议新增一行调研报告任务路由（仍远低于 6000 字符预算），`COMMANDER_PROTOCOL` 新增「调研与评估报告」段（五叶子、独立基线、fail→复验、审计员、交付件复核）；L1 角色块提示按需加载该 skill；`project-lead` / `analyst` / `reviewer` / `writer` 岗位 persona 与 `investigation` 团队描述补调研方法要点（默认指挥官目录 3879 字符，仍 ≤4000 预算），`client.js` 内置 `DEFAULT_TASK_PRESETS` 由脚本按 `lib/presets.js` 重新同步。
- **README / 元信息**：新增「调研与评估报告」节与 verifier/auditor 角色说明、默认岗位与团队描述更新；`package.json` 5.7.2 → 5.8.0、locale 中英文描述更新；`docs/lessons-learned.md` 补调研方法论相关治理条目。
- **测试**：新增 `test/investigation-report.test.mjs`（frontmatter 合法、五阶段/写作用域、证据学、审查与审计、references 可达与非空壳、不硬编码个案专名、无工作量估算、协议/工作流/L1/任务预设/README 接入）；同步 `test/workflow.test.mjs`（21 个 skill 与索引标题）与相关计数注释。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**717 项通过 / 0 失败**。
- 静态门禁：`check-plugin-locale`、`check-tool-names`、`check-client-bundle`、`check-plugin-components`、`check-plugin-lint` 通过；`devkit_lint` 体检通过（扫描 127 个源文件 0 问题）。
- 真实 Loader 回归（devkit web 沙箱 `commander-research-regress`，安装本工作区 5.8.0）：`devkit_sandbox_compose` 合成配置 9 行匹配（`commander-mode` 行与 `preset-commander` 组件）；`e2e-preset-ui.mjs` 切「指挥者模式」发提示词 `ok: true`、`failures: []`，真实会话日志 `systemChars=13263` 含 `investigation-report` 与「独立原始材料基线」、工具表 12 个（含 `skill` / `subagent` / `team_task_*`）；第二轮在真实会话中调用 `skill({name:"investigation-report"})`，会话日志 `tool/call` 确认参数正确、`tool/result` 含「五阶段计划树」，模型回复 `SKILL_LOADED_OK`。沙箱已关闭并删除。

## 5.7.2 — 2026-12-28

**补丁**：适配 DSH 0.4.0-rc.1 —— 能力行随随附 `standard` 拍平并移除已删除的 workflow/workflowEngine 依赖，清理模型可见文本与门禁中的旧工具引用；设置卡迁移到 `plugins.row.config`；核对并测试 rc.1 团队默认值持久化语义。

- **能力行（`lib/capabilities.js`）**：删除 `delegation` group 与 `isolate.workflowEngine`，把 `tool-subagent-control` / `tool-subagent` / `tool-subagent-fork` 提升为三条顶层行（镜像 rc.1 `preset-standard` 同序）；移除已不存在的 `workflow-ptc` / `tool-workflow` 两行。`delegateMaxOutputTokens` 的 `agentOptions.maxTokens` 注入改到两个顶层 subagent 行。0.4.0-rc.1 `standard` 顶层 27 行，本包镜像 21 行；新增的 `progress-updates` 与 `planning` 有意不镜像（前者通用的「先报 1–2 句进度」会与指挥官汇报/收尾协议叠加，后者与「写清计划直接派发」协议冲突），理由写进 `cordis.patch.yml` 头部与测试。
- **模型可见文本与门禁清理**：`lib/guard.js` 移除 `COMMANDER_FORBIDDEN_DISPATCH`（其唯一成员 `workflow` 已不存在），通道硬门禁继续拦 `subagent_<id>` 与 `commander_worker_*`；拒绝文案、`lib/discipline.js`、`lib/team-model.js`、`lib/protocol.js`、`lib/commander-allowlist.js`、`lib/workflow.js`、`lib/attention-surface.js`、`lib/agent-utils.js`（`NEW_WORK_TOOLS` 去掉 `workflow`）、`executor.js`、`agent.js`、`lib/config.js`、`lib/write-scope.js` 与注释里对已移除 `workflow`/`ralph` 的引用全部清理；自有 skill 名（`project-dev-workflow`）与 `dsh-commander-mode/workflow` 组件保留。`test/commander-channels.test.mjs` 新增模型可见正文负向扫描。
- **设置卡槽位（`client.js`）**：从 `plugins.item` 迁移到官方 `plugins.row.config`，key 为 `dsh-commander-mode#commander-mode`；`TaskPresetsCard` 的 `summary`/`page` 视图支持保持不变。`test/24-client-bundle-hygiene.test.mjs` 与 `client-artwork.test.mjs` 更新断言。
- **团队默认值（`lib/team-mode.js` 与测试）**：核对 rc.1 `team-menu-default` —— 官方 `agent-team.defaultEnabled` 现为 volatile，菜单选择会持久化为新根默认值；本插件仍只按 preset 对当前指挥官根调 `setEnabled(agent, true)`，不改写 `defaultEnabled`，与官方默认处理器谁先谁后都只落一条 `team/mode`。新增 5 条模拟 rc.1 语义的接线测试（默认开/默认关/先开后官方幂等/菜单关闭后重开且不改全局默认/非指挥官根不受监听影响）。
- **其它核对**：`workspaceRegistry.archivedSessionIds` 在 rc.1 仍存在（`packages/workspace/workspace/src/index.ts`），`lib/startup-recovery.js` 的归档过滤无需改动；Interview 插件为 Host-only，不使用 `plugins.item`，无需迁移。
- **验证**：`node --test "test/**/*.test.mjs"` 全绿；rc.1 独立运行时（`dsh-v0.4.0-rc.1` 解压目录，隔离 `DSH_HOME` 临时 profile）`--dump-config` 无 `workflow`/`ralph` 引用、`preset-commander` 存在；真实 Loader 审计（临时探针调用 `agentPresets.compositionInventory()` / `acquireScope()`）显示 `commander` 25 个组合行全部 ACTIVE、`broken=null`、scope 工具 29 个（含 `subagent`/`subagent_fork`/`send_message` 与 `commander_task_report`，无 workflow/ralph 工具）。本机真实宿主仍为 0.3.0-rc.5，未改真实 profile/未重启；rc.1 插件页 UI 截图未执行，仅完成静态槽位契约与单测/真实 Loader 合成验证。
- **版本**：5.7.1 → 5.7.2（补丁档）。

## 5.7.1 — 2026-12-23

**补丁**：清掉 5.7.0 之后仍留在 `lib/protocol.js` 的三套 Legacy 协议实现/旧常量约 800 行及过时注释，补强协议防回退与预算接线测试，总结开发教训并同步到 `dsh-plugin-devkit` 规范/技能/审计脚本。

- **旧协议死代码删除（`lib/protocol.js`）**：删除 4.0 前遗留的 `renderCommanderSectionLegacy` / `LEGACY_COMMANDER_PROTOCOL` / `renderModeOpeningLegacy` 及仅它们使用的常量/helper、`PLAN_QUESTION_ID` / `PLAN_CONFIRM_LABEL` 导出；模块头与 `renderCommanderSection` 注释改为 5.7.x 现状（直接派发、主动并行、只有真歧义/取舍/高风险授权/BLOCKER 才问用户）。保留并继续被测试引用的规则常量（`USER_FACING_RULES` / `A2A_RULES` / `REBOOT_RESUME_RULES` / `PLAN_PROGRESS_RULES` / `TEAM_TASK_RULES`）。
- **过时注释**：`lib/timeline-source.js` 的已删 `commander_workflow`、`agent.js` 的「计划确认签名」注释、`test/branch-limit-gate.test.mjs` 的 `confirmPlan:false` 夹具同步清理。
- **防回退与预算测试**：`test/protocol.test.mjs` 对源码（去模块头后）断言旧渲染器/旧导出/旧确认短语不存在，并对所有导出渲染器做旧口径负向扫描，另锁默认预算值渲染（累计 16 / 活跃组长 6 / 时间线上限 30 / 任务板上限 30）；`test/plugin.test.mjs` 新增接线级用例「单回合 `send_message` 上限 24，新回合 `turn/start` 重置」（24 条放行、第 25 条拒绝、重置后恢复）。
- **经验总结**：新增 [`docs/lessons-learned.md`](./docs/lessons-learned.md)（汇总 4.0→5.7.x 十类反复教训与固化位置）；[`docs/retrospective-5.7.0.md`](./docs/retrospective-5.7.0.md) 补 5.7.1 清理记录与「对约定与门禁的反哺」。同步落点：`dsh-plugin-devkit` 1.30.0 的 `conventions.md` §19/§9 教训 10/§17.2/§18 更新、`skills/dsh-plugin-development/references/gates-and-parallelism.md`、`scripts/session-gate-audit.mjs` 与 `scripts/lib/plugin-release.mjs` 的 Git 环境清洗。
- **版本**：5.7.0 → 5.7.1（补丁档）。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**704 项通过 / 0 失败**；`check-plugin-lint` / locale / tool-names / client-bundle / release（打 tag 后含 `--remote --github`）通过。
- 真实 Loader 回归（devkit web 沙箱 `commander-regress2`，安装本工作区 5.7.1）：`e2e-preset-ui.mjs` 切「指挥者模式」真实发提示词并收到模型回复（`ok: true`、`failures: []`），系统提示（12,984 字符）仍含「直接派发（不要请用户确认计划）」「只要有 ≥2 条就立刻每条线单独建任务并派一位小组长并行推进」「计划确认不再作为门禁」，不含「一次确认」「用户确认前不要」「尚未获得用户确认」；工具表 12 个（与 allow-list 一致）。部署缺口（非插件失败）：web 沙箱模板未装时间线 bundle，工具表无 `timeline_*`。沙箱已关闭并删除。

## 5.7.0 — 2026-12-23

**功能改造**：取消「计划确认」派发门禁与字面确认循环；协议改为「自己安排好的直接派发」并强化主动并行拆线；修复活跃小组长预算把已空闲/退出组长长期计为活跃、任务板/消息预算压低并行度的机械瓶颈。

### 取证（真实指挥官会话）

- **频繁确认**：`session-b0c2f3fd` 共 120 次 `ask_user_question`，其中 78 次为 `commander-plan` 计划确认；`session-033b8a96` 11 次 ask 中 10 次计划确认；`session-3d5d5fac` 17/40、`session-63e55a6e` 17/40、`session-18cc82ce` 4/4。典型现场：`b0c2f3fd` 2026-12-18 03:05 用户自定义选择「诊断后直接把可行优化落地到LabelMe」不被字面识别，模型自述「仅为满足门禁字面要求」被迫再问一次；`033b8a96` 2026-12-22 15:38 用户说「你自己做一下验证……你自己安排，我睡觉去了」，15:40 仍因 `send_message` 被「计划尚未获得用户确认」拒绝而弹出「确认验证并合并」；`033b8a96` 多次新增计划叶子/清理/重建/重启后签名失效导致重新确认。
- **不主动并发**：`session-3d5d5fac` 2026-12-16 08:36 用户「可以并发干的啊」→ commander 新增 `rules-fix`、`gui-dir-fix` 两个并行叶子后，08:37 自述「新增 task 后 spawn 会被计划门禁拦下需你确认」，仍须再问「确认并行计划」；`session-b0c2f3fd` 2026-12-23 01:55 用户「多开小组长啊」后才补并行线，且又弹一次「多开小组长：并行派发」确认；同会话 2026-12-18 03:05 新线 `sam3-perf` 被「活跃小组长预算已满：当前活跃 4 位」拒绝，活跃名单里的 `doc-publisher` 早已退出——旧口径把 `agents.list()` 里所有历史直属下级（含 idle）都算活跃；`session-63e55a6e` 2026-12-19 06:17–06:26 连续 5 次被「本回合派发消息已达上限：已发 12 条 send_message」拦住多组长协调。

### 变更

- **移除计划确认门禁（`agent.js`）**：`evaluatePlanConfirmGate` / `planSignatureOf` / 后置确认记录删除，改为 `evaluatePlanTreeGate`——只保留「派发前必须已有计划树」这一条确定性约束（先 `timeline_tree` 建树、`timeline_tasks` 写清目标/验收/子任务）；建好树后直接派发，不再要求用户确认、不绑定计划结构签名，新增并行叶子/清理/重建/重启都不需重新确认。`gate-state.js` 不再持久化 `planApproval`（旧文件字段忽略），独立验收报告门禁不变。
- **旧确认请求门禁（`lib/guard.js`）**：新增 `evaluatePlanConfirmationAsk`——拦截模型仍用 `id: "commander-plan"` 发起的计划确认提问，直接返回可执行出路（建齐任务 → 直接 `subagent` / `send_message` 派发；真正决策问题 id 用具体主题）；在 `tools/pre-execute` 中先于「先排查再问用户」执行。`buildDenialReason` 第 1 步改为「计划写清后直接派发，不要请用户确认计划」。
- **配置（`lib/config.js` / `cordis.patch.yml`）**：`confirmPlan` 移入 `DEPRECATED_CONFIG_KEYS` 并从 schema/已知键/运行时 options 移除——旧 profile 里残留的 `confirmPlan: true` 仍被接受（只产生一条废弃告警）且不再阻塞派发；包内 patch 不再写该键。默认 `maxActiveLeads` 4 → 6，`maxOpenBoardTasks` 20 → 30，`MAX_DISPATCH_MESSAGES_PER_TURN` 12 → 24。
- **会话预算口径（`lib/session-budget.js`）**：`collectActiveLeadIds` 只统计 `status === 'running'`（或 `activity === 'running'`）的直属下级；已 idle/退出的组长不占活跃名额（仍可用 `send_message` 复用），拒因改为「当前正在运行 N 位」并说明空闲不占名额。`agent.js` 不再为活跃预算拉取任务板。
- **协议文本（`lib/protocol.js`）**：常驻 section 的「一次确认」改为「**直接派发（不要请用户确认计划）**」，并强化「**并行拆线**」——收到用户新问题/新需求或侦察结果后，只要有 ≥2 条互不依赖的独立工作流就立刻每条线单独建任务并派一位小组长并行（活跃上限内），独立 QA 可提前启动；开场章节删除「用 `ask_user_question` 让用户确认计划」「用户确认前不要 spawn/建板/派活」，改为「直接建小组长/派发」「用户已说清或说你自己安排/你决定/继续即视为已授权」；手册 `COMMANDER_PROTOCOL` 同步为「并行拆分与立即派发」「接单与规划（直接派发）」，并删除计划签名/重新确认口径；`ESCALATION_TRIGGERS`/`FLOW_STEPS` 同步。`lib/commander-allowlist.js` 拒因、`lib/presets.js` 项目负责人 persona（及 `client.js` 内置默认任务预设副本）同步为「计划/范围变化先报告指挥官」「明确目标与验收后直接派发」。常驻 section 仍 ≤6000 字符。
- **文档/元信息**：`README.md` 更新免确认派发、主动并行、活跃预算口径与配置表（`confirmPlan` 标为已废弃键）；`locale/zh.json`、`locale/en.json`、`package.json` description 同步；版本 5.6.1 → 5.7.0（功能改造档）。
- **测试**：更新 `test/config.test.mjs`、`test/protocol.test.mjs`、`test/plugin.test.mjs`、`test/34-v4.test.mjs`、`test/host.test.mjs`、`test/patch.test.mjs`、`test/guard-ask.test.mjs`；新增接线级断言「有计划树直接派发 / 新增叶子与重启不重确认 / 旧 commander-plan 拒绝 / 活跃预算只计 running、idle 不占名额、send_message 复用不受限」。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**701 项通过 / 0 失败**；静态门禁（locale / tool-names / client-bundle / release / lint）通过。
- 真实 Loader 回归（devkit web 沙箱 `commander-regress`，安装本工作区 5.7.0）：`e2e-preset-ui.mjs` 切到「指挥者模式」真实发提示词并收到模型回复（`ok: true`、`failures: []`）；读回 `request/header` 工具表 12 个（`ask_user_question` / `subagent` / `subagent_fork` / `send_message` / `team_task_create` / `team_task_get` / `team_task_list` / `team_task_update` / `list_agents` / `interrupt_agent` / `list_subagent_models` / `skill`），系统提示包含新协议「直接派发（不要请用户确认计划）」「只要有 ≥2 条就立刻每条线单独建任务并派一位小组长并行推进」「计划确认不再作为门禁」，不含旧口径「一次确认」「用户确认前不要」「尚未获得用户确认」。部署缺口：web 沙箱模板未装时间线 bundle，工具表无 `timeline_*`；真实 desktop profile 的 `timeline-experimental` 已启用且会话日志中存在 `timeline_*` 调用。
- 旧配置兼容真实 Loader 验证（devkit headless 沙箱 `commander-compat`，额外 patch 给 `commander-mode` 行写 `confirmPlan: true`）：启动并完成「只回复 COMPAT_OK」任务（stdout `COMPAT_OK`），配置被接受且不阻塞；`resolveConfig({ confirmPlan: true })` 单测确认只返回废弃告警并忽略该键。

## 5.6.1 — 2026-12-21

**补丁**：模型可见的 `session_resume_subagents` 拒因与 5.6.0 重启恢复语义对齐，并把该拒因移到通用 allow-list 之前——接线测试发现它原本永远不可达。

- **`agent.js` 拒因前置**：`session_resume_subagents` 不在指挥者 allow-list，旧顺序先被通用「指挥官只能安排任务」拦下；现在在 allow-list 判定前返回专属拒因，模型才能真正看到可执行出路。
- **拒因文案**：写清「启动扫描/首回合会自动唤醒被打断或持有未完成任务的离线下级；若没有可唤醒的下级但任务板仍有未完成任务，启动扫描会直接给你一条「宿主重启后自动恢复」提示，按提示继续即可；仍没被唤醒的用 `send_message` 补」。
- **测试（`test/32-user-facing-rules.test.mjs`）**：用真实 `apply()` + `tools/pre-execute` 监听器验证拒因返回（不是纯函数复刻），断言新语义与 `send_message` 通道存在、旧单通道措辞不再出现。
- **版本**：5.6.0 → 5.6.1（补丁档）。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**697 项通过 / 0 失败**（5.6.0 的 696 + 新增拒因接线 1）；`check-plugin-lint` / locale / tool-names / client-bundle / `check-plugin-release --remote --github` 通过。

## 5.6.0 — 2026-12-21

**功能改造**：启动扫描补齐「空闲指挥官根会话仍有未完成任务」场景，并修复仅存在任务 owner 候选时离线根被提前跳过的缺陷。

- **问题（12-21 09:09 重启）**：目标指挥官根会话的上一回合（turn 171）已于前一晚 `completed`，7 个直属下级全部 `completed`/离线；团队任务板仍有 `task-12`、`task-22` 两个 `pending` 且无 owner 的任务。官方 `session-auto-resume` 不恢复已 `completed` 的根回合；启动扫描只找「被打断」或「持有未完成任务 owner」的离线直属下级，没有发现可恢复对象就直接结束，根会话因此一直空闲到用户手动发「dsh重启，继续任务」。
- **历史证据**：12-19 16:00 → 12-21 04:43 期间实测 21 次下级自动唤醒均发生在根会话进入回合（官方续跑或用户手动消息）之后；没有一次由启动扫描先叫醒空闲根。另有多次重启是宿主 JS heap out of memory 崩溃，优雅关停快照未执行，根索引依靠 `turn/start` 登记。
- **启动投影读取（`lib/startup-recovery.js`）**：新增 `readDirectChildProjection`，一次 `observeSession` 同时读取 `subagentCatalog` 与 `agentTeam` 投影任务；`readDirectChildRows` 保持原返回值兼容。`readOpenBoardTasks` / `filterOpenBoardTasks` / `openOwnerIdsOf` 提供统一未完成任务筛选。
- **仅 owner 候选修复**：离线根没有被打断下级、但任务板仍有 `pending` / `in_progress` 任务 owner 时，不再在 `collectInterruptedChildIds` 为空时提前 `settled`；会解析根并通过 `agentTeams` 投影唤醒离线的 owner 下级。
- **空闲根自动恢复**：没有可恢复的离线下级（或候选下级投递失败）、任务板仍有未完成任务、且根最近回合为 `completed` 时，启动扫描用 `rootAgent.followup()` 注入一条 `source.kind = 'dsh-commander-mode'`、摘要「宿主重启后自动恢复」的提示（`buildRootAutoResumeText`，最多列出 5 项未完成任务并区分 owner/无 owner）。消息明确要求能继续就继续，只剩用户操作（UAC、登录、确认）就说明等待，不重复已完成工作。每个根每进程只注入一次（共享状态 `rootWoken`）；根 `running`、回合开放/被打断、`aborted` 或无法判断边界时不注入；`autoResumeOnRestart=false` 仍完全关闭。已成功唤醒下级时优先由下级回报触发根回合，不额外注入根提示；候选下级只是在排队等并发名额时也不抢在子级前唤醒根。
- **测试**：`test/startup-recovery.test.mjs` 新增投影读取、任务板/文本、回合边界、`wakeIdleRootAgent` 各分支、仅 owner 离线根恢复、空闲根 followup、根被打断不注入、无任务不冷启动根等用例；README 防漂移短语同步。
- **README**：更新重启恢复、`autoResumeOnRestart`、根索引登记时点（崩溃/强杀不执行优雅关停快照）说明；新增 `docs/retrospective-5.6.0.md` 记录取证、根因、修复与边界。
- **版本**：`package.json` 5.5.0 → 5.6.0（功能改造档）。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**696 项通过 / 0 失败**；`check-plugin-lint` / `check-plugin-locale` / `check-tool-names` / `check-client-bundle` 通过；`check-plugin-release --remote --github` 通过。
- 真实 Loader web 沙箱（`dsh-commander-mode@5.6.0` + 真实根日志 + 根索引）：
  - 空闲根场景：启动扫描在无根回合时向根写入 `user/message {source:{kind:'dsh-commander-mode',form:'notice',summary:'宿主重启后自动恢复'}}`，列出 task-12/task-22 未完成任务并进入 turn 189；模型调用因沙箱未装 `sub2api` provider 适配器以 `NO_ADAPTER` 结束（部署缺口，不是插件失败）。
  - 仅 owner 场景：复制真实离线下级日志后，owner 下级收到 `agent-message` 正文「宿主重启后自动恢复」并进入 turn 24；根随后收到 `subagent-settled` 通知进入 turn 190；同样止于沙箱 `NO_ADAPTER`。

## 5.5.0 — 2026-12-19

**功能改造**：根索引增加 apply / 优雅关停快照兜底，修复「preset 子行 `agent.js` 未重载时，重启后的启动扫描读不到根会话、无法自动唤醒下级」的漏恢复边界。

- **根索引快照（`lib/startup-recovery.js` / `index.js`）**：新增 `snapshotLiveCommanderRoots`——在顶层插件 apply（含热载）与优雅卸载清理时，通过 `agents.list()` 枚举当前在线根会话并登记到 `<stateDir>/restart-recovery-roots.json`，不再只依赖 preset 子行 `agent.js` 的 `turn/start` 监听。卸载时先快照根索引，再写 `restart-recovery-shutdown.json` 关停标记。
- **过滤规则**：跳过 `origin === 'subagent'`、带 `parentSession`、`delegationDepth > 0` 的委派会话；优先用 `agentPresets.presetForSession(session)` 的投影判断实际 preset（明确不是 `commander` 才跳过），投影服务缺失或抛错时按候选保守记录（宁可多扫，不漏）。
- **事故背景**：2026-12-19 重启后 `session-63e55a6e` 未自动恢复——它关停前最后一个根回合已 `completed`，官方 `session-auto-resume` 按 `wasInterrupted` 正确跳过（`session_auto_resume.json` 里的 `running` 标记是 stale marker）；5 个直属下级在 15:59:03 被中断，但旧宿主只热载了顶层 `index.js`，preset 子行 `agent.js` 仍是旧代码，根索引在关停前没有写入记录，新宿主启动扫描读不到该根会话。改为快照兜底后，即使子行监听未重载，只要顶层 `index.js` 在运行，apply/关停都能登记在线指挥官根；下次重启启动扫描即可恢复。详见 `docs/retrospective-5.5.0.md`。
- **测试（`test/startup-recovery.test.mjs`）**：新增在线根快照单测（只记录指挥官根、跳过 subagent/委派/其它预设、投影抛错保守记录、缺服务/非法 stateDir no-op）；index 接线用例补「卸载前删除根索引 → disposer 重新快照写入」断言；README 防漂移短语同步。
- **README**：更新重启恢复说明与「重启恢复根索引的登记时点」限制（`turn/start`、apply、优雅关停快照；从未产生根回合且未被快照覆盖的旧冷会话仍不在扫描范围）。
- **版本**：`package.json` 5.4.1 → 5.5.0（新增快照兜底行为，功能改造档）。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**687 项通过 / 0 失败**（5.4.1 的 686 + 1）。
- `check-plugin-lint` / `check-plugin-locale` / `check-tool-names` / `check-client-bundle` 全部通过；`check-plugin-release --remote --github` 通过。
- 复盘：`docs/retrospective-5.5.0.md`（含 63e55a6e 时间线证据、快重启覆盖边界、反例与关于约定自身）；配套 `dsh-plugin-devkit` 1.28.0 的 `devkit_fast_restart` 可达性预检拒绝 preset 子行动态模块并给出完整重启提示。

## 5.4.1 — 2026-12-18

**补丁**：5.4.0 复盘沉淀与文档收口——README 补充根索引登记时点限制，新增复盘文档与 README 防漂移测试；无运行时代码变更。

- **README**：`已知限制与边界` 新增「重启恢复根索引的登记时点」——根索引在指挥者根会话每次 `turn/start` 时登记；安装后尚未产生过根回合的旧会话不会被启动扫描主动恢复（产生一次根回合后进入索引；官方续跑或用户打开触发的首回合恢复仍在该回合生效）。
- **复盘文档**：新增 `docs/retrospective-5.4.0.md`，记录现象 → 根因 → 正确做法 → 反例 → 验收证据与「关于本约定自身」，并整理「跨进程 / 重启恢复类能力」可复用清单（先读官方标记过滤、启动入口不能只挂在下一事件、空读确认与退避、`aborted/parent` 与关停时间窗、目录 `mode` 过滤、合成会话夹具补齐 `subagent/descriptor` + `model/selection`、调试插桩收尾清理、CHANGELOG 占位文本门禁）。
- **测试（`test/startup-recovery.test.mjs`）**：新增 README 与当前恢复行为一致性断言（必须写清 `mode: 'continuable'`、`restart-recovery-shutdown.json`、`aborted + parent` 关停窗口、`restart-recovery-roots.json` 以及根索引登记时点限制）。
- **版本**：`package.json` 5.4.0 → 5.4.1；无 schema、默认预置数据或运行时代码变更。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**686 项通过 / 0 失败**（5.4.0 的 685 + README 防漂移 1）。
- `check-plugin-lint` / `check-plugin-locale` / `check-tool-names` / `check-client-bundle` 全部通过；`check-plugin-release --remote --github` 通过。

## 5.4.0 — 2026-12-18

**功能改造**：重启恢复升级为「宿主启动主动扫描 + 首回合空读确认重试」，并修复重启后首回合离线目录为空就消耗恢复名额、指挥官一个下级都没唤醒的问题。

- **启动主动恢复（`lib/startup-recovery.js` / `index.js`）**：宿主启动约 6 秒后读取 `<stateDir>/restart-recovery-roots.json` 中登记的近期指挥者根会话，对每个根会话观察一次 `subagentCatalog`；启动扫描不要求主会话先产生回合，也不要求官方 `session-auto-resume` 有运行标记（官方只标记主会话自己的回合，`origin: subagent` 下级按设计不标记）。根会话不在线时先探测被打断的下级，只有存在被打断候选才经 `sessionController.resolveAgent` 冷恢复根会话（包在 `agents.withoutInitiator` 内，避免仅为已完成下级冷启动根 Agent）；归档会话（`workspaceRegistry.archivedSessionIds`）跳过；同一状态目录同一进程用进程级锁保证只调度一个扫描控制器，定时器 `unref()` 并在卸载时清理。
- **首回合恢复修复（`agent.js`）**：`runRestartAutoResume` 不再在读到空目录/快照或服务未就绪时直接结束；空目录先等 1.5 秒二次确认，读取/通道未就绪按 900ms 起翻倍退避（上限 5 秒、共 5 次尝试），只有真正读到目录并处理完（或连续两次确认空）才结束本会话尝试；`autoResumeOnRestart=false` 时不占用每进程一次的名额。重试定时器在插件卸载时清理并归还共享 pending。
- **恢复判定口径**：只恢复 `mode: 'continuable'` 的可续做离线直属下级（`one-shot` / `external` / `unknown` 目录行过滤，避免 `NOT_RESUMABLE` 浪费探测与名额）；在保留 4.0「离线且持有 `pending`/`in_progress` 团队任务 owner」的基础上，新增「离线直属下级最近回合被重启打断」判据（`turn/start` 未闭合、`turn/end {kind:'interrupted'}`、`{kind:'aborted', reason:{kind:'disposed'}}`；`completed` 与用户主动 `aborted` 不算；`aborted/parent` 仅当 `turn/end.time` 在进程优雅卸载时写入的 `<stateDir>/restart-recovery-shutdown.json` 时间 ±5 分钟窗口内才算，以区分宿主关停取消与 `interrupt_agent` 主动中断）；最多探测 12 个最新子会话（每个 4 秒超时，失败按未打断）；任务板 owner 仍按 4.0 口径豁免探测。仍按 `subagents.capacityOf()` 剩余名额截断，经 `subagents.sendMessage` 投递续做正文。
- **共享状态与报告（`lib/restart-recovery.js` / `lib/startup-recovery.js`）**：把「已调度/进行中/已唤醒/在途/尝试次数/结果报告/上次优雅关停时间」统一到进程级 `globalThis[Symbol.for('dsh-commander-mode.restart-auto-resume.v1')]`，跨 `apply()` 实例与 HMR 共享；报告改为按根会话 id 存最近 64 条，启动扫描唤醒的结果可在根会话下一次运行时上下文（「重启自动恢复」段）看到。
- **测试**：新增 `test/startup-recovery.test.mjs`（18 项：根索引读写/裁剪/损坏降级、目录归一化、中断判定含 `aborted/parent` 窗口、优雅关停标记读写与损坏降级、可续做 mode 过滤、离线下级过滤、任务板 owner、中断探测上限与超时、恢复投递/报告/去重、退避、启动扫描定时器/空目录确认/失败轮次上限/开关关闭/停止清理/状态目录锁、`index.js` apply 接线与卸载写关停标记）；扩展 `test/restart-recovery-wiring.test.mjs`（首回合空目录后确认重试成功、连续两次空目录结束、只唤醒被打断的离线下级、`completed` 且无任务不唤醒、任务板 owner 兼容、`turn/start` 写入根索引）。
- **文档/版本**：README 更新「重启恢复」当前行为、`autoResumeOnRestart` / `stateDir` 说明与模块表；`package.json` 5.3.1 → 5.4.0。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**685 项通过 / 0 失败**（新增 23 项）。
- `check-plugin-lint.mjs`、`check-plugin-locale.mjs`、`check-tool-names.mjs`、`check-client-bundle.mjs` 全部通过；`check-plugin-release.mjs --remote --github` 见发版记录。
- 真实 Loader（web 沙箱，安装本工作区 5.4.0）：沙箱 DSH_HOME 预置一个指挥官根会话（最近回合 `completed`，无官方续跑标记）、一个 `origin: subagent` 的被中断子会话（含 `subagent/descriptor` 与 `model/selection`）及根索引；宿主启动后 6 秒启动扫描解析根会话、识别被打断子会话并调用 `subagents.sendMessage`，子会话日志出现 `turn/start`（turn 2）与 `user/message`（`source.kind: 'agent-message'`，正文含「（宿主重启后自动恢复）宿主重启把你这一轮打断了…」），全程无用户输入。另用临时探针插件的 `sessionController.prompt` 触发根会话 `turn/start`，真实 Loader 写出 `restart-recovery-roots.json`（含该根会话）。部署缺口：web 沙箱模板未装 sub2api provider 适配器，子会话随后模型调用以 `no adapter registered for provider "sub2api"` 结束——属沙箱部署缺口，唤醒消息与回合已真实产生。

## 5.3.1 — 2026-12-17

**补丁**：修复 README 职责描述用词以消除 release 过程叙述警告，并补充推理模板/覆盖/授权语义防回退测试（无运行时代码行为变化）。

- **README**：成员岗位 `reviewer` 的职责描述中「缺陷复现」改为同义「缺陷重现」，消除 `check-plugin-release.mjs` 对 commander README 的 `readme-process-narrative` 警告（该规则把「复现」视为过程叙述）；默认职位 `description`/`persona` 与运行时行为保持不变。
- **测试（`test/task-presets.test.mjs`）**：新增「README 与协议不再出现旧误导性路由/继承表述，并写明模板默认/可覆盖/授权/fork 语义」回归——对当前 `README.md`、`lib/protocol.js` 的推理说明行与 `lib/lead-role.js` 断言不再包含「模板未写路由时用当前模型路由」「不传 effort 则继承当前等级」「留空继承当前等级」，并包含「只是模板默认建议」「可按任务改写或覆盖」「三参数必须同传」「provider」「reasoning_effort」「`subagent_fork` 始终继承」「`list_subagent_models`」「allowedModels」等关键语义；既有目录渲染、L1 角色块、client hints、`allowedRoutes()` 接线与 capabilities 防回退测试保持不变。
- **版本**：`package.json` 5.3.0 → 5.3.1；无 schema、默认预置数据或运行时代码变更。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**662 项通过 / 0 失败**（原有 661 + 新增 1 项防回退测试）。
- `check-plugin-lint.mjs`、`check-plugin-locale.mjs`、`check-tool-names.mjs`、`check-client-bundle.mjs` 全部通过；`check-plugin-release.mjs --remote --github` 通过，且 commander README 的 `readme-process-narrative` 警告已消除（无新增 warning）。

## 5.3.0 — 2026-12-17

**功能改造**：默认任务预设压缩为「小项目最小可用集合」（职位 9→7、团队 7→4），并修正推理等级/模型路由的模板与覆盖指引（对齐官方 `subagentModelSelection` 授权语义）；README 一致性门禁与默认精简口径一并纳入本轮（5.2.4 未单独发布）。

- **职位压缩（`lib/presets.js`）**：保留 2 个负责人岗位 `project-lead` 项目负责人（xhigh）、`tech-lead` 技术负责人（high）；成员岗位 7→5：`engineer` 研发工程师（high）合并原 `operator` 职责（实现、修复、重构、自动化 + 部署、环境配置、数据整理备份、迁移清理、故障支持；先确认环境/回滚、批量数据先盘点留快照、结果可复核、不输出密码密钥，最小必要改动并自检）；`analyst` 调研分析师（high）不变；`reviewer` 质量审查员（high）合并原 `tester` 职责（独立审查/审计/验收 + 设计并执行测试、回归/E2E/真机验证、缺陷复现，按严重程度给可定位意见与明确结论，只审查/验证不擅自修改被验收对象、不放宽断言）；`writer` 文档工程师（low）不变；`intern` 实习生（打杂）（low）不变。默认成员 id `tester`/`operator` 不再存在。
- **团队压缩（`lib/presets.js`）**：7→4：`engineering-delivery` 工程交付团队（`tech-lead` + `engineer`/`reviewer`）、`investigation` 调研诊断团队（`project-lead` + `analyst`/`reviewer`/`writer`）、`ops-migration` 运维迁移团队（`tech-lead` + `engineer`/`intern`）、`docs-report` 文档报告团队（`project-lead` + `writer`/`intern`/`analyst`）；删除 `quality-acceptance`/`testing`/`cross-functional`；5 个成员岗位各跨恰好 2 个团队复用，2 个负责人岗位各负责 2 个团队；description 同步合并后的职责。
- **迁移（`lib/task-presets.js`）**：`LEGACY_SPECIALIST_ROLE_MAP` 更新 `tester`→`reviewer`、`ops-steward`→`engineer`（`implementer`→`engineer`、`researcher`→`analyst`、`reviewer`→`reviewer`、`doc-writer`→`writer` 保留）；多个旧条目映射到同一新职位时按 `normalizeTaskRoles` 去重保留第一个并 warn，未知 id 保留原名；默认团队按可用成员收窄（只保留至少一员的团队）。旧版显式保存的 `taskPresets` 保持原样不重写，可在设置页点「恢复预置任务预设」再保存切换。
- **推理等级与模型路由指引（`lib/task-presets.js` / `agent.js` / `lib/lead-role.js` / `lib/protocol.js`）**：明确职位的 `provider`/`model`/`reasoningEffort` 只是默认模板/建议、可按任务覆盖——指挥官可为小组长（L1）与团队配套子智能体（L2）配置/覆盖，L1 也可为自己派的 L2 配置；覆盖用 `subagent` 三参数同传 `provider`+`model`+`reasoning_effort`（只传 `provider`+`model` 而省略 effort 用所选模型默认等级，三参数都不传才继承父会话路由/等级或官方默认模型；仅传 effort 会被拒）；`subagent_fork` 始终继承不能覆盖。显式选路由前先用 `list_subagent_models` 查询当前授权模型与各模型支持的 effort 档位；官方开启「允许 Agent 为子智能体选择模型」时只能用 `allowedModels` 内的精确路由（父路由不在列表也会被 `MODEL_ROUTE_NOT_ALLOWED` 拒绝），未开启/服务缺失时显式路由只允许当前父路由或直接继承；不要猜未授权路由。`agent.js` 的 `commander:task-presets` 渲染尝试读取 `subagentModelSelection.allowedRoutes()`（try/catch，失败降级 undefined）并传给 `renderTaskPresetCatalog` 新可选参数 `allowedModels`，有授权路由时目录渲染「官方授权模型：…（用 `list_subagent_models` 查询各模型支持的推理档位；显式路由必须在授权列表内）」；删除旧「模板未写路由时用当前模型路由」「不传 effort 则继承当前等级」的错误/无条件说法，保留 L2 不注入目录。
- **capabilities 确认**：`lib/capabilities.js` 的 `tool-subagent` 保持 `{ provider:'spawn', toolName:'subagent', modelSelection:true, modelDiscovery:true, maxDepth:2 }`；`tool-subagent-fork` 保持不开 modelSelection（本轮不改配置，只新增回归断言防回退）。
- **客户端与词典（`client.js` / `locale/*.json`）**：内嵌 `DEFAULT_TASK_PRESETS` 由脚本从新 `lib/presets.js` 重新注入（与 Host 逐项同值）；中英词典更新 `roleSectionHint`、`fieldReasoningEffort`（模板建议值）、`fieldMaxTokens`（仅模板备注）、`hintProvider`、`hintModel`、`hintReasoningEffort`、`hintMaxTokens`（标注当前不传给运行时），说明模板默认值可覆盖、授权列表/三参数/fork 继承语义；`locale/*.json` settings 由 client 词典同步（85 键不变）。
- **README 与门禁**：任务预设章节更新为 2 负责人岗位 + 5 成员岗位 + 4 团队编制、合并职责与迁移说明、完整推理等级/路由覆盖与授权语义、默认精简口径（小项目最小可用集合、合并重叠岗位、模板精简）；新增「默认名单与 README 一致」回归（全部默认 role id/title 与 team id/title 及成员在 README 中；负向断言 README 不含 `tester`/`operator`/`文员`/`clerk` 与旧团队 `quality-acceptance`/`testing`/`cross-functional`），并保留默认指挥官目录完整可见 ≤ 4000 字符门禁（压缩后默认目录 **3401 字符**）。
- **版本**：`package.json` 5.2.3 → 5.3.0（5.2.4 未发布，与压缩改动合并为 5.3.0）；旧显式配置保持原样、恢复预置切换；package/locale meta 未列举旧岗位/团队名，无需改。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**661 项通过 / 0 失败**；`test/task-presets.test.mjs` 更新默认 7 职位（2 负责人 + 5 成员，精确 id/kind/等级/provider-model 空/非空字段、不含 tester/operator/clerk/文员）、engineer 部署/运维与 reviewer 测试验证合并职责关键词、默认 4 团队精确成员表与 5 成员岗位各跨 2 团队/2 负责人各负责 2 团队、旧 specialists 映射（tester→reviewer、ops-steward→engineer、重复保留第一个、未知保留）与收窄团队、旧显式 taskPresets 不重写、目录渲染/README 一致性/默认目录完整可见（3401/4000）/超预算截断/旧单数兼容、推理覆盖与授权语义（模板默认+可覆盖+三参数/fork/授权路由）、`allowedModels` 渲染、`subagentModelSelection.allowedRoutes()` 接线与降级、capabilities `modelSelection` 防回退、lead-role 接线与 client hints 语义回归；其余测试同步。
- `check-plugin-lint.mjs`、`check-plugin-locale.mjs`、`check-tool-names.mjs`、`check-client-bundle.mjs` 全部通过；`check-plugin-release.mjs --remote --github` 通过。
- 真实 Loader + UI 回归（web 沙箱 `commander-compress-regress`，装本包 5.3.0）：设置页显示「7 个职位（2 个负责人岗位 / 5 个成员岗位）」「4 个团队编制」，职位行 7 个（含研发工程师/调研分析师/质量审查员/文档工程师/实习生（打杂）），无 tester/operator 职位；团队展开 5 个候选复选框，默认勾选分别为 engineering-delivery `[engineer, reviewer]`、investigation `[analyst, reviewer, writer]`、ops-migration `[engineer, intern]`、docs-report `[writer, intern, analyst]`；展开职位可见 provider/model/reasoningEffort 可编辑且 hint 含模板/覆盖/授权语义；保存读回 profile `cordis.patch.yml` 验证 `subagents:` 数组与推理模板字段。截图经 `read_image` 检查，沙箱随后关闭销毁。

## 5.2.3 — 2026-12-17

**补丁**：默认成员岗位「文员（`clerk`）」替换为「实习生（打杂）」（`intern`），职责扩展为数据标注、文档处理与通用辅助；团队仍为 7 个，其余 8 个职位不变。

- **职位替换（`lib/presets.js`）**：移除 `clerk` 文员，新增 `intern` 实习生（打杂），`kind: 'subagent'`，`provider`/`model` 留空，`reasoningEffort: 'low'`（打杂/标注/文档处理属辅助事务，建议低推理等级，用户可在设置页改）。职责为通用辅助岗位（打杂）：数据标注、数据整理录入、工作文档处理、表格填写汇总、文件归档、资料检索与其他临时性支持任务，按明确规范交付并自检。岗位提示要求：承接辅助任务以任务书规则与样例为准，先确认输入/输出格式与验收标准；数据标注/录入/整理严格按规范逐项处理，保留原始数据、不臆测、不擅自改规则，抽样自检并记录数量与异常；处理工作文档/单据（收款单、报价单、对账单、台账、报表、汇总表等）先读清原件、保留原有格式与业务事实，优先用 `docx_*`/`xlsx_*`/`pptx_*`/`pdf_*` 等工具完成提取、录入、排版、校对、汇总、格式转换与归档（xlsx 公式重算验证、docx/pptx 渲染检查，复杂版式再用脚本并验证）；金额/字段逐项核对、缺项标注待确认、改稿按硬约束并核对新增与删除项；修改既有文档先备份或另存；清理临时文件、只交付指定格式、不泄露敏感信息；不确定或超出能力/权限先报告，不擅自扩大范围；与文档工程师（`writer`，负责撰写/编辑文档报告）分工。其余职位（`project-lead`、`tech-lead`、`engineer`、`analyst`、`reviewer`、`tester`、`operator`、`writer`）保持不变，默认职位库仍为 **2 个负责人岗位 + 7 个成员岗位**（共 9 个职位）。
- **团队编制**：`docs-report` 文档报告团队改为 `['writer','intern','analyst','reviewer']`（4 人，`description` 改为实习生（打杂）负责工作文档处理与归档等辅助工作）；`cross-functional` 综合项目组改为 `['engineer','analyst','reviewer','tester','operator','writer','intern']`（7 人，`description` 改为实习生（打杂）支持工作文档处理、数据整理等辅助工作）；其余 5 个团队（`engineering-delivery` / `investigation` / `quality-acceptance` / `testing` / `ops-migration`）不变。`intern` 跨 `docs-report` 与 `cross-functional` 复用，全部 7 个成员岗位均跨至少 2 个团队复用。
- **兼容与迁移**：`lib/task-presets.js` 的旧 `specialists` 映射表不涉及 `clerk`，保持不变；**用户显式保存的旧 `taskPresets`（含旧 `clerk` 配置）保持原样、不会被重写**，需要切到新版默认时在设置页点「恢复预置任务预设」再保存。`TASK_PRESET_CATALOG_BUDGET` 保持 4000（默认指挥官目录实测 **3641 字符**，完整可见无截断）。
- **客户端同源**：`client.js` 内嵌 `DEFAULT_TASK_PRESETS` 由脚本从新 `lib/presets.js` 重新注入（与 Host 逐项同值，防漂移测试与默认目录完整性门禁通过）；中英词典键不变（无需新增键）。
- **文档与清单**：README 任务预设章节更新为 `intern` 实习生（打杂）/low 及职责（数据标注、数据整理录入、工作文档处理、表格填写汇总、文件归档、资料检索、临时性支持），`docs-report` 与 `cross-functional` 成员清单同步为含 `intern`、不含 `clerk`，并移除「文员/clerk」描述；`package.json` version 5.2.2 → 5.2.3；package description/meta 与 `locale/*.json` meta 未提及 `clerk`，无需改动。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**655 项通过 / 0 失败**；`test/task-presets.test.mjs` 更新默认 9 职位（不含 `clerk`/文员、含 `intern`）、`intern` 的 title/kind/等级/provider-model/描述与 persona 关键词、`docs-report` 4 人与 `cross-functional` 7 人含 `intern`、全部 7 个成员岗位跨 ≥2 团队复用（`intern` 复用团队为 `docs-report`/`cross-functional`）、目录预算 4000 与默认目录完整可见门禁（3641 字符），其余规范/迁移/fork 回归保持通过。
- `check-plugin-lint.mjs`、`check-plugin-locale.mjs`、`check-tool-names.mjs`、`check-client-bundle.mjs` 全部通过；`check-plugin-release.mjs --remote --github` 通过。
- 真实 Loader + UI 回归（web 沙箱 `commander-intern-regress`，装本包 5.2.3）：进入「指挥官模式设置」显示「9 个职位（2 个负责人岗位 / 7 个成员岗位）」与「7 个团队编制」，职位行出现「实习生（打杂） 成员岗位 推理 low」且无「文员」职位；展开文档报告团队看到 7 个候选成员岗位复选框，默认勾选 `writer`/`intern`/`analyst`/`reviewer`（4 人）；展开综合项目组看到 7 个复选框且 7 个成员（含 `intern`）全部默认勾选；取消勾选 `operator` 并保存后读回沙箱 profile `cordis.patch.yml`，`docs-report` 与 `cross-functional` 的 `subagents:` 中含 `intern` 且不含 `clerk`。截图经 `read_image` 检查，沙箱随后关闭销毁。

## 5.2.2 — 2026-12-17

**补丁**：固化任务预设默认目录完整性门禁与默认精简口径（无运行时代码行为变更）。

- **测试（`test/task-presets.test.mjs`）**：新增「默认指挥官目录完整可见」回归——`renderTaskPresetCatalog(cloneDefaultTaskPresets(), { audience: 'commander' })` 必须包含全部 `DEFAULT_TASK_ROLES` 职位 id 与全部 `DEFAULT_TASK_TEAMS` 团队 id，不含「另有」/「未列出」截断提示，且长度 ≤ `TASK_PRESET_CATALOG_BUDGET`（4000；实测 3735 字符）。防止后续新增默认岗位/团队接近预算时被 `fitLines` 静默截断。
- **文档（`README.md`）**：任务预设章节补充当前设计口径——默认预置保持精简，面向常见软件交付与工作文档处理（2 个负责人岗位 + 7 个成员岗位 + 7 个团队编制）；不预置企业全职能岗位体系，不需要的职位/团队可在设置页增删。
- **版本**：`package.json` 5.2.1 → 5.2.2；无 schema、默认预置数据或运行时代码变化。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**655 项通过 / 0 失败**。
- `check-plugin-lint.mjs`、`check-plugin-locale.mjs`、`check-tool-names.mjs`、`check-client-bundle.mjs` 全部通过；`check-plugin-release.mjs --remote --github` 通过。

## 5.2.1 — 2026-12-17

**补丁**：默认职位库新增成员岗位「文员」（`clerk`），并加入文档报告团队与综合项目组。

- **新增职位（`lib/presets.js`）**：`clerk` 文员，`kind: 'subagent'`，`provider`/`model` 留空，`reasoningEffort: 'medium'`（处理表格/公式与格式核对，比 `writer` 的 `low` 略高）。职责为日常工作文档与单据处理：整理、录入、排版、校对、汇总与归档收款单、报价单、对账单、台账、报表等 Word/Excel/PPT/PDF 工作文档，按规范填表、核对金额与字段、转换格式并交付可编辑可打印的成品。岗位提示要求：先读清原文件与要求，保留原有格式/数据/业务语义；从口语化需求提取业务事实并结构化录入（主体、品名规格、数量、单价、日期、编号、合计及人民币大小写等），主动复算金额，缺项留空或标注待确认，编号与日期按授权生成；熟悉表单/明细表/合计行/签章栏/固定版式与打印约束；优先使用 `docx_*`/`xlsx_*`/`pptx_*`/`pdf_*` 等文档工具（xlsx 公式重算验证、docx/pptx 版式渲染检查，复杂版式再用脚本并验证，不手搓旁路），中文单据显式处理字体与版式、不随意增删装饰或说明；填写汇总后逐项核对；把改稿指令当硬约束、改后同时核对新增项与删除项；修改既有文档先备份或另存；交付前做内容回读、结构检查、渲染检查与反向缺项检查，清理临时文件，只交付用户指定格式；命名、版本与归档路径写清，不输出或泄露业务敏感信息。与 `writer`（文档工程师，负责撰写文档/报告/手册）分工，`clerk` 负责处理既有工作文档、单据表格、排版校对与归档。
- **团队编制**：`docs-report` 文档报告团队成员改为 `['writer','clerk','analyst','reviewer']`（4 人），`cross-functional` 综合项目组改为 `['engineer','analyst','reviewer','tester','operator','writer','clerk']`（7 人），两个团队 description 同步说明文员负责工作文档处理与归档；其余 5 个团队（`engineering-delivery` / `investigation` / `quality-acceptance` / `testing` / `ops-migration`）成员保持不变；`clerk` 跨 `docs-report` 与 `cross-functional` 两个团队复用。默认职位库变为 **2 个负责人岗位 + 7 个成员岗位**（共 9 个职位），schema 与 5.2.0 保持兼容，`TASK_PRESET_CATALOG_BUDGET` 保持 4000（默认目录 3735 字符）。
- **客户端同源**：`client.js` 内嵌 `DEFAULT_TASK_PRESETS` 由脚本从新 `lib/presets.js` 重新注入（与 Host 逐项同值，现有防漂移测试通过）；中英词典键不变（无需新增键）。
- **文档**：README 任务预设章节更新为 2 负责人岗位 + 7 成员岗位（列出 `clerk` 文员/medium 与收款单、报价单、对账单、台账、汇总表、报告排版归档等示例），并更新 `docs-report` 与 `cross-functional` 的成员清单。未改动 `TASK_PRESET_CATALOG_BUDGET` 与职位/团队 schema。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**654 项通过 / 0 失败**；`test/task-presets.test.mjs` 更新默认 9 职位（2 负责人 + 7 成员）/7 团队精确成员表（`docs-report` 4 人、`cross-functional` 7 人）、全部 7 个成员岗位均跨至少 2 个团队复用、`clerk` 复用团队为 `docs-report`/`cross-functional`、目录预算 4000 与渲染行格式断言，并新增 `clerk` 的 title/等级/职责关键词（含单据、金额、收款单、报价单、对账单、台账、报表、口语化、人民币大小写、签章栏、反向缺项检查、临时文件、只交付用户指定格式等）及与 `writer` 分工回归；旧单数兼容/规范化/迁移映射/fork 文案回归保持通过。
- `check-plugin-lint.mjs`、`check-plugin-locale.mjs`、`check-tool-names.mjs`、`check-client-bundle.mjs` 全部通过；`check-plugin-release.mjs --remote --github` 通过。
- 真实 Loader + UI 回归（web 沙箱 `commander-clerk-regress`，装本包 5.2.1）：进入「指挥官模式设置」显示「9 个职位（2 个负责人岗位 / 7 个成员岗位）」与「7 个团队编制」，职位行出现「文员 成员岗位 推理 medium」；展开文档报告团队看到 7 个成员岗位复选框选项，其中默认勾选 `writer`/`clerk`/`analyst`/`reviewer`（4 人）；展开综合项目组看到 7 个复选框且 7 个成员（含 `clerk`）全部默认勾选；编辑取消勾选 `operator` 并保存后读回沙箱 profile `cordis.patch.yml`，`cross-functional` 的 `subagents:` 数组落盘为 `[engineer, analyst, reviewer, tester, writer, clerk]`，`clerk` 位于其中。截图经 `read_image` 检查，沙箱随后关闭销毁。

## 5.2.0 — 2026-12-17

**功能改造**：默认任务预设从「任务型角色 + 固定任务团队」泛化为「通用职位库 + 团队编制」——职位是跨团队复用的通用能力/职责单元，团队是按任务由负责人岗位 + 成员岗位组成的编制；schema 与 5.1.0 保持兼容（Role 仍 `kind: lead|subagent`，Team 仍 `lead` + `subagents: string[]`，旧单数 `subagent` 仍兼容）。

- **默认职位库（`lib/presets.js`，8 个：2 负责人岗位 + 6 成员岗位，`provider`/`model` 留空）**：
  - 负责人岗位：`project-lead` 项目负责人（xhigh，通用负责人：对齐目标与验收、拆解分工、推进节奏、汇总交付与汇报，不越权替成员执行）；`tech-lead` 技术负责人（high，方案设计/架构与技术选型/关键实现把关/质量与技术风险评审，可担任技术团队负责人）。
  - 成员岗位：`engineer` 研发工程师（high）、`analyst` 调研分析师（high）、`reviewer` 质量审查员（high）、`tester` 测试工程师（medium）、`operator` 运维工程师（medium）、`writer` 文档工程师（low）。
  - 每个职位保留 `id/title/kind/provider/model/description/persona/reasoningEffort`；`kind` 表示运行时派出层级（负责人岗位由指挥官派出、成员岗位由负责人派 L2），不是固定职级。
- **默认团队编制（`lib/presets.js`，7 个，保留原 6 个 id/title 并新增 `cross-functional`）**：
  - `engineering-delivery` 工程交付团队：`tech-lead` + `engineer`/`tester`/`reviewer`
  - `investigation` 调研诊断团队：`project-lead` + `analyst`/`reviewer`/`writer`
  - `quality-acceptance` 质量验收团队：`project-lead` + `reviewer`/`tester`
  - `testing` 测试验证团队：`tech-lead` + `tester`/`engineer`
  - `ops-migration` 运维迁移团队：`project-lead` + `operator`/`analyst`/`writer`
  - `docs-report` 文档报告团队：`project-lead` + `writer`/`analyst`/`reviewer`
  - `cross-functional` 综合项目组：`project-lead` + `engineer`/`analyst`/`reviewer`/`tester`/`operator`/`writer`（6 个成员岗位，按任务组合各类专业岗位）
  - 6 个成员岗位均跨至少 2 个团队复用；`cloneDefaultTaskPresets()` 深拷贝 `subagents`。
- **旧配置迁移（`lib/task-presets.js`）**：`migrateLegacySpecialists` 新增旧出厂成员 id → 新职位 id 映射：`implementer`→`engineer`、`researcher`→`analyst`、`reviewer`→`reviewer`、`tester`→`tester`、`ops-steward`→`operator`、`doc-writer`→`writer`；保留原 `provider/model/description/persona`，`title` 为空时回落新职位默认 title，`kind` 为 `subagent`；未知旧 id 保持原名并回落 id。随后按可用成员岗位收窄默认团队编制的成员，至少保留一员的团队（只有一个 `implementer` 时保留 `engineering-delivery`、`testing`、`cross-functional`，成员均为 `engineer`）。**旧版显式保存的 `taskPresets` 保持原样、不自动重写**；需要切到新版时在设置页点「恢复预置任务预设」再保存。
- **目录渲染（`lib/task-presets.js`）**：标题改为 `## 任务预设（职位库 + 团队编制；模板可调整，没有合适的就自己搓）`；分段为 `### 团队编制（负责人岗位 + 成员岗位）`、`### 负责人岗位`、`### 成员岗位`（L1 为 `### 成员岗位（供你派 L2 使用）`）；团队行改为 `负责人=\`lead\` + 成员=\`id1\`、\`id2\` — desc`；用法说明改为优先匹配团队编制、从职位库选负责人/成员岗位、同一职位跨团队复用、按任务改写而非新增专属职位；保留 `subagent` 接收 provider/model/reasoning_effort 覆盖、`subagent_fork` 始终继承的能力文案。默认指挥官目录 3062 字符（预算 4000）。
- **设置页与词典（`client.js` / `locale/zh.json` / `locale/en.json`）**：内嵌默认值由脚本从新 `DEFAULT_TASK_PRESETS` 重新注入（与 Host 逐项同值）；中英 85 键词典改为「职位 / 团队编制」语义——`roleSectionTitle` `任务预设职位` / `Task preset positions`，`teamSectionTitle` `任务预设团队编制` / `Task preset team lineups`，`kindLead`/`kindSubagent` `负责人岗位`/`成员岗位`（`Lead position`/`Team member`），`fieldKind` 岗位层级，`fieldLead` 负责人岗位，`fieldSubagents` 成员岗位（可多选），并说明负责人岗位/成员岗位是运行时派出层级、同一职位可跨团队复用；`locale/*.json` 的 `settings` 段由 client 词典同步、`meta.description` 同步提及职位库 + 团队编制。逻辑保持 team `lead` select + `subagents` checks。
- **文档**：README 任务预设章节改为「通用职位库 + 团队编制」概念、8 个默认职位与 7 个团队编制清单、`subagents` 数组与旧单数兼容、`specialists` 迁移映射、旧保存 `taskPresets` 保持原样与恢复预置说明；`lib/config.js`/`lib/protocol.js`/`agent.js` 注释与措辞同步；`package.json` description 与 `version` 5.2.0、locale meta 同步更新。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**653 项通过 / 0 失败**；`test/task-presets.test.mjs` 更新/新增：默认 2 负责人岗位 + 6 成员岗位、7 团队编制精确成员表与 `cross-functional`、成员岗位跨团队复用 ≥2、等级档位、目录标题/分段/行格式与预算、旧单数团队数据渲染兼容、旧 specialists 映射/保留字段/title 回落/未知 id 保留、旧 specialists 收窄团队编制、旧显式保存 taskPresets 不重写、客户端 `checks` 解析与「职位/团队编制」中英词典语义回归；`test/settings-limits.test.mjs` 更新小节标题与岗位层级标签断言。
- `check-plugin-lint.mjs`（124 个源文件，0 问题）、`check-plugin-locale.mjs`、`check-tool-names.mjs`、`check-client-bundle.mjs` 全部通过（提交后复核）。
- 真实 Loader + UI 回归（web 沙箱 `commander-positions-regress`，装本包 5.2.0，client half 进入页面 manifest、控制台错误 0）：进入「指挥官模式设置」显示 **8 个职位（2 个负责人岗位 / 6 个成员岗位）** 与 **7 个团队编制**；职位行分别带「负责人岗位/成员岗位」标签（项目负责人 xhigh、技术负责人 high、研发工程师 high、调研分析师 high、质量审查员 high、测试工程师 medium、运维工程师 medium、文档工程师 low）；展开工程交付团队看到 6 个成员岗位复选框，默认勾选 `engineer` / `reviewer` / `tester`；展开综合项目组看到 6 个复选框全部默认勾选；取消勾选 `operator` 并保存 → 页面提示「已保存。下一次请求按新任务预设生效，无需重启。」，综合项目组摘要变为「项目负责人 + 研发工程师 + 调研分析师 + 质量审查员 + 测试工程师 + 文档工程师」；读回沙箱 profile `cordis.patch.yml`：7 个团队均为 `subagents:` 数组，`cross-functional` 落盘 `[engineer, analyst, reviewer, tester, writer]`，工程交付团队保持 `[engineer, tester, reviewer]`。截图经 `read_image` 检查（沙箱随后关闭销毁）。

## 5.1.0 — 2026-12-17

**功能改造**：任务预设团队支持多个配套子智能体（`subagent` 单值 → `subagents` 数组，旧配置自动兼容迁移）。

- **默认团队多子智能体**：`lib/presets.js` 六个出厂团队改为 `{ lead, subagents: [...] }`，每个团队 2–3 个子智能体——`engineering-delivery` = `implementer` + `tester` + `reviewer`、`investigation` = `researcher` + `doc-writer`、`quality-acceptance` = `reviewer` + `tester`、`testing` = `tester` + `implementer`、`ops-migration` = `ops-steward` + `researcher` + `doc-writer`、`docs-report` = `doc-writer` + `researcher`；`cloneDefaultTaskPresets()` 深拷贝 `subagents` 数组，默认数据冻结。
- **Schema 与规范化**：`lib/config.js` 的 `TaskTeamSchema` 字段 `subagent` → `subagents: z.array(z.string()).required()`；`lib/task-presets.js` 的 `normalizeTaskTeams` 保留至少一个且全部为 `subagent` 角色的成员、对重复成员去重、跳过空数组/空白成员/非法引用/lead 指向错误并 warn；兼容旧单数 `subagent: string` 自动转为单元素 `subagents` 数组，输出不再保留单数字段。`migrateLegacySpecialists` 按旧 `specialists` 可用角色收窄出厂团队成员并保留至少有一个成员的团队（旧配置只有 `implementer` 时，`engineering-delivery` 与 `testing` 均自适应为仅 `implementer`）。目录渲染显示 `小组长=\`lead\` + 子智能体=\`a\`、\`b\``，并兼容旧单数团队数据渲染；`COMMANDER_USAGE` 改为「一个或多个配套子智能体」。
- **设置页 UI 多选**：`client.js` 的团队字段改为 `subagents`，新增 `kind: 'checks'` 复选框多选控件（`wide: true`、`optionsKey: 'subagentOptions'`）；`toTeamDraft` 兼容旧单数 `subagent`，`toTaskPresets` 输出 `subagents` 数组；`validateTaskPresets` 要求至少一个成员、无重复、全部存在且 `kind=subagent`；`resolveFieldSpec` 同时支持 `select` / `checks`，缺 `options` 报 `choice field "<field>" has no options`；团队行摘要显示多个成员；`locale/*.json` 与内置中英词典同步为 85 键（`hintSubagents` / `fieldSubagents` / `teamMembership` 等）。
- **文档**：README 任务预设章节更新为多子智能体团队、`subagents` 数组与旧单数兼容说明。

### 验证

- 全量 `node --test "test/**/*.test.mjs"`：**651 项通过 / 0 失败**；`test/host.test.mjs` 更新 `TaskTeamSchema` 字段集；`test/task-presets.test.mjs` 新增/更新默认团队多子智能体（每个团队 ≥2 个、引用有效且不重复、无旧单数字段）、normalize 多子智能体/旧单数兼容/去重/空数组/非法引用/lead 错误 warn、legacy specialists 收窄迁移、render 多子智能体与旧单数兼容、客户端 `checks` 字段 options 解析与中英词典回归。
- `check-plugin-lint.mjs`（124 个源文件，0 问题）、`check-plugin-locale.mjs`、`check-tool-names.mjs`、`check-client-bundle.mjs` 全部通过。
- 真实 Loader + UI 回归（web 沙箱 `commander-multi-subagent-regress`，装本包 5.1.0）：打开插件页 → 进入「指挥官模式设置」→ 展开「工程交付团队」→ 界面渲染 6 个 `input[type=checkbox]`（子智能体角色），默认勾选 `implementer` / `reviewer` / `tester`；取消 `reviewer`、勾选 `doc-writer` 并保存 → 页面提示「已保存。下一次请求按新任务预设生效，无需重启。」，团队摘要变为「工程交付小组长 + 实现与修复 + 测试验证 + 文档编写」；读回沙箱 profile `cordis.patch.yml` 落盘 `subagents: [implementer, tester, doc-writer]`（其余团队也均为 `subagents:` 数组）。截图见交付记录。

## 5.0.4 — 2026-12-17

**补丁**：适配 DSH 0.3.0-rc.3 默认开启 CUA（`ui-cua`）后的指挥者工具面 / 提示词面与授权限制。

- **root 过滤 CUA 指引**：`lib/attention-surface.js` 的 `transformCommanderPresentation` 新增 `dropCua`（默认 `true`）与 `COMMANDER_DENIED_PROMPT_PREFIXES = ['computer-use:']`，按前缀摘掉 root 的 `computer-use:dsh-cua` section 与 `computer-use:*` context；`installPromptSurface` 传 `dropCua: !delegate`，小组长 / 子智能体保留。`COMMANDER_KEEP_TOOLS` / `COMMANDER_ALLOWED_TOOLS` 未变，root 调用 `cua` / `cua_run_code` 仍由 `tools/pre-execute` 的 allow-list 硬拒。
- **执行者保留 CUA**：`EXECUTOR_KEEP_TOOLS` 加入 `cua_run_code` 与 `cua`（非 `ptc` 预设的工具及 `agentPreset` 改指向本预设或设为 `false` 时的原始工具）；未改保留前缀。
- **修 `hiddenForExecutor`**：`executor.js` 改为显式传 `keep: EXECUTOR_KEEP_TOOLS, keepPrefixes: EXECUTOR_KEEP_PREFIXES`。原实现未传 `keep`，默认使用指挥官清单且只保留 `subagent_` 前缀，会把 `read` / `write` / `pwsh` / `cua_run_code` 等执行工具判成隐藏。该导出无调用点但保留导出契约，并补测试钉住正确行为。
- **文档与注释**：README 补充 CUA 已知限制——`cua_run_code` 由运行时直接注册在 Agent 自身作用域层，`tools.restrict` 无法从 root 工具表摘掉其 schema（请求里可能仍列出，但 pre-execute 必拒）；root 的 `computer-use:*` 系统提示段已过滤。委派子代理不能发起 CUA 应用 / 系统输入授权（`APP_APPROVAL_UNAVAILABLE` / `SYSTEM_INPUT_UNAVAILABLE`），新应用需先在非委派会话中选「Always allow」持久授权，或由用户在 profile 关闭 `ui-cua.enabled`；不要把 root 加进 allow-list 作为绕过。CUA 的 30 秒审批超时与首次使用提示只对能触发卡片的非委派根 Agent 生效。同步把 `cordis.patch.yml`、`lib/capabilities.js`、`executor.js` 过期的 rc.1 / rc.2 核对注释更新到 DSH 0.3.0-rc.3。
- **测试**：`test/attention-surface.test.mjs` 新增 root 丢弃 / delegated 保留 `computer-use:*`、执行者保留 `cua_run_code` / `cua`、`hiddenForExecutor` 正确性断言；`test/34-v4.test.mjs` 与 `test/plugin.test.mjs` 扩展 root 拒绝与 teammate 放行断言。全量 `node --test "test/**/*.test.mjs"`：**650 项通过 / 0 失败**；`devkit_lint` 通过（124 个源文件，0 问题）。

### 经验教训

- **现象**：rc.3 默认开启 CUA 后 root 工具表仍出现 `cua_run_code`，且 system prompt 仍收到 CUA 操作指引。**根因**：CUA 用 `createScope(agent.ctx, agent)` 把工具注册在 Agent 自身作用域层，`tools.restrict({ deny })` 只约束 inherited 工具，own-layer 的注册与 include 豁免；其 guidance section 名 `computer-use:dsh-cua` 不带 `tool:` 前缀，`shouldDropToolSection` 也识别不出来。**正确做法**：先读运行时源码确认工具归属层与 section 命名，再由 pre-execute allow-list 做执行期硬拒、在 prompt 层按 `computer-use:` 前缀过滤 root 指引，执行者清单显式保留 CUA。**反例**：以为把名字写进 deny 名单就能从工具表隐藏，或只在 mock ctx 单测里验证。
- **现象**：`executor.js` 的 `hiddenForExecutor` 会把 `read` / `write` / `pwsh` / `cua` 等执行工具都判成隐藏。**根因**：`computeHiddenTools` 的 `keep` 默认是指挥者清单，调用未显式传 `keep`，只传了 `['subagent_']` 前缀。**正确做法**：每个角色显式传同一份 `EXECUTOR_KEEP_TOOLS` / `EXECUTOR_KEEP_PREFIXES` 单一来源，并加反证测试钉住。**反例**：导出无调用点的测试辅助函数后不测它，或只断言保留清单子集。
- **现象**：委派子代理调用 CUA 新应用授权直接得到 `APP_APPROVAL_UNAVAILABLE`，而指挥官又被 allow-list 禁止调用 `cua_run_code`，形成授权死结。**根因**：CUA 只接受非委派根 Agent 发起应用 / 系统输入授权；子代理沿用根会话授权，但不能请求新授权。**正确做法**：在已知限制写清需先在非委派会话「Always allow」持久授权（或在 profile 关闭 `ui-cua.enabled`），不要把 root 加进 allow-list；**反例**：为了“让桌面能用”放开 root 调 `cua_run_code`，直接破坏“不执行”硬边界。

## 5.0.3 — 2026-12-16

**补丁**：按 5.0 改造复盘收尾：移除已废弃的 specialist 预设生成器，并把真实 UI 崩溃与文案能力不符钉成回归测试。

- 删除 `lib/capabilities.js` 的 `specialistPresetPlugins()`（一次性专家通道已移除，无调用方）及对应旧测试；`test/delegate-output-budget.test.mjs` 只保留现行 delegation 行契约。
- `client.js` 抽出 `resolveFieldSpec()` / `resolveFields()`：所有 select 字段先解析 `optionsKey → options`，缺失时抛出带字段名的错误；修复 5.0.0 真实 UI 中角色展开时 `spec.options.map` 的崩溃路径。
- `test/task-presets.test.mjs` 新增 2 项回归：① 客户端所有 select 字段必须经 `resolveFields` 解析出 `options` 数组，缺 options 必须抛出可定位错误；② 任务预设目录/协议只让 `subagent` 接收 provider/model/reasoning_effort 覆盖，`subagent_fork` 只继承父会话等级。
- 全量 `node --test "test/**/*.test.mjs"`：**649 项通过 / 0 失败**；`devkit_lint` 0 问题。

## 5.0.2 — 2026-12-16

**补丁**：按 `session-3d5d5fac` 与 `session-b0c2f3fd` 复盘，加固独立验收与时间线字段/映射契约。

- **独立报告者门禁**：`lib/task-report.js` 的完成判定在原有「verdict 报告者 ≠ 执行 complete 调用者」基础上，要求 verdict 报告者还必须不同于至少一条有效 `ready` 报告者；`ready` 必须带非空 `reporterSessionId`。同一 verifier 自己连交 `ready`+`verdict` 不再算独立验收——修复 4.0.2 别名合并后的剩余漏洞：`3d5d5fac` 中 `task-4` 映射到 `execute,accept`，verifier 的 ready+verdict 原本会让 `execute`/`accept` 被误放行；现在同一报告者两条会被拒。**边界**：别名合并仍按任务书的 `tasks=` 映射收集报告；若任务书把其它任务的 ready 也错误映射到同一叶子，仍可能凑成不同报告者组合。因此同时补精确映射规则（验收任务不得映射总括/无关叶子）——门禁只能校验报告者不同，无法自动判断映射意图是否错误。拒绝原文与 `commander_task_report` 工具描述同步说明两个报告者必须不同会话。
- **协议补字段预算与精确映射**：常驻协议/手册/README 新增 `timeline_tasks` 的 `description ≤320`、`note ≤400`，长验收报告写文件而非塞进 note；每个团队任务的 `Timeline: …; tasks=…` 只映射实际执行/验收的叶子，验收任务不得把 `accept`/总括叶子/无关叶子写进映射，新增时间线叶子同步建对应团队任务。真实会话因此类超长被拒 4 次（3d5d5fac 3 次、b0c2 1 次），并出现 `temp-relocate` 无团队任务、`dir-audit` 不在任何映射等问题。
- 测试新增：同一 verifier 连交 ready+verdict 拒绝、执行者补 ready 后放行、缺 reporter 的 ready 拒绝；协议断言字段预算/精确映射/不同报告者，覆盖 timeline 不可用分支。全量 651/651（基于 5.0.1 并合入本补丁）；`devkit_lint` 0 错 0 警；locale/toolname/client 门禁绿。
- 复盘与 README 同步；devkit 同步固化验收/字段/映射教训。

## 5.0.1 — 2026-12-16

**补丁**：修正任务预设关于 `subagent_fork` 的能力表述。

- 当前运行时 `subagent_fork` 没有 `modelSelection` 参数，无法传 provider/model/reasoning_effort；
  任务预设目录、长文协议与 README 统一改为：模板推理等级通过 `subagent` 传入，`subagent_fork`
  始终继承父会话等级，需要覆盖时改用 `subagent`。同步更新任务预设测试断言。
- 全量测试 649 项通过。

## 5.0.0 — 2026-12-16

**整体变化**：专家模板升级为「任务预设」（角色 + 团队），并移除遗留的一次性专家工具通道。

### 变更

- **数据模型 / 配置**：`specialists`（平铺专家名册）改为 `taskPresets = { roles, teams }`（volatile 整对象）。
  - 角色分「单独的小组长（kind=lead）」与「单独的子智能体（kind=subagent）」，带职责、角色提示词、可选 provider/model、建议推理等级与 maxTokens。
  - 团队是「一个单独小组长角色 + 一个配套单独子智能体角色」的组合模板；引用按 kind 校验。
  - 旧 `specialists` 在未保存过 `taskPresets` 时迁移为单独子智能体角色（并补齐出厂小组长角色与仍有效的团队）；`maxSpecialists` / `asyncDelegation` / `maxAsyncTasks` 废弃并告警忽略。
  - 为保证「未配置」与「显式清空」可区分，schema 的 `taskPresets` 用宽松 volatile，结构由 `lib/task-presets.js` 规范化并 warn 跳过非法条目/悬空团队引用。
- **角色与团队依据（本地全部指挥官模式会话归纳）**：64 棵会话树（47 棵有实际派工；1180 个 L1、1359 个 L2，共 2603 份日志，2026-11-04～12-16）。
  - 按派发短描述（2431 条，多标签）：实现/开发 503、文档/报告 406、审查/审计/验收 373、数据/文件处理 356、测试/验证 305、修复/排障 297、调研/分析 291、发版/发布 249、运维/部署/远程 158。
  - 352/1180 的 L1 自己派过 L2；L1 工具以 `pwsh/edit/read/write` 为主，SSH `ssh_exec` 8374 次、`ssh_upload` 1032 次、`ssh-remote` skill 147 次；只读取证以 `read` 42803 次 /`grep` 14345 次 / `web_search` 371 / `web_fetch` 829 为特征；`read_image` 8304 次。
  - 旧一次性专家工具全历史只有 167 次调用，对比 `subagent` 2271 次，确认为低使用遗留通道。
  - 出厂角色：单独小组长 `engineering-lead`(xhigh) / `research-lead`(high) / `review-lead`(high) / `operations-lead`(high) / `docs-lead`(medium)；单独子智能体 `implementer`(high) / `researcher`(high) / `reviewer`(high) / `tester`(medium) / `ops-steward`(medium) / `doc-writer`(low)。
  - 出厂团队：`engineering-delivery`（engineering-lead+implementer）、`investigation`（research-lead+researcher）、`quality-acceptance`（review-lead+reviewer）、`testing`（engineering-lead+tester）、`ops-migration`（operations-lead+ops-steward）、`docs-report`（docs-lead+doc-writer）。
- **提示词**：新增 `commander:task-presets` section，每轮在上下文预算 4000 字符内渲染目录；指挥官看团队 + 小组长/子智能体角色，L1 只看单独子智能体角色，L2 不注入。用法明确「模板是起点，按任务改写；没有合适的就自己搓」；推理等级需调用 `subagent`/`subagent_fork` 时同时传 provider/model/reasoning_effort（模板路由为空用当前路由）。同步清理主协议/长文里对已移除一次性专家工具的点名。
- **移除**：动态注册的 `subagent_<id>` 一次性专家工具与 `commander-specialist-*` agent preset、`lib/specialists.js` / `lib/preset-catalog.js` / `specialist.js` 及其接线；不再需要从模式菜单隐藏专家 preset。模式的 preset 组合与工具面回到唯一的 Team 通道。
- **设置页**：改名「任务预设」。限额卡片保留；新增任务预设角色（增删改、kind 选择、推理等级/路由/角色提示词、maxTokens）与任务预设团队（lead/subagent 下拉引用、校验）两张卡片；中英词典 85 键同步到 `locale/*.json`。客户端与 Host 的出厂默认任务预设由测试逐项比对防漂移。
- **README**：更新加载方式、任务预设章节、配置表与文件表（删除旧一次性专家描述）。

### 兼容与用户要做什么

- 在 profile 的 `cordis.patch.yml` 里删除旧 `specialists`、`maxSpecialists`、`asyncDelegation`、`maxAsyncTasks`（不删也能启动：旧 specialists 会迁移并告警，但建议改用设置页保存新的 `taskPresets`）。
- **必须重启 DSH 应用**（Host 半删除工具/改配置 schema）；只 F12 重载不够。重启会 dispose 正在运行的下级。
- 旧会话里若曾保存旧专家工具列表，历史日志照常可读，只是新回合不再有 `subagent_<id>` 工具；统一走 `subagent`/`subagent_fork`。

### 验证

- 新增 `test/task-presets.test.mjs`（10 项）：出厂结构/推理等级差异、默认与显式空、坏条目规范化、旧配置迁移、schema/废弃键、目录渲染与预算截断、客户端默认同源、section 接线（指挥官/L1/L2）、不再注册旧工具/preset。
- 更新配置/设置/补丁/接线测试；全量 `node --test "test/**/*.test.mjs"`：**649 项通过 / 0 失败**；`check-plugin-lint`：0 问题。
- 真实 Loader 沙箱与 UI 截图验收见交付记录。

## 4.0.3 — 2026-12-16

**补丁**：按 `session-3d5d5fac` 复盘，把「主动并行拆线 + 一次建齐一次确认」写进指挥官常驻协议与按需手册。

- 常驻 section 新增「并行拆线」与「一次确认」：侦察/读回结果后先列出全部独立工作流（不同问题/交付物、
  不共享前置、写作用域不重叠），每条线单独建任务并派一位小组长并行推进；不要把多条独立线塞进一个
  笼统的 `execute` 总任务，也不要等用户提醒「可以并发」才拆。新增并行任务时本回合一次建齐，
  只用一次 `ask_user_question` 确认，确认后立即派发，不等用户催促。
- 团队形状口径明确：一条任务链（含同一交付物的并行切片）默认 1 位统筹小组长；2 条以上独立工作流
  每条各 1 位小组长并行（`maxActiveLeads` 预算内），避免把「同一交付物切片归一位统筹」误用成
  「全部剩余工作排给同一位小组长串行」。
- 按需 `commander-mode` 手册新增「并行拆分与一次确认」节：增加「不要让忙线遮住空闲线」与
  「不要把全部等待工作排在同一个小组长后面」的判据。
- 复盘 `docs/retrospective-4.0.md` 追加 4.0.3 条目；README 当前行为同步。
- 真实现场依据：`session-3d5d5fac` 从 12:06 侦察完成到 16:34 只有一位执行小组长串行做发版、临时数据、
  四目录审计/清理；规则线与 GUI 461.2s 缺陷线直到 16:36 用户说「可以并发干的啊」才在 16:37 新增任务、
  16:38 派发；期间无并发额度拒绝样本。新增协议测试（`test/34`）；全量 722 项通过。


## 4.0.2 — 2026-12-16

**补丁**：修复真实长会话 `session-b0c2f3fd` 暴露的验收门禁 ID 命名空间错配与整批拒绝提示。

- **团队任务 id ↔ 时间线任务 id 互认**：`commander_task_report` 的 `task_id` 既接受任务书里的
  团队任务 id（`task-1` / `task-7`），也接受时间线叶子 id（`recon` / `doc-audit`）。`gate-state`
  在按别名合并 ready/verdict 后判定；`team_task_update complete` 从任务板任务的
  `Timeline: tree-…; tasks=…` 描述解析时间线别名，`timeline_tasks done` 反向解析到覆盖该叶子的
  团队任务 id。修复前报告以 `task-N` 存储，而 `timeline_tasks done` 以 `recon` 查询，永远不命中
  （现场 gate-state 只有 `task-1,7,8,9,10,11`，时间线任务全部停在 pending/active）。
- **整批被拒的可恢复提示**：`timeline_tasks` 任一 `done` 未过门禁会拒绝整批；拒绝原因现在明确
  告知「本次调用整批未生效」，要求把 `done` 更新与其它状态更新拆成两次调用重试，并说明
  `task_id` 两种写法都可。协议同步补充该说明与「`timeline_tasks` 没有 `blocked_by` 字段」。
- **报告工具契约**：工具描述与 `task_id` schema 明确两种 id 与映射规则。
- 新增正反接线测试：`task-1` 的 ready + `recon` 的 verdict 同时放行
  `team_task_update complete` 与 `timeline_tasks done`，未报任务的同批 `done` 被拒并带拆分提示；
  `test/34` 覆盖别名合并与跨实例读取。全量测试 721 项通过。

## 4.0.1 — 2026-12-15

**补丁**：按 4.0 开发复盘把「门禁状态持久化 / 静默失败可见化 / 复盘沉淀」落回插件。

- 新增 `lib/gate-state.js`：计划确认签名与 `commander_task_report` 独立验收报告按根会话
  持久化到 `<stateDir>/gate-state/<rootSessionId>.json`（原子写盘；损坏/读失败 warn 后空状态
  fail-safe）。Host 重启后已确认计划与已通过的 verifier 报告不丢；新增跨实例/重启接线测试。
- 4 个 prompt/context 渲染 catch 不再返回空串，改为带原因码的可读降级文案并写 warn；
  `devkit_lint` 达到 0 错误 0 警告；README「已知限制」同步移除进程内状态限制。
- 新增 `docs/retrospective-4.0.md`：总结 4.0 的八条开发教训（多通道收口、静默失效、
  门禁持久化、清理语义、限额口径、真实 Loader/回放部署缺口、单一事实源、发布门禁）与后续待办。
- 全量测试 719 项通过（新增 1 项 gate-state 持久化测试；原有 718 项无回归）。

## 4.0.0 — 2026-12-15

**整体变化**：从「提示词纪律 + 多条派发通道」收敛为**单根会话内的确定性生命周期**。

- 移除工作区级 `commander_workflow` 节点引擎/根行/工具与交票工具；唯一派发通道恢复为
  `subagent` / `subagent_fork` + `send_message`。保留按需的 `project-dev-workflow` 六段 skill。
- 修复三处未声明标识符（`statePollCounts` / `nudgedTurns` / `planReminder`）造成的静默失效，
  并接回 `createTimelineSource`：轮询门禁、执行者收尾提醒、派活前建树提醒与每轮计划快照恢复工作。
- 指挥官边界改为 `lib/commander-allowlist.js` 的 allow-list（每次 pre-execute 判定），
  覆盖 skill 动态带出的执行工具；`blockedTools` 不再在包 patch 中维护第二份清单。
- Timeline 是唯一计划/进度账本；单活动树、计划确认、独立 verifier 完成门禁（`commander_task_report` 的
  ready + 另一位 agent 的 verdict=pass）接入真实工具流水线。
- 新增会话内自动清理/归档：失联 owner 回收、超期任务退休、任务板过期/完成任务清理；
  已关闭树归档后通过官方 Timeline 服务的 `append('plugin:timeline/remove', …)` **全自动物理删除**，
  不产生用户消息、不额外唤醒（归档失败则 fail-closed 不删）。
- 新增活跃团队/任务预算（`maxActiveLeads` / `maxOpenTasks` / `maxOpenBoardTasks`）与重启定向恢复：
  只唤醒仍持有未完成任务的下级；指挥官单回合 `send_message` 上限 12。
- 收窄指挥官职责：移除源码侦察/执行类工具；新增 L1 角色块、禁止小组长加载 `commander-mode` 技能；
  常驻协议压缩到 6000 字符内（完整手册按需加载）。
- 全量测试 718 项通过（新增 v4 模块/接线测试）；真实 Loader 与真实会话回归见交付记录。

## 3.3.2 — 2026-12-15

**补丁**：DSH 0.3.0-rc.2 适配核对（无代码改动，仅 README 兼容版本与 CHANGELOG）。

- 0.3.0-rc.2 的升级指南只有 `cua-bundle-retired`（CUA 改为内置插件配置），api-catalog 无变化、
  slot-catalog 仅新增 `plugins.item.control`；本插件不引用这些面。
- 真实 Loader 下 `preset_audit`：`commander` 28 个子行审计通过（含 `dsh-commander-mode/agent`、
  `dsh-commander-mode/workflow`、`dsh-plugin-devkit/preset-component`）。
- README「兼容性与依赖」：兼容 DSH 0.3.0-rc.1 → 0.3.0-rc.2。

## 3.3.1 — 2026-12-13

**补丁**：补「派发即认主」的兜底与文案门禁；并修掉 devkit 新 lint 规则抓到的第三处
「3.0.0 删实现留调用」（`delegationDepthOf`）。

### 1. `delegationDepthOf` 定义恢复

3.0.0 删了定义、两处调用还在（`apply` 开场的根会话登记、`agent/turn-stopping` 的执行者
收尾 advisory），都被 catch 吞成 debug。恢复后根会话集合与收尾提醒重新生效。
这条由 `dsh-plugin-devkit` 新增的 `undefined-local-call` 规则在全工作区扫出
（0 误报，同时抓到本处与已修的另两处）。

### 2. 派发即认主兜底

模型偶尔忘写 `[task:task-N]`：若本会话 10 分钟内**恰好只有一个**新建任务，派发成功后用
`team_task_create` 返回的 id 兜底认主；两个以上候选不猜（避免绑错任务）。兜底只对
`subagent` / `subagent_fork` / `send_message` 的成功派发生效，失败静默。

### 3. 文案门禁

新增测试断言模型可见协议（section / `COMMANDER_PROTOCOL` / delegated 任务板上下文）：
- 不再出现 `session_resume_subagents`（被 pre-execute 拒绝）；
- 不再出现 `action:"reassign"`（被门禁拒绝）；
- 必须出现 `[task:task-N]` 与「派发即认主」。

### 验收

- 全量 `node --test "test/**/*.test.mjs"`：**840 通过 / 0 失败**（新增 4 条）；
- 协议预算门禁仍绿（section ≤ 21,700 字符）；
- 真实 Loader 端到端仍未跑（同 3.3.0 的说明）。

## 3.3.0 — 2026-12-13

**功能改造**：恢复「派发即认主」到官方团队任务板；修掉 3.0.0 迁移后「协议让 reassign、
门禁拒 reassign、`team_task_create` 又没有 owner 字段」的死结，以及小组长从没被告知要
claim / complete 的缺口。

### 1. 现场（`session-226682a2`，seq 29759–29766）

指挥官自己说「今晚 8 条新工作一条都没建到板上」「task-146 / task-147 没有 owner」，
随后两次 `team_task_update action:"reassign"` 被本插件 pre-execute 拒绝，最后它说
「那我就不改 owner 了」——共享任务板从此不更新。

### 2. 根因（四条叠加）

- 官方 `team_task_create` **没有 owner 字段**；
- 2.x 的「派发即认主」（`ledger.setOwner` + `bindOwnerSession`）在 3.0.0 整体删除后
  **没有重新实现**；
- 协议 4 处仍要求用 `team_task_update action:"reassign"` 指派 owner，而同一插件以
  「解析 owner 名字会遍历子树（p50 35 秒 / 最长 464 秒）」为由**硬拒绝**该动作；
- 小组长的上下文里只有「回传预算」，从没有「任务书带 `[task:task-N]` 就 claim / complete」。

### 3. 修法

- 新增 `lib/board-owner-bind.js`：`subagent` / `subagent_fork` / `send_message` 成功后，
  从任务书里认 `[task:task-N]`，用**直属目录快照**把目标名字解析成 session id（O(1)，
  不走运行时 `resolveName` 的子树遍历），调 `agentTeams.updateTask({ action:"reassign",
  owner })` 服务直写；已绑定不覆盖、失败静默、子级未出现时重试；
- 新增被委派 agent 的「团队任务板」上下文：先 `team_task_get` 读 revision → `claim` →
  进展 / 阻塞 / `complete` 自己写；只在它真的看得见 `team_task_update` 时注入；
- 协议 / README / 门禁拒因统一改口：`team_task_create` 无 owner；owner 由派发即认主绑定；
  `reassign` 被禁用（慢）；小组长必须 claim / complete。

### 验收

- 全量 `node --test "test/**/*.test.mjs"`：**836 通过 / 0 失败**；
- 新增 `test/board-owner-bind.test.mjs`：纯函数 + 编排 + **接线级**（真 `apply()`、fire
  `tools/post-execute`，断言 `updateTask` 的 owner 是目标子会话 id）；撤掉 post-execute
  里的调用立刻红；
- 协议预算门禁仍绿（section ≤ 21,700 字符）；
- 真实 Loader 端到端（沙箱里让模型建任务→派发→看板 owner 变化）**未跑**：需要模型在沙箱里
  真实建板派活；接线级 + 运行时服务契约已覆盖。重启后如仍不认主，把会话 id 给我取证。

### 用户要做什么

**重启 DSH**（Host 半改动；重启会 dispose 正在跑的子代理，先收尾）。之后派活时任务书首行
带 `[task:task-N]` 即自动认主；小组长会按注入的指令 claim / complete。

## 3.2.0 — 2026-12-13

**功能改造**：宿主重启后**首回合自动唤醒**离线下级；同时修掉三处「提示与能力不符」和
一处 3.0.0 起潜伏的接线断裂（`restrictExecutorToolsFor` 定义被删、调用点还在）。

### 1. 现场（用户截图 + 会话取证）

`session-226682a2`：宿主 17:20 重启后，指挥者的运行时上下文每一轮都列着 10–13 个
「离线但仍在册」的下级，但它 25 分钟里只唤醒了 3 个，把其余当成「已完成，不用恢复」，
并行度停在 3/16；用户当场问「我什么只安排了 3 个小组长？」。

取证出三个独立缺陷：

1. 提示让模型调 `session_resume_subagents`，而同一插件在 `tools/pre-execute` 里**硬拒绝**
   它（遍历子树，实测 p50 530 秒 / 最长 1279 秒）；模型照做只会吃一次拒绝；
2. 提示最后一句「已经**完成**并结算过的子代理也会离线——它们不需要 resume」被模型当成
   「离线 = 完成」的证据；
3. `restrictExecutorToolsFor` 的**定义**在 3.0.0 被删，但 3 处调用点留着：每次
   `turn/start` 的 `session/event` 监听器第一行就 `ReferenceError`，被 try/catch 吞成
   debug，**监听器后半段（工具表屏蔽 / 用户唤醒记录 / 自动恢复）一次都没执行过**。

### 2. 首回合自动冷恢复（`autoResumeOnRestart`，默认开）

- 指挥者进程内**第一次回合**读一次直属下级目录（`subagentCatalog` 投影，不遍历整棵树），
  对离线且可续做的直属下级调用 `subagents.sendMessage`（运行时的冷恢复通道，不新建会话、
  不占累计额度）；
- 按 `subagents.capacityOf()` 的剩余并行名额截断；唤醒不完的留在清单里，由模型
  `send_message` 补；
- 每个进程每个会话只做一次（标记放 `globalThis`：HMR 不重复，真正重启会重置）；
- 唤醒正文是中性续做消息：没做完接着做、做完回报 `STATUS: ready` 停下，不是重派新活；
- 失败不抛：已唤醒 / 等名额 / 失败三类结果都写进运行时上下文。

### 3. 提示与能力对齐（`lib/reboot-resume.js` / `lib/protocol.js` / `lib/offpeak-paused.js`）

- 重启 / 谷峰 / 额度三处文案统一改走 `send_message` 冷恢复，删除对
  `session_resume_subagents` 的推荐（`agent.js` 的 pre-execute 拒因里保留说明，因为它是
  被该门禁触发时的解释）；
- 运行时上下文明确「离线只说明 Agent 不在了，不代表任务完成；是否完成看任务板 / 时间线 /
  产物」；
- 指挥者工具表保留清单移除 `session_resume_subagents`（留着只会让模型多试一次、吃一次拒绝）。

### 4. 恢复 3.0.0 删掉的工具表屏蔽接线

按 1.99.x 语义恢复 `restrictExecutorToolsFor`（只对指挥者本人；小组长 / 子智能体保留执行
能力），接回 `apply` 开场、`agent/created`、`turn/start` 三处调用。此前工具表屏蔽、
`userActivated` 记录与本次的自动恢复都因这个 `ReferenceError` 静默失效。

### 验收

- 全量 `node --test "test/**/*.test.mjs"`：**825 通过 / 0 失败**；
- 新增 `test/restart-recovery.test.mjs`（名额 / 去重 / 超时 / 失败不抛 / 文案同源）与
  `test/restart-recovery-wiring.test.mjs`（真的 `apply()` + fire `session/event`：只唤醒空位数、
  只对离线下级、每会话一次、开关关闭不投递、被委派 agent 跳过）。撤掉自动恢复的接线或
  名额截断，这两组立刻红；
- 真实 Loader（web 沙箱 + 指挥者模式）：起一个 sleep-probe 小组长（`pwsh` 90 秒）→
  `devkit_ui_close(stopServer)` dispose 全部 agent → 重开服务器 → 在指挥者会话发「继续」。
  子会话日志出现重启后的新 `turn/start`（seq 30），紧随其后的 `user/message`（seq 33）正是
  「（宿主重启后自动恢复）宿主重启把你这一轮打断了……」，子代理回 `STATUS: ready` 后停下；
  根会话 seq 51 的推理也写明 "runtime auto-woke sleep-probe via cold resume"。服务器日志无
  `会话事件观察失败` / `ReferenceError`；插件 `is loaded`、无 `did not activate`；
- `test/context-wiring` / `reboot-resume-728` / `offpeak-paused` / `context-budget` /
  `attention-surface` 同步改到新契约。

### 用户要做什么

**重启 DSH**：本次改的是 Host 半（`agent.js` / `lib/**`），重启后生效；重启会 dispose 正在
跑的子代理（该轮 aborted/disposed，不产生完成通知），先等它们收尾。若不想自动唤醒，把
`autoResumeOnRestart` 设为 `false`（设置页「限额」卡片，保存即生效）。

## 3.1.0 — 2026-12-13

**功能改造**：三道上限一起做——每轮运行时上下文有字符预算、子代理回传有预算、累计分支
额度放宽。三者针对的是同一件事：长会话的上下文被"每轮重复的明细"和"子代理的长回传"撑大
（实测 runtime-context p50 2.4–3.0K/轮、累计 310–548 万字符；完成通知 p50 1.77K、
max 16.5K、累计 42–78 万字符）。

### 1. 运行时上下文预算（`runtimeContextBudget`，默认 1500，`0` = 不限）

- 每轮注入的运行时上下文**按段压进字符硬上限**：超预算时按优先级（谷峰暂停 → 重启后续做
  → 额度已满）把整段换成**同源摘要**（保留标题 / 计数 / 下一步），并在末尾附一行
  「上下文预算：已压缩 N 项；明细用 timeline_read / list_agents / session_read 查」。
- 摘要与完整版**写在同一个模块里**（`renderRebootResumeSummary` / `renderOffpeakPausedSummary`
  / `renderQuotaExhaustedSummary`），由测试断言标题、计数与工具名不漂移。
- 设置页「限额」卡片新增这一项（volatile，保存即生效）。

### 2. 回传预算（协议 + 确定性上下文，可选硬闸）

- 协议（`A2A_RULES` 的 `report-budget`）与长文 skill 的派发模板：每次 `subagent` /
  `subagent_fork` / `send_message` 的 prompt **第一行**写「回传预算：最终回复 ≤1500 字符
  （结论 + 证据路径 + 未完成项），超长写文件给路径，详情留在自己会话」；上级要细节读
  子会话（`session_read`），**不得把下级原文粘进回复**。
- **确定性的一半**：给每个被委派 agent（L1 小组长 **与** L2 子智能体，判据是
  `isDelegatedAgent`）每轮注入「回传预算」上下文，明确「1500 字符是**最终回复**预算、
  **不是工作过程**预算」。
- 可选硬闸 `delegateMaxOutputTokens`（默认 `0` = 不设）：>0 时写进 delegation 组
  `tool-subagent` / `tool-subagent-fork` 两行的 `agentOptions.maxTokens`（官方唯一支持
  的输出杠杆）。**副作用**：限制子代理所有响应、长输出会被截断，所以默认关。改它要重启。
- 诚实边界：完成通知由官方 subagent 生成、插件无法改写已投递的通知，所以"硬上限"只能靠
  上面那条 `agentOptions.maxTokens`；默认走协议约束。

### 3. 累计分支额度放宽（`maxTeammates` 8 → 16、`maxFanoutPerLead` 4 → 6）

- 仍是**本会话累计创建**、只增不减、`0` = 不限、跨重启保留；拒绝文案补上
  「这是防失控的兜底，不是上下文优化手段」与三条出路（复用 / 调大 / 开新会话）。
- 设置页 fallback 与提示、README 配置表同步。

### 4. 顺手修掉的真实缺陷（本次验收时发现）

- **运行时上下文三段从 3.0.0 起一次都没注入过**：3.0.0 删自建任务系统时删掉了
  `readChildSnapshot` / `readBranchQuotaView` / `readExecutorMembers` / `refreshTeamMembers`
  四个函数，**但四处调用点留在 `apply()` 里**。于是每次渲染都在第一个调用处抛
  `ReferenceError`，被 catch 成一条 warn 后返回空串——「额度已满只能复用」「重启后续做」
  「谷峰暂停」全部静默失效，而 786 个单测全绿。本版恢复这套快照基建（异步刷新 + 同步读，
  大树降级只读直属目录），并新增 `test/context-wiring.test.mjs` **真的调用 `text()`** 钉住它
  （反证：删掉 `readChildSnapshot` 后 3 条全红）。
- `leadRolesOf` 改为**只读缓存不触发刷新**：它在 `tools/pre-execute` 上（每次派发都会走），
  门禁路径不能做子树遍历。
- 设置页删掉 `maxActiveTasks` 死字段（3.0.0 起 schema 已无、`resolveConfig` 不读，界面上
  留着等于让用户配一个永远不生效的开关），连同中英文词典条目一起删。
- 清掉「禁止等待」相关文案里错标的 `3.1.0` / `3.2.0` 版本号（该功能实际在 1.5.3 / 1.5.4
  落地；3.1.0 这次才真要发版，继续留着就是假陈述）。

### 验收

- 全量 `node --test "test/**/*.test.mjs"`：**811 通过 / 0 失败**（基线 786，新增 25）。
- 真实 Loader（web 沙箱 + 指挥者模式 + 时间线）：派一个小组长完成落盘任务，子会话
  **首条 user 消息第一行就是回传预算**，其 `<system-reminder>` 末尾也带着确定性预算段
  （L1 实测，L2 由 `test/context-wiring.test.mjs` 按 `delegationDepth=2` 断言）。
- 运行时上下文实测（同一会话、同一份「1 个离线下级」输入）：

  | `runtimeContextBudget` | 插件注入段（纯） | 行为 |
  |---|---|---|
  | 默认 `1500` | **354** 字符 | 不压缩（p50 354，基线 2.4–3.0K） |
  | `150` | **150** 字符 | 压缩：「已压缩 1 项」+ 末尾行 |

  预算 `0`（不限）、`400`（354 < 400 不压缩）两轮也各实测一次，行为与不改预算时一致。

### 用户要做什么

1. **重启应用**：协议、gate 与 preset 组合都在启动时装配（`delegateMaxOutputTokens`
   也只在声明期读一次）。
2. 想要更省上下文：设置页把「运行时上下文预算」调小（例如 800）；想彻底放开填 `0`。
3. 想让回传"硬"截断：在 profile patch 里设 `delegateMaxOutputTokens: 4096` 并重启，
   接受长输出可能被截断的代价。

## 3.0.1 — 2026-12-13

- 整理 README：只描述当前版本，删掉「从 2.x 升级到 3.0」整节（迁移细节归本文件），
  仅保留用户仍需知道的三件事（旧账本可删、分支额度不丢、重启生效）。
- 无行为变化。

## 3.0.0 — 2026-12-13

**整体变化**：移除插件自建的「任务系统」——工单四件套（`commander_ticket_create` /
`commander_ticket_update` / `commander_ticket_report` / `commander_tickets`）、任务登记册与账本
服务、监督器、派发 / 计划授权门禁、客户端「指挥官看板」、工单写作用域与证据门禁，以及
`commander-status` / `commander-migrate` 两个 CLI。计划与协作改由运行时官方的**时间线**
（`timeline_*`）与**团队任务板**（`team_task_*`）承载；状态看原生 Session Panel
（子代理 / 共享任务 / 后台任务）。

模型可见的工具面收敛为三类：`commander_workflow`（指挥者）、`commander_node_report`
（正在跑工作流节点的会话）、`subagent_<id>`（每位配置的专家一个，小组长调用）。

这是**不向后兼容**的改动（删除工具名与配置键），按整体变化档升 `3.0.0`。

### 用户要做什么

1. **重启应用**：协议、门禁、工具注册与 preset 组合都在启动时装配，热挂载不会让新协议生效。
2. **从 profile patch 删掉已移除的配置键**：`supervisor`（整块，含 `todoProjection` /
   `requireEvidence` / `resumeBrief` / `taskStaleMs` / `leadSilentMs` / `heartbeatMs` /
   `attentionDigestMs` / `intervalMs`）、`taskAdvisor`、`autoMigrate`、`maxTasks`、
   `maxActiveTasks`、`sameAreaParallel`、`ledger`、`requireMandate`、`requireTicket`、
   `teamTaskProjection`、`requireTeamTask`、`requireTeamTaskMarker`。留着会得到一条
   「未知配置键 …」警告（不影响启动），删掉即消失。极旧的 `syncGuard` / `stallWatchdog` /
   `ticketStallMs` / `maxTickets` 只产生 deprecation warning。
3. **旧账本可留可删**：`<DSH_HOME>/commander/<profile>.json` 及其 `.bak-*` 不再被读取；
   分支额度账本 `branch-ledger.json` **保留**且路径不变——已累计的分支额度不会丢。
4. **自定义提示词 / 外部脚本迁移**：原先按 `commander_ticket_*` 与 `STATUS:` / `[ticket:…]`
   写的文本与脚本，改到时间线（`timeline_tree` / `timeline_tasks`）与团队任务板
   （`team_task_*`）；执行者回报改用消息与时间线，不再有窄回报工具。
5. **外部事件改用 `--session` 路由**：`bin/commander-event.mjs` 的 `--ticket` 不再解析目标
   会话；事件载荷里的 `ticket` 字段保留（对外契约），路由只认 `session`。
6. **左栏「指挥官看板」图标消失是预期行为**（不是插件坏了）：子代理 / 共享任务 / 后台任务
   看原生 Session Panel。

### 移除

| 对象 | 说明 |
|---|---|
| `commander_ticket_create/update/report/tickets` | 四个工具全部不再注册 |
| 任务登记册 / 账本服务 / `lib/ledger*` | 跨回合任务状态改由时间线承载 |
| 监督器（`lib/supervisor*`、`taskAdvisor`） | 12 条巡检规则与通知队列删除 |
| 派发门禁 / 计划授权门禁 | 不再要求工单、Mandate、任务板投影或 `[task:…]` 标记 |
| 工单写作用域 / 证据门禁 | `done` 前不再强制 `kind:"file"|"commit"` 证据 |
| `evaluateTicketWrite` / `evaluateTicketSettle` | 工单状态写入与结算门禁删除 |
| 客户端「指挥官看板」 | 含左栏图标与 `/commander-board` 数据口 |
| `commander-status` / `commander-migrate` | 两个账本 CLI 删除（`commander-event` 保留） |

配置键删除：`supervisor`、`taskAdvisor`、`autoMigrate`、`maxTasks`、`maxActiveTasks`、
`sameAreaParallel`、`ledger`、`requireMandate`、`requireTicket`、`teamTaskProjection`、
`requireTeamTask`、`requireTeamTaskMarker`。

### 替代

| 需求 | 现在用什么 |
|---|---|
| 计划与进度 | 时间线：`timeline_tree` / `timeline_tasks` / `timeline_pull` / `timeline_read` / `timeline_reply` |
| 派发与协作 | 团队任务板：`team_task_create` / `team_task_list` / `team_task_get` / `team_task_update` |
| 看团队状态 | 原生 Session Panel（子代理 / 共享任务 / 后台任务）+ `list_agents` |
| 执行者回报 | 消息（`send_message`）与时间线任务状态；没有窄回报工具 |
| 工作区级编排 | 不变：`commander_workflow` + `commander_node_report` |
| 外部事件 | `commander-event`（`--session` 路由） |

### 保留（行为不变）

- **时间线是硬依赖**：被关掉会在下一轮开回来；bundle 缺失记 `error`。
- **智能体团队强制开启**且没有关闭配置项。
- **分支额度硬门禁**：`maxTeammates`（本会话累计创建的小组长）、`maxFanoutPerLead`
  （每位小组长累计创建的子智能体），`0` = 不限；落盘 `branch-ledger.json`，放行即记账、
  失败返还、跨重启保留。
- **注意力面**（指挥者 / 小组长 / 子智能体三层精简）、**执行边界**（56 项默认拦截）、
  禁止等待 / 禁止轮询、派发通道硬门禁、重复建小组长、问用户前先排查、一次只问一个问题。
- **专家模板**（`subagent_<id>` + 设置页）、**六段工作流** skill、**devkit 预设组件**接入、
  **外部事件**队列、**重启后续做**与**谷峰暂停**提示。

### 文档

- `README.md` 按新口径全篇重写：工具表只列 `commander_workflow` / `commander_node_report` /
  `subagent_<id>`；配置表与 `lib/config.js` 的 schema / `KNOWN_CONFIG_KEYS` 对齐；
  删除工单、登记册、监督器、看板与计划授权的全部描述，新增「官方账本：时间线与团队任务板」
  与「从 2.x 升级到 3.0」两节。
- 发版自检：`node <devkit>/scripts/check-plugin-release.mjs` 通过（README 规则：无版本标注、
  无过程叙述、无记录日期、加载方式标记与仓库地址齐全）。

## 2.1.0 — 2026-12-13

**功能改造**：让指挥官**积极使用时间线**——计划事实源从 `todo_write` 快照迁到时间线，
并从 preset 能力行移除 `tool-todo`（计划账本只留一份）。

用户原话：「指挥官模式插件，需要积极使用时间线功能，就像之前依赖智能体团队协作一样」。

### 用户要做什么

1. **升级后不需要改配置**：计划改由时间线承载，`timeline_*` 五个工具原本就在工具表里。
2. **`todo_write` 不再存在**：preset 里已移除 `@deepseek-ai/dsh-tool-todo`。若你的 profile
   patch 里手写过这一行的 config，那段可以删掉（留着也不会生效，不报错）。
3. Host 半改动需要**重启应用**才生效（新增模块与 `tools/pre-execute` 接线）。

### 口径替换（不是叠加）

工作区约定 §9 的教训：两套相反口径同时在场时，模型按"多数"走，新规则等于没加。所以：

- **长文 skill 正文**（`COMMANDER_PROTOCOL`）：
  - 「用 `todo_write` 把计划记下来（进度板）」→ **把计划落成时间线树**（`timeline_tree` 建树、
    `timeline_tasks` 更新），并明确 `todo_write` 在本模式不存在、也不要只写在正文里；
  - 允许工具清单里的 `todo_write` → **时间线五件**；
  - 历史例子里的 `todo_write 只调了 5 次` → 改成「修法不是再提醒一次，而是把账本收成两本」
    （计划进时间线、验收进登记册），不再留下"todo 是进度板"的暗示。
- **紧凑 section**（每轮注入）：`TIMELINE_RULES` 只写**分工**（时间线=计划 / `team_task_*`=协作 /
  登记册=验收），并明确 `todo_write` 不存在；怎么用时间线由时间线插件自己的
  `timeline:planning` section 每步注入，**不在本插件里抄第二遍**（省常驻预算）。
- **20 个技能文档**（`skills/*/SKILL.md`）：`TodoWrite → todo_write` 的工具映射改成
  `timeline_tree` / `timeline_tasks`；「任务跟踪按环境能力可选」一条改成时间线优先、
  其余退回文本清单。
- **过时工具名同步**：`desktop_*`（desktop-control 0.8.0 已移除）→ 本机桌面 `cua_run_code`、
  远程桌面 `ssh_desktop_*`；`create_worktree` → `enter_worktree` / `exit_worktree`。
- **门禁**：`test/protocol.test.mjs` 新增渲染层断言——section/opening/长文都必须点名时间线、
  明确 `todo_write` 不存在，且**不得再出现**「用 `todo_write` 把计划记下来」这类正向指令
  （断言用碎片拼接，避免断言自己被 `grep` 命中）。

### 计划事实源：`todo` 快照 → 时间线

- **新增 `lib/timeline-source.js`**：用 `ctx.timeline.stateOf(session)` 读时间线只读投影，
  归一化成**计划快照**（树标题 / 任务 id、标题、状态、优先级 / 未完成·进行中·阻塞计数 /
  当前树 / 未处理留言数 / 与旧 todo 等价的 `items`）。
  - **只读**：不调 `edit()`（那是客户端入口，写由模型的 `timeline_*` 工具做）；
  - **节流**：按 session id 缓存 15 秒；时间线工具写入后 `invalidate()`，所以"刚更新就看到"；
  - **fail-open**：服务缺失 / 非活会话 / `stateOf()` 抛错都降级成 `available:false` +
    原因码，**绝不抛错**，也不让插件激活失败；同一原因只记一次日志（不刷屏）。
- **`lib/task-sources.js`**：`collectSources()` 新增 `plan`（时间线优先 → todo 快照退回 → 空），
  与任务板 / goal / 成员并列；`todo` 字段保留为**退回路径**。
- **`lib/supervisor.js`**：
  - `buildContext()` 在**登记册之前**渲染计划快照（"接下来推进什么"永远在眼前）；没有树时
    给一句可执行的下一步（先 `timeline_tree` 建树）；
  - `noteToolCall()` 对 `timeline_*` 使计划缓存失效；
  - 新增 `readPlan(agent)` 供提醒判定复用同一条读取路径 / 同一份缓存；
  - `noteTodoWrite()` 降级为**退回路径**，并**首次真正消费** `supervisor.todoProjection`
    （9.0.0 起这个配置键一直只声明、没人读——`supervisor.todoProjection: false` 之前完全不生效）。
- **`lib/capabilities.js`**：移除 `tool-todo` 能力行（19 行，末行仍是 `tool-document`）。
  依据：① 两套计划账本并存必然漂移；② 时间线在 `planningOwner` 命中时会
  `agent.ctx.tools.restrict({ deny: ['todo_write'] })` 遮住它并拒绝残留调用，留着只是
  一个永远不可用的名字 + 一份 schema；③ 退回路径不受影响（手动加回 `tool-todo` 仍工作）。
- **`lib/attention-surface.js`**：两套保留清单都不再列 `todo_write`（它已不存在），
  并加负向断言钉住"它没被悄悄加回来"。

### 派活前提醒（可读、不硬拒）

当指挥官要**新建工作**（`subagent` / `subagent_fork` / `commander_workflow`）而本会话
**还没有任何计划树**时，注入**一次**可读提醒：「先 `timeline_tree` 建树，再派活」。

- 位置在**所有门禁放行之后**（被拒的派发不该收到提醒，否则看起来像拒绝理由）；
- 同一会话只提醒一次（进程内记录，重启后可再提醒一次 = 合理的新起点）；
- 时间线不可用 / 不是指挥官 / 读不到状态 → **静默放行**（fail-open）；
- **绝不拒绝调用**（硬拒会让"只想快速派一件事"的会话卡死）。

### 测试

- 新增 `test/timeline-source.test.mjs`（24 条）：有树 / 无树 / 服务缺失 / 读取抛错 /
  `available()===false` / `available()` 抛错 / 节流与失效 / 无 session / 自定义 TTL /
  todo 退回形状 / 渲染（有树、无树、不可用、留言、截断）/ 提醒器四态。
- `test/supervisor.test.mjs` 新增 6 条接线：计划在登记册之前、时间线优先于 todo、
  退回路径真的可用、时间线工具使缓存失效、只读工具不失效、`todoProjection:false` 生效。
- `test/plugin.test.mjs` 新增 4 条**真实 pre-execute 接线**：首个派发注入一次提醒且放行、
  已有树不提醒、服务缺失不提醒、被门禁拒掉的派发不提醒。
- 旧断言按新语义改写（保留覆盖）：`capabilities`（19 行 + 负向断言）、`guard*` /
  `commander-channels` / `hierarchy-wiring` 的工具名样例换成 `timeline_tree`、
  `attention-surface` 把 `todo_write` 移到负向断言并加时间线五件。
- **1461 pass / 0 fail**（基线 1425，+36）。

### 提示词预算

- section 21,641 字符（预算 21,700）、开场 21,892（预算 21,950）、名册版 ≤ 22,000。
- 净增靠**删等价冗余**吸收：时间线"怎么用"不再抄进 section（时间线插件自己的
  `timeline:planning` 每步都在讲），section 只留三本账分工；「跑命令不止本地」那条压缩了措辞。

## 2.0.1 — 2026-12-13

### 跟随 dsh-desktop-control 0.8.0 清理死条目；修正 worktree 工具名

- **注意力面**：删掉 desktop_screenshot / desktop_screen_info / desktop_ui_dump /
  desktop_windows_list 与执行者前缀 desktop_——dsh-desktop-control 0.8.0 起不再注册
  本地桌面工具（本机桌面由运行时 cua_run_code 提供）；远程 Windows 桌面仍是 ssh_desktop_*，
  走已有的 ssh_ 前缀，不受影响。
- **worktree 工具名**：create_worktree 在 0.3.0-rc.1 已不存在，执行者保留清单改为官方
  enter_worktree / exit_worktree（forge bundle 提供）；README 的「仓库状态」行同步
  （管理用 git_worktree，进入/退出用官方工具）。
- **测试**：ttention-surface.test.mjs 的保留清单断言同步（cua_run_code 属执行类、不进
  指挥者保留清单；执行者侧断言 enter/exit）。1425 pass / 0 fail。

## 2.0.0 — 2026-12-13

**整体变化（破坏性）**：适配 DSH 0.3.0-rc.1；移除「指挥者 · CC 模式」；把时间线
（`@deepseek-ai/dsh-timeline`）变成硬依赖。

### 用户要做什么

1. **升级 DSH 到 0.3.0-rc.1**（旧版 0.2.x 不再支持：本版用了 0.3.0 的工具注册模型）。
2. **「指挥者 · CC 模式」已移除**：模式菜单里只剩「指挥者模式」。
   - 已有会话若记录的是 `commander-cc`，**改选「指挥者模式」**继续（会话历史不丢）；
     profile patch 里若按 id 覆盖过 `preset-commander-cc`，那一段可以删掉。
   - 需要 Claude Code 的场景：在标准模式里直接用官方的 Claude Code 子智能体 bundle。
3. **确认时间线已启用**：本模式把 `@deepseek-ai/dsh-timeline` 当硬依赖。它随附在 DSH 里，
   若被禁用插件会**自动重新启用**；bundle 没装时日志会报 `缺少时间线` 并给启用路径
   （「设置 → 插件」里启用 `@deepseek-ai/dsh-timeline`）。
4. Host 半改动需要**重启应用**才生效；client 半（设置页）按 F12 → `location.reload()`。

### 0.3.0-rc.1 适配（工具注册表）

- **`tools.register(def, { when })` 已移除** → 新增 `lib/agent-tool-view.js`：鸭子类型实现
  `Pick<ToolRegistry, 'get' | 'getAll'>` 的「按 Agent 可见的工具层」，用
  `ctx.tools.include(view)` 挂进作用域。三个专用工具迁移到它：
  - `commander_workflow`（只对非 delegated）——原来在 `agent.js` 的 `when` 里；
  - `commander_ticket_report`（只对 delegated）——同上；
  - `commander_node_report`（只对工作流节点会话）——原来在 `workflow-host.js` 的 `when` 里。
  - 判据**在每次列工具时重新求值**（不是建 agent 时拍快照）：旧 `when` 本来就是每步求值，
    而 `isDelegatedAgent()` 依赖会话头 —— `agent/created` 那一刻 header 可能还没就绪，
    拍快照会把指挥者永久判成子级、`commander_workflow` 永远不出现。
- **`tools.schemas()` / `definitions()` 已移除**（没有替代方法，指南明确要求「保留自己注册的定义」）：
  - `lib/guard.js` 的 `agentToolNames()` → `ctx.tools.getAll(agent)`（**显式传 agent**：
    不传读的是无作用域视图，web-app 式部署里全局层是空的——这条历史坑仍保留注释）；
  - `lib/attention-surface.js` 的 `visibleToolNames()` → `ctx.tools.getAll(agent)`。
- **`tools.restrict()` 的校验口径变了**：0.3.0 只校验 `allow`，`deny` 接受任何名字 →
  执行边界不再"一条未知名字就让整次限制失败"；`unknownRestrictionNames()` 同时认新旧两种报错文案
  （`unknown inherited tool` / `unknown global tools`），剔除重试保留为防御路径。
- **`tool-office` 已不存在**：随附包改名 `tool-document`（工具 `document_convert` /
  `document_render` / `document_recalculate`）。能力行改成 `tool-document`，否则该子行
  `never started`、**整个 preset 判坏**（`preset_audit` 实测：scope 工具集 0 个）；
  执行者保留清单同步换成 `document_*` 前缀（第三方 `dsh-office` 的 `docx_*` 等不受影响）。
  同时按 standard 补了 `tool-cordis`（只读运行时勘察），指挥者与执行者保留清单都加了
  `cordis_inspect`。
- **看板路由显式声明 `auth: 'required'`**：0.3.0 的 `WebRoute.auth` 缺省 `'required'`、鉴权在
  handler 之前执行；旧写法若在 handler 内调 `connection.admit()` 会因未 inject
  `connection.authentication` 抛错并被 catch 成 500。新增测试同时断言「路由带 auth」与
  「handler 源码不出现 `admit(` / `connection.`」。
- **未改**（本插件没用到，已核对）：`ToolExecutionInput.parent` 的新对象形态、
  `cordis-emit-error-isolation`、`cordis-listener-removal-snapshot`、`agent-creation-registry`、
  `declarative-agent-config`、`session-state-map`、`session-panel-activities-api`、
  `sessions.prepare` / `sessionController.*`（`create`/`prompt`/`cancel` 仍在且签名兼容）、
  移除的槽位与 React 19 客户端约束（`client.js` 不用 hooks / 不用被移除的 React API）。

### 移除「指挥者 · CC 模式」（破坏性）

- 删除 `preset-cc.js`、`preset-cc/`、`lib/mode-variant.js`、`test/cc-mode-726.test.mjs`；从
  `cordis.patch.yml` 删掉 `preset-commander-cc` 行；`package.json` 去掉对应 `exports` / `files`。
- 删除代码里的 CC 分支：`lib/guard.js` 的 `evaluateCcDelegation` / `evaluateCcExecution` /
  `isCcExecutionTool` 与两条拒因文案；`lib/protocol.js` 的 `CC_DELEGATION_RULES` /
  `CC_FIRST_RULES` / `CC_LEAD_BRIEF` / `renderCcLeadBrief` 与 section 的 `ccMode` 分流；
  `agent.js` 的变体判定与 CC 门禁接线；`lib/team-mode.js` 的 `*-cc` 后缀判据（现在只认
  `commander`）；`workflow-host.js` 的 `presetIdOf` 依赖（`isCommanderAgent` 改为精确等于
  `commander`）。
- `isDshDelegationTool('subagent_claude_code')` 仍返回 `false`（它本来就不是 DSH 子代理），
  只是不再有"CC 模式里它是唯一通道"这层语义。

### 时间线成为硬依赖（新能力）

- 新增 `lib/timeline-mode.js`（仿 `lib/team-mode.js`）：用
  `ctx.get('loader').entries()` 找到模块名为 `@deepseek-ai/dsh-timeline` 的行
  （去掉 `cordis:` 前缀比较，不按行 id 猜），被禁用就 `loader.update(id, { disabled: false })`。
  检查时机：**启动**、指挥官 `agent/created`、`session/event` 的 `agent-preset/selected`、
  以及指挥官会话的 `turn/start`（**节流 30 秒**，「被关掉就重开」）。
  失败方向：行不存在 → `error`（可执行修复）；被禁用 → 重开 + `info`；已启用 → 静默；
  没有 `loader` 服务的部署（headless）→ `warn`（部署差异，不是硬依赖缺失）；同一状态只记一次日志。
- 协议新增一条（渲染在「任务登记册与监督器」末位）：**三本账分工**——时间线=计划、
  `team_task_*`=协作、任务登记册（`commander_ticket_update`）=验收；`todo_write` 停用。
  同步替换旧的「用 `todo_write` 记计划要点」口径（两套相反指令同时在场合模型按多数走）。
- 指挥者与执行者的保留清单都加入 `timeline_tree` / `timeline_tasks` / `timeline_pull` /
  `timeline_read` / `timeline_reply`——**不在保留清单里的工具会被注意力面静默隐藏**。
- 新增 `test/timeline-mode.test.mjs`（10 条）：缺失→error、禁用→update、已启用→静默、
  幂等、被关掉后重开、update 失败→error、无 loader→warn、三条接线的触发与节流。

### 每轮注入的协议预算（净增说明）

- section：21,640 → **21,687**（≤ 21,700 预算，未上调）；开场 21,891 → **21,938**（≤ 21,950）。
- 为容纳时间线规则，**同轮删除/压缩了等价冗余**：
  - 「用 `todo_write` 记计划要点」→ 换成时间线（口径替换，不是叠加）；
  - `TEAM_BOARD_RULES` 三条 → 两条（合并「不要重复建」与「投影单向」；枚举态的重复表述删掉）；
  - `state-seven` 与 `remote-work-contract` 两条压缩（只保留可执行判据与工具名）；
  - 时间线只写 1 条规则（三本账分工内含工具用法），不单开小节。

### 验证

- `node --test "test/**/*.test.mjs"`：1424 条全绿（含新增 timeline / board 鉴权 / include 层用例）。
- 真实 Loader（devkit 沙箱 + web 模板）：见提交信息里的 `preset_audit` 与沙箱回归结论。

## 1.99.21 — 2026-12-12

### 额度已满时，把「只能复用、不能新建」+ 可复用名单做成**每回合**确定性注入

**现场（`session-226682a2`，用户 2026-12-12 截图追问）**：用户只看到指挥官一句
「小组长配额已经用满，达到 13 个，上限为 8 个；因此无法新建小组长。唯一在线的 `commit-lead`…」，
追问「不是可以复用吗？还有其他的小组长啊」。

**取证（结论与直觉相反）**：

- 额度拒绝原文（该会话 seq 19360 等 9 次）**第 1 条出路就是复用**：
  「1. **复用已有小组长**：`send_message` 给它加一件事（已结束的会自动冷恢复）——不占新额度，立刻可用」；
- 压缩摘要（seq 19412）也保留了「must reuse existing leads via `send_message`」；
- 用户指出后指挥官同一步就承认「我表述有误：配额只限制新建，不限制复用」并复用 `server-lead`
  成功交付（seq 20164 → 20173）——**能力存在，丢的是"每回合可见"与"汇报里的出路"**。

**根因（模型侧为主，插件侧两处放大）**：

1. 「建单未派」收尾提醒在额度已满时仍写「缺人就 `subagent` 建人」——那是**必然被拒**的动作，
   也是那段文本里唯一点名的"补人"路径（本会话注入 10+ 次）；模型据此把结论写成"无法新建"；
2. 可复用名单只在**一次性**工具拒绝里出现（压缩后只剩一句"reuse"、没有名字），
   而指挥者的 `list_agents` 默认被插件拦——额度已满的普通回合**没有名单可依据**。

**改动（确定性注入，不靠"再写一条规则"）**：

- 新增 `renderQuotaExhaustedNotice()`（`lib/branch-limits.js`）：额度满时输出
  「只能复用，不能新建」+ **可复用名单**（名字 + running/inactive）+ 兜底通道 + **汇报要求**
  （禁止只说"无法新建 / 没有可派对象"，必须给"可复用谁"或"为什么确实没人可复用"）；
- `systemPrompt.context`（`agent.js`）：额度满时**每回合**注入上面这段，与门禁同源
  （持久账本 `branch-quota.json` + `teamMembers` 15s 快照），同步、零 IO、不遍历子树；
- 「建单未派」advisory（`lib/sync.js` + `lib/supervisor.js`）：额度满时改成
  「不要再 `subagent` 建人（会直接被拒）；用 `send_message` 复用：<名单>」，未满时行为不变。

验证：

- 新增 `test/quota-reuse-notice.test.mjs`（7 条）：渲染器满/未满、名单截断与兜底、advisory 两种状态、
  `buildTurnNotice(agent, { quota })` 接线级透传；
- 反证：判定条件写错（quota 未生效）时，新用例实测变红、输出里原样出现
  「缺人就 `subagent` 建人」——证明它钉的确实是"旧文案"；
- `node --test` **1423/1423** 全绿。

## 1.99.20 — 2026-12-11

### 把"历史会话回放"做成工具：`scripts/stall-replay.mjs`（附契约测试）

1.99.19 用历史会话回放验证了轨迹判据，但那次是**一次性脚本**。本轮固化成可复用工具。

**新增 `scripts/stall-replay.mjs`**：

```powershell
node scripts/stall-replay.mjs --session <会话id> --last-report <ISO> [--threshold-min 12] [--minutes 20] [--json]
```

- 自动在 `<DSH_HOME>/sessions` 下按会话 id 找日志，解多帧 zstd，抽事件时间线；
- 逐分钟输出「最近 owner 事件 / 旧判据结论 / 新判据结论」，末尾汇总两边误判分钟数；
- 退出码：**0** = 新判据无误判（修复有效）、**1** = 新判据仍误判、**2** = 用法/环境错误
  （与"断言失败"区分，脚本可进 CI）。

**真实数据复跑（`build-lead`，1061 事件）**：旧判据 **9/20 分钟误判**、新判据 **0/20**，
与 1.99.19 的手工结论一致。

**新增 `test/35-stall-replay-script.test.mjs`（6 条）**：合成日志钉住四件事——
① owner 有事件时新判据 0 误判，**且旧判据必须误判**（双重断言，防止合成数据是假的）；
② owner 事件也停超阈值 → 新判据必须判停滞（判据没被废掉）；③ `--minutes` 控制回放长度；
④⑤⑥ 缺参 / 找不到日志 / 时间解析失败 → 退出码 2。

**新增文档 §十三～十四**：把"无法人为构造的现场是伪命题"写成判据（三问：有历史数据吗？
时间戳够做 A/B 吗？能固化成脚本吗？），并记录这轮被用户纠正的过程。

验证：`node --test` **1414/1414** 全绿。

## 1.99.19 — 2026-12-11

### 用**历史会话回放**补上"轨迹判据"的真机验证（1.99.14 的未验证项）

1.99.14 给停滞判据补了 `lastOwnerEventAt`，但当时**没法验证**——"组长在干活但没交票"这个现场
无法人为构造。本轮改用**历史会话回放**，把真实误判现场钉成回归。

**取证（session-226682a2 的 build-lead / `01eaf698-…`，984 事件 / 193 次工具调用）**：

- 账本里 `t-1787` 的 `lastReportAt` = **2026-12-10T13:24:51.503Z**（最后一次交票）；
- 该组长会话事件一直到 **13:40:41Z**（`turn/end`），其中 **13:35:46–13:36:17** 正是
  「Debug 87 构建+装机成功」（`BUILD87_DEBUG_DONE` / `1.0/87`）；
- 也就是说：**13:24:51 → 13:40:41 这 16 分钟，它一直在干活、只是没交票。**

**A/B 对照（真实时间戳逐分钟判定，阈值 12 分钟）**：

| 时刻 | 旧判据（9.2.0 只看回报） | 新判据（回报/事件取较大） |
|---|---|---|
13:35:51 | 在动 ✅ | 在动 ✅ |
13:36:51 | **停滞 ❌** | 在动 ✅ |
13:37–13:44 | **停滞 ❌（连续 8 分钟）** | 在动 ✅ |

合计：**旧判据 9/20 分钟误判停滞，新判据 0/20**。这就是当时「被催 23 次」的机制。

**新增 `test/34-stall-real-scene.test.mjs`（6 条，含反证）**：

1. 交票后 11 分钟内不判停滞（新旧一致）；
2. **有 owner 事件**时，超过 12 分钟没交票也不判停滞（新判据）；
3. **反证**：去掉 `lastOwnerEventAt` 回到旧口径 → 同一时刻**立刻判停滞**
   （证明第 2 条的效果确实来自新证据，而不是判据失效）；
4. owner 事件也停 12 分钟以上 → 才判停滞（判据没被废掉）；
5. 两条证据都缺 → 退回 `lastActivityAt`（旧兼容行为不变）；
6. 终态任务永不判停滞。

验证：`node --test` **1408/1408** 全绿。

## 1.99.18 — 2026-12-11

### 把"别堆长规则"落成门禁：每轮注入的协议现在有字符预算 + 反证

用户给的教程（土豆姐提示词）第 5 招原话是「代码库里绝大多数写给 AI 看的纯文字规则都是累赘，
规则越长越拖累模型发挥」，还给了纠错金字塔（改架构 > 类型检查/自动测试 > 实证验收 >
**文字规则倒数第二** > 人工肉眼看）。这条约束的是**我们怎么加规则**，所以本轮把它变成机制。

**新增 `test/33-prompt-budget.test.mjs`（3 条）**：

1. `renderCommanderSection()` ≤ **21,700 字符**（当前 21,640）——想加规则就得**同轮删掉等价冗余**；
2. `renderModeOpening()` ≤ **21,950 字符**（当前 21,891）；
3. 协议里**不得出现已删除的旧口径**（`一次问清`），防止口径回潮后两套相反指令并存。

**预算上调不是改常量**：测试文件头写死三条要求——CHANGELOG 说明「加什么/为什么必须加」、
「同轮删掉了哪些」（净增要记账）、「能程序化的部分已下沉成门禁」。

**反证已验证**：临时往 section 里塞 200 字符垃圾 → 2 条立刻变红。

**新增文档 `docs/lessons-triage-and-layers.md` 第七～十二节**（本轮 1.99.17–1.99.18 复盘）：
① 参考材料先"分拣"再动手（5 招里只有 2 招需新增，1 招已有、1 招是元规则）；
② 口径替换不是叠加（两套相反指令在场 = 没改）；③ 注入预算门禁；④ 验证门禁要**主动构造违规输入**；
⑤ UI 自动化两个真坑（`clickText` 点到 span 导致提交按钮 disabled；composer 0×0 是布局被占）；
⑥ 可重复的验收脚本会回本（`scripts/quota-regression.mjs` 这轮直接复用，一次通过）。

验证：`node --test` **1402/1402** 全绿（1388 + 11 + 3）。

## 1.99.17 — 2026-12-10

### 面向用户沟通三招：复述对齐 / 一次只问一个 / 说人话 + 要拍板什么

用户给的三张教程图，各对应一条协议规则（只在**每轮注入**的 `renderCommanderSection` 渲染一次，
不再往 `COMMANDER_PROTOCOL` 长文抄第二遍——同一规则两处写必然漂移）：

1. **动手前先复述对齐**（图 1：让 AI 用自己的话复述「你觉得我的目标是什么、我正在解决什么问题」）：
   收到**实质性新需求**（不是追问/确认/纯执行）时，第一段固定三行
   「我理解的目标 / 要解决的问题 / 明确不做的」，复述完再规划派活。
2. **一次只问一个问题**（图 2：让 AI 采访你——围绕怎么做决策、从哪获取信息、怎么验收、
   什么时候该求助来提问，**每次只问一个问题**）：澄清用 `ask_user_question`，`questions` 只放 1 个；
   多个疑点先问最影响方向的那个。**这是硬门禁**：`lib/guard.js` 的
   `evaluateOneQuestionAtATime` 在 `tools/pre-execute` 上拒绝 `questions` ≥ 2，
   拒因点明「你这次问了 N 个」、列出前 3 个 `header`，并给出「保留第 1 个 / 合并成一个决策」的出路
   （不教绕过）。配置项 `oneQuestionAtATime` 默认 `true`（`false` 可关，留给确实要批量提问的部署）。
3. **说人话，并写清需要你拍板什么**（图 3：「别用黑话，好好说话……就像人和人聊天那样」；
   配图对比是黑话汇报 ✗ vs「进展：重复扣钱的问题修好了。需要你拍板：今晚要不要上线？」✓）：
   面向用户的汇报固定三段——进展（一句人话，不写实现黑话，工具名与日志原文只放「证据」）→
   需要你拍板（最多 1 项，2–3 个选项 + 推荐；没有写「不需要」）→ 不需要你做什么（可选）。

**这是一次口径替换，不是叠加**：旧口径（把所有疑点合并成一次提问）已删除，
`git grep` 旧字样为空；相关表述同步改写——① `ESCALATION_TRIGGERS` 的歧义链路（section 与长文共用）；
② section 的「问法要求」与「④ 汇总多个小组长的歧义」；③ 长文的「问法要求」、歧义链路小节
（标题 + 正文）、持续接单里「新内容说不清」分支；④ `lib/team-model.js` 的同一条歧义链路规则
（标题 / detail / why）。理由：一次抛多个问题时用户会漏答、答错，方向修正成本更高；
省回合的收益由「选项化 + 推荐项」承担，而不是靠一次抛一堆问题。
同轮删掉了与新规则重复/冗长的旧表述，section 仍受 `test/protocol.test.mjs` 的
22,000 字符 / 212 行预算约束（本次净增 **+161 字符**：21,479 → 21,640，仍在预算内）。

**设计说明（遵循「能门禁就别写文字」）**：本版新增规则合计 ≤ 420 字符（三条 `detail`
分别 76 / 73 / 103，合计 252），可拦的部分全部由 `tools/pre-execute` 门禁承担；
文字只承担无法程序化的格式约束（三段模板、三行复述格式），并由
`test/32-user-facing-rules.test.mjs` 断言「渲染文本里必须出现」。

**测试**：新增 `test/32-user-facing-rules.test.mjs`（11 条，含接线级门禁用例：
2 个问题 deny / 1 个放行 / `oneQuestionAtATime: false` 放行 / delegated 放行 / JSON 字符串参数 /
拒因含前 3 个 header / 旧口径字样不得残留 / 规则长度预算）。

验证：`node --test "test/**/*.test.mjs"` **1399/1399** 全绿；
`check-plugin-locale` / `check-client-bundle` / `check-plugin-release` 三个 devkit 门禁全绿；tag `v1.99.17`。

## 1.99.16 — 2026-12-10

### 回归教训落成门禁：`assignment` 三个名单必须一致（并删掉我自己造的两份副本）

用户要求「总结开发经验与教训，并据此优化该插件及后续插件开发」，本轮把 1.99.13–1.99.15 的
复盘落成**可执行门禁**，而不是只写文档。

**门禁 `test/31-assignment-fields.test.mjs`（5 条）**：`assignment` 有三个必须一致的名单——
① `emptyAssignment()`（新建形状）、② `sanitizeAssignment()`（读盘清洗）、③ 代码里
`assignment.xxx` 的实际读取方。四条判据：
- ① 与 ② 键集合完全相同（否则**同一份记录两套形状**：新记录缺键 → 读 `undefined`，
  读回又补 `null`，`'key' in obj` 结果不一致）；
- ③ 读到的每个键必须在 ②（否则读盘时被静默丢掉 = 写进去也读不回来）；
- ② 的每个键必须被 ③ 读过（死字段腐坏）；
- 回归钉子：`lastOwnerEventAt` 必须在两个名单里。

**反证已验证**：删掉 `emptyAssignment` 里的 `lastOwnerEventAt` → 2 条立刻变红。

**门禁当场抓到两个真问题（都已修）**：
1. 1.99.15 新增的 `lastOwnerEventAt` 只进了 sanitize、**漏了 emptyAssignment**（真实漂移，
   正是这条门禁要防的形态）；
2. 我自己写的 `blockedAt` / `blockedReason` 是**死字段**——写进 assignment 却没有任何读取方，
   等于把「谁被标记为堵塞」存了两份真相（§14.1）。**已删除**，唯一真相是
   `lib/blocked-leads.js` 的台账，并加断言钉住"assignment 里不许出现 blocked*"。

**新增文档 `docs/lessons-triage-and-layers.md`**：本段（1.99.13–1.99.16）完整复盘，六条可复用
判据——修误判只加证据不换证据 / 验收要挑能分辨真相的那一层 / "清空"类需求先量运行时能力 /
拦截器必须消费即清除 / 同一份记录不许两套形状 / 做对了什么。

验证：`node --test` **1388/1388** 全绿。

## 1.99.15 — 2026-12-10

### 停滞判据补「owner 会话轨迹」；判为堵塞要**标记状态**，复用它之前**先清空上下文**

用户截图指出：「这个小组长没有堵塞啊，看轨迹没问题，应该感觉轨迹判断是否堵塞」，
随后补充需求：「判为堵塞时除了更换小组长，还要标记为堵塞状态；下次需要复用这个小组长时，
先清空它的上下文，避免上下文浪费」。

**先说取证结论**（session-226682a2 的 build-lead，会话 `01eaf698-…`）：
它**没有卡住**。时间跨度 11:47 → 13:36，最后一条是「Debug 87 构建+装机成功」
（`unlock_rc=0` / `install_rc=0` / `1.0/87` / `BUILD87_DEBUG_DONE`），期间还写了
586 行预检文档 + 21KB 的 11 章文档。**它一直在推进真活，只是没调交票工具。**

**根因（9.2.0 的判据走偏）**：为了让"零碎调工具假装在干活"能被判停滞，9.2.0 把判据改成
**只看 `lastReportAt`**。于是反方向的情况全被判死：真在推进但不交票 → "失联 14 分钟、催 23 次"。
**单看任何一条都会误判。**

#### 1. 判据：三条证据取较大（改 `lib/task-register.js` 的 `isStalled`）

| 证据 | 含义 |
|---|---|
| `lastReportAt` | 有可验收的进展（9.2.0 的意图，保留） |
| `lastOwnerEventAt`（**新增**） | **owner 会话还在产生事件 = 还活着** |
| `lastActivityAt` / `dispatchedAt` | 兜底（前两条都没有时） |

`lastActivityAt`（旧的"零碎活动"）**故意不参与**——保留 9.2.0 要防的场景（有专门的用例钉住）。

`lastOwnerEventAt` 由 `agent.js` 的 `session/event` 按 `owner.sessionId` 写入
（从组长会话上溯到根会话，**15 秒节流**），落账本字段 `assignment.lastOwnerEventAt`。

#### 2. 堵塞标记 + 复用前清空上下文（新模块 `lib/blocked-leads.js`）

- **标记**：`commander_ticket_update` 换 owner 时，把**旧 owner 的会话**记进堵塞台账
  （`blockedAt` / `blockedReason` / `lastOwnerEventAt` 一起进 assignment）；
  台账落盘（`<stateDir>/blocked-leads.json`），跨回合/跨重启保留，条目上限 200（淘汰最旧）。
- **复用拦截**：`send_message` 指向被标记的会话 → **拒绝**，并给出可执行出路：
  用 `subagent` **新建同名小组长**（新会话上下文天然为空）。
  **拦一次就摘标记**（消费即清除）——台账是"复用那一刻的提醒"，不是永久封禁。

**为什么"清空上下文"是"要求走新会话"**（读运行时源码的结论）：`subagents` 只暴露
`interrupt` / `rootOf` / `dispose`，**没有清空会话历史的 API**；
`compaction.compactIfNeeded(agent, …)` 需要 **live agent**、且只把历史压成摘要（只减不空）、
还受阈值门控。所以能**确定达成**"复用不带旧上下文"的唯一手段就是新会话。这层取舍写进了
模块头与拒因，避免后人以为"我们只是没做"。

#### 验证

- `node --test` **1383/1383**（新增 11 条：台账语义 9 条 + 两条接线断言）。
- 接线断言钉住：换人时必须打标记、复用时必须查台账 + 消费 + 拒因里必须有"新建会话"这条出路。
- **未做真机验证**（如实记录）：这两条都要**重启**才进运行中的宿主，且需要"组长在干活但不交票"
  这种现场才能验；等重启后出现同类现场时，看 `default.json` 里是否出现
  `assignment.lastOwnerEventAt`，以及换人后 `send_message` 到旧 owner 是否被拒。

## 1.99.13 — 2026-12-10

### 新口径改为**真机回归脚本**验收（`scripts/quota-regression.mjs` + 8 条契约测试）

1.99.12 的结论是「在 mock ctx 里改断言测新口径走不通」，本轮补上正确的那一层验收。

**为什么不能再用 mock 单测**：额度记账与**预留位 / `finally` 释放 / 失败 `refund` /
跨模块实例共享账本**耦合，真实时序由工具执行流水线决定。mock 里直接调
`tools/pre-execute` 的监听器拿不到那个时序——实测 mock 里"第一次就超限"，而真机行为是对的。
**选错验收层会给出方向相反的结论。**

**新增 `scripts/quota-regression.mjs`**：不模拟运行时，只对一次**真实会话的产物**做断言。

```powershell
node scripts/quota-regression.mjs --sandbox <沙箱目录> --cap 2 [--json]
```

四条判据（每条对应一次真实事故）：

| 断言 | 不满足意味着 |
|---|---|
| 拒绝样本 `已累计创建 N 个小组长（上限 cap）` 且 `N === cap` | 门禁没生效或计数不准 |
| 成功创建数 `=== cap` | **上限被越过**（原始 bug：8 却建 10 个） |
| 落盘账本额度 `=== cap` | 额度没落盘/少算（重启后多放行） |
| 账本 key 都是 `session-<uuid>` | 测试混进真实数据（1.99.9 污染事故） |

**实测（本轮真机）**：沙箱上限 2 + 分步建 4 个 → `成功创建 = 2`、`拒绝 = 2/2`、
`落盘 = 2` → ✅ 全部通过。
**反证**：`--cap 3`（与配置不符）与 `--expect-created 4`（模拟越限）**都变红**，
证明脚本不是"永远绿"。

**新增 `test/29-quota-regression-script.test.mjs`（8 条）**：用合成沙箱钉住脚本自己的判据
——通过场景 + 5 种失败场景（越限 / 无拒绝样本 / 计数不准 / 没落盘 / 账本里有测试残渣）
都必须退出码 1，`--json` 字段齐全，缺参退出码 2。
**验收工具本身也要验收**：否则"永远绿"的回归比没有回归更糟。

文档：`docs/lessons-quota-and-config.md` 第十节（用法 + 实测 + 为什么挑这一层），
README 新增「分支额度上限的真机回归」小节。

验证：`node --test` **1372/1372** 全绿；真机回归脚本实测通过 + 两次反证变红。

## 1.99.12 — 2026-12-10

### 尝试把 4 条旧口径用例迁到新口径：部分成功，**已回退**（记录结论，不留半迁移的绿）

目标：让 `countQuotaOnAllow: true` 彻底落地（不再有显式固定旧口径的用例）。

**结果**：

- ✅ 两条**迁移成功**：并发不越限、失败归还 —— 证明新口径的并发保护是对的；
- ❌ 两条**迁移失败**：`agent/created` 递增、超限存量只读 —— 它们依赖"child 建成后的递增"，
  而新口径依赖"放行时刻的账本"。

**根因**：两套口径的计数来源本质不同（旧=事件递增+预留位序号；新=放行 bump+占位总数），
断言写法相同但**语义路径不同**——硬迁会得到"看起来测了新口径、其实测的是旧路径"的假绿。

**决定：回退**（`git checkout` 测试与 agent.js），保持 1.99.11 的全绿状态。4 条旧口径用例
继续显式固定 `countQuotaOnAllow: false`——它们保护的是**回退路径**，本来就该固定旧口径。

**新增文档 §九**：这次迁移的完整记录 + 三条可复用判据：
1. 口径切换不要"顺手迁移断言"，两套口径的用例要**明确归属**；
2. 判断一条断言测哪套口径：问「它依赖 child 建成后的递增，还是放行时刻的账本？」
3. 迁移失败要**回退并记录**，不要留着半迁移的红、也不要改断言凑绿。

**下一步（如果要做）**：新口径的断言应**新建**（"放行两次后第三次被拒"、"refund 后恢复放行"），
而不是改写旧的。

验证：`node --test` **1364/1364** 全绿（回退后状态）。

## 1.99.11 — 2026-12-10

### 发现并修掉一个潜伏缺陷：`degenerationGuard` 一直读不到，**退化看门狗从没启用过**

复盘本轮"配置开关不生效"时，顺着同一条线索（`schema` 声明 ≠ `resolveConfig` 读得到）
又查出一个更早潜伏的同类缺陷：

- `agent.js` 写的是 `if (readOptions().degenerationGuard === false) return;`，
  看起来是"默认开、可关"；
- 但 `resolveConfig()` 输出的 `options` 里**从来没有这个键**，于是
  `undefined === false` 恒为 `false` —— 判断条件永不成立，**看门狗从未生效**。

修：在 `resolveConfig` 的 `options` 里补 `degenerationGuard: readFlag(…, true)`
（默认 true，与 schema 默认一致）。**行为变化**：退化看门狗从此真正启用
（它会中断重复输出的退化回合）——这是它本来该有的行为。

**新增门禁 `test/27-config-reachability.test.mjs`（6 条，可证伪）**：

- schema 的每个键必须能被 `resolveConfig({}).options` 读到**或**在 `INTENTIONALLY_UNREAD`
  清单里（每条要求写明理由）；
- 该清单不许腐烂（列进去的键必须还在 schema 里）；
- `options` 不许出现 schema 之外的"幽灵键"；`KNOWN_CONFIG_KEYS` 与 schema 一致；
- 把本次两个事故键（`countQuotaOnAllow` / `degenerationGuard`）钉成回归项。

**反证已验证**：删掉 `degenerationGuard` 那行读取 → 3 条门禁立刻变红。

**新增文档 `docs/lessons-quota-and-config.md`**：本轮（1.99.4–1.99.11）完整复盘，八条可复用判据
（配置可达性 / 事件时刻字段未就绪 / apply 多实例 / 判定路径不能 await / HMR 边界 /
落盘与测试隔离 / 两套口径共存 / 做对了什么）。

验证：`node --test` **1364/1364** 全绿。

## 1.99.10 — 2026-12-10

### `countQuotaOnAllow` 翻成默认开（额度上限修复正式生效），并如实记录"为何仍需重启"

用户问「能不能不重启生效」，先尝试了「运行时覆盖文件」方案，**按用户要求撤掉**（不采用该设计）。
最终就是**把默认值翻成 true**：代码与测试准备好，等下一次重启生效。

**做了什么**：

- `countQuotaOnAllow` 的 schema 默认与 `resolveConfig` 回退都从 `false` 改成 `true`
  —— 即「放行即记账」成为默认额度口径，`agent/created` 读不到 header 的老路不再依赖；
- 两条**旧口径**用例（验证 `agent/created` 增量 + 目录基线这套机制本身）显式固定
  `countQuotaOnAllow: false`，保留旧机制回归价值，且与默认值解耦；
- 验证：`node --test` **1358/1358** 全绿。

**为什么仍要重启（实测结论，写清以免下次再试）**：

- `countQuotaOnAllow` 读的是 `this.config` —— **Loader 在 mount 行时注入的快照**；
- `devkit_fast_restart`（HMR `partialReload`）只**替换模块、重建 fiber**，能换代码，
  但**不会重新 mount 行、也不会刷新这份 config 快照**；
- 改 profile patch 同理：patch 在启动时解析，运行中改文件不重读。
- 所以「配置类」开关的生效方式是**重启**（或重新 mount 行）；HMR 只解决"代码逻辑"改动。

**当前生效状态（重启前）**：运行中的宿主仍是 1.99.9 的 `false` 口径；下次重启后自动变成
`true`，届时额度上限才真正生效（1.99.8 已真机验证：上限 2 → 恰好 2 个建成、磁盘
`count=2`）。

# Changelog

本插件的改动记在这里；版本号按 dsh-plugin-devkit《工作区约定》§2 的档位编码（补丁档 =
修复 / 文档 / 适配 / 重构 / 小功能；功能改造档 = 新增工具 / 组件 / 能力或改变既有默认行为；
整体变化档 = 结构性 / 破坏性），升版与改动同一次提交、发版打 `v<version>` tag。本文件自
1.26.2 起建立，更早的版本记录见 `git log`（各版本有 tag）。

## 1.99.9 — 2026-12-10

### 测试侧把额度账本隔离干净（每用例独立 `stateDir`）；默认值仍保持关，附「翻默认值」的前置条件

1.99.8 遗留：想把 `countQuotaOnAllow` 翻成默认开，但一翻就有用例因额度跨用例串味而红。

**本轮做完的**（测试基础设施，真收益）：

- **共享夹具 `test/helpers.mjs` 的 `makeSettings` 现在每次调用生成独立 `stateDir`**
  （`dsh-quota-settings-<n>`）。额度账本按「账本文件路径」分区缓存，路径由 `stateDir` 决定，
  所以每个 `boot()` 拿到自己的账本，不再因为固定父会话 id 互相吃额度
  （之前实测出现过「已累计创建 23 个」这种跨用例污染）。
- 补上 `node:os` / `node:path` 的 import（否则 `ReferenceError: join is not defined`）。
- 验证：`node --test` **1358/1358** 全绿。

**本轮没做完的**（如实记录）：**`countQuotaOnAllow` 仍默认 `false`**。翻默认值需要把
`test/branch-limit-gate.test.mjs` 里 3 条**旧口径**用例（验证 `agent/created` 增量 + 预留位
这套机制）与 2 条基线用例按新口径重写——两套口径同时存在时，这些断言的计数来源不同。
强行翻值会让「默认开」的绿灯建立在按旧口径写的断言上，那种绿灯不可信，所以停在 `false`。

**前置条件（下一步）**：把这 5 条按新口径重写（判据仍是"能不能越过上限"，只是计数来源
从 `agent/created` 换成"放行即记账"），再翻默认值；届时用 1.99.8 的真机回归脚本复验
（沙箱上限 2、分步建 4 个 → 恰好 2 个建成 + 磁盘 `count=2`）。

## 1.99.8 — 2026-12-10

### 落盘改成「读回 + 单调并集」：跨模块实例不再互相覆盖（真机 `count=2` 对上了）

1.99.7 的遗留：真机行为已正确（上限 2 时恰好 2 个建成），但磁盘账本只记到 `count=1`。

**修**：`saveBranchLedger` 写盘前先**读回磁盘账本并做单调合并**（新增 `mergeInto`）：

- `base` 取大、`count` 取大、`ids` 取并集 —— 三项都单调，所以谁先写谁后写都不会丢；
- 合并结果同时**并回内存**，否则本实例后续判定还会少算。

**顺带修一个双计**：`quotaOf` 原本是 `base + ids + count`，而 `count`（放行即占用）与
`ids`（按 id 记）是**同一批创建**的两种记法 → 合并后会把同一笔算两次。改成
`base + max(ids, count)`。

**真机验收（这次落盘对上了）**：沙箱上限 2 + `countQuotaOnAllow: true`，分步建 4 个 →
第 1、2 个 `started subagent lead-a / lead-b`，第 3 个被 `已累计创建 2 个小组长（上限 2）`
拒绝；磁盘账本 `{"count":2}`，与内存一致（修复前是 1）。

**`countQuotaOnAllow` 仍默认 `false`**（未翻默认值）：功能已端到端验证，但打开它需要现有
单测全部改走新口径——本工作区大量用例复用固定父会话 id、且额度账本是进程级共享状态，
隔离没做完就翻默认值会让测试与执行顺序耦合。开关可随时在 profile patch 里打开。

**测试基础设施（本轮踩到的两件事，已修）**：

- `makeSettings` 现在给每个 `boot()` 生成**独立 `stateDir`**（账本按路径分区）——否则固定
  父会话 id + 进程内共享会让用例互相吃额度（实测出现「已累计创建 23 个」这种跨用例污染）。
- 跨实例回归用例必须**显式共用同一个 `stateDir`**，并在开始时清掉旧账本文件。

验证：`node --test` **1358/1358**（账本套件 14 条，含 3 条合并语义 + 1 条跨实例落盘回归）；
真机 A/B 见上。

## 1.99.7 — 2026-12-10

### 额度账本改成**进程内共享**；并查清「落盘少算 1」的机制（真机未完全消失）

1.99.6 遗留：真机跑完后磁盘 `count=1` 而内存=2（第 3 个被拒时用的是 2）。本轮把它查清到机制层面。

**探针证据**：同一进程里 `apply()` 被调用**两次**（12:11:05.656 与 .660，同 pid）。来源是
`MODE_ROWS` 被 `preset-commander` 与 `preset-cc` **两个 preset 各挂一次**。

**失效序列**（已写成可证伪的回归测试）：两个实例各有一份内存账本时——
B 先加载（快照里没有 P）→ A 写 P → B 再用**自己那份旧快照**整体覆盖磁盘 → **P 被抹掉**。
这精确复现了「内存 2、落盘 1」。

**修**：把账本状态提到**模块级单例**（`SHARED_BRANCH_LEDGERS`），同模块的所有实例共用一份。

**回归测试（能证伪）**：`test/branch-limit-gate.test.mjs` 新增一条，按上面的时序驱动两个
`boot()` 实例，最后**读磁盘文件**断言 P 与 Q 都在。实测：把 `const branchLedgers = SHARED_BRANCH_LEDGERS`
改回 `new Map()` → 测试变红且报 `磁盘账本丢了 P（被另一实例的旧快照覆盖）：session-inst-q,session-inst-r`；
改回来 → 绿。

**仍然存在的疑点（如实记录，未修完）**：真机复验时行为是对的（上限 2 时恰好建成 2 个、
第 3 个被拒），但磁盘账本依旧只记到 `count=1`。合理解释是**模块被实例化了两次**（两个 preset
各自 mount 同一行 → 各自一份模块级 `SHARED_BRANCH_LEDGERS`），而单测里两次 `boot()` 在同一个
模块实例里、所以能测出来。要彻底解决需要一条**跨模块实例**的落盘协议（例如写盘时读回文件并
按 id 取并集，而不是整份覆盖），本轮未做。

**因此 `countQuotaOnAllow` 仍默认 `false`**：生产行为与 1.99.5 相同；落盘口径确定之前不翻默认值。

验证：`node --test` **1355/1355** 全绿（新增 1 条跨实例回归）；真机：上限 2 时 4 次创建尝试
**恰好 2 个建成**、第 3 个被 `已累计创建 2 个小组长（上限 2）` 拒绝。

## 1.99.6 — 2026-12-10

### 查清「上限 8 却建成 10 个小组长」的根因：`agent/created` 时刻读不到 header，额度从没记过数

用户报 `session-226682a2`（`E:\鸡器官识别`）小组长数量超过设置的 8 个。取证结论：

**事实**：该会话 13 次 `subagent` 调用、**10 个不同名字**（07:44–11:03Z）；2257 条事件里
**一次真拒绝都没有**（按门禁的准确文案 `已累计创建 N 个小组长（上限 M）` 全量搜过，
仅有的 3 处命中是它读**另一个会话的投影缓存文件**时带进来的文字）。生效上限确认是 **8**
（`profiles/desktop/cordis.patch.yml:440`）。

**根因（真机探针实测）**：`agent/created` 触发时 `agent.session.requestHeader()` 返回
**undefined**，于是 `noteBranchChild` 永远在「读不到 parentSession」处早退 ——
**额度从来没有被记过一笔**。判定逻辑本身是对的（沙箱把上限压到 2，第 3 个确实被拒），
但**输入永远是 0**。1.96.1 当时只测了"给定计数会不会拒"，没测"计数会不会发生"。

**新增 `lib/branch-ledger.js`（落盘额度账本）+ `test/26-branch-ledger.test.mjs`（11 条）**：

- 口径 `额度 = base（拿不到 id 的历史数）+ ids.size`，`count` 为放行即占用数；
- **单调**（下级结束/重启都不归还，用户 2026-12-07 口径）、**幂等**（同一 childId 只计一次，
  resume 安全）、**跨重启保留**（落盘 + 与目录基线取并集）；
- 损坏文件备份后按空账本启动，schema 不认识不乱猜；单父会话 id 数有上限。

**新增开关 `countQuotaOnAllow`（默认 `false`）**：打开后「放行即记账」（`bumpQuota` 落盘、
工具失败 `refundQuota` 返还），**不再依赖 `agent/created`**。默认关闭以保持 1.99.5 行为。

**真机验收**：上限 2 + 开关打开 + 分步建 4 个 → **恰好 2 个建成**，第 3 个被
`已累计创建 2 个小组长（上限 2）` 拒绝（修复前是 3 个建成、第 3 个也通过）。

**遗留（已知未修，如实记录）**：该轮真机跑完后磁盘账本里 `count` 是 **1**，而内存里是 2
（第 3 个被拒时用的就是 2）。也就是说**落盘可能落后一次 bump**；若此时重启，额度会少算 1。
开关默认关，所以生产行为不受影响；下一轮先查这个持久化时序，再把默认值翻成 `true`。

**同轮顺带**：
- 6 个测试文件缺 `DSH_HOME` 隔离 → 账本会读写用户真实 `~/.dsh`（测试结果不稳定、且污染真实
  额度）。新增 `test/helpers/isolate-dsh-home.mjs`，13 个受影响文件首行 import。
- 账本状态按**账本文件路径分区**（`Map<路径, 状态>`），避免同进程多套组合串味。

验证：`node --test` **1354/1354** 全绿；真机 A/B 见上。

## 1.99.5 — 2026-12-10

### 定位并修掉 `reading 'kind'`：pre-execute 的"放行"不能返回 undefined；`relaxListAgents` 默认开

1.99.4 放宽 `list_agents` 后真机报 `Cannot read properties of undefined (reading 'kind')`，
本轮查清并修复。

**根因（本插件自己制造的）**：`tools/pre-execute` 是 **waterfall**，运行时
（`dsh-tools/lib/pipeline.js` 的 `prepare`）把它的返回值**直接当决策对象**用：

```js
const gate = await this.ctx.waterfall(carrier, "tools/pre-execute", exec,
  () => Promise.resolve({ kind: "allow" }));   // 默认值是 { kind: 'allow' }
...
if (decision.kind === "cancel") ...            // 监听器返回 undefined 就在这里崩
```

而放宽分支写的是 `return undefined` → `decision` 变 undefined → 读 `.kind` 抛错 → 模型看到
"工具报错"。**标准模式正常，是因为没有本插件的监听器**（用默认值 `{kind:'allow'}`）。

修法：放行改为 `return next()`（顺带保证下游门禁照常执行，不短路）。

**定位手段（值得复用）**：`tools/execute` 与 `tools/post-execute` 探针都抓不到 →
说明错误在 **pre-execute**；把探针包在 `next()` 外侧即拿到栈。
（中间绕过一轮：探针里写了 `JSON.stringify(x).slice()`，而 `JSON.stringify(undefined)`
是 undefined，探针自己先抛了，把真异常挡在后面。）

**默认值翻成 `true`**：缺陷已修、真机通过，所以 `list_agents` 在子树规模 ≤ 40 时默认放行；
`relaxListAgents` 保留为运维逃生阀（**故意不 volatile**，不上设置页）。

**顺带修一个配置读取漏洞**：`resolveConfig` 是**显式白名单**——schema 里声明了但没在那里读的键，
调用方永远拿到 `undefined`（开关会永远不生效）。本次就是靠"开关开了却没起作用"现场发现的。
已补进 `options` 并把键数断言从 27 更新到 28。

**真机验证**（devkit web 沙箱、指挥者模式、默认配置）：
- `list_agents({})` → ✅ `lead [running] — root agent`（与标准模式一致）；
- `session_resume_subagents` → 仍不可用（它不在注意力面保留清单里，比 pre-execute 拒绝更早）。

验证：`node --test` **1343/1343**；client bundle / 工具名 / 发版门禁全绿。

## 1.99.4 — 2026-12-10

### `list_agents` 拦截重新评估：按规模放宽（默认关），`session_resume_subagents` 保持硬拦

用户问：分支上限生效后，1.80.0/1.73.0 的无条件硬拦还需不需要、能放宽多少。结论基于
**读运行时源码 + 真机 A/B**，完整评估见 `docs/list-agents-policy.md`。

**代价模型**（读 `app.asar` 确认）：`list_agents` → `subagents.listDescendants` →
**每个节点各一次** `sessionQuery.observeSession`（冷会话要重放日志）。所以代价 ≈
Σ(节点读取成本)——这既解释了 325 节点时 p50 518 秒，也说明"上限生效"不能直接解禁：

- **历史大树不缩**（额度累计、只增不减）；
- **用户可把上限调到 64/64**（理论 4161 节点）；
- **单节点成本与节点数无关**。

**改动**：
- 判据从"无条件拒绝"改为**零 IO 的规模估算**：`createdCount(root) + Σ createdCount(下级)`，
  全部是 Map 查找，不遍历树。≤ 40（默认 8×4 的树正好 40）放行，超预算仍拒绝并附快照。
- 新增 `lib/branch-limits.js` 的 `estimateSubtreeSize()` / `LIST_AGENTS_NODE_BUDGET` / 注册表 `createdIds()`。
- **后台快照刷新也受同一预算保护**：`refreshTeamMembers` 每 15 秒的全树遍历，超预算时降级为
  **单次** `observeSession(root)`（`readDirectChildrenCatalog`）——快照本来只显示 L1 小组长。

**为什么默认关**（新增 `relaxListAgents: false`，**故意不 volatile**）：真机 A/B 发现一个
被旧硬拦掩盖的缺陷——放行后 `list_agents` 在**指挥者模式**抛
`Cannot read properties of undefined (reading 'kind')`，而**标准模式同一调用正常**。
竖着的拒绝反而比一条报错的工具结果好（模型会重试、会困惑），所以放宽先挂开关、
默认行为与 1.99.3 完全一致；缺陷定位后再翻默认值。

**保留不动**：`session_resume_subagents`（不止遍历，还会恢复 agent，p50 530s / max 1279s）、
`wait_agent` 整链硬禁、`team_task_update reassign`、反轮询规则、缓存快照。

**顺带修一处文档漂移**：`lib/branch-limits.js` 与 `lib/config.js` 的注释写「1.92.0 起默认 8 → 16」，
而代码与测试一直是 **8**。已按实际值修正注释（§14.1 同一事实多处副本必漂移）。

验证：`node --test` **1343/1343**（新增 8 条，含"估算器零 IO"与两条防回退接线断言）；
真机 A/B：开关关 = 拒绝 + 快照（与 1.99.3 一致），`session_resume_subagents` 始终拒绝。

## 1.99.3 — 2026-12-10

### 把这一轮的经验教训做成门禁；修 `status` 的返回值漂移

**1. 新增三条门禁**（把教训变成可执行的检查，而不是只写在文档里）：

- `test/22-tool-visibility.test.mjs`——**工具可见性双向往返断言**：
  注册了的工具必须在注意力面保留清单里（否则被**静默隐藏**），清单里的工具也必须真的注册过
  （否则清单腐烂、能力看起来还在）。这是本轮最贵那个坑（`commander_workflow` 注册全对、
  `fiberState=ACTIVE`、诊断 `registered:true`，却始终不出现——根因之一是
  `lib/attention-surface.js` 的 `COMMANDER_KEEP_TOOLS` 白名单静默过滤）。
- `test/23-verb-contract.test.mjs`——**动词返回形状契约**：每个动词都必须返回
  `{ runId, run, action:{action,nodeIds,reason} }`。这条门禁当场抓到两处真漂移：
  `status()` 在"没有运行"与"有运行"两个分支都**缺 `runId` 字段**（别处都是 `runId: null`），
  而渲染器读不到 key 就会退化成 `—`（现场表现是 `运行中（— · — · 模式 —）`）。已修引擎。
- `test/24-client-bundle-hygiene.test.mjs`——手写 bundle 卫生：`require` 说明符、hooks 与
  `require('react')` 的配套、`sidebar.panellist` 与 `main` 同 id、`package.json` / `locale`
  无 BOM、`version` 与 CHANGELOG 顶部一致。

**2. 新增 `docs/lessons-workflow-orchestration.md`**：这一轮（1.97.3→1.99.2）的完整复盘，
按「现象 → 根因 → 正确做法 → 反例」写，含九条可复用判据。

**3. 修正一条被传播的错误认知**（写进文档与门禁注释）：工作区里流传过「手写 bundle 没有
`react` 本体」。**不成立**——`react` 在宿主平台 seed 表里，`dsh-session-enhance` 就
`require('react')` 用 hooks 且真实界面正常。正确规则是条件式的：**要用 hooks 就必须显式
`require('react')`**；不用 hooks 则只 require `jsx-runtime` 即可。
本轮曾据此多做了一轮重构（改成 props 驱动），结果能用但认知是错的。

验证：`node --test` **1332/1332** 全绿（新增 12 条：5 工具可见性 + 3 动词契约 + 4 复用）。

## 1.99.2 — 2026-12-10

### 验收补全：阶段 4 的第四格「等人」——`blocked` 交票落到 `needs_attention`

前一轮已验证 2 并行 + 1 串行；本次补最后一格：**节点拿不到外部条件时不能假装完成**。

真实 E2E（devkit web 沙箱，指挥者模式）：节点 `w1` 的任务书明确要求"需要用户提供外部凭据，
拿不到就交票 blocked，不要伪造"。执行会话照做，磁盘结果：

```
w1  needs_attention  report=blocked
    summary: 本节点未做任何实质工作、未写任何文件…因为继续执行必须由用户提供一项外部凭据
```

看板同步显示：`0/1（0%）· 跑 0 · 待派 0 · **需人 1** · 失败 0`，下一步解释
"没有可派发节点、也没有节点在跑：先把 needs_attention 的节点 retry"。

**意义**：这是"完成判据是磁盘交票、不是模型说了什么"的反向证据——`blocked` 既不算完成，
也不会被当成失败，而是明确落到"需要人看一眼"的状态，看板与工具都能读到。

验证：`node --test` **1320/1320**；真实 UI 见上。

## 1.99.1 — 2026-12-10

### 验收：多节点真实 E2E（2 并行 + 1 串行）通过；README/locale 补齐工作流与看板

`commander_workflow{verb:'plan', parallel:2}` 提交 3 个节点（`p1`、`p2` 无依赖，`s1` 依赖两者）
并 `start` 后，磁盘上的时间线是决定性证据：

```
node  dispatched   ended
p1    07:09:53.454 07:10:10.918
p2    07:09:53.504 07:10:09.882
s1    07:10:10.933 07:10:26.081
```

- `p1` / `p2` **时间区间重叠**且各在自己的会话里 → **真并行**；
- `s1` 的派发时间晚于 `p1` / `p2` 的结束时间（分别 +15ms / +1.05s）→ **真串行**；
- 三个节点都是 `done` 且各有 `report.json`（completed），产物 `p1.txt` / `p2.txt` / `s1.txt` 落盘。

同轮还做了 UI 验收：点左栏「指挥官看板」后概览显示 `r-…·并行串行验证`、`checkpoint`、
并发 `2`、`3/3（100%）`、「节点」页签逐行显示节点状态、执行会话与交票摘要。

文档：README 新增「工作流编排（工作区级）」与「指挥官看板」两节，并更新「加载方式」一行；
`locale/{zh,en}.json` 的 `meta.description` 补上工作流编排与看板。

验证：`node --test` **1320/1320**；locale / 工具名 / 发版三道门禁全绿。

## 1.99.0 — 2026-12-10

### 新增：指挥官看板（阶段 2）——左栏入口 + 中央面板，读出真实运行

左栏一个全局图标（`sidebar.panellist`）+ 中央面板（`main`），两个槽位用**同一个 id**
（`commander-board`）。看板是**全局**的、不绑会话：关掉会话再打开仍能看见工作区进度。

四个页签：**概览**（运行 id / 模式 / 并发 / 进度 / 下一步 / 暂停·终止）、**节点**
（状态 / 依赖 / 执行会话 / 交票摘要 / 重试·跳过）、**运行**（归档列表）、**设置**（记录目录与可用动作）。

数据通路：Host 侧 `/commander-board`（自建 prefix 路由 + `webServer.register`，默认 `auth:'required'`），
客户端 `fetch` 轮询 3 秒（页面隐藏时不发）+ 动作后立即刷新。动作只暴露工具面已有的
`advance / pause / resume / cancel / retry / skip`——看板与模型看到同一组能力，且**不直接写
`run.json`**（所有变更过引擎，否则会绕过幂等与写保护）。

#### 真实 UI 验收（devkit web 沙箱，截图 + innerText 断言）

点左栏「指挥官看板」后，面板读出真实运行：`r-20261210-065157-c4b · 最小验证`、
`manual`、并发 `1`、进度 `1/1（100%）`、下一步 `finish：全部节点已结束`；
「节点」页签表格显示 `写文件 / n-1 / done / session-28ab6a2b-… / completed + 交票摘要`。

#### 实现中踩到的两个坑（都写成了用例）

- **手写 bundle 没有 `react` 本体**（只有 `react/jsx-runtime`），所以看板不能用 hooks；
  改成「槽位 `inject()` 注入外部 store + `props.useBoard(selector)`」的 props 驱动写法。
- **工作区不能靠插件侧猜**：客户端 `workspaces` 服务在沙箱部署里拿不到快照，面板一直空态。
  改成由面板把槽位标准的 `useWorkspaces` 结果报告给控制器（patch 带等值去重，不会循环）。

新增 `lib/board-rpc.js` 与 `test/board-rpc.test.mjs`（8 条：快照传参、路径校验、动作白名单、
503/404 语义、以及「两个槽位必须同 id」「客户端前缀必须与 Host 常量一致」两条结构断言）。

验证：`node --test` **1320/1320**；真实 UI 见上。

## 1.98.0 — 2026-12-10

### 新增：工作流编排接线（阶段 3）——**真实 Loader 端到端跑通**

把阶段 1 的引擎接进真实运行时：按工作区持有引擎、把节点派发成**独立会话**、订阅全局
`session/event` 做 relay、重启对账；并给出模型可见工具 `commander_workflow` 与节点交票工具
`commander_node_report`。

#### 端到端实测（devkit web 沙箱，真实会话）

指挥者会话调用 `commander_workflow{verb:'plan'}` + `{verb:'start'}` 后，磁盘上得到：

```
.commander/run.json                 运行 r-20261210-065157-c4b（manual，parallel 1）
.commander/nodes/n-1/brief.md        任务书（目标 / 验收判据 / 写作用域 / 交票格式）
.commander/nodes/n-1/report.json     执行会话交的票（status=completed + 证据）
```

节点 `n-1` 被派发到**独立会话** `session-28ab6a2b-…`；该会话按任务书写了 `n1.txt`、自己调用
交票工具落 `report.json`；relay 收到 `turn/end` 后按票结算为 `done`，历史两条迁移齐全
（`dispatch` → `report:completed`）。工作区里 `n1.txt` 内容为 `ok`。

#### 接线结构（含四条实测教训）

- **根行 `commander-workflow`（profile 顶层）**：按工作区持有引擎（`Map<workspace, engine>`）、
  全局 relay、启动对账、提供 `commanderWorkflow` 服务；注册 `commander_node_report`
  （`when` = 该会话是不是正在跑节点，用进程内派发索引判定）。
  **不注册** `commander_workflow` —— profile 顶层行注册的工具**不会**被指挥者 agent 看见
  （同部署的 `session_lookup` 在标准模式可见、在指挥者模式不可见）。
- **`commander_workflow` 由 `agent.js`（指挥者 preset 的模式行）注册**，且必须**并入既有
  工单工具那一批 `definitions` 一起注册**：同一个 effect 里"之后再注册一次"（连一个极简探针）
  **不生效**——注册调用成功、不抛错，但工具永远不出现在 agent 工具表里。
- **`lib/attention-surface.js` 的 `COMMANDER_KEEP_TOOLS` 白名单会把不在清单里的工具静默隐藏**
  ——这是本次最贵的坑：工具注册全对、诊断 `registered:true`、`fiber=ACTIVE`，但 agent 工具表
  里始终没有，最后定位到这份注意力面清单。已把 `commander_workflow` 加进去。
- **`advance`/`start` 的返回补上完整 `run`**：此前只回 `runId`，渲染摘要退化成
  「运行中（— · — · 模式 —）」。

#### 新增

- `workflow-host.js`（根行）+ `lib/workflow-service.js`（引擎注册表 / 派发 / relay / 对账 /
  真实 `sessionController` 派发通道）。
- `workflow-orchestrator.js`（preset 子行，作用域即判据）——**当前不挂在组合里**，作为
  备用独立入口保留并有用例覆盖（见上：在 preset 子行里注册工具未能送达指挥者）。
- `test/workflow-service.test.mjs`（15 条）与 `test/workflow-host-wiring.test.mjs`（12 条）：
  钉住「按工作区隔离不串台」「事件只送对应引擎」「交票只能由节点自己的会话写」
  「派发失败要取消刚建的会话」「P0 禁区的三条结构断言」。

验证：`node --test` **1312/1312**；真实 Loader E2E 见上。尚未做的：看板（阶段 2）、
多节点并行/串行的真实 E2E（阶段 4）。

## 1.97.7 — 2026-12-10

### 修复：工具面实测暴露的 5 处引擎 API 缺口（阶段 1 收口）

工具面实现者用**真 store + 真 engine** 探针跑完 `plan → status → cancel → plan` 后报回缺口，
其中一条是**死路**：运行结束（done / cancelled）后再 `plan` 新任务，会被 `mergePlan` 的
「不能丢弃已开始节点」拒绝，而工具面**没有重置动词**——于是"再做一件新活"根本无法开始。

修复（都在引擎，工具文案不用改就能对上）：

- **新运行入口**：`plan` 发现上一轮**全终态**时，先归档该轮、自动 mint 新 runId 开新运行，
  并在 `warnings` 里说明；返回 `fresh: true`。模型不需要学"怎么重置"。
- **`action` 形状统一**：`plan` / `status` / `advance` / `pause` / `resume` / `cancel` /
  `retry` / `node` / `attach` 全部返回 `{ action, nodeIds, reason }`（原来是对象与字符串两套，
  看板与 CLI 会踩）；并给 `advance` / `pause` / `resume` / `cancel` / `retry` / `node` / `attach`
  补上 `runId`（少一次 `status` 往返）。
- **`idle ≠ blocked`**：新增 `PLAN_ACTION.IDLE`；没有运行记录时返回 `idle`，
  `blocked` 只留给"依赖断链 / 等人"。
- **配置 fail-closed**：`mode` / `parallel` 显式给了但不合法时**直接报错**（原来静默夹取或回退默认值
  ——那会让"我设成 2 了"变成假话）；并且**先校验再动磁盘**，无效配置不会留下"归档了半截"的状态。
- **改已派发节点要给警告**：`plan` 覆盖一个已派发节点的验收判据 / 写作用域 / 目标时提示
  「旧任务书不会变，要生效先 cancel 再重试」，避免模型以为改了判据就生效了。

另修一处文档漂移：方案里 `plan` 的入参写成 `nodes + edges`，与契约的**每节点 `deps[]`** 不一致，已改正。

验证：`node --test` **1285/1285 全绿**（新增 8 条：auto-fresh / fail-closed / action 统一 / IDLE /
字段变更警告）。

## 1.97.6 — 2026-12-10

### 修复：`package.json` 被写入 UTF-8 BOM，发版门禁判为不可读

1.97.5 的版本号是用 PowerShell 改的（`Set-Content -Encoding utf8`），**PS 5.1 会写 BOM**
 ——`check-plugin-release` 当场报 `manifest-unreadable: Unexpected token '﻿'`。
 本次用 Node 重写去掉 BOM，并顺手把「改 `package.json` 一律用 `write`/`edit` 工具或 Node 脚本、
 不用 PowerShell 重定向」记进工作区约定的 §9（同一类事故 2026-11-26 已在文档里出现过一次）。

验证：`node scripts/check-plugin-release.mjs` 通过；`package.json` 首字节不是 `EF BB BF`。

## 1.97.5 — 2026-12-10

### 测试：补两条「plan 是合并语义」的断言

并行 writer 在 1.97.4 提交之后又补了两条测试（只是断言，无实现改动）：

- 工具描述必须提醒「把已经开始的旧节点一起列回 nodes」（`plan` 是合并/替换整表，不是重置）；
- `render(status)` 在运行已结束 / 已取消时，给的是**真实可行**的重做路径——
  要么把旧节点一起列回去，要么清掉 `.commander/run.json` 开一条全新运行，
  而不是说一句不存在的「重新提交节点表」。

`node --test test/workflow-tool.test.mjs` 30/30。

## 1.97.4 — 2026-12-10

### 新增：工作流编排引擎（阶段 1，**尚未接线到 live**）

按 `docs/workflow-orchestration-plan.md` 的阶段 1 落地了「工作区级工作流编排」的内核。
**本次不改变插件任何既有行为**：新模块没有被 `index.js` / `cordis.patch.yml` 引用，
`commander_workflow` 工具也还没有注册到任何 preset（接线在阶段 3）——所以发补丁档；
等接线完成、工具可见时再发功能档 `1.98.0`。

新增模块：

- `lib/workflow-contract.js`：共享契约（节点/运行/交票状态、上限、清洗、视图）。
- `lib/workflow-graph.js`：**纯函数内核**——图校验（id 唯一 / 依赖存在 / 无环 / 同写作用域必须有序）、
  `readyNodes`、`blockedNodes`（派生，不落盘）、`nextAction`（唯一决策入口）、状态迁移。
- `lib/workflow-store.js`：工作区记录存储（`<workspace>/.commander/`）——原子写、跨进程锁（含心跳与
  陈旧锁抢占）、读时清洗、损坏备份、归档裁剪、`clearReport`。
- `lib/workflow-engine.js`：调度器 / relay——按名额派发、写任务书、按 `report.json` 结算、
  重试清旧票、重启对账、按 `mode` 自动推进；进程内串行化，事件回调里**不派发**（推迟到宏任务）。
- `lib/workflow-tool.js`：单一动词工具 `commander_workflow`（9 个动词，`output` 为 `{schema, render}`，
  `render` 返回 `ContentBlock[]`）。

三条被单测钉住的硬判据：

1. **依赖没完成不派发**、**`parallel=2` 只派 2 个**（串行 / 并发上限）；
2. **回合结束但没交票 → `needs_attention`，绝不标 done**；**重试必须清旧票**（否则旧票让重试秒完成）；
3. **重启对账**把"running 但会话已不在"标 `interrupted`（可重试），"交完票但没写状态"直接按票结算。

实现时修正了方案里的两处设计（已回写文档 §8.1）：

- 删掉 `sessions.json`，会话绑定并入 `run.json`（同一事实不留两份副本）；
- `schemaVersion` 更高时进入**写保护**（引擎拒写、**拒派发**）——写保护用例撞出一个真实缺陷：
  不落盘却继续派发会**重复派发**同一个节点（已修并加用例）。

验证：

- `node --test` **1277/1277 全绿**（新增 96 条：graph 26 / engine 20 / store 17 / tool 29 / 集成 4）。
- 集成用例用**真 store + 真引擎 + 临时目录**跑通 `run.json` / `brief.md` / `report.json` 的真实路径，
  并用**真工具面**走完 `plan → status` 一整圈（含中文渲染）。
- 尚无真实 Loader 回归：本阶段没有接线，接线后按 §4 补沙箱 + web 模板验证。

## 1.97.3 — 2026-12-10

### 文档：新增「指挥官看板 + 工作流编排」设计方案，并完成 P0 可行性验证

无行为变更（不新增工具、不新增组件、不改既有默认行为）。本次只落一份设计与验证记录：
`docs/workflow-orchestration-plan.md`。

**方案要点**（详见文档）：

- 事实源从会话级提升到**工作区级** `<workspace>/.commander/`（`run.json` / `nodes/<id>/{brief.md,report.json}` /
  `sessions.json` / `runs/` / `locks/`），与本插件现有 profile 级、按 `sessionId` 分区的账本**分工**：
  前者管编排运行，后者继续管临时任务。
- 看板用 `sidebar.panellist` + `main`（同一 id）两个槽位，与 `dsh-lldwb-api` / `dsh-usage-stats` 同款；
  另可用 `sidebar.panellist.trailing` 做「运行中 N」徽标。
- 拆解 / 串行 / 并行 / 等待的**强制点**在引擎：DAG 整批校验、ready 集、并发上限当场占位、
  完成判据看磁盘交票而不是「回合结束」、plan 说 wait 不 override。

**P0 验证结论（真机，已通过）**：在 devkit **web 模板**沙箱 + 临时探针插件里实测，
`sessionController` 可从 Host 插件直接驱动，编排循环四块拼图成立：

```
sessionController=ok
created=session-86b5c593-…   live_session=yes   preset=standard
prompt_accepted=true   wait_reason=idle   output_records=1
saw_user_message=true  saw_turn_end=true
```

即 `create({cwd})` / `prompt(request, signal)` / `wait(request, signal)` 均无需 gateway/peer 上下文，
且跨会话 `session/event` 配 `{ global: true }` 可观察到别人会话的 `turn/end`（relay 自动推进的基础）。

**记录两条实现约束**（P0 现场踩到，后续实现必须遵守）：

- `tools.register` 的 `output` 必须是 `{ schema, render }`，不是裸 JSON Schema；
- `render(args, value)` 必须返回 `ContentBlock[]`（如 `[{ type:'text', text }]`），返回字符串会得到
  `Error: content.some is not a function`；
- headless 沙箱模板不装配 API 层（合成树无 `session-controller` 行），`sessionController` 为 `undefined`；
  验证该类能力必须用 **web 模板**。

下一步按文档「分阶段实施」从**阶段 1（引擎）**开工；实现完成后按功能改造档发 `1.98.0`。

## 1.97.2 — 2026-12-10

### 修复：真实运行时 `agent.name` 不可信，1.97.1 的防抢绑会误拒合法 owner（最终 E2E 发现）

最终构建（1.97.1）的 devkit web 沙箱 E2E 里：`subagent` 派出的 lead 第一次调用
`commander_ticket_report` 被拒——「这张任务（t-1）登记在 final-lead 名下，你不是它」；
指挥官只能先用 `commander_ticket_update` 重绑 owner，让 lead 重试才成功。根因：真实运行时
`exec.agent.name` 既不是派发名、也不是空串，而是泛名 `lead`；1.97.1 在“名字不可信”时仍做
名字比较，于是把**合法 owner 的首次回报**误拒，“按真名修正”也从未生效。单测用 `agent.name`
打桩，看不到这一点。

修复：

- **owner 归属口径**：`owner.sessionId` 是权威（相等 → 放行；已绑定他人 → 拒绝，与名字无关）；
  未绑定 → **默认首次绑定**（主路径必须可用）；防抢绑与改名只在调用者名字**可信**（非泛名）
  时生效，名字不可信时保留登记册原值（不把泛名写回去）。
- **`noteLeadHeartbeat` 匹配改为 `owner.sessionId` 优先、名字兜底**：否则泛名执行者发消息的
  心跳会再次静默失效（1.97.0 修的是字段名，这次修的是身份匹配）。
- 新增 `test/agent-facing-texts.test.mjs`：模型可见文本（协议 / 纪律 / README）里出现的
  `commander_*` 工具名必须真的注册过；并钉住「`dropped` 不在 report 工具里」这条五态口径。
- 清理两处开发者注释里的“六态”旧口径（`guard.js` / `attention-surface.js`）。

验证：

- `node --test` 全绿（1182/1182）。
- **真实 Loader E2E 已在收紧后的构建上重跑通过**（devkit web 沙箱 `final-e2e`）：真实会话
  `request/header` 里 `commander_ticket_report` 的 schema 是五态
  `["progress","waiting","ready","blocked","failed"]`；小组长工具表 30 个、含 report；两次
  调用（第一次被 1.97.1 误拒、第二次成功后落账 `progress`），账本 `history` 可回查、
  `sources.boardTaskId=task-1`；指挥官根会话 24 个工具、不含 report。
- 本次 E2E 的失败样本正是上文的“误拒合法 owner”，修复后由单测覆盖同一路径
  （泛名/空名调用者 → 首次绑定放行；可信名字冲突 → 仍拒绝）。

## 1.97.1 — 2026-12-10

### 修复：防抢绑在调用者名字读不到 / 泛名时可绕过（独立复核意见）

1.97.0 的防抢绑只在调用者名字可读且非泛名时生效：匿名 delegated 调用者（`agent.name` 为空）
或泛名（`lead`）仍能把「未绑定但登记册里已写具体 owner 名」的任务绑到自己名下。修复：未绑定
+ 具体 owner 名时，一律要求调用者名字与登记册一致才允许绑定——**读不到名字不等于 owner**。

验证：`test/ticket-report-tool.test.mjs` 的 owner 用例新增「泛名 / 匿名调用者被拒」断言；
`node --test` 全绿（1179/1179）。纯边界防护，无其它行为变化。

## 1.97.0 — 2026-12-10

### 功能改造：新增执行者窄回报工具 `commander_ticket_report`（修「小组长回报通道不存在」）

事故（`session-3d42f633`，指挥者模式，E:\lldwb-api）：34 个下级会话、14 张工单、25 次
`subagent`、9 次 `interrupt_agent`；12 个下级会话的输入里出现过「用 `commander_ticket_update`
回报」的要求，实际调用 **0 次**。根因不是模型不听话，而是这条通道在执行者侧根本不存在：

1. **工具表**：`EXECUTOR_KEEP_TOOLS` 不含工单工具，执行者看不见；
2. **工具内**：`requireCommander()` 硬拒非指挥者；
3. **账本**：任务按指挥者会话分区，子会话 `getTask()` 会得到「任务不属于当前会话」；
4. **文案相反**：监督器 / 协议 / 层级拒绝阶梯三处要求执行者用 `commander_ticket_update` 回报；
5. **心跳从未生效**：1.65.0 的「小组长发消息 = 一次进度回报」把参数写成 `report:'progress'`，
   而 `recordReport` / `applyReport` 只认 `status`，每次心跳抛「未知的回报状态」并被 catch 成
   debug 日志——`lastReportAt` 长期为 null，监督器反复误报「尚未回报 / 停滞」。

本版修复：

- **新增 `commander_ticket_report`**（执行者窄通道）：只接受 `ticket` + **非终态五种** `status` +
  `summary` / `question` / `next_action`；**不接受** `done` / `cancelled` / `dropped` / 证据 /
  描述 / owner（schema 层就不给）。由 `agent.js` 单独注册，`when` 只对 delegated 放行
  （指挥者工具表不含它），执行体再做一次角色闸门；写账前从子会话沿 `parentSession` 上溯
  **根会话**（读不到 / 断链 fail-closed 不写）；owner 已绑定他人则拒绝，未绑定则首次绑定
  （名字按调用者真名修正、具体名下防抢绑）；后台同步任务板投影。
- **修 `noteLeadHeartbeat`**：`report:'progress'` → `status:'progress'`，并补接线级用例钉住
  字段名（旧写法必须抛错）。
- **修空闲误判**：`supervisor-rules.js` 规则 8 不再把「读不到成员快照」（慢会话
  `listDescendants` 超时）当成「没有下级在跑」——`members === null` 时不产出该提醒。
  现场：17:20:47 注入「没有下级在跑」，而 upstreamquota-lead 当时正在跑（17:29 才结束），
  指挥官据此把 t-1682 提前结算 cancelled。
- **统一文案**：`supervisor-rules.js` / `protocol.js` / `guard.js` / `discipline.js` /
  `config.js` 里要求执行者回报的文本全部指向 `commander_ticket_report`，并保留「没有该工具
  就回 `STATUS:` 三行」的退化说明；README 工具表与注意力清单同步。设计与边界见
  `docs/ticket-report-channel.md`。
- **自审 / 独立审查修正（定稿前）**：
  - 报告工具的 `status` 枚举去掉 `dropped`（它在登记册里映射为 `cancelled` 终态，放给执行者
    等于允许**自取消**，与「终态只能由指挥官写」冲突）；执行者仍可写 `STATUS: dropped` 文本，
    由指挥官决定是否用 `commander_ticket_update` 取消。
  - **owner 名字按调用者真名修正**：E2E 发现 `bindOwnerSession` 可能把 `owner.name` 记成泛名
    （现场 `lead`）而 sessionId 正确；回报时若名字不一致且调用者有真名，落一次 `setOwner`
    修正（sessionId 只绑一次、泛名不采用）。
  - **根会话解析抽成 `lib/root-session.js`**（纯函数）并补 9 条单测：1 层 / 2 层 / 冷祖先
    `sessionParents` 兜底 / 成环 / 超深 / 断链（没有父会话但不是已知根）/ sessionId 缺失 /
    header 抛错 → `undefined`（写路径 fail-closed）。`agent.js` 只做接线。
  - **owner 防误绑**：未绑定、但登记册里已写具体 owner 名时，只允许同名执行者绑定并落账；
    别的会话先报不会把任务"抢绑"到自己名下。
  - **模型可见文案同步五态**（独立审查 M1）：`protocol.js` 的 `state-seven` / `register-report` /
    `report-format`、`discipline.js` 的 §2.9、`guard.js` 的层级拒绝阶梯、README 的回报段落
    全部改成「STATUS 六态；report 工具只收非终态五种；`dropped` 只写在 STATUS、由指挥官
    结算」，不再声称 report 会映射 `dropped→cancelled`。
  - 补**接线级测试**：`when` 门控（执行者可见 / 指挥官不可见 / 读不到放行）；
    `send_message` 心跳真的落账（钉住 `status` 字段名，防 1.65.0 那类"字段名写错被 catch
    吞掉"的假绿）。
  - 报告工具返回值带 `write_protected`（写到写保护账本时与其它工单工具一致）。
- **顺带修正派发标记文案**：建单返回与工具描述里的 `[commander:ticket=t-N]` 改为门禁实际
  认的 `[ticket:t-N]`（`[commander:ticket=` 只用于**任务板描述**）。现场：`session-3d42f633`
  seq 207 模型照抄这个错误标记派发，seq 209 被门禁拒绝「首行任务标记格式不对（要
  `[ticket:t-1666]`）」，多烧了一轮。

验证：

- `node --test`：**1179/1179**（基线 1149 + 新增 30）。
- 真实 Loader E2E（devkit web 沙箱，指挥者模式，真实模型），lead 自己做的一轮：
  根会话 `request/header` 24 个工具（含 create/update/tickets，**不含** `commander_ticket_report`）；
  派出的 `report-lead` 会话（preset commander / origin subagent）工具表 30 个、**含**
  `commander_ticket_report`；真实调用 `{ticket:"t-1",status:"progress",summary:三行}` 成功，
  返回 `assignment.report=progress` 与 `lastReportAt`；账本 `t-1` → `working` /
  `owner=report-lead`（sessionId 已绑定）/ `report=progress` / `lastReportAt` 已写 /
  `board=task-1`（投影已建）。
- 独立验证者的一轮 E2E（另一个 web 沙箱）：小组长**两次**调用成功（`progress` 与 `ready`），
  tool result 原文、账本 `history` 两条 `kind:"report"`、任务板投影、指挥官 24 工具表不含该
  工具、执行者表不含 update/create、schema `additionalProperties:false`；之后指挥官按 `done`
  结算并由独立核对小组长出 `VERDICT pass`。两轮 E2E 的构建早于「去掉 dropped」「owner
  名字修正」「根解析断链保护」三项收紧；这三项是**语义收紧 + 纯函数重构**，不改变
  「工具可见性 / 根会话落账 / 投影」这条 E2E 验证的接线，最终构建的枚举由单测钉住：
  `test/ticket-report-tool.test.mjs` 断言 `status` 恰为非终态五种（progress / waiting / ready /
  blocked / failed），`dropped` 直传 execute 必须被拒。**收紧后的真实 E2E 见 1.97.2：已重跑
  通过**（该轮同时暴露了 1.97.1 防抢绑误拒合法 owner 的问题，已在 1.97.2 修复）。
- 反证（工具可见性）：`test/attention-surface.test.mjs` 断言执行者保留清单含该名字、指挥者
  保留清单不含；独立验证者用插件自己的 `computeHiddenTools` 喂真实 Loader 抓到的 30 个
  小组长工具名验证：含该条目 → 不隐藏，删掉 → 进 deny（会被 `tools.restrict` 摘掉）。
  真实 Loader 的「删掉后重跑变 unknown tool」未做（时间盒内降级，已如实标注）。

## 1.96.4 — 2026-12-10

### 测试：补「额度按父会话分区」的跨会话用例（1.96.1 全局监听接线的回归门禁）

1.96.1 把分支计账改成**全局监听**（`agent/created` / `agent/disposed` + `{ global: true }`），
这是「上限 8 却建到 23」的修复。但随之而来的新风险没有用例覆盖：全局监听会让**每个** agent
的注册表都收到**所有**会话的创建事件——如果分区键写错（按进程计数、或把活子集当累计），
A 会话建满就会把 B 会话的额度吃光。

`test/branch-limits.test.mjs` 新增一条用例：单个注册表同时喂 `session-A`（3 个）与 `session-B`
（1 个），断言

- `count` / `createdCount` 各自独立（A=3、B=1）；
- B 的上限 2 在 A 已建 3 个之后**仍放行**（`evaluateBranchLimit` → `allow`）；
- A 到顶时拒绝原文带**自己的**计数（`累计创建 3 个`）；
- `remove` 只减少同会话的活子集、**累计额度不归还**，且不影响别的会话。

纯测试改动，无行为变化。

## 1.96.3 — 2026-12-09

### 修正：按独立审查意见补全版本约束细节与事实性引用

1.96.2 交付后经独立只读审查（提交级复核 + 独立跑测试与门禁），审查结论为可交付，三条非阻断
建议逐条落实：

- 补全 devkit §2 的两处摘要性省略：补丁档的「小功能」限定（只加参数 / 设置页字段 / 小按钮
  小面板等增量，不新增工具或组件、不改变既有默认行为）；整体变化档的「用户必须改配置或
  重装才能继续用」判据。
- 修正事实性引用：两条被吞规则来源写作「9.1.0」，实际是版本重编号后的 **1.32.0**（原 9.1.0）；
  1.96.2 条目与测试注释同步改正。
- 修正 1.96.2 的验证表述：发布门禁是「通过（1 条既有 `readme-process-narrative` 误报警告：
  README 第 77 行，父提交已存在）」，不是「全绿」。
- 对齐术语：session-summary 的发版档位从「小改 / 大改」改为 devkit 口径（修复 / 文档 / 小功能
  → 补丁档；新增工具 / 组件 / 能力或改变既有默认行为 → 功能改造档）。

### 验证

- `node --test`：**1147 pass / 0 fail**（版本约束用例新增 2 条断言，测试数不变）；
- 协议 section：21,028 字符 / 201 行（预算 22,000 / 212）；
- devkit 门禁：locale / 工具名 / 发布门禁（离线）通过；
- web 沙箱真实 Loader E2E：指挥者模式系统提示词仍含新版本口径、旧措辞不在（复跑）。

## 1.96.2 — 2026-12-09

### 优化：版本约束改为「项目规范优先，没有额外要求时按插件开发插件（devkit）的插件版本约定」

用户要求（2026-12-09）：指挥官对版本的约束，在没有额外要求（例如项目特定要求）时，按
`dsh-plugin-devkit` 对插件版本的约束方式处理。

- 新增工作纪律（长文 §4 + 紧凑版一句）：先遵循项目自身的版本 / 发版规范；项目没有额外
  要求时按 devkit《工作区约定》§2 的档位编码——任何改动（含纯文档 / 注释）都升
  `package.json` 的 `version` 且与改动同一次提交；补丁档 = 修复 / 文档 / 适配 / 重构 /
  小功能；功能改造档 = 新增工具 / 组件 / 能力或改变既有默认行为；整体变化档 = 结构性 /
  破坏性；新插件从 `0.0.1` 起，不按改动次数抬高版本；发版打 `v<version>` annotated tag。
- 修掉与工作区约定冲突的旧措辞：`版本号可分开`（协议 section / 长文 / 六段工作流里要求
  版本号可以单独成提交，与「升版与改动同一次提交」冲突）、`新能力走中版本`（协议长文与
  README 的外部并发写者规则里，与小功能走补丁档冲突）。
- 注意力面备忘（指挥者根会话每轮可见）补上版本口径；六段工作流 skill、session-summary
  与 code-review 的发版细则改成「项目规范优先，无额外要求时按 devkit」。
- 顺带修复：`WORK_DISCIPLINE` 长文里 1.32.0（版本重编号前的 9.1.0）引入的两条纪律是对象而非字符串，被渲染成
  `[object Object]`（「最后一段当场做完：验证 + 产物」「同区域串行、换人先接管」），
  现补成 §7 / §8 两节，两条规则重新可见。

### 验证

- `node --test`：**1147 pass / 0 fail**（新增 `test/version-constraint.test.mjs` 6 个用例：
  新约束在场、紧凑版在场、旧措辞消失、section 同一次提交口径、备忘口径、`[object Object]` 不再出现）；
- 协议 section：21,028 字符 / 201 行（预算 22,000 / 212）；
- devkit 门禁：locale / 工具名 / README 发版门禁（离线）通过（发布门禁有 1 条既有
  `readme-process-narrative` 警告：README 第 77 行，父提交已存在）；
- 真实 Loader：web 沙箱 + 指挥者模式 E2E，读回系统提示词含新版本口径（详见本次发布记录）。

## 1.96.1 — 2026-12-09

### 修复：分支上限硬门禁在真实会话里完全没生效（上限 8 却建了 23 个小组长）

用户现场（session-af588779，2026-12-08 → 12-09）：指挥者模式 `maxTeammates = 8`，同一会话
累计创建了 **23 个小组长**；整个会话**只有第 24 次尝试**收到「已累计创建 23 个（上限 8）」的
拒绝。会话里的 system prompt 渲染出的配置值（seq 16，12-08 10:36）就是 8，并非中途改配置。

根因（两个独立缺陷，纯函数单测都覆盖不到）：

1. **实时计数是死的**：`branchRegistry` 只由 `agent/created` / `agent/disposed` 维护，而这两个
   事件是 **scope-filtered** 的（运行时契约：`agent-scoped listeners receive only that agent`）。
   模式行是 preset 子行、活在该 agent 自己的 scope 里——它只能收到**它自己**的创建事件，
   收不到它创建的下级。同一原因 1.93.1 已把工具表屏蔽从 `agent/created` 挪到 `turn/start`，
   但分支计数没跟着改。旁证：账本里 201 张任务的 `owner.sessionId` 全是 `null`
   （`bindOwnerSession` 同样依赖 `agent/created`）。
2. **基线读取 fail-open 且被冻结**：唯一兜底是 `subagents.listDescendants()`（递归整棵子树，
   该会话 55 个会话、根日志 3.3–5.5MB），2.5 秒超时后**放行**；且第一次读到 0（空树）就缓存，
   此后永远 0。现场：12-08 第一次创建在空树上读到 0 并缓存 → 21 个创建全部放行；12-09 重启后
   前两次又碰上大树读取超时 fail-open → 22、23；直到第 24 次（13:39）才第一次读回 23。

修法：

- **分支计账改为全局监听**：`ctx.on('agent/created'/'agent/disposed', …, { global: true })`，
  只做计数（Cordis 的 dispatch 对 `global` 钩子跳过 scope filter）。工具表屏蔽 / 监工跟踪 /
  Team 开关这类「按 agent 的动作」不跟过去，避免作用到别人的 agent 上。
- **基线只读根目录**：优先用 `sessionQuery.observeSession()` 的 `subagentCatalog` 投影
  （与运行时 `listChildren()` 同源），不递归读整棵树；读不到再退回 `listDescendants()`。
- **计数口径修正**：`基线 + 基线之后的新建 + 派发中的预留位`（不再用 `max`，否则基线之后
  的新建会被基线吃掉）。
- **并行派发预留位**：同一步多个 `subagent` 调用都在 child 建成前判定——放行时当场占位、
  child 建成兑现、工具失败归还、30 秒过期；否则一组并行调用能一起越过上限。
- **分支门禁挪到授权/工单门禁之后**：被授权门禁拒掉的尝试没有真的派出去，不能占额度。
- **基线读不到不再静默放行**：拒绝本次新建，给「稍后重试 / 复用现有成员 / 调大上限」三条
  恢复路径；失败记 30 秒冷却。`0 = 不限` 时不读基线。
- 超限存量只读规则（`send_message`）的「最近活跃」也改为全局 `session/event` 刷新。
- `createBranchRegistry().add()` 改为返回「是否首次记录」，resume 的重复事件不重复计额度。

验证：

- 新增 `test/branch-limit-gate.test.mjs`（9 个用例）：复现运行时作用域过滤（agent 事件只送给
  `global` 监听），断言 cap+1 被拒、只读根目录拿到基线、读不到基线时拒绝、`0 = 不限`不读基线、
  **并行调用不能一起越限**、工具失败归还预留位、超限只读按最近活跃挑前 n 个；
- `node --test`：**1141 pass / 0 fail**；
- 真实 Loader（devkit web 沙箱 + `指挥者模式` + `maxTeammates: 1`，桌面同款 web-app 组合）：
  同一回合依次建两个小组长 —— 第 1 个 `started subagent lead-a`，第 2 个被拒
  「已累计创建 1 个小组长（上限 1）」；日志里 2 次调用 / 1 次创建 / 1 次拒绝。
  旧代码在这条链上会两次都放行（内存计数 0 + 空树基线缓存 0）。

## 1.96.0 — 2026-12-08

### 新增：验收交给独立核对小组长（`VERDICT` 门禁）

指挥官没有核验工具（Office 解包 / `pdf_inspect` / `git_status` / 跑测试都在执行边界外），
此前"验收"只能看执行者的文字报告。现在：

- 协议新增「验收交给独立核对小组长」：整会话复用**一个**核对小组长（建议 `verifier`），
  批量核对；任务书写清 ticket / 判据 / 产物路径 / 必须实际运行的命令；报告逐单
  `VERDICT t-N: pass|fail — 证据：…`；
- **确定性门禁**：`commander_ticket_update` 把工单结算成 `done` 时，除了原有的验收判据、
  可回查证据、子树与依赖检查，还要求 `evidence` 里有一条 `kind:"review"`、`ref` 非空、
  `summary` 含 `VERDICT … pass` 的独立核对结论；没有就拒绝并给出补法；
- `requireEvidence: false`（`supervisor.requireEvidence`）时该项与证据项一并跳过。

### 新增：问用户前必须先排查（确定性门禁）

- 运行时对子代理的 `ask_user_question` 是硬拒绝（`DELEGATED_CALLER`），所以**只有指挥官能问**
  （执行者工具集里本来也没有它）；协议明确"不要教小组长直接问用户"；
- 指挥官调用 `ask_user_question` 前，本回合必须已有 **≥2 次工具结果**，否则门禁拒绝并给出
  "最小排查 + 三段式（已确认 / 已尝试 / 为什么必须由用户决定）"的纠正；读不到会话事件时
  fail-open；
- 协议明确禁止拿用户当设计选择器：选库、命名、目录结构、先做哪一半等能自决的不许问；
  只有四类才问（用户偏好/取舍、授权与风险、外部知识、需求歧义）。

### 验证

- 新增 `test/guard-ask.test.mjs`（6 个用例）与 `test/guard-settle.test.mjs` 的 ②b 组；
  接线测试补齐 VERDICT 证据；`node --test`：1132 pass / 0 fail；
- 协议 section 增加两节，长度预算 20,400 → 22,000 / 212 行（两项都是每轮必须生效的硬规则）。

## 1.95.1 — 2026-12-08

### 修复：live 会话的用户消息事件形状不同，导致完成时改名取不到任务文本

1.95.0 的 housekeeping 从 `event.data.message.content` 取首条任务消息，但运行时 live
`user/message` 是 `event.data.content`（块数组）；重启后在真实沙箱复跑，改名逻辑执行了却
`title: ""`，标题仍是 DSH fallback。

修法：`firstTaskText()` 同时认 `data.content` 与 `data.message.content`，并跳过
`<system-reminder>` 注入消息。实测（沙箱 web + 真实模型，生成小组长 post-lead5）：
子会话 `session/title` 变为 **`source: "user"`**、标题 `小组长：这是一个极简的连通性测试任务。…`。

### 同轮重启后验证（手动 E2E）

- devkit 1.17.0：`devkit_ui_open` 在**未手工放凭据**的沙箱里自动注入 4 个 API key（9 个扣下），
  完整 E2E 一轮真实模型成功；
- 指挥者根会话：27 个工具、`write/edit/pwsh/schedule_create` 不在请求工具表、精简 memo 生效；
- 小组长：41 个工具（执行工具保留、指挥向工具被摘）、memo 生效、完成时自动改名成功；
- 设置页默认值显示 6 / 8 / 4；
- 完成时压缩阈值（120 事件）在短会话未触发，由单测覆盖。

## 1.95.0 — 2026-12-08

### 默认限额改为 6 / 8 / 4（用户 2026-12-08 指定）

小组长与子智能体会被**复用**（`send_message` 冷恢复、`session_resume_subagents`），
不需要一次开那么多。三个默认值同步改（schema 默认 + 读取器回退 + 门禁回退 + 协议文案 +
设置页 fallback，避免"三层数字打架"）：

| 配置 | 旧默认 | 新默认 |
|---|---:|---:|
| `maxActiveTasks`（同时在跑任务） | 8 | **6** |
| `maxTeammates`（本会话累计小组长额度） | 16 | **8** |
| `maxFanoutPerLead`（每位小组长累计子智能体） | 4 | 4（不变） |

### 新增：小组长 / 子智能体完成时自动改名 + 按需压缩

`lib/housekeeping.js` 在该会话 `turn/end` 后（延迟到宏任务，避开 `session/event` 发布窗口的
append 重入保护）做两件事：

- **改名**：只覆盖空标题 / DSH fallback 标题（用户或 provider 标题保留），标题取首条任务消息，
  形如 `小组长：修复登录按钮不响应` / `子智能体：…`；便于复用后在会话列表里辨认；
- **按需压缩**：自上次压缩后新增事件 ≥ `HOUSEKEEPING_COMPACT_MIN_EVENTS`（120）且 agent 仍空闲时，
  调 `compaction.compactNow(agent, signal, 'dsh-commander-mode-housekeeping')`；失败只告警。
- 只处理 delegated（小组长 / 子智能体），根会话不动；L1（指挥者 preset）与 L2（专家 preset 的
  `executor` 行）都安装。

### 验证

- 新增 `test/housekeeping.test.mjs`（6 个用例：文本清洗 / 首条消息 / 角色前缀 / 标题覆盖策略 /
  改名+压缩一次 / provider 标题保留）；
- 默认值相关测试与 README/CHANGELOG 数字同步；全量 `node --test` 见提交记录。

## 1.94.0 — 2026-12-08

### 新增：注意力面扩展到小组长与子智能体（`attention.leanDelegated`）

1.93.0 只裁了指挥者本人；小组长（L1，继承指挥者 preset）仍背着约 9.5 万字符的 devkit
约定（session-measure 实测 commander 子代理 sys p50 94,952）与整套无关工具。1.94.0 起：

- **执行者保留清单**（`EXECUTOR_KEEP_TOOLS` + `EXECUTOR_KEEP_PREFIXES`）：保留读写/命令/
  job/Office/git/annex/情境工具包（ssh/浏览器/桌面/安卓/视频，skill 门控）/`subagent_*`/
  devkit/任务板；摘掉纯指挥向的 `session_*`、`schedule_*`、goal、ralph、`preset_audit`、
  `orphan_recovery_*`、`wait_agent`、`commander_ticket_*`、`ask_user_question` 等；
- **prompt**：delegated 也把 `devkit:workspace-conventions` 换成精简备忘（不再 9.5 万字符）；
  **Office 规范仍保留给执行者**（只有根会话摘 `office:*`）；
- **L2 专家 preset**：新增轻量行 `dsh-commander-mode/executor`（`executor.js`），在专家
  preset 内做同一套工具限制 + guidance 摘除（专家 preset 不挂模式行，原先完全覆盖不到）；
- 新配置 `attention.leanDelegated`（默认 `true`；设 `false` 恢复小组长/子智能体完整工具集与
  完整约定）；`keepTools` / `hideTools` 对两层同时生效。

### 验证

- `node --test "test/**/*.test.mjs"`：全绿（新增执行者保留清单 / delegated prompt / 前缀保留
  用例；专家 preset 行数断言更新）；
- 完整 E2E：根会话 `--forbid-tools` 仍通过；小组长 / 子智能体的工具表与 system prompt 由同一
  套函数在 `turn/start` 应用（与 1.93.1 修复共用同一时机）。

## 1.93.1 — 2026-12-08

### 修复：工具表屏蔽在真实 Loader 里从未生效（挂错事件 + `tools.resolve` 顺序）

完整 E2E 读回 `request/header.tools` 发现：指挥者根会话的请求工具表仍有 54 个工具
（含 `write`/`edit`/`pwsh`/`devkit_*` 等）——真实历史 commander 会话（99 个工具）同样如此。
在沙箱里加诊断（写 `DSH_HOME/commander-restrict.log`）后确认了三件事：

1. **`agent/created` 在下不会送到 preset 子行**：监听器注册成功，但事件收不到（探针无记录）；
2. **`agent/pre-step` 会到，但 `tools.resolve()` 在它之前**（运行时先解析工具、再派发
   pre-step），所以在那里面 restrict 晚了一步；
3. **`user/message` 的派发时机不可靠**：首回合它在 pre-step 之后才到。

修法：

- 在 `session/event` 的 **`turn/start`**（回合开始、步骤准备之前）对指挥者本人调用一次
  `restrictExecutorToolsFor()`；保留 `user/message` 作兜底。一个 agent 只挂一次（WeakSet）。
- `tools.restrict()` 对**任一未知工具名**整体抛错，而 `blockedTools` 是跨部署默认清单
  （本部署没装 ssh / 桌面 / plugin_manager 等任一项时，旧实现整次失败、一个也没屏蔽）。
  现在先按该 agent 可见工具（`agent.ctx.tools.definitions(agent)`）过滤 deny，再从
  unknown 报错里解析未知名剔除重试（最多 4 轮）；已知的全部照常屏蔽，执行期仍由
  `blockedTools` 兜底。
- 新增 `test/attention-surface.test.mjs` 覆盖：未知清单剔除后继续、单数/复数解析、
  restrict 一直失败的降级、旧运行时无 API。

验证（官方运行时 + web 沙箱，真实模型一轮）：

- `node --test "test/**/*.test.mjs"` → 1118 pass / 0 fail；
- devkit 完整 E2E（`scripts/e2e-preset-ui.mjs`）：切「指挥者模式」→ 回复 `DEVKIT_E2E_OK`；
  `--forbid-tools write,edit,pwsh,office_convert,schedule_create,devkit_sandbox_run,git_commit`
  **全通过**；同轮 `--system-contains 指挥者精简版` 也通过（工具面与提示词面同时生效）。

## 1.93.0 — 2026-12-07

### 新增：指挥者注意力面（工具与提示词只裁指挥者本人）

依据用户 2026-12-07 的指导：「LLM 的注意力是稀缺资源，内容越杂，效果越差」，并参考极简模式
（minimal：2 个模型工具、46 字符人设）。指挥者只需要判断与调度，不需要全套执行工具；但
preset scope 与小组长 / 子智能体共享，不能直接删工具。实现落在运行时
`agent.ctx.tools.restrict()` 的 per-agent 层次：

- `attention.leanTools`（默认开）：保留判断 / 调度 / 只读侦察工具（读工具、web、skill、
  ask_user_question、todo_write、team_task_*、subagent / send_message / list_agents、
  commander_ticket_*、只读侦察半边与 devkit 只读三件），其余从**指挥者本人**工具表摘掉；
- `attention.leanPrompt`（默认开）：devkit 的 `devkit:workspace-conventions` 换成
  「指针 + 关键门禁」精简备忘；`dsh-office` 的 `office:*` section / context 丢弃；
  被隐藏工具的 `tool:<name>` guidance 段落摘除；
- `attention.keepTools` / `hideTools` 可追加保留 / 强制隐藏；
- 小组长与子智能体不受影响（各自 agent scope 上求值）；旧运行时没有 `tools.restrict` 时
  退回执行期拒绝。

### 改：分层压缩策略不再覆盖用户配置；pruner 阈值保住验收报告

- `lib/compaction-policy.js` 只返回摘要要点（`summaryFocus` / `keepNotes` / `rationale`），
  不再返回 `pruneRatio` / `compactRatio`，也不再夹回官方默认——修掉「用户在
  `dsh-session-enhance` 配置的压缩比例被静默忽略」；删除没人消费的 `warningRatio`；
- `tool-result-pruner` 阈值 8192/4096/1024 → **12288/8192/2048**：子代理结算文本上限是
  12,000 字符（`lib/specialists.js` 的 `MAX_RESULT_CHARS`），旧阈值会在第一次 L1 微压缩时
  把一整份验收报告腰斩；
- `dsh-session-enhance` 的全局压缩配置从此在指挥者模式生效（默认 0.6 / 0.8）。

### 配置

- 新增 `attention: { leanTools, leanPrompt, keepTools, hideTools }`（加载期配置，
  改完需重启宿主；`attention` 不进 `blockedTools`，也不影响执行期门禁）。

### 验证

- `node --test "test/**/*.test.mjs"` → 1114 tests / 1114 pass / 0 fail（新增
  `test/attention-surface.test.mjs`，更新 `test/compaction-policy.test.mjs`、
  `test/config.test.mjs`、`test/capabilities.test.mjs`、`test/plugin.test.mjs`）；
- locale / 工具名 / 发版门禁脚本结果见本次发布记录；
- Host 半改动需**完全退出并重开 DSH** 才生效（重启会 dispose 运行中的子代理）。

## 1.92.0 — 2026-12-07

### 改：三个限额的默认值定为 8 / 16 / 4；设置页文案大幅精简（用户 2026-12-07 指定）

用户截图并指定：「把这个设置成默认值，并且优化这个设置页面的文案，现在太啰嗦了」。

**默认值**（`lib/config.js` schema 默认；包内 patch 仍然一个都不写，见 1.91.0）：

| 键 | 旧默认 | **新默认** | 口径 |
|---|---|---|---|
| `maxActiveTasks` | 6 | **8** | 活跃数（同时处于 working 的任务数） |
| `maxTeammates` | 8 | **16** | 本会话累计创建的小组长额度 |
| `maxFanoutPerLead` | 4 | **4**（不变） | 每位小组长累计创建的子智能体额度 |

- 读取器与协议文案、`dispatch-gate` 回退值、`client.js` 的 fallback、`DEFAULT_MAX_LEADS` 全部对齐到新默认，
  避免再出现「三层数字打架」；
- 顺带修 `readMaxActiveTasks()` 的夹取上限 32 → **16**，与 schema 上限一致（此前显式写 20 能绕过 schema 的 16）。

**文案精简**（设置页整体）：

- 标题行 + 一句说明即可说清的部分不再重复：限额 intro 从 6 行压到 1 行，三个字段提示各压到 1 行；
- 专家模板的 intro / 恢复提示 / 保存提示同样收紧；
- 精简后仍保留的关键语义（有测试钉住）：活跃数是「活跃数」口径、额度是「累计、只增不减、结束不归还、
  跨重启保留」、0 = 不限、范围 0–16 / 0–64。
- 新增**词典一致性门禁**：`locale/*.json` 的 `settings` 值必须逐字出现在 `client.js` 词典里
  （1.92.0 之前 en 已漂移 4 个键）。

**用户本机**：desktop profile 的 patch 里原有三行显式值（`maxTeammates: 16` / `maxActiveTasks: 8` /
`maxFanoutPerLead: 4`）已删除——它们与新默认同值，行为不变，但避免「把默认值写死成配置」。

### 验证

- `node --test "test/**/*.test.mjs"` → 1104 tests / 1104 pass / 0 fail；
- UI 沙箱：新默认值 8 / 16 / 4 显示为「真实生效值」，两张卡片文案为一句话版，0 控制台错误。

### 生效方式

Host 半（`lib/config.js` 默认值、协议文案）：**完全退出 DSH 再重开**；
设置页文案属浏览器半，F12 重载即可。

## 1.91.2 — 2026-12-07

### 改：设置页标题定为「指挥官模式设置」（用户 2026-12-07 指定）

1.91.1 把页面标题改成了「指挥者专家模板」，用户指出**页面标题该说明这是哪个模式的设置**，
不是复述页内那块列表的名字：

- 标题：`指挥官模式设置` / `Commander mode settings`（client 词典 + `locale/*.json` 的 `settings` 段同步）；
- 页内小节名保持「专家模板」——那才是这块列表的名字，标题与小节各司其职；
- README 里「设置 → 插件 → …」的入口路径同步；
- 测试改为断言新标题，并显式断言页面标题不再是「指挥者专家模板」。

### 验证

- `node --test "test/**/*.test.mjs"` → 1104 tests / 1104 pass / 0 fail；
- UI 沙箱：插件列表与设置页标题显示「指挥官模式设置」，两张卡片、展开编辑正常，0 控制台错误。

### 生效方式

浏览器半（`client.js` + 词典）：**F12 → Console → `location.reload()`**。

## 1.91.1 — 2026-12-07

### 改：设置页改名「指挥者专家模板」+ 界面整理（用户 2026-12-07 要求）

用户原话：「① 优化设置页界面 ② 把「指挥者专家名册」改名为「指挥者专家模板」」。

- **改名**：设置页标题、页面内文案、按钮与提示里的「名册」统一改为「模板」
  （「恢复预置名册」→「恢复预置模板」），中英两套词典与 `locale/*.json` 的 `settings` 段同步；
  插件卡片标题「指挥者模式」与 `meta` 不变（那是模式名，不是这个页面）。
- **界面整理**：内容限宽（大屏不再摊满整行）+ 分成**两张卡片**——「限额」与「专家模板」；
  「恢复预置模板 / 添加专家」移到模板卡片标题行右侧，专家计数跟在标题下面，
  数字输入不再拉伸到整列宽。
- 代码内部标识符（`DEFAULT_ROSTER`、`specialists` 配置键、`subagent_<id>` 工具名）**不变**：
  只改用户看得见的文案，避免破坏已保存的配置与工具名。

### 验证

- `node --test "test/**/*.test.mjs"` → 1104 tests / 1104 pass / 0 fail；
- 新增 `settings-limits.test` 断言：新标题、旧名不残留、两张卡片所需样式键齐全。

### 生效方式

浏览器半（`client.js` + 词典）：**F12 → Console → `location.reload()`** 即可，不中断会话；
若同时改了 Host 半则需完全退出 DSH 再重开。

## 1.91.0 — 2026-12-07

### 修：「小组长 / 子智能体上限」被包内 patch 写死成 16、设置页却一直显示 fallback 8

用户现场（截图）：门禁报「本会话已累计创建 21 个小组长（上限 16）」，而设置页显示 8，用户从没配过 16。

两个根因：

1. **包内 `cordis.patch.yml` 写死 `maxTeammates: 16`**（3.0.0 遗留），显式配置覆盖 schema 默认 8；
2. **设置页 `refreshFromHost()` 只刷新名册、没刷新限额**：首次快照未就绪时读到的是客户端 fallback（6/8/4），
   之后再也不会更新 → 「页面显示 8、门禁实际 16」。

改动：

- 删掉包内写死的 `maxTeammates: 16`；三个限额键（maxTeammates / maxFanoutPerLead / maxActiveTasks）
  **一律不写进包内 patch**，走 schema 默认值（8 / 4 / 6）。
- 回归门禁：`default-config-consistency` 从只查 maxActiveTasks 扩到三个键；`patch.test` 反转断言
  （patch 里出现这三个键即失败，并写清原因）。
- 修设置页：`refreshFromHost()` 同时刷新 `limits` / `storedLimits`（用户正在编辑时不覆盖草稿），
  页面显示真实生效值。
- **累计上限范围 16 → 64**：`maxTeammates` / `maxFanoutPerLead` 的 schema、读取器夹取、客户端输入
  上下限、提示文案、README 同步（`maxActiveTasks` 仍 0–16）。
- 默认值保持 8 / 4 / 6（不再被 patch 覆盖）。

### 验证

- `node --test "test/**/*.test.mjs"` → **1103 tests / 1103 pass / 0 fail**；
- 沙箱 compose + UI 沙箱复验：设置页显示真实值 8、范围 0–64。

### 生效方式

Host 半（patch/协议/读取器）：**完全退出 DSH 再重开**；设置页文案属浏览器半，F12 重载即可。

## 1.90.0 — 2026-12-07

### 改：累计额度改为「按官方子智能体记录统计」——重启不再清零（用户 2026-12-07 指定）

用户指出：「原来创建的还可以查询到啊」——1.89.0 的累计数只存在内存里，重启即归零，与「记录还在」矛盾。
改为直接按运行时**持久化的子智能体 catalog** 统计（也就是界面上「子智能体」面板能看到的那批，
含已完成/已回收）：

- `lib/branch-limits.js`：新增 `countDirectChildrenFromRows()`——从 `subagents.listDescendants()` 的行里
  统计直属下级（`kind === 'child'` 且 `parentId === 父会话`，按 id 去重）。
- `agent.js`：创建门禁改为 async，累计数 = `max(本进程累计, 官方记录)`；首次判定查一次并缓存，
  2.5 秒硬超时（`withTimeout`）+ 慢会话冷却（`markSlowSession`）+ 单飞；读不到 fail-open 放行。
- 文案（设置页 zh/en、协议注释、config 注释、README、门禁拒因）统一改为「按官方记录统计，跨重启保留；
  只有删除会话/记录才会清零」，删掉 1.89.2 那套「重启宿主归零」的说明。
- 其余行为不变：仍是累计创建额度（结束不归还）、超限存量只读（1.88.0）。

### 验证

- `node --test "test/**/*.test.mjs"` → **1102 tests / 1102 pass / 0 fail**（新增 catalog 行统计用例）；
- 沙箱 compose + UI 沙箱复验设置页文案（无溢出、无星号）。

### 生效方式

Host 半改动：**完全退出 DSH 再重开**。

## 1.89.2 — 2026-12-07

### 文档：README 写清「重启宿主」到底指什么（用户 2026-12-07 提问）

用户问：「重启宿主归零。什么情况下重启？重启 dsh 吗？」——原文案只写「重启宿主」，容易误解。

README 补一段口径：

- **归零**：完全退出 DSH 进程再起来（桌面版从托盘彻底退出；`dsh web` 重启 server）；电脑重启/崩溃同理；
  插件行禁用再启用（或热重载）重建插件实例也会清零。
- **不归零**：F12 重载渲染进程、刷新页面、切换/新建/关闭会话、上下文压缩、下级结束/回收/`interrupt_agent`。
- 提醒：重启会 dispose 正在跑的子孙（不产生完成通知），先等收尾。

纯文档改动。

## 1.89.1 — 2026-12-07

### 修：协议里残留的「同时存在总量」旧口径（应为「本会话累计创建」）

1.89.0 把额度改成累计创建，但协议正文 3 处（fanout 规则、派发通道段与注释）和 1 条测试断言仍写
「同时存在总量、非活跃数」——与设置页/门禁文案不一致。改为「本会话累计创建、只增不减」，
测试断言同步并加一条「不得再出现旧口径」。纯 prompt 文本改动，行为不变。

### 验证

- `node --test "test/**/*.test.mjs"` → **1101 tests / 1101 pass / 0 fail**；
- 紧凑版 section 19,990 / 189 行、名册版 20,349 / 194、开场 20,241 / 196（预算 20,400 / 196）。

### 生效方式

Host 半（协议文本）：**完全退出 DSH 再重开**。

## 1.89.0 — 2026-12-07

### 改：额度口径从「当前存活」改为**本会话累计创建**——自动结束也不归还（用户 2026-12-07 指定）

**用户原话**：「自动结束也不应该释放额度，否则就是越来越多」。

**改动**：`maxTeammates` / `maxFanoutPerLead` 从「活着的下级数」改成「**本会话累计创建数**」：

- `lib/branch-limits.js`：注册表新增 `everCreated`（只增不减）与 `createdCount()`；`count()` 保留为「当前活着」，
  只用于 1.88.0 的超限存量只读判定。`evaluateBranchLimit` 的 `current` 语义改为累计创建数；拒因改写为
  「本会话已累计创建 N 个…额度不因下级结束而下降」，并给出三条出路（复用 / 调大上限 / 重启宿主），
  明确 `interrupt_agent` **不**释放额度；超限拒因说明「只读成员结束后也不归还」。
- `agent.js`：创建门禁改用 `createdCount()`；插件热挂载时把**已存在的活下级**补记进注册表
  （否则老会话的累计额度从 0 起算，还能再建 n 个）。
- `client.js`（zh/en）：设置页文案改为「累计创建额度、结束不归还、重启宿主重置」；标签改为「小组长累计上限」
  「每位小组长的子智能体累计上限」。
- `lib/config.js` 注释、`README` 口径表同步。

**边界/代价（如实写明）**：额度只在**当前进程内**累计（重启清零）；累计额度满后本会话**不能再新建**，
只能复用已有成员（`send_message`，含对已结束会话的冷恢复）或调大上限。
超限存量（热挂载前的下级 / 运行中调小上限）：按「最近活跃」前 n 个可用、其余只读（1.88.0 规则不变）。

### 验证

- `node --test "test/**/*.test.mjs"` → **1101 tests / 1101 pass / 0 fail**（更新旧口径断言 + 新增 `createdCount` 用例）；
- 沙箱 compose 证明 Host 半可加载；UI 沙箱复验设置页文案（无溢出、无 markdown 星号）。

### 生效方式

Host 半改动：**完全退出 DSH 再重开**。

## 1.88.0 — 2026-12-07

### 新：超限存量不再全废——按「最近活跃」前 n 个可用，其余只读（用户 2026-12-07 指定）

**用户要求**：「历史已经超过上限的小组长或子智能体，只能使用前 n 个，n 个后的只读。」
（n = 设置的「小组长总量上限」/「每位小组长的子智能体总量上限」；排序口径：**最近活跃**。）

**改动**：

- `lib/branch-limits.js`：注册表从 `Set` 升级为 `Map<childId, { createdAt, touchedAt }>`，新增 `touch()` / `entries()`；
  新增纯函数 `partitionOverLimitChildren()`（`touchedAt` 降序、`createdAt` 降序、id 升序取前 cap 个可用）与
  `evaluateOverLimitMessage()`（只读目标的拒绝理由）；超限创建拒绝理由补上「前 n 个仍可续做、其余只读」。
- `agent.js`：`session/event` 与 `subagent/end` 刷新最近活跃，放行的 `send_message` 也刷新；
  新增 `evaluateReadOnlyMessageGate()`（`tools/pre-execute`，排在分支创建门禁之后）——活子数 > 上限时，
  `send_message` 目标若排在 n+1 位及以后 → 拒绝并给出可用名单与回收方式；读不到目标/服务缺失一律放行（fail-open）；
  抽出 `branchLayerOf()` 复用「指挥官→小组长 / L1→子智能体」两层口径。
- README 口径表补「超限存量怎么处理」。

**边界**：只拦 `send_message`（`interrupt_agent`、`list_agents`、读会话不受影响）；新建仍按 1.87.3 被拒；
发往更深层后代的消息不受本条限制（它只约束「直接下级」这一层）。

### 验证

- `node --test "test/**/*.test.mjs"` → **1100 tests / 1100 pass / 0 fail**（新增 3 条：注册表 touch/entries、
  超限划分、只读拒绝理由）；
- 沙箱 compose 证明 Host 半可加载。

### 生效方式

Host 半改动：**完全退出 DSH 再重开**。

## 1.87.9 — 2026-12-07

### 修：1.87.7 写的「结束或解散」不准确——「结束」是运行时自动回收，「解散」不存在

用户追问「支持结束和解散？」。核对运行时（`@deepseek-ai/dsh-subagent` 的 manager）：

- **本地子代理**（`subagent` / `subagent_fork`）跑完且收件箱无待办 → **自然 settle → `handle.dispose()` →
  `agent/disposed`**，名额**自动**释放，不需要用户操作；
- **`interrupt_agent` 不是解散**：它只取消当前回合（官方工具描述原文：可稍后 `send_message` 继续）；
  本地子代理停稳后走同一回收路径，**外部执行**（CC / Codex / ACP）才会 abort 后直接 dispose；
- **没有单独的「解散」操作**：会话归档只会 cancel 正在跑的子孙；重启宿主后计数从 0 开始。

所以 1.87.7 的「结束或解散一个才空出名额」是错的（把自动回收写成两个用户动作，其中一个不存在）。

改动（纯文案/注释）：

- `client.js`（zh/en 提示）：改为「名额随下级自然结束自动释放：跑完且无排队消息时运行时会销毁它；
  没有单独的『解散』操作」；UI 提示是纯文本，同时去掉误加的 markdown 星号。
- `lib/branch-limits.js`：拒绝理由写明自动回收路径与「没有解散操作」；`interrupt_agent` 那句改为
  「停稳后会被回收，额度随之释放」（原写「disposed 后额度立刻释放」，夸大了即时性）。
- `lib/config.js` 注释、`README` 口径表同步。
- 新增 2 条断言：文案必须写自动回收、必须明确无「解散」操作、不得再出现「结束或解散」。

### 验证

- `node --test "test/**/*.test.mjs"` → **1097 tests / 1097 pass / 0 fail**（新增 2 条口径用例）；
- UI 沙箱复跑（web + 无头 Chrome）：设置页渲染新文案、无 markdown 星号、无溢出、0 console 错误。

### 生效方式

设置页文案属**浏览器半**：桌面版 F12 → Console → `location.reload()`；拒绝理由属 **Host 半**：完全退出 DSH 再重开。

## 1.87.8 — 2026-12-07

### 文档：README 去掉版本标注（发布门禁 `readme-version-annotation` 拦截）

1.87.7 在 README 两处写了「1.87.1 起」，违反「README 只描述当前版本」；改成直接陈述当前行为，
   「从哪个版本开始有」只留在 CHANGELOG。纯文档改动。

## 1.87.7 — 2026-12-07

### 修：设置页把「小组长 / 子智能体上限」写成了活跃数语义——改回「同时存在总量」口径

**用户指出**（插件 → 指挥者专家名册 → 限额）：红框里的「小组长上限」（8）与「每位小组长的子智能体上限」（4），
说明写的是「最多同时带几个活着的小组长 / 子智能体」，被读成「同时活跃」的并发数；实际它们是
**「最多只允许有这么多」的总量上限**——按当前进程里**同时存在（活着）**的下级计（含空闲未解散的），
结束/解散一个才空出名额。左边「活跃任务上限」（6）才是按**活跃数**（处于 `working` 的任务数）计。

**改动**：

- 设置页文案（`client.js` zh/en）：标签改为「小组长总量上限」「每位小组长的子智能体总量上限」；
  说明写明「总量上限，不是『正在跑回合』的数量；结束或解散一个才空出名额」；活跃任务说明明确「按活跃数计」；
  区块标题/引导语改为「限额（活跃数 / 总量）」并点明两套口径别混。
- Host 文案（`lib/branch-limits.js`）：上限拒绝理由改「总量上限」并补一句口径说明；设置页位置改成「限额」。
- 文档（`README.md`）：修掉 `maxTeammates` 三处过时描述（「建议值 / 默认 16」→ 硬门禁 / 默认 8 / 总量口径），
  新增「三个限额的口径（别混）」表。
- `lib/config.js`：修 maxTeammates / maxFanoutPerLead / maxActiveTasks 的 schema 注释
  （含一处过时「默认 8」与一段悬空注释）。
- 协议（`lib/protocol.js`）：两处「最多带 N 个小组长」补「按同时存在总量计、非活跃数」。

### 验证

- `node --test "test/**/*.test.mjs"` → **1095 tests / 1095 pass / 0 fail**（新增 2 条口径用例 + 扩展 1 条协议断言）；
- 紧凑版 section 19,988 / 189 行、名册版 20,348 / 194、开场 20,239 / 196（预算 20,400 / 196）；
- **UI 沙箱实测**（web 模板 + 无头 Chrome）：设置页渲染出「限额（活跃数 / 总量）」标题、三个新标签与三句新说明，
  文本换行正常无溢出，0 条 console 错误（截图见 `commander-ui-1877` 会话，已销毁）。

### 生效方式

设置页文案属**浏览器半**：桌面版 **F12 → Console → `location.reload()`** 即可（不中断会话）；
拒绝理由 / 协议属 **Host 半**：完全退出 DSH 再重开。

## 1.87.6 — 2026-12-07

### 文档：README 补「生效方式」小节（Host 半重启 / 浏览器半 F12 重载 / dsh web 刷新）

按工作区约定 §5.1 / §7 补齐：说明本插件的改动在哪一半、各自怎么生效，并写明**重启会 dispose 正在跑的下级**，
避免用户为一个显示改动丢掉正在跑的小组长。纯文档改动。

## 1.87.5 — 2026-12-07

### 修：1.87.4 新增的「本机任务」声明有两个边界

独立复核轮 2 在 1.87.4 上找到两个窄但真实的误判（1.87.4 已推送，按 §12.3 不移动 tag，改发 1.87.5）：

- **否定句被吞**：声明是按子串匹配的，`这不是本机任务，要 ssh 到 100.66.1.7 跑训练` 会被判成本机任务 → 漏掉远程判据。
- **声明盖过主机信号**：title `在远程 GPU 机器上训练` + objective 写了「本机任务」时，声明优先导致误放行。

改动（`lib/dispatch-gate.js`）：

- 声明加否定 lookbehind（`(?<!不是)(?<!并非)(?<!非)`）；
- 判定顺序改为 **主机信号优先**，声明只压 SSH / 弱信号：「远程主机」这类明确信号永远判远程；
- 严格口径残留的「否则派发时会被门禁打回」改为条件句（`lib/protocol.js`）。

验证：`node --test "test/**/*.test.mjs"` → **1093 tests / 1093 pass / 0 fail**；
新增 2 条用例（否定句 + 主机信号优先），t-42d（本机任务声明放行）仍绿。

### 生效方式

Host 半改动：**完全退出 DSH 再重开**。

## 1.87.4 — 2026-12-07

### 修：门禁把「远程 / 分工计划」变成黑盒词表——模型被教成「改措辞躲词」，而不是补齐事实

**证据**（两个真实会话，`session-f731d296` 9005 事件 / `session-a112bb06` 372 事件）：

- 派发门禁共拒绝 **37 次**（29 派发 + 5 建单 + 3 状态），约 **58 次无效工具调用 / 935 ≈ 6.2%**；
- 其中「远程任务」**7 次拒绝全是误判**：t-1297 / t-1375 / t-1376 / t-1374 / t-1384 五张单全是本机操作
  （改验收报告、`git annex add`、BFG 重写、`git config`），命中词只是「远端 HEAD」「与远端 0/0」「Git 远程」；
- 模型被门禁教出「改措辞」：seq 8809「**门禁又把「远程」这个词误判为远程任务。我改用
  "Git 服务器的地址"这类表述，避开该词**」；同类还有 seq 6748 / 6759 / 7818 / 8098 / 8560 / 8572；
- 「分工计划」判据双向误判（同一张单 t-1377）：seq 8095 把「本单**拆成 5 小步**」读成「扇出 5 个」；
  模型改写成「不派**任何**子智能体」后，seq 8106 又判「没有分工计划」（只认固定短语）；
- 「建单未派」提醒会催**依赖未完成**的单（session-a112bb06 seq 303：t-1386→t-1389 是依赖链，
  模型只能等前序收口，提醒与依赖门禁互相拉扯）；
- 模型连续 3 次把 `status:"progress"` 塞进「补任务书」的调用（seq 211/213/215）。

**改动**：

1. **远程判据语义化**（`lib/dispatch-gate.js`）：强信号（`ssh_*` / 远程主机/服务器 / GPU 机器 /
   另一台机器）直接算远程；`远程|远端` 只在同句伴随「执行/传输」动作、且不在 Git/盘符/路径语境时才算。
   Git 远程仓库、`remote.origin`、远端分支、映射盘不再触发；`hasRemoteAcceptance` 同样排除 `remote.` 前缀。
2. **分工计划判据容错**：数量词必须带「个 / 位」（`拆成 5 小步` 不再被读成扇出 5）；
   接受「不扇出 / 不派任何子智能体 / 自己干（单点串行）」；「拆成 N 步 / N 个阶段」按自己干处理。
3. **建单决策点加「任务书五段」提示**（`lib/protocol.js`、`lib/ticket-tools.js`）：目标 / 分工计划 /
   最小可交付产物 / 可取证验收 / `scope`+`artifact`，并提示派发前自检 `deps` 与同区。
4. **禁止改词规避**：协议与门禁拒因都写明「判据与事实不符时不要改写事实表述去规避」；
   远程任务一段给出明确定义（排除 Git 术语）。
5. **「建单未派」提醒跳过依赖未完成的单**（`lib/sync.js`）——它们现在派不出去，催了也消除不掉。
6. **工单门禁拒因先给「去掉 `status` 重试」的出路**（`lib/guard.js`）：补任务书不需要 `status`。
7. **修三层默认值不一致**（`lib/config.js` / `dispatch-gate.js`）：1.87.2 把 schema 默认从 8 改成 6，
   但 `readMaxActiveTasks()` 缺省回退与派发门禁回退仍是 8、协议也写「默认 8」。
   三处统一为 **6**，并补协议/测试断言「schema 与读取器必须同源」。

### 独立复核后的修正（verify-1.87.4）

- **P1（必修）依赖判断按生产形态修正**：`supervisor.readTasks()` 用 `listTasks(..., { includeEnded: false })`，
  已完成的依赖**不在数组里**；首版把「查不到」当「未完成」，会让带 `deps` 的任务**永远不被提醒**。
  现在只拦「读得到且确实没 done」的依赖，读不到按已完成处理（advisory 宁可少报）。
- **SSH 工具名不再单独判远程**：本机插件开发任务（如「给 `ssh_exec` 补超时保护」）会被误判且在新规则下无合法出路；
  现在要求 `ssh_*` 工具名同时出现执行/传输动作才判远程；并发给一条**事实声明**出路——本机任务在 `objective`
  写「本机任务：不登录任何主机」即不判远程（提示词同步写明，且注明不要用它掩盖真远程）。
  同时补回「`ssh 连接服务器`」「`ssh 100.66.1.7 上跑」「在远端目录执行」三类真远程识别（旧判据能识别，不能因为收紧而漏）。
- **分工计划量词/动词放宽**：`扇出 3 个 / 3 人`、`派 2 名`、`派给 / 派出 / 分派 N 个`、`分成 3 个小组长`、
  `子智能体 × 3` 都认（首版只认「个 / 位」，会判成没写计划）；「拆成 9 个阶段、每阶段一个小组长」按 9 个算（不放过超限）。
- **`git remote -v` 不算远端取证**：`hasRemoteAcceptance` 排除 `remote.`、`ls-remote` 与 `git remote` 语境。
- **提示词口径与实际门禁对齐**：任务书五段里只有「分工计划（大任务）」「远程判据」「scope / 知识类 artifact」
  会被门禁核；「最小可交付产物」只提示。协议与工具描述不再写「逐项核」，并注明 objective 对大任务是必写。

### 验证

- `node --test "test/**/*.test.mjs"` → **1093 tests / 1093 pass / 0 fail**；
- 新增用例：3 个本机 Git 任务不再被判远程；强/弱信号的真远程任务仍要求远端判据；
  「拆成 5 小步」「不派任何子智能体」放行、真超限（扇出 9 个）仍拒；
  依赖未完成的单不出现在「建单未派」；工单拒因含「去掉 `status`」；协议两种口径都含五段与远程定义；
- 紧凑版 section 19,967 字符 / 189 行（预算 20,400 / 196）；名册版 20,345 / 194；开场 20,218 / 196。

### 生效方式

Host 半改动：**完全退出 DSH 再重开**（浏览器半无改动，无需单独刷新）。

## 1.87.3 — 2026-12-04

### 修：老会话已经开了很多小组长时，会「被卡住且看不懂为什么」——补齐超限语义与逃生路径

**用户提问**：「如果是老会话已经开了很多小组长会怎么样？」

**行为盘点**（改前就是这样，但文案没交代清楚）：

| 情形 | 实际行为 |
|---|---|
| 已存在的小组长 | **一个都不停、不追溯**——限额只拦「新建」 |
| 进程重启后 | 计数从 **0** 开始：只按**当前进程里活着**的下级计，历史已结束的会话不占额度 |
| 老会话 `send_message` 冷恢复一批旧小组长 | 每个都会重新触发 `agent/created` → **计入额度**；活着数超过上限后，新建会被拒（`send_message` 复用仍可用） |
| `maxActiveTasks` 同理 | 老会话若有 7 张 `working` 任务、上限 6 → 新建/派发被拒，直到结算或取消几张 |

**真正的问题**：这些情况下的拒绝文案只写「已经有 N 个（上限 M），先收口再派」——
而「已经**超出**」上限（老会话遗留，或刚把上限调小）是另一种状态：**任何新建都会被拒**，
不是"先收口再派"能解决的，模型会反复重试、用户看着像卡死。

**改动**：`evaluateBranchLimit` 区分两种状态：

- `count === cap`（刚好到顶）：保持原文案，给三条出路；
- `count > cap`（**已超限**）：额外输出一段说明——
  超出几个（`12 > 8`）、常见原因（老会话遗留 / 刚调小上限）、
  **「任何新建都会被拒，直到活着的人数降到上限以下」**、
  以及关键一句「额度只按**当前进程里活着**的下级计算：历史已结束的会话不占额度，重启后计数也从 0 开始」。
- 出路里补上 `interrupt_agent`（停掉不需要的线 → disposed 后**额度立刻释放**），
  并点明设置页位置「设置 → 插件 → 指挥者模式 → 并发限额」。

### 验证

- `node --test "test/**/*.test.mjs"` → 1087 tests / 1087 pass / 0 fail；
- 新增 2 条用例：**已超限**时出现「超出」「12 > 8」「任何新建都会被拒」「不占额度」；
  **刚好到顶**时不出现「超出」字样（避免把正常到顶说成异常）；
- 更新原「三条出路」用例：断言改为 `send_message` / `interrupt_agent` / 设置页位置。

### 给老会话的操作建议（写在拒绝理由里，也记在这里）

1. **优先复用**：`send_message` 给现有小组长加活，不占新额度；
2. **腾额度**：结算已完成的线（`commander_ticket_update` done/cancelled），
   或 `interrupt_agent` 停掉不再需要的线；
3. **调上限**：设置页把「小组长上限」调大（0 = 不限）；
4. **重启一次**只会让计数归零（按活着的算），**不会**清掉任何历史会话。

### 生效方式

**完全退出 DSH 再重开**。


## 1.87.2 — 2026-12-04

### 调整：三项限额统一 **0–16，0 = 不限**（活跃任务默认降到 6）

**用户指定**：

| 项 | 字段 | 默认 | 范围 |
|---|---|---|---|
| 活跃任务 | `maxActiveTasks` | **6**（原 8） | **0–16**（原 0–32） |
| 指挥官 → 小组长 | `maxTeammates` | **8** | **0–16**（原 1–16） |
| 小组长 → 子智能体 | `maxFanoutPerLead` | **4** | **0–16**（原 1–16） |

**评估**：这组数合理。6 / 8 / 4 是一套连贯预算——6 条并发任务、8 位小组长（≈8 条验收流）、
每位 4 个子级；把三者的范围统一成 0–16 比原来"0–32 / 1–16 / 1–16"三种写法更好记。

**但 0–16 带来一个必须先定清的语义问题**：0 到底是"不限"还是"禁止"？
按用户口径统一成 **0 = 不限**，并为此改了三处实现：

1. `branch-limits.js`：`limit === 0` **直接放行**。这里最容易写错——若把 0 当"未配置"
   回退默认值（原来的 `limit > 0 ? limit : DEFAULT` 就是这么写的），用户显式设 0 想放开，
   反而被夹回 8/4，正是"配置与行为不一致"的老毛病。
2. `dispatch-gate.js` 的扇出声明校验：`maxFanoutPerLead === 0` 时跳过上限比较
   （否则 `fanout > 0` 永远成立，等于把大于 0 的扇出全拒掉）。
3. **负数不能变成"不限"**：`readMaxTeammates(-1)` 回退默认 8，而不是夹到 0。
   一个 `-1` 的笔误若被读成"不限"，整道门禁就悄悄放开了——比报错更难发现。
   这条是改的时候发现的：第一版用 `Math.max(0, …)` 夹取，负数正好落到 0 = 不限，已修正。

**同步更新**：

- 设置页三个输入框的 `min/max` 改为 0 / 0 / 0 与 16，文案标明「0–16，0 = 不限」；
- 协议两处（`fanout-plan` / `teamChannelBody`）补上"设为 0 表示不限"，
  且 `maxTeammates === 0` 时渲染成「不限个小组长」而不是「最多带 0 个」；
- 校验文案改为「必须是 0–16 的整数（0 = 不限）」。

### 验证

- `node --test "test/**/*.test.mjs"` → 1085 tests / 1085 pass / 0 fail；
- 新增 `test/limits-unlimited.test.mjs`（6 条）：默认 6/8/4、三项范围 0–16、
  **limit=0 放行**、正常上限仍拦、**负数回退默认值不等于不限**、读取器对 0 保持 0；
- 更新 `test/config.test.mjs`：默认 `maxActiveTasks` 8→6、`maxTeammates` 范围 1–16→0–16。

### 生效方式

**完全退出 DSH 再重开**。重启后在「设置 → 插件 → 指挥者模式 → 并发限额」里可改；
**想要 16/16 就把两个数都调到 16，想要彻底放开就设为 0**（0 = 不限）。


## 1.87.1 — 2026-12-04

### 修：**建议值即上限**——去掉"一套数写在文档、另一套数实际生效"

**用户指出**：「没必要把建议值写到文档中，你如果认为这个建议没问题，就修改上限呗。」

1.87.0 留着两套数：协议里的**建议值**（`maxTeammates` 8 / `maxFanoutPerLead` 4）和
新加的**硬上限**（`maxLeads` 16 / `maxSubagentsPerLead` 16）。这本身就是
§9 反复记过的那个病根——**同一个概念写两个数**（协议说 4、实际 8 那次教训）。

**改动**：只留一套数，**配置里的值既是建议也是硬上限**：

| 项 | 字段 | 默认 | 上限 |
|---|---|---|---|
| 活跃任务 | `maxActiveTasks` | **8**（0 = 不限） | 32 |
| 指挥官 → 小组长 | `maxTeammates` | **8** | 16 |
| 小组长 → 子智能体 | `maxFanoutPerLead` | **4** | 16 |

1. **删掉 1.87.0 新加的 `maxLeads` / `maxSubagentsPerLead`**（不保留重复键）；
2. **`maxTeammates` / `maxFanoutPerLead` 改成硬上限 + volatile**：门禁直接读它们，
   设置页也能改——不再是"只写进协议、没人执行"的建议值；
3. **默认值取我建议的那组（8 / 4）**，依据写进 `lib/branch-limits.js`：
   指挥官带 8 位小组长 ≈ 8 条验收流，且 8×2 个活跃子级 ≈ 宿主 `maxActiveSubagents`（16）；
   一位小组长带 4 个与原有分工口径一致（超过就该拆任务）。想要更大扇出就在设置页调大（上限 16）。
4. **协议去掉建议数字**：`fanout-plan` 那条不再写「扇出 2~4」，改成「按硬上限来，能合并就合并」，
   并点名字段名与设置位置；`teamChannelBody` 从「并行建议不超过 N」改成「同时最多带 N 个小组长（硬上限）」。

### 验证

- `node --test "test/**/*.test.mjs"` → 1079 tests / 1079 pass / 0 fail；
- 协议实测：不再出现「2~4」「并行建议」「建议值」「maxLeads」；`maxTeammates` / `maxFanoutPerLead` 在场；
- 更新 6 个测试文件（`branch-limits` 默认改 8/4、`host` volatile 集合、`config` 键数 26 + 期望对象、
  `protocol` 新文案、`settings-limits` 改读 `Config.dict` meta 代替脆弱的正则）。

### 一个测试写法上的教训

`settings-limits` 里本来用正则扫源码判断 volatile，被我 `.max(32)` 里的右括号打断
（`[^)]*` 提前截断）——**能读 schema 的 `meta` 就别扫源码文本**。已改成 `Config.dict[field].meta.volatile`。

### 生效方式

**完全退出 DSH 再重开**。重启后在「设置 → 插件 → 指挥者模式」底部「并发限额」里可改这三个数，
保存即时生效（volatile 热提交）；**已打开的会话保持启动时额度**。


## 1.87.0 — 2026-12-04

### 新能力：分支上限变成硬门禁，三个并发限额可在设置页调

**用户要求**：「每个指挥官最多只能有 16 个小组长，每个小组长最多只能有 16 个子智能体」
＋「活跃任务是 8，小组长上限是 16，每个小组长下面的子智能体是 16，**这些都要可以设置**」。

**改动前**：`maxTeammates` / `maxFanoutPerLead` 只是**写进协议的建议值**，开多少都没人拦；
三个数都不能在设置页改（只有 `specialists` 是 volatile）。

**改动**：

1. **新增两个硬上限**（`lib/config.js`）：`maxLeads`（默认 16）、`maxSubagentsPerLead`（默认 16）；
2. **三个字段改为 volatile**（`maxActiveTasks` / `maxLeads` / `maxSubagentsPerLead`）——
   只有 volatile 才能被设置页读写；
3. **设置页新增「并发限额」区块**（`client.js`）：三个 `type=number` 输入，
   与名册一起保存/放弃；限额参与脏判断（只改额度也能点保存）；
4. **`.volatile()` 之外还要接线**：新增 `lib/branch-limits.js`——
   - 注册表按 `agent/created` / `agent/disposed` 维护**活着的直接下级数**（O(1)，**不遍历子树**）；
   - `tools/pre-execute` 上新增分支门禁：指挥官建小组长数 ≥ `maxLeads`、或 L1 小组长建子智能体数
     ≥ `maxSubagentsPerLead` 时拒绝，拒因给出「先收口 / `send_message` 复用 / 调设置」三条出路；
   - 读不到身份或判定抛错时**放行**（门禁自己出错不能掐死派发）。
5. **协议同步**：「分工」那条写明「建议扇出 2~4 ≠ 硬上限 16」，并说明指挥官的 `maxLeads` 满了要先收口。

### 16 / 16 是否合适（评估）

| 项 | 值 | 判断 |
|---|---|---|
| 指挥官 → 小组长 | **16** | **合理**：与宿主 `subagent.maxActiveSubagents`（本 profile 为 16）对齐 |
| 小组长 → 子智能体 | **16** | **作为上限合理**，但 16×16=256 是**扇出配额**，不是并发——真实并发仍受宿主 16 约束 |

关键区分：**硬上限 ≠ 建议值**。所以协议里的建议值仍保持更小的数（`maxTeammates` 8 / `maxFanoutPerLead` 4），
只把"再多就拒"交给 16 这道门。这样既不鼓励开满，也不会让模型以为可以无限派。

### 验证

- `node --test "test/**/*.test.mjs"` → 1079 tests / 1079 pass / 0 fail；
- 新增 `test/branch-limits.test.mjs`（10 条）：默认 16/16、未达上限放行、达上限拒绝、
  两层文案正确、拒因给三条出路、缺父会话 id 放行、disposed 释放额度、重复 add 不重复计数、
  换父级不双算、空 id 不污染；
- 新增 `test/settings-limits.test.mjs`（6 条）：设置页声明三字段、三者都是 volatile、
  中英文案齐全、保存逐字段写回、限额参与脏判断、discard 还原；
- 更新 `test/config.test.mjs`（键数 26→28、期望对象补两键）与 `test/host.test.mjs`（volatile 集合）。

### 生效方式

**完全退出 DSH 再重开**（新字段与新门禁都要重新装配）。
重启后在「设置 → 插件 → 指挥者模式」底部能看到「并发限额」三个输入框；改完点保存即时生效
（volatile 走向 Loader 热提交），但**已经打开的会话保持启动时额度**。


## 1.86.0 — 2026-12-04

### 修：**包内 patch 显式写死 `maxActiveTasks: 4`**，覆盖了代码默认值 8

**用户连续两次问**：

- 2026-12-03：「为什么会有如下限制，指挥官模式插件的限制不是放开了吗？」
- 2026-12-04（截图）：「Error: 任务 `t-1253` 还不能派发：1. 本会话已有 4 张在跑的任务（上限 4）…
  为什么还会有 4 个的限制」

**1.84.0 的修复方向是错的。** 我当时查了 `lib/config.js`（默认 8）、`dispatch-gate`（兜底 8）、
profile patch（没有该键），改成协议说「默认 8」——但**真实生效值就是 4**，因为
**包内 `cordis.patch.yml` 第 291 行显式写着 `maxActiveTasks: 4`**。

显式配置覆盖代码默认值，所以"代码默认 8"从来不是事实；而我漏查了**包内 bundle patch** 这一层。

**改动**：

1. 删掉包内 patch 里的 `maxActiveTasks: 4`，**只保留代码默认值这一个事实源**；
2. 在删除处写明「故意不写」以及历史原因（防止后来者又加回去）；
3. 想收紧（4）或放开（`0` = 不限）请写到 **profile 层**的 `cordis.patch.yml`——
   那是用户自己的决定，不会与包默认值混淆。

**结果**：新装与未自定义的用户，上限从 4 变为代码默认 **8**；`0` 可完全不限。

### 验证

- `node --test "test/**/*.test.mjs"` → 1063 tests / 1063 pass / 0 fail；
- 新增 `test/default-config-consistency.test.mjs`（4 条）：包内 patch **不得**再出现
  `maxActiveTasks:` 键行、注释写明"故意不写"与历史、代码默认 8 且 0=不限/显式 4 仍生效、
  协议那句与默认一致（断言只查"同时在跑的任务"这句——`maxFanoutPerLead` 的默认 4 是另一件事）。

### 教训：我查漏了配置的**层级**

配置有三层，我之前只查了后两层：

| 层 | 位置 | 优先级 |
|---|---|---|
| 包默认 | `lib/config.js` 的 schema `.default()` | 最低 |
| **bundle patch（我漏了）** | 包内 `cordis.patch.yml` | 中 ← **4 在这里** |
| profile patch | `~/.dsh/profiles/<p>/cordis.patch.yml` | 最高（用户自定义） |

1.84.0 把"代码默认 8"当成事实写进协议，属于**只看了最底层就下结论**。
往后核对"某个配置实际是多少"，必须**三层都看**，而且先看最外层有没有覆盖。

### 生效方式

**完全退出 DSH 再重开**（bundle patch 在启动时合成）。重启后上限为 8；
若仍看到 4，说明你自己的 profile patch 里写过（那层优先），需要把它删掉或改成 `0`。


## 1.85.0 — 2026-12-03

### 修：需要用户选方案时**把选项写进回复正文**，而不是弹 `ask_user_question`

**用户现场**（session-3ddd97d9）：

> B 方案还在等你定排队（上一轮问的）：
> A：鸡距胫骨先跑完（1–2 小时）→ 再跑 B（25 分钟）
> B（推荐）：B 先跑（25 分钟）→ 再鸡距胫骨（总等待最短）
> C：B 用本机 CPU 跑（不占 GPU，但每次训练 1–1.5 小时）
> 你回一个字母，我立刻派。

用户要手打字母，而工具本可以弹出可点选项。

**关键事实：工具本身没问题。** 该会话 `ask_user_question` **被调用 6 次**（`questions[]` 结构完整、
用户也正常作答），只有 A/B/C 这几次退化成了正文。所以不是工具坏了、也不是没有被允许。

**根因（模型自己的推理，seq 2552）**：

> 也许我该再问一次（简短、明确），因为用户可能没注意到。不过**规则说“不连续追问同一件事”**。

而协议原文当时写的是「用户的答复让方案变了，就把新方案**写进正文**再问」——**它照做了**。
也就是说：那条防刷屏规则被读成了「不要用工具再问」，于是把新选项塞进正文。

**改动**：

1. 那条规则改为：方案变了或出现新决策点时**仍用 `ask_user_question`** 问新选项
   （问题文本写清新方案、不照抄原话），明确「不能把选项写进正文」；
2. 新增硬要求：「让用户在几个方案里选时只能用该工具，不许把选项写进回复正文」；
3. 给出**自查判据**：发现自己在写「你回一个 A/B/C」「等你定」，就该改用工具；
4. 写明唯一例外：部署里**确实没有**这个工具时才允许写正文（否则模型会拿例外当常态）。

### 验证

- `node --test "test/**/*.test.mjs"` → 1059 tests / 1059 pass / 0 fail；
- 新增 `test/ask-user-rule.test.mjs`（5 条）：硬要求在场、可自查判据在场、
  **不再出现"写进正文再问"**（误读源头）、保留防刷屏但不再与工具冲突、例外条款在场；
- 协议长度与行数预算仍通过（压缩了表述，未放宽预算）。

### 一个值得记的模式

这已是同一类问题的第三次：

| 版本 | 形态 |
|---|---|
| 1.83.0 | 提示与**能力**不符（拒因让用不存在的 `owner` 字段） |
| 1.84.0 | 提示与**配置**不符（协议说上限 4、实际 8） |
| **1.85.0** | 提示与**工具**不符（教它"写进正文"，而不是用 `ask_user_question`） |

共同点：**协议文本本身在教错误做法**，而且只有真实会话能暴露。往后改协议要问一句：
「这段话会不会让模型少用一个更好用的工具？」

### 生效方式

**完全退出 DSH 再重开**（协议在会话启动时组装）。


## 1.84.0 — 2026-12-03

### 修：协议写死「活跃任务上限 = 4」，与实际配置（默认 8、0=不限）不符

**用户提问**（读 session-6ea5019d 时）：

> 现在按恢复指引：新建小组长接管。考虑活跃任务上限 4，我先合并：
> 为什么会有如下限制，指挥官模式插件的限制不是放开了吗？

**答案：限制确实已经放开，是**文案没同步**。**

| 项 | 实际值 |
|---|---|
| `maxActiveTasks`（单会话在跑任务上限） | 默认 **8**（1.68.0 起），`0` = 不限 |
| 账本硬上限 `MAX_ACTIVE_TASKS` | **100** |
| 协议文本里的说法 | **「默认 4」** ← 唯一的 4 在这里 |

更糟的是：**这段协议对小组长也逐字渲染**（实测 `renderCommanderSection({ delegated: true })`
与指挥官版本完全相同、都是 19778 字符）。于是小组长读到「上限 4」，主动把任务合并——
而真实上限是 8 或"不限"。用户看到的就是"说放开了，怎么还有 4"。

**改动**：

1. 协议里那条改为：「配置项 `maxActiveTasks`；**默认 8，0 = 不限**」，并追加一句
   「⚠️ 需要确切数字时看门禁的拒绝理由——它会报出**当前生效值**，不要凭这里的默认值猜」；
2. `config.js` 里 `maxActiveTasks` 的注释从「默认 4」修正为「默认 8（1.68.0 起；此前是 4），0=不限」。

### 验证

- `node --test "test/**/*.test.mjs"` → 1054 tests / 1054 pass / 0 fail；
- 新增 `test/active-limit-copy.test.mjs`（5 条）：活跃任务那句不再写 4、说明配置项名与
  真实默认 8 与 0=不限、要求看门禁取当前值、**小组长与指挥官渲染逐字相同**、
  `readMaxActiveTasks` 默认 8 且显式值仍生效；
- 断言只针对「同时在跑的任务数」那句——`maxFanoutPerLead` 的默认 4（一位小组长扇出几个
  子智能体）是**另一件事**，不能误伤。

### 教训（同类问题的第二次）

上一版（1.83.0）修的是「提示与能力不符」（拒因让模型用不存在的 owner 字段）；
这次是「提示与配置不符」（协议说 4、实际 8）。两者同一个病根：**文案里写死了可配置项的值**。
往后凡是要提"上限/默认值"，一律写成**配置项名 + 真实默认 + 去哪看当前值**，不写死数字。

### 生效方式

**完全退出 DSH 再重开**（协议文本在会话启动时组装）。


## 1.83.0 — 2026-12-03

### 修：owner 一直停在 `lead` → 登记册全程误报「stalled」

**用户现场**（session-3ddd97d9）：

> Let me try the owner param. 登记册的「stalled」根因是 owner 一直是 lead（我），
> 而指挥官不能报进度、小组长又没有记账工具。我试一下插件提示的正规做法：把 owner 记到实际执行者名下。

随后模型真的发了 `commander_ticket_update {"owner":"git-nas-lead","ticket":"t-1178"}`，
**被静默忽略**（那个字段当时不存在）——返回的任务 owner 没变，看起来却像成功。

**三个缺陷叠加**：

1. **派发不认主**：`subagent` 新建靠 `bindOwnerSession` 在子 agent 创建后按名字匹配；
   而 `send_message` 续做**完全不绑 owner** → owner 停在默认的 `lead`；
2. **没有改 owner 的通道**：`commander_ticket_update` 没有 `owner` 字段；
   `team_task_update reassign` 又已被 1.72.0 禁用（p50 408 秒）——模型无路可走；
3. **提示与能力不符**：拒因里写着「用 commander_ticket_update 把新 owner 记到任务上」，
   而那个字段根本不存在。

于是「owner 是 lead 却不报进度」**完美符合停滞判据**（指挥官按协议不报六态进度），
登记册每回合误报 `task-stale`，模型反复被催又修不了。

**改动**：

1. **派发即认主**（`observeAssignment`）：`subagent` / `send_message` 派发时，把
   `dispatchTargetOf()` 取到的目标名写进任务 owner。这是治本——owner 从此不会停在 `lead`。
   sessionId 仍留给 `bindOwnerSession` 在小组长创建后补（不写不存在的会话 id）。
2. **`commander_ticket_update` 新增 `owner` 字段**：可显式改/清空 owner；
   **泛名（`lead` / `root` / `commander` / `我` / `me` / `?` …）直接拒绝**并给出可执行提示，
   因为泛名正是这次误报的形态。
3. **新增 `lib/owner-names.js`**：`GENERIC_OWNER_NAMES` + `isGenericOwnerName()`，
   两处共用一份判据（避免 agent.js 与 ticket-tools.js 各写一套）。
4. **修正拒因文案**：说明「通常什么都不用做（派发即认主）」，需要时再显式改 owner，
   不再指向一个不存在的字段能力。

### 验证

- `node --test "test/**/*.test.mjs"` → 1049 tests / 1049 pass / 0 fail；
- 新增 `test/owner-binding.test.mjs`（7 条）：泛名识别（含中文/符号）、真实小组长名放行、
  空值视为泛名、派发即认主（目标非泛名且与当前不同才写）、owner 已是同一人不重复写、
  目标是泛名时不写；

### 边界（如实说明）

- `owner` 只写**名字**，不写 sessionId——sessionId 要等小组长真正创建后才存在；
  所以"谁活着"仍由 `bindOwnerSession` 在创建时补，两者分工不同；
- 历史积压任务的 owner 不会自动修（插件不猜谁该负责），需要时用
  `commander_ticket_update {"owner":"<名字>"}` 显式改一次；
- 泛名拒绝是刻意的：宁可报错也不要把 `lead` 又写回去。

### 生效方式

**完全退出 DSH 再重开**。重启前用 `devkit_restart_check` 确认没有会话在跑回合。


## 1.82.0 — 2026-12-03

### 修：重启后仍然弹「子智能体结算通知（补投）」并触发本轮回复

**用户现场**（重启后，什么都没说）：

> 这条通知触发了本轮回复。【子智能体结算通知（补投）】你在空闲期间有 1 个子智能体结束了，
> … 监督器：task-stale 已完成 …

**根因**：触发点不是 `supervisor.execute()`，而是 `agent/created` 里的**开场补投**——
它 `takePendingForRedelivery()` 之后直接 `agent.followup()`，**主动起一个回合**。
1.79.0 的启动静默窗口只挡了 supervisor 的 wake/notify，**漏了这条直接的 followup**，
所以它照旧在重启后第一轮就把会话唤醒。

**改动（三处）**：

1. 新增 `userActivated`（内存 Set）：**本次进程启动以来哪些会话收到过真实用户消息**。
   内存态是有意的——进程重启后自然清空 = "没有任何会话被唤醒过"。
2. `agent/created` 的开场补投加门：**用户还没开口就不投**（队列保留、不 drain）。
3. `supervisor.tickOne` 加 `isSessionDormant` 门：重启后整轮跳过巡检，**直到用户开口**。
   这比 1.79.0 的 3 分钟窗口更准确——用户可能重启后很久才回来看会话，那时窗口早过了。
4. 用户**首次开口时补投一次**（用 `agent.inject` 而不是 `followup`，不另起回合）：
   积压的通知不丢，但作为对本轮消息的补充信息出现，而不是替用户起一个回合。

**语义**：让"谁先动"永远是用户。重启后插件完全安静；用户说话 → 插件才恢复巡检与补投。

### 验证

- `node --test "test/**/*.test.mjs"` → 1042 tests / 1042 pass / 0 fail；
- 新增 `test/watchdog-dormant.test.mjs`（7 条）：重启后开场补投被跳过、已激活则照常、
  首次开口补投一次、已激活不重复、无积压不补投、dormant 会话整轮跳过、唤醒后恢复巡检。

### 一个测试设计上的坑（第二次踩）

第一版用例打桩 `supervisor.evaluate` 来验证"是否进入评估"，**测不出来**：`tickOne` 调的是
**模块级** `evaluateSupervisorRules`，不是 `this.evaluate`。改成观察可观察副作用
（`entry.sources` 被赋值）后才真正区分"跳过"与"进入巡检"。
教训：**打桩前先确认调用点是 `this.x` 还是模块级函数**，否则测试永远绿或永远红。

### 生效方式

**完全退出 DSH 再重开**。重启前用 `devkit_restart_check` 确认没有会话在跑回合。


## 1.81.0 — 2026-12-03

### 改进：拦截 `list_agents` 时**直接给出小组长快照**（用户提议「能不能只看小组长」）

1.80.0 只是拒绝 `list_agents`，让模型改用 `commander_tickets`。用户随即提出更好的方向：
**能不能只看小组长**——完全正确。指挥者要的是**直接下级（L1）**，不是 325 个后代节点；
而 `list_agents` 慢正是因为**全树遍历**。

**关键事实**：插件早就有这份数据。`refreshTeamMembers()` 在后台按 15 秒 TTL 刷新
`teamMembers` 快照（`buildContext` 一直在用它渲染下级分组），**读快照是毫秒级、不阻塞本轮**。
所以不需要新造 API，只要把已有快照直接交给模型。

**改动**：新增 `renderLeadSnapshot(agent)`，并接进 `list_agents` 的拒绝理由：

- 只列 `depth === 1` 的小组长（孙代理、曾孙代理一律不出现）；
- 给出总数与 running/inactive 分布，超过 40 个时截断并说明还剩多少；
- 附上「快照 N 秒前刷新、后台每 15 秒更新」——让模型知道信息的时效；
- 快照尚未就绪时**如实说"还在后台刷新"**，而不是假装没有下级；
- 只有孙代理没有直接下级时，明确说"当前没有直接下级小组长"。

效果：模型调 `list_agents` 被拒的**同一次返回里**就拿到了小组长清单，不必再补一次调用；
而这次返回是毫秒级的（读缓存），不是 518 秒。

### 验证

- `node --test "test/**/*.test.mjs"` → 1035 tests / 1035 pass / 0 fail；
- 新增 `test/lead-snapshot.test.mjs`（5 条）：只列 depth=1、超限截断、快照未就绪如实说明、
  只有孙代理时说明无小组长、缺 depth 字段按 1 处理（兼容旧快照）。

### 边界（如实说明）

- 快照**不含**「谁在等什么 / 最近做了什么」这类细节——那些从 `commander_tickets` 与任务行看；
- 快照本身依赖 `subagents.listDescendants()`（仍是全树遍历），但**在后台跑**，
  不阻塞模型这一轮；树特别大时快照可能偏旧（最长 15 秒 + 刷新耗时），已在文案里标注时效；
- 若后台刷新本身也慢到分钟的级别，快照可能长期停在旧值——那时要看的是"为什么树这么大"
  （325 个 subagent），而不是继续加查询工具。

### 生效方式

**完全退出 DSH 再重开**。重启前用 `devkit_restart_check` 确认没有会话在跑回合。


## 1.80.0 — 2026-12-03

### 修：指挥者调 `list_agents` 把回合卡死 4 分钟（撞名同病根的第三个工具）

**现场**（session-6b630cba，2026-12-03 13:56:57）：「为什么又卡住了」——
`list_agents` 发出后 **4 分钟仍未返回**，整个回合（turn 672 step 9）卡住，用户消息进不来。
该会话累计调过 **325 次 `subagent`**，子代理树规模巨大；`list_agents` 要遍历整棵树，
代价随规模线性上升。

**这是同一个病根的第三次**：

| 版本 | 拦掉的工具 | 代价 |
|---|---|---|
| 1.72.0 | `team_task_update`（reassign） | p50 408 秒 |
| 1.73.0 | `session_resume_subagents` | p50 530 秒、max 1279 秒 |
| **1.80.0** | **`list_agents`** | **p50 518 秒，现场 4 分钟不返回** |

1.73.0 的注释里其实**已经量到 `list_agents` p50 518 秒**，但当时只拦了
`session_resume_subagents`——同一个数字摆在眼前却没顺手拦掉，这是这次的教训。

**改动**：

1. 指挥官侧硬拒绝 `list_agents`，拒因给出三条**毫秒级**替代：`commander_tickets`（每张单的
   owner/状态/是否失联，就是名册视图）、`send_message`（投递成功即证明可达）、`subagent`（缺人时建）；
   并说明判据：「任务状态是权威，agent 状态只是它的投影」；
2. 从 `STATE_POLL_TOOLS`（轮询门禁的"查状态工具"清单）里移除 `list_agents`——
   留着会在轮询计数里占位，而模型照调不误会被外层拒绝，**两套门禁互相矛盾**会让人看不懂该用哪个。
   现在查状态只剩 `commander_tickets` / `team_task_list` / `team_task_get`。

### 验证

- `node --test "test/**/*.test.mjs"` → 1030 tests / 1030 pass / 0 fail；
- 新增 `test/list-agents-block.test.mjs`（3 条）：`list_agents` 不在查状态清单、三件套精确、
  拒因推荐的出口都是真实工具名；
- 同步更新 6 个把 `list_agents` 当"放行样本"的旧用例（`hierarchy-wiring` / `commander-channels` /
  `guard-polling` / `plugin` / `dispatch-gate` / `cc-mode-726`）——它们断言的是**旧契约**，
  按新契约改成拒绝或换成可用工具。

### 生效方式

**完全退出 DSH 再重开**。重启前可用 `devkit_restart_check` 确认没有会话在跑回合。


## 1.79.0 — 2026-12-03

### 新能力：**应用重启 / 用户停止 → 看门狗一律不发通知**

用户要求：「如果是应用重启或者用户停止，就不能触发看门狗通知。」

改动前有两种「插件替用户乱动」的情形：

| 场景 | 改前的行为 |
|---|---|
| **应用重启** | 所有 agent 重新创建、小组长暂时失联 → 巡检第一轮把「刚重启」误判成「任务停滞 / owner 失联」→ 用户一开机就被催办 |
| **用户停止** | 只静默 60 秒；过了窗口监督器又会自己恢复催办 —— 用户感受是「我停了，它过一会儿又动起来」 |

**改动（两处静默来源）**：

1. **启动静默窗口**（`DEFAULT_BOOT_GRACE_MS` = 3 分钟）：插件启动后 `now - startedAt < 3min` 期间，
   `wake` / `notify` 一律**降级为 context**——下一轮上下文里仍能看到这些提醒，但**不唤醒 agent、
   不进待投递通知队列**。窗口过后自动恢复，不是永久沉默（避免变成「该催也不催」）。
   可用 `bootGraceMs: 0` 关闭（测试与特殊部署）。
2. **用户停止后一直静默**：`USER_STOP_QUIET_MS` 从 `60_000` 改为 **`Infinity`**，
   静默由新方法 `userStops.resume(sessionId)` 解除——触发点是**用户自己再发一条真实消息**
   （`user/message` 且来源是 user，排除 system-reminder）。
   语义：停止是明确意图，插件不该过一会儿替它恢复活动；恢复的开关交回用户。

**已核对的覆盖范围**：主管的 `wake` / `notify` 只有 `execute()` 两处调用，都被静默窗口覆盖；
`noteSessionEvent` 只记录状态、不唤醒；退化看门狗（`agent/assistant-stream`）早就用
`userStops.isQuiet` 提前返回，现在因为它一直静默而受益。

### 验证

- `node --test "test/**/*.test.mjs"` → 1027 tests / 1027 pass / 0 fail；
- 新增 `test/watchdog-silence.test.mjs`（6 条）：窗口内 wake 降级不唤醒、notify 降级不排队、
  窗口过后恢复唤醒、`bootGraceMs:0` 可关、`inBootGrace()` 边界（末尾前一毫秒仍静默 / 整窗口过后恢复）、
  用户停止后长期静默且 `resume()` 解除；
- 更新 `test/user-stop.test.mjs`：旧的「60 秒会过期」改为新语义（无限期 + resume 解除），
  并保留「显式传有限窗口仍可过期」的用例；
- 既有 `supervisor.test.mjs` / `user-stop.test.mjs` 构造处显式 `bootGraceMs: 0`（它们测的是巡检规则本身）。

### 一个测试设计上的教训

第一版测试用「固定时钟 + 给 execute 传未来时刻」来模拟窗口结束，**测不出来**：`inBootGrace()`
读的是注入的时钟（`this.now()`），不是 `execute` 的时间参数。改成**可变时钟**（`clock.value`）
后才真正覆盖边界。教训：**判定函数读哪个时间源，测试就必须推进哪个时间源**——两者不一致时
测试会稳定地给出假绿/假红。


## 1.78.1 — 2026-12-03

### 修：1.78.0 的自动开 Team 没生效——判据用错（`isDelegatedAgent` 在 header 未就绪时返回 true）

**现场**（session-8ec2b056，用户截图，**重启后**仍然报）：

    Error: 任务 `t-1152` 还没有共享任务板投影，Team 通道暂时不可用（插件已尝试自动补建，未成功）。

**根因**：1.78.0 的 `ensureTeamMode` 用 `isDelegatedAgent(agent)` 判「是不是指挥者」。
那个函数在**拿不到 header 时返回 `true`**（当作子级放行——这对别的门禁是安全方向）。
而 `agent/created` 那一刻 `agent.session.header` 可能还没就绪 → 指挥者被判成子级 →
**Team 永远不被开启** → `isEnabled !== true` → 投影补建被跳过 → 派发被门禁拒绝。

也就是：1.78.0 的逻辑写对了、但**判据用借了一个反方向的保守值**，正好把要放行的那一方挡住了。

**改动（两处）**：

1. `ensureTeamMode` 改用运行时方法 `requestHeader()`（不依赖持久化 header 对象），
   且**读不到时按指挥者处理**——宁可多开一次 Team，也不要漏开；
2. **懒修复**：在 `ensureTeamTask`（补建投影的钩子）里，补建失败时先补开 Team 再重试一次。
   理由：`agent/created` 只对**新建** agent 触发，已经存在的长会话（如 8ec2b056）不会重放它，
   只靠创建时开 Team 永远救不回老会话；而在"真正需要投影的那一刻"补开，老会话就能自愈。

### 验证

- `node --test "test/**/*.test.mjs"` → 1020 tests / 1020 pass / 0 fail；
- 新增 `test/team-mode-judgement.test.mjs`（8 条）：header 未就绪不跳过、真正子级仍识别、
  干净 header 不判子级、懒修复自愈（第一次失败→开 Team→重试成功）、首次成功不多开、
  补开仍失败不假装成功。

### 生效方式

**完全退出 DSH 再重开**。重启后老会话首次派活时走懒修复：补开 Team → 补建投影 → 派发通过。


## 1.78.0 — 2026-12-03

### 修：任务板投影建不出来 → 派发被门禁拒绝（「新建 ticket 后投影补建」坏了）

**用户报**（session-8ec2b056）：

> t-1152 的任务板投影重启后仍然建不出来——subagent 与 subagent_fork 两条 Team 通道都被同一道
> 门禁挡住（试了 4 次，含重启后一次）。对比之下 t-1129 有投影（task-279）、t-1142 没有也能靠
> send_message 冷恢复跑通。所以这不是我绕过流程，是这个部署里「新建 ticket → 自动补建共享任务板投影」
> 这一步坏了。

**根因（读运行时源码确认，两层）**：

1. 官方 `agentTeams.isEnabled(caller)` 的判据是
   `projection.stateOf(root.session).enabled === true`，而 `defaultEnabled` 默认 **false**；
2. 本插件的 `team-board-bridge.available()` 在 `isEnabled(agent) !== true` 时**静默返回 undefined**
   ——不报错、不告警，投影补建直接被跳过；
3. 而派发门禁 `requireTeamTask` 又要求"必须已有投影"。两边一夹：**投影建不出来 → 派发被拒**，
   指挥官只能看到"两条 Team 通道都被挡住"，却没有任何日志能定位。

**改动**：

1. **指挥者创建时主动开启 Team 模式**（`ensureTeamMode()`，1.78.0）：
   `agent/created` 时对**非委派 agent** 调 `agentTeams.setEnabled(agent, true)`（已开则跳过）。
   理由：指挥者模式的核心就是"派活给小组长 + 用共享板协同"，Team 板是投影落点（登记册才是权威），
   关着它等于让整条派发链路依赖用户手动开开关。
2. **投影被跳过时发去重告警**（`warnOnce()`）：`isEnabled !== true` 时记一条 warn，
   说明"Team 模式未开启，投影跳过"——这条以前完全静默，所以只能靠推断。
   去重是刻意的：投影路径每回合都走，每条都告警会把日志刷成噪音
   （本工作区有 98 次误报刷屏、25 次掐断锁死会话的教训）。

### 验证

- `node --test "test/**/*.test.mjs"` → 1012 tests / 1012 pass / 0 fail；
- 新增 `test/team-projection.test.mjs`（7 条）：指挥者未开→应开、已开→不重复、
  委派 agent 不开、无服务安静跳过、Team 未开时**必须告警**、正常时无告警、无服务不谎报。

### 边界（如实说明）

- 本版让**新会话**的指挥者自动开 Team；对**已经存在的会话**，下次它创建 agent 时（重启后 resume）
  同样会触发 `agent/created` → 也会被开启。
- 若你的 profile 里 `agent-team` 行被显式禁用，`setEnabled` 无处可调，此时仍会走降级路径
  （投影缺失 → 派发门禁拒绝），但**现在至少会有告警**告诉你为什么。


## 1.77.0 — 2026-12-03

### 新能力：规范类必须落盘 + 自动归纳「用户反复提醒」

用户要求：「涉及规范、要求、规则之类的也需要落盘，并且自己总结归纳一些规范，尤其是出现用户反复提醒的。」

**① 规范类并入落盘闸门**：`isKnowledgeTask` 的关键词新增
`规范|要求|规则|约定|标准|流程|纪律|政策|章程|条款|守则|口径|制度`。
这类任务的产物**就是**一份规范文档，不落盘等于没做——而且它比结论更需要持久化（后续每个会话都要引用）。
于是建单时没写 `artifact` 会被拒，结算时没有 `file`/`commit` 证据也会被拒。

**② 自动检测「用户反复提醒」**（`lib/norms.js`）：

- 收集真用户消息（排除插件注入的 notice / system-reminder），归一化后**完全相同**才算同一句；
- 同一句出现 ≥ 2 次 → 判定为「反复提醒」，向模型注入一条【规范沉淀】提示，
  并给出落盘路径建议 `docs/规范/<主题>.md`；
- 提示里写明归纳格式：一条 Requirement 一行，**「要求 / 为什么 / 怎么判定违规」**——
  因为形容词不可判定，必须给能检验的判据；
- 有界：每个会话最多提示 2 次，且两次之间必须又出现新的重复（用最高次数当水位线），不会变成新的刷屏源。

**③ 协议新增 `norms-must-land` 规则**，把上面三条写成纪律，并重申判据：
**「如果这个会话明天消失，这条规范还在不在？不在，就还没做完。」**

### 验证

- `node --test "test/**/*.test.mjs"` → 1005 tests / 1005 pass / 0 fail；
- 新增 `test/norms.test.mjs`（9 条）：规范类关键词识别、规范类未声明路径被拒、声明后放行、
  归一化去标点、≥2 次才检出、单次不提示、太短消息不参与、提示含落盘路径与"判定违规"、空输入不产提示；
- 协议长度预算测试仍通过（55/55）。


## 1.76.0 — 2026-12-03

### 新能力：知识类任务**建单时**就要求写清产物落盘路径

用户要求：「建单时如果标题/目标命中「评估/核查/判定/对比/结论」这类词，就要求任务书写明产物落盘路径。」

1.75.0 的门禁在**结算**时拦——那时活已经干完，只能补文件。本版前置到**建单**：还没开干就写清落点。

**判据**（保守，只对明确的知识类词生效）：

- 标题或目标命中 `评估|核查|判定|对比|结论|调查|盘点|复核|审计|排查|体检|评审` → 视为知识类；
- 知识类任务必须给出**产物落盘路径**，两种写法都行：
  1. 新增参数 `artifact: "docs/<主题>/结论.md"`（推荐）；
  2. 或在 `objective` / `acceptance` 里写出具体文件路径（自动识别 `docs/…/结论.md` 这类）。
- 都不满足 → **建单被拒绝**，报错里给出两种补法与「结论 + 关键数字 + 证据来源」的覆盖要求。
- 非知识类任务（修 bug、改文案、升依赖）**一律不额外要求**——它们天然有 commit 作为产物，避免误伤。

### 验证

- `node --test "test/**/*.test.mjs"` → 996 tests / 996 pass / 0 fail；
- 新增 `test/artifact-requirement.test.mjs`（7 条）：关键词识别、代码类不误伤、
  显式 artifact 与 objective 路径两种写法、缺失时拒绝并给出补法、路径识别只认具体文件。

### 与 1.75.0 的关系（两道闸，一前一后）

| 时机 | 判据 | 不满足的后果 |
|---|---|---|
| **建单**（本版） | 知识类任务须声明落盘路径 | 拒绝建单，立刻补 |
| **结算**（1.75.0） | done 须有 `file`/`commit` 证据 | 拒绝 done，要求补文件 |


## 1.75.0 — 2026-12-03

### 新能力：`done` 必须留下**磁盘产物证据**（结论落盘，会话没了也不必从零开始）

**用户要求**：「以后这种任务尽可能都落盘，落盘才能保证会话没了也能不从零开始。」

**现场（session-8ec2b056，272 次 done 结算的实证）**：

| 证据形态 | 次数 |
|---|---|
| **完全没有证据** | **254** |
| 含 `file` 类 | 18 |
| 含 `commit` 类 | 4 |

也就是说 93% 的结算没留下任何可回查产物。用户后来核对「鸡胫骨检出率最低 / 真漏检 36 条 /
框落点错」这些数字时，搜遍 `docs/` 找不到报告，原话是：

> 「这些数字来自更早的会话，当前工作区没有对应的 docs 报告文件（我无法证实它们现在仍是准确的）。」

**根因**：插件文档里一直写着「done 之前要求至少一条可回查证据」，但**代码从未强制**——
`dispatch-gate.js` 的注释甚至写着「本门禁当前不使用证据项」。所以它一次都没拦住。

**改动**：

1. **硬门禁**：`commander_ticket_update` 结算为 `done` 时，证据里必须有一条
   `kind ∈ {file, commit}` 且 `ref` 非空，否则直接报错并给出可抄的写法
   （`evidence: [{"kind":"file","ref":"docs/<主题>/结论.md:1-40"}]`）。
   只认这两类，因为 `test`/`review`/`note` 都可能只是一次性口头结论。
2. **顺序修正**：证据与验收结果改为**在状态迁移之前**落账。初版把它们放在后面，
   `done` 先锁成终态、随后写证据被账本拒绝（`任务已结束，不能再修改`）——被测试当场抓到。
3. **协议新增 `durable-conclusions` 规则**：产出是「知识」类（评估/核查/判定/对比/结论）时，
   先写 `docs/<主题>/结论.md`（结论一句话 + 关键数字带来源 + 证据路径）再结算；
   并给出判据：**「如果这个会话明天消失，别人还能不能拿到这个结论？」不能，就还没做完。**

### 验证

- `node --test "test/**/*.test.mjs"` → 989 tests / 989 pass / 0 fail；
- 新增 `test/durable-evidence.test.mjs`（5 条）：file/commit 放行、test/review/note 拒绝、
  零证据拒绝、空 ref 不算、混在其它证据里的一条 file 即可；
- 更新两处旧用例（`acceptance_pending` 与「无损 JSON」）补上 file 证据——它们原先正是
  "无证据也能 done" 的写法。

### 影响与边界

- 这条门禁会**明确挡住**「只在对话里说一句『核查完了』就结算」的做法——那是刻意的。
- 纯代码类任务通常已有 `commit` 证据，不受影响；真正会被挡下的是评估/核查/判定类任务，
  而那正是最容易随会话消失的一类。


## 1.74.0 — 2026-12-02

### 修：工单工具被任务板投影**阻塞**——两个调用 10 分钟不返回（这次堵的是我们自己的工具）

**现场**（session-6b630cba，用户问「为什么又堵塞了」）：

| 时间 | 事件 |
|---|---|
| 13:34:04 | 同一 step 发出 `commander_ticket_update`（结算 t-1058）+ `commander_ticket_create`（建 t-1059） |
| 13:34:04 → 13:40:21 | **两个调用都没返回**；回合 584 一直没收尾，用户消息进不来 |
| 13:40:21 | 用户发来截图（inbox 注入）——这是 6 分钟内唯一的动静 |

**根因**：`lib/ticket-tools.js` 的 `projectTask()` 用 `await bridge.syncProjection(...)`，
也就是**工单工具在返回前必须等官方共享任务板**（`ensureTask` / `applyStatus` / `applyContent`）。
而官方 team 服务在大会话上每次操作几十秒到几分钟（上一版实测 `team_task_update` p50 408 秒、max 698 秒）。

这次的慢**不是**官方工具——是插件自己的工具把外部慢操作放在了关键路径上。

**改动**：`projectTask()` 改为**后台异步**（`void ...then(...).catch(...)`），工单工具只做本地账本操作
（毫秒级）立即返回；投影完成后再回写 `boardTaskId`。取舍理由：

- 登记册是**权威**（本地账本），任务板只是**投影**——晚几秒不影响正确性；
- 与 `agent.js` 里已有的 `void teamBridge.syncProjection(...)` 保持同一种模式。

两个调用点（`create` / `update`）都去掉了 `await`。

### 验证

- `node --test "test/**/*.test.mjs"` → 984 tests / 984 pass / 0 fail；
- 更新 `test/ticket-tools.test.mjs`：断言"建单**立刻**返回（此时还没投影）"→ 等一拍后台回写
  `sources.boardTaskId`；投影抛错时建单仍成功；
- 手工验证（真实 `CommanderLedger` + 假 bridge）：返回时 `board_task_id: null`，100ms 后
  `sources = {"boardTaskId":"task-5","boardRevision":0,"goalRev":0}`——投影确实在后面完成。


## 1.73.0 — 2026-12-02

### 修：`reassign` 之外还有两个"遍历子会话树"的慢工具——`session_resume_subagents` 最长 21 分钟

用户反馈「现在还是慢」。按最近 4 小时窗口重测两条会话（**只统计窗口内**，排除跨空闲的假耗时）：

**8ec2b056**（16 回合 / 1229 事件）：

| 工具 | 次数 | p50 | max |
|---|---|---|---|
| `team_task_update`（reassign） | 11 | **408s** | 698s |
| `commander_ticket_update` | 31 | 0.1s | 458s |
| `list_agents` | 3 | 165s | 314s |
| `session_resume_subagents` | 3 | 162s | 212s |

**6b630cba**（11 回合 / 920 事件）：

| 工具 | 次数 | p50 | max |
|---|---|---|---|
| `session_resume_subagents` | 9 | **530s** | **1279s（21 分钟）** |
| `list_agents` | 3 | 518s | 694s |
| `team_task_update` | 10 | 63s | 505s |

**共同病根**：这些工具都要遍历子会话目录 / 观察父会话（`sessionQuery.observeSession`）。
父会话 4.7 万事件、100+ 子会话时就是分钟级；跑的时候用户的「进度如何？」完全进不来。
1.72.0 只拦了 `team_task_update reassign`，`session_resume_subagents` 与 `list_agents` 仍在慢路径上。

**改动**：

1. **拒绝指挥者的 `session_resume_subagents`**（小组长/子智能体仍放行）：改走
   「看 Resume Brief 的失联点名 → `subagent` 建人 + `send_message` 派活 → `commander_ticket_update` 记 owner」。
   重启后的恢复本来就走这条，不需要先把旧会话「捞回来」。
2. **协议收紧 `no-idle-polling`**：明确「成员状态先看运行时上下文的成员快照与任务行」，
   并写明 `list_agents` 在大会话上的实测代价（p50 三分多钟到八分半、最长 11 分钟）。

### 另一个「慢」源（本版未改，如实记录）

同一窗口里还有大量**模型侧**空等：8ec2b056 有 **20 次** `pi-ai stream idle timeout after 300000ms`，
6b630cba 有 **14 次**——每次是 300 秒纯等待。这不是插件能修的：它发生在 provider 侧不吐 token 时。
按 300 秒 × 34 次算，两条会话在这 4 小时里有**约 170 分钟**耗在这种空等上。

### 验证

- `node --test "test/**/*.test.mjs"` → 984 tests / 984 pass / 0 fail；
- 新增 `test/slow-tree-walk-tools.test.mjs`（3 条）：指挥者被拒、小组长放行、其它工具不受影响。


## 1.42.1 — 2026-12-02

### 修：指挥官"卡住"——`team_task_update reassign` 会解析整棵子会话树，慢到分钟级

**用户报告**：`session-8ec2b056` 最后卡住了（截图：`team_task_update` →
`Error: subagent listing was cancelled`）。

**时间线（会话日志 + 截图互证）**：

| 时间 | 事件 |
|---|---|
| 10:59:47 | 发出 `team_task_update { action:"reassign", task_id:"task-259", owner:"scale7-app-lead2" }` |
| 11:05:17 | 用户问「进度如何？」——**进不来**，回合还没结束 |
| 11:06:35 | 该工具才返回 `Error: subagent listing was cancelled`（**耗时 6 分 48 秒**） |
| 11:06:35 | `turn/end reason {aborted, user}` —— 用户中止 |

同会话还有 3 次 `pi-ai stream idle timeout after 300000ms`（10:23 / 10:45 / 10:52），但这些是模型侧，
与这次"卡住"不是同一件事：真正让回合发不出东西的是那个 reassign。

**根因（读运行时源码确认）**：`team_task_update` 的 `reassign` 要把 **owner 名字解析成 session id**：

```
subagent.resolveAgentPath(ctx, rootSessionId, name, signal)
  → listChildren(ctx, current, signal)
    → sessionQuery.observeSession(父会话, { signal })
    → assertListingNotCancelled(signal)   // "subagent listing was cancelled" 来自这里
```

父会话 4.7 万事件、100+ 子会话时，`observeSession` 这一步是**几十秒到几分钟**。
实测该工具在本会话 **p50 = 35 秒、max = 464 秒**（21 次调用）——不是个别慢，是结构性慢。

**改动**：在 `tools/pre-execute` 里**拒绝指挥者的 `team_task_update reassign`**，
并给出替代路径（写入是 O(1)、不解析子会话树）：

1. `commander_ticket_update` 把新 owner 记到任务上（插件任务登记册）；
2. `send_message` 通知新 owner 接手（任务书首行带 `[ticket:<id>]`）。

`claim`/`release`/`complete`/`reopen`/`set_dependencies` 原本就被拒（进度只能由小组长回报），
`edit`/`delete` 仍然放行。

### 验证

- `node --test "test/**/*.test.mjs"` → 981 tests / 981 pass / 0 fail；
- 更新 `test/hierarchy-wiring.test.mjs`：reassign 由"放行"改为"拒绝"，并断言拒因里给出
  `commander_ticket_update` + `send_message` 两条替代动作；edit/delete 仍放行。

### 影响与边界

- 指挥官改负责人不再需要等分钟级：登记册写入是本地账本操作。
- **共享任务板的 owner 字段不再由指挥官同步**：由订阅方（UI / team 服务）按需读取；
  如果确实需要板面一致，让新 owner 自己在 claim 时改（那是 O(1) 的本地动作）。

## 1.42.0 — 2026-12-02

### 新能力：历史任务的 owner 会话**自动回填**（让 1.41.1 的恢复收益覆盖老账本）

1.41.1 只让**新派**任务带 `owner.sessionId`；升级前的老账本（实测 201 张任务）全是 null，
按保守判定既不会误判失联、也不会被 Resume Brief 点名——升级收益只对新单生效。
本版把历史任务自动补齐，**不需要一次性脚本、不需要手工改账本**。

**规则（保守、可解释）**：对每个未结算任务，取 `owner.name`（其次 `assignment.ref`）与活 agent 比对：

| 情形 | 动作 |
|---|---|
| 名字对得上活 agent | 写入它的 `sessionId`，`alive: true` |
| 观察过现场但对不上 | `alive: false`（确定失联 → Resume Brief 可点名） |
| 已绑定且仍在活集合 | 不动（不重复落盘） |
| **读不到活 agent 列表** | **什么都不做**（不猜） |

同时扩展 `isOwnerLost()`：`alive === false` 也算失联（它是"观察过后写下的确定结论"，不是未知）。

### 修：一个干跑当场抓到的误绑

第一版直接用名字匹配，干跑真实账本时发现：`6b630cba` 的 `t-1046`/`t-1052` 写着
`owner.name = "lead"`，而**根 agent 自己也叫 lead** → 回填把两张"小组长已失联"的任务
**绑到了根会话身上**（场景 A 报"绑定 2"，实际应为 0）——比不修更糟：
会让指挥官以为任务还有人在做。
修法：加泛名黑名单（`lead` / `root` / `commander` / `main` / `self` / `agent` / `owner` / `unknown` / `?` / `-`），
泛名只说明"有人接了"，不说明是哪一个，**不参与匹配**。修正后干跑结果正确：场景 A「绑定 0 / 标失联 2」。

### 验证

- `node --test "test/**/*.test.mjs"` → 981 tests / 981 pass / 0 fail；
- 新增 `test/owner-backfill.test.mjs`（7 条）：绑定、标失联、读不到现场不动、已绑定不重复写、
  终态/无名跳过、大小写与空白归一化、**泛名不得匹配根会话**；
- **真实账本干跑**：8ec2b056（86 张/未结算 1）与 6b630cba（55 张/未结算 4）两条会话，
  场景 A（重启后只剩根）分别得到「绑定 0 / 标失联 1」与「绑定 0 / 标失联 2 / 跳过 2」；
  场景 B（指定小组长复活）能正确绑定而不是标失联。

## 1.41.1 — 2026-12-02

### 修：重启后重新分配任务慢——工单记了 owner 名字，却没记会话 id

**用户问题**：「为什么指挥官模式在应用重启后，重新分配任务需要这么久？不是有工单和任务清单吗？」

**先确认工单确实是持久化的**（`~/.dsh/commander/default.json`，1.49 MB，最后写入 16:58）：

| 会话 | 工单 | 未结算 |
|---|---|---|
| 8ec2b056 | 87 张 | 1 张（t-190 `working`） |
| 6b630cba | 54 张 | 3 张（t-181 `queued`、t-194/t-200 `working`） |

**根因：账本里 201 张任务的 `owner.sessionId` 全部是 `null`**，只记了 `owner.name`（常常还是
`lead` 这种泛名）与 `assignment.ref`（小组长名字）。于是重启后：小组长 agent 全部消失，
工单还在，但**没有任何确定性依据判断"哪个 owner 还活着"**。指挥官只能自己
`list_agents` / `grep` / `read` / `glob` 重摸现场再重派。

实测（两个会话里最大的两次重启断点）：**恢复后前 3 个回合就用了 25-37 次工具调用**，
其中 grep 5-10 次、read 2-7 次、glob 1-7 次，还有 `commander_ticket_create` 3-4 次。

**改动（两处）**：

1. **派发时把 owner 的 sessionId 落账**：新增 `bindOwnerSession()` —— 小组长一被创建，
   就按名字（`assignment.ref` / `owner.name`）把它的 sessionId 写进对应工单的 `owner`。
   这样重启前账本里就有真实会话 id，重启后才能确定性判定失联。
2. **Resume Brief 点名失联**：新增 `isOwnerLost()` 与 `readLiveSessions()`。重启/恢复时，
   简报会把「owner 会话已不存在」的任务**直接点名**（行内标 `（**已失联**）`），并给出恢复动作：
   不要先探测、直接 `subagent` 建人 + 任务书带 `[ticket:<id>]` + `commander_ticket_update` 登记新 owner，
   原目标与验收判据照用。判定保守：没记 sessionId 的任务一律不判（拿名字猜必然误报）。

### 验证

- `node --test "test/**/*.test.mjs"` → 974 tests / 974 pass / 0 fail；
- 新增 `test/restart-recovery.test.mjs`（6 条）：活/死会话判定、无 sessionId 不判、终态不判、
  活集合未知不判、简报点名与恢复动作、无失联时不出现恢复段。

### 已知边界

历史账本里已有的 201 张任务 `owner.sessionId` 仍是 null——它们不会被误判成失联（保守判定），
但也享受不到点名恢复。只有**本次升级后新派**的任务才会带上 sessionId。

## 1.41.0 — 2026-12-02

### 新能力：任务书缺「最小可交付产物」时给出补法（防换人重来）

**现场**（会话 `8ec2b056`，133 个 d1 子会话 / 46,639 事件）：

| 观测 | 数值 |
|---|---|
| 子会话正常结束 `completed` | **395** |
| `interrupted` / `aborted` | 22 / 17 |
| 同一批任务换任次数 | 簇级去重 3 任、10 张图 md 2 任、农场跑批 2 任、应用接入 2 任 |

**关键结论：它们多数不是"失败"，是"跑完了但产物没落地"**。共同形状是：
**先写全套脚本 → 跑批 → 卡住 → 换人重来**。用户原话是「执行者普遍存在一个模式：
做前期准备很充分，落最终产物时超时」——统计上站得住，但根因在**任务形状**，不在执行者。

**改动（两处，一处软提示 + 一处协议硬规则）**：

1. **派发门禁新增软提示** `minimalDeliveryGap()`：任务书里出现「批量 / 跑批 / 全量 / 逐个 /
   生成 N 张 / 转码 / 重跑…」这类重交付，却**没有**写「最小 / 先交 / 一个数字 / 一个文件 /
   一条命令 / 后台 / 分批 / 每批 / 增量」这类降风险表述时，返回 `kind: "advise"` 附一句补法。
   **不拒绝派发**（只提示），避免误伤正常任务。
2. **协议新增 `minimal-delivery-first` 规则**：派活时必须写清 ① 最小可交付产物（一个数字 /
   一个文件 / 一条命令原始输出）② 禁止「先写全套脚本再跑」，长跑用 `ssh_job` / `terminal_open` 起后台。

### 修：一个自己引入的"静默放行"缺陷

第一版把判据直接写在 `evaluateTaskQuality()` 里并引用 `args`——**那个函数没有 `args` 作用域**，
访问未声明标识符抛 `ReferenceError`，被它自己的 `try/catch` 吞成 `undefined`，等于**所有派发门禁集体放行**
（比改动前更危险）。测试当场抓到了（8 条 §9.3 用例由"应拒绝"变成"实际放行"）。
修法：任务书文本经 `options.brief` 传入，函数内不再引用 `args`。

### 验证

- `node --test "test/**/*.test.mjs"` → 968 tests / 968 pass / 0 fail；
- 新增 `test/minimal-delivery.test.mjs`（4 条）：重交付命中、已写最小交付/后台/分批不打扰、
  普通任务不提示、非字符串输入不抛错。

## 1.40.3 — 2026-12-02

### 修：1.40.1 的工具表屏蔽作用域错了——会把小组长的执行能力一起摘掉

**用户提出的问题**：「小组长和小组长的子智能体能不能执行 ssh 工具？不然就不会出现这句话。」

回答是：**必须能**，而且它们确实一直在执行。跨工作区实测（60 个工作区取样）：

| 谁在调 SSH 执行类工具 | 次数 |
|---|---|
| 子会话（小组长 / 子智能体） | **3746 次**（分布在 74 个子会话） |
| 根会话 | 1151 次（多为 standard 模式的根会话，不是指挥者） |

按工具：`ssh_exec=4262` / `ssh_upload=273` / `ssh_download=230` / `ssh_job=131` / `ssh_fetch=1`。

**1.40.1 的错误**：把 `ctx.tools.restrict({ deny })` 放在本插件（preset 子行）的 ctx 上。
那是**整个模式共享的 scope**——小组长与子智能体走同一个 preset scope（`composeFrom`），
会被一起摘掉 `ssh_*` / `pwsh` / `write`，等于把整条执行通道掐死。

**证据**：运行时 `tools.restrict()` 的报错文案本身就写明了正确层次——
「requires a scoped context (agent.ctx): a context-global restriction would mask every agent」。

**修法**：改在 `agent/created`（以及启动时对已存在的 agent 补做）里，对**非委派 agent**
（指挥者本人）调用 `agent.ctx.tools.restrict({ deny })`；被委派 agent 直接跳过。
这样指挥者看不见执行工具（矛盾消失），小组长与子智能体照常执行。

### 验证

- `node --test "test/**/*.test.mjs"` → 964 tests / 964 pass / 0 fail；
- 新增 `test/tool-scope.test.mjs`（4 条）：根会话要屏蔽、**小组长与子智能体不屏蔽**、
  屏蔽清单含 `ssh_deps` 且放行 `ssh_host`、清单非空（空清单会让 restrict 变 no-op）；
- 跨工作区实测统计（见上表）确认小组长/子智能体是 SSH 执行的主力。

## 1.40.2 — 2026-12-02

### 修：并行名额上限 4 → 8（消掉「嘴上说不限、手上压到 4」的自相矛盾）

**现场**（会话 `6b630cba`，seq 29820）——指挥官派 `t-1046` 被自己的插件拦下：

```
Error: 任务 `t-1046` 还不能派发：
1. 本会话已有 4 张**在跑**的任务（上限 4）：再派人只会让几条线互相覆盖、验收也串不起来。
   先让已开的那几张收口/取消，再派新的；确实要并行就调大 `maxActiveTasks`。
```

指挥官据此回了一句「并行任务数达到上限（4 个）。这是一个真实的资源约束，并非漏派。」——
**但它其实不是运行时的约束，是本插件自己设的**。而同一插件的协议（`lib/protocol.js`）、团队模型
（`lib/team-model.js`）、纪律（`lib/discipline.js`）与看板同步（`lib/sync.js`）**全都**写着
「并行上限由宿主 `subagent.maxActiveSubagents` 决定（默认 8），插件不自己压低」——
**嘴上一套、手上一套**：模型照协议认为还能派，插件按默认 4 拒绝，于是它把这当成"外部资源约束"汇报给用户。

**改动**：

- `maxActiveTasks` 默认 **4 → 8**，与协议一直写的宿主默认值对齐（两边口径一致了）；
- `0` 仍表示**不限**（显式选择，给需要无限并发的场景）；`>0` 可收紧；
- 负数/非法值回落到默认 8（不悄悄变成"不限"，也不让笔误把派发全掐死）；
- 上限仍夹在 32 以内；README 的默认值同步更新。

### 验证

- `node --test "test/**/*.test.mjs"` → 960 tests / 960 pass / 0 fail；
- 新增 `test/no-parallel-limit.test.mjs`（4 条，用真实 `evaluateDispatchGate()` 调用形状）：
  读取器默认 8 / `0` = 不限 / 负数回落 8；6 张在跑时第 7 张能派；8 张时第 9 张被拒且文案含 `maxActiveTasks`；
  `0` 时 20 张在跑也不拒。

## 1.40.1 — 2026-12-02

### 修：执行类工具从指挥者**工具表里摘掉**（不再只在对调用时拒绝）

**现场**（会话 `8ec2b056`，用户原话）：

> 「我已经确认：我（根会话）有 ssh_* 工具，可以代跑探测。但按指挥者纪律我不能自己执行
> —— 那属于『执行操作』，必须派给小组长。这就形成一个真实矛盾。」

**根因**：`blockedTools` 只在 `tools/pre-execute` 里**拒绝调用**，工具照旧出现在指挥者的工具表里。
于是模型先看到「我有 `ssh_*` / `pwsh` / `write`」，再去回忆「我不能用」——自我矛盾由此产生；
而纪律判断一旦失手（长会话里很常见），它就真的自己跑起来了。

**修法**：改用运行时提供的 `ctx.tools.restrict({ deny })`——在 **agent scope** 上屏蔽全局工具，
工具表里直接看不见（scoped 注册不受影响）。已确认当前安装的运行时确实暴露该方法
（`dsh-tools/lib/index.js` 的 `restrict(filter)`，且要求 scoped context）。

- 屏蔽清单 = `blockedTools`（默认含 `write`/`edit`/`pwsh`/`bash`/`ssh_*`/`desktop_*`/`browser_*` 等）；
- **补上漏掉的 `ssh_deps`**（`dsh-ssh` 0.6.0 新增的依赖安装工具，会下载 + 上传 + 远端装包）；
- 降级：运行时没有 `restrict`（旧版）或本行被挂成非 preset 顶层行时，退回原有执行期拒绝并记 debug；
- `ssh_host` 仍放行（只读侦察：看连通性/平台），但 `ssh_exec`/`ssh_job`/`ssh_upload`/`ssh_download`/`ssh_fetch`/`ssh_deps` 全部摘掉。

### 验证

- `node --test "test/**/*.test.mjs"` → 956 tests / 956 pass / 0 fail；
- 新增 `test/execution-boundary.test.mjs`：默认清单覆盖全部 SSH 执行类工具（含 `ssh_deps`）、
  `ssh_host` 不拦、写/本机执行/桌面/浏览器同样在清单里、`taskAdvisor` 默认关闭且非布尔值不会开启；
- 运行时能力核对：`dsh-tools` 里 `restrict(filter)` 存在且要求 scoped context（读 app.asar 确认）。

## 1.40.0 — 2026-12-02

### 新增组件：任务监督者（参考 OpenClaw 的 Advisor，防跑偏）

**参考对象**：OpenClaw 的 Advisor 插件（用户口中的「小龙虾」）——独立评审员，按时间（默认 20 分钟）
或工具调用次数（默认关）审查主会话，命中五类跑偏迹象时注入**一句**简短纠正，在正轨上不干预；
有 immuneTurns 冷却与发射上限，advisory only，不接管工作。

**本实现的取舍：确定性优先（零模型成本）**。把五类里能确定性判定的四类先做掉：

| 判据 | 触发条件 |
|---|---|
| 重复失败步骤 | 同一「工具 + 关键参数」连续失败 ≥ `repeatFailureThreshold`（默认 3） |
| 等待已完成的工作 | 任务 owner 及其子树全 inactive，任务仍 working |
| 偏离声明范围 | 写入路径落在任务 `writeScopes` 之外 |
| 虚报工具结果 | 报 `ready` 但没有任何可回查证据 |

**有界**（与 Advisor 同款）：注入后 `immuneTurns`（默认 3）轮冷却、每小时最多 `maxAdvicePerHour`（默认 4）条、
任何异常静默、只审查指挥者本身（`isDelegatedAgent` 直接跳过，不递归）、不改任务状态。

**配置**（新增顶层键 `taskAdvisor`，默认关闭）：
`enabled` / `everyMinutes`(20) / `everyToolCalls`(0) / `immuneTurns`(3) / `maxAdvicePerHour`(4) / `repeatFailureThreshold`(3)。

协议新增 `task-advisor` 规则：告知模型「收到纠正就照做，不要反问」，避免把纠正当成噪声。

### 验证

- `node --test "test/**/*.test.mjs"` → 957 tests / 957 pass / 0 fail；
- 新增 `test/task-advisor.test.mjs`（9 条）：四类判据正反例、纠正只有一句且 < 200 字符、
  触发条件（时间/调用次数）、冷却与每小时配额、工具指纹、默认关闭。

## 1.39.1 — 2026-12-02

### 修：小组长发消息不算回报 → 停滞误报刷屏（会话「卡住」的真因）

**排查结论**（会话 `6b630cba`，28,226 事件）：**不是 `commander_ticket_update` 卡住**——
263 次调用全部有结果、零悬挂。真正的链条是：

1. 小组长 `round6-run` 每 10 分钟发心跳消息给指挥官，但走的是 `send_message`，
   **没有调 `commander_ticket_update`**；
2. 于是登记册里 `t-1012` 的 `last_report_at` **一直是 null**（`report: null`、`attempts: 10`）；
3. 停滞判定每轮都成立，`ledger.attention()` 每轮都重新算出这条「已派发但超过 12 分钟没有新动静」——
   整段会话共出现 **1708 次**，持续污染上下文；
4. 指挥官被反复推向同一张单（reasoning 里写着 "attention keeps firing about t-1012"），
   而同期模型请求在超时（`pi-ai stream idle timeout after 300000ms`，全库 64 次），
   最后的 turn 545 发完请求就没有返回 → 表面上像"卡在某个工具上"。

**改动**：

- **小组长发消息即视为一次进度回报**：在 `tools/post-execute` 里，被委派 agent 成功调用
  `send_message` 后，自动把它名下 `working` 任务的 `assignment.lastReportAt` 更新为当前时间、
  `report` 从 null 变 `progress`（**不动状态**：什么时候 ready/done 仍由它自己决定；
  已 `ready` 的不降级、终态不动）。这样心跳不必强迫小组长多调一个工具。
- **attention 文案区分两种停滞**：「已派发但从未回报过」vs「上次回报在 N 分钟前」，
  前者先确认任务是否真的派出去了，后者才是催办/换人——两者的下一步动作本来就不同。

### 验证

- `node --test "test/**/*.test.mjs"` → 948 tests / 948 pass / 0 fail；
- 新增 3 条用例：心跳命中名下 working 任务、终态与已 ready 不被降级、owner 不匹配不猜。

## 1.39.0 — 2026-12-02

### 新增：进度心跳——指挥官不再靠读文件/查 git 猜进度

**实测依据**（Boardmate 会话 `6b630cba`，379 位 depth-1 小组长，358,068 条事件）：

| 指标 | 实测 |
|---|---|
| 主动向指挥者回报过的组长 | **176 / 379 = 46%**（54% 全程零回报） |
| 首次回报延迟 | **p50 = 19 分钟**、p90 = 63 分钟、最长 563 分钟 |
| 组长生命周期 | p50 = **41 分钟**（比首次回报延迟还短） |
| 指挥官自查 | `read`/`grep`/`glob` 703 次、`pwsh` 650 次（其中 566 次是查 git log/status） |

也就是说：**一半以上的线在整个生命周期里没给过任何结论**，指挥官只能自己 `git log` / 读文件 / 查进程
去拼进度——这就是"状态同步有延迟"的真实来源。根因不是通知丢失（完成通知 1525 条），
而是**没有中间进度心跳**，只有"开始时"和"结束时"两个点。

**改动**：

1. **协议新增 `progress-heartbeat`**：超过 10 分钟的任务，执行者每 10 分钟用 `commander_ticket_update`
   回报一次（三行：已完成/带路径、进行中、下一步）；明确"回报不是催办"，正常推进靠心跳自动同步。
2. **登记册可见**：每条 `working` 任务行新增 `· 上次回报 Xm 前` / `· 刚回报` / `· 尚未回报`。
   为什么不用原来的「空闲 Xm」：那个基于 `lastActivityAt`，会被零碎工具调用不断刷新，
   看起来一直在动、其实没给过任何结论。
3. **停滞规则升级为心跳语义**：已回报过的线超 `heartbeatMs`（默认 10 分钟）没有新回报时，
   文案直接要求它**立刻回报**，并明确"不要自己去读文件/查 git 核对进度"；连续两次心跳超时就换人接管。
4. 配置新增 `supervisor.heartbeatMs`（默认 600000，最小 60000）。

### 验证

- `node --test "test/**/*.test.mjs"` → 945 tests / 945 pass / 0 fail；
- 新增 4 条用例：任务行显示「上次回报 Xm 前」/「尚未回报」/「刚回报」、终态不显示；
  心跳超时文案含 `commander_ticket_update` 与「心跳」（取代旧的催办语义）。

## 1.38.2 — 2026-12-02

### 改：分层压缩**不再前移阈值**，差异化改由「保留什么」承载

上一版（1.38.0）给三层设了 0.45/0.62、0.50/0.68、0.55/0.72 —— 那等于用「更早压」换安全，
而被用户否掉的正是这种前移：它会让压缩更频繁地打断工作、丢上下文、反复重放历史，
而且并没有解决"摘要请求自己超窗"这个真正的问题（那已由会话增强 1.15.0 的请求侧预算解决）。

**改动**：

- 三层阈值统一取官方默认 **prune 0.6 / compact 0.8**（新增 `OFFICIAL_PRUNE_RATIO` /
  `OFFICIAL_COMPACT_RATIO` 常量作为单一事实源）；
- 新增 `clampToOfficial()` 并在 `policyOf()` 出口对每层强制夹取：**任何比官方默认更早的比例都被夹回**。
  这是防回退——以后（包括未来改动）想按层"提前压"，会在出口被挡掉；比官方更晚是允许的。
- 分层的价值全部落在 `summaryFocus` / `keepNotes` / `rationale`：同一触发点，不同层压出来的摘要
  内容不同（指挥官留决策与任务状态、小组长留任务书与路径、子智能体留最近工作现场）。

### 验证

- `node --test "test/**/*.test.mjs"` → 941 tests / 941 pass / 0 fail；
- 用例改为：三层比例必须**等于**官方默认；三层 `summaryFocus` 必须**互不相同**（否则分层无意义）；
  `clampToOfficial` 把 0.45 → 0.6、0.62 → 0.8，而 0.95 保持（比官方更晚允许）。

## 1.38.1 — 2026-12-02

### 修：用户主动停止后，看门狗与提醒一律不动作

**用户要求（原话）**：用户触发的停止，不能调用指挥官的看门狗。

**根因**：三条通道都只看「信号/事实」，没看「这一轮是谁停的」——

| 通道 | 原来会做什么 | 用户看到的现象 |
|---|---|---|
| 退化看门狗（`agent/assistant-stream`） | 判定重复输出 → `agent.cancel` + `followup` | 点了停止，它又自己跑起来 |
| 回合收尾提醒（`agent/turn-stopping`） | 注入监督器摘要 / 吞吐点名 / 在飞下级提醒 | 停止后还多出一条提醒 |
| 监督器 tick | 评估规则并 `steer` 唤醒 | 停止后又被自动唤醒继续干活 |

**改动**：

- 新增 `lib/user-stop.js`：`isUserStop(reason)` 只认运行时封闭 union 里的
  `{ kind: "aborted", reason: { kind: "user" } }`（父级取消 / 谷峰暂停 / 退化自掐都不会误判）；
  以及按会话的 `createUserStopRegistry()`（记录 + `USER_STOP_QUIET_MS = 60s` 静默窗口，容量有上限）。
- `session/event` 观察 `turn/end`：用户主动停止 → 打点并记一条 info 日志。
- 三条通道全部加守卫：静默窗口内退化看门狗**不 cancel 不 followup**、收尾提醒**不注入**、
  监督器 tick **不评估不唤醒**（判定失败按"没停"处理，宁可多发一次提醒也不要永远沉默）。

### 验证

- `node --test "test/**/*.test.mjs"` → 940 tests / 940 pass / 0 fail；
- 新增 4 条用例：只认 `aborted + user`（parent / hook / disposed / completed 都不误判）、
  静默窗口按会话生效且会过期、注册表容量有上限、静默时 `tickOne` 零动作。

## 1.38.0 — 2026-12-02

### 新增：指挥链分层压缩策略服务 `commanderCompaction`（与会话增强联动）

指挥链三层在同一时刻关心的上下文完全不同，用一套压缩口径两头吃亏：

| 层 | 该保留的 | 可丢的 | 压缩时机 |
|---|---|---|---|
| **指挥官**（depth 0） | 用户原始/最近需求、任务 id·状态·owner·验收结论、待决问题 | 工具原始输出、文件内容 | 最早（0.62） |
| **小组长**（depth 1） | 任务书（目标 + 验收判据）、已改文件路径、验证结果、子任务进度 | 大段源码、重复堆栈 | 居中（0.68） |
| **子智能体**（depth 2） | 分到的任务原文、最近读到的关键代码/命令输出、当前进度 | 与本线无关的其它上下文 | 最晚（0.72） |

**改动**：

- 新增 `lib/compaction-policy.js` 与 `ctx.provide('commanderCompaction', …)` 服务；
  `policyFor(agent)` 按 `delegationDepth` 返回该层策略（`pruneRatio` / `compactRatio` / `warningRatio` /
  `summaryFocus` / `keepNotes`）；读不到身份时按指挥官处理（漏压比错压安全）。
- 服务是**可选跨插件契约**：`dsh-session-enhance` 拿不到时用自己配置的全局比例，两个插件互不依赖也能工作。
- 层级阈值：指挥官 0.45/0.62、小组长 0.5/0.68、子智能体 0.55/0.72（L1 修剪 / L2 摘要）。

### 验证

- `node --test "test/**/*.test.mjs"` → 936 tests / 936 pass / 0 fail；
- 新增 `test/compaction-policy.test.js`：层级判定（0/1/≥2 与读不到身份）、三层阈值递增、服务契约形状、服务名稳定。

## 1.37.1 — 2026-12-01

### 新增：把自查/巡检纳入回合观测（`pwsh` 不再隐形）

1.35.0 只统计「推进」，但没统计「巡检」——指挥官可以整回合开着 `pwsh`/`read`/`grep` 查进程文件，
提醒里却看不出这些时间去哪了。实测（Boardmate 会话 454 回合）：`pwsh` 466 次、`grep` 267 次、
`read` 266 次，纯自查回合 31 个（63 分钟）。

**改动**：

- 监督器额外统计每回合的**巡检次数**（`pwsh` / `read` / `grep` / `glob` / `ssh_exec` / `ssh_host` /
  `list_agents` / `commander_tickets` / `team_task_list` / `session_read` / `session_overview` /
  `job_output` / `terminal_read`），每回合清零；
- 收尾提醒里若巡检 ≥6 次而推进不足，明确点名：**「本回合光自查/巡检就用了 N 次，却只推进了 M 件——这是替执行者干活」**，
  并给出做法：要看状态就让对应组长贴原始输出，不要自己开一堆命令去查。

### 验证

- `node --test "test/**/*.test.mjs"` → 931 tests / 931 pass / 0 fail；
- 新增用例：8 次巡检 + 0 推进 → 提醒点名「替执行者干活」；巡检计数每回合清零，不跨回合累计。

## 1.37.0 — 2026-12-01

### 新增：单回合静默判定——这类线催办没用，直接换人接管

**实测依据**（`8ec2b056`）：近 12 小时创建的 16 位小组长**全部**静默 >15 分钟（最长 354 分钟），
且**每位只跑过 1 个回合**，最后动作几乎都是 `pwsh`（用同步命令死等长任务）。
原来的 `task-stale` 只会劝"定向催办"，对这种"一个回合就停了"的线无效——催了 17 次也没动。

**改动**：

- `task-stale` 新增分支：任务 `attempts <= 1`、**没有 `ready`/`progress` 回报**、且静默 ≥ `leadSilentMs`
  （默认 10 分钟，比 `taskStaleMs` 的 12 分钟更早）→ 判为【单回合静默】，
  `kind: notify`、`severity: critical`，文案直接给出处理：**换一位小组长接管**
  （`commander_ticket_create` 带 `supersedes`）并在新任务书写明"长任务先起后台"，或标 `blocked` 自己接手；
  不再出现"去催一催"这类无效指引。
- 有 `progress` 回报的线仍走原来的普通停滞分支（继续催办语义），不会误判。
- 配置新增 `supervisor.leadSilentMs`（默认 600000ms，最小 60000ms）。

### 验证

- `node --test "test/**/*.test.mjs"` → 929 tests / 929 pass / 0 fail；
- 新增用例：单回合静默 → notify/critical 且文案含 `supersedes` 与"不要再催"；
  有 progress 回报时仍按普通停滞处理（含催办语义）。

## 1.36.0 — 2026-12-01

### 新增：分工计划门禁 + 小组长自驱契约

**实测依据**（鸡器官识别会话 `8ec2b056`，425 个会话）：

| 事实 | 数字 |
|---|---|
| 小组长（depth-1） | 100 位 |
| 子智能体（depth-2） | 243 位 |
| 第三层 | **0 位**（小组长从不再往下分） |
| **一个子智能体都没派的小组长** | **39 位（39%）**，自己跑了 4561 次 `pwsh`、1527 次 `edit` |
| 扇出分布 | 0 个 ×39、1 个 ×15、2 个 ×15、3 个 ×10 …最大 **34 个** ×1 |
| 近 12 小时创建的小组长 | 16 位，**全部静默 >15 分钟**（最长 354 分钟），且**每位只跑过 1 个回合** |
| 卡住时最后动作 | 几乎都是 `pwsh`（长命令死等）；另有 `subagent "x" is unavailable` |

**改动**：

- **派发门禁新增 ⑧「分工计划」**：大任务（写作用域 ≥2 或验收判据 ≥2）在任务书里必须写明
  「自己干」或「扇出 N 个，各自负责：…」；没写数字就拒绝，超过 `maxFanoutPerLead`（默认 4）也拒绝。
  小任务（单文件）免检，避免过度管理。
- **协议新增 `fanout-plan`**：按任务形状选「自己干 / 扇出 2~4 个 / 拆多张任务」，明确「写『可自行扇出』不算计划」。
- **协议新增 `lead-self-drive`**：小组长长任务先起后台（`ssh_job`/`terminal_open`/子智能体）再继续；
  派完立刻并行做别的事，不空等；`subagent "x" is unavailable` = 已被回收，接管产物继续，不重派不干等。
- 配置新增 `maxFanoutPerLead`（1–16，默认 4）。

### 验证

- `node --test "test/**/*.test.mjs"` → 927 tests / 927 pass / 0 fail；
- 新增用例：大任务缺分工计划被拒（理由含判据）、扇出 2 个放行、扇出 9 个被拒、写「自己干」放行、
  单写作用域小任务免检。

## 1.35.0 — 2026-12-01

### 新增：回合吞吐约束——指挥官默认并行推进多条任务

**背景**（Boardmate 会话 454 回合实测）：120 个回合是纯催办、合计 324 分钟，只有 2 个回合是纯派活。
指挥官经常整回合只做一件事（甚至只发一条催办），与"多任务并行"的定位不符。

**改动**：

- **推进计数**：监督器在 `noteToolCall` 里累计「本回合推进的动作」——派新执行者（`subagent`/`subagent_fork`）、
  建任务、改任务状态才算推进；**催办与自查不算**（同一任务改多次只算一件，派两个人才算两件）；
- **收尾点名**：回合结束时若推进 < `minTurnAdvances`（默认 2）且活跃任务 ≥2 条，在同一回合内注入
  【并行推进】提醒，明确要求下一回合至少同时推进 2 条互不依赖的任务；确实卡住就标 `blocked` 说明原因；
- **协议新增 `parallel-advance`**：派活一次派 2~3 个写作用域互不重叠的小组长；某人在跑时同回合去做
  别的任务的验收/结算/换人；只催办不算推进；
- 配置新增 `minTurnAdvances`（1–8，默认 2；设为 1 关闭提醒）。

### 验证

- `node --test "test/**/*.test.mjs"` → 925 tests / 925 pass / 0 fail；
- 新增用例：只催办 → 收尾点名；推进 2 件 → 不提醒；只有 1 条活跃任务 → 不要求并行；
  协议规则在场（规则常量 + 开启登记册后的渲染文本）。

## 1.34.0 — 2026-12-01

### 新增：重复催办可见化 + 协议禁止「用催办代替推进」

**实测依据**（Boardmate 会话 `6b630cba`，454 个回合 / 23,685 事件）：

| 回合类型 | 数量 | 总耗时 |
|---|---|---|
| **纯催办（无派活、无状态变更）** | **120 回合** | **324 分钟** |
| 催办 + 自查巡检 | 81 回合 | 245 分钟 |
| 纯自查巡检 | 31 回合 | 63 分钟 |
| 纯派活 | 2 回合 | 2 分钟 |

被催最多的 owner：`fix-171-lead` 17 次、`oom-fix-lead` 17 次、`catalog-568-lead` 16 次、
`full-material-board-lead` 16 次、`release-195-lead` 15 次。**催办不产生推进**，而指挥官每回合
都看不到"我已经催过几次"，于是不断重复：查一下 → 催一个 → 再查下一个。

**改动**：

- **催办计数**：监督器在 `noteToolCall` 里记录 `send_message` 的目标与时间（`chaseCounts` / `chaseLastAt`），
  跨回合保留在会话运行时里；
- **登记册显示**：每条 working 任务行追加 `· 已催 N 次（Xm 前）`；同一 owner 催 ≥3 次仍未回报时，
  登记册追加【重复催办无效】提示，明确给出两条出路：换人接管（`supersedes`）或标 `blocked` 上报；
- **协议新增 `no-repeat-chase`**：同一 owner 回报前最多催 1 次、催办必须带最小可执行动作与截止时间、
  「只能催办」的回合必须同时推进别的任务。

### 验证

- `node --test "test/**/*.test.mjs"` → 922 tests / 922 pass / 0 fail / 0 skipped；
- 新增 6 条用例：催办计数（含缺参不计数）、任务行显示已催次数、≥3 次触发换人/上报建议、
  未催过/终态不显示、协议 section 含该规则。

## 1.33.0 — 2026-12-01

### 新增：远程任务三段式（先探平台 / 长任务用 ssh_job / 验收在远端取证）

**背景**：同一个远程训练会话里，敬业但低效的远程执行反复出现三类问题——长命令用 `ssh_exec` 死等
（p99 181 秒、最长 50,236 秒、超时后重复执行）、写错平台 shell（PowerShell 打到 Linux）、
以及"本机说改好了"就算完成（远端没有取证）。

**改动**：

- **协议新增规则 `remote-work-contract`**（每轮在场）：远程任务必须 ① 先 `ssh_host` 探平台与连通；
  ② 训练/安装/大文件一律 `ssh_job` 起任务、`status`/`log` 增量看，不用 `ssh_exec` 死等；
  ③ 完成判据必须能在远端取证（远端命令输出 / 远端产物路径 / 远端测试退出码）。
  连接失败时先核对网络与主机状态，不在熔断期内反复重试。
- **派发门禁新增 ⑤**：判定为远程任务（标题/目标/判据提到 ssh / 远程 / 主机 / GPU 机器）但验收判据里
  没有一条「远端命令 + 期望输出/退出码」或「远端产物路径」→ 拒绝派发，并给出可抄的判据模板。

### 验证

- `node --test "test/**/*.test.mjs"` → 916 tests / 916 pass / 0 fail / 0 skipped；
- 新增用例：远程任务缺远端判据被拒（理由含 ssh_job 与模板）、有远端判据放行、本地任务不受影响、
  协议 section 含「远程任务三段式」。紧凑版预算 16,500 → 17,800（新规则必须每轮在场）。

## 1.32.0 — 2026-12-01

### 新增：把「最后一段」（验证 + 出包）变成确定性要求

**背景（真实事故）**：一个长会话里，执行层反复出现「改完就停」：子智能体都能改代码、能定位问题，
但验证与出包这最后一段总要反复催（`rule-fix-1911-lead` 改完 v5 提示词与 250 行护栏后，
8 分钟没有跑测试、没 bump 版本、没出包，指挥官从 14:37 催到 14:50）。不是能力问题，
是长任务后半段的执行懈怠，而插件当时只有"提示"，没有"确定性约束 + 主动唤醒"。

**改动**：

1. **协议新增规则 `done-is-three-stages`**：完成 = ①改动 + ②验证（命令 + 原始输出/退出码）
   + ③交付物（产物路径 / 版本 / 出包）。**只改完代码 = 未完成**，报 `ready` 必须带 ②③ 证据。
2. **纪律新增 `last-mile`**：改动完成后立刻跑验证并产出交付物，不要"先报改完、等催再验证"。
3. **停滞判据改为「最近一次回报」**（`isStalled`）：旧判据看 `lastActivityAt`，而 owner 只要还在
   零碎调用工具就会被刷新——「改完就停」永远不算停滞。现在以 `lastReportAt` 为主，
   没有回报才退回活动时间；`task-stale` 的催办文案也改成**把最后一段写死**
   （要"验证命令 + 原始输出 + 产物路径"），而不是只要一句状态。
4. **`task-ready-unverified` 从 `context` 升为 `wake`**：owner 报 ready 但验收未过/无证据时，
   空闲状态下会被真正唤醒去补最后一段，而不是在上下文里等下一次人工催。

### 验证

- `node --test "test/**/*.test.mjs"` → 913 tests / 913 pass / 0 fail / 0 skipped；
- 新增用例：零碎活动但无新回报 → 判停滞；刚回报过 → 不误判；ready-unverified 为 wake；
  紧凑版预算 16,000 → 16,500（新规则必须每轮在场）。

## 1.31.0 — 2026-12-01

### 新增：并发门禁——同区域串行、换人显式接管、单会话活跃上限

**背景（真实事故）**：一个长会话里，P3 的同一条链上先后派了 4 个小组长
（`p3-decode-lead` → `p3-clean-lead` → `cnn-head-lead` → `cnn-train-lead`），
其中两张任务（`p3_decode/` 与 `p3_compare/`）同时 `working`，写作用域落在同一个
运行目录下、共享 `p3lib.py` 等文件，于是**文件被反复覆盖**（会话里自己都记到
「`p3_decode/` 文件在被反复覆盖」）。换人时旧 lead 没有被停手，只是又新建了一个。

**新增确定性门禁**（`lib/dispatch-gate.js`，只在能读到登记册时生效，读不到仍 fail-open）：

1. **同区域并行拒绝**：新任务的写作用域与另一张 `working` 任务有足够深的公共目录前缀
   （默认 ≥2 段，如 `应用/runs/seg7_dl_20261201`）→ 拒绝派发；理由给出三条出路：
   先收口旧任务 / 用 `supersedes` 显式接管 / 把 scope 收窄到独立子目录。
   判据在 `lib/task-register.js` 的 `sharedWriteArea()`（纯函数，可单测）。
2. **换人显式接管**：`commander_ticket_create` 新增 `supersedes: "t-旧"` —— 新任务创建后把旧任务
   标 `cancelled`（`reason: superseded`），返回里带 `superseded` / `superseded_note`，
   并提醒"先 send_message 让旧 owner 停手"。
3. **单会话活跃上限**：`maxActiveTasks`（默认 4）——同时 `working` 达上限时拒绝派发，
   提示先收敛；确实要并行可调大。
4. 配置新增 `maxActiveTasks` / `sameAreaParallel`（默认 false）；`cordis.patch.yml` 已写入。
5. 协议与纪律各加一条同名规则（`same-area-serial`），让模型在派发前就看到这条约束。

### 验证

- `node --test "test/**/*.test.mjs"` → 911 tests / 911 pass / 0 fail / 0 skipped；
- 新增用例：同区域拒绝（理由含 owner 与 supersedes）、不同区域放行、`sameAreaParallel` 放行、
  活跃上限拒绝、`supersedes` 取消旧单、`supersedes` 指向不存在任务的报错。

## 1.30.1 — 2026-12-01

### 修复：`commander_ticket_update`（done）会堵塞会话几十秒

**现象**：在大工程的指挥官会话里，把任务结算成 `done` 时工具调用要等 **60~100 秒**才返回；
同期其它工具调用都是毫秒级。表现就是「会话被堵住」。

**根因**：`done` 的四项判据里，「子树没有 running 下级」要读 `subagents.listDescendants()`。
运行时对每个节点走 `sessionQuery.observeSession()`，**冷子会话要整读并重放校验整份日志**
（实测工作区有 840+ 会话 / 760MB 日志，单份最大 24MB），所以一次调用几十秒起步。
这条判定是**辅助判据**，不该把工具调用卡住。

**修复**：

- `lib/with-timeout.js`：新增 `withTimeout()`（硬超时 2.5s）与「慢会话冷却」
  （超时后 60s 内不再重试；冷却表按会话隔离，可测试重置）。
- `lib/guard.js` 的 `runningSubtree()`：子树读取带超时；超时/冷却期按「读不到」处理
  （沿用既有 fail-open：读不到就不拦这一项），不再拖住 `done`。
- `lib/task-sources.js` 的成员读取：同样加超时，超时降级为 `missing: 'members'`，
  监督器对账不会被日志读取拖住。
- 新增 2 条回归用例：超时后立即返回（<5s）、冷却期内第二次调用 <500ms。

**行为变化**：极少数情况下（子树正在跑但读取超时）`done` 会放行——这是既有的
「宁可漏拦，不可拦死」口径；要严格可设更长的 `supervisor` 间隔自行复核。

### 验证

- `node --test "test/**/*.test.mjs"` → 906 tests / 906 pass / 0 fail / 0 skipped；
- 实测数据：修复前同一调用 66,852ms（Boardmate 会话 seq 19628→19629），修复后上限 2.5s，
  同一会话后续调用直接跳过（<500ms）。

## 1.30.0 — 2026-12-01

### 破坏性重构：任务登记册 + 监督器（含自动迁移）

把「工单账本 + 结算同步看板 + 停滞看门狗」整体换成「任务登记册 + 监督器」，解决多任务场景下
「记不住任务、无法有效监督任务完成」的问题。

- **任务登记册（schemaVersion 2）**：Task 记录含验收判据（逐项 state）、证据、owner、依赖、
  写作用域、next_action、history；七态状态机、有界裁剪、JSON-lossless 视图。
- **监督器**：12 条确定性规则（task-stale / task-claimed-idle / task-ready-unverified /
  task-done-without-evidence / task-drift / task-dep-blocked / waiting-person-digest /
  idle-open-work / goal-progress-stalled / goal-completable / orphan-attention / evidence-suspect），
  带去重键、冷却与每轮预算；legacy 任务不自动唤醒。
- **续跑与恢复**：NextActionBrief（空闲有活时续跑一次）、Resume Brief（启动/恢复/fork/压缩后注入）。
- **完成门禁**：`done` 需验收全 pass + 至少一条可回查证据 + 子树无 running + 依赖已完成。
- **自动迁移**：启动时检测 schemaVersion 1 → 备份 `.bak-<时间戳>` → 迁移 → 原子写 → 回读校验；
  失败绝不改原文件并进入写保护。旧任务保留状态并标 legacy（不自动推进），迁移过的会话注入一次提示。
- **迁移 CLI**：`bin/commander-migrate.mjs`（默认 dry-run；`--apply`；`--out`；`--file`；`--json`）。
- **配置**：新增 `supervisor`（enabled / intervalMs / taskStaleMs / requireEvidence / resumeBrief /
  todoProjection / attentionDigestMs）、`autoMigrate`、`maxTasks`；废弃
  `syncGuard` / `stallWatchdog` / `ticketStallMs` / `maxTickets`（仍被 schema 接受，只 warning）。
- **工具契约**：`commander_ticket_create` 的 `acceptance` 与 `scope` 改为必填；
  `commander_ticket_update` 支持 `evidence` / `next_action` / `acceptance_results` /
  `confirmed_by_user`；`commander_tickets` 返回登记册视图。
- **删除**：同步看板与 13 类看板告警、计划镜像、停滞看门狗（`lib/stall-watchdog.js`）、
  `lib/sync-store.js` 及其测试。

### 升级步骤

1. （可选）先看迁移报告：`node bin/commander-migrate.mjs`；
2. `node bin/commander-migrate.mjs --apply`（应用会先备份；也可以交给启动时自动迁移）；
3. 重启 DSH 桌面版（Host 半改动）；
4. 迁移失败时插件以写保护运行（不落盘）并在上下文提示手动修复，不会覆盖原账本。

### 验证

- `node --test "test/**/*.test.mjs"` → 904 tests / 904 pass / 0 fail / 0 skipped；
- 真实 Loader（web 沙箱）装入本版本 + 拷入真实 v1 账本副本：启动时自动迁移为 schema 2
  （100 张工单 + 45 项计划 → 145 个任务，17 个会话），备份保留原 v1；损坏账本原样保留为
  `.corrupt-<时间戳>` 且不覆盖；
- 真实账本副本 `commander-migrate` dry-run / apply / 二次幂等通过，原文件未被修改。

## 1.29.0 — 2026-11-30

### 共享文件并发写与 git 写操作协作：文件级唯一写者 + git 写操作唯一窗口 + 外部并发写者（协议 / 纪律 / 确定性预警三层）

多个小组长 / 子智能体共享同一工作目录与同一个 `.git` 时，只按目录划分写作用域、只规定「提交串行」
都不够：同一文件会被并发写；`git add` 也会并发写 `.git/index`（`index.lock` 冲突 + 暂存区互相污染）；
仓库里还可能有本 agent 树之外的写者（其他会话 / 进程 / 用户手动改动）。本版把处置固化成三层：

- `lib/protocol.js`：新增 `SHARED_WRITE_GIT_RULES`（文件级唯一写者 / 共享文件三级处置 / 切不开就真串行 /
  git 写操作唯一窗口 / 提交边界自检 / 锁冲突与失败阶梯 / 外部并发写者）；`renderCommanderSection()`
  新增「共享文件与 git 协作（多小组长 / 多子智能体）」一节（规则 + 派单五步 + 两条自检）；
  `COMMANDER_PROTOCOL` 长文同步补规则、流程与事故证据（含 `index.lock` 原文与 seq）；
- `lib/discipline.js`：第 4 节「工作区带 git」扩写（git 写操作唯一窗口与提交窗口、逐路径 add、
  提交前核对暂存集、混入只 `git restore --staged` 自己的路径、不 reset/checkout 别人文件、不删锁、
  连续两次提交失败改派只做提交的专员、共享文件唯一 owner、外部并发写者），`WORK_DISCIPLINE_BRIEF`
  增补一条动作级 bullet；
- `lib/ticket-tools.js`：`commander_ticket_create` / `commander_ticket_update` 返回追加**同文件冲突预警**
  （`scope_conflicts: [{ ticket, paths, in_flight }]` + `scope_conflict_warning`）；无重叠或冲突对象
  已结束时不输出；读账本失败静默降级，不影响建单 / 更新；
- `lib/sync.js`：看板 `scope-conflict` 告警文案改为可执行处置（唯一 owner / 文件名前缀切分 / 真串行 +
  git 提交窗口），并去重——同一冲突对只报一次（首次），冲突对消失后重置；`renderSyncBoard` 与
  `buildSyncNudge` 两处一致；`lib/sync-store.js` 持久化去重状态（重启后不重复轰炸）。

**验证**：`node --test "test/**/*.test.mjs"` **866/866** 全绿（本单新增 19 例：规则形状与位置、
section / 长文关键短语与事故证据、外部并发写者断言、纪律第 4 节与紧凑版、create/update 同文件预警
与静默降级、看板去重与重置、快照往返）；`devkit_sandbox_create`（web）→ `install` → `compose`
确认真实 Loader 合成出 `commander-mode` / `preset-commander` / `preset-commander-cc` 三行；
本机 desktop profile 的 `dependencies` 为 `link:E:/dsh-plugins/dsh-commander-mode`、
`dsh.profile.bundles` 含本包。

## 1.28.0 — 2026-11-30

### 停滞看门狗在「谷峰高峰暂停」期间不再触发

用户读会话 `session-3dd733a2` 发现：谷峰暂停期间指挥官被停滞看门狗**连续唤醒 8 次**
（空闲 136/157/177/198/218/239/259/280 分钟，每次间隔约 20 分钟），每次都无用——因为它是
**故意**被谷峰 hold 住的，唤醒只会被再次 cancel。

- `lib/offpeak-paused.js` 新增 `isPausedNow(events)`：最后一个 `turn/end` 是
  `aborted + hook + offpeak-pause` **且其后没有新的 `turn/start`** 才算"仍暂停中"
  （有新一轮就说明已恢复，不能误跳过）；
- 新增 `isOffpeakPausedSession({ sessionId, readSession, cache, ttlMs })`：按会话读日志判断，
  结果缓存 60 秒；读不到 `sessionQuery`/日志时**按"不是暂停"处理**（宁可按原逻辑走，
  也不要因为一次读失败就永远不唤醒指挥官）；
- `runStallWatchdog()` 在 `shouldWakeStall()` 之前先查这个状态：暂停中则**跳过本次唤醒**，
  并把 `lastActiveAt` 刷新到现在（谷峰恢复后重新给完整宽限，不会一恢复就被判停滞）。

**验证**：

- 指挥官测试 **847/847**（新增 3 例：暂停中判定、已恢复不算暂停、读失败降级、缓存命中/过期）；
- **真实日志验证**：对 `session-3dd733a2` 的 3540 条事件切片——3 次暂停发生时
  `isPausedNow=true`（看门狗会跳过），恢复后为 `false`；`session-2798f18e` 同样正确；
- `node --check`、locale / 工具名门禁 ✓。

## 1.27.0 — 2026-11-27

### 谷峰暂停后续做：被「高峰暂停」打断的下级别当失败重派

用户要求参照 `lib/reboot-resume.js`（7.28.0）的做法，对「谷峰暂停」这种中断同样在运行时上下文里
给出协议提示。

- 新增 `lib/offpeak-paused.js`：`isOffpeakPause()`（认 `aborted + hook + offpeak-pause`）、
  `lastTurnEndReason()`、`collectOffpeakPaused()`（从 `listDescendants()` 挑出「不在跑 + 最后一个
  `turn/end` 是 offpeak-pause」的直接下级，按会话缓存 60 秒，读失败按"不是暂停"处理，绝不误报）、
  `renderOffpeakPausedNotice()`（列出下级 + 三条处置口径）；
- `refreshTeamMembers()` 顺带算这组名单（与离线/在线快照同一次 `listDescendants()`），
  运行时上下文在重启提示之后渲染：「**不要重新派一批替代**、**不要当失败追责/报错**、
  需要立刻推进才 `session_resume_subagents`，否则等它们自己恢复」；没有这类下级时不输出；
- 没有 `session_resume_subagents` 时提示改为「等它们自动恢复（或让用户先关掉谷峰）」，
  不点名不存在的工具。

**验证**：指挥官测试 **844/844**（新增 9 例：判定、最后 turn/end 提取、渲染三条口径、
空名单不输出、无 resume 工具时改写、>8 个截断、`collectOffpeakPaused` 的过滤/缓存/失败降级）；
session-enhance 侧同批改动 **333/333**；真实沙箱（commander 1.26.5 + session-enhance 6.8.2）
验证了「关闭谷峰后指挥官会话收到写明『高峰暂停』的续跑消息」；本提示块由单测覆盖
（`systemPrompt.context` 不落盘，未做端到端抓取，如实说明）。

## 1.26.5 — 2026-11-27

### 插件卡片描述改为只描述当前能力
- `locale/zh.json` / `locale/en.json` 的 `meta.description`（插件卡片实际显示的文案）改为只描述
  当前能力并收敛长度：zh 402 → 147 字符，en 1017 → 276 字符；`meta.title` 与设置页文案未动。

## 1.26.4 — 2026-11-27

### 清单描述去版本史
- `package.json` 的 `description` / `meta.description` 改为只描述当前能力（原文带 `1.5.0 起…`、
  `Worker Session 实现 1.5.1 已删除`、`1.3.5 起…`、`1.18.0 起…` 这类版本史），两处保持同义。
- 新增本文件；README 在「仓库 / 许可」处增加「变更历史」指针；`package.json` 的 `files`
  收录 `CHANGELOG.md`。

## 1.26.3 — 2026-11-26

### 修正 README 加载方式标记行
- 标记行里的「5 个工具」是陈旧计数，改为按名字列：3 个工单工具
  （`commander_ticket_create` / `commander_ticket_update` / `commander_tickets`）+ 每位专家一个
  `subagent_<id>`（出厂名册 6 位）。
- 同一行里「3 个提示词 section」与实际不符（源码是 2 个 `systemPrompt.section` +
  1 个 `systemPrompt.context`），改为按名字列 `commander:mode` / `commander:specialist` /
  `commander:sync-board`，不再写数量。
- 正文里「返工 / 复现」这类过程叙述措辞改为现状陈述（工单多次派发的说法、`tester` 定位、
  工作流手册的「失败后的补救规则」）。

## 1.26.2 — 2026-11-26

### README 只描述当前版本
- README 从 3971 行 / 359 KB 整理为只描述当前版本（886 行 / 63 KB）：删掉版本标注、逐版本
  changelog 式叙述、各版本实测与验证记录、迁移指南与「用户要做什么」、经验教训小节。
- 补齐旧 README 漏写的当前能力：13 类看板告警、默认拦截的 55 项 `blockedTools`（旧文档写 48）、
  3 个工单工具、2 个 preset（`commander` / `commander-cc`）、`stallWatchdog` 与
  `degenerationGuard` 两个配置键、重启后续做、通知补投与冷唤醒、任务板投影细节。
- 该次提交同时把版本升到 1.26.2；`package.json` 的 `repository` / `homepage` / `bugs` 当时已正确
  指向本仓库，未改动。首次建立 `v1.26.2` 发版 tag。
- 该次提交同时把版本升到 1.26.2；`package.json` 的 `repository` / `homepage` / `bugs` 当时已正确
  指向本仓库，未改动。首次建立 `v1.26.2` 发版 tag。
