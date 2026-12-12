/**
 * 时间线（`@deepseek-ai/dsh-timeline`）的**硬依赖**接线。
 *
 * ## 为什么是硬依赖
 *
 * 用户 2026-12-13 要求：指挥者模式像依赖「智能体团队」一样依赖时间线 —— 指挥者的任务跟踪
 * 要落在时间线上（`timeline_*` 工具），而不是只靠聊天里的临时描述。少了它，
 * 「谁在什么时候做了什么、下一步是什么」在长任务里就散架了。
 *
 * ## 运行时事实（读源码 + 本机实测）
 *
 * - 时间线是**可选的全局 bundle**：profile 的 `dsh.profile.bundles` 里是
 *   `@deepseek-ai/dsh-timeline`，它的 patch 插入一行全局行
 *   `timeline-experimental`（`name: '@deepseek-ai/dsh-timeline'`）。
 * - **插件不能开关 bundle**（bundle 是 profile 的装载单位，不是运行时对象）。能改的是
 *   **Loader 条目**：`ctx.get('loader')`（`vendor/loader` 的 `Loader extends EntryTree`）
 *   提供 `entries()` 与 `update(id, { disabled })`：
 *   - `entries(): Generator<Entry>` —— 每个 `Entry` 有 `id`（**带父级前缀的完整 id**）、
 *     `options.name` / `options.disabled` / `options.id`；
 *   - `update(id, options)` 是 `async`，`{ disabled: false }` 即重新启用该行。
 * - 所以「启用时间线」= 找到那一行，若被禁用就 `loader.update(...)` 打开。bundle 没装时
 *   运行时里根本没有这一行，插件**无法**替用户安装/启用 bundle —— 只能报硬依赖错误并给出
 *   可执行提示（设置 → 插件里启用 `@deepseek-ai/dsh-timeline`，或重装带它的版本）。
 *
 * ## 三条通道（与团队模式同构）
 *
 * | 触发 | 作用 |
 * |---|---|
 * | `agent/created`（指挥官根会话） | 检查并启用 |
 * | `session/event` 的 `agent-preset/selected`（切到指挥者模式） | 检查并启用 |
 * | `session/event` 的 `turn/start`（指挥官会话） | 节流复检，「被关掉就重开」 |
 *
 * 节流是必要的：时间线是**全局**行，不需要每个回合都去问 Loader；而「被关掉」这种事
 * 只可能由用户/另一个插件在某个时刻做一次。
 *
 * ## 失败方向
 *
 * - **读不到 loader 服务**：记一次 `warning`（这不是硬依赖缺失，而是部署形态差异；
 *   headless 沙箱就没有 loader 行），不阻断插件。用户仍能从「工具表里没有 timeline_*」
 *   看出问题。
 * - **行不存在**：`error`（硬依赖缺失，给可执行修复）。
 * - **行被禁用**：尝试 `update` 打开；失败记 `error`。
 *
 * 同一个状态只记一次日志（`missing` / `unavailable` 各自去重），否则每回合都会刷屏。
 *
 * @module dsh-commander-mode/lib/timeline-mode
 */

import { isCommanderPresetId } from './team-mode.js';

/** 时间线 bundle / Loader 行的模块名。 */
export const TIMELINE_BUNDLE_NAME = '@deepseek-ai/dsh-timeline';

/** 该 bundle 在 patch 里插入的行 id（诊断用；判据仍是模块名）。 */
export const TIMELINE_ROW_ID = 'timeline-experimental';

/** 复检节流：同一进程里两次「顺手复检」至少间隔这么久。 */
export const TIMELINE_RECHECK_MS = 30_000;

/** 会话日志里的 preset 切换事件（与 `lib/team-mode.js` 同名同义）。 */
export const AGENT_PRESET_SELECTED_EVENT = 'agent-preset/selected';

/** 回合开始事件：指挥官会话每回合顺手复检一次（节流）。 */
export const TURN_START_EVENT = 'turn/start';

/**
 * 去掉 Loader 行名的 `cordis:` 前缀。
 *
 * Loader 里 group / 特殊行会写成 `cordis:group` 这类名字；模块行是裸包名，但用户手写的
 * patch 可能带前缀，所以两边都归一化再比较。
 *
 * @param {unknown} name - 行名。
 * @returns {string} 归一化后的名字（非字符串时为空串）。
 */
export function normalizeRowName(name) {
  if (typeof name !== 'string') return '';
  const trimmed = name.trim();
  return trimmed.startsWith('cordis:') ? trimmed.slice('cordis:'.length) : trimmed;
}

/**
 * 在 Loader 条目里找时间线那一行。
 *
 * 判据只有一条：**归一化后的 `options.name` 等于 bundle 名**。不要按行 id 猜 ——
 * 用户可能在自己的 patch 里换 id，而模块名是他们改不了的事实。
 *
 * @param {{ entries?: () => Iterable<object> }} loader - Loader 服务（`ctx.get('loader')`）。
 * @returns {{ id: string, disabled: boolean, entry: object } | undefined} 找到的行。
 */
export function findTimelineEntry(loader) {
  if (loader === null || typeof loader !== 'object' || typeof loader.entries !== 'function') return undefined;
  let entries;
  try {
    entries = loader.entries();
  } catch {
    return undefined;
  }
  for (const entry of entries ?? []) {
    if (entry === null || typeof entry !== 'object') continue;
    if (normalizeRowName(entry.options?.name) !== TIMELINE_BUNDLE_NAME) continue;
    const id = typeof entry.id === 'string' && entry.id !== ''
      ? entry.id
      : (typeof entry.options?.id === 'string' ? entry.options.id : '');
    if (id === '') continue;
    // `entry.disabled` 是 getter（祖先 group 被禁用时也算禁用），优先用它。
    const disabled = typeof entry.disabled === 'boolean' ? entry.disabled : entry.options?.disabled === true;
    return { id, disabled, entry };
  }
  return undefined;
}

/**
 * 造一个「确保时间线已启用」的执行器（可注入 loader/logger/clock，便于单测）。
 *
 * @param {object} options - 依赖。
 * @param {() => object | undefined} options.getLoader - 取 Loader 服务。
 * @param {object} [options.logger] - `{ info?, warn?, error? }`。
 * @param {() => number} [options.now] - 时钟（测试用）。
 * @returns {{ ensure: (input?: { where?: string }) => Promise<object>, lastStatus: () => object | undefined }}
 *   `ensure` 结果：`{ status, id?, changed?, reason? }`；
 *   `status` ∈ `'ok' | 'enabled' | 'missing' | 'unavailable' | 'failed'`。
 */
export function createTimelineEnsurer({ getLoader, logger, now = () => Date.now() }) {
  /** 已经记过的告警种类（同一状态只记一次，避免每回合刷屏）。 */
  const logged = new Set();
  let lastStatus;

  /** 记一次「只记一次」的日志。 */
  const logOnce = (key, level, message, ...args) => {
    if (logged.has(key)) return;
    logged.add(key);
    const write = typeof logger?.[level] === 'function' ? logger[level].bind(logger) : undefined;
    write?.(message, ...args);
  };

  /** 清除某个「只记一次」标记（状态恢复后允许再次告警）。 */
  const forget = (key) => logged.delete(key);

  /**
   * 确保时间线那一行处于启用状态。
   *
   * @param {object} [input] - 参数。
   * @param {string} [input.where] - 触发位置（日志用）。
   * @returns {Promise<object>} `{ status, id?, changed?, reason? }`。
   */
  const ensure = async ({ where = 'unknown' } = {}) => {
    let loader;
    try {
      loader = getLoader();
    } catch (error) {
      lastStatus = { status: 'unavailable', where, reason: String(error?.message ?? error) };
      logOnce('loader-error', 'warn', 'commander-mode: 读取 loader 服务失败（%s）：%o', where, error);
      return lastStatus;
    }
    if (loader === null || typeof loader !== 'object' || typeof loader.entries !== 'function') {
      // headless 沙箱等没有 Loader 行的部署：这不是"硬依赖缺失"，而是无法检查。
      lastStatus = { status: 'unavailable', where, reason: 'ctx.get("loader") 不可用' };
      logOnce('loader-missing', 'warn',
        'commander-mode: 这个部署没有 loader 服务（%s），无法核对时间线是否启用；'
          + '若工具表里没有 timeline_*，请让用户在「设置 → 插件」里启用 @deepseek-ai/dsh-timeline。',
        where);
      return lastStatus;
    }

    const found = findTimelineEntry(loader);
    if (found === undefined) {
      lastStatus = { status: 'missing', where, reason: `Loader 里没有 ${TIMELINE_BUNDLE_NAME} 这一行` };
      logOnce('missing', 'error',
        'commander-mode: 缺少时间线（%s）——「指挥者模式」把 @deepseek-ai/dsh-timeline 当硬依赖'
          + '（任务跟踪落在时间线上）。请在「设置 → 插件」里启用它（它随附在 DSH 里，'
          + 'bundle 名就是 @deepseek-ai/dsh-timeline），启用后无需重启本插件：下一次检查会自动接上。',
        where);
      return lastStatus;
    }
    forget('missing');
    forget('loader-missing');
    forget('loader-error');

    if (found.disabled !== true) {
      lastStatus = { status: 'ok', id: found.id, where };
      return lastStatus;
    }

    try {
      await loader.update(found.id, { disabled: false });
      lastStatus = { status: 'enabled', id: found.id, changed: true, where };
      logger?.info?.('commander-mode: 已启用时间线行 %s（%s；它是指挥者模式的硬依赖）', found.id, where);
      forget('update-failed');
      return lastStatus;
    } catch (error) {
      lastStatus = { status: 'failed', id: found.id, where, reason: String(error?.message ?? error) };
      logOnce('update-failed', 'error',
        'commander-mode: 启用时间线行 %s 失败（%s）：%o。请让用户在「设置 → 插件」里手动启用 @deepseek-ai/dsh-timeline。',
        found.id, where, error);
      return lastStatus;
    }
  };

  return { ensure, lastStatus: () => lastStatus };
}

/**
 * 安装时间线的三条监听（`agent/created` / `agent-preset/selected` / `turn/start`）。
 *
 * @param {object} ctx - profile 顶层的插件上下文（需要 `on`；`get('loader')` 可选）。
 * @param {object} [options] - 依赖。
 * @param {() => number} [options.now] - 时钟（测试用）。
 * @returns {(() => void) | undefined} 退订函数；ctx 不可用时返回 undefined。
 */
export function installTimelineMode(ctx, { now } = {}) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.on !== 'function') return undefined;
  const ensurer = createTimelineEnsurer({
    getLoader: () => (typeof ctx.get === 'function' ? ctx.get('loader') : undefined),
    logger: ctx.logger,
    ...(now === undefined ? {} : { now }),
  });

  /** 上一次「顺手复检」的时间（节流用）。`-Infinity` = 还没检查过，首个回合必查。 */
  let lastCheck = Number.NEGATIVE_INFINITY;
  /** 是否有一次检查在飞（避免并发重复 update）。 */
  let inFlight = null;

  /**
   * 跑一次检查（并发时复用同一个 Promise）。
   *
   * @param {string} where - 触发位置。
   * @returns {Promise<object>} 检查结果。
   */
  const run = (where) => {
    if (inFlight !== null) return inFlight;
    inFlight = ensurer.ensure({ where }).catch((error) => {
      ctx.logger?.error?.('commander-mode: 检查时间线时出错（%s）：%o', where, error);
      return { status: 'failed', where, reason: String(error?.message ?? error) };
    }).finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  /** 该会话是不是本插件的指挥者会话（读 preset 投影，回退会话头）。 */
  const isCommanderSession = (session) => {
    try {
      if (session?.header?.origin === 'subagent') return false;
      let preset;
      const presets = typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined;
      if (presets !== undefined && typeof presets.presetForSession === 'function') {
        preset = presets.presetForSession(session);
      }
      if (typeof preset !== 'string' || preset === '') preset = session?.header?.agentPreset;
      return isCommanderPresetId(preset);
    } catch {
      return false;
    }
  };

  // ---- 通道 1：指挥官会话创建即检查 -----------------------------------------
  try {
    ctx.on('agent/created', async ({ agent } = {}) => {
      try {
        if (agent === null || agent === undefined) return;
        if (!isCommanderSession(agent.session)) return;
        await run('agent/created');
      } catch (error) {
        // 创建监听抛错会让 agent 创建失败：这里兜住。
        ctx.logger?.error?.('commander-mode: agent/created 检查时间线时出错：%o', error);
      }
    });
  } catch (error) {
    ctx.logger?.warn?.('commander-mode: 注册 agent/created 时间线检查失败（忽略）：%o', error);
  }

  // ---- 通道 2/3：切到指挥者模式 / 每回合节流复检 -----------------------------
  try {
    ctx.on('session/event', (session, event) => {
      try {
        if (event === null || typeof event !== 'object') return;
        if (event.type === AGENT_PRESET_SELECTED_EVENT) {
          if (!isCommanderPresetId(event.data?.agentPreset)) return;
          void run(AGENT_PRESET_SELECTED_EVENT);
          return;
        }
        if (event.type !== TURN_START_EVENT) return;
        if (!isCommanderSession(session)) return;
        const at = typeof now === 'function' ? now() : Date.now();
        if (at - lastCheck < TIMELINE_RECHECK_MS) return;
        lastCheck = at;
        void run(TURN_START_EVENT);
      } catch (error) {
        ctx.logger?.error?.('commander-mode: session/event 检查时间线时出错：%o', error);
      }
    });
  } catch (error) {
    ctx.logger?.warn?.('commander-mode: 注册 session/event 时间线复检失败（忽略）：%o', error);
  }

  // 启动即检查一次：配置行在会话创建之前就已加载，用户不该等到第一个回合才发现缺依赖。
  void run('startup');

  return () => {
    // 监听器随插件 fiber 释放；这里只清掉在飞引用，避免误以为还有检查在跑。
    inFlight = null;
  };
}
