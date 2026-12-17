/**
 * 任务预设（角色 + 团队）的纯函数、渲染、配置读取与客户端同源门禁。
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

test('出厂任务预设包含单独小组长/单独子智能体与配套团队，推理等级各异', () => {
  const roles = DEFAULT_TASK_ROLES;
  const leads = roles.filter((role) => role.kind === 'lead');
  const subagents = roles.filter((role) => role.kind === 'subagent');
  assert.ok(leads.length >= 4, '应有覆盖常见工作的单独小组长角色');
  assert.ok(subagents.length >= 5, '应有覆盖常见工作的单独子智能体角色');
  assert.equal(defaultTaskRoleIds().length, roles.length);
  assert.equal(new Set(defaultTaskRoleIds()).size, roles.length, '角色 id 不得重复');
  // 每类 kind 的 id 不藏在错误 kind 里；团队引用必须符合 kind 约定。
  const byId = new Map(roles.map((role) => [role.id, role]));
  for (const team of DEFAULT_TASK_TEAMS) {
    assert.equal(byId.get(team.lead)?.kind, 'lead', `${team.id} 的 lead 必须引用单独小组长`);
    assert.ok(Array.isArray(team.subagents), `${team.id} 的 subagents 必须是数组`);
    assert.ok(team.subagents.length >= 2, `${team.id} 默认团队应配套至少 2 个子智能体，当前 ${team.subagents.length}`);
    assert.equal(new Set(team.subagents).size, team.subagents.length, `${team.id} 的 subagents 不得重复`);
    for (const subagentId of team.subagents) {
      assert.equal(byId.get(subagentId)?.kind, 'subagent', `${team.id} 的 ${subagentId} 必须引用单独子智能体`);
    }
    assert.equal('subagent' in team, false, `${team.id} 不得残留旧单数字段 subagent`);
    assert.ok(team.title && team.description);
    assert.ok(!('provider' in team) && !('model' in team), '团队不直接绑定模型，成员角色各自绑定');
  }
  assert.deepEqual(defaultTaskTeamIds(), DEFAULT_TASK_TEAMS.map((team) => team.id));
  // 「推理等级不同」：至少覆盖 4 个不同档位（low/medium/high/xhigh）。
  const levels = new Set(roles.map((role) => role.reasoningEffort));
  assert.ok(levels.size >= 4, `默认角色应体现不同推理等级，当前只有 ${[...levels].join(', ')}`);
  for (const role of roles) {
    assert.ok(role.title && role.description && role.persona, `${role.id} 缺少模板内容`);
    assert.equal(role.provider, '', '出厂模板不得硬编码 provider');
    assert.equal(role.model, '', '出厂模板不得硬编码 model');
    assert.ok(role.reasoningEffort, `${role.id} 应声明建议推理等级`);
  }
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

test('旧 specialists 配置迁移为任务预设：旧条目成为单独子智能体角色，出厂小组长与有效团队保留', () => {
  const legacy = [
    { id: 'implementer', provider: 'p', model: 'm', description: '旧实现专家', reasoningEffort: 'high' },
    { id: 'custom-role', description: '自定义角色' },
  ];
  assert.ok(DEPRECATED_CONFIG_KEYS.includes('specialists'));
  assert.ok(DEPRECATED_CONFIG_KEYS.includes('maxSpecialists'));
  const migrated = resolveTaskPresets({ specialists: legacy, maxSpecialists: 20 });
  const leads = migrated.roles.filter((role) => role.kind === 'lead');
  const subs = migrated.roles.filter((role) => role.kind === 'subagent');
  assert.ok(leads.length >= 4, '迁移时补上出厂小组长角色');
  assert.deepEqual(subs.map((role) => role.id).sort(), ['custom-role', 'implementer']);
  assert.equal(subs.find((role) => role.id === 'implementer').kind, 'subagent');
  assert.deepEqual(migrated.teams.map((team) => team.id).sort(), ['engineering-delivery', 'testing'], '出厂团队收窄到旧 specialists 仍能提供的成员，保留至少有一个成员的团队');
  const engineeringTeam = migrated.teams.find((team) => team.id === 'engineering-delivery');
  assert.deepEqual(engineeringTeam.subagents, ['implementer'], 'engineering-delivery 自适应只保留可用的 implementer');
  const testingTeam = migrated.teams.find((team) => team.id === 'testing');
  assert.deepEqual(testingTeam.subagents, ['implementer'], 'testing 团队同样收窄为可用的 implementer');
  // 显式 taskPresets 优先于旧字段。
  const direct = resolveTaskPresets({ taskPresets: { roles: [], teams: [] }, specialists: legacy });
  assert.deepEqual(direct, { roles: [], teams: [] });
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

test('renderTaskPresetCatalog：指挥官看角色+团队，L1 看子智能体角色，L2 不重复注入', () => {
  const presets = cloneDefaultTaskPresets();
  const commanderText = renderTaskPresetCatalog(presets, { audience: 'commander', currentModel: { provider: 'subapi', model: 'deepseek-flash', reasoningEffort: 'xhigh' } });
  assert.ok(commanderText.includes('任务预设'));
  assert.ok(commanderText.includes('当前模型路由：subapi/deepseek-flash（当前推理 xhigh）'));
  assert.ok(commanderText.includes('工程交付团队'));
  assert.ok(commanderText.includes('单独小组长角色'));
  assert.ok(commanderText.includes('单独子智能体角色'));
  assert.ok(commanderText.includes('engineering-lead'));
  assert.ok(commanderText.includes('implementer'));
  const engineeringLine = commanderText.split('\n').find((line) => line.includes('`engineering-delivery`'));
  assert.ok(engineeringLine, '应渲染 engineering-delivery 团队');
  assert.ok(
    engineeringLine.includes('子智能体=`implementer`、`tester`、`reviewer`'),
    `工程交付团队应列出多个子智能体：${engineeringLine}`,
  );
  assert.ok(commanderText.includes('没有合适的模板时，自己'));
  assert.ok(commanderText.includes('provider') && commanderText.includes('reasoning_effort'));
  assert.ok(commanderText.length <= TASK_PRESET_CATALOG_BUDGET, `默认目录 ${commanderText.length} 超出预算 ${TASK_PRESET_CATALOG_BUDGET}`);
  assert.equal(commanderText.includes('subagent_<id>'), false, '不能再点名已移除的工具');

  const leadText = renderTaskPresetCatalog(presets, { audience: 'delegated' });
  assert.ok(leadText.includes('单独子智能体角色'));
  assert.equal(leadText.includes('工程交付团队'), false, 'L1 不需要团队目录');
  assert.equal(leadText.includes('### 单独小组长角色'), false);
  assert.equal(leadText.includes('implementer'), true);

  assert.equal(renderTaskPresetCatalog({ roles: [], teams: [] }, { audience: 'commander' }), '');
  assert.equal(renderTaskPresetCatalog({ roles: [{ id: 'x', kind: 'lead', description: 'x' }], teams: [] }, { audience: 'delegated' }), '');
});

test('renderTaskPresetCatalog：兼容旧单数 subagent 字段的团队预设并渲染单个子智能体', () => {
  const text = renderTaskPresetCatalog({
    roles: [
      { id: 'lead-a', title: '组长', kind: 'lead', description: '负责统筹', provider: '', model: '' },
      { id: 'sub-a', title: '子A', kind: 'subagent', description: '负责执行', provider: '', model: '' },
    ],
    teams: [{ id: 'legacy-team', title: '旧团队', description: '旧单数团队', lead: 'lead-a', subagent: 'sub-a' }],
  }, { audience: 'commander' });
  assert.ok(text.includes('`legacy-team` 旧团队：小组长=`lead-a` + 子智能体=`sub-a`'), `旧单数团队应可渲染：${text}`);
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
  assert.ok(commanderText.includes('engineering-lead'));
  const leadText = section.text({ agent: TEAMMATE });
  assert.ok(leadText.includes('单独子智能体角色'));
  assert.equal(leadText.includes('工程交付团队'), false);
  assert.equal(section.text({ agent: SUBAGENT }), '', 'L2 不再注入目录（保持上下文预算）');

  // 修改 settings.taskPresets 后 section 重新求值应立刻使用新值。
  settings.update({
    roles: [{ id: 'custom-lead', title: '自定义小组长', kind: 'lead', description: '自定义职责', provider: '', model: '', reasoningEffort: 'medium' }],
    teams: [],
  });
  const updated = section.text({ agent: LEAD });
  assert.ok(updated.includes('custom-lead'));
  assert.equal(updated.includes('engineering-lead'), false);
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
    subagentOptions: [{ value: 'implementer', label: 'I' }, { value: 'tester', label: 'T' }],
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
  assert.deepEqual(resolvedSubagents.options.map((option) => option.value), ['implementer', 'tester'], 'checks 字段必须解析出子智能体角色选项');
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
