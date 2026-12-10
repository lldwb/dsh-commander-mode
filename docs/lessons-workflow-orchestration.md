# 工作流编排 + 指挥官看板：开发经验与教训

> 范围：`dsh-commander-mode` 1.97.3 → 1.99.2（2026-12-10 一天内从方案做到真机验收）的实录。
> 每条都按 **现象 → 根因 → 正确做法 → 反例** 写，且尽量给出可复用的**判据**（能变成门禁的那种）。

## 一、最贵的一条：工具"注册成功"不等于"agent 看得见"

### 现象

`commander_workflow` 在真机上**始终不出现**在指挥者模式的工具表里。而：

- 行是活的（`fiberState=ACTIVE`）；
- 工具注册调用**没有抛错**（自证 diag `{applied:true, registered:true, hasTools:true}`）；
- 同一次 `apply` 里注册的 `commander_ticket_*` **正常可见**；
- 服务端没有任何报错（`dsh web` 的 stderr 干净）。

### 根因（四层过滤，逐层排查才定位）

| # | 过滤层 | 具体事实 |
|---|---|---|
| 1 | **preset 作用域** | profile 顶层行注册的工具**不会**被指挥者 preset 的 agent 看见（同部署的 `session_lookup` 在标准模式可见、指挥者模式不可见）；工具可见性跟着**注册位置**走，不是全局集合 |
| 2 | **preset 子行的动态 inject** | 在 preset 子行的 `apply()` 里写 `ctx.inject(['tools'], cb)`，回调**不执行**（同一份代码放根行可以——根行 apply 时 `tools` 已在作用域里）。preset 子行必须用**模块级** `export const inject = ['tools']` |
| 3 | **同一 effect 内的二次注册** | 在已有工具的 effect 里"再注册一批"（哪怕是一个极简探针）**不生效**：调用成功、不抛错，工具永远不出现。可用的路径是**随第一批 `definitions` 一起注册** |
| 4 | **注意力面白名单** | `lib/attention-surface.js` 的 `COMMANDER_KEEP_TOOLS` 会把**不在清单里的工具静默隐藏**。工具注册全对、fiber ACTIVE、diag 全绿，它仍然不出现 |

### 正确做法

1. **先问"这个工具该从哪一行注册"**：要让某 preset 的 agent 看见 → 注册在**该 preset 的子行**里，且用模块级 `inject`；要跨会话观察（relay/对账）→ 放根行，但那行注册的工具**只能**给标准 preset 的 agent 用。
2. **注册方式服从"已验证生效的那一批"**：同一行里已有工具时，把新工具**并入既有 `definitions` 数组**，不要另起一次 `tools.register`。
3. **凡有注意力面/保留清单的插件，新增工具必须同步加入清单**，并配一条门禁（见下）。

### 判据（已变成代码）

> **从 agent 视角枚举工具表**，而不是看注册返回值。
> 注册成功的证据链至少要三级：`register()` 返回 disposer → `fiberState=ACTIVE` → **agent 工具表里真的有它**。
> 前两级全绿而第三级为假，是本次的常态。

### 反例

- 看到 `tools.register` 没抛错就宣布"工具有了"；
- 用 `preset_audit` 的 scope 工具集证明"工具存在"——它列的是**该 preset scope 的注册集合**，不含注意力面过滤后的结果；
- 拿单测的假 ctx 证明接线（假 ctx 里没有作用域、没有注意力面、没有第二层注册限制，全绿毫无意义）。

## 二、四层过滤的通用教训：**"我注册了"≠"对方收到了"**

这是本插件第三次栽在同类问题上（前两次是 §13 的额度计数与 §0 的团队强制）。可迁移结论：

1. 任何**跨作用域**的注册（工具 / 事件监听 / 槽位 / 服务）都必须有**"对方视角"的验收**：
   - 工具 → agent 的工具表；
   - 事件 → 在**实际运行的那一层作用域**里能不能收到（preset 子行收不到别人的 agent 事件）；
   - 槽位 → 页面上**真的渲染出可见文本**（不是"元素存在"）。
2. 集成层的失败**默认是静默的**：注册 API 大多返回 disposer 而不抛错。所以"没有报错"不能作为证据。
3. 排查顺序固定：**注册位置（作用域）→ 依赖是否就绪（inject 形态）→ 是否有二次注册限制 → 是否有后置过滤（白名单/注意力面）**。四层都过不了才怀疑定义本身。

## 三、手写 client bundle 的三条硬约束（其中一条是我一开始搞错的）

1. **hooks 来自 `react` 包，必须显式 `require('react')`**；只 `require('react/jsx-runtime')`
   的 bundle 调 `useState`/`useEffect` 会在**渲染时**抛，单测与 `node --check` 都看不见。

   > ⚠️ **一条被修正的错误认知**：我一开始把 `dsh-lldwb-api` 注释里那句「旧式 bundle 没有
   > `react` 本体」当成通则，于是把看板改成了 props 驱动。实测**不成立**：
   > `dsh-session-enhance` 就 `require('react')`（它的侧边提问组件用 `useState`/`useEffect`）
   > 并在真实界面正常工作，其注释明确写着「`react` 也在 shell 的**平台模块表**里，与 jsx
   > runtime 同源，不会引入第二份 React」。
   >
   > 正确的规则是**条件式**的：要用 hooks → 必须 require `react`；不用 hooks → 只 require
   > jsx-runtime 就够。两种写法都能跑，**不能把某个包的注释当通则**。
   > 这个坑的代价：我多做了一轮"手写 store + props 驱动"的重构（虽然结果也能用），
   > 而 devkit 的新门禁 `check-client-bundle.mjs` 第一版还把 3 个正常插件误报了。
2. **槽位成对**：`sidebar.panellist` 的 `id` 与 `main` 的 `key` 必须**同一个值**，否则点击入口不会切到面板（且不报错）。
3. **工作区这类上下文不能靠插件侧猜**：客户端 `workspaces` 服务在部分部署里 `getSnapshot()` 拿不到（本次沙箱即如此），而 `main` 槽位的标准 props **保证有 `useWorkspaces`**。
   - 正确做法：由**面板**把 `useWorkspaces` 的结果报给控制器（patch 带等值去重，渲染期调用不会循环）。

反例：拿 `document.querySelector('.panel') !== null` 当"看板好了"——面板存在但永远空态，本次真实发生过一次（拿到服务但没拿到工作区）。

## 三之二、"注释不是事实"——本次最该记住的元教训

上面那条错误认知的传播链值得写下来：

```
dsh-lldwb-api 的注释（针对它自己的写法/某个版本）
  → 我读到了，当成通则
  → 写进方案与代码注释
  → 据此多做一轮重构
  → devkit 门禁第一版按这个"通则"写，误报 3 个正常插件
```

**可迁移判据**：
1. 涉及**运行时能力**的问题（能不能 require、能不能用某 API），只认**三种证据**：
   运行时代码（asar 里的实现）、**正在工作的同类插件**、或自己跑一次探针。
   注释、文档、我上一轮的结论都不算。
2. 把"通则"写进门禁之前，**先拿全工作区当语料跑一遍**：门禁误报比漏报更贵——
   一个会误报的门禁最后一定会被忽略（工作区约定 §9「误报比漏报贵」）。
3. 我这次是先写门禁、再被自己的门禁教育（23 个插件跑出 3 个误报），**这个顺序是对的**：
   门禁的第一次运行就是它自己的验收。

## 四、动词返回值必须同形状，否则渲染静默退化

**现象**：`start` 的摘要显示 `运行：运行中（— · — · 模式 —）`。
**根因**：`plan`/`status` 返回完整 `run`，而 `advance` 只返回 `runId`/`summary`；渲染器统一读 `value.run`，取不到就兜底成 `—`。
**正确做法**：同一组动词返回**同一组核心字段**（`runId` / `run` / `action` / `summary`），差异只体现在各自特有的字段上。
**判据**：对每个动词断言 `typeof value.action === 'object'` 且 `'run' in value`——一条契约测试即可钉住。

## 五、派生事实不要落盘

**决定**：节点状态里**没有** `blocked`；"被依赖阻塞"由 `blockedNodes()` 现算。
**理由**：它是依赖状态的函数。落盘就产生第二份真相——依赖一完成就要回头改节点，漏改一次看板就永远显示"卡住"而实际可跑。

同理：删掉了方案里的 `sessions.json`，`node.sessionId` 并入 `run.json`。同一事实（哪个节点跑在哪个会话）只应有一份副本。

## 六、"完成"必须由反方向证明

本插件所有关键判据都配了**反向证据**，这是本次唯一没有返工的部分：

| 正向 | 反向（缺了它就不算验收） |
|---|---|
| 交票 `completed` → `done` | 回合结束但**没有**交票 → `needs_attention`（绝不 done） |
| 交票 `completed` → `done` | 交票 `blocked` → `needs_attention`（真机验过：`0/1 · 需人 1`） |
| 并发 2 时派 2 个 | `parallel=2` 提交 3 个 → 只派 2 个 |
| 串行节点会跑 | `s1` 的派发时间**晚于** `p1`/`p2` 的结束时间（时间线证据） |
| 重试会重跑 | 重试后**读不到**旧票（否则旧票让重试秒完成） |
| 写保护会拦 | 写保护期间**一次派发都没有**（否则会重复派发同一节点） |

## 七、工具链的坑（本次实际踩到）

| 坑 | 现象 | 正确做法 |
|---|---|---|
| PowerShell `Set-Content -Encoding utf8` 写 BOM | `package.json` 首字节 `EF BB BF`，发版门禁报 `manifest-unreadable` | 改 `package.json` / 含引号代码**一律用 `write`/`edit` 工具或独立 `.mjs` 脚本**，不用 shell 重定向 |
| `$home` 是只读自动变量 | 赋值静默失败，`DSH_HOME` 没生效，报"profile 不存在" | 变量名避开 `$home/$pid/$profile/$args`；有副作用的命令先打印解析后的绝对路径 |
| heredoc 里带反引号 / `${}` | `Set-Content` heredoc 被 PowerShell 与 JS 模板字符串双重解释，语法错 | 长代码块写成**独立文件**再 `node <file>`，或用 `write` 工具 |
| `devkit_ui_open --restart` 只重启 web server | 会话是**旧的**，工具表在会话创建时快照 | Host 改动用 `restart:true` **且新建会话**验证；只看老会话会误判"没生效" |

## 八、这轮做对了、值得固化到后续插件的做法

1. **先 P0 证伪再动手**：写产品代码前用临时探针插件在真实 Loader 里验证 `sessionController.create/prompt/wait` 可用 + 跨会话 `session/event` 可见。探针用完即删，结论进 CHANGELOG。
2. **契约先行、并行开发**：先写 `lib/workflow-contract.js`（枚举/上限/清洗/视图），再让两个 writer 并行写 store 与 tool，各自只改自己那两个文件。三个 writer 的产物一次集成成功，没有返工。
3. **引擎与 IO 分离**：`workflow-graph.js` 纯函数 + `workflow-engine.js` 用注入的 store/dispatcher。所以"依赖未完成不派发""没交票不标完成"这类判据能在**不启宿主**的前提下钉死。
4. **假派发器 + 真文件系统的两层测试**：mock 层钉判定，临时目录层钉路径拼接（`nodes/<id>/report.json` 少一层只有真文件系统能暴露）。
5. **每个"看起来通过"的验收都问一句"撤掉修复这条会不会红"**：写保护用例就是这样撞出"不落盘却继续派发 → 重复派发 20 次"的真缺陷。

## 九、留给下一次的已知边界

- 节点执行体用**默认 preset**（标准模式能力），没做独立的 `commander-worker` preset——执行面比设计宽。
- `commander_node_report` 依赖进程内派发索引：宿主重启后恢复的旧节点会话不会自动重新入索引（`attach` 可手动挂）。
- 看板没有 DAG 图（按决策只做表格 + 进度）。
- `workflow-orchestrator.js`（preset 子行）保留为备用入口但未挂进组合——实测它在 preset 子行里注册的工具送不到指挥者；文件与用例保留，避免腐烂。
