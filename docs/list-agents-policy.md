# `list_agents` / `session_resume_subagents` 拦截的重新评估（1.99.4）

> 问题：分支上限（`maxTeammates` / `maxFanoutPerLead`）生效后，1.80.0/1.73.0 给指挥者加的
> **无条件硬拦**是否还需要、能放宽到什么程度、哪些保护要留、改哪里、怎么验证。
> 结论基于**读运行时源码 + 真机 A/B 实测**，不是推断。

## 一、先把代价模型量清楚（决定能不能放宽的前提）

调用链（读 `app.asar` 里随附包源码确认）：

```
list_agents
  → ctx.subagents.listDescendants(root.id, signal)      dsh-tool-subagent-control
    → for 每个节点: listChildren(node)
      → sessionQuery.observeSession(node)               ← **每个节点读一次会话**
        → 活会话走内存投影（便宜）；冷会话要重放日志（贵）
```

所以代价 ≈ **Σ(每个节点的会话读取成本)**。这解释了两件事：

1. 为什么是 518 秒：325 个节点，其中大量冷子会话要重放日志；
2. 为什么**上限不能直接解禁**：单节点成本与"节点数是否受控"无关，而历史大树的冷日志很大。

## 二、上限解决不了的三件事（这是"仍需拦截"的核心论据）

`maxTeammates=8` / `maxFanoutPerLead=4`（默认）→ 默认树 ≤ 1 + 8 + 32 = **41 个节点**。
但它只约束**新建**：

| # | 漏洞 | 说明 |
|---|---|---|
| 1 | **历史大树不缩** | 额度是**累计口径**（`everCreated`，只增不减，用户 2026-12-07 明确要求）。升级前建过 325 个的会话，那 325 个永远在 catalog 里，`listDescendants` 照样全走一遍 |
| 2 | **用户可调大上限** | 两个键范围都是 0–64。调到 64/64 时理论树 = 1 + 64 + 4096 = **4161 个节点**，比现场的 325 更糟 |
| 3 | **单节点成本与规模无关** | 一个只有 8 个组长的树，某个子会话若日志几十万事件，读取依然慢 |

**结论：上限生效 ≠ 可以解禁。** 判据必须落在**规模**上，而不是"上限是否配置了"。

## 三、放宽到什么程度（已实现，默认关）

判据换成**零 IO 的规模估算**：

```
估算后代数 = createdCount(root) + Σ createdCount(每个下级)
```

`createdCount` / `createdIds` 都是注册表里的 Map 查找（微秒级），**不做任何树遍历**——
这条判据自己绝不能变成要防的慢操作（这正是本插件三次卡死事故的共同病根）。

- **估算 ≤ `LIST_AGENTS_NODE_BUDGET`（40）→ 放行**（默认 8×4 的树正好 40，即"正常配置下的会话"）；
- **估算 > 40 → 仍拒绝**（历史大树、调大上限的会话走快照 + 登记册）。

40 是"默认上限算出来的树规模"，所以规则可以一句话说清：
**树在默认配置容量之内就放行，超了就拦。**

### 一个自己制造的缺陷，以及它教会的事

1.99.4 首次放宽（默认关）后，真机出现：

| 模式 | `list_agents({})` 结果 |
|---|---|
| 标准模式 | ✅ `lead [running] — root agent` |
| 指挥者模式（放行后） | ❌ `Error: Cannot read properties of undefined (reading 'kind')` |

**根因是本插件自己的"放行"分支写错了**：`tools/pre-execute` 是 **waterfall**，运行时
（`dsh-tools/lib/pipeline.js` 的 `prepare`）把它的返回值**直接当决策对象**读：

```js
const gate = await this.ctx.waterfall(carrier, "tools/pre-execute", exec,
  () => Promise.resolve({ kind: "allow" }));   // ← 默认值是 { kind: 'allow' }
...
if (decision.kind === "cancel") ...            // ← 监听器返回 undefined 就在这里炸
```

放行时写 `return undefined` → `decision` 变 undefined → 读 `.kind` 抛错 → 模型看到"工具报错"。
**标准模式正常是因为没有本插件的监听器**（用默认值 `{kind:'allow'}`）。

修法：放行必须 `return next()`（顺带保证下游门禁照常执行、不短路）。1.99.5 起默认开。

**可迁移判据**（比缺陷本身值钱）：
- waterfall 监听器**永远返回契约对象**，不要靠"返回 undefined 表示不干预"——
  先读运行时的消费端代码（`decision.kind`）确认默认值与返回值约定；`next()` 的默认值
  就是那个契约对象，直接借它最稳。
- "标准模式正常、目标模式报错"是**极强的作用域线索**：几乎必然是目标模式独有的监听器/
  过滤器造成的，先怀疑自己注册的那一层。
- 定位手段：`tools/execute`、`tools/post-execute` 探针都没抓到 → 错误在 **pre-execute**；
  把探针包在 `next()` 外面即可拿到栈（注意探针自己别写 `JSON.stringify(x).slice()`——
  `JSON.stringify(undefined)` 是 undefined，会把真异常挡在自己后面，本次就多绕了一轮）。

## 四、哪些保护必须保留

| 保护 | 保留？ | 理由 |
|---|---|---|
| `session_resume_subagents` 硬拦 | **保留，且不随开关放宽** | 它不仅遍历，还会**恢复 agent**（有副作用）；实测 p50 530 秒 / max 1279 秒，是本组里最贵的 |
| `wait_agent` 整链硬禁 | **保留** | 用户 2026-11-11 的硬要求，与本次评估无关 |
| `team_task_update reassign` 硬拦 | **保留** | 要把 owner 名字解析成 session id（同一病根），且 `commander_ticket_update` 已覆盖该需求 |
| 「不许用轮询代替等待」 | **保留** | 针对的是**反复查**，与"能否查一次"正交（提示词里本来就是"看一次"） |
| 缓存快照（`renderLeadSnapshot`） | **保留，且永久保留** | 它是拒绝时的**兜底信息**；实测毫秒级，且是 `list_agents` 的能力等价物（指挥者要的就是 L1 小组长） |
| 后台快照的全树遍历 | **改为受同一预算保护**（本次新增） | `refreshTeamMembers` 每 15 秒跑一次 `listDescendants`，大树会话上同样贵；超预算改走**单次** `observeSession(root)`（只读直属下级，快照本来只显示这一层） |

## 五、改在哪里

| 位置 | 改动 |
|---|---|
| `agent.js` 的 `tools/pre-execute`（`list_agents` 分支） | 无条件 deny → **按估算规模判定**；开关关着时保持原行为与原文案 |
| `agent.js` 的 `refreshTeamMembers` / 新增 `readDirectChildrenCatalog` | 后台刷新按同一预算降级为单次 `observeSession` |
| `lib/branch-limits.js` | 新增 `estimateSubtreeSize()`（纯函数、零 IO）、`LIST_AGENTS_NODE_BUDGET = 40`、注册表 `createdIds()` |
| `lib/config.js` | 新增 `relaxListAgents`（默认 false，**不 volatile**）；修正「默认值 8 → 16」的**注释漂移** |
| `test/25-list-agents-budget.test.mjs` | 8 条：估算口径、预算边界、**估算器零 IO**、以及两条**防回退**的接线断言 |

## 六、怎么验证（缺一不可）

1. **离线**：`node --test`（本次 1343/1343）。重点看
   `25-list-agents-budget`——它断言估算器**只**调 `createdCount`/`createdIds`，
   没有偷偷走 `listDescendants`（否则判据自己变成慢操作）。
2. **接线级（防回退）**：同文件的断言要求拒绝分支出现在
   `estimate.total <= LIST_AGENTS_NODE_BUDGET` **之后**、且放行必须是 `return undefined`。
   谁把它改回无条件 deny，这条会红。
3. **真机 A/B（必做，本次已做）**：
   - 开关 **关**（默认）→ 指挥者调 `list_agents` 得到拒绝 + 快照 = **与 1.99.3 一致**；
   - `session_resume_subagents` → 始终拒绝；
   - 开关 **开** → 出现上述 `reading 'kind'` 缺陷，**这正是默认关闭的依据**。
4. **超预算路径**：造一个估算 > 40 的会话（把 `maxTeammates` 调到 64 再建，或复用一个历史大树会话），
   确认拒绝文案里的**估算数是真的**（不是写死 325）。
5. **后台快照降级**：在超预算会话里观察快照仍能刷新（走单次 `observeSession`），
   且不再每 15 秒跑一次全树遍历。

## 七、遗留

- `LIST_AGENTS_NODE_BUDGET = 40` 与默认上限 8×4 是**耦合**的。若将来默认上限变化，
  预算要同步（测试里已有一条断言钉住 40，会逼着改的人一起想）。
