/**
 * 工作纪律（lib/discipline.js）的回归测试。
 *
 * 8.4.0：用户复盘 session-8ec2b056（多小组长 / 多子智能体共享工作区 + git）后，
 * 「同一文件只能一个写者」与「同一仓库同一时刻只能一个 agent 做 git 写操作」写进
 * 第 4 节正文与紧凑版。这里把"文本里真的有"钉住，避免以后改纪律时悄悄丢掉。
 *
 * 只测文本，不测运行时行为（纪律是提示词，运行时门禁在 guard.js）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { WORK_DISCIPLINE, WORK_DISCIPLINE_BRIEF } from '../lib/discipline.js';

/** 第 4 节正文（从 `## 4.` 到 `## 5.`）——只有这一节讲 git。 */
const WORKSPACE_GIT_SECTION = WORK_DISCIPLINE.slice(
  WORK_DISCIPLINE.indexOf('## 4.'),
  WORK_DISCIPLINE.indexOf('## 5.'),
);

test('工作纪律第 4 节：git 写操作唯一窗口与提交边界自检', () => {
  assert.ok(WORKSPACE_GIT_SECTION.length > 0, '第 4 节必须存在');
  for (const phrase of [
    'git 写操作同一时刻只有一个 agent',
    '任何** git 写操作',
    '提交窗口',
    '子智能体默认没有提交权',
    '逐路径',
    'git add -A',
    'git diff --cached --name-status',
    'git restore --staged',
    '不删 `.git/index.lock`',
  ]) {
    assert.ok(WORKSPACE_GIT_SECTION.includes(phrase), `第 4 节缺少：${phrase}`);
  }
});

test('工作纪律第 4 节：失败阶梯与共享文件唯一 owner', () => {
  for (const phrase of [
    '连续两次提交失败',
    '只做提交的专员',
    '先核对磁盘产物再提交',
    '唯一 owner',
    '不可写清单',
    '文件级唯一写者',
    '真串行',
  ]) {
    assert.ok(WORKSPACE_GIT_SECTION.includes(phrase), `第 4 节缺少：${phrase}`);
  }
});

test('工作纪律紧凑版：新增「同文件与 git 协作」动作级 bullet', () => {
  const bullet = WORK_DISCIPLINE_BRIEF.split('\n').find((line) => line.includes('**同文件与 git 协作**'));
  assert.ok(bullet, '紧凑版缺少「同文件与 git 协作」bullet');
  for (const phrase of [
    '同一文件同一时刻只有一个写者',
    '唯一 owner',
    '真串行',
    '同一仓库同一时刻只有一个 agent',
    '逐路径 add',
    '提交前核对暂存集',
    'restore --staged',
  ]) {
    assert.ok(bullet.includes(phrase), `紧凑版 bullet 缺少：${phrase}`);
  }
});

test('工作纪律第 4 节：外部并发写者（隔离索引 / 路径限定 / 不覆盖 / 不替别人补 tag）', () => {
  // 现场：同仓出现本 agent 树之外的写者，自行改了别的文件并提交推送 8.4.1。
  for (const phrase of ['外部并发写者', '隔离索引', '路径限定', '不覆盖', '不替别人补 tag', '停并上报']) {
    assert.ok(WORKSPACE_GIT_SECTION.includes(phrase), `第 4 节缺少：${phrase}`);
  }
});

test('工作纪律正文没有 Markdown 表格（文件头约束）', () => {
  const tableLines = WORK_DISCIPLINE.split('\n').filter((line) => line.trim().startsWith('|'));
  assert.equal(tableLines.length, 0, 'WORK_DISCIPLINE 不允许 Markdown 表格');
});

// ------------------------------------------- 9.0.0：登记册与监督器口径 ---

/** 9.0.0 新增的「任务状态只认登记册」一节（从 `## 2.9` 到 `## 3.`）。 */
const REGISTER_DISCIPLINE_SECTION = WORK_DISCIPLINE.slice(
  WORK_DISCIPLINE.indexOf('## 2.9'),
  WORK_DISCIPLINE.indexOf('## 3.'),
);

test('9.0.0：纪律正文含「任务状态只认登记册」（跨回合 / 压缩 / 重启）', () => {
  assert.ok(REGISTER_DISCIPLINE_SECTION.length > 0, '缺少 2.9 节');
  for (const phrase of [
    '任务登记册',
    '跨回合',
    '七态',
    '六态',
    '可回查证据',
    'Resume Brief',
    'legacy',
    '监督器',
    '不要自己编状态',
  ]) {
    assert.ok(REGISTER_DISCIPLINE_SECTION.includes(phrase), `2.9 节缺少：${phrase}`);
  }
  // done 的四道门禁必须在场（与协议同一口径，不能只在协议里写）。
  for (const phrase of ['全 `pass`', '可回查证据', '`running`', '依赖已完成']) {
    assert.ok(REGISTER_DISCIPLINE_SECTION.includes(phrase), `2.9 节缺完成门禁：${phrase}`);
  }
});

test('9.0.0：紧凑版新增「状态认登记册」动作级 bullet', () => {
  const bullet = WORK_DISCIPLINE_BRIEF.split('\n').find((line) => line.includes('**状态认登记册**'));
  assert.ok(bullet, '紧凑版缺少「状态认登记册」bullet');
  for (const phrase of ['commander_ticket_update', '七态', '不要凭记忆报状态', 'done', '监督器']) {
    assert.ok(bullet.includes(phrase), `紧凑版 bullet 缺少：${phrase}`);
  }
});

test('9.0.0：纪律里不再有已删除概念的残留（同步看板 / 停滞看门狗 / 计划镜像）', () => {
  for (const [label, text] of [['正文', WORK_DISCIPLINE], ['紧凑版', WORK_DISCIPLINE_BRIEF]]) {
    for (const concept of ['同步看板', '看板是权威', '计划镜像', '停滞看门狗', 'syncGuard', 'stallWatchdog', '三同步']) {
      assert.ok(!text.includes(concept), `${label} 仍残留已删概念：${concept}`);
    }
  }
});

test('9.0.0：派发通道纪律用「任务」而非旧「工单」措辞', () => {
  // 工具名仍是 commander_ticket_*，但对象叫"任务"——旧工单措辞会让模型以为还有另一套账本。
  assert.ok(!WORK_DISCIPLINE.includes('接管同一张工单'), '恢复阶梯应说"接管同一张任务"');
  assert.ok(WORK_DISCIPLINE.includes('接管同一张任务'), '恢复阶梯要写"接管同一张任务"');
});
