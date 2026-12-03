/**
 * 1.81.0：「不看整棵树，只看小组长」——`list_agents` 的拒绝理由里附上**缓存快照**。
 *
 * 用户 2026-12-03：「能不能只看小组长」。
 *
 * 背景：`list_agents` 慢是因为**全树遍历**（会话建过 325 个 subagent，实测 p50 518 秒、
 * 现场 4 分钟不返回）。而指挥者真正需要的只是**直接下级（L1 小组长）**——几十个节点，
 * 且插件早就有这份数据：`refreshTeamMembers` 后台刷新 `teamMembers` 快照（15 秒 TTL），
 * 读它是毫秒级、不阻塞本轮。
 *
 * 所以 1.81.0 不是简单拒绝，而是「拒绝 + 把你要的东西直接给你」。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

/** 复刻 renderLeadSnapshot 的核心判据（与实现同一口径）。 */
function renderLeads({ snapshot, limit = 40, now = 1_000_000 }) {
  const members = Array.isArray(snapshot?.members) ? snapshot.members : [];
  if (snapshot === undefined || members.length === 0) return 'PENDING';
  const leads = members.filter((row) => row !== null && typeof row === 'object' && (row.depth ?? 1) === 1);
  if (leads.length === 0) return 'NONE';
  const running = leads.filter((row) => row.status === 'running');
  const lines = [`leads ${leads.length} running ${running.length}`];
  for (const row of leads.slice(0, limit)) lines.push(`${row.name}:${row.status}`);
  if (leads.length > limit) lines.push(`MORE ${leads.length - limit}`);
  return lines.join('\n');
}

test('1.81.0：只列 depth=1 的小组长，孙代理不进列表', () => {
  const text = renderLeads({
    snapshot: {
      at: 999_000,
      members: [
        { name: 'lead-a', status: 'running', depth: 1 },
        { name: 'lead-b', status: 'inactive', depth: 1 },
        { name: 'lead-a/sub-1', status: 'running', depth: 2 },
        { name: 'lead-a/sub-2', status: 'inactive', depth: 3 },
      ],
    },
  });
  assert.ok(text.includes('leads 2 running 1'), text);
  assert.ok(text.includes('lead-a:running'), text);
  assert.ok(text.includes('lead-b:inactive'), text);
  assert.ok(!text.includes('sub-1'), '孙代理不应出现');
  assert.ok(!text.includes('sub-2'), '曾孙代理不应出现');
});

test('1.81.0：超过上限时截断并说明还剩多少', () => {
  const members = Array.from({ length: 45 }, (_, index) => ({ name: `lead-${index}`, status: 'inactive', depth: 1 }));
  const text = renderLeads({ snapshot: { at: 0, members } });
  assert.ok(text.includes('leads 45 running 0'), text);
  assert.ok(text.includes('MORE 5'), text);
});

test('1.81.0：快照还没就绪 → 明确说"还在刷新"，不假装没有下级', () => {
  assert.equal(renderLeads({ snapshot: undefined }), 'PENDING');
  assert.equal(renderLeads({ snapshot: { at: 0, members: [] } }), 'PENDING');
});

test('1.81.0：只有孙代理、没有直接下级 → 明确说"没有小组长"', () => {
  const text = renderLeads({
    snapshot: { at: 0, members: [{ name: 'x/sub', status: 'running', depth: 2 }] },
  });
  assert.equal(text, 'NONE');
});

test('1.81.0：缺 depth 字段的行按 depth=1 处理（兼容旧快照）', () => {
  const text = renderLeads({ snapshot: { at: 0, members: [{ name: 'legacy-lead', status: 'running' }] } });
  assert.ok(text.includes('leads 1 running 1'), text);
});
