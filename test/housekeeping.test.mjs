/**
 * 1.95.0：小组长 / 子智能体完成时收尾（改名 + 按需压缩）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HOUSEKEEPING_COMPACT_MIN_EVENTS,
  cleanTitleText,
  firstTaskText,
  housekeepingTitle,
  installHousekeeping,
  shouldRenameTitle,
} from '../lib/housekeeping.js';

/**
 * 造一个带首条用户消息的会话。
 *
 * @param {{ depth?: number, texts?: string[] }} [options] - 选项。
 * @returns {any} 会话。
 */
function makeSession({ depth = 1, texts = ['修复登录按钮不响应'] } = {}) {
  const events = texts.map((text, index) => ({
    type: 'user/message',
    seq: index + 1,
    data: { message: { content: [{ type: 'text', text }] } },
  }));
  return { id: 'session-child-1', header: { delegationDepth: depth }, snapshotEvents: () => events };
}

/** 等一个宏任务周期。 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

test('1.95.0：cleanTitleText 去代码块/Markdown/多行', () => {
  assert.equal(cleanTitleText('## 标题\n\n- 修 `bug`\n```js\nx\n```'), '标题 修 bug');
});

test('1.95.0：firstTaskText 取首条用户文本，取不到返回空串', () => {
  assert.equal(firstTaskText(makeSession()), '修复登录按钮不响应');
  assert.equal(firstTaskText({ snapshotEvents: () => [] }), '');
  assert.equal(firstTaskText({ snapshotEvents() { throw new Error('gone'); } }), '');
});

test('1.95.0：标题带角色前缀（L1 小组长 / L2 子智能体）', () => {
  assert.match(housekeepingTitle(makeSession({ depth: 1 })), /^小组长：修复登录按钮/u);
  assert.match(housekeepingTitle(makeSession({ depth: 2 })), /^子智能体：修复登录按钮/u);
  assert.equal(housekeepingTitle(makeSession({ texts: [] })), '');
});

test('1.95.0：只覆盖空标题 / fallback 标题，用户与 provider 标题保留', () => {
  assert.equal(shouldRenameTitle(undefined), true);
  assert.equal(shouldRenameTitle({ source: { kind: 'fallback' } }), true);
  assert.equal(shouldRenameTitle({ source: { kind: 'user' } }), false);
  assert.equal(shouldRenameTitle({ source: { kind: 'provider' } }), false);
});

test('1.95.0：完成时改会话名，达到阈值后压缩一次；下回合运行中不动', async () => {
  const session = makeSession();
  const agent = { session, status: 'idle' };
  const renamed = [];
  const compactions = [];
  let listener;
  const ctx = {
    get(name) {
      if (name === 'agents') return { get: (id) => (id === session.id ? agent : undefined) };
      if (name === 'sessionTitle') {
        return { get: () => undefined, rename: (target, title) => renamed.push({ target, title }) };
      }
      if (name === 'compaction') return { compactNow: async (target, _signal, reason) => compactions.push({ target, reason }) };
      return undefined;
    },
    on(event, fn) {
      assert.equal(event, 'session/event');
      listener = fn;
      return () => {};
    },
  };
  installHousekeeping({ ctx, logger: { info() {}, warn() {}, debug() {} } });

  listener(session, { type: 'turn/end', seq: HOUSEKEEPING_COMPACT_MIN_EVENTS + 10 });
  await flush();
  assert.equal(renamed.length, 1);
  assert.match(renamed[0].title, /^小组长：/u);
  assert.equal(compactions.length, 1);
  assert.equal(compactions[0].reason, 'dsh-commander-mode-housekeeping');

  // 同一 seq 再来一次：不重复压缩、不重复改名。
  listener(session, { type: 'turn/end', seq: HOUSEKEEPING_COMPACT_MIN_EVENTS + 10 });
  await flush();
  assert.equal(renamed.length, 1);
  assert.equal(compactions.length, 1);

  // 下一回合已经在跑：既不改名也不压缩。
  agent.status = 'running';
  listener(session, { type: 'turn/end', seq: HOUSEKEEPING_COMPACT_MIN_EVENTS * 3 });
  await flush();
  assert.equal(renamed.length, 1);
  assert.equal(compactions.length, 1);
});

test('1.95.0：已有 provider 标题时只压缩不改名；服务缺失时安全 no-op', async () => {
  const session = makeSession();
  const agent = { session, status: 'idle' };
  const renamed = [];
  let listener;
  const ctx = {
    get(name) {
      if (name === 'agents') return { get: () => agent };
      if (name === 'sessionTitle') {
        return { get: () => ({ source: { kind: 'provider' } }), rename: (target, title) => renamed.push(title) };
      }
      if (name === 'compaction') return { compactNow: async () => {} };
      return undefined;
    },
    on(event, fn) {
      listener = fn;
      return () => {};
    },
  };
  installHousekeeping({ ctx });
  listener(session, { type: 'turn/end', seq: HOUSEKEEPING_COMPACT_MIN_EVENTS * 2 });
  await flush();
  assert.equal(renamed.length, 0);
});
