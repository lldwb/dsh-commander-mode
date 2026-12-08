/**
 * 小组长 / 子智能体「完成时」收尾：改可读会话名 + 按需压缩（1.95.0）。
 *
 * ## 为什么
 *
 * 小组长 / 子智能体会被**复用**（`send_message` 冷恢复、`session_resume_subagents`），
 * 但它们的会话名往往是 DSH 的 fallback（首条消息截断），复用后在会话列表里认不出来；
 * 同时一个长任务跑完，上下文已经很大，下次复用前先压一次能省窗口。
 *
 * ## 时机与安全
 *
 * - 触发点：该会话的 `turn/end`（一个回合完成）。**延迟到宏任务**再写：`session/event`
 *   发布窗口内直接 `session.append` 会触发运行时重入保护（1.41.x 的压缩事故）；
 * - 只处理 delegated（小组长 / 子智能体），根会话不动；
 * - 改名只覆盖「空标题 / fallback 标题」；用户或模型 provider 已给标题时保留；
 * - 压缩只在 agent 仍空闲、且自上次压缩后新增事件 ≥ {@link HOUSEKEEPING_COMPACT_MIN_EVENTS}
 *   时调用一次；失败只告警，绝不影响回合收尾。
 *
 * @module dsh-commander-mode/lib/housekeeping
 */

import { isDelegatedAgent } from './guard.js';

/** 自上次压缩后新增这么多事件才考虑再压（避免每个回合都压）。 */
export const HOUSEKEEPING_COMPACT_MIN_EVENTS = 120;

/** 标题最长字符数。 */
const MAX_TITLE_CHARS = 60;

/**
 * 把一段文本压成单行（去代码块 / Markdown 标记 / 多余空白）。
 *
 * @param {unknown} text - 原始文本。
 * @returns {string} 单行文本。
 */
export function cleanTitleText(text) {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/gu, ' ')
    .replace(/[#>*`_\[\]()]/gu, ' ')
    .replace(/(^|\s)[-+]\s+/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * 取一个会话首条用户消息的文本。
 *
 * @param {any} session - 会话。
 * @returns {string} 单行文本（取不到为空串）。
 */
export function firstTaskText(session) {
  let events;
  try {
    events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : [];
  } catch {
    return '';
  }
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.type !== 'user/message') continue;
    // 实测（DSH 0.2.2 运行时，2026-12-08）：live 会话事件是 `data.content` 块数组；
    // 持久化/测试夹具里也可能是 `data.message.content`，两种都认。
    const content = event?.data?.content ?? event?.data?.message?.content;
    const text = Array.isArray(content)
      ? content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join(' ')
      : typeof event?.data?.text === 'string'
        ? event.data.text
        : '';
    const cleaned = cleanTitleText(text);
    // 跳过运行时注入的 system-reminder（不是任务文本）。
    if (cleaned !== '' && !cleaned.startsWith('<system-reminder>')) return cleaned;
  }
  return '';
}

/**
 * 给一个执行者会话生成可读标题。
 *
 * @param {any} session - 会话。
 * @returns {string} 标题（`小组长：…` / `子智能体：…`）；取不到文本时为空串。
 */
export function housekeepingTitle(session) {
  const text = firstTaskText(session);
  if (text === '') return '';
  const depth = Number(session?.header?.delegationDepth ?? 0);
  const role = Number.isFinite(depth) && depth >= 2 ? '子智能体' : '小组长';
  return `${role}：${text.slice(0, MAX_TITLE_CHARS)}`;
}

/**
 * 判断当前标题是否值得覆盖（空 / fallback）。用户或 provider 标题保留。
 *
 * @param {any} current - `sessionTitle.get(session)` 的返回值。
 * @returns {boolean} 是否应改名。
 */
export function shouldRenameTitle(current) {
  if (current === undefined || current === null) return true;
  return current.source?.kind === 'fallback';
}

/**
 * 安装完成时收尾（改名 + 按需压缩）。
 *
 * @param {{ ctx: any, logger?: any }} deps - 上下文与日志。
 * @returns {() => void} 退订函数。
 */
export function installHousekeeping({ ctx, logger } = {}) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.on !== 'function') return () => {};

  /** 已改过名的会话（WeakSet：会话释放即回收）。 */
  const renamed = new WeakSet();
  /** 上次压缩时的会话 seq。 */
  const compactedAt = new WeakMap();
  /** 已排队但未执行的会话（合并同一回合的多次 turn/end）。 */
  const pending = new WeakSet();

  /**
   * 从服务注册表取一个服务（兼容没有 `get` 的裸 ctx）。
   *
   * @param {string} name - 服务名。
   * @returns {any} 服务或 undefined。
   */
  const service = (name) => {
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : undefined;
    } catch {
      return undefined;
    }
  };

  /**
   * 一个回合结束后执行收尾。
   *
   * @param {any} session - 会话。
   * @param {number} eventSeq - `turn/end` 的 seq。
   * @returns {Promise<void>} 完成。
   */
  const run = async (session, eventSeq) => {
    const agents = service('agents');
    const agent = typeof agents?.get === 'function' && session?.id !== undefined ? agents.get(session.id) : undefined;
    if (agent === undefined || agent === null || !isDelegatedAgent(agent)) return;
    // 下一回合已经开始：改名/压缩都等下一次完成。
    if (agent.status !== 'idle') return;

    if (!renamed.has(session)) {
      const titleService = service('sessionTitle');
      if (typeof titleService?.rename === 'function' && typeof titleService?.get === 'function') {
        try {
          if (shouldRenameTitle(titleService.get(session))) {
            const title = housekeepingTitle(session);
            if (title !== '') {
              titleService.rename(session, title);
              renamed.add(session);
              logger?.info?.('commander-mode: 已为执行者会话改名：%s', title);
            }
          } else {
            renamed.add(session);
          }
        } catch (error) {
          logger?.debug?.('commander-mode: 执行者会话改名失败（忽略）：%o', error);
        }
      }
    }

    const seq = Number(eventSeq);
    const last = compactedAt.get(session) ?? 0;
    if (!Number.isFinite(seq) || seq - last < HOUSEKEEPING_COMPACT_MIN_EVENTS) return;
    if (agent.status !== 'idle') return;
    const compaction = service('compaction');
    if (typeof compaction?.compactNow !== 'function') return;
    try {
      await compaction.compactNow(agent, undefined, 'dsh-commander-mode-housekeeping');
      compactedAt.set(session, seq);
      logger?.info?.('commander-mode: 执行者会话已在完成时压缩（seq %d）', seq);
    } catch (error) {
      logger?.warn?.('commander-mode: 执行者会话完成时压缩失败（忽略）：%o', error);
    }
  };

  const listener = (session, event) => {
    try {
      if (event?.type !== 'turn/end' || session === undefined || session === null) return;
      if (pending.has(session)) return;
      pending.add(session);
      // 必须离开 session/event 的同步发布栈再写会话（append 重入保护）。
      setTimeout(() => {
        pending.delete(session);
        void run(session, event.seq);
      }, 0);
    } catch {
      // 观察者失败不影响回合。
    }
  };

  const off = ctx.on('session/event', listener);
  return typeof off === 'function' ? off : () => {};
}
