/**
 * 「不能当 owner 的泛名」判定（1.83.0）。
 *
 * ## 为什么需要
 *
 * 现场（session-3ddd97d9，用户指出）：
 *
 * > 登记册的「stalled」根因是 owner 一直是 lead（我），而指挥官不能报进度、小组长又没有记账工具。
 *
 * 链路是：任务若用 `send_message` 续做（而不是 `subagent` 新建），owner 从来不会被绑定，
 * 就停在默认的 `lead`。而指挥官按协议**不能报进度**（六态回报属于小组长），于是
 * "owner 是 lead 却不报进度"完美符合停滞判据 → 登记册每回合误报 `task-stale`。
 *
 * 这些泛名本身不代表任何具体执行者，所以：
 * 1. 派发时**不**把泛名写进 owner（`observeAssignment`）；
 * 2. 显式改 owner 时**拒绝**泛名并给出可执行提示（`commander_ticket_update`）。
 *
 * @module dsh-commander-mode/lib/owner-names
 */

/** 泛名集合（小写比较）。 */
export const GENERIC_OWNER_NAMES = Object.freeze(new Set([
  'lead',
  'root',
  'commander',
  'main',
  'self',
  'agent',
  'owner',
  'unknown',
  '?',
  '-',
  'me',
  '我',
  '指挥官',
]));

/**
 * 这个名字是否不能当 owner。
 *
 * @param {unknown} name - 候选名字。
 * @returns {boolean} true = 泛名/空名，不能当 owner。
 */
export function isGenericOwnerName(name) {
  if (typeof name !== 'string') return true;
  const normalized = name.trim().toLowerCase();
  return normalized === '' || GENERIC_OWNER_NAMES.has(normalized);
}
