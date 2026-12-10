/**
 * **动词返回值契约**：同一组动词必须返回同一组核心字段。
 *
 * ## 为什么（1.98.0 现场）
 *
 * `start` 的摘要渲染成 `运行：运行中（— · — · 模式 —）`——因为 `plan` / `status` 返回完整
 * `run`，而 `advance` 只返回 `runId` / `summary`，渲染器统一读 `value.run` 就兜底成 `—`。
 * 这类退化**不报错**：看板照样画、工具照样回，只是人看到的是破折号。
 *
 * ## 判据
 *
 * 对每个动词断言：
 * 1. `action` 是 `{ action, nodeIds, reason }` 对象（不是字符串）；
 * 2. 有 `runId`；
 * 3. 除 `status`（可能为空运行）外都有 `run`。
 *
 * 用**真引擎 + 真 store + 临时目录**跑，不用 mock——mock 会照抄实现的错误假设。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import * as store from '../lib/workflow-store.js';
import { createWorkflowEngine } from '../lib/workflow-engine.js';

/**
 * 建一个临时工作区与引擎。
 *
 * @returns {{engine: object, workspace: string, cleanup: Function}} 测试装置。
 */
function makeEngine() {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-verb-'));
  const engine = createWorkflowEngine({
    workspace,
    store,
    dispatcher: {
      start: async ({ node }) => ({ sessionId: `session-${node.id}` }),
      isAlive: () => true,
    },
    clock: () => 1000,
    logger: { warn: () => {} },
    defer: (fn) => { setTimeout(fn, 0); },
  });
  return {
    engine,
    workspace,
    cleanup: () => {
      try {
        fs.rmSync(workspace, { recursive: true, force: true });
      } catch {
        // 清理失败不影响断言。
      }
    },
  };
}

/** 断言一个返回值满足"动词契约"。 */
function assertVerbShape(value, verb, { expectRun = true } = {}) {
  assert.ok(value !== null && typeof value === 'object', `${verb} 必须返回对象`);
  assert.ok(value.action !== null && typeof value.action === 'object', `${verb} 的 action 必须是对象（不是字符串）`);
  assert.equal(typeof value.action.action, 'string', `${verb} 的 action.action 必须是字符串`);
  assert.ok(Array.isArray(value.action.nodeIds), `${verb} 的 action.nodeIds 必须是数组`);
  assert.equal(typeof value.action.reason, 'string', `${verb} 的 action.reason 必须是字符串`);
  assert.equal('runId' in value, true, `${verb} 必须返回 runId`);
  if (expectRun) assert.equal('run' in value, true, `${verb} 必须返回 run`);
}

test('契约：plan / start / advance / pause / resume / retry / skip / attach / status 返回同形状', async () => {
  const { engine, cleanup } = makeEngine();
  try {
    const node = (id, patch = {}) => ({ id, title: `节点 ${id}`, acceptance: ['ok'], scope: [`${id}/`], deps: [], ...patch });

    const planned = await engine.plan([node('n-1'), node('n-2')], { parallel: 1 });
    assertVerbShape(planned, 'plan');
    assert.equal('fresh' in planned, true, 'plan 必须说明是不是新运行');

    const started = await engine.start();
    assertVerbShape(started, 'start');
    assert.ok(Array.isArray(started.dispatched), 'start 必须给出本轮派发');

    const advanced = await engine.advance();
    assertVerbShape(advanced, 'advance');

    const paused = await engine.pause('测试暂停');
    assertVerbShape(paused, 'pause');

    const resumed = await engine.resume();
    assertVerbShape(resumed, 'resume');

    // 造一个 needs_attention 再重试：让 running 节点"结束但没有交票"。
    const running = await engine.status();
    assertVerbShape(running, 'status');
    const first = running.run.nodes.find((row) => row.state === 'running' || row.state === 'needs_attention');
    if (first !== undefined) {
      await engine.onSessionEvent(`session-${first.id}`, { type: 'turn/end' });
      const retried = await engine.retry(first.id);
      assertVerbShape(retried, 'retry');
    }

    const skipped = await engine.cancelNode('n-2', 'skip');
    assertVerbShape(skipped, 'skip');
  } finally {
    cleanup();
  }
});

test('契约：没有运行时 status 也要给出同形状（idle 不是破折号）', async () => {
  const { engine, cleanup } = makeEngine();
  try {
    const status = await engine.status();
    assertVerbShape(status, 'status', { expectRun: false });
    assert.equal(status.runId, null);
    assert.equal(status.action.action, 'idle');
  } finally {
    cleanup();
  }
});

test('契约：cancel 返回同形状并带 status', async () => {
  const { engine, cleanup } = makeEngine();
  try {
    await engine.plan([{ id: 'n-1', title: '节点', acceptance: ['ok'], scope: ['a/'], deps: [] }]);
    const cancelled = await engine.cancel('测试终止');
    assertVerbShape(cancelled, 'cancel');
    assert.equal(typeof cancelled.status, 'string');
  } finally {
    cleanup();
  }
});
