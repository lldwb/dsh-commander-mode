/**
 * 1.68.1：工具表屏蔽只作用于**指挥者本人**，小组长与子智能体必须保留执行工具。
 *
 * 为什么这条必须钉住：
 *
 * - 现场（会话 8ec2b056）指挥者抱怨「我有 ssh_* 但不能自己执行，必须派给小组长」——
 *   这是`blockedTools` 只在执行期拒绝、工具仍出现在工具表里造成的。
 * - 但正确的修法**不是**把执行工具从整个模式里摘掉：小组长与子智能体走同一个 preset scope
 *   （`composeFrom`），它们**必须**能执行（会话 8aa0c69b 里多个 subagent 会话就在调 `ssh_exec`）。
 * - 运行时的 `tools.restrict()` 报错文案也写明要在 `agent.ctx` 上调用：
 *   「requires a scoped context (agent.ctx): a context-global restriction would mask every agent」。
 *
 * 所以判据是：**非委派 agent（指挥者）→ 屏蔽；被委派 agent（小组长/子智能体）→ 放行**。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_BLOCKED_TOOLS } from '../lib/guard.js';

/** 复刻 agent.js `restrictExecutorToolsFor` 的判据（保持同一口径）。 */
function shouldRestrict(agent) {
  const delegated = agent?.session?.header?.parentSession !== undefined
    && agent.session.header.parentSession !== null
    && agent.session.header.parentSession !== '';
  return !delegated;
}

test('1.68.1：指挥者（根会话）→ 需要屏蔽执行工具', () => {
  const commander = { session: { id: 's-root', header: { cwd: 'E:/x' } } };
  assert.equal(shouldRestrict(commander), true);
});

test('1.68.1：小组长 / 子智能体（有 parentSession）→ 不屏蔽，必须保留执行工具', () => {
  const lead = { session: { id: 's-lead', header: { parentSession: 's-root' } } };
  const child = { session: { id: 's-child', header: { parentSession: 's-lead' } } };
  assert.equal(shouldRestrict(lead), false, '小组长要跑 ssh_exec/上传下载');
  assert.equal(shouldRestrict(child), false, '子智能体同样要能执行');
});

test('1.68.1：屏蔽清单覆盖 SSH 执行类工具（含 ssh_deps），但放行 ssh_host', () => {
  const blocked = new Set(DEFAULT_BLOCKED_TOOLS);
  for (const tool of ['ssh_exec', 'ssh_job', 'ssh_upload', 'ssh_download', 'ssh_fetch', 'ssh_deps']) {
    assert.ok(blocked.has(tool), `${tool} 必须被指挥者屏蔽`);
  }
  assert.ok(!blocked.has('ssh_host'), 'ssh_host 是只读侦察，指挥官留着（判断派给谁）');
});

test('1.68.1：屏蔽清单非空（空清单会让 restrict 变成 no-op，静默失去约束）', () => {
  assert.ok(Array.isArray(DEFAULT_BLOCKED_TOOLS));
  assert.ok(DEFAULT_BLOCKED_TOOLS.length > 10, String(DEFAULT_BLOCKED_TOOLS.length));
});
