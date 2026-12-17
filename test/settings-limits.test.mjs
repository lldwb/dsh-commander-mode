/**
 * 设置页「限额」区块的静态门禁（1.87.0 起；3.1.0 重写）。
 *
 * ## 历史
 *
 * 用户 2026-12-04：「活跃任务是 8，小组长上限是 16，每个小组长下面的子智能体是 16，
 * 这些都要可以设置」。当时三个字段都是 Host `Config` 的 volatile 标量，由自绘卡片的
 * `LIMIT_FIELDS` 声明、`state.limitSpecs` 渲染（本插件用 `configure({ auto: false })`
 * 关掉了自动生成页）。
 *
 * ## 3.1.0 的三处变化
 *
 * 1. **删掉 `maxActiveTasks`**：3.0.0 移除自建任务系统后 schema 里已经没有它，
 *    `resolveConfig` 也不读——界面上留着等于让用户配一个永远不生效的开关（幽灵配置）。
 * 2. 默认值：`maxTeammates` 8 → **16**、`maxFanoutPerLead` 4 → **6**。
 * 3. 新增 `runtimeContextBudget`（每轮注入上下文的字符预算，默认 1500，0 = 不限）。
 *
 * 本文件只查**静态形状**（字段声明、范围、文案双语、locale 与 client 词典不漂移）。
 * 运行时语义在 `test/config.test.mjs` / `context-budget.test.mjs`。
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

import { Config } from '../lib/config.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLIENT = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');

/** 当前设置页应该有的限额字段（顺序即渲染顺序）。 */
const LIMIT_FIELDS = ['maxTeammates', 'maxFanoutPerLead', 'runtimeContextBudget'];

test('3.1.0：设置页声明了限额字段，且不再有 maxActiveTasks', () => {
  for (const field of LIMIT_FIELDS) {
    assert.ok(CLIENT.includes(`field: '${field}'`), `LIMIT_FIELDS 应声明 ${field}`);
  }
  assert.equal(
    CLIENT.includes("field: 'maxActiveTasks'"),
    false,
    'maxActiveTasks 是死字段（schema 已删、resolveConfig 不读），不许留在设置页',
  );
});

test('3.1.0：限额区块有中文与英文文案（不能只写一边）', () => {
  for (const key of ['limitsTitle', 'limitsIntro', 'limitMaxTeammates', 'limitMaxFanout', 'limitRuntimeContextBudget', 'invalidLimits']) {
    const hits = CLIENT.split(`${key}:`).length - 1;
    assert.ok(hits >= 2, `${key} 应同时出现在 zh 与 en 词典里（当前 ${hits} 处）`);
  }
  // 已删字段的文案也要一起走（否则词典里留下没人用的键）。
  for (const key of ['limitMaxActiveTasks', 'limitMaxActiveTasksHint']) {
    assert.equal(CLIENT.includes(`${key}:`), false, `${key} 应随字段一起删除`);
  }
});

test('3.1.0：保存时会把每个限额写回 Host（scope.set）', () => {
  // 保存路径必须显式 set 每个字段，否则 UI 上改了也不会落盘。
  assert.ok(CLIENT.includes('await this.scope.set(spec.field, parsedLimits[spec.field])'), '应逐字段写回');
  assert.ok(CLIENT.includes('parseLimits(this.limits)'), '保存前应校验');
});

test('3.1.0：限额文案写清「累计额度」口径与「防失控兜底」定位', () => {
  // 标签：两个额度上限要写明「累计」。
  assert.ok(CLIENT.includes('小组长累计上限'), '小组长标签应写累计');
  assert.ok(CLIENT.includes('每位小组长的子智能体累计上限'), '子智能体标签应写累计');
  // intro 一句话说清口径 + 定位（它是兜底，不是上下文优化手段）。
  assert.ok(CLIENT.includes('累计额度只增不减'), '额度上限要明确是累计口径');
  assert.ok(CLIENT.includes('防失控的兜底'), '要写清这是兜底，不是上下文优化手段');
  // 英文对称。
  assert.ok(CLIENT.includes('Team lead lifetime cap'), '英文标签要写 lifetime');
  assert.ok(CLIENT.includes('Subagents per lead lifetime cap'), '英文子智能体标签要写 lifetime');
  assert.ok(CLIENT.includes('lifetime caps never free up'), '英文额度说明');
  assert.ok(CLIENT.includes('runaway guard'), '英文要写 runaway guard');
  // 已废弃的语义（3.0.0 删掉的"解 散"动作）不许回来。
  assert.equal(CLIENT.includes('结束或解散'), false, '不得再暗示存在「解散」动作');
});

test('3.1.0：额度口径 = 本会话累计创建，结束不归还、重启不丢（精简后仍写明）', () => {
  assert.ok(CLIENT.includes('下级结束也不归还'), '要写清结束不归还');
  assert.ok(CLIENT.includes('跨重启保留'), '要说明额度持久（重启不清零）');
  assert.ok(CLIENT.includes('本会话累计可创建的小组长数'), '小组长提示要写累计创建');
  assert.ok(CLIENT.includes('累计可派出的子智能体数'), '子智能体提示要写累计创建');
  assert.equal(CLIENT.includes('名额随下级自然结束自动释放'), false, '不得再说自动释放');
  assert.equal(CLIENT.includes('**累计创建**'), false, 'UI 提示是纯文本，不能带 markdown 星号');
  // 3.1.0 新默认值要写在提示里（用户据此判断要不要改）。
  assert.ok(CLIENT.includes('默认 16'), '小组长提示要写新默认 16');
  assert.ok(CLIENT.includes('默认 6'), '子智能体提示要写新默认 6');
  // 英文对称
  assert.ok(CLIENT.includes('Team leads this session may create in total'), '英文要写累计创建与新范围');
  assert.ok(CLIENT.includes('used up, reuse existing members'), '英文要写用完只能复用');
});

test('3.1.0：上下文预算字段的范围与默认值写对（0–20000，默认 1500，0 = 不限）', () => {
  assert.ok(
    CLIENT.includes("field: 'runtimeContextBudget', labelKey: 'limitRuntimeContextBudget', hintKey: 'limitRuntimeContextBudgetHint', min: 0, max: 20_000, fallback: 1_500"),
    'runtimeContextBudget 必须是 0–20000、fallback 1500',
  );
  assert.ok(CLIENT.includes('每轮注入上下文的硬上限'), '中文提示要写清它是每轮注入的硬上限');
  assert.ok(CLIENT.includes('超预算的明细会被一行摘要替代'), '要写清超预算怎么办');
  assert.ok(CLIENT.includes('0 = 不限'), '要写 0 = 不限');
});

test('1.92.0：locale 的 settings 词典必须与 client.js 内置词典逐字一致（防漂移门禁）', () => {
  // 同一个设置页有两份词典：client.js 里 `ctx.locale.register(NS, { zh, en })` 注册的那份
  // （真正运行时用），以及 locale/*.json 的 settings 段（头部元信息/回落用）。
  // 两份各写一遍是刻意的（locale 文件要给宿主读），但**值必须一致**——1.92.0 之前 en 已经悄悄
  // 漂移了 4 个键（intro / savingFailed / savedHint / unavailable），用户切英文就会看到旧文案。
  // 判据：locale 里每个值都必须逐字出现在 client.js 源码里。
  for (const file of ['locale/zh.json', 'locale/en.json']) {
    const dict = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')).settings;
    const missing = Object.entries(dict)
      .filter(([, value]) => !CLIENT.includes(value))
      .map(([key]) => key);
    assert.deepEqual(missing, [], `${file} 里这些键的文案与 client.js 词典不一致：${missing.join(', ')}`);
  }
});

test('设置页标题为「指挥官模式设置」，页内为限额 / 任务预设职位 / 任务预设团队编制', () => {
  // 用户 2026-12-07：「设置页标题，应该改成指挥官模式设置」。
  // 页面名字不再叫「专家模板」——「专家模板」是页内的小节名。
  assert.ok(CLIENT.includes("title: '指挥官模式设置'"), '中文标题应为「指挥官模式设置」');
  assert.ok(CLIENT.includes("title: 'Commander mode settings'"), '英文标题同步');
  assert.equal(CLIENT.includes('指挥者专家名册'), false, '不得残留旧标题');
  assert.equal(CLIENT.includes('恢复预置名册'), false, '按钮文案同步改为「恢复预置任务预设」');
  assert.equal(CLIENT.includes("title: '指挥者专家模板'"), false, '页面标题不再叫「指挥者专家模板」');
  assert.ok(CLIENT.includes('roleSectionTitle'), '职位区需要独立小节标题');
  assert.ok(CLIENT.includes("roleSectionTitle: '任务预设职位'"), '职位小节标题');
  assert.ok(CLIENT.includes("teamSectionTitle: '任务预设团队编制'"), '团队编制小节标题');
  assert.equal(CLIENT.includes('专家模板'), false, '旧「专家模板」名称必须清理');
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
  assert.equal(zhLocale.settings.roleSectionTitle, '任务预设职位', '职位小节标题两套词典同键');
  assert.equal(enLocale.settings.roleSectionTitle, 'Task preset positions');
  assert.equal(zhLocale.settings.teamSectionTitle, '任务预设团队编制');
  assert.equal(enLocale.settings.teamSectionTitle, 'Task preset team lineups');
  // 5.2 职位库 + 团队编制语义：岗位层级/负责人岗位/成员岗位文案。
  assert.ok(CLIENT.includes("fieldKind: '岗位层级'"), '岗位层级标签');
  assert.ok(CLIENT.includes("kindLead: '负责人岗位'"), '负责人岗位标签');
  assert.ok(CLIENT.includes("kindSubagent: '成员岗位'"), '成员岗位标签');
  assert.ok(CLIENT.includes("fieldLead: '负责人岗位'"), '团队负责人字段');
  assert.ok(CLIENT.includes("fieldSubagents: '成员岗位（可多选）'"), '团队成员字段');
  assert.ok(CLIENT.includes('同一职位可跨团队复用'), '文案要说明职位可跨团队复用');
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
  // 范围与默认值：两个累计额度 0–64（默认 16 / 6），上下文预算 0–20000（默认 1500）。
  assert.ok(CLIENT.includes("field: 'maxTeammates', labelKey: 'limitMaxTeammates', hintKey: 'limitMaxTeammatesHint', min: 0, max: 64, fallback: 16"), 'maxTeammates 范围 0–64、默认 16');
  assert.ok(CLIENT.includes("field: 'maxFanoutPerLead', labelKey: 'limitMaxFanout', hintKey: 'limitMaxFanoutHint', min: 0, max: 64, fallback: 6"), 'maxFanoutPerLead 范围 0–64、默认 6');
});

test('1.87.0：限额也参与脏判断（只改额度时"保存"按钮不能是灰的）', () => {
  assert.ok(CLIENT.includes('limitsDirty'), 'recomputeDirty 应把限额算进去');
});

test('1.87.0：放弃草稿会还原限额', () => {
  assert.ok(CLIENT.includes('this.limits = Object.assign({}, this.storedLimits);'), 'discard 应还原 limits');
});
