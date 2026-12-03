/**
 * 1.77.0：规范类要落盘 + 自动归纳「用户反复提醒」。
 *
 * 用户要求：「涉及规范、要求、规则之类的也需要落盘，并且自己总结归纳一些规范，
 * 尤其是出现用户反复提醒的。」
 *
 * 现场（本工作区反复发生）：同一句要求（「要落盘」「不要并行等」「每回合只推进一件」）
 * 在不同会话里被用户说了很多遍——因为它只留在对话里，下一个会话读不到，于是同一个坑反复踩。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { artifactRequirementError, isKnowledgeTask } from '../lib/artifact-requirement.js';
import {
  detectRepeatedReminders,
  isNormTask,
  normalizeReminder,
  renderNormsDigest,
} from '../lib/norms.js';

test('1.77.0：规范类关键词算「需要落盘」的任务', () => {
  for (const title of ['整理插件开发规范', '把要求写成文档', '定一份提交规则', '梳理团队约定']) {
    assert.equal(isKnowledgeTask({ title }), true, title);
    assert.equal(isNormTask(title), true, title);
  }
});

test('1.77.0：规范类任务没声明落盘路径 → 建单被拒（与知识类同一道闸）', () => {
  const error = artifactRequirementError({
    title: '整理插件开发规范',
    acceptance: ['有一份规范文件'],
  });
  assert.notEqual(error, '');
  assert.ok(error.includes('知识类'), error);
});

test('1.77.0：规范类任务声明了路径 → 放行', () => {
  assert.equal(artifactRequirementError({
    title: '整理插件开发规范',
    artifact: 'docs/规范/插件开发.md',
    acceptance: ['文件存在'],
  }), '');
});

test('1.77.0：归一化掉标点与空白，便于识别「同一句话说了很多遍」', () => {
  const a = normalizeReminder('这个要落盘！');
  const b = normalizeReminder('这个要落盘。');
  const c = normalizeReminder('  这个 要落盘  ');
  assert.equal(a, b);
  assert.equal(a, c);
});

test('1.77.0：同一句提醒出现 2 次以上 → 检出为「反复提醒」', () => {
  const repeated = detectRepeatedReminders([
    { text: '规范要落盘', at: 1 },
    { text: '别用 wait_agent', at: 2 },
    { text: '规范要落盘。', at: 3 },
    { text: '别用 wait_agent！', at: 4 },
  ]);
  assert.equal(repeated.length, 2);
  assert.equal(repeated[0].count, 2);
});

test('1.77.0：只说一次 → 不提示（避免把随口一句当规范）', () => {
  const repeated = detectRepeatedReminders([
    { text: '规范要落盘', at: 1 },
    { text: '别用 wait_agent', at: 2 },
  ]);
  assert.deepEqual(repeated, []);
});

test('1.77.0：太短的消息不参与（「好的」「继续」没有归纳价值）', () => {
  const repeated = detectRepeatedReminders([
    { text: '好的', at: 1 },
    { text: '好的', at: 2 },
    { text: '好的', at: 3 },
  ]);
  assert.deepEqual(repeated, []);
});

test('1.77.0：提示里给出落盘路径与「怎么判定违规」的要求', () => {
  const digest = renderNormsDigest([{ text: '规范要落盘', count: 3 }]);
  assert.ok(digest.includes('你已提醒 3 次'), digest);
  assert.ok(digest.includes('docs/规范/'), digest);
  assert.ok(digest.includes('为什么'), digest);
  assert.ok(digest.includes('判定违规'), digest);
});

test('1.77.0：没有重复提醒时不产生提示（不制造噪声）', () => {
  assert.equal(renderNormsDigest([]), '');
});
