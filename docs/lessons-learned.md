# 指挥官模式（`dsh-commander-mode`）开发经验与教训总览

本文件汇总 4.0 → 5.7.x 的复盘与 `lessons-*.md`，按「现象 → 根因 → 正确做法 → 反例」提炼对**后续插件开发**仍然成立的可迁移教训，并标明已固化到 `dsh-plugin-devkit` 的哪里。更细的时间线见各 `retrospective-*.md` 与 `lessons-*.md`。

## 1. 门禁只守机器不变量，不守「人类必须点某个选项」

- **现象**：`session-b0c2f3fd` 120 次 `ask_user_question` 中 78 次是 `commander-plan` 计划确认；旧实现只把结果文本包含字面「确认，开始执行」记作批准，用户选「确认，执行 A+B」或自定义「诊断后直接落地…」都不算，模型只好说「仅为满足门禁字面要求」再问一次。`033b8a96` 用户说「你自己安排，我睡觉去了」后仍因 `send_message` 被「计划尚未获得用户确认」拒绝。5.7.0 取消了计划确认硬门禁。
- **根因**：① 把用户确认当确定性门禁，且只认字面选项；② 批准签名绑定整棵树（新增叶子、清理、重建、重启都会变），任何正常规划维护都要求重新确认；③ 常驻 section、开场、skill 手册、旧渲染器各写一套口径、互相矛盾。
- **正确做法**：门禁只守机器能判定的事实（allow-list、需有计划树、独立 verifier 的 ready+verdict、额度上限）；「是否值得做/是否高风险授权/需求歧义」交提示词规则并**只问真正需要用户决定的事**；用户已说清任务或说「你自己安排/你决定/继续」视为已授权；删除门禁时同批删协议文本、配置键、旧枚举、旧测试与旧导出，并加 banned-phrase 防回退测试；旧请求用确定性守卫兜底（如 `evaluatePlanConfirmationAsk` 拦 `commander-plan` 与旧字面选项并直接指引派发）。
- **反例**：先写「直接派发」提示词却保留确定性确认门禁（模型会试探派发→被拒→回到确认循环）；把确认写成 `includes('确认，开始执行')`；让批准绑定会持续变化的结构。
- **固化**：`dsh-plugin-devkit/conventions.md` §19、§9 教训 10；`skills/dsh-plugin-development/references/gates-and-parallelism.md`；`scripts/session-gate-audit.mjs`。

## 2. 活跃/并发预算按「正在运行」计，默认值不能锁死长会话

- **现象**：`session-b0c2f3fd` 2026-12-18 03:05 新独立线 `sam3-perf` 被拒「活跃小组长预算已满：当前活跃 4 位，上限 4」，活跃名单里的 `doc-publisher` 早已退出；旧 `collectActiveLeadIds` 把 `agents.list()` 里所有历史直属下级（含 idle）都算活跃，长会话建到 4 位后永久不能开新小组长，只能把新线塞给现有小组长串行。`session-63e55a6e` 多线协调时连续 5 次被「单回合 12 条 `send_message`」拒绝；同时 `maxOpenBoardTasks` 默认 20 与协议正文写的 30 不一致。
- **根因**：把注册表里的历史对象当活跃；把累计额度/并发/体量三种口径混用；默认值与协议/README/设置页不同源。
- **正确做法**：**活跃 = 当前 `status === 'running'`**（或活动投影 `activity === 'running'`）；idle/退出不占活跃名额，仍可 `send_message` 复用；累计额度另算（只增不减）；默认值按长会话/多线并行设，与协议打印值同一来源并有断言；拒因写清「正在运行 N 位 / 上限 M / 空闲不占名额」和可恢复下一步。
- **反例**：把 `agents.list()` 数量、`budget/created total` 或 board owner（不区分 running）当活跃；为了让「确认/额度」省 token 把默认值压得很小；协议写 30 而代码默认 20。
- **固化**：conventions §17.2（活跃口径）、§18.4/§18.7 更新；`references/gates-and-parallelism.md`。

## 3. 验收必须能证伪，且要选对执行层

- **现象**：1132 个单测全绿却在真实会话建到 23 个小组长（scope-filtered `agent/created` 收不到子级 + fail-open 基线缓存 0）；721 项全绿却因 `recon` 与 `task-1` 两套 id 永远结不清；786 项全绿但 prompt 渲染 `catch` 返回空串，三段运行时上下文从未注入；`devkit_fast_restart` 报「热载成功」但 preset 子行动态模块 `agent.js` 根本不在重载范围。5.7.0 的真实会话取证（ask/拒绝原文聚类）才定位到确认门禁循环。
- **正确做法**：按行为选层——纯函数单测 → `apply()` + 真实 fire 事件 → 真实 Loader 沙箱（会话日志/工具表/拒绝原文）→ UI 截图 → 真实规模回放；每条「已修复」配撤掉修复会变红的反证；门禁类必须看到拒绝原文并验证拒绝后模型能走对路；预算/文本类必须读回真实运行字段/系统提示，不能只测提示词变了。原生脚本/夹具/探针也是版本契约，升级后要真跑。
- **反例**：只跑 mock 就宣布修好；只断言 prompt 文本变了就认为预算修复生效；把沙箱缺时间线/provider（部署缺口）算插件失败；「测试绿了」代替「行为变了」。
- **固化**：conventions §4、§13.4、§18.6；`references/gates-and-parallelism.md`（验收阶梯与反证）。

## 4. 模型可见文本必须单一来源，旧协议/死代码同批删

- **现象**：5.7.0 取消计划确认门禁后，`lib/protocol.js` 仍保留三套 4.0 前的 Legacy 渲染器/常量约 800 行（「停下来让用户确认计划」「确认，开始执行」「确认之前不许派活」），模块头还写「规划/拆分完成后必须停下来问用户」；4.0 初期的回归正是从旧协议抄回「先确认再派」造成的。另有 `timeline-source.js` 旧注释仍写已删 `commander_workflow`，skill 参考仍写 `planApproval` / 一次确认。
- **根因**：新旧口径并存、死代码只在旧测试里被引用而保留；测试只断言常量而非实际渲染产物；同一规则复制到 section/开场/手册多处，没有 banned-phrase 扫描。
- **正确做法**：同批删除旧门禁的协议文本、旧渲染器、旧导出、旧常量、旧配置、旧测试断言；模型可见文本单一来源（每处渲染都从真实入口取），测试扫描**全部导出渲染结果**不得含旧短语；源码级断言旧渲染器/旧常量不再存在；配置键废弃走 `DEPRECATED_CONFIG_KEYS`（接受但忽略并告警），不要留第二实现；文档/注释与实现相反按缺陷处理。
- **反例**：「说明历史」留在模型可见正文里就是指令；为旧测试保留旧导出；只改 section 不改开场与手册；注释写「必须停下来问用户」而代码已取消门禁。
- **固化**：conventions §18.1、§18.8、§9 教训 10；`references/gates-and-parallelism.md`；`test/protocol.test.mjs` 的 `5.7.1` 防回退用例。

## 5. 同一事实多个副本必然漂移，变更按能力清单收口

- **现象**：`maxActiveTasks` 默认值 8 但包内 patch 写死 4；`confirmPlan` 在 schema、包内 patch、desktop profile 各写 `true`；`gate-state` 兼容旧 `planApproval` 字段；`maxOpenBoardTasks` 默认 20 而协议写 30；`client.js` 内置默认任务预设与 `lib/presets.js` 双份。
- **正确做法**：先列所有副本（schema / `resolveConfig().options` / `KNOWN_CONFIG_KEYS` / 包内 patch / profile / README / locale / client 派生物 / 测试 / CHANGELOG），只留一个事实源，其余用生成或防漂移断言；改默认值时把「用户调大/回退」路径一并设计；`DEPRECATED_CONFIG_KEYS` 负责旧配置兼容，旧 profile 不报未知键、不阻塞加载。
- **反例**：改一个上限只改代码默认值；包内 patch 写死默认值；协议文案手写数字不与 `resolveConfig` 对齐；删了 schema 字段却没给旧 profile 留兼容。
- **固化**：conventions §14.1、§17.2、§18.5；`lib/config.js` 的 `KNOWN_CONFIG_KEYS` / `DEPRECATED_CONFIG_KEYS` / `test/default-config-consistency`。

## 6. 重启恢复与生命周期钩子：不能只依赖「下一回合」

- **现象**：5.4.0 启动扫描只在「有根回合」时动作，空闲根从未被先唤醒；5.5.0 `devkit_fast_restart` 只热载顶层 `index.js`，preset 子行 `agent.js` 仍是旧代码，根索引无人写；5.6.0 根回合 `completed` 但任务板仍有 pending 任务时无人唤醒。另有宿主 OOM 崩溃导致优雅关停快照未写。
- **正确做法**：启动扫描（幂等、去重、退避、空读二次确认）做首步动作；外层 `apply`/优雅关停也做根索引兜底；恢复门禁必须验「没有任何根回合时启动扫描先动作」；部署缺口（缺 provider / preset / timeline / 附件）与插件失败分开归类；崩溃日志与 OOM 单独归因。
- **固化**：conventions §4、§9 教训 6、§13.6、§18.2/§18.3/§18.6/§18.7；`references/lifecycle-gates-and-cleanup.md`。

## 7. 拦截/门禁/回调要「能解除、能看见、能归因」

- **现象**：判定 `build-lead` 失联 23 次因只认「交票」证据（正确做法是加 `lastOwnerEventAt` 证据而不是换证据）；通知链 `followup` 排队不唤醒却无日志；waterfall pre-execute 监听器 `return undefined` 会让运行时抛 `reading 'kind'`，放行必须 `return next()`；被下游门禁拒绝的调用仍占额度/消息计数。
- **正确做法**：额度/容量判定 fail-closed（读不到拒绝并可恢复），身份/区分类才可 fail-open；拒绝原文写清「当前计数、上限、口径与下一步」；监听器放行返回 `next()`；占位/计数按「未执行即归还」的效果约束；告警必须可被行动消除并带熔断；失败路径至少留可读 warn/计数/状态位，禁止把失败吞成 `return ''` 或 `return []`。
- **固化**：conventions §13.1–§13.7、§14.3、§18.2；`dsh-plugin-devkit/lib/lint.js` 的 `prompt-render-silent-empty` / `undefined-local-call` / `proxy-identity-dedupe`。

## 8. 面向用户的交互要「少打扰、给真选择、说清后果」

- **现象**：一次抛出多个问题导致漏答；把选项写进正文让用户手打字母；`confirmPlan` 计划确认与 `ask_user_question` 前置排查门禁互相放大（0 次工具结果就被拒，又被迫再问）；长会话反复确认让用户离开。
- **正确做法**：一次只问一个真正需要用户拍板的问题（互斥、覆盖、推荐项第一）；问前先做最小排查（本回合 ≥2 次工具结果）；只有真正的偏好/取舍、授权与风险、外部事实、需求歧义或 BLOCKER 才问；用户已经安排好的事直接做并在汇报里说明，别让「确认」变成打断；拒因要给可执行出路而不是教育用户。
- **固化**：conventions §14.6、§19；`references/gates-and-parallelism.md`；`dsh-plugin-devkit/scripts/session-gate-audit.mjs`（用真实会话日志量 ask 分布与拒绝聚类）。

## 9. 自动清理与状态持久化按官方语义

- **现象**：后台清理若调用 `timeline.edit({action:'remove'})` 会发用户消息/唤醒；删除顺序错误导致归档丢证据；失联/超期任务若自动标 `done` 会伪造完成；门禁状态只在内存，Host 重启后丢失。
- **正确做法**：纯函数选目标 + 控制器只负责持久化/调用服务；清理/归档先归档并读回校验，失败 fail-closed 不删，删除走官方无唤醒语义（`plugin:timeline/remove` 等）；只 `retired/released/deleted`，绝不自动 `done`；用户 paused/待决定的任务不自动过期；状态按根会话写到 `stateDir`（tmp+rename，损坏 warn 退回偏安全状态），旧字段兼容忽略。
- **固化**：conventions §18.2/§18.3/§18.7；`references/lifecycle-gates-and-cleanup.md`；`dsh-commander-mode/docs/retrospective-4.0.md`。

## 10. 环境、发布与文字卫生

- **现象**：`GIT_CONFIG_COUNT=10` 但缺少 `GIT_CONFIG_KEY_*` 环境注入让 Git 子命令报 `missing config key GIT_CONFIG_KEY_0`，`check-plugin-release` 误报 `release-tag-unreadable`（`scripts/lib/plugin-release.mjs` 现已清理畸形 `GIT_CONFIG_*` 环境）；PowerShell 写文件带 BOM 让 locale/package.json 判不可读；README 写成版本史被门禁拦；未打 tag/未推 tag 等于没发版。
- **正确做法**：脚本调用 git 等外部命令前清洗继承的畸形环境变量；所有 JSON/YAML 写 UTF-8 无 BOM；README 只描述当前版本；改动升版本与改动同提交、打 annotated `v<version>` tag 并推送、更新 About；静态门禁（locale / tool-names / client / lint / release）与真实 Loader 回归一个不落。
- **固化**：conventions §1、§2、§7、§12、§15；`dsh-plugin-devkit/scripts/lib/plugin-release.mjs` 的 git 环境清洗与 `test/20` 回归；`check-client-bundle.mjs` BOM 门禁。

## 本轮对应的源码/文档落点

- 5.7.0 变更与取证：[`retrospective-5.7.0.md`](./retrospective-5.7.0.md)、[`CHANGELOG.md`](../CHANGELOG.md#570--2026-12-23)。
- 5.7.1 清理与校验：[`retrospective-5.7.0.md`](./retrospective-5.7.0.md)「对后续插件开发的固化」、 [`lib/protocol.js`](../lib/protocol.js)（仅保留当前协议）。
- 规范化落点：`dsh-plugin-devkit/conventions.md` §9 教训 10 / §17.2 / §18.1–§18.7 / §19；`skills/dsh-plugin-development/references/gates-and-parallelism.md` 与 `lifecycle-gates-and-cleanup.md`；`scripts/session-gate-audit.mjs`。

## 11. 调研/评估报告方法论（5.8.0）

- **来源**：`session-1177b69a-24b4-421d-8be5-40643ef0b0fc`（`wu-da-investigation` 调查报告项目）——五阶段计划树、独立审查员先建独立基线、候选冻结 SHA-256、fail→修订→复验、独立审计员审审查过程、最终交付哈希/压缩包/脱敏全量复核。完整映射见 [`research-methodology-evidence.md`](./research-methodology-evidence.md)，方法本身固化在 [`skills/investigation-report/SKILL.md`](../skills/investigation-report/SKILL.md)。
- **可迁移判据**：审查独立性要有可证伪证据（独立基线时间早于撰写方终版、独立抓取件可逐字节比对、写作用域不越界）；「已脱敏」「已验证」必须独立重算/重扫，不信自检声明；主报告 pass 不等于交付通过（附件包/zip/清单/交付说明都要复核）；证据不足必须在摘要明说，句子强度与证据等级一致；「未发现」只限检索面，访问限制随报告保留。
- **反例**：审查员先读撰写方目录再「核对」；照抄 `QA_candidate` 自检数字；只验主报告不验证据包导致未脱敏交付被最终复核打回；分线本地编号与全局 S 码撞车；把 AI 回答或匿名爆料当事实；参考体例照抄无 URL/出处待补的短板。
- **固化位置**：`skills/investigation-report/`（SKILL + 4 references）；`lib/workflow.js` skill 索引；`lib/protocol.js` 常驻 section 与手册；`lib/lead-role.js`；`lib/presets.js` 岗位 persona 与 `investigation` 团队描述；`test/investigation-report.test.mjs`。

## 12. 参照物复刻与多轮交付复验（5.8.1）

- **现象**：第二个调查报告项目（参照一份 20 页论文体报告写同风格新报告）跑出 650 分钟/38 回合/19 子代理，先在内部工作区产出参照解析（体裁/框架/版式实测、必须复刻/可适配/不要照搬）、四线并行（参照解析/内容框架/排版工具链/验收基线）、公开/内部分离、三轮复验与独立 auditor、冻结 TSV（bytes+SHA+mtime_ns）与专属交付子目录。三轮中最后一轮只为一处引文词（脱敏脚本把英文直引里的短词替换成中文）返工、重打包/重算 SHA/重冻结再复验。
- **可迁移判据**：用户说「类似某份报告」时，参照物必须先变成可量化验收基线（版式阈值 + 明文框架句式 + 不要照搬清单），且报告要说明框架是否为重建；内部工作区承载 raw/底账/验收史，公开交付只放脱敏成品与公开版说明；大型报告按主件→公开附件→最终包多轮复验，每轮 0 阻断/0 应修才能 pass；冻结 TSV 覆盖 bytes+SHA+mtime_ns，发布副本与已验收候选逐字节一致；交付根已有无关既有文件时不删改，报告放专属子目录并核对目录计数、SHA 条数、zip 条目与 README 计数。
- **反例**：把脱敏写成全局字符串替换导致英文引文/术语失真（应修级引文错误）；只把主报告送审、公开证据包/zip/README 未复核；单字修订后不重建 zip/SHA/冻结清单；参照物只照封面字体、不量版式阈值；把参照物的生成器痕迹/模板元数据/占位当必须复刻；交付根混入他人既有文件；公开版仍带内部角色名/路径/验收史。
- **固化位置**：[`skills/investigation-report/SKILL.md`](../skills/investigation-report/SKILL.md) 与四份 references（参照物解析、内部/公开分离、多轮复验、冻结 TSV/交付包校验、脱敏防误伤）；[`docs/research-methodology-evidence-2.md`](./research-methodology-evidence-2.md)；`lib/protocol.js`；`README.md`；`test/investigation-report.test.mjs`。

## 13. 本轮 5.8.0–5.8.1 开发与发版教训（5.8.2 固化）

- **「脚本注入」注释必须配真实脚本与 `--check` 门禁**：`client.js` 的默认任务预设注释一直写「脚本注入，禁止手改」，但仓库没有这个脚本；5.8.0/5.8.1 只能手工改两处，还写出过双层大括号、把 `});` 和下一行粘成一行。修复：新增 [`scripts/sync-client-presets.mjs`](../scripts/sync-client-presets.mjs)（默认写、`--check` 漂移退出 1），接入 `npm run sync:presets` / `check:presets` 与 `test/task-presets.test.mjs`；原则：注释/文档点名的生成脚本必须存在且可执行，双源只靠「测试断言相等」不够，还要有「一条命令收敛」与「一条命令检查」。
- **模板字面量里的反引号必须转义**：`COMMANDER_PROTOCOL` 是模板字符串，新增未转义的反引号让 `lib/protocol.js` 直接 `SyntaxError`，二十多个测试文件同时红。教训：改协议/模板文本后先 `node --check <文件>` 或跑对应单测，别只扫全量测试尾行；「样式/文本」改动也可能破坏模块语法。
- **有字符预算的渲染文本先量后写**：任务预设目录预算 4000 字符，扩写 `analyst`/`reviewer`/`project-lead` persona 后 `fitLines` 触发截断（「另有 N 项未列出」）；先量 `renderTaskPresetCatalog(...).length` 再精简措辞，不要上调预算迁就文案。
- **README 只写现状，避开过程词**：当前方法描述写「逐页版式实测」被 `readme-process-narrative` 警告；改用「逐页版式测量」。若需要讲经过与证据，放 CHANGELOG/git 历史。
- **提交前不得留任何待填占位**：5.8.1 的 CHANGELOG 曾写「见后文补记（执行后填实测数）」；现有 `readme-placeholder`/`changelog-placeholder` 门禁没覆盖该类措辞，需在提交前填实（并已在 devkit 门禁扩展到这类词）。
- **换行与 JSON 格式化**：PowerShell `Add-Content` 会写 CRLF、`JSON.stringify` 会重排文件；文本统一用写/编辑工具或 node 以 UTF-8 无 BOM、LF 写，提交前归一化并 `git diff --check`，JSON 重写后核对 diff 仅预期字段。
- **沙箱 UI 首屏遮罩**：`e2e-preset-ui.mjs` 点掉多次「继续」后仍可能被预览版弹窗遮挡（报 covered by `<P>`）；先 `devkit_ui_act` 执行 `dismissOverlays` 并 `waitMs` 后再跑预设 E2E，或把遮罩处理补进工具（已记入 devkit 调试参考）。
- **最终状态再验一次**：沙箱 E2E 跑完后若又改了模型可见文本/协议，提交前至少跑全量单测并确认沙箱验证覆盖的版本边界；高风险改动可再跑一次沙箱或记录「未重跑」原因。
- **固化位置**：`scripts/sync-client-presets.mjs`、`package.json` scripts/files、`test/task-presets.test.mjs`、`README.md` 的同步命令；规范侧见 `dsh-plugin-devkit/conventions.md` §9 教训 18、§14.1 与 release 占位词门禁。
