/**
 * 协议文本测试（9.0.0：任务登记册 + 监督器）。
 *
 * 这个文件只做一件事：把「要求」钉成**渲染层实际文本**——调用导出函数（`renderCommanderSection` /
 * `renderModeOpening` / `COMMANDER_PROTOCOL` / `renderCcLeadBrief`）后 grep 关键词，
 * 而不是只断言源码常量（常量可能写了却没拼进 section，那样模型根本看不到）。
 *
 * 断言分两类，缺一不可：
 *
 * 1. **该出现的出现**：登记册是事实源、七态与六态映射、证据种类与可回查性、完成门禁四条件、
 *    Resume Brief、legacy 确认、监督器 12 条规则（与契约 §7.2 逐字一致）、`next_action`；
 * 2. **不该出现的不出现**：同步看板 / 计划镜像 / 停滞看门狗 / `syncGuard` / `stallWatchdog` /
 *    三同步 / 工单看板 / 旧工单状态列表 / `ticketId` —— 9.0.0 把这些旁路机制整体删掉了，
 *    协议里留着它们等于教模型去用不存在的东西。
 *
 * 另外保留 8.x 起就有的硬要求（身份与边界、七种上报触发、标准流程顺序、派发通道唯一、
 * 名册渲染、共享文件与 git 协作、a2a、可靠性、输出契约），避免这次重构把它们悄悄丢掉。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import * as protocol from '../lib/protocol.js';
import {
  COMMANDER_PROTOCOL,
  DISPATCH_CHANNEL_RULES,
  ESCALATION_TRIGGERS,
  FLOW_STEPS,
  LEDGER_STRICT_RULES,
  LEDGER_USAGE_RULES,
  SHARED_WRITE_GIT_RULES,
  SKILL_DESCRIPTION,
  SKILL_NAME,
  SKILL_WHEN_TO_USE,
  SUPERVISOR_RULE_GUIDE,
  TASK_REGISTER_RULES,
  TASK_SHAPE_RULES,
  TEAM_BOARD_RULES,
  TEAM_FIRST_RULES,
  VERIFICATION_RULES,
  renderCommanderSection,
  renderModeOpening,
  renderSpecialistRoster,
} from '../lib/protocol.js';
import { PLAN_CONFIRM_LABEL, PLAN_QUESTION_ID } from '../lib/tickets.js';
import { HIERARCHY_LEVELS, TEAM_MODEL, TEAM_MODEL_BRIEF, TEAM_MODEL_RULES } from '../lib/team-model.js';
import { PIPELINE_SPECIALISTS, PIPELINE_STAGES, leaderNameForSpecialist } from '../lib/workflow.js';

const SECTION = renderCommanderSection();
const OPENING = renderModeOpening();
const LONG = COMMANDER_PROTOCOL;

/** 9.0.0 的七态（登记册）与六态（执行者回报）。 */
const SEVEN_STATES = ['queued', 'working', 'waiting_person', 'blocked', 'failed', 'done', 'cancelled'];
const SIX_REPORTS = ['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped'];
/** 契约 §3.4 的证据种类（前五个可回查，`note` 不可回查）。 */
const EVIDENCE_KINDS = ['commit', 'test', 'file', 'review', 'legacy-ticket', 'note'];
/** 六态 → 七态映射（契约 §3.3）。 */
const REPORT_MAPPING = [
  ['progress', 'working'],
  ['waiting', 'waiting_person'],
  ['ready', 'waiting_person'],
  ['blocked', 'blocked'],
  ['failed', 'failed'],
  ['dropped', 'cancelled'],
];
/** 被 9.0.0 删除的概念：渲染层一个都不能再出现。 */
const REMOVED_CONCEPTS = [
  '同步看板',
  '看板是权威',
  '【指挥者·同步看板】',
  '三同步',
  '计划镜像',
  '停滞看门狗',
  'syncGuard',
  'stallWatchdog',
  '工单看板',
  'ticketId',
];

/** 一个两人民册：不同 provider/model，覆盖"每个工具绑定自己的模型"。 */
const SPECIALISTS = Object.freeze([
  Object.freeze({ id: 'architect', provider: 'deepseek', model: 'deepseek-reasoner', description: '系统架构与取舍' }),
  Object.freeze({ id: 'reviewer', provider: 'anthropic', model: 'claude-sonnet-4', description: '独立审查与回归验证' }),
]);

const ROSTER = renderSpecialistRoster({ specialists: SPECIALISTS });
const ROSTER_SECTION = renderCommanderSection({ specialists: SPECIALISTS, hasSpecialistTools: true });

/**
 * 从文本里抽出**名册生成的一次性专家工具**后缀（`subagent_<id>` → `<id>`）。
 *
 * `subagent_fork` 是建小组长的 Team 工具（名字里也带 `subagent_` 前缀），不是名册生成的
 * 一次性工具，必须排除；泛指的 `subagent_<id>`（尖括号占位）本来就匹配不到。
 *
 * @param {string} text - 协议文本。
 * @returns {string[]} 出现的名册工具后缀。
 */
function rosterToolNames(text) {
  return [...text.matchAll(/subagent_([a-z0-9][a-z0-9_-]*)/gu)]
    .map((match) => match[1])
    .filter((id) => id !== 'fork');
}

/**
 * 从契约文档 §7.2 读 12 条规则名。
 *
 * 为什么读文档而不是抄一份常量：契约是这三个子智能体的**唯一接口约定**，抄一份就多一处会漂移的
 * 副本。文档里 §7.2 的规则表每行形如 `| \`task-stale\` | … |`，只取第一列是反引号 code 的行。
 *
 * @returns {string[]} 契约里的 12 条规则 code（按文档顺序）。
 */
function supervisorCodesFromContract() {
  const doc = readFileSync(new URL('../docs/9.0.0-contracts.md', import.meta.url), 'utf8');
  const start = doc.indexOf('### 7.2');
  const end = doc.indexOf('### 7.3');
  assert.ok(start >= 0 && end > start, '契约文档里必须能找到 §7.2 规则表');
  return [...doc.slice(start, end).matchAll(/^\|\s*`([a-z][a-z0-9-]+)`\s*\|/gmu)].map((match) => match[1]);
}

// ------------------------------------------------------- 身份与边界（保留） ---

test('紧凑版点明身份与绝对边界', () => {
  assert.ok(SECTION.includes('指挥者'));
  assert.ok(SECTION.includes('你不写文件、不改文件、不跑命令'));
  assert.ok(SECTION.includes('派给子代理'));
  // 只读侦察是被允许的，否则指挥者没法分析任务。
  assert.ok(SECTION.includes('只读侦察'));
  // 边界是强制的，模型不该浪费轮次去试。
  assert.ok(SECTION.includes('会被直接拒绝'));
});

test('紧凑版把"必须问用户"的七个触发条件都写进去了', () => {
  assert.ok(SECTION.includes('ask_user_question'));
  assert.ok(SECTION.includes('什么时候必须问用户'));
  assert.ok(SECTION.includes('规划或拆分完成'));
  assert.ok(SECTION.includes('子代理之间有分歧'));
  assert.equal(ESCALATION_TRIGGERS.length, 7);
  assert.deepEqual(
    ESCALATION_TRIGGERS.map((trigger) => trigger.id),
    ['plan', 'conflict', 'ambiguity', 'leader-ambiguity', 'tradeoff', 'risk', 'blocker'],
  );
  // 歧义链路三要点：只报指挥官、按优先级一次只问一个问题、答复回给小组长。
  const leaderAmbiguity = ESCALATION_TRIGGERS.find((trigger) => trigger.id === 'leader-ambiguity');
  assert.ok(leaderAmbiguity, '缺少「小组长上报歧义」这条触发条件');
  for (const phrase of ['只报给你', '一次只问一个', '小组长']) {
    assert.ok(leaderAmbiguity.detail.includes(phrase), `歧义链路缺少：${phrase}`);
  }
  for (const trigger of ESCALATION_TRIGGERS) {
    assert.ok(LONG.includes(trigger.title), `长文缺少触发条件：${trigger.title}`);
  }
});

test('confirmPlan / escalateOnConflict 仍是两条独立开关', () => {
  const relaxed = renderCommanderSection({ confirmPlan: false });
  assert.ok(!relaxed.includes('规划或拆分完成'));
  assert.ok(relaxed.includes('子代理之间有分歧'));
  const noConflict = renderCommanderSection({ escalateOnConflict: false });
  assert.ok(!noConflict.includes('子代理之间有分歧'));
  assert.ok(noConflict.includes('规划或拆分完成'));
});

test('1.92.0：maxTeammates 会写进协议，非法值回退 8', () => {
  assert.ok(renderCommanderSection({ maxTeammates: 7 }).includes('最多带 7 个小组长'));
  const fallback = renderCommanderSection({ maxTeammates: Number.NaN });
  assert.ok(fallback.includes('最多带 8 个小组长'), '非法 maxTeammates 应回退 8');
  // 1.87.1：它现在是**硬上限**，但真实并发仍受宿主约束——两句话都要在场。
  assert.ok(fallback.includes('硬上限'), '必须说明这是硬上限');
  assert.ok(fallback.includes('subagent.maxActiveSubagents'), '必须说明真实并发仍受宿主约束');
  // 1.89.0：口径必须写成「本会话累计创建」（只增不减），不是「同时存在」，也不是活跃数。
  assert.ok(fallback.includes('本会话累计创建'), '必须说明这是累计创建额度，不是活跃数');
  assert.ok(!fallback.includes('同时存在总量'), '不得再写「同时存在总量」旧口径');
});

// ------------------------------------------------ 任务登记册（9.0.0 核心） ---

test('9.0.0：section 有「任务登记册与监督器」一节，且位置在派发通道之后、验收之前', () => {
  const channelAt = SECTION.indexOf('### 派发通道硬规则');
  const registerAt = SECTION.indexOf('### 任务登记册与监督器（状态事实源）');
  const verifyAt = SECTION.indexOf('### 验收与收口');
  assert.ok(channelAt >= 0, 'section 缺派发通道一节');
  assert.ok(registerAt > channelAt, '登记册一节必须在派发通道之后');
  assert.ok(verifyAt > registerAt, '登记册一节必须在验收与收口之前');
});

test('9.0.0：登记册是唯一事实源（不靠记忆、不维护第二份清单）', () => {
  // 任务要求：任务状态事实源 = 任务登记册（跨回合 / 压缩 / 重启）。
  for (const phrase of ['登记册是唯一事实源', '不要凭记忆复述状态', '不要手工维护第二份清单']) {
    assert.ok(SECTION.includes(phrase), `section 缺登记册事实源口径：${phrase}`);
  }
  assert.ok(SECTION.includes('跨回合 / 压缩 / 重启'), '要写清登记册跨回合/压缩/重启仍在');
  assert.ok(SECTION.includes('共享任务板只是它的投影'), '任务板只能是投影，不能当事实源');
});

test('9.0.0：七态全部出现（queued / working / waiting_person / blocked / failed / done / cancelled）', () => {
  for (const state of SEVEN_STATES) {
    assert.ok(SECTION.includes(state), `section 缺七态之一：${state}`);
  }
  assert.ok(
    SECTION.includes('`queued / working / waiting_person / blocked / failed / done / cancelled`'),
    '七态应以完整清单形式出现（避免读者以为还有别的）',
  );
});

test('9.0.0：六态回报 + 五种非终态映射逐条出现（契约 §3.3；1.97.0 report 收紧）', () => {
  for (const report of SIX_REPORTS) {
    assert.ok(SECTION.includes(report), `section 缺六态之一：${report}`);
  }
  // 六态清单（分隔符可能是 `/` 或 `|`）；只要求六项按序出现，不钉分隔符。
  assert.match(
    SECTION,
    /progress[\s/|]+waiting[\s/|]+ready[\s/|]+blocked[\s/|]+failed[\s/|]+dropped/u,
    'section 必须按序给出六态清单',
  );
  for (const [from, to] of REPORT_MAPPING.filter(([from]) => from !== 'dropped')) {
    assert.ok(SECTION.includes(`\`${from}→${to}\``), `section 缺映射 ${from}→${to}`);
  }
  // 1.97.0：report 工具只收非终态五种；dropped→cancelled 只能由指挥官用 update 结算。
  assert.ok(SECTION.includes('不在该工具里'), '必须写清 dropped 不在 report 工具里');
  assert.ok(SECTION.includes('`dropped`（→`cancelled`）'), 'dropped 的终态映射要说明由指挥官做');
  // ready 的特殊语义：记成"可验收"但不新造状态。
  assert.ok(SECTION.includes('另记"可验收"，不新造状态'), 'ready 的语义要写清（不新造状态）');
});

test('9.0.0：证据种类与可回查性（契约 §3.4）', () => {
  for (const kind of EVIDENCE_KINDS) {
    assert.ok(SECTION.includes(`\`${kind}\``), `section 缺证据种类：${kind}`);
  }
  assert.ok(SECTION.includes('**前五种才算可回查证据，`note` 不算**'), '必须写清 note 不可回查');
  assert.ok(SECTION.includes('没有 `ref` 的证据同样不算'), 'ref 为空的证据不算');
  // 长文有同样的口径（skill 里也要能查到）。
  for (const phrase of ['可回查', 'legacy-ticket', '`note`']) {
    assert.ok(LONG.includes(phrase), `长文缺证据口径：${phrase}`);
  }
});

test('9.0.0：完成门禁四条件逐条出现（acceptance / evidence / 子树 / 依赖）', () => {
  // 任务要求：done 需 acceptance 全 pass + 可回查证据 + 子树无 running + 依赖已完成（契约 §9.1）。
  for (const phrase of [
    '验收判据**全部 `pass`**',
    '至少一条**可回查证据**',
    '子树没有 `running` 的下级',
    '依赖（`deps`）全部 `done`',
  ]) {
    assert.ok(SECTION.includes(phrase), `section 缺完成门禁条件：${phrase}`);
  }
  assert.ok(SECTION.includes('缺什么补什么'), '门禁要说明"缺什么补什么"');
  // 长文里四条件也要在（skill 是一份完整说明）。
  for (const phrase of ['验收判据**全部', '可回查证据', '子树没有', '依赖（`deps`）']) {
    assert.ok(LONG.includes(phrase), `长文缺完成门禁条件：${phrase}`);
  }
});

test('9.0.0：Resume Brief——启动/恢复/fork/压缩后注入，接着做不重来', () => {
  for (const phrase of ['Resume Brief', '启动 / 恢复 / fork / 上下文压缩后', '接着做，不要从零重来', '不要重做已完成项']) {
    assert.ok(SECTION.includes(phrase), `section 缺 Resume Brief 口径：${phrase}`);
  }
  assert.ok(LONG.includes('Resume Brief'), '长文缺 Resume Brief 一节');
  assert.ok(LONG.includes('未完成任务'), 'Resume Brief 只列未完成任务');
});

test('9.0.0：legacy 任务不自动推进，先请用户确认', () => {
  for (const phrase of ['legacy', '不自动唤醒、不自动推进', '`confirmed_by_user`']) {
    assert.ok(SECTION.includes(phrase), `section 缺 legacy 口径：${phrase}`);
  }
  // 写保护提示：账本未迁移时不落盘，别当成失败。
  for (const phrase of ['账本未迁移', 'write_protected', 'commander-migrate']) {
    assert.ok(SECTION.includes(phrase), `section 缺写保护口径：${phrase}`);
  }
});

test('9.0.0：协议明确要求用 commander_ticket_create / _update / tickets 三个工具', () => {
  for (const tool of ['commander_ticket_create', 'commander_ticket_update', 'commander_tickets']) {
    assert.ok(SECTION.includes(tool), `section 缺工具名：${tool}`);
    assert.ok(LONG.includes(tool), `长文缺工具名：${tool}`);
  }
});

// ------------------------------------------------ 监督器（9.0.0 核心） ---

test('9.0.0：监督器 12 条规则与契约 §7.2 逐字一致（不多不少、顺序一致）', () => {
  const contractCodes = supervisorCodesFromContract();
  assert.equal(contractCodes.length, 12, '契约 §7.2 应有 12 条规则');
  const guideCodes = SUPERVISOR_RULE_GUIDE.map((rule) => rule.code);
  assert.deepEqual(guideCodes, contractCodes, '协议里的 12 条规则必须与契约 §7.2 完全一致');
  // guide 的结构：code / kind / detail 都非空。
  for (const rule of SUPERVISOR_RULE_GUIDE) {
    assert.match(rule.code, /^[a-z][a-z0-9-]*$/u, `规则 code 应为 kebab-case：${rule.code}`);
    assert.ok(['record', 'context', 'wake', 'notify', 'gate'].includes(rule.kind), `非法 kind：${rule.kind}`);
    assert.ok(rule.detail.trim().length > 0, `${rule.code} 的说明不能为空`);
  }
});

test('9.0.0：section 列出全部 12 条规则 code（模型能识别催办来源）', () => {
  for (const code of supervisorCodesFromContract()) {
    assert.ok(SECTION.includes(`\`${code}\``), `section 缺监督器规则：${code}`);
  }
});

test('9.0.0：长文逐条说明监督器规则（code + kind + 动作）', () => {
  const guideAt = LONG.indexOf('### 监督器：12 条确定性规则');
  assert.ok(guideAt > 0, '长文缺监督器一节');
  const guideBlock = LONG.slice(guideAt);
  for (const rule of SUPERVISOR_RULE_GUIDE) {
    assert.ok(guideBlock.includes(`\`${rule.code}\``), `长文缺规则：${rule.code}`);
    assert.ok(guideBlock.includes(`（${rule.kind}）`), `长文缺 kind：${rule.kind}`);
  }
  // 说明它替模型做什么（而不是让模型自己轮询）。
  for (const phrase of ['同一 tick 内最多 3 条', 'dedupeKey', '不要自己定期自查']) {
    assert.ok(guideBlock.includes(phrase), `长文监督器一节缺：${phrase}`);
  }
});

test('9.0.0：监督器口径——收到催办照做、不要自己轮询/设定时器；next_action 在场', () => {
  for (const phrase of ['监督器自动催办与续跑', '不要定期自查、不要设定时器、不要反复 `list_agents`', '`next_action`']) {
    assert.ok(SECTION.includes(phrase), `section 缺监督器动作口径：${phrase}`);
  }
  // 长文里 `schedule_create` 只能以"不要用它设进度自查"的身份出现（前后窗口内必须有否定词）。
  for (const match of LONG.matchAll(/`schedule_create`/gu)) {
    const at = match.index ?? 0;
    const window = LONG.slice(Math.max(0, at - 80), at + 80);
    assert.ok(/不要|禁止|别|不许/u.test(window), `schedule_create 只应出现在否定语境：${window}`);
  }
});

test('9.0.0：面板上的 attention 摘要是"合并成一条"，不是每条一提醒', () => {
  const rule = SUPERVISOR_RULE_GUIDE.find((item) => item.code === 'waiting-person-digest');
  assert.ok(rule, '缺 waiting-person-digest');
  assert.ok(rule.detail.includes('合并成**一条**'), rule.detail);
  assert.ok(rule.detail.includes('要用户决定什么'), '摘要要写清要用户决定什么');
});

// ------------------------------------------------------- 禁用概念残留 ---

test('9.0.0：渲染层不再出现同步看板 / 计划镜像 / 停滞看门狗等已删概念', () => {
  for (const [label, text] of [['section', SECTION], ['opening', OPENING], ['长文', LONG]]) {
    for (const concept of REMOVED_CONCEPTS) {
      assert.ok(!text.includes(concept), `${label} 仍残留已删概念：${concept}`);
    }
  }
});

// ------------------------------------------------- 2.1.0：计划账本 = 时间线 ---

test('2.1.0：渲染层把计划交给时间线，且不再教模型用 `todo_write` 记计划', () => {
  const timelineTools = ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply'];
  // ① 该出现的：**长文**要点名全部五件（它是 skill 正文，模型按需加载时才看得到细节）；
  //    section / opening 是每轮注入的那份，只留"写哪里"的三件起步动作——五件全列一遍是
  //    常驻冗余（预算门禁 test/33 就是在拦这个）。
  for (const tool of timelineTools) {
    assert.ok(LONG.includes(tool), `长文缺时间线工具 ${tool}`);
  }
  for (const [label, text] of [['section', SECTION], ['opening', OPENING]]) {
    for (const tool of ['timeline_tree', 'timeline_tasks', 'timeline_pull']) {
      assert.ok(text.includes(tool), `${label} 缺时间线工具 ${tool}`);
    }
    assert.ok(text.includes('todo_write'), `${label} 必须明确说明 todo_write 不存在（否则模型会去找）`);
    assert.match(text, /不存在|不在本模式的工具表里|不要找它/u, `${label} 缺少"todo_write 不可用"的可执行表述`);
  }
  // ② 不该出现的：任何"用 todo_write 记计划 / 当进度板"的正向指令。
  //    用碎片拼接，避免这条防回归断言自己被 `git grep todo_write` 命中。
  const forbidden = [
    ['用', '`todo_write` 把计划记下来'],
    ['`todo_write`', '（这是给用户和你自己看的进度板）'],
    ['思考、规划、拆分、', '`todo_write`'],
    ['`create_worktree`'],
    ['`desktop_mouse_', '*`'],
    ['`desktop_key_press`'],
    ['`desktop_ui_invoke`'],
  ].map((parts) => parts.join(''));
  for (const [label, text] of [['section', SECTION], ['opening', OPENING], ['长文', LONG]]) {
    for (const phrase of forbidden) {
      assert.ok(!text.includes(phrase), `${label} 仍残留旧口径：${phrase}`);
    }
  }
});

test('2.1.0：过时的执行类工具名已按 0.3.0-rc.1 更新（cua_run_code / ssh_desktop_* / enter_worktree）', () => {
  // 长文里列举"什么算执行操作"时，工具名必须真实存在——点名不存在的工具会让模型
  // 去找一个它没有的东西（工作区约定 §14.8「模型可见文案与能力一致」）。
  for (const name of ['cua_run_code', 'ssh_desktop_', 'enter_worktree', 'exit_worktree']) {
    assert.ok(LONG.includes(name), `长文缺当前工具名 ${name}`);
  }
  // 本机桌面已由运行时 cua 提供，desktop-control 0.8.0 不再注册 `desktop_*`。
  assert.ok(!LONG.includes('`desktop_'), '长文不应再点名已移除的 desktop_* 工具');
});

test('9.0.0：不再有旧工单状态列表（review / blocked / failed / waiting 作为状态）', () => {
  for (const text of [SECTION, LONG]) {
    assert.ok(!text.includes('`review / blocked / failed / waiting`'), '旧工单状态列表必须删除');
    assert.ok(!text.includes('真实工单状态'), '不得再把工单状态当事实源');
  }
});

test('9.0.0：旧导出名不再存在（SETTLEMENT_RULES / TICKET_RULES / SETTLEMENT_RULES_NO_BOARD）', () => {
  for (const stale of ['SETTLEMENT_RULES', 'SETTLEMENT_RULES_NO_BOARD', 'TICKET_RULES', 'TICKET_RULES_OPTIONAL']) {
    assert.equal(protocol[stale], undefined, `旧导出 ${stale} 应已删除（改名为 9.0.0 语义）`);
  }
  // 新导出都在。
  for (const name of ['TASK_REGISTER_RULES', 'LEDGER_USAGE_RULES', 'LEDGER_STRICT_RULES', 'SUPERVISOR_RULE_GUIDE']) {
    assert.ok(protocol[name] !== undefined, `缺少 9.0.0 导出：${name}`);
  }
});

test('9.0.0：旧的 syncBoard 选项被忽略（协议不再有"有没有看板"的分支）', () => {
  assert.equal(renderCommanderSection({ syncBoard: true }), SECTION);
  assert.equal(renderCommanderSection({ syncBoard: false }), SECTION);
});

// ------------------------------------------------------- 工具描述 ---

test('9.0.0：skill 名是 kebab-case，描述与 whenToUse 与新语义一致', () => {
  assert.match(SKILL_NAME, /^[a-z][a-z0-9-]*$/u);
  assert.equal(SKILL_NAME, 'commander-mode');
  // 工具描述也要反映"登记册 + 监督器"，否则模型在技能目录里看到的还是旧口径。
  for (const phrase of ['任务登记册', '监督器', '小组长']) {
    assert.ok(SKILL_DESCRIPTION.includes(phrase), `SKILL_DESCRIPTION 缺：${phrase}`);
  }
  for (const phrase of ['任务状态', 'Resume Brief', '小组长']) {
    assert.ok(SKILL_WHEN_TO_USE.includes(phrase), `SKILL_WHEN_TO_USE 缺：${phrase}`);
  }
  // 不得把"同步看板"之类的旧词写进工具描述。
  for (const text of [SKILL_DESCRIPTION, SKILL_WHEN_TO_USE]) {
    for (const concept of REMOVED_CONCEPTS) assert.ok(!text.includes(concept), `工具描述残留：${concept}`);
  }
});

// ------------------------------------------------------- 标准流程 ---

test('标准流程六步都在，确认步排在派发步之前', () => {
  assert.equal(FLOW_STEPS.length, 6);
  const ids = FLOW_STEPS.map((step) => step.id);
  assert.deepEqual(ids, ['recon', 'plan', 'confirm', 'dispatch', 'monitor', 'report']);
  assert.ok(ids.indexOf('confirm') < ids.indexOf('dispatch'));
  assert.ok(FLOW_STEPS[2].detail.includes('确认之前不许派活'));
});

test('9.0.0：标准流程的派发/监控/收尾步与新语义一致', () => {
  // 派发步：先建任务（登记册的入口）+ 再建板。
  assert.ok(FLOW_STEPS[3].detail.includes('先建**任务**'), FLOW_STEPS[3].detail);
  assert.ok(FLOW_STEPS[3].detail.includes('acceptance'));
  assert.ok(FLOW_STEPS[3].detail.includes('scope'));
  assert.ok(FLOW_STEPS[3].detail.includes('团队任务'));
  assert.ok(FLOW_STEPS[3].detail.includes('派发通道'), '派发步仍应指向派发通道一节');
  assert.ok(FLOW_STEPS[3].detail.includes('最合适'), '派发步仍要求"最合适"的小组长');
  // 监控步：登记册为准 + 监督器送达 + 状态不等于结果。
  for (const phrase of ['任务登记册', '监督器', '别轮询', '状态不等于结果', 'settlement notice']) {
    assert.ok(FLOW_STEPS[4].detail.includes(phrase), `监控步缺：${phrase}`);
  }
  // 收尾步：收尾门禁 + 对照登记册。
  for (const phrase of ['任务登记册', 'attention', '可回查证据', '必需 child 未结算']) {
    assert.ok(FLOW_STEPS[5].detail.includes(phrase), `收尾步缺：${phrase}`);
  }
});

// ------------------------------------------------------- 角色与拆分 ---

test('角色分工：主 agent 拥有结果，执行者拥有实现', () => {
  for (const phrase of ['产品负责人', '验收标准', '集成', '最终验收', '过度微拆', '最合适']) {
    assert.ok(SECTION.includes(phrase), `角色分工缺少：${phrase}`);
  }
  for (const phrase of ['产品负责人', '项目经理', '拥有结果', '开发执行']) {
    assert.ok(LONG.includes(phrase), `长文角色分工缺少：${phrase}`);
  }
});

test('按任务形状拆：六段工作流是可选 skill，不套模板', () => {
  assert.ok(SECTION.includes('### 按任务形状拆工作'));
  for (const rule of TASK_SHAPE_RULES) assert.ok(SECTION.includes(rule.title), `section 缺拆解规则：${rule.title}`);
  for (const phrase of ['不要按"六段"套模板', '不为了走流程制造依赖', '推荐顺序，不是门禁']) {
    assert.ok(SECTION.includes(phrase), `section 缺少：${phrase}`);
  }
  // 硬要求四条在（含可回查证据）。
  for (const phrase of ['可观察的验收判据', '可回查证据', '独立于实现者']) {
    assert.ok(SECTION.includes(phrase), `section 缺少硬要求：${phrase}`);
  }
  for (const specialist of PIPELINE_SPECIALISTS) {
    assert.ok(SECTION.includes(specialist.id), `section 缺专家 id：${specialist.id}`);
    assert.ok(SECTION.includes(leaderNameForSpecialist(specialist.id)), `section 缺小组长建议名：${specialist.lead}`);
  }
  for (const stage of PIPELINE_STAGES) assert.ok(SECTION.includes(stage), `section 缺六段阶段名：${stage}`);
});

test('验收与收口：每个任务三件事 + 门禁四条件', () => {
  assert.ok(SECTION.includes('### 验收与收口'));
  for (const rule of VERIFICATION_RULES) assert.ok(SECTION.includes(rule.title), `section 缺验收规则：${rule.title}`);
  for (const phrase of ['未提交视为该任务未完成', '任务板结算由 owner 小组长做', '门禁会核四件事', '经验教训']) {
    assert.ok(SECTION.includes(phrase), `section 缺少：${phrase}`);
  }
});

// ------------------------------------------------------- 派发通道 ---

test('派发通道硬规则：唯一通道 + 恢复阶梯 + 不换通道', () => {
  assert.ok(SECTION.includes('### 派发通道硬规则（7.0.0，不可配置、没有开关）'));
  for (const rule of DISPATCH_CHANNEL_RULES) {
    assert.ok(SECTION.includes(rule.title), `section 缺硬规则：${rule.title}`);
  }
  for (const phrase of [
    '指挥官只有一条派发通道：建小组长',
    '不是你的通道',
    '`workflow`',
    '`commander_worker_*`',
    '恢复阶梯',
    '需要小组长',
    '小组长已存在但 inactive',
    '小组长停滞 / 失败',
    '任何一步都不许换通道',
  ]) {
    assert.ok(SECTION.includes(phrase), `section 缺少：${phrase}`);
  }
});

test('派发通道的硬规则不得点名具体 specialist 工具名', () => {
  const joined = DISPATCH_CHANNEL_RULES.map((rule) => `${rule.title}${rule.detail}`).join('');
  assert.deepEqual(rosterToolNames(joined), [], '硬规则不得点名具体的 subagent_<id>');
});

test('紧凑版点名智能体团队的派发通道（含被禁的 wait_agent）', () => {
  for (const tool of ['subagent', 'send_message', 'list_agents', 'interrupt_agent', 'team_task_']) {
    assert.ok(SECTION.includes(tool), `紧凑版应点名 ${tool}`);
  }
  assert.ok(SECTION.includes('`wait_agent` 硬禁用'), SECTION);
  // `wait_agent` 只能以"被禁用"的身份出现，不能出现在可用通道清单里。
  for (const line of SECTION.split('\n').filter((item) => item.includes('wait_agent'))) {
    assert.ok(line.includes('禁用') || line.includes('禁止'), `wait_agent 只应出现在禁用语境：${line}`);
  }
});

// ------------------------------------------------------- 名册 ---

test('名册为空时，紧凑版绝不提到专职子代理通道', () => {
  const variants = [
    SECTION,
    renderCommanderSection({}),
    renderCommanderSection({ specialists: [], hasSpecialistTools: false }),
    renderCommanderSection({ specialists: [], hasSpecialistTools: true }),
    renderCommanderSection({ specialists: undefined }),
    renderCommanderSection({ specialists: 'not-an-array' }),
  ];
  for (const text of variants) {
    assert.deepEqual(rosterToolNames(text), [], '空名册不应出现名册生成的 subagent_<id> 工具名');
    assert.ok(!/specialist/i.test(text), '空名册不应出现 specialist');
    for (const line of text.split('\n').filter((item) => item.includes('subagent_<id>'))) {
      assert.ok(
        line.includes('不调用') || line.includes('不是') || line.includes('拒绝'),
        `泛指的一次性专家工具只应出现在否定语境：${line}`,
      );
    }
  }
  assert.ok(SECTION.includes('派活走**智能体团队**'));
  assert.ok(SECTION.includes('`subagent` / `subagent_fork` 建**小组长**'));
});

test('renderSpecialistRoster 空名册与非数组输入返回空串', () => {
  assert.equal(renderSpecialistRoster(), '');
  assert.equal(renderSpecialistRoster(null), '');
  assert.equal(renderSpecialistRoster({}), '');
  assert.equal(renderSpecialistRoster({ specialists: [] }), '');
  assert.equal(renderSpecialistRoster({ specialists: null }), '');
  assert.equal(renderSpecialistRoster({ specialists: 'nope' }), '');
  assert.equal(renderSpecialistRoster({ specialists: [null, 'x', {}, { id: '' }] }), '');
});

test('renderSpecialistRoster 逐个列出工具名、职责、模型，并对异常名册宽容', () => {
  for (const specialist of SPECIALISTS) {
    assert.ok(ROSTER.includes(`subagent_${specialist.id}`));
    assert.ok(ROSTER.includes(specialist.description));
    assert.ok(ROSTER.includes(`${specialist.provider}/${specialist.model}`));
  }
  assert.ok(ROSTER.includes('- `subagent_architect`'));
  const weird = renderSpecialistRoster({
    specialists: [{ id: '' }, { id: '   ' }, { id: 'dup', description: '第一次出现' }, { id: 'dup', description: '重复项' }],
  });
  assert.ok(weird.includes('- `subagent_dup`'));
  assert.ok(weird.includes('第一次出现'));
  assert.ok(!weird.includes('重复项'));
  assert.equal((weird.match(/subagent_dup/g) ?? []).length, 1);
  const fallback = renderSpecialistRoster({ specialists: [{ id: 'solo' }] });
  assert.ok(fallback.includes('默认模型'));
  assert.ok(fallback.includes('未写职责'));
});

test('名册非空时 section 列出每个工具并保留登记册口径', () => {
  for (const specialist of SPECIALISTS) {
    assert.ok(ROSTER_SECTION.includes(`subagent_${specialist.id}`));
    assert.ok(ROSTER_SECTION.includes(specialist.description));
  }
  assert.ok(ROSTER_SECTION.includes('只有小组长用'));
  assert.ok(ROSTER_SECTION.includes('这条通道**不属于你**'));
  // 名册版同样要带登记册与监督器（它们与通道无关）。
  assert.ok(ROSTER_SECTION.includes('### 任务登记册与监督器（状态事实源）'));
  for (const code of supervisorCodesFromContract().slice(0, 3)) {
    assert.ok(ROSTER_SECTION.includes(`\`${code}\``), `名册版缺监督器规则：${code}`);
  }
});

test('未声明 hasSpecialistTools 时按名册非空推断', () => {
  const inferred = renderCommanderSection({ specialists: SPECIALISTS });
  assert.equal(inferred, ROSTER_SECTION);
});

test('名册非空但工具没挂载时降级，不点名不存在的具体工具', () => {
  const degraded = renderCommanderSection({ specialists: SPECIALISTS, hasSpecialistTools: false });
  assert.ok(degraded.includes('没有挂载'));
  assert.ok(degraded.includes('不要调用不存在的工具'));
  assert.ok(!degraded.includes('subagent_architect'));
});

test('开场文本在紧凑版之上加了"现在做什么"', () => {
  assert.ok(OPENING.startsWith(SECTION));
  assert.ok(OPENING.includes('现在做什么'));
  assert.ok(OPENING.includes('不要 spawn 子代理'));
});

// ------------------------------------------------------- 共享写与 git ---

test('共享文件与 git 协作：六组规则都在，且逐条渲染进 section', () => {
  assert.ok(Array.isArray(SHARED_WRITE_GIT_RULES));
  assert.ok(SHARED_WRITE_GIT_RULES.length >= 6);
  const ids = SHARED_WRITE_GIT_RULES.map((rule) => rule.id);
  assert.equal(new Set(ids).size, ids.length, 'id 必须唯一');
  for (const rule of SHARED_WRITE_GIT_RULES) {
    for (const field of ['id', 'title', 'detail', 'why']) {
      assert.equal(typeof rule[field], 'string', `${rule.id} 的 ${field} 必须是字符串`);
      assert.ok(rule[field].trim().length > 0, `${rule.id} 的 ${field} 不能为空`);
    }
    assert.ok(SECTION.includes(rule.title), `section 缺少规则标题：${rule.title}`);
  }
  for (const phrase of [
    '文件级唯一写者', '唯一 owner', '文件名前缀认领', '不可写清单', '真串行',
    'git 写操作唯一窗口', 'GIT_INDEX_FILE', '提交窗口', '逐路径', 'git add -A',
    'git diff --cached --name-status', 'git restore --staged', '连续两次提交失败',
    '只做提交的专员', 'index.lock', '外部并发写者', '隔离索引', '不替别人补 tag',
  ]) {
    assert.ok(SECTION.includes(phrase), `section 缺少共享写规则：${phrase}`);
  }
  assert.ok(SECTION.includes('**派单五步**'));
  assert.ok(SECTION.includes('**两条自检**'));
  assert.ok(SECTION.includes('此刻这个文件有几个写者'));
  assert.ok(SECTION.includes('此刻有几个 agent 能执行 git add/commit'));
});

test('共享写的长文节保留规则 + 为什么 + 事故证据', () => {
  const start = LONG.indexOf('## 共享文件与 git 协作（多小组长 / 多子智能体）');
  const end = LONG.indexOf('\n## 标准流程');
  assert.ok(start > 0 && end > start, '长文缺共享 gif 一节');
  const block = LONG.slice(start, end);
  for (const rule of SHARED_WRITE_GIT_RULES) {
    assert.ok(block.includes(`### ${rule.title}`), `长文缺规则：${rule.title}`);
    assert.ok(block.includes('> 为什么：'), '规则条目必须带「为什么」');
  }
  for (const phrase of ['index.lock', 'Permission denied', 'GIT_INDEX_FILE', '只做提交的专员', 't-888', 't-889', 't-892', 'seq 35207']) {
    assert.ok(block.includes(phrase), `长文事故证据缺少：${phrase}`);
  }
});

// ------------------------------------------------------- 团队模型 / 多通道 ---

test('section 含团队模型小节与三层指挥链口径（唯一正文来源）', () => {
  assert.ok(SECTION.includes('### 团队模型：指挥官 → 小组长 → 子智能体'));
  for (const phrase of ['小组长', '子智能体', 'maxDepth: 2', 'subagent.maxActiveSubagents', '一个团队一个任务']) {
    assert.ok(SECTION.includes(phrase), `section 缺少团队模型口径：${phrase}`);
  }
  for (const line of TEAM_MODEL_BRIEF) {
    assert.ok(SECTION.includes(line), `section 缺少 TEAM_MODEL_BRIEF 行：${line.slice(0, 40)}`);
  }
  // 团队模型正文只有一份：长文原样拼接（只降标题层级）。
  const TEAM_MODEL_AS_SECTION = TEAM_MODEL.replace(/^# /u, '## ');
  assert.ok(LONG.includes(TEAM_MODEL_AS_SECTION), '长文必须原样拼接 TEAM_MODEL');
  for (const rule of TEAM_MODEL_RULES) assert.ok(LONG.includes(rule.title), `长文缺团队模型规则：${rule.title}`);
  for (const level of HIERARCHY_LEVELS) assert.ok(LONG.includes(`L${level.level} ${level.name}`), `长文缺层级 L${level.level}`);
});

test('通道配比（Team 优先）只在有 specialist 时渲染', () => {
  assert.ok(ROSTER_SECTION.includes('通道配比：Team 优先'));
  for (const rule of TEAM_FIRST_RULES) assert.ok(ROSTER_SECTION.includes(rule.title), `缺 Team 优先规则：${rule.title}`);
  const teamOnly = renderCommanderSection({ specialists: [], hasSpecialistTools: false });
  assert.ok(!teamOnly.includes('通道配比'), teamOnly);
  assert.ok(teamOnly.includes('建板必有主'));
});

test('7.0.1：工作流/Worker 不能作为指挥官的通道出现在任何指引里', () => {
  for (const phrase of [
    '改用 `workflow`',
    '用 `workflow` 扇出',
    '改用 `commander_worker_spawn`',
    '长任务用 Worker Session',
    '### 异步派工',
  ]) {
    assert.ok(!SECTION.includes(phrase), `section 仍有旧通道指引：${phrase}`);
    assert.ok(!LONG.includes(phrase), `长文仍有旧通道指引：${phrase}`);
  }
});

// ------------------------------------------------------- 可靠性 / a2a ---

test('可靠性纪律：状态、结算、证据、中断、改道、收尾门禁都在', () => {
  for (const phrase of [
    '`running`', '`inactive`', '都不表示完成', '前台调用返回', 'settlement notice',
    '不要为了消磨时间反复', '卡死只认具体证据', '耗时、沉默', 'interrupt 纪律', '已接受',
    '被中断或失败的 child 的任务仍未完成', '连续两次', '不得在必需 child 仍在跑',
    '一个 child 只背一个内聚任务', '复用同一个 child', '必须有可回查证据',
  ]) {
    assert.ok(SECTION.includes(phrase), `可靠性语义缺少：${phrase}`);
  }
  for (const phrase of ['settlement notice', '耗时、沉默', '已接受', '连续两次', '收尾门禁', '为什么：']) {
    assert.ok(LONG.includes(phrase), `长文可靠性缺少：${phrase}`);
  }
});

test('a2a 效率四条写进 section，且禁止等待覆盖整条链', () => {
  for (const phrase of ['派活一次写全', '先约定回报协议', '禁止等待', '回执即成功']) {
    assert.ok(SECTION.includes(phrase), `a2a 效率缺少：${phrase}`);
  }
  for (const phrase of ['连续跑到完成', 'list_agents', 'team_task_list', 'send_message', '硬禁用', '无开关', '【派工完成】', '结束回合', '整条链生效']) {
    assert.ok(SECTION.includes(phrase), `禁止等待缺少：${phrase}`);
  }
  for (const phrase of ['整条指挥链', '小组长也一样', '不要等下级', '没有开关']) {
    assert.ok(LONG.includes(phrase), `长文缺整条链口径：${phrase}`);
  }
});

// ------------------------------------------------------- 共享任务板投影 ---

test('teamBoard：缺省不渲染投影节；true 时渲染，且以登记册为事实源', () => {
  assert.ok(!SECTION.includes('共享任务板是登记册任务的投影'), '缺省不应出现投影小节');
  const withBoard = renderCommanderSection({ teamBoard: true });
  assert.ok(withBoard.includes('### 共享任务板是登记册任务的投影'));
  for (const rule of TEAM_BOARD_RULES) assert.ok(withBoard.includes(rule.title), `缺投影规则：${rule.title}`);
  for (const phrase of ['不要重复创建', '[commander:ticket=', '[ticket:t-N]', '以登记册七态为准', '只读板', '`done`']) {
    assert.ok(withBoard.includes(phrase), `投影小节缺少：${phrase}`);
  }
  // 旧的"4 个状态 = 真实工单状态"口径必须被替换。
  assert.ok(!withBoard.includes('真实工单状态'));
  assert.ok(!withBoard.includes('工单看板'));
  // 渲染层：opening 也透传 teamBoard。
  assert.ok(renderModeOpening({ teamBoard: true }).includes('### 共享任务板是登记册任务的投影'));
});

// ------------------------------------------------------- 建单 / 计划授权 ---

test('默认口径：建单可选，但状态只认登记册（渲染 LEDGER_USAGE_RULES）', () => {
  assert.ok(SECTION.includes('### 建单与计划授权（确定性门禁）'));
  for (const rule of LEDGER_USAGE_RULES) assert.ok(SECTION.includes(rule.title), `section 缺按需建单规则：${rule.title}`);
  assert.ok(SECTION.includes('建单是可选的，但状态只认登记册'));
  assert.ok(SECTION.includes('不会出现在登记册里'));
  assert.ok(!SECTION.includes('建单即派'), '默认不应渲染严格流程的"建单即派"');
});

test('1.87.4：两种建单口径都在决策点教「任务书五段」，且远程任务有明确定义', () => {
  const strict = renderCommanderSection({ requireMandate: true, requireTicket: true });
  assert.ok(SECTION.includes('任务书一次写全五段'), '默认口径缺任务书模板');
  assert.ok(strict.includes('建单时就把五段写全'), '严格口径缺任务书模板');
  for (const [label, text] of [['默认', SECTION], ['严格', strict]]) {
    assert.ok(text.includes('分工计划'), `${label} 缺分工计划要求`);
    assert.ok(text.includes('最小可交付产物'), `${label} 缺最小可交付产物要求`);
    assert.ok(text.includes('远程任务 = 要登录另一台机器执行/读取'), `${label} 缺远程任务定义（要排除 Git 远程仓库）`);
    assert.ok(text.includes('不要为了过门禁把事实改写成别的说法'), `${label} 未禁止改词规避门禁`);
  }
  assert.ok(SECTION.includes('只补任务书时**不要传 `status`**'), 'update 补任务书时不要带 status 的提示必须在默认口径里');
  assert.ok(SECTION.includes('**默认 6，0 = 不限**'), 'maxActiveTasks 文案要与 config.js 默认值 8 一致');
});

test('严格流程（requireMandate / requireTicket 打开）→ 渲染 LEDGER_STRICT_RULES', () => {
  for (const options of [{ requireMandate: true }, { requireTicket: true }, { requireMandate: true, requireTicket: true }]) {
    const text = renderCommanderSection(options);
    for (const rule of LEDGER_STRICT_RULES) assert.ok(text.includes(rule.title), `${JSON.stringify(options)} 缺少：${rule.title}`);
    for (const phrase of [PLAN_QUESTION_ID, PLAN_CONFIRM_LABEL, '[ticket:t-N]']) {
      assert.ok(text.includes(phrase), `${JSON.stringify(options)} 缺少：${phrase}`);
    }
    assert.ok(!text.includes('建单是可选的'), `${JSON.stringify(options)} 不应再写"可选"`);
  }
});

test('ledger:false 时不渲染任务登记册与建单授权两节（没有工具就不教）', () => {
  const noLedger = renderCommanderSection({ ledger: false });
  assert.ok(!noLedger.includes('### 任务登记册与监督器（状态事实源）'), noLedger.slice(0, 400));
  assert.ok(!noLedger.includes('### 建单与计划授权'), '关闭账本后不应出现建单授权');
  assert.ok(!noLedger.includes('共享任务板是登记册任务的投影'), '没有账本就没有投影');
  // 协议其余部分保持不变。
  assert.ok(noLedger.includes('### 绝对边界'));
  assert.ok(noLedger.includes('### 标准流程'));
});

// ------------------------------------------------------- 长度与兼容 ---

test('紧凑版长度受控：每轮注入，必须短于长文', () => {
  // 上限的作用是防"把细节都塞进 section"，不是精确配额：超了就说明该搬到长文了。
  // 9.0.0：原来的「结算同步（三同步 / 看板权威 / 收尾三查）」整块被「任务登记册与监督器」
  // 取代——七态、六态映射、证据种类、完成门禁、12 条规则都要每轮在场，所以预算从 14,000 提到 16,000。
  // 9.2.0：「完成三段式（改完 ≠ 完成 = 改动 + 验证 + 交付物）」必须每轮在场（现场反复出现
  // 「改完就停」），再放宽 500 字符到 16,500；超出就说明该把细节搬进长文。
  // 9.3.0（commander 1.55.0）：新增「远程任务三段式」（先探平台 / 长任务用 ssh_job / 远端取证），
  // 远程执行是本工作区的高频场景（单会话 800+ 次 ssh 调用），必须每轮在场，放宽到 17,800。
  // 1.58.0：新增「分工计划」（扇出 0~4 写进任务书）与「小组长自驱」，实测 39% 小组长不扇出、
  // 16/16 近 12 小时小组长静默 >15 分钟，两条都必须每轮在场，放宽到 19,200。
  // 1.66.0：新增「任务监督者」规则（跑偏时会被注入一句纠正，收到就照做），必须每轮在场，
  // 否则模型会把纠正当噪声；放宽到 20,400。
  // 1.96.0：新增「验收交给独立核对小组长（VERDICT）」与「先排查再问用户」两节——两者都是
  // 每轮必须约束行为的硬规则（前者决定能否 done，后者决定能不能打扰用户），所以放宽到 22,000
  // / 212 行；继续增长时应把细节搬进长文。
  const CHAR_BUDGET = 22_000;
  // 1.66.0：新增「任务监督者」规则（每轮必须在场），行数预算 190 → 196。
  const LINE_BUDGET = 212;
  for (const [label, text] of [
    ['默认 section', SECTION],
    ['启用名册 section', ROSTER_SECTION],
    ['开场', OPENING],
  ]) {
    assert.ok(text.split('\n').length <= LINE_BUDGET, `${label} 行数超限`);
    assert.ok(text.length <= CHAR_BUDGET, `${label} 有 ${text.length} 字符，超过 ${CHAR_BUDGET}`);
  }
  assert.ok(LONG.length > SECTION.length, '细节应该在 skill 长文里');
});

test('renderCommanderSection 向后兼容：不传 options 与传空对象等价', () => {
  assert.equal(renderCommanderSection(), renderCommanderSection({}));
  assert.equal(renderCommanderSection(null), SECTION);
  // 旧选项的效果不变。
  assert.ok(!renderCommanderSection({ confirmPlan: false }).includes('规划或拆分完成'));
  assert.ok(SECTION.includes('workflow'));
  assert.ok(SECTION.includes('写作用域'));
});

// ------------------------------------------------- 2.0.0：CC 变体已移除 ---

test('2.0.0：section 不再有 CC 变体，只有一个「子智能体」团队模型', () => {
  const ccSection = renderCommanderSection({ delegation: 'cc' });
  assert.equal(ccSection, SECTION, 'delegation 选项已无消费方：传什么都渲染同一份原生协议');
  assert.ok(!SECTION.includes('Claude Code'), 'section 不得再提 Claude Code 会话');
  assert.ok(!SECTION.includes('CC 产能纪律'), 'section 不得再有 CC 产能纪律');
  assert.ok(SECTION.includes('指挥官 → 小组长 → 子智能体'), '团队模型固定为子智能体');
});

// ------------------------------------ 远程任务三段式（0.4.0 / commander 1.55.0） ---

test('协议里有「远程任务三段式」规则：先探平台 / 长任务用 ssh_job / 远端取证', () => {
  assert.ok(SECTION.includes('远程任务三段式'), 'section 必须每轮提示远程工作契约');
  assert.ok(SECTION.includes('ssh_job'), '必须点名 ssh_job（长任务）');
  assert.ok(SECTION.includes('远端'), '必须要求远端取证');
});

// ------------------------------------------ 1.56.0：禁止重复催办 ---

test('1.56.0：协议里有「催办不是推进」规则，且点名已催次数与换人/上报出路', () => {
  assert.ok(SECTION.includes('催办不是推进'), 'section 必须提示重复催办无效');
  assert.ok(SECTION.includes('已催'), '必须让模型看到「已催 N 次」');
  assert.ok(SECTION.includes('supersedes'), '必须给出换人接管的确定做法');
});

// ------------------------------------------ 1.57.0：回合吞吐 ---

test('1.57.0：协议里有「一回合推进多条」规则（指挥官默认并行）', () => {
  // 该规则属于「任务登记册与监督器」段：只有 taskRegister 开启时才渲染进 section，
  // 所以既断言规则常量在场，也断言"开启登记册后的渲染文本"里能看到。
  const rule = TASK_REGISTER_RULES.find((item) => item.id === 'parallel-advance');
  assert.ok(rule !== undefined, 'TASK_REGISTER_RULES 必须含 parallel-advance');
  assert.ok(rule.detail.includes('至少同时推进 2 件'), rule.detail);
  assert.ok(rule.detail.includes('只催办不算推进'), rule.detail);

  const rendered = protocol.renderCommanderSection({ taskRegister: true });
  assert.ok(rendered.includes('并行'), '开启登记册时渲染文本必须提到并行推进');
  assert.ok(rendered.includes('至少同时推进 2 件'), rendered.slice(0, 200));
});
