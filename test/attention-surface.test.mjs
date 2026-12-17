/**
 * 指挥者注意力面（1.93.0）的纯函数测试。
 *
 * 钉住四件事：
 * 1. 保留清单覆盖「判断 / 调度 / 只读侦察」，不覆盖执行类工具；
 * 2. `computeHiddenTools` / `computeDenyTools` 的合并语义（保留清单、追加保留、强制隐藏）；
 * 3. `transformCommanderPresentation` 只收敛指挥者根会话：devkit 约定换成备忘、office 命名空间
 *    与 CUA（`computer-use:*`）命名空间、以及「被隐藏工具的 guidance」被丢弃、上下文里的
 *    office / computer-use 提醒也丢弃；
 * 4. `installPromptSurface` 对子级（小组长 / 子智能体）保留 Office 与 CUA 指引 —— 它们的
 *    提示词必须完整；
 * 5. `cua_run_code` / `cua` 只保留给执行者，指挥者仍由 allow-list 拒绝（见 34-v4 与 plugin）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COMMANDER_CONVENTIONS_MEMO,
  COMMANDER_KEEP_TOOLS,
  DELEGATED_PROMPT_PREFIXES,
  DEVKIT_SECTION_NAME,
  EXECUTOR_KEEP_PREFIXES,
  EXECUTOR_KEEP_TOOLS,
  applyToolRestriction,
  computeDenyTools,
  computeHiddenTools,
  installPromptSurface,
  isDelegatedPromptName,
  normalizeAttentionOptions,
  shouldDropToolSection,
  transformCommanderPresentation,
  unknownRestrictionNames,
  visibleToolNames,
} from '../lib/attention-surface.js';
import { hiddenForExecutor } from '../executor.js';

test('1.93.1：未知工具名不再让整次 restrict 失败（剔除后继续，其余照常屏蔽）', () => {
  const calls = [];
  /** 模拟运行时：deny 里含 plugin_manager / ssh_exec 时整体抛 unknown，其余成功。 */
  const scopedTools = {
    restrict(filter) {
      const unknown = filter.deny.filter((name) => name === 'plugin_manager' || name === 'ssh_exec');
      if (unknown.length > 0) {
        throw new Error(
          `tools.restrict() names unknown global tool${unknown.length > 1 ? 's' : ''} ${unknown.map((name) => `"${name}"`).join(', ')}; ` +
            'known global tools: write, edit, pwsh',
        );
      }
      calls.push([...filter.deny]);
    },
  };
  const outcome = applyToolRestriction(scopedTools, ['write', 'plugin_manager', 'ssh_exec', 'devkit_sandbox_run']);
  assert.equal(outcome.applied, true);
  assert.deepEqual(outcome.dropped.sort(), ['plugin_manager', 'ssh_exec']);
  assert.deepEqual(calls[0], ['devkit_sandbox_run', 'write']);
});

test('1.93.1：unknownRestrictionNames 解析单数/复数/无匹配', () => {
  assert.deepEqual(
    unknownRestrictionNames('tools.restrict() names unknown global tools "a", "b"; known global tools: c'),
    ['a', 'b'],
  );
  assert.deepEqual(unknownRestrictionNames('tools.restrict() names unknown global tool "a"; known global tools: b'), ['a']);
  assert.deepEqual(unknownRestrictionNames('something else entirely'), []);
  assert.deepEqual(unknownRestrictionNames(''), []);
});

test('1.93.1：restrict 一直失败时返回 applied:false 且不抛', () => {
  const scopedTools = { restrict() { throw new Error('boom'); } };
  const outcome = applyToolRestriction(scopedTools, ['write']);
  assert.equal(outcome.applied, false);
  assert.equal(outcome.error, 'boom');
  assert.equal(typeof outcome.deny, 'object');
});

test('1.93.1：没有 restrict API 时返回 applied:false（旧运行时降级）', () => {
  const outcome = applyToolRestriction({}, ['write']);
  assert.equal(outcome.applied, false);
  assert.match(outcome.error, /not available/u);
});

test('4.0.0：保留清单 = 指挥官 allow-list（只安排/沟通），不含源码侦察与执行工具', () => {
  const keep = new Set(COMMANDER_KEEP_TOOLS);
  for (const tool of [
    'skill', 'ask_user_question',
    'timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply',
    'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
    'subagent', 'subagent_fork', 'send_message', 'list_agents',
    'interrupt_agent', 'list_subagent_models',
  ]) {
    assert.ok(keep.has(tool), `${tool} 应保留（安排/沟通需要）`);
  }
  for (const tool of [
    'read', 'glob', 'grep', 'read_image', 'web_search', 'web_fetch',
    'write', 'edit', 'apply_patch', 'pwsh', 'bash',
    'document_convert', 'docx_build', 'xlsx_patch', 'pptx_build', 'pdf_render',
    'schedule_create', 'create_goal', 'job_kill', 'workflow', 'present',
    'terminal_open', 'ssh_exec', 'git_commit', 'annex_add',
    // 本机桌面由运行时 cua 提供；`cua_run_code`（以及原始 `cua`）能操作鼠标/键盘，属执行类，
    // 指挥者只调度不亲自操作（root 仍由 pre-execute allow-list 硬拒）。
    'cua_run_code',
    'cua',
    'devkit_sandbox_run', 'devkit_ui_open',
    // 2.1.0：`tool-todo` 已从能力行移除，计划只写时间线——`todo_write` 连注册都没有，
    // 保留清单里也不该再出现它（出现 = 有人以为它还在）。
    'todo_write',
    // 3.0.0：自建工单/窄回报通道已删除（协作走官方团队任务板）。
    'commander_ticket_report', 'commander_ticket_update',
    'commander_workflow',
  ]) {
    assert.ok(!keep.has(tool), `${tool} 不应保留（执行/源码侦察/与安排无关）`);
  }
  assert.equal(new Set(COMMANDER_KEEP_TOOLS).size, COMMANDER_KEEP_TOOLS.length, '保留清单不得重复');
  // 3.2.0：会话恢复工具被 `tools/pre-execute` 硬拒绝，留在工具表里只会让模型多吃一次拒绝。
  assert.ok(!keep.has('session_resume_subagents'), '被禁用的恢复工具不应留在指挥者工具表');
});

test('1.93.0：computeHiddenTools 的合并语义（基础保留 + 追加保留 + 强制隐藏）', () => {
  const names = ['subagent', 'bash', 'write', 'document_convert', 'present', 'skill'];
  assert.deepEqual(computeHiddenTools(names), ['bash', 'document_convert', 'present', 'write']);
  assert.deepEqual(
    computeHiddenTools(names, { keepExtra: ['present'] }),
    ['bash', 'document_convert', 'write'],
    'keepExtra 可追加保留',
  );
  assert.deepEqual(
    computeHiddenTools(names, { hideExtra: ['subagent'] }),
    ['bash', 'document_convert', 'present', 'subagent', 'write'],
    'hideExtra 优先级高于保留清单',
  );
});

test('1.93.0：computeDenyTools = blockedTools ∪ 注意力精简清单', () => {
  const deny = computeDenyTools(['skill', 'bash', 'ssh_exec'], { blockedTools: ['write'] });
  assert.deepEqual(deny, ['bash', 'ssh_exec', 'write']);
  // blockedTools 为空时也仍然做注意力精简。
  assert.deepEqual(computeDenyTools(['skill', 'bash'], { blockedTools: [] }), ['bash']);
});

test('1.93.0：shouldDropToolSection 只丢「被隐藏工具」的 guidance 段落', () => {
  const hidden = new Set(['bash', 'document_convert']);
  assert.equal(shouldDropToolSection('tool:bash', hidden), true);
  assert.equal(shouldDropToolSection('tool:bash:note', hidden), true);
  assert.equal(shouldDropToolSection('tool:document_convert', hidden), true);
  assert.equal(shouldDropToolSection('tool:read', hidden), false, '保留工具的 guidance 要留着');
  assert.equal(shouldDropToolSection('tool:subagent:depth', new Set(['bash'])), false, '子串不能误伤');
  assert.equal(shouldDropToolSection('commander:mode', hidden), false, '非 tool: 前缀不处理');
});

test('1.93.0：isDelegatedPromptName 只认 office 命名空间', () => {
  assert.deepEqual([...DELEGATED_PROMPT_PREFIXES], ['office:']);
  assert.equal(isDelegatedPromptName('office:core'), true);
  assert.equal(isDelegatedPromptName('office:reminder'), true);
  assert.equal(isDelegatedPromptName('devkit:workspace-conventions'), false);
  assert.equal(isDelegatedPromptName('commander:mode'), false);
  assert.equal(isDelegatedPromptName(''), false);
});

test('1.93.0：transformCommanderPresentation 收敛 section 与 context，且不改入参', () => {
  const assembly = {
    sections: [
      { name: DEVKIT_SECTION_NAME, text: '完整约定（约 9.5 万字符）' },
      { name: 'office:docx', text: 'Office 规范' },
      { name: 'tool:write', text: '写文件指引' },
      { name: 'tool:read', text: '读文件指引' },
      { name: 'commander:mode', text: '指挥者协议' },
      { name: 'computer-use:dsh-cua', text: 'CUA 操作指引' },
    ],
    contexts: [
      { name: 'office:reminder', text: 'Office 提醒' },
      { name: 'commander:tasks', text: '任务登记册' },
      { name: 'computer-use:reminder', text: 'CUA 提醒' },
    ],
    variables: {},
  };
  const before = JSON.stringify(assembly);
  const out = transformCommanderPresentation(assembly, { hidden: new Set(['write', 'docx_build']) });
  assert.equal(JSON.stringify(assembly), before, '不得修改入参');
  assert.deepEqual(out.sections.map((section) => section.name), [DEVKIT_SECTION_NAME, 'tool:read', 'commander:mode']);
  assert.equal(out.sections[0].text, COMMANDER_CONVENTIONS_MEMO, '约定应换成精简备忘');
  assert.deepEqual(out.contexts.map((context) => context.name), ['commander:tasks']);
  assert.ok(!COMMANDER_CONVENTIONS_MEMO.includes('{{'), '备忘里不能出现 prompt 变量语法');
  assert.equal(out.variables, assembly.variables);
  assert.ok(!out.sections.some((section) => section.name.startsWith('computer-use:')), 'root 默认丢弃 CUA 指引');
  const delegated = transformCommanderPresentation(assembly, {
    hidden: new Set(['write', 'docx_build']),
    dropOffice: false,
    dropCua: false,
  });
  assert.ok(delegated.sections.some((section) => section.name === 'computer-use:dsh-cua'), 'delegated 保留 CUA 指引');
  assert.ok(delegated.contexts.some((context) => context.name === 'computer-use:reminder'), 'delegated 保留 CUA context');
});

test('1.93.0 / 1.94.0：normalizeAttentionOptions 默认开、可关、数组只收非空字符串', () => {
  assert.deepEqual(normalizeAttentionOptions(undefined), {
    leanTools: true, leanPrompt: true, leanDelegated: true, keepTools: [], hideTools: [],
  });
  assert.deepEqual(normalizeAttentionOptions({ attention: { leanTools: false, leanPrompt: false, leanDelegated: false } }), {
    leanTools: false, leanPrompt: false, leanDelegated: false, keepTools: [], hideTools: [],
  });
  assert.deepEqual(
    normalizeAttentionOptions({ attention: { keepTools: [' a ', '', 3, 'b'], hideTools: ['c'] } }),
    { leanTools: true, leanPrompt: true, leanDelegated: true, keepTools: ['a', 'b'], hideTools: ['c'] },
  );
});

test('1.93.0/0.3.0：visibleToolNames 读 agent scope 的工具名（`getAll(agent)`），读不到返回空数组', () => {
  // 0.3.0：`tools.definitions()` 已移除，可见集用 `tools.getAll(agent)` 读（见模块注释）。
  const agent = {
    ctx: { tools: { getAll: (scope) => (scope === agent ? [{ name: 'read' }, { name: 'write' }, { name: '' }] : []) } },
  };
  assert.deepEqual(visibleToolNames(agent), ['read', 'write']);
  assert.deepEqual(visibleToolNames({}), []);
  assert.deepEqual(visibleToolNames({ ctx: { tools: { getAll() { throw new Error('gone'); } } } }), []);
});

test('1.93.0：installPromptSurface 只过滤指挥者根会话，子级原样放行', async () => {
  let listener;
  const ctx = { on: (event, fn) => { assert.equal(event, 'system-prompt/assemble'); listener = fn; return () => {}; } };
  const warnings = [];
  const installed = installPromptSurface(ctx, {
    readOptions: () => ({ attention: { leanTools: true, leanPrompt: true } }),
    logger: { warn: (...args) => warnings.push(args) },
    isDelegatedAgent: (agent) => agent?.delegated === true,
  });
  assert.equal(typeof installed, 'function');

  const root = { delegated: false, ctx: { tools: { getAll: () => [{ name: 'read' }, { name: 'bash' }, { name: 'session_lookup' }] } } };
  const lead = { delegated: true, ctx: { tools: { getAll: () => [{ name: 'read' }, { name: 'bash' }, { name: 'write' }, { name: 'document_convert' }, { name: 'session_lookup' }] } } };
  const assembly = {
    sections: [
      { name: DEVKIT_SECTION_NAME, text: '完整约定' },
      { name: 'office:docx', text: 'Office 规范' },
      { name: 'tool:bash', text: '跑命令指引' },
      { name: 'tool:read', text: '读文件指引' },
      { name: 'tool:session_lookup', text: '会话查询指引' },
      { name: 'computer-use:dsh-cua', text: 'CUA 操作指引' },
    ],
    contexts: [
      { name: 'office:reminder', text: 'Office 提醒' },
      { name: 'computer-use:reminder', text: 'CUA 提醒' },
    ],
    variables: {},
  };
  const next = async () => assembly;

  const rootOut = await listener(assembly, { agent: root }, next);
  assert.deepEqual(rootOut.sections.map((section) => section.name), [DEVKIT_SECTION_NAME]);
  assert.equal(rootOut.sections[0].text, COMMANDER_CONVENTIONS_MEMO);
  assert.deepEqual(rootOut.contexts, [], '根会话丢弃 office 与 CUA context');

  const leadOut = await listener(assembly, { agent: lead }, next);
  assert.deepEqual(
    leadOut.sections.map((section) => section.name),
    [DEVKIT_SECTION_NAME, 'office:docx', 'tool:bash', 'tool:read', 'computer-use:dsh-cua'],
    '执行者：约定换备忘、Office 规范与 CUA 指引保留、执行工具 guidance 保留、被隐藏的 session guidance 丢弃',
  );
  assert.equal(leadOut.sections[0].text, COMMANDER_CONVENTIONS_MEMO);
  assert.deepEqual(leadOut.contexts.map((context) => context.name), ['office:reminder', 'computer-use:reminder']);

  const noAgent = await listener(assembly, {}, next);
  assert.equal(noAgent, assembly);
  assert.equal(warnings.length, 0);
});

test('1.94.0：执行者保留清单覆盖执行工具，摘掉纯指挥向工具（前缀保留动态名）', () => {
  const keep = new Set(EXECUTOR_KEEP_TOOLS);
  for (const tool of [
    'read', 'write', 'edit', 'pwsh', 'bash', 'cua_run_code', 'cua', 'document_convert', 'team_task_create', 'subagent', 'present',
    // 3.0.0：执行者用官方团队任务板写进度（claim/complete 归它）。
    'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
  ]) {
    assert.ok(keep.has(tool), `${tool} 应保留给执行者`);
  }
  for (const tool of ['session_lookup', 'schedule_create', 'create_goal', 'commander_tickets', 'wait_agent', 'ralph', 'preset_audit', 'ask_user_question']) {
    assert.ok(!keep.has(tool), `${tool} 不应保留给执行者`);
  }
  // 指挥者专属的工单工具（建单 / 结算 / 查册）不留给执行者；窄回报工具单列。
  for (const tool of ['commander_ticket_create', 'commander_ticket_update', 'commander_tickets', 'commander_ticket_report']) {
    assert.ok(!keep.has(tool), `${tool} 是指挥者专属，不应保留给执行者`);
  }
  const names = ['read', 'write', 'cua_run_code', 'cua', 'subagent_architect', 'ssh_exec', 'docx_build', 'session_lookup', 'schedule_create', 'create_goal', 'team_task_update', 'commander_ticket_update'];
  const hidden = computeHiddenTools(names, { keep: EXECUTOR_KEEP_TOOLS, keepPrefixes: EXECUTOR_KEEP_PREFIXES });
  assert.deepEqual(hidden, ['commander_ticket_update', 'create_goal', 'schedule_create', 'session_lookup']);
});

test('rc.3：hiddenForExecutor 按执行者保留清单计算（含 cua_run_code / cua）', () => {
  const names = ['read', 'write', 'edit', 'pwsh', 'bash', 'cua_run_code', 'cua', 'subagent_architect', 'ssh_exec', 'docx_build', 'team_task_update'];
  assert.deepEqual(hiddenForExecutor(names), [], '执行者常用工具与 CUA 不得被 hiddenForExecutor 当成隐藏工具');
  const mixed = [...names, 'session_lookup', 'schedule_create', 'ask_user_question', 'wait_agent'];
  assert.deepEqual(hiddenForExecutor(mixed), ['ask_user_question', 'schedule_create', 'session_lookup', 'wait_agent']);
});
