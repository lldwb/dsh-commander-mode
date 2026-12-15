/**
 * 3.1.0：**回传预算**的渲染断言（协议 + 被委派 agent 的确定性上下文）。
 *
 * ## 为什么这条必须有门禁
 *
 * 「回传预算」是本次三道上限里**唯一没有运行时强制**的一道：完成通知的正文由官方
 * subagent 生成（含子代理最终答复原文），第三方**无法改写已投递的通知**，唯一能压住
 * 它的是"派活时约定 + 下级自己写短"。也就是说，**文案就是实现**——文案里少一句
 * 「超长写文件给路径」，下级就会把整篇报告塞进通知。
 *
 * 所以这里把三件事钉成断言：
 * 1. 每轮注入的协议里同时出现「≤1500」「session_read」「不得把下级原文粘进回复」；
 * 2. 长文 skill 的派发模板里第一行要求就写着这条预算；
 * 3. 给被委派 agent 的上下文里，明确区分「最终回复预算」与「工作过程预算」
 *    （用户 2026-12-13 特别要求，不写清会被理解成"整个活只能做 1500 字符"）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  A2A_RULES,
  COMMANDER_PROTOCOL,
  renderCommanderSection,
  renderReturnBudget,
  renderReturnBudgetLine,
} from '../lib/protocol.js';

test('3.1.0：每轮注入的协议里有回传预算（≤1500 / session_read / 不得粘原文）', () => {
  const section = renderCommanderSection();
  assert.ok(section.includes('回传预算'), '协议必须点名「回传预算」');
  assert.ok(section.includes('≤1500'), '必须写出上限 1500 字符（带 ≤）');
  assert.ok(section.includes('证据路径'), '必须写明细节走证据路径/文件');
  assert.ok(
    section.includes('不得把下级原文粘进回复'),
    '必须禁止把下级原文粘进回复（否则长文本再进一次上下文）',
  );
  // 第一行的形状也要写清：模型照着抄的时候不能抄错。
  assert.ok(section.includes('prompt 第一行'), '必须要求写在下级 prompt 的第一行');
});

test('3.1.0：A2A 规则里有一条专门的回传预算规则（不会被别的规则淹掉）', () => {
  const rule = A2A_RULES.find((entry) => entry.id === 'report-budget');
  assert.ok(rule !== undefined, 'A2A_RULES 必须有 report-budget 这一条');
  assert.ok(rule.detail.includes('≤1500'));
  assert.ok(rule.detail.includes('session_read'));
  assert.ok(rule.detail.includes('不得把下级原文粘进回复'));
});

test('3.1.0：长文 skill 的派发模板第一项就是回传预算', () => {
  assert.ok(COMMANDER_PROTOCOL.includes('回传预算'), '长文必须写回传预算');
  assert.ok(COMMANDER_PROTOCOL.includes('≤1500 字符'));
  assert.ok(COMMANDER_PROTOCOL.includes('证据路径') || COMMANDER_PROTOCOL.includes('证据文件'), '长文要给出读细节的通道');
  // 长文里要有"为什么"，而不只是命令（否则下次整理会被当成冗余删掉）。
  assert.ok(COMMANDER_PROTOCOL.includes('通知体量') || COMMANDER_PROTOCOL.includes('最终答复原文'));
});

test('3.1.0：被委派 agent 的上下文区分「最终回复预算」与「工作过程预算」', () => {
  const text = renderReturnBudget();
  assert.ok(text.includes('≤1500'), '要写上上限');
  assert.ok(text.includes('最终回复') || text.includes('最终答复'), '要写明这是最终回复的预算');
  assert.ok(
    text.includes('不是工作过程预算'),
    '必须显式区分：否则子代理会以为整个任务只能做 1500 字符（用户 2026-12-13 明确要求）',
  );
  assert.ok(text.includes('写进文件') || text.includes('写文件'), '要给超长内容的去处');
  assert.ok(text.includes('session_read'), '要说明上级会来读会话');
  // 单行版必须真是一行（派活模板要能直接贴进 prompt 第一行）。
  const line = renderReturnBudgetLine();
  assert.equal(line.includes('\n'), false, '派活模板用的预算声明必须是一行');
  assert.ok(line.includes('≤1500'));
});

test('3.1.0：回传预算段的体量很小（它是每轮注入给每个子代理的）', () => {
  // 子代理可能有很多个、每轮各注入一次，所以这一段必须短。
  assert.ok(renderReturnBudget().length < 500, `回传预算段 ${renderReturnBudget().length} 字符，太长了`);
});
