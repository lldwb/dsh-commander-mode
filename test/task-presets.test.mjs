/**
 * 任务预设（通用职位库 + 团队编制）的纯函数、渲染、配置读取与客户端同源门禁。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
  LEGACY_SPECIALIST_ROLE_MAP,
  TASK_PRESET_CATALOG_BUDGET,
  migrateLegacySpecialists,
  normalizeTaskPresets,
  renderTaskPresetCatalog,
  resolveTaskPresets,
} from '../lib/task-presets.js';
import { apply as applyCommander } from '../agent.js';
import { LEAD_ROLE_TEXT } from '../lib/lead-role.js';
import { makeCtx, makeSettings, LEAD, TEAMMATE, SUBAGENT } from './helpers.mjs';
import './helpers/isolate-dsh-home.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('出厂任务预设：精简职位库（2 负责人岗位 + 5 成员岗位）与 4 个团队编制，职位跨团队复用', () => {
  const roles = DEFAULT_TASK_ROLES;
  const leads = roles.filter((role) => role.kind === 'lead');
  const subagents = roles.filter((role) => role.kind === 'subagent');
  assert.deepEqual(leads.map((role) => role.id), ['project-lead', 'tech-lead'], '默认应有 2 个负责人岗位');
  assert.deepEqual(
    subagents.map((role) => role.id),
    ['engineer', 'analyst', 'reviewer', 'writer', 'intern'],
    '默认应有 5 个通用成员岗位（tester/operator 已合并进 reviewer/engineer）',
  );
  assert.deepEqual(
    defaultTaskRoleIds(),
    ['project-lead', 'tech-lead', 'engineer', 'analyst', 'reviewer', 'writer', 'intern'],
  );
  assert.equal(defaultTaskRoleIds().length, 7, '默认职位应为 2 负责人 + 5 成员 = 7 个');
  assert.equal(defaultTaskRoleIds().length, roles.length);
  assert.equal(new Set(defaultTaskRoleIds()).size, roles.length, '职位 id 不得重复');
  const expectedTeams = {
    'engineering-delivery': { lead: 'tech-lead', subagents: ['engineer', 'reviewer'] },
    investigation: { lead: 'project-lead', subagents: ['analyst', 'reviewer', 'writer'] },
    'ops-migration': { lead: 'tech-lead', subagents: ['engineer', 'intern'] },
    'docs-report': { lead: 'project-lead', subagents: ['writer', 'intern', 'analyst'] },
  };
  assert.deepEqual(DEFAULT_TASK_TEAMS.map((team) => team.id), Object.keys(expectedTeams));
  assert.equal(DEFAULT_TASK_TEAMS.length, 4, '默认应有 4 个团队编制');
  for (const removedTeam of ['quality-acceptance', 'testing', 'cross-functional']) {
    assert.equal(DEFAULT_TASK_TEAMS.some((team) => team.id === removedTeam), false, `默认团队不应包含已删除的 ${removedTeam}`);
  }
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
  const internTeams = DEFAULT_TASK_TEAMS.filter((team) => team.subagents.includes('intern')).map((team) => team.id);
  assert.deepEqual(internTeams, ['ops-migration', 'docs-report'], '实习生（打杂）应被 ops-migration 与 docs-report 两个团队复用');
  assert.deepEqual(
    Object.fromEntries(subagents.map((role) => [role.id, DEFAULT_TASK_TEAMS.filter((team) => team.subagents.includes(role.id)).map((team) => team.id)])),
    {
      engineer: ['engineering-delivery', 'ops-migration'],
      analyst: ['investigation', 'docs-report'],
      reviewer: ['engineering-delivery', 'investigation'],
      writer: ['investigation', 'docs-report'],
      intern: ['ops-migration', 'docs-report'],
    },
    '5 个成员岗位各应跨恰好 2 个团队复用',
  );
  assert.deepEqual([...usedLeads].sort(), ['project-lead', 'tech-lead'], '两个负责人岗位都应被团队编制使用');
  assert.deepEqual(
    Object.fromEntries(leads.map((role) => [role.id, DEFAULT_TASK_TEAMS.filter((team) => team.lead === role.id).map((team) => team.id)])),
    { 'project-lead': ['investigation', 'docs-report'], 'tech-lead': ['engineering-delivery', 'ops-migration'] },
    '两个负责人岗位各应负责 2 个团队',
  );
  for (const role of subagents) {
    assert.equal(reuse.get(role.id), 2, `${role.id} 应跨恰好 2 个团队复用（当前 ${reuse.get(role.id)}）`);
  }
  assert.deepEqual(defaultTaskTeamIds(), DEFAULT_TASK_TEAMS.map((team) => team.id));
  // 压缩后 7 个职位的等级分布：xhigh / high / low（合并掉 medium 的 tester/operator 后不再有 medium 默认岗位）。
  const levels = new Set(roles.map((role) => role.reasoningEffort));
  assert.deepEqual([...levels].sort(), ['high', 'low', 'xhigh'], `默认职位等级分布不符：${[...levels].join(', ')}`);
  assert.equal(byId.get('project-lead').reasoningEffort, 'xhigh');
  assert.equal(byId.get('tech-lead').reasoningEffort, 'high');
  assert.equal(byId.get('engineer').reasoningEffort, 'high');
  assert.equal(byId.get('analyst').reasoningEffort, 'high');
  assert.equal(byId.get('reviewer').reasoningEffort, 'high');
  assert.equal(byId.get('writer').reasoningEffort, 'low');
  assert.equal(byId.get('intern').reasoningEffort, 'low');
  assert.equal(roles.some((role) => role.id === 'clerk' || role.title.includes('文员')), false, '默认职位库不得再含 clerk/文员');
  assert.equal(roles.some((role) => role.id === 'tester' || role.id === 'operator'), false, '默认职位库不得再含 tester/operator');
  for (const role of roles) {
    assert.ok(role.title && role.description && role.persona, `${role.id} 缺少模板内容`);
    assert.equal(role.provider, '', '出厂模板不得硬编码 provider');
    assert.equal(role.model, '', '出厂模板不得硬编码 model');
    assert.ok(role.reasoningEffort, `${role.id} 应声明建议推理等级`);
  }
});

test('合并岗位职责：engineer 兼部署/运维/数据支持，reviewer 兼测试验证与验收', () => {
  const engineer = DEFAULT_TASK_ROLES.find((role) => role.id === 'engineer');
  const reviewer = DEFAULT_TASK_ROLES.find((role) => role.id === 'reviewer');
  assert.equal(engineer.title, '研发工程师');
  assert.equal(engineer.reasoningEffort, 'high');
  for (const keyword of ['实现', '修复', '重构', '自动化', '部署', '环境配置', '数据整理备份', '迁移清理', '故障支持', '自检']) {
    assert.ok(engineer.description.includes(keyword), `engineer 描述缺少合并职责关键词：${keyword}`);
  }
  for (const keyword of ['最小必要改动', '部署', '环境', '回滚', '快照', '校验和', '密码', '密钥', '自检']) {
    assert.ok(engineer.persona.includes(keyword), `engineer persona 缺少合并职责关键词：${keyword}`);
  }
  assert.equal(reviewer.title, '质量审查员');
  assert.equal(reviewer.reasoningEffort, 'high');
  for (const keyword of ['独立审查', '测试验证', '验收', '回归', 'E2E', '真机验证', '缺陷', '不放宽断言', '不擅自修改']) {
    assert.ok(reviewer.description.includes(keyword), `reviewer 描述缺少合并职责关键词：${keyword}`);
  }
  for (const keyword of ['只审查、验证', '不擅自修改被验收对象', '正常路径', '边界', '回归', 'E2E', '真机验证', '最小复现', '不为了让测试变绿而放宽断言', '严重程度', 'verdict']) {
    assert.ok(reviewer.persona.includes(keyword), `reviewer persona 缺少合并职责关键词：${keyword}`);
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
  assert.deepEqual([...byId.keys()].sort(), ['analyst', 'custom-role', 'engineer', 'reviewer', 'writer'], 'tester→reviewer、ops-steward→engineer 与已有 reviewer/engineer 合并去重（保留第一个）');
  for (const role of subs) assert.equal(role.kind, 'subagent', `${role.id} 必须迁移为成员岗位`);
  // 映射 + 保留 provider/model/description/persona/reasoningEffort + title 回落新默认 title。
  assert.equal(byId.get('engineer').title, '研发工程师', 'implementer 映射为 engineer 且 title 回落新默认');
  assert.equal(byId.get('engineer').provider, 'p');
  assert.equal(byId.get('engineer').model, 'm');
  assert.equal(byId.get('engineer').description, '旧实现专家');
  assert.equal(byId.get('engineer').persona, '旧实现提示词');
  assert.equal(byId.get('engineer').reasoningEffort, 'high');
  assert.equal(byId.get('analyst').title, '调研分析师', 'researcher 映射为 analyst');
  assert.equal(byId.get('writer').title, '文档工程师', 'doc-writer 映射为 writer');
  assert.equal(byId.get('reviewer').title, '我的审查岗位', '原有 reviewer title 必须保留（tester 映射到同一新职位时保留第一个）');
  assert.equal(byId.get('custom-role').title, 'custom-role', '未知旧 id 保留并回落 id');
  // 可用成员 {engineer, analyst, reviewer, writer}：收窄后 4 个团队编制保留（docs-report 去掉不可用的 intern）。
  assert.deepEqual(migrated.teams.map((team) => team.id), ['engineering-delivery', 'investigation', 'ops-migration', 'docs-report']);
  assert.deepEqual(migrated.teams.find((team) => team.id === 'engineering-delivery').subagents, ['engineer', 'reviewer']);
  assert.deepEqual(migrated.teams.find((team) => team.id === 'investigation').subagents, ['analyst', 'reviewer', 'writer']);
  assert.deepEqual(migrated.teams.find((team) => team.id === 'ops-migration').subagents, ['engineer']);
  assert.deepEqual(migrated.teams.find((team) => team.id === 'docs-report').subagents, ['writer', 'analyst']);
  // 显式 taskPresets 优先于旧字段。
  const direct = resolveTaskPresets({ taskPresets: { roles: [], teams: [] }, specialists: legacy });
  assert.deepEqual(direct, { roles: [], teams: [] });
});

test('旧 specialists 映射表：tester→reviewer、ops-steward→engineer（单条迁移 title 回落与团队收窄）', () => {
  assert.deepEqual(LEGACY_SPECIALIST_ROLE_MAP, {
    implementer: 'engineer',
    researcher: 'analyst',
    reviewer: 'reviewer',
    tester: 'reviewer',
    'ops-steward': 'engineer',
    'doc-writer': 'writer',
  });
  const migrated = resolveTaskPresets({
    specialists: [
      { id: 'tester', description: '旧测试专家' },
      { id: 'ops-steward', description: '旧运维专家' },
      { id: 'unknown-x', description: '未知旧岗位' },
    ],
  });
  const subs = migrated.roles.filter((role) => role.kind === 'subagent');
  const byId = new Map(subs.map((role) => [role.id, role]));
  assert.deepEqual([...byId.keys()].sort(), ['engineer', 'reviewer', 'unknown-x']);
  assert.equal(byId.get('reviewer').title, '质量审查员', 'tester 映射为 reviewer 且 title 回落新默认');
  assert.equal(byId.get('reviewer').description, '旧测试专家');
  assert.equal(byId.get('engineer').title, '研发工程师', 'ops-steward 映射为 engineer 且 title 回落新默认');
  assert.equal(byId.get('engineer').description, '旧运维专家');
  assert.equal(byId.get('unknown-x').title, 'unknown-x', '未知 id 保留并回落 id');
  assert.deepEqual(migrated.teams.map((team) => team.id), ['engineering-delivery', 'investigation', 'ops-migration']);
  assert.deepEqual(migrated.teams.find((team) => team.id === 'engineering-delivery').subagents, ['engineer', 'reviewer']);
  assert.deepEqual(migrated.teams.find((team) => team.id === 'investigation').subagents, ['reviewer']);
  assert.deepEqual(migrated.teams.find((team) => team.id === 'ops-migration').subagents, ['engineer']);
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
  assert.deepEqual(migrated.teams.map((team) => team.id).sort(), ['engineering-delivery', 'ops-migration']);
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
  for (const removedTeam of ['quality-acceptance', 'testing', 'cross-functional']) {
    assert.equal(commanderText.includes(`\`${removedTeam}\``), false, `默认目录不得再出现已删除团队 ${removedTeam}`);
  }
  assert.equal(commanderText.includes('测试工程师'), false, '默认目录不得再出现已合并的测试工程师职位');
  assert.equal(commanderText.includes('运维工程师'), false, '默认目录不得再出现已合并的运维工程师职位');
  assert.equal(commanderText.includes('engineering-lead'), false, '不得再出现旧出厂负责人 id');
  assert.equal(commanderText.includes('implementer'), false, '不得再出现旧出厂成员 id');
  assert.equal(commanderText.includes('单独小组长角色'), false, '旧角色标题已移除');
  assert.equal(commanderText.includes('单独子智能体角色'), false, '旧角色标题已移除');
  const engineeringLine = commanderText.split('\n').find((line) => line.includes('`engineering-delivery`'));
  assert.ok(engineeringLine, '应渲染 engineering-delivery 团队');
  assert.ok(
    engineeringLine.includes('负责人=`tech-lead` + 成员=`engineer`、`reviewer`'),
    `工程交付团队应列出负责人与成员：${engineeringLine}`,
  );
  const docsLine = commanderText.split('\n').find((line) => line.includes('`docs-report`'));
  assert.ok(docsLine, '应渲染 docs-report 团队');
  assert.ok(
    docsLine.includes('负责人=`project-lead` + 成员=`writer`、`intern`、`analyst`'),
    `文档报告团队应包含实习生（打杂）：${docsLine}`,
  );
  const investigationLine = commanderText.split('\n').find((line) => line.includes('`investigation`'));
  assert.ok(investigationLine, '应渲染 investigation 团队');
  assert.ok(
    investigationLine.includes('负责人=`project-lead` + 成员=`analyst`、`reviewer`、`writer`'),
    `调研诊断团队应列出负责人与成员：${investigationLine}`,
  );
  const opsLine = commanderText.split('\n').find((line) => line.includes('`ops-migration`'));
  assert.ok(opsLine, '应渲染 ops-migration 团队');
  assert.ok(
    opsLine.includes('负责人=`tech-lead` + 成员=`engineer`、`intern`'),
    `运维迁移团队应列出负责人与成员：${opsLine}`,
  );
  assert.ok(commanderText.includes('没有合适的职位或编制时，自己'));
  assert.ok(commanderText.includes('provider') && commanderText.includes('reasoning_effort'));
  assert.equal(TASK_PRESET_CATALOG_BUDGET, 4000, '预算保持 4000，不做企业级扩容');
  assert.ok(commanderText.length <= TASK_PRESET_CATALOG_BUDGET, `默认目录 ${commanderText.length} 超出预算 ${TASK_PRESET_CATALOG_BUDGET}`);
  assert.equal(commanderText.includes('subagent_<id>'), false, '不能再点名已移除的工具');
  for (const phrase of [
    '模板只是默认',
    '只是默认模板/建议',
    '可按任务改写或覆盖',
    '你作为指挥官可为小组长（L1）与团队配套子智能体（L2）按此配置/覆盖',
    '小组长也可为自己派的 L2 同样配置',
    '三参数同传',
    '只传 provider+model 而省略 effort 会用所选模型默认等级',
    '三参数都不传才继承父会话路由/等级或官方默认模型',
    '`subagent_fork` 始终继承父会话等级与路由、不能覆盖',
    '`list_subagent_models`',
    'allowedModels',
  ]) {
    assert.ok(commanderText.includes(phrase), `指挥官目录缺少推理/模型覆盖语义：${phrase}`);
  }
  for (const banned of ['模板未写路由时用当前模型路由', '不传 effort 则继承当前等级']) {
    assert.equal(commanderText.includes(banned), false, `指挥官目录不得再含旧错误说法：${banned}`);
  }

  const leadText = renderTaskPresetCatalog(presets, { audience: 'delegated' });
  assert.ok(leadText.includes('### 成员岗位（供你派 L2 使用）'));
  assert.equal(leadText.includes('工程交付团队'), false, 'L1 不需要团队编制目录');
  assert.equal(leadText.includes('### 负责人岗位'), false);
  assert.equal(leadText.includes('engineer'), true);
  assert.equal(leadText.includes('analyst'), true);
  assert.ok(leadText.includes('（推理 high；模型 继承当前模型）'), 'L1 目录保留成员岗位的模板等级展示');
  for (const phrase of [
    '模板只是默认',
    '可按任务覆盖',
    '你为 L2 派发时可按任务覆盖',
    '三参数同传',
    '只传 provider+model 而省略 effort 会用所选模型默认等级',
    '三参数都不传才继承父会话路由/等级或官方默认模型',
    '`subagent_fork` 始终继承父会话等级与路由、不能覆盖',
    '`list_subagent_models`',
    'allowedModels',
  ]) {
    assert.ok(leadText.includes(phrase), `L1 目录缺少推理/模型覆盖语义：${phrase}`);
  }
  for (const banned of ['模板未写路由时用当前模型路由', '不传 effort 则继承当前等级']) {
    assert.equal(leadText.includes(banned), false, `L1 目录不得再含旧错误说法：${banned}`);
  }

  assert.equal(renderTaskPresetCatalog({ roles: [], teams: [] }, { audience: 'commander' }), '');
  assert.equal(renderTaskPresetCatalog({ roles: [{ id: 'x', kind: 'lead', description: 'x' }], teams: [] }, { audience: 'delegated' }), '');
});

test('renderTaskPresetCatalog：allowedModels 渲染官方授权模型行（有则显示、无/空不显示）', () => {
  const presets = cloneDefaultTaskPresets();
  const withAllowed = renderTaskPresetCatalog(presets, {
    audience: 'commander',
    allowedModels: [{ provider: 'subapi', model: 'deepseek-flash' }, { provider: 'sub2api', model: 'deepseek-flash' }],
  });
  assert.ok(withAllowed.includes('官方授权模型：`subapi/deepseek-flash`、`sub2api/deepseek-flash`（用 `list_subagent_models` 查询各模型支持的推理档位；显式路由必须在授权列表内）'));
  const withStrings = renderTaskPresetCatalog(presets, { audience: 'delegated', allowedModels: ['p/m'] });
  assert.ok(withStrings.includes('官方授权模型：`p/m`'));
  assert.ok(withStrings.length <= TASK_PRESET_CATALOG_BUDGET);
  for (const role of DEFAULT_TASK_ROLES) {
    assert.ok(withAllowed.includes(`\`${role.id}\``), `allowedModels 行不应导致默认目录截断（缺 ${role.id}）`);
  }
  assert.ok(withAllowed.length <= TASK_PRESET_CATALOG_BUDGET, `带 allowedModels 的默认目录 ${withAllowed.length} 超出预算`);
  for (const options of [{ audience: 'commander' }, { audience: 'commander', allowedModels: [] }, { audience: 'commander', allowedModels: undefined }]) {
    const text = renderTaskPresetCatalog(presets, options);
    assert.equal(text.includes('官方授权模型：'), false, '无/未开启授权列表时不应渲染绝对授权断言');
  }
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

test('默认名单与 README 一致：所有默认职位/团队及成员都写明，且不残留旧默认岗位/团队（5.3.0）', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  for (const role of DEFAULT_TASK_ROLES) {
    assert.ok(readme.includes(role.id), `README 缺少默认职位 id：${role.id}`);
    assert.ok(readme.includes(role.title), `README 缺少默认职位 title：${role.title}`);
  }
  for (const team of DEFAULT_TASK_TEAMS) {
    assert.ok(readme.includes(team.id), `README 缺少默认团队 id：${team.id}`);
    assert.ok(readme.includes(team.title), `README 缺少默认团队 title：${team.title}`);
    const teamLine = readme.split('\n').find((line) => line.includes(`\`${team.id}\``));
    assert.ok(teamLine, `README 缺少团队 ${team.id} 的清单行`);
    assert.ok(teamLine.includes(`\`${team.lead}\``), `README 团队 ${team.id} 行缺少负责人 ${team.lead}`);
    for (const subagentId of team.subagents) {
      assert.ok(teamLine.includes(`\`${subagentId}\``), `README 团队 ${team.id} 行缺少成员 ${subagentId}`);
    }
  }
  for (const oldName of ['clerk', '文员', 'tester', 'operator', 'quality-acceptance', 'testing', 'cross-functional']) {
    assert.equal(readme.includes(oldName), false, `README 不得再出现旧默认岗位/团队名：${oldName}`);
  }
});

test('renderTaskPresetCatalog：超预算时安全截断且保留省略提示', () => {
  const roles = Array.from({ length: 30 }, (_, index) => ({
    id: 'lead-' + index, title: '角色' + index, kind: 'lead', description: '很长的职责'.repeat(10), reasoningEffort: 'high',
  }));
  const text = renderTaskPresetCatalog({ roles, teams: [] }, { audience: 'commander', budget: 600 });
  assert.ok(text.length <= 600, `截断后仍超预算：${text.length}`);
  assert.ok(text.length > 0);
});

test('5.3.1：README 与协议不再出现旧误导性路由/继承表述，并写明模板默认/可覆盖/授权/fork 语义', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  for (const banned of ['模板未写路由时用当前模型路由', '不传 effort 则继承当前等级', '留空继承当前等级']) {
    assert.equal(readme.includes(banned), false, `README 不得再出现旧误导说法：${banned}`);
  }
  for (const phrase of ['只是模板默认建议', '可按任务改写或覆盖', 'list_subagent_models', '三参数必须同传', 'provider', 'reasoning_effort', 'subagent_fork', '始终继承', 'allowedModels']) {
    assert.ok(readme.includes(phrase), `README 缺少推理模板/覆盖/授权语义：${phrase}`);
  }
  const protocolSource = fs.readFileSync(path.join(ROOT, 'lib', 'protocol.js'), 'utf8');
  const protocolLine = protocolSource.split('\n').map((line) => line.replaceAll('\\`', '`')).find((line) => line.includes('模板的推理等级通过'));
  assert.ok(protocolLine, '协议应保留推理等级说明行');
  for (const banned of ['模板未写路由时用当前模型路由', '不传 effort 则继承当前等级']) {
    assert.equal(protocolLine.includes(banned), false, `协议不得再出现旧误导说法：${banned}`);
  }
  for (const phrase of ['默认建议', '可按任务覆盖', 'list_subagent_models', 'allowedModels', '`subagent_fork` 始终继承']) {
    assert.ok(protocolLine.includes(phrase), `协议行缺少推理模板/覆盖/授权语义：${phrase}`);
  }
  for (const banned of ['模板未写路由时用当前模型路由', '不传 effort 则继承当前等级', '留空继承当前等级']) {
    assert.equal(LEAD_ROLE_TEXT.includes(banned), false, `L1 角色块不得再出现旧误导说法：${banned}`);
  }
  assert.ok(LEAD_ROLE_TEXT.includes('模板的推理等级与模型路由只是默认建议，可按任务覆盖'));
  assert.ok(LEAD_ROLE_TEXT.includes('list_subagent_models'));
  assert.ok(LEAD_ROLE_TEXT.includes('subagent_fork` 始终继承、不能覆盖'));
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

test('默认任务预设同步脚本可执行且 --check 门禁通过（防「声明脚本注入却没有脚本」）', () => {
  const script = path.join(ROOT, 'scripts', 'sync-client-presets.mjs');
  assert.ok(fs.existsSync(script), '缺少 scripts/sync-client-presets.mjs');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts?.['sync:presets'], 'node scripts/sync-client-presets.mjs');
  assert.equal(pkg.scripts?.['check:presets'], 'node scripts/sync-client-presets.mjs --check');
  const result = spawnSync(process.execPath, [script, '--check'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, `同步脚本 --check 失败（client.js 与 lib/presets.js 漂移）：${result.stderr || result.stdout}`);
  assert.match(result.stdout, /一致|通过/u);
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
  assert.equal(commanderText.includes('官方授权模型：'), false, '未提供 subagentModelSelection 服务时不渲染授权模型行');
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

  // L1 角色块：只对 depth=1 注入，含模板默认可覆盖 / L2 三参数 / fork 继承 / 授权路由指引。
  const leadRole = made.record.sections.find((entry) => entry.name === 'commander:lead-role');
  assert.ok(leadRole, '必须注册 commander:lead-role section');
  const l1Text = leadRole.text({ agent: TEAMMATE });
  assert.equal(l1Text, LEAD_ROLE_TEXT);
  for (const phrase of [
    '模板的推理等级与模型路由只是默认建议，可按任务覆盖',
    '给 L2 派活时用 `subagent` 同传 `provider`+`model`+`reasoning_effort`',
    '三参数都不传才继承父会话路由/等级',
    '只传前两个而省略 effort 会用所选模型默认等级',
    '`list_subagent_models`',
    'allowedModels',
    '`subagent_fork` 始终继承、不能覆盖',
  ]) {
    assert.ok(l1Text.includes(phrase), `L1 角色块缺少推理配置指引：${phrase}`);
  }
  assert.equal(leadRole.text({ agent: LEAD }), '', '指挥官不注入 L1 角色块');
  assert.equal(leadRole.text({ agent: SUBAGENT }), '', 'L2 不注入 L1 角色块');
});

test('接线：commander:task-presets 读取 subagentModelSelection.allowedRoutes() 并透传，异常/关闭时安全降级', () => {
  const withService = makeCtx({
    settings: makeSettings(),
    extraServices: {
      subagentModelSelection: {
        allowedRoutes: () => [{ provider: 'subapi', model: 'deepseek-flash' }],
      },
    },
  });
  applyCommander(withService.ctx);
  const section = withService.record.sections.find((entry) => entry.name === 'commander:task-presets');
  assert.ok(section);
  const commanderText = section.text({ agent: LEAD });
  assert.ok(commanderText.includes('官方授权模型：`subapi/deepseek-flash`（用 `list_subagent_models` 查询各模型支持的推理档位；显式路由必须在授权列表内）'));
  assert.ok(commanderText.length <= TASK_PRESET_CATALOG_BUDGET, '授权模型行不得把指挥官目录顶超预算');
  const leadText = section.text({ agent: TEAMMATE });
  assert.ok(leadText.includes('官方授权模型：`subapi/deepseek-flash`'), 'L1 目录也应看到官方授权模型');

  const disabled = makeCtx({
    settings: makeSettings(),
    extraServices: { subagentModelSelection: { allowedRoutes: () => undefined } },
  });
  applyCommander(disabled.ctx);
  const disabledText = disabled.record.sections.find((entry) => entry.name === 'commander:task-presets').text({ agent: LEAD });
  assert.equal(disabledText.includes('官方授权模型：'), false, '官方开关关闭（allowedRoutes 返回 undefined）时不渲染授权模型行');

  const throwing = makeCtx({
    settings: makeSettings(),
    extraServices: { subagentModelSelection: { allowedRoutes: () => { throw new Error('INVALID_MODEL_SELECTION_SETTINGS'); } } },
  });
  applyCommander(throwing.ctx);
  const throwingText = throwing.record.sections.find((entry) => entry.name === 'commander:task-presets').text({ agent: LEAD });
  assert.ok(throwingText.includes('模板只是默认'), 'allowedRoutes 抛错时应降级为通用指引而不是让 section 失败');
  assert.equal(throwingText.includes('官方授权模型：'), false);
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
    subagentOptions: [{ value: 'engineer', label: 'E' }, { value: 'analyst', label: 'A' }],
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
  assert.deepEqual(resolvedSubagents.options.map((option) => option.value), ['engineer', 'analyst'], 'checks 字段必须解析出成员岗位选项');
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
  // 5.3.0：推理等级/路由只是模板建议、可覆盖、授权列表/三参数/fork 继承、maxTokens 仅模板备注。
  for (const lang of ['zh', 'en']) {
    const dict = exportsObject.DICTIONARIES[lang];
    const hints = `${dict.roleSectionHint}\n${dict.hintProvider}\n${dict.hintReasoningEffort}\n${dict.hintMaxTokens}`;
    for (const phrase of lang === 'zh'
      ? ['模板默认建议', '可按任务覆盖', 'list_subagent_models', '授权列表', '省略 effort 用所选模型默认等级', '三参数都不传才继承父会话等级', 'subagent_fork', '仅模板备注', '当前不传给运行时']
      : ['template defaults only', 'overridden per task', 'list_subagent_models', 'allowlist', 'selected model default', 'omitting all three inherits the parent level', 'subagent_fork', 'Template note only', 'not passed to the runtime']) {
      assert.ok(hints.includes(phrase), `${lang} 词典缺少推理模板/覆盖/授权语义：${phrase}`);
    }
    assert.ok(dict.fieldReasoningEffort.includes(lang === 'zh' ? '模板建议值' : 'template suggestion'));
    assert.equal(dict.hintReasoningEffort.includes('留空继承当前等级'), false, '旧「留空继承当前等级」错误说法必须移除');
    assert.equal(dict.hintReasoningEffort.includes('Blank inherits the current level'), false, '旧英文「Blank inherits the current level」必须移除');
  }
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
