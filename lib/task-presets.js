/**
 * 任务预设：通用**职位库**（负责人岗位 / 成员岗位）与**团队编制**（负责人岗位 + 一个或多个成员岗位）。
 *
 * ## 它是模板，不是工具
 *
 * 任务预设不注册任何 subagent 工具：它是一份**可编辑的目录**，告诉指挥官/小组长
 * 「职位库有哪些通用岗位、常见任务可以按什么团队编制配人、用什么职责与推理等级」。
 * 职位跨团队复用，新任务类型优先组合/改写现有职位与编制，而不是新增任务专属职位。实际派发仍走官方 Team 通道
 * （`subagent` / `subagent_fork` + `send_message`）；模型按模板把职责与任务书调整后派发，
 * 没有合适模板时自行从零编写。
 *
 * ## 推理等级与模型路由怎样才算真正生效
 *
 * 任务预设的 `provider`/`model`/`reasoningEffort` 只是**默认模板/建议**，Agent 可按任务改写或覆盖。
 * 官方 `tool-subagent` 行开启 `modelSelection`（本插件已开启）时，`subagent` 才接受
 * `provider`/`model`/`reasoning_effort` 三个参数；`reasoning_effort` 只能与 `provider` + `model`
 * 同传（单独传 effort 会被拒）。语义：
 * - 三参数同传 → 覆盖子代理的路由与推理等级；
 * - 只传 `provider`+`model` 而省略 effort → 使用所选模型的默认等级（不是继承父等级）；
 * - 三参数都不传 → 继承父会话路由/等级（或官方 `defaultModel`）；
 * - `subagent_fork` 未开启模型选择，始终继承父会话路由/等级，不能覆盖。
 * 授权：官方开启「允许 Agent 为子智能体选择模型」（`subagentModelSelection.enabled=true`）时，
 * 显式路由必须精确落在 `allowedModels` 内（当前父路由不在列表也会被拒）；未开启或服务缺失时，
 * 显式路由只允许当前父路由。可用 `list_subagent_models` 查询授权路由与各模型支持的 effort 档位；
 * 不要猜未授权路由。目录会把当前模型路由与（若可读到的）官方授权模型写进说明。
 *
 * ## 结构
 *
 * `{ roles: Role[], teams: Team[] }`
 * - Role（职位）: `{ id, title, kind: 'lead'|'subagent', description, persona?, provider, model, reasoningEffort?, maxTokens? }`；
 *   `kind` 是运行时派出层级：`lead` = 负责人岗位（由指挥官派出），`subagent` = 成员岗位（由负责人派 L2），
 *   同一职位可跨团队复用。
 * - Team（团队编制）: `{ id, title, description, lead, subagents: string[] }`；`lead` 引用负责人岗位，
 *   `subagents` 引用至少一个成员岗位（可多个、不重复）。输入时兼容旧的单数
 *   `subagent: string`，规范化后统一写成 `subagents` 数组。
 *
 * @module dsh-commander-mode/lib/task-presets
 */

import {
  DEFAULT_TASK_PRESETS,
  cloneDefaultTaskPresets,
} from './presets.js';

/** 允许的角色种类。 */
export const TASK_ROLE_KINDS = Object.freeze(['lead', 'subagent']);

/** 角色与团队共用的 id 规则（与配置 schema 一致）。 */
export const TASK_PRESET_ID_PATTERN = /^[a-z][a-z0-9_-]{0,47}$/;

/** 防御性上限：模板只是提示词目录，不需要无限扩大。 */
export const MAX_TASK_ROLES = 50;
export const MAX_TASK_TEAMS = 50;

/** 每轮注入目录的字符硬上限（默认值，可被 options 覆盖）。 */
export const TASK_PRESET_CATALOG_BUDGET = 4000;

/** 取引用或普通值的真实内容。 */
function liveValue(value) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') return value.get();
  return value;
}

/** 非空字符串才算文本。 */
function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/** 读取实时 config.taskPresets 原始值（未规范化）。 */
export function readRawTaskPresets(config) {
  const value = liveValue(config?.taskPresets);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value;
}

/** 读取旧版平铺的 `specialists` 配置（仅用于升级迁移）。 */
export function readLegacySpecialists(config) {
  const value = liveValue(config?.specialists);
  return Array.isArray(value) ? value : undefined;
}

/**
 * 规范化角色列表。
 *
 * @param {unknown} entries - 原始 roles 数组。
 * @param {object} [options] - `{ logger }`。
 * @returns {object[]} 规范化后的角色（新对象）。
 */
export function normalizeTaskRoles(entries, options = {}) {
  if (!Array.isArray(entries)) return [];
  const roles = [];
  const seen = new Set();
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!TASK_PRESET_ID_PATTERN.test(id)) {
      options.logger?.warn?.('commander-mode: 任务预设职位 id "%s" 非法，已跳过', String(entry.id));
      continue;
    }
    if (seen.has(id)) {
      options.logger?.warn?.('commander-mode: 任务预设职位 id "%s" 重复，保留第一个', id);
      continue;
    }
    const kind = typeof entry.kind === 'string' ? entry.kind.trim() : '';
    if (!TASK_ROLE_KINDS.includes(kind)) {
      options.logger?.warn?.('commander-mode: 任务预设职位 "%s" 的 kind 必须是 lead 或 subagent，已跳过', id);
      continue;
    }
    const description = nonEmpty(entry.description) ? entry.description.trim() : '';
    if (description === '') {
      options.logger?.warn?.('commander-mode: 任务预设职位 "%s" 缺 description，已跳过', id);
      continue;
    }
    const provider = nonEmpty(entry.provider) ? entry.provider.trim() : '';
    const model = nonEmpty(entry.model) ? entry.model.trim() : '';
    if ((provider === '') !== (model === '')) {
      options.logger?.warn?.('commander-mode: 任务预设职位 "%s" 的 provider/model 必须同填或同空，已跳过', id);
      continue;
    }
    if (roles.length >= MAX_TASK_ROLES) {
      options.logger?.warn?.('commander-mode: 任务预设职位超过上限 %d，多余条目被忽略', MAX_TASK_ROLES);
      break;
    }
    seen.add(id);
    const role = {
      id,
      title: nonEmpty(entry.title) ? entry.title.trim() : id,
      kind,
      description,
      provider,
      model,
    };
    if (nonEmpty(entry.persona)) role.persona = entry.persona.trim();
    if (nonEmpty(entry.reasoningEffort)) role.reasoningEffort = entry.reasoningEffort.trim();
    if (typeof entry.maxTokens === 'number' && Number.isSafeInteger(entry.maxTokens) && entry.maxTokens >= 1) {
      role.maxTokens = entry.maxTokens;
    }
    roles.push(role);
  }
  return roles;
}

/**
 * 规范化团队列表：只保留引用有效的团队（lead 必须是 lead 角色，subagents 至少一个且全部是 subagent 角色）。
 * 兼容旧版单数 `subagent` 字段，自动转为单元素 `subagents` 数组；重复的子智能体引用去重。
 *
 * @param {unknown} entries - 原始 teams 数组。
 * @param {object[]} roles - 已规范化的角色列表。
 * @param {object} [options] - `{ logger }`。
 * @returns {object[]} 规范化后的团队（新对象）。
 */
export function normalizeTaskTeams(entries, roles, options = {}) {
  if (!Array.isArray(entries)) return [];
  const byId = new Map(roles.map((role) => [role.id, role]));
  const teams = [];
  const seen = new Set();
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!TASK_PRESET_ID_PATTERN.test(id)) {
      options.logger?.warn?.('commander-mode: 任务预设团队 id "%s" 非法，已跳过', String(entry.id));
      continue;
    }
    if (seen.has(id)) {
      options.logger?.warn?.('commander-mode: 任务预设团队 id "%s" 重复，保留第一个', id);
      continue;
    }
    const description = nonEmpty(entry.description) ? entry.description.trim() : '';
    if (description === '') {
      options.logger?.warn?.('commander-mode: 任务预设团队 "%s" 缺 description，已跳过', id);
      continue;
    }
    const lead = nonEmpty(entry.lead) ? entry.lead.trim() : '';
    const leadRole = byId.get(lead);
    if (leadRole === undefined || leadRole.kind !== 'lead') {
      options.logger?.warn?.('commander-mode: 任务预设团队 "%s" 的 lead 必须引用一个负责人岗位，已跳过', id);
      continue;
    }
    const rawSubagents = Array.isArray(entry.subagents)
      ? entry.subagents
      : (nonEmpty(entry.subagent) ? [entry.subagent] : []);
    const subagents = [];
    const seenSubagents = new Set();
    let invalidSubagent = false;
    for (const rawSubagent of rawSubagents) {
      if (!nonEmpty(rawSubagent)) {
        invalidSubagent = true;
        break;
      }
      const subagent = rawSubagent.trim();
      if (seenSubagents.has(subagent)) continue;
      const subagentRole = byId.get(subagent);
      if (subagentRole === undefined || subagentRole.kind !== 'subagent') {
        invalidSubagent = true;
        break;
      }
      seenSubagents.add(subagent);
      subagents.push(subagent);
    }
    if (invalidSubagent || subagents.length === 0) {
      options.logger?.warn?.('commander-mode: 任务预设团队 "%s" 的 subagents 必须引用至少一个成员岗位，已跳过', id);
      continue;
    }
    if (teams.length >= MAX_TASK_TEAMS) {
      options.logger?.warn?.('commander-mode: 任务预设团队超过上限 %d，多余条目被忽略', MAX_TASK_TEAMS);
      break;
    }
    seen.add(id);
    teams.push({
      id,
      title: nonEmpty(entry.title) ? entry.title.trim() : id,
      description,
      lead,
      subagents,
    });
  }
  return teams;
}

/** 规范化完整的任务预设对象。 */
export function normalizeTaskPresets(input, options = {}) {
  const source = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const roles = normalizeTaskRoles(source.roles, options);
  const teams = normalizeTaskTeams(source.teams, roles, options);
  return { roles, teams };
}

/** 旧版出厂子智能体 id → 新版通用成员岗位 id（仅用于 `specialists` 配置迁移）。 */
export const LEGACY_SPECIALIST_ROLE_MAP = Object.freeze({
  implementer: 'engineer',
  researcher: 'analyst',
  reviewer: 'reviewer',
  tester: 'reviewer',
  'ops-steward': 'engineer',
  'doc-writer': 'writer',
});

/**
 * 旧版 `specialists` 配置迁移：旧条目全部按通用成员岗位保留（已知旧出厂 id 映射为
 * 新职位 id：implementer→engineer、researcher→analyst、reviewer→reviewer、tester→reviewer、
 * ops-steward→engineer、doc-writer→writer；职责合并后多个旧 id 可能映射到同一个新职位，
 * 按 normalizeTaskRoles 的去重规则保留第一个并 warn，未知 id 保留原名），保留
 * provider/model/description/persona，title 为空时回落到新职位默认名称；
 * 再补上出厂负责人岗位与按可用成员岗位收窄的团队编制（至少保留一员的团队）。
 * 旧版显式保存的 `taskPresets` 不走本迁移，保持原样。
 *
 * @param {unknown[]} legacy - 旧 `specialists` 数组。
 * @param {object} [options] - `{ logger }`。
 * @returns {{ roles: object[], teams: object[] }} 迁移后的任务预设。
 */
export function migrateLegacySpecialists(legacy, options = {}) {
  const defaults = cloneDefaultTaskPresets();
  const defaultSubagentById = new Map(
    defaults.roles.filter((role) => role.kind === 'subagent').map((role) => [role.id, role]),
  );
  const mapped = legacy.map((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    const sourceId = typeof entry.id === 'string' ? entry.id.trim() : '';
    const mappedId = Object.prototype.hasOwnProperty.call(LEGACY_SPECIALIST_ROLE_MAP, sourceId)
      ? LEGACY_SPECIALIST_ROLE_MAP[sourceId]
      : sourceId;
    const targetRole = defaultSubagentById.get(mappedId);
    return {
      ...entry,
      id: mappedId,
      kind: 'subagent',
      title: nonEmpty(entry.title) ? entry.title : (targetRole !== undefined ? targetRole.title : mappedId),
    };
  });
  const leadRoles = normalizeTaskRoles(defaults.roles.filter((role) => role.kind === 'lead'), options);
  const subagentRoles = normalizeTaskRoles(mapped, options);
  const roles = [...leadRoles, ...subagentRoles];
  // 旧 specialists 通常只有实现/审查等少数角色：把出厂团队的成员收窄为当前存在的
  // 成员岗位，至少保留一个成员的团队编制仍然有效（否则旧配置升级后会丢掉全部团队）。
  const availableSubagentIds = new Set(subagentRoles.map((role) => role.id));
  const availableLeadIds = new Set(leadRoles.map((role) => role.id));
  const adaptedTeams = defaults.teams
    .filter((team) => availableLeadIds.has(team.lead))
    .map((team) => ({
      ...team,
      subagents: team.subagents.filter((id) => availableSubagentIds.has(id)),
    }))
    .filter((team) => team.subagents.length > 0);
  const teams = normalizeTaskTeams(adaptedTeams, roles, options);
  return { roles, teams };
}

/**
 * 当前生效的任务预设：
 * 1. 配置里显式有 `taskPresets`（含空对象/空数组）→ 用它（规范化后）；
 * 2. 否则若存在旧 `specialists` 配置 → 迁移旧条目；
 * 3. 否则用出厂预置。
 *
 * @param {unknown} config - 配置（字段可能是 volatile 引用）。
 * @param {object} [options] - `{ logger }`。
 * @returns {{ roles: object[], teams: object[] }} 规范化的任务预设。
 */
export function resolveTaskPresets(config, options = {}) {
  const raw = readRawTaskPresets(config);
  if (raw !== undefined) return normalizeTaskPresets(raw, options);
  const legacy = readLegacySpecialists(config);
  if (legacy !== undefined) return migrateLegacySpecialists(legacy, options);
  return cloneDefaultTaskPresets();
}

/** 供测试/诊断：当前是否处于旧配置迁移模式。 */
export function isLegacyTaskPresetConfig(config) {
  return readRawTaskPresets(config) === undefined && readLegacySpecialists(config) !== undefined;
}

/** 格式化模型列。 */
function formatModel(role) {
  return nonEmpty(role.provider) && nonEmpty(role.model) ? `${role.provider}/${role.model}` : '继承当前模型';
}

/** 格式化推理等级列。 */
function formatEffort(role) {
  return nonEmpty(role.reasoningEffort) ? role.reasoningEffort : '继承当前等级';
}

/** 格式化单个角色成一行。 */
function roleLine(role) {
  const persona = nonEmpty(role.persona) ? ` ｜ 角色提示：${role.persona}` : '';
  return `- \`${role.id}\` ${role.title}（推理 ${formatEffort(role)}；模型 ${formatModel(role)}）：${role.description}${persona}`;
}

/** 按预算收集行，超出时保留高优先级行并标注省略数量。 */
function fitLines(lines, budget) {
  if (!Number.isFinite(budget) || budget <= 0) return lines.join('\n');
  const full = lines.join('\n');
  if (full.length <= budget) return full;
  const kept = [];
  let used = 0;
  let omitted = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    // 预留 60 字符给「省略」提示。
    if (used + line.length + 1 + 60 > budget) {
      omitted = lines.length - index;
      break;
    }
    kept.push(line);
    used += line.length + 1;
  }
  if (omitted > 0) kept.push(`…（另有 ${omitted} 项未列出；可精简设置页的任务预设）`);
  const result = kept.join('\n');
  return result.length <= budget ? result : `${result.slice(0, Math.max(0, budget - 1))}…`;
}

const COMMANDER_USAGE = [
  '- 先选模板：需要多岗位协作时优先匹配**团队编制**（负责人岗位 + 成员岗位）；只派一位负责人或独立承接任务时从**职位库**选**负责人岗位**；派 L2 成员或补位时选**成员岗位**。同一职位可跨团队复用，也可按任务改写或组合。',
  '- 模板是起点：把选中职位的 `description/persona` 调整成本次任务的职责与任务书写进派发；没有合适的职位或编制时，自己按目标、验收判据、写作用域与回报格式搓一份，不要被模板限制。',
  '- 模板只是默认：职位的 `provider`/`model`/`reasoningEffort` 只是默认模板/建议，可按任务改写或覆盖。需要覆盖时用 `subagent` 并同时传 `provider`、`model`、`reasoning_effort`（三参数同传；只传 provider+model 而省略 effort 会用所选模型默认等级，三参数都不传才继承父会话路由/等级或官方默认模型）；`subagent_fork` 始终继承父会话等级与路由、不能覆盖（需要覆盖时不要用 `subagent_fork`）。',
  '- 谁可覆盖与授权：你作为指挥官可为小组长（L1）与团队配套子智能体（L2）按此配置/覆盖，小组长也可为自己派的 L2 同样配置。显式选路由前先用 `list_subagent_models` 查当前授权模型与各模型支持的 effort 档位：官方开启「允许 Agent 为子智能体选择模型」时只能用其 allowedModels 内路由（当前父路由不一定在列表）；未开启时显式路由只允许当前父路由，或直接继承。不要猜未授权路由。',
];

const DELEGATED_USAGE = [
  '- 你需要把子任务交给 L2 成员时，先匹配下面的「成员岗位」职位模板，按本次任务调整职责与任务书后派发；没有合适的职位就自己写一份。',
  '- 同一职位可跨团队复用：按任务从职位库组合或改写，不要为一次性任务新增职位。',
  '- 模板只是默认：成员岗位的 `provider`/`model`/`reasoningEffort` 只是默认模板/建议，你为 L2 派发时可按任务覆盖。覆盖用 `subagent` 并同时传 `provider`、`model`、`reasoning_effort`（三参数同传；只传 provider+model 而省略 effort 会用所选模型默认等级，三参数都不传才继承父会话路由/等级或官方默认模型；`subagent_fork` 始终继承父会话等级与路由、不能覆盖）。',
  '- 显式选路由前先用 `list_subagent_models` 查当前授权模型与各模型支持的 effort 档位：官方开启「允许 Agent 为子智能体选择模型」时只能用 allowedModels 内路由（当前父路由不一定在列表）；未开启时显式路由只允许当前父路由，或直接继承。不要猜未授权路由。',
];

/**
 * 渲染任务预设目录（系统提示词里每轮可见的模板清单）。
 *
 * @param {{roles?: object[], teams?: object[]}} presets - 任务预设。
 * @param {object} [options] - 选项。
 * @param {'commander'|'delegated'} [options.audience] - 读者角色（默认 commander）。
 * @param {{provider?: string, model?: string, reasoningEffort?: string}} [options.currentModel] - 当前会话模型选择。
 * @param {Array<{provider?: string, model?: string}|string>} [options.allowedModels] - 官方当前授权的子代理模型路由（`subagentModelSelection.allowedRoutes()`）；未开启/不可读时省略。
 * @param {number} [options.budget] - 字符预算（0/缺省 = 默认预算）。
 * @returns {string} 目录文本；无可用项时返回空串。
 */
export function renderTaskPresetCatalog(presets, options = {}) {
  const source = presets !== null && typeof presets === 'object' ? presets : {};
  const roles = Array.isArray(source.roles) ? source.roles : [];
  const teams = Array.isArray(source.teams) ? source.teams : [];
  const audience = options.audience === 'delegated' ? 'delegated' : 'commander';
  const budget = typeof options.budget === 'number' && options.budget > 0
    ? Math.floor(options.budget)
    : TASK_PRESET_CATALOG_BUDGET;

  const leads = roles.filter((role) => role?.kind === 'lead');
  const subagents = roles.filter((role) => role?.kind === 'subagent');
  const relevant = audience === 'delegated' ? subagents.length : leads.length + subagents.length + teams.length;
  if (relevant === 0) return '';

  const lines = [];
  lines.push('## 任务预设（职位库 + 团队编制；模板可调整，没有合适的就自己搓）');
  const current = options.currentModel !== null && typeof options.currentModel === 'object' ? options.currentModel : {};
  const currentRoute = nonEmpty(current.provider) && nonEmpty(current.model)
    ? `${current.provider}/${current.model}${nonEmpty(current.reasoningEffort) ? `（当前推理 ${current.reasoningEffort}）` : ''}`
    : '';
  if (currentRoute !== '') lines.push(`当前模型路由：${currentRoute}`);
  const allowedRoutes = Array.isArray(options.allowedModels)
    ? options.allowedModels
      .map((entry) => {
        if (typeof entry === 'string') return entry.trim();
        if (entry !== null && typeof entry === 'object' && nonEmpty(entry.provider) && nonEmpty(entry.model)) {
          return `${entry.provider.trim()}/${entry.model.trim()}`;
        }
        return '';
      })
      .filter((route) => route !== '')
    : [];
  if (allowedRoutes.length > 0) {
    lines.push(`官方授权模型：${allowedRoutes.map((route) => `\`${route}\``).join('、')}（用 \`list_subagent_models\` 查询各模型支持的推理档位；显式路由必须在授权列表内）`);
  }
  lines.push(...(audience === 'delegated' ? DELEGATED_USAGE : COMMANDER_USAGE));

  if (audience === 'commander' && teams.length > 0) {
    lines.push('', '### 团队编制（负责人岗位 + 成员岗位）');
    const roleById = new Map(roles.map((role) => [role.id, role]));
    for (const team of teams) {
      const lead = roleById.get(team.lead);
      const rawSubagents = Array.isArray(team.subagents)
        ? team.subagents
        : (nonEmpty(team.subagent) ? [team.subagent] : []);
      const subagents = rawSubagents
        .map((id) => roleById.get(id))
        .filter((role) => role !== undefined && role.kind === 'subagent');
      if (lead === undefined || lead.kind !== 'lead' || subagents.length === 0) continue;
      const subagentIds = subagents.map((role) => `\`${role.id}\``).join('、');
      lines.push(`- \`${team.id}\` ${team.title || team.id}：负责人=\`${lead.id}\` + 成员=${subagentIds} — ${team.description}`);
    }
  }
  if (audience === 'commander' && leads.length > 0) {
    lines.push('', '### 负责人岗位');
    for (const role of leads) lines.push(roleLine(role));
  }
  if (subagents.length > 0) {
    lines.push('', audience === 'commander' ? '### 成员岗位' : '### 成员岗位（供你派 L2 使用）');
    for (const role of subagents) lines.push(roleLine(role));
  }
  return fitLines(lines, budget);
}

/**
 * 供设置页/测试使用的默认值校验辅助：返回错误列表（空数组 = 合法）。
 *
 * @param {{roles?: unknown[], teams?: unknown[]}} presets - 待校验对象。
 * @returns {string[]} 错误描述（英文稳定码 + 位置，方便上层本地化）。
 */
export function validateTaskPresetShape(presets) {
  const errors = [];
  if (presets === null || typeof presets !== 'object' || Array.isArray(presets)) {
    return ['task-presets-not-object'];
  }
  if (!Array.isArray(presets.roles)) errors.push('roles-not-array');
  if (!Array.isArray(presets.teams)) errors.push('teams-not-array');
  return errors;
}

export { DEFAULT_TASK_PRESETS };
