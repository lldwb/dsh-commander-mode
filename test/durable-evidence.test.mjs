/**
 * 1.75.0：`done` 必须留下**落在磁盘上的产物证据**（kind = file / commit）。
 *
 * 现场（session-8ec2b056）：272 次 `done` 结算里 **254 次完全没有证据**、
 * 只有 18 次带 `file`、4 次带 `commit`。于是大量结论只活在对话/压缩摘要里——用户原话：
 *
 * > 「我搜了 docs/，找不到一份系统记录「鸡胫骨检出率最低 + 真漏检 36 条 + …」的评估报告。
 * > 这些数字来自更早的会话，当前工作区没有对应的 docs 报告文件（我无法证实它们现在仍是准确的）。」
 *
 * 之前「至少一条可回查证据」只写在工具**描述**里、代码没强制（dispatch-gate 注释还写着
 * 「本门禁当前不使用证据项」），所以它从来没拦住过任何一次结算。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

/** 复刻 ticket-tools 里 done 的证据门禁判据。 */
function hasDurableEvidence(evidence) {
  const rows = Array.isArray(evidence) ? evidence : [];
  return rows.some((row) => row !== null && typeof row === 'object'
    && (row.kind === 'file' || row.kind === 'commit')
    && typeof row.ref === 'string' && row.ref.trim() !== '');
}

test('1.75.0：file / commit 类证据 → 允许结算', () => {
  assert.equal(hasDurableEvidence([{ kind: 'file', ref: 'docs/x/结论.md:1-40' }]), true);
  assert.equal(hasDurableEvidence([{ kind: 'commit', ref: 'abc1234' }]), true);
});

test('1.75.0：只有 test / review / note → 拒绝（它们不是磁盘产物）', () => {
  assert.equal(hasDurableEvidence([{ kind: 'test', ref: 'node --test 全绿' }]), false);
  assert.equal(hasDurableEvidence([{ kind: 'review', ref: '独立复核通过' }]), false);
  assert.equal(hasDurableEvidence([{ kind: 'note', ref: '口头结论' }]), false);
});

test('1.75.0：完全没有证据 → 拒绝（这正是 254 次的历史形态）', () => {
  assert.equal(hasDurableEvidence([]), false);
  assert.equal(hasDurableEvidence(undefined), false);
});

test('1.75.0：ref 为空/空白不算证据', () => {
  assert.equal(hasDurableEvidence([{ kind: 'file', ref: '' }]), false);
  assert.equal(hasDurableEvidence([{ kind: 'file', ref: '   ' }]), false);
  assert.equal(hasDurableEvidence([{ kind: 'commit' }]), false);
});

test('1.75.0：混在其它证据里的一条 file 即可（不要求全是文件类）', () => {
  assert.equal(hasDurableEvidence([
    { kind: 'test', ref: 'node --test' },
    { kind: 'file', ref: 'docs/a.md' },
  ]), true);
});
