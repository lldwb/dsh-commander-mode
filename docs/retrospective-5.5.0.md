# 5.5.0 复盘：快重启只覆盖 Loader 入口可达模块——preset 子行未重载导致启动恢复漏扫

对应事故：2026-12-19 重启后 `session-63e55a6e-22ee-4f1a-b007-eba15cceba5a`（QQ 聊天记录导出与群管理工具开发）没有自动续跑，用户手动发「dsh重启，继续任务」后才恢复。
对应发布：`dsh-commander-mode` 5.5.0（apply / 优雅关停根索引快照兜底）+ `dsh-plugin-devkit` 1.28.0（`devkit_fast_restart` 可达性预检，拒绝只由 preset 子行动态加载的文件并提示完整重启）。
关联约定：`dsh-plugin-devkit/conventions.md` §9 新增「2026-12-19：快重启只覆盖 Loader 入口可达模块…」；§5.2 与技能参考同步纠正旧说法。

## 1. 现象与时间线（2026-12-19，本机时间）

- 会话 `session-63e55a6e`：实际选中的 preset 是 `commander`（会话头 `agentPreset` 仍写 `standard`，`agent-preset/selected` 才是权威值）；有 7 个直属 subagent，均 `mode: 'continuable'`。
- **15:57:19.750**：根会话 `turn/start turn=62`（由 verifier 的 agent-message 触发）。
- **15:58:20.238**：`turn/end turn=62 reason={kind:'completed'}`。根会话进入空闲等通知；这在指挥官模式下是常态。
- **15:59:03.122**：宿主优雅关停，顶层 `index.js` 清理写出 `restart-recovery-shutdown.json`（`at=1797667143122`）。同一时刻直属下级状态：
  - `27e31576`、`634276b2`、`6d40c730`：`turn/end { kind:'aborted', reason:{kind:'disposed'} }`（15:59:03.215–216）
  - `505b9e91`：`turn/end {kind:'interrupted'}`（15:59:02.840）
  - `e07147d5`：此前最后回合 `interrupted`（15:57:38）；`7031c995`、`17a9a21c` 已完成
- **15:59:49**：新宿主进程启动（当前进程）。约 6 秒后启动恢复扫描读取 `<stateDir>/restart-recovery-roots.json`。
- **16:00:07–12**：官方 `session-auto-resume` 恢复了另外三个根会话（`51141354`、`3d5d5fac`、`b0c2f3fd`），它们的新 `turn/start` 触发根索引写入（`updatedAt` 分别为 16:00:07.356 / 16:00:07.862 / 16:00:12.357）。
- **16:00:20.990**：`session-63e55a6e` 出现 `session/end-seed`（会话被打开/冷加载），但没有自动回合。
- **16:01:04**：用户发送「dsh重启，继续任务」；根会话 `turn/start turn=63` 才让当前宿主的新 `agent.js` 写出 `session-63e55a6e` 的根索引项（`updatedAt=16:01:04.692`）。
- **16:01:12–14**：插件首回合恢复唤醒 5 个被打断的直属下级；子会话日志出现 `user/message { source:{kind:'agent-message', senderSessionId:'session-63e55a6e-…'} }`，正文为「（宿主重启后自动恢复）宿主重启把你这一轮打断了，会话与上下文都已恢复。…」。

## 2. 根因（三个独立缺口叠加）

1. **官方 auto-resume 的边界**：`session_auto_resume.json` 的 `running` 表里仍列着 `session-63e55a6e`，但那是 stale marker；官方 `resume()` 会先检查 `wasInterrupted(this.turns.stateOf(session))`，最新回合是 `completed` 就返回 `finished` 并忽略标记，不发续跑消息。其他三个会话最新回合被中断才收到 `session.auto-resume` 消息（`source.kind === 'session-auto-resume'`）。根会话空闲等下级这个场景本来就只能靠指挥官插件的启动恢复。
2. **旧宿主里 `agent.js` 没有被快重启真正重载**：
   - 12-18 13:21 提交 5.4.0 后，我们在仍在运行的宿主里调用 `devkit_fast_restart { action: "apply", files: [index.js, agent.js, lib/startup-recovery.js, lib/restart-recovery.js] }`，返回「✅ 已热载 4 个模块——新代码已生效」。
   - 事故时证据表明：旧宿主里顶层 `index.js` 的新代码生效了（关停时写出了 5.4.0 才有的 `restart-recovery-shutdown.json`），但 preset 子行 `dsh-commander-mode/agent` 的 `agent.js` 仍是旧代码——`turn/start` 根本没有写根索引。
   - 直接证据：当前根索引文件（16:01:47 读取）里 4 个根项的时间全在重启之后（`51141354` 16:00:07、`3d5d5fac` 16:00:07、`b0c2f3fd` 16:00:12、`63e55a6e` 16:01:04），`63e55a6e` 不是关停前 15:57 的回合 62 时间；另一个同期活跃的指挥官根 `ab96e429` 在 15:47:21 有 `turn/start`，重启后截至 16:09 仍不在根索引里（它没有新回合）；根索引最多保留 16 个、当时只有 4 个，不存在裁剪掉的可能。
   - 根因在 `@deepseek-ai/dsh-hmr` 的 `partialReload()`：它只遍历 `this.ctx.loader.entries()`，对每个 Loader 入口解析插件入口 URL 并检查其依赖图是否命中变更文件，才重载对应插件 fiber。`dsh-commander-mode/agent` 是 `preset-commander` 动态代入 preset 的**子行**，不是 Loader 顶层条目、也没被 `preset-commander.js` 静态 import；变更文件 `agent.js` 虽在 `stashed`/`accepted` 集合里，却匹配不到任何要重建的插件。`partialReload` 不报错，`devkit_fast_restart` 也无法从返回值判断，于是双双给出「成功」。
3. **插件根索引只靠子行 `turn/start` 登记，没有顶层兜底**：旧宿主子行是旧代码，关停前没写任何根索引；新宿主 15:59:55 启动扫描读到的索引为空（或没有该会话），直接 no-op。用户手动发消息让根回合 63 产生后，新宿主的新 `agent.js` 才登记索引，`scheduleRestartAutoResume` 在首回合恢复里唤醒 5 个下级——所以现象是「得我手动发一句才继续」。

## 3. 正确做法（本次修复）

### 3.1 devkit 1.28.0：`devkit_fast_restart` 做可达性预检，拒绝动态/preset 子行模块

- `lib/fast-restart.js` 新增 `checkReloadCoverage(ctx, files)`：
  - 通过 `hmr.internal.loadCache` 把 Loader 条目的 `moduleNamespace` 映射回入口模块 URL（与 `hmr.partialReload` 的 `EntryNamespaces` 同源），再沿 `hmr.getLinked(url)` 递归收集静态可达的本地模块（跳过 `node:` 与 `/node_modules/`，与 HMR 的 `loadDependencies` 一致）。
  - 用户给的每个变更文件（realpath → file URL）必须落在某个 Loader 入口的可达图里；不在的可达性失败项（典型：`dsh-commander-mode/agent.js` 这种由 preset 子行动态加载的文件）归入 `needsRestart`，`what` 明确写「只由 preset 子行/动态加载，不属于任何 Loader 入口模块图，partialReload 不会重载，必须完整重启」。
  - `plan` 提前给出 `verdict: needs-restart` 并列出这些文件；`apply` 直接拒绝、不调用 `partialReload`（避免只热载了同批里的 `index.js` 却宣称全部成功）。`driveReload` 自身也做同样的预检，防直接调用绕过。
  - 探测不到 Loader/HMR 内部结构时（单测 fake ctx 或未来私有面变化）退回原行为，不误报；工具文案、README、技能参考同步纠偏：**不再宣称 preset 子行可被本工具热载**。
- 测试 `test/28-fast-restart.test.mjs`：覆盖「Loader 入口静态依赖可达 → reloadable」「只被动态加载/不在入口图 → needs-restart 且 apply 不调用 partialReload」「无法探测时保持兼容」；文案断言同步更新。

### 3.2 指挥官 5.5.0：根索引在 apply / 优雅关停时快照在线指挥官根

- `lib/startup-recovery.js` 新增 `snapshotLiveCommanderRoots({ getService, stateDir, logger, now })`：
  - 通过 `agents.list()` 枚举在线 agent；只保留非 `subagent`（`header.origin !== 'subagent'`）、无 `parentSession`、`delegationDepth` 非正的根会话；
  - 用 `agentPresets.presetForSession(session)` 的权威投影判断实际 preset，只有明确不是 `commander` 才跳过；服务缺失或投影抛错时保守按候选记录（宁可多扫，不漏）；
  - 对每个根调用 `recordActiveRoot` 原子写入 `<stateDir>/restart-recovery-roots.json`。
- `index.js`：
  - apply（含热载）时在 `rememberGracefulShutdown` 后调用一次快照，立即把已在线但尚未产生新回合的指挥官根纳入索引；
  - 卸载清理时先调用快照，再写 `restart-recovery-shutdown.json`。即使 preset 子行 `agent.js` 未重载，只要顶层 `index.js` 在运行，优雅关停仍能留下根索引。
  - 说明：这不能补救「旧宿主里 `agent.js` 从未更新」已经错过的历史（本次事故），但能防止同类部分部署/只热载顶层时再次漏扫；当前宿主自 15:59 完整重启后已经是新 `agent.js`，下次重启前索引已含 63e55a6e。
- 测试：`test/startup-recovery.test.mjs` 新增快照单测（preset 过滤/跳过委派/投影异常兜底/非法输入）与 index 接线「卸载前删索引 → disposer 重新快照写入」；README 防漂移断言与「登记时点限制」同步更新。

## 4. 验收与证据

- 指挥官全量 `node --test "test/**/*.test.mjs"`：**687 / 687 通过**（5.4.1 的 686 + 新快照单测 1；index 接线用例扩展断言）。
- devkit：`test/28-fast-restart.test.mjs` **25 / 25 通过**，`test/09-conventions.test.mjs` + `test/04-package-manifest.test.mjs` 一起 **59 / 59 通过**；全量测试与发布门禁结果记录在 devkit 的 `CHANGELOG.md` 1.28.0 条目。
- 复盘证据来自真实会话日志：`session-63e55a6e` 的 `turn/start`/`turn/end` 序列、`session-auto-resume` 无该会话的 `session-auto-resume` 用户消息、5 个直属下级的 `turn/end` 原因与 `16:01:12–14` 的 `agent-message` 自动恢复正文、`restart-recovery-roots.json` 的 `updatedAt` 时间与 `ab96e429` 缺项对照。

## 5. 可复用清单（部署与热重载）

1. **「后端起效」必须分层验证**：模块热载成功只证明 HMR 返回了；要在真实宿主里验证**具体新副作用**（本次是根会话 `turn/start` 后根索引新增项），或在 `devkit_fast_restart` 给出明确覆盖结果后按需完整重启。沙箱/E2E 证明的是代码正确，不是旧宿主已换新代码。
2. **preset 子行 ≠ Loader 顶层行**：`devkit_fast_restart`/`partialReload` 只重载从 Loader 入口模块图可达的模块；动态挂在 preset scope 里的子行（如 `dsh-commander-mode/agent`、preset component）不会被它覆盖。改这类模块后需要完整重启（先 `devkit_restart_check`），或等 `devkit_fast_restart` 新的预检明确拒绝后再重启。
3. **兜底状态要放在更靠外、更稳定的层**：根索引原来只靠子行 `turn/start` 写；在顶层 `index.js` 的 apply/清理里做在线快照，不依赖子行监听是否已重载。启动扫描读不到候选时要在日志/诊断可解释（空索引是 no-op，本次若早查索引就能更早定位）。
4. **stale marker 不可信**：`session_auto_resume.json` 的 `running` 表可能残留已完成回合的条目；官方 `resume()` 用 `wasInterrupted` 判。排查「为什么没自动重启」时先看会话最后 `turn/end` 与 `source.kind:'session-auto-resume'` 消息，再查插件索引。
5. **改 `devkit_fast_restart` 的文档声明必须与真实边界一致**：不要再写「preset 子行也能热载」；预检拒绝项要给出「完整重启」的替代路径，而不是只返回成功。

## 6. 反例

- 看到 `devkit_fast_restart` 返回「已热载 4 个模块」就宣布新代码已在旧宿主生效——本次它是假阳性：只重载了 `index.js`。
- 只在沙箱/单测里验证新行为，不验证旧宿主里的落盘副作用（根索引写入）。
- 崩溃/重启恢复只依赖会话 `turn/start` 写出的索引，没有在插件加载/关停的外层兜底。
- 拿 `session_auto_resume.json` 里有 id 就断言「官方应该会续跑」；忽略最新回合是 `completed`。
- 修了快重启后仍只改说明继续宣称 preset 子行可热载，或让 `apply` 对混合批次偷偷只热载一半并报成功。

## 7. 关于本约定自身

- 事故暴露了约定 §5.2 与 devkit README/skill 的**错误断言**：「`devkit_fast_restart` 覆盖 preset 子行」。实际 `dsh-hmr.partialReload` 只重建与 Loader 条目模块图匹配的插件；错误声明会让人把「返回成功」当部署证据。已更新 §5.2、§9（2026-12-19 条目）与 `skills/dsh-plugin-development/references/runtime-shims-and-profile-hotreload.md`、devkit README/工具描述，并在工具里加可达性预检与正反测试。
- 另一条流程缺口：升级/热载后的**真实宿主副作用验证**没有固定步骤。今后任何「热更新后新代码应写出/改变某个持久副作用」的改动，收尾至少给出一条 live 观察（或明确说明已完整重启）；仅凭热重启工具返回成功不算验收。
- 仍未自动化：`devkit_fast_restart` 预检无法证明共享库（既被顶层又被 preset 子行引用）在已存在 preset fiber 中也刷新；这类改动仍需完整重启或真实行为验证（工具文档与约定会写明边界）。
