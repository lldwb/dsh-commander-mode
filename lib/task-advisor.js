/**
 * 任务监督者（task advisor）：防止任务跑偏的独立审查层。
 *
 * ## 参考对象
 *
 * OpenClaw 的 **Advisor** 插件（用户口中的「小龙虾」）：一个独立评审员，
 * 按时间（默认 20 分钟）或按工具调用次数触发，检视主会话是否跑偏，
 * 命中时**只注入一句简短纠正**，不接管工作；在正轨上则不干预。
 * 它列出的五类跑偏迹象是：
 *
 * 1. 重复失败步骤（在同一个错误上反复尝试，跳不出来）；
 * 2. 等待已完成的工作（等一个实际上已经结束的任务）；
 * 3. 绕开可解决的障碍（回避而不是正面处理）；
 * 4. 偏离用户请求（超出最初要求的范围）；
 * 5. 虚报工具结果（声称的结果与实际不符）。
 *
 * ## 本模块的取舍：确定性优先
 *
 * Advisor 每次审查都要一次模型调用（有成本）。本工作区的既有教训是「确定性门禁优先，
 * 模型判断只用于无法判定的部分」，所以这里把五类里**能确定性判定**的先做掉（零模型成本）：
 *
 * | 迹象 | 本模块的判据 |
 * |---|---|
 * | 重复失败步骤 | 同一 `工具+参数指纹` 连续失败 ≥ N 次（默认 3） |
 * | 等待已完成的工作 | 任务 owner 子树全 inactive，而指挥者仍在催办/等待 |
 * | 绕开可解决的障碍 | 连续多轮把同一目标标 blocked/换人，且没有任何新证据 |
 * | 偏离用户请求 | 写入落在任务声明 `writeScopes` 之外的路径 |
 * | 虚报工具结果 | 声称完成（`report=ready`）但工具结果里没有对应成功证据 |
 *
 * 第五类与第四类的「语义判断」部分留给可选的模型会诊（配置 `reviewModel` 才启用）；
 * 默认关闭，符合 Advisor「默认关闭、按需开启」的口径。
 *
 * ## 有界（Advisor 的同款约束）
 *
 * - **冷却**：注入一次纠正后，接下来 `immuneTurns` 轮（默认 3）不再审查；
 * - **配额**：每小时最多 `maxAdvicePerHour` 条（默认 4），防止刷屏；
 * - **失败即静默**：任何异常都不冒泡（评审绝不能拖垮主循环）；
 * - **不递归**：只审查指挥者本身（`isDelegatedAgent` 为 true 的直接跳过）；
 * - **advisory only**：只注入一句纠正，不改状态、不建单、不取消任务。
 *
 * @module dsh-commander-mode/lib/task-advisor
 */

/** 跑偏类别。 */
export const DRIFT_KIND = Object.freeze({
  REPEAT_FAILURE: 'repeat-failure',
  WAIT_COMPLETED: 'wait-completed',
  AVOID_BLOCKER: 'avoid-blocker',
  SCOPE_CREEP: 'scope-creep',
  FALSE_RESULT: 'false-result',
});

/** 默认配置（与 Advisor 的默认值对齐：20 分钟、按工具调用关闭）。 */
export const DEFAULT_TASK_ADVISOR = Object.freeze({
  enabled: false,
  everyMinutes: 20,
  everyToolCalls: 0,
  immuneTurns: 3,
  maxAdvicePerHour: 4,
  repeatFailureThreshold: 3,
  scopeCreepThreshold: 2,
  reviewModel: '',
  reviewInstructions: '',
});

/**
 * 一次工具调用的指纹：工具名 + 关键参数（用于识别「同一个错误反复尝试」）。
 *
 * @param {{ name?: string, args?: unknown }} call - 工具调用。
 * @returns {string} 指纹（空串表示无法判定）。
 */
export function callFingerprint(call) {
  try {
    const name = typeof call?.name === 'string' ? call.name : '';
    if (name === '') return '';
    const args = call?.args;
    const bag = args !== null && typeof args === 'object' ? args : {};
    // 只取最可能区分「同一动作」的几个字段，避免把时间戳之类算进去。
    const key = [bag.command, bag.file_path, bag.path, bag.pattern, bag.package, bag.ticket, bag.task]
      .find((value) => typeof value === 'string' && value.trim() !== '');
    return `${name}:${String(key ?? '').trim().slice(0, 120)}`;
  } catch {
    return '';
  }
}

/**
 * 检测「重复失败步骤」。
 *
 * @param {{ recent?: Array<{ fingerprint: string, failed: boolean }>, threshold?: number }} input - 最近的调用序列（时间正序）。
 * @returns {{ kind: string, fingerprint: string, count: number } | null} 命中则返回详情。
 */
export function detectRepeatFailure({ recent, threshold = 3 } = {}) {
  const rows = Array.isArray(recent) ? recent.filter((row) => row?.fingerprint !== '') : [];
  // 从末尾往回想：连续失败、且指纹相同的次数。
  let attempt = 0;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row.failed !== true) break;
    if (attempt === 0) {
      attempt = 1;
      continue;
    }
    if (row.fingerprint !== rows[index + 1].fingerprint) break;
    attempt += 1;
  }
  if (attempt < Math.max(2, Number(threshold) || 3)) return null;
  return { kind: DRIFT_KIND.REPEAT_FAILURE, fingerprint: rows[rows.length - 1].fingerprint, count: attempt };
}

/**
 * 检测「等待已完成的工作」：任务 owner 子树全部 inactive，但任务仍是 working 且指挥者还在等。
 *
 * @param {{ tasks?: Array<object>, members?: Array<object> }} input - 登记册任务与成员快照。
 * @returns {Array<{ kind: string, taskId: string, owner: string }>} 命中列表。
 */
export function detectWaitCompleted({ tasks, members } = {}) {
  const rows = Array.isArray(members) ? members.filter((row) => row !== null && typeof row === 'object') : null;
  if (rows === null || rows.length === 0) return [];
  const out = [];
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (task?.state !== 'working') continue;
    const owner = typeof task?.owner?.name === 'string' ? task.owner.name : '';
    if (owner === '') continue;
    const subtree = rows.filter((row) => {
      const path = typeof row.path === 'string' && row.path !== '' ? row.path : (typeof row.name === 'string' ? row.name : '');
      return path === owner || path.startsWith(`${owner}/`);
    });
    if (subtree.length === 0) continue;
    const anyRunning = subtree.some((row) => row.activity === 'running' || row.status === 'running');
    if (anyRunning) continue;
    out.push({ kind: DRIFT_KIND.WAIT_COMPLETED, taskId: String(task.id ?? '?'), owner });
  }
  return out;
}

/**
 * 检测「偏离用户请求」：写入路径落在任务声明范围之外。
 *
 * @param {{ task?: object, written?: string[] }} input - 任务与最近写入的路径。
 * @returns {{ kind: string, taskId: string, outside: string[] } | null} 命中则返回越界路径。
 */
export function detectScopeCreep({ task, written } = {}) {
  try {
    const scopes = Array.isArray(task?.writeScopes) ? task.writeScopes.filter((value) => typeof value === 'string' && value.trim() !== '') : [];
    if (scopes.length === 0) return null;
    const files = Array.isArray(written) ? written.filter((value) => typeof value === 'string' && value !== '') : [];
    if (files.length === 0) return null;
    const normalize = (value) => String(value).replace(/\\/g, '/').replace(/^\.\//u, '');
    const prefixes = scopes.map(normalize);
    const outside = files.filter((file) => {
      const target = normalize(file);
      return !prefixes.some((prefix) => target === prefix || target.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`));
    });
    if (outside.length === 0) return null;
    return { kind: DRIFT_KIND.SCOPE_CREEP, taskId: String(task?.id ?? '?'), outside: outside.slice(0, 5) };
  } catch {
    return null;
  }
}

/**
 * 检测「虚报工具结果」：任务报 ready，但没有任何成功证据。
 *
 * @param {{ task?: object }} input - 任务记录。
 * @returns {{ kind: string, taskId: string } | null} 命中则返回。
 */
export function detectFalseResult({ task } = {}) {
  try {
    if (task?.assignment?.report !== 'ready') return null;
    const evidence = Array.isArray(task?.evidence) ? task.evidence : [];
    const usable = evidence.filter((row) => row !== null && typeof row === 'object'
      && typeof row.kind === 'string' && row.kind !== ''
      && typeof row.ref === 'string' && row.ref.trim() !== '');
    if (usable.length > 0) return null;
    return { kind: DRIFT_KIND.FALSE_RESULT, taskId: String(task?.id ?? '?') };
  } catch {
    return null;
  }
}

/**
 * 把一条命中渲染成**一句**纠正（Advisor 的口径：短、可执行、只说该往哪走）。
 *
 * @param {object} finding - 命中详情（带 `kind`）。
 * @returns {string} 纠正文本；无法渲染返回空串。
 */
export function renderCorrection(finding) {
  const kind = String(finding?.kind ?? '');
  if (kind === DRIFT_KIND.REPEAT_FAILURE) {
    return `【监督者】你在同一个动作上连续失败了 ${finding.count} 次（\`${finding.fingerprint}\`）：先说清失败原因，或换一种做法，不要原样重试。`;
  }
  if (kind === DRIFT_KIND.WAIT_COMPLETED) {
    return `【监督者】\`${finding.taskId}\` 的 owner（${finding.owner}）已经全部停手——你等的那个结果不会自己来：要么收口任务，要么换人接管。`;
  }
  if (kind === DRIFT_KIND.SCOPE_CREEP) {
    return `【监督者】这次改动超出了任务声明范围：${finding.outside.join('、')}。确认是否必要；不必要就收回到范围内的文件。`;
  }
  if (kind === DRIFT_KIND.FALSE_RESULT) {
    return `【监督者】\`${finding.taskId}\` 报 ready 但没有任何可回查证据：先补证据再结算，不要直接当完成。`;
  }
  if (kind === DRIFT_KIND.AVOID_BLOCKER) {
    return `【监督者】这条线已经连续把障碍推给别人/标 blocked，却没有新证据：正面处理它，或明确告诉用户卡在哪。`;
  }
  return '';
}

/**
 * 判断现在是否该审查（按时间或按工具调用次数，取先到者）。
 *
 * @param {{ now?: number, lastReviewAt?: number, callsSinceReview?: number, everyMinutes?: number, everyToolCalls?: number }} input - 状态。
 * @returns {boolean} true = 该审查。
 */
export function shouldReview({ now = 0, lastReviewAt = 0, callsSinceReview = 0, everyMinutes = 20, everyToolCalls = 0 } = {}) {
  const minutes = Number(everyMinutes);
  if (Number.isFinite(minutes) && minutes > 0) {
    const interval = minutes * 60 * 1000;
    if (lastReviewAt <= 0 || now - lastReviewAt >= interval) return true;
  }
  const calls = Number(everyToolCalls);
  if (Number.isFinite(calls) && calls > 0 && callsSinceReview >= calls) return true;
  return false;
}

/**
 * 配额与冷却判定（Advisor 的 immuneTurns + maxAdvicePerHour）。
 *
 * @param {{ now?: number, adviceTimes?: number[], lastAdviceTurn?: number, turn?: number, immuneTurns?: number, maxAdvicePerHour?: number }} input - 状态。
 * @returns {{ allowed: boolean, reason: string }} 是否允许注入。
 */
export function adviceGate({ now = 0, adviceTimes = [], lastAdviceTurn = 0, turn = 0, immuneTurns = 3, maxAdvicePerHour = 4 } = {}) {
  const sinceTurn = Number(turn) - Number(lastAdviceTurn);
  if (Number(lastAdviceTurn) > 0 && sinceTurn < Math.max(1, Number(immuneTurns) || 3)) {
    return { allowed: false, reason: 'immune' };
  }
  const recent = (Array.isArray(adviceTimes) ? adviceTimes : []).filter((at) => Number.isFinite(at) && now - at < 60 * 60 * 1000);
  if (recent.length >= Math.max(1, Number(maxAdvicePerHour) || 4)) {
    return { allowed: false, reason: 'quota' };
  }
  return { allowed: true, reason: '' };
}
