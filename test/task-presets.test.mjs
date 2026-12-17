/**
 * 任务预设（通用职位库 + 团队编制）的纯函数、渲染、配置读取与客户端同源门禁。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { Config, resolveConfig, KNOWN_CONFIG_KEYS, DEPRECATED_CONFIG_KEYS } from '../lib/config.js';
import {
  cloneDefaultTaskPresets,
  DEFAULT_TASK_PRESETS,
  DEFAULT_TASK_ROLES,
  DEFAULT_TASK_TEAMS,
  defaultTaskRoleIds,
  defaultTaskTeamIds,
} from '../lib/presets.js';
import {
  TASK_PRESET_CATALOG_BUDGET,
  migrateLegacySpecialists,
  normalizeTaskPresets,
  renderTaskPresetCatalog,
  resolveTaskPresets,
} from '../lib/task-presets.js';
import { apply as applyCommander } from '../agent.js';
import { makeCtx, makeSettings, LEAD, TEAMMATE, SUBAGENT } from './helpers.mjs';
import './helpers/isolate-dsh-home.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('出厂任务预设：通用职位库（2 负责人岗位 + 7 成员岗位）与 7 个团队编制，职位跨团队复用', () => {
  const roles = DEFAULT_TASK_ROLES;
  const leads = roles.filter((role) => role.kind === 'lead');
  const subagents = roles.filter((role) => role.kind === 'subagent');
  assert.deepEqual(leads.map((role) => role.id), ['project-lead', 'tech-lead'], '默认应有 2 个负责人岗位');
  assert.deepEqual(
    subagents.map((role) => role.id),
    ['engineer', 'analyst', 'reviewer', 'tester', 'operator', 'writer', 'intern'],
    '默认应有 7 个通用成员岗位',
  );
  assert.deepEqual(
    defaultTaskRoleIds(),
    ['project-lead', 'tech-lead', 'engineer', 'analyst', 'reviewer', 'tester', 'operator', 'writer', 'intern'],
  );
  assert.equal(defaultTaskRoleIds().length, roles.length);
  assert.equal(new Set(defaultTaskRoleIds()).size, roles.length, '职位 id 不得重复');
  const expectedTeams = {
    'engineering-delivery': { lead: 'tech-lead', subagents: ['engineer', 'tester', 'reviewer'] },
    investigation: { lead: 'project-lead', subagents: ['analyst', 'reviewer', 'writer'] },
    'quality-acceptance': { lead: 'project-lead', subagents: ['reviewer', 'tester'] },
    testing: { lead: 'tech-lead', subagents: ['tester', 'engineer'] },
    'ops-migration': { lead: 'project-lead', subagents: ['operator', 'analyst', 'writer'] },
    'docs-report': { lead: 'project-lead', subagents: ['writer', 'intern', 'analyst', 'reviewer'] },
    'cross-functional': { lead: 'project-lead', subagents: ['engineer', 'analyst', 'reviewer', 'tester', 'operator', 'writer', 'intern'] },
  };
  assert.deepEqual(DEFAULT_TASK_TEAMS.map((team) => team.id), Object.keys(expectedTeams));
  assert.equal(DEFAULT_TASK_TEAMS.length, 7, '默认应有 7 个团队编制（含 cross-functional）');
  // 每类 kind 的 id 不藏在错误 kind 里；团队引用必须符合 kind 约定。
  const byId = new Map(roles.map((role) => [role.id, role]));
  const reuse = new Map(subagents.map((role) => [role.id, 0]));
  const usedLeads = new Set();
  for (const team of DEFAULT_TASK_TEAMS) {
    const expected = expectedTeams[team.id];
    assert.equal(team.lead, expected.lead, `${team.id} 的负责人岗位不符合预期`);
    assert.deepEqual(team.subagents, expected.subagents, `${team.id} 的成员岗位不符合预期`);
    assert.equal(byId.get(team.lead)?.kind, 'lead', `${team.id} 的负责人必须引用负责人岗位`);
    usedLeads.add(team.lead);
    assert.ok(Array.isArray(team.subagents), `${team.id} 的 subagents 必须是数组`);
    assert.ok(team.subagents.length >= 2, `${team.id} 默认团队编制应配套至少 2 个成员岗位，当前 ${team.subagents.length}`);
    assert.equal(new Set(team.subagents).size, team.subagents.length, `${team.id} 的 subagents 不得重复`);
    for (const subagentId of team.subagents) {
      assert.equal(byId.get(subagentId)?.kind, 'subagent', `${team.id} 的 ${subagentId} 必须引用成员岗位`);
      reuse.set(subagentId, (reuse.get(subagentId) ?? 0) + 1);
    }
    assert.equal('subagent' in team, false, `${team.id} 不得残留旧单数字段 subagent`);
    assert.ok(team.title && team.description);
    assert.ok(!('provider' in team) && !('model' in team), '团队编制不直接绑定模型，职位各自绑定');
  }
  assert.equal(DEFAULT_TASK_TEAMS.find((team) => team.id === 'cross-functional').subagents.length, 7, '综合项目组应含 7 个成员岗位');
  assert.equal(DEFAULT_TASK_TEAMS.find((team) => team.id === 'docs-report').subagents.length, 4, '文档报告团队应含 4 个成员岗位');
  const internTeams = DEFAULT_TASK_TEAMS.filter((team) => team.subagents.includes('intern')).map((team) => team.id);
  assert.deepEqual(internTeams, ['docs-report', 'cross-functional'], '实习生（打杂）应被 docs-report 与 cross-functional 两个团队复用');
  assert.deepEqual([...usedLeads].sort(), ['project-lead', 'tech-lead'], '两个负责人岗位都应被团队编制使用');
  for (const role of subagents) {
    assert.ok(reuse.get(role.id) >= 2, `${role.id} 应跨至少 2 个团队复用（当前 ${reuse.get(role.id)}）`);
  }
  assert.deepEqual(defaultTaskTeamIds(), DEFAULT_TASK_TEAMS.map((team) => team.id));
  // 「推理等级不同」：至少覆盖 4 个不同档位（low/medium/high/xhigh）。
  const levels = new Set(roles.map((role) => role.reasoningEffort));
  assert.ok(levels.size >= 4, `默认职位应体现不同推理等级，当前只有 ${[...levels].join(', ')}`);
  assert.equal(byId.get('project-lead').reasoningEffort, 'xhigh');
  assert.equal(byId.get('tech-lead').reasoningEffort, 'high');
  assert.equal(byId.get('tester').reasoningEffort, 'medium');
  assert.equal(byId.get('operator').reasoningEffort, 'medium');
  assert.equal(byId.get('writer').reasoningEffort, 'low');
  assert.equal(byId.get('intern').reasoningEffort, 'low');
  assert.equal(roles.some((role) => role.id === 'clerk' || role.title.includes('文员')), false, '默认职位库不得再含 clerk/文员');
  for (const role of roles) {
    assert.ok(role.title && role.description && role.persona, `${role.id} 缺少模板内容`);
    assert.equal(role.provider, '', '出厂模板不得硬编码 provider');
    assert.equal(role.model, '', '出厂模板不得硬编码 model');
    assert.ok(role.reasoningEffort, `${role.id} 应声明建议推理等级`);
  }
});

test('实习生（打杂）（intern）成员岗位：title/等级/职责关键词与 writer 分工', () => {
  const intern = DEFAULT_TASK_ROLES.find((role) => role.id === 'intern');
  assert.ok(intern, '默认职位库应包含 intern');
  assert.equal(intern.title, '实习生（打杂）');
  assert.equal(intern.kind, 'subagent');
  assert.equal(intern.provider, '');
  assert.equal(intern.model, '');
  assert.equal(intern.reasoningEffort, 'low');
  for (const keyword of ['通用辅助岗位', '打杂', '数据标注', '数据整理', '录入', '工作文档', '表格', '汇总', '文件归档', '资料检索', '临时性', '规范', '自检']) {
    assert.ok(intern.description.includes(keyword), `intern 描述缺少关键词：${keyword}`);
  }
  for (const keyword of ['任务书', '样例', '输入/输出格式', '验收标准', '数据标注', '保留原始数据', '不臆测', '抽样自检', '记录数量与异常', '收款单', '报价单', '对账单', '台账', '报表', '汇总表', 'docx_', 'xlsx_', 'pptx_', 'pdf_', '重算', '渲染', '复杂版式', '金额', '缺项', '新增与删除项', '备份', '另存', '临时文件', '只交付指定格式', '敏感信息', '权限', 'writer', '文档工程师']) {
    assert.ok(intern.persona.includes(keyword), `intern persona 缺少关键词：${keyword}`);
  }
  const writer = DEFAULT_TASK_ROLES.find((role) => role.id === 'writer');
  assert.equal(writer.reasoningEffort, 'low', 'writer 保持 low');
  assert.ok(writer.description.includes('README') && intern.description.includes('通用辅助岗位'));
  assert.equal(DEFAULT_TASK_ROLES.some((role) => role.id === 'clerk'), false, '默认职位库不得保留 clerk');
});

test('resolveTaskPresets：无 taskPresets 时用出厂预置；显式 taskPresets 时用显式值（含空）', () => {
  assert.deepEqual(resolveTaskPresets({}), cloneDefaultTaskPresets());
  const explicit = {
    roles: [{ id: 'mine', kind: 'lead', description: '自定义', provider: '', model: '' }],
    teams: [],
  };
  const resolved = resolveTaskPresets({ taskPresets: explicit });
  assert.deepEqual(resolved.roles.map((role) => role.id), ['mine']);
  assert.equal(resolved.roles[0].title, 'mine', 'title 留空时回落到 id');
  assert.deepEqual(resolved.teams, []);
  // 显式空对象（用户清空）不应被当成"缺省"去套出厂预置。
  const cleared = resolveTaskPresets({ taskPresets: { roles: [], teams: [] } });
  assert.deepEqual(cleared, { roles: [], teams: [] });
});

test('normalizeTaskPresets：坏角色/坏团队被跳过并 warn，不把非法引用带进渲染', () => {
  const warnings = [];
  const logger = { warn: (...args) => warnings.push(args.map(String).join(' ')) };
  const raw = {
    roles: [
      { id: 'ok-lead', title: '好', kind: 'lead', description: 'ok', provider: '', model: '', reasoningEffort: 'high' },
      { id: 'bad-id', title: '坏', kind: 'nope', description: 'x' },
      { id: 'ok-lead', title: '重复', kind: 'lead', description: '重复 id' },
      { id: 'partial', kind: 'subagent', description: '路由只填一半', provider: 'p', model: '' },
      { id: 'ok-sub', kind: 'subagent', description: 'ok sub', provider: 'p', model: 'm', reasoningEffort: 'low', maxTokens: 128 },
      { id: 'ok-sub-2', kind: 'subagent', description: 'ok sub 2', provider: '', model: '' },
      { id: 'no-desc', kind: 'lead', description: '   ' },
    ],
    teams: [
      { id: 'multi', title: '多子智能体团队', lead: 'ok-lead', subagents: ['ok-sub', 'ok-sub-2'], description: 'ok team' },
      { id: 'legacy', lead: 'ok-lead', subagent: 'ok-sub', description: '旧单数 subagent 兼容' },
      { id: 'dedupe', title: '重复去重', lead: 'ok-lead', subagents: ['ok-sub', 'ok-sub-2', 'ok-sub'], description: 'dedupe' },
      { id: 'bad-lead', lead: 'ok-sub', subagents: ['ok-sub'], description: 'lead 指向 subagent 角色' },
      { id: 'bad-sub-kind', lead: 'ok-lead', subagents: ['ok-sub', 'ok-lead'], description: '成员指向 lead 角色' },
      { id: 'missing-sub', lead: 'ok-lead', subagents: ['ok-sub', 'missing'], description: '成员不存在' },
      { id: 'empty-subs', lead: 'ok-lead', subagents: [], description: '空成员数组' },
      { id: 'blank-sub', lead: 'ok-lead', subagents: ['ok-sub', '   '], description: '空白成员' },
      { id: 'no-subs', lead: 'ok-lead', description: '缺少 subagents' },
    ],
  };
  const out = normalizeTaskPresets(raw, { logger });
  assert.deepEqual(out.roles.map((role) => role.id), ['ok-lead', 'ok-sub', 'ok-sub-2']);
  assert.deepEqual(out.teams.map((team) => team.id), ['multi', 'legacy', 'dedupe']);
  const byTeam = new Map(out.teams.map((team) => [team.id, team]));
  assert.deepEqual(byTeam.get('multi').subagents, ['ok-sub', 'ok-sub-2']);
  assert.deepEqual(byTeam.get('legacy').subagents, ['ok-sub'], '旧单数 subagent 应迁移为单元素数组');
  assert.equal('subagent' in byTeam.get('legacy'), false, '规范化输出不得残留单数 subagent 字段');
  assert.deepEqual(byTeam.get('dedupe').subagents, ['ok-sub', 'ok-sub-2'], '重复成员去重并保持顺序');
  assert.ok(warnings.length >= 10, `每个被拒绝的条目都应有 warn，当前 ${warnings.length}：${warnings.join(' | ')}`);
  for (const rejectedId of ['bad-lead', 'bad-sub-kind', 'missing-sub', 'empty-subs', 'blank-sub', 'no-subs']) {
    assert.ok(warnings.some((line) => line.includes(rejectedId)), `被拒团队 ${rejectedId} 应有 warn`);
  }
  assert.equal(out.roles[1].maxTokens, 128);
  assert.equal(out.roles[1].reasoningEffort, 'low');
});

test('旧 specialists 配置迁移：旧出厂 id 映射为新通用成员岗位，保留路由/职责/提示词，title 为空回落新默认', () => {
  const legacy = [
    { id: 'implementer', provider: 'p', model: 'm', description: '旧实现专家', persona: '旧实现提示词', reasoningEffort: 'high' },
    { id: 'researcher', description: '旧调研专家' },
    { id: 'reviewer', title: '我的审查岗位', description: '旧审查专家' },
    { id: 'tester', description: '旧测试专家' },
    { id: 'ops-steward', description: '旧运维专家' },
    { id: 'doc-writer', description: '旧文档专家' },
    { id: 'custom-role', description: '自定义角色' },
  ];
  assert.ok(DEPRECATED_CONFIG_KEYS.includes('specialists'));
  assert.ok(DEPRECATED_CONFIG_KEYS.includes('maxSpecialists'));
  const migrated = resolveTaskPresets({ specialists: legacy, maxSpecialists: 20 });
  const leads = migrated.roles.filter((role) => role.kind === 'lead');
  const subs = migrated.roles.filter((role) => role.kind === 'subagent');
  assert.deepEqual(leads.map((role) => role.id), ['project-lead', 'tech-lead'], '迁移时补上出厂负责人岗位');
  const byId = new Map(subs.map((role) => [role.id, role]));
  assert.deepEqual([...byId.keys()].sort(), ['analyst', 'custom-role', 'engineer', 'operator', 'reviewer', 'tester', 'writer']);
  for (const role of subs) assert.equal(role.kind, 'subagent', `${role.id} 必须迁移为成员岗位`);
  // 映射 + 保留 provider/model/description/persona/reasoningEffort + title 回落新默认 title。
  assert.equal(byId.get('engineer').title, '研发工程师', 'implementer 映射为 engineer 且 title 回落新默认');
  assert.equal(byId.get('engineer').provider, 'p');
  assert.equal(byId.get('engineer').model, 'm');
  assert.equal(byId.get('engineer').description, '旧实现专家');
  assert.equal(byId.get('engineer').persona, '旧实现提示词');
  assert.equal(byId.get('engineer').reasoningEffort, 'high');
  assert.equal(byId.get('analyst').title, '调研分析师', 'researcher 映射为 analyst');
  assert.equal(byId.get('operator').title, '运维工程师', 'ops-steward 映射为 operator');
  assert.equal(byId.get('writer').title, '文档工程师', 'doc-writer 映射为 writer');
  assert.equal(byId.get('tester').title, '测试工程师', 'tester 同名映射且 title 回落新默认');
  assert.equal(byId.get('reviewer').title, '我的审查岗位', '原有 title 必须保留');
  assert.equal(byId.get('custom-role').title, 'custom-role', '未知旧 id 保留并回落 id');
  // 全部 6 个成员岗位都可用时，7 个团队编制全部保留。
  assert.deepEqual(migrated.teams.map((team) => team.id), [
    'engineering-delivery', 'investigation', 'quality-acceptance', 'testing', 'ops-migration', 'docs-report', 'cross-functional',
  ]);
  // 显式 taskPresets 优先于旧字段。
  const direct = resolveTaskPresets({ taskPresets: { roles: [], teams: [] }, specialists: legacy });
  assert.deepEqual(direct, { roles: [], teams: [] });
});

test('旧 specialists 迁移按可用成员收窄团队编制：只保留至少有一员的团队', () => {
  const migrated = resolveTaskPresets({
    specialists: [
      { id: 'implementer', provider: 'p', model: 'm', description: '旧实现专家' },
      { id: 'custom-role', description: '自定义角色' },
    ],
  });
  const subs = migrated.roles.filter((role) => role.kind === 'subagent');
  assert.deepEqual(subs.map((role) => role.id).sort(), ['custom-role', 'engineer']);
  assert.deepEqual(migrated.teams.map((team) => team.id).sort(), ['cross-functional', 'engineering-delivery', 'testing']);
  for (const team of migrated.teams) {
    assert.deepEqual(team.subagents, ['engineer'], `${team.id} 应只保留可用的 engineer`);
    assert.equal(migrated.roles.find((role) => role.id === team.lead)?.kind, 'lead', `${team.id} 的负责人岗位必须有效`);
  }
});

test('旧版显式保存的 taskPresets 保持原样不重写（不把旧职位自动替换为新版）', () => {
  const saved = {
    roles: [
      { id: 'engineering-lead', title: '工程交付小组长', kind: 'lead', description: '旧负责人', provider: '', model: '' },
      { id: 'implementer', title: '实现与修复', kind: 'subagent', description: '旧成员', provider: '', model: '' },
    ],
    teams: [
      { id: 'engineering-delivery', title: '工程交付团队', lead: 'engineering-lead', subagent: 'implementer', description: '旧保存团队' },
    ],
  };
  const resolved = resolveTaskPresets({ taskPresets: saved, specialists: [{ id: 'implementer', description: '不应被迁移' }] });
  assert.deepEqual(resolved.roles.map((role) => role.id), ['engineering-lead', 'implementer'], '显式 taskPresets 的旧职位不得被映射重写');
  assert.equal(resolved.teams.length, 1);
  assert.equal(resolved.teams[0].lead, 'engineering-lead');
  assert.deepEqual(resolved.teams[0].subagents, ['implementer'], '旧单数 subagent 仅规范化为数组，不改职位 id');
});

test('Config：taskPresets 是唯一新增的 volatile（不再有旧 specialists 键），旧键告警但不抛错', () => {
  assert.ok(KNOWN_CONFIG_KEYS.includes('taskPresets'));
  assert.equal(KNOWN_CONFIG_KEYS.includes('specialists'), false);
  assert.equal('specialists' in Config.dict, false);
  assert.equal('maxSpecialists' in Config.dict, false);
  assert.equal('asyncDelegation' in Config.dict, false);
  assert.equal(Config.dict.taskPresets.meta.volatile, true);
  const resolved = resolveConfig({ specialists: [], asyncDelegation: true });
  assert.ok(resolved.warnings.some((line) => line.includes('specialists')), '旧 specialists 应给迁移告警');
});

test('renderTaskPresetCatalog：指挥官看职位库+团队编制，L1 看成员岗位，L2 不重复注入', () => {
  const presets = cloneDefaultTaskPresets();
  const commanderText = renderTaskPresetCatalog(presets, { audience: 'commander', currentModel: { provider: 'subapi', model: 'deepseek-flash', reasoningEffort: 'xhigh' } });
  assert.ok(commanderText.includes('## 任务预设（职位库 + 团队编制；模板可调整，没有合适的就自己搓）'));
  assert.ok(commanderText.includes('当前模型路由：subapi/deepseek-flash（当前推理 xhigh）'));
  assert.ok(commanderText.includes('工程交付团队'));
  assert.ok(commanderText.includes('### 团队编制（负责人岗位 + 成员岗位）'));
  assert.ok(commanderText.includes('### 负责人岗位'));
  assert.ok(commanderText.includes('### 成员岗位'));
  assert.ok(commanderText.includes('project-lead'));
  assert.ok(commanderText.includes('tech-lead'));
  assert.ok(commanderText.includes('engineer'));
  assert.ok(commanderText.includes('intern'));
  assert.ok(commanderText.includes('实习生（打杂）'));
  assert.equal(commanderText.includes('clerk'), false, '默认目录不得再出现 clerk');
  assert.equal(commanderText.includes('文员'), false, '默认目录不得再出现文员');
  assert.ok(commanderText.includes('cross-functional'));
  assert.equal(commanderText.includes('engineering-lead'), false, '不得再出现旧出厂负责人 id');
  assert.equal(commanderText.includes('implementer'), false, '不得再出现旧出厂成员 id');
  assert.equal(commanderText.includes('单独小组长角色'), false, '旧角色标题已移除');
  assert.equal(commanderText.includes('单独子智能体角色'), false, '旧角色标题已移除');
  const engineeringLine = commanderText.split('\n').find((line) => line.includes('`engineering-delivery`'));
  assert.ok(engineeringLine, '应渲染 engineering-delivery 团队');
  assert.ok(
    engineeringLine.includes('负责人=`tech-lead` + 成员=`engineer`、`tester`、`reviewer`'),
    `工程交付团队应列出负责人与多个成员：${engineeringLine}`,
  );
  const docsLine = commanderText.split('\n').find((line) => line.includes('`docs-report`'));
  assert.ok(docsLine, '应渲染 docs-report 团队');
  assert.ok(
    docsLine.includes('负责人=`project-lead` + 成员=`writer`、`intern`、`analyst`、`reviewer`'),
    `文档报告团队应包含实习生（打杂）：${docsLine}`,
  );
  const crossLine = commanderText.split('\n').find((line) => line.includes('`cross-functional`'));
  assert.ok(crossLine, '应渲染 cross-functional 团队');
  assert.ok(
    crossLine.includes('负责人=`project-lead` + 成员=`engineer`、`analyst`、`reviewer`、`tester`、`operator`、`writer`、`intern`'),
    `综合项目组应包含 7 个成员（含实习生（打杂））：${crossLine}`,
  );
  assert.ok(commanderText.includes('没有合适的职位或编制时，自己'));
  assert.ok(commanderText.includes('provider') && commanderText.includes('reasoning_effort'));
  assert.equal(TASK_PRESET_CATALOG_BUDGET, 4000, '预算保持 4000，不做企业级扩容');
  assert.ok(commanderText.length <= TASK_PRESET_CATALOG_BUDGET, `默认目录 ${commanderText.length} 超出预算 ${TASK_PRESET_CATALOG_BUDGET}`);
  assert.equal(commanderText.includes('subagent_<id>'), false, '不能再点名已移除的工具');

  const leadText = renderTaskPresetCatalog(presets, { audience: 'delegated' });
  assert.ok(leadText.includes('### 成员岗位（供你派 L2 使用）'));
  assert.equal(leadText.includes('工程交付团队'), false, 'L1 不需要团队编制目录');
  assert.equal(leadText.includes('### 负责人岗位'), false);
  assert.equal(leadText.includes('engineer'), true);
  assert.equal(leadText.includes('analyst'), true);

  assert.equal(renderTaskPresetCatalog({ roles: [], teams: [] }, { audience: 'commander' }), '');
  assert.equal(renderTaskPresetCatalog({ roles: [{ id: 'x', kind: 'lead', description: 'x' }], teams: [] }, { audience: 'delegated' }), '');
});

test('renderTaskPresetCatalog：兼容旧单数 subagent 字段的团队数据并渲染单个成员', () => {
  const text = renderTaskPresetCatalog({
    roles: [
      { id: 'lead-a', title: '负责人A', kind: 'lead', description: '负责统筹', provider: '', model: '' },
      { id: 'sub-a', title: '成员A', kind: 'subagent', description: '负责执行', provider: '', model: '' },
    ],
    teams: [{ id: 'legacy-team', title: '旧团队', description: '旧单数团队', lead: 'lead-a', subagent: 'sub-a' }],
  }, { audience: 'commander' });
  assert.ok(text.includes('`legacy-team` 旧团队：负责人=`lead-a` + 成员=`sub-a`'), `旧单数团队应可渲染：${text}`);
});

test('默认指挥官目录完整可见：所有默认职位/团队都出现且不被预算截断（5.2.2）', () => {
  const text = renderTaskPresetCatalog(cloneDefaultTaskPresets(), { audience: 'commander' });
  assert.ok(text.length <= TASK_PRESET_CATALOG_BUDGET, `默认目录 ${text.length} 超出预算 ${TASK_PRESET_CATALOG_BUDGET}`);
  assert.ok(text.length > 0, '默认目录不能为空');
  for (const role of DEFAULT_TASK_ROLES) {
    assert.ok(text.includes(`\`${role.id}\``), `默认目录缺少职位 ${role.id}（可能被 fitLines 截断）`);
  }
  for (const team of DEFAULT_TASK_TEAMS) {
    assert.ok(text.includes(`\`${team.id}\``), `默认目录缺少团队 ${team.id}（可能被 fitLines 截断）`);
  }
  assert.equal(text.includes('另有'), false, '默认目录不应含「另有 N 项未列出」截断提示');
  assert.equal(text.includes('未列出'), false, '默认目录不应含「未列出」截断提示');
});

test('renderTaskPresetCatalog：超预算时安全截断且保留省略提示', () => {
  const roles = Array.from({ length: 30 }, (_, index) => ({
    id: 'lead-' + index, title: '角色' + index, kind: 'lead', description: '很长的职责'.repeat(10), reasoningEffort: 'high',
  }));
  const text = renderTaskPresetCatalog({ roles, teams: [] }, { audience: 'commander', budget: 600 });
  assert.ok(text.length <= 600, `截断后仍超预算：${text.length}`);
  assert.ok(text.length > 0);
});

test('设置页客户端内置的默认任务预设与 Host 逐项同值（防漂移）', () => {
  const source = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');
  let exportsObject;
  const fakeRequire = (name) => {
    if (name === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null };
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return { SettingsForm: 'SettingsForm' };
    throw new Error(`unexpected require ${name}`);
  };
  const sandbox = { window: { __ModuleLoader__: { load(definition) { exportsObject = definition.factory(fakeRequire); } } } };
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  assert.deepEqual(
    JSON.parse(JSON.stringify(exportsObject.DEFAULT_TASK_PRESETS)),
    JSON.parse(JSON.stringify(DEFAULT_TASK_PRESETS)),
    'client.js 的默认任务预设与 lib/presets.js 不一致',
  );
  // 双语词典键一致。
  assert.deepEqual(Object.keys(exportsObject.DICTIONARIES.zh).sort(), Object.keys(exportsObject.DICTIONARIES.en).sort());
});

test('接线：模式行注入任务预设 section（指挥官/L1 可见，L2 不可见），并按 role/team 渲染', async () => {
  const settings = makeSettings();
  const made = makeCtx({ settings });
  applyCommander(made.ctx);
  const section = made.record.sections.find((entry) => entry.name === 'commander:task-presets');
  assert.ok(section, '必须注册 commander:task-presets section');
  const commanderText = section.text({ agent: { ...LEAD, model: { current: () => ({ provider: 'p', model: 'm', reasoningEffort: 'high' }) } } });
  assert.ok(commanderText.includes('任务预设'));
  assert.ok(commanderText.includes('当前模型路由：p/m（当前推理 high）'));
  assert.ok(commanderText.includes('tech-lead'));
  assert.ok(commanderText.includes('project-lead'));
  const leadText = section.text({ agent: TEAMMATE });
  assert.ok(leadText.includes('成员岗位'));
  assert.equal(leadText.includes('工程交付团队'), false);
  assert.equal(section.text({ agent: SUBAGENT }), '', 'L2 不再注入目录（保持上下文预算）');

  // 修改 settings.taskPresets 后 section 重新求值应立刻使用新值。
  settings.update({
    roles: [{ id: 'custom-lead', title: '自定义小组长', kind: 'lead', description: '自定义职责', provider: '', model: '', reasoningEffort: 'medium' }],
    teams: [],
  });
  const updated = section.text({ agent: LEAD });
  assert.ok(updated.includes('custom-lead'));
  assert.equal(updated.includes('project-lead'), false);
  assert.equal(updated.includes('tech-lead'), false);
});

test('模式行不再注册旧的一次性专家工具/独立专家 preset', () => {
  const made = makeCtx({ settings: makeSettings() });
  applyCommander(made.ctx);
  assert.deepEqual(made.record.presets, [], '不应再注册 specialist preset');
  const specialistTools = made.record.tools.filter((tool) => String(tool.name).startsWith('subagent_'));
  assert.deepEqual(specialistTools, [], '不应再注册 subagent_<id> 工具');
});

test('客户端 select/checks 字段必须经 resolveFieldSpec 解析出 options（5.0 崩溃 + 5.1 多选回归）', () => {
  const source = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');
  let exportsObject;
  const fakeRequire = (name) => {
    if (name === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null };
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return { SettingsForm: 'SettingsForm' };
    throw new Error(`unexpected require ${name}`);
  };
  const sandbox = { window: { __ModuleLoader__: { load(definition) { exportsObject = definition.factory(fakeRequire); } } } };
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  const optionSets = {
    kindOptions: [{ value: 'lead', label: 'L' }, { value: 'subagent', label: 'S' }],
    leadOptions: [{ value: '', label: '—' }],
    subagentOptions: [{ value: 'engineer', label: 'E' }, { value: 'tester', label: 'T' }],
  };
  for (const fields of [exportsObject.ROLE_FIELDS, exportsObject.TEAM_FIELDS]) {
    const resolved = exportsObject.resolveFields(fields, optionSets);
    for (const original of fields) {
      if (original.kind !== 'select' && original.kind !== 'checks') continue;
      assert.ok(typeof original.optionsKey === 'string' && original.optionsKey !== '', `${original.field} 是 ${original.kind} 但缺 optionsKey`);
      const spec = resolved.find((entry) => entry.field === original.field);
      assert.ok(Array.isArray(spec.options), `${original.field} 必须解析出 options 数组`);
      assert.ok(spec.options.length > 0);
    }
  }
  const subagentsField = exportsObject.TEAM_FIELDS.find((entry) => entry.field === 'subagents');
  assert.ok(subagentsField, 'TEAM_FIELDS 应有 subagents 字段');
  assert.equal(subagentsField.kind, 'checks', 'subagents 必须渲染为多选复选框');
  assert.equal(subagentsField.wide, true);
  assert.equal(exportsObject.TEAM_FIELDS.some((entry) => entry.field === 'subagent'), false, '不得残留旧单数 subagent 字段');
  const resolvedSubagents = exportsObject.resolveFields(exportsObject.TEAM_FIELDS, optionSets).find((entry) => entry.field === 'subagents');
  assert.deepEqual(resolvedSubagents.options.map((option) => option.value), ['engineer', 'tester'], 'checks 字段必须解析出成员岗位选项');
  assert.ok(source.includes("spec.kind === 'checks'"), 'client.js 需要 checks 渲染分支');
  assert.ok(source.includes("type: 'checkbox'"), 'checks 分支应渲染 checkbox');
  // 缺 options 时必须抛出带字段名的错误（不能只报 undefined.map）。
  assert.throws(
    () => exportsObject.resolveFieldSpec({ field: 'kind', kind: 'select', optionsKey: 'kindOptions' }, {}),
    /choice field "kind" has no options/,
  );
  assert.throws(
    () => exportsObject.resolveFieldSpec({ field: 'subagents', kind: 'checks', optionsKey: 'subagentOptions' }, {}),
    /choice field "subagents" has no options/,
  );
  // 源码里所有 select/checks 字段都必须走 resolveFields/TEAM_FIELDS 等解析路径，不得裸用 optionsKey。
  assert.ok(source.includes('resolveFields(ROLE_FIELDS, optionSets)'));
  assert.ok(source.includes('resolveFields(TEAM_FIELDS, optionSets)'));
  // 中英词典都带多选文案，不得残留旧单数字段文案。
  for (const lang of ['zh', 'en']) {
    const dict = exportsObject.DICTIONARIES[lang];
    assert.ok(dict.fieldSubagents && dict.hintSubagents, `${lang} 词典缺少多选字段文案`);
    assert.ok(dict.teamMembership.includes('{subagents}'), `${lang} teamMembership 应使用 {subagents}`);
    assert.equal('fieldSubagent' in dict, false, `${lang} 词典不得残留单数 fieldSubagent`);
    assert.equal('hintSubagent' in dict, false, `${lang} 词典不得残留单数 hintSubagent`);
  }
  // 5.2 职位库 + 团队编制 UI 语义。
  assert.equal(exportsObject.DICTIONARIES.zh.roleSectionTitle, '任务预设职位');
  assert.equal(exportsObject.DICTIONARIES.en.roleSectionTitle, 'Task preset positions');
  assert.equal(exportsObject.DICTIONARIES.zh.teamSectionTitle, '任务预设团队编制');
  assert.equal(exportsObject.DICTIONARIES.en.teamSectionTitle, 'Task preset team lineups');
  assert.equal(exportsObject.DICTIONARIES.zh.kindLead, '负责人岗位');
  assert.equal(exportsObject.DICTIONARIES.zh.kindSubagent, '成员岗位');
  assert.equal(exportsObject.DICTIONARIES.en.kindLead, 'Lead position');
  assert.equal(exportsObject.DICTIONARIES.en.kindSubagent, 'Team member');
  assert.equal(exportsObject.DICTIONARIES.zh.fieldSubagents, '成员岗位（可多选）');
  assert.equal(exportsObject.DICTIONARIES.en.fieldSubagents, 'Member positions (multi-select)');
  assert.ok(exportsObject.DICTIONARIES.zh.roleSectionHint.includes('同一职位可跨团队复用'));
  assert.ok(exportsObject.DICTIONARIES.zh.hintKind.includes('同一职位可跨团队复用'));
  assert.ok(exportsObject.DICTIONARIES.en.roleSectionHint.includes('reused across teams'));
});

test('模板/协议文案只让 subagent 接收推理覆盖，不声称 subagent_fork 支持覆盖', () => {
  const catalog = renderTaskPresetCatalog(cloneDefaultTaskPresets(), { audience: 'commander' });
  const forkLines = catalog.split('\n').filter((line) => line.includes('subagent_fork'));
  assert.ok(forkLines.length >= 1, '目录应说明 subagent_fork 的继承行为');
  for (const line of forkLines) {
    assert.ok(/继承父会话等级|不要用/.test(line), `subagent_fork 说明必须写清只继承、不能覆盖：${line}`);
    assert.equal(/调用 `subagent_fork` 时把 `provider`|`subagent_fork` 的 `provider`/.test(line), false, `不得让模型向 subagent_fork 传覆盖参数：${line}`);
  }
  const protocolSource = fs.readFileSync(path.join(ROOT, 'lib', 'protocol.js'), 'utf8');
  const projectLines = protocolSource.split('\n').map((line) => line.replaceAll('\\`', '`')).filter((line) => line.includes('模板的推理等级通过'));
  assert.ok(projectLines.length >= 1);
  assert.ok(projectLines.some((line) => line.includes('`subagent` 的 provider/model/reasoning_effort') && line.includes('`subagent_fork` 始终继承')));
});
