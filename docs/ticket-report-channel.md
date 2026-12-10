# 工单回报通道（commander_ticket_report）设计方案

> 状态：已实施（1.97.0；验证证据见 `CHANGELOG.md` 对应条目与真实 Loader E2E）。目标版本 1.97.0。
>
> 背景事故：会话 `session-3d42f633-cb8a-4528-ad38-62dbb21e96e9`（指挥者模式，E:\lldwb-api，
> 2026-12-09）——34 个下级会话、14 张工单、25 次 `subagent`、9 次 `interrupt_agent`，其中
> 12 个下级会话的输入里出现过「用 `commander_ticket_update` 回报」的要求，实际调用 0 次。
> 根因不是"工具缺失"，而是**小组长没有任何可写进登记册的回报通道**：
>
> 1. 工具表：`EXECUTOR_KEEP_TOOLS` 不含 `commander_ticket_*`（`lib/attention-surface.js`）；
> 2. 工具内：`requireCommander()` 硬拒执行者（`lib/ticket-tools.js`）；
> 3. 账本：任务按指挥者会话分区，小组长用自己的 sessionId 查不到工单（`lib/ledger-service.js`）；
> 4. 文案：`supervisor-rules.js` / `protocol.js` / `guard.js` 三处要求执行者用
>    `commander_ticket_update` 回报，与能力相反；
> 5. 结算时解析最终答复里的 `STATUS:` 是有效的（`agent.js` 的 `asyncCompleted`），但只覆盖收尾；
>    1.65.0 的「小组长发消息 = 一次进度回报」（`agent.js` 的 `noteLeadHeartbeat`）把参数名写成了
>    `report: 'progress'`，而 `recordReport` → `applyReport` 只认 `status`，于是每次心跳都抛
>    「未知的回报状态：undefined」并被 catch 成 debug 日志——**心跳从未生效**，`lastReportAt`
>    长期为 null，监督器因此误报"尚未回报/停滞"（本会话反复出现的催办就有它一份）。
>    进行中的**结构化**回报（带非终态状态/摘要/下一步、能直接写进登记册）仍然没有工具通道，这正是本设计要补的。
>
> 本设计不改变 `commander_ticket_update` 的指挥官专属定位，而是给执行者一条**只能回报、
> 不能结算**的窄通道。

## 1. 目标与非目标

**目标**

- 执行者（小组长 / 子智能体）能把自己的非终态进度写进任务登记册，`lastReportAt` 随之更新，
  监督器不再误报"从未回报"。
- 文案、门禁、工具表、账本四层一致：任何"让执行者回报"的文字都指向一条它真的能用的通道。
- 真实 Loader 里可验证：工具出现在执行者工具表、调用成功、登记册更新、任务板投影同步；
  指挥官工具表里没有它（或调用被明确拒绝）。

**非目标**

- 不把 `commander_ticket_update` 开放给执行者（验收/结算/证据/owner/描述字段仍是指挥官专属）。
- 不改变 `done` / `cancelled` 的门禁与四件套验收。
- 不引入跨会话的宽口径写权限：执行者只能报**自己名下**的任务。

## 2. 新工具契约

### 2.1 工具名与可见性

- 名称：`commander_ticket_report`（snake_case，不与随附包工具撞名）。
- 注册位置：与现有工单工具同一个 preset 行（`agent.js` 的 `buildTicketTools` 注册块）。
- 可见性双层：
  1. `ctx.tools.register(def, { when })`：`when: ({ agent }) => agent === undefined ? true : isDelegatedAgent(agent) === true`；
     读不到 agent 时**放行**（与随附/工作区既有 `when` 惯例一致：避免在"不传 agent 的解析路径"里
     把执行者的工具误藏起来）；拿到 agent 时只对 delegated 放行。指挥者即使因部署差异看见它，
     执行体里的角色闸门也会拒绝（见 2.3 第 1 步），而且 `COMMANDER_KEEP_TOOLS` 不含它。
  2. `lib/attention-surface.js` 的 `EXECUTOR_KEEP_TOOLS` 加入该名字（否则执行者工具表会被
     `restrict()` 摘掉）；**不**加入 `COMMANDER_KEEP_TOOLS`。
- 工具执行体内再校验一次 `isDelegatedAgent(exec.agent)`：指挥官调用直接报错并指向
  `commander_ticket_update`（defense-in-depth，防止 `when` 被部署差异绕过）。

### 2.2 参数（严格 JSON Schema 子集）

```js
{
  type: 'object',
  additionalProperties: false,
  properties: {
    ticket: { type: 'string' },                 // 必填，t-N
    status: { type: 'string', enum: ['progress','waiting','ready','blocked','failed'] }, // 必填
    summary: { type: 'string' },                // 三行：已完成 / 进行中 / 下一步（≤2000）
    question: { type: 'string' },               // status=blocked/failed 时必填（写清等用户决定什么）
    next_action: { type: 'string' },            // 一句话下一步（≤500）
  },
  required: ['ticket', 'status'],
}
```

**不提供**（schema 层直接不可传）：`done` / `cancelled` / `dropped`、`evidence` /
`acceptance_results` / `owner` / `title` / `objective` / `acceptance` / `scope` /
`confirmed_by_user`。传了这些字段由运行时 schema 校验拒绝（`additionalProperties: false`）。
`dropped` 在登记册里映射为 `cancelled`（终态）——放给执行者等于允许它自取消，与
「终态只能由指挥官写」的边界冲突；执行者仍可在最终答复里写 `STATUS: dropped`，由指挥官决定。

### 2.3 执行语义

```
1. 角色校验：不是 delegated → 报错「指挥官请用 commander_ticket_update；本工具是执行者回报通道」。
2. 解析根会话：rootSessionId = getRootSessionId(exec.agent)
   - 由 agent.js 注入。实现：从 agent.session.header 的 parentSession 起向上走
     （agents.get(id)?.session?.header，插件自己的 sessionParents 映射兜底），
     直到没有 parentSession；超过 maxDepth（如 8）或成环 → undefined。
   - 读不到 → 报错（这是写操作，fail-closed）："无法定位所属指挥者会话，本次回报未记录"。
3. 取任务：ledger.getTask(ticket, rootSessionId)（账本归属校验，不匹配即抛错）。
4. 终态任务：返回原视图 + note（不抛错），提示已结束。
5. owner 归属：
   - task.owner.sessionId 已绑定且 ≠ 调用者 session id → 拒绝：
     「这张任务的执行者是 <owner.name>，你不是它的 owner；不要代报别人的任务」。
   - 未绑定 → 允许，并把调用者 sessionId 绑到 owner（只绑一次）。
   - **防抢绑**：未绑定、但登记册里已写**具体** owner 名（非泛名）时，只允许同名执行者绑定；
     别的会话先报不落账并报错，提示让指挥者先改 owner。
   - **名字按调用者真名修正**（1.97.0 E2E 发现）：`bindOwnerSession` 可能先把 owner.name
     记成泛名（现场是 `lead`），而 sessionId 才是权威；首次绑定或名字不一致时用调用者
     `agent.name` 修正（泛名不采用），避免看板/监督器长期显示错误 owner。
6. 落账：ledger.recordReport(ticket, rootSessionId, { status, summary, question })。
7. 任务板投影：尽力而为、后台异步（复用 projectTask 的语义），失败只记日志，不影响回报。
8. 返回精简视图（不返回整本账本）：
   { task: { id, state, title, owner, assignment: { report, lastReportAt }, nextAction },
     attention: [...本会话 attention 中该任务的条目],
     note: '已记录；继续干活，最终答复仍要写 STATUS: <六态> 行。' }
```

**为什么不用 `ledger.getTask(ticket)` 跳过归属校验**：任务 id 是全局序号，跳过会话校验会
允许跨会话写；必须先解析根会话再走 `getTask(ticket, rootSessionId)`。

### 2.4 失败方向

| 情况 | 行为 |
|---|---|
| 参数缺失/非法 | 运行时 schema 拒绝 |
| 指挥官调用 | 报错，指向 `commander_ticket_update` |
| 根会话解析不出 | **报错**（写操作不静默） |
| 工单不存在/不属于该会话 | 报错（账本原文） |
| 工单已终态 | 返回原视图 + note（与 update 一致，不制造失败） |
| owner 已绑定给别人 | 报错并给出 owner 名字 |
| 任务板投影失败 | 忽略（登记册权威） |

## 3. 文案与判据修复（A 部分）

原则：**任何要求执行者回报的文本，必须指向执行者真的拥有的通道**；执行者没有
`commander_ticket_report` 的部署（如 CC 变体）退化为"回消息写 `STATUS:` 三行"。

改动清单（行号以实施时为准）：

| 文件 | 位置 | 现状 | 改为 |
|---|---|---|---|
| `lib/supervisor-rules.js` | heartbeat 超时动作（~382） | 「定向要求它立刻用 `commander_ticket_update` 回报一次」 | 「定向要求它立刻用 `commander_ticket_report`（ticket=t-N, status=progress）回报三行；没有该工具就回消息写 `STATUS: progress` 三行」 |
| `lib/protocol.js` | progress-heartbeat norm（~551） | 「执行者每 10 分钟用 `commander_ticket_update` 回报一次」 | 「执行者每 10 分钟用 `commander_ticket_report` 回报一次（ticket=t-N，status=非终态五种，三行）」 |
| `lib/protocol.js` | 执行者回报段（`state-seven` / `register-report` / `report-format`） | 指向 `commander_ticket_update` / 声称 report 映射 `dropped→cancelled` | 指向 `commander_ticket_report`；明确 report 只收非终态五种、`dropped` 只写在 STATUS 由指挥官结算 |
| `lib/discipline.js` | §2.9 工作纪律 | 执行者六态由工具映射 | 六态 STATUS；report 只收非终态五种；`dropped` 由指挥官决定 |
| `lib/guard.js` | 工单层级拒绝阶梯（~1631-1632） | 「要求它在回执里写 STATUS…并调 `commander_ticket_update` 更新工单」 | 「要求它用 `commander_ticket_report` 回报（或回执写 STATUS），指挥官不代报」 |
| `README.md` | 工具表 / 回报段 / 任务板段 | report 接受六态 | 非终态五种；`dropped` 只写 STATUS、由指挥官结算 |
| `lib/ticket-tools.js` | `requireCommander` 报错文案 | 「执行者请用回报回传（STATUS: …）」 | 「执行者请用 `commander_ticket_report`；没有该工具就回传 `STATUS:`」 |
| `agent.js` | `noteLeadHeartbeat` | `recordReport(..., { report:'progress' })`（字段名错，抛错被吞） | `recordReport(..., { status:'progress' })`，并补接线级用例钉住字段名 |
| `lib/attention-surface.js` | 执行者保留清单注释 | 「`commander_ticket_*`（回报用 STATUS 文本）」 | 说明 update=指挥官、report=执行者 |

**空闲误判（另一起独立缺陷）**：

- 位置：`lib/supervisor-rules.js` 规则 8（idle-open-work，~489-511）+ `lib/task-sources.js` 的
  `readMembers()`。
- 现状：`readMembers()` 读失败（慢会话 `listDescendants` 超时 / 服务缺失）返回 `undefined`；
  规则层把它归一化成 `members = null`，而旧代码用 `members === null ? false : ...` 把它当成
  "没有下级在跑"，于是断言"不会有完成通知来叫醒你"——本次会话 17:20:47 就是这么误判的
  （upstreamquota-lead 当时正在跑，17:29 才结束）。
- 修复：规则 8 只在 `members` **是数组**时才判断（`members !== null && ...`）；`null` = 未知，
  **不产出**该提醒（宁可漏一条提醒，也不要说反）。`task-sources` 的 `missing: ['members']` 已
  表达"缺失"，无需再加字段。
- 单元测试：`sources.members` 缺失 → 不产出 idle-open-work；空数组 → 正常产出；
  `running` 行 → 不产出。

## 4. 测试计划（B 部分，全部要能证伪）

**单元 / 接线级**

1. `test/ticket-report-tool.test.mjs`
   - schema：只允许 `ticket/status/summary/question/next_action`；`status` 枚举是**非终态五种**
     （progress/waiting/ready/blocked/failed），`done` / `cancelled` / `dropped` 均不可传；
     `additionalProperties:false` 拒绝多传字段。
   - 角色：delegated 调用成功；commander 调用执行体报错且文案指向 `commander_ticket_update`。
   - 账本：用假 ledger 断言 `recordReport` 拿到的是**根会话 id**，不是子会话 id；
     任务不属于该会话时报错；终态任务返回 note 不抛错。
   - owner：已绑定给别人 → 拒绝；未绑定 → 首次回报绑定；重复回报不再改绑。
   - 根会话解析：根 / 1 层 / 2 层 / 冷祖先 `sessionParents` 兜底 / 成环 / 超深 / 断链（没有父
  会话但不是已知根）/ sessionId 缺失 / header 抛错 → 报错（写路径 fail-closed）。
   - 任务板投影：bridge 抛错/缺失时工具仍成功。
2. `test/attention-surface.test.mjs`：`EXECUTOR_KEEP_TOOLS` 含 `commander_ticket_report`；
   `COMMANDER_KEEP_TOOLS` 不含。
3. `test/supervisor-rules.test.mjs`：新增三态快照用例（见上）。
4. `test/guard-hierarchy.test.mjs` / `test/protocol.test.mjs`：文案断言更新（只断言当前行为，
   不断言"曾经"）。
5. `test/root-session.test.mjs`：根会话解析器的 1 层 / 2 层 / 冷祖先 `sessionParents` 兜底 /
   成环 / 超深 / sessionId 缺失 / header 抛错 → `undefined`（写路径 fail-closed）。
6. `test/plugin.test.mjs`：`commander_ticket_report` 注册带 `when`（执行者 true / 指挥官 false /
   读不到 agent 放行）；小组长 `send_message` 真的落一次 `progress`（钉住 `status` 字段名，
   防 1.65.0 那类"字段名写错被 catch 吞掉"的假绿）。

**真实 Loader E2E（沙箱 web，判定是否真的接线成功）**

1. `devkit_sandbox_create { template:'web', name:'commander-report-e2e' }` +
   `devkit_sandbox_install` 本仓库；
2. `devkit_ui_open` → 切到指挥者模式 → 发一条指令，让模型建一张工单、派一个小组长，
   并要求小组长在任务里调用 `commander_ticket_report` 回报 progress（把原始返回贴出来）；
3. 从沙箱 DSH_HOME 读会话日志与账本 JSON，断言：小组长 `request/header` 工具表含
   `commander_ticket_report`；`tool/call` 有它；`tool/result` 非错误；账本对应任务
   `assignment.report` 与 `lastReportAt` 被写入；任务板投影状态跟进；
4. 反向：指挥官工具表不含该工具（或调用被拒原文）；`done`/`cancelled` 无法通过该工具传入；
5. 反证：把 `EXECUTOR_KEEP_TOOLS` 里的名字去掉重跑 → 小组长调用应变成 unknown tool。

边界：E2E 依赖真实模型，提示词要写成确定性的回归用例；若沙箱模型不可用，退化为
"probe 插件 + preset 装配断言"（但必须明确标注"未做真实调用"）。

## 5. 兼容、风险与回退

- 新工具独立：不影响 `commander_ticket_update` 的既有契约与调用方；未使用它的会话零变化。
- 根会话解析读不到时 **fail-closed**（报错），不 fallback 到"随便找一张工单"。
- owner 未绑定时的"首次回报绑定"是明确取舍：先到先得；但**具体 owner 名下未绑定**时只允许
  同名执行者绑定（防抢绑，已实现），绑定后不同 session 一律拒绝；名字按调用者真名修正。
- CC 变体（`delegationVariant === 'cc'`）：执行者是 Claude Code 会话，没有本工具；
  文案必须保留 "没有该工具就回 STATUS 文本" 的退化说明。
- 回退：可从 `EXECUTOR_KEEP_TOOLS` 摘掉 + 工具定义不注册（一个提交内可回退）。

## 6. 版本与发布

- 版本：`1.96.4` → **`1.97.0`**（新增工具=功能改造档，§2 约定）。
- `CHANGELOG.md` 顶部新增 1.97.0 条目（背景、四层修复、测试与真实回归证据）。
- `README.md`：工具表新增 `commander_ticket_report`，说明"执行者回报、不能结算"；
  更新监督器/心跳描述。
- 跑门禁：`node --test`、`check-plugin-locale`、`check-tool-names`、`check-plugin-release`。
- 提交分类：实现+测试一个提交、文档/版本一个提交（或同一提交，按 §2 与改动同提交）；
  `git tag -a v1.97.0` + push。
- 生效方式：Host 半改动 → **重启 DSH 应用**才生效（会 dispose 正在跑的子代理，重启前确认）；
  不是"刷新页面"。

## 7. 验收判据（可证伪）

1. 真实会话日志里，小组长 `tool/call commander_ticket_report` → `tool/result` 成功，
   账本 `lastReportAt` 更新；此前会误报"尚未回报"的监督器不再要求一个不存在的工具。
2. 把新工具从执行者保留清单移除 → 同一 E2E 必须失败（unknown tool）；恢复后成功。
3. `members: undefined` 时 idle-open-work 不产出"没有下级在跑"；空数组时正常产出。
4. 指挥官调用 `commander_ticket_report` 被拒，文案指向 `commander_ticket_update`。
5. 该工具的 `status` 恰为非终态五种（progress / waiting / ready / blocked / failed）；
   `done` / `cancelled` / `dropped` 直传执行体一律被拒；`dropped` 只作为 STATUS 文本存在，
   由指挥官用 `commander_ticket_update` 结算。
6. 全部既有测试 + 新测试通过；三个静态门禁 + 发版门禁通过。
7. E2E 范围说明（如实）：两轮真实 Loader E2E 在「收紧为五态 / owner 名字修正 / 根解析断链
   保护」之前完成；这三项是语义收紧 + 纯函数重构，不改变 E2E 验证的接线（可见性 / 根会话
   落账 / 投影）。收紧后未重跑真实 E2E，由 `test/ticket-report-tool.test.mjs`、
   `test/plugin.test.mjs`、`test/root-session.test.mjs` 钉住。
