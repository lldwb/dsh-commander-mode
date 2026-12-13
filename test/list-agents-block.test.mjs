/**
 * 1.80.0：**禁止指挥者用 `list_agents`**（与 1.72.0 的 `reassign`、1.73.0 的
 * `session_resume_subagents` 同一个病根：遍历子会话/子代理树）。
 *
 * 现场（2026-12-03 13:56:57，session-6b630cba）：`list_agents` 发出后 **4 分钟仍未返回**，
 * 整个回合（turn 672 step 9）卡在那里，用户消息进不来。该会话累计调过 **325 次 `subagent`**，
 * 子代理树规模巨大——而 `list_agents` 要遍历整棵树，代价随规模线性上升。
 *
 * 1.73.0 的注释里其实已经量到 `list_agents` p50 **518 秒**，但当时只拦了
 * `session_resume_subagents`，把它漏了。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { STATE_POLL_TOOLS } from '../lib/guard.js';


// 3.0.0：查状态只剩官方团队任务板两件套（登记册已删除），且替代出口必须真的存在。
test('3.0.0：STATE_POLL_TOOLS 只剩官方团队任务板两项', async () => {
  const { STATE_POLL_TOOLS } = await import('../lib/guard.js');
  assert.deepEqual([...STATE_POLL_TOOLS].sort(), ['team_task_get', 'team_task_list']);
  assert.equal(STATE_POLL_TOOLS.includes('commander_tickets'), false);
});
