# 调研方法论证据映射（第二阶段：皇汉思潮现状调查报告 / 《转型的温差》）

- 用途：与第一轮 `docs/research-methodology-evidence.md`（源：`session-1177b69a-…` / `wu-da-investigation`）逐条对照，供补全 `dsh-commander-mode` 的 `investigation-report` 技能；标注本阶段**新增/升级**的做法与可回查证据。
- 源材料：根会话 `session-fe39cb9a-379e-4013-8793-351b8bbc4bac`（896 事件 / 86 工具调用 / 38 回合 / 684 分钟，标题《皇汉思潮现状调查报告》）；4 位 L1 小组长 `27ee8b49`（reference-lead）/`7e65526b`（content-lead）/`96c9b5d7`（production-lead）/`0fbd2999`（verifier-lead）；15 位 L2（共 19 个子会话）；时间线树 `tree-32f34da59b713ca6`。
- 产物目录：`C:\Users\32471\Documents\deepseek-harness\ungrouped\report-work\`（内部工作区）与 `…\deliverables\皇汉思潮式调查报告\`（公开交付，子目录）；下文相对路径均以 `ungrouped\` 为根。
- 标注约定：`[seq n]` = 根会话日志事件序号（`session_grep` / `session_read` 可查）；`[文件:行]` = 可回查行号。
- 收尾事实：根会话项目在 `seq 864` 交付回复处收尾；`seq 872` 是用户另发的“顺灵”白板截图 +「这个不太对啊」，随后 turn 以 `aborted(user)` 结束（`seq 884`），与报告无关，不计入本案例（用户 2027-01-01 说明「这个不太对啊」系输入错误）。

## 一、项目编排：四线并行 + 12 个时间线任务 + 8 张团队任务

- 启动：`seq 31` 起时间线树（`tree-32f34da59b713ca6`，标题「皇汉思潮式调查报告」）；`seq 38` 建 12 个时间线节点。
- 团队任务：`seq 45–56` 建 `task-1…task-4`；`seq 143` 增 `task-5`；`seq 214` 增 `task-6`；`seq 487` 增 `task-7`；`seq 747` 增 `task-8`。
- 并行开工：`seq 75–79` 同一轮把 4 位 L1 同时派出（reference / content / production / verifier），互不等待。
- 时间线 12 节点（`seq 841` 最终树）：`report`（根）、`source-baseline`、`ref-spec`、`content-framework`、`evidence-probe`、`draft-report`、`independent-verify`、`acceptance-baseline`、`final-delivery`、`render-toolchain`、`build-final`、`deliver-final`。
- 机器映射写在任务描述的 `Timeline: tree=tree-32f34da59b713ca6; tasks=<leaf>`：`task-1→ref-spec`、`task-2→content-framework`、`task-3→render-toolchain`、`task-4→acceptance-baseline`、`task-5→evidence-probe`、`task-6→draft-report`、`task-7→build-final`、`task-8→deliver-final`（`seq 45/47/143…`）。
- 四个目录 = 四条写作用域（任务书首段即声明）：
  - `report-work/ref/`：12 个文件（reference-analysis / content-analysis / layout-analysis / layout-data.json / reference-text.txt / per-page-structure / source_dossier / limitations / 转录审计 / pages/）。
  - `report-work/content/`：topic-framework / sources / factcheck-risk / source-baseline + `evidence/{source_register,evidence_matrix,timeline,search_log,limitations,raw/}` + `research/` 三条分线笔记。
  - `report-work/production/`：build_report.py / reportlib / verify_report.py / lead_audit.py / check_writer_md.py / writer-contract.md / docx-route / final-build / final-candidate / final-delivery。
  - `report-work/verification/`：independent_baseline / acceptance-checklist / review_log / final-verification-report-v1..v3 / final-deliverables-verification-report / tools / reviews/final / audit。
- 角色（4 L1 下 15 L2）：
  - reference-lead：content-analyst（`76e0638a`）、layout-analyst（`4155024a`）、ref-reviewer（`8eafa20b`）。
  - content-lead：3 位 analyst（`43af73c3` 宏观、`6a57ce87` AI/青年、`2547ad7d` 框架治理）+ writer（`4736a212`）。
  - production-lead：alt-routes（`22cc40cb`）、engineer-render（`8597a36e`）、engineer-docx（`15502b4f`）、reviewer（`ac0aa283`）。
  - verifier-lead：baseline-auditor（`86c6957e`）、content-reviewer（`dd165279`）、draft-reviewer（`931b8d24`）、final-package-auditor（`79cd40cb`）。
- 衔接顺序：`reference-analysis.md` → content 的 `topic-framework.md`/`sources.md` → production `writer-contract.md` + `check_writer_md.py` → `draft/candidate_v1.md`（46,154 B / `898daa01…b6b7f`）→ `final-candidate/` v3 → `task-8` 发布到子目录。
- 内容侧页数收敛：25 页 → 23 页（`candidate-page-budget.md`；`draft-review.md` R3）；S-01 达标带 17–24，目标 ≤24、建议 23。
- 协作痕迹：`timeline_tasks` 在每阶段结束落 note（`seq 301/459/282/746` 等）；`team_task` 含权限流转——verifier 提交 `task-7` 的 verdict 后持有 owner，production 无法 claim，lead 让 verifier 释放（rev5，pending）再由 production claim（`seq 635/655`）。
- 由此得到教训：verdict 提交者不应占有修订任务 owner；提交 verdict 与执行修订必须是可转移的两权。

## 二、参照物解析（reference-lead）：从「体例参考」升级为独立可量测工作线

- 三角色分工（各 L2 首条任务书，子会话 `76e0638a/4155024a/8eafa20b`）：
  - content-analyst 只写 `reference-text.txt` + `content-analysis.md`。
  - layout-analyst 只写 `layout-analysis.md` / `per-page-structure.md` / `layout-data.json` / `pages/` / `tools/`。
  - ref-reviewer 只写 `review-report.md` 与 `_tmp/ref-review/`，不实现、不改被审对象。
  - lead 整合 `reference-analysis.md`（133,320 B / SHA-256 `e463be8f…c967b0d`）。
- 体裁与写作目的（`reference-analysis.md:59-75`）：判为「论文体（学术论文格式）的政策/舆情研究型分析报告」，非问卷调查报告、非新闻评论。
- 骨架：标题+摘要+关键词（p1）→点线目录（p2–p3）→十章编号正文（p4–p17）→十、附注（p17）→主要参考文献（p18–p20）；无独立封面、0 图/0 表/0 照片/0 页眉页脚线。
- 版式实测（`reference-analysis.md:402-540`）：
  - 页面：A4 20 页 595.3×841.9 pt；单栏；左右边距 90 pt；版心 x 90.0–505.3、顶 72 pt；无页眉/页脚线。
  - 正文：SimSun 12 pt + 西文 Times New Roman 12 pt；行距固定 20 pt；首行缩进 24 pt；两端对齐。
  - 标题：SimHei 18 / 15.95 / 14.05 / 12 pt；主标题 18 pt 居中；“摘 要”“目 录”“主要参考文献”15.95 pt 居中；章题 15.95 左对齐（仅参考文献居中）；节题 14.05。
  - 页码：Calibri 9 pt 底部居中（基线 790.13；1–20 全有，含首页/目录/文献页）。
  - 目录：36 条、2 页，L1/L2/L3 缩进 24 pt/级，点线为 TNR U+002E 共 3,141 个，右对齐 x=505.32，36/36 页码正确。
  - 书签 39（11/23/5）；bullet 为 SymbolMT 9.95 pt 共 12 项（7+4+1）；文字全黑、0 彩色。
  - 绘图 1,007 个＝966 浅灰条 #E4E4E7 + 41 白底；框线 0.24 pt；44 个外层流块框 + 20 个 bullet 内框（推断为模板/生成器痕迹）。
- 分析框架（`:222-290`）：把原文**明文的框架**逐条带原句+页码抽出——两次转向；三样历史资源；3.4 五段式；破圈四步；三层成因「素材/需求/引子」；放大器三段「算法/情感/圈层」；治理五层面+时滞；堵与破；三条式结论；不确定性声明。
- 同时分三栏区分「明文」「本报告归纳【推断】」「不可判定」，并归纳 9 条论证套路：主题句—展开—收束、概念史溯源、原初语境反证、分层归因、反例对照、证据分级、政策语言转译等（`:264-275`）。
- 三清单（`:662-724`）：
  - **M1–M14 必须复刻**：体裁判定；20 页±2/体量；8 实质章+结论+附注+分类文献；首页无封面；目录点线页码；正文 12pt/20pt/24pt；标题体系；A4 边距；页码格式；纯文字与列表；附注/文献；黑白；引注纪律；克制语气。
  - **A1–A19 可适配**：选题章名；灰框可选；字体替代/字号取整；页数字数微调；3.4 式深挖；目录是否列参考文献分类；附注回指数；引号形态；目录超链接；数据表；封面/作者；文献一一对应；列表换行；问号感叹号；段前后；点线实现等。
  - **N1–N14 不要照搬**：原文具体内容；整套浅灰框生成痕迹；元数据「宋先生」；未完成著录「原刊出处待补」；印刷目录漏列参考分类；无署名；把附注当脚注；额外装饰；默认 Word 样式；字号混写；注水凑页；含空白字符数虚高；原文未核实判断。
- 对终稿验收的约束：
  - verifier-lead 在**未读 ref/content/production 分析稿**下独立搭 `acceptance-checklist.md` v1.2（88,795 B / `EA274363…3DE8`），把参照实测转成 S/C/L/F 阈值。
  - 阈值：`S-01 页数 17–24`、`S-02 汉字 8,800–12,000`、`S-03 一级章 8–11`、`S-04 二级节 14–24`、`S-06 摘要 250–400`、`S-12 文献 20–40 条/2–4 类`、`S-14` A≥20/B≥12/C≥8 三指标、`L-01…L-20` 版式项，逐条规定核验方法。
  - S-01 的下沿/上沿来自参照 20 页±「类似而非复刻」：23 页终稿在 17–24 内（报告结构达标带），23≠参照 20 必须如实列为已知差异（`交付说明.md §6`、`10_自检与独立验收摘要.md §3.5`）。
  - 灰框口径经 lead 拍板「保留第 1 页摘要块/关键词块两个块级浅灰框，正文/列表/文献不复制」，由 verifier 独立核对后写入 `L-03/L-13`（`review_log.md B-00d`）。
- 独立复核（`ref/review-report.md`）：
  - 13 项验收判据逐条给独立值（一页纸摘要/体裁目的读者/章节目录/逐节篇幅/框架明文-推断/语气修辞/概念定义/引注数据/版式精测/逐页结构/三清单/全文文本无缺页/代表页 PNG）。
  - 初审 9 项（p2 层级错、16,452 分解错、人称/标点、316 字/破折号、附注占位、150dpi 像素 1240→1241、占比旧值、小节号重复、raw 计数）9/9 关闭。
  - 冻结 19/19 哈希实算一致；残留 4 条非阻断校对建议。
  - 另做只读副本 + 21 个 raw-text + 20 页转录审计（483 视觉行，unreadable=0）+ 12 角色页/20 全页/8 crop/联系表。
  - 意义：参考解析产物也要冻结 + 独立复验，而不是只有最终报告被审。

## 三、内部工作区与公开交付分离（派生件，不是拷贝）

- 内部（`report-work/`）一律不进公开包：
  - 底账与 raw：47–49 件原始抓取（含 HTML/PDF 与件内索引/捕获日志/组合哈希）。
  - 三条 research 笔记：macro 89,759 B / labor 91,510 B / frame 134,105 B。
  - candidate_v1 与 review/QA 稿、构建脚本/渲染图/冻结快照与全部审查报告。
- 公开（`deliverables/皇汉思潮式调查报告/`，递归 20 文件 + 3 目录）：
  - 主件：PDF 428,428 B / DOCX 59,574 B / MD 46,154 B；`交付说明.md` 9,351 B；`SHA256SUMS.txt` 1,990 B；`证据附件包_v1.0.zip` 461,638 B。
  - `证据附件包/`：13 md + 1 张脱敏 PNG。13 md = `00_README`、`01_证据矩阵`、`02_S码来源登记`、`03_时间线`、`04_检索日志`、`05_资料基线_公开版`、`06_参照体例分析`、`07_限制清单`、`08_脱敏对话转录`、`10_自检与独立验收摘要` + `09_分线报告/{宏观与旧产业,AI与青年就业,参照框架与治理}_分线报告.md`（89,476 / 91,313 / 133,484 B）。
- 公开版是**重写/脱敏派生**而非内部件原样：
  - `06`（126,383 B / 791 行；内部 133,320 B / 829 行）删除个人署名「宋先生」与 UTF-16BE 字节（改「个人署名，已隐去」）；§0/§2.9/§3.11 改中性标题；§7 从内部交付物/复算命令清单重写为「复算说明与证据留存」（工具/角色/路径/`临时核对`/`review-report.md`/`commander_task_report` 全去）。
  - `05` 重写为「资料基线_公开版」：发言者 A/B、群友甲/乙/丙；删除网名/头像/等级/领导人姓名原句；不明「他」指谁；U-01–U-11 不可确认清单；§六/U-08 写「『那套分析框架』未提供，本报告重建，不冒充」。
  - `01/02/03/04/07` 同步清理内部角色/路径/验收史；`10` 中性化且删除 fail/R3/D 编号/基线哈希（`review_log.md R-03`；`final-verification-report-v2.md §2`）。
- 公开包边界：仅 13 md + 1 PNG；无原始截图/放大件/raw 抓取/第三方完整 PDF/内部 QA。`00_README.md §3` 五条脱敏规则 + §3.3 内部称呼中性化；`交付说明.md §3` 公开包边界；`04`/`07` 等把 raw 行话统一为「原始存档/内部底稿」。原图 `chat-image-371x1143.png`（99,452 B / `814f694d…`）仅内部留存。
- 交付落位：
  - 报告放 `deliverables/皇汉思潮式调查报告/` 专属子目录；`deliverables/` 根恰 4 项（本报告子目录 + `收款单_广州立善/` + 2 个既有 md）。
  - 既有 3 个无关文件字节/SHA/mtime 原样未动、未进子目录/SHA/zip/README；deliverables 总 23 文件 = 20+3（`final-deliverables-verification-report.md §3`）。

## 四、多轮独立复验 + 每线独立 auditor（pass 条件固定 0 阻断 / 0 应修）

- 每一线都有**另一会话**的审查/审计者，而非只在终稿设一位 verifier：
  - 参照解析 → ref-reviewer（13 判据 + 9 初审）。
  - 排版工具链 → reviewer（首轮 fail 后复验；D05 时间依赖修复 R7 pass）。
  - 内容框架/取证 → content-reviewer（3 轮：首轮 CR-01..07 应修 + CR-08..16 建议；二轮新增 CR-17..19 判 fail；R3 pass：task-2/task-5 均 0 阻断 0 应修）。
  - 候选 Markdown → draft-reviewer（D-00 冻结阻断 + D-01..D-13 应修 + 4 建议；R3 对 `898daa01…b6b7f` pass）。
  - 验收基线 → baseline-auditor（首轮 17 应修 + 建议，终态 BA-01..18 全关、21/21 PASS，`audit/baseline-audit.md §9`）。
  - 终包 → final-package-auditor（每轮独立复扫/还原哈希）。
- task-7 的三轮（`review_log.md R-02..R-04`；`verification/final-verification-report*.md`）：
  - 第一轮（02:08–02:38，候选 v1 20 文件）：**fail，0 阻断 / 6 应修 / 4 建议**。主 PDF/DOCX/MD + 冻结/完整性全部通过；失败全在公开附件与口径：
    - P-01「宋先生」7 处 + UTF-16BE；
    - P-02 内部角色/工具/路径/raw 残留（06/02/04/07/03）；
    - P-03 `09/参照框架` 8 处「安然」；
    - P-04 `10` 内部验收 fail 史/R3/D-xx/基线哈希；
    - P-05 `10` 字数口径（正文实为 9,232，10,261=正文+文献 1,029）；
    - P-06 `01` 未勾选待办 + 内部指令；
    - P-07–P-10 建议（NIFD 半截 URL、18.3% 限定、工作稿 `[ ]`/病句/本地编号、README 大小表）。
    - `final-package-auditor` 同步出 `package-audit.md`（60,093 B / `B57E0A5F…`）确认。
  - 第二轮（02:51–03:05，v2）：**fail，0 阻断 / 1 应修 / P2-02 建议**。
    - P-01…P-06 全关、P-07…P-10 已处理；主三件/PNG/08 哈希未变，继承第一轮技术结论；15 改 5 未变。
    - 新发现 P2-01：`09_分线报告/AI与青年就业_分线报告.md` L122 英文引文 `cognitive-task-oriented jobs` 被公开脱敏替换成 `cognitive-阶段oriented jobs`（内部底账 `content/research/labor-ai-evidence.md` L120 为原词；`sanitize_public.py:132-133` 的 `("task-","阶段")` 全局替换误伤）。
    - 由 auditor 的「中文字符紧邻拉丁字母」专项扫描检出（此前两轮漏报，v1 已存在）。
    - P2-02 措辞级：06 `reference-analysis` 悬空引用、06「被禁链路」、`limitations`×2、英文线名、`07` 嵌套括号、命名略异、`09/宏观`「会话时区」等。
    - `package-audit-v2.md`（34,746 B / `02695F22…`）同判。
  - 第三轮（03:09–03:11，v3）：**pass，0 阻断 / 0 应修 / 建议级 P2-02 遗留**。
    - 只改 P2-01 一词（`阶段` 6 B → `task-` 5 B，净 −1 B，91,314→91,313 B / `3533e306…e46fdf`），与内部底账逐字相等；全包「中英紧邻误伤」扫描 0。
    - v2→v3 仅 3 件变（09/AI、zip、SHA256SUMS），17 件字节+sha+mtime 全同。
    - auditor `package-audit-v3.md`（3,063 B）用反向替换还原 SHA=`2f784190…` 证明仅一词变化。
  - task-8（03:19–03:24，发布后复核）：**pass，0 阻断 / 0 应修 / 无新增建议**；`package-audit-task8.md`（4,083 B）同期确认；主三件/交付说明/zip/SHA/PNG 与 v3 一致故继承全部结论。
- 验收基线的自审计（升级）：
  - baseline-auditor 逐条复算参照数字（`audit/baseline-audit.md`），检出 17 项应修（S-08 档位不闭合、S-09 叶节口径、S-10 公式、S-14 与 §2.4 冲突、C-12/C-14、L-03/L-18/F-07、verify_pdf 能力边界、C-11 比对域、灰框计数、参照事实等）。
  - 冻结 v1.2 后才用于终验（`review_log.md B-00…B-00e`）；「阈值不得在终验前临时放宽；要调须指挥官书面同意并记入 review_log」。
- 冻结纪律：draft-reviewer 在审阅期两次发现候选被改写（48,906→47,887→47,076 B）→ **D-00 阻断（冻结对象失效）**，成为「审阅期不得改稿」的反例（`draft-review.md §5.0`）；R3 重新冻结后 pass。

## 五、冻结链与交付包校验（字节级）

- 冻结文件：
  - `report-work/production/final-build/final-freeze-v3.tsv` 与 `final-delivery/published-freeze-v3.tsv` 均 3,223 B / SHA-256 `c75667f1…b2ef9f`、**逐字节相同**（21 行=表头+20 文件；5 列 `relative_path / size_bytes / sha256 / mtime_ns / mtime_iso`）。
  - 发布后重新扫描子目录生成的 `published-freeze-v3.tsv` 与 v3 冻结一致；verifier 的 4 列起止快照（2,634 B / `f10c590e…`，无 mtime_iso 列）20 行与冻结逐项相等；auditor 独立快照（03:20:25.383→03:21:37.619）同 3,223 B 哈希。
- 起止一致（20/20 bytes+SHA-256+mtime_ns）：v1 02:08:39→02:30:08；v2 02:51:32→03:05:11；v3 03:09:48.695→03:11:19.548；task-8 03:19:38.223→03:22:39.718（03:23 复算仍一致）；`changed=[] missing=[] extra=[]`。
- 完整性：
  - `SHA256SUMS.txt` 19 条（20−自身）逐条实算 **19/19**、UTF-8 无 BOM、LF、相对路径无 `..`。
  - `证据附件包_v1.0.zip` **14 条目** `testzip()=None`、与散件 14/14 字节+SHA 一致。
  - `00_README.md` 大小表 14/14 精确；13 md + `交付说明` 可 UTF-8 解码、无 BOM/CRLF/NUL/U+FFFD。
  - 子目录恰 20 文件 + 3 目录，无隐藏/临时/零字节；根 3 个既有文件不受影响。
- 不可变件与版本差异：
  - 主 PDF `61cab8e6…7f57296`（428,428 B）、DOCX `f23931ab…a5339e`（59,574 B）、MD `898daa01…b6b7f`（46,154 B）三轮全同。
  - v2 只变 15 件；v3 只变 3 件（`09/AI` 91,313 B `3533e306…e46fdf`、zip 461,638 B `0b6dbc9c…0f82f8`、SHA 1,990 B `b9dbf624…18ac6b`），其余 17 件含主三件/PNG/08/交付说明/README 全同。
  - **「哈希不变 → 继承上轮技术结论；哈希变化 → 只重跑变动项与受影响回归」**写成复验协议（v2/v3 报告 §5/§8）。
- 字节级发布：
  - `task-8` 以 v3 冻结 20 文件为唯一来源，`publish_task8.py` 复制 → `relocate_task8.py` 同卷移动到 `deliverables/皇汉思潮式调查报告/`（保留字节与 mtime）。
  - `verify_published_task8.py` 复核 20/20 与 v3 一致、SHA 19/19、zip 14/14、README 14/14；发布记录/日志只写 `report-work/production/final-delivery/`（不进公开包）。
- 三件一致与呈现（`final-verification-report.md §3/§4/§6`、`final_verify.log` 27/27 PASS）：
  - PDF 23 页 A4、PDF 1.7、pdf_inspect 0 error/0 warning、11 字体子集全嵌。
  - 目录 **36 条**（H1 12 含关键发现/主要参考文献 + H2 24）**36/36 印刷页码=标题实际页=书签页**；书签 **39**（12+27，无三级；附录说明二级 p18；首条关键发现 p4）。
  - 页脚 **1..23** 居中 Calibri 9pt；灰框仅 p1 两块 #E4E4E7 0.25pt。
  - 三件正文归一化 **EQUAL**（PDF 16,381 / DOCX 16,379 / MD 16,379，0 opcodes）；官方 `document_convert` 重转 DOCX→PDF 23 页、全文归一 16,911=16,911。
  - DOCX 两遍静态目录（先转取标题实际页→写静态目录→再转确认页码稳定）；`docx_inspect` 0 error / 1 预期 warning（只排单页码、无 NUMPAGES；PAGE 域完整、9pt、updateFields=true）。
  - 23/23 页逐页目视：production 侧 **150 dpi（1241×1754）**渲染自检；verifier 侧官方 `document_render` 110 dpi（910×1287）逐页复核，无缺字/溢出/空白；参考文献左对齐修正后 p19–p23 复核。
  - 元数据 Title=题名、Author 空、日期为构建时刻；卫生扫描 0（内部角色/路径/TODO/占位/昵称/领导人姓名/`cognitive-阶段` 等）；`[Sxx]` 正文 174 处、总 214 处、40 个唯一来源、40 条文献 3 类。
- 口径诚实：
  - `交付说明.md` 所有可复算数字与实测一致，「全量脱敏」在修订后成立；终验状态写「按验收基线执行、以独立验收记录为准 / 不替代独立终验结论」，未虚称通过（`final-verification-report.md §7.4` 逐项表）。
  - `10` 写「终稿最终独立验收尚未完成」，公开摘要刻意不冒充独立 verdict。
  - P-05 的「正文 9,232 不含摘要与文献；含文献 10,261；全文 11,110」三口径在 `交付说明` 与 `10` 统一后才关闭。

## 六、不应照抄 / 风险与边界

- **过程成本不是标准**：根会话 684 分钟 / 38 回合 / 896 事件 / 86 次工具调用；4 L1 分别 55/304/428/427 分钟（947/2,843/4,132/3,276 事件）；L2 15 位、总计 19 个子会话。该规模换来「多线并行+多层独立审查」的可靠性，但不应写成工期/人数承诺（不估算人日）；小型报告可合并到 2–3 条线，但审查独立性、冻结、哈希继承不可省。
- **「不冒充原作者私有框架」**：用户未给「那套分析框架」的原文/定义；报告在 `一、研究对象与材料说明`、`十、附注四`、`05 §六 U-08`、`07 L-05`、`01 E26`、`08` 同时写「由参照体例与对话重建，不冒充任何原有框架」；禁止写「按发言者 B 的框架」。这是对第一轮 `M17` 的补强（「重建声明」而非暗示继承）。
- **脱敏误伤逐字引文**：全局 `task-`→`阶段` 命中了 IMF 英文直引 `cognitive-task-oriented jobs`（`sanitize_public.py:132-133`）；修复链：内部底账逐字回核（`labor-ai-evidence.md` L120）→公开版 09/AI L122 改回→重打 zip/重算 SHA/README→重新冻结→定点复验。
  - 正确做法：替换规则只作用于受控字段/文件名/角色称谓（词边界 + 清单白名单），逐字引文以内部底账为准做 100% 逐字校验；公开扫描加「中文字符紧邻拉丁字母」与英文引文白名单；误伤修复后把映射反写回避（`rework_public.py` 已加回改映射）。
- **本案专名不进通用技能**：皇汉思潮、转型的温差、武大/女拳（第一轮案例）、安然/安然的尾巴、宋先生、知识杂烩/陆沧海/KAINGER/Ekko、NIFD UUID、148 万亿/5.7%、16.7% 等事实与数字，只能作本案例说明；脱敏词表、人名、URL、页数/字数实测值不写成通用常量。
- **参照物细节的边界**：20 页/36 目录/39 书签/浅灰框 0.24pt/#E4E4E7/SimSun 12pt 等是「该参照 PDF」的实测，不是所有调查报告的标准；通用技能应给「先实测→写阈值→再验收」的方法而非复制数字。灰框归属是**指挥官拍板的口径**，技能要写明该决策必须记录（review_log）且执行方不得据此扩到正文/列表/文献。
- **公共脱敏的残留范围**：P2-02 在 v3 故意不修（避免为措辞级再次扩大差异、再冻结），交付时随字节保留；这是「建议级不阻断」的边界样本，但说明「公开包措辞级瑕疵可接受」不等于不必扫描，只是升级需重新冻结+复验。
- **验收数字要自己算**：verifier 预估 v3 的 `09/AI` 为 91,316 B，实际 91,313 B（`阶段` 6B→`task-` 5B 净 −1）；哈希/字节以实测为准，预估只能作校验预期（`rework-report-v3.md`；`final-verification-report-v3.md §2`）。
- **工具/坐标坑**：通用 `verify_pdf.py` 沿用参照自顶向下的坐标，而交付 PDF 坐标自下而上（页脚 y≈52、正文顶 y≈748），footer/bounds 段对成品失效，须改用适配脚本 `final_pdf_check.py` 并在报告注明（`final-verification-report.md §3、§11`）；`docx-route` 的灰框 `w:pBdr space=4/2pt` 会让框宽变 419.6 vs 415.79，需调 space=0 或书面豁免（`toolchain-plan.md §4.4`）。
- **项目收尾**：根会话 `seq 864` 的交付回复后，`seq 872` 用户另发白板截图 +「这个不太对啊」属无关新问题且被 `aborted(user)`（用户后来说明是输入错误），报告不据此修改；`session_overview` 的标题在 `seq 880` 被改成「皇汉思潮现状调查报告」，不能回推为需求变更。

## 七、相对第一轮 investigation-report 应新增/改写的条目清单

格式：N# + 判据 + 落点（SKILL.md / references 文件名）。

- N1 **参照解析独立成线，配三清单与三角色**：内容分析/版式实测/独立 reviewer 分写；交付物给出「必须复刻 M / 可适配 A / 不要照搬 N」三清单，每条带实测值与证据。→ SKILL.md §1、references/report-structure-and-task-books.md。
- N2 **参照实测→可量测验收阈值**：S-01…S-15、L-01…L-20、C-01…C-15、F-01…F-13；阈值是「类似而非复刻」的容许带，写清「不得终验前临时放宽，要调须书面同意并记 review_log」。→ references/review-and-audit.md、references/report-structure-and-task-books.md。
- N3 **页数/体量差异如实列出**（本案 23 页 vs 参照 20 页）：最终在阈值内且 `交付说明`/`10` 列已知差异；不硬凑参照页数，也不因不等于参照而扣分。→ references/delivery-and-verification.md。
- N4 **生成器痕迹处理**：浅灰框整套「按行分格」默认不照搬；只在指挥官拍板保留摘要/关键词两个块级框并记录，正文/列表/文献/目录不得加框。→ references/report-structure-and-task-books.md。
- N5 **写作输入契约 + 自检器**：`writer-contract.md` 固定结构（单行题名、关键发现无编号 H1 在目录后、H2 含附录说明、手写附注、S 码文献、H1/H2 计数、0 图 0 表）与 `check_writer_md.py`（ERROR/WARN 清单）；唯一 Markdown 源。→ references/report-structure-and-task-books.md、references/delivery-and-verification.md。
- N6 **框架迁移与重建声明**：至少 2 个命名框架在摘要/正文/结论同名贯穿；借鉴参照「分层归因/溯源/时滞/反证」须显式写明改写关系；未提供的「那套框架」只能重建、不冒充、不写「按某人框架」。→ references/report-structure-and-task-books.md、references/evidence-and-sources.md。
- N7 **可迁移分析动作清单**：去本质化先界定、原初语境对照/反证、分层归因、载体/触发、时滞与「堵/破」、附注处理口径争议、证据强度分层。→ references/evidence-and-sources.md。
- N8 **每条线都要 L2 独立审查/审计**：ref-reviewer、toolchain reviewer、content-reviewer、draft-reviewer、baseline-auditor、final-package-auditor；审查者只写自有目录、不改被审对象、不代提交 verdict。→ SKILL.md §4、references/review-and-audit.md。
- N9 **验收基线本身独立审计**：baseline-auditor 检查阈值闭合/口径冲突/工具能力边界/参照事实；审计发现逐条编号并在 review_log 关闭后才能用于终验（本案 BA-01..18）。→ references/review-and-audit.md。
- N10 **审阅期冻结纪律**：候选在审查期间被改写 = 阻断（冻结对象失效）；送审前后各算一次哈希，任何 diff 都记为 D-00/重冻结并重审。→ references/review-and-audit.md。
- N11 **多轮复验 + 哈希继承**：每轮登记改动/未变；哈希未变继承上轮技术验收，哈希变化只重跑变动项+回归；最小修订范围写死；v2→v3 仅一词也要给字节差。→ references/review-and-audit.md、references/delivery-and-verification.md。
- N12 **冻结清单 5 列 TSV（path/bytes/SHA-256/mtime_ns/mtime_iso）+ 起止快照**：生产冻结、verifier 快照、auditor 快照、发布后重扫；发布后重扫清单须与终验冻结逐字节相同（本案 3,223 B / `c75667f1…`）。→ references/delivery-and-verification.md。
- N13 **字节级发布**：以通过件为唯一来源，`copy2`/同卷移动保 mtime，发布位置复算；报告放专属子目录；根目录无关既有文件不动、不混入、不进 SHA/zip/README（本案 23=20+3）。→ references/delivery-and-verification.md、SKILL.md §5。
- N14 **三套完整性口径同时实算**：SHA256SUMS 19/19（除自身全部）、zip 14 条 testzip+与散件 14/14、README 大小表 14/14；清单覆盖无缺无多无未列；编码 UTF-8 无 BOM/LF。→ references/delivery-and-verification.md。
- N15 **三件一致双路线**：PDF↔DOCX↔MD 归一化 100%；DOCX 经官方 `document_convert` 重转 PDF 与成品文本逐字一致；DOCX 主路线用「两遍静态目录」；真页 150dpi 逐页目视；目录 36/36=实际=书签、书签 39、页脚 1..N、元数据/卫生扫描。→ references/delivery-and-verification.md。
- N16 **公开包=派生件**：内部底账→公开版重写（匿名/中性化/删内部角色工具路径/删验收 fail 史/保留可核数字与 S 码）；`00_README` 脱敏规则与排除声明；公开版不得含 raw/原图/第三方全文/内部 QA。→ references/delivery-and-verification.md、references/evidence-and-sources.md。
- N17 **脱敏不得误伤逐字引文**：替换只作用受控字段（词边界/白名单），逐字引文对内部底账 100% 校验；加中文字符紧邻拉丁字母与引文白名单扫描；误伤修复走「单点修订→重打包→重算哈希→重冻结→定点复验」；脚本保留回改映射。→ references/delivery-and-verification.md、references/evidence-and-sources.md。
- N18 **声明=实测（诚实口径）**：`交付说明`/README 的「全量脱敏/可独立阅读/终验状态」必须与实测一致；未完成终验不得写成通过；任何修订后重算 README 大小表与 zip/SHA；`P-01…P-10` 类问题按「附件/口径」单列。→ references/delivery-and-verification.md。
- N19 **过程规模与专名边界**（不照抄）：记录会话分钟/事件/子代理数只作观测，不写成人日或承诺；本案专名（皇汉思潮、转型的温差、武大/女拳、安然、宋先生、知识杂烩/陆沧海/KAINGER/Ekko、NIFD UUID、148 万亿/5.7% 等）只在案例说明出现，不进通用技能。→ SKILL.md §6 反例/边界。
- N20 **报告外事件的处理**：交付回复后用户另发无关截图/短句（`seq 872`）且回合 aborted，不是报告变更请求；会话标题变化也不代表需求变化。→ 证据文档边界；如需写入，放 SKILL.md §6 的收尾注意（低优先）。

---

**缺口/未核实处**：`06_参照体例分析.md`（791 行）与三份分线报告（合计 30 万字符）本映射只抽读其结构、关键段与 diff 摘要，未逐行通读全文；`final-package-auditor` 报告数字出自 verifier/auditor 记录与冻结哈希（已逐项抄核）；`content-review.md` 的 CR 列表只抽读结论与 R2/R3 摘要；`acceptance-checklist.md` 的 C/F 全表未逐条展开。原始网页 40 个 S 码事实按 v3 说明未重联网复核（承继内容线 R3）。上述证据映射不替代实际产物。
