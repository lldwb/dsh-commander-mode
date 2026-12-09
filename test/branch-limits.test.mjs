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
 * 关键区分：**硬上限 ≠ 建议值**。配置里的值既是建议也是硬上限（1.87.1 起只有一套数），
 * 默认 16 / 4（1.92.0 起；此前 8 / 4）。
 *
 * 为什么按「本会话累计创建」计数（1.89.0，用户 2026-12-07 指定）：额度是**总量预算**，
 * 不是并发/存活数——「自动结束也不应该释放额度，否则就是越来越多」。子会话结束/被回收也
 * 不归还额度；累计数按官方持久子智能体记录统计，**跨重启保留**。当前活着的集合只用于「超限存量只读」判定。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_MAX_LEADS,
  DEFAULT_MAX_SUBAGENTS_PER_LEAD,
  countDirectChildrenFromRows,
  createBranchRegistry,
  evaluateBranchLimit,
  evaluateOverLimitMessage,
  partitionOverLimitChildren,
} from '../lib/branch-limits.js';

test('1.95.0：默认上限是 8 / 4（建议值即上限，不再是两套数）', () => {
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

test('1.89.0：额度按「本会话累计创建」计，结束后不归还', () => {
  for (const kind of ['lead', 'subagent']) {
    const result = evaluateBranchLimit({ kind, parentSessionId: 's-1', current: 8, limit: 8 });
    assert.equal(result.kind, 'deny');
    assert.ok(result.reason.includes('本会话已累计创建'), `${kind} 文案应写累计创建：${result.reason}`);
    assert.ok(result.reason.includes('不**归还额度'), `${kind} 文案应写明结束后不归还：${result.reason}`);
    assert.ok(!result.reason.includes('自动释放'), `${kind} 不得再说自动释放：${result.reason}`);
    assert.ok(result.reason.includes('跨重启保留'), '要说明额度持久（重启不清零）');
  }
});

test('1.89.0：额度超过上限（热挂载存量 / 调小上限）时说明累计口径与只读规则', () => {
  const result = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 12, limit: 8 });
  assert.equal(result.kind, 'deny');
  assert.ok(result.reason.includes('超出'), result.reason);
  assert.ok(result.reason.includes('12 > 8'), '应报出具体数字差');
  assert.ok(result.reason.includes('任何新建都会被拒'), result.reason);
  assert.ok(result.reason.includes('不会**因为下级结束而下降'), '累计额度不随结束下降');
  assert.ok(result.reason.includes('只读'), '超限存量要说明只读规则');
  assert.ok(!result.reason.includes('不占额度'), '不得再声称历史已结束的不占额度');
});

test('1.89.0：注册表区分「累计创建」与「当前活着」——结束不归还额度', () => {
  const registry = createBranchRegistry();
  registry.add('root', 'lead-1', 100);
  registry.add('root', 'lead-2', 200);
  assert.equal(registry.createdCount('root'), 2);
  registry.remove('lead-1'); // disposed
  assert.equal(registry.count('root'), 1, '活着的是 1 个');
  assert.equal(registry.createdCount('root'), 2, '累计额度不因结束下降');
  // 同一 childId 再次出现（resume / 热挂载补记）不重复计额度
  registry.add('root', 'lead-1', 300);
  assert.equal(registry.createdCount('root'), 2);
  assert.equal(registry.count('root'), 2);
});

test('1.87.3：已超限（存量 / 调小上限）时明确区分，并说明"任何新建都会被拒"', () => {
  // 插件热挂载前已有 12 个下级、上限 8：不是"先收口再派"能解释的。
  const result = evaluateBranchLimit({ kind: 'lead', parentSessionId: 's-1', current: 12, limit: 8 });
  assert.equal(result.kind, 'deny');
  assert.ok(result.reason.includes('超出'), result.reason);
  assert.ok(result.reason.includes('12 > 8'), '应报出具体数字差');
  assert.ok(result.reason.includes('任何新建都会被拒'), result.reason);
  assert.ok(result.reason.includes('不会**因为下级结束而下降'), '1.89.0：累计额度不随结束下降');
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
  assert.equal(registry.entries('root').length, 1);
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

// ------------------------------------------- 1.88.0：超限存量只读规则 ---

test('1.88.0：注册表记录创建/最近活跃，touch 只命中登记过的子会话', () => {
  const registry = createBranchRegistry();
  registry.add('root', 'a', 100);
  registry.add('root', 'b', 200);
  assert.deepEqual(registry.entries('root').map((row) => row.childId), ['a', 'b'], '按创建顺序');
  assert.equal(registry.entries('root').find((row) => row.childId === 'a').touchedAt, 100);
  assert.equal(registry.touch('a', 300), true);
  assert.equal(registry.entries('root').find((row) => row.childId === 'a').touchedAt, 300);
  assert.equal(registry.touch('nope', 400), false, '不在册的不刷新');
  // 重复 add（resume）保留最早 createdAt、推进 touchedAt
  registry.add('root', 'a', 500);
  const rowA = registry.entries('root').find((row) => row.childId === 'a');
  assert.equal(rowA.createdAt, 100);
  assert.equal(rowA.touchedAt, 500);
  registry.remove('a');
  assert.deepEqual(registry.entries('root').map((row) => row.childId), ['b']);
});

test('1.88.0：超限时按最近活跃取前 n 个可用，其余只读（含确定性 tie-break）', () => {
  const children = [
    { childId: 'a', createdAt: 1, touchedAt: 10 },
    { childId: 'b', createdAt: 2, touchedAt: 50 },
    { childId: 'c', createdAt: 3, touchedAt: 30 },
    { childId: 'd', createdAt: 4, touchedAt: 40 },
  ];
  const partition = partitionOverLimitChildren({ children, cap: 2 });
  assert.equal(partition.over, true);
  assert.deepEqual(partition.usable, ['b', 'd'], '最近活跃的两个');
  assert.deepEqual(partition.readOnly, ['c', 'a']);
  // 未超限 → 没有只读
  assert.equal(partitionOverLimitChildren({ children: children.slice(0, 2), cap: 2 }).over, false);
  assert.deepEqual(partitionOverLimitChildren({ children: children.slice(0, 2), cap: 2 }).readOnly, []);
  // cap = 0 表示不限
  assert.equal(partitionOverLimitChildren({ children, cap: 0 }).over, false);
  // 同活跃时间：createdAt 降序、再 id 升序，保证确定性
  const tied = [
    { childId: 'x', createdAt: 1, touchedAt: 9 },
    { childId: 'y', createdAt: 2, touchedAt: 9 },
  ];
  assert.deepEqual(partitionOverLimitChildren({ children: tied, cap: 1 }).usable, ['y']);
});

test('1.88.0：send_message 打到只读成员 → 拒绝并给出可用名单与回收方式', () => {
  const children = [
    { childId: 'lead-a', createdAt: 1, touchedAt: 100 },
    { childId: 'lead-b', createdAt: 2, touchedAt: 90 },
    { childId: 'lead-c', createdAt: 3, touchedAt: 80 },
  ];
  const denied = evaluateOverLimitMessage({
    children,
    cap: 2,
    targetSessionId: 'lead-c',
    targetLabel: 'lead-c',
    ownerLabel: '指挥官本人',
    kind: 'lead',
  });
  assert.equal(denied.kind, 'deny');
  assert.ok(denied.reason.includes('只读'), denied.reason);
  assert.ok(denied.reason.includes('排第 3 位'), denied.reason);
  assert.ok(denied.reason.includes('前 2 个'), denied.reason);
  assert.ok(denied.reason.includes('send_message'), denied.reason);
  // 可用成员放行
  assert.equal(evaluateOverLimitMessage({ children, cap: 2, targetSessionId: 'lead-a' }), undefined);
  // 未超限放行
  assert.equal(evaluateOverLimitMessage({ children: children.slice(0, 2), cap: 2, targetSessionId: 'lead-b' }), undefined);
  // 不在册的目标放行（fail-open）
  assert.equal(evaluateOverLimitMessage({ children, cap: 2, targetSessionId: 'unknown' }), undefined);
  // 子智能体层口径
  const deniedSubagent = evaluateOverLimitMessage({
    children,
    cap: 1,
    targetSessionId: 'lead-c',
    kind: 'subagent',
    ownerLabel: '小组长 `x`',
  });
  assert.ok(deniedSubagent.reason.includes('子智能体'), deniedSubagent.reason);
});

test('1.90.0：累计数按官方子智能体记录统计（含已完成/已回收，跨重启保留）', () => {
  const rows = [
    { kind: 'child', id: 'lead-a', parentId: 'root', depth: 1 },
    { kind: 'child', id: 'lead-b', parentId: 'root', depth: 1 },
    { kind: 'child', id: 'sub-a1', parentId: 'lead-a', depth: 2 },
    { kind: 'diagnostic', id: 'broken', parentId: 'root', depth: 1 },
    { kind: 'child', id: 'lead-a', parentId: 'root', depth: 1 }, // 同 id 去重
    { kind: 'child', id: 'other', parentId: 'elsewhere', depth: 1 },
  ];
  assert.equal(countDirectChildrenFromRows(rows, 'root'), 2, '只数直属 child 行、按 id 去重');
  assert.equal(countDirectChildrenFromRows(rows, 'lead-a'), 1);
  assert.equal(countDirectChildrenFromRows(rows, 'nobody'), 0);
  assert.equal(countDirectChildrenFromRows(undefined, 'root'), 0);
  assert.equal(countDirectChildrenFromRows(rows, ''), 0);
});

// ---------------------------------------------------------------------------
// 1.96.4：额度按父会话分区（跨会话互不消耗）——「按会话隔离」的回归用例
// ---------------------------------------------------------------------------

test('1.96.4：单个注册表同时喂两个会话时，额度互不消耗（全局监听的真实形态）', () => {
  // 1.96.1 的接线是「每个 agent 各注册一个 global 监听、共用同一个注册表」：
  // 注册表会同时收到**所有**会话的 agent/created。只要分区键错（例如按进程计数、
  // 或拿活子集当累计），A 会话建满就会把 B 会话的额度吃光——这条用例钉住分区。
  const registry = createBranchRegistry();
  for (const child of ['a1', 'a2', 'a3']) registry.add('session-A', child, 1_000);
  registry.add('session-B', 'b1', 2_000);

  assert.equal(registry.count('session-A'), 3);
  assert.equal(registry.count('session-B'), 1);
  assert.equal(registry.createdCount('session-A'), 3);
  assert.equal(registry.createdCount('session-B'), 1);

  // B 的上限是 2：A 已经建了 3 个，绝不能影响 B 再建一个。
  const decisionB = evaluateBranchLimit({
    kind: 'lead',
    parentSessionId: 'session-B',
    current: registry.createdCount('session-B'),
    limit: 2,
    ownerLabel: '指挥官',
  });
  assert.deepEqual(decisionB, { kind: 'allow' });

  // A 自己到顶（3 >= 3）必须被拒，且拒绝原文带的是自己的计数。
  const decisionA = evaluateBranchLimit({
    kind: 'lead',
    parentSessionId: 'session-A',
    current: registry.createdCount('session-A'),
    limit: 3,
    ownerLabel: '指挥官',
  });
  assert.equal(decisionA.kind, 'deny');
  assert.match(decisionA.reason, /累计创建 3 个/);

  // 子会话结束不归还累计额度（用户 2026-12-07 指定），且删除只影响同会话。
  registry.remove('a1');
  assert.equal(registry.count('session-A'), 2, '活子集减少');
  assert.equal(registry.createdCount('session-A'), 3, '累计额度不归还');
  assert.equal(registry.count('session-B'), 1, '别的会话不受影响');
});
