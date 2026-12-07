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

test('1.87.7：限额文案区分「活跃数」与「累计额度」口径', () => {
  // 标签：两个额度上限要写明「累计」。
  assert.ok(CLIENT.includes('小组长累计上限'), '小组长标签应写累计');
  assert.ok(CLIENT.includes('每位小组长的子智能体累计上限'), '子智能体标签应写累计');
  // 说明：活跃任务明确是活跃数；额度上限明确不是并发数。
  assert.ok(CLIENT.includes('按「活跃数」计'), '活跃任务说明要明确是活跃数');
  assert.ok(CLIENT.includes('是额度，不是并发数'), '额度上限要排除并发数语义');
  // 英文对称。
  assert.ok(CLIENT.includes('Team lead lifetime cap'), '英文标签要写 lifetime');
  assert.ok(CLIENT.includes('Subagents per lead lifetime cap'), '英文子智能体标签要写 lifetime');
  assert.ok(CLIENT.includes('an ACTIVE count, not a budget'), '英文活跃任务说明');
  assert.ok(CLIENT.includes('LIFETIME BUDGETS (0-64) per session'), '英文额度说明（含新范围）');
  assert.ok(!CLIENT.includes('结束或解散'), '不得再暗示存在「解散」动作');
});

test('1.89.0：额度口径 = 本会话累计创建，结束不归还（用户 2026-12-07 指定）', () => {
  assert.ok(CLIENT.includes('本会话累计创建的额度'), '要写清额度按累计创建计');
  assert.ok(CLIENT.includes('下级结束（跑完）也不归还'), '要写清结束不归还');
  assert.ok(CLIENT.includes('跨重启保留'), '要说明额度持久（重启不清零）');
  assert.ok(CLIENT.includes('小组长累计上限'), '标签要写累计');
  assert.ok(CLIENT.includes('每位小组长的子智能体累计上限'), '子智能体标签要写累计');
  assert.ok(!CLIENT.includes('名额随下级自然结束自动释放'), '不得再说自动释放');
  assert.ok(!CLIENT.includes('**累计创建**'), 'UI 提示是纯文本，不能带 markdown 星号');
  // 英文对称
  assert.ok(CLIENT.includes('LIFETIME BUDGETS (0-64) per session'), '英文要写 lifetime budget 与新范围');
  assert.ok(CLIENT.includes('does NOT refund the slot'), '英文要写结束不归还');
  assert.ok(CLIENT.includes('Team lead lifetime cap'), '英文标签要写 lifetime');
});

test('1.91.2：设置页标题为「指挥官模式设置」，页内仍是限额/模板两张卡片', () => {
  // 用户 2026-12-07：「设置页标题，应该改成指挥官模式设置」。
  // 页面名字不再叫「专家模板」——「专家模板」是页内的小节名。
  assert.ok(CLIENT.includes("title: '指挥官模式设置'"), '中文标题应为「指挥官模式设置」');
  assert.ok(CLIENT.includes("title: 'Commander mode settings'"), '英文标题同步');
  assert.ok(!CLIENT.includes('指挥者专家名册'), '不得残留旧标题');
  assert.ok(!CLIENT.includes('恢复预置名册'), '按钮文案同步改为「恢复预置模板」');
  assert.ok(!CLIENT.includes("title: '指挥者专家模板'"), '页面标题不再叫「指挥者专家模板」');
  assert.ok(CLIENT.includes('rosterSectionTitle'), '模板区需要独立小节标题');
  assert.ok(CLIENT.includes("rosterSectionTitle: '专家模板'"), '中文小节标题');
  // 界面：内容限宽 + 分区卡片 + 数字输入不拉伸。
  for (const key of ['page:', 'section:', 'sectionHead:', 'sectionTitle:', 'numericControl:']) {
    assert.ok(CLIENT.includes(key), `样式应包含 ${key}`);
  }
  assert.ok(CLIENT.includes('styles.numericControl'), '数字输入应套用限宽样式');
  // locale/*.json 的 settings 段是设置页头部的另一份词典（与 client 词典同键维护），必须同步改名。
  const zhLocale = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale/zh.json'), 'utf8'));
  const enLocale = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale/en.json'), 'utf8'));
  assert.equal(zhLocale.settings.title, '指挥官模式设置', 'locale/zh.json 的 settings.title 必须同步');
  assert.equal(enLocale.settings.title, 'Commander mode settings', 'locale/en.json 同步');
  assert.equal(zhLocale.settings.rosterSectionTitle, '专家模板', '新小节标题两套词典同键');
  assert.equal(enLocale.settings.rosterSectionTitle, 'Specialist templates');
  for (const dict of [zhLocale.settings, enLocale.settings]) {
    for (const [key, value] of Object.entries(dict)) {
      assert.ok(!String(value).includes('名册') && !String(value).includes('roster'), `${key} 不得残留旧名`);
    }
  }
  assert.equal(zhLocale.meta.title, '指挥者模式', '插件卡片标题是模式名，不改');
});

test('1.91.0：设置页刷新必须重新读限额（不能一直显示 fallback）', () => {
  // 2026-12-07 现场：页面显示 8（客户端 fallback）、门禁实际 16（包内 patch 写死）。
  // 根因之一：refreshFromHost 只刷新名册，不刷新 limits。
  const refresh = CLIENT.slice(CLIENT.indexOf('refreshFromHost() {'), CLIENT.indexOf('refreshFromHost() {') + 800);
  assert.ok(refresh.includes('readLimits('), 'refreshFromHost 必须重读限额');
  assert.ok(refresh.includes('storedLimits'), '刷新时必须更新 storedLimits');
  // 范围：两个累计额度 0–64，活跃任务 0–16。
  assert.ok(CLIENT.includes("field: 'maxTeammates', labelKey: 'limitMaxTeammates', hintKey: 'limitMaxTeammatesHint', min: 0, max: 64"), 'maxTeammates 范围应为 0–64');
  assert.ok(CLIENT.includes("field: 'maxFanoutPerLead', labelKey: 'limitMaxFanout', hintKey: 'limitMaxFanoutHint', min: 0, max: 64"), 'maxFanoutPerLead 范围应为 0–64');
  assert.ok(CLIENT.includes("field: 'maxActiveTasks', labelKey: 'limitMaxActiveTasks', hintKey: 'limitMaxActiveTasksHint', min: 0, max: 16"), 'maxActiveTasks 仍为 0–16');
});

test('1.87.0：限额也参与脏判断（只改额度时"保存"按钮不能是灰的）', () => {
  assert.ok(CLIENT.includes('limitsDirty'), 'recomputeDirty 应把限额算进去');
});

test('1.87.0：放弃草稿会还原限额', () => {
  assert.ok(CLIENT.includes('this.limits = Object.assign({}, this.storedLimits);'), 'discard 应还原 limits');
});
