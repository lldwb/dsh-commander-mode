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
 * 4. `toEntry` / `capabilityEntries` 的既有契约不变。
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
  // 4.0.0：移除工作区级工作流第二通道（`commander-workflow`），只留配置行与模式声明行。
  assert.deepEqual(declared.sort(), ['commander-mode', 'preset-commander']);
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

test('能力清单含标准 subagent 三行（rc.1 拍平为顶层），不含模式专属行与已移除的旧控件', () => {
  // 这份清单是"模式与 specialist 共用"的能力集合，不是模式组合：
  // - `commander-mode-agent` 混进来 → specialist preset 也会挂上指挥者协议，子代理拒绝动手；
  // - `tool-plugin-manager` / `tool-plugin-market` 混进来 → 装插件属于"执行操作"。
  //
  // 6.0.0（DSH 0.2.2-rc.2）：旧 Team 的专属控件已移除，Team 成员就是标准 subagent；
  // 0.4.0-rc.1 起 `delegation` 组拍平为三条顶层行，指挥者「建小组长 / 续做 / 纠偏」的
  // 通道是 `tool-subagent-control` / `tool-subagent` / `tool-subagent-fork` —— 它们**必须**
  // 在清单里。旧版断言「不得包含 tool-subagent*」随 Team 模型变更作废。
  const ids = allCapabilityRowIds();
  for (const forbidden of ['commander-mode', 'commander-mode-agent', 'persona', 'progress-updates', 'planning', 'plan-mode', 'tool-plugin-manager', 'tool-plugin-market']) {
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
  // 0.4.0-rc.1：镜像 preset-standard 顶层 27 行，排除 persona / progress-updates / planning /
  // tool-todo / tool-plugin-manager / tool-plugin-market，并在 `delegation` 组拍平后把
  // 三条 subagent 行计入顶层 → 21 行；末行仍是 `tool-document`。
  assert.equal(capabilityRowIds().length, 21);
  assert.equal(capabilityRowIds().at(-1), 'tool-document');
  // 反过来钉住"它没被悄悄加回来"：`todo_write` 与时间线是竞争关系，两套计划账本并存
  // 会让模型按多数走（工作区约定 §9 的口径替换教训）。
  assert.ok(!capabilityRowIds().includes('tool-todo'), '能力行不应再包含 tool-todo');
  assert.ok(!CAPABILITY_ROWS.some((row) => row.name === '@deepseek-ai/dsh-tool-todo'), '不应再声明 dsh-tool-todo');
  // 0.4.0-rc.1 新增的 progress-updates / planning 有意不镜像（理由见文件头与 CHANGELOG）。
  assert.ok(!capabilityRowIds().includes('progress-updates'), '有意不镜像 progress-updates');
  assert.ok(!capabilityRowIds().includes('planning'), '有意不镜像 planning / plan-mode');
  // 0.4.0-rc.1 移除了旧的 workflow / workflowEngine 系列行：清单里不得再出现。
  for (const removed of ['delegation', 'workflow-ptc', 'tool-workflow', 'tool-ralph']) {
    assert.ok(!allCapabilityRowIds().includes(removed), `不应再声明已移除的行 ${removed}`);
  }
});

test('group 子行 id 与 JS 常量一致（只剩 compaction 一个 group）', () => {
  assert.deepEqual(
    jsChildRows().map((child) => child.id),
    [
      'compaction-basic',
      'command-compact',
      'tool-result-pruner',
    ],
  );
});

test('每个 group 行在 JS 侧都带非空 isolate，非 group 行不带', () => {
  // 少了 isolate，compaction 的状态会在模式之间共享 —— 一个会话的压缩结果影响另一个
  // 模式。反过来，普通行带 isolate 是无效配置。0.4.0-rc.1 起 delegation 组已拍平，
  // 所以唯一剩下的 group 是 compaction。
  const groups = CAPABILITY_ROWS.filter((row) => row.group === true);
  assert.deepEqual(groups.map((row) => row.id), ['compaction']);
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
  // 0.4.0-rc.1：三条 subagent 行是「三层指挥链」的运行时依据（顶层行）—— 两个
  // subagent 行都带 `maxDepth: 2`（L1 小组长还能再派 L2 子智能体），control 行刻意
  // 不写 config（插件默认 `interrupt: true`，写 false 会把指挥官的纠偏通道关掉）。
  const subagent = CAPABILITY_ROWS.find((row) => row.id === 'tool-subagent');
  assert.deepEqual(toEntry(subagent).config, {
    provider: 'spawn',
    toolName: 'subagent',
    modelSelection: true,
    modelDiscovery: true,
    maxDepth: 2,
  });
  const fork = CAPABILITY_ROWS.find((row) => row.id === 'tool-subagent-fork');
  assert.deepEqual(toEntry(fork).config, { provider: 'fork', toolName: 'subagent_fork', maxDepth: 2 });
  const control = CAPABILITY_ROWS.find((row) => row.id === 'tool-subagent-control');
  assert.equal('config' in toEntry(control), false, 'tool-subagent-control 不应写 config（默认 interrupt: true）');
});

test('5.3.0：subagent 行开启模型选择/发现，subagent_fork 不开启（推理覆盖只能走 subagent）', () => {
  const rows = CAPABILITY_ROWS;
  const subagent = rows.find((row) => row.id === 'tool-subagent');
  const fork = rows.find((row) => row.id === 'tool-subagent-fork');
  assert.ok(subagent, '缺少 tool-subagent 行');
  assert.ok(fork, '缺少 tool-subagent-fork 行');
  assert.equal(subagent.config.modelSelection, true, '指挥官/L1 需要 subagent 暴露 provider/model/reasoning_effort');
  assert.equal(subagent.config.modelDiscovery, true, '需要 list_subagent_models 查询授权路由与 effort 档位');
  assert.equal(fork.config.modelSelection, undefined, 'subagent_fork 不支持覆盖，始终继承');
  assert.equal(fork.config.modelDiscovery, undefined, 'subagent_fork 不承担模型发现');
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
  assert.ok(allCapabilityRowIds().includes('tool-subagent'));
  assert.ok(!allCapabilityRowIds().includes('workflow-ptc'));
});
