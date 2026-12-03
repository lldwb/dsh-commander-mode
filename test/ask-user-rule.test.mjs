/**
 * 1.85.0：**需要用户选方案时必须用 `ask_user_question`，不许把选项写进回复正文**。
 *
 * 用户现场（session-3ddd97d9）：
 *
 * > B 方案还在等你定排队（上一轮问的）：
 * > A：鸡距胫骨先跑完（1–2 小时）→ 再跑 B（25 分钟）
 * > B（推荐）：B 先跑（25 分钟）→ 再鸡距胫骨（总等待最短）
 * > C：B 用本机 CPU 跑（不占 GPU，但每次训练 1–1.5 小时）
 * > 你回一个字母，我立刻派。
 *
 * 会话里 `ask_user_question` 其实**被用了 6 次**（参数完整、用户也答了），
 * 唯独 A/B/C 这几次退化成了正文文本 → 用户要手打字母。
 *
 * 根因（模型自己的推理，seq 2552）：
 * 「也许我该再问一次（简短、明确）…不过**规则说"不连续追问同一件事"**。我已经问过一次，用户没回。」
 * —— 而协议原文当时写的是「方案变了就把新方案**写进正文**再问」，**它照做了**。
 * 也就是说：这条规则把"不要重复追问"误解成了"不要用工具再问"。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { renderCommanderSection } from '../lib/protocol.js';

const SECTION = renderCommanderSection({});

test('1.85.0：协议把「只能用 ask_user_question 选方案」写成硬要求', () => {
  assert.ok(SECTION.includes('只能用该工具'), '应有硬要求表述');
  assert.ok(SECTION.includes('不许把选项写进回复正文') || SECTION.includes('不许把选项写进回复正文'),
    '应明确禁止正文写选项');
});

test('1.85.0：协议给出可自查的判据（发现自己在写"你回一个 A/B/C"就改用工具）', () => {
  assert.ok(SECTION.includes('你回一个'), '应点出这种典型退化写法');
  assert.ok(SECTION.includes('等你定') || SECTION.includes('你回一个 A/B/C'), '应有自查信号');
});

test('1.85.0：不再教模型「方案变了就写进正文再问」（那是误读的源头）', () => {
  assert.ok(!SECTION.includes('写进正文**再问') && !SECTION.includes('写进正文再问'),
    '旧的"写进正文再问"会直接导致正文选项');
});

test('1.85.0：保留「不连续追问同一件事」，但不再与工具使用冲突', () => {
  assert.ok(SECTION.includes('只问一次'), '仍要防刷屏');
  assert.ok(SECTION.includes('方案变了'), '要说明方案变了仍可用工具问新选项');
});

test('1.85.0：给出唯一例外（部署里确实没有这个工具时才允许写正文）', () => {
  assert.ok(SECTION.includes('工具表里确实没有'), '否则模型会拿例外当常态');
});
