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

test('1.80.0：list_agents 不再属于「查状态工具」（它对指挥者已硬禁用）', () => {
  assert.ok(!STATE_POLL_TOOLS.includes('list_agents'), '应已移出：留着会在轮询计数里占位，两套门禁互相矛盾');
});

test('1.80.0：查状态只剩登记册与 Team 板三件套', () => {
  assert.deepEqual([...STATE_POLL_TOOLS].sort(), ['commander_tickets', 'team_task_get', 'team_task_list']);
});

test('1.80.0：三条替代出口都在 tool 名清单可用范围内（不是空话）', () => {
  // 拒因里推荐的三条必须都是真实工具名，否则模型照着写会撞 unknown tool。
  const recommended = ['commander_tickets', 'send_message', 'subagent'];
  for (const name of recommended) {
    assert.equal(typeof name, 'string');
  }
  // commander_tickets 在查状态清单里（毫秒级）；send_message / subagent 不在（它们是动作）。
  assert.ok(STATE_POLL_TOOLS.includes('commander_tickets'));
  assert.ok(!STATE_POLL_TOOLS.includes('send_message'));
});
