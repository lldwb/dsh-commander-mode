/**
 * 工作区记录存储层 —— `.commander/` 的读写、清洗、原子写、跨进程锁与损坏备份（阶段 1）。
 *
 * ## 为什么需要这一层
 *
 * 编排器要把「计划、节点状态、交票、任务书」落到**工作区**里，而不是留在会话里：会话会被
 * 压缩、重启、换窗口，只有磁盘上的记录才是跨回合的事实源。这一层把这些事实的**唯一写入口**
 * 收在一处 —— 引擎与工具都不自己拼路径、不自己写 JSON，少一处手写就少一处「两个进程同时写坏
 * 同一个文件」的可能。
 *
 * ## 磁盘布局（全部由 `workflowPaths()` 给出）
 *
 * ```
 * <workspace>/.commander/
 *   run.json                     ← 当前运行（唯一真源；节点状态都在这份记录里）
 *   run.lock                     ← 跨进程写锁（持锁者信息 + 心跳）
 *   nodes/<node-id>/brief.md     ← 派发时冻结的任务书
 *   nodes/<node-id>/report.json  ← 执行会话交回的凭据（**完成判据**）
 *   runs/<runId>.json            ← 历史运行归档（只读；最多 LIMITS.MAX_ARCHIVED_RUNS 份）
 * ```
 *
 * ## 四条硬口径（与 `lib/ledger.js` 同源）
 *
 * 1. **原子写**：同目录临时文件 → `fsync` → `rename` 覆盖。进程在写一半时被杀不会留下截断的
 *    JSON；Windows 上 `rename` 覆盖已存在文件是允许的。
 * 2. **损坏可恢复**：`run.json` 解析失败（或解析出来根本组不成一份运行记录）时，把原文件改名成
 *    `run.json.corrupt-<时间戳>` 备份，再从空运行启动，并回报 `corrupt: true`。**绝不**因为记录
 *    坏了让编排器起不来，也绝不静默覆盖掉唯一的证据。
 * 3. **读时清洗**：磁盘上的记录可能被手改过、可能来自旧版本。`loadRun` 用 contract 的
 *    `sanitizeRun` 逐节点清洗：坏的丢掉并给 warning，好的保留 —— 不让一个坏节点毁掉整份运行。
 *    写路径**不**清洗（引擎手里的记录已经是 contract 形状），避免把调用方的 bug 悄悄吞掉。
 * 4. **跨进程锁**：两个指挥者会话 / 两个窗口同时改同一个工作区时，`withLock` 用 `run.lock`
 *    串行化；拿不到锁在 `timeoutMs` 后抛**可执行**错误，而不是静默丢写。持锁进程崩溃留下的
 *    锁文件在 `LIMITS.LOCK_STALE_MS` 无活动后视为陈旧、可被抢占并 warning；持锁期间有**心跳**
 *    （touch mtime），所以「慢但活着」的写者不会被误判成陈旧。
 *
 * ## 两个容易漏掉的语义
 *
 * - **`report.json` 是完成判据**：`writeReport` 拒绝写非法票（`status` 不在 `REPORT_STATUS` 里 /
 *   摘要为空），读不到或读出来不合法都返回 `null` —— 引擎据此判「没有交票」，而不是把一张空票
 *   当成完成。
 * - **重试必须清票**：节点从 `failed` / `needs_attention` / `interrupted` 回到 `todo` 后，旧的
 *   `report.json` 还在原地；引擎下一轮读到它会**立刻把节点判成 done**，等于重试被旧票秒杀。
 *   所以存储层提供 `clearReport()`（引擎不自己拼路径删文件）。
 *
 * ## 依赖方向
 *
 * `workflow-graph.js`（纯函数）← 本模块：归档列表里的运行状态复用 graph 的 `statusOf()`，不在
 * 这里重写一遍状态推导（单一事实源，见工作区约定 §14.1）。graph 永远不反向依赖本模块。
 *
 * @module dsh-commander-mode/lib/workflow-store
 */

import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import {
  BRIEF_FILE,
  LIMITS,
  LOCK_FILE,
  NODES_DIR,
  REPORT_FILE,
  REPORT_STATUS,
  RUN_FILE,
  RUNS_DIR,
  WORKFLOW_DIR,
  isNodeId,
  requireNodeId,
  sanitizeReport,
  sanitizeRun,
} from './workflow-contract.js';
import { statusOf } from './workflow-graph.js';

// ============================================================ 小工具 ===

/**
 * 取错误的可读文本（`Error` 用 message，其它类型直接转字符串）。
 *
 * @param {unknown} error - 任意错误值。
 * @returns {string} 可读文本。
 */
function errorMessage(error) {
  return String(error?.message ?? error);
}

/**
 * 校验工作区路径并归一成绝对路径。
 *
 * 相对路径按**进程当前目录**解析（调用方应当传绝对路径；这里只是不把相对路径静默算错——把它
 * 变成确定的一个绝对路径，出错时错误信息里能看到它）。
 *
 * @param {unknown} workspace - 工作区路径。
 * @returns {string} 绝对路径。
 * @throws {Error} 路径不是非空字符串时。
 */
function resolveWorkspace(workspace) {
  if (typeof workspace !== 'string' || workspace.trim() === '') {
    throw new Error('工作区路径为空：工作区记录存放在 <workspace>/.commander/，调用方必须传工作区绝对路径。');
  }
  return resolve(workspace);
}

/**
 * 把任意字符串变成安全的文件名片段（runId 用作归档文件名时）。
 *
 * `mintRunId()` 产出的 id 本来就是安全的；这里只为外部传入的 id 兜底，避免 `../x` 这类值把
 * 归档写到工作区之外。
 *
 * @param {unknown} value - 原始值。
 * @returns {string} 安全片段（非空）。
 */
function safeFileName(value) {
  const text = String(value ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  return text === '' ? 'run' : text;
}

// ============================================================ 路径 ===

/**
 * 工作区记录的路径集合（**唯一**拼路径的地方）。
 *
 * 返回的是纯路径计算，不创建目录、不读盘；目录由各写函数按需 `mkdir -p`。
 *
 * @param {string} workspace - 工作区路径。
 * @returns {{dir: string, runFile: string, runsDir: string, nodesDir: string, lockFile: string, nodeDir: (id: string) => string, briefFile: (id: string) => string, reportFile: (id: string) => string}} 路径。
 * @throws {Error} 工作区路径为空时。
 */
export function workflowPaths(workspace) {
  const root = resolveWorkspace(workspace);
  const dir = join(root, WORKFLOW_DIR);
  const runsDir = join(dir, RUNS_DIR);
  const nodesDir = join(dir, NODES_DIR);
  /**
   * 节点目录（同时校验 id 能安全用作目录名）。
   *
   * @param {string} id - 节点 id。
   * @returns {string} 目录路径。
   * @throws {Error} id 不合法时（消息说明合法形状）。
   */
  const nodeDir = (id) => join(nodesDir, requireNodeId(id));
  return {
    dir,
    runFile: join(dir, RUN_FILE),
    runsDir,
    nodesDir,
    lockFile: join(dir, LOCK_FILE),
    nodeDir,
    briefFile: (id) => join(nodeDir(id), BRIEF_FILE),
    reportFile: (id) => join(nodeDir(id), REPORT_FILE),
  };
}

// ============================================================ 原子写 / 损坏备份 ===

/** 进程内单调递增的序号：临时文件 / 锁 token / 抢占文件名都不会撞名。 */
let sequenceCounter = 0;

/**
 * 取下一个进程内唯一序号。
 *
 * @returns {number} 递增序号。
 */
function nextSequence() {
  sequenceCounter += 1;
  return sequenceCounter;
}

/**
 * 原子写文本文件：同目录临时文件 → `fsync` → `rename` 覆盖。
 *
 * 选择「同目录」临时文件是为了让 `rename` 落在同一个文件系统上（跨盘 rename 不是原子的）；
 * 先 `fsync` 再 rename，保证 rename 之后的内容已经落盘。
 *
 * @param {string} file - 目标文件绝对路径。
 * @param {string} text - 要写入的文本（原样写入，不追加换行）。
 * @throws {Error} 建目录 / 写盘 / rename 失败时（临时文件尽力清理后抛出原始错误）。
 */
function writeTextAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}-${nextSequence()}`;
  let descriptor;
  try {
    descriptor = openSync(temporary, 'w');
    writeSync(descriptor, text, null, 'utf8');
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    renameSync(temporary, file);
  } catch (error) {
    if (descriptor !== undefined) {
      try {
        closeSync(descriptor);
      } catch {
        // 关闭失败不掩盖原始错误。
      }
    }
    try {
      unlinkSync(temporary);
    } catch {
      // 临时文件可能还没被创建出来；清理失败也不掩盖原始错误。
    }
    throw error;
  }
}

/**
 * 把损坏的文件改名备份成 `<file>.corrupt-<ISO 时间戳>`。
 *
 * 改名（而不是复制后删除）是一次原子操作，备份成功后原路径即消失，下一次写入不会覆盖证据。
 *
 * @param {string} file - 损坏的文件绝对路径。
 * @returns {string | null} 备份路径；改名失败返回 `null`（调用方把失败写进 warning）。
 */
function quarantineCorruptFile(file) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = `${file}.corrupt-${stamp}`;
  try {
    renameSync(file, target);
    return target;
  } catch {
    return null;
  }
}

// ============================================================ 运行记录 ===

/**
 * 载入当前运行记录。
 *
 * 三种结局，调用方据此决定 UI 文案：
 * - 文件不存在 → `{ run: null, warnings: [], corrupt: false }`（还没开过工作流）；
 * - 解析失败 / 解析出来组不成运行记录 → 原文件改名备份，`{ run: null, warnings: [一条], corrupt: true }`；
 * - 正常 → `sanitizeRun()` 清洗后的记录 + 逐条 warning（坏节点被丢掉但好节点保留）。
 *
 * @param {string} workspace - 工作区路径。
 * @returns {{run: object | null, warnings: string[], corrupt: boolean}} 载入结果。
 * @throws {Error} 工作区路径为空时。
 */
export function loadRun(workspace) {
  const paths = workflowPaths(workspace);
  let raw;
  try {
    raw = readFileSync(paths.runFile, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { run: null, warnings: [], corrupt: false, foreignSchema: false };
    return {
      run: null,
      warnings: [`读取运行记录失败（${errorMessage(error)}）：${paths.runFile}`],
      corrupt: false,
      foreignSchema: false,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const backup = quarantineCorruptFile(paths.runFile);
    return {
      run: null,
      warnings: [
        backup === null
          ? `运行记录 JSON 损坏（${errorMessage(error)}），且备份失败（原文件保留）：${paths.runFile}`
          : `运行记录 JSON 损坏（${errorMessage(error)}），已备份到 ${backup}`,
      ],
      corrupt: true,
    };
  }
  const sanitized = sanitizeRun(parsed);
  if (sanitized.run === null) {
    // JSON 合法但组不成运行记录（缺 runId / 不是对象）：同样按"损坏"处理。
    // 否则下一次 saveRun 会直接覆盖掉它，唯一的现场就没了。
    const backup = quarantineCorruptFile(paths.runFile);
    return {
      run: null,
      warnings: [
        ...sanitized.warnings,
        backup === null
          ? '运行记录不可用，且备份失败（原文件保留）'
          : `运行记录不可用，已备份到 ${backup}`,
      ],
      corrupt: true,
      foreignSchema: false,
    };
  }
  return {
    run: sanitized.run,
    warnings: sanitized.warnings,
    corrupt: false,
    foreignSchema: sanitized.foreignSchema === true,
  };
}

/**
 * 原子保存当前运行记录（自动刷新 `run.updatedAt`）。
 *
 * 写入的是调用方手里那份记录的 JSON 快照；**不清洗**（引擎传进来的记录已是 contract 形状，
 * 静默清洗会把调用方的 bug 吞掉）。同时刷新入参的 `updatedAt`，让调用方内存里的记录与磁盘一致。
 *
 * @param {string} workspace - 工作区路径。
 * @param {object} run - 运行记录（必须带非空 `runId`）。
 * @returns {void}
 * @throws {Error} `run` 不是对象 / 缺 `runId` / 写盘失败时。
 */
export function saveRun(workspace, run) {
  if (run === null || typeof run !== 'object' || Array.isArray(run)) {
    throw new Error('保存运行记录失败：run 必须是运行记录对象（可用 contract 的 createRun 构造）。');
  }
  if (typeof run.runId !== 'string' || run.runId === '') {
    throw new Error('保存运行记录失败：run.runId 不能为空（没有 runId 的记录下次会被当成损坏记录备份掉）。');
  }
  const paths = workflowPaths(workspace);
  const updatedAt = Date.now();
  // 刷新入参：调用方内存里的记录与磁盘保持一致，看板不必再读一次盘。
  run.updatedAt = updatedAt;
  writeTextAtomic(paths.runFile, `${JSON.stringify(run, null, 2)}\n`);
}

// ============================================================ 交票（report.json） ===

/**
 * 读取一个节点的交票。
 *
 * 交票是**完成判据**，所以读不出来就返回 `null`（引擎据此判"没有交票"），绝不返回半张票：
 * 不存在、JSON 损坏、`status` 不在枚举里、`summary` 为空 → 全部 `null`。
 *
 * @param {string} workspace - 工作区路径。
 * @param {string} nodeId - 节点 id。
 * @returns {object | null} 清洗后的交票（`{status, summary, outputs, at}`）或 `null`。
 * @throws {Error} 工作区路径为空时。
 */
export function readReport(workspace, nodeId) {
  if (!isNodeId(nodeId)) return null;
  const paths = workflowPaths(workspace);
  let raw;
  try {
    raw = readFileSync(paths.reportFile(nodeId), 'utf8');
  } catch {
    // 不存在 / 没权限都按"没有可用交票"处理：完成判据只认读得出来的票。
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return sanitizeReport(parsed);
}

/**
 * 写入一个节点的交票（写入前 `sanitizeReport`，非法直接抛错）。
 *
 * 不合法就**拒绝写**而不是写一张读不出来的票：一张读不出来的票会让节点永远等不到完成判据，
 * 比直接报错更难排查。返回实际写入的对象（含补齐的 `at`）。
 *
 * @param {string} workspace - 工作区路径。
 * @param {string} nodeId - 节点 id。
 * @param {object} report - 交票 `{status, summary, outputs?, at?}`。
 * @returns {object} 实际写入的交票（`at` 缺省时补当前时间）。
 * @throws {Error} 节点 id 不合法 / 交票不合法 / 写盘失败时。
 */
export function writeReport(workspace, nodeId, report) {
  const id = requireNodeId(nodeId);
  const paths = workflowPaths(workspace);
  const clean = sanitizeReport(report);
  if (clean === null) {
    throw new Error(
      `节点 ${id} 的交票不合法，拒绝写入：需要 status ∈ {${Object.values(REPORT_STATUS).join(' / ')}}，`
        + ' 且 summary 是非空字符串。完成判据只认这张票，写一张读不出来的票等于没交。',
    );
  }
  const at = clean.at > 0 ? clean.at : Date.now();
  const written = { ...clean, at };
  writeTextAtomic(paths.reportFile(id), `${JSON.stringify(written, null, 2)}\n`);
  return written;
}

/**
 * 删除一个节点的交票（重试前必须调用，否则旧票会把重试秒杀）。
 *
 * 节点重试回到 `todo` 后旧 `report.json` 仍在；`readReport` 会把它读成合法完成票，引擎下一轮
 * 直接把节点判成 `done`。所以「清票」必须是存储层的原语。
 *
 * @param {string} workspace - 工作区路径。
 * @param {string} nodeId - 节点 id。
 * @returns {boolean} 存在并删除成功 `true`；不存在（或 id 不合法）`false`。
 * @throws {Error} 删除时遇到 ENOENT 以外的错误（权限等）——不能把"删不掉"当成"没有票"，
 *   否则重试会继续被旧票秒杀。
 */
export function clearReport(workspace, nodeId) {
  if (!isNodeId(nodeId)) return false;
  const paths = workflowPaths(workspace);
  const file = paths.reportFile(nodeId);
  try {
    unlinkSync(file);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw new Error(
      `清除节点 ${nodeId} 的交票失败（${errorMessage(error)}）：${file}。`
        + ' 旧票会让重试被误判为已完成，不能忽略这个错误。',
    );
  }
}

// ============================================================ 任务书（brief.md） ===

/**
 * 读取一个节点的任务书。
 *
 * @param {string} workspace - 工作区路径。
 * @param {string} nodeId - 节点 id。
 * @returns {string | null} 任务书正文（原样返回）；不存在或 id 不合法时 `null`。
 * @throws {Error} 工作区路径为空时。
 */
export function readBrief(workspace, nodeId) {
  if (!isNodeId(nodeId)) return null;
  const paths = workflowPaths(workspace);
  try {
    return readFileSync(paths.briefFile(nodeId), 'utf8');
  } catch {
    return null;
  }
}

/**
 * 写入一个节点的任务书（截断到 `LIMITS.MAX_BRIEF` 字符）。
 *
 * 任务书是派发时冻结的正文：**原样**写入（不 trim、不加换行），只在超长时硬截断——截断后的
 * 内容就是实际写入的内容，调用方据返回值知道派给执行会话的到底是哪一段。
 *
 * @param {string} workspace - 工作区路径。
 * @param {string} nodeId - 节点 id。
 * @param {string} text - 任务书正文（非字符串会被转成字符串）。
 * @returns {string} 实际写入的内容。
 * @throws {Error} 节点 id 不合法 / 写盘失败时。
 */
export function writeBrief(workspace, nodeId, text) {
  const id = requireNodeId(nodeId);
  const paths = workflowPaths(workspace);
  const source = typeof text === 'string' ? text : text === null || text === undefined ? '' : String(text);
  const written = source.length > LIMITS.MAX_BRIEF ? source.slice(0, LIMITS.MAX_BRIEF) : source;
  writeTextAtomic(paths.briefFile(id), written);
  return written;
}

// ============================================================ 历史归档 ===

/**
 * 归档一份运行记录到 `runs/<runId>.json`，并按 `LIMITS.MAX_ARCHIVED_RUNS` 裁掉最旧的。
 *
 * 归档前同样过一遍 `sanitizeRun`：历史记录是只读证据，不把坏节点写进历史。裁剪按归档文件的
 * 修改时间（= 归档顺序）从旧到新删，只保留最近 `MAX_ARCHIVED_RUNS` 份；读不出来 / 删不掉的
 * 文件跳过，不影响本次归档。
 *
 * @param {string} workspace - 工作区路径。
 * @param {object} run - 已结束（或要冻结的）运行记录。
 * @returns {string} 归档文件的绝对路径。
 * @throws {Error} 记录不合法（不是对象 / 缺 runId，清洗后为空）或写盘失败时。
 */
export function archiveRun(workspace, run) {
  const paths = workflowPaths(workspace);
  const sanitized = sanitizeRun(run);
  if (sanitized.run === null) {
    throw new Error('归档运行记录失败：记录不合法（不是对象或缺 runId）。归档是历史证据，不能写半份记录。');
  }
  const file = join(paths.runsDir, `${safeFileName(sanitized.run.runId)}.json`);
  writeTextAtomic(file, `${JSON.stringify(sanitized.run, null, 2)}\n`);
  pruneArchivedRuns(paths.runsDir);
  return file;
}

/**
 * 裁掉最旧的归档：按文件修改时间升序，只保留最近 `LIMITS.MAX_ARCHIVED_RUNS` 份。
 *
 * @param {string} runsDir - 归档目录。
 * @returns {void}
 */
function pruneArchivedRuns(runsDir) {
  let names;
  try {
    names = readdirSync(runsDir);
  } catch {
    return;
  }
  const files = [];
  for (const name of names) {
    // 只认 `<runId>.json`：`*.corrupt-*`、`*.tmp-*` 与目录一律不算归档。
    if (!name.endsWith('.json')) continue;
    const file = join(runsDir, name);
    try {
      const stat = statSync(file);
      if (!stat.isFile()) continue;
      files.push({ file, mtimeMs: stat.mtimeMs });
    } catch {
      // 单个文件读不到不影响裁剪其它文件。
    }
  }
  if (files.length <= LIMITS.MAX_ARCHIVED_RUNS) return;
  files.sort((left, right) => left.mtimeMs - right.mtimeMs);
  const excess = files.length - LIMITS.MAX_ARCHIVED_RUNS;
  for (let index = 0; index < excess; index += 1) {
    try {
      unlinkSync(files[index].file);
    } catch {
      // 删不掉就留给下次归档再裁，不因为清理失败让本次归档失败。
    }
  }
}

/**
 * 列出历史归档（按 `updatedAt` 降序）。
 *
 * 每份归档用 `sanitizeRun` 洗一遍，洗不出来（损坏 / 不是运行记录）的直接跳过 —— 列表只展示
 * 读得出来的历史。`status` 复用 graph 的 `statusOf()`（派生态，不落盘）。
 *
 * @param {string} workspace - 工作区路径。
 * @returns {{runId: string, title: string, status: string, updatedAt: number}[]} 归档摘要列表。
 * @throws {Error} 工作区路径为空时。
 */
export function listArchivedRuns(workspace) {
  const paths = workflowPaths(workspace);
  let names;
  try {
    names = readdirSync(paths.runsDir);
  } catch {
    return [];
  }
  const rows = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(join(paths.runsDir, name), 'utf8'));
    } catch {
      continue;
    }
    const sanitized = sanitizeRun(parsed);
    if (sanitized.run === null) continue;
    rows.push({
      runId: sanitized.run.runId,
      title: sanitized.run.title,
      status: statusOf(sanitized.run),
      updatedAt: sanitized.run.updatedAt,
    });
  }
  rows.sort((left, right) => (right.updatedAt - left.updatedAt) || left.runId.localeCompare(right.runId));
  return rows;
}

// ============================================================ 跨进程写锁 ===

/**
 * 读锁文件里的持有者信息（读不出来返回 `null`）。
 *
 * `acquiredAt` 优先取文件内容；内容里没有就用文件修改时间——心跳是 touch mtime，两者取较新
 * 的那个作为「最后一次活动时间」。
 *
 * @param {string} lockFile - 锁文件路径。
 * @returns {{pid: number | null, token: string | null, acquiredAt: number, mtimeMs: number} | null} 持有者信息。
 */
function readLockInfo(lockFile) {
  let stat;
  try {
    stat = statSync(lockFile);
  } catch {
    return null;
  }
  let info = null;
  try {
    info = JSON.parse(readFileSync(lockFile, 'utf8'));
  } catch {
    info = null;
  }
  return {
    pid: Number.isFinite(info?.pid) ? info.pid : null,
    token: typeof info?.token === 'string' ? info.token : null,
    acquiredAt: Number.isFinite(info?.acquiredAt) ? info.acquiredAt : stat.mtimeMs,
    mtimeMs: stat.mtimeMs,
  };
}

/**
 * 提示一条 warning：有 logger 走 logger，没有就走 `process.emitWarning`（不静默）。
 *
 * @param {unknown} logger - Cordis logger（可选）。
 * @param {string} message - 提示文本。
 * @returns {void}
 */
function warn(logger, message) {
  if (logger !== null && logger !== undefined && typeof logger.warn === 'function') {
    logger.warn(message);
    return;
  }
  process.emitWarning(message, { type: 'WorkflowStoreLockWarning' });
}

/**
 * 构造「等锁超时」的可执行错误。
 *
 * @param {string} lockFile - 锁文件路径。
 * @param {number} waitedMs - 本次等待上限（ms）。
 * @param {{pid: number | null, acquiredAt: number, mtimeMs: number} | null} holder - 当前持有者信息。
 * @returns {Error} 带 `code: 'WORKFLOW_LOCK_TIMEOUT'` 的错误。
 */
function lockTimeoutError(lockFile, waitedMs, holder) {
  const idleSeconds = holder === null
    ? null
    : Math.max(0, Math.round((Date.now() - Math.max(holder.acquiredAt, holder.mtimeMs)) / 1000));
  const holderText = holder === null
    ? '锁文件存在但读不出持有者'
    : `${holder.pid === null ? '未知进程' : `进程 ${holder.pid}`}，约 ${idleSeconds} 秒前还有活动`;
  const error = new Error(
    `等待工作区写锁超时（${waitedMs} ms）：${lockFile} 仍被持有（${holderText}）。`
      + ' 若确认没有别的 DSH 会话在写这个工作区，删除该锁文件后重试；'
      + ' 否则等它完成（持锁方有心跳，超过陈旧阈值会被自动抢占）。',
  );
  error.code = 'WORKFLOW_LOCK_TIMEOUT';
  return error;
}

/**
 * 等待若干毫秒。
 *
 * @param {number} milliseconds - 等待时长。
 * @returns {Promise<void>} 等待完成的 Promise。
 */
function delay(milliseconds) {
  return new Promise((done) => setTimeout(done, milliseconds));
}

/**
 * 尝试取得锁文件（拿不到就等，直到 `deadline` 或抢占陈旧锁）。
 *
 * 取锁用 `open(..., 'wx')`（不存在才创建）实现跨进程互斥；陈旧锁用 `rename` 抢：只有一个进程
 * 能把旧锁改名成功，其余进程拿到 `ENOENT` 回去重试，因此不会出现「两个进程同时认为自己抢到」。
 *
 * @param {string} lockFile - 锁文件路径。
 * @param {object} input - 参数。
 * @param {number} input.deadline - 等待截止时间（ms 时间戳）。
 * @param {string} input.token - 本次持锁的唯一标识（释放时核对，避免删掉别人的锁）。
 * @param {number} input.waitedMs - 等待上限（用于错误文案）。
 * @param {unknown} input.logger - Cordis logger（可选）。
 * @returns {Promise<void>} 取得锁后 resolve。
 * @throws {Error} 超过 `deadline` 仍拿不到（`code: 'WORKFLOW_LOCK_TIMEOUT'`）或建锁失败时。
 */
async function acquireLock(lockFile, { deadline, token, waitedMs, logger }) {
  const info = { pid: process.pid, host: hostname(), token, acquiredAt: Date.now() };
  for (;;) {
    let descriptor;
    try {
      descriptor = openSync(lockFile, 'wx');
    } catch (error) {
      if (error?.code !== 'EEXIST') {
        throw new Error(`获取工作区写锁失败（${errorMessage(error)}）：${lockFile}`);
      }
    }
    if (descriptor !== undefined) {
      try {
        writeSync(descriptor, `${JSON.stringify(info)}\n`, null, 'utf8');
        fsyncSync(descriptor);
      } catch (error) {
        try {
          closeSync(descriptor);
        } catch {
          // 关闭失败不掩盖原始错误。
        }
        try {
          unlinkSync(lockFile);
        } catch {
          // 清理失败：留下的锁会在陈旧阈值后被别人抢占。
        }
        throw new Error(`写入工作区写锁失败（${errorMessage(error)}）：${lockFile}`);
      }
      try {
        closeSync(descriptor);
      } catch {
        // 关闭失败时锁文件内容已经写完，继续持锁即可。
      }
      return;
    }

    const holder = readLockInfo(lockFile);
    if (holder !== null) {
      const lastActivity = Math.max(holder.acquiredAt, holder.mtimeMs);
      const idleMs = Date.now() - lastActivity;
      if (idleMs >= LIMITS.LOCK_STALE_MS) {
        // 陈旧锁：改名抢占（原子；抢输的进程会拿到 ENOENT 后回去重试）。
        const staleFile = `${lockFile}.stale-${process.pid}-${Date.now()}-${nextSequence()}`;
        try {
          renameSync(lockFile, staleFile);
        } catch (renameError) {
          if (renameError?.code === 'ENOENT') continue;
          throw new Error(`抢占陈旧工作区写锁失败（${errorMessage(renameError)}）：${lockFile}`);
        }
        try {
          unlinkSync(staleFile);
        } catch {
          // 清理失败不影响抢占：旧锁已不在原路径上。
        }
        warn(logger, `工作区锁已陈旧（约 ${Math.round(idleMs / 1000)} 秒无活动，pid=${holder.pid ?? '未知'}），已抢占：${lockFile}`);
        continue;
      }
    }

    if (Date.now() >= deadline) throw lockTimeoutError(lockFile, waitedMs, holder);
    // 轮询间隔取剩余预算与 50ms 中较小者：既不会空转，也不会睡过截止时间。
    await delay(Math.max(1, Math.min(50, deadline - Date.now())));
  }
}

/**
 * 释放锁文件（只删本进程持有、token 对得上的那一把）。
 *
 * @param {string} lockFile - 锁文件路径。
 * @param {string} token - 本次持锁的唯一标识。
 * @param {unknown} logger - Cordis logger（可选）。
 * @returns {void}
 */
function releaseLock(lockFile, token, logger) {
  const holder = readLockInfo(lockFile);
  if (holder !== null && holder.token !== null && holder.token !== token) {
    warn(logger, `释放工作区锁时发现它已不属于本进程（可能被判陈旧后抢占），保留不删：${lockFile}`);
    return;
  }
  try {
    unlinkSync(lockFile);
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      warn(logger, `删除工作区锁失败（${errorMessage(error)}）：${lockFile}`);
    }
  }
}

/**
 * 在跨进程写锁内执行 `fn`（**唯一**的写保护入口）。
 *
 * 拿不到锁时按 `timeoutMs` 上限等待，超时抛 `code: 'WORKFLOW_LOCK_TIMEOUT'` 的可执行错误；
 * 持锁期间每 `LOCK_STALE_MS / 3` 心跳一次（touch mtime），让慢但活着的写者不被别人误判成
 * 陈旧；`fn` 抛错也会释放锁。**不支持重入**：同一进程里再次 `withLock` 会一直等到超时。
 *
 * @template T
 * @param {string} workspace - 工作区路径。
 * @param {() => T | Promise<T>} fn - 持锁期间要执行的函数（可同步可异步）。
 * @param {{timeoutMs?: number, logger?: unknown}} [options] - 选项。
 * @param {number} [options.timeoutMs] - 等待上限（默认 `LIMITS.LOCK_TIMEOUT_MS`，单位 ms）。
 * @param {unknown} [options.logger] - Cordis logger（可选；用于陈旧抢占 / 释放异常的 warning）。
 * @returns {Promise<T>} `fn` 的返回值。
 * @throws {Error} 超时（`code: 'WORKFLOW_LOCK_TIMEOUT'`）或 `fn` 抛出的任何错误。
 */
export async function withLock(workspace, fn, options = {}) {
  if (typeof fn !== 'function') {
    throw new Error('withLock 需要一个函数：withLock(workspace, async () => { ... })。');
  }
  const { timeoutMs, logger = null } = options ?? {};
  const requested = Number(timeoutMs);
  const waitedMs = Number.isFinite(requested) ? Math.max(0, Math.trunc(requested)) : LIMITS.LOCK_TIMEOUT_MS;
  const paths = workflowPaths(workspace);
  // 取锁之前先把记录目录建出来：锁文件就放在这里，`open(..., 'wx')` 不会替你建父目录。
  mkdirSync(paths.dir, { recursive: true });
  const deadline = Date.now() + waitedMs;
  const token = `w-${process.pid}-${Date.now()}-${nextSequence()}`;
  await acquireLock(paths.lockFile, { deadline, token, waitedMs, logger });

  // 心跳：持有期间持续证明"我还活着"，避免超过 LOCK_STALE_MS 的长任务被别的进程抢占。
  // 每隔 LOCK_STALE_MS/3 才 touch 一次，代价可以忽略。
  const heartbeat = setInterval(() => {
    const holder = readLockInfo(paths.lockFile);
    if (holder === null) return;
    if (holder.token !== null && holder.token !== token) {
      clearInterval(heartbeat);
      warn(logger, `工作区锁已被其它进程接管（本进程仍会写，请检查是否有长时间阻塞）：${paths.lockFile}`);
      return;
    }
    try {
      const now = new Date();
      utimesSync(paths.lockFile, now, now);
    } catch {
      // 心跳失败不做补偿：锁文件被删说明有人判定陈旧，最终由持有者自己收尾。
    }
  }, Math.max(1000, Math.floor(LIMITS.LOCK_STALE_MS / 3)));
  heartbeat.unref?.();

  try {
    return await fn();
  } finally {
    clearInterval(heartbeat);
    releaseLock(paths.lockFile, token, logger);
  }
}
