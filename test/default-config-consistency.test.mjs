/**
 * 1.86.0：包内 `cordis.patch.yml` **不得显式写 `maxActiveTasks`**。
 *
 * ## 现场（用户连续两次问）
 *
 * 2026-12-03：「为什么会有如下限制，指挥官模式插件的限制不是放开了吗？」
 * 2026-12-04（截图）：
 *
 * > Error: 任务 `t-1253` 还不能派发：1. 本会话已有 4 张**在跑**的任务（上限 4）…
 * > 为什么还会有 4 个的限制
 *
 * ## 根因
 *
 * `lib/config.js` 里 `maxActiveTasks` 的默认值是 **8**（1.68.0 起），
 * 但**包内 bundle patch 里显式写着 `maxActiveTasks: 4`** —— 显式配置覆盖代码默认值，
 * 所以运行期一直是 4。而协议/CHANGELOG 说的是 8，两处数字不一致，必然误导。
 *
 * 修法：删掉包内那行显式配置，**只保留代码默认值这一个事实源**。
 * 想收紧/放开就写到 **profile 层**（那是用户自己的决定，不会和包默认值混淆）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PATCH = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8');

test('1.86.0 / 1.91.0：包内 patch 不写任何限额键（避免覆盖代码默认值）', () => {
  // 允许出现在注释里（说明为什么要这么写），但不允许是 YAML 键。
  // 1.91.0：从只查 maxActiveTasks 扩到三个——`maxTeammates: 16` 是同一个坑：
  // 包内写死会覆盖 schema 默认值，导致「设置页显示 8、门禁实际 16」。
  for (const key of ['maxActiveTasks', 'maxTeammates', 'maxFanoutPerLead']) {
    const keyLine = new RegExp(`^\\s*${key}\\s*:`, 'm').test(PATCH);
    assert.equal(keyLine, false, `包内不应再写 ${key}: N —— 它会覆盖 lib/config.js 的默认值`);
  }
});

test('1.86.0：注释里写明"故意不写"以及历史原因（防止后来者又加回去）', () => {
  assert.ok(PATCH.includes('故意不写'), '应有明确说明');
  assert.ok(PATCH.includes('maxActiveTasks'), '应提到该键名');
});
