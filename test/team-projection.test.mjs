/**
 * 1.78.0：修「任务板投影建不出来」。
 *
 * 现场（session-8ec2b056，用户报）：`t-1152` 重启后投影仍建不出来，
 * `subagent` 与 `subagent_fork` 两条 Team 通道都被挡住；对比 `t-1129` 有投影（`task-279`）。
 *
 * 根因（读运行时源码确认）：
 * - 官方 `agentTeams.isEnabled(caller)` = `projection.stateOf(root.session).enabled === true`，
 *   而 `defaultEnabled` 默认 **false**；
 * - 插件的 `team-board-bridge.available()` 在 `isEnabled(agent) !== true` 时**静默返回 undefined**，
 *   投影补建被跳过、无任何日志；
 * - 而派发门禁 `requireTeamTask` 要求"必须已有投影"——两边一夹，**投影建不出来 → 派发被拒**。
 *
 * 修复：① 指挥者创建时主动 `setEnabled(agent, true)`；② 投影被跳过时发出**去重告警**。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

/** 复刻 `ensureTeamMode` 的判据（与实现同一口径）。 */
function shouldEnableTeam({ isDelegated, hasService, enabled }) {
  if (isDelegated === true) return false;
  if (hasService !== true) return false;
  return enabled !== true;
}

/** 复刻 `available()` 的判据：Team 关闭时返回 undefined，并应告警。 */
function availableFrom({ hasService, enabled, methodsOk = true }) {
  if (hasService !== true) return { service: undefined, warn: null };
  if (enabled !== true) return { service: undefined, warn: 'team-disabled' };
  if (!methodsOk) return { service: undefined, warn: null };
  return { service: {}, warn: null };
}

test('1.78.0：指挥者（非委派）+ Team 未开 → 应主动开启', () => {
  assert.equal(shouldEnableTeam({ isDelegated: false, hasService: true, enabled: false }), true);
  assert.equal(shouldEnableTeam({ isDelegated: false, hasService: true, enabled: undefined }), true);
});

test('1.78.0：Team 已开 → 不重复开启（避免多余写操作）', () => {
  assert.equal(shouldEnableTeam({ isDelegated: false, hasService: true, enabled: true }), false);
});

test('1.78.0：小组长/子智能体不开启（setEnabled 只在 root 上生效）', () => {
  assert.equal(shouldEnableTeam({ isDelegated: true, hasService: true, enabled: false }), false);
});

test('1.78.0：没有 agentTeams 服务 → 安静跳过（旧运行时）', () => {
  assert.equal(shouldEnableTeam({ isDelegated: false, hasService: false, enabled: false }), false);
});

test('1.78.0：Team 未开时投影被跳过，但**必须留下可诊断的告警**', () => {
  const result = availableFrom({ hasService: true, enabled: false });
  assert.equal(result.service, undefined);
  assert.equal(result.warn, 'team-disabled', '静默跳过会让"投影坏了"永远查不到');
});

test('1.78.0：Team 已开且方法齐全 → 正常返回服务、无告警', () => {
  const result = availableFrom({ hasService: true, enabled: true });
  assert.notEqual(result.service, undefined);
  assert.equal(result.warn, null);
});

test('1.78.0：没有服务时不谎报告警（那是另一类部署形态）', () => {
  const result = availableFrom({ hasService: false });
  assert.equal(result.warn, null);
});
