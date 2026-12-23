/**
 * `lib/config.js` 的契约（3.0.0 版）。
 *
 * 2.x 这里还有一大票「账本 / 监督器 / 计划授权 / 每单工单」的断言；那些键随自建任务跟进
 * 系统一起删除了，所以本文件只覆盖**现在仍然成立**的契约：
 *
 * 1. schema 的键 == `KNOWN_CONFIG_KEYS`（少一个就会让旧 patch 报未知键，多一个就是幽灵键）；
 * 2. `resolveConfig().options` 是**显式白名单**：schema 声明了但这里没读的键，调用方拿到的
 *    永远是 `undefined`，开关也就永远不生效（历史事故：`degenerationGuard`、`countQuotaOnAllow`）；
 * 3. 未知键只告警、绝不抛错（不然一个旧 patch 就能让插件整行不激活）；
 * 4. `stateDir` 去空白、`blockedTools` 有默认值。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_BLOCKED_TOOLS } from '../lib/guard.js';
import { Config, KNOWN_CONFIG_KEYS, resolveConfig } from '../lib/config.js';

/** schema 的顶层键（zod object 的 shape）。 */
function schemaKeys() {
  const shape = Config.dict ?? Config.shape ?? {};
  return Object.keys(shape).sort();
}

test('schema 的键与 KNOWN_CONFIG_KEYS 完全一致（含废弃保留的 Worker 键）', () => {
  assert.deepEqual(schemaKeys(), [...KNOWN_CONFIG_KEYS].sort());
});

test('3.0.0：自建任务跟进系统的配置键已从 schema 删除', () => {
  for (const gone of [
    'ledger', 'autoMigrate', 'maxTasks', 'maxActiveTasks', 'sameAreaParallel',
    'requireMandate', 'requireTicket', 'teamTaskProjection', 'requireTeamTask',
    'requireTeamTaskMarker', 'supervisor', 'taskAdvisor',
  ]) {
    assert.equal(schemaKeys().includes(gone), false, `${gone} 应已删除`);
  }
});

test('resolveConfig 的 options 覆盖除 volatile 之外的每个 schema 键（白名单不许漏）', () => {
  const options = resolveConfig(undefined).options;
  // 只声明、不读取的键（设置页/Worker 兼容用）——必须在 KNOWN 里、且确实是"不读"。
  const declaredOnly = new Set([
    'taskPresets', // 由 settings 服务实时读，不在加载期 options 里拍快照
    'workerSessions', 'workRoot', 'maxWorkers', 'prepareCommand', 'workerPermission', // 7.0.1 已删实现
  ]);
  const missing = schemaKeys().filter((key) => !declaredOnly.has(key) && !(key in options));
  assert.deepEqual(missing, [], `这些键声明了但 resolveConfig 没读：${missing.join(', ')}`);
});

test('默认值：退化看门狗 / 分支额度 / 上下文预算（5.7.0 口径；confirmPlan 已废弃）', () => {
  const { options, warnings } = resolveConfig(undefined);
  assert.deepEqual(warnings, []);
  assert.equal('confirmPlan' in options, false, 'confirmPlan 已废弃，不再进入运行时 options');
  assert.equal(options.degenerationGuard, true);
  assert.equal(options.delegationHierarchy, true);
  // 3.1.0：8 → 16 / 4 → 6（用户 2026-12-13 选 A）。
  assert.equal(options.maxTeammates, 16);
  assert.equal(options.maxFanoutPerLead, 6);
  // 3.1.0：上下文预算默认 1500（0 = 不限）；子代理输出硬闸默认 0（不设）。
  assert.equal(options.runtimeContextBudget, 1500);
  assert.equal(options.delegateMaxOutputTokens, 0);
  assert.equal(options.oneQuestionAtATime, true);
  assert.equal(options.eventInbox, true);
  assert.equal(options.maxActiveLeads, 6);
  assert.equal(options.maxOpenTasks, 30);
  assert.equal(options.maxOpenBoardTasks, 30);
});

test('5.7.0：旧 profile 的 confirmPlan 只产生废弃告警、不阻塞配置（计划确认不再是门禁）', () => {
  for (const value of [true, false]) {
    const { options, warnings } = resolveConfig({ confirmPlan: value });
    assert.equal('confirmPlan' in options, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /confirmPlan 已废弃并被忽略/u);
    assert.match(warnings[0], /计划确认不再是派发门禁/u);
  }
  assert.equal(schemaKeys().includes('confirmPlan'), false, 'confirmPlan 不再在 schema 里声明');
});

test('stateDir 去空白；blockedTools 默认与 guard 的清单同源', () => {
  const { options } = resolveConfig({ stateDir: '   ' });
  assert.equal(options.stateDir, '');
  assert.deepEqual(options.blockedTools, [...DEFAULT_BLOCKED_TOOLS]);
  const custom = resolveConfig({ blockedTools: ['pwsh', '  ', 42] });
  assert.deepEqual(custom.options.blockedTools, ['pwsh']);
});

test('未知键只告警、不抛错；告警里列出已知键', () => {
  const { options, warnings } = resolveConfig({ thisKeyDoesNotExist: 1 });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /未知配置键/u);
  assert.match(warnings[0], /thisKeyDoesNotExist/u);
  assert.ok(options !== undefined);
});

test('废弃键（2.x 工单/账本时代）单独告警并被忽略', () => {
  const { warnings } = resolveConfig({ maxTickets: 10 });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /已废弃并被忽略/u);
});

test('maxTeammates / maxFanoutPerLead：0 表示不限，负数回落到默认（3.1.0 默认 16 / 6）', () => {
  assert.equal(resolveConfig({ maxTeammates: 0 }).options.maxTeammates, 0);
  assert.equal(resolveConfig({ maxTeammates: -3 }).options.maxTeammates, 16);
  assert.equal(resolveConfig({ maxFanoutPerLead: 0 }).options.maxFanoutPerLead, 0);
  assert.equal(resolveConfig({ maxFanoutPerLead: -3 }).options.maxFanoutPerLead, 6);
});

test('3.1.0：runtimeContextBudget 的 0 = 不限（不能被当成"未配置"夹回 1500）', () => {
  // §9 的老坑：显式 0 被兜底吞掉，用户以为放开了、其实还压着。
  assert.equal(resolveConfig({ runtimeContextBudget: 0 }).options.runtimeContextBudget, 0);
  assert.equal(resolveConfig({ runtimeContextBudget: 8000 }).options.runtimeContextBudget, 8000);
  // 负数/非法回落默认，而不是变成"不限"。
  assert.equal(resolveConfig({ runtimeContextBudget: -1 }).options.runtimeContextBudget, 1500);
  assert.equal(resolveConfig({ runtimeContextBudget: 'abc' }).options.runtimeContextBudget, 1500);
});

test('3.1.0：delegateMaxOutputTokens 默认 0（不设硬闸），正数原样生效', () => {
  assert.equal(resolveConfig(undefined).options.delegateMaxOutputTokens, 0);
  assert.equal(resolveConfig({ delegateMaxOutputTokens: 4096 }).options.delegateMaxOutputTokens, 4096);
  assert.equal(resolveConfig({ delegateMaxOutputTokens: -5 }).options.delegateMaxOutputTokens, 0);
});
