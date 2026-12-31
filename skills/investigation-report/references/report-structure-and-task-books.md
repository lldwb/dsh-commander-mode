# 报告结构与任务书模板

本文件是 `investigation-report` 的参考件：报告章节功能、体例细则，以及指挥官/统筹小组长可直接改写的五阶段任务书与角色 prompt 模板。

## 1. 报告章节与功能（参照用户给的参考报告，但不照抄短板）

| 部分 | 功能 | 必含要素 |
|---|---|---|
| 封面/题名 | 对象 + 限定（例：「某某：一个绑定叙事与一张课件截图的证据考察——兼评截图评论的煽动性」） | 副题限定范围；声明「独立研究性分析，不构成法律意见；普通网民化名处理」 |
| 摘要 | 一段话说清对象、检验的命题、核心发现与边界 | 不出现强于正文的结论；写出「未发现/不能认定」 |
| 关键词 | 4–6 个 | 与主题一致 |
| 关键发现 | 逐条编号的核心结论 | 每条带〔A/B/C〕等级；含反证/限制 |
| 目录 | 条目与正文页码对应 | 程序核对 N/N 一致 |
| 一、对象、问题与方法 | 把用户假设拆成可检验命题；五类信息分开；方法、证据等级与引注规则 | 命题表（H1…）；五类信息；证据等级规则 |
| 二、材料、证据等级与限制 | 一手材料表（形态/校验值/获取方式/能证明什么/不能证明什么）、证据等级硬规则、访问限制表、隐私伦理 | 访问限制必须随报告保留；禁止「未取得」写成「没有」 |
| 三、背景 | 事件锚点、公开可见的叙事簇、官方/权威话语、反证与替代解释 | 个案标签化 vs 具体批评分开 |
| 四、时间线 | 对象/传播线、事件话语线、调查线；伪节点说明 | 不把转载当首发/爆发 |
| 五、证据与样本分析 | 逐项核对用户材料的真实内容与来源 | 样本量透明（如仅 3/176 条可见、非随机） |
| 六、代表性话术/文本解剖 | 逐条文本的语义、修辞、动员形式 | 多义并列、标注不确定 |
| 七、平台与动员机制 | 个体情绪、平台机制、圈层梗、分层评估（a/b/c） | 机制推断标「推断」并给可验证中间步骤 |
| 八、是否存在组织化策划的评估 | 拆成可证伪子命题、直接证据、间接信号、替代解释、结论与置信度 | 无证据就写「公开检索面内未发现直接证据」 |
| 九、法律与社会风险 | 规范框架、逐层认定、升格/降格条件、社会风险、不做什么 | 引法条要核版本与施行日期；不给个人定罪 |
| 十、结论 | 回答「假设是否成立」 | 与证据等级一致；固化限制 |
| 十一、建议 | 分对象（平台/机构/公众/AI/后续研究） | 与证据体量相称，不扩大打击面 |
| 附注 | 体例来源、与参考报告的差异、方法补充 | 说明加密/增补 |
| 参考文献 | 分类：学术、官方通报/司法/权威报道、公开上传件/平台存证/话语样本、法律规范 | S 码全覆盖；来源登记表为唯一对应 |
| 附录 | 脱敏截图与裁切、对话结构、证据矩阵、检索与复现索引 | 图注、来源、脱敏说明；复现路径可达或注明「不在本包」 |

## 2. 引注与写作细则

- 正文引注 `[Sxx]`（严格对应 `source_register.md`）；等级标在关键判断后〔A〕〔B〕〔C〕（可组合 A/B、A（文本）/C（内容））；引文用引号逐字，转述不加引号；省写用方括号标明；翻译标「译自」。
- 句子强度词：`A/官方原文` → 「据……通报/判决」；`B/推断` → 「可能/推断/高度疑似」；`C/未核实` → 「据搜索摘要/尚未核实/仅说明该文本存在」；禁止「显然/无疑/背后有人/果然」这种无证据升格词。
- 法律分析：只作标准评估，不构成法律意见、不针对任何个人定罪；「无一般某罪」要对照具体条文；不把点赞/评论数当刑事门槛。
- 引用 AI 内容：标「分享中的 AI 回答称」，保留「AI 生成，仅供参考」属性；不把分享对话当调查者或已核实来源。
- 隐私：见 `evidence-and-sources.md` §9。
- 长度与结构以用户给的参考报告为基准，但证据/表格/引注更完整时可在附注说明差异；不为凑页数注水，不用空泛议论填充。

## 3. 报告构建流程

1. 先定 `report_build.md` 作为构建源（结构/编号/表/图锚点统一），再生成 Markdown、DOCX、PDF（脚本可复用，如 python-docx + LibreOffice 转换；图片只用脱敏 assets）。
2. 目录/书签/页码由构建脚本按实际分页回填（可能需要两遍构建）；生成后跑程序校验：TOC 页码逐条一致、页脚连续、书签数、表格不溢出、页码域字号统一。
3. 每一轮修订保存 `candidate_vN.*` 与 `QA_candidate_vN.md`（改动项、页映射是否变、自检命令与结果）；自检只写实际跑过的检查。
4. 送审后冻结候选；只有审查 pass 才进入交付收尾（见 `delivery-and-verification.md`）。

## 4. 时间线五叶子与团队任务示例

```text
tree: 调查报告计划
  source-baseline      资料基线（research/source/）         → task-1
  evidence-probe       外部取证（research/evidence/）       → task-2
  draft-report         报告撰写（report/）                  → task-3
  independent-verify   独立核验与风险审查（qa/）             → task-4
  final-delivery       定稿与交付（deliverables/）           → task-5
```

团队任务书首行带 `[task:task-N]`，正文带 `Timeline: tree=<tree>; tasks=<leaf>` 与 `write_scopes`。每条任务映射只写它实际执行的叶子；验收任务映射被验收的那个叶子（按插件映射规则）。

参考写作用域：`research/source`、`research/evidence`、`report`、`qa`（+ `qa/_work`）、`audit`、`deliverables`。同一批文件只让一个 owner 写。

## 5. 任务书模板（可直接改写，首行保留回传预算）

### 5.1 资料基线（task-1，owner project-lead 或其 L2 analyst）

```text
回传预算：最终回复 ≤1500 字符摘要 + 证据路径（细节写文件）。
[task:task-1]；Timeline: tree=<tree>; tasks=source-baseline；写作用域：research/source/（其它只读）
目标：读取用户材料（附件/截图/分享链接/参考报告），产出原始材料基线与参考体例分析。
要求：(1) 逐字转录截图/附件可见文字与界面要素，记录不可辨处，不猜；(2) 分享链接页面为 SPA 壳时记录失败并尝试其公开 API，保存原始响应与转写；(3) 参考报告解析页数/尺寸/字体/元数据/章节功能/引证方式；(4) 记录 SHA-256、访问限制与限制清单；(5) 不得把参考报告观点或 AI 回答当事实。
产物：source_dossier.md、reference_analysis.md、limitations.md、原始副本与裁切证据（research/source/）。
完成：产物落盘且可读回；向 verifier 提交 ready（evidence 填路径+哈希）；等独立审查 pass 后再 complete。不要修改原始文件。
```

### 5.2 外部取证（task-2，project-lead 统筹 + 多条 L2 线）

统筹提示：

```text
[task:task-2]；Timeline: tree=<tree>; tasks=evidence-probe；写作用域：research/evidence/
把取证拆成互不依赖的线并派 L2（每线独立目录、独立证据矩阵与检索日志），最后整合：
- 线 A 对象/来源溯源（如课件出处、归属核实/否证、官方/第三方页面）
- 线 B 叙事与时间线（公开可见话语簇、关键事件、替代解释）
- 线 C 传播链与平台（最早可查公开页、同图比对、平台评论存档）
- 线 D 修辞/文本分析与法律标准（分层判断、法条原文核对）
整合层必须产出：source_register.md（S01–Sxx 唯一引注表）、evidence_matrix.md（核心判断 + 反方/局限 + 证据缺口）、timeline.md（含伪节点）、search_log.md；分线本地编号必须有 id_crosswalk 统一到全局 S/E。
禁止：编造来源、以匿名爆料/AI 回答当事实、只用搜索摘要不标 C、把未打开页面写进证据、漏记访问失败。
```

每条 L2 线至少写清：问题清单、检索策略、必须落盘产物（子报告 + 矩阵/时间线 + search_log + raw）、写作用域子目录、回报路径、停止条件；每次派发前带 `Timeline` 与 `[task]`（如适用）。

### 5.3 初步报告（task-3，project-lead + writer/排版）

```text
[task:task-3]；Timeline: tree=<tree>; tasks=draft-report；写作用域：report/
在基线与证据矩阵完成后，按 <参考体例> 写完整简体中文调查报告并生成 MD/DOCX/PDF。
必须：命题拆解表；五类信息分开；逐句证据等级与 S 码；访问限制表；隐私与名誉处理；反证与替代解释；限制进摘要/结论；不留 TODO/占位/未验证字样。
产出：report.md / report.docx / report.pdf / report_build.md / QA_candidate_vN.md / assets（脱敏图）。
完成：先提交 ready 与产物哈希；未通过独立审查前不得复制 deliverables/。
```

### 5.4 独立核验（task-4，verifier，独立会话，只写 qa/）

两阶段任务书：

```text
[task:task-4]；Timeline: tree=<tree>; tasks=independent-verify；写作用域：qa/（禁止修改 research/、report/、deliverables/）
你是独立质量审查员（verifier），与撰写方不同会话、不参与撰写。
阶段一（现在）：独立原始材料基线。亲自读取用户原始材料/链接/参考报告，记录实际可见内容、访问限制、独立证据路径；产出 qa/independent_baseline.md 与 qa/review_checklist.md（Tier A/B/C 审查清单）；不得查看撰写方 research/ 与 report/；暂不提交 verdict，只 kind=progress。
阶段二（候选稿就绪后）：登记候选哈希与差异；按 review_checklist 做对抗性审查（Tier A 100%、关键外部事实 100%、全部页面逐页渲染与目录页码核对）；逐条给 阻断/应修/建议 + 可定位证据；任何阻断/应修未关 → kind=verdict verdict=fail 并写修复范围（不 complete 任务）；修订后按同一清单定点复验+回归，关闭后 verdict=pass；历史写 qa/review_log.md（追加不覆盖）。
最终交付件到达后再复核：哈希/清单/zip/脱敏独立扫描/与已验收候选差异；给最终 verdict。
```

### 5.5 定稿与交付（task-5，project-lead）

```text
[task:task-5]；Timeline: tree=<tree>; tasks=final-delivery；写作用域：deliverables/（可回改 report/ 做非内容收尾）
只在独立审查 pass 后：冻结验收候选 → 交付目录（主 PDF/DOCX/MD + assets + 证据附件包散件与 zip + 交付说明 + SHA256SUMS.txt）→ 哈希与 zip 校验 → 说明写清同/异与验证状态、限制、如何校验 → 提交 ready（附哈希与清单路径）等 verifier 最终复验；通过后再 complete。
禁止：审查未过就复制交付；声称未验证的检查；交付包残留未脱敏内容或内部角色名。
```

### 5.6 独立审计（可选，auditor，另一个会话，只写 audit/）

```text
[task:task-4]（或指定的验证任务）；Timeline: tree=<tree>; tasks=independent-verify；写作用域：audit/
你是独立审计员，与撰写方、verifier 都不同会话且未参与撰写/审查。任务：审计 verifier 对 <被审任务> 的审查过程是否独立、成体系、有闭环：独立基线时点是否早于撰写方终版；是否有 fail→修订→复验→pass 记录；是否独立核对/纠正自检错误；写作用域是否越界；其 verdict 在审计范围内是否成立。
产出 audit/<topic>_audit.md + 证据/脚本；提交验证任务的 verdict（kind=verdict, verdict=pass|fail）；不 claim/complete 被审任务、不改报告与 qa/。
```

## 6. 派发与回报纪律（与指挥官模式一致）

- 每次 `subagent` / `send_message` 首行写回传预算：「最终回复 ≤1500 字符摘要 + 证据路径，超长写文件给路径」；不得把下级原文粘进上级回复。
- 任务书自包含：目标、材料路径、写作用域、产物清单、验收判据、停止/回报条件、禁止事项。
- 独立工作流并行：ppt/对象溯源、叙事时间线、传播链、修辞法律是不同交付物且写作用域不重叠，可并行；`draft-report` 依赖 `source-baseline`/`evidence-probe` 完成，`independent-verify` 的阶段一可提前启动；`final-delivery` 在审查 pass 后。
- 每轮用 `commander_task_report` 提交 `kind=progress` / `ready` / `verdict` 或 `blocked/failed`，证据含路径与哈希。
