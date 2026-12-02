/**
 * 1.69.0：任务书必须写「最小可交付产物」。
 *
 * 现场（8ec2b056，133 个子会话 / 46639 事件）：
 * - 执行者**普遍**是「准备充分、最后一步落产物时停住」；
 * - 统计上不是失败：**395 次 completed**，只有 22 interrupted + 17 aborted；
 * - 同一批任务反复换人：簇级去重 3 任、10 张图 md 2 任、农场跑批 2 任、应用接入 2 任；
 * - 共同形状：**先写全套脚本 → 跑批 → 卡住 → 换人重来**。
 *
 * 所以判据落到「任务书有没有要求最小可交付产物」上：命中只**提示**，不拒绝派发。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { minimalDeliveryGap } from '../lib/dispatch-gate.js';

test('1.69.0：重交付任务书没写最小交付物 → 给出补法', () => {
  const gap = minimalDeliveryGap('批量把 10 张图转成 md，逐张处理完再汇报。');
  assert.ok(gap !== undefined, '应当命中');
  assert.ok(gap.hint.includes('最小可交付产物'), gap.hint);
  assert.ok(gap.hint.includes('ssh_job'), '要给出长跑用后台的可执行做法');
});

test('1.69.0：写了最小交付物/后台策略 → 不打扰', () => {
  for (const brief of [
    '批量把 10 张图转成 md；**先交第一张**，确认格式后再跑其余。',
    '全量跑批，用 ssh_job 起后台，再按日志增量汇报。',
    '逐个复核这 47 项；先报一个数字（不一致项数），再展开细节。',
    '批量导入；分三批，每批完成后回报。',
  ]) {
    assert.equal(minimalDeliveryGap(brief), undefined, brief);
  }
});

test('1.69.0：普通任务（非重交付）不产生提示', () => {
  for (const brief of ['修一下这个空指针。', '读一下这个文件，告诉我它做什么。', '']) {
    assert.equal(minimalDeliveryGap(brief), undefined, brief);
  }
});

test('1.69.0：非字符串输入不抛错（守门函数必须皮实）', () => {
  for (const value of [undefined, null, 42, {}, []]) {
    assert.equal(minimalDeliveryGap(value), undefined);
  }
});
