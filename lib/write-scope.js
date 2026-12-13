/**
 * 写作用域（write scope）的**最小纯函数集** —— 「两条任务会不会改到同一片文件」。
 *
 * ## 为什么它是独立模块
 *
 * 这两个函数原来住在 `lib/task-register.js`（自建任务登记册，3.0.0 已删除），但**唯一
 * 消费方是工作流编排**（`lib/workflow-graph.js` 的并行冲突检查）：它要回答的问题是
 * "这两个节点并行跑起来会不会互相覆盖"，与「有没有工单」完全无关。
 *
 * 3.0.0 把它们抽到这里，宿主/工作流都能用，且不再依赖任何账本类型。
 *
 * ## 判据（简单、可解释、不依赖文件系统）
 *
 * 两条 scope 归一成路径段后：
 * - 公共前缀达到 `areaDepth` 段（默认 2 段，如 `应用/runs`）→ 同区域；
 * - 一条是另一条的祖先目录（`a/b/` 与 `a/b/c.py`）→ 也算同区域；
 * - 公共前缀只有 1 段（如 `应用`）→ 太宽，不算（否则每个任务都同区域，门禁变成噪音）。
 *
 * @module dsh-commander-mode/lib/write-scope
 */

/**
 * 把一条写作用域归一成路径段：去盘符、统一分隔符、丢掉 `.` / `..` / 空段。
 *
 * @param {unknown} scope - 原始 scope 字符串。
 * @returns {string[]} 路径段（不可用时返回空数组）。
 */
export function scopeSegments(scope) {
  if (typeof scope !== 'string') return [];
  const normalized = scope.trim().replace(/\\/gu, '/').replace(/^[A-Za-z]:/u, '').replace(/^\/+/u, '');
  if (normalized === '') return [];
  const segments = [];
  for (const raw of normalized.split('/')) {
    const part = raw.trim();
    if (part === '' || part === '.' || part === '..') continue;
    segments.push(part);
  }
  return segments;
}

/**
 * 两组写作用域是否落在**同一个工作区域**。
 *
 * @param {string[]} leftScopes - 左边任务的写作用域。
 * @param {string[]} rightScopes - 右边任务的写作用域。
 * @param {{ areaDepth?: number }} [options] - 公共前缀至少几段才算同区域（默认 2）。
 * @returns {string} 共同区域（形如 `a/b`）；不同区域返回 `''`。
 */
export function sharedWriteArea(leftScopes, rightScopes, { areaDepth = 2 } = {}) {
  try {
    const depth = Number.isFinite(areaDepth) && areaDepth >= 1 ? Math.floor(areaDepth) : 2;
    const left = (Array.isArray(leftScopes) ? leftScopes : []).map(scopeSegments).filter((rows) => rows.length > 0);
    const right = (Array.isArray(rightScopes) ? rightScopes : []).map(scopeSegments).filter((rows) => rows.length > 0);
    let best = '';
    for (const a of left) {
      for (const b of right) {
        const limit = Math.min(a.length, b.length);
        let shared = 0;
        while (shared < limit && a[shared] === b[shared]) shared += 1;
        if (shared === 0) continue;
        if (shared < depth) continue;
        const area = a.slice(0, shared).join('/');
        if (area.length > best.length) best = area;
      }
    }
    return best;
  } catch {
    return '';
  }
}
