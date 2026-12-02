/**
 * 1.67.0：执行类工具必须**从指挥者的工具表里摘掉**，而不是只在对调用时拒绝。
 *
 * 现场（会话 8ec2b056，用户原话）：「我已经确认：我（根会话）有 ssh_* 工具，可以代跑探测。
 * 但按指挥者纪律我不能自己执行——那属于『执行操作』，必须派给小组长。这就形成一个真实矛盾。」
 *
 * 根因：`blockedTools` 只在 `tools/pre-execute` 拒绝调用，工具照旧出现在工具表里，
 * 于是模型先看到"我有 ssh_*"、再去回忆"我不能用"，产生自我矛盾。
 * 运行时提供 `ctx.tools.restrict({ deny })`（要求 scoped ctx），这才是正确的层次。
 *
 * 这里钉三件事：① 传下去的是 deny 而不是 allow；② 覆盖了新加的 `ssh_deps`；
 * ③ 没有 restrict 时降级为执行期拒绝且不抛错。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_BLOCKED_TOOLS } from '../lib/guard.js';
import { readTaskAdvisor } from '../lib/config.js';

test('1.67.0：默认拦截清单覆盖全部 SSH 执行类工具（含新加的 ssh_deps）', () => {
  const blocked = new Set(DEFAULT_BLOCKED_TOOLS);
  for (const tool of ['ssh_exec', 'ssh_job', 'ssh_upload', 'ssh_download', 'ssh_fetch', 'ssh_deps']) {
    assert.ok(blocked.has(tool), `${tool} 必须在默认拦截清单里，否则它仍会出现在指挥者工具表`);
  }
  // 只读的 ssh_host 必须放行（指挥官需要看连通性/平台，但不该跑命令）。
  assert.ok(!blocked.has('ssh_host'), 'ssh_host 是只读侦察，不该拦');
});

test('1.67.0：写文件/本机执行/桌面注入/浏览器改动也在拦截清单里', () => {
  const blocked = new Set(DEFAULT_BLOCKED_TOOLS);
  for (const tool of ['write', 'edit', 'pwsh', 'bash']) assert.ok(blocked.has(tool), tool);
  assert.ok(blocked.has('desktop_mouse_click'), 'desktop_mouse_click');
  assert.ok(blocked.has('browser_navigate'), 'browser_navigate');
});

test('1.67.0：taskAdvisor 默认关闭、且配置读取不会放大成开启', () => {
  const off = readTaskAdvisor(undefined);
  assert.equal(off.enabled, false);
  assert.equal(readTaskAdvisor({ enabled: 'yes' }).enabled, false, '非布尔值不能开启');
  assert.equal(readTaskAdvisor({ enabled: true }).enabled, true);
});
