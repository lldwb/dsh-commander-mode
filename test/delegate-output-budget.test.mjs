/**
 * 3.1.0：`delegateMaxOutputTokens` 的落点（delegation 行 `agentOptions.maxTokens`）。
 *
 * ## 为什么只能这样做
 *
 * 完成通知带着子代理最终答复**原文**（实测 p50 1.77K / max 16.5K / 累计 42–78 万字符），
 * 官方 subagent **没有通知体量配置**，插件也**无法改写已投递的通知**。官方唯一能吃住
 * 输出的杠杆是 `@deepseek-ai/dsh-tool-subagent` 的 `Config.agentOptions.maxTokens`
 * （读运行时源码 `packages/subagent/tool-subagent/src/index.ts` 确认：
 * `agentOptions: z.object({ provider, model, reasoningEffort, maxTokens })`）。
 *
 * ## 默认必须是 0（不设）
 *
 * 它限制子代理**所有**响应，不只最终答复：长报告 / 长代码会被截断，甚至半句话停下。
 * 所以默认关闭，走协议约束；用户明确接受截断风险时才打开。
 *
 * 反证：把 `capabilityEntries` 里的 `agentOptions` 注入删掉，下面第 2 条立刻红。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { capabilityEntries } from '../lib/capabilities.js';
import { commanderPresetPlugins } from '../lib/preset-plugins.js';
import { specialistPresetPlugins } from '../lib/capabilities.js';
import { delegateMaxOutputTokensOf } from '../preset-commander.js';

/** 取 delegation 组里 spawn / fork 两行的 config。 */
function delegationRowConfigs(plugins) {
  const group = plugins.find((row) => row.id === 'delegation');
  assert.ok(group !== undefined, '必须有 delegation 组');
  return group.config
    .filter((child) => child.id === 'tool-subagent' || child.id === 'tool-subagent-fork')
    .map((child) => ({ id: child.id, config: child.config }));
}

test('3.1.0：默认（0 / 缺省）不注入 agentOptions，行配置保持原样', () => {
  for (const plugins of [commanderPresetPlugins({}), capabilityEntries({})]) {
    for (const row of delegationRowConfigs(plugins)) {
      assert.equal('agentOptions' in (row.config ?? {}), false, `${row.id} 默认不该带 agentOptions`);
    }
  }
});

test('3.1.0：>0 时 delegation 的 spawn / fork 两行都带 agentOptions.maxTokens', () => {
  const plugins = commanderPresetPlugins({ delegateMaxOutputTokens: 4_096 });
  const rows = delegationRowConfigs(plugins);
  assert.equal(rows.length, 2, 'spawn 与 fork 两行都要覆盖（漏一行就有一条通道不受控）');
  for (const row of rows) {
    assert.deepEqual(row.config.agentOptions, { maxTokens: 4_096 }, `${row.id} 必须带 maxTokens`);
    // 原有字段不能被覆盖掉（否则 maxDepth / provider 丢失 → 三层指挥链断）。
    assert.ok(typeof row.config.provider === 'string' && row.config.provider !== '', 'provider 必须保留');
    assert.equal(row.config.maxDepth, 2, 'maxDepth: 2 必须保留');
  }
});

test('3.1.0：specialist preset 同样带 maxTokens（它也用同一套 delegation 行）', () => {
  const plugins = specialistPresetPlugins({
    personaSectionName: 'x',
    persona: 'p',
    delegateMaxOutputTokens: 2_048,
  });
  for (const row of delegationRowConfigs(plugins)) {
    assert.deepEqual(row.config.agentOptions, { maxTokens: 2_048 });
  }
});

test('3.1.0：非法值不注入（负数 / 非数字都当"不设"，绝不猜一个数去截断）', () => {
  for (const value of [-1, 0, Number.NaN, 'abc', undefined]) {
    const plugins = capabilityEntries({ delegateMaxOutputTokens: value });
    for (const row of delegationRowConfigs(plugins)) {
      assert.equal('agentOptions' in (row.config ?? {}), false, `${String(value)} 不该注入 agentOptions`);
    }
  }
});

test('3.1.0：preset 声明期从 Loader 的 commander-mode 行读该配置（读不到 = 0）', () => {
  const withLoader = (config) => delegateMaxOutputTokensOf({
    get: (name) => (name === 'loader'
      ? {
        entries: () => [
          { id: 'other', options: { id: 'other' } },
          { id: 'commander-mode', options: { id: 'commander-mode', name: 'dsh-commander-mode', config } },
        ],
      }
      : undefined),
  });
  assert.equal(withLoader({ delegateMaxOutputTokens: 8192 }), 8192);
  // 没配 / 0 / 负数 / 字符串数字都要么给出正确值、要么回落到 0（不设）。
  assert.equal(withLoader({}), 0);
  assert.equal(withLoader({ delegateMaxOutputTokens: 0 }), 0);
  assert.equal(withLoader({ delegateMaxOutputTokens: -5 }), 0);
  assert.equal(withLoader({ delegateMaxOutputTokens: '2048' }), 2048);
  // 没有 loader 服务（单测裸 ctx / 精简部署）→ 0，不抛错。
  assert.equal(delegateMaxOutputTokensOf({}), 0);
  assert.equal(delegateMaxOutputTokensOf({ get: () => undefined }), 0);
  assert.equal(delegateMaxOutputTokensOf({
    get: () => {
      throw new Error('boom');
    },
  }), 0);
});
