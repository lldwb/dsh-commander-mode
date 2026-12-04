/**
 * 1.87.0：设置页的「并发限额」区块——三个数值都要能配。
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

const ROOT = path.resolve(import.meta.dirname, '..');
const CLIENT = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');
const CONFIG = fs.readFileSync(path.join(ROOT, 'lib', 'config.js'), 'utf8');

test('1.87.0：设置页声明了三个限额字段', () => {
  for (const field of ['maxActiveTasks', 'maxLeads', 'maxSubagentsPerLead']) {
    assert.ok(CLIENT.includes(`field: '${field}'`), `LIMIT_FIELDS 应声明 ${field}`);
  }
});

test('1.87.0：三个字段在 Host Config 里都是 volatile（否则设置页存不进去）', () => {
  for (const field of ['maxActiveTasks', 'maxLeads', 'maxSubagentsPerLead']) {
    const pattern = new RegExp(`${field}: z\\.number\\([^)]*\\)[^,]*\\.volatile\\(\\)`, 'u');
    assert.ok(pattern.test(CONFIG), `${field} 必须是 volatile`);
  }
});

test('1.87.0：限额区块有中文与英文文案（不能只写一边）', () => {
  for (const key of ['limitsTitle', 'limitsIntro', 'limitMaxActiveTasks', 'limitMaxLeads', 'limitMaxSubagentsPerLead', 'invalidLimits']) {
    const hits = CLIENT.split(`${key}:`).length - 1;
    assert.ok(hits >= 2, `${key} 应同时出现在 zh 与 en 词典里（当前 ${hits} 处）`);
  }
});

test('1.87.0：保存时会把三个限额写回 Host（scope.set）', () => {
  // 保存路径必须显式 set 每个字段，否则 UI 上改了也不会落盘。
  assert.ok(CLIENT.includes('await this.scope.set(spec.field, parsedLimits[spec.field])'), '应逐字段写回');
  assert.ok(CLIENT.includes('parseLimits(this.limits)'), '保存前应校验');
});

test('1.87.0：限额也参与脏判断（只改额度时"保存"按钮不能是灰的）', () => {
  assert.ok(CLIENT.includes('limitsDirty'), 'recomputeDirty 应把限额算进去');
});

test('1.87.0：放弃草稿会还原限额', () => {
  assert.ok(CLIENT.includes('this.limits = Object.assign({}, this.storedLimits);'), 'discard 应还原 limits');
});
