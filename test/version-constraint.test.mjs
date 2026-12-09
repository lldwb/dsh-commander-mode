/**
 * 版本约束（1.96.2）的文本测试。
 *
 * 要求（用户 2026-12-09）：指挥官对版本的约束与插件开发插件（dsh-plugin-devkit）的
 * 插件版本约定对齐——项目自身规范优先；没有额外要求时按 devkit《工作区约定》§2 的
 * 档位编码（补丁 / 功能改造 / 整体变化），升版与改动同一次提交，发版打 v<version> tag。
 *
 * 只测文本，不测运行时行为：这些规则是提示词，运行时没有对应的代码门禁。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { COMMANDER_CONVENTIONS_MEMO } from '../lib/attention-surface.js';
import { WORK_DISCIPLINE, WORK_DISCIPLINE_BRIEF } from '../lib/discipline.js';
import { COMMANDER_PROTOCOL, renderCommanderSection } from '../lib/protocol.js';
import { WORKFLOW_PROTOCOL } from '../lib/workflow.js';

/** 工作纪律第 4 节正文（从 `## 4.` 到 `## 5.`）——git 与版本约束都在这一节。 */
const GIT_SECTION = WORK_DISCIPLINE.slice(
  WORK_DISCIPLINE.indexOf('## 4.'),
  WORK_DISCIPLINE.indexOf('## 5.'),
);

test('版本约束：项目自身规范优先，没有额外要求时按 dsh-plugin-devkit 的插件版本约定', () => {
  for (const phrase of [
    '版本号（项目规范优先）',
    '项目自身',
    'dsh-plugin-devkit',
    '补丁档',
    '功能改造档',
    '整体变化档',
    '同一次提交',
    '不新增工具或组件',
    '用户必须改配置或重装',
    '0.0.1',
    'v<version>',
  ]) {
    assert.ok(GIT_SECTION.includes(phrase), `工作纪律第 4 节缺少版本约束：${phrase}`);
  }
});

test('版本约束进紧凑版：每轮可见的一句', () => {
  const bullet = WORK_DISCIPLINE_BRIEF.split('\n').find((line) => line.includes('**版本号**'));
  assert.ok(bullet, '紧凑版缺少「版本号」bullet');
  for (const phrase of ['项目自身规范优先', 'dsh-plugin-devkit', '补丁 / 功能改造 / 整体变化', '同一次提交', 'v<version>']) {
    assert.ok(bullet.includes(phrase), `紧凑版版本 bullet 缺少：${phrase}`);
  }
});

test('长文与六段工作流不再要求「版本号可分开」', () => {
  assert.ok(!WORK_DISCIPLINE.includes('版本号可分开'), '工作纪律长文仍有旧措辞');
  assert.ok(!COMMANDER_PROTOCOL.includes('版本号可分开'), '协议长文仍有旧措辞');
  assert.ok(!WORKFLOW_PROTOCOL.includes('版本号可分开'), '六段工作流仍有旧措辞');
  assert.ok(!COMMANDER_PROTOCOL.includes('新能力走中版本'), '协议长文仍有旧的中版本口径');
});

test('协议 section 明确：版本号与对应改动同一次提交（项目另有规范除外）', () => {
  const section = renderCommanderSection({});
  assert.ok(section.includes('版本号与对应改动同一次提交'), 'section 缺少同一次提交要求');
  assert.ok(section.includes('项目另有规范除外'), 'section 缺少项目规范优先的例外');
});

test('注意力面备忘写清版本口径（项目规范优先 → devkit 档位）', () => {
  for (const phrase of ['版本号', '项目自身规范优先', 'dsh-plugin-devkit', '补丁', '功能改造', '整体变化', '同一次提交', 'v<version>']) {
    assert.ok(COMMANDER_CONVENTIONS_MEMO.includes(phrase), `备忘缺少：${phrase}`);
  }
  assert.ok(!COMMANDER_CONVENTIONS_MEMO.includes('{{'), '备忘不能出现 prompt 变量语法');
});

test('纪律长文不再把规则渲染成 [object Object]（1.32.0 即重编号前的 9.1.0，两条规则曾被序列化成对象）', () => {
  assert.ok(!WORK_DISCIPLINE.includes('[object Object]'), '长文仍有 [object Object]');
  for (const phrase of ['最后一段当场做完', '同区域串行、换人先接管']) {
    assert.ok(WORK_DISCIPLINE.includes(phrase), `长文缺少被吞掉的规则：${phrase}`);
  }
});
