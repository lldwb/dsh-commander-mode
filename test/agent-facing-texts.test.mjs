/**
 * 模型可见文案的「能力一致性」门禁（1.97.2）。
 *
 * ## 为什么需要
 *
 * 本插件出过至少两次「提示指向不存在/不可用的能力」：
 * - 旧版让执行者用 `commander_ticket_update` 回报，而执行者工具表里根本没有它（1.97.0 修）；
 * - 收紧为五态后，协议仍写 `dropped→cancelled` 由 report 映射（1.97.0 独立审查 M1）。
 *
 * 这类缺陷**单测全绿、Sandbox 也能加载**，因为文本只是字符串；只有 grep/真实会话能发现。
 * 这条测试把「模型可见文本里出现的 commander_* 工具名必须真的存在」变成可执行门禁。
 *
 * 范围：`renderCommanderSection()` / `renderModeOpening()` / `COMMANDER_PROTOCOL` /
 * `WORK_DISCIPLINE` / `WORK_DISCIPLINE_BRIEF`（模型会读到的部分）+ README 工具表。
 * 不扫源码注释：那里允许出现历史名（如已删除的 `commander_worker_*`）。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { WORK_DISCIPLINE, WORK_DISCIPLINE_BRIEF } from '../lib/discipline.js';
import { COMMANDER_PROTOCOL, renderCommanderSection, renderModeOpening } from '../lib/protocol.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const README = fs.readFileSync(path.join(HERE, '..', 'README.md'), 'utf8');

/** 本插件真实注册的指挥者工具名（agent.js 的 buildTicketTools + ticketReportTool）。 */
const REGISTERED_TOOLS = Object.freeze([
  'commander_ticket_create',
  'commander_ticket_update',
  'commander_ticket_report',
  'commander_tickets',
]);

/**
 * 允许出现但**不是本插件工具**的 commander_* 名字。
 *
 * `commander_worker_` 是已删除的 Worker Session 通道，协议里用于说明"它被禁用了"；
 * 这是历史事实，不是能力承诺。
 */
const ALLOWED_NOT_TOOLS = Object.freeze(['commander_worker_']);

/** 把数组 / 函数 / 字符串统一成文本。 */
function textOf(value) {
  if (Array.isArray(value)) return value.map((entry) => String(entry ?? '')).join('\n');
  if (typeof value === 'function') return String(value({}) ?? '');
  return String(value ?? '');
}

/** 模型会读到的全部文本。 */
function modelFacingTexts() {
  return [
    textOf(renderCommanderSection({})),
    textOf(renderModeOpening({})),
    textOf(COMMANDER_PROTOCOL),
    textOf(WORK_DISCIPLINE),
    textOf(WORK_DISCIPLINE_BRIEF),
  ];
}

test('1.97.2 能力一致性：模型可见文本里的 commander_* 工具名都必须真的注册过', () => {
  const allowed = new Set([...REGISTERED_TOOLS, ...ALLOWED_NOT_TOOLS]);
  const unknown = new Map();
  for (const text of modelFacingTexts()) {
    for (const match of text.matchAll(/\bcommander_[a-z0-9_]+/gu)) {
      const name = match[0];
      if (allowed.has(name)) continue;
      unknown.set(name, (unknown.get(name) ?? 0) + 1);
    }
  }
  assert.deepEqual(
    [...unknown.keys()],
    [],
    `模型可见文本引用了不存在/未注册的 commander_* 工具：${[...unknown.keys()].join(', ')}`
      + '（要么改文案，要么真的注册；历史名请加入 ALLOWED_NOT_TOOLS 并注释理由）',
  );
});

test('1.97.2 能力一致性：回报通道的文案与五态实现一致', () => {
  const section = textOf(renderCommanderSection({}));
  // 新通道必须在协议里出现（否则模型不知道它存在）。
  assert.ok(section.includes('commander_ticket_report'), '协议必须点名执行者回报通道');
  // dropped 不在 report 工具里（schema 是五态）——这句话是 M1 的回归锚点。
  assert.ok(section.includes('不在该工具里'), '协议必须写清 dropped 不在 report 工具里');
  // 不允许再把 dropped 说成 report 工具做的映射。
  assert.ok(!/由 `commander_ticket_report`[^。]*`dropped→cancelled`/u.test(section), '不得声称 report 映射 dropped→cancelled');
});

test('1.97.2 能力一致性：README 工具表覆盖全部已注册工具', () => {
  for (const name of REGISTERED_TOOLS) {
    assert.ok(README.includes(name), `README 缺工具说明：${name}`);
  }
});
