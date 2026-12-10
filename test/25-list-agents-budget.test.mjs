/**
 * `list_agents` 的**按规模放宽**（1.99.4）：估算器 + 阈值判定。
 *
 * ## 背景
 *
 * 1.80.0 起指挥者的 `list_agents` 被**无条件拒绝**（1.99.2 现场：325 个子代理的会话上
 * p50 518 秒，整个回合卡住）。1.96.1 之后有了累计额度硬门禁（默认 8 组长 / 每人 4 个），
 * 于是要重新评估这条拦截——但不能直接解禁，原因有三：
 *
 * 1. **历史大树不会缩**（额度累计、只增不减）；
 * 2. **用户可以调大上限**（0–64 / 0–64，理论 4161 节点）；
 * 3. 代价是「**每个节点各读一次会话**」，单节点成本与规模无关。
 *
 * 所以放宽的判据是**估算节点数**（零 IO），不是"上限生效了"。
 *
 * ## 这里钉什么
 *
 * - 估算器口径（累计创建、含 L2、不碰 IO）；
 * - 预算边界（默认 41 的树要放行、325 要拒绝）；
 * - **估算器绝不做 IO**：它自己的性能就是这条门禁的存在理由（如果用
 *   `listDescendants` 去数，就变成了要防的那个慢操作）。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  LIST_AGENTS_NODE_BUDGET,
  createBranchRegistry,
  estimateSubtreeSize,
} from '../lib/branch-limits.js';

/**
 * 造一棵树：`leads` 个组长，每个组长 `perLead` 个子智能体。
 *
 * @param {object} registry - 注册表。
 * @param {string} root - 根会话 id。
 * @param {object} shape - `{ leads, perLead }`。
 * @returns {void}
 */
function growTree(registry, root, { leads, perLead }) {
  for (let lead = 0; lead < leads; lead += 1) {
    const leadId = `${root}-lead-${lead}`;
    registry.add(root, leadId);
    for (let child = 0; child < perLead; child += 1) {
      registry.add(leadId, `${leadId}-sub-${child}`);
    }
  }
}

test('估算：默认上限的树（8 组长 × 4 子）算出来是 8 + 32 = 40', () => {
  const registry = createBranchRegistry();
  growTree(registry, 'root', { leads: 8, perLead: 4 });
  const estimate = estimateSubtreeSize(registry, 'root');
  assert.equal(estimate.direct, 8);
  assert.equal(estimate.total, 40);
  assert.equal(estimate.byLead.length, 8);
});

test('预算边界：默认树放行，历史大树拒绝', () => {
  const small = createBranchRegistry();
  growTree(small, 'root', { leads: 8, perLead: 4 });
  assert.ok(estimateSubtreeSize(small, 'root').total <= LIST_AGENTS_NODE_BUDGET, '默认配置应在预算内（放行）');

  const huge = createBranchRegistry();
  growTree(huge, 'root', { leads: 8, perLead: 40 }); // 325 个后代，等同现场规模
  const total = estimateSubtreeSize(huge, 'root').total;
  assert.ok(total > LIST_AGENTS_NODE_BUDGET, `325 规模的树必须超预算（实际 ${total}）`);
});

test('估算：只增不减——子会话结束（registry.remove）不会把估算降下来', () => {
  const registry = createBranchRegistry();
  growTree(registry, 'root', { leads: 8, perLead: 40 });
  const before = estimateSubtreeSize(registry, 'root').total;
  // 模拟所有活子都被回收。
  for (const lead of registry.entries('root')) registry.remove(lead.childId);
  const after = estimateSubtreeSize(registry, 'root').total;
  assert.equal(after, before, '累计口径不随结束回收（否则额度与规模估算都会被绕过）');
});

test('估算：没有下级时是 0，且不抛', () => {
  const registry = createBranchRegistry();
  assert.deepEqual(estimateSubtreeSize(registry, 'root'), { total: 0, direct: 0, byLead: [] });
  assert.deepEqual(estimateSubtreeSize(registry, ''), { total: 0, direct: 0, byLead: [] });
  assert.deepEqual(estimateSubtreeSize(null, 'root'), { total: 0, direct: 0, byLead: [] });
});

test('估算：不依赖 IO 或运行时服务（纯注册表读取）', () => {
  // 用"只有 createdCount / createdIds 两个方法的假注册表"验证：估算器只需要这两个，
  // 不会偷偷去调 listDescendants / observeSession（那正是它要避免的慢操作）。
  const calls = [];
  const fake = {
    createdCount: (id) => {
      calls.push(['createdCount', id]);
      return id === 'root' ? 2 : 3;
    },
    createdIds: (id) => {
      calls.push(['createdIds', id]);
      return id === 'root' ? ['lead-a', 'lead-b'] : [];
    },
  };
  const estimate = estimateSubtreeSize(fake, 'root');
  assert.equal(estimate.total, 2 + 3 + 3);
  assert.deepEqual(estimate.byLead.map((row) => row.descendants), [3, 3]);
  // 只有这两种调用，没有别的（守住"零 IO"）。
  assert.deepEqual([...new Set(calls.map((row) => row[0]))].sort(), ['createdCount', 'createdIds']);
});

// ------------------------------------------------------------ 接线（结构） ---

test('接线：list_agents 的拒绝是**条件式**的，且用的是规模估算（不是无条件 deny）', () => {
  // 防回退：1.80.0 的无条件拒绝在这条注释与实现里被换成"按估算规模"。
  // 如果以后有人（或模型）把它改回 if (toolName === 'list_agents') return {kind:'deny'}，
  // 这条会红——因为拒绝分支必须出现在 estimate.total > LIST_AGENTS_NODE_BUDGET 之后。
  const source = fs.readFileSync(new URL('../agent.js', import.meta.url), 'utf8');
  const start = source.indexOf("if (toolName === 'list_agents'");
  assert.ok(start >= 0, 'agent.js 里必须有 list_agents 的门禁分支');
  const block = source.slice(start, start + 4000);
  assert.match(block, /estimateSubtreeSize\(branchRegistry/, '必须用零 IO 的规模估算做判据');
  assert.match(block, /estimate\.total <= LIST_AGENTS_NODE_BUDGET/, '预算内必须放行');
  // 放行必须 `return next()`：运行时把 pre-execute 的返回值直接当决策对象读 `.kind`，
  // 返回 undefined 会抛 `Cannot read properties of undefined (reading 'kind')`（2026-12-10 现场）。
  assert.match(block, /return next\(\);/, '放行要 return next()（不是 return undefined）');
  assert.equal(/return undefined;/.test(block), false, '不允许 return undefined：运行时读 decision.kind 会崩');
  // 拒绝文案要带真实估算值，而不是写死 518 / 325。
  assert.match(block, /本次会话的后代估算有|后代估算有/, '拒绝文案要给出本次的估算数');
  assert.equal(/本会话建过 325 个/.test(block), false, '拒绝文案不该写死历史会话的 325');
});

test('接线：后台快照刷新也受预算保护（大树不走全树遍历）', () => {
  const source = fs.readFileSync(new URL('../agent.js', import.meta.url), 'utf8');
  assert.match(source, /readDirectChildrenCatalog/, '必须有"只读直属下级"的降级路径');
  const refresh = source.slice(source.indexOf('const refreshTeamMembers'), source.indexOf('const refreshTeamMembers') + 3000);
  assert.match(refresh, /estimate\.total > LIST_AGENTS_NODE_BUDGET/, '快照刷新要按同一预算降级');
  assert.match(refresh, /readDirectChildrenCatalog\(sessionId\)/, '超预算时改用单次 observeSession');
});

test('默认预算 = 40（与默认上限 8×4 对齐，改任一都要同步）', () => {
  assert.equal(LIST_AGENTS_NODE_BUDGET, 40);
});
