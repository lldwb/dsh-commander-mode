/**
 * 阶段 1 的**集成测试**：真 store（临时目录）+ 真 engine + 替身派发通道。
 *
 * 两个单测文件各自证明"自己那一半对"；这个文件证明**两半拼得起来**：
 * 引擎真的把 `run.json` / `brief.md` / `report.json` 写到磁盘上的正确位置，
 * 并且从磁盘读回来的东西能驱动下一步判断。
 *
 * 为什么这层必要：mock store 的接口可以两边各写一套而"都对"，但真实路径拼错
 * （`nodes/<id>/report.json` 少一层、`run.json` 写到别处）只有真文件系统能暴露。
 * 这一层跑通之后，阶段 3 只剩"把 dispatcher 换成 sessionController"。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { NODE_STATE } from '../lib/workflow-contract.js';
import { createWorkflowEngine } from '../lib/workflow-engine.js';
import { createWorkflowTool } from '../lib/workflow-tool.js';
// 生产接线就是「整个 store 模块注入引擎」——这里也照生产接，不要手写替身对象，
// 否则漏一个导出（本次就漏过 writeBrief）只有真跑起来才会暴露。
import * as store from '../lib/workflow-store.js';

const { loadRun, readBrief, readReport, writeReport, workflowPaths } = store;

/**
 * 建一个临时工作区。
 *
 * @returns {{workspace: string, cleanup: () => void}} 工作区与清理函数。
 */
function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-workflow-'));
  return {
    workspace: root,
    cleanup: () => {
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        // 清理失败不影响断言（临时目录由系统回收）。
      }
    },
  };
}

/**
 * 造一个只记录派发的替身通道。
 *
 * @returns {object} 派发通道。
 */
function makeDispatcher() {
  const started = [];
  return {
    started,
    async start({ node }) {
      started.push(node.id);
      return { sessionId: `session-${node.id}-${node.attempts + 1}` };
    },
    isAlive: () => true,
  };
}

/** 最小节点输入。 */
function input(id, patch = {}) {
  return {
    id,
    title: `节点 ${id}`,
    acceptance: [`${id} 完成`],
    scope: [`${id}/`],
    deps: [],
    ...patch,
  };
}

test('集成：plan 真的把 run.json 写进 <workspace>/.commander/', async () => {
  const { workspace, cleanup } = makeWorkspace();
  try {
    const engine = createWorkflowEngine({
      workspace,
      store,
      dispatcher: makeDispatcher(),
      clock: () => 1000,
      logger: { warn: () => {} },
    });
    await engine.plan([input('n-1'), input('n-2', { deps: ['n-1'] })], { title: '集成' });

    const paths = workflowPaths(workspace);
    assert.ok(fs.existsSync(paths.runFile), 'run.json 必须落在 .commander/ 下');
    const loaded = loadRun(workspace);
    assert.equal(loaded.run.nodes.length, 2);
    assert.equal(loaded.run.title, '集成');
  } finally {
    cleanup();
  }
});

test('集成：派发会写 brief.md，交票写 report.json 后引擎能结算', async () => {
  const { workspace, cleanup } = makeWorkspace();
  try {
    const dispatcher = makeDispatcher();
    const engine = createWorkflowEngine({
      workspace,
      store,
      dispatcher,
      clock: () => 1000,
      logger: { warn: () => {} },
      defer: (fn) => { setTimeout(fn, 0); },
    });
    await engine.plan([input('n-1')], { parallel: 1 });
    await engine.start();

    // 任务书落在磁盘上，且内容自包含（执行会话看不到指挥者的对话）。
    const brief = readBrief(workspace, 'n-1');
    assert.ok(typeof brief === 'string' && brief.length > 0, '必须写任务书');
    assert.match(brief, /n-1/u);
    assert.match(brief, /report\.json/u, '任务书必须告诉执行会话交票路径');

    // 执行会话交票（模拟它用 write 工具落盘）→ 引擎读到并结算。
    writeReport(workspace, 'n-1', {
      status: 'completed',
      summary: '集成测试里做完了',
      outputs: { files: ['a.js'] },
      at: 2000,
    });
    assert.equal(readReport(workspace, 'n-1').status, 'completed');

    await engine.onSessionEvent(dispatcher.started[0] === undefined ? '' : `session-n-1-1`, { type: 'turn/end' });
    const loaded = loadRun(workspace);
    assert.equal(loaded.run.nodes[0].state, NODE_STATE.DONE);
    assert.equal(loaded.run.nodes[0].report.summary, '集成测试里做完了');
  } finally {
    cleanup();
  }
});

test('集成：损坏的 run.json 被备份，引擎按空运行处理而不是崩', async () => {
  const { workspace, cleanup } = makeWorkspace();
  try {
    const paths = workflowPaths(workspace);
    fs.mkdirSync(paths.dir, { recursive: true });
    fs.writeFileSync(paths.runFile, '{ 这不是 JSON', 'utf8');

    const loaded = loadRun(workspace);
    assert.equal(loaded.run, null);
    assert.equal(loaded.corrupt, true);
    assert.ok(loaded.warnings.length >= 1);

    const engine = createWorkflowEngine({
      workspace,
      store,
      dispatcher: makeDispatcher(),
      clock: () => 1000,
      logger: { warn: () => {} },
    });
    const status = await engine.status();
    assert.equal(status.run, null, '损坏记录不能让引擎误报一个运行');
  } finally {
    cleanup();
  }
});

test('集成：工具面 → 真引擎 → 真 store，`plan`/`status` 走完一整圈', async () => {
  const { workspace, cleanup } = makeWorkspace();
  try {
    const engine = createWorkflowEngine({
      workspace,
      store,
      dispatcher: makeDispatcher(),
      clock: () => 1000,
      logger: { warn: () => {} },
    });
    const tool = createWorkflowTool({ getEngine: () => engine });

    const planned = await tool.execute({
      verb: 'plan',
      title: '接线冒烟',
      nodes: [{ id: 'n-1', title: '节点一', acceptance: ['能跑'], scope: ['a/'] }],
    }, {});
    assert.equal(planned.summary.total, 1);
    // 渲染必须是 ContentBlock 数组，且人读得懂（这是模型看到的正文）。
    const planBlocks = tool.output.render({ verb: 'plan' }, planned);
    assert.ok(Array.isArray(planBlocks) && planBlocks.length > 0);
    assert.match(planBlocks[0].text, /计划已保存/u);
    assert.match(planBlocks[0].text, /n-1/u);

    const status = await tool.execute({ verb: 'status' }, {});
    assert.equal(status.summary.total, 1);
    assert.equal(status.run.nodes[0].state, NODE_STATE.TODO);
    assert.equal(loadRun(workspace).run.title, '接线冒烟');
  } finally {
    cleanup();
  }
});
