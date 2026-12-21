/**
 * 5.4.0：宿主**启动后的主动恢复**（不再等根会话先开回合）。
 *
 * ## 为什么需要它（2026-12-18 现场）
 *
 * 官方 `@deepseek-ai/dsh-session-auto-resume` 只给**主会话自己的回合**写运行标记；
 * `origin: subagent` 的下级会话按设计永不标记。而指挥官模式通常把活派给下级、主会话
 * 回合已经 `completed` 在等通知 —— 真正在跑的是下级。于是重启后没有任何标记可续跑：
 *
 * - 主会话在关停瞬间被 `subagent-settled` 失败通知临时起了一个短命回合（只活 0.3 秒），
 *   标记写入落在服务停止/进程退出窗口，没有持久化；
 * - 即使根会话被官方续跑带起来，`agent.js` 的首回合恢复也可能碰到冷启动目录/快照为空，
 *   旧实现先把「每会话每进程一次」名额用掉，下一回合不再重试。
 *
 * 本模块负责两件共享逻辑：
 *
 * 1. **根会话索引**（`<stateDir>/restart-recovery-roots.json`）：`agent.js` 在每个指挥者
 *    根会话 `turn/start` 时登记；启动恢复按它找候选根，不必全库扫描会话日志。
 * 2. **被打断 + 未完成任务判定**：离线直属下级里，`subagent-settled`/日志显示最近回合
 *    `open` / `interrupted` / `aborted disposed` 的下级，或仍在团队任务板持有
 *    `pending` / `in_progress` 任务的下级。判定只读日志/任务板，**不**唤醒
 *    `completed` 且没有未完成任务的离线下级。
 *
 * 启动扫描延迟执行（默认 6 秒），服务/投影未就绪时按轮重试（最多 3 轮）；每轮对空
 * 目录至少确认两次才认定“确实没有下级”。所有定时器都可被 `stop()` 清理，不阻塞宿主退出。
 *
 * @module dsh-commander-mode/lib/startup-recovery
 */

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { resolveStateDir } from './state-dir.js';
import {
  getRestartAutoResumeState,
  planAutoResume,
  resumeOfflineChildren,
  setAutoResumeReport,
} from './restart-recovery.js';
import { withTimeout } from './with-timeout.js';

/** 根会话索引文件名（与 `branch-quota.json` / `gate-state/` 同目录）。 */
export const RESTART_ROOT_INDEX_FILE = 'restart-recovery-roots.json';

/** 索引格式版本。 */
export const RESTART_ROOT_INDEX_VERSION = 1;

/** 索引最多保留多少个根会话（按最近活跃时间）。 */
export const MAX_TRACKED_ROOTS = 16;

/** 索引条目的存活时长：超过它不再参与启动恢复。 */
export const ROOT_INDEX_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 上次优雅关停时间戳的文件名（与根索引同目录；只用于区分 `aborted/parent` 来自关停还是主动中断）。 */
export const RESTART_SHUTDOWN_MARKER_FILE = 'restart-recovery-shutdown.json';

/** `aborted/parent` 的 `turn/end` 时间与优雅关停时间允许相差的窗口（毫秒）。 */
export const GRACEFUL_PARENT_ABORT_WINDOW_MS = 5 * 60_000;

/** 启动后第一次扫描的延迟（给服务和投影留出预热时间）。 */
export const STARTUP_RECOVERY_INITIAL_DELAY_MS = 6_000;

/** 启动扫描未就绪时的轮次间隔。 */
export const STARTUP_RECOVERY_ROUND_RETRY_MS = 4_000;

/** 启动扫描最多跑几轮（空目录二次确认 / 服务未就绪重试都算一轮）。 */
export const STARTUP_RECOVERY_MAX_ROUNDS = 3;

/** 启动扫描读根目录投影的超时（毫秒）。 */
export const CATALOG_READ_TIMEOUT_MS = 8_000;

/** 一次恢复最多探测多少个下级会话的中断状态（按最新创建优先）。 */
export const MAX_CHILD_TURN_PROBES = 12;

/** 单个下级会话中断探测的超时（毫秒）。 */
export const CHILD_PROBE_TIMEOUT_MS = 4_000;

/** 首回合恢复：目录为空后的确认重试延迟（毫秒）。 */
export const EMPTY_CATALOG_CONFIRM_MS = 1_500;

/** 首回合恢复：同名工具/服务未就绪时的重试次数上限。 */
export const MAX_TURN_RECOVERY_ATTEMPTS = 5;

/** 首回合恢复：重试退避基数（毫秒，按尝试序号翻倍，封顶 5 秒）。 */
export const TURN_RECOVERY_RETRY_BASE_MS = 900;

/** 团队任务板上算“未完成”的状态。 */
export const OPEN_BOARD_STATUSES = Object.freeze(['pending', 'in_progress']);

/** 空闲指挥官根被自动唤醒时写入消息的来源。 */
export const ROOT_AUTO_RESUME_SOURCE_KIND = 'dsh-commander-mode';

/** 空闲根恢复提示里最多逐条列出的未完成任务数（其余只报数量）。 */
export const ROOT_AUTO_RESUME_MAX_TASKS = 5;

/**
 * 过滤出团队任务板上的未完成任务（`pending` / `in_progress`）。
 *
 * @param {unknown} tasks - 任务板返回的任务数组。
 * @returns {Array<object>} 未完成任务；入参不是数组时为空数组。
 */
export function filterOpenBoardTasks(tasks) {
  if (!Array.isArray(tasks)) return [];
  return tasks.filter((task) => task !== null && typeof task === 'object' && OPEN_BOARD_STATUSES.includes(task.status));
}

/**
 * 从未完成任务里收集非空 owner id。
 *
 * @param {unknown} tasks - 团队任务板任务数组。
 * @returns {Set<string>} owner session id 集合。
 */
export function openOwnerIdsOf(tasks) {
  const owners = new Set();
  for (const task of filterOpenBoardTasks(tasks)) {
    if (typeof task.ownerId === 'string' && task.ownerId !== '') owners.add(task.ownerId);
  }
  return owners;
}

/**
 * 渲染“空闲指挥官根仍有未完成任务”的自动恢复正文。
 *
 * 根会话上一回合已 completed（官方续跑不会看它），但任务板仍有未完结工作
 * （包含无 owner 的 pending 项）。这条消息只做提示与核对，不代用户做选择。
 *
 * @param {object[]} tasks - 未完成任务。
 * @returns {string} 给根会话的正文。
 */
export function buildRootAutoResumeText(tasks) {
  const open = filterOpenBoardTasks(tasks);
  const shown = open.slice(0, ROOT_AUTO_RESUME_MAX_TASKS);
  const lines = [
    '（宿主重启后自动恢复）宿主重启时你的上一回合已经结束，但团队任务板上仍有未完成任务：',
  ];
  for (const task of shown) {
    const id = typeof task.id === 'string' && task.id !== '' ? task.id : '(unknown)';
    const topic = typeof task.subject === 'string' && task.subject !== '' ? task.subject.replace(/\s+/g, ' ').slice(0, 70) : '(无标题)';
    const owner = typeof task.ownerId === 'string' && task.ownerId !== ''
      ? `owner=${typeof task.ownerName === 'string' && task.ownerName !== '' ? task.ownerName : task.ownerId}`
      : '无 owner';
    lines.push(`- ${id} [${task.status}] ${topic}（${owner}）`);
  }
  if (open.length > shown.length) lines.push(`- …另有 ${open.length - shown.length} 项未列出，请用 team_task_list 查看`);
  lines.push(
    '请先核对当前进度与未完成任务：能继续的直接继续，并照常更新任务板 / 时间线；',
    '如果只剩必须由用户完成的操作（如 UAC、人工登录或确认），用一两行说明要用户做什么后停下来等待；不要重复已完成的工作，也不要声称已完成未完成的任务。',
  );
  return lines.join('\n');
}

/**
 * 读取空闲指挥官根会话的最近一个回合边界结论。
 *
 * @param {unknown} events - 会话事件（数组或可迭代）。
 * @returns {'completed' | 'aborted' | 'interrupted' | 'unknown'} 最近回合结论。
 */
export function lastTurnOutcome(events) {
  let list;
  try {
    list = Array.isArray(events) ? events : Array.from(events ?? []);
  } catch {
    return 'unknown';
  }
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const event = list[index];
    if (event === null || typeof event !== 'object') continue;
    if (event.type === 'turn/start') return 'interrupted';
    if (event.type !== 'turn/end') continue;
    const kind = event.data?.reason?.kind;
    if (kind === 'completed') return 'completed';
    if (kind === 'aborted') return 'aborted';
    return 'interrupted';
  }
  return 'unknown';
}

/** 首回合重试退避（毫秒）。 */
export function turnRecoveryRetryDelay(attempt) {
  const n = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 1;
  return Math.min(5_000, TURN_RECOVERY_RETRY_BASE_MS * (2 ** (n - 1)));
}

/** 安全取服务：`ctx.get` 在测试替身或卸载窗口里可能缺失/抛错。 */
function safeService(getService, name) {
  try {
    return typeof getService === 'function' ? getService(name) : undefined;
  } catch {
    return undefined;
  }
}

/** 进程级启动扫描锁集合：避免同一 stateDir 被多个 apply 实例重复扫描。 */
const STARTUP_SWEEP_LOCKS_KEY = Symbol.for('dsh-commander-mode.startup-sweep-locks.v1');
function activeSweepKeys() {
  const existing = globalThis[STARTUP_SWEEP_LOCKS_KEY];
  if (existing instanceof Set) return existing;
  const created = new Set();
  globalThis[STARTUP_SWEEP_LOCKS_KEY] = created;
  return created;
}

/**
 * 解析根会话索引文件路径；配置不是字符串时返回空串（调用方据此跳过持久化）。
 *
 * @param {unknown} stateDir - 配置里的 `stateDir`。
 * @returns {string} 绝对路径或空串。
 */
export function restartRootIndexFile(stateDir) {
  if (typeof stateDir !== 'string') return '';
  try {
    return join(resolveStateDir({ stateDir }), RESTART_ROOT_INDEX_FILE);
  } catch {
    return '';
  }
}

/**
 * 解析优雅关停标记文件路径；非字符串 stateDir 返回空串。
 *
 * @param {unknown} stateDir - 配置里的 `stateDir`。
 * @returns {string} 绝对路径或空串。
 */
export function restartShutdownMarkerFile(stateDir) {
  if (typeof stateDir !== 'string') return '';
  try {
    return join(resolveStateDir({ stateDir }), RESTART_SHUTDOWN_MARKER_FILE);
  } catch {
    return '';
  }
}

/**
 * 归一化根会话索引（坏数据丢弃，不抛）。
 *
 * @param {unknown} value - 读盘内容。
 * @returns {{ version: number, roots: Record<string, { updatedAt: number }> }} 索引。
 */
export function normalizeRootIndex(value) {
  const index = { version: RESTART_ROOT_INDEX_VERSION, roots: {} };
  const roots = value !== null && typeof value === 'object' ? value.roots : undefined;
  if (roots === null || typeof roots !== 'object' || Array.isArray(roots)) return index;
  for (const [rootId, entry] of Object.entries(roots)) {
    if (typeof rootId !== 'string' || rootId === '') continue;
    const updatedAt = Number(entry?.updatedAt);
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) continue;
    index.roots[rootId] = { updatedAt };
  }
  return index;
}

/**
 * 清理过期条目，并按最近活跃保留前 `maxRoots` 个。
 *
 * @param {unknown} index - 任意索引。
 * @param {{ now?: number, ttlMs?: number, maxRoots?: number }} [options] - 参数。
 * @returns {{ version: number, roots: Record<string, { updatedAt: number }> }} 裁剪后的索引。
 */
export function pruneRootIndex(index, { now = Date.now(), ttlMs = ROOT_INDEX_TTL_MS, maxRoots = MAX_TRACKED_ROOTS } = {}) {
  const normalized = normalizeRootIndex(index);
  const at = Number.isFinite(now) ? now : Date.now();
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : ROOT_INDEX_TTL_MS;
  const limit = Number.isFinite(maxRoots) && maxRoots > 0 ? Math.floor(maxRoots) : MAX_TRACKED_ROOTS;
  const entries = Object.entries(normalized.roots)
    .filter(([, entry]) => at - entry.updatedAt <= ttl)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, limit);
  return { version: RESTART_ROOT_INDEX_VERSION, roots: Object.fromEntries(entries) };
}

/**
 * 把某个根会话标记为最近活跃（返回新索引，不修改入参）。
 *
 * @param {unknown} index - 任意索引。
 * @param {string} rootId - 根会话 id。
 * @param {number} [at] - 活跃时间。
 * @param {{ now?: number, ttlMs?: number, maxRoots?: number }} [options] - 参数。
 * @returns {{ version: number, roots: Record<string, { updatedAt: number }> }} 新索引。
 */
export function markRootActive(index, rootId, at = Date.now(), options = {}) {
  const now = Number.isFinite(options.now) ? options.now : (Number.isFinite(at) ? at : Date.now());
  if (typeof rootId !== 'string' || rootId === '') return pruneRootIndex(index, { ...options, now });
  const normalized = normalizeRootIndex(index);
  normalized.roots[rootId] = { updatedAt: Number.isFinite(at) ? at : now };
  return pruneRootIndex(normalized, { ...options, now });
}

/**
 * 读索引文件（缺失/损坏按空索引，损坏记 warn）。
 *
 * @param {string} file - 索引文件路径。
 * @param {object} [logger] - 日志。
 * @returns {{ version: number, roots: Record<string, { updatedAt: number }> }} 索引。
 */
export function loadRootIndex(file, logger) {
  if (typeof file !== 'string' || file === '') return normalizeRootIndex(undefined);
  try {
    return normalizeRootIndex(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      logger?.warn?.('commander-mode: 读取重启恢复根索引失败（按空索引继续）：%s %o', file, error);
    }
    return normalizeRootIndex(undefined);
  }
}

/**
 * 原子写索引文件（tmp + rename；失败只 warn）。
 *
 * @param {string} file - 索引文件路径。
 * @param {{ version: number, roots: object }} index - 索引。
 * @param {object} [logger] - 日志。
 * @returns {boolean} 是否写入成功。
 */
export function saveRootIndex(file, index, logger) {
  if (typeof file !== 'string' || file === '') return false;
  try {
    mkdirSync(dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(normalizeRootIndex(index), null, 2), 'utf8');
    renameSync(temporary, file);
    return true;
  } catch (error) {
    logger?.warn?.('commander-mode: 写入重启恢复根索引失败（忽略）：%s %o', file, error);
    return false;
  }
}

/**
 * 读-改-写：登记某个根会话。
 *
 * @param {{ file: string, rootId: string, now?: number, logger?: object, ttlMs?: number, maxRoots?: number }} input - 参数。
 * @returns {boolean} 是否写入成功。
 */
export function recordActiveRoot({ file, rootId, now = Date.now(), logger, ttlMs, maxRoots } = {}) {
  if (typeof file !== 'string' || file === '' || typeof rootId !== 'string' || rootId === '') return false;
  const current = loadRootIndex(file, logger);
  const next = markRootActive(current, rootId, now, { now, ttlMs, maxRoots });
  return saveRootIndex(file, next, logger);
}

/**
 * 5.5.0：把当前在线的指挥官根会话快照进根索引（插件 apply 与宿主优雅卸载时调用）。
 *
 * 为什么要这一层：根索引原本只在 `agent.js` 监听 `turn/start` 时登记。真实事故
 * （`session-63e55a6e`，2026-12-19）里旧宿主只热载了顶层 `index.js`，preset 子行
 * `dsh-commander-mode/agent` 仍是旧代码，于是关停前所有根回合都没写索引；新宿主
 * 启动扫描读到的根索引为空 → 重启后没有自动唤醒（用户手动发消息才触发首回合恢复）。
 * 在顶层 `index.js` 的 apply / 卸载清理里主动枚举在线根，可以不依赖子行监听是否已重载。
 *
 * 过滤规则：
 * - 非 subagent / 非委派根（`origin !== 'subagent'`、无 `parentSession`、`delegationDepth` 非正）；
 * - 优先用 `agentPresets.presetForSession(session)` 的投影判断实际 preset，只有明确不是
 *   `commander` 才跳过；服务缺失/读取失败时按候选记录（宁可多扫，不漏）。
 *
 * @param {{
 *   getService: Function,
 *   stateDir: unknown,
 *   logger?: object,
 *   now?: () => number,
 * }} input - 参数。
 * @returns {{ recorded: string[] }} 本次写入的根会话 id。
 */
export function snapshotLiveCommanderRoots({ getService, stateDir, logger, now = () => Date.now() } = {}) {
  /** @type {{ recorded: string[] }} */
  const result = { recorded: [] };
  if (typeof stateDir !== 'string' || stateDir === '') return result;
  const file = restartRootIndexFile(stateDir);
  if (file === '') return result;
  const agents = safeService(getService, 'agents');
  if (agents === undefined || agents === null || typeof agents.list !== 'function') return result;
  let list;
  try {
    list = agents.list();
  } catch {
    return result;
  }
  if (list === null || list === undefined || typeof list[Symbol.iterator] !== 'function') return result;
  const presets = safeService(getService, 'agentPresets');
  const timestamp = typeof now === 'function' ? now() : Date.now();
  for (const agent of list) {
    try {
      const session = agent?.session;
      const header = session?.header;
      if (session === undefined || session === null || header === undefined || header === null) continue;
      if (header.origin === 'subagent') continue;
      if (header.parentSession !== undefined && header.parentSession !== null) continue;
      if (Number.isFinite(header.delegationDepth) && header.delegationDepth > 0) continue;
      let preset;
      if (presets !== undefined && presets !== null && typeof presets.presetForSession === 'function') {
        try {
          preset = presets.presetForSession(session);
        } catch {
          preset = undefined;
        }
      }
      if (typeof preset === 'string' && preset !== '' && preset !== 'commander') continue;
      const rootId = typeof session.id === 'string' && session.id !== ''
        ? session.id
        : (typeof header.id === 'string' ? header.id : '');
      if (rootId === '') continue;
      if (recordActiveRoot({ file, rootId, now: timestamp, logger })) result.recorded.push(rootId);
    } catch {
      // 单个 agent 异常不影响其余根会话快照。
    }
  }
  return result;
}

/**
 * 宿主/插件优雅卸载时写关停时间戳（供下次启动区分 `aborted/parent` 是关停取消还是主动中断）。
 *
 * @param {string} stateDir - 配置里的 `stateDir`。
 * @param {number} [now] - 关停时间。
 * @returns {boolean} 是否写入成功。
 */
export function writeGracefulShutdownMarker(stateDir, now = Date.now()) {
  const file = restartShutdownMarkerFile(stateDir);
  if (file === '') return false;
  try {
    mkdirSync(dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ version: 1, at: Number.isFinite(now) ? now : Date.now() }, null, 2)}\n`, 'utf8');
    renameSync(temporary, file);
    return true;
  } catch {
    return false;
  }
}

/**
 * 启动时读取上次优雅关停时间，并写入进程级共享状态（供启动扫描与首回合恢复共用）。
 * 文件缺失/损坏/过期都不抛；旧时间戳只会让窗口匹配失败，不会误伤。
 *
 * @param {unknown} stateDir - 配置里的 `stateDir`。
 * @returns {number | undefined} 上次优雅关停时间（毫秒）。
 */
export function rememberGracefulShutdown(stateDir) {
  const shared = getRestartAutoResumeState();
  if (typeof stateDir !== 'string') {
    shared.gracefulShutdownAt = undefined;
    return undefined;
  }
  const file = restartShutdownMarkerFile(stateDir);
  let at;
  if (file !== '') {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (Number.isFinite(parsed?.at) && parsed.at > 0) at = parsed.at;
    } catch {
      // 没有标记或损坏：按非优雅关停处理（open / interrupted / disposed 仍会正常识别）。
    }
  }
  shared.gracefulShutdownAt = at;
  return at;
}

/**
 * 把 `subagentCatalog` 投影行归一化成恢复用行（兼容 `id` / `sessionId` 两种字段）。
 *
 * @param {unknown} entries - 投影数组。
 * @returns {Array<{ id: string, name: string, path: string, mode?: string, createdAt?: number, activity: string }> | undefined}
 *   归一化行；不是数组时 undefined。
 */
export function normalizeCatalogRows(entries) {
  if (!Array.isArray(entries)) return undefined;
  const rows = [];
  const seen = new Set();
  for (const raw of entries) {
    if (raw === null || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' && raw.id !== ''
      ? raw.id
      : (typeof raw.sessionId === 'string' ? raw.sessionId : '');
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    const name = typeof raw.name === 'string' && raw.name !== ''
      ? raw.name
      : (typeof raw.path === 'string' && raw.path !== '' ? raw.path : id);
    rows.push({
      id,
      name,
      path: typeof raw.path === 'string' && raw.path !== '' ? raw.path : name,
      ...(typeof raw.mode === 'string' ? { mode: raw.mode } : {}),
      ...(Number.isFinite(raw.createdAt) ? { createdAt: raw.createdAt } : {}),
      activity: raw.activity === 'running' || raw.status === 'running' ? 'running' : 'inactive',
    });
  }
  return rows;
}

/**
 * 从 `subagentCatalog` 投影行取直属下级（只用于重启恢复的轻量读取）。
 *
 * @param {{ getService: Function, sessionId: string, timeoutMs?: number }} input - 参数。
 * @returns {Promise<Array<object> | undefined>} 行数组；读不到/不是数组时 undefined。
 */
export async function readDirectChildProjection({ getService, sessionId, timeoutMs = 0 } = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined;
  const query = safeService(getService, 'sessionQuery');
  if (query === undefined || query === null || typeof query.observeSession !== 'function') return undefined;
  let observation;
  try {
    const pending = Promise.resolve(query.observeSession(sessionId));
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      observation = await withTimeout(pending, timeoutMs, undefined);
      if (observation === undefined) {
        // 超时后才返回的观测也要释放，避免观测器的投影订阅泄漏。
        void pending.then(
          (late) => { try { late?.[Symbol.dispose]?.(); } catch { /* 释放失败不影响结果。 */ } },
          () => {},
        );
        return undefined;
      }
    } else {
      observation = await pending;
    }
  } catch {
    return undefined;
  }
  if (observation === undefined || observation === null) return undefined;
  try {
    const values = observation?.projections?.values;
    const rows = normalizeCatalogRows(values?.subagentCatalog);
    const team = values?.agentTeam;
    const tasks = Array.isArray(team?.tasks) ? team.tasks : undefined;
    return { rows, tasks };
  } finally {
    try {
      observation?.[Symbol.dispose]?.();
    } catch {
      // 观测释放失败不影响结果。
    }
  }
}

/**
 * 从 `subagentCatalog` 投影行取直属下级（只用于重启恢复的轻量读取）。
 *
 * @param {{ getService: Function, sessionId: string, timeoutMs?: number }} input - 参数。
 * @returns {Promise<Array<object> | undefined>} 行数组；读不到/不是数组时 undefined。
 */
export async function readDirectChildRows(input) {
  const projection = await readDirectChildProjection(input);
  return projection?.rows;
}

/**
 * 会话日志的**最近一个回合**是不是被宿主重启/崩溃打断的。
 *
 * 判据（与 `dsh-orphan-recovery` 一致）：最近边界是 `turn/start`（未闭合），或
 * `turn/end { kind:'interrupted' }`（冷读/恢复合成的收口），或
 * `turn/end { kind:'aborted', reason:{ kind:'disposed' } }`（优雅关停 dispose）。
 * `aborted/parent` 既可能是宿主关停时取消子级，也可能是 `interrupt_agent` 主动中断；
 * 仅当它的 `turn/end` 时间落在上次优雅关停时间窗口（`gracefulShutdownAt ± 5 分钟`）内才算。
 * `completed`、`aborted/user` 等都不算。
 *
 * @param {unknown} events - 会话事件数组。
 * @param {{ gracefulShutdownAt?: number }} [options] - 上次优雅关停时间（毫秒）。
 * @returns {boolean} 被打断时 true。
 */
export function isSessionTurnInterrupted(events, options = {}) {
  if (!Array.isArray(events)) return false;
  const gracefulShutdownAt = Number.isFinite(options?.gracefulShutdownAt) ? options.gracefulShutdownAt : undefined;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event === null || typeof event !== 'object') continue;
    if (event.type === 'turn/start') return true;
    if (event.type !== 'turn/end') continue;
    const reason = event.data?.reason;
    if (reason?.kind === 'interrupted') return true;
    if (reason?.kind === 'aborted' && reason?.reason?.kind === 'disposed') return true;
    if (reason?.kind === 'aborted' && reason?.reason?.kind === 'parent') {
      return gracefulShutdownAt !== undefined
        && Number.isFinite(event.time)
        && Math.abs(event.time - gracefulShutdownAt) <= GRACEFUL_PARENT_ABORT_WINDOW_MS;
    }
    return false;
  }
  return false;
}

/**
 * 过滤出“离线且还没被本进程处理过”的直属下级。
 *
 * @param {{ rows: unknown, getService: Function, state?: object, now?: number }} input - 参数。
 * @returns {Array<{ id: string, name: string, path?: string, createdAt?: number, activity?: string }>} 离线下级。
 */
export function offlineRecoveryRows({ rows, getService, state } = {}) {
  const shared = state ?? getRestartAutoResumeState();
  const agents = safeService(getService, 'agents');
  const taken = new Set([...(shared.woken ?? []), ...(shared.inFlight ?? [])]);
  const seen = new Set();
  const offline = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row === null || typeof row !== 'object') continue;
    const id = typeof row.id === 'string' && row.id !== ''
      ? row.id
      : (typeof row.sessionId === 'string' ? row.sessionId : '');
    if (id === '' || seen.has(id) || taken.has(id)) continue;
    // 真实 subagentCatalog 每行都带 mode；只有 continuable 能经 sendMessage 冷恢复
    // （one-shot / external / unknown 投递必得 NOT_RESUMABLE，不能占用探测与名额）。
    if (row.mode !== 'continuable') continue;
    if (row.activity === 'running' || row.status === 'running') continue;
    let live = false;
    try {
      live = agents !== undefined && agents !== null && typeof agents.get === 'function'
        ? agents.get(id) !== undefined
        : false;
    } catch {
      live = false;
    }
    if (live) continue;
    seen.add(id);
    offline.push({
      ...row,
      id,
      name: typeof row.name === 'string' && row.name !== ''
        ? row.name
        : (typeof row.path === 'string' && row.path !== '' ? row.path : id),
    });
  }
  return offline;
}

/**
 * 读团队任务板上仍持有未完成任务的 owner id 集合（服务缺失/异常按空集合）。
 *
 * @param {object | undefined} board - `agentTeams` 服务。
 * @param {object} agent - 根 agent（`listTasks` 的入参）。
 * @returns {Promise<Set<string>>} owner id 集合。
 */
export async function readOpenBoardOwnerIds(board, agent) {
  const tasks = await readOpenBoardTasks(board, agent);
  return openOwnerIdsOf(tasks);
}

/**
 * 读团队任务板上的未完成任务。服务缺失/抛错/返回值不是数组时返回 undefined。
 *
 * @param {object | undefined} board - `agentTeams` 服务。
 * @param {object} agent - 根 agent。
 * @returns {Promise<Array<object> | undefined>} 未完成任务；读不到时 undefined。
 */
export async function readOpenBoardTasks(board, agent) {
  if (board === undefined || board === null || typeof board.listTasks !== 'function') return undefined;
  try {
    const tasks = await Promise.resolve(board.listTasks(agent));
    return Array.isArray(tasks) ? filterOpenBoardTasks(tasks) : undefined;
  } catch {
    // 读不到任务板按“没有 owner 证据”处理；被打断判定仍可用。
    return undefined;
  }
}

/**
 * 探测离线直属下级里哪些最近回合被打断（按最新创建优先，最多 `maxProbes` 个）。
 *
 * @param {{
 *   rows: object[],
 *   openOwnerIds?: Set<string>,
 *   sessionQuery?: object,
 *   maxProbes?: number,
 *   timeoutMs?: number,
 *   gracefulShutdownAt?: number,
 *   logger?: object,
 * }} input - 参数。
 * @returns {Promise<Set<string>>} 被打断的下级 id 集合。
 */
export async function collectInterruptedChildIds({
  rows,
  openOwnerIds = new Set(),
  sessionQuery,
  maxProbes = MAX_CHILD_TURN_PROBES,
  timeoutMs = CHILD_PROBE_TIMEOUT_MS,
  gracefulShutdownAt,
  logger,
} = {}) {
  const interrupted = new Set();
  if (sessionQuery === undefined || sessionQuery === null || typeof sessionQuery.readSession !== 'function') {
    return interrupted;
  }
  const pending = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row === null || typeof row !== 'object' || typeof row.id !== 'string' || row.id === '') continue;
    if (openOwnerIds.has(row.id) || interrupted.has(row.id)) continue;
    pending.push(row);
  }
  const anyCreatedAt = pending.some((row) => Number.isFinite(row.createdAt));
  const ordered = anyCreatedAt
    ? pending.slice().sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
    : pending.slice().reverse();
  const probes = ordered.slice(0, Number.isFinite(maxProbes) && maxProbes > 0 ? Math.floor(maxProbes) : 0);
  for (const row of probes) {
    let snapshot;
    try {
      const pendingRead = Promise.resolve(sessionQuery.readSession(row.id));
      snapshot = Number.isFinite(timeoutMs) && timeoutMs > 0
        ? await withTimeout(pendingRead, timeoutMs, undefined)
        : await pendingRead;
    } catch (error) {
      logger?.debug?.('commander-mode: 读取下级会话中断状态失败（按未中断处理）：%s %o', row.id, error);
      continue;
    }
    if (snapshot === undefined || snapshot === null) continue;
    if (isSessionTurnInterrupted(snapshot.events, { gracefulShutdownAt })) interrupted.add(row.id);
  }
  return interrupted;
}

/** 读取子代理容量（失败按不限 0/0，与旧行为一致）。 */
function readSubagentCapacity(subagents, sender) {
  let capacity = { running: 0, limit: 0 };
  try {
    const observed = typeof subagents?.capacityOf === 'function' ? subagents.capacityOf(sender) : undefined;
    if (observed !== undefined && observed !== null) {
      capacity = {
        running: Number.isFinite(observed.running) ? observed.running : 0,
        limit: Number.isFinite(observed.limit) ? observed.limit : 0,
      };
    }
  } catch {
    // 容量读不到按不限处理（与旧实现一致）。
  }
  return capacity;
}

/**
 * 对一堆直属下级行做一次恢复：筛离线下级 → 找“被打断或有未完成任务”的 →
 * 按剩余并行名额经 `subagents.sendMessage` 投递续做消息 → 写共享报告。
 *
 * 返回值 `status: 'retry'` 表示通道还没就绪（调用方稍后重试）；
 * `status: 'done'` 表示本次已得出结论（哪怕没有目标）。
 *
 * @param {{
 *   sender: object,
 *   sessionId: string,
 *   rows: object[],
 *   getService: Function,
 *   logger?: object,
 *   state?: object,
 *   maxProbes?: number,
 *   probeTimeoutMs?: number,
 *   precomputedInterruptedIds?: Set<string>,
 *   precomputedOpenTasks?: object[],
 *   now?: number,
 * }} input - 参数。
 * @returns {Promise<{
 *   status: 'done' | 'retry',
 *   reason?: string,
 *   offline: object[],
 *   openOwnerIds?: Set<string>,
 *   interruptedIds?: Set<string>,
 *   candidates?: object[],
 *   plan?: object,
 *   report?: object,
 * }>} 结果。
 */
export async function recoverOfflineDescendants({
  sender,
  sessionId,
  rows,
  getService,
  logger,
  state,
  maxProbes = MAX_CHILD_TURN_PROBES,
  probeTimeoutMs = CHILD_PROBE_TIMEOUT_MS,
  precomputedInterruptedIds,
  precomputedOpenTasks,
  now = Date.now(),
} = {}) {
  const shared = state ?? getRestartAutoResumeState();
  const offline = offlineRecoveryRows({ rows, getService, state: shared });
  if (offline.length === 0) {
    return { status: 'done', offline: [], openOwnerIds: new Set(), interruptedIds: new Set(), candidates: [] };
  }
  const subagents = safeService(getService, 'subagents');
  if (subagents === undefined || subagents === null || typeof subagents.sendMessage !== 'function') {
    return { status: 'retry', reason: 'subagents-unavailable', offline };
  }
  const openOwnerIds = Array.isArray(precomputedOpenTasks)
    ? openOwnerIdsOf(precomputedOpenTasks)
    : await readOpenBoardOwnerIds(safeService(getService, 'agentTeams'), sender);
  const interruptedIds = precomputedInterruptedIds instanceof Set
    ? precomputedInterruptedIds
    : await collectInterruptedChildIds({
      rows: offline,
      openOwnerIds,
      sessionQuery: safeService(getService, 'sessionQuery'),
      maxProbes,
      timeoutMs: probeTimeoutMs,
      gracefulShutdownAt: shared.gracefulShutdownAt,
      logger,
    });
  const candidates = offline.filter((row) => openOwnerIds.has(row.id) || interruptedIds.has(row.id));
  if (candidates.length === 0) {
    return { status: 'done', offline, openOwnerIds, interruptedIds, candidates: [] };
  }
  const capacity = readSubagentCapacity(subagents, sender);
  const taken = new Set([...(shared.woken ?? []), ...(shared.inFlight ?? [])]);
  const plan = planAutoResume({
    offline: candidates,
    running: capacity.running,
    limit: capacity.limit,
    alreadyWoken: taken,
  });
  if (plan.targets.length === 0 && plan.waiting.length === 0) {
    return { status: 'done', offline, openOwnerIds, interruptedIds, candidates };
  }
  for (const row of plan.targets) shared.inFlight.add(row.id);
  let result;
  try {
    result = await resumeOfflineChildren({
      sender,
      targets: plan.targets,
      sendMessage: (from, targetId, content, options) => subagents.sendMessage(from, targetId, content, options),
      woken: shared.woken,
      clock: () => now,
    });
  } finally {
    for (const row of plan.targets) shared.inFlight.delete(row.id);
  }
  const report = { ...result, waiting: plan.waiting, capacity };
  if (report.woken.length > 0 || report.failed.length > 0 || report.waiting.length > 0) {
    setAutoResumeReport(sessionId, report);
  }
  if (report.woken.length > 0) {
    logger?.info?.(
      'commander-mode: 重启后自动唤醒 %d 个离线下级（容量 %d/%d，剩余 %d）',
      report.woken.length, capacity.running, capacity.limit, plan.waiting.length,
    );
  }
  if (report.failed.length > 0) {
    logger?.warn?.(
      'commander-mode: 重启后自动唤醒失败 %d 个：%s',
      report.failed.length,
      report.failed.map((row) => `${row.name}(${row.reason})`).join('; '),
    );
  }
  return { status: 'done', offline, openOwnerIds, interruptedIds, candidates, plan, report };
}

/**
 * 读取根会话最近一个回合的边界结论；优先读会话已有事件（不重新读盘）。
 *
 * @param {object | undefined} rootAgent - 已解析的根 agent。
 * @param {object | undefined} agents - agents 服务。
 * @returns {'completed' | 'aborted' | 'interrupted' | 'unknown'} 结论。
 */
function rootTurnOutcome(rootAgent, agents) {
  const session = rootAgent?.session;
  if (session !== null && typeof session === 'object' && typeof session.snapshotEvents === 'function') {
    try {
      const outcome = lastTurnOutcome(session.snapshotEvents());
      if (outcome !== 'unknown') return outcome;
    } catch {
      // 读已有事件失败时退回运行时边界投影。
    }
  }
  try {
    const boundary = typeof agents?.turnBoundaryOf === 'function' ? agents.turnBoundaryOf(session) : undefined;
    if (boundary !== null && typeof boundary === 'object') {
      return boundary.openTurnStartSeq === null || boundary.openTurnStartSeq === undefined ? 'completed' : 'interrupted';
    }
  } catch {
    // 无法判断边界按 unknown 处理（保守不唤醒根）。
  }
  return 'unknown';
}

/**
 * 空闲指挥官根仍有未完成任务时，向它注入一条自动恢复提示（`followup`）。
 *
 * 只在根会话上一回合已 `completed` 时动作：回合仍开放/被打断的交给官方
 * `session-auto-resume`；`aborted` 的不同原因不猜，避免误唤醒用户主动中止的会话。
 * 每个根每个进程最多注入一次（跨 apply/HMR 用全局状态去重）。
 *
 * @param {{
 *   rootId: string,
 *   rootAgent: object,
 *   openTasks: object[],
 *   agents?: object,
 *   state?: object,
 *   logger?: object,
 *   now?: number,
 * }} input - 参数。
 * @returns {Promise<{ woken: boolean, reason?: string, tasks?: object[], text?: string, at?: number }>} 结果。
 */
export async function wakeIdleRootAgent({
  rootId,
  rootAgent,
  openTasks,
  agents,
  state,
  logger,
  now = Date.now(),
} = {}) {
  const shared = state ?? getRestartAutoResumeState();
  if (!(shared.rootWoken instanceof Set)) shared.rootWoken = new Set();
  if (typeof rootId !== 'string' || rootId === '') return { woken: false, reason: 'invalid-root' };
  if (shared.rootWoken.has(rootId)) return { woken: false, reason: 'already-woken' };
  const tasks = filterOpenBoardTasks(openTasks);
  if (tasks.length === 0) return { woken: false, reason: 'no-open-tasks' };
  if (rootAgent === null || typeof rootAgent !== 'object' || typeof rootAgent.followup !== 'function') {
    return { woken: false, reason: 'followup-unavailable' };
  }
  if (rootAgent.status === 'running') return { woken: false, reason: 'root-running' };
  const outcome = rootTurnOutcome(rootAgent, agents);
  if (outcome !== 'completed') return { woken: false, reason: `root-turn-${outcome}` };
  const text = buildRootAutoResumeText(tasks);
  try {
    const result = rootAgent.followup({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: ROOT_AUTO_RESUME_SOURCE_KIND, form: 'notice', summary: '宿主重启后自动恢复' },
    });
    if (result !== undefined) await Promise.resolve(result);
  } catch (error) {
    logger?.warn?.('commander-mode: 宿主重启后唤醒空闲指挥官根失败 %s：%o', rootId, error);
    return { woken: false, reason: 'followup-failed' };
  }
  shared.rootWoken.add(rootId);
  logger?.info?.('commander-mode: 宿主重启后自动唤醒空闲指挥官根 %s（%d 项未完成任务）', rootId, tasks.length);
  return { woken: true, tasks, text, at: now };
}

/**
 * 创建宿主启动恢复控制器。
 *
 * `start()` 安排首轮扫描；轮次之间自动重试未就绪的根；`stop()` 清理定时器。
 * 定时器全部 `unref()`（不阻止宿主退出），异步执行不阻塞启动。
 *
 * @param {{
 *   getService: Function,
 *   getOptions: () => object,
 *   logger?: object,
 *   now?: () => number,
 *   setTimeoutFn?: (fn: Function, ms: number) => any,
 *   clearTimeoutFn?: (handle: any) => void,
 *   initialDelayMs?: number,
 *   roundRetryMs?: number,
 *   maxRounds?: number,
 *   catalogTimeoutMs?: number,
 *   maxProbes?: number,
 *   probeTimeoutMs?: number,
 * }} options - 依赖与参数。
 * @returns {{ start: () => Function, stop: () => void, runRound: () => Promise<void> }} 控制器。
 */
export function createStartupRecovery({
  getService,
  getOptions,
  logger,
  now = () => Date.now(),
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (handle) => clearTimeout(handle),
  initialDelayMs = STARTUP_RECOVERY_INITIAL_DELAY_MS,
  roundRetryMs = STARTUP_RECOVERY_ROUND_RETRY_MS,
  maxRounds = STARTUP_RECOVERY_MAX_ROUNDS,
  catalogTimeoutMs = CATALOG_READ_TIMEOUT_MS,
  maxProbes = MAX_CHILD_TURN_PROBES,
  probeTimeoutMs = CHILD_PROBE_TIMEOUT_MS,
} = {}) {
  const shared = getRestartAutoResumeState();
  const service = (name) => safeService(getService, name);
  const readOptions = () => {
    try {
      const value = typeof getOptions === 'function' ? getOptions() : undefined;
      return value !== null && typeof value === 'object' ? value : undefined;
    } catch {
      return undefined;
    }
  };

  let disposed = false;
  let timer;
  let rounds = 0;
  let running = false;
  /** 本实例持有的启动扫描锁（按根索引文件路径去重）。 */
  let sweepKey = '';
  const sweepLocks = activeSweepKeys();
  /** 本次启动扫描中已得出结论的根会话。 */
  const settled = new Set();
  /** 已见过一次空目录的根（启动初期投影可能还没热，空结果要确认两次）。 */
  const emptySeen = new Set();

  /**
   * 处理一个候选根会话；返回 'settled' 或 'retry'。
   *
   * @param {string} rootId - 根会话 id。
   * @returns {Promise<'settled' | 'retry'>} 处理结果。
   */
  async function processRoot(rootId) {
    try {
      const agents = service('agents');
      if (agents !== undefined && agents !== null && typeof agents.withoutInitiator === 'function') {
        // 与官方 session-auto-resume 一致：启动恢复不是某个 agent 发起的，清掉继承的 initiator 归属。
        return await agents.withoutInitiator(() => processRootInner(rootId));
      }
    } catch (error) {
      logger?.debug?.('commander-mode: 启动恢复 initiator 边界失败（稍后重试）%s：%o', rootId, error);
      return 'retry';
    }
    return processRootInner(rootId);
  }

  /**
   * 处理一个候选根会话的内部实现。
   *
   * @param {string} rootId - 根会话 id。
   * @returns {Promise<'settled' | 'retry'>} 处理结果。
   */
  async function processRootInner(rootId) {
    const options = readOptions();
    if (options?.autoResumeOnRestart === false) return 'settled';
    const agents = service('agents');
    if (agents === undefined || agents === null || typeof agents.get !== 'function') return 'retry';
    const query = service('sessionQuery');
    if (query === undefined || query === null || typeof query.observeSession !== 'function') return 'retry';
    try {
      const archived = service('workspaceRegistry')?.archivedSessionIds;
      const isArchived = Array.isArray(archived)
        ? archived.includes(rootId)
        : (archived instanceof Set ? archived.has(rootId) : false);
      if (isArchived) return 'settled';
    } catch {
      // 读不到归档集合不阻塞恢复。
    }
    const projection = await readDirectChildProjection({ getService: service, sessionId: rootId, timeoutMs: catalogTimeoutMs });
    if (projection === undefined) return 'retry';
    const rows = projection.rows;
    if (!Array.isArray(rows)) return 'retry';
    const projectedOpenTasks = Array.isArray(projection.tasks) ? filterOpenBoardTasks(projection.tasks) : undefined;
    if (rows.length === 0 && (projectedOpenTasks === undefined || projectedOpenTasks.length === 0)) {
      if (!emptySeen.has(rootId)) {
        emptySeen.add(rootId);
        return 'retry';
      }
      return 'settled';
    }
    const offline = offlineRecoveryRows({ rows, getService: service, state: shared });
    if (rows.length > 0 && offline.length === 0) return 'settled';
    emptySeen.delete(rootId);
    let rootAgent;
    try {
      rootAgent = agents.get(rootId);
    } catch {
      rootAgent = undefined;
    }
    let precomputedInterruptedIds;
    const resolvedHere = rootAgent === undefined;
    if (resolvedHere) {
      const controller = service('sessionController');
      if (offline.length > 0) {
        const ownerIds = projectedOpenTasks !== undefined ? openOwnerIdsOf(projectedOpenTasks) : new Set();
        try {
          precomputedInterruptedIds = await collectInterruptedChildIds({
            rows: offline,
            openOwnerIds: ownerIds,
            sessionQuery: query,
            maxProbes,
            timeoutMs: probeTimeoutMs,
            gracefulShutdownAt: shared.gracefulShutdownAt,
            logger,
          });
        } catch {
          precomputedInterruptedIds = new Set();
        }
      } else {
        precomputedInterruptedIds = new Set();
      }
      // 没有被打断下级且投影任务板明确为空：不需要冷启动根。
      // 投影缺失时只要还有离线直属下级就保守解析根并读任务板（兼容旧投影/测试替身）。
      const needsBoardCheck = projectedOpenTasks !== undefined
        ? projectedOpenTasks.length > 0
        : offline.length > 0;
      if (precomputedInterruptedIds.size === 0 && !needsBoardCheck) return 'settled';
      if (controller === undefined || controller === null || typeof controller.resolveAgent !== 'function') return 'retry';
      let resolved;
      try {
        resolved = await controller.resolveAgent(rootId);
      } catch (error) {
        logger?.debug?.('commander-mode: 启动恢复解析根会话失败（稍后重试）%s：%o', rootId, error);
        return 'retry';
      }
      if (resolved === null || typeof resolved !== 'object' || 'error' in resolved) return 'retry';
      rootAgent = resolved.agent;
      if (rootAgent === undefined || rootAgent === null) return 'retry';
    }
    let outcome;
    try {
      outcome = await recoverOfflineDescendants({
        sender: rootAgent,
        sessionId: rootId,
        rows,
        getService: service,
        logger,
        state: shared,
        maxProbes,
        probeTimeoutMs,
        precomputedInterruptedIds,
        ...(projectedOpenTasks !== undefined ? { precomputedOpenTasks: projectedOpenTasks } : {}),
        now: now(),
      });
    } catch (error) {
      logger?.warn?.('commander-mode: 启动恢复处理根会话失败（稍后重试）%s：%o', rootId, error);
      return 'retry';
    }
    if (outcome.status === 'retry') return 'retry';
    const wokenChildren = outcome.report?.woken?.length ?? 0;
    const candidates = outcome.candidates?.length ?? 0;
    const failedChildren = outcome.report?.failed?.length ?? 0;
    // 没有下级可恢复，或虽有候选但全部投递失败（离线下级已不可达）时，退回到唤醒根会话；
    // 候选只是排队等并发名额（failed=0 且 woken=0）时不抢在子级前唤醒根。
    if (resolvedHere && outcome.status === 'done' && wokenChildren === 0 && (candidates === 0 || failedChildren > 0)) {
      let openTasks = projectedOpenTasks;
      if (openTasks === undefined) {
        openTasks = await readOpenBoardTasks(service('agentTeams'), rootAgent);
      }
      if (Array.isArray(openTasks) && openTasks.length > 0) {
        await wakeIdleRootAgent({
          rootId,
          rootAgent,
          openTasks,
          agents,
          state: shared,
          logger,
          now: now(),
        });
      }
    }
    return 'settled';
  }

  /**
   * 执行一轮启动扫描（测试可直接调用；生产由定时器触发）。
   *
   * @returns {Promise<void>} 完成。
   */
  async function runRound() {
    if (disposed || running) return;
    running = true;
    let scheduledNext = false;
    try {
      rounds += 1;
      const options = readOptions();
      if (options?.autoResumeOnRestart === false) return;
      // 配置行的 resolveConfig 永远产出 stateDir 字符串；测试替身缺这个键时不做文件扫描（避免碰真实 HOME）。
      if (typeof options?.stateDir !== 'string') return;
      rememberGracefulShutdown(options.stateDir);
      const file = restartRootIndexFile(options.stateDir);
      if (file === '') return;
      const index = pruneRootIndex(loadRootIndex(file, logger), { now: now() });
      const entries = Object.entries(index.roots)
        .filter(([rootId]) => !settled.has(rootId))
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      if (entries.length === 0) return;
      let pending = 0;
      for (const [rootId] of entries) {
        if (disposed) return;
        const result = await processRoot(rootId);
        if (result === 'settled') {
          settled.add(rootId);
          emptySeen.delete(rootId);
        } else {
          pending += 1;
        }
      }
      if (pending > 0 && rounds < maxRounds && !disposed) {
        schedule(roundRetryMs);
        scheduledNext = true;
      } else if (pending > 0) {
        logger?.debug?.('commander-mode: 启动恢复达到最大轮次，仍有 %d 个根会话未就绪（跳过）', pending);
      }
    } catch (error) {
      logger?.warn?.('commander-mode: 启动恢复扫描失败（忽略）：%o', error);
      if (!disposed && rounds < maxRounds) {
        schedule(roundRetryMs);
        scheduledNext = true;
      }
    } finally {
      running = false;
      if (!scheduledNext) releaseSweepLock();
    }
  }

  /**
   * 安排下一次扫描（会先清掉已有定时器）。
   *
   * @param {number} delayMs - 延迟毫秒。
   * @returns {void}
   */
  function schedule(delayMs) {
    if (disposed) return;
    if (timer !== undefined) {
      clearTimeoutFn(timer);
      timer = undefined;
    }
    const delay = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 0;
    const handle = setTimeoutFn(() => {
      timer = undefined;
      void runRound();
    }, delay);
    timer = handle;
    if (handle !== null && typeof handle === 'object' && typeof handle.unref === 'function') handle.unref();
  }

  /** 归还本实例持有的进程级扫描锁。 */
  function releaseSweepLock() {
    if (sweepKey === '') return;
    sweepLocks.delete(sweepKey);
    sweepKey = '';
  }

  /** 停止扫描并清理定时器。 */
  function stop() {
    disposed = true;
    if (timer !== undefined) {
      clearTimeoutFn(timer);
      timer = undefined;
    }
    releaseSweepLock();
  }

  /**
   * 安排首轮扫描并返回清理函数。
   *
   * @returns {Function} 清理函数（`stop`）。
   */
  function start() {
    disposed = false;
    const options = readOptions();
    rememberGracefulShutdown(typeof options?.stateDir === 'string' ? options.stateDir : undefined);
    const file = typeof options?.stateDir === 'string' ? restartRootIndexFile(options.stateDir) : '';
    if (file !== '') {
      if (sweepLocks.has(file)) {
        // 同一 stateDir 已有另一实例在扫描：本实例不重复调度（共享 woken/inFlight 仍防并发投递）。
        disposed = true;
        return stop;
      }
      sweepLocks.add(file);
      sweepKey = file;
    }
    schedule(initialDelayMs);
    return stop;
  }

  return { start, stop, runRound };
}
