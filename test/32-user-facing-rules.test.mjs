/**
 * 1.99.17：**面向用户的沟通**三条规则 + 「一次只问一个问题」硬门禁。
 *
 * 来源（用户提供的三张教程图要点）：
 *
 * 1. **动手前先对齐目标**：让 AI 用自己的话复述「你觉得我的目标是什么、我正在解决什么问题」。
 * 2. **让 AI 采访你**：围绕决策方式 / 信息来源 / 验收方式 / 何时求助提问，**每次只问一个问题**。
 * 3. **让 AI 说人话**：不要黑话；汇报写清「进展 / 需要你拍板什么 / 不需要你做什么」。
 *
 * 设计口径（视频第 5 招的纠错金字塔：能门禁/测试就别只写散文）：
 *
 * - 三条规则的 `detail` 合计必须短（每条 ≤ 140 字符），可程序化的部分全部下沉成门禁与测试；
 * - 「一次只问一个」由 `tools/pre-execute` 的 `evaluateOneQuestionAtATime` 硬门禁兜底；
 * - 「说人话」的三段模板由本文件断言必须渲染出来（能测的才写文字）。
 *
 * 门禁用例走**真实 `apply()` + `tools/pre-execute` 监听器**（接线级），不是只测纯函数：
 * 只测纯函数证明不了判定真的被注册（漏接线 = 规则没落地）。
 */

import './helpers/isolate-dsh-home.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { apply as applyCommander } from '../agent.js';
import { resolveConfig } from '../lib/config.js';
import {
  COMMANDER_PROTOCOL,
  USER_FACING_RULES,
  renderCommanderSection,
  renderModeOpening,
} from '../lib/protocol.js';
import { TEAM_MODEL } from '../lib/team-model.js';
import { LEAD, TEAMMATE, listenerOf, makeCtx, makeSettings, spyNext } from './helpers.mjs';

/** 每轮注入的 section（模型每回合都会看到的那一份）。 */
const SECTION = renderCommanderSection({});

/**
 * 启动模式行，返回 `tools/pre-execute` 监听器与记录。
 *
 * 用 `test/helpers.mjs` 的假 ctx（复现 Cordis 的 `inject` 语义）；`maxTeammates: 0`
 * 让额度门禁完全不介入，避免无关门禁抢答。
 *
 * @param {{ options?: object }} [initial] - 覆盖的配置项。
 * @returns {{ listener: Function, record: object }} 监听器与记录。
 */
function boot(initial = {}) {
  const settings = makeSettings({ options: { maxTeammates: 0, ...(initial.options ?? {}) } });
  const made = makeCtx({ settings });
  applyCommander(made.ctx);
  return { listener: listenerOf(made.record, 'tools/pre-execute'), record: made.record };
}

/**
 * 跑一次 pre-execute 并返回决策。
 *
 * @param {Function} listener - `tools/pre-execute` 监听器。
 * @param {string} name - 工具名。
 * @param {object} agent - agent 替身。
 * @param {unknown} args - 工具参数。
 * @returns {Promise<{ decision: object, nextCalls: number }>} 决策与 `next()` 调用次数。
 */
async function decide(listener, name, agent, args) {
  const { next, calls } = spyNext({ kind: 'allow' });
  const decision = await listener({ name, agent, arguments: args }, next);
  return { decision, nextCalls: calls.count };
}

/** 两个问题（带 header）的典型参数。 */
const TWO_QUESTIONS = {
  questions: [
    { header: '数据库', question: '选 MySQL 还是 PostgreSQL？', options: [{ label: 'MySQL（推荐）' }, { label: 'PostgreSQL' }] },
    { header: '上线时间', question: '今晚发还是明天发？', options: [{ label: '今晚（推荐）' }, { label: '明天' }] },
  ],
};

// ---------------------------------------------------------------- 协议渲染 ---

test('1.99.17：section 渲染出三条规则的关键词（复述 / 一次只问一个 / 需要你拍板）', () => {
  assert.ok(SECTION.includes('复述'), '缺少「动手前先复述对齐」');
  assert.ok(SECTION.includes('一次只问一个'), '缺少「一次只问一个问题」');
  assert.ok(SECTION.includes('需要你拍板'), '缺少「说人话，并写清需要你拍板什么」');
  // 每条规则的 title 都必须真的渲染出来（不是只存在于常量里）。
  for (const rule of USER_FACING_RULES) {
    assert.ok(SECTION.includes(rule.title), `section 缺少规则标题：${rule.title}`);
  }
});

test('1.99.17：说人话的三段模板关键词必须可测地渲染出来（进展 / 需要你拍板 / 不需要你做什么）', () => {
  for (const keyword of ['进展', '需要你拍板', '不需要你做什么']) {
    assert.ok(SECTION.includes(keyword), `缺少三段模板关键词：${keyword}`);
  }
});

test('1.99.17：规则文字必须瘦身（detail ≤ 140 字符、why ≤ 60、三条 detail 合计 ≤ 420）', () => {
  const total = USER_FACING_RULES.reduce((sum, rule) => sum + rule.detail.length, 0);
  for (const rule of USER_FACING_RULES) {
    assert.ok(rule.detail.length <= 140, `${rule.title} 的 detail 太长：${rule.detail.length}`);
    assert.ok(rule.why.length > 0 && rule.why.length <= 60, `${rule.title} 的 why 长度不合规：${rule.why.length}`);
  }
  assert.ok(total <= 420, `三条规则 detail 合计过长：${total}`);
});

test('1.99.17：旧的「合并提问」口径已被替换，模型可见文本里不得残留（防止后人改回去）', () => {
  // 这是**口径替换**，不是叠加：旧的「把所有疑点合并成一次提问」写法会与新规则形成两条
  // 相反指令，模型会按多数走，等于没改。
  //
  // 旧字样用**碎片拼出来**，本文件自己不在源码里出现连续字样——否则 `git grep` 会把这条
  // 防回归断言本身当成"残留证据"，门禁与取证互相打架。
  const OLD_BATCH_ASK = ['一次', '问清'].join('');
  const OLD_ONE_SHOT_ASK = ['一次性', '用'].join('');
  const texts = [SECTION, renderModeOpening({}), COMMANDER_PROTOCOL, TEAM_MODEL];
  for (const [label, text] of [['section', texts[0]], ['opening', texts[1]], ['长文', texts[2]], ['team-model', texts[3]]]) {
    assert.ok(!text.includes(OLD_BATCH_ASK), `${label} 里仍残留旧的合并提问字样`);
    assert.ok(!text.includes(OLD_ONE_SHOT_ASK), `${label} 里仍残留旧的一次性问法字样`);
  }
});

// ---------------------------------------------------------------- 硬门禁 ---

test('1.99.17：2 个问题 → deny，拒因含「一次只问一个问题」与问题数，并列出前 3 个 header', async () => {
  const { listener } = boot();
  const { decision, nextCalls } = await decide(listener, 'ask_user_question', LEAD, TWO_QUESTIONS);
  assert.ok(decision !== undefined, '2 个问题应当被拒绝');
  assert.equal(decision.kind, 'deny');
  assert.equal(nextCalls, 0, '拒绝时不该调用 next');
  assert.ok(decision.reason.includes('一次只问一个问题'), `拒因要点明规则：${decision.reason}`);
  assert.ok(decision.reason.includes('2 个'), `拒因要说明问了几个：${decision.reason}`);
  // 前 3 个问题的 header 要有（TWO_QUESTIONS 两个都有）。
  assert.ok(decision.reason.includes('数据库'), `拒因要列出第 1 个 header：${decision.reason}`);
  assert.ok(decision.reason.includes('上线时间'), `拒因要列出第 2 个 header：${decision.reason}`);
  // 可执行出路：只保留第 1 个重试 / 合并成一个决策。
  assert.ok(decision.reason.includes('第 1 个'), `拒因要给出「先问第 1 个」：${decision.reason}`);
  assert.ok(decision.reason.includes('合并成一个问题'), `拒因要给出「合并成一个决策」：${decision.reason}`);
  // 不教绕过。
  assert.ok(!decision.reason.includes('一次性'), `拒因不得教绕过门禁：${decision.reason}`);
});

test('1.99.17：只列前 3 个 header（第 4 个不列）', async () => {
  const { listener } = boot();
  const questions = ['一', '二', '三', '四'].map((header) => ({ header, question: `${header}？` }));
  const { decision } = await decide(listener, 'ask_user_question', LEAD, { questions });
  assert.equal(decision.kind, 'deny');
  for (const header of ['一', '二', '三']) {
    assert.ok(decision.reason.includes(header), `应列出前 3 个 header：${decision.reason}`);
  }
  assert.ok(!decision.reason.includes('四'), `第 4 个 header 不该列出：${decision.reason}`);
  assert.ok(decision.reason.includes('4 个'), `拒因要说明问了 4 个：${decision.reason}`);
});

test('1.99.17：1 个问题 → 放行（走 next，不自己返回 allow）', async () => {
  const { listener } = boot();
  const { decision, nextCalls } = await decide(listener, 'ask_user_question', LEAD, {
    questions: [{ header: '数据库', question: '选 MySQL 还是 PostgreSQL？' }],
  });
  assert.deepEqual(decision, { kind: 'allow' });
  assert.equal(nextCalls, 1, '放行时必须调用 next（否则会短路后面的监听器）');
});

test('1.99.17：oneQuestionAtATime: false → 2 个问题也放行（逃生阀）', async () => {
  const { listener } = boot({ options: { oneQuestionAtATime: false } });
  const { decision, nextCalls } = await decide(listener, 'ask_user_question', LEAD, TWO_QUESTIONS);
  assert.deepEqual(decision, { kind: 'allow' });
  assert.equal(nextCalls, 1);
});

test('1.99.17：下级 agent（delegated）调用不拦（运行时本来就会报 DELEGATED_CALLER）', async () => {
  const { listener } = boot();
  const { decision, nextCalls } = await decide(listener, 'ask_user_question', TEAMMATE, TWO_QUESTIONS);
  assert.deepEqual(decision, { kind: 'allow' });
  assert.equal(nextCalls, 1);
});

test('1.99.17：args 是 JSON 字符串时同样解析（两种形态都要处理）', async () => {
  const { listener } = boot();
  const text = JSON.stringify(TWO_QUESTIONS);
  const denied = await decide(listener, 'ask_user_question', LEAD, text);
  assert.equal(denied.decision.kind, 'deny', '字符串参数也要能拦');
  assert.ok(denied.decision.reason.includes('一次只问一个问题'), denied.decision.reason);
  // 非法 JSON 不得抛错（门禁在工具调用路径上，抛错会让真正该问的那次也失败）。
  const broken = await decide(listener, 'ask_user_question', LEAD, '{not json');
  assert.deepEqual(broken.decision, { kind: 'allow' });
});

test('5.6.1：session_resume_subagents 拒因写清启动扫描/首回合与空闲根自动恢复，不保留旧单通道措辞', async () => {
  const { listener } = boot();
  const { decision, nextCalls } = await decide(listener, 'session_resume_subagents', LEAD, {});
  assert.equal(decision.kind, 'deny');
  assert.equal(nextCalls, 0, '拒绝时不得调用 next');
  assert.ok(decision.reason.includes('启动扫描/首回合'), decision.reason);
  assert.ok(decision.reason.includes('被打断或持有未完成任务的离线下级'), decision.reason);
  assert.ok(decision.reason.includes('宿主重启后自动恢复'), '必须说明无下级可恢复时启动扫描会通知根');
  assert.ok(decision.reason.includes('send_message'), '仍要给出可执行的补唤醒通道');
  assert.equal(decision.reason.includes('首回合自动唤醒被中断的直属下级'), false, '旧的单通道措辞已过时');
});

// ---------------------------------------------------------------- 配置可达 ---

test('1.99.17：配置三处同步——schema 默认 / resolveConfig / makeSettings 都能读到 true', () => {
  // `test/27-config-reachability.test.mjs` 已做双向门禁；这里再钉一次"默认值真的到了运行时"。
  assert.equal(resolveConfig({}).options.oneQuestionAtATime, true);
  assert.equal(resolveConfig({ oneQuestionAtATime: false }).options.oneQuestionAtATime, false);
  assert.equal(makeSettings().options().oneQuestionAtATime, true);
});
