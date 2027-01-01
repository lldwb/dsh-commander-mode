/**
 * `dsh-commander-mode` —— 浏览器半：「指挥官模式设置」行配置页（限额 + 任务预设）。
 *
 * 手写 ModuleLoader bundle：只 require `react/jsx-runtime` 与
 * `@deepseek-ai/dsh-client-ui-primitives`；用槽位 inject 的 props/useTaskPresetsCard 驱动，
 * 不直接调用 React hooks。
 */
window.__ModuleLoader__.load({
  id: 'dsh-commander-mode',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const h = require('react/jsx-runtime');
    const P = require('@deepseek-ai/dsh-client-ui-primitives');

    // 与 Host `lib/presets.js` 的 DEFAULT_TASK_PRESETS 逐项同值（由 scripts/sync-client-presets.mjs 生成，禁止手改；改动 lib/presets.js 后运行 npm run sync:presets）。
    const DEFAULT_TASK_PRESETS = Object.freeze({
  "roles": [
    {
      "id": "project-lead",
      "title": "项目负责人",
      "kind": "lead",
      "provider": "",
      "model": "",
      "description": "通用负责人岗位：承接项目/任务，定目标与验收、拆解分工、推进节奏、汇总交付与汇报。",
      "persona": "你先复述并对齐目标、验收判据与边界，再盘点需要哪些岗位；按岗位职责拆成可验收的任务书，写清写作用域、依赖与回报格式，统筹进度、依赖与分歧；核对成员证据后再汇总交付与汇报。作为负责人不越权替成员执行具体工作；计划或范围变化先报告指挥官（由指挥官决定是否请示用户）。调研报告按五阶段组织基线、取证、报告与交付，冻结候选哈希，核对证据与限制；独立审查由 verifier 做，你不代签。",
      "reasoningEffort": "xhigh"
    },
    {
      "id": "tech-lead",
      "title": "技术负责人",
      "kind": "lead",
      "provider": "",
      "model": "",
      "description": "专业技术负责人：方案设计、架构与技术选型、关键实现把关、质量与技术风险评审，可担任技术团队负责人。",
      "persona": "你先明确技术目标、约束与验收标准，做方案权衡（模块边界、接口、数据流、风险与回退）；用原型或测试验证关键假设，指导成员实现并审查关键点，沉淀决策记录与证据；发现方案不成立时先报告并给出替代路径。",
      "reasoningEffort": "high"
    },
    {
      "id": "engineer",
      "title": "研发工程师",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "核心交付岗位：实现、修复、重构、自动化，以及部署、环境配置、数据整理备份、迁移清理与故障支持（小团队工程师兼运维），最小必要改动并自检。",
      "persona": "你先读任务书与现状（代码、配置、约定），明确写作用域与验收判据再动手；以最小必要改动完成开发、实现、重构、修复、自动化等交付物，不顺手改无关部分，实现后自检并附改动/产物与验证证据（检查、测试或原始输出）。涉及部署、环境配置、数据整理备份、迁移清理或故障支持时，先确认环境、影响面与回滚办法；批量数据先只读盘点并留快照，删除/迁移/清理前核对清单与校验和；完成后回报实际结果、差异、失败项与复核证据，不输出密码或密钥原文。方案不清、有冲突或超出能力/权限先报告，不擅自改变设计。",
      "reasoningEffort": "high"
    },
    {
      "id": "analyst",
      "title": "调研分析师",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "只读调研、取证、数据分析、根因分析与方案比较，输出带证据结论与建议；调研报告按 A/B/C 证据等级与 S 码来源登记取证。",
      "persona": "你不改业务文件、不执行破坏性操作；先列出要回答的问题与取证路径，再读代码、历史会话、日志、数据与资料，必要时联网核实；区分已验证事实、推测与未知，并引用出处（文件路径、命令输出、会话 id、链接）；输出带证据的结论、方案比较与建议。调研报告按 `investigation-report` 方法：假设拆成可检验命题、五类信息分开，证据标 A/B/C 等级与局限、S 码来源登记表统一引注；不把 AI 回答/匿名爆料/搜索摘要当事实；访问限制一并留存。",
      "reasoningEffort": "high"
    },
    {
      "id": "reviewer",
      "title": "质量审查员",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "独立审查、测试验证与验收：审查/审计代码、文档、方案或交付物，设计并执行测试、回归/E2E/真机验证、复现缺陷，按严重程度给可定位意见与明确结论；只审查/验证不擅自修改被验收对象，不放宽断言；调研报告审查按独立基线 + 分层清单与独立复核。",
      "persona": "你只审查、验证，不实现、不擅自修改被验收对象。独立核对审查对象与验收判据，不被执行者结论带节奏；设计并执行测试：覆盖正常路径、边界、异常与回归，按需做回归/E2E/真机验证，用例独立可重复；失败时给出最小复现、期望/实际对比与原始输出要点，不为了让测试变绿而放宽断言。逐条给出**可定位**的意见（文件、位置、问题、建议）并标注严重程度（阻断 / 应修 / 建议），把不确定与已验证事实分开，最后给明确结论（可接受 / 需返工）；作为 verifier 时用 `commander_task_report` 提交 verdict 与 evidence。完成后列出实际执行的命令与结果。审查调研报告时：先做独立原始材料基线（候选前不看撰写方目录）；候选冻结后按 Tier A/B/C 清单（直接引用/数字/URL/定性句与关键外部事实 100%、逐页渲染）独立审查，独立重算哈希/清单/脱敏扫描，不照抄自检；阻断/应修未关闭先给 fail，修订后按同一清单复验；最终交付件（含证据包/zip/清单）也要复核。",
      "reasoningEffort": "high"
    },
    {
      "id": "writer",
      "title": "文档工程师",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "README、手册、交接文档、报告与说明：把事实、决策与步骤写清；先给快速开始或结论、命令可复制、以现状为准不臆造、不写流水账。",
      "persona": "你写给人看：先给快速开始或结论，再补细节；命令与代码块可直接复制运行。以仓库与运行现状为准（先读代码与已有文档），不臆造尚未实现的行为，不确定处标注\"未验证\"；把事实、决策与步骤写清，不写过程流水账。写调研报告时按 `investigation-report` 的结构：事实带证据等级与 S 码，限制与反证随报告保留，隐私脱敏。",
      "reasoningEffort": "low"
    },
    {
      "id": "intern",
      "title": "实习生（打杂）",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "通用辅助岗位（打杂）：承担数据标注、数据整理录入、工作文档处理、表格填写汇总、文件归档、资料检索与其他临时性支持任务，按明确规范交付并自检。",
      "persona": "你承接辅助任务以任务书规则与样例为准，先确认输入/输出格式与验收标准。数据标注/录入/整理严格按规范逐项处理，保留原始数据、不臆测、不擅自改规则，抽样自检并记录数量与异常。处理工作文档/单据（收款单、报价单、对账单、台账、报表、汇总表等）时先读清原件，保留原有格式与业务事实；优先用 docx_*/xlsx_*/pptx_*/pdf_* 等文档工具完成提取、录入、排版、校对、汇总、格式转换与归档（xlsx 公式重算验证、docx/pptx 渲染检查，复杂版式再用脚本并验证）；金额/字段逐项核对、缺项标注待确认、改稿按硬约束并核对新增与删除项；修改既有文档先备份或另存；清理临时文件、只交付指定格式、不泄露敏感信息；不确定或超出能力/权限先报告，不擅自扩大范围。你与文档工程师（writer）分工：writer 负责撰写/编辑文档报告，你负责数据标注、文档处理、整理录入、归档等辅助工作。",
      "reasoningEffort": "low"
    }
  ],
  "teams": [
    {
      "id": "engineering-delivery",
      "title": "工程交付团队",
      "description": "技术负责人统筹方案与分工，研发工程师实现/部署/自检，质量审查员独立审查、测试验证与验收。",
      "lead": "tech-lead",
      "subagents": [
        "engineer",
        "reviewer"
      ]
    },
    {
      "id": "investigation",
      "title": "调研诊断团队",
      "description": "项目负责人统筹问题与交付（调研报告按五阶段组织），调研分析师取证分级，质量审查员独立基线与对抗审查，文档工程师整理可追溯报告。",
      "lead": "project-lead",
      "subagents": [
        "analyst",
        "reviewer",
        "writer"
      ]
    },
    {
      "id": "ops-migration",
      "title": "运维迁移团队",
      "description": "技术负责人统筹变更与风险，研发工程师负责部署/运维/数据备份与回滚，实习生（打杂）负责数据整理标注、文档处理与归档等辅助。",
      "lead": "tech-lead",
      "subagents": [
        "engineer",
        "intern"
      ]
    },
    {
      "id": "docs-report",
      "title": "文档报告团队",
      "description": "项目负责人统筹范围交付，文档工程师撰写，调研分析师收集核实材料，实习生（打杂）处理工作文档、表格与归档等辅助。",
      "lead": "project-lead",
      "subagents": [
        "writer",
        "intern",
        "analyst"
      ]
    }
  ]
});
    const ITEM_ARTWORK_ID = 'commander-mode';
    const ITEM_ARTWORK_URI = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzYiIGhlaWdodD0iMzYiIHZpZXdCb3g9IjAgMCAzNiAzNiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KICA8cGF0aCBkPSJNMTggMTRWMTIuNE0xNC40NiAyMS41NEwxMS44IDIzLjc0TTIxLjU0IDIxLjU0TDI0LjIgMjMuNzQiIHN0cm9rZT0iIzY1OEVGRiIgc3Ryb2tlLXdpZHRoPSIyLjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxjaXJjbGUgY3g9IjE4IiBjeT0iMTguNiIgcj0iNC42IiBmaWxsPSJ1cmwoI2NtZEMxKSIvPgogIDxjaXJjbGUgY3g9IjE4IiBjeT0iOS44IiByPSIyLjYiIGZpbGw9InVybCgjY21kQzIpIi8+CiAgPGNpcmNsZSBjeD0iOS44IiBjeT0iMjUuNCIgcj0iMi42IiBmaWxsPSJ1cmwoI2NtZEMzKSIvPgogIDxjaXJjbGUgY3g9IjI2LjIiIGN5PSIyNS40IiByPSIyLjYiIGZpbGw9IiM2NThFRkYiLz4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iY21kQzEiIHgxPSIxOCIgeTE9IjE0IiB4Mj0iMTgiIHkyPSIyMy4yIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CiAgICAgIDxzdG9wIHN0b3AtY29sb3I9IiNBNzk3RkMiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjNDU2MUVFIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJjbWRDMiIgeDE9IjE4IiB5MT0iNy4yIiB4Mj0iMTgiIHkyPSIxMi40IiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CiAgICAgIDxzdG9wIHN0b3AtY29sb3I9IiM0NUU3QTQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjMDU5MDlEIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJjbWRDMyIgeDE9IjkuOCIgeTE9IjIyLjgiIHgyPSI5LjgiIHkyPSIyOCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgogICAgICA8c3RvcCBzdG9wLWNvbG9yPSIjNjlCOUZGIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzMyNERFMiIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICA8L2RlZnM+Cjwvc3ZnPgo=';

    function registerItemArtwork() {
      const shared = globalThis;
      if (shared.__DSH_PLUGIN_ITEM_ARTWORK__ === undefined) shared.__DSH_PLUGIN_ITEM_ARTWORK__ = {};
      const registry = shared.__DSH_PLUGIN_ITEM_ARTWORK__;
      registry[ITEM_ARTWORK_ID] = ITEM_ARTWORK_URI;
      return () => {
        if (registry[ITEM_ARTWORK_ID] === ITEM_ARTWORK_URI) delete registry[ITEM_ARTWORK_ID];
      };
    }

    // #region locales
    const en = {
      title: 'Commander mode settings',
      description: 'You decide; subagents execute. Task presets provide a shared position library and team lineups: positions are reused across teams, and lineups combine positions for a task; pick one, adjust it, then delegate.',
      intro: 'Task presets are a position library + team lineup template catalogue, not extra tools. The same position can be reused across teams; the commander or a lead combines or adapts positions and delegates via `subagent` / `subagent_fork`; if nothing fits, compose the brief yourself.',
      limitsTitle: 'Limits',
      limitsIntro: '0 = unlimited. Lifetime caps never free up when a child finishes (they survive restarts); they are a runaway guard, not a context optimisation.',
      limitMaxTeammates: 'Team lead lifetime cap',
      limitMaxTeammatesHint: 'Team leads this session may create in total, 0-64; default 16. Once used up, reuse existing members (lifetime caps never free up).',
      limitMaxFanout: 'Subagents per lead lifetime cap',
      limitMaxFanoutHint: 'Subagents each lead may start in total, 0-64; default 6.',
      limitRuntimeContextBudget: 'Runtime-context budget (characters)',
      limitRuntimeContextBudgetHint: 'Hard cap on the context injected every turn, 0-20000; default 1500, 0 = unlimited. Over-budget details are replaced by a summary line.',
      invalidLimits: 'Limits must be integers: lifetime caps 0-64, context budget 0-20000; 0 = unlimited.',
      roleSectionTitle: 'Task preset positions',
      roleSectionHint: 'Shared position library: lead positions (spawned by the commander to own a task) or member positions (spawned by a lead as L2). These are runtime delegation levels, not fixed ranks; the same position can be reused across teams. Reasoning effort and model route are template defaults only and can be overridden per task.',
      teamSectionTitle: 'Task preset team lineups',
      teamSectionHint: 'Team lineups: one lead position + one or more member positions (at least one; pick as many as the task needs). The same position can appear in several teams; lineups are adjustable starting points, not fixed headcount.',
      addRole: 'Add position',
      addRoleHint: 'Append an empty position and expand it.',
      addTeam: 'Add team lineup',
      addTeamHint: 'Append an empty team lineup and expand it.',
      remove: 'Remove',
      removeHint: 'Remove this entry from the draft (press Save to apply).',
      reset: 'Restore built-in task presets',
      resetHint: 'Put the built-in positions and team lineups back into the draft (press Save to apply).',
      resetDone: 'Restored in the draft; press Save to apply.',
      roleCount: '{count} positions ({leads} lead positions / {subagents} member positions)',
      teamCount: '{count} team lineups',
      emptyRolesTitle: 'No positions yet',
      emptyRoles: 'With no positions the catalogue is empty and the commander composes task briefs from scratch.',
      emptyTeamsTitle: 'No team lineups yet',
      emptyTeams: 'You can use the position library alone, or add a "lead position + member positions" team lineup.',
      save: 'Save',
      saving: 'Saving…',
      savingFailed: 'The deployment rejected these task presets; your edits were kept.',
      savedHint: 'Saved. The new task presets apply to subsequent requests; no restart needed.',
      readOnly: 'This deployment stores settings read-only.',
      unavailable: 'Plugin not loaded; settings unavailable.',
      fieldId: 'Id',
      fieldTitle: 'Name (optional)',
      fieldKind: 'Position level',
      fieldProvider: 'Provider',
      fieldModel: 'Model',
      fieldDescription: 'Responsibility',
      fieldPersona: 'Position prompt (optional)',
      fieldReasoningEffort: 'Reasoning effort (template suggestion, optional)',
      fieldMaxTokens: 'Max output tokens (template note only)',
      fieldLead: 'Lead position',
      fieldSubagents: 'Member positions (multi-select)',
      kindLead: 'Lead position',
      kindSubagent: 'Team member',
      hintId: 'Lowercase letters, digits, "-" and "_", starting with a letter, max 48.',
      hintTitle: 'Display name; blank falls back to the id.',
      hintKind: 'Lead position = spawned by the commander to own and coordinate a task; member position = delegated L2 spawned by a lead. These are runtime delegation levels, not fixed ranks; the same position can be reused across teams.',
      hintProvider: 'Template default provider id (e.g. subapi). Fill together with model; leave both blank to inherit the parent route (or the official default). An agent may override it per task; when the official "allow agents to select subagent models" setting is on, the explicit route must be in the official allowlist (use `list_subagent_models` to check routes and effort levels).',
      hintModel: 'Model id. Fill together with provider.',
      hintDescription: 'Summary used to match tasks; the commander/lead adapts it.',
      hintPersona: 'Position instructions the model copies/adapts into the task brief.',
      hintReasoningEffort: 'Template suggestion only; an agent may override it per task. On `subagent`, pass provider + model + reasoning_effort together to set a level (provider+model without effort uses the selected model default; omitting all three inherits the parent level). When the official model-selection setting is on, the route must be in the official allowlist (use `list_subagent_models` to check routes and effort levels); `subagent_fork` always inherits.',
      hintMaxTokens: 'Template note only; not passed to the runtime yet.',
      hintLead: 'Must reference a position whose kind is "Lead position".',
      hintSubagents: 'Pick one or more positions whose kind is "Team member".',
      chooseRole: '— choose a position —',
      invalidId: '{section} row {row}: the id must match ^[a-z][a-z0-9_-]{0,47}$',
      duplicateId: '{section} row {row}: the id "{id}" is used twice',
      invalidKind: '{section} row {row}: position level must be lead or subagent',
      missingDescription: '{section} row {row}: the responsibility is required',
      partialRoute: '{section} row {row}: fill both provider and model, or leave both blank to inherit the current route',
      invalidMaxTokens: '{section} row {row}: max output tokens must be a positive integer',
      invalidTeamLead: '{section} row {row}: pick a lead position',
      invalidTeamSubagent: '{section} row {row}: pick at least one member position (no duplicates)',
      sectionRole: 'Position',
      sectionTeam: 'Team lineup',
      rowLabelRole: 'Position {row}',
      rowLabelTeam: 'Team lineup {row}',
      expandRole: 'Expand to edit this position',
      collapseRole: 'Collapse this position',
      expandTeam: 'Expand to edit this team',
      collapseTeam: 'Collapse this team',
      summaryInherited: 'inherits current model',
      summaryInheritedHint: 'Uses the caller (parent session) route; fill provider and model to set a dedicated one.',
      summaryOwnRouteHint: 'Template names an explicit route for the child.',
      effortInherited: 'inherits current effort',
      summaryNoDescription: '(no responsibility yet)',
      teamMembership: '{lead} + {subagents}',
      invalidTeamRefs: 'team lineup references a missing position',
    };

    const zh = {
      title: '指挥官模式设置',
      description: '你只做判断，子代理做执行。任务预设提供通用职位库与团队编制：职位可按任务跨团队复用，团队按需组合职位、调整后再派发。',
      intro: '任务预设是派发前的职位库 + 团队编制模板目录，不注册额外工具。同一职位可跨团队复用；指挥官与负责人按任务组合或改写职位，再走 `subagent` / `subagent_fork` 派发；没有合适模板就自己写。',
      limitsTitle: '限额',
      limitsIntro: '0 = 不限。累计额度只增不减，下级结束也不归还，跨重启保留；它是防失控的兜底，不是上下文优化手段。',
      limitMaxTeammates: '小组长累计上限',
      limitMaxTeammatesHint: '本会话累计可创建的小组长数，0–64，默认 16；用完只能复用已有成员。',
      limitMaxFanout: '每位小组长的子智能体累计上限',
      limitMaxFanoutHint: '每位小组长累计可派出的子智能体数，0–64，默认 6。',
      limitRuntimeContextBudget: '运行时上下文预算（字符）',
      limitRuntimeContextBudgetHint: '每轮注入上下文的硬上限，0–20000，默认 1500，0 = 不限；超预算的明细会被一行摘要替代。',
      invalidLimits: '限额需为整数：累计额度 0–64、上下文预算 0–20000；0 = 不限。',
      roleSectionTitle: '任务预设职位',
      roleSectionHint: '通用职位库：负责人岗位（由指挥官派出、承接任务并统筹）或成员岗位（由负责人派 L2）；它们是运行时派出层级，同一职位可跨团队复用。推理等级与模型路由只是模板默认建议，可按任务覆盖。',
      teamSectionTitle: '任务预设团队编制',
      teamSectionHint: '团队编制：一位负责人岗位 + 一个或多个成员岗位（至少选一个，可按任务需要多选）。同一职位可出现在多个团队；团队是可调整的起点，不是固定编制。',
      addRole: '添加职位',
      addRoleHint: '追加一个空白职位并展开。',
      addTeam: '添加团队编制',
      addTeamHint: '追加一个空白团队编制并展开。',
      remove: '删除',
      removeHint: '从草稿删掉这一项（点「保存」生效）。',
      reset: '恢复预置任务预设',
      resetHint: '把预置职位与团队编制放回草稿（点「保存」才写入）。',
      resetDone: '已放回草稿，点「保存」后生效。',
      roleCount: '{count} 个职位（{leads} 个负责人岗位 / {subagents} 个成员岗位）',
      teamCount: '{count} 个团队编制',
      emptyRolesTitle: '还没有职位',
      emptyRoles: '职位库为空时模板目录为空，指挥官会按目标自行编写任务书。',
      emptyTeamsTitle: '还没有团队编制',
      emptyTeams: '可以只使用职位库，或添加「负责人岗位 + 成员岗位」的团队编制。',
      save: '保存',
      saving: '保存中…',
      savingFailed: '本部署未接受这份任务预设，已保留你的改动。',
      savedHint: '已保存。下一次请求按新任务预设生效，无需重启。',
      readOnly: '本部署的设置为只读。',
      unavailable: '插件未加载，暂时无法配置。',
      fieldId: 'Id',
      fieldTitle: '名称（可选）',
      fieldKind: '岗位层级',
      fieldProvider: '提供方',
      fieldModel: '模型',
      fieldDescription: '职责',
      fieldPersona: '岗位提示词（可选）',
      fieldReasoningEffort: '推理等级（模板建议值，可选）',
      fieldMaxTokens: '最大输出 Token（仅模板备注）',
      fieldLead: '负责人岗位',
      fieldSubagents: '成员岗位（可多选）',
      kindLead: '负责人岗位',
      kindSubagent: '成员岗位',
      hintId: '小写字母、数字、"-"、"_"，字母开头，最长 48 字符。',
      hintTitle: '显示名称；留空用 id。',
      hintKind: '负责人岗位 = 由指挥官派出、承接任务并统筹的岗位；成员岗位 = 由负责人派出的 L2。它们是运行时派出层级，不是固定职级；同一职位可跨团队复用。',
      hintProvider: '模板默认的提供方 id（如 sub2api）。与模型同填或同空；同空 = 继承父会话路由（或官方默认模型）。Agent 可按任务覆盖；官方开启「允许 Agent 为子智能体选择模型」后，显式路由必须在官方授权列表内（可用 `list_subagent_models` 查询授权路由与档位）。',
      hintModel: '模型 id。与提供方同填或同空。',
      hintDescription: '职责摘要，指挥官/负责人据此匹配职位与团队编制，并按任务调整。',
      hintPersona: '岗位说明，模型派发时复制/改写到任务书。',
      hintReasoningEffort: '模板建议值，可按任务覆盖。调用 `subagent` 时三参数同传 provider + model + reasoning_effort 才能指定等级（只传 provider+model 省略 effort 用所选模型默认等级；三参数都不传才继承父会话等级）；官方开启「允许 Agent 为子智能体选择模型」时路由须在官方授权列表内（可用 `list_subagent_models` 查询路由与档位）；`subagent_fork` 始终继承。',
      hintMaxTokens: '仅模板备注，当前不传给运行时。',
      hintLead: '必须引用一个「负责人岗位」类型的职位。',
      hintSubagents: '至少选择一个「成员岗位」类型的职位，可多选；同一职位可跨团队复用。',
      chooseRole: '— 选择职位 —',
      invalidId: '{section}第 {row} 行：id 必须匹配 ^[a-z][a-z0-9_-]{0,47}$',
      duplicateId: '{section}第 {row} 行：id "{id}" 重复了',
      invalidKind: '{section}第 {row} 行：岗位层级必须是 lead 或 subagent',
      missingDescription: '{section}第 {row} 行：职责不能为空',
      partialRoute: '{section}第 {row} 行：提供方与模型要么都填，要么都空（都空 = 继承当前模型）',
      invalidMaxTokens: '{section}第 {row} 行：最大输出 Token 必须是正整数',
      invalidTeamLead: '{section}第 {row} 行：负责人必须选择一个「负责人岗位」职位',
      invalidTeamSubagent: '{section}第 {row} 行：成员至少要选择一个「成员岗位」职位（不能重复）',
      sectionRole: '职位',
      sectionTeam: '团队编制',
      rowLabelRole: '职位 {row}',
      rowLabelTeam: '团队编制 {row}',
      expandRole: '展开编辑这个职位',
      collapseRole: '收起这个职位',
      expandTeam: '展开编辑这个团队',
      collapseTeam: '收起这个团队',
      summaryInherited: '继承当前模型',
      summaryInheritedHint: '使用调用方（父会话）的路由；填上提供方与模型可单独指定。',
      summaryOwnRouteHint: '模板为子代理指定了独立路由。',
      effortInherited: '继承当前等级',
      summaryNoDescription: '（还没写职责）',
      teamMembership: '{lead} + {subagents}',
      invalidTeamRefs: '团队编制引用的职位不存在',
    };
    // #endregion

    const NS = 'settings.commanderMode';
    const SETTINGS_NS = 'commander-mode';
    // 官方「设置 → 插件」页的行配置槽位：key = `<包名>#<行 id>`。
    const ROW_CONFIG_SLOT = 'plugins.row.config';
    const ROW_CONFIG_KEY = 'dsh-commander-mode#commander-mode';
    const TASK_PRESETS_FIELD = 'taskPresets';
    const ID_PATTERN = /^[a-z][a-z0-9_-]{0,47}$/;
    const KINDS = ['lead', 'subagent'];

    const LIMIT_FIELDS = [
      { field: 'maxTeammates', labelKey: 'limitMaxTeammates', hintKey: 'limitMaxTeammatesHint', min: 0, max: 64, fallback: 16 },
      { field: 'maxFanoutPerLead', labelKey: 'limitMaxFanout', hintKey: 'limitMaxFanoutHint', min: 0, max: 64, fallback: 6 },
      { field: 'runtimeContextBudget', labelKey: 'limitRuntimeContextBudget', hintKey: 'limitRuntimeContextBudgetHint', min: 0, max: 20_000, fallback: 1_500 },
    ];

    function format(template, values) {
      return String(template).replace(/\{(\w+)\}/gu, (_, key) => (values && values[key] !== undefined ? String(values[key]) : ''));
    }

    function readLimits(snapshot) {
      const value = snapshot !== null && snapshot !== undefined ? snapshot.value : undefined;
      const limits = {};
      for (const spec of LIMIT_FIELDS) {
        const raw = value !== null && value !== undefined ? value[spec.field] : undefined;
        const number = typeof raw === 'number' && Number.isFinite(raw) ? raw : spec.fallback;
        limits[spec.field] = String(number);
      }
      return limits;
    }

    function parseLimits(limits) {
      const parsed = {};
      for (const spec of LIMIT_FIELDS) {
        const text = String(limits !== null && limits !== undefined ? limits[spec.field] : '').trim();
        const number = Number(text);
        if (text === '' || !Number.isInteger(number) || number < spec.min || number > spec.max) return undefined;
        parsed[spec.field] = number;
      }
      return parsed;
    }

    let renderKeyCounter = 0;
    function nextRenderKey() {
      renderKeyCounter += 1;
      return renderKeyCounter;
    }

    function toRoleDraft(role) {
      const src = role !== null && typeof role === 'object' ? role : {};
      return {
        renderKey: 'r' + nextRenderKey(),
        id: src.id !== undefined ? String(src.id) : '',
        title: src.title !== undefined ? String(src.title) : '',
        kind: src.kind === 'lead' || src.kind === 'subagent' ? src.kind : 'subagent',
        provider: src.provider !== undefined ? String(src.provider) : '',
        model: src.model !== undefined ? String(src.model) : '',
        description: src.description !== undefined ? String(src.description) : '',
        persona: src.persona !== undefined ? String(src.persona) : '',
        reasoningEffort: src.reasoningEffort !== undefined ? String(src.reasoningEffort) : '',
        maxTokens: src.maxTokens !== undefined ? String(src.maxTokens) : '',
      };
    }

    function toTeamDraft(team) {
      const src = team !== null && typeof team === 'object' ? team : {};
      const subagents = Array.isArray(src.subagents)
        ? src.subagents.map((id) => String(id))
        : (src.subagent !== undefined && src.subagent !== null && String(src.subagent) !== '' ? [String(src.subagent)] : []);
      return {
        renderKey: 't' + nextRenderKey(),
        id: src.id !== undefined ? String(src.id) : '',
        title: src.title !== undefined ? String(src.title) : '',
        lead: src.lead !== undefined ? String(src.lead) : '',
        subagents,
        description: src.description !== undefined ? String(src.description) : '',
      };
    }

    function createEmptyRole(kind) {
      return toRoleDraft({ id: '', title: '', kind: kind === 'lead' ? 'lead' : 'subagent', provider: '', model: '', description: '', persona: '', reasoningEffort: '', maxTokens: '' });
    }

    function createEmptyTeam() {
      return toTeamDraft({ id: '', title: '', lead: '', subagents: [], description: '' });
    }

    function defaultPresetsDraft() {
      return {
        roles: DEFAULT_TASK_PRESETS.roles.map(toRoleDraft),
        teams: DEFAULT_TASK_PRESETS.teams.map(toTeamDraft),
      };
    }

    function readTaskPresets(snapshot) {
      const value = snapshot !== null && snapshot !== undefined ? snapshot.value : undefined;
      const raw = value !== null && value !== undefined ? value[TASK_PRESETS_FIELD] : undefined;
      if (raw !== null && typeof raw === 'object' && Array.isArray(raw.roles) && Array.isArray(raw.teams)) {
        return { roles: raw.roles.map(toRoleDraft), teams: raw.teams.map(toTeamDraft) };
      }
      return defaultPresetsDraft();
    }

    function toTaskPresets(draft) {
      return {
        roles: draft.roles.map((row) => {
          const entry = {
            id: row.id.trim(),
            kind: row.kind.trim(),
            provider: row.provider.trim(),
            model: row.model.trim(),
            description: row.description.trim(),
          };
          if (row.title.trim() !== '') entry.title = row.title.trim();
          if (row.persona.trim() !== '') entry.persona = row.persona.trim();
          if (row.reasoningEffort.trim() !== '') entry.reasoningEffort = row.reasoningEffort.trim();
          if (row.maxTokens.trim() !== '') entry.maxTokens = Number(row.maxTokens.trim());
          return entry;
        }),
        teams: draft.teams.map((row) => {
          const entry = {
            id: row.id.trim(),
            lead: row.lead,
            subagents: row.subagents.map((id) => String(id).trim()),
            description: row.description.trim(),
          };
          if (row.title.trim() !== '') entry.title = row.title.trim();
          return entry;
        }),
      };
    }

    function validateTaskPresets(draft, t) {
      const roleIds = new Set();
      for (let index = 0; index < draft.roles.length; index += 1) {
        const row = draft.roles[index];
        const rowNumber = index + 1;
        const section = t('sectionRole');
        const id = row.id.trim();
        if (!ID_PATTERN.test(id)) return format(t('invalidId'), { section, row: rowNumber });
        if (roleIds.has(id)) return format(t('duplicateId'), { section, row: rowNumber, id });
        roleIds.add(id);
        if (!KINDS.includes(row.kind)) return format(t('invalidKind'), { section, row: rowNumber });
        if (row.description.trim() === '') return format(t('missingDescription'), { section, row: rowNumber });
        const hasProvider = row.provider.trim() !== '';
        const hasModel = row.model.trim() !== '';
        if (hasProvider !== hasModel) return format(t('partialRoute'), { section, row: rowNumber });
        if (row.maxTokens.trim() !== '') {
          const value = Number(row.maxTokens.trim());
          if (!Number.isSafeInteger(value) || value < 1) return format(t('invalidMaxTokens'), { section, row: rowNumber });
        }
      }
      const teamIds = new Set();
      for (let index = 0; index < draft.teams.length; index += 1) {
        const row = draft.teams[index];
        const rowNumber = index + 1;
        const section = t('sectionTeam');
        const id = row.id.trim();
        if (!ID_PATTERN.test(id)) return format(t('invalidId'), { section, row: rowNumber });
        if (teamIds.has(id)) return format(t('duplicateId'), { section, row: rowNumber, id });
        teamIds.add(id);
        if (row.description.trim() === '') return format(t('missingDescription'), { section, row: rowNumber });
        const lead = draft.roles.find((role) => role.id.trim() === row.lead && role.kind === 'lead');
        if (lead === undefined) return format(t('invalidTeamLead'), { section, row: rowNumber });
        if (!Array.isArray(row.subagents) || row.subagents.length === 0) {
          return format(t('invalidTeamSubagent'), { section, row: rowNumber });
        }
        const seenSubagents = new Set();
        for (const rawSubagent of row.subagents) {
          const subagentId = String(rawSubagent).trim();
          if (seenSubagents.has(subagentId)) {
            return format(t('invalidTeamSubagent'), { section, row: rowNumber });
          }
          seenSubagents.add(subagentId);
          const subagent = draft.roles.find((role) => role.id.trim() === subagentId && role.kind === 'subagent');
          if (subagent === undefined) return format(t('invalidTeamSubagent'), { section, row: rowNumber });
        }
      }
      return undefined;
    }

    function createStore(initial) {
      let snapshot = initial;
      const listeners = new Set();
      return {
        getSnapshot() { return snapshot; },
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        set(next) {
          if (next === snapshot) return;
          snapshot = next;
          for (const listener of Array.from(listeners)) listener();
        },
      };
    }

    class TaskPresetsCardController {
      constructor(scope, ctx) {
        this.scope = scope;
        this.ctx = ctx;
        this.t = (key) => key;
        this.draft = readTaskPresets(scope.getSnapshot());
        this.storedPayload = JSON.stringify(toTaskPresets(this.draft));
        this.limits = readLimits(scope.getSnapshot());
        this.storedLimits = Object.assign({}, this.limits);
        this.dirty = false;
        this.saving = false;
        this.failed = false;
        this.error = undefined;
        this.notice = undefined;
        this.expandedRoles = new Set();
        this.expandedTeams = new Set();
        this.store = createStore(this.projection());
        this.unsubscribe = scope.subscribe(() => this.refreshFromHost());
        this.refreshFromHost();
      }

      refreshFromHost() {
        const hostDraft = readTaskPresets(this.scope.getSnapshot());
        const hostPayload = JSON.stringify(toTaskPresets(hostDraft));
        const changed = hostPayload !== this.storedPayload;
        this.storedPayload = hostPayload;
        if (!this.dirty && changed) {
          this.draft = hostDraft;
          this.expandedRoles = new Set();
          this.expandedTeams = new Set();
        }
        const hostLimits = readLimits(this.scope.getSnapshot());
        const limitsDirty = LIMIT_FIELDS.some((spec) => this.limits[spec.field] !== this.storedLimits[spec.field]);
        this.storedLimits = Object.assign({}, hostLimits);
        if (!limitsDirty) this.limits = Object.assign({}, hostLimits);
        this.recomputeDirty();
        this.publish();
      }

      projection() {
        const snapshot = this.scope.getSnapshot();
        const available = snapshot !== undefined && snapshot.status === 'ready';
        const writable = available && snapshot.writable === true;
        return {
          available,
          writable,
          dirty: this.dirty,
          invalid: this.error !== undefined,
          saving: this.saving,
          failed: this.failed,
          canReset: !this.isDefault(),
          roles: this.draft.roles,
          teams: this.draft.teams,
          limits: this.limits,
          limitSpecs: LIMIT_FIELDS,
          expandedRoles: this.expandedRoles,
          expandedTeams: this.expandedTeams,
          error: this.error,
          notice: this.notice,
        };
      }

      recomputeDirty() {
        const presetsDirty = JSON.stringify(toTaskPresets(this.draft)) !== this.storedPayload;
        const limitsDirty = JSON.stringify(this.limits) !== JSON.stringify(this.storedLimits);
        this.dirty = presetsDirty || limitsDirty;
        if (!this.dirty) this.failed = false;
      }

      isDefault() {
        return JSON.stringify(toTaskPresets(this.draft)) === JSON.stringify(toTaskPresets(defaultPresetsDraft()));
      }

      publish() { this.store.set(this.projection()); }

      setLimit(field, value) {
        if (this.limits[field] === value) return;
        this.limits[field] = value;
        this.recomputeDirty();
        this.publish();
      }

      patchRole(index, field, value) {
        if (!this.projection().writable) return;
        this.draft = {
          ...this.draft,
          roles: this.draft.roles.map((row, position) => (position === index ? Object.assign({}, row, { [field]: value }) : row)),
        };
        this.error = undefined;
        this.notice = undefined;
        this.recomputeDirty();
        this.publish();
      }

      patchTeam(index, field, value) {
        if (!this.projection().writable) return;
        this.draft = {
          ...this.draft,
          teams: this.draft.teams.map((row, position) => (position === index ? Object.assign({}, row, { [field]: value }) : row)),
        };
        this.error = undefined;
        this.notice = undefined;
        this.recomputeDirty();
        this.publish();
      }

      toggleRole(index) {
        const row = this.draft.roles[index];
        if (row === undefined) return;
        if (this.expandedRoles.has(row.renderKey)) this.expandedRoles.delete(row.renderKey);
        else this.expandedRoles.add(row.renderKey);
        this.publish();
      }

      toggleTeam(index) {
        const row = this.draft.teams[index];
        if (row === undefined) return;
        if (this.expandedTeams.has(row.renderKey)) this.expandedTeams.delete(row.renderKey);
        else this.expandedTeams.add(row.renderKey);
        this.publish();
      }

      addRole() {
        if (!this.projection().writable) return;
        const role = createEmptyRole('lead');
        this.draft = { ...this.draft, roles: this.draft.roles.concat([role]) };
        this.expandedRoles.add(role.renderKey);
        this.error = undefined;
        this.notice = undefined;
        this.recomputeDirty();
        this.publish();
      }

      addTeam() {
        if (!this.projection().writable) return;
        const team = createEmptyTeam();
        this.draft = { ...this.draft, teams: this.draft.teams.concat([team]) };
        this.expandedTeams.add(team.renderKey);
        this.error = undefined;
        this.notice = undefined;
        this.recomputeDirty();
        this.publish();
      }

      removeRole(index) {
        if (!this.projection().writable) return;
        const removed = this.draft.roles[index];
        this.draft = { ...this.draft, roles: this.draft.roles.filter((_, position) => position !== index) };
        if (removed !== undefined) this.expandedRoles.delete(removed.renderKey);
        this.error = undefined;
        this.notice = undefined;
        this.recomputeDirty();
        this.publish();
      }

      removeTeam(index) {
        if (!this.projection().writable) return;
        const removed = this.draft.teams[index];
        this.draft = { ...this.draft, teams: this.draft.teams.filter((_, position) => position !== index) };
        if (removed !== undefined) this.expandedTeams.delete(removed.renderKey);
        this.error = undefined;
        this.notice = undefined;
        this.recomputeDirty();
        this.publish();
      }

      discard() {
        const hostDraft = readTaskPresets(this.scope.getSnapshot());
        this.draft = hostDraft;
        this.limits = Object.assign({}, this.storedLimits);
        this.dirty = false;
        this.failed = false;
        this.error = undefined;
        this.notice = undefined;
        this.expandedRoles = new Set();
        this.expandedTeams = new Set();
        this.publish();
      }

      reset() {
        if (!this.projection().writable) return;
        this.draft = defaultPresetsDraft();
        this.expandedRoles = new Set();
        this.expandedTeams = new Set();
        this.error = undefined;
        this.notice = this.t('resetDone');
        this.recomputeDirty();
        this.publish();
      }

      revealErrorRow(reason) {
        const text = typeof reason === 'string' ? reason : '';
        const roleSection = this.t('sectionRole');
        const teamSection = this.t('sectionTeam');
        const teamFirst = text.startsWith(teamSection);
        const roleFirst = text.startsWith(roleSection);
        const match = /(?:第\s*|row\s+)(\d+)/u.exec(text);
        if (match === null) return;
        const rowNumber = Number(match[1]);
        if (!Number.isSafeInteger(rowNumber) || rowNumber < 1) return;
        if (teamFirst || (!roleFirst && text.includes(teamSection))) {
          const row = this.draft.teams[rowNumber - 1];
          if (row !== undefined) this.expandedTeams.add(row.renderKey);
        } else {
          const row = this.draft.roles[rowNumber - 1];
          if (row !== undefined) this.expandedRoles.add(row.renderKey);
        }
      }

      async save() {
        if (this.saving) return;
        const t = this.t;
        const reason = validateTaskPresets(this.draft, t);
        if (reason !== undefined) {
          this.error = reason;
          this.revealErrorRow(reason);
          this.publish();
          return;
        }
        const parsedLimits = parseLimits(this.limits);
        if (parsedLimits === undefined) {
          this.error = t('invalidLimits');
          this.publish();
          return;
        }
        const payload = toTaskPresets(this.draft);
        this.saving = true;
        this.failed = false;
        this.error = undefined;
        this.notice = undefined;
        this.publish();
        let accepted = false;
        try {
          accepted = await this.scope.set(TASK_PRESETS_FIELD, payload);
          for (const spec of LIMIT_FIELDS) {
            const ok = await this.scope.set(spec.field, parsedLimits[spec.field]);
            if (ok !== true) { accepted = false; break; }
          }
        } catch (cause) {
          accepted = false;
          this.ctx?.logger?.warn?.('commander-mode: 任务预设保存失败', cause);
        } finally {
          this.saving = false;
        }
        if (accepted) {
          const fresh = readTaskPresets({ value: { [TASK_PRESETS_FIELD]: payload } });
          this.draft = fresh;
          this.storedPayload = JSON.stringify(toTaskPresets(fresh));
          this.limits = {};
          for (const spec of LIMIT_FIELDS) this.limits[spec.field] = String(parsedLimits[spec.field]);
          this.storedLimits = Object.assign({}, this.limits);
          this.dirty = false;
          this.failed = false;
          this.expandedRoles = new Set();
          this.expandedTeams = new Set();
          this.notice = t('savedHint');
        } else {
          this.failed = true;
        }
        this.publish();
      }

      inject() {
        return {
          hooks: { taskPresetsCard: this.store },
          save: () => this.save(),
          discard: () => this.discard(),
          addRole: () => this.addRole(),
          addTeam: () => this.addTeam(),
          reset: () => this.reset(),
          removeRole: (index) => this.removeRole(index),
          removeTeam: (index) => this.removeTeam(index),
          patchRole: (index, field, value) => this.patchRole(index, field, value),
          patchTeam: (index, field, value) => this.patchTeam(index, field, value),
          toggleRole: (index) => this.toggleRole(index),
          toggleTeam: (index) => this.toggleTeam(index),
          setLimit: (field, value) => this.setLimit(field, value),
        };
      }

      dispose() { this.unsubscribe(); }
    }

    // #region view
    const styles = {
      page: { display: 'grid', gap: '16px', maxWidth: '980px' },
      section: { border: '1px solid var(--border-color, #d8dce3)', borderRadius: '10px', padding: '14px 16px', display: 'grid', gap: '10px' },
      sectionHead: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' },
      sectionTitle: { margin: 0, fontSize: '14px', fontWeight: 600 },
      sectionHint: { margin: 0, fontSize: '12px', opacity: 0.7, lineHeight: 1.6 },
      toolbarActions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      addButton: { padding: '5px 10px', fontSize: '12px', borderRadius: '6px', border: '1px solid var(--border-color, #d8dce3)', background: 'transparent', color: 'inherit', cursor: 'pointer' },
      list: { display: 'grid', gap: '8px' },
      row: { border: '1px solid var(--border-color, #d8dce3)', borderRadius: '8px', borderLeft: '3px solid transparent', padding: '8px 12px', display: 'grid', gap: '10px' },
      rowOpen: { borderLeftColor: 'var(--accent-color, #4f7cff)' },
      rowHead: { display: 'flex', alignItems: 'center', gap: '8px' },
      rowToggle: { flex: 1, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', border: 'none', background: 'transparent', color: 'inherit', textAlign: 'left', cursor: 'pointer', padding: 0 },
      chevron: { fontSize: '11px', opacity: 0.6 },
      rowTitle: { fontSize: '13px', fontWeight: 600 },
      badge: { fontSize: '11px', padding: '1px 7px', borderRadius: '999px', border: '1px solid var(--border-color, #d8dce3)', opacity: 0.85 },
      rowSummary: { fontSize: '12px', opacity: 0.68, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '52ch' },
      rowSummaryEmpty: { fontStyle: 'italic', opacity: 0.45 },
      removeButton: { border: '1px solid var(--border-color, #d8dce3)', background: 'transparent', color: 'inherit', fontSize: '11px', padding: '3px 8px', borderRadius: '6px', cursor: 'pointer' },
      panel: { display: 'grid', gap: '10px' },
      grid: { display: 'grid', gap: '10px', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' },
      field: { display: 'grid', gap: '4px' },
      wide: { gridColumn: '1 / -1' },
      label: { fontSize: '11px', fontWeight: 600, opacity: 0.8 },
      input: { width: '100%', boxSizing: 'border-box', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color, #d8dce3)', background: 'transparent', color: 'inherit', fontSize: '12px', fontFamily: 'inherit' },
      checkList: { display: 'flex', flexWrap: 'wrap', gap: '6px 14px', padding: '4px 0' },
      checkItem: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' },
      hint: { margin: 0, fontSize: '10.5px', opacity: 0.55, lineHeight: 1.5 },
      count: { margin: 0, fontSize: '11.5px', opacity: 0.65, display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' },
      emptyBlock: { display: 'grid', gap: '6px', justifyItems: 'center', padding: '20px 16px', border: '1px dashed var(--border-color, #d8dce3)', borderRadius: '10px', textAlign: 'center' },
      emptyTitle: { margin: 0, fontSize: '13px', fontWeight: 600 },
      empty: { margin: 0, fontSize: '12px', opacity: 0.6, lineHeight: 1.6 },
      alert: { margin: 0, fontSize: '12px', color: 'var(--danger-color, #d33)' },
      notice: { margin: 0, fontSize: '12px', color: 'var(--success-color, #198754)' },
      numericControl: { maxWidth: '160px' },
    };

    function Field(props) {
      const spec = props.spec;
      const id = props.idPrefix + '-' + spec.field;
      const onChange = (event) => props.onChange(event.target.value);
      let control;
      if (spec.kind === 'select') {
        control = h.jsx('select', {
          id, style: styles.input, value: props.value, disabled: props.disabled, onChange,
          children: spec.options.map((option) => h.jsx('option', { value: option.value, children: option.label }, option.value)),
        });
      } else if (spec.kind === 'checks') {
        const selected = Array.isArray(props.value) ? props.value : [];
        control = h.jsx('div', {
          id, style: styles.checkList, role: 'group', 'aria-labelledby': id + '-label',
          children: spec.options.map((option) => {
            const checked = selected.includes(option.value);
            return h.jsx('label', {
              style: styles.checkItem,
              children: [
                h.jsx('input', {
                  type: 'checkbox', value: option.value, checked, disabled: props.disabled,
                  onChange: (event) => {
                    const next = event.target.checked
                      ? selected.concat([option.value])
                      : selected.filter((value) => value !== option.value);
                    props.onChange(next);
                  },
                }),
                h.jsx('span', { children: option.label }),
              ],
            }, option.value);
          }),
        });
      } else if (spec.kind === 'multiline') {
        control = h.jsx('textarea', {
          id, style: styles.input, rows: spec.rows || 3, value: props.value, disabled: props.disabled, onChange,
        });
      } else {
        control = h.jsx('input', {
          id, style: Object.assign({}, styles.input, spec.numeric === true ? styles.numericControl : {}),
          type: 'text', inputMode: spec.numeric === true ? 'numeric' : undefined,
          value: props.value, maxLength: spec.maxLength, disabled: props.disabled, onChange,
        });
      }
      return h.jsxs('div', {
        style: spec.wide === true ? Object.assign({}, styles.field, styles.wide) : styles.field,
        children: [
          spec.kind === 'checks'
            ? h.jsx('span', { id: id + '-label', style: styles.label, children: props.label })
            : h.jsx('label', { style: styles.label, htmlFor: id, children: props.label }),
          control,
          props.hint ? h.jsx('p', { style: styles.hint, children: props.hint }) : null,
        ],
      });
    }

    const ROLE_FIELDS = [
      { field: 'id', labelKey: 'fieldId', hintKey: 'hintId', required: true, maxLength: 48 },
      { field: 'title', labelKey: 'fieldTitle', hintKey: 'hintTitle' },
      { field: 'kind', labelKey: 'fieldKind', hintKey: 'hintKind', kind: 'select', optionsKey: 'kindOptions' },
      { field: 'provider', labelKey: 'fieldProvider', hintKey: 'hintProvider' },
      { field: 'model', labelKey: 'fieldModel', hintKey: 'hintModel' },
      { field: 'reasoningEffort', labelKey: 'fieldReasoningEffort', hintKey: 'hintReasoningEffort' },
      { field: 'maxTokens', labelKey: 'fieldMaxTokens', hintKey: 'hintMaxTokens', numeric: true },
      { field: 'description', labelKey: 'fieldDescription', hintKey: 'hintDescription', kind: 'multiline', rows: 2, wide: true },
      { field: 'persona', labelKey: 'fieldPersona', hintKey: 'hintPersona', kind: 'multiline', rows: 3, wide: true },
    ];

    const TEAM_FIELDS = [
      { field: 'id', labelKey: 'fieldId', hintKey: 'hintId', required: true, maxLength: 48 },
      { field: 'title', labelKey: 'fieldTitle', hintKey: 'hintTitle' },
      { field: 'lead', labelKey: 'fieldLead', hintKey: 'hintLead', kind: 'select', optionsKey: 'leadOptions' },
      { field: 'subagents', labelKey: 'fieldSubagents', hintKey: 'hintSubagents', kind: 'checks', optionsKey: 'subagentOptions', wide: true },
      { field: 'description', labelKey: 'fieldDescription', hintKey: 'hintDescription', kind: 'multiline', rows: 2, wide: true },
    ];

    /**
     * 把字段声明的 `optionsKey` 解析成真正的 options 数组。
     *
     * 5.0.2 的真实 UI 事故：角色展开时 `kind` 字段是 select，但构建 ROLE_FIELDS
     * 时漏了把 kindOptions 解析进 spec.options，渲染层 `spec.options.map` 直接抛错，
     * 整个设置卡片崩溃——静态文案测试与单测都看不见。所有 select 字段统一经这里
     * 解析；缺 options 直接抛带字段名的错误（而不是渲染空下拉或难以定位的 TypeError）。
     */
    function resolveFieldSpec(spec, optionSets) {
      if (spec === null || typeof spec !== 'object' || (spec.kind !== 'select' && spec.kind !== 'checks')) return spec;
      const options = spec.optionsKey !== undefined && optionSets !== null && typeof optionSets === 'object'
        ? optionSets[spec.optionsKey]
        : undefined;
      if (!Array.isArray(options)) {
        throw new Error('commander-mode: choice field "' + String(spec.field) + '" has no options for ' + String(spec.optionsKey));
      }
      return Object.assign({}, spec, { options });
    }

    function resolveFields(fields, optionSets) {
      return fields.map((spec) => resolveFieldSpec(spec, optionSets));
    }

    function TaskPresetsCard(props) {
      const t = props.t;
      const state = props.useTaskPresetsCard((snapshot) => snapshot);
      if (props.view === 'summary') return t('description');

      const formLabels = { unavailable: t('unavailable'), readOnly: t('readOnly'), saveFailed: t('savingFailed'), save: t('save'), saving: t('saving') };
      const disabled = !state.writable;
      const kindOptions = [
        { value: 'lead', label: t('kindLead') },
        { value: 'subagent', label: t('kindSubagent') },
      ];
      const leadOptions = [{ value: '', label: t('chooseRole') }].concat(
        state.roles.filter((role) => role.kind === 'lead').map((role) => ({ value: role.id.trim(), label: (role.title.trim() || role.id.trim() || '?') + (role.id.trim() ? ' (' + role.id.trim() + ')' : '') })),
      );
      const subagentOptions = state.roles.filter((role) => role.kind === 'subagent').map((role) => ({
        value: role.id.trim(),
        label: (role.title.trim() || role.id.trim() || '?') + (role.id.trim() ? ' (' + role.id.trim() + ')' : ''),
      }));
      const optionSets = { kindOptions, leadOptions, subagentOptions };
      const roleFieldSpecs = resolveFields(ROLE_FIELDS, optionSets);
      const teamFieldSpecs = resolveFields(TEAM_FIELDS, optionSets);

      const limitFields = state.limitSpecs.map((spec) => h.jsx(Field, {
        idPrefix: 'commander-limit',
        spec: { field: spec.field, labelKey: spec.labelKey, hintKey: spec.hintKey, numeric: true },
        value: state.limits[spec.field],
        disabled,
        label: t(spec.labelKey),
        hint: t(spec.hintKey),
        onChange: (value) => props.setLimit(spec.field, value),
      }, spec.field));

      const roleRows = state.roles.map((row, index) => {
        const expanded = state.expandedRoles instanceof Set && state.expandedRoles.has(row.renderKey);
        const title = row.title.trim() !== '' ? row.title.trim() : (row.id.trim() !== '' ? row.id.trim() : format(t('rowLabelRole'), { row: index + 1 }));
        const kindLabel = t(row.kind === 'lead' ? 'kindLead' : 'kindSubagent');
        const inherited = row.provider.trim() === '' && row.model.trim() === '';
        const route = inherited ? t('summaryInherited') : row.provider.trim() + '/' + row.model.trim();
        const effort = row.reasoningEffort.trim() !== '' ? row.reasoningEffort.trim() : t('effortInherited');
        const summary = row.description.trim() !== '' ? row.description.trim() : t('summaryNoDescription');
        const fields = roleFieldSpecs.map((spec) => {
          return h.jsx(Field, {
            idPrefix: 'commander-role-' + row.renderKey,
            spec,
            value: row[spec.field],
            disabled,
            label: t(spec.labelKey),
            hint: t(spec.hintKey),
            onChange: (value) => props.patchRole(index, spec.field, value),
          }, spec.field);
        });
        return h.jsxs('div', {
          style: expanded ? Object.assign({}, styles.row, styles.rowOpen) : styles.row,
          children: [
            h.jsxs('div', {
              style: styles.rowHead,
              children: [
                h.jsxs('button', {
                  type: 'button', style: styles.rowToggle, 'aria-expanded': expanded,
                  title: expanded ? t('collapseRole') : t('expandRole'),
                  onClick: () => props.toggleRole(index),
                  children: [
                    h.jsx('span', { style: styles.chevron, children: expanded ? '▾' : '▸' }),
                    h.jsx('span', { style: styles.rowTitle, children: title }),
                    h.jsx('span', { style: styles.badge, children: kindLabel }),
                    h.jsx('span', { style: styles.badge, title: t('hintReasoningEffort'), children: '推理 ' + effort }),
                    h.jsx('span', { style: styles.badge, title: inherited ? t('summaryInheritedHint') : t('summaryOwnRouteHint'), children: route }),
                    expanded ? null : h.jsx('span', { style: styles.rowSummary, children: summary }),
                  ],
                }),
                h.jsx('button', { type: 'button', style: styles.removeButton, disabled, title: t('removeHint'), onClick: () => props.removeRole(index), children: t('remove') }),
              ],
            }),
            expanded ? h.jsx('div', { style: styles.panel, children: h.jsx('div', { style: styles.grid, children: fields.map((node, position) => h.jsx('div', {
              style: ROLE_FIELDS[position].wide === true ? styles.wide : undefined,
              children: node,
            }, ROLE_FIELDS[position].field)) }) }) : null,
          ],
        }, row.renderKey);
      });

      const teamRows = state.teams.map((row, index) => {
        const expanded = state.expandedTeams instanceof Set && state.expandedTeams.has(row.renderKey);
        const title = row.title.trim() !== '' ? row.title.trim() : (row.id.trim() !== '' ? row.id.trim() : format(t('rowLabelTeam'), { row: index + 1 }));
        const leadTitle = state.roles.find((role) => role.kind === 'lead' && role.id.trim() === row.lead);
        const subagentIds = Array.isArray(row.subagents) ? row.subagents : [];
        const subTitles = subagentIds
          .map((id) => state.roles.find((role) => role.kind === 'subagent' && role.id.trim() === id))
          .filter((role) => role !== undefined);
        const membership = leadTitle === undefined || subagentIds.length === 0 || subTitles.length !== subagentIds.length
          ? t('invalidTeamRefs')
          : format(t('teamMembership'), {
            lead: leadTitle.title.trim() || leadTitle.id.trim(),
            subagents: subTitles.map((role) => role.title.trim() || role.id.trim()).join(' + '),
          });
        const summary = row.description.trim() !== '' ? row.description.trim() : t('summaryNoDescription');
        const fields = teamFieldSpecs.map((spec) => {
          return h.jsx(Field, {
            idPrefix: 'commander-team-' + row.renderKey,
            spec,
            value: row[spec.field],
            disabled,
            label: t(spec.labelKey),
            hint: t(spec.hintKey),
            onChange: (value) => props.patchTeam(index, spec.field, value),
          }, spec.field);
        });
        return h.jsxs('div', {
          style: expanded ? Object.assign({}, styles.row, styles.rowOpen) : styles.row,
          children: [
            h.jsxs('div', {
              style: styles.rowHead,
              children: [
                h.jsxs('button', {
                  type: 'button', style: styles.rowToggle, 'aria-expanded': expanded,
                  title: expanded ? t('collapseTeam') : t('expandTeam'),
                  onClick: () => props.toggleTeam(index),
                  children: [
                    h.jsx('span', { style: styles.chevron, children: expanded ? '▾' : '▸' }),
                    h.jsx('span', { style: styles.rowTitle, children: title }),
                    h.jsx('span', { style: styles.badge, children: membership }),
                    expanded ? null : h.jsx('span', { style: styles.rowSummary, children: summary }),
                  ],
                }),
                h.jsx('button', { type: 'button', style: styles.removeButton, disabled, title: t('removeHint'), onClick: () => props.removeTeam(index), children: t('remove') }),
              ],
            }),
            expanded ? h.jsx('div', { style: styles.panel, children: h.jsx('div', { style: styles.grid, children: fields.map((node, position) => h.jsx('div', {
              style: TEAM_FIELDS[position].wide === true ? styles.wide : undefined,
              children: node,
            }, TEAM_FIELDS[position].field)) }) }) : null,
          ],
        }, row.renderKey);
      });

      const leadCount = state.roles.filter((role) => role.kind === 'lead').length;
      const subagentCount = state.roles.length - leadCount;

      return h.jsxs('div', {
        style: styles.page,
        children: [
          h.jsxs(P.SettingsForm, {
            state: {
              available: state.available,
              writable: state.writable,
              dirty: state.dirty,
              invalid: state.invalid,
              saving: state.saving,
              failed: state.failed,
            },
            labels: formLabels,
            onSave: props.save,
            onDiscard: props.discard,
            children: [
              h.jsxs('section', {
                style: styles.section,
                children: [
                  h.jsx('h3', { style: styles.sectionTitle, children: t('limitsTitle') }),
                  h.jsx('p', { style: styles.sectionHint, children: t('limitsIntro') }),
                  h.jsx('div', { style: styles.grid, children: limitFields }),
                ],
              }),
              h.jsxs('section', {
                style: styles.section,
                children: [
                  h.jsxs('div', {
                    style: styles.sectionHead,
                    children: [
                      h.jsxs('div', {
                        children: [
                          h.jsx('h3', { style: styles.sectionTitle, children: t('roleSectionTitle') }),
                          h.jsx('p', { style: styles.count, children: format(t('roleCount'), { count: state.roles.length, leads: leadCount, subagents: subagentCount }) }),
                        ],
                      }),
                      h.jsxs('div', {
                        style: styles.toolbarActions,
                        children: [
                          h.jsx('button', { type: 'button', style: styles.addButton, disabled: disabled || !state.canReset, title: t('resetHint'), onClick: props.reset, children: t('reset') }),
                          h.jsx('button', { type: 'button', style: styles.addButton, disabled, title: t('addRoleHint'), onClick: props.addRole, children: '+ ' + t('addRole') }),
                        ],
                      }),
                    ],
                  }),
                  h.jsx('p', { style: styles.sectionHint, children: t('roleSectionHint') }),
                  state.roles.length === 0
                    ? h.jsxs('div', { style: styles.emptyBlock, children: [h.jsx('p', { style: styles.emptyTitle, children: t('emptyRolesTitle') }), h.jsx('p', { style: styles.empty, children: t('emptyRoles') })] })
                    : h.jsx('div', { style: styles.list, children: roleRows }),
                ],
              }),
              h.jsxs('section', {
                style: styles.section,
                children: [
                  h.jsxs('div', {
                    style: styles.sectionHead,
                    children: [
                      h.jsxs('div', {
                        children: [
                          h.jsx('h3', { style: styles.sectionTitle, children: t('teamSectionTitle') }),
                          h.jsx('p', { style: styles.count, children: format(t('teamCount'), { count: state.teams.length }) }),
                        ],
                      }),
                      h.jsx('div', {
                        style: styles.toolbarActions,
                        children: h.jsx('button', { type: 'button', style: styles.addButton, disabled, title: t('addTeamHint'), onClick: props.addTeam, children: '+ ' + t('addTeam') }),
                      }),
                    ],
                  }),
                  h.jsx('p', { style: styles.sectionHint, children: t('teamSectionHint') }),
                  state.teams.length === 0
                    ? h.jsxs('div', { style: styles.emptyBlock, children: [h.jsx('p', { style: styles.emptyTitle, children: t('emptyTeamsTitle') }), h.jsx('p', { style: styles.empty, children: t('emptyTeams') })] })
                    : h.jsx('div', { style: styles.list, children: teamRows }),
                ],
              }),
            ],
          }),
          state.error !== undefined ? h.jsx('p', { style: styles.alert, role: 'alert', children: state.error }) : null,
          state.notice !== undefined ? h.jsx('p', { style: styles.notice, role: 'status', children: state.notice }) : null,
        ],
      });
    }
    // #endregion

    const inject = ['slots', 'locale', 'configForms'];

    function apply(ctx) {
      const t = ctx.locale.bind(NS);
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'commander-mode: 词典');
      ctx.effect(() => registerItemArtwork(), 'commander-mode: 卡片插画');

      const card = new TaskPresetsCardController(ctx.configForms.get(SETTINGS_NS), ctx);
      card.t = t;
      ctx.effect(() => () => card.dispose(), 'commander-mode: 任务预设订阅');

      ctx.effect(
        () =>
          ctx.configForms.whileServed([SETTINGS_NS], () =>
            ctx.slots.inject(ROW_CONFIG_SLOT, () =>
              ctx.slots.register(
                {
                  name: ROW_CONFIG_SLOT,
                  key: ROW_CONFIG_KEY,
                  locale: NS,
                  inject: () => card.inject(),
                },
                TaskPresetsCard,
              ),
            ),
          ),
        'commander-mode: 行配置页',
      );
    }

    exports.NS = NS;
    exports.SETTINGS_NS = SETTINGS_NS;
    exports.ROW_CONFIG_SLOT = ROW_CONFIG_SLOT;
    exports.ROW_CONFIG_KEY = ROW_CONFIG_KEY;
    exports.TASK_PRESETS_FIELD = TASK_PRESETS_FIELD;
    exports.ID_PATTERN = ID_PATTERN;
    exports.DEFAULT_TASK_PRESETS = DEFAULT_TASK_PRESETS;
    exports.DICTIONARIES = { zh, en };
    exports.ROLE_FIELDS = ROLE_FIELDS;
    exports.TEAM_FIELDS = TEAM_FIELDS;
    exports.resolveFieldSpec = resolveFieldSpec;
    exports.resolveFields = resolveFields;
    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
