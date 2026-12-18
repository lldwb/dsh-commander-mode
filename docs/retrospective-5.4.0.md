# 5.4.0 复盘：重启恢复的边界、验收与门禁

对应发布：`dsh-commander-mode` 5.4.0（2026-12-18），提交 `090f727`，tag `v5.4.0`；
后续文档补丁 5.4.1（本复盘 + README 根索引登记时点说明）。
配套约定：`dsh-plugin-devkit/conventions.md` §9「2026-12-18：重启恢复 5.4.0 复盘…」，
施工参考：`dsh-plugin-devkit/skills/dsh-plugin-development/references/lifecycle-gates-and-cleanup.md`
新增的「重启恢复与跨进程启动钩子验收」小节。

## 1. 现象（用户报告）

> DSH 重启后会自动唤醒之前在跑的会话，但只对「主会话自己在跑」生效；指挥官模式不生效。

现场证据（2026-12-18，约 11:35:50 退出 → 11:47:42 重启，Host 约 11:48:04 起恢复）：

- 官方 `@deepseek-ai/dsh-session-auto-resume` 的 `running` 表里只认「普通根会话自己的回合」：
  `session.header.origin === 'subagent'` 直接跳过，不写标记、不恢复。官方设计是「subagent 由
  父 agent 决定是否重新委派」。
- `session-ab96e429`（已选 `commander`）的主回合 126 从 10:58 起一直 `open`（等用户回答），
  持久化过标记 → 11:48:10 收到官方 `session-auto-resume` 继续消息。**官方续跑并不排斥
  commander preset，只认根会话自己有没有回合。**
- `session-3d5d5fac`（已选 `commander`，E:\顺灵 Boardmate）的最近真实回合 443 于 11:10:04
  `completed`；11:35:50.409 因 `rules-lead` 在关停时被 dispose 产生的 `subagent-settled`
  失败通知，根会话才临时起了回合 444，11:35:50.726 进程就断了（只活了 0.3 秒）。启动时它
  没有进入官方恢复队列：没有 `session-auto-resume` 消息，`session/end-seed` 直到 11:48:40
  （打开会话时）才出现；日志里的 `turn/end {kind:'interrupted'}` 是冷恢复时合成的，时间等于
  最后事件时间，**不能当作「曾被标记」的证据**。
- 真正在跑的是 `origin: subagent` 的下级（`rules-lead` 等）：日志停在 `interrupted`/`open`，
  按官方设计永不标记。指挥官把活派给下级后，根会话通常 `completed` 在等通知——所以重启
  没有任何可恢复标记。
- 指挥官插件自己的 `autoResumeOnRestart` 只在根会话**首回合 `turn/start`** 触发；没人起首回合
  就永远不会执行。即使首回合来了（`ab96e429` 被官方续跑带起，或用户手动发消息），首回合的
  `readDirectChildrenCatalog` / `childSnapshot` 在冷启动时为空，旧实现先 `sessions.add(sessionId)`
  占掉「每会话每进程一次」名额再 `return`，后续回合不再尝试，一个下级都没唤醒。4.0 的目标过滤
  又只看团队任务板 `pending/in_progress` 的 owner，纯 Timeline 计划的下级会被整批滤掉。

## 2. 根因（三条独立叠加）

1. **机制边界**：官方续跑只标记「非 subagent 根会话自己的回合」。指挥官模式的根会话在派活后
   是空闲等通知的；实际在跑的是下级（永不被标记）。所以「只在主会话自己跑的时候生效」不是
   偶发，而是官方设计的直接结果。
2. **启动时序**：唯一在跑的根回合如果是关停瞬间被 `subagent-settled` 通知临时拉起的短命回合，
   要么 `session-auto-resume` 服务已停止（`write()` 直接跳过），要么来不及 durable 落盘；启动
   扫描看不到它。冷读补出的 `interrupted` 只是合成收口。
3. **插件兜底被首回合空读吞掉**：恢复入口是回合驱动的；首回合目录/快照冷启动为空即 `return`，
   且一次性名额已消耗；没有重试、没有启动扫描、没有按「被打断」而不是仅按任务板 owner 选目标。

## 3. 正确做法（最终实现）

- **启动主动恢复**（`lib/startup-recovery.js` + `index.js`）：启动约 6 秒后读
  `<stateDir>/restart-recovery-roots.json`（指挥者根会话每次 `turn/start` 登记，TTL 7 天、
  最多 16 个）；不依赖根回合或官方标记。
- **先探测、再解析**：根会话不在线时先探测离线下级是否被打断；没有被打断候选就**不冷启动
  根 Agent**（避免仅因存在已完成下级而激活整个根会话）。
- **目标口径**：
  - 只恢复 `mode: 'continuable'` 的目录行（`one-shot` / `external` / `unknown` 投递必得
    `NOT_RESUMABLE`，不能占探测与名额）；
  - 被打断 = 最近回合边界为 `turn/start`、`turn/end interrupted`、`aborted + disposed`；
  - `aborted/parent` 有歧义：既可能是宿主关停时 `finishDisposal` 取消子级，也可能是
    `interrupt_agent` 主动中断或归档时 `workspace/session-stop` 取消。只在进程优雅卸载时写
    `<stateDir>/restart-recovery-shutdown.json` 时间戳，`turn/end.time` 落在 ±5 分钟内才计；
  - 保留 4.0「离线且持有 `pending`/`in_progress` 团队任务 owner」口径；
  - 最多探测 12 个最新子会话（每个 4 秒超时，失败按未打断），容量仍按 `capacityOf()` 截断。
- **首回合空读修复**（`agent.js`）：空目录先 1.5 秒二次确认；目录/通道未就绪按 900ms 起翻倍
  退避（封顶 5 秒、最多 5 次）；只有真正读到目录并处理完（或连续两次确认空）才结束本会话尝试；
  `autoResumeOnRestart=false` 不占名额；定时器随插件卸载清理。
- **共享状态与进程级锁**：`globalThis[Symbol.for('dsh-commander-mode.restart-auto-resume.v1')]`
  共享 `sessions/pending/running/inFlight/woken/attempts/emptyChecks/reports/gracefulShutdownAt`；
  报告按根会话 id 最多留 64 条；同一状态目录同一进程只允许一个启动扫描控制器调度；归档会话跳过。
- **真实 Loader 夹具要照真实日志长**：合成的被中断子会话起初只放了 `turn/start/step/start`，
  `sendMessage` 依次报 `NOT_RESUMABLE`：缺 `subagent/descriptor`（version 3, mode continuable,
  provider spawn, label）报「no supported continuation state」；补上后再报缺完整
  `model/selection`（provider/model/reasoningEffort）。照真实日志补齐后才真正进入 turn 2 并写入
  `agent-message` 唤醒正文。沙箱 web 模板缺 sub2api provider 适配器，子会话模型调用以
  `no adapter registered for provider "sub2api"` 结束——是**部署缺口**，不是插件失败。

## 4. 独立审查抓到的问题（已全部修）

| 问题 | 风险 | 修法 |
|---|---|---|
| 目录行没按 `mode === 'continuable'` 过滤 | `one-shot`/`external`/`unknown` 被探测或投递，必得 `NOT_RESUMABLE`，产生虚假失败报告并浪费名额 | `offlineRecoveryRows` 严格过滤；fallback 快照行显式标 `continuable`；补测试与 README |
| `aborted/parent` 未纳入 | 优雅关停 dispose 子级时漏唤醒 | 关停标记 + ±5 分钟窗口；真实日志扫描确认 9 个 `aborted/parent` 子会话；窗口区分主动中断 |
| 先 `resolveAgent(root)` 再判候选 | 只要存在已完成离线下级就冷启动根 Agent | 不在线时先探测被打断候选，无候选直接 settled |
| 启动控制器无跨实例去重 | 多 apply 实例重复读日志/重复扫描 | 进程级按根索引文件路径的扫描锁；释放后可重启 |
| 解析/探测超时后观测未释放 | 投影订阅泄漏 | 超时后迟到观测在 `.then` 里 `Symbol.dispose` |
| 调试期写入的临时日志/`[debug]` warn 残留 | 每次恢复打 warn 噪音 | 清理并 `Select-String` 复核；评审必改项 |
| CHANGELOG 留「待发布前跑（完成后回填结果）」 | 发布物带占位文字 | 提交前回填；devkit 1.26.0 新增 `readme-placeholder` / `changelog-placeholder` 门禁 |

## 5. 验收证据

- 全量 `node --test "test/**/*.test.mjs"`：5.4.0 时 **685 / 685 通过**（新增 23 项：启动恢复 18 +
  接线扩展 5）；5.4.1 新增 README 防漂移 1 项 → 686。
- `check-plugin-lint` / `check-plugin-locale` / `check-tool-names` / `check-client-bundle` 全部通过；
  `check-plugin-release --remote --github` 通过；`check-profile-links` 中本包为 workspace-link
  5.4.0（唯一既有红色是未改动的 `dsh-sub2api-provider` profile-copy 例外）。
- 真实 Loader（web 沙箱，最终代码）：预置根会话（completed、无官方标记）+ 打断子会话 + 根索引；
  启动后子会话日志出现 `turn/start`（turn 2）与 `user/message`（`source.kind: 'agent-message'`，
  senderSessionId=根会话，正文为「宿主重启后自动恢复…」）；根会话随后收到 `subagent-settled`
  并响应。另用临时探针调 `sessionController.prompt` 触发根 `turn/start`，验证真实 Loader 写出根索引。
- 本机：`devkit_fast_restart` 热载 4 个 Host 模块（未中断对话）；desktop profile 登记
  `dsh-commander-mode` 5.4.0、preset_audit commander 28 行 ACTIVE / 97 工具。

## 6. 可复用清单（下次做跨进程 / 重启恢复类能力）

1. **先读运行时谁在写标记、谁被排除**：不要假设「重启会自动恢复所有在跑的东西」；先看官方
   实现的过滤条件（本次 `origin === 'subagent'` 直接跳过），再决定插件补哪一层。
2. **恢复不能只挂在「下一次事件」上**：如果触发条件是「根会话先有个回合」，那根会话空闲时
   就永远不触发。必须有宿主启动入口，并且入口是幂等、定时器可清理、进程锁去重。
3. **空读 ≠ 没有**：冷启动投影/目录/快照可能先返回空数组；一次性 guard 不能在确认前消耗。
   空结果二次确认 + 退避重试 + 最大次数；区分「合法空」（连续两次）与「读失败」（重试）。
4. **判断「被重启打断」要枚举真实结束原因**：`open` / `interrupted` / `aborted+disposed` 之外，
   优雅关停会产生 `aborted+parent`；但它同时可能是 `interrupt_agent` 或归档取消——用关停标记
   的时间窗区分，不要一刀切。
5. **目标目录行先过滤能力**：`subagentCatalog` 的 `mode` 不是展示字段；只对 `continuable` 投递。
6. **少做无谓副作用**：能先读日志确认候选，就不要先 `resolveAgent` 冷启动根；归档会话跳过。
7. **合成会话夹具照真实日志事件序列造**：`subagent/descriptor`（version 3 / mode / provider /
   label）+ `model/selection` 缺一个都会 `NOT_RESUMABLE`；夹具失败先对照真实日志补齐，而不是
   改插件。沙箱 `NO_ADAPTER` 归类为部署缺口。
8. **验收分两层**：纯函数/接线测试证明「算得对 / 调得到」；真实 Loader + 合成会话证明「真的发生」。
   本次真实 Loader 证据必须包含会话日志里的 `turn/start` 与 `user/message` 原文。
9. **调试插桩是临时脚手架**：临时文件日志/`[debug]` warn 收尾必须删并 grep 复核；正式日志
   用 `logger.info/warn/debug` 的既有语义。
10. **文档与门禁同步**：README 当前行为写全（continuable、关停标记、根索引登记时点），
    提交前不允许 CHANGELOG/README 留「待回填 / 完成后回填 / 待发布前跑」占位。

## 7. 反例

- 看到「官方 auto-resume 存在」就认为重启后所有在跑会话都会自动继续（没读它跳过 subagent）。
- 只在 `turn/start` 上做恢复，并以为官方续跑会兜底；首回合空读一次就消耗一次性名额。
- 用目录行 `sessionId`/name 直接投递，不检查 `mode`；把 `NOT_RESUMABLE` 当作子代理自身问题。
- 把 `aborted/parent` 一律当被打断（重启后会复活被 `interrupt_agent` 停掉的子级）或一律忽略
  （优雅关停的子级永远漏掉）。
- 合成日志只写最小 `turn/start`，看到 `NOT_RESUMABLE` 就去改插件/放宽断言；把沙箱 `NO_ADAPTER`
  当插件失败去改恢复逻辑。
- 调试期加了 `warn`/`appendFileSync` 后只凭「测试全绿」就提交，不 grep 残留；在 CHANGELOG 留
  「待回填」占位就提交。
- 只跑单测 + 同源 UI 就宣布完成，不验证真实 Loader 的会话日志。

## 8. 本次复盘对约定与门禁的反哺（关于本约定自身）

- 教训写进 `dsh-plugin-devkit/conventions.md` §9（四段式 + 「关于本约定自身」）；
  `skills/dsh-plugin-development/references/lifecycle-gates-and-cleanup.md` 新增第 8 节
  「重启恢复与跨进程启动钩子验收」并把原第 8 节文件索引后移为第 9 节；
  `scripts/lib/plugin-release.mjs` 新增 `readme-placeholder` / `changelog-placeholder`
  门禁（先对全工作区语料确认零误报），`scripts/README.md` 同步规则。
- 仍未自动化、只能靠评审/自查的：目标语义是否真的对应「重启打断」（时间窗、归档、主动中断的
  区分）、合成夹具事件是否与运行时同形、README 是否漏写当前行为的边界（本次 README 的根索引
  登记时点限制在 5.4.1 补上）。下次遇到同类能力，先按本文 §6 清单逐项过，再期待门禁兜底。
