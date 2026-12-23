/**
 * 4.0.0 新核心模块测试：allow-list、自动清理/归档/自动删树、结构化报告与
 * 独立 verifier 完成门禁、活跃任务预算、精简协议与 schema 契约。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  COMMANDER_ALLOWED_TOOLS,
  commanderAllowDenial,
  isCommanderToolAllowed,
} from '../lib/commander-allowlist.js';
import {
  buildTreeWithRetired,
  createHygieneController,
  isTreeClosed,
  normalizeHygieneConfig,
  renderHygieneSummary,
  selectExpiredTimelineTasks,
  selectRemovableClosedTrees,
} from '../lib/hygiene.js';
import { LEAD_ROLE_TEXT } from '../lib/lead-role.js';
import { createGateState } from '../lib/gate-state.js';
import { COMMANDER_PROTOCOL, renderCommanderSection } from '../lib/protocol.js';
import {
  buildActiveLeadBudgetDenial,
  buildOpenTaskBudgetDenial,
  collectActiveLeadIds,
  countOpenBoardTasks,
  countOpenTimelineLeaves,
  timelineArgsAddOpenLeaf,
} from '../lib/session-budget.js';
import {
  createTaskReportRegistry,
  createTaskReportTool,
  TASK_REPORT_TOOL_NAME,
  timelineTaskIdsFromDescription,
} from '../lib/task-report.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'commander-v4-'));
}

function task(overrides = {}) {
  return {
    id: 't-1',
    parent: null,
    title: '任务',
    description: '范围',
    status: 'pending',
    done: [0, 1],
    timeShare: 1,
    remaining: null,
    mode: 'serial',
    note: '',
    details: '',
    priority: null,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

function treeOf(id, tasks, extra = {}) {
  return {
    id,
    title: `树 ${id}`,
    description: '',
    createdAt: 1_000,
    lastTaskUpdate: Math.max(...tasks.map((item) => item.updatedAt ?? 0), 1_000),
    tasks,
    ...extra,
  };
}

test('4.0.0 allow-list：只保留安排/沟通类工具，执行与源码侦察全部拒绝', () => {
  for (const tool of COMMANDER_ALLOWED_TOOLS) assert.equal(isCommanderToolAllowed(tool), true);
  for (const tool of ['read', 'grep', 'glob', 'read_image', 'write', 'edit', 'pwsh', 'bash', 'cua_run_code', 'cua', 'commander_workflow', 'workflow', 'document_convert', 'git_commit', 'commander_task_report', 'todo_write']) {
    assert.equal(isCommanderToolAllowed(tool), false, `${tool} 不应在指挥官 allow-list 中`);
    assert.equal(commanderAllowDenial(tool).kind, 'deny');
    assert.ok(commanderAllowDenial(tool).reason.includes(tool));
  }
  assert.equal(isCommanderToolAllowed(''), false);
  assert.equal(isCommanderToolAllowed(undefined), false);
});

test('4.0.0 hygiene 纯函数：只退休超期叶子；paused/done/retired 与分组不动', () => {
  const config = normalizeHygieneConfig({
    stalePendingMs: 1_000,
    staleActiveMs: 2_000,
    staleBlockedMs: 3_000,
    closedTreeRetentionMs: 1_000,
  });
  const tree = treeOf('tree-1', [
    task({ id: 'group', status: 'active', updatedAt: 1_000 }),
    task({ id: 'a', parent: 'group', status: 'pending', updatedAt: 1_000 }),
    task({ id: 'b', parent: 'group', status: 'active', updatedAt: 1_000 }),
    task({ id: 'c', parent: 'group', status: 'paused', updatedAt: 1_000 }),
    task({ id: 'd', parent: 'group', status: 'done', updatedAt: 1_000 }),
  ]);
  const now = 11_000;
  const expired = selectExpiredTimelineTasks(tree, { now, config });
  assert.deepEqual(expired.sort(), ['a', 'b']);
  const next = buildTreeWithRetired(tree, expired, now);
  assert.equal(tree.tasks.find((item) => item.id === 'a').status, 'pending', '不原地修改');
  assert.equal(next.tasks.find((item) => item.id === 'a').status, 'retired');
  assert.equal(next.tasks.find((item) => item.id === 'b').status, 'retired');
  assert.equal(next.tasks.find((item) => item.id === 'c').status, 'paused');
  assert.equal(next.tasks.find((item) => item.id === 'd').status, 'done');
  assert.ok(next.tasks.find((item) => item.id === 'a').note.includes('自动清理'));
  assert.equal(isTreeClosed(next), false);
  const closed = buildTreeWithRetired(next, ['c'], now);
  assert.equal(isTreeClosed(closed), true);
  assert.deepEqual(selectRemovableClosedTrees({ view: { trees: [closed] } }, { now: now + 1_001, config }), ['tree-1']);
  assert.deepEqual(selectRemovableClosedTrees({ view: { trees: [closed] } }, { now: now + 5, config }), []);
});

test('4.0.0 hygiene：已关闭树全自动归档并经官方 append(remove) 删除（不走 edit(remove)）', async () => {
  const root = tempDir();
  const archiveDir = path.join(root, 'archive');
  const stateDir = path.join(root, 'state');
  const closed = treeOf('tree-old', [task({ id: 't-done', status: 'done', updatedAt: 1_000 })]);
  const open = treeOf('tree-open', [task({ id: 't-open', status: 'active', updatedAt: 1_000 })]);
  let state = {
    view: {
      trees: [closed, open],
      activeTreeId: 'tree-open',
      annotations: [
        { id: 'note-1', target: { kind: 'tree', tree: 'tree-old' }, text: '旧树讨论', createdAt: 1, reply: null },
        { id: 'note-2', target: { kind: 'tree', tree: 'tree-open' }, text: '活动树讨论', createdAt: 1, reply: null },
      ],
    },
  };
  const calls = [];
  const timeline = {
    available: () => true,
    stateOf: () => state,
    append: async (_session, type, record) => {
      calls.push({ type, record });
      if (type === 'plugin:timeline/remove') {
        const trees = state.view.trees.filter((item) => item.id !== record.treeId);
        state = {
          ...state,
          view: {
            ...state.view,
            trees,
            activeTreeId: state.view.activeTreeId === record.treeId ? (trees[0]?.id ?? null) : state.view.activeTreeId,
            annotations: state.view.annotations.filter((note) => note.target.kind === 'report' || note.target.tree !== record.treeId),
          },
        };
      }
    },
    edit: () => { throw new Error('不得调用 edit(remove)'); },
  };
  const controller = createHygieneController({
    ctx: { logger: { info: () => {}, warn: () => {}, debug: () => {} } },
    getOptions: () => ({ hygiene: { closedTreeRetentionMs: 0, stalePendingMs: 100_000, staleActiveMs: 100_000, staleBlockedMs: 100_000, completedRetentionMs: 100_000, ownerReclaimMs: 100_000 } }),
    getService: (name) => (name === 'timeline' ? timeline : undefined),
    stateDir,
    archiveDir,
    now: () => 10_000,
  });
  const summary = await controller.sweep({ id: 'session-root', session: { id: 'session-root' } });
  assert.equal(summary.removedTrees, 1);
  assert.equal(summary.archivedTrees, 1);
  assert.ok(calls.some((call) => call.type === 'plugin:timeline/remove' && call.record.treeId === 'tree-old'));
  assert.deepEqual(state.view.trees.map((item) => item.id), ['tree-open']);
  assert.ok(state.view.annotations.some((note) => note.id === 'note-2'));
  assert.ok(!state.view.annotations.some((note) => note.id === 'note-1'));
  const archived = fs.readFileSync(path.join(archiveDir, 'session-root.jsonl'), 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
  const record = archived.find((item) => item.kind === 'timeline-tree');
  assert.ok(record);
  assert.equal(record.tree.id, 'tree-old');
  assert.ok(record.annotations.some((note) => note.id === 'note-1'));
  assert.ok(renderHygieneSummary(summary).includes('自动移除 1 棵已关闭树'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('4.0.0 hygiene：归档写失败时禁止删除树（fail-closed）', async () => {
  const root = tempDir();
  const blocker = path.join(root, 'archive-blocker');
  fs.writeFileSync(blocker, 'not a directory', 'utf8');
  const closed = treeOf('tree-old', [task({ id: 't-done', status: 'done', updatedAt: 1_000 })]);
  const state = { view: { trees: [closed], activeTreeId: 'tree-old', annotations: [] } };
  const calls = [];
  const timeline = {
    available: () => true,
    stateOf: () => state,
    append: async (_session, type) => { calls.push(type); },
  };
  const controller = createHygieneController({
    ctx: { logger: { info: () => {}, warn: () => {}, debug: () => {} } },
    getOptions: () => ({ hygiene: { closedTreeRetentionMs: 0, stalePendingMs: 100_000, staleActiveMs: 100_000, staleBlockedMs: 100_000, completedRetentionMs: 100_000, ownerReclaimMs: 100_000 } }),
    getService: (name) => (name === 'timeline' ? timeline : undefined),
    stateDir: path.join(root, 'state'),
    archiveDir: path.join(blocker, 'archive'),
    now: () => 10_000,
  });
  const summary = await controller.sweep({ id: 'session-root', session: { id: 'session-root' } });
  assert.equal(summary.removedTrees, 0);
  assert.ok(!calls.includes('plugin:timeline/remove'));
  assert.equal(state.view.trees.length, 1);
  fs.rmSync(root, { recursive: true, force: true });
});

test('4.0.0 hygiene：任务板过期/完成清理 + 失联 owner 回收', async () => {
  const root = tempDir();
  let now = 1_000;
  const tasks = [
    { id: 'task-1', revision: 1, subject: '完成', description: '', status: 'completed', blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] },
    { id: 'task-2', revision: 1, subject: '无主', description: '', status: 'pending', blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] },
    { id: 'task-3', revision: 1, subject: '失联', description: '', status: 'in_progress', ownerId: 'session-dead', blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] },
  ];
  const updates = [];
  const agentTeams = {
    listTasks: () => tasks,
    updateTask: async (_agent, request) => {
      updates.push(request);
      const target = tasks.find((item) => item.id === request.taskId);
      if (target !== undefined) {
        if (request.action === 'delete') target.status = 'deleted';
        if (request.action === 'release') { target.status = 'pending'; delete target.ownerId; }
        target.revision += 1;
      }
      return target;
    },
  };
  const controller = createHygieneController({
    ctx: { logger: { info: () => {}, warn: () => {}, debug: () => {} } },
    getOptions: () => ({ hygiene: { completedRetentionMs: 1_000, stalePendingMs: 1_000, ownerReclaimMs: 1_000 } }),
    getService: (name) => (name === 'agentTeams' ? agentTeams : undefined),
    isOwnerLive: () => false,
    stateDir: path.join(root, 'state'),
    archiveDir: path.join(root, 'archive'),
    now: () => now,
  });
  const agent = { id: 'session-root', session: { id: 'session-root' } };
  await controller.sweep(agent);
  now = 6_000;
  const summary = await controller.sweep(agent);
  assert.equal(summary.releasedOwners, 1);
  assert.equal(summary.deletedBoardTasks, 2);
  assert.ok(updates.some((item) => item.taskId === 'task-1' && item.action === 'delete'));
  assert.ok(updates.some((item) => item.taskId === 'task-2' && item.action === 'delete'));
  assert.ok(updates.some((item) => item.taskId === 'task-3' && item.action === 'release'));
  assert.equal(tasks.find((item) => item.id === 'task-3').status, 'pending');
  fs.rmSync(root, { recursive: true, force: true });
});

test('4.0.0 task-report：ready + 独立 verifier verdict=pass 才允许完成', async () => {
  const registry = createTaskReportRegistry();
  const tool = createTaskReportTool({ registry, getRootId: () => 'root-1', getSessionId: (agent) => agent?.session?.id });
  const lead = { session: { id: 'session-lead' } };
  const verifier = { session: { id: 'session-verifier' } };
  assert.equal(TASK_REPORT_TOOL_NAME, 'commander_task_report');
  assert.equal((await tool.execute({ task_id: 't-1', kind: 'ready', summary: 'done', evidence: ['pytest: 13 passed'] }, { agent: lead })).ok, true);
  assert.equal(registry.evaluateCompletion({ rootId: 'root-1', taskId: 't-1', actorSessionId: 'session-lead' }).ok, false);
  await tool.execute({ task_id: 't-1', kind: 'verdict', verdict: 'pass', summary: '自查', evidence: ['我核过'] }, { agent: lead });
  assert.equal(registry.evaluateCompletion({ rootId: 'root-1', taskId: 't-1', actorSessionId: 'session-lead' }).ok, false, '同一执行者不能当独立验收');
  await tool.execute({ task_id: 't-1', kind: 'verdict', verdict: 'pass', summary: '独立验收通过', evidence: ['verifier 运行同一测试 13 passed'] }, { agent: verifier });
  assert.equal(registry.evaluateCompletion({ rootId: 'root-1', taskId: 't-1', actorSessionId: 'session-lead' }).ok, true);
  await assert.rejects(() => tool.execute({ task_id: 't-2', kind: 'ready', summary: '无证据', evidence: [] }, { agent: lead }), /evidence/u);
  await assert.rejects(() => tool.execute({ task_id: 't-2', kind: 'verdict', verdict: 'pass', summary: '无证据', evidence: [] }, { agent: verifier }), /evidence/u);
  assert.equal(tool.output.render({}, { ok: true, task_id: 't-1', recorded: 'ready' })[0].type, 'text');
});

test('5.7.0 gate-state：独立验收报告跨实例持久化（计划确认已取消，旧 planApproval 字段被忽略）', () => {
  const dir = tempDir();
  const first = createGateState({ stateDir: dir, now: () => 111 });
  first.record({ rootId: 'root-1', taskId: 't-1', kind: 'ready', summary: '实现完成', evidence: ['pytest: 13 passed'], reporterSessionId: 'lead-1' });
  first.record({ rootId: 'root-1', taskId: 't-1', kind: 'verdict', verdict: 'pass', summary: '独立核对通过', evidence: ['独立运行同一测试 13 passed'], reporterSessionId: 'verifier-1' });
  assert.equal(first.evaluateCompletion({ rootId: 'root-1', taskId: 't-1', actorSessionId: 'lead-1' }).ok, true);

  const second = createGateState({ stateDir: dir });
  assert.equal('getPlanApproval' in second, false, '计划确认门禁已取消，不再暴露确认签名接口');
  assert.equal(second.evaluateCompletion({ rootId: 'root-1', taskId: 't-1', actorSessionId: 'lead-1' }).ok, true);
  assert.equal(second.evaluateCompletion({ rootId: 'root-1', taskId: 't-1', actorSessionId: 'verifier-1' }).ok, false, 'verifier 不能给自己放行');
  const file = path.join(dir, 'gate-state', 'root-1.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal('planApproval' in saved, false);
  assert.equal(saved.taskReports['t-1'].ready.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('4.0.2 gate-state：团队任务 id 与时间线 id 互为别名，合并 ready/verdict 判定', () => {
  const dir = tempDir();
  const gate = createGateState({ stateDir: dir });
  // 真实任务书：团队任务 task-1 覆盖时间线叶子 recon,annex-design。
  assert.deepEqual(
    timelineTaskIdsFromDescription('目标…… Timeline: tree-49aad6d4545cdef4; tasks=recon,annex-design。回传给指挥者：≤1500 字符'),
    ['recon', 'annex-design'],
  );
  assert.deepEqual(timelineTaskIdsFromDescription('Timeline: tree=tree-1; tasks=recon'), ['recon']);
  assert.deepEqual(timelineTaskIdsFromDescription('没有映射的描述'), []);

  gate.record({ rootId: 'root-1', taskId: 'task-1', kind: 'ready', summary: 'recon 完成', evidence: ['recon_survey.md'], reporterSessionId: 'migration-lead' });
  gate.record({ rootId: 'root-1', taskId: 'recon', kind: 'verdict', verdict: 'pass', summary: '独立核对通过', evidence: ['独立复跑通过'], reporterSessionId: 'verifier-1' });
  // 时间线 done 按 recon 查，但 ready 存在 task-1 下；团队任务 complete 按 task-1 查，但 verdict 存在 recon 下。
  assert.equal(gate.evaluateCompletion({ rootId: 'root-1', taskId: 'recon', taskIds: ['task-1'], actorSessionId: 'migration-lead' }).ok, true);
  assert.equal(gate.evaluateCompletion({ rootId: 'root-1', taskId: 'task-1', taskIds: ['recon'], actorSessionId: 'migration-lead' }).ok, true);
  assert.equal(gate.evaluateCompletion({ rootId: 'root-1', taskId: 'recon', taskIds: ['task-1'], actorSessionId: 'verifier-1' }).ok, false, 'verifier 不能给自己放行');
  // 新实例（Host 重启）同样按别名读取。
  const reopened = createGateState({ stateDir: dir });
  assert.equal(reopened.evaluateCompletion({ rootId: 'root-1', taskId: 'recon', taskIds: ['task-1'], actorSessionId: 'migration-lead' }).ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('5.0.2 task-report：ready 与 verdict 必须来自不同报告者（同一 verifier 自查不算独立验收）', () => {
  const dir = tempDir();
  const gate = createGateState({ stateDir: dir });
  // 复现 3d5d5fac：独立验收任务 task-4 映射到 execute/accept；若 verifier 自己连交
  // ready+verdict，旧门禁只比对 actor（root）就会误放行汇总叶子。
  gate.record({ rootId: 'root-1', taskId: 'task-4', kind: 'ready', summary: '验收完成', evidence: ['verification.log'], reporterSessionId: 'verifier-1' });
  gate.record({ rootId: 'root-1', taskId: 'task-4', kind: 'verdict', verdict: 'pass', summary: '验收通过', evidence: ['rerun passed'], reporterSessionId: 'verifier-1' });
  assert.equal(
    gate.evaluateCompletion({ rootId: 'root-1', taskId: 'execute', taskIds: ['task-4'], actorSessionId: 'root' }).ok,
    false,
    '同一报告者连交 ready+verdict 不能放行被错误映射的总括叶子',
  );
  assert.equal(
    gate.evaluateCompletion({ rootId: 'root-1', taskId: 'task-4', actorSessionId: 'lead-1' }).ok,
    false,
    'verdict 报告者与 ready 报告者相同仍不能放行',
  );
  // 执行者另交 ready 后，verifier 的 verdict 才构成独立验收。
  gate.record({ rootId: 'root-1', taskId: 'task-3', kind: 'ready', summary: '执行完成', evidence: ['impl.diff'], reporterSessionId: 'lead-1' });
  assert.equal(
    gate.evaluateCompletion({ rootId: 'root-1', taskId: 'execute', taskIds: ['task-3', 'task-4'], actorSessionId: 'lead-1' }).ok,
    true,
    '执行者 ready + 不同报告者 verdict 应放行',
  );
  // 没有报告者 id 的旧 ready 记录不算有效执行证据（fail-closed）；verdict 报告者缺失同理。
  gate.record({ rootId: 'root-1', taskId: 'task-5', kind: 'ready', summary: '无报告者', evidence: ['x'], reporterSessionId: '' });
  gate.record({ rootId: 'root-1', taskId: 'task-5', kind: 'verdict', verdict: 'pass', summary: '通过', evidence: ['y'], reporterSessionId: 'verifier-1' });
  assert.equal(
    gate.evaluateCompletion({ rootId: 'root-1', taskId: 'leaf-x', taskIds: ['task-5'], actorSessionId: 'root' }).ok,
    false,
    'ready 缺少报告者 id 不应通过独立验收',
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('4.0.0 活跃任务/团队预算纯函数与拒绝文案', () => {
  const state = {
    view: {
      trees: [treeOf('tree-1', [
        task({ id: 'g', status: 'active' }),
        task({ id: 'leaf-a', parent: 'g', status: 'pending' }),
        task({ id: 'leaf-b', parent: 'g', status: 'active' }),
        task({ id: 'leaf-c', parent: 'g', status: 'done' }),
        task({ id: 'leaf-d', parent: 'g', status: 'retired' }),
      ])],
    },
  };
  assert.equal(countOpenTimelineLeaves(state), 2);
  assert.equal(timelineArgsAddOpenLeaf(state, { tasks: [{ id: 'leaf-e', title: '新任务' }] }), true);
  assert.equal(timelineArgsAddOpenLeaf(state, { tasks: [{ id: 'leaf-a', status: 'done' }] }), false);
  assert.equal(timelineArgsAddOpenLeaf(state, { tasks: [{ id: 'leaf-d', status: 'pending' }] }), true);
  assert.equal(countOpenBoardTasks([{ status: 'pending' }, { status: 'in_progress' }, { status: 'completed' }, { status: 'deleted' }]), 2);
  const active = collectActiveLeadIds({
    parentSessionId: 'root',
    agents: [
      { id: 'lead-1', status: 'running', session: { header: { parentSession: 'root' } } },
      { id: 'lead-2', status: 'running', session: { header: { parentSession: 'other' } } },
      { id: 'lead-idle', status: 'idle', session: { header: { parentSession: 'root' } } },
      { id: 'lead-3', status: 'running', session: { header: { parentSession: 'root' } } },
    ],
  });
  assert.deepEqual([...active].sort(), ['lead-1', 'lead-3']);
  assert.ok(buildOpenTaskBudgetDenial({ limit: 30, current: 30, tool: 'timeline_tasks' }).reason.includes('上限 30'));
  assert.ok(buildActiveLeadBudgetDenial({ limit: 4, current: 4, activeIds: ['lead-1'], tool: 'subagent' }).reason.includes('lead-1'));
});

test('4.0.0 精简协议：常驻 ≤6000 字符，无旧协议残留；字段与工具契约一致', () => {
  const section = renderCommanderSection({});
  assert.ok(section.length <= 6_000, `section ${section.length} 字符超预算`);
  const all = `${section}\n${COMMANDER_PROTOCOL}\n${LEAD_ROLE_TEXT}`;
  for (const gone of ['commander_workflow', 'evaluateTicketSettle', 'todo_write', '七态', 'Resume Brief', 'reassign', 'acceptance/scope', 'title/acceptance']) {
    assert.equal(all.includes(gone), false, `4.0 模型文本仍残留旧口径：${gone}`);
  }
  assert.ok(section.includes('Timeline: tree='));
  assert.ok(COMMANDER_PROTOCOL.includes('project-dev-workflow'));
  for (const name of ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply', 'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update', 'subagent', 'subagent_fork', 'send_message']) {
    assert.ok(all.includes(name), `模型文本缺少工具名 ${name}`);
  }
  assert.ok(section.includes('commander_task_report'));
  assert.equal(COMMANDER_ALLOWED_TOOLS.includes('commander_task_report'), false, 'verifier 报告工具不对指挥官开放');
  for (const tool of ['read', 'grep', 'glob', 'cua_run_code', 'cua']) assert.equal(COMMANDER_ALLOWED_TOOLS.includes(tool), false);
  const fields = section.match(/官方字段（([^）]+)）/u);
  assert.ok(fields);
  assert.deepEqual(fields[1].split('/'), ['subject', 'description', 'blocked_by', 'write_scopes']);
  assert.ok(LEAD_ROLE_TEXT.includes('L1 小组长'));
  assert.ok(LEAD_ROLE_TEXT.includes('不要加载 `commander-mode` 技能'));
});

test('5.7.0 协议：侦察后主动并行拆线、一次建齐直接派发（不请用户确认）、不让忙线遮住空闲线', () => {
  const section = renderCommanderSection({});
  const handbook = COMMANDER_PROTOCOL;
  assert.ok(section.includes('**并行拆线**'));
  assert.ok(section.includes('不同问题/交付物、不共享前置、写作用域不重叠'));
  assert.ok(section.includes('每条线单独建任务并派一位小组长并行推进'));
  assert.ok(section.includes('不要把多条独立线塞进一个笼统的 `execute` 总任务'));
  assert.ok(section.includes('不要等用户提醒“可以并发”才拆'));
  assert.ok(section.includes('只要有 ≥2 条就立刻'));
  assert.ok(section.includes('**直接派发（不要请用户确认计划）**'));
  assert.ok(section.includes('本回合把本批任务建齐后**直接**用 `subagent` / `send_message` 派发'));
  assert.ok(section.includes('不要用 `ask_user_question` 请求确认计划'));
  assert.ok(section.includes('只有真正的需求歧义、方案取舍、高风险授权或 BLOCKER 才问用户'));
  assert.ok(section.includes('计划确认不再作为门禁'));
  assert.equal(section.includes('**一次确认**'), false, '旧的「一次确认」口径应已删除');
  assert.equal(handbook.includes('一次确认'), false, '手册也应删除一次确认口径');
  assert.ok(handbook.includes('## 并行拆分与立即派发'));
  assert.ok(handbook.includes('不要等用户说“可以并发”'));
  assert.ok(handbook.includes('多开小组长'));
  assert.ok(handbook.includes('一次建齐、立即派发'));
  assert.ok(handbook.includes('不要用 `ask_user_question` 请用户确认计划'));
  assert.ok(handbook.includes('计划确认不再是派发门禁'));
  assert.ok(handbook.includes('不让忙线遮住空闲线'));
  assert.ok(handbook.includes('不要把全部等待工作排在同一个小组长后面'));
  assert.ok(handbook.includes('提前启动'));
  assert.ok(handbook.includes('同一交付物的阶段/切片不是独立工作流'));
  // 时间线不可用时仍然保留并行规则，但不得点名 timeline_* 工具。
  const fallback = renderCommanderSection({ timelineAvailable: false });
  assert.ok(fallback.includes('**并行拆线**'));
  assert.ok(fallback.includes('**直接派发（不要请用户确认计划）**'));
  for (const name of ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply']) {
    assert.equal(fallback.includes(name), false);
  }
  assert.ok(section.length <= 6_000);
});

test('5.0.2 协议：字段长度预算、任务书精确映射、ready/verdict 不同报告者写入协议', () => {
  const section = renderCommanderSection({});
  const handbook = COMMANDER_PROTOCOL;
  assert.ok(section.includes('`description` ≤320 字符、`note` ≤400 字符'));
  assert.ok(section.includes('验收任务只映射被验收的那个叶子'));
  assert.ok(section.includes('不要把 `accept` 或无关叶子写进映射'));
  assert.ok(section.includes('新增时间线叶子时同步建对应团队任务'));
  assert.ok(section.includes('ready 与 verdict 必须来自**不同会话**'));
  assert.ok(handbook.includes('字段长度预算'));
  assert.ok(handbook.includes('`description` ≤320 字符、`note` ≤400 字符'));
  assert.ok(handbook.includes('任务书映射必须精确'));
  assert.ok(handbook.includes('不要把整段验收报告复制进 note/description'));
  assert.ok(handbook.includes('ready 与 verdict 必须来自不同会话'));
  assert.ok(handbook.includes('同一报告者连交 ready+verdict 只是自查'));
  const fallback = renderCommanderSection({ timelineAvailable: false });
  assert.ok(fallback.includes('ready 与 verdict 必须来自**不同会话**'));
  for (const name of ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply']) {
    assert.equal(fallback.includes(name), false);
  }
  assert.ok(section.length <= 6_000);
});
