/**
 * **工具可见性门禁**：注册了 ≠ agent 看得见。
 *
 * ## 为什么需要它（1.98.0 现场，本仓库最贵的一次返工）
 *
 * `commander_workflow` 在真机上始终不出现，而所有"正常"信号都是绿的：`tools.register`
 * 没抛错、`fiberState=ACTIVE`、自证诊断 `registered:true`、服务端无报错。根因有四层，
 * 最后一层是**本仓库自己的注意力面白名单**：
 *
 * > `lib/attention-surface.js` 的 `COMMANDER_KEEP_TOOLS` 会把不在清单里的工具**静默隐藏**。
 *
 * 也就是说：这个插件既**注册**工具，又**过滤**工具。两处清单不同步时，没有任何报错，
 * 只有用户会发现"工具怎么没有"。所以必须有一条门禁把两者钉在一起。
 *
 * ## 两个方向都查
 *
 * 1. **注册了但不在清单里** → 工具会被静默隐藏（本次事故方向）；
 * 2. **清单里有但没注册** → 清单腐烂（改名/删除后留下死条目），会让人误以为能力还在。
 *
 * 这个文件不启动宿主、不需要 Delegate：工具定义是纯对象，注意力面清单是常量数组。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { COMMANDER_KEEP_TOOLS, EXECUTOR_KEEP_TOOLS } from '../lib/attention-surface.js';
import { buildTicketTools, ticketReportTool } from '../lib/ticket-tools.js';
import { createWorkflowTool } from '../lib/workflow-tool.js';
import { REPORT_TOOL_NAME } from '../workflow-host.js';

/**
 * 本插件实际注册的全部工具名（按角色分组）。
 *
 * ⚠️ 新增工具时**必须同步这里**：这份清单就是"本插件对外暴露了什么"的唯一答案，
 * 下面的双向断言靠它比对注意力面白名单。
 *
 * @returns {{commander: string[], delegated: string[], node: string[]}} 分组后的工具名。
 */
function registeredToolNames() {
  // 工单工具：指挥者可见（create/update/tickets）。
  const ticketTools = buildTicketTools({
    getLedger: () => undefined,
    getOptions: () => ({}),
    getTeamBridge: () => undefined,
  }).map((definition) => definition.name);

  // 执行者窄回报：只对 delegated 可见。
  const reportTool = ticketReportTool({
    getLedger: () => undefined,
    getOptions: () => ({}),
    getTeamBridge: () => undefined,
    getRootSessionId: () => 'session-root',
  }).name;

  // 工作流编排：指挥者本人可见（agent.js 注册，带 when 排除 delegated）。
  const workflowTool = createWorkflowTool({ getEngine: () => undefined }).name;

  return {
    commander: [...ticketTools, workflowTool],
    delegated: [reportTool],
    node: [REPORT_TOOL_NAME],
  };
}

test('指挥者可见的工具必须全部在 COMMANDER_KEEP_TOOLS 里（否则被注意力面静默隐藏）', () => {
  const { commander } = registeredToolNames();
  const missing = commander.filter((name) => !COMMANDER_KEEP_TOOLS.includes(name));
  assert.deepEqual(
    missing,
    [],
    `这些工具注册了但不在 COMMANDER_KEEP_TOOLS 里，指挥者将永远看不到：${missing.join(', ')}`,
  );
});

test('执行者（delegated）可见的工具必须在 EXECUTOR_KEEP_TOOLS 里', () => {
  const { delegated } = registeredToolNames();
  const missing = delegated.filter((name) => !EXECUTOR_KEEP_TOOLS.includes(name));
  assert.deepEqual(
    missing,
    [],
    `这些执行者工具不在 EXECUTOR_KEEP_TOOLS 里，小组长将看不到：${missing.join(', ')}`,
  );
});

test('注意力面清单不许有"本插件没注册"的死条目（清单腐烂会让能力看起来还在）', () => {
  const { commander, delegated, node } = registeredToolNames();
  const all = new Set([...commander, ...delegated, ...node]);
  // 只看本插件自己的命名空间：官方工具不归我们管。
  const staleCommander = COMMANDER_KEEP_TOOLS.filter((name) => name.startsWith('commander_') && !all.has(name));
  const staleExecutor = EXECUTOR_KEEP_TOOLS.filter((name) => name.startsWith('commander_') && !all.has(name));
  assert.deepEqual(staleCommander, [], `COMMANDER_KEEP_TOOLS 里有死条目：${staleCommander.join(', ')}`);
  assert.deepEqual(staleExecutor, [], `EXECUTOR_KEEP_TOOLS 里有死条目：${staleExecutor.join(', ')}`);
});

test('节点交票工具不该进指挥者清单（它是执行侧能力，混进去等于给指挥者一个写票的口子）', () => {
  const { node } = registeredToolNames();
  for (const name of node) {
    assert.equal(COMMANDER_KEEP_TOOLS.includes(name), false, `${name} 不应出现在 COMMANDER_KEEP_TOOLS`);
  }
});

test('工具名的命名空间约束：本插件工具一律 commander_ 前缀（便于门禁与撞名排查）', () => {
  const { commander, delegated, node } = registeredToolNames();
  for (const name of [...commander, ...delegated, ...node]) {
    assert.match(name, /^commander_/u, `${name} 必须以 commander_ 开头（工作区约定 §6 的命名口径）`);
  }
});
