# Changelog

本插件的改动记在这里；版本号遵循 `.` 分段语义（大版本 = 结构性/破坏性，中版本 = 新能力，
小版本 = 修复与文档）。本文件自 1.26.2 起建立，更早的版本记录见 `git log`（各版本有 tag）。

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
