/**
 * 1.87.0：设置页的「限额」区块——三个数值都要能配。
 *
 * 用户 2026-12-04：
 *
 * > 活跃任务是 8，小组长上限是 16，每个小组长下面的子智能体是 16
 * > 这些都要可以设置
 *
 * 三个字段都是 Host `Config` 里的 **volatile 标量**（只有 volatile 才能被设置页读写）：
 * `maxActiveTasks` / `maxLeads` / `maxSubagentsPerLead`。
 * 本插件用 `configure({ auto: false })` 关掉自动生成页（名册是 array-of-objects），
 * 所以这三个标量也要在自绘卡片里画出来——它们由 `LIMIT_FIELDS` 声明、`state.limitSpecs` 渲染。
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

import { Config } from '../lib/config.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLIENT = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');

test('1.87.0：设置页声明了三个限额字段', () => {
  for (const field of ['maxActiveTasks', 'maxTeammates', 'maxFanoutPerLead']) {
    assert.ok(CLIENT.includes(`field: '${field}'`), `LIMIT_FIELDS 应声明 ${field}`);
  }
});

test('1.87.1：三个字段在 Host Config 里都是 volatile（否则设置页存不进去）', () => {
  // 直接读 schema 的 meta，别用正则扫源码——`.max(32)` 这类括号会让正则提前截断（踩过一次）。
  for (const field of ['maxActiveTasks', 'maxTeammates', 'maxFanoutPerLead']) {
    assert.equal(Config.dict[field]?.meta?.volatile, true, `${field} 必须是 volatile`);
  }
});

test('1.87.0：限额区块有中文与英文文案（不能只写一边）', () => {
  for (const key of ['limitsTitle', 'limitsIntro', 'limitMaxActiveTasks', 'limitMaxTeammates', 'limitMaxFanout', 'invalidLimits']) {
    const hits = CLIENT.split(`${key}:`).length - 1;
    assert.ok(hits >= 2, `${key} 应同时出现在 zh 与 en 词典里（当前 ${hits} 处）`);
  }
});

test('1.87.0：保存时会把三个限额写回 Host（scope.set）', () => {
  // 保存路径必须显式 set 每个字段，否则 UI 上改了也不会落盘。
  assert.ok(CLIENT.includes('await this.scope.set(spec.field, parsedLimits[spec.field])'), '应逐字段写回');
  assert.ok(CLIENT.includes('parseLimits(this.limits)'), '保存前应校验');
});

test('1.87.7：限额文案区分「活跃数」与「总量」口径（用户 2026-12-07 指出）', () => {
  // 标签：两个总量上限都要写明「总量」。
  assert.ok(CLIENT.includes('小组长总量上限'), '小组长标签应写总量');
  assert.ok(CLIENT.includes('每位小组长的子智能体总量上限'), '子智能体标签应写总量');
  // 说明：两个总量上限都要排除「正在跑回合」语义；活跃任务要明确是活跃数。
  assert.ok(CLIENT.includes('不是「正在跑回合」的数量'), '中文说明要排除活跃数语义');
  assert.ok(CLIENT.includes('按「活跃数」计'), '活跃任务说明要明确是活跃数');
  // 英文对称。
  assert.ok(CLIENT.includes('Team lead total cap'), '英文标签要写 total');
  assert.ok(CLIENT.includes('Subagents per lead total cap'), '英文子智能体标签要写 total');
  assert.ok(CLIENT.includes('not "currently running a turn"'), '英文说明要排除活跃数语义');
  assert.ok(CLIENT.includes('an ACTIVE count, not a total'), '英文活跃任务说明');
});

test('1.87.9：名额释放口径——自动回收，且不存在「解散」操作', () => {
  // 运行时事实（dsh-subagent manager）：本地子代理跑完且收件箱无待办 → settle → dispose → 名额释放。
  // interrupt_agent 只取消当前回合（官方描述：可稍后 send_message 继续），不是「解散」。
  assert.ok(CLIENT.includes('名额随下级自然结束自动释放'), '要写清名额是自动释放的');
  assert.ok(CLIENT.includes('运行时会销毁它'), '要写清回收发生在运行时');
  assert.ok(CLIENT.includes('没有单独的「解散」操作'), '要明确不存在「解散」操作');
  assert.ok(!CLIENT.includes('结束或解散'), '不得再暗示存在「解散」动作');
  assert.ok(!CLIENT.includes('**自然结束**'), 'UI 提示是纯文本，不能带 markdown 星号');
  assert.ok(CLIENT.includes('The runtime reclaims'), '英文说明也要写自动回收');
  assert.ok(CLIENT.includes('no separate "dismiss" action'), '英文要明确没有 dismiss');
});

test('1.87.0：限额也参与脏判断（只改额度时"保存"按钮不能是灰的）', () => {
  assert.ok(CLIENT.includes('limitsDirty'), 'recomputeDirty 应把限额算进去');
});

test('1.87.0：放弃草稿会还原限额', () => {
  assert.ok(CLIENT.includes('this.limits = Object.assign({}, this.storedLimits);'), 'discard 应还原 limits');
});
