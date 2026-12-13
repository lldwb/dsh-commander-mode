/**
 * agent preset 的「能力行」清单 —— 单一来源的 JS 版本。
 *
 * ## 为什么这里要抄一份 `cordis.patch.yml` 里的行
 *
 * DSH 的 preset 是**完整组合**，不是全局工具集上的叠加层：`@deepseek-ai/dsh-web-app`
 * 把随附的每个能力行都设成 `disabled: true`，然后在每个 preset 内部重新声明它要的行。
 * 所以任何新 preset（包括本插件为每个 specialist 动态注册的那个）都必须自己重述
 * 能力行，否则那个 agent 会没有文件系统、没有 shell。
 *
 * `cordis.patch.yml` 是声明式的（Loader 读它），而 specialist preset 是**运行时**生成的
 * （名册可配置，条数不定），两者没法共享同一份 YAML。于是这里放 JS 常量，YAML 那边放
 * 等价的行，并用 `test/capabilities.test.mjs` 逐行比对，防止两边漂移。
 *
 * ## 谁用这份清单
 *
 * - `commander` preset：`preset-commander.js` 调 `commanderPresetPlugins()`（本模块的
 *   `capabilityEntries()` + 模式行 + 可选工作流行），**不再在 `cordis.patch.yml` 里重述能力行**；
 * - 每个 specialist preset：`lib/specialists.js` 的 `specialistPresetDefinition()` 通过
 *   `specialistPresetPlugins()` 直接展开它。
 *
 * 3.7.0 之前 `cordis.patch.yml` 里还有两份逐字复制的能力行块（每份 ~84 行），靠
 * `test/capabilities.test.mjs` 逐行比对防漂移。现在 preset 的 `plugins` 全部由 JS 拼装，
 * **YAML 里不再有第二份**——单一来源从"两份 + 测试"变成"一份"。
 *
 * 5.0.0 起只有一个模式（项目经理模式已并入指挥者模式），所以调用方只有
 * `preset-commander.js` 与每个 specialist preset。
 *
 * specialist 与指挥者需要同一套能力（读、写、跑命令、跑测试、加载 skill），差别只在
 * **没有** `commander-mode` 行（指挥者协议与门禁），以及多一行 specialist 人设。
 *
 * @module dsh-commander-mode/lib/capabilities
 */

/**
 * 能力行的「形状」只有几种，这里用最小的描述结构，由 `toEntry()` 展开成 Loader 的
 * entry list。`group` 行（`cordis:group`）带 `isolate` 与子行数组。
 */
export const CAPABILITY_ROWS = Object.freeze([
  Object.freeze({
    id: 'agent-instructions',
    name: '@deepseek-ai/dsh-agent-instructions',
    config: Object.freeze({ maxBytes: 65536 }),
  }),
  // 0.2.1-alpha.1 起 standard 自带的时间上下文（每轮注入当前时间/时区）。
  Object.freeze({ id: 'time-context', name: '@deepseek-ai/dsh-time-context' }),
  // 按平台二选一：Windows 用 pwsh，其余用 bash。两者都声明、用 disabled 条件关掉一个，
  // 与 patch 里的 `!!js` 条件等价（这里用 JS 直接算，因为 specialist preset 走 JS 对象）。
  Object.freeze({
    id: 'tool-bash',
    name: '@deepseek-ai/dsh-tool-bash',
    disabled: { platform: 'not-win32' },
  }),
  Object.freeze({
    id: 'tool-pwsh',
    name: '@deepseek-ai/dsh-tool-pwsh',
    disabled: { platform: 'win32' },
  }),
  // 逐字镜像 0.2.2 preset-standard：applyPatch 默认 false（不提供 apply_patch）。
  Object.freeze({ id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: Object.freeze({ applyPatch: false }) }),
  Object.freeze({
    id: 'tool-fs-search',
    name: '@deepseek-ai/dsh-tool-fs-search',
    config: Object.freeze({ sampleOverCapGlobResults: false }),
  }),
  Object.freeze({ id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' }),
  // 0.2.1-alpha.1 起 standard 自带的定时任务能力（RRULE）。
  Object.freeze({ id: 'tool-schedule', name: '@deepseek-ai/dsh-tool-schedule' }),
  Object.freeze({ id: 'skill-filesystem', name: '@deepseek-ai/dsh-skill-filesystem' }),
  Object.freeze({ id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' }),
  Object.freeze({ id: 'command-goal', name: '@deepseek-ai/dsh-command-goal' }),
  Object.freeze({ id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' }),
  Object.freeze({
    id: 'compaction',
    name: 'cordis:group',
    group: true,
    isolate: Object.freeze({ compaction: true, toolResultPruner: true }),
    config: Object.freeze([
      Object.freeze({ id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' }),
      Object.freeze({ id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' }),
      // 1.93.0：与「注意力面」配套——子代理结算文本上限是 12,000 字符
      // （`lib/specialists.js` 的 `MAX_RESULT_CHARS`），旧阈值 8192 会在第一次 L1 微压缩时
      // 把一整份验收报告腰斩成 4096+1024。抬到 12288：≤12K 的结果原样保留，只截断真正
      // 超大的输出（read / 长日志 / skill 长文），中段标记语义不变。
      Object.freeze({
        id: 'tool-result-pruner',
        name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
        config: Object.freeze({ thresholdChars: 12288, headChars: 8192, tailChars: 2048 }),
      }),
    ]),
  }),
  // 6.0.0：`delegation` 组镜像 0.2.2-rc.2 preset-standard —— Team 成员就是标准 subagent，
  // 所以指挥者的「建小组长 + 续做 + 纠偏」通道是 `tool-subagent` / `tool-subagent-fork` /
  // `tool-subagent-control` 三行（旧 Team 的 `spawn_teammate` / `send_message` 已并入标准
  // 控制工具，Team 只保留四个 `team_task_*` 任务工具，且它们由 base 的 `tool-agent-team`
  // 宿主行提供、不需要在 preset 里声明）。
  //
  // - `tool-subagent-control` **不写 config**：插件默认 `interrupt: true`。rc.2 的 base 与
  //   standard 都显式写 `interrupt: false` 关掉中断，但指挥官需要 `interrupt_agent` 作为
  //   纠偏通道，所以这里刻意不写（写 false 会把它关掉）。
  // - `tool-subagent` / `tool-subagent-fork` 额外带 `maxDepth: 2`：这是本模式「三层指挥链」
  //   （指挥官 → 小组长 → 子智能体）的运行时依据。rc.2 的 subagent 服务默认 `maxDepth=1`，
  //   只够一层；standard 不设是因为标准模式不需要固定层数。本模式要保住 L1 能再派 L2，
  //   所以在自己的 preset 里显式设 2（L2 到顶，不再向下派）。
  Object.freeze({
    id: 'delegation',
    name: 'cordis:group',
    group: true,
    isolate: Object.freeze({ workflowEngine: true }),
    config: Object.freeze([
      Object.freeze({ id: 'tool-subagent-control', name: '@deepseek-ai/dsh-tool-subagent-control' }),
      Object.freeze({
        id: 'tool-subagent',
        name: '@deepseek-ai/dsh-tool-subagent',
        config: Object.freeze({ provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true, maxDepth: 2 }),
      }),
      Object.freeze({
        id: 'tool-subagent-fork',
        name: '@deepseek-ai/dsh-tool-subagent',
        config: Object.freeze({ provider: 'fork', toolName: 'subagent_fork', maxDepth: 2 }),
      }),
      Object.freeze({
        id: 'workflow-ptc',
        name: '@deepseek-ai/dsh-workflow-ptc',
        config: Object.freeze({ provider: 'spawn' }),
      }),
      Object.freeze({ id: 'tool-workflow', name: '@deepseek-ai/dsh-tool-workflow' }),
    ]),
  }),
  Object.freeze({ id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' }),
  // 2.1.0：**`tool-todo` 已移除**——计划账本只有时间线一份（`timeline_*`）。
  //
  // 三件事同时成立，所以这一行必须走：
  // 1. 用户 2026-12-13 要求「指挥官积极使用时间线」——两套计划账本并存时模型按多数走，
  //    新规则等于没加（工作区约定 §9 的原话教训）；
  // 2. 时间线自己在 `planningOwner` 命中时会 `agent.ctx.tools.restrict({ deny: ['todo_write'] })`
  //    **遮住** Todo（`guidance.ts` 的 Todo masks），且有一个 `tools.guard` 拒绝残留调用
  //    （`TIMELINE_TOOL_UNAVAILABLE`）——保留这一行只是让工具表里多一个永远不可用的名字；
  // 3. 它自己的 guidance（`tool:todo` section）会被注意力面按"被隐藏工具"摘掉，但**工具描述
  //    仍占 schema**。移掉它等于少一份常驻 schema 与一条误导路径。
  //
  // 退回路径仍然在：用户手动把 `@deepseek-ai/dsh-tool-todo` 加回自己的 patch 时，
  // `lib/supervisor.js` 的 `noteTodoWrite` 会照旧记快照（`collectSources` 的 `planFromTodo` 读它）。
  Object.freeze({
    id: 'tool-web',
    name: '@deepseek-ai/dsh-tool-web',
    config: Object.freeze({ fetch: true, searchTimeoutMs: 60000 }),
  }),
  // 0.3.0 起 standard 新增 `tool-cordis`（运行时 API / 服务方法的只读勘察工具）。
  // 本模式镜像 standard 的只读能力：指挥官写任务书时要核对服务与方法签名，
  // 执行者做插件开发时也要它。
  Object.freeze({ id: 'tool-cordis', name: '@deepseek-ai/dsh-tool-cordis' }),
  Object.freeze({ id: 'present', name: '@deepseek-ai/dsh-tool-present' }),
  // 0.3.0：`tool-office`（`@deepseek-ai/dsh-tool-office`）已不存在，随附包改名为
  // `tool-document`（`@deepseek-ai/dsh-tool-document`，工具名 `document_*`）。
  // 保留旧行会让该子行 `never started`，而 preset 的实例审计是「一行挂不上 ⇒ 整个模式判坏」
  // ——preset_audit 实测整行报 `tool-office: never started`、scope 工具集为空。
  Object.freeze({ id: 'tool-document', name: '@deepseek-ai/dsh-tool-document' }),
]);

/** 当前平台（用于把上面 `disabled` 的抽象条件展开成布尔值）。 */
function isWin32() {
  return process.platform === 'win32';
}

/**
 * 把一条能力描述展开成 Loader entry。
 *
 * `disabled` 支持两种写法：布尔（原样）与 `{ platform: 'win32' | 'not-win32' }`、
 * 后者按当前平台求值 —— specialist preset 是运行时构造的普通对象，不能写 YAML 的
 * `!!js` 表达式，所以条件在这里落成布尔。
 *
 * @param {object} row - `CAPABILITY_ROWS` 里的一项（或本模块的同类结构）。
 * @returns {object} 可交给 `agentPresets.register()` 的 entry。
 */
export function toEntry(row) {
  const entry = { id: row.id, name: row.name };
  if (row.group !== undefined) entry.group = row.group;
  if (row.isolate !== undefined) entry.isolate = { ...row.isolate };
  if (row.config !== undefined) {
    entry.config = Array.isArray(row.config) ? row.config.map((child) => toEntry(child)) : { ...row.config };
  }
  if (row.disabled !== undefined) {
    entry.disabled = typeof row.disabled === 'boolean' ? row.disabled : resolvePlatformCondition(row.disabled);
  }
  return entry;
}

/** 展开 `{ platform }` 条件。 */
function resolvePlatformCondition(condition) {
  if (condition.platform === 'win32') return !isWin32();
  if (condition.platform === 'not-win32') return isWin32();
  throw new Error(`未知的平台条件：${String(condition.platform)}`);
}

/**
 * 能力行的完整 entry 列表（每个 preset 的前半段组合）。
 *
 * `skillDirs` 只影响 `skill-filesystem` 一行：指挥者模式用它加载本包 `skills/` 目录
 * （六段工作流手册引用的 20 个方法 skill）。不传时该行不带 `customSkillDirs`。
 *
 * @param {object} [options] - 组装参数。
 * @param {string[]} [options.skillDirs] - 额外 skill 目录（绝对路径）。
 * @param {number} [options.delegateMaxOutputTokens] - 子代理**每次响应**的输出 token 上限
 *   （3.1.0；`0` / 缺省 = 不设）。>0 时写进 delegation 组两行的 `agentOptions.maxTokens`
 *   ——这是官方 `tool-subagent` 唯一支持的输出硬闸，用来压「完成通知里带子代理答复原文」的
 *   体量（实测 p50 1.77K / max 16.5K）。**副作用**：它限制子代理所有响应，不只是最终答复，
 *   长输出可能被截断，所以默认 0（不设）。
 * @returns {object[]} entry list（每次调用都是新对象，调用方改不坏进程级常量）。
 */
export function capabilityEntries({ skillDirs, delegateMaxOutputTokens } = {}) {
  const dirs = Array.isArray(skillDirs) ? skillDirs.filter((dir) => typeof dir === 'string' && dir !== '') : [];
  // 只在 >0 时注入：写 `agentOptions: {}` 只会给行配置多一个没人读的空壳。
  const maxTokens = Number.isFinite(delegateMaxOutputTokens) && delegateMaxOutputTokens > 0
    ? Math.round(delegateMaxOutputTokens)
    : 0;
  return CAPABILITY_ROWS.map((row) => {
    const entry = toEntry(row);
    if (dirs.length > 0 && row.id === 'skill-filesystem') {
      entry.config = { ...(entry.config ?? {}), customSkillDirs: [...dirs] };
    }
    // 3.1.0：只有 delegation 组的 spawn / fork 两行接受 `agentOptions`。
    if (maxTokens > 0 && row.id === 'delegation' && Array.isArray(entry.config)) {
      entry.config = entry.config.map((child) => {
        if (child.id !== 'tool-subagent' && child.id !== 'tool-subagent-fork') return child;
        return { ...child, config: { ...(child.config ?? {}), agentOptions: { maxTokens } } };
      });
    }
    return entry;
  });
}

/**
 * specialist preset 的完整 plugins 清单。
 *
 * @param {object} options - 组装参数。
 * @param {string} options.personaSectionName - specialist 人设行的 name（本包的 `./specialist` 出口）。
 * @param {string} options.persona - 人设与纪律文本。
 * @param {number} [options.delegateMaxOutputTokens] - 同 {@link capabilityEntries}。
 * @returns {object[]} entry list。
 */
export function specialistPresetPlugins({ personaSectionName, persona, delegateMaxOutputTokens }) {
  return [
    ...capabilityEntries({ delegateMaxOutputTokens }),
    // 1.94.0：小组长 / 子智能体的注意力面（工具保留清单 + 被隐藏工具的 guidance 摘除）。
    { id: 'executor-attention', name: 'dsh-commander-mode/executor' },
    {
      id: 'specialist-persona',
      name: personaSectionName,
      config: { persona },
    },
  ];
}

/**
 * `CAPABILITY_ROWS` 的顶层行 id（含 group 行，不含 group 的子行）。
 *
 * @returns {string[]} 行 id。
 */
export function capabilityRowIds() {
  return CAPABILITY_ROWS.map((row) => row.id);
}

/**
 * 全部行 id（含 group 子行）—— 用于「specialist preset 必须覆盖指挥者 preset 的每一行」
 * 这类结构断言。
 *
 * @returns {string[]} 行 id。
 */
export function allCapabilityRowIds() {
  const ids = [];
  for (const row of CAPABILITY_ROWS) {
    ids.push(row.id);
    if (Array.isArray(row.config)) for (const child of row.config) ids.push(child.id);
  }
  return ids;
}
