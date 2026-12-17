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

import { COMMANDER_ALLOWED_TOOLS } from './commander-allowlist.js';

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
const LEGACY_COMMANDER_KEEP_TOOLS = Object.freeze([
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
  // 注意：**不含 `todo_write`**。2.1.0 起 `tool-todo` 已从 preset 能力行移除，
  // 计划与进度只写时间线（`timeline_*`，见下一组）。白名单里留着它只会让"清单外的工具
  // 被隐藏"这条判据看起来还有一条隐藏项，实际什么也没隐藏。
  // 共享任务板（base 自带）
  'team_task_create',
  'team_task_get',
  'team_task_list',
  'team_task_update',
  // 运行时 API 只读勘察（写任务书时核对服务/方法/事件签名用；不改变任何状态）
  'cordis_inspect',
  // 时间线（`@deepseek-ai/dsh-timeline`，本模式的**硬依赖**）：指挥官的计划与进度主账本。
  // 必须在这里——不在清单里的工具会被 computeHiddenTools 静默隐藏（§15.4 的可见性门禁）。
  'timeline_tree',
  'timeline_tasks',
  'timeline_pull',
  'timeline_read',
  'timeline_reply',
  // 派发与续做
  'subagent',
  'subagent_fork',
  'send_message',
  'list_agents',
  'interrupt_agent',
  'list_subagent_models',
  // 注意：**不含 `session_resume_subagents`**。它在 `tools/pre-execute` 被硬拒绝
  // （遍历整棵子树，大会话 p50 530 秒），留在工具表里只会让模型多试一次、吃一次拒绝。
  // 重启恢复改走 `send_message` 冷恢复 + 首回合自动唤醒（`lib/restart-recovery.js`）。
  // 工作流编排（1.98.0）：指挥者的核心能力。**必须在这里**——本文件的白名单是
  // 「工具表里留下什么」的判据，不在清单里的工具会被 computeHiddenTools 静默隐藏
  // （2026-12-10 E2E：工具注册成功、诊断 registered:true，但 agent 工具表里始终没有，
  // 最后定位到这里）。
  // 注意：时间线的五个工具（timeline_*）由官方 dsh-timeline 行注册，不归本插件管；
  // 本清单只决定"留在指挥者工具表里的是什么"，不注册任何工具。
  // 只读侦察：情境型工具的「只读半边」（skill 加载后才出现）
  'ssh_host',
  'terminal_read',
  'terminal_list',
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

/** 4.0.0：指挥者工具面只保留 allow-list 里的安排/沟通类工具。 */
export const COMMANDER_KEEP_TOOLS = COMMANDER_ALLOWED_TOOLS;

/**
 * 小组长 / 子智能体（delegated）**保留**的工具名。
 *
 * 执行者要干活：读写文件、跑命令、Office、git/annex、情境工具包（ssh/浏览器/桌面/
 * 安卓/视频，均 skill 门控）与 devkit 全套都要留。只摘掉「纯指挥向」的工具——
 * `session_*`、`schedule_*`、goal、ralph、`preset_audit`、`orphan_recovery_*`、
 * `wait_agent`、`ask_user_question`（歧义只报给指挥官），以及**官方团队任务板**的四个工具
 * （`team_task_*`）。3.0.0 起自建工单/登记册已删除，协作与派活只走官方团队任务板；
 * 进度动作（claim / release / complete / reopen / set_dependencies）由 `tools/pre-execute`
 * 的 `evaluateBoardWrite` 对指挥官拒绝——清单里保留它们是为了让"谁能做什么"在表里可见。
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
  // 本机桌面（运行时 cua）：DSH 0.3.0-rc.3 默认启用 ui-cua 后，运行时为每个非 ptc
  // 预设的 Agent 直接注册 `cua_run_code`（若提供方配置 agentPreset 改指向本预设或
  // false，则是原始 `cua`）。执行者保留这两项；指挥者根会话仍由 commander-allowlist
  // 硬拒（不在 COMMANDER_ALLOWED_TOOLS / COMMANDER_KEEP_TOOLS 中）。
  'cua_run_code',
  'cua',
  'job_output',
  'job_list',
  'job_kill',
  // 只读 web
  'web_search',
  'web_fetch',
  // skill（工作流 / 插件开发按需加载）
  'skill',
  // 注意：**不含 `todo_write`**（2.1.0：`tool-todo` 已从能力行移除，计划只写时间线）。
  // 任务板与团队
  'team_task_create',
  'team_task_get',
  'team_task_list',
  'team_task_update',
  'commander_task_report',
  'subagent',
  'subagent_fork',
  'send_message',
  'list_agents',
  'interrupt_agent',
  'list_subagent_models',
  // 交付 / 工作区
  'present',
  // 0.3.0-rc.1 起官方 worktree 工具（forge bundle）是 enter/exit；旧的 create_worktree 已不存在。
  'enter_worktree',
  'exit_worktree',
  'working_directory',
  // 运行时 API 只读勘察（开发类任务核对服务/方法/事件签名用）
  'cordis_inspect',
  // 时间线：执行者也要能更新自己那部分进度（时间线是全局能力，不是指挥者专属）。
  'timeline_tree',
  'timeline_tasks',
  'timeline_pull',
  'timeline_read',
  'timeline_reply',
  // 官方文档工具（0.3.0 起 `tool-office` → `tool-document`，工具名 `document_*`）
  'document_convert',
  'document_render',
  'document_recalculate',
]);

/** delegated 保留前缀：动态 `subagent_<id>`、情境工具包、文档格式、git/annex、devkit。 */
export const EXECUTOR_KEEP_PREFIXES = Object.freeze([
  'subagent_',
  'ssh_',
  // 注意：没有 `desktop_` —— dsh-desktop-control 0.8.0 起不再注册本地桌面工具
  // （本机桌面由运行时 cua 提供）；远程 Windows 桌面是 `ssh_desktop_*`，走 `ssh_` 前缀。
  'browser_',
  'android_',
  'video_',
  // 第三方 office 插件（docx/xlsx/pptx/pdf）与官方文档工具（document_*）
  'docx_',
  'xlsx_',
  'pptx_',
  'pdf_',
  'document_',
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
 * 指挥者根会话额外丢弃的 CUA 提示词命名空间。
 *
 * DSH 0.3.0-rc.3 起原生电脑操作提供方会为每个非 ptc 预设的 Agent 注册
 * `computer-use:dsh-cua` systemPrompt section（工具 `cua_run_code`）。指挥者被
 * allow-list 硬拒 CUA，但该 section 名不带 `tool:` 前缀，`shouldDropToolSection` 认不出；
 * 而 `tools.restrict({ deny })` 又管不到运行时直接注册在 Agent 自身层的工具，所以必须在
 * prompt 层按前缀把这段指引从指挥者根会话摘掉；delegated（小组长 / 子智能体）保留。
 *
 * @type {readonly string[]}
 */
export const COMMANDER_DENIED_PROMPT_PREFIXES = Object.freeze(['computer-use:']);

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
 * ## 0.3.0：`definitions()` 没了，改用 `getAll(agent)`
 *
 * `tool-registry-roots` 指南移除了 `tools.definitions()` / `schemas()` / `resolve()`，
 * 且明确「`schemas()` 与 `definitions()` 没有替代方法：`ctx.tools.getAll()` 列出的是根注册表的
 * 条目，因此请保留你自己注册的定义」。这里要读的**不是**自己注册的定义，而是「这个 agent
 * 现在能看到什么」，所以正确的替代是 `ctx.tools.getAll(agent)`：
 *
 * - 它走 `selectRoot(agent)`，返回**该 agent 的根注册表**在它作用域里解析出的条目
 *   （预设层 + 全局层 + `include()` 进来的层），与旧 `definitions(agent)` 同一口径；
 * - 显式传 `agent` 这一条仍然必须保留：不传时读的是**无作用域视图**，web-app 式部署里
 *   全局层是空的（见 `lib/guard.js` 的 `agentToolNames()` 注释）。
 *
 * 读不到时返回空数组（调用方按「不裁剪」处理，fail-open）。
 *
 * @param {object} agent - Agent。
 * @returns {string[]} 工具名。
 */
export function visibleToolNames(agent) {
  try {
    const tools = agent?.ctx?.tools;
    if (tools === null || typeof tools !== 'object' || typeof tools.getAll !== 'function') return [];
    const definitions = tools.getAll(agent);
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
 * DSH 0.3.0 起的原文（只有 `allow` 会被校验）：
 * `tools.restrict() names unknown inherited tool "ssh_exec"; known inherited tools: …`
 *
 * 0.2.x 的原文（`allow` / `deny` 都校验，`deny` 里出现本部署没有的名字即整体失败）：
 * `tools.restrict() names unknown global tools "plugin_manager", "ssh_exec"; known global tools: …`
 *
 * 两种形态都认：`deny` 在 0.3.0 里不再校验，所以正常路径根本不会抛；这里保留解析是为了
 * 未来若改用 `allow`（或运行时再收紧校验）时，剔除重试仍然有效。
 *
 * @param {string} message - 错误信息。
 * @returns {string[]} 未知工具名（解析不到时为空数组）。
 */
export function unknownRestrictionNames(message) {
  if (typeof message !== 'string' || message === '') return [];
  const block = message.match(/names unknown (?:(?:inherited|global) )?tools? ((?:"[^"]+"(?:,\s*)?)+)/iu);
  if (block === null) return [];
  return [...block[1].matchAll(/"([^"]+)"/gu)].map((match) => match[1]);
}

/**
 * 应用一次工具表限制，并对「未知工具名」做剔除重试。
 *
 * ## 0.3.0 的语义（先读运行时再改）
 *
 * `tools.restrict({ deny })` 仍然存在，但校验口径变了：**只有 `allow` 会被校验**，
 * `deny` 接受任何名字（`ToolsService.restrict()`：「`deny` accepts any name, so a scope can
 * deny a tool before anything offers it」）。所以本插件传 `deny` 时正常路径一次就成功，
 * 剔除重试只是防御性保留（改走 `allow` 或运行时再收紧时才用得上）。
 *
 * 0.2.x 则相反：`deny` 里只要有一个名字不在本部署的 restrictable 集合里，整次调用抛错——
 * 而 `blockedTools` 是跨部署的默认清单，于是「一个执行类工具都没屏蔽」。那段历史仍值得
 * 记住：**限制类调用的失败必须能被识别并降级**，不能静默整条丢掉。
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
 * 是否为指挥者根会话要丢弃的 CUA 提示词（`computer-use:*`）。
 *
 * @param {string} name - section / context 名。
 * @returns {boolean} 是否丢弃。
 */
export function isCommanderDeniedPromptName(name) {
  if (typeof name !== 'string' || name === '') return false;
  return COMMANDER_DENIED_PROMPT_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/**
 * 把「指挥者根会话」的 PromptPresentation 收敛成注意力友好版本。
 *
 * - 《工作区约定》section 的正文替换成 {@link COMMANDER_CONVENTIONS_MEMO}（保留其位置）；
 * - 被隐藏工具的 guidance section 直接删掉（避免提示词教模型去用看不见的工具）。
 * - root 额外删掉 `office:*`（可关）与 `computer-use:*`（CUA 指引，`dropCua`）命名空间；
 *   delegated 通过 `dropOffice: false` / `dropCua: false` 保留。
 *
 * 纯函数，便于单测；不修改入参。
 *
 * @param {{ sections?: object[] }} assembly - 已组装的 presentation。
 * @param {object} options - 选项。
 * @param {ReadonlySet<string>} options.hidden - 隐藏工具名集合。
 * @param {string} [options.memo] - 约定精简备忘。
 * @param {boolean} [options.dropOffice] - 是否丢弃 `office:*` 命名空间（默认 true）。
 * @param {boolean} [options.dropCua] - 是否丢弃 `computer-use:*` 命名空间（默认 true）。
 * @returns {object} 新的 presentation。
 */
export function transformCommanderPresentation(
  assembly,
  { hidden, memo = COMMANDER_CONVENTIONS_MEMO, dropOffice = true, dropCua = true } = {},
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
    if (dropCua && isCommanderDeniedPromptName(section.name)) continue;
    if (shouldDropToolSection(section.name, hiddenSet)) continue;
    transformed.push(section);
  }
  const contexts = Array.isArray(assembly?.contexts) ? assembly.contexts : [];
  const keptContexts = contexts.filter(
    (context) => context !== null && typeof context === 'object'
      && (!dropOffice || !isDelegatedPromptName(context.name))
      && (!dropCua || !isCommanderDeniedPromptName(context.name)),
  );
  return { ...assembly, sections: transformed, contexts: keptContexts };
}

/**
 * 安装 prompt 注意力面（指挥者模式下的**所有层**）。
 *
 * 注册在**当前 preset scope** 上：`system-prompt/assemble` 的 scoped 事件会按 scope 链
 * 派发，preset scope 的监听器能收到本 preset 下每个 agent 的 assembly。根会话与
 * delegated（小组长 / 子智能体）都替换 devkit 约定；差别是 delegated **不丢 Office
 * 规范与 CUA 指引**（执行者要干这些活），且用执行者保留清单计算 guidance 段。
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
        // Office 规范与 CUA 指引只从根会话摘：小组长 / 子智能体要干这些活。
        return transformCommanderPresentation(result ?? assembly, {
          hidden,
          dropOffice: !delegate,
          dropCua: !delegate,
        });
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
