/**
 * 3.1.0：运行时上下文的**字符硬预算**（`lib/context-budget.js` + 三个摘要渲染器）。
 *
 * ## 为什么要有这个文件
 *
 * 这项改动的价值全在"**超预算那一瞬间**"：远小于预算时行为不变（回归风险最低），
 * 略超 / 远超时才是真实长会话的形态。所以三态各写一条，并且都断言**不变式**：
 *
 * 1. 结果长度 **≤ 预算**（含末尾那行）；
 * 2. 被压缩后**计数还在**（"N 个下级"这类数字是决策依据，不能跟着明细一起消失）；
 * 3. 被压缩后**下一步还在**（`session_resume_subagents` / `send_message` / `list_agents`）；
 * 4. 发生过压缩就必须有末尾那行（可归因：事后从日志能看出这次被压过）。
 *
 * 反证：把 `applyContextBudget` 的调用去掉（`agent.js` 直接返回拼接文本），
 * 第三条不变式立刻红——这正是它要防的"每轮 3K"回潮。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BUDGET_DETAIL_HINT,
  BUDGET_FOOTER_PREFIX,
  applyContextBudget,
  budgetFooter,
} from '../lib/context-budget.js';
import {
  REBOOT_RESUME_TITLE,
  renderRebootResumeNotice,
  renderRebootResumeSummary,
} from '../lib/reboot-resume.js';
import { OFFPEAK_PAUSED_TITLE, renderOffpeakPausedNotice, renderOffpeakPausedSummary } from '../lib/offpeak-paused.js';
import { renderQuotaExhaustedNotice, renderQuotaExhaustedSummary } from '../lib/branch-limits.js';

/** 造 N 个离线下级（名字带序号，方便断言"名单被压掉"）。 */
function offlineChildren(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `session-child-${index}`,
    name: `lead-${index}`,
  }));
}

/** 造一条与真实长会话同量级的额度已满段落（含 10 个名字的名单）。 */
function quotaSection(overrides = {}) {
  const leads = Array.from({ length: 10 }, (_, index) => ({
    name: `lead-${index}`,
    status: index % 2 === 0 ? 'running' : 'inactive',
  }));
  const input = { created: 16, cap: 16, leads, ...overrides };
  return {
    key: 'quota',
    text: renderQuotaExhaustedNotice(input),
    summary: renderQuotaExhaustedSummary(input),
    priority: 3,
  };
}

test('三态①：远小于预算 → 原样返回、不压缩、不加末尾行', () => {
  const sections = [{
    key: 'only',
    text: '## 一行提醒\n只有一句话。',
    summary: '## 一行提醒',
    priority: 1,
  }];
  const result = applyContextBudget({ sections, budget: 1500 });
  assert.equal(result.text, '## 一行提醒\n只有一句话。');
  assert.equal(result.compressed, 0);
  assert.equal(result.truncated, false);
  assert.ok(result.chars < 1500);
  assert.equal(result.text.includes(BUDGET_FOOTER_PREFIX), false, '没压缩就不该有末尾行');
});

test('三态②：略超预算 → 只压最低优先级那段，计数与下一步保留', () => {
  // 真实形态：额度已满（最高优先级）+ 谷峰暂停（最低优先级）。谷峰段的完整版较长。
  const paused = Array.from({ length: 8 }, (_, index) => ({ id: `session-p-${index}`, name: `paused-lead-${index}` }));
  const pausedInput = { paused, resumeToolPresent: true };
  const quota = quotaSection();
  const sections = [
    quota,
    {
      key: 'offpeak-paused',
      text: renderOffpeakPausedNotice(pausedInput),
      summary: renderOffpeakPausedSummary(pausedInput),
      priority: 1,
    },
  ];
  // 夹具实测：额度段 578 + 谷峰段 509 ≈ 1,088；预算给 1,000 就"略超"，
  // 压掉谷峰段（→ 150 字符）后应能塞下，额度段保持完整。
  const budget = 1_000;
  const before = sections.map((section) => section.text).join('\n').length;
  assert.ok(before > budget, `夹具必须真的超预算（当前 ${before}）`);

  const result = applyContextBudget({ sections, budget });
  assert.ok(result.chars <= budget, `裁剪后 ${result.chars} 必须 ≤ ${budget}`);
  assert.equal(result.compressed, 1, '只该压掉谷峰暂停这一段（额度段落仍然完整）');
  assert.ok(result.text.includes('## 小组长额度已满'), '额度段的完整版仍在');
  assert.ok(result.text.includes('16 / 16'), '额度计数仍在');
  assert.ok(result.text.includes('8 个下级'), '被压缩段落的计数仍在');
  assert.ok(result.text.includes('谷峰') || result.text.includes('高峰暂停'), '被压缩段落的结论仍在');
  assert.ok(result.text.includes(BUDGET_FOOTER_PREFIX), '压缩后必须有末尾行');
  assert.ok(result.text.includes('已压缩 1 项'), '末尾行要写压缩了几项');
  assert.ok(result.text.includes(BUDGET_DETAIL_HINT), '末尾行要写明细去哪读');
});

test('三态③：远超预算 → 逐级压缩到能塞下，末尾行与预算不变式都成立', () => {
  const resumeInput = { offline: offlineChildren(8), online: [], resumeToolPresent: true };
  const pausedInput = { paused: offlineChildren(8).map((row) => ({ ...row })), resumeToolPresent: true };
  const sections = [
    quotaSection(),
    {
      key: 'reboot-resume',
      text: renderRebootResumeNotice(resumeInput),
      summary: renderRebootResumeSummary(resumeInput),
      priority: 2,
    },
    {
      key: 'offpeak-paused',
      text: renderOffpeakPausedNotice(pausedInput),
      summary: renderOffpeakPausedSummary(pausedInput),
      priority: 1,
    },
  ];
  // 三段完整版合计 ≈ 1,680；给 700 属于"远超"，三段都会被压成摘要。
  const budget = 700;
  const result = applyContextBudget({ sections, budget });
  assert.ok(result.chars <= budget, `裁剪后 ${result.chars} 必须 ≤ ${budget}`);
  assert.equal(result.compressed, 3, '远超预算时三段都该被压成摘要');
  // 最高优先级那段即使被压缩，**结论与计数**也必须留着（它决定当轮动作）。
  assert.ok(result.text.includes('只能复用，不能新建'));
  assert.ok(result.text.includes('16 / 16'));
  // 计数不丢：8 个离线下级 / 8 个谷峰暂停。
  assert.ok(result.text.includes('8 个下级'), '重启段的计数仍在');
  // 下一步不丢（两段的恢复通道名）。
  assert.ok(result.text.includes('session_resume_subagents') || result.text.includes('list_agents'));
  assert.ok(result.text.includes(BUDGET_FOOTER_PREFIX));
});

test('0 = 不限：不裁剪、不加末尾行（用户显式放开的形态）', () => {
  const resumeInput = { offline: offlineChildren(8), online: [], resumeToolPresent: true };
  const section = {
    key: 'reboot-resume',
    text: renderRebootResumeNotice(resumeInput),
    summary: renderRebootResumeSummary(resumeInput),
    priority: 2,
  };
  const result = applyContextBudget({ sections: [section], budget: 0 });
  assert.equal(result.text, section.text);
  assert.equal(result.compressed, 0);
  assert.equal(result.text.includes(BUDGET_FOOTER_PREFIX), false);
});

test('预算极小时也不越界（不变式优先于"留全末尾行"）', () => {
  const section = { key: 'x', text: 'A'.repeat(500), summary: 'B'.repeat(200), priority: 0 };
  const result = applyContextBudget({ sections: [section], budget: 40 });
  assert.ok(result.chars <= 40, `裁剪后 ${result.chars} 必须 ≤ 40`);
});

test('摘要渲染器与完整版同源：标题、计数、工具名都不许漂移', () => {
  const resumeInput = { offline: offlineChildren(5), online: [], resumeToolPresent: true };
  const full = renderRebootResumeNotice(resumeInput);
  const summary = renderRebootResumeSummary(resumeInput);
  assert.ok(full.includes(REBOOT_RESUME_TITLE) && summary.includes(REBOOT_RESUME_TITLE), '重启段标题同源');
  assert.ok(full.includes('5 个下级会话离线') && summary.includes('5 个下级会话离线'), '重启段计数同源');
  assert.ok(full.includes('session_resume_subagents') && summary.includes('session_resume_subagents'), '重启段工具名同源');
  assert.ok(summary.length < full.length, '摘要必须真的更短');

  const pausedInput = { paused: offlineChildren(4), resumeToolPresent: true };
  const fullPaused = renderOffpeakPausedNotice(pausedInput);
  const summaryPaused = renderOffpeakPausedSummary(pausedInput);
  assert.ok(fullPaused.includes(OFFPEAK_PAUSED_TITLE) && summaryPaused.includes(OFFPEAK_PAUSED_TITLE));
  assert.ok(fullPaused.includes('4 个下级') && summaryPaused.includes('4 个下级'));
  assert.ok(summaryPaused.length < fullPaused.length);

  const quotaInput = { created: 16, cap: 16, leads: offlineChildren(6) };
  const fullQuota = renderQuotaExhaustedNotice(quotaInput);
  const summaryQuota = renderQuotaExhaustedSummary(quotaInput);
  assert.ok(fullQuota.includes('16 / 16') && summaryQuota.includes('16 / 16'), '额度计数同源');
  assert.ok(fullQuota.includes('只能复用，不能新建') && summaryQuota.includes('只能复用，不能新建'));
  assert.ok(fullQuota.includes('send_message') && summaryQuota.includes('send_message'));
  assert.ok(summaryQuota.length < fullQuota.length, '额度摘要必须真的更短');
});

test('摘要不编造信息：没有离线下级 / 没满额度时返回空串（不会被当成一段内容）', () => {
  assert.equal(renderRebootResumeSummary({ offline: [], resumeToolPresent: true }), '');
  assert.equal(renderOffpeakPausedSummary({ paused: [], resumeToolPresent: true }), '');
  assert.equal(renderQuotaExhaustedSummary({ created: 3, cap: 16 }), '');
});

test('末尾行本身短且可读（它每轮都在，不能自己变成几百字符）', () => {
  const footer = budgetFooter(3);
  assert.ok(footer.startsWith(BUDGET_FOOTER_PREFIX));
  assert.ok(footer.includes('已压缩 3 项'));
  assert.ok(footer.length < 120, `末尾行 ${footer.length} 字符，太长了`);
});
