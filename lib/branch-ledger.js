/**
 * 分支额度的**持久账本**（1.99.6）：让「本会话累计创建了多少个下级」成为**单调、跨重启**的事实。
 *
 * ## 为什么必须落盘（现场 session-226682a2）
 *
 * 用户报「上限 8 却建了 10 个小组长」。取证结论：
 * - 门禁**是真会拦的**（沙箱把上限压到 2，第 3 个被拒）；
 * - 但那个会话 2257 条事件里**一次真拒绝都没有**，10 个组长全部建成。
 *
 * 根因是 1.96.1 的计数模型「官方目录基线 + 本进程增量」有两处会漂：
 *
 * 1. **增量会静默停摆**：`createdAfterSeed` 只在基线**已缓存**时才 +1。基线读取一旦超时
 *    （`markBranchSeedUnavailable` → 冷却），缓存永远没设值，之后每次 `agent/created`
 *    都**不再累加**——额度退化成 `0 + 0`。
 * 2. **基线是「当前活着的下级数」，不是累计**：`recordBranchSeed` 用 `Math.max` 只能保证
 *    **进程内**单调。跨重启重新读盘就退回活数——这个会话多次重启（任务书里多处
 *    「DSH 刚重启」），每重启一次额度就回到当时活着的数量（例如 5），于是又能建。
 *
 * ## 模型（口径 = 用户 2026-12-07 的「累计只增不减」）
 *
 * 每个父会话维护 `{ base, ids }`：
 *
 * - `base`：**没有 id 的历史数**（第一次读到目录基线时，目录里有几个下级、而我们拿不到它们的 id）；
 * - `ids`：**之后又见到的**下级会话 id 集合。用**集合**而不是计数器，是为了让 resume 触发的
 *   重复 `agent/created` **天然幂等**（同一 id 只计一次，重启后也一样）；
 * - 额度 = `base + ids.size`。两者是**相加**关系：`base` 代表"我们不认识的那批"，
 *   `ids` 代表"我们亲手数过的那批"。
 *
 * 重新读目录基线时（例如重启后）目录数会**包含一部分我们的 ids**，所以不能直接把目录数当 base：
 * 取 `base = max(base, catalogCount - ids.size)`——最坏情况是 ids 全在目录里，这样既不重复计、
 * 也不会把额度算小（`base` 依旧只增不减）。
 *
 * 三条不变量（都已写成用例）：
 *
 * 1. **单调**：`base` 只增不减；`ids` 只增不删 → 额度永不变小（下级结束、重启都不归还）；
 * 2. **幂等**：同一 childId 重复计入不增加额度（resume / 热挂载补记都安全）；
 * 3. **跨重启保留**：额度随文件持久化，重启后读回与目录基线取 `max`。
 *
 * ## 与"读不到基线"的关系
 *
 * 落盘之后，基线读取失败**不再致命**：有历史就以历史为准（`ids.size`/`base` 已有值），
 * 读不到就用已知下界继续判；只有「既没有历史、也读不到基线」才按未知处理（保持 fail-closed）。
 *
 * @module dsh-commander-mode/lib/branch-ledger
 */

import fs from 'node:fs';
import path from 'node:path';

/** 账本文件名（放在账本同目录下，跟 `stateDir` 走）。 */
export const BRANCH_LEDGER_FILE = 'branch-quota.json';

/** 账本 schema 版本（未来结构变化时用它判断"不是我的文件"）。 */
export const BRANCH_LEDGER_SCHEMA = 1;

/** 单个父会话最多记多少 id（防止异常会话把文件撑大；超出后只保留 base 口径）。 */
export const MAX_IDS_PER_PARENT = 512;

/**
 * 空账本。
 *
 * @returns {{ schema: number, parents: Record<string, { base: number, ids: string[] }> }} 空状态。
 */
export function emptyBranchLedger() {
  return { schema: BRANCH_LEDGER_SCHEMA, parents: {} };
}

/**
 * 把任意输入清洗成合法账本（不认识的结构一律当空，绝不抛）。
 *
 * @param {unknown} raw - 解析后的原始值。
 * @returns {{ state: object, warnings: string[] }} 清洗结果。
 */
export function sanitizeBranchLedger(raw) {
  const warnings = [];
  const state = emptyBranchLedger();
  if (raw === null || raw === undefined || typeof raw !== 'object') return { state, warnings };
  if (raw.schema !== BRANCH_LEDGER_SCHEMA) {
    // 不是我的版本：不猜，按空账本启动（最坏是额度从目录基线重新起算，而不是崩）。
    if (raw.schema !== undefined) warnings.push(`分支额度账本 schema=${String(raw.schema)} 不认识，已按空账本启动`);
    return { state, warnings };
  }
  const parents = raw.parents !== null && typeof raw.parents === 'object' ? raw.parents : {};
  for (const [parentId, entry] of Object.entries(parents)) {
    if (typeof parentId !== 'string' || parentId === '') continue;
    if (entry === null || typeof entry !== 'object') continue;
    const baseRaw = Number(entry.base);
    const base = Number.isFinite(baseRaw) && baseRaw > 0 ? Math.floor(baseRaw) : 0;
    const ids = Array.isArray(entry.ids)
      ? [...new Set(entry.ids.filter((id) => typeof id === 'string' && id !== ''))].slice(0, MAX_IDS_PER_PARENT)
      : [];
    const bumpedRaw = Number(entry.count);
    const bumped = Number.isFinite(bumpedRaw) && bumpedRaw > 0 ? Math.floor(bumpedRaw) : 0;
    if (base === 0 && ids.length === 0 && bumped === 0) continue;
    state.parents[parentId] = { base, ids, count: bumped };
  }
  return { state, warnings };
}

/**
 * 读一个父会话的额度（只读，不修改）。
 *
 * @param {object} state - 账本状态。
 * @param {string} parentSessionId - 父会话 id。
 * @returns {{ count: number, base: number, ids: number }} 额度与构成（便于诊断与拒绝文案）。
 */
export function quotaOf(state, parentSessionId) {
  const entry = state?.parents?.[parentSessionId];
  if (entry === undefined) return { count: 0, base: 0, ids: 0, bumped: 0 };
  const ids = Array.isArray(entry.ids) ? entry.ids.length : 0;
  const base = Number.isFinite(entry.base) ? entry.base : 0;
  // 1.99.6：`bumped` = 放行即占用的那部分（不依赖 agent/created 计数）。
  const bumped = Number.isFinite(entry.count) && entry.count > 0 ? Math.floor(entry.count) : 0;
  // 1.99.8：`count` 与 `ids` 是**同一批创建**的两种记法（新的按次计、旧的按 id 记），
  // 所以取 `max` 而不是相加——否则放行即占用 + 之后记到 id 会把同一笔算两次。
  return { count: base + Math.max(ids, bumped), base, ids, bumped };
}

/**
 * 抬升目录基线（只增不减）。
 *
 * @param {object} state - 账本状态（就地修改）。
 * @param {string} parentSessionId - 父会话 id。
 * @param {number} count - 目录里读到的直属下级数。
 * @returns {{ changed: boolean, count: number }} 是否变化与抬升后的额度。
 */
export function raiseBase(state, parentSessionId, catalogCount) {
  if (typeof parentSessionId !== 'string' || parentSessionId === '') return { changed: false, count: 0 };
  const catalog = Number.isFinite(catalogCount) && catalogCount > 0 ? Math.floor(catalogCount) : 0;
  const entry = state.parents[parentSessionId] ?? { base: 0, ids: [] };
  const ids = Array.isArray(entry.ids) ? entry.ids : [];
  // 目录数里最多包含 ids.size 个"我们数过的"，其余才是未知历史。
  const candidate = Math.max(0, catalog - ids.length);
  const before = Number.isFinite(entry.base) ? entry.base : 0;
  if (candidate > before) {
    state.parents[parentSessionId] = { base: candidate, ids };
    return { changed: true, count: quotaOf(state, parentSessionId).count };
  }
  return { changed: false, count: quotaOf(state, parentSessionId).count };
}

/**
 * 计入一个下级（幂等）。
 *
 * @param {object} state - 账本状态（就地修改）。
 * @param {string} parentSessionId - 父会话 id。
 * @param {string} childSessionId - 下级会话 id。
 * @returns {{ changed: boolean, firstSeen: boolean, count: number }} 变化、是否首次、当前额度。
 */
export function countChild(state, parentSessionId, childSessionId) {
  if (typeof parentSessionId !== 'string' || parentSessionId === ''
    || typeof childSessionId !== 'string' || childSessionId === '') {
    return { changed: false, firstSeen: false, count: quotaOf(state, parentSessionId).count };
  }
  const entry = state.parents[parentSessionId] ?? { base: 0, ids: [] };
  const ids = Array.isArray(entry.ids) ? entry.ids : [];
  if (ids.includes(childSessionId)) {
    return { changed: false, firstSeen: false, count: quotaOf(state, parentSessionId).count };
  }
  const nextIds = [...ids, childSessionId].slice(0, MAX_IDS_PER_PARENT);
  state.parents[parentSessionId] = { base: entry.base ?? 0, ids: nextIds };
  return { changed: true, firstSeen: true, count: quotaOf(state, parentSessionId).count };
}

/**
 * 读盘（不存在/损坏都退化，绝不抛）。
 *
 * @param {string} file - 文件路径。
 * @param {{ warn?: Function }} [logger] - 日志。
 * @returns {{ state: object, warnings: string[] }} 账本与问题。
 */
export function loadBranchLedger(file, logger = {}) {
  if (typeof file !== 'string' || file.trim() === '') return { state: emptyBranchLedger(), warnings: ['分支额度账本路径为空'] };
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { state: emptyBranchLedger(), warnings: [] };
    logger.warn?.('commander-mode: 读取分支额度账本失败（%s），按空账本启动：%o', file, error);
    return { state: emptyBranchLedger(), warnings: [`分支额度账本读取失败：${String(error?.message ?? error)}`] };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    // 损坏：**备份**再按空启动（额度会退回目录基线；比让整个模式不可用安全）。
    try {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
    } catch {
      // 备份失败不影响继续。
    }
    logger.warn?.('commander-mode: 分支额度账本损坏（%s），已备份并按空账本启动：%o', file, error);
    return { state: emptyBranchLedger(), warnings: [`分支额度账本损坏：${String(error?.message ?? error)}`] };
  }
  return sanitizeBranchLedger(parsed);
}

/**
 * 把 `source` 账本**单调并进** `target`（就地修改 target）。
 *
 * 单调口径（与额度语义一致，任何一项都只增不减）：
 * - `base` 取大；
 * - `count`（放行即占用数）取大；
 * - `ids` 取并集（有上限，超出截断）。
 *
 * ## 为什么需要"并集"而不是"整份覆盖"（1.99.8）
 *
 * 真机现场：同一进程里 `apply()` 会被调用两次（`MODE_ROWS` 被 `preset-commander` 与
 * 第二个 preset 各挂一次——2.0.0 起第二个 preset 已移除，但**这个风险与 preset 数量无关**：
 * 同一条行被两处声明、或 host 侧重挂，都会让模块被实例化两次、各有一份内存账本），
 * 于是**模块被实例化两次、各有一份内存账本**（模块级单例也挡不住
 * 跨实例）。若写盘是整份覆盖，就会出现：B 先加载（快照里没有 A 的新数据）→ A 写 →
 * B 再用旧快照覆盖 → **A 记的额度被抹掉**。真机表现就是「内存 2、落盘 1」，
 * 重启后少算 1 个额度。
 *
 * 写盘前先读回磁盘、按 id 并集合并，就能让两个实例互相看见对方的写入——
 * 因为合并是单调的，谁先谁后都不会丢。
 *
 * @param {object} target - 目标账本（就地修改）。
 * @param {object} source - 要并入的账本。
 * @returns {boolean} 是否有变化。
 */
export function mergeInto(target, source) {
  if (target === null || typeof target !== 'object') return false;
  if (source === null || typeof source !== 'object') return false;
  const targetParents = target.parents !== null && typeof target.parents === 'object' ? target.parents : (target.parents = {});
  const sourceParents = source.parents !== null && typeof source.parents === 'object' ? source.parents : {};
  let changed = false;
  for (const [parentId, entry] of Object.entries(sourceParents)) {
    if (typeof parentId !== 'string' || parentId === '') continue;
    if (entry === null || typeof entry !== 'object') continue;
    const current = targetParents[parentId] ?? { base: 0, ids: [], count: 0 };
    const nextBase = Math.max(
      Number.isFinite(current.base) ? current.base : 0,
      Number.isFinite(entry.base) ? entry.base : 0,
    );
    const nextCount = Math.max(
      Number.isFinite(current.count) ? current.count : 0,
      Number.isFinite(entry.count) ? entry.count : 0,
    );
    const currentIds = Array.isArray(current.ids) ? current.ids : [];
    const entryIds = Array.isArray(entry.ids) ? entry.ids : [];
    const mergedIds = [...new Set([...currentIds, ...entryIds])].slice(0, MAX_IDS_PER_PARENT);
    if (nextBase !== (current.base ?? 0) || nextCount !== (current.count ?? 0) || mergedIds.length !== currentIds.length) {
      changed = true;
    }
    targetParents[parentId] = { base: nextBase, ids: mergedIds, count: nextCount };
  }
  return changed;
}

/**
 * 原子写盘（tmp + rename；失败只 warn，不影响判定）。
 *
 * @param {string} file - 文件路径。
 * @param {object} state - 账本状态。
 * @param {{ warn?: Function }} [logger] - 日志。
 * @returns {boolean} 是否写成功。
 */
export function saveBranchLedger(file, state, logger = {}) {
  if (typeof file !== 'string' || file.trim() === '') return false;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // 1.99.8：**写前先读回并单调合并**（见 mergeInto 的说明）。
    // 这样两个模块实例交替写盘也不会互相抹掉对方的额度。
    try {
      const onDisk = loadBranchLedger(file, logger);
      mergeInto(state, onDisk.state);
    } catch (error) {
      logger.warn?.('commander-mode: 落盘前读回账本失败（按整份写入）：%o', error);
    }
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, `${JSON.stringify(state)}\n`, 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch (error) {
    logger.warn?.('commander-mode: 写入分支额度账本失败（%s）：%o', file, error);
    return false;
  }
}

/**
 * 由账本路径推导分支额度文件路径（与账本同目录）。
 *
 * @param {string} ledgerFile - `resolveLedgerFile()` 的结果。
 * @returns {string} 分支额度账本路径。
 */
export function branchLedgerPathFor(ledgerFile) {
  if (typeof ledgerFile !== 'string' || ledgerFile.trim() === '') return '';
  return path.join(path.dirname(ledgerFile), BRANCH_LEDGER_FILE);
}

/**
 * 1.99.6：**放行即占用**一个额度（不再依赖 `agent/created` 计数）。
 *
 * ## 为什么必须由门禁自己记账（现场 2026-12-10）
 *
 * 真机探针证明：`agent/created` 触发时 `agent.session.requestHeader()` 返回 **undefined**，
 * 于是 `noteBranchChild` 永远在「读不到 parentSession」处早退 —— **额度从未被记过一笔**。
 * 这就是 session-226682a2「上限 8 却建成 10 个小组长」的真正根因：判定逻辑是对的，
 * 但**输入永远是 0**。1.96.1 当时只测了"给定计数会不会拒"，没测"计数会不会发生"。
 *
 * 门禁手里有权威的 `parentSessionId`，所以改成「**放行即 +1**」：
 * - 语义上 `subagent` 被放行 = 指挥官确实要建这个人 → 占额度；
 * - 工具最终失败时用 {@link refundQuota} 返还（同一次放行的补偿）；
 * - 重启后 `count` 保留，未兑现的自然也不回退（宁多算不少算）。
 *
 * @param {object} state - 账本状态（就地修改）。
 * @param {string} parentSessionId - 父会话 id。
 * @returns {{ count: number }} 占用后的额度。
 */
export function bumpQuota(state, parentSessionId) {
  if (typeof parentSessionId !== 'string' || parentSessionId === '') return { count: 0 };
  const entry = state.parents[parentSessionId] ?? { base: 0, ids: [], count: 0 };
  const next = (Number.isFinite(entry.count) ? entry.count : 0) + 1;
  state.parents[parentSessionId] = { base: entry.base ?? 0, ids: Array.isArray(entry.ids) ? entry.ids : [], count: next };
  return { count: next };
}

/**
 * 返还一次「放行但没建成」的额度（工具失败路径）。
 *
 * 只减到 0 为止；`count` 单调语义只在这里被"自己刚加的那一笔"抵消，
 * 不会因为下级结束/重启而回退（那是 `base/ids` 的语义，与这里无关）。
 *
 * @param {object} state - 账本状态（就地修改）。
 * @param {string} parentSessionId - 父会话 id。
 * @returns {{ count: number, refunded: boolean }} 返还后的额度。
 */
export function refundQuota(state, parentSessionId) {
  const entry = state.parents?.[parentSessionId];
  if (entry === undefined) return { count: 0, refunded: false };
  const current = Number.isFinite(entry.count) ? entry.count : 0;
  if (current <= 0) return { count: entry.base + (entry.ids?.length ?? 0), refunded: false };
  state.parents[parentSessionId] = { base: entry.base ?? 0, ids: Array.isArray(entry.ids) ? entry.ids : [], count: current - 1 };
  return { count: current - 1, refunded: true };
}
