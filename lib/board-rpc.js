/**
 * 指挥官看板的 **Host 数据口**（`/commander-board`）。
 *
 * ## 为什么用自建 HTTP 路由而不是 Remote namespace
 *
 * 第三方插件无法在构建期注册 Remote namespace（`dsh-api-remotes` 的能力集是构建时固定的），
 * 而看板只需要两件事：读快照、发动作。用 `webServer.register()` 的公开契约最直接——
 * 调试时浏览器直接访问 `/commander-board/snapshot?workspace=…` 就能看到 JSON，
 * 不必在 RPC 日志里翻序列化后的 payload（与 `dsh-lldwb-api` 同款取舍）。
 *
 * ## 读与写的边界
 *
 * - **读**：`snapshot` 只调引擎的 `status()`（纯读，会顺带读磁盘）；
 * - **写**：`action` 只暴露**已经在工具面存在**的动作（advance / pause / resume / cancel /
 *   retry / skip / cancelNode），不新造语义——看板与模型看到的是同一组能力。
 *
 * 看板**不直接写 `run.json`**：所有状态变更必须过引擎，否则会绕过幂等与写保护。
 *
 * ## 失败要可判读
 *
 * 所有响应都是 `{ ok: true, value }` / `{ ok: false, error: { code, message, details } }`；
 * `error.message` 是**给人看的中文**（会显示在面板上），不是栈。
 *
 * ## 鉴权：靠前置认证，**不在 handler 里自己 admit**
 *
 * DSH 0.3.0-rc.1 的 `WebRoute` 有 `auth?: WebAuthenticationRule`，**缺省 `'required'`**，
 * 鉴权在进入 handler **之前**执行（不合格直接 401/403/503）。所以这里显式写
 * `auth: 'required'` 把契约钉住，handler 内**不**调 `connection.admit()`：
 * 后者会读 `connection.authentication`，而本插件只 inject 了 `webServer`，
 * 在 rc.1 上会抛 `cannot get property "connection.authentication" without inject`，
 * 被 catch 成 HTTP 500（旧 `connection.admit` 存在但语义已变）。
 *
 * 看板只给**本机已登录的页面**用（cookie 由前置认证校验），没有匿名入口 ——
 * 需要匿名/嵌入访问时再显式改 `auth: 'anonymous'`，并写清 token 边界。
 *
 * @module dsh-commander-mode/lib/board-rpc
 */

/** 路由前缀（与 client.js 的 `BOARD_BASE` 必须一致）。 */
export const BOARD_PREFIX = '/commander-board';

/** 看板可触发的动作白名单（与工具面的动词一一对应，不新造语义）。 */
export const BOARD_ACTIONS = Object.freeze([
  'advance',
  'pause',
  'resume',
  'cancel',
  'retry',
  'skip',
  'cancelNode',
]);

/**
 * 把未知错误转成可判读的失败响应。
 *
 * @param {unknown} error - 抛出的错误。
 * @param {string} [code] - 机器码。
 * @returns {{ok: false, error: {code: string, message: string, details: object}}} 响应。
 */
function failure(error, code = 'board/internal') {
  const message = typeof error?.message === 'string' && error.message !== ''
    ? error.message
    : String(error ?? '未知错误');
  return { ok: false, error: { code, message, details: {} } };
}

/**
 * 校验工作区参数。
 *
 * @param {unknown} workspace - 原始参数。
 * @returns {string} 工作区绝对路径。
 * @throws {Error} 缺失或不是绝对路径时。
 */
function requireWorkspace(workspace) {
  if (typeof workspace !== 'string' || workspace.trim() === '') {
    throw new Error('缺少 workspace 参数（工作区绝对路径）：看板需要知道读哪个 .commander/ 目录。');
  }
  const value = workspace.trim();
  if (!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/u.test(value)) {
    throw new Error(`workspace 必须是绝对路径：收到 ${JSON.stringify(value)}。`);
  }
  return value;
}

/**
 * 读取请求体（有上限，避免被超大 body 拖死）。
 *
 * @param {object} request - Node `IncomingMessage`。
 * @param {number} [maxBytes] - 上限。
 * @returns {Promise<object>} 解析后的对象（失败给空对象）。
 */
async function readJsonBody(request, maxBytes = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error(`请求体超过 ${maxBytes} 字节上限。`);
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed !== null && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw new Error('请求体不是合法 JSON。');
  }
}

/**
 * 把动作翻译成引擎调用。
 *
 * @param {object} engine - 引擎实例。
 * @param {string} action - 动作名。
 * @param {{nodeId?: string, reason?: string}} payload - 参数。
 * @returns {Promise<object>} 引擎返回值。
 * @throws {Error} 动作不认识 / 缺参数时。
 */
async function runAction(engine, action, payload) {
  const reason = typeof payload.reason === 'string' ? payload.reason : '';
  const nodeId = typeof payload.nodeId === 'string' ? payload.nodeId : '';
  switch (action) {
    case 'advance':
      return engine.advance();
    case 'pause':
      return engine.pause(reason);
    case 'resume':
      return engine.resume();
    case 'cancel':
      return engine.cancel(reason);
    case 'retry':
      if (nodeId === '') throw new Error('retry 需要 nodeId。');
      return engine.retry(nodeId);
    case 'skip':
      if (nodeId === '') throw new Error('skip 需要 nodeId。');
      return engine.skip(nodeId);
    case 'cancelNode':
      if (nodeId === '') throw new Error('cancelNode 需要 nodeId。');
      return engine.cancelNode(nodeId, reason === '' ? 'board-cancel' : reason);
    default:
      throw new Error(`不看好的动作：${JSON.stringify(action)}。可用：${BOARD_ACTIONS.join(' / ')}。`);
  }
}

/**
 * 创建一个 prefix 路由处理器（交给 `webServer.register({kind:'prefix'})`）。
 *
 * @param {object} options - 依赖。
 * @param {() => (object | undefined)} options.getService - 取编排服务（可能还没就绪）。
 * @param {object} [options.logger] - 日志。
 * @returns {object} `{ kind:'prefix', path, handler, auth }` 路由描述。
 */
export function createBoardRoute({ getService, logger = {} }) {
  const warn = typeof logger.warn === 'function' ? logger.warn.bind(logger) : () => {};

  /**
   * 处理一次请求。
   *
   * @param {object} request - Node 请求。
   * @param {object} response - Node 响应。
   * @returns {Promise<void>}
   */
  async function handler(request, response) {
    const url = new URL(request.url ?? BOARD_PREFIX, 'http://board.local');
    const path = url.pathname.startsWith(BOARD_PREFIX)
      ? url.pathname.slice(BOARD_PREFIX.length) || '/'
      : url.pathname;
    /** 统一的 JSON 响应。 */
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify(body));
    };
    try {
      const service = getService();
      if (service === undefined || service === null) {
        send(503, failure(new Error('工作流服务还没就绪（commander-workflow 行未激活）：看板暂时不可用。'), 'board/unavailable'));
        return;
      }

      if (path === '/snapshot' && request.method === 'GET') {
        const workspace = requireWorkspace(url.searchParams.get('workspace'));
        const engine = service.engineForWorkspace(workspace);
        const status = await engine.status();
        send(200, { ok: true, value: status });
        return;
      }

      if (path === '/action' && request.method === 'POST') {
        const body = await readJsonBody(request);
        const workspace = requireWorkspace(body.workspace);
        const engine = service.engineForWorkspace(workspace);
        const value = await runAction(engine, String(body.action ?? ''), body);
        send(200, { ok: true, value });
        return;
      }

      if (path === '/workspaces' && request.method === 'GET') {
        send(200, { ok: true, value: { workspaces: service.workspaces() } });
        return;
      }

      send(404, failure(new Error(`看板没有这个路径：${path}（可用：/snapshot、/action、/workspaces）。`), 'board/not-found'));
    } catch (error) {
      warn('commander-workflow: 看板请求失败（%s %s）：%s', request.method, path, String(error?.message ?? error));
      send(400, failure(error, 'board/bad-request'));
    }
  }

  return { kind: 'prefix', path: BOARD_PREFIX, handler, auth: 'required' };
}
