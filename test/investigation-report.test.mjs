/**
 * `skills/investigation-report` 的契约测试（5.8.0）。
 *
 * 这套调研方法论来自真实会话 `session-1177b69a-24b4-421d-8be5-40643ef0b0fc`
 * （wu-da-investigation 调查报告项目）：五阶段计划树、证据分级与 S 码来源登记、
 * 独立审查员先建独立基线、候选冻结 SHA-256、fail→修订→复验、独立审计员审审查过程、
 * 最终交付哈希/压缩包/脱敏全量复核。测试钉住四件事：
 *
 * 1. DSH 技能格式合法（frontmatter 只有 name/description/whenToUse/metadata，
 *    name 与目录名一致，description/whenToUse 非空）；
 * 2. 主体与四份 references 覆盖关键判据（缺一条即视为方法论退化成「普通写作模板」）；
 * 3. references 可达且不是空壳；工具引用都是真实可用工具名；
 * 4. 已接入工作流索引、剧组协议/L1 角色/任务预设/README（防「写了没人加载」）。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { COMMANDER_PROTOCOL, renderCommanderSection } from '../lib/protocol.js';
import { LEAD_ROLE_TEXT } from '../lib/lead-role.js';
import { WORKFLOW_PROTOCOL, WORKFLOW_SKILLS } from '../lib/workflow.js';
import { DEFAULT_TASK_ROLES, DEFAULT_TASK_TEAMS } from '../lib/presets.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const SKILL_DIR = path.join(ROOT, 'skills', 'investigation-report');
const SKILL_PATH = path.join(SKILL_DIR, 'SKILL.md');
const REFERENCE_FILES = Object.freeze([
  'references/evidence-and-sources.md',
  'references/review-and-audit.md',
  'references/delivery-and-verification.md',
  'references/report-structure-and-task-books.md',
]);

/** 读原文并拆出 frontmatter。 */
function readSkill() {
  const raw = fs.readFileSync(SKILL_PATH, 'utf8');
  const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/u);
  assert.ok(match, 'SKILL.md 必须有 frontmatter');
  const [, frontmatter, body] = match;
  const fields = {};
  for (const line of frontmatter.split('\n')) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/u);
    if (!kv) continue;
    fields[kv[1]] = kv[2].replace(/^['"]|['"]$/gu, '');
  }
  return { raw, fields, body };
}

test('技能文件齐全：frontmatter 合法、name 与目录名一致、描述与触发条件非空', () => {
  assert.ok(fs.existsSync(SKILL_PATH), `缺少 ${SKILL_PATH}`);
  const { fields } = readSkill();
  assert.equal(fields.name, 'investigation-report', 'name 必须等于目录名');
  assert.ok(fields.description.length > 120, 'description 要写清触发条件与边界');
  assert.match(fields.description, /调研|取证|报告/u);
  assert.match(fields.description, /不把用户假设当结论|不把 AI 生成内容当事实来源/u);
  assert.ok(fields.whenToUse.length > 20, 'whenToUse 不能为空');
  for (const key of Object.keys(fields)) {
    assert.ok(['name', 'description', 'whenToUse', 'metadata'].includes(key), `非法 frontmatter 键：${key}`);
  }
  for (const rel of REFERENCE_FILES) {
    const file = path.join(SKILL_DIR, rel);
    assert.ok(fs.existsSync(file), `缺少参考件 ${rel}`);
    assert.ok(fs.statSync(file).size > 2500, `参考件 ${rel} 过短（像占位空壳）`);
  }
});

test('五阶段计划树与角色/写作用域分离都在场', () => {
  const { body } = readSkill();
  for (const leaf of ['source-baseline', 'evidence-probe', 'draft-report', 'independent-verify', 'final-delivery']) {
    assert.ok(body.includes(leaf), `SKILL.md 缺五阶段叶子：${leaf}`);
  }
  assert.match(body, /五阶段计划树/u);
  for (const scope of ['research/source/', 'research/evidence/', 'report/', 'qa/', 'audit/', 'deliverables/']) {
    assert.ok(body.includes(scope), `SKILL.md 缺写作用域：${scope}`);
  }
  assert.ok(body.includes('独立审查员') && body.includes('独立审计员'), '必须点名 verifier 与 auditor');
});

test('证据学规则：五类信息 / A-B-C 分级 / 防通胀 / S 码 / 伪节点 / 访问限制', () => {
  const { body } = readSkill();
  assert.match(body, /五类信息/u);
  assert.ok(body.includes('用户假设') && body.includes('原始材料直接可见') && body.includes('AI 生成内容') && body.includes('外部可核事实') && body.includes('报告推断'));
  assert.match(body, /证据等级/u);
  assert.match(body, /AI 生成内容.*C 级|最高 C/u, '必须写明 AI 生成内容最高 C 级');
  assert.ok(body.includes('S 码'), '必须写明 S 码来源登记表');
  assert.ok(body.includes('source_register'));
  assert.ok(body.includes('伪节点'), '时间线必须单列伪节点');
  assert.ok(body.includes('访问限制'));
  assert.ok(body.includes('降格') || body.includes('升格') || body.includes('不迎合'));
  const evidenceRef = fs.readFileSync(path.join(SKILL_DIR, 'references', 'evidence-and-sources.md'), 'utf8');
  for (const phrase of ['A（文本）', '防通胀', '可检验命题', 'crosswalk', '伪节点', '检索日志', '隐私', '访问限制']) {
    assert.ok(evidenceRef.includes(phrase), `evidence-and-sources.md 缺关键判据：${phrase}`);
  }
});

test('审查与审计：独立基线 / Tier A-B-C / 阻断-应修-建议 / fail→复验 / 审计员', () => {
  const { body } = readSkill();
  assert.match(body, /独立基线/u);
  assert.match(body, /先建.*基线|先做.*基线|独立基线先行/u);
  assert.ok(body.includes('阻断') && body.includes('应修') && body.includes('建议'));
  assert.ok(body.includes('fail') && body.includes('pass'));
  assert.ok(body.includes('SHA-256') || body.includes('哈希'));
  assert.ok(body.includes('脱敏'));
  assert.ok(body.includes('交付说明'));
  const reviewRef = fs.readFileSync(path.join(SKILL_DIR, 'references', 'review-and-audit.md'), 'utf8');
  for (const phrase of ['Tier A', 'Tier B', 'Tier C', 'review_log', 'independent_baseline', '阻断', '应修', '建议', 'auditor', '只写 `qa/`']) {
    assert.ok(reviewRef.includes(phrase), `review-and-audit.md 缺关键判据：${phrase}`);
  }
  const deliveryRef = fs.readFileSync(path.join(SKILL_DIR, 'references', 'delivery-and-verification.md'), 'utf8');
  for (const phrase of ['SHA256SUMS', 'testzip', 'deliverables/', 'document_convert', 'document_render', '脱敏', '交付说明', '最终交付件复核']) {
    assert.ok(deliveryRef.includes(phrase), `delivery-and-verification.md 缺关键判据：${phrase}`);
  }
  const taskRef = fs.readFileSync(path.join(SKILL_DIR, 'references', 'report-structure-and-task-books.md'), 'utf8');
  for (const phrase of ['source-baseline', 'evidence-probe', 'draft-report', 'independent-verify', 'final-delivery', 'verifier', 'auditor', 'commander_task_report', '[task:task-']) {
    assert.ok(taskRef.includes(phrase), `report-structure-and-task-books.md 缺关键要素：${phrase}`);
  }
});

test('references 链接可达、不写工作量估算、不把历史专名当通用规则', () => {
  const { body } = readSkill();
  for (const rel of REFERENCE_FILES) {
    assert.ok(body.includes(`\`${rel}\``), `SKILL.md 未指向参考件：${rel}`);
  }
  const all = [body, ...REFERENCE_FILES.map((rel) => fs.readFileSync(path.join(SKILL_DIR, rel), 'utf8'))].join('\n');
  for (const forbidden of ['人日', '人天', '人月', '工期']) {
    assert.ok(!all.includes(forbidden), `调研方法文本不应出现工作量估算：${forbidden}`);
  }
  // 案例专名只允许出现在证据映射文档，不应硬编码进通用技能（避免把个案当规则）。
  for (const proper of ['武大', '女拳', '朱俊勇', '徐顺生', '杨某媛', '军书十二卷']) {
    assert.ok(!all.includes(proper), `通用技能不应硬编码个案专名：${proper}`);
  }
});

test('接入检查：工作流索引 / 协议 / L1 角色 / 任务预设 / README 都能发现它', () => {
  assert.ok(WORKFLOW_SKILLS.includes('investigation-report'), 'WORKFLOW_SKILLS 缺 investigation-report');
  assert.ok(WORKFLOW_PROTOCOL.includes('`investigation-report`'), '工作流协议索引未指向它');
  const section = renderCommanderSection({});
  assert.ok(section.includes('`investigation-report`'), '常驻协议未提示调研报告任务加载它');
  assert.ok(COMMANDER_PROTOCOL.includes('`investigation-report`'), '指挥官手册未提调研报告方法');
  assert.ok(COMMANDER_PROTOCOL.includes('独立原始材料基线'), '指挥官手册缺独立基线要求');
  assert.ok(LEAD_ROLE_TEXT.includes('`investigation-report`'), 'L1 角色块未提示加载调研方法');

  const analyst = DEFAULT_TASK_ROLES.find((role) => role.id === 'analyst');
  const reviewer = DEFAULT_TASK_ROLES.find((role) => role.id === 'reviewer');
  const projectLead = DEFAULT_TASK_ROLES.find((role) => role.id === 'project-lead');
  const reviewTeam = DEFAULT_TASK_TEAMS.find((team) => team.id === 'investigation');
  assert.ok(analyst.persona.includes('investigation-report'), 'analyst 岗位未接入调研方法');
  assert.ok(reviewer.persona.includes('独立原始材料基线'), 'reviewer 岗位未接入独立基线步骤');
  assert.ok(projectLead.persona.includes('五阶段'), 'project-lead 岗位未接入五阶段与冻结哈希');
  assert.ok(reviewTeam.description.includes('五阶段'), 'investigation 团队描述未更新');

  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes('investigation-report'), 'README 未介绍 investigation-report 技能');
  assert.ok(readme.includes('调研与评估报告'), 'README 缺调研报告方法说明');
});

test('第二轮实践：参照物解析 / 内部公开分离 / 多轮复验 / 冻结链与交付包校验', () => {
  const { body } = readSkill();
  const evidenceRef = fs.readFileSync(path.join(SKILL_DIR, 'references', 'evidence-and-sources.md'), 'utf8');
  const reviewRef = fs.readFileSync(path.join(SKILL_DIR, 'references', 'review-and-audit.md'), 'utf8');
  const deliveryRef = fs.readFileSync(path.join(SKILL_DIR, 'references', 'delivery-and-verification.md'), 'utf8');
  const taskRef = fs.readFileSync(path.join(SKILL_DIR, 'references', 'report-structure-and-task-books.md'), 'utf8');

  for (const phrase of ['参照物', 'reference-spec', '内部工作区', '多轮验收', 'mtime_ns', '专属子目录', '无关既有文件', '脱敏写成全局字符串替换']) {
    assert.ok(body.includes(phrase), `SKILL.md 缺第二轮实践要点：${phrase}`);
  }
  for (const phrase of ['参照物解析', '必须复刻', '可适配', '不要照搬', '内部工作区', '脱敏不是全局字符串替换', '公开版']) {
    assert.ok(evidenceRef.includes(phrase), `evidence-and-sources.md 缺第二轮实践要点：${phrase}`);
  }
  for (const phrase of ['参照物保真', '多轮安排', '冻结 TSV', '脱敏误伤引文', 'mtime_ns']) {
    assert.ok(reviewRef.includes(phrase), `review-and-audit.md 缺第二轮实践要点：${phrase}`);
  }
  for (const phrase of ['冻结清单（TSV）', 'mtime_ns', '专用子目录', 'README 计数', '两遍静态目录', '脱敏不得误伤引文', '字节级复制']) {
    assert.ok(deliveryRef.includes(phrase), `delivery-and-verification.md 缺第二轮实践要点：${phrase}`);
  }
  for (const phrase of ['参照物复刻型报告', 'reference-spec', 'content-framework', 'render-toolchain', 'acceptance-baseline', 'report-work/', 'deliverables/<报告子目录>']) {
    assert.ok(taskRef.includes(phrase), `report-structure-and-task-books.md 缺第二轮实践要点：${phrase}`);
  }

  const section = renderCommanderSection({});
  assert.ok(section.includes('参照物解析') && section.includes('多轮复验'), '常驻协议未提示参照物解析/多轮复验');
  assert.ok(COMMANDER_PROTOCOL.includes('参照物解析') && COMMANDER_PROTOCOL.includes('多轮复验'));
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes('reference-spec'), 'README 未介绍参照物解析线');
  assert.ok(readme.includes('多轮复验') || readme.includes('多轮验收'), 'README 未介绍多轮复验');
  assert.ok(readme.includes('mtime_ns'), 'README 未说明冻结清单口径');
});
