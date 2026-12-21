# 5.6.0 复盘：空闲指挥官根为什么没有在重启后自动恢复

## 现象

2026-12-21 09:09 宿主重启后，指挥官根会话 `session-63e55a6e-22ee-4f1a-b007-eba15cceba5a`
没有自动继续，直到 09:10 用户手动发「dsh重启，继续任务」才进入回合 172。用户连续几天
多次重启 DSH，每个仍待办的指挥官根会话几乎都要靠手动消息「点火」，因此判断自动恢复
「还是没有生效」。

## 取证

- 通过最近几天指挥官根日志和 `restart-recovery-roots.json` 对照：
  - 12-19 16:00 → 12-21 04:43 共观察到 21 条「（宿主重启后自动恢复）」下级消息，但每条都发生在
    根会话进入回合之后（官方 `session-auto-resume` 或用户手动消息）；启动扫描没有先唤醒空闲根。
  - 目标准备重启时（12-21 09:09）根会话最近回合 171 已于 12-20 23:44:27 `completed`；7 个直属
    下级全部 `completed`/离线；团队任务板只有 `task-12`、`task-22` 两个 `pending` 且均无 owner。
  - 官方 `session-auto-resume` 只看根回合是否被打断，因此跳过；插件启动扫描只恢复「被打断」
    或「仍持有未完成任务 owner」的离线直属下级，没有命中对象就结束，根本没有唤醒根自身。
- 另外发现两个独立缺口：
  1. `processRootInner` 在根离线时先用 `collectInterruptedChildIds` 探测；为空就直接 `settled`，
     还没读任务板 owner。仅有「日志已完成但仍持有未完成任务」下级时也会被跳过。
  2. 宿主在 12-19 之后多次重启伴随 JS heap out of memory 崩溃（`crash-*.log`），
     `restart-recovery-shutdown.json` 仍是 12-19 15:59 的旧标记，优雅关停快照没有执行；根索引
     仍然靠每次根回合 `turn/start` 维护。

## 根因

1. 启动恢复的候选集缺少「没有可恢复下级、但根会话自身仍有未完成任务」这一类：根回合正常
   `completed` 后，任务板 pending/in_progress 任务（包括无 owner 的任务）不会触发任何自动动作。
2. 启动扫描的离线根早退路径只按「被打断下级」判断是否值得解析根，漏掉仅 owner 候选。
3. 以前的文档/注释把「已 `completed` 的根回合」等同于无需恢复，忽略了指挥官模式经常在
   等用户操作或等外部条件，而团队任务板仍有未完成任务。

## 修复

- `lib/startup-recovery.js`：
  - `readDirectChildProjection` 一次 `observeSession` 读取 `subagentCatalog` 与 `agentTeam`
    投影；
  - `filterOpenBoardTasks` / `readOpenBoardTasks` / `openOwnerIdsOf` 统一未完成任务口径；
  - 仅 owner 候选时仍解析根并通过 `subagents.sendMessage` 冷唤醒 owner 下级；
  - 对没有可唤醒下级、根回合 `completed`、任务板仍有未完成任务的离线根，调用
    `wakeIdleRootAgent` → `rootAgent.followup()` 注入自动恢复提示（最多列出 5 项任务，
    区分 owner / 无 owner，并写明「只剩用户操作就说明后等待」）；
  - 若候选下级虽然存在但投递失败（例如会话日志已不可找回），同样退回到唤醒根，
    不让根停在无人处理的空档；若只是等待并发名额（无失败）则不提前叫醒根；
  - `rootWoken` 进程级去重；根 `running`、回合开放/被打断、`aborted`、无法判断边界均不注入；
  - `autoResumeOnRestart=false` 继续完全关闭主动恢复。
- `lib/restart-recovery.js`：共享状态补 `rootWoken`。
- `lib/config.js`、`README.md`：更新当前恢复语义、配置说明与根索引边界（崩溃/强杀不执行
  优雅关停快照）。
- `test/startup-recovery.test.mjs`：新增投影、任务板、文本、回合边界、`wakeIdleRootAgent`、
  仅 owner 恢复、空闲根 followup、根被打断不注入、无任务不冷启动根等用例。

## 反例

- 只看「有没有被打断的下级」来判断根要不要恢复——根回合 `completed` 且仍有 pending 任务时，
  没有任何下级会被唤醒；
- 在 `processRootInner` 里探测不到被打断下级就提前 `settled`，漏掉只持有未完成任务的 owner；
- 无条件对任何空闲根发消息：根回合仍开放/`aborted` 或下级已经在跑时会重复点火；
- 把「用户手动发消息后模型继续」当成启动恢复生效；启动扫描必须能在没有根回合时先动作。

## 边界与后续

- 本版只在根最近回合 `completed` 时自动唤醒；根回合被打断时仍交给官方 `session-auto-resume`，
  不重复注入；`aborted` 原因不猜。
- 重启产生的根会话如果已归档则跳过；未完成任务的读取来自根会话 `agentTeam` 投影，缺投影时
  在解析根后退回 `agentTeams.listTasks`。
- 宿主 OOM 崩溃问题独立于本插件恢复逻辑，仍应单独排查内存占用；本修复只保证崩溃后根索引
  仍由 `turn/start` 保留，且启动扫描不依赖优雅关停快照。

## 验收

- `node --test "test/**/*.test.mjs"`：696 项通过 / 0 失败；lint / locale / tool-names /
  client-bundle 通过。
- 真实 Loader web 沙箱（`dsh-commander-mode@5.6.0`，真实根日志 + 根索引）：
  - 空闲根：启动约 6 秒后，在没有任何根回合触发的情况下，根日志出现
    `user/message {source:{kind:'dsh-commander-mode',form:'notice',summary:'宿主重启后自动恢复'}}`，
    列出 task-12 / task-22 并进入 turn 189；随后因沙箱缺少 `sub2api` provider 适配器以
    `NO_ADAPTER` 结束（部署缺口）。
  - 仅 owner：把真实离线下级日志放进沙箱后，owner 下级收到 `senderSessionId=根` 的
    `agent-message` 自动恢复正文并进入 turn 24；根收到 `subagent-settled` 通知进入 turn 190；
    同样止于沙箱 `NO_ADAPTER`，验证了 owner-only 路径与后续根回合链。
