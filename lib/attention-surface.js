/**
 * 指挥者「注意力面」：只对**指挥者本人**裁剪工具表与提示词。
 *
 * ## 为什么需要这一层
 *
 * 指挥者模式的价值在**判断与调度**，不在执行；但它的 preset scope 与小组长 / 子智能体
 * 共享（`agentPresets.composeFrom()`），所以**不能**在 preset 上删工具——那会把执行者
 * 一起废掉。运行时的 `tools.restrict({ deny })` 要求 `agent.ctx`，恰好提供「只裁剪一个
 * agent」的层次（`agent.js` 的 `restrictExecutorToolsFor` 已经用它屏蔽执行类工具）。
 *
 * 本模块把两件事从「全量」收敛到「判断 / 调度真正需要的」：
 *
 * 1. **工具表**：保留读工具、检索、派发、任务板、工单、只读侦察与 devkit 只读三件；
 *    其余（写文件 / 跑命令 / office / terminal / schedule / goal / jobs / git / annex / …）
 *    全部从指挥者工具表里摘掉，**只摘指挥者本人**。小组长 / 子智能体不受影响。
 * 2. **提示词**：把 devkit 的《工作区约定》在**指挥者根会话**里替换成一段精简备忘
 *    （完整版仍给小组长 / 子智能体）；同时摘掉被隐藏工具的 guidance 段落。
 *
 * 依据（用户 2026-12-07）：LLM 的注意力是稀缺资源，内容越杂效果越差；极简模式（minimal）
 * 只有 9 行能力、约 45 字符人设，效果最好。本模块只削减**指挥者本人**，不动执行者能力。
 *
 * 两项都默认开启，可用配置 `attention.leanTools` / `attention.leanPrompt` 关掉；
 * `attention.keepTools` / `attention.hideTools` 可再补白名单 / 黑名单。
 *
 * @module dsh-commander-mode/lib/attention-surface
 */

/**
 * 指挥者根会话**保留**的工具名。
 *
 * 判据只有一条：**判断 / 调度 / 只读侦察**用得到。执行类工具（读写文件、跑命令、
 * Office、终端、ssh 执行、git、annex、schedule、goal、jobs…）一律不保留——
 * `blockedTools` 仍然负责执行期兜底（双重保险）。
 *
 * 注意：带 `when` 门控的情境型工具（ssh / browser / desktop / android…）只在对应 skill
 * 加载后才出现；这里保留它们的**只读半边**，因为协议允许指挥者做只读侦察（`ssh_host list`、
 * `terminal_read`、截图等），必要时可加载 skill 使用。
 *
 * @type {readonly string[]}
 */
export const COMMANDER_KEEP_TOOLS = Object.freeze([
  // 只读文件系统（侦察）
  'read',
  'glob',
  'grep',
  'read_image',
  // 只读 web
  'web_search',
  'web_fetch',
  // skill（工作流 / 插件开发按需加载）
  'skill',
  // 与用户交互 / 计划草稿
  'ask_user_question',
  'todo_write',
  // 共享任务板（base 自带）
  'team_task_create',
  'team_task_get',
  'team_task_list',
  'team_task_update',
  // 派发与续做
  'subagent',
  'subagent_fork',
  'send_message',
  'list_agents',
  'interrupt_agent',
  'list_subagent_models',
  'session_resume_subagents',
  // 工单 / 登记册（本插件自己的工具）
  'commander_ticket_create',
  'commander_ticket_update',
  'commander_tickets',
  // 工作流编排（1.98.0）：指挥者的核心能力。**必须在这里**——本文件的白名单是
  // 「工具表里留下什么」的判据，不在清单里的工具会被 computeHiddenTools 静默隐藏
  // （2026-12-10 E2E：工具注册成功、诊断 registered:true，但 agent 工具表里始终没有，
  // 最后定位到这里）。
  'commander_workflow',
  // 注意：不含 commander_ticket_report —— 那是执行者的窄回报通道（只能写非终态五种，
  // 不能结算）；指挥者要记录回报就自己用 commander_ticket_update。
  // 只读侦察：情境型工具的「只读半边」（skill 加载后才出现）
  'ssh_host',
  'terminal_read',
  'terminal_list',
  'desktop_screenshot',
  'desktop_screen_info',
  'desktop_ui_dump',
  'desktop_windows_list',
  'browser_snapshot',
  'browser_screenshot',
  'browser_console',
  'browser_network',
  'browser_status',
  'browser_list_pages',
  'android_status',
  'android_screenshot',
  'android_ui_dump',
  'android_logcat',
  'job_output',
  'job_list',
  // devkit 的只读三件（建/装/跑/删沙箱与 UI 沙箱属于执行，已由 blockedTools 拦）
  'devkit_status',
  'devkit_sandbox_list',
  'devkit_sandbox_compose',
]);

/**
 * 小组长 / 子智能体（delegated）**保留**的工具名。
 *
 * 执行者要干活：读写文件、跑命令、Office、git/annex、情境工具包（ssh/浏览器/桌面/
 * 安卓/视频，均 skill 门控）与 devkit 全套都要留。只摘掉「纯指挥向」的工具——
 * `session_*`、`schedule_*`、goal、ralph、`preset_audit`、`orphan_recovery_*`、
 * `wait_agent`、`ask_user_question`（歧义只报给指挥官），以及工单工具里**只属于指挥者**的
 * `commander_ticket_create` / `commander_ticket_update` / `commander_tickets`（建单 / 结算 /
 * 验收 / 改描述）。执行者只保留窄回报通道 `commander_ticket_report`——它只能写非终态五种
 * 进度（progress / waiting / ready / blocked / failed），不能结算（1.97.0：事故
 * session-3d42f633 里 12 次「用 update 回报」的要求全部落空，就是因为执行者侧没有任何
 * 工单工具）。
 *
 * `subagent_<id>` 是动态名，用 {@link EXECUTOR_KEEP_PREFIXES} 的前缀规则保留。
 *
 * @type {readonly string[]}
 */
export const EXECUTOR_KEEP_TOOLS = Object.freeze([
  // 文件读写与检索
  'read',
  'read_image',
  'glob',
  'grep',
  'write',
  'edit',
  'apply_patch',
  // 本机执行
  'pwsh',
  'bash',
  'job_output',
  'job_list',
  'job_kill',
  // 只读 web
  'web_search',
  'web_fetch',
  // skill / todo
  'skill',
  'todo_write',
  // 任务板与团队
  'team_task_create',
  'team_task_get',
  'team_task_list',
  'team_task_update',
  'subagent',
  'subagent_fork',
  'send_message',
  'list_agents',
  'interrupt_agent',
  'list_subagent_models',
  // 工单窄回报（1.97.0）：执行者只能写非终态五种进度，建单/结算/验收仍是指挥者专属
  'commander_ticket_report',
  // 交付 / 工作区
  'present',
  'create_worktree',
  'working_directory',
  // 官方 Office（docx/xlsx/pptx/pdf 前缀见 keepPrefixes）
  'office_convert',
  'office_render',
  'office_recalculate',
]);

/** delegated 保留前缀：动态 `subagent_<id>`、情境工具包、Office 格式、git/annex、devkit。 */
export const EXECUTOR_KEEP_PREFIXES = Object.freeze([
  'subagent_',
  'ssh_',
  'desktop_',
  'browser_',
  'android_',
  'video_',
  'docx_',
  'xlsx_',
  'pptx_',
  'pdf_',
  'office_',
  'git_',
  'annex_',
  'devkit_',
]);

/** devkit 注册的《工作区约定》section 名（见 dsh-plugin-devkit/lib/conventions.js）。 */
export const DEVKIT_SECTION_NAME = 'devkit:workspace-conventions';

/**
 * 指挥者根会话额外丢弃的提示词命名空间。
 *
 * `dsh-office` 会注册 `office:core` / `office:docx|xlsx|pptx|pdf` 长 section 与
 * `office:reminder` context；办公室工作一律派给小组长，指挥者根会话不需要这些规范
 * （审计实测它们合计约 1.6 万字符）。
 *
 * @type {readonly string[]}
 */
export const DELEGATED_PROMPT_PREFIXES = Object.freeze(['office:']);

/**
 * 指挥者根会话里的《工作区约定》精简备忘。
 *
 * 完整约定约 9.5 万字符，对「判断与调度」是纯噪声；但把所有规则删干净又会让插件开发类
 * 任务的验收失去依据。这里保留一段**指针 + 关键门禁**，完整版继续给小组长 / 子智能体。
 *
 * ⚠️ 正文不得包含 `{{...}}`：prompt section 默认会做变量插值，未知变量会抛错。
 */
export const COMMANDER_CONVENTIONS_MEMO = `## 工作区约定（指挥者模式精简版）

本工作区是 dsh 插件工作区。完整的《工作区约定》（约 9.5 万字符：版本、回归、locale、
工具名、发版门禁、Git 与制品、Office 工作流等）已从**指挥者模式**（指挥官、小组长、
子智能体）的常驻提示中移出，以降低注意力负担。

- 涉及插件开发 / 调试时：用 \`skill\` 加载 \`dsh-plugin-development\` 与
  \`dsh-plugin-debugging\`，并把同样的门禁写进任务书。
- 版本号：项目自身规范优先；没有额外要求时按 dsh-plugin-devkit 的插件版本约定——
  任何改动（含文档）都升 package.json 的 version 且与改动同一次提交；档位 = 补丁
  （修复 / 文档 / 适配 / 重构 / 小功能）/ 功能改造（新增工具、组件、能力或改变既有
  默认行为）/ 整体变化（结构性、破坏性）；发版打 v<version> tag 并推送。
- 其余硬门禁：跑 node --test；过 locale / 工具名 / 发版门禁；提交只给显式路径并按
  目的分类。`;

/**
 * 归一化 `attention` 配置（手写 patch / 设置页都可能给出半截值）。
 *
 * @param {unknown} options - 已解析的加载期选项。
 * @returns {{ leanTools: boolean, leanPrompt: boolean, keepTools: string[], hideTools: string[] }} 归一化结果。
 */
export function normalizeAttentionOptions(options) {
  const source = options?.attention;
  const raw = source !== null && typeof source === 'object' ? source : {};
  const list = (value) => (Array.isArray(value)
    ? value.filter((entry) => typeof entry === 'string' && entry.trim() !== '').map((entry) => entry.trim())
    : []);
  return {
    leanTools: raw.leanTools !== false,
    leanPrompt: raw.leanPrompt !== false,
    leanDelegated: raw.leanDelegated !== false,
    keepTools: list(raw.keepTools),
    hideTools: list(raw.hideTools),
  };
}

/**
 * 读一个 agent 当前可见的工具名。
 *
 * 关键：`definitions()` 不传 scope 时用的是**服务注册层（全局）**——web-app 式部署里全局层
 * 是空的（`lib/guard.js` 的 `agentToolNames()` 注释记录过这个坑）。这里显式传 `agent`，
 * 走的是该 agent 的 scope 链（preset 层 + 全局层），与 `tools.resolve({ agent })` 同一口径。
 *
 * 读不到时返回空数组（调用方按「不裁剪」处理，fail-open）。
 *
 * @param {object} agent - Agent。
 * @returns {string[]} 工具名。
 */
export function visibleToolNames(agent) {
  try {
    const tools = agent?.ctx?.tools;
    if (tools === null || typeof tools !== 'object' || typeof tools.definitions !== 'function') return [];
    const definitions = tools.definitions(agent);
    if (!Array.isArray(definitions)) return [];
    return definitions
      .map((definition) => String(definition?.name ?? ''))
      .filter((name) => name !== '');
  } catch {
    return [];
  }
}

/**
 * 计算要隐藏的工具名（保留清单之外的一切）。
 *
 * @param {readonly string[]} names - 该 agent 可见的工具名。
 * @param {object} [options] - 选项。
 * @param {readonly string[]} [options.keep] - 基础保留清单。
 * @param {string[]} [options.keepExtra] - 用户追加的保留项。
 * @param {string[]} [options.hideExtra] - 用户强制隐藏项（优先级最高）。
 * @returns {string[]} 去重排序后的隐藏清单。
 */
export function computeHiddenTools(names, { keep = COMMANDER_KEEP_TOOLS, keepExtra = [], hideExtra = [], keepPrefixes = [] } = {}) {
  const keepSet = new Set([...keep, ...keepExtra]);
  const prefixes = Array.isArray(keepPrefixes) ? keepPrefixes.filter((prefix) => typeof prefix === 'string' && prefix !== '') : [];
  const hidden = new Set(hideExtra);
  for (const name of Array.isArray(names) ? names : []) {
    if (typeof name !== 'string' || name === '') continue;
    if (keepSet.has(name)) continue;
    if (prefixes.some((prefix) => name.startsWith(prefix))) continue;
    hidden.add(name);
  }
  return [...hidden].sort();
}

/**
 * 计算 `tools.restrict({ deny })` 的清单：阻塞清单 ∪ 注意力精简清单。
 *
 * @param {readonly string[]} names - 该 agent 可见的工具名。
 * @param {object} [options] - 选项。
 * @param {string[]} [options.blockedTools] - `blockedTools`（执行类兜底）。
 * @param {string[]} [options.keepExtra] - 用户追加的保留项。
 * @param {string[]} [options.hideExtra] - 用户强制隐藏项。
 * @returns {string[]} 去重排序后的 deny 清单。
 */
export function computeDenyTools(names, { blockedTools = [], keepExtra = [], hideExtra = [] } = {}) {
  const deny = new Set(Array.isArray(blockedTools) ? blockedTools : []);
  for (const name of computeHiddenTools(names, { keepExtra, hideExtra })) deny.add(name);
  return [...deny].sort();
}

/**
 * 从 `tools.restrict()` 的错误信息里解析「未知工具名」。
 *
 * 运行时原文形如：
 * `tools.restrict() names unknown global tools "plugin_manager", "ssh_exec"; known global tools: …`
 *
 * @param {string} message - 错误信息。
 * @returns {string[]} 未知工具名（解析不到时为空数组）。
 */
export function unknownRestrictionNames(message) {
  if (typeof message !== 'string' || message === '') return [];
  const block = message.match(/names unknown global tools? ((?:"[^"]+"(?:,\s*)?)+)/iu);
  if (block === null) return [];
  return [...block[1].matchAll(/"([^"]+)"/gu)].map((match) => match[1]);
}

/**
 * 应用一次工具表限制，并对「未知工具名」做剔除重试。
 *
 * ## 为什么必须剔除重试（1.93.1）
 *
 * `tools.restrict()` 的校验是**全有或全无**：deny 里只要有一个名字不在本部署的
 * restrictable 集合里，整次调用就抛错——而 `blockedTools` 是跨部署的默认清单
 * （`plugin_manager`、`ssh_*`、`desktop_*`…）。指挥者 preset 不声明 `plugin_manager`，
 * 某个部署也没装 ssh/桌面插件时，旧代码的 1 次尝试 + 1 次同样的回退全部失败，
 * 结果**一个执行类工具都没屏蔽**，工具表继续显示 write/edit/pwsh（真实会话与 E2E 都已证实）。
 *
 * 现在的语义：能命名的全部屏蔽；不能命名的记入 `dropped` 并继续（执行期拒绝仍由
 * `blockedTools` / `tools/pre-execute` 兜底）。
 *
 * @param {object} scopedTools - `agent.ctx.tools`。
 * @param {string[]} deny - 期望屏蔽的工具名。
 * @returns {{ applied: boolean, deny: string[], dropped: string[], error?: string }} 结果。
 */
export function applyToolRestriction(scopedTools, deny) {  let pending = [...new Set(Array.isArray(deny) ? deny : [])]
    .filter((name) => typeof name === 'string' && name !== '')
    .sort();
  const dropped = [];
  if (typeof scopedTools?.restrict !== 'function') {
    return { applied: false, deny: pending, dropped, error: 'agent.ctx.tools.restrict is not available' };
  }
  for (let attempt = 0; attempt < 4 && pending.length > 0; attempt += 1) {
    try {
      scopedTools.restrict({ deny: pending });
      return { applied: true, deny: pending, dropped };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const unknown = unknownRestrictionNames(message).filter((name) => pending.includes(name));
      if (unknown.length === 0) return { applied: false, deny: pending, dropped, error: message };
      const dropSet = new Set(unknown);
      pending = pending.filter((name) => !dropSet.has(name));
      dropped.push(...unknown);
    }
  }
  return { applied: false, deny: pending, dropped, error: 'restrict() did not succeed after dropping unknown names' };
}

/**
 * 给一个 agent 应用注意力工具面（root 或 delegated 两套保留清单）。
 *
 * - **root（指挥官）**：保留清单外的工具全摘，且叠加 `blockedTools`（执行边界）；
 * - **delegated（小组长 / 子智能体）**：按 {@link EXECUTOR_KEEP_TOOLS} + 前缀保留，
 *   **不叠加 blockedTools**（执行者必须能写文件/跑命令）。
 *
 * 调用方负责「每个 agent 只调一次」（WeakSet）。
 *
 * @param {object} agent - Agent。
 * @param {{ options?: object, delegate?: boolean }} [input] - 加载期选项与角色。
 * @returns {{ skipped: boolean, applied: boolean, hidden: number, dropped: number, deny: string[], error?: string }} 结果。
 */
export function applyAttentionRestriction(agent, { options, delegate = false } = {}) {
  const attention = normalizeAttentionOptions(options);
  if (delegate ? attention.leanDelegated === false : attention.leanTools === false) {
    return { skipped: true, applied: false, hidden: 0, dropped: 0, deny: [] };
  }
  const names = visibleToolNames(agent);
  const keep = delegate ? EXECUTOR_KEEP_TOOLS : COMMANDER_KEEP_TOOLS;
  const keepPrefixes = delegate ? EXECUTOR_KEEP_PREFIXES : [];
  // 执行者不叠加 blockedTools：那是「指挥官不许执行」的边界。
  const deny = new Set(delegate ? [] : Array.isArray(options?.blockedTools) ? options.blockedTools : []);
  let hiddenCount = 0;
  if (names.length > 0) {
    for (const name of computeHiddenTools(names, {
      keep,
      keepPrefixes,
      keepExtra: attention.keepTools,
      hideExtra: attention.hideTools,
    })) {
      if (!deny.has(name)) {
        deny.add(name);
        hiddenCount += 1;
      }
    }
  }
  const known = new Set(names);
  const requested = known.size === 0 ? [...deny] : [...deny].filter((name) => known.has(name));
  const outcome = applyToolRestriction(agent?.ctx?.tools, requested);
  return {
    skipped: false,
    applied: outcome.applied,
    hidden: hiddenCount,
    dropped: outcome.dropped.length,
    deny: outcome.deny,
    ...(outcome.error === undefined ? {} : { error: outcome.error }),
  };
}

/**
 * 一个 `tool:<名字>` guidance section 是否对应被隐藏的工具。
 *
 * 工具包注册的 guidance section 名形如 `tool:bash` / `tool:subagent:depth`。
 * 只有与被隐藏工具同名、或以 `工具名:` / `工具名.` 开头时才丢弃。
 *
 * @param {string} sectionName - section 名。
 * @param {ReadonlySet<string>} hidden - 隐藏工具名集合。
 * @returns {boolean} 是否丢弃。
 */
export function shouldDropToolSection(sectionName, hidden) {
  if (typeof sectionName !== 'string' || !sectionName.startsWith('tool:')) return false;
  const rest = sectionName.slice('tool:'.length);
  if (rest === '') return false;
  for (const tool of hidden) {
    if (rest === tool || rest.startsWith(`${tool}:`) || rest.startsWith(`${tool}.`)) return true;
  }
  return false;
}

/**
 * 是否为「派给执行者」的提示词命名空间（指挥者根会话直接丢弃）。
 *
 * @param {string} name - section / context 名。
 * @returns {boolean} 是否丢弃。
 */
export function isDelegatedPromptName(name) {
  if (typeof name !== 'string' || name === '') return false;
  return DELEGATED_PROMPT_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/**
 * 把「指挥者根会话」的 PromptPresentation 收敛成注意力友好版本。
 *
 * - 《工作区约定》section 的正文替换成 {@link COMMANDER_CONVENTIONS_MEMO}（保留其位置）；
 * - 被隐藏工具的 guidance section 直接删掉（避免提示词教模型去用看不见的工具）。
 *
 * 纯函数，便于单测；不修改入参。
 *
 * @param {{ sections?: object[] }} assembly - 已组装的 presentation。
 * @param {object} options - 选项。
 * @param {ReadonlySet<string>} options.hidden - 隐藏工具名集合。
 * @param {string} [options.memo] - 约定精简备忘。
 * @returns {object} 新的 presentation。
 */
export function transformCommanderPresentation(
  assembly,
  { hidden, memo = COMMANDER_CONVENTIONS_MEMO, dropOffice = true } = {},
) {
  const sections = Array.isArray(assembly?.sections) ? assembly.sections : [];
  const hiddenSet = hidden instanceof Set ? hidden : new Set(hidden ?? []);
  const transformed = [];
  for (const section of sections) {
    if (section === null || typeof section !== 'object') continue;
    if (section.name === DEVKIT_SECTION_NAME) {
      transformed.push({ ...section, text: memo });
      continue;
    }
    if (dropOffice && isDelegatedPromptName(section.name)) continue;
    if (shouldDropToolSection(section.name, hiddenSet)) continue;
    transformed.push(section);
  }
  const contexts = Array.isArray(assembly?.contexts) ? assembly.contexts : [];
  const keptContexts = contexts.filter(
    (context) => context !== null && typeof context === 'object' && (!dropOffice || !isDelegatedPromptName(context.name)),
  );
  return { ...assembly, sections: transformed, contexts: keptContexts };
}

/**
 * 安装 prompt 注意力面（指挥者模式下的**所有层**）。
 *
 * 注册在**当前 preset scope** 上：`system-prompt/assemble` 的 scoped 事件会按 scope 链
 * 派发，preset scope 的监听器能收到本 preset 下每个 agent 的 assembly。根会话与
 * delegated（小组长 / 子智能体）都替换 devkit 约定；差别是 delegated **不丢 Office
 * 规范**（执行者要干 Office 活），且用执行者保留清单计算 guidance 段。
 *
 * @param {object} ctx - Cordis 上下文（模式行，preset scope）。
 * @param {object} options - 依赖。
 * @param {() => object} options.readOptions - 读当前加载期选项。
 * @param {{ warn?: Function, debug?: Function }} [options.logger] - 日志。
 * @param {(agent: object) => boolean} options.isDelegatedAgent - 子级判定。
 * @returns {(() => void) | undefined} 退订函数（ctx 不可用时返回 undefined）。
 */
export function installPromptSurface(ctx, { readOptions, logger, isDelegatedAgent } = {}) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.on !== 'function') return undefined;
  if (typeof isDelegatedAgent !== 'function') return undefined;
  try {
    return ctx.on('system-prompt/assemble', async (assembly, context, next) => {
      const result = await next();
      try {
        const attention = normalizeAttentionOptions(typeof readOptions === 'function' ? readOptions() : undefined);
        if (!attention.leanPrompt) return result;
        const agent = context?.agent;
        if (agent === undefined || agent === null) return result;
        const delegate = isDelegatedAgent(agent) === true;
        if (delegate && attention.leanDelegated === false) return result;
        const hidden = new Set(computeHiddenTools(visibleToolNames(agent), {
          keep: delegate ? EXECUTOR_KEEP_TOOLS : COMMANDER_KEEP_TOOLS,
          keepPrefixes: delegate ? EXECUTOR_KEEP_PREFIXES : [],
          keepExtra: attention.keepTools,
          hideExtra: attention.hideTools,
        }));
        // Office 规范只从根会话摘：小组长 / 子智能体要干 Office 活。
        return transformCommanderPresentation(result ?? assembly, { hidden, dropOffice: !delegate });
      } catch (error) {
        // 提示词过滤失败只会多花注意力，绝不能让该会话每一步都失败。
        logger?.warn?.('commander-mode: 过滤指挥者 prompt 注意力面失败（忽略）：%o', error);
        return result;
      }
    });
  } catch (error) {
    logger?.warn?.('commander-mode: 注册 prompt 注意力面监听失败（忽略）：%o', error);
    return undefined;
  }
}
