/**
 * **配置键可达性门禁**（1.99.11）。
 *
 * ## 为什么需要（本轮最贵的坑，连中两次）
 *
 * `lib/config.js` 有两个"名单"，它们必须同步：
 *
 * 1. `Config`（schemastery schema）—— 声明这个插件有哪些配置键；
 * 2. `resolveConfig()` 返回的 `options` —— 运行时真正被读走的那份**显式白名单**。
 *
 * 只在 schema 里声明、却没在 `resolveConfig` 里读的键，调用方拿到的永远是 `undefined`，
 * 而且**完全不报错**。真实事故：
 *
 * - `countQuotaOnAllow`（1.99.6）：开关写了但永远读不到 → "开了却没生效"，
 *   现场靠"开关开了却没作用"才发现是读取层漏了；
 * - `degenerationGuard`（**1.99.11 才发现，潜伏已久**）：`agent.js` 读的是
 *   `readOptions().degenerationGuard === false`，而 options 里没有这个键 →
 *   `undefined === false` 恒为 false → **退化看门狗从来没启用过**（它本该默认开）。
 *
 * 这一类缺陷的共同点：**没有异常、没有日志、单测全绿，只有行为悄悄不对**。
 * 所以用一条双向断言钉住：schema 的每个键都必须可达，除非显式列入"故意不读"。
 *
 * ## 判据
 *
 * - `Config.dict` 的每个键 → 必须在 `resolveConfig({}).options` 里，**或**在
 *   {@link INTENTIONALLY_UNREAD} 里（且该清单要求写明理由）；
 * - 反向：`options` 里的每个键 → 必须也在 schema 里（防止读取器造出"幽灵键"，
 *   那种键永远没人能配）；
 * - 反向：`KNOWN_CONFIG_KEYS`（用于"未知键"警告）与 schema 键集合一致。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { Config, KNOWN_CONFIG_KEYS, resolveConfig } from '../lib/config.js';

/**
 * **故意不进入 `options`** 的 schema 键（每条都要有理由）。
 *
 * 加进这里之前先自问：运行时真的没人读它吗？如果 `agent.js` / `lib/**` 里有
 * `readOptions().<key>`，那就**不是**故意不读，而是漏了——必须补进 `resolveConfig`。
 *
 * @type {ReadonlyMap<string, string>}
 */
const INTENTIONALLY_UNREAD = new Map([
  // 任务预设走 `CommanderSettings.taskPresets()` 单独读（它是 volatile 引用，不是普通值）。
  ['taskPresets', '任务预设由 taskPresets() 单独读取（volatile 引用，不走 options）'],
  // Worker Session 实现已在 7.0.1 删除；schema 保留这些键只为让旧 profile patch 不报"未知键"。
  ['workerSessions', 'Worker Session 已删除，保留键仅为兼容旧配置'],
  ['workRoot', 'Worker Session 已删除，保留键仅为兼容旧配置'],
  ['maxWorkers', 'Worker Session 已删除，保留键仅为兼容旧配置'],
  ['prepareCommand', 'Worker Session 已删除，保留键仅为兼容旧配置'],
  ['workerPermission', 'Worker Session 已删除，保留键仅为兼容旧配置'],
]);

test('schema 的每个键都必须能被 resolveConfig 读到（或显式列入"故意不读"）', () => {
  const options = resolveConfig({}).options;
  const schemaKeys = Object.keys(Config.dict);
  const unreadable = schemaKeys
    .filter((key) => !(key in options))
    .filter((key) => !INTENTIONALLY_UNREAD.has(key));

  assert.deepEqual(
    unreadable,
    [],
    `这些键在 schema 里声明了，但 resolveConfig 没读 → 调用方永远拿到 undefined（开关永远不生效、行为悄悄不对）：\n`
      + `${unreadable.map((key) => `  - ${key}`).join('\n')}\n`
      + '修法：在 lib/config.js 的 resolveConfig 里补一行读取；如果确实没人读，'
      + '加进本文件的 INTENTIONALLY_UNREAD 并写明理由。',
  );
});

test('"故意不读"清单不许腐烂：列进去的键必须真的还在 schema 里', () => {
  const schemaKeys = new Set(Object.keys(Config.dict));
  const stale = [...INTENTIONALLY_UNREAD.keys()].filter((key) => !schemaKeys.has(key));
  assert.deepEqual(stale, [], `这些键已从 schema 删除，但仍留在 INTENTIONALLY_UNREAD 里：${stale.join(', ')}`);
});

test('options 里不许出现 schema 之外的"幽灵键"（永远没人能配）', () => {
  const schemaKeys = new Set(Object.keys(Config.dict));
  const ghosts = Object.keys(resolveConfig({}).options).filter((key) => !schemaKeys.has(key));
  assert.deepEqual(ghosts, [], `resolveConfig 输出了 schema 里没有的键：${ghosts.join(', ')}`);
});

test('KNOWN_CONFIG_KEYS（未知键警告的依据）与 schema 键集合一致', () => {
  const schemaKeys = Object.keys(Config.dict).sort();
  assert.deepEqual([...KNOWN_CONFIG_KEYS].sort(), schemaKeys, 'KNOWN_CONFIG_KEYS 与 schema 不一致：拼错的键会漏报或误报');
});

test('degenerationGuard 必须真能被读出来（1.99.11 现场：它曾恒为 undefined，看门狗从没启用）', () => {
  const options = resolveConfig({}).options;
  assert.equal(options.degenerationGuard, true, 'degenerationGuard 默认应为 true');
  assert.equal(resolveConfig({ degenerationGuard: false }).options.degenerationGuard, false, '显式关掉要生效');
});

test('本次两次事故的键都必须在 options 里（回归钉子）', () => {
  const options = resolveConfig({}).options;
  for (const key of ['countQuotaOnAllow', 'degenerationGuard', 'relaxListAgents']) {
    assert.equal(key in options, true, `${key} 必须能从 options 读到（它曾经读不到，导致开关/看门狗静默失效）`);
  }
});
