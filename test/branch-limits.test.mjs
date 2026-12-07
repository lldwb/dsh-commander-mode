/**
 * 1.87.0：分支硬上限——指挥官 ≤16 个小组长、每位小组长 ≤16 个子智能体。
 *
 * ## 用户要求（2026-12-04）
 *
 * > 每个指挥官最多只能有 16 个小组长，每个小组长最多只能有 16 个子智能体
 * > 这个数量你看是否合适？
 *
 * ## 评估结论（写进代码而不是只回在对话里）
 *
 * | 项 | 值 | 判断 |
 * |---|---|---|
 * | 指挥官 → 小组长 | **16** | **合理**：与宿主 `subagent.maxActiveSubagents`（默认 16）对齐，等于全局并发额度 |
 * | 小组长 → 子智能体 | **16** | **作为上限合理**，但 16×16=256 是**扇出配额**而非并发——真实并发仍受宿主 16 限制 |
 *
 * 关键区分：**硬上限 ≠ 建议值**。硬上限是"再多就拒"，协议里的建议值（`maxTeammates` /
 * `maxFanoutPerLead`）仍保持更小的数（8 / 4），避免模型以为"可以开满 16"。
 *
 * 为什么按「活着的下级」计数：额度语义是并发扇出；已结束的下级不占额度，
 * 否则长会话跑几轮就永久卡死。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_MAX_LEADS,
  DEFAULT_MAX_SUBAGENTS_PER_LEAD,
  createBranchRegistry,
  evaluateBranchLimit,
} from '../lib/branch-limits.js';

test('1.87.1：默认上限是 8 / 4（建议值即上限，不再是两套数）', () => {
  assert.equal(DEFAULT_MAX_LEADS, 8);
  assert.equal(DEFAULT_MAX_SUBAGENTS_PER_LEAD, 4);
});

test('1.87.0：未达上限放行', () => {
  const result = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 7, limit: 8 });
  assert.equal(result.kind, 'allow');
});

test('1.87.0：达到上限拒绝（第 17 个起）', () => {
  const result = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 8, limit: 8 });
  assert.equal(result.kind, 'deny');
  assert.ok(result.reason.includes('8'), result.reason);
  assert.ok(result.reason.includes('小组长'), result.reason);
});

test('1.87.0：小组长层同样按 16 拒绝，且文案说"子智能体"', () => {
  const result = evaluateBranchLimit({
    kind: 'subagent', parentSessionId: 'lead-1', current: 16, limit: 16, ownerLabel: '小组长 `x`',
  });
  assert.equal(result.kind, 'deny');
  assert.ok(result.reason.includes('子智能体'), result.reason);
  assert.ok(result.reason.includes('小组长 `x`'), result.reason);
});

test('1.87.0：拒绝文案给出三条可执行出路（不是只说"不行"）', () => {
  const result = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 8, limit: 8 });
  assert.ok(result.reason.includes('send_message'), result.reason);
  assert.ok(result.reason.includes('interrupt_agent'), '必须点明可以用 interrupt_agent 释放额度');
  assert.ok(result.reason.includes('设置 → 插件 → 指挥者模式 → 限额'), '必须指出设置页位置');
});

test('1.87.7：上限口径写成「同时存在总量」，不是「正在跑回合」', () => {
  for (const kind of ['lead', 'subagent']) {
    const result = evaluateBranchLimit({ kind, parentSessionId: 's-1', current: 8, limit: 8 });
    assert.equal(result.kind, 'deny');
    assert.ok(result.reason.includes('总量上限'), `${kind} 文案应写「总量上限」：${result.reason}`);
    assert.ok(
      result.reason.includes('不是「正在跑回合」的数量'),
      `${kind} 文案应排除活跃数语义：${result.reason}`,
    );
  }
});

test('1.87.9：名额释放写「自动回收」，不再声称存在「解散」动作', () => {
  for (const kind of ['lead', 'subagent']) {
    const result = evaluateBranchLimit({ kind, parentSessionId: 's-1', current: 8, limit: 8 });
    assert.ok(result.reason.includes('名额**自动**释放'), `应写自动释放：${result.reason}`);
    assert.ok(result.reason.includes('运行时会销毁它'), '应写运行时回收');
    assert.ok(result.reason.includes('没有单独的「解散」操作'), '要明确没有解散操作');
    assert.ok(!result.reason.includes('结束或解散'), '不得再暗示存在解散动作');
  }
});

test('1.87.3：已超限（老会话遗留）时明确区分，并说明"任何新建都会被拒"', () => {
  // 老会话里有 12 个活小组长、上限 8：不是"先收口再派"能解释的，必须先腾额度。
  const result = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 12, limit: 8 });
  assert.equal(result.kind, 'deny');
  assert.ok(result.reason.includes('超出'), result.reason);
  assert.ok(result.reason.includes('12 > 8'), '应报出具体数字差');
  assert.ok(result.reason.includes('任何新建都会被拒'), result.reason);
  assert.ok(result.reason.includes('不占额度'), '要说明历史已结束的不占额度');
});

test('1.87.3：刚好到顶（count === cap）不出现"已超限"字样', () => {
  const result = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 8, limit: 8 });
  assert.ok(!result.reason.includes('超出'), result.reason);
});

test('1.87.0：拿不到父会话 id 时放行（门禁不能因为读不到身份掐死派发）', () => {
  assert.equal(evaluateBranchLimit({ kind: 'lead', parentSessionId: '', current: 99, limit: 16 }).kind, 'allow');
});

test('1.87.0：注册表只记活着的下级，disposed 后额度释放', () => {
  const registry = createBranchRegistry();
  registry.add('root', 'lead-1');
  registry.add('root', 'lead-2');
  assert.equal(registry.count('root'), 2);
  registry.remove('lead-1');
  assert.equal(registry.count('root'), 1);
  registry.remove('lead-2');
  assert.equal(registry.count('root'), 0);
});

test('1.87.0：重复 add 同一子会话不会重复占额度（resume 场景）', () => {
  const registry = createBranchRegistry();
  registry.add('root', 'lead-1');
  registry.add('root', 'lead-1');
  assert.equal(registry.count('root'), 1);
});

test('1.87.0：换父级时从旧父级摘掉（不会两边都算）', () => {
  const registry = createBranchRegistry();
  registry.add('root-a', 'child-1');
  registry.add('root-b', 'child-1');
  assert.equal(registry.count('root-a'), 0);
  assert.equal(registry.count('root-b'), 1);
});

test('1.87.0：空 id / 非字符串不会污染注册表', () => {
  const registry = createBranchRegistry();
  registry.add('', 'x');
  registry.add('root', '');
  registry.add(undefined, 'y');
  assert.equal(registry.count('root'), 0);
  registry.remove('');
  assert.equal(registry.count('root'), 0);
});
