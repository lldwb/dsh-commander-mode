/**
 * 能力行清单与两个 preset 组合的一致性测试。
 *
 * ## 3.7.0 起：能力行只有一份
 *
 * 3.6.0 及以前，同一份能力行存在**三处**：`lib/capabilities.js`（给 specialist 用）+
 * `cordis.patch.yml` 里两份逐字复制的 `CAPABILITIES` 块（给两个模式用），靠本文件逐行
 * 比对防漂移。3.7.0 起 `plugins` 由 `lib/preset-plugins.js` 在 JS 里拼装，
 * `cordis.patch.yml` 不再写 `plugins` —— 单一来源从"三份 + 测试"变成"一份"。
 *
 * 所以本文件现在钉的是：
 *
 * 1. **YAML 里不再有第二份**（没有 `plugins:`、没有 CAPABILITIES 块、没有能力行 id）；
 * 2. **两个 preset 共享同一份能力行**（逐字相同，唯一差异是 PM 的 `customSkillDirs`）；
 * 3. 模式行不串味（指挥者不带项目经理协议，反之亦然）；
 * 4. `toEntry` / `specialistPresetPlugins` 的既有契约不变（specialist 路径没被改坏）。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  CAPABILITY_ROWS,
  allCapabilityRowIds,
  capabilityEntries,
  capabilityRowIds,
  specialistPresetPlugins,
  toEntry,
} from '../lib/capabilities.js';
import {
  MODE_ROWS,
  capabilityPartOf,
  commanderPresetPlugins,
} from '../lib/preset-plugins.js';

const PATCH = fs.readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8');

/** 一个 preset 块（从 `    - id: <presetId>` 到下一个 4 空格缩进的顶层行）。 */
function presetBlock(presetId) {
  const start = PATCH.indexOf(`    - id: ${presetId}\n`);
  assert.ok(start >= 0, `找不到 preset ${presetId}`);
  const next = PATCH.slice(start + 1).search(/\n {4}- id: /u);
  return PATCH.slice(start, next < 0 ? PATCH.length : start + 1 + next);
}

/** JS 侧 group 子行的扁平列表（保持 CAPABILITY_ROWS 的顺序）。 */
function jsChildRows() {
  return CAPABILITY_ROWS.flatMap((row) => (Array.isArray(row.config) ? row.config : []));
}

// ------------------------------------------------ YAML 不再有第二份 ---

test('3.7.0：cordis.patch.yml 不再写 plugins（单一来源在 lib/capabilities.js）', () => {
  // 这是本次重构的核心断言：一旦有人把能力行块复制回 YAML，单一来源就又变成两份，
  // 而漂移的故障是静默的（某个模式少一项能力，另一个看起来完全正常）。
  assert.ok(!/^\s{6}plugins:/mu.test(PATCH), 'YAML 不应再声明 preset 的 plugins');
  assert.ok(!PATCH.includes('# ---- CAPABILITIES'), 'YAML 不应再有 CAPABILITIES 块标记');
  assert.ok(!PATCH.includes('mirrors @deepseek-ai/dsh-preset-standard'), 'YAML 不应再镜像能力行');
});

test('3.7.0：YAML 里不再出现任何能力行 id（能力行只在 lib/capabilities.js）', () => {
  const declared = PATCH.split('\n')
    .map((line) => /^\s*- id: (.+?)\s*$/u.exec(line)?.[1])
    .filter((id) => id !== undefined);
  // 5.0.0：patch 只插入配置行 + 唯一的模式声明行。
  // 1.98.0：新增工作流编排 Host 行（`commander-workflow`，顶层行，因为 relay 要收全局
  //         `session/event`、引擎要跨会话持有），所以是三行。
  // 2.0.0：「指挥者 · CC 模式」已移除，`preset-commander-cc` 随之删除。
  assert.deepEqual(declared.sort(), ['commander-mode', 'commander-workflow', 'preset-commander']);
  for (const id of allCapabilityRowIds()) {
    assert.ok(!declared.includes(id), `YAML 不应再声明能力行 ${id}`);
  }
});

test('3.7.0：模式声明行只留声明元数据（id / name / description / order）', () => {
  const block = presetBlock('preset-commander');
  assert.match(block, /\n {8}id: commander\n/u, 'preset-commander 缺 config.id');
  assert.match(block, /\n {8}order: 7\n/u, 'preset-commander 缺 order');
  assert.match(block, /\n {8}name: .+\n/u, 'preset-commander 缺显示名');
  assert.match(block, /\n {8}description: .+\n/u, 'preset-commander 缺描述');
});

// ------------------------------------------------ 单一来源拼装 ---

test('5.0.0：commanderPresetPlugins = 能力行 + 模式行 + 可选工作流行', () => {
  const plugins = commanderPresetPlugins();
  assert.equal(plugins.length, CAPABILITY_ROWS.length + MODE_ROWS.length);
  assert.deepEqual(plugins.slice(0, CAPABILITY_ROWS.length), CAPABILITY_ROWS.map((row) => toEntry(row)));
  assert.deepEqual(plugins.slice(CAPABILITY_ROWS.length).map((entry) => entry.id), [
    'commander-mode-agent',
    'project-dev-workflow',
  ]);
  assert.deepEqual(plugins.slice(CAPABILITY_ROWS.length).map((entry) => entry.name), [
    'dsh-commander-mode/agent',
    'dsh-commander-mode/workflow',
  ]);
  for (const entry of plugins) {
    assert.ok(typeof entry.id === 'string' && entry.id !== '', '每个 entry 都要有 id');
    assert.ok(typeof entry.name === 'string' && entry.name !== '', '每个 entry 都要有 name');
  }
});

test('5.0.0：能力行部分逐字来自 lib/capabilities.js（没有第二份）', () => {
  const parts = capabilityPartOf(commanderPresetPlugins(), MODE_ROWS);
  assert.equal(parts.length, CAPABILITY_ROWS.length);
  assert.deepEqual(parts, CAPABILITY_ROWS.map((row) => toEntry(row)));
});

test('5.0.0：skill-filesystem 的 customSkillDirs 只在传 skillDirs 时注入', () => {
  // 统一模式要加载本包 skills/ 目录（六段工作流手册引用的 20 个方法 skill）。
  const withDirs = commanderPresetPlugins({ skillDirs: ['/pkg/skills'] });
  assert.deepEqual(withDirs.find((entry) => entry.id === 'skill-filesystem').config, { customSkillDirs: ['/pkg/skills'] });
  // 空数组 / 非字符串项等价于"不加载"（避免给 skill-filesystem 一个坏路径）。
  for (const skillDirs of [undefined, [], [''], [null], 'nope']) {
    const plugins = commanderPresetPlugins({ skillDirs });
    assert.equal(
      plugins.find((entry) => entry.id === 'skill-filesystem').config,
      undefined,
      `skillDirs=${JSON.stringify(skillDirs)} 不应注入`,
    );
  }
});

test('5.0.0：builder 每次返回独立的数组与对象（注册之间不串改）', () => {
  const first = commanderPresetPlugins();
  first[0].config.maxBytes = 1;
  first.push({ id: 'junk', name: 'junk' });

  const second = commanderPresetPlugins();
  assert.equal(second.length, CAPABILITY_ROWS.length + MODE_ROWS.length);
  assert.equal(second[0].config.maxBytes, 65536);
});

test('5.0.0：模式行只在 preset 里，不在能力清单里', () => {
  // 能力清单是 specialist preset 也用的集合：`commander-mode-agent` 混进去会让
  // specialist 也挂上指挥者协议（子代理拒绝动手）。
  const ids = allCapabilityRowIds();
  for (const row of MODE_ROWS) {
    assert.ok(!ids.includes(row.id), `能力清单不得包含模式行 ${row.id}`);
  }
});

// ------------------------------------------------ 能力清单本身 ---

test('能力清单含 delegation 三行，不含模式专属行与已移除的旧控件', () => {
  // 这份清单是"模式与 specialist 共用"的能力集合，不是模式组合：
  // - `commander-mode-agent` 混进来 → specialist preset 也会挂上指挥者协议，子代理拒绝动手；
  // - `tool-plugin-manager` / `tool-plugin-market` 混进来 → 装插件属于"执行操作"。
  //
  // 6.0.0（DSH 0.2.2-rc.2）：旧 Team 的专属控件已移除，Team 成员就是标准 subagent；
  // 指挥者「建小组长 / 续做 / 纠偏」的通道是 delegation 组的 `tool-subagent-control` /
  // `tool-subagent` / `tool-subagent-fork` 三行 —— 它们**必须**在清单里。旧版断言
  // 「不得包含 tool-subagent*」随 Team 模型变更作废（现在不含它们反而说明能力缺了）。
  const ids = allCapabilityRowIds();
  for (const forbidden of ['commander-mode', 'commander-mode-agent', 'persona', 'plan-mode', 'tool-plugin-manager', 'tool-plugin-market']) {
    assert.ok(!ids.includes(forbidden), `能力清单不得包含 ${forbidden}`);
  }
  for (const required of ['tool-subagent-control', 'tool-subagent', 'tool-subagent-fork']) {
    assert.ok(ids.includes(required), `能力清单必须包含 delegation 行 ${required}`);
  }
  // 旧的 Team 专属 list-agents 行已移除（list_agents 现在由 subagent-control 行提供）。
  assert.ok(!ids.includes('tool-subagent-list-agents'), '能力清单不应包含已移除的 tool-subagent-list-agents');
});

test('顶层行 id 与 capabilityRowIds() 一致，顺序稳定', () => {
  assert.deepEqual(capabilityRowIds(), CAPABILITY_ROWS.map((row) => row.id));
  assert.equal(capabilityRowIds()[0], 'agent-instructions');
  // 6.0.0：清单镜像 preset-standard 的行、排除 persona / planning / tool-plugin-manager /
  // tool-plugin-market。0.3.0 对照 standard：新增 `tool-cordis`、`tool-office` 改名
  // `tool-document`（旧行会让该子行 never started，整个 preset 判坏），所以是 20 行，
  // 末行是 `tool-document`。
  // 2.1.0：`tool-todo` 移除（计划账本只有时间线）→ 19 行；末行仍是 `tool-document`。
  assert.equal(capabilityRowIds().length, 19);
  assert.equal(capabilityRowIds().at(-1), 'tool-document');
  // 反过来钉住"它没被悄悄加回来"：`todo_write` 与时间线是竞争关系，两套计划账本并存
  // 会让模型按多数走（工作区约定 §9 的口径替换教训）。
  assert.ok(!capabilityRowIds().includes('tool-todo'), '能力行不应再包含 tool-todo');
  assert.ok(!CAPABILITY_ROWS.some((row) => row.name === '@deepseek-ai/dsh-tool-todo'), '不应再声明 dsh-tool-todo');
});

test('group 子行 id 与 JS 常量一致', () => {
  // 6.0.0：delegation 组新增 `tool-subagent-control` / `tool-subagent` /
  // `tool-subagent-fork` 三行（旧 Team 控件已移除，改用标准 subagent 通道），
  // 所以子行从 5 个变成 8 个。
  assert.deepEqual(
    jsChildRows().map((child) => child.id),
    [
      'compaction-basic',
      'command-compact',
      'tool-result-pruner',
      'tool-subagent-control',
      'tool-subagent',
      'tool-subagent-fork',
      'workflow-ptc',
      'tool-workflow',
    ],
  );
});

test('每个 group 行在 JS 侧都带非空 isolate，非 group 行不带', () => {
  // 少了 isolate，compaction / workflowEngine 的状态会在模式之间共享 ——
  // 一个会话的压缩结果影响另一个模式。反过来，普通行带 isolate 是无效配置。
  const groups = CAPABILITY_ROWS.filter((row) => row.group === true);
  assert.deepEqual(groups.map((row) => row.id), ['compaction', 'delegation']);
  for (const row of groups) {
    assert.ok(Array.isArray(row.config), `${row.id} 的 config 应是子行数组`);
    assert.equal(typeof row.isolate, 'object');
    assert.ok(Object.keys(row.isolate).length > 0, `${row.id} 的 isolate 不能为空`);
  }
  for (const row of CAPABILITY_ROWS.filter((entry) => entry.group !== true)) {
    assert.equal(row.isolate, undefined, `${row.id} 不是 group，不应带 isolate`);
    assert.equal(row.group, undefined, `${row.id} 不是 group，不应带 group`);
  }
});

test('两个 shell 行的平台条件互斥，当前平台恰好保留一个', () => {
  // 同时启用 → 两个 shell 通道同时暴露，行为不确定；同时禁用 → 子代理没有任何 shell。
  const bash = CAPABILITY_ROWS.find((row) => row.id === 'tool-bash');
  const pwsh = CAPABILITY_ROWS.find((row) => row.id === 'tool-pwsh');
  assert.deepEqual(bash.disabled, { platform: 'not-win32' });
  assert.deepEqual(pwsh.disabled, { platform: 'win32' });

  const win32 = process.platform === 'win32';
  assert.equal(toEntry(bash).disabled, win32, 'Windows 上禁用 bash');
  assert.equal(toEntry(pwsh).disabled, !win32, '非 Windows 上禁用 pwsh');
  assert.notEqual(toEntry(bash).disabled, toEntry(pwsh).disabled, '两个 shell 行必须一开一关');
});

test('关键行的 config 与行为一致', () => {
  // id/name 一致只保证"装了哪些行"，config 决定"那些行怎么工作"。
  const cases = [
    { id: 'agent-instructions', config: { maxBytes: 65536 } },
    { id: 'tool-fs', config: { applyPatch: false } },
    { id: 'tool-fs-search', config: { sampleOverCapGlobResults: false } },
    // 2.1.0：`tool-todo` 已移除（计划账本只有时间线），所以这里不再断言它的 config。
    { id: 'tool-web', config: { fetch: true, searchTimeoutMs: 60000 } },
  ];
  for (const { id, config } of cases) {
    const row = CAPABILITY_ROWS.find((entry) => entry.id === id);
    assert.ok(row, `JS 侧缺少 ${id}`);
    assert.deepEqual(toEntry(row).config, config, `JS 侧 ${id} 的 config 不符`);
  }
  // group 子行的 config 同样要在。
  const pruner = jsChildRows().find((row) => row.id === 'tool-result-pruner');
  assert.deepEqual(toEntry(pruner).config, { thresholdChars: 12288, headChars: 8192, tailChars: 2048 });
  const workflow = jsChildRows().find((row) => row.id === 'workflow-ptc');
  assert.deepEqual(toEntry(workflow).config, { provider: 'spawn' });
  // 6.0.0：delegation 三行是「三层指挥链」的运行时依据 —— 两个 subagent 行都带
  // `maxDepth: 2`（L1 小组长还能再派 L2 子智能体），control 行刻意不写 config
  //（插件默认 `interrupt: true`，写 false 会把指挥官的纠偏通道关掉）。
  const subagent = jsChildRows().find((row) => row.id === 'tool-subagent');
  assert.deepEqual(toEntry(subagent).config, {
    provider: 'spawn',
    toolName: 'subagent',
    modelSelection: true,
    modelDiscovery: true,
    maxDepth: 2,
  });
  const fork = jsChildRows().find((row) => row.id === 'tool-subagent-fork');
  assert.deepEqual(toEntry(fork).config, { provider: 'fork', toolName: 'subagent_fork', maxDepth: 2 });
  const control = jsChildRows().find((row) => row.id === 'tool-subagent-control');
  assert.equal('config' in toEntry(control), false, 'tool-subagent-control 不应写 config（默认 interrupt: true）');
});

// ------------------------------------------------ toEntry ---

test('toEntry 展开 disabled 的三种写法', () => {
  assert.equal(toEntry({ id: 'x', name: 'y', disabled: true }).disabled, true);
  assert.equal(toEntry({ id: 'x', name: 'y', disabled: false }).disabled, false);
  assert.equal(
    toEntry({ id: 'x', name: 'y', disabled: { platform: 'win32' } }).disabled,
    process.platform !== 'win32',
    'platform: win32 表示「只在 win32 可用」',
  );
  assert.equal(
    toEntry({ id: 'x', name: 'y', disabled: { platform: 'not-win32' } }).disabled,
    process.platform === 'win32',
    'platform: not-win32 表示「只在非 win32 可用」',
  );
});

test('toEntry 不写多余的 disabled 键，未知平台条件直接报错', () => {
  const entry = toEntry({ id: 'x', name: 'y' });
  assert.equal('disabled' in entry, false);
  assert.throws(() => toEntry({ id: 'x', name: 'y', disabled: { platform: 'linux' } }), /未知的平台条件/u);
  assert.throws(() => toEntry({ id: 'x', name: 'y', disabled: {} }), /未知的平台条件/u);
});

test('toEntry 只产出 Loader 认识的字段', () => {
  const entry = toEntry(CAPABILITY_ROWS.find((row) => row.id === 'compaction'));
  assert.deepEqual(Object.keys(entry).sort(), ['config', 'group', 'id', 'isolate', 'name']);
  assert.equal(entry.group, true);
  assert.equal(entry.config.length, 3);
  assert.deepEqual(Object.keys(entry.config[0]).sort(), ['id', 'name']);
});

test('toEntry 复制 config 与 isolate，修改结果不污染进程级常量', () => {
  // CAPABILITY_ROWS 是进程级常量（Object.freeze 只保护顶层）。若 entry 与常量共享
  // 嵌套对象，一个 preset 注册时被下游改写，后续每个 specialist preset 都会带上被污染的值。
  const instructions = toEntry(CAPABILITY_ROWS.find((row) => row.id === 'agent-instructions'));
  const compaction = toEntry(CAPABILITY_ROWS.find((row) => row.id === 'compaction'));
  instructions.config.maxBytes = 1;
  compaction.isolate.compaction = false;
  compaction.config[0].id = 'mutated';

  assert.equal(CAPABILITY_ROWS.find((row) => row.id === 'agent-instructions').config.maxBytes, 65536);
  assert.deepEqual(CAPABILITY_ROWS.find((row) => row.id === 'compaction').isolate, {
    compaction: true,
    toolResultPruner: true,
  });
  assert.equal(CAPABILITY_ROWS.find((row) => row.id === 'compaction').config[0].id, 'compaction-basic');
});

test('capabilityEntries 每次返回新对象，且默认等于 toEntry 展开', () => {
  const first = capabilityEntries();
  first[0].config.maxBytes = 1;
  assert.equal(capabilityEntries()[0].config.maxBytes, 65536);
  assert.deepEqual(capabilityEntries(), CAPABILITY_ROWS.map((row) => toEntry(row)));
});

// ------------------------------------------------ id 工具 ---

test('capabilityRowIds 返回新数组，调用方改不动常量', () => {
  const ids = capabilityRowIds();
  assert.notEqual(ids, capabilityRowIds());
  ids.push('junk');
  assert.equal(capabilityRowIds().length, CAPABILITY_ROWS.length);
  assert.ok(!capabilityRowIds().includes('junk'));
});

test('allCapabilityRowIds 按文件顺序展开顶层行与子行', () => {
  const expected = [];
  for (const row of CAPABILITY_ROWS) {
    expected.push(row.id);
    if (Array.isArray(row.config)) for (const child of row.config) expected.push(child.id);
  }
  assert.deepEqual(allCapabilityRowIds(), expected);
  assert.ok(allCapabilityRowIds().includes('compaction-basic'));
  assert.ok(allCapabilityRowIds().includes('workflow-ptc'));
});

// ---------------------------------------------- specialist preset 的 plugins ---

test('specialistPresetPlugins 是完整组合：能力行 + 执行者注意力行 + 末尾人设行', () => {
  // specialist preset 是完整组合，不是叠加层。漏一行 = 子代理少一项能力，
  // 而人设行必须在最后 —— 它是 `./specialist` 出口的 Loader 行，name 写错就 import 失败。
  const plugins = specialistPresetPlugins({ personaSectionName: 'dsh-commander-mode/specialist', persona: '你是审查者。' });
  assert.equal(plugins.length, CAPABILITY_ROWS.length + MODE_ROWS.length);
  assert.deepEqual(plugins.slice(0, -2), CAPABILITY_ROWS.map((row) => toEntry(row)));
  assert.deepEqual(plugins.at(-2), { id: 'executor-attention', name: 'dsh-commander-mode/executor' });
  assert.deepEqual(plugins.at(-1), {
    id: 'specialist-persona',
    name: 'dsh-commander-mode/specialist',
    config: { persona: '你是审查者。' },
  });
  for (const entry of plugins) {
    assert.ok(typeof entry.id === 'string' && entry.id !== '');
    assert.ok(typeof entry.name === 'string' && entry.name !== '');
  }
  // shell 两行在 specialist preset 里同样互斥。
  const shellRows = plugins.filter((entry) => entry.id === 'tool-bash' || entry.id === 'tool-pwsh');
  assert.equal(shellRows.length, 2);
  assert.notEqual(shellRows[0].disabled, shellRows[1].disabled);
});

test('specialistPresetPlugins 绝不包含指挥者协议行', () => {
  // 最关键的否定断言：specialist 若挂上 `commander-mode`，它也会读到"指挥者不自己
  // 动手"，于是拒绝任何写文件/跑命令的派活。人设行的 name 是包出口
  // `dsh-commander-mode/specialist`，所以不能用"含 dsh-commander-mode 子串"来判。
  const plugins = specialistPresetPlugins({ personaSectionName: 'dsh-commander-mode/specialist', persona: '人设' });
  assert.ok(!plugins.some((entry) => entry.id === 'commander-mode'));
  assert.ok(!plugins.some((entry) => entry.name === 'dsh-commander-mode'));
  assert.ok(plugins.some((entry) => entry.name === 'dsh-commander-mode/specialist'));
});

test('specialistPresetPlugins 每次返回独立的数组与对象', () => {
  // 每装一个 specialist 就调用一次。共享数组会让第二次注册带上第一次的改动。
  const first = specialistPresetPlugins({ personaSectionName: 'x', persona: 'a' });
  first[0].config.maxBytes = 1;
  first.push({ id: 'junk', name: 'junk' });

  const second = specialistPresetPlugins({ personaSectionName: 'x', persona: 'a' });
  assert.equal(second.length, CAPABILITY_ROWS.length + MODE_ROWS.length);
  assert.equal(second[0].config.maxBytes, 65536);
  assert.equal(second.at(-1).config.persona, 'a');
});
