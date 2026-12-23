/**
 * 协议文本的**渲染层**断言（3.0.0 版）。
 *
 * 2.x 这里有一大票「登记册七态 / 六态回报 / 监督器 12 条规则 / 计划授权」的断言；那些
 * 机制随自建任务跟进系统一起删除了，所以本文件只覆盖 3.0.0 的契约：
 *
 * 1. **不该出现的不出现**：工单工具名、`todo_write`、登记册 / 监督器 / 看板 / 计划授权；
 * 2. **该出现的出现**：`timeline_*` 五个工具、`team_task_*` 四个工具、`Timeline: tree=…`；
 * 3. **预算**：每轮注入的 section 与长文都有上限（加规则前先删等价冗余）；
 * 4. **按 agent 判定**：teammate 拿到空串（协议不注入执行者）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COMMANDER_PROTOCOL,
  PLAN_PROGRESS_RULES,
  SKILL_DESCRIPTION,
  SKILL_NAME,
  TEAM_TASK_RULES,
  renderCommanderSection,
  renderModeOpening,
} from '../lib/protocol.js';

const SECTION = renderCommanderSection({});

/** 面向模型的全部正文（section + 长文 + 开场），用于"不该出现"的扫描。 */
const ALL_TEXTS = [SECTION, COMMANDER_PROTOCOL, renderModeOpening({}), SKILL_DESCRIPTION].join('\n');

test('3.0.0：正文里不再有自建任务跟进系统的字样', () => {
  for (const gone of [
    'commander_ticket_create',
    'commander_ticket_update',
    'commander_ticket_report',
    'commander_tickets',
    '计划授权',
    '指挥官看板',
  ]) {
    assert.equal(ALL_TEXTS.includes(gone), false, `正文里仍有「${gone}」`);
  }
});

test('3.0.0：正文里出现官方时间线的五个工具名', () => {
  for (const name of ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply']) {
    assert.ok(ALL_TEXTS.includes(name), `正文缺 ${name}`);
  }
});

test('3.0.0：正文里出现官方团队任务板的四个工具名', () => {
  for (const name of ['team_task_create', 'team_task_list', 'team_task_get', 'team_task_update']) {
    assert.ok(ALL_TEXTS.includes(name), `正文缺 ${name}`);
  }
});

test('3.0.0：派活标记是 Timeline: tree=…；不再教 [ticket:t-N]', () => {
  assert.ok(ALL_TEXTS.includes('Timeline: tree='), '正文缺 Timeline 标记');
  assert.equal(ALL_TEXTS.includes('[ticket:t'), false, '正文仍在教 [ticket:t-N]');
});

test('短 section 渲染规则集：计划与进度、协作与派活两节都在', () => {
  assert.ok(SECTION.includes(PLAN_PROGRESS_RULES[0].title), 'section 缺「计划与进度只写时间线」');
  assert.ok(SECTION.includes(TEAM_TASK_RULES[0].title), 'section 缺「派活 = 建任务 + 建人/发消息 + 派发即认主」');
  assert.ok(SECTION.includes('派发即认主'), 'section 必须写明 owner 由派发自动绑定');
  assert.equal(SECTION.includes('`action:"reassign"`'), false, 'section 不能再教指挥官用被禁的 reassign');
});

test('5.7.0：计划确认已取消——常驻 section / 开场 / 手册不再要求用户确认计划', () => {
  for (const [label, text] of [
    ['section', SECTION],
    ['opening', renderModeOpening({})],
    ['手册', COMMANDER_PROTOCOL],
  ]) {
    for (const old of ['commander-plan', '确认，开始执行', '确认，按计划执行', '让用户确认计划', '计划结构变化需重新确认']) {
      assert.equal(text.includes(old), false, `${label} 仍出现旧确认口径：${old}`);
    }
  }
  assert.equal(ALL_TEXTS.includes('确认记录绑定计划结构签名'), false);
});

test('5.7.1：旧版渲染器与旧确认文案已从源码删除（防止死代码被再次抄回）', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../lib/protocol.js', import.meta.url), 'utf8');
  // 只扫模块头注释之后的实现/规则正文：头部文档允许点名已删除的旧标识说明来历。
  const body = source.replace(/^\/\*\*[\s\S]*?\*\//u, '');
  for (const gone of [
    'renderCommanderSectionLegacy',
    'renderModeOpeningLegacy',
    'LEGACY_COMMANDER_PROTOCOL',
    'PLAN_QUESTION_ID',
    'PLAN_CONFIRM_LABEL',
    '停下来让用户确认',
    '确认之前不许派活',
    '确认，开始执行',
    '确认，按计划执行',
    '规划/拆分完成后必须停下来问用户',
  ]) {
    assert.equal(body.includes(gone), false, `protocol.js 正文仍残留旧协议痕迹：${gone}`);
  }
  // 防回退：所有导出的可调用渲染器都受旧口径负向扫描（不是只测当前调用路径）。
  const mod = await import('../lib/protocol.js');
  for (const [name, value] of Object.entries(mod)) {
    if (typeof value !== 'function' && typeof value !== 'string') continue;
    if (name === 'renderReturnBudget' || name === 'renderReturnBudgetLine') continue;
    const rendered = typeof value === 'function' ? value({}) : value;
    const text = typeof rendered === 'string' ? rendered : JSON.stringify(rendered);
    assert.equal(text.includes('确认，开始执行'), false, `${name} 仍出现旧确认选项`);
    assert.equal(text.includes('让用户确认计划'), false, `${name} 仍要求用户确认计划`);
  }
});

test('5.7.0 协议：默认预算值渲染与 config 默认值同源（6 / 30 / 30）', () => {
  for (const phrase of ['累计额度 16', '活跃小组长上限 6', '未完成时间线上限 30', '打开任务板上限 30']) {
    assert.ok(SECTION.includes(phrase), `section 缺少默认预算值：${phrase}`);
  }
});

test('skill 的名字/描述：不再提任务登记册', () => {
  assert.equal(SKILL_NAME, 'commander-mode');
  assert.equal(SKILL_DESCRIPTION.includes('任务登记册'), false);
  assert.ok(SKILL_DESCRIPTION.includes('时间线'));
});

test('每轮注入的 section 有字符预算（加规则前先删等价冗余）', () => {
  // 4.0.0：常驻协议目标 ≤6000 字符；详细手册移到 COMMANDER_PROTOCOL（按需 skill）。
  assert.ok(SECTION.length <= 6_000, `section 太长：${SECTION.length}`);
  assert.ok(SECTION.length >= 500, `section 异常地短：${SECTION.length}`);
  assert.ok(COMMANDER_PROTOCOL.length < SECTION.length * 3, '长文应保持可选的短手册，不要又变成巨无霸');
});

test('长文（skill 正文）有字符预算，且六段工作流仍按需引用', () => {
  assert.ok(COMMANDER_PROTOCOL.length <= 45_000, `长文太长：${COMMANDER_PROTOCOL.length}`);
  assert.ok(COMMANDER_PROTOCOL.includes('project-dev-workflow'), '长文应仍指向按需加载的六段工作流 skill');
});

test('长文不再出现已删除模块的名字（防止抄回死引用）', () => {
  for (const gone of ['task-register', 'ticket-tools', 'supervisor-rules', 'team-board-bridge', 'dispatch-gate']) {
    assert.equal(ALL_TEXTS.includes(gone), false, `正文引用了已删除模块 ${gone}`);
  }
});

test('3.0.0：时间线不可用时，协议不点名 timeline_*（文案与能力一致）', () => {
  const off = renderCommanderSection({ timelineAvailable: false });
  for (const name of ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply']) {
    assert.equal(off.includes(name), false, `时间线不可用时不应点名 ${name}`);
  }
  // 降级后仍然给出可执行的替代路径（团队任务板）。
  assert.ok(off.includes('team_task_create'), '降级后应指向官方团队任务板');
  // 可用时仍然点名（两个方向都钉住，避免"永远不点名"的假绿）。
  assert.ok(renderCommanderSection({}).includes('timeline_tree'));
});
