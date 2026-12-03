/**
 * 1.83.0：修「owner 一直是 lead → 登记册全程误报 stalled」。
 *
 * 用户现场（session-3ddd97d9）：
 *
 * > Let me try the owner param. 登记册的「stalled」根因是 owner 一直是 lead（我），
 * > 而指挥官不能报进度、小组长又没有记账工具。我试一下插件提示的正规做法：
 * > 把 owner 记到实际执行者名下。
 *
 * 三个缺陷叠加：
 * 1. **派发不认主**：`subagent` 新建靠 `bindOwnerSession` 在子 agent 创建后按名字匹配；
 *    `send_message` 续做**完全不绑 owner** → owner 停在默认的 `lead`；
 * 2. **没有改 owner 的通道**：`commander_ticket_update` 原先没有 `owner` 字段，
 *    模型试 `{"owner":"git-nas-lead"}` 被**静默忽略**（看起来成功、实际没生效）；
 *    `team_task_update reassign` 又已被 1.72.0 禁用（p50 408 秒）；
 * 3. **提示与能力不符**：拒因里写着「用 commander_ticket_update 把新 owner 记到任务上」，
 *    而那个字段根本不存在。
 *
 * 于是"owner 是 lead 却不报进度"完美符合停滞判据 → 每回合误报 task-stale。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { GENERIC_OWNER_NAMES, isGenericOwnerName } from '../lib/owner-names.js';

test('1.83.0：lead 等泛名不能当 owner（它正是误报的根源）', () => {
  for (const name of ['lead', 'LEAD', 'root', 'commander', 'main', 'self', 'agent', 'owner', 'me', '我', '指挥官']) {
    assert.equal(isGenericOwnerName(name), true, name);
  }
});

test('1.83.0：真实小组长名字可以当 owner', () => {
  for (const name of ['git-nas-lead', 'scale5-lead', 'd-cnnbox-lead', 'rule-conformance-lead']) {
    assert.equal(isGenericOwnerName(name), false, name);
  }
});

test('1.83.0：空/非字符串一律视为泛名（不能写进 owner）', () => {
  assert.equal(isGenericOwnerName(''), true);
  assert.equal(isGenericOwnerName('   '), true);
  assert.equal(isGenericOwnerName(undefined), true);
  assert.equal(isGenericOwnerName(null), true);
  assert.equal(isGenericOwnerName(123), true);
});

test('1.83.0：泛名集合覆盖中文与符号形态', () => {
  assert.ok(GENERIC_OWNER_NAMES.has('我'));
  assert.ok(GENERIC_OWNER_NAMES.has('?'));
  assert.ok(GENERIC_OWNER_NAMES.has('-'));
});

/** 复刻「派发即认主」的判据。 */
function shouldBindOwnerOnDispatch({ target, currentOwner }) {
  if (typeof target !== 'string' || target.trim() === '') return false;
  if (isGenericOwnerName(target)) return false;
  return currentOwner !== target;
}

test('1.83.0：派发即认主——send_message 的目标会被写进 owner', () => {
  assert.equal(shouldBindOwnerOnDispatch({ target: 'git-nas-lead', currentOwner: 'lead' }), true);
  assert.equal(shouldBindOwnerOnDispatch({ target: 'git-nas-lead', currentOwner: '' }), true);
});

test('1.83.0：owner 已经是同一人 → 不重复写（避免每回合写账本）', () => {
  assert.equal(shouldBindOwnerOnDispatch({ target: 'git-nas-lead', currentOwner: 'git-nas-lead' }), false);
});

test('1.83.0：派发目标是泛名/空 → 不写 owner（不能把 lead 再写一遍）', () => {
  assert.equal(shouldBindOwnerOnDispatch({ target: 'lead', currentOwner: '' }), false);
  assert.equal(shouldBindOwnerOnDispatch({ target: '', currentOwner: 'lead' }), false);
  assert.equal(shouldBindOwnerOnDispatch({ target: '  ', currentOwner: 'lead' }), false);
});
