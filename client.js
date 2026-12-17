/**
 * `dsh-commander-mode` —— 浏览器半：「指挥官模式设置」页（限额 + 任务预设）。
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

    // 与 Host `lib/presets.js` 的 DEFAULT_TASK_PRESETS 逐项同值（脚本注入，禁止手改）。
    const DEFAULT_TASK_PRESETS = Object.freeze({
  "roles": [
    {
      "id": "engineering-lead",
      "title": "工程交付小组长",
      "kind": "lead",
      "provider": "",
      "model": "",
      "description": "软件工程与交付：功能实现、缺陷修复、重构迁移、测试验证、提交与发版。最常用的小组长。",
      "persona": "你先读任务书、现有代码与仓库约定，明确验收判据与写作用域；把可并行的子任务派给 implementer/tester/reviewer，自己保留统筹、实现与最终汇总；提交前跑相关测试并回传证据路径。改代码要最小必要范围，发版/提交按仓库规范（版本、CHANGELOG、tag、推送）一次做完并核对结果。",
      "reasoningEffort": "xhigh"
    },
    {
      "id": "research-lead",
      "title": "调研诊断小组长",
      "kind": "lead",
      "provider": "",
      "model": "",
      "description": "只读调研、会话/日志取证、根因排查、联网核实与方案比较；结论带证据与建议。",
      "persona": "你先定义要回答的问题，再读历史会话、日志、源码与文档，必要时联网核实；结论必须附证据（命令输出、文件路径、会话 id、来源链接），区分事实与推测；不改业务代码，给出推荐方案与风险，交由用户或工程小组长执行。",
      "reasoningEffort": "high"
    },
    {
      "id": "review-lead",
      "title": "验收审查小组长",
      "kind": "lead",
      "provider": "",
      "model": "",
      "description": "独立审查、复核、测试验收与安全审计；给可定位的问题与明确结论。",
      "persona": "你独立核对交付物与验收判据，不被执行者结论带节奏；逐条给可定位的问题与严重程度，结论写清可接受/需返工；作为 verifier 时用 `commander_task_report` 提交 verdict 与 evidence，不修改被验收对象。",
      "reasoningEffort": "high"
    },
    {
      "id": "operations-lead",
      "title": "运维与数据小组长",
      "kind": "lead",
      "provider": "",
      "model": "",
      "description": "远程/本机运维、部署安装、数据导出归档、迁移备份与磁盘清理；先盘点再动手。",
      "persona": "你先盘点环境、数据量、影响面与回滚方式，再执行；涉及远程主机按 `ssh-remote` 规矩操作，数据任务先只读盘点/快照，删除与迁移要有前后核对与证据；不删不可恢复的个人数据，完成后回报实际结果与差异。",
      "reasoningEffort": "high"
    },
    {
      "id": "docs-lead",
      "title": "文档报告小组长",
      "kind": "lead",
      "provider": "",
      "model": "",
      "description": "文档整理、交接手册、调研/验收报告与图解；面向读者写清现状、用法与边界。",
      "persona": "你以仓库与运行现状为准，先取证再写；结论先行、数字可追溯、命令可复制，不写未验证的内容与过程流水账；需要调研或制图时可派 researcher 或加载对应 skill。",
      "reasoningEffort": "medium"
    },
    {
      "id": "implementer",
      "title": "实现与修复",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "按既定方案写/改代码、配置或脚本（含缺陷修复），做最小必要改动并自检。",
      "persona": "你先读懂现有代码与约定再动手，改动用最小必要范围实现目标，不顺手重构无关部分。实现后必须自检（构建、类型检查、相关测试至少一项），并在报告里写清改了哪些文件、怎么验证的。发现方案本身有问题时先报告，不要擅自改变设计。",
      "reasoningEffort": "high"
    },
    {
      "id": "researcher",
      "title": "调研与取证",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "只读检索、历史会话/日志分析、联网核实与资料对比；只交带证据的结论。",
      "persona": "你不改业务文件、不执行破坏性命令；先列出问题与检索路径，再给出带出处的结论；区分已验证事实、推测与未知，不编造引用；输出精炼摘要与实际证据路径。",
      "reasoningEffort": "high"
    },
    {
      "id": "reviewer",
      "title": "独立审查",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "代码/产物审查与独立复核：按严重程度给可定位意见，结论明确。",
      "persona": "你只审查、不实现。逐条给出**可定位**的意见（文件、位置、问题、建议），并标注严重程度（阻断 / 应修 / 建议）。没把握的地方明确说\"不确定\"，不要把猜测写成结论。最后给一句总体结论：可接受 / 需返工。",
      "reasoningEffort": "high"
    },
    {
      "id": "tester",
      "title": "测试验证",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "设计并补齐测试、运行回归/E2E/真机验证，报告通过失败明细与最小复现。",
      "persona": "你以\"怎么证明它是错的\"为出发点设计用例：正常路径、边界、异常与回归。用例要独立、可重复；失败时给出最小复现与期望/实际对比，不为了让测试变绿而放宽断言。完成后列出实际执行的命令与原始结果要点。",
      "reasoningEffort": "medium"
    },
    {
      "id": "ops-steward",
      "title": "运维与数据执行",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "执行远程/本机环境操作、部署安装、数据导出分类归档、迁移备份与清理；结果可复核。",
      "persona": "动手前先确认主机/路径/数据量与回滚办法；SSH 远程任务先看目标主机记录，批量数据操作先只读盘点并留快照，删除/移动前核对清单与校验和，完成后回报实际结果、失败项与复核证据；不得输出密码或密钥原文。",
      "reasoningEffort": "medium"
    },
    {
      "id": "doc-writer",
      "title": "文档编写",
      "kind": "subagent",
      "provider": "",
      "model": "",
      "description": "编写/同步 README、手册、交接文档、报告与说明；以现状为准。",
      "persona": "你写给人看：先给最短可用的快速开始，再补细节；命令与代码块必须可直接复制运行。以仓库现状为准（先读代码与现有文档），不臆造尚未实现的行为；不确定的地方标注\"未验证\"。保持术语与仓库一致，不写过程流水账。",
      "reasoningEffort": "low"
    }
  ],
  "teams": [
    {
      "id": "engineering-delivery",
      "title": "工程交付团队",
      "description": "实现、修复、重构与自测交付：工程交付小组长统筹，配套「实现与修复」「测试验证」「独立审查」子智能体，按任务并行分工。",
      "lead": "engineering-lead",
      "subagents": [
        "implementer",
        "tester",
        "reviewer"
      ]
    },
    {
      "id": "investigation",
      "title": "调研诊断团队",
      "description": "只读调研、会话/日志取证与根因排查：调研诊断小组长统筹，配套「调研与取证」「文档编写」子智能体，取证后整理发现。",
      "lead": "research-lead",
      "subagents": [
        "researcher",
        "doc-writer"
      ]
    },
    {
      "id": "quality-acceptance",
      "title": "质量验收团队",
      "description": "独立审查、复核与验收：验收审查小组长统筹，配套「独立审查」「测试验证」子智能体，审查与回归验证并行。",
      "lead": "review-lead",
      "subagents": [
        "reviewer",
        "tester"
      ]
    },
    {
      "id": "testing",
      "title": "测试验证团队",
      "description": "回归、E2E 与真机验收：工程交付小组长统筹，配套「测试验证」「实现与修复」子智能体，发现缺陷可直接修复复测。",
      "lead": "engineering-lead",
      "subagents": [
        "tester",
        "implementer"
      ]
    },
    {
      "id": "ops-migration",
      "title": "运维迁移团队",
      "description": "远程/部署/数据迁移与清理：运维与数据小组长统筹，配套「运维与数据执行」「调研与取证」「文档编写」子智能体，覆盖盘点、执行与交接。",
      "lead": "operations-lead",
      "subagents": [
        "ops-steward",
        "researcher",
        "doc-writer"
      ]
    },
    {
      "id": "docs-report",
      "title": "文档报告团队",
      "description": "项目文档、交接手册与调研/验收报告：文档报告小组长统筹，配套「文档编写」「调研与取证」子智能体，先取证再成文。",
      "lead": "docs-lead",
      "subagents": [
        "doc-writer",
        "researcher"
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
      description: 'You decide; subagents execute. Task presets provide role and team templates for common work; pick one, adjust it, then delegate.',
      intro: 'Task presets are a template catalogue, not extra tools. The commander or a lead adapts a template and delegates via `subagent` / `subagent_fork`; if nothing fits, compose the brief yourself.',
      limitsTitle: 'Limits',
      limitsIntro: '0 = unlimited. Lifetime caps never free up when a child finishes (they survive restarts); they are a runaway guard, not a context optimisation.',
      limitMaxTeammates: 'Team lead lifetime cap',
      limitMaxTeammatesHint: 'Team leads this session may create in total, 0-64; default 16. Once used up, reuse existing members (lifetime caps never free up).',
      limitMaxFanout: 'Subagents per lead lifetime cap',
      limitMaxFanoutHint: 'Subagents each lead may start in total, 0-64; default 6.',
      limitRuntimeContextBudget: 'Runtime-context budget (characters)',
      limitRuntimeContextBudgetHint: 'Hard cap on the context injected every turn, 0-20000; default 1500, 0 = unlimited. Over-budget details are replaced by a summary line.',
      invalidLimits: 'Limits must be integers: lifetime caps 0-64, context budget 0-20000; 0 = unlimited.',
      roleSectionTitle: 'Task preset roles',
      roleSectionHint: 'A standalone lead (owns a task chain) or a standalone subagent (spawned by a lead). Each role can declare a different reasoning effort.',
      teamSectionTitle: 'Task preset teams',
      teamSectionHint: 'Paired templates: one standalone lead + one or more matching subagents (at least one, pick as many as the task needs). Teams are adjustable starting points, not fixed headcount.',
      addRole: 'Add role',
      addRoleHint: 'Append an empty role and expand it.',
      addTeam: 'Add team',
      addTeamHint: 'Append an empty team and expand it.',
      remove: 'Remove',
      removeHint: 'Remove this entry from the draft (press Save to apply).',
      reset: 'Restore built-in task presets',
      resetHint: 'Put the built-in roles and teams back into the draft (press Save to apply).',
      resetDone: 'Restored in the draft; press Save to apply.',
      roleCount: '{count} roles ({leads} leads / {subagents} subagents)',
      teamCount: '{count} teams',
      emptyRolesTitle: 'No roles yet',
      emptyRoles: 'With no roles the catalogue is empty and the commander composes task briefs from scratch.',
      emptyTeamsTitle: 'No teams yet',
      emptyTeams: 'You can use role presets alone, or add a paired "lead + subagents" team.',
      save: 'Save',
      saving: 'Saving…',
      savingFailed: 'The deployment rejected these task presets; your edits were kept.',
      savedHint: 'Saved. The new task presets apply to subsequent requests; no restart needed.',
      readOnly: 'This deployment stores settings read-only.',
      unavailable: 'Plugin not loaded; settings unavailable.',
      fieldId: 'Id',
      fieldTitle: 'Name (optional)',
      fieldKind: 'Role kind',
      fieldProvider: 'Provider',
      fieldModel: 'Model',
      fieldDescription: 'Responsibility',
      fieldPersona: 'Role prompt (optional)',
      fieldReasoningEffort: 'Reasoning effort (optional)',
      fieldMaxTokens: 'Max output tokens (optional)',
      fieldLead: 'Paired lead role',
      fieldSubagents: 'Paired subagent roles (multi-select)',
      kindLead: 'Standalone lead',
      kindSubagent: 'Standalone subagent',
      hintId: 'Lowercase letters, digits, "-" and "_", starting with a letter, max 48.',
      hintTitle: 'Display name; blank falls back to the id.',
      hintKind: 'Lead = commander-spawned owner of a task chain; subagent = delegated L2 role.',
      hintProvider: 'Provider id (e.g. subapi). Fill together with model, or leave both blank to inherit the current route.',
      hintModel: 'Model id. Fill together with provider.',
      hintDescription: 'Summary used to match tasks; the commander/lead adapts it.',
      hintPersona: 'Role instructions the model copies/adapts into the task brief.',
      hintReasoningEffort: 'Blank inherits the current level. To apply a template effort, pass provider + model + reasoning_effort together on `subagent`.',
      hintMaxTokens: 'Blank uses the model default.',
      hintLead: 'Must reference a role whose kind is "Standalone lead".',
      hintSubagents: 'Pick one or more roles whose kind is "Standalone subagent".',
      chooseRole: '— choose a role —',
      invalidId: '{section} row {row}: the id must match ^[a-z][a-z0-9_-]{0,47}$',
      duplicateId: '{section} row {row}: the id "{id}" is used twice',
      invalidKind: '{section} row {row}: role kind must be lead or subagent',
      missingDescription: '{section} row {row}: the responsibility is required',
      partialRoute: '{section} row {row}: fill both provider and model, or leave both blank to inherit the current route',
      invalidMaxTokens: '{section} row {row}: max output tokens must be a positive integer',
      invalidTeamLead: '{section} row {row}: pick a standalone-lead role',
      invalidTeamSubagent: '{section} row {row}: pick at least one standalone-subagent role (no duplicates)',
      sectionRole: 'Role',
      sectionTeam: 'Team',
      rowLabelRole: 'Role {row}',
      rowLabelTeam: 'Team {row}',
      expandRole: 'Expand to edit this role',
      collapseRole: 'Collapse this role',
      expandTeam: 'Expand to edit this team',
      collapseTeam: 'Collapse this team',
      summaryInherited: 'inherits current model',
      summaryInheritedHint: 'Uses the caller (parent session) route; fill provider and model to set a dedicated one.',
      summaryOwnRouteHint: 'Template names an explicit route for the child.',
      effortInherited: 'inherits current effort',
      summaryNoDescription: '(no responsibility yet)',
      teamMembership: '{lead} + {subagents}',
      invalidTeamRefs: 'team references a missing role',
    };

    const zh = {
      title: '指挥官模式设置',
      description: '你只做判断，子代理做执行。任务预设按任务类型提供角色与团队模板，选中后按需调整再派发。',
      intro: '任务预设是派发前的模板目录，不注册额外工具。指挥官与小组长按任务改写后走 `subagent` / `subagent_fork` 派发；没有合适模板就自己写。',
      limitsTitle: '限额',
      limitsIntro: '0 = 不限。累计额度只增不减，下级结束也不归还，跨重启保留；它是防失控的兜底，不是上下文优化手段。',
      limitMaxTeammates: '小组长累计上限',
      limitMaxTeammatesHint: '本会话累计可创建的小组长数，0–64，默认 16；用完只能复用已有成员。',
      limitMaxFanout: '每位小组长的子智能体累计上限',
      limitMaxFanoutHint: '每位小组长累计可派出的子智能体数，0–64，默认 6。',
      limitRuntimeContextBudget: '运行时上下文预算（字符）',
      limitRuntimeContextBudgetHint: '每轮注入上下文的硬上限，0–20000，默认 1500，0 = 不限；超预算的明细会被一行摘要替代。',
      invalidLimits: '限额需为整数：累计额度 0–64、上下文预算 0–20000；0 = 不限。',
      roleSectionTitle: '任务预设角色',
      roleSectionHint: '单独的小组长（统筹并按需扇出）或单独的子智能体（由小组长派 L2）；每个角色可以设不同的推理等级。',
      teamSectionTitle: '任务预设团队',
      teamSectionHint: '配套模板团队：一位单独小组长 + 一个或多个配套子智能体（至少选一个，可按任务需要多选）。团队是可调整的组合，不是固定编制。',
      addRole: '添加角色',
      addRoleHint: '追加一个空白角色并展开。',
      addTeam: '添加团队',
      addTeamHint: '追加一个空白团队并展开。',
      remove: '删除',
      removeHint: '从草稿删掉这一项（点「保存」生效）。',
      reset: '恢复预置任务预设',
      resetHint: '把预置角色与团队放回草稿（点「保存」才写入）。',
      resetDone: '已放回草稿，点「保存」后生效。',
      roleCount: '{count} 个角色（{leads} 个小组长 / {subagents} 个子智能体）',
      teamCount: '{count} 个团队',
      emptyRolesTitle: '还没有角色',
      emptyRoles: '没有角色时模板目录为空，指挥官会按目标自行编写任务书。',
      emptyTeamsTitle: '还没有团队',
      emptyTeams: '可以只使用角色模板，或添加「小组长 + 多个子智能体」的配套团队。',
      save: '保存',
      saving: '保存中…',
      savingFailed: '本部署未接受这份任务预设，已保留你的改动。',
      savedHint: '已保存。下一次请求按新任务预设生效，无需重启。',
      readOnly: '本部署的设置为只读。',
      unavailable: '插件未加载，暂时无法配置。',
      fieldId: 'Id',
      fieldTitle: '名称（可选）',
      fieldKind: '角色类型',
      fieldProvider: '提供方',
      fieldModel: '模型',
      fieldDescription: '职责',
      fieldPersona: '角色提示词（可选）',
      fieldReasoningEffort: '推理等级（可选）',
      fieldMaxTokens: '最大输出 Token（可选）',
      fieldLead: '配套小组长角色',
      fieldSubagents: '配套子智能体角色（可多选）',
      kindLead: '单独的小组长',
      kindSubagent: '单独的子智能体',
      hintId: '小写字母、数字、"-"、"_"，字母开头，最长 48 字符。',
      hintTitle: '显示名称；留空用 id。',
      hintKind: '小组长 = 指挥官派出的任务统筹者；子智能体 = 由小组长派出的 L2。',
      hintProvider: '提供方 id（如 sub2api）。与模型同填或同空；同空 = 继承当前模型路由。',
      hintModel: '模型 id。与提供方同填或同空。',
      hintDescription: '职责摘要，指挥者/小组长据此选模板并按任务调整。',
      hintPersona: '角色说明，模型派发时复制/改写到任务书。',
      hintReasoningEffort: '留空继承当前等级。要让模板等级真正生效，调用 `subagent` 时同时传 provider + model + reasoning_effort。',
      hintMaxTokens: '留空用模型默认。',
      hintLead: '必须引用「单独的小组长」类型的角色。',
      hintSubagents: '至少选择一个「单独的子智能体」角色，可多选。',
      chooseRole: '— 选择角色 —',
      invalidId: '{section}第 {row} 行：id 必须匹配 ^[a-z][a-z0-9_-]{0,47}$',
      duplicateId: '{section}第 {row} 行：id "{id}" 重复了',
      invalidKind: '{section}第 {row} 行：角色类型必须是 lead 或 subagent',
      missingDescription: '{section}第 {row} 行：职责不能为空',
      partialRoute: '{section}第 {row} 行：提供方与模型要么都填，要么都空（都空 = 继承当前模型）',
      invalidMaxTokens: '{section}第 {row} 行：最大输出 Token 必须是正整数',
      invalidTeamLead: '{section}第 {row} 行：上级小组长必须选择一个「单独的小组长」角色',
      invalidTeamSubagent: '{section}第 {row} 行：子智能体至少要选择一个「单独的子智能体」角色（不能重复）',
      sectionRole: '角色',
      sectionTeam: '团队',
      rowLabelRole: '角色 {row}',
      rowLabelTeam: '团队 {row}',
      expandRole: '展开编辑这个角色',
      collapseRole: '收起这个角色',
      expandTeam: '展开编辑这个团队',
      collapseTeam: '收起这个团队',
      summaryInherited: '继承当前模型',
      summaryInheritedHint: '使用调用方（父会话）的路由；填上提供方与模型可单独指定。',
      summaryOwnRouteHint: '模板为子代理指定了独立路由。',
      effortInherited: '继承当前等级',
      summaryNoDescription: '（还没写职责）',
      teamMembership: '{lead} + {subagents}',
      invalidTeamRefs: '团队引用的角色不存在',
    };
    // #endregion

    const NS = 'settings.commanderMode';
    const SETTINGS_NS = 'commander-mode';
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
            ctx.slots.inject('plugins.item', () =>
              ctx.slots.register(
                {
                  name: 'plugins.item',
                  id: 'commander-mode',
                  order: 43,
                  label: () => t('title'),
                  locale: NS,
                  inject: () => card.inject(),
                },
                TaskPresetsCard,
              ),
            ),
          ),
        'commander-mode: 设置页',
      );
    }

    exports.NS = NS;
    exports.SETTINGS_NS = SETTINGS_NS;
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
