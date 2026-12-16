/**
 * 4.0.1：指挥官生命周期门禁的持久化状态。
 *
 * 计划确认签名与独立验收报告此前只存在进程内 Map 里：Host 重启后签名和报告消失，
 * 已确认的计划被重新拦下、已完成的独立验收需要重新提交。这里把两者按**根会话**
 * 持久化到 `<stateDir>/gate-state/<rootSessionId>.json`（stateDir 默认来自
 * DSH_HOME/commander），同时保留同形状的进程内缓存，兼顾单测与运行期读取。
 *
 * 职责边界：只保存门禁状态，不保存任务/时间线本体（它们在官方会话日志里）。
 * 写盘失败时记录 warn 并保留内存副本（当前进程门禁仍可用），不静默清空状态。
 */

import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { buildReport, evaluateCompletionFromEntry } from './task-report.js';

function safeRootSegment(rootId) {
  const raw = String(rootId ?? 'unknown').replace(/[^A-Za-z0-9._-]/gu, '-').slice(0, 160);
  return raw === '' ? 'unknown' : raw;
}

function normalizeEntry(entry) {
  if (entry === null || typeof entry !== 'object') return { ready: [], verdicts: [] };
  return {
    ready: Array.isArray(entry.ready) ? entry.ready.filter((item) => item !== null && typeof item === 'object') : [],
    verdicts: Array.isArray(entry.verdicts) ? entry.verdicts.filter((item) => item !== null && typeof item === 'object') : [],
  };
}

function normalizeLoadedState(rootId, value) {
  const state = {
    version: 1,
    rootSessionId: rootId,
    planApproval: null,
    taskReports: {},
  };
  if (value === null || typeof value !== 'object') return state;
  if (typeof value.planApproval?.signature === 'string' && value.planApproval.signature !== '') {
    state.planApproval = {
      signature: value.planApproval.signature,
      at: Number.isFinite(value.planApproval.at) ? value.planApproval.at : 0,
    };
  }
  if (value.taskReports !== null && typeof value.taskReports === 'object') {
    for (const [taskId, entry] of Object.entries(value.taskReports)) {
      state.taskReports[String(taskId)] = normalizeEntry(entry);
    }
  }
  return state;
}

/**
 * 创建持久化门禁状态（对 task-report registry 接口的兼容扩展 + 计划确认方法）。
 * @param {{ stateDir?: string, now?: () => number, logger?: object }} [options] - 依赖。
 * @returns {object} 状态访问器。
 */
export function createGateState({ stateDir, now = () => Date.now(), logger } = {}) {
  const cache = new Map();
  const fileFor = (rootId) => (typeof stateDir === 'string' && stateDir !== ''
    ? join(stateDir, 'gate-state', `${safeRootSegment(rootId)}.json`)
    : undefined);

  const load = (rootId) => {
    const key = String(rootId);
    if (cache.has(key)) return cache.get(key);
    let state = normalizeLoadedState(key, null);
    const file = fileFor(key);
    if (file !== undefined) {
      try {
        state = normalizeLoadedState(key, JSON.parse(readFileSync(file, 'utf8')));
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          logger?.warn?.('commander-mode: 读取 gate 状态失败（%s），使用空状态：%o', file, error);
        }
      }
    }
    cache.set(key, state);
    return state;
  };

  const persist = (rootId, state) => {
    const file = fileFor(rootId);
    if (file === undefined) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify(state, null, 2), 'utf8');
      renameSync(temporary, file);
    } catch (error) {
      logger?.warn?.('commander-mode: 保存 gate 状态失败（本进程仍生效）：%o', error);
    }
  };

  return {
    getPlanApproval(rootId) {
      const state = load(rootId);
      return typeof state.planApproval?.signature === 'string' ? state.planApproval.signature : undefined;
    },
    setPlanApproval(rootId, signature) {
      if (typeof rootId !== 'string' || rootId === '' || typeof signature !== 'string' || signature === '') return;
      const state = load(rootId);
      state.planApproval = { signature, at: now() };
      persist(rootId, state);
    },
    record(input) {
      const { rootId, taskId, kind } = input ?? {};
      if (typeof rootId !== 'string' || rootId === '' || typeof taskId !== 'string' || taskId === '') {
        throw new Error('gate-state.record 需要 rootId 与 taskId');
      }
      const state = load(rootId);
      const entry = normalizeEntry(state.taskReports[taskId]);
      const report = buildReport({ ...input, now: input.now ?? now() });
      if (kind === 'ready') entry.ready.push(report);
      else if (kind === 'verdict') entry.verdicts.push(report);
      state.taskReports[taskId] = entry;
      persist(rootId, state);
      return report;
    },
    get(rootId, taskId) {
      return load(rootId).taskReports[taskId];
    },
    evaluateCompletion({ rootId, taskId, taskIds = [], actorSessionId }) {
      // 4.0.2：团队任务 id（task-N）与时间线任务 id（recon / doc-audit…）是两套 id；
      // 任务报告可能按任一 id 记录，完成门禁按别名合并请求后统一判定。
      const state = load(rootId);
      const allIds = [...new Set([taskId, ...taskIds].filter((id) => typeof id === 'string' && id !== ''))];
      const merged = { ready: [], verdicts: [] };
      for (const id of allIds) {
        const entry = normalizeEntry(state.taskReports[id]);
        merged.ready.push(...entry.ready);
        merged.verdicts.push(...entry.verdicts);
      }
      return evaluateCompletionFromEntry(taskId, merged, actorSessionId);
    },
    clear(rootId) {
      const state = load(rootId);
      state.planApproval = null;
      state.taskReports = {};
      persist(rootId, state);
    },
  };
}
