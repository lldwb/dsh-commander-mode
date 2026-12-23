# 5.7.0 复盘：为什么「自己安排好的还要确认」与「任务不主动并发」

用户 2026-12-23 反馈两件事：**自己已经安排好的，还需要我确认（过于频繁）**、**任务不会主动并发**。
本次用真实指挥官会话日志取证后定位到同一套机械门禁与预算口径，并在 5.7.0 一起修掉。

## 现象与证据

### 1. 频繁确认来自「计划确认」硬门禁，不是任务本身有歧义

- `session-b0c2f3fd`：120 次 `ask_user_question` 里 **78 次**是 `commander-plan` 计划确认；
  `session-033b8a96` 11 次中 10 次；`session-3d5d5fac` 17/40；`session-63e55a6e` 17/40；
  `session-18cc82ce` 4/4。
- **字面循环**：旧门禁只用「结果文本 includes `确认，开始执行`」记录计划确认。
  `b0c2f3fd` 2026-12-18 03:05 用户自定义选择「诊断后直接把可行优化落地到LabelMe」→ subagent 被拒
  「计划尚未获得用户确认」→ 模型自述「仅为满足门禁字面要求」再问一次、换成字面选项才放行。
  `033b8a96` 2026-12-22 08:46 用户选「确认，执行 A+B」同样不被识别 → 09:17 再问一次。
- **已授权仍被拦**：`033b8a96` 2026-12-22 15:38 用户原话「你自己做一下验证，如果没问题的话，就合并。
  你自己安排，我睡觉去了。」→ 15:40 `send_message` 被「计划尚未获得用户确认」拒绝，又弹
  「确认验证并合并」。`18cc82ce`「发现问题请直接修复」「你自己可以处理啊」后仍两次被要求确认计划。
- **签名失配反复触发**：旧 `planSignatureOf` 序列化整棵时间线树（含每个任务 title/parent）。
  新增任何并行叶子、自动清理退休任务、重建树、重启后签名都变化 → 需要重确认；
  `3d5d5fac` 2026-12-19、2026-12-21 两次因「自动清理后时间线变化 / 10 张任务卡重建」被迫重新确认。
- **排查门禁误伤**：`evaluateAskAfterInvestigation` 要求本回合 ≥2 次工具结果，拒绝了 10 次计划确认调用
  （连「先排查再问」也被挡），把一次确认拖成多轮。

### 2. 不主动并发：用户不催就不拆线，拆线又被确认门禁要求再确认

- `3d5d5fac` 2026-12-16 08:36 用户「可以并发干的啊」→ commander 新增 `rules-fix`、`gui-dir-fix`
  两个并行叶子（08:37），随即自述「新增 task 后 spawn 会被计划门禁拦下需你确认」，08:37:25
  又发 `ask_user_question`「确认并行计划」，确认后才在 08:38:39 同时 `subagent` 两位小组长。
  09:17 用户又说「并发任务啊」。
- `b0c2f3fd` 2026-12-23 00:45 已建 `shank-ann-sop-v1/workpack/qa` 三叶，但 01:10 只派了 SOP 与工作包，
  独立 QA 叶 `task-176` 建而未派；01:55 用户「多开小组长啊」后才补 `tooth-s1-resultset-data` 与
  `task-178`，又弹「多开小组长：并行派发」确认，01:56 确认后 01:56:57–01:57:01 才真的并行派出。
- **活跃预算口径错误**：`collectActiveLeadIds` 把 `agents.list()` 里所有直属下级（含已 idle/已退出）
  都算「活跃」。`b0c2f3fd` 2026-12-18 03:05 新线 `sam3-perf` 被拒「当前活跃 4 位，上限 4」，
  名单里的 `doc-publisher` 早已退出——长会话建到 4 位后**永久不能新建小组长**，只能把新独立线
  塞给现有小组长串行做。同会话另有 `team_task_create` 被「活跃任务预算已满：当前 20，上限 20」拒绝。
- **派发消息预算偏小**：`MAX_DISPATCH_MESSAGES_PER_TURN = 12`，`63e55a6e` 2026-12-19 06:17–06:26
  为 4 条并行线派活/补充约束时连续 5 次被拒，模型甚至误以为新回合会重置。

## 根因

1. **把「计划确认」当成派发硬门禁**（`config.confirmPlan` 默认 true + 包内 patch + desktop profile
   都写着 true），而 3.0.0 的设计注释早已写明「计划确认本身不再是派发门禁」——4.0.0 简化协议时
   又把门禁与「先确认再派」文案加回来了。
2. **确认记录机制只认字面选项**，且签名绑定全树结构；任何计划维护动作（加任务/清理/重建/重启）
   都让用户重确认，与「持续接单/主动并行」直接冲突。
3. **协议文本三处冲突**：常驻 section 有「并行拆线 / 一次确认」，开场却是「用 ask_user_question
   让用户确认计划」「用户确认前不要 spawn/建板/派活」，手册又写「确认前派发会被拒绝」并绑定签名。
4. **并发预算按历史直属下级计数**而非正在运行；任务板/消息预算默认值比协议写的更小。

## 正确做法（5.7.0 落地）

- **取消计划确认门禁与签名**：`evaluatePlanConfirmGate` / `planSignatureOf` / 确认记录全部删除，
  改为 `evaluatePlanTreeGate`——只要求「派发前已有计划树」，计划写清后**直接派发**；
  新增并行任务、清理、重建、重启都不再要求重新确认。
- **旧习惯兜底**：`evaluatePlanConfirmationAsk` 拒绝 `commander-plan` 或旧字面选项
  （「确认，开始执行 / 确认，按计划执行」）的计划确认请求，并直接指引「建齐任务 → 直接派发」；
  在「先排查再问」门禁之前执行。
- **`confirmPlan` 废弃**：移入 `DEPRECATED_CONFIG_KEYS`，旧 profile 保留它只被忽略（resolveConfig
  返回废弃告警），不报错、不阻塞；包内 patch 删掉该键。安全边界（allow-list、独立 verifier、
  高风险/歧义才问用户）一律不动。
- **协议统一为「自己安排好的直接派发」**：
  - 常驻 section：「**直接派发（不要请用户确认计划）**」；用户说清要做的事或说「你自己安排/
    你决定/继续」即视为已授权；只有真正的需求歧义、方案取舍、高风险授权或 BLOCKER 才问用户。
  - 并行：「**并行拆线**」——收到新问题/新需求或侦察结果后，只要有 ≥2 条互不依赖的独立工作流，
    立刻每条线单独建任务并派一位小组长并行（活跃上限内）；独立 QA 可提前启动；不要等用户说
    「可以并发/多开小组长」才拆。
  - 开场/手册：删除确认阶段与签名口径，改成「建树 → 直接派发」「一次建齐、立即派发」。
  - 拒因与 L1 角色默认 persona 同步为「计划写清后直接派发」「计划/范围变化先报告指挥官」。
- **活跃预算只统计正在运行的小组长**：`collectActiveLeadIds` 只看 `status === 'running'`
  （或 `activity === 'running'`）的直属下级；idle/退出的组长不占名额、仍可 `send_message` 复用。
  `maxActiveLeads` 默认 4→6；`maxOpenBoardTasks` 20→30 并对齐协议显示的数值；
  `MAX_DISPATCH_MESSAGES_PER_TURN` 12→24。
- **测试固化**：新增/更新纯函数与真实 `apply()` + `tools/pre-execute` 接线用例，覆盖
  「无树拒 / 有树直接放行 / 新增叶子与重启不重确认 / 旧 commander-plan 与旧字面选项被拒 /
  running 计数与 idle 不计 / send_message 复用不受活跃预算限制 / 旧 confirmPlan 只告警忽略」。

## 验收

- 全量 `node --test "test/**/*.test.mjs"`：701 通过 / 0 失败。
- 静态门禁：locale / tool-names / client-bundle / plugin-lint 通过；release 门禁在 tag 后通过。
- 真实 Loader（devkit web 沙箱 `commander-regress`，安装 5.7.0）：`e2e-preset-ui.mjs` 切「指挥者模式」
  发提示词收到模型回复（ok true，failures []）；系统提示包含「直接派发（不要请用户确认计划）」
  「只要有 ≥2 条就立刻每条线单独建任务并派一位小组长并行推进」「计划确认不再作为门禁」，
  不含「一次确认」「用户确认前不要」「尚未获得用户确认」；工具表 12 个符合 allow-list。
  部署缺口：web 沙箱模板无时间线 bundle，故沙箱工具表无 `timeline_*`（真实 desktop profile 有）。
- 旧配置兼容（devkit headless 沙箱 `commander-compat`，patch 写入 `confirmPlan: true`）：
  正常加载并完成「只回复 COMPAT_OK」（stdout `COMPAT_OK`）。

## 反例

- ❌ 把确认做成字面选项匹配（「确认，开始执行」才算），用户选任何合理同义选项都被拒、被迫再问一遍。
- ❌ 让计划签名绑定整棵树，加一个并行叶子就要求用户重新确认——等于把「主动并发」锁死在用户催办上。
- ❌ 把空闲/已退出的历史小组长算作活跃，长会话建满 4 位后永远无法开新线。
- ❌ 只在提示词写「直接派发」却保留确定性确认门禁——模型会先试探派发、被拒后再回到确认循环。
- ❌ 声称「已修好」只给单测：真实 Loader 里预设子行是否加载、prompt 是否真的变了，必须读回会话日志验证。

## 5.7.1 补记：清理旧协议残留并把教训固化到后续插件开发

5.7.0 之后回看源码，`lib/protocol.js` 仍留着 4.0 之前的三套旧渲染器 / 旧长文 / 仅 legacy 使用的
常量约 800 行，里面写着「停下来让用户确认计划」「用户确认之前不派活」「确认，开始执行」；
模块头注释仍写「规划/拆分完成后必须停下来问用户」——与 5.7.0 的行为相反，而 4.0.0 的回归
本来就是把旧协议里的「先确认再派」抄回精简协议造成的。5.7.1（补丁档）做了两件事：

- **删除旧协议与旧导出**：删 `renderCommanderSectionLegacy` / `LEGACY_COMMANDER_PROTOCOL` /
  `renderModeOpeningLegacy` 及其专用常量、`PLAN_QUESTION_ID` / `PLAN_CONFIRM_LABEL` 导出；
  `protocol.js` 只保留当前 section / 开场 / 手册与仍被使用的规则常量；同步修正模块头、
  `timeline-source.js` 的已删工具名注释、`agent.js` 的「计划确认签名」注释。
- **加防回退测试**：`test/protocol.test.mjs` 断言全部导出的可调用渲染器都不含旧确认短语，
  源码里不再出现旧渲染器标识、旧导出与「确认，开始执行 / 确认，按计划执行 / 停下来让用户确认」；
  另锁默认预算值（累计 16 / 活跃小组长 6 / 时间线 30 / 任务板 30）与 `send_message` 单回合上限
  24 及新回合重置（接线级）。复盘清单见 [`lessons-learned.md`](./lessons-learned.md)。

## 对约定与门禁的反哺（关于本约定自身）

- `dsh-plugin-devkit/conventions.md`：新增 **§19 交互门禁、确认疲劳与并发预算口径**（人类确认禁止
  字面匹配/禁绑可变结构/无歧义不请确认；活跃=running；取消门禁同批清死代码/旧导出/旧测试与
  banned-phrase 扫描；真实会话取证法）；§9 增「教训 10」；§17.2 补「活跃（running）」口径；
  §18.1/§18.2/§18.7 去掉 `planApproval` 与「一次确认」旧口径（`gate-state` 只持久化验收报告）。
- `skills/dsh-plugin-development/references/`：新增 `gates-and-parallelism.md`（确认门禁/模型
  可见文本/活跃预算清单与反例）；更新 `lifecycle-gates-and-cleanup.md` 与
  `agent-facing-texts-and-wiring.md` 的旧确认门禁段落；`SKILL.md` 索引补新参考（保持 <8192 码点）。
- `scripts/session-gate-audit.mjs`（+ `scripts/lib/session-gate-audit.mjs`、`test/43`）：把本轮
  临时手写的「会话日志里数 ask_user_question 的问题 id / 选项 / 自定义回答 / 工具拒绝原文聚类」
  固化成随包审计脚本（只输出计数、seq 与短语，不打印问答正文），供后续凭真实会话优化交互门禁。
- `scripts/lib/plugin-release.mjs`：Git 子进程前清理继承的畸形 `GIT_CONFIG_*` 环境（现场
  `GIT_CONFIG_COUNT=10` 缺 `GIT_CONFIG_KEY_*` 让 `check-plugin-release` 误报
  `release-tag-unreadable`）；`test/20` 加对应回归。
- 仍未机械化、只能评审：确认请求是否真的是「用户决策 vs 机器不变量」、同义授权是否误伤、
  删旧后语义是否自洽、README/复盘是否漏写未验证边界——用「撤掉修复哪条验证会变红」与
  改前/改后的真实会话确认频次/拒绝样本人工判，不能拿门禁全绿代替。
