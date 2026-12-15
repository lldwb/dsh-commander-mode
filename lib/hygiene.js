/**
 * 4.0.0 会话内自动清理 / 归档 / 过期控制器。
 *
 * 目标：
 * - 失联 owner 回收（团队任务板 release）；
 * - 超期无主/无进展任务退出活动计划（Timeline retired → 任务板 delete）；
 * - 已关闭 Timeline 树归档后**全自动物理删除**：走官方 `timeline` 服务的
 *   `append('plugin:timeline/remove', { version: 1, sessionId, treeId })`，
 *   不调用会发用户消息/唤醒的 `timeline.edit({ action: 'remove' })`；
 * - 所有写操作不直接调用 `session.append` 写原始日志。
 *
 * 纯函数（selectExpiredTimelineTasks / buildTreeWithRetired / isTreeClosed /
 * selectRemovableClosedTrees）可单测；运行时只通过服务接口读写。
 *
 * @module dsh-commander-mode/lib/hygiene
 */

import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const DEFAULT_HYGIENE_CONFIG = Object.freeze({
  enabled: true,
  sweepIntervalMs: 60_000,
  ownerReclaimMs: 30 * 60_000,
  stalePendingMs: 24 * 60 * 60_000,
  staleActiveMs: 72 * 60 * 60_000,
  staleBlockedMs: 7 * 24 * 60 * 60_000,
  completedRetentionMs: 7 * 24 * 60 * 60_000,
  closedTreeRetentionMs: 24 * 60 * 60_000,
  autoRemoveClosedTrees: true,
});

/** 把任意配置对象归一化为完整卫生配置。 */
export function normalizeHygieneConfig(raw) {
  let source = raw;
  if (source !== null && typeof source === 'object' && typeof source.get === 'function') source = source.get();
  const input = source !== null && typeof source === 'object' ? source : {};
  const num = (key, fallback, min = 0) => {
    const value = input[key];
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) && n >= min ? Math.round(n) : fallback;
  };
  const bool = (key, fallback) => (typeof input[key] === 'boolean' ? input[key] : fallback);
  return {
    enabled: bool('enabled', true),
    sweepIntervalMs: num('sweepIntervalMs', DEFAULT_HYGIENE_CONFIG.sweepIntervalMs, 1000),
    ownerReclaimMs: num('ownerReclaimMs', DEFAULT_HYGIENE_CONFIG.ownerReclaimMs, 1000),
    stalePendingMs: num('stalePendingMs', DEFAULT_HYGIENE_CONFIG.stalePendingMs, 1000),
    staleActiveMs: num('staleActiveMs', DEFAULT_HYGIENE_CONFIG.staleActiveMs, 1000),
    staleBlockedMs: num('staleBlockedMs', DEFAULT_HYGIENE_CONFIG.staleBlockedMs, 1000),
    completedRetentionMs: num('completedRetentionMs', DEFAULT_HYGIENE_CONFIG.completedRetentionMs, 1000),
    closedTreeRetentionMs: num('closedTreeRetentionMs', DEFAULT_HYGIENE_CONFIG.closedTreeRetentionMs, 0),
    autoRemoveClosedTrees: bool('autoRemoveClosedTrees', true),
  };
}

/** 是否是叶子任务（没有非 retired 的子任务）。 */
export function isLeafTask(task, tasks) {
  if (task === null || typeof task !== 'object') return false;
  const hasActiveChild = tasks.some((child) => child !== task && child.parent === task.id && child.status !== 'retired');
  return !hasActiveChild;
}

/** 树的叶子任务是否全部 done / retired（空树视为已关闭）。 */
export function isTreeClosed(tree) {
  const tasks = Array.isArray(tree?.tasks) ? tree.tasks : [];
  if (tasks.length === 0) return true;
  return tasks.every((task) => !isLeafTask(task, tasks) || task.status === 'done' || task.status === 'retired');
}

/** 树最后活动时间。 */
export function treeLastActivity(tree) {
  const tasks = Array.isArray(tree?.tasks) ? tree.tasks : [];
  let last = Number.isFinite(Number(tree?.lastTaskUpdate)) ? Number(tree.lastTaskUpdate) : 0;
  last = Math.max(last, Number.isFinite(Number(tree?.createdAt)) ? Number(tree.createdAt) : 0);
  for (const task of tasks) {
    if (Number.isFinite(Number(task?.updatedAt))) last = Math.max(last, Number(task.updatedAt));
  }
  return last;
}

/**
 * 选出应自动退休的叶子任务：pending/active/blocked 且超过对应时限；
 * paused 不动（用户显式暂停），done/retired 不动。
 */
export function selectExpiredTimelineTasks(tree, { now = Date.now(), config = DEFAULT_HYGIENE_CONFIG } = {}) {
  const tasks = Array.isArray(tree?.tasks) ? tree.tasks : [];
  const expired = [];
  for (const task of tasks) {
    if (!isLeafTask(task, tasks)) continue;
    if (!['pending', 'active', 'blocked'].includes(task.status)) continue;
    const since = Number.isFinite(Number(task.updatedAt))
      ? Number(task.updatedAt)
      : Number.isFinite(Number(tree?.lastTaskUpdate))
        ? Number(tree.lastTaskUpdate)
        : Number(tree?.createdAt ?? now);
    const threshold = task.status === 'pending'
      ? config.stalePendingMs
      : task.status === 'active'
        ? config.staleActiveMs
        : config.staleBlockedMs;
    if (now - since >= threshold) expired.push(task.id);
  }
  return expired;
}

/** 返回把指定任务标为 retired 的树副本（不原地修改）。 */
export function buildTreeWithRetired(tree, expiredIds, now = Date.now()) {
  const ids = new Set(Array.isArray(expiredIds) ? expiredIds : []);
  const tasks = (Array.isArray(tree?.tasks) ? tree.tasks : []).map((task) => {
    if (!ids.has(task.id)) return { ...task };
    const oldNote = typeof task.note === 'string' && task.note.trim() !== '' ? `${task.note} ` : '';
    const note = `${oldNote}自动清理：超期无进展，已归档（${new Date(now).toISOString()}）。`.slice(0, 400);
    return { ...task, status: 'retired', note, updatedAt: now };
  });
  return { ...tree, tasks, lastTaskUpdate: now };
}

/** 选出已关闭、超过保留期的树（按传入配置）。 */
export function selectRemovableClosedTrees(state, { now = Date.now(), config = DEFAULT_HYGIENE_CONFIG } = {}) {
  const trees = Array.isArray(state?.view?.trees) ? state.view.trees : [];
  const removable = [];
  for (const tree of trees) {
    if (!isTreeClosed(tree)) continue;
    const last = treeLastActivity(tree);
    if (now - last >= config.closedTreeRetentionMs) removable.push(tree.id);
  }
  return removable;
}

/** 摘要渲染（供运行时上下文一行展示）。 */
export function renderHygieneSummary(summary) {
  if (summary === null || typeof summary !== 'object') return '';
  const parts = [];
  if (summary.releasedOwners > 0) parts.push(`回收 ${summary.releasedOwners} 个失联 owner`);
  if (summary.retiredTasks > 0) parts.push(`归档 ${summary.retiredTasks} 个超期 Timeline 任务`);
  if (summary.archivedTrees > 0) parts.push(`归档 ${summary.archivedTrees} 棵已完成树`);
  if (summary.removedTrees > 0) parts.push(`自动移除 ${summary.removedTrees} 棵已关闭树`);
  if (summary.deletedBoardTasks > 0) parts.push(`清理 ${summary.deletedBoardTasks} 个已完成/过期任务板任务`);
  if (parts.length === 0) return '';
  return `自动清理：${parts.join('；')}。`;
}

/** 归档目录安全文件路径。 */
function archiveFile(archiveDir, sessionId) {
  const safe = String(sessionId ?? 'unknown').replace(/[^A-Za-z0-9._-]+/gu, '-');
  return join(archiveDir, `${safe}.jsonl`);
}

/** 写入归档并读回校验最后一行。失败抛错（调用方据此阻止删除）。 */
async function appendArchiveVerified(archiveDir, sessionId, record) {
  await mkdir(archiveDir, { recursive: true });
  const file = archiveFile(archiveDir, sessionId);
  await appendFile(file, `${JSON.stringify(record)}\n`, 'utf8');
  const content = await readFile(file, 'utf8');
  const lines = content.trim().split(/\r?\n/).filter((line) => line.trim() !== '');
  const last = JSON.parse(lines[lines.length - 1]);
  if (last?.archiveId !== record.archiveId) throw new Error('归档校验失败：最后一条记录不匹配');
  return file;
}

/**
 * 创建运行时卫生控制器。
 * @param {object} input - 依赖。
 */
export function createHygieneController({
  ctx,
  getOptions = () => ({}),
  getService = (name) => (typeof ctx?.get === 'function' ? ctx.get(name) : undefined),
  logger = ctx?.logger,
  archiveDir,
  stateDir,
  now = () => Date.now(),
  isOwnerLive,
} = {}) {
  const lastSummaries = new Map();
  const observedBySession = new Map();
  const stateFile = stateDir === undefined ? undefined : join(stateDir, 'hygiene-state.json');
  let loaded = false;
  const ensureLoaded = () => {
    if (loaded) return;
    loaded = true;
    if (stateFile === undefined) return;
    try {
      const raw = JSON.parse(readFileSync(stateFile, 'utf8'));
      if (raw && typeof raw.observed === 'object' && raw.observed !== null) {
        for (const [sid, observed] of Object.entries(raw.observed)) {
          if (observed && typeof observed === 'object') observedBySession.set(sid, observed);
        }
      }
    } catch {
      // 首次运行或损坏：从空状态开始（清理会延后一个观察周期，不会误删）。
    }
  };
  const saveState = async () => {
    if (stateFile === undefined) return;
    try {
      await mkdir(dirname(stateFile), { recursive: true });
      await writeFile(stateFile, JSON.stringify({ version: 1, observed: Object.fromEntries(observedBySession) }, null, 2), 'utf8');
    } catch (error) {
      logger?.debug?.('commander-mode: 保存 hygiene 状态失败（忽略）：%o', error);
    }
  };
  const ownerLive = (ownerId) => {
    if (ownerId === undefined || ownerId === null || ownerId === '') return false;
    try {
      if (typeof isOwnerLive === 'function') return isOwnerLive(ownerId) !== false;
      const agents = getService('agents');
      if (agents !== undefined && typeof agents.get === 'function') return agents.get(ownerId) !== undefined;
    } catch {
      return true;
    }
    return true;
  };

  const sweep = async (agent) => {
    const options = getOptions() ?? {};
    const config = normalizeHygieneConfig(options.hygiene);
    if (!config.enabled) return { changed: false };
    const session = agent?.session;
    const sessionId = typeof session?.id === 'string' ? session.id : '';
    if (sessionId === '') return { changed: false };
    ensureLoaded();
    const summary = {
      releasedOwners: 0,
      retiredTasks: 0,
      archivedTrees: 0,
      removedTrees: 0,
      deletedBoardTasks: 0,
      changed: false,
    };
    const at = now();
    const archive = archiveDir ?? '';
    let timelineChanged = false;

    // ---- Timeline：超期退休 + 关闭树归档/自动物理删除 ----
    const timeline = getService('timeline');
    if (timeline !== undefined && typeof timeline.stateOf === 'function' && typeof timeline.append === 'function') {
      try {
        const state = timeline.stateOf(session);
        const trees = Array.isArray(state?.view?.trees) ? state.view.trees : [];
        const nextTrees = [];
        for (const tree of trees) {
          const expired = selectExpiredTimelineTasks(tree, { now: at, config });
          if (expired.length > 0) {
            const nextTree = buildTreeWithRetired(tree, expired, at);
            const record = {
              version: 1,
              sessionId,
              callId: `hygiene-retire-${randomUUID()}`,
              tree: nextTree,
            };
            await timeline.append(session, 'plugin:timeline/tree', record);
            timelineChanged = true;
            summary.retiredTasks += expired.length;
            nextTrees.push(nextTree);
          } else {
            nextTrees.push(tree);
          }
        }
        if (config.autoRemoveClosedTrees) {
          const current = timeline.stateOf(session);
          const currentTrees = Array.isArray(current?.view?.trees) ? current.view.trees : [];
          for (const tree of currentTrees) {
            const nextTree = nextTrees.find((item) => item.id === tree.id) ?? tree;
            if (!isTreeClosed(nextTree)) continue;
            const last = treeLastActivity(nextTree);
            if (at - last < config.closedTreeRetentionMs) continue;
            if (typeof timeline.available === 'function' && timeline.available(session) === false) continue;
            const annotations = (Array.isArray(current?.view?.annotations) ? current.view.annotations : [])
              .filter((note) => note?.target?.kind === 'report' || note?.target?.tree === tree.id);
            const archiveRecord = {
              archiveId: randomUUID(),
              version: 1,
              kind: 'timeline-tree',
              archivedAt: at,
              rootSessionId: sessionId,
              reason: 'closed-tree-auto-remove',
              tree: nextTree,
              annotations,
            };
            // 归档落盘并读回校验失败时不得删除（抛到下面的 catch）。
            await appendArchiveVerified(archive, sessionId, archiveRecord);
            await timeline.append(session, 'plugin:timeline/remove', {
              version: 1,
              sessionId,
              treeId: tree.id,
            });
            const after = timeline.stateOf(session);
            const still = Array.isArray(after?.view?.trees) && after.view.trees.some((item) => item.id === tree.id);
            if (still) throw new Error(`Timeline remove 未生效：${tree.id}`);
            summary.archivedTrees += 1;
            summary.removedTrees += 1;
            timelineChanged = true;
          }
        }
      } catch (error) {
        logger?.warn?.('commander-mode: 自动清理 Timeline 失败（保留原状）：%o', error);
      }
    }

    // ---- 团队任务板：僵尸 owner 回收 + 过期/已完成任务自动归档删除 ----
    const agentTeams = getService('agentTeams');
    if (agentTeams !== undefined && typeof agentTeams.listTasks === 'function' && typeof agentTeams.updateTask === 'function') {
      try {
        const tasks = await Promise.resolve(agentTeams.listTasks(agent));
        if (Array.isArray(tasks)) {
          if (!observedBySession.has(sessionId)) observedBySession.set(sessionId, {});
          const observed = observedBySession.get(sessionId);
          for (const task of tasks) {
            if (task === null || typeof task !== 'object' || typeof task.id !== 'string' || task.id === '') continue;
            const ownerId = typeof task.ownerId === 'string' ? task.ownerId : '';
            const prev = observed[task.id];
            if (prev === undefined || prev === null || prev.status !== task.status || (prev.ownerId ?? '') !== ownerId) {
              observed[task.id] = { status: task.status, ownerId, since: at };
              continue;
            }
            const age = at - Number(prev.since ?? at);
            const archiveTask = async (reason) => {
              await appendArchiveVerified(archive, sessionId, {
                archiveId: randomUUID(),
                version: 1,
                kind: 'team-task',
                archivedAt: at,
                rootSessionId: sessionId,
                reason,
                task: { ...task },
              });
            };
            const deleteTask = async (reason) => {
              await archiveTask(reason);
              await agentTeams.updateTask(agent, {
                taskId: task.id,
                expectedRevision: task.revision,
                action: 'delete',
              });
              summary.deletedBoardTasks += 1;
              summary.changed = true;
              delete observed[task.id];
            };
            if (task.status === 'completed' && age >= config.completedRetentionMs) {
              await deleteTask('completed-retention');
            } else if (task.status === 'pending' && ownerId === '' && age >= config.stalePendingMs && !(Array.isArray(task.blockedBy) && task.blockedBy.length > 0)) {
              await deleteTask('stale-pending');
            } else if (task.status !== 'completed' && ownerId !== '' && age >= config.ownerReclaimMs && !ownerLive(ownerId)) {
              await agentTeams.updateTask(agent, {
                taskId: task.id,
                expectedRevision: task.revision,
                action: 'release',
              });
              observed[task.id] = { status: 'pending', ownerId: '', since: at };
              summary.releasedOwners += 1;
              summary.changed = true;
            }
          }
          await saveState();
        }
      } catch (error) {
        logger?.warn?.('commander-mode: 自动清理团队任务板失败（忽略）：%o', error);
      }
    }

    if (timelineChanged) summary.changed = true;
    if (summary.changed) {
      lastSummaries.set(sessionId, summary);
      logger?.info?.(
        'commander-mode: 自动清理完成（%s）：回收 owner %d，Timeline 归档任务 %d，归档树 %d，移除树 %d，清理任务板 %d',
        sessionId, summary.releasedOwners, summary.retiredTasks, summary.archivedTrees, summary.removedTrees, summary.deletedBoardTasks,
      );
    }
    return summary;
  };

  return {
    sweep,
    lastSummary: (sessionId) => lastSummaries.get(sessionId),
  };
}
