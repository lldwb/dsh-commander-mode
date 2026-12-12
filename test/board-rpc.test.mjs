/**
 * 看板数据口（`/commander-board`）与客户端面板的**接线级**单测。
 *
 * ## 为什么要有这个文件
 *
 * 看板的缺陷形状是「看起来在，其实没数据」：路由注册成功、面板渲染成功、四个页签都在，
 * 但快照永远是空态（本次真实发生过：`getWorkspaces()` 拿不到，控制器从未用正确的工作区请求）。
 * 所以这里钉的是**数据通路**而不是像素：
 *
 * - `/snapshot` 真的把工作区传给引擎并回 `{ ok: true, value }`；
 * - 缺 workspace / 相对路径要被拒（否则会去读别人的目录）；
 * - `/action` 只接受白名单动作，未知动作给可读错误；
 * - 服务未就绪时给 503 而不是 500；
 * - 客户端 `client.js` 里两个槽位用**同一个 id**（否则点击入口不会切到面板）。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { BOARD_ACTIONS, BOARD_PREFIX, createBoardRoute } from '../lib/board-rpc.js';

/**
 * 造一个假的请求/响应，直接驱动 route.handler。
 *
 * @param {object} options - 选项。
 * @param {string} options.url - 请求 URL。
 * @param {string} [options.method] - HTTP 方法。
 * @param {object} [options.body] - 请求体（自动 JSON）。
 * @returns {Promise<{status: number, body: object}>} 响应。
 */
async function callRoute(options) {
  const payload = options.body === undefined ? null : JSON.stringify(options.body);
  const request = {
    method: options.method ?? 'GET',
    url: options.url,
    async *[Symbol.asyncIterator]() {
      if (payload !== null) yield Buffer.from(payload, 'utf8');
    },
  };
  let status = 0;
  let text = '';
  const response = {
    writeHead(code) { status = code; },
    end(chunk) { text = String(chunk); },
  };
  const route = options.route;
  await route.handler(request, response);
  return { status, body: text === '' ? null : JSON.parse(text) };
}

/**
 * 造一个最小引擎替身（记录被问了哪个工作区）。
 *
 * @returns {object} 引擎替身与调用记录。
 */
function makeEngine() {
  const calls = [];
  return {
    calls,
    status: async () => ({ run: { runId: 'r-1' }, summary: { total: 1, done: 1 }, status: 'done', action: { action: 'finish', nodeIds: [], reason: '' }, archived: [] }),
    advance: async () => { calls.push(['advance']); return { dispatched: ['n-1'] }; },
    pause: async (reason) => { calls.push(['pause', reason]); return {}; },
    resume: async () => ({ dispatched: [] }),
    cancel: async (reason) => { calls.push(['cancel', reason]); return {}; },
    retry: async (id) => { calls.push(['retry', id]); return {}; },
    skip: async (id) => { calls.push(['skip', id]); return {}; },
    cancelNode: async (id, reason) => { calls.push(['cancelNode', id, reason]); return {}; },
  };
}

/** 造一个服务替身（记录 engineForWorkspace 的工作区）。 */
function makeService(engine) {
  const workspaces = [];
  return {
    workspaces,
    engineForWorkspace: (workspace) => {
      workspaces.push(workspace);
      return engine;
    },
    workspacesOfService: () => workspaces,
  };
}

test('快照：把工作区传给引擎，并回 { ok:true, value }', async () => {
  const engine = makeEngine();
  const service = makeService(engine);
  const route = createBoardRoute({ getService: () => service });

  const result = await callRoute({
    route,
    url: `${BOARD_PREFIX}/snapshot?workspace=${encodeURIComponent('C:\\ws')}`,
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.value.run.runId, 'r-1');
  assert.deepEqual(service.workspaces, ['C:\\ws'], '必须把工作区原样传给引擎');
});

test('快照：缺 workspace / 相对路径一律拒绝（不能去读别人的目录）', async () => {
  const route = createBoardRoute({ getService: () => makeService(makeEngine()) });
  const missing = await callRoute({ route, url: `${BOARD_PREFIX}/snapshot` });
  assert.equal(missing.status, 400);
  assert.match(missing.body.error.message, /workspace/u);

  const relative = await callRoute({ route, url: `${BOARD_PREFIX}/snapshot?workspace=foo%2Fbar` });
  assert.equal(relative.status, 400);
  assert.match(relative.body.error.message, /绝对路径/u);
});

test('动作：白名单动作分发到对应引擎方法', async () => {
  const engine = makeEngine();
  const route = createBoardRoute({ getService: () => makeService(engine) });

  for (const action of BOARD_ACTIONS) {
    const body = { workspace: 'C:\\ws', action };
    if (action === 'retry' || action === 'skip' || action === 'cancelNode') body.nodeId = 'n-1';
    const result = await callRoute({ route, url: `${BOARD_PREFIX}/action`, method: 'POST', body });
    assert.equal(result.status, 200, `${action} 应成功，实际 ${JSON.stringify(result.body)}`);
    assert.equal(result.body.ok, true);
  }
  const verbs = engine.calls.map((row) => row[0]);
  for (const verb of ['advance', 'pause', 'cancel', 'retry', 'skip', 'cancelNode']) {
    assert.ok(verbs.includes(verb), `${verb} 应被调用，实际：${verbs.join(',')}`);
  }
});

test('动作：未知动作 / 缺 nodeId 给可读错误', async () => {
  const route = createBoardRoute({ getService: () => makeService(makeEngine()) });
  const unknown = await callRoute({ route, url: `${BOARD_PREFIX}/action`, method: 'POST', body: { workspace: 'C:\\ws', action: 'explode' } });
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error.message, /不看好的动作|可用/u);

  const noNode = await callRoute({ route, url: `${BOARD_PREFIX}/action`, method: 'POST', body: { workspace: 'C:\\ws', action: 'retry' } });
  assert.equal(noNode.status, 400);
  assert.match(noNode.body.error.message, /nodeId/u);
});

test('服务未就绪：给 503 而不是 500（面板能显示"暂时不可用"）', async () => {
  const route = createBoardRoute({ getService: () => undefined });
  const result = await callRoute({ route, url: `${BOARD_PREFIX}/snapshot?workspace=C%3A%5Cws` });
  assert.equal(result.status, 503);
  assert.match(result.body.error.message, /还没就绪/u);
});

test('未知路径给 404 并列出可用路径', async () => {
  const route = createBoardRoute({ getService: () => makeService(makeEngine()) });
  const result = await callRoute({ route, url: `${BOARD_PREFIX}/nope` });
  assert.equal(result.status, 404);
  assert.match(result.body.error.message, /\/snapshot/u);
});

// ------------------------------------------------------- 鉴权（0.3.0） ---

test('路由契约：显式 auth=required（前置认证），handler 内不自己 admit', async () => {
  // DSH 0.3.0-rc.1：`WebRoute.auth` 缺省 `'required'`，鉴权在 handler **之前**执行。
  // 旧写法在 handler 里调 `connection.admit()` 会读 `connection.authentication`，
  // 而本插件只 inject `webServer` → rc.1 上抛错并被 catch 成 HTTP 500。
  const route = createBoardRoute({ getService: () => makeService(makeEngine()) });
  assert.equal(route.kind, 'prefix');
  assert.equal(route.path, BOARD_PREFIX);
  assert.equal(route.auth, 'required', '必须显式声明 auth: required（缺省值会变，契约要钉住）');
  assert.equal(typeof route.handler, 'function');

  const source = fs.readFileSync(new URL('../lib/board-rpc.js', import.meta.url), 'utf8');
  // 只扫代码行，跳过注释（模块头有解释为什么不能 admit）。
  const code = source.split('\n').filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'));
  assert.equal(code.some((line) => /\.admit\s*\(/u.test(line)), false, 'handler 内不得自己 admit（靠前置认证）');
  assert.equal(code.some((line) => /\bconnection\s*\./u.test(line)), false, '不得读 connection.*（会因未 inject 而抛错）');
});

// ------------------------------------------------------------ 客户端结构 ---

test('客户端：左栏入口与中央面板用**同一个 id**（否则点击不会切到面板）', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const idMatch = /const BOARD_ID = '([^']+)';/u.exec(source);
  assert.ok(idMatch !== null, 'client.js 必须声明 BOARD_ID');
  const id = idMatch[1];
  assert.equal(id, 'commander-board');
  // 两个槽位都出现，且分别用 id / key 绑同一个值。
  assert.match(source, /ctx\.slots\.inject\('sidebar\.panellist'/u);
  assert.match(source, /ctx\.slots\.inject\('main'/u);
  assert.match(source, /id: BOARD_ID/u, 'sidebar.panellist 的 id 必须是 BOARD_ID');
  assert.match(source, /key: BOARD_ID/u, 'main 的 key 必须是 BOARD_ID');
});

test('客户端：看板数据口前缀与 Host 侧常量一致（写错就永远空态）', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const match = /const BOARD_BASE = '([^']+)';/u.exec(source);
  assert.ok(match !== null, 'client.js 必须声明 BOARD_BASE');
  assert.equal(match[1], BOARD_PREFIX, '客户端前缀必须与 lib/board-rpc.js 的 BOARD_PREFIX 一致');
});
