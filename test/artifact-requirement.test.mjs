/**
 * 1.76.0：知识类任务**建单时**就要求声明产物落盘路径（前置到 1.75.0 的结算门禁之前）。
 *
 * 用户要求：「建单时如果标题/目标命中「评估/核查/判定/对比/结论」这类词，就要求任务书写明产物落盘路径。」
 *
 * 依据（session-8ec2b056）：272 次 done 结算里 254 次零证据；用户核对「鸡胫骨检出率最低 /
 * 真漏检 36 条」时搜遍 docs/ 找不到报告——结论只活在更早的会话里，等于要重做。
 * 1.75.0 在**结算**时拦（活已干完），本版前置到**建单**（还没开干就写清落点）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  artifactRequirementError,
  declaredArtifactPath,
  isKnowledgeTask,
} from '../lib/artifact-requirement.js';

test('1.76.0：命中知识类关键词 → 识别为知识类任务', () => {
  for (const title of ['评估鸡胫骨检出率', '核查 17 条规则', '判定框落点', '对比两版模型', '审计日志']) {
    assert.equal(isKnowledgeTask({ title }), true, title);
  }
});

test('1.76.0：纯代码/修复类任务不额外要求（它们天然有 commit 产物）', () => {
  for (const title of ['修复空指针', '把文案改成中文', '升级依赖版本', '补齐单元测试']) {
    assert.equal(isKnowledgeTask({ title }), false, title);
  }
});

test('1.76.0：显式 artifact 参数即可满足', () => {
  const error = artifactRequirementError({
    title: '评估检出率',
    acceptance: ['给出结论'],
    artifact: 'docs/seg/结论.md',
  });
  assert.equal(error, '');
});

test('1.76.0：没写 artifact 但 objective 里有具体文件路径 → 也算声明', () => {
  const error = artifactRequirementError({
    title: '核查规则覆盖',
    objective: '交付 docs/rule-check/结论.md：结论 + 关键数字 + 证据路径',
    acceptance: ['文件存在且含结论'],
  });
  assert.equal(error, '');
});

test('1.76.0：知识类任务既没 artifact 也没路径 → 拒绝，并给出两种补法', () => {
  const error = artifactRequirementError({
    title: '评估检出率',
    objective: '看看哪里漏检',
    acceptance: ['有一个结论'],
  });
  assert.notEqual(error, '');
  assert.ok(error.includes('知识类'), error);
  assert.ok(error.includes('artifact:'), error);
  assert.ok(error.includes('docs/'), error);
});

test('1.76.0：非知识类任务不产生错误（避免误伤正常建单）', () => {
  assert.equal(artifactRequirementError({ title: '修个 bug', acceptance: ['测试通过'] }), '');
});

test('1.76.0：declaredArtifactPath 只认带目录分隔的具体文件路径', () => {
  assert.equal(declaredArtifactPath({ objective: '写成 docs/a/结论.md' }), 'docs/a/结论.md');
  assert.equal(declaredArtifactPath({ objective: '随便写个结论' }), '', '没有具体路径不应算声明');
  assert.equal(declaredArtifactPath({ artifact: '  docs/b.md  ' }), 'docs/b.md', '显式参数会 trim');
});
