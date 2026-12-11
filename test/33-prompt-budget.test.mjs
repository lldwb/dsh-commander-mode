/**
 * **常驻提示词预算门禁**（1.99.18）。
 *
 * ## 为什么需要
 *
 * 用户给的教程（土豆姐提示词，第 5 招）原话：**「代码库里绝大多数写给 AI 看的纯文字规则都是累赘，
 * 规则越长越拖累模型发挥」**，并给了纠错金字塔：改架构 > 类型检查/自动测试 > 实证验收 >
 * **文字规则（倒数第二）** > 人工肉眼看。
 *
 * 这条对我们的直接约束是：`renderCommanderSection()` 是**每轮请求都注入**的那份协议，
 * 它只增不减就会单调膨胀。1.99.17 加三条沟通规则时，同轮删掉了约 160 字符与新规则重复的旧表述，
 * 净增只有 161 字符（+0.75%）——但**这件事没有任何机制保证下一次也会这么做**。
 *
 * 所以这里给总量上一道闸：**想加规则，就得先在同一轮删掉等价的冗余**，否则测试红。
 *
 * ## 预算怎么上调（不许随手改）
 *
 * 上调 `SECTION_BUDGET` 时必须满足三件事，缺一不可：
 * 1. 在 CHANGELOG 里写明**这次加的是什么、为什么必须加**；
 * 2. 写明**同轮删掉了哪些**（净增要记账，不是"只加不删"）；
 * 3. 证明**能程序化的部分已经下沉成门禁/测试**（而不是写成散文）。
 *
 * 换句话说：预算不是"容量"，是"纪律"。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { renderCommanderSection, renderModeOpening } from '../lib/protocol.js';

/**
 * 每轮注入的指挥者协议**字符上限**。
 *
 * 当前实测 21,640（1.99.17）；留 ~60 字符余量给措辞微调。
 * 上调规则见文件头。
 */
const SECTION_BUDGET = 21_700;

/** 开场章节（复用 section）的字符上限：当前 21,891。 */
const OPENING_BUDGET = 21_950;

test(`每轮注入的协议不超过 ${SECTION_BUDGET} 字符（想加规则就先删等价冗余）`, () => {
  const section = renderCommanderSection();
  assert.ok(
    section.length <= SECTION_BUDGET,
    `协议 section 现在 ${section.length} 字符，超过预算 ${SECTION_BUDGET}（多出 ${section.length - SECTION_BUDGET}）。\n`
      + '修法（按顺序试）：\n'
      + '1. 删掉与新规则**重复**的旧表述（同一条纪律别写两遍）；\n'
      + '2. 把能写成门禁/测试的部分下沉（拒因按需进上下文，比常驻散文便宜得多）；\n'
      + '3. 压缩措辞（detail ≤ 140 字符 / why ≤ 60 字符，见 test/32）；\n'
      + '4. 确实必须上调预算时，按本文件头部的三条要求写进 CHANGELOG，再改 SECTION_BUDGET。',
  );
});

test(`开场章节不超过 ${OPENING_BUDGET} 字符`, () => {
  const opening = renderModeOpening();
  assert.ok(
    opening.length <= OPENING_BUDGET,
    `开场章节现在 ${opening.length} 字符，超过预算 ${OPENING_BUDGET}（多出 ${opening.length - OPENING_BUDGET}）。`,
  );
});

test('协议里不许出现"已删除口径"的旧表述（口径替换必须一次性替换，不能两套并存）', () => {
  const section = renderCommanderSection();
  // 1.99.17 把「一次问清」换成「一次只问一个问题」。两套口径同时在场时，
  // 模型会按多数走 —— 那等于没改（这是 1.99.17 的真实教训）。
  const banned = [['一次', '问清'].join('')];
  for (const phrase of banned) {
    assert.equal(
      section.includes(phrase),
      false,
      `协议里仍有旧口径「${phrase}」：它和新规则「一次只问一个问题」相反，必须删掉（否则模型按多数走）`,
    );
  }
});
