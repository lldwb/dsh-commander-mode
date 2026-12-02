/**
 * 1.73.0：拦掉指挥者的 `session_resume_subagents`——它与 `team_task_update reassign` 同一个病根：
 * 都要遍历子会话目录 / 观察父会话（`observeSession`），在超大父会话上是**分钟级**。
 *
 * 实测（2026-12-02，两个会话最近 4 小时窗口）：
 *
 * | 会话 | 工具 | p50 | max |
 * |---|---|---|---|
 * | 8ec2b056 | `team_task_update`（reassign） | 408s | 698s |
 * | 6b630cba | `session_resume_subagents` | 530s | **1279s** |
 * | 6b630cba | `list_agents` | 518s | 694s |
 *
 * 这些调用跑的时候，用户的「进度如何？」根本进不来——这就是"还是慢"的来源。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

/** 复刻 agent.js 里那条守卫的判据（同一口径）。 */
function shouldDenyResume(toolName, agent) {
  const delegated = agent?.session?.header?.parentSession !== undefined
    && agent.session.header.parentSession !== null
    && agent.session.header.parentSession !== '';
  return toolName === 'session_resume_subagents' && !delegated;
}

test('1.73.0：指挥者调 session_resume_subagents → 拒绝', () => {
  const commander = { session: { id: 'session-root', header: { cwd: 'E:/x' } } };
  assert.equal(shouldDenyResume('session_resume_subagents', commander), true);
});

test('1.73.0：小组长 / 子智能体调它 → 放行（它们是执行层，可能真需要恢复下级）', () => {
  const lead = { session: { id: 'child-1', header: { parentSession: 'session-root' } } };
  assert.equal(shouldDenyResume('session_resume_subagents', lead), false);
});

test('1.73.0：别的工具不受影响', () => {
  const commander = { session: { id: 'session-root', header: {} } };
  for (const name of ['subagent', 'send_message', 'commander_ticket_update', 'list_agents', 'team_task_update']) {
    assert.equal(shouldDenyResume(name, commander), false, name);
  }
});
