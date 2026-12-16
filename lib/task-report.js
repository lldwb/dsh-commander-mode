/**
 * 4.0.0：结构化任务报告与独立 verifier 完成门禁。
 *
 * 模型侧不再手写团队任务板作为第二账本：L1/verifier 用 `commander_task_report`
 * 回传摘要、证据与 VERDICT；插件在会话内按根会话 + task_id 记录。
 * 完成门禁要求：
 *  1. 至少一条带非空 evidence 且带非空 reporterSessionId 的 `ready` 报告；
 *  2. 一条 `verdict` = pass 且带非空 evidence；
 *  3. verifier 的报告者 sessionId 必须不同于执行 `complete` 的调用者；
 *  4. verdict 必须由与至少一条有效 ready 报告者不同的会话提交——同一会话连交
 *     ready+verdict 只能算自查，不能算「执行者 + 另一位 verifier」的独立验收（5.0.2）。
 */

export const TASK_REPORT_TOOL_NAME = 'commander_task_report';

/**
 * 从团队任务 description 里解析任务书携带的时间线任务 id 列表。
 * 任务书由指挥官按协议写成 `Timeline: tree=<id>; tasks=<id>,<id>`，是
 * 团队任务 id（task-N）与时间线叶子 id（recon / doc-audit 等）之间的唯一映射来源。
 * @param {string} description - 团队任务描述。
 * @returns {string[]} 时间线任务 id；解析不到返回空数组。
 */
export function timelineTaskIdsFromDescription(description) {
  const text = String(description ?? '');
  // 任务书有两种实际写法：`Timeline: tree=<id>; tasks=…` 与 `Timeline: tree-<id>; tasks=…`
  //（tree id 本身以 tree- 开头，模型常直接写 `tree-49aa…`）。两种都接受。
  const match = /Timeline:\s*tree\s*[=:-]?\s*[A-Za-z0-9_.-]+;\s*tasks=([A-Za-z0-9_.-]+(?:,[A-Za-z0-9_.-]+)*)/u.exec(text);
  return match === null ? [] : match[1].split(',').map((id) => id.trim()).filter((id) => id !== '');
}

/**
 * 把一次报告输入规范化为持久化记录（registry 与 gate-state 共用的唯一形状）。
 * @param {object} input - 报告输入。
 * @returns {object} 规范化报告。
 */
export function buildReport({ kind, summary, evidence = [], verdict, reporterSessionId, now = Date.now() }) {
  return {
    kind,
    summary: String(summary ?? '').slice(0, 4000),
    evidence: Array.isArray(evidence) ? evidence.map(String).filter((x) => x.trim() !== '') : [],
    verdict: verdict ?? null,
    reporterSessionId: typeof reporterSessionId === 'string' ? reporterSessionId : '',
    at: now,
  };
}

/**
 * 根据一个任务的报告记录判断完成门禁是否满足（纯函数，registry 与持久化存储共用）。
 * @param {string} taskId - 任务 id。
 * @param {{ready?: object[], verdicts?: object[]}} entry - 任务报告条目。
 * @param {string} actorSessionId - 调用 complete/done 的会话 id。
 * @returns {{ ok: boolean, reason?: string }} 判定结果。
 */
export function evaluateCompletionFromEntry(taskId, entry, actorSessionId) {
  const readyReports = (entry?.ready ?? []).filter((item) => Array.isArray(item.evidence)
    && item.evidence.length > 0
    && typeof item.reporterSessionId === 'string' && item.reporterSessionId !== '');
  const ready = readyReports.length > 0;
  const pass = entry?.verdicts?.find((item) => item.verdict === 'pass'
    && Array.isArray(item.evidence) && item.evidence.length > 0
    && typeof item.reporterSessionId === 'string' && item.reporterSessionId !== ''
    && item.reporterSessionId !== actorSessionId
    && readyReports.some((report) => report.reporterSessionId !== item.reporterSessionId));
  if (ready && pass !== undefined) return { ok: true };
  return {
    ok: false,
    reason: [
      `**任务 ${taskId} 还不能标为完成**：缺少独立验收记录。`,
      '需要先：① 执行者为该 task 调用 `commander_task_report`（kind=`ready`，附 `evidence` 数组，至少一条命令输出/测试结果/产物路径；须带非空报告者会话 id）；',
      '② 由**另一位** verifier 小组长调用 `commander_task_report`（kind=`verdict`，`verdict=pass`，附独立核对证据）；',
      '完成门禁会核对：ready 与 verdict 必须来自**不同会话**，且 verifier 的 sessionId 也不能等于执行 complete 的调用者；同一报告者连交 ready+verdict 或白盒自查都不能当独立验收。',
    ].join('\n'),
  };
}

export function createTaskReportRegistry() {
  /** @type {Map<string, {ready: object[], verdicts: object[]}>} */
  const records = new Map();
  const keyOf = (rootId, taskId) => `${String(rootId)}\u0000${String(taskId)}`;
  const ensure = (rootId, taskId) => {
    const key = keyOf(rootId, taskId);
    let entry = records.get(key);
    if (entry === undefined) {
      entry = { ready: [], verdicts: [] };
      records.set(key, entry);
    }
    return entry;
  };
  return {
    record({ rootId, taskId, kind, ...rest }) {
      const entry = ensure(rootId, taskId);
      const report = buildReport({ kind, ...rest });
      if (kind === 'ready') entry.ready.push(report);
      else if (kind === 'verdict') entry.verdicts.push(report);
      return report;
    },
    get(rootId, taskId) {
      return records.get(keyOf(rootId, taskId));
    },
    /**
     * 判断某次完成调用是否满足独立验收门禁。
     * @returns {{ ok: boolean, reason?: string }}
     */
    evaluateCompletion({ rootId, taskId, actorSessionId }) {
      return evaluateCompletionFromEntry(taskId, records.get(keyOf(rootId, taskId)), actorSessionId);
    },
    clear() {
      records.clear();
    },
  };
}

/**
 * 构造模型可见的 `commander_task_report` 工具定义。
 * @param {{ registry: object, getRootId: (agent: object) => string | undefined, getSessionId?: (agent: object) => string | undefined }} input - 依赖。
 * @returns {object} 可交给 `ctx.tools.register()` 的工具定义。
 */
export function createTaskReportTool({ registry, getRootId, getSessionId = (agent) => agent?.session?.id ?? agent?.id }) {
  return {
    name: TASK_REPORT_TOOL_NAME,
    description: [
      '记录任务结构化报告（L1 执行者 / 独立 verifier 用）。',
      'kind=progress 汇报进展；kind=ready 提交完成证据（必须带 evidence 数组）；',
      'kind=blocked/failed 说明阻塞/失败；kind=verdict 由独立 verifier 给出 pass/fail（必须带 evidence）。',
      '`team_task_update complete` / `timeline_tasks done` 需要先有带证据的 ready 和另一位 agent 的 verdict=pass；ready 与 verdict 必须来自不同会话（同一 verifier 连交两条不算独立验收）。',
      'task_id 可填任务书里的团队任务 id（task-N）或时间线任务 id；插件会按任务书中的 Timeline 映射互认两种 id。',
    ].join(''),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        task_id: { type: 'string', description: '团队任务 id（如 task-7）或时间线任务 id（如 doc-audit）；完成门禁按任务书 Timeline 映射互认。' },
        kind: { type: 'string', enum: ['progress', 'ready', 'blocked', 'failed', 'verdict'], description: '报告类型。' },
        summary: { type: 'string', description: '结论摘要（≤4000 字符）。' },
        evidence: { type: 'array', items: { type: 'string' }, description: '可回查证据：测试原始输出/命令结果/产物路径等。' },
        verdict: { type: 'string', enum: ['pass', 'fail'], description: '仅在 kind=verdict 时必填。' },
      },
      required: ['task_id', 'kind', 'summary'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          task_id: { type: 'string' },
          recorded: { type: 'string' },
        },
        required: ['ok', 'task_id', 'recorded'],
      },
      render: (_args, value) => [{ type: 'text', text: `已记录任务 ${value.task_id}：${value.recorded}` }],
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const agent = exec?.agent;
      const taskId = typeof args?.task_id === 'string' ? args.task_id.trim() : '';
      const kind = typeof args?.kind === 'string' ? args.kind : '';
      const summary = typeof args?.summary === 'string' ? args.summary.trim() : '';
      if (taskId === '') throw new Error('task_id 不能为空');
      if (!['progress', 'ready', 'blocked', 'failed', 'verdict'].includes(kind)) throw new Error('kind 非法');
      if (summary === '') throw new Error('summary 不能为空');
      const evidence = Array.isArray(args?.evidence) ? args.evidence.map(String).filter((x) => x.trim() !== '') : [];
      const verdict = kind === 'verdict' ? String(args?.verdict ?? '') : undefined;
      if (kind === 'ready' && evidence.length === 0) throw new Error('kind=ready 必须提供至少一条 evidence');
      if (kind === 'verdict') {
        if (!['pass', 'fail'].includes(verdict ?? '')) throw new Error('kind=verdict 必须提供 verdict=pass|fail');
        if (evidence.length === 0) throw new Error('kind=verdict 必须提供至少一条独立核对 evidence');
      }
      const rootId = getRootId(agent);
      if (typeof rootId !== 'string' || rootId === '') throw new Error('无法确定根会话 id，报告未记录');
      const reporterSessionId = getSessionId(agent) ?? '';
      registry.record({ rootId, taskId, kind, summary, evidence, verdict, reporterSessionId, now: Date.now() });
      return { ok: true, task_id: taskId, recorded: `${kind}${verdict ? `:${verdict}` : ''}` };
    },
  };
}
