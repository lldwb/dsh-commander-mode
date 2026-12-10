# 指挥官看板 + 工作流编排：设计方案（待评审，未实现）

> 状态：**方案**。本文不含实现；评审通过后按「分阶段实施」逐段落地。
> 目标版本：`1.98.0`（新增一组工具 + 新组件 = 功能改造档，见工作区约定 §2）。

## 1. 需求

1. **指挥官看板**：左侧栏一个入口，点开占中央内容列；显示「本工作区」的工作流运行状态。
2. **工作流编排组件**：任务的**拆解、串行、并行、等待**都由该组件实现，而不是靠提示词约定。
3. **工作区级而非会话级**：指挥官的效果挂在**工作区**上——关掉会话、换一个会话打开同一工作区，
   看板与进度仍在；执行单元不绑死在某个会话的 agent 树里。
4. 思路参考 `infraredsqy/dsh-superworker`：记录目录 + 单工具动词面 + 派发即开会话 + 交票据为完成判据。

## 2. 现状盘点：为什么今天做不到

| # | 现状 | 位置 | 后果 |
|---|---|---|---|
| 1 | 任务登记册落在**profile 级**文件，且**按 `sessionId` 分区**（「每个会话只看自己的任务」） | `lib/ledger-service.js` 头注释、`tasksOfSession()` | 换会话打开同一工作区 → 看板空；关会话 → 进度看不见 |
| 2 | 派发是 `subagent` / `subagent_fork`，挂在**当前会话的 agent 树** | `lib/capabilities.js` 的 `delegation` 组 | 父会话关闭/重启 → 编排链断；子会话无法独立续跑 |
| 3 | 已有 DAG 结构（`deps` + `unmetDependencies()` + 成环检测）但**只做校验，没有推进器** | `lib/task-register.js` | 依赖只被"检查"，不会被"调度" |
| 4 | `lib/workflow.js` 是**六段开发手册的 skill 正文**，不是执行器 | `workflow.js` / `lib/workflow.js` | 名字叫 workflow，能力不包含编排 |
| 5 | 客户端只有设置页卡片（`plugins.item`），没有左侧栏入口与工作区面板 | `client.js` | 没有全局看板 |
| 6 | 任务状态与"是否真的做完了"耦合在会话日志 | `lib/supervisor.js` | 会话日志分不出"交付了"还是"放弃了" |

## 3. 目标架构

### 3.1 三个新部件 + 一个复用

```
<workspace>/.commander/                 ← 工作区级唯一事实源（可提交/可 gitignore）
  run.json                              ← 当前运行：节点表 + 依赖 + 状态 + 策略 + 会话绑定
  nodes/<node-id>/
    brief.md                            ← 派发时交给执行会话的任务书（冻结）
    report.json                         ← 执行会话交回的凭据（完成判据）
  runs/<run-id>.json                    ← 历史运行归档（只读）
  run.lock                              ← 跨进程单写者锁
```

> **阶段 1 实现修正**：原计划的 `sessions.json` 已**删除**，`node.sessionId` 直接并入
> `run.json`。理由：同一事实（哪个节点跑在哪个会话）只应有一份副本——单独一个
> `sessions.json` 迟早会和 `run.json` 打架（工作区约定 §14.1）。

| 部件 | 形态 | 职责 |
|---|---|---|
| 工作流存储 `lib/workflow-store.js` | Host 库 | 读写 + schema 清洗 + **原子写** + 跨进程锁 + 损坏备份 |
| 图与调度 `lib/workflow-graph.js`（纯函数）+ `lib/workflow-engine.js`（调度器） | Host 库 | DAG 校验、ready 集、串/并行、relay（等待与推进） |
| 工具面 `lib/workflow-tool.js` | Host（preset 子行） | 单一工具 `commander_workflow{verb,args}` |
| 看板数据口 `lib/board-rpc.js` | Host（**profile 顶层行**） | `webServer.register({kind:'prefix', path:'/commander-board'})` |
| 看板 UI | Client（同一 `client.js`） | `sidebar.panellist` + `main` 两个槽位，4 个页签 |

> **为什么拆两个 Loader 行**：左侧栏图标是**全局**的（root scope），即使当前没有打开的指挥者会话也要能看板；
> 而工具只应给指挥者角色（preset scope）。所以「数据口 + 存储」放 profile 顶层行（常驻），
> 「工具面」放 preset 子行。

### 3.2 槽位接线（已在本机 DSH 0.2.2-rc.5 核实，含源码级取证）

```js
// client.js（与现有设置卡片同一个 bundle；不需要新建文件、不用改 manifest）
const PANEL_ID = 'commander-board'   // 必须同时是 sidebar.panellist.id 与 main.key

// 左栏入口：外壳负责画按钮/选中态/label，本组件只给图标（收到 { size, active }）
ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
  { name: 'sidebar.panellist', id: PANEL_ID, order: 2, locale: NS,
    label: () => t('board.title') }, SidebarIcon));

// 主面板：keyed；`conversation` 是官方保留键（注册即顶掉官方会话面板），不能占用
ctx.slots.inject('main', () => ctx.slots.register(
  { name: 'main', key: PANEL_ID, locale: NS,
    inject: () => ({ openSession }) }, BoardPanel));

// 可选：行内徽标（运行中节点数）——组件收到 { wide, active }
ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register(
  { name: 'sidebar.panellist.trailing', id: PANEL_ID, locale: NS,
    inject: () => ({ hooks: { badge: badgeSource } }) }, BoardBadge));
```

| 事实 | 结论 |
|---|---|
| `sidebar.panellist` = 全局面板图标列（list / root） | **同一个 id** 决定点击后 `main` 渲染谁；不写 `label` 会显示原始 id |
| `main` = keyed / root，「Central panel selected by sidebar entry id；`conversation` 保留，其他键**不绑会话**」 | 正好是"工作区级、不绑单一会话"；**没有 URL 路由**，选中靠 layout 的 `activePanelId` |
| `sidebar.panellist.trailing` 存在（`{wide, active}`，非交互徽标） | 看板可在左栏直接显示"运行中 N"，不必点开 |
| 渲染路径 `renderSlot('main', {}, { entryKey: panelId ?? 'conversation' })` | 面板占满中央列；key 不匹配时回落到官方会话 |
| 本机同款成品：`dsh-lldwb-api`（order 26）、`dsh-usage-stats`（order 20） | 代码可原样照抄；order 现存值：plugin-manager 0、schedule 10、usage-stats/forge 20、lldwb-api 26 |
| 工作区来源：`useWorkspaces()` 快照 `{ items: [{ workspaceId, path, title, sessionIds, createdAt, updatedAt }], archivedSessionIds, pinnedSessionIds }` | 面板据此拿到工作区**绝对路径**，作为参数请求 Host |
| 打开会话：`main` 的注入里可用 `uiWorkspace.openSession(sessionId)` | 节点行"打开执行会话"有现成通道 |

### 3.3 ⚠️ 全局可见性（新增约束，必须拍板）

`sidebar.panellist` 与 `main` 都是 **root 作用域、无 session 绑定**，所以：

- 这个左栏图标**对所有模式与所有会话可见**，不是"只在指挥者模式出现"；
- client 半**没有任何可直接读「当前会话 preset」的证据**（调研结论明确列为未找到）；
- 注册它**不需要** Host 行、不需要 `plugins.item`、也不需要改 `dsh.client`。

三种处理方式（**推荐第 1 种**）：

1. **接受全局可见 + 空态引导**：图标永远在，但面板内容按工作区读 `.commander/`；
   没跑过工作流的工作区显示空态「本工作区还没有工作流运行 —— 在指挥者模式里让指挥官规划一个」。
   与 `dsh-lldwb-api` 的选择一致（它的 patch 头注写明：挂 preset 会"换个模式就看不到入口"）。
2. **按权限门控**：`remoteAccess.whenAccess(...)` —— 但那是**权限**门，不是 preset 门，做不到"只在指挥者模式显示"。
3. **不做全局图标**，只在指挥者会话里用命令/工具打开面板 —— 与"带左侧栏入口"的需求相悖。

### 3.4 生效方式（按改动在哪一半选）

| 改了什么 | 生效方式 | 中断风险 |
|---|---|---|
| `client.js` 内容（看板 UI） | **存盘约 0.5s 后 client-hmr 自动替换**（stat-poll mtime/size → `pluginEvents` 推 `rebuilt` 帧）；兜底 F12 → `location.reload()` | 不中断会话/子代理；React 局部状态丢失 |
| Host 半 `index.js` / `lib/**`（存储 + RPC + 引擎） | 重启应用，或 `devkit_fast_restart`（hmr partial reload，不中断） | 重启会 dispose 跑着的子代理 |
| `cordis.patch.yml` / 新增 Loader 行 / `package.json` 的 `dsh.client` | **必须重启**（client 清单是服务器启动时快照） | 会 |

## 4. 拆解 / 串行 / 并行 / 等待：确定性实现

**原则（照抄 superworker 的分界，也是本插件一贯的"确定性门禁"口径）**：
会破坏记录一致性的事 → 代码强制；需要判断力的事 → 提示词/技能约定。

| 能力 | 机制 | 谁强制 |
|---|---|---|
| **拆解** | 模型调 `commander_workflow{verb:'plan', nodes:[…]}`（依赖写在**每个节点的** `deps[]` 里，不是单独的边表）；引擎校验：id 唯一、依赖存在、**无环**、每节点必须有 `acceptance[]`、同写作用域必须连先后边 | **代码**：坏行 / 未知依赖 / 成环 / 重名 / 同作用域未排序 → **整批拒绝，一个字节不落盘** |
| **串行** | 节点 `dependencies: string[]`；`readyNodes()` = 状态 `todo` 且所有依赖 `done`；依赖 `failed` → 下游 `blocked` | **代码**：调度器只从 ready 集取，非 ready 节点无派发通道 |
| **并行** | `policies.parallel`（默认 3）是**上限**；实际并行度 = min(需求, 上限, 可用额度) | **代码**：派发前 `running.length < parallel` 才**当场占位**；占位→建会话之间不 await（防并发越限） |
| **等待** | 订阅每个执行会话的 `turn/end` 与 `session/disposed`；**完成判据 = `nodes/<id>/report.json` 存在且 `status: completed`** | **代码**：没有凭据 → `needs_attention`，**绝不**因为"回合结束了"就标 `done` |
| **自动推进** | 收到事件 → 重算 plan → 按 plan 的 `action` 行动（`dispatch` / `wait` / `finish`） | **代码**：plan 说 `wait` 不 override（防抢跑） |
| **防重复派发** | 派发成功才写 `sessions.json` 条目；派发前先查 | **代码**：同 node 第二次 → `already_running` |
| **怎么切、切多大** | 节点质量标准、`light/standard` 分级、是否值得进图 | **提示词**（技能正文），引擎不猜 |

### 4.1 状态机（节点，阶段 1 定稿）

```
todo ──dispatch──> running ──report(completed)──> done
  │                   │
  │                   ├──report(failed)────────> failed ──retry──> todo
  │                   ├──report(blocked)───────> needs_attention ─┐
  │                   ├──turn/end 但无交票─────> needs_attention ─┤
  │                   └──reconcile 会话没了────> interrupted ─────┴─retry──> todo
  └──cancel──────────> cancelled（终态）    done（终态）
```

**`blocked` 不是节点状态**：它是派生事实（依赖失败/取消/不存在），由 `blockedNodes()` 现算。
把它落盘会变成第二份真相——依赖一完成就得回头改，漏改一次看板就永远显示"卡住"。

三条与"完成"相关的硬规则（都有单测）：

1. **回合结束 ≠ 完成**：`turn/end` 到达时只读 `report.json`，读不到就 `needs_attention`；
2. **重试必须清旧票**：`retry` 调 `store.clearReport()`，否则旧票会让重试"秒完成"；
3. **交票三种状态**：`completed → done` / `failed → failed` / `blocked → needs_attention`。

### 4.2 三个必须由代码兜住的失败路径

1. **派发后进程消失**：重启后 reconcile —— `running` 但会话已不存在 → `interrupted`（可重试），
   不能让运行永远卡在"running"。
2. **多写者**：两个指挥者会话/两个窗口同时改 `.commander/` → 跨进程锁 + 单写者服务 + 原子写；
   锁超时判死并给出可读错误，不静默丢写。
3. **记录损坏**：`run.json` 解析失败 → 改名备份 + 从空运行启动 + 看板显示"记录损坏"，绝不让插件起不来。

## 5. 执行单元的选择（核心决策）

| 方案 | 派发方式 | 优点 | 缺点 |
|---|---|---|---|
| **A. 独立会话**（superworker 式） | `sessionController.create({cwd, agentPreset})` → `prompt()` → 观察 `turn/end` | 真·工作区级；节点上下文独立；可跨会话恢复；抗上下文档漂移 | 会话数增长；需确认 Host 插件可调 `sessionController` |
| **B. 子代理**（现状） | `subagent` / `subagent_fork` | 简单、已有三层链 | 编排在父会话 agent 树里；父会话关/重启即断；本质是"单一会话" |
| **C. 混合（推荐）** | 顶层节点 = **独立会话**；节点内需要扇出时，由该会话自己的 `subagent` 完成 | 顶层抗漂移 + 节点内保留三层链；与现有一致 | 实现量最大 |

**推荐 C**。理由：用户要的是「通过工作区而不是单一会话」——顶层必须是独立会话；
而"一个节点内部要分头做"属于节点自己的事，交给节点会话（它就是"小组长"）完全够用，
不需要把现有三层链推翻。

### 5.1 P0 可行性验证 —— ✅ **已通过（2026-12-10，真机实测）**

**结论：`sessionController` 可以完全从 Host 插件驱动，编排循环的四块拼图全部成立。**

验证方式：临时探针插件（`p0_probe` 工具，已删除）+ devkit **web 模板**沙箱（headless 模板不含 API 层，
`sessionController` 会是 `undefined`——这是模板差异，不是缺陷）。在真实 Web GUI 里发提示让模型调用探针，
工具在 Host 侧执行并回报：

```
args={"mode":"prompt"}
sessionController=ok
cwd=C:\Users\32471\.dsh\devkit-sandboxes\...\p0-web-probe\work
created=session-86b5c593-23bd-4f68-b03a-82309cbf6162
preset=standard
live_session=yes
prompt_accepted=true
wait_reason=idle
saw_user_message=true
saw_turn_end=true
output_records=1
```

| 待验项 | 结果 | 意义 |
|---|---|---|
| `ctx.get('sessionController')` 可拿到 | ✅ `ok` | Host 插件可直接注入，不需要 gateway |
| `create({ cwd })` | ✅ 建出 `session-86b5c593…`，`live_session=yes`，`preset=standard` 自动解析 | 编排器可以按工作区建执行会话 |
| `prompt(request, signal)` | ✅ `accepted=true` | 可以给节点会话派活 |
| `wait(request, signal)` | ✅ `reason=idle`，`output_records=1` | 可以等节点收尾 |
| 跨会话 `session/event` + `{ global: true }` | ✅ `saw_user_message=true`、`saw_turn_end=true` | **relay 能观察到别人会话的回合结束 → 串行/并行/自动推进成立** |

**源码层同时确认**（`E:\deepseek-harness`，同版本 `0.2.2-rc.5`）：

- `SessionController` 用 `super(ctx, 'sessionController', …)` 注册，是标准 Cordis 服务；
- `create` → `commands.create` → `agents.createSession({cwd, agentPreset})` + `workspaceRegistry`，无 peer 依赖；
- `prompt` 自己构造 `source`（`principalOf(ctx.invocation)` 为可选字段，Host 侧 undefined）；
- `wait` → `StateController.wait`，纯 Host 观察逻辑。

**踩到的两个实现细节（写进实现约束，避免返工）**：

1. `tools.register` 的 `output` **必须是 `{ schema, render }`**，不是裸 JSON Schema；
   `render(args, value)` **必须返回 `ContentBlock[]`**（如 `[{ type:'text', text }]`），返回字符串会得到
   `Error: content.some is not a function`（本次现场）。
2. headless 沙箱模板不装配 API 层（合成树里没有 `session-controller` 行），
   验证 `sessionController` 相关能力**必须用 web 模板**；headless 只适合验证纯 Host 逻辑与工具面。

**降级方案（不再需要，保留备查）**：若未来 DSH 移除该服务，退回 `ctx.subagents.startActivation()` +
父会话保活，并在 README 写明"依赖父会话存活"。

## 6. 看板设计

### 6.1 结构（4 页签，三锚点常驻）

| 页签 | 内容 | 操作 |
|---|---|---|
| **概览** | 运行标题/状态、进度（done/total）、并发占用 `running/parallel`、下一步可派节点、异常节点、最近事件 | 启动 / 暂停 / 继续 / 终止 |
| **节点** | 表格：id、标题、状态、依赖、owner 会话、耗时、验收判据数；可展开看 `brief.md` / `report.json` | 打开会话、重试、跳过、取消、改并行度 |
| **运行** | 历史运行（`runs/*.json`）列表与详情 | 只读 |
| **设置** | 默认模式（manual/checkpoint/auto）、并发上限、自动推进开关、记录目录 | 保存 |

### 6.2 数据通道

- Host：`webServer.register({ kind:'prefix', path:'/commander-board', handler })`，
  复用 `connection.admit(req)` 双保险；rc.3+ 路由默认 `auth:'required'`。
- 客户端：`fetch('/commander-board/snapshot?workspace=…')` + 动作 POST。
  （本机 `dsh-lldwb-api` 已验证同款模式，不引入新机制。）
- 刷新：2 秒轮询（页面可见时才发；切走/隐藏即停），动作后立即刷新。

### 6.3 工作区归属

看板是**全局**的，不绑会话；顶栏是「工作区选择器」（默认最近活跃工作区，取自
`useWorkspaces()` 的 `updatedAt`）。切换工作区 = 换 `?workspace=` 参数，不重新加载页面。

## 7. 与现有账本的关系（单一事实源）

这是最容易做错的一处，必须先定死：

- `.commander/run.json` = **编排运行**的唯一事实源（工作区级）。
- 现有 `commanderLedger`（`<DSH_HOME>/commander/<profile>.json`，会话级）= **临时任务 / 单点派工**，保持不变。
- 看板**分区显示**：「本工作区工作流」与「当前会话任务」，各自标注作用域，
  不合并成一张表（避免"同一状态两个来源"，superworker 把这条列为其第一设计原则）。
- **可选阶段 2**：把账本的 `sessionId` 从"分区键"降级为"创建者字段"，整体迁到工作区级。
  涉及数据迁移 + 双读过渡，**本轮不做**，等看板跑稳再议。

## 8. 分阶段实施

| 阶段 | 内容 | 产出 | 状态 |
|---|---|---|---|
| **0. P0 可行性** | 验证 `sessionController` 可驱动（create/prompt/wait + 跨会话事件）、两个槽位存在、RPC 通道有同款成品 | 结论见 §5.1；探针已删除 | ✅ **2026-12-10 通过** |
| **1. 引擎** | `workflow-contract.js` / `workflow-graph.js` / `workflow-store.js` / `workflow-engine.js` / `workflow-tool.js` + 5 个单测文件 | 96 条用例全绿（含真文件系统集成） | ✅ **2026-12-10 完成** |
| **2. 看板** | `client.js` 两个槽位 + 4 页签；`board-rpc.js`；UI 沙箱截图验收 | 面板可见、数据可读、动作可点 | 待开工 |
| **3. 贯通** | 真派发接 `sessionController`；relay 接 `turn/end`；E2E：2 并行 + 1 串行 + 1 等待人工 | 真实运行跑通 | 待开工 |
| **4. 收尾** | locale（中英）、README/CHANGELOG、版本 `1.98.0`、tag、三道门禁、真实桌面版回归 | 可交付 | 待开工 |

### 8.1 阶段 1 落地时的实现决定（与原方案的差异）

| 决定 | 理由 |
|---|---|
| **删掉 `sessions.json`**，会话绑定并入 `run.json` 的 `node.sessionId` | 同一事实只留一份副本（§14.1）；两文件必然漂移 |
| **`blocked` 不落盘**，由 `blockedNodes()` 现算 | 派生事实落盘 = 第二份真相，漏改一次看板就永远"卡住" |
| **`needs_attention` 新增**（交票说 blocked / 回合结束无交票 都落到它） | 它既不是完成也不是失败，需要人看一眼；`failed` 留给"确实失败了" |
| **`retry` 必须调 `store.clearReport()`** | 否则旧票让重试"秒完成"（已加成用例） |
| **`schemaVersion` 更高时进入写保护**（`foreignSchema` → 引擎拒写、拒派发） | 直接降级回写会毁掉更高版本的现场；与 `ledger.js` 的 v1 写保护同口径 |
| **写保护期间不派发** | 派发要落盘会话认领；落不了盘就会**重复派发**（写保护用例撞出来的真实缺陷） |
| **`parallel = 0` 表示不限**（展开成 `MAX_PARALLEL`） | 与指挥者模式既有 `maxTeammates: 0 = 不限` 的口径一致 |
| **同写作用域必须有序**这条门禁生效 | 复用 `task-register.js` 的 `sharedWriteArea`，不重写判据 |

### 8.2 阶段 1 收到工具面反馈后补的四处（2026-12-10，按 §14.8「文案与能力一致」）

工具面实现者实测后报了几个 API 缺口，已修在引擎里（不改工具文案就能对上）：

| 缺口 | 修法 |
|---|---|
| **运行结束后无法开新运行**（`plan` 会被"不能丢弃已开始节点"拒绝，工具面实测撞死） | `plan` 发现**上一轮全终态**时：先归档该轮 → 自动 mint 新 runId 开新运行，并在 `warnings` 里说明。模型不需要学"怎么重置" |
| **`action` 两种形状**（`plan`/`status` 是对象，`advance`/`pause` 是字符串） | 统一成 `{ action, nodeIds, reason }`；`advance`/`pause`/`resume`/`cancel`/`retry`/`node`/`attach` 一并返回 `runId`（少一次 `status` 往返） |
| **`idle` 被当成 `blocked`** | 新增 `PLAN_ACTION.IDLE`：没有运行 ≠ 阻塞 |
| **`mode` / `parallel` 非法时静默回退默认值** | 改成 **fail-closed**：显式给了但不合法直接报错（静默回退会让"我设成 2 了"变成假话）；且**先校验再动磁盘**，不留归档了半截的状态 |
| 改已派发节点的验收判据不会生效 | `mergePlan` 给出警告：旧任务书不会变，要让新判据生效先 `node reason=cancel` 再重试 |

**live 目录纪律**：阶段 1–3 在 `E:\dsh-worktrees\commander-workflow-1.98.0` 做；
live 的 `E:\dsh-plugins\dsh-commander-mode` 始终保持可加载的 1.97.2，合并前跑完全量测试与真实 Loader 回归。

## 9. 验收判据（可证伪）

1. **串行**：依赖未 `done` 时，调度器**必须不派发**。撤掉 ready 判据 → 用例变红。
2. **并行**：`parallel=2` 提交 3 个 ready 节点 → `sessions.json` 恰好 2 条；撤掉占位 → 变红。
3. **等待**：回合 `turn/end` 但无 `report.json` → 状态 `needs_attention`，**不得** `done`。
4. **防重复**：同一节点连派两次 → 第二次 `already_running`。
5. **工作区隔离**：工作区 A 的 run 不出现在工作区 B 的看板。
6. **重启恢复**：重启后未完成运行仍在；`running` 且会话已死的节点 → `interrupted` 可重试。
7. **坏输入**：环依赖 / 未知依赖 / 重名节点 / 缺验收判据 → **整批拒绝**且 `run.json` 字节不变。
8. **UI**：真实桌面版点左栏图标 → 面板渲染且 `innerText` 含业务关键字（不是空壳）；
   A 工作区运行中切到 B 工作区 → B 不显示 A 的节点。
9. **门禁**：`check-tool-names`（`commander_workflow` 不在随附 52 名清单）、
   `check-plugin-locale`、`check-plugin-release` 全绿。

## 10. 风险与对策

| 风险 | 对策 |
|---|---|
| `sessionController` 不可从 Host 调用 | P0 spike（先读 `E:\deepseek-harness` 源码再跑最小验证）；降级方案 B，并把降级写进 README |
| 每节点一会话 → 会话数爆炸 | 并发上限 + 运行结束归档 + 会话命名规范 `sw/<run>/<node>` |
| 多会话 / 多窗口并发写 | 跨进程锁 + 单写者 + 原子写 + 损坏备份 |
| 模型不按协议交票 | 完成判据只看磁盘凭据；无凭据 = 需人工；看板显示真相而非猜测 |
| 与现有账本双源 | 明确分区 + 文档写清 + 看板分栏 |
| 插件包体积/复杂度上升 | 引擎与 UI 拆文件；纯函数独立可测 |
| **看板对全局可见**（root 槽位，无 preset 门） | 接受 + 空态引导（与 `dsh-lldwb-api` 同款取舍）；不假装能按模式隐藏 |
| 看板 UI 与 Host 版本不同步 | UI 只渲染 Host 返回的 `snapshot`；字段缺失按"未就绪"显示，不猜状态 |

## 11. 决策（2026-12-10 定稿，不再询问用户）

### D1 执行单元 = **C（混合）**

- **顶层节点 = 独立会话**（`sessionController.create/prompt/wait`），因为用户要的是「通过工作区而不是单一会话」；
  会话与工作区绑定、不绑在某个父 agent 树上，父会话关闭/重启不影响已派发的节点。
- **节点内扇出 = 该节点会话自己的 `subagent`**：节点执行体就是"小组长"，它要分头做就自己派人，
  不推翻现有三层链，也不需要编排器再管一层。
- **理由**：纯 A 会让节点失去"内部再分工"的能力；纯 B 就是现状（编排绑单一会话）。
- **P0 源码层已验证通过**（见 §5.1）：`create` 走 `agents.createSession` + `workspaceRegistry`，
  `prompt` 自建 `source`（`principalOf` 为可选字段，Host 侧为 undefined），`wait` 是纯 Host 观察逻辑。
  三者都不依赖 gateway/peer。

### D2 左栏图标 = **接受全局可见 + 空态引导**

- root 槽位决定它无法按 preset 隐藏，client 侧也读不到当前 preset；与其做半吊子门控，
  不如**永远可见、内容按工作区**：没跑过工作流的工作区显示空态 + 一句引导（去指挥者模式里规划）。
- 与 `dsh-lldwb-api` 的取舍一致；代价是其它模式也看到一个图标，收益是"任何时候都能查进度"。
- 面板内**不出现**"当前会话是什么模式"这类需要 preset 判断的文案。

### D3 阶段 2（把会话级账本迁到工作区级）= **本轮不做**

- 本轮只新增 `.commander/` 作为**编排运行**的事实源；现有 `commanderLedger` 继续管临时任务。
- 理由：一次改两个状态源 → 迁移 + 双读 + 回滚风险，且与"先证明编排能用"混在一起会分不清失败原因。
- 看板分栏显示两者，各自标注作用域；等编排跑稳后单独立项。

### D4 看板形态 = **表格 + 进度；DAG 图放到后续**

- 首版：概览（进度/并发/异常）+ 节点表格（可展开看 brief/report）+ 运行历史 + 设置。
- 理由：表格能承载的信息量足够判断"卡在哪、下一步派谁"，而 DAG 图（力导向/泳道）成本高、
  小图收益低；等节点数经常超过 ~15 再考虑。
- 预留：节点表按依赖列排序即可表达拓扑；不排除后续加只读图。

### D5 节点执行体 = **新建 `commander-worker` preset**

- 独立 preset：只有执行能力（文件/命令/搜索/技能/子代理），**没有**编排工具与指挥者协议，
  人设是"你是某个节点的执行者，只做这一件事，结束时交 `report.json`"。
- 理由：复用 `commander` 会让节点也能再规划/派发，编排语义立刻分叉（谁在图里、谁在图外），
  且节点会话会背上指挥者的 30+ 工具 schema。
- 与现有 `specialist` preset 机制同源（`lib/specialists.js` 已经按名册动态声明 preset），
  这里只是再加一个固定 preset。

### D6 工具面 = **单一动词工具 `commander_workflow{verb,args}`**

- 动词：`plan`（提交/替换图）、`start`、`advance`、`pause`、`resume`、`cancel`、`status`、`node`
  （改单节点：重试/跳过/取消）、`attach`（把已有会话挂到节点）。
- 理由：与本包已有风格一致（`commander_ticket_*` 是少数几个工具，但任务域动作是有界枚举），
  且编排动作有 8~9 个，逐个注册会吃掉大量 schema 预算、提示词要重复教参数；
  单工具 + `verb` 让提示词只需教一次递归结构。**不做魔法字符串**：`verb` 用 `enum` 严格校验。
- 附带：`commander_tickets` 等既有工具不动。

### D7 其它既定项（不再列为选项）

- 存储目录：`<workspace>/.commander/`（不进 `.gitignore` 的自动写入，交给用户决定是否提交）。
- 面板 id / `main` key：`commander-board`（`conversation` 是官方保留键）。
- 左栏 `order`：`28`（排在 lldwb-api 26 之后；plugin-manager 0、schedule 10、usage-stats/forge 20）。
- 徽标：首版上 `sidebar.panellist.trailing` 显示运行中节点数。
- 版本：`1.98.0`（功能改造档）；无破坏性变更，不需要用户改配置。

## 12. 涉及文件（预估）

新增：
```
lib/workflow-graph.js        纯函数：DAG 校验 / ready 集 / 拓扑
lib/workflow-store.js        .commander/ 读写 + 锁 + 清洗 + 原子写
lib/workflow-engine.js       调度器 + relay
lib/workflow-reconcile.js    重启后的运行对账
lib/workflow-tool.js         单一工具面 commander_workflow
lib/workflow-rpc.js          看板 RPC
lib/board-protocol.js        注入模型的用法说明（prompt section）
workflow-orchestrator.js     组件入口（preset 子行）
board-host.js                组件入口（profile 顶层行：存储 + RPC）
client.js                    追加两个槽位 + BoardPanel（与现有设置卡片同 bundle）
locale/{en,zh}.json          看板与编排文案
test/workflow-graph.test.mjs
test/workflow-engine.test.mjs
test/workflow-store.test.mjs
test/board-rpc.test.mjs
```

修改：`package.json`（exports / files / version）、`cordis.patch.yml`（两行）、
`lib/preset-plugins.js`（加编排子行）、`lib/capabilities.js`（如需）、
`README.md`、`CHANGELOG.md`、`locale/*.json`（meta 描述）。
