/**
 * 1.78.1：修「指挥者判据用错 → Team 永远不开 → 投影建不出来」。
 *
 * 现场（session-8ec2b056，用户截图，**重启后**仍然报）：
 *
 * > Error: 任务 `t-1152` 还没有共享任务板投影，Team 通道暂时不可用（插件已尝试自动补建，未成功）。
 *
 * 根因：1.78.0 的 `ensureTeamMode` 用 `isDelegatedAgent(agent)` 判「是不是指挥者」，而那个函数
 * 在**拿不到 header 时返回 `true`**（当作子级放行，这是为了别的门禁安全）。而 `agent/created`
 * 那一刻 `agent.session.header` 可能还没就绪 → 指挥者被判成子级 → **Team 永远不被开启** →
 * `isEnabled !== true` → 投影补建被跳过。
 *
 * 本版两处修复：
 * 1. `ensureTeamMode` 改用运行时方法 `requestHeader()`，**读不到时按指挥者处理**（宁可多开）；
 * 2. 补建失败时**懒修复**（再开一次 Team 后重试补建）——老会话不会重触发 `agent/created`。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

/**
 * 复刻 1.78.1 的委派判据（与实现同一口径）：
 * 用 requestHeader()，读不到 → 按指挥者处理。
 */
function isDelegatedByRuntimeHeader(readHeader) {
  try {
    const header = readHeader();
    const parent = header?.parentSession;
    return (parent !== undefined && parent !== null && parent !== '')
      || header?.origin === 'subagent'
      || (typeof header?.delegationDepth === 'number' && header.delegationDepth > 0);
  } catch {
    return false; // 1.78.1：读不到 → 不跳过
  }
}

test('1.78.1：header 未就绪（读取抛错）→ 按指挥者处理，不跳过开 Team', () => {
  const delegated = isDelegatedByRuntimeHeader(() => { throw new Error('header not ready'); });
  assert.equal(delegated, false, '旧实现在这里返回 true，导致 Team 永远不开');
});

test('1.78.1：header 返回 undefined（还没填）→ 同样按指挥者处理', () => {
  assert.equal(isDelegatedByRuntimeHeader(() => undefined), false);
});

test('1.78.1：真正的子智能体仍然被识别（有 parentSession）', () => {
  assert.equal(isDelegatedByRuntimeHeader(() => ({ parentSession: 'session-root' })), true);
});

test('1.78.1：origin=subagent 或 delegationDepth>0 也算子级', () => {
  assert.equal(isDelegatedByRuntimeHeader(() => ({ origin: 'subagent' })), true);
  assert.equal(isDelegatedByRuntimeHeader(() => ({ delegationDepth: 1 })), true);
});

test('1.78.1：指挥者（干净 header）→ 不判为子级', () => {
  assert.equal(isDelegatedByRuntimeHeader(() => ({ cwd: 'E:/x' })), false);
  assert.equal(isDelegatedByRuntimeHeader(() => ({ parentSession: null })), false);
});

/** 复刻懒修复流程：第一次补建失败 → 开 Team → 重试。 */
async function ensureWithLazyRepair({ createProjection, ensureTeamMode }) {
  const first = await createProjection();
  if (first?.taskId !== undefined) return first.taskId;
  await ensureTeamMode();
  const retried = await createProjection();
  return retried?.taskId;
}

test('1.78.1：老会话（不重触发 agent/created）靠懒修复自愈', async () => {
  let attempts = 0;
  let teamEnabled = false;
  const taskId = await ensureWithLazyRepair({
    createProjection: async () => {
      attempts += 1;
      return teamEnabled ? { taskId: 'task-300' } : undefined;
    },
    ensureTeamMode: async () => { teamEnabled = true; },
  });
  assert.equal(taskId, 'task-300', '补开 Team 后应补建成功');
  assert.equal(attempts, 2, '应当重试一次');
});

test('1.78.1：第一次就成功时不重复开 Team（避免多余写操作）', async () => {
  let opened = 0;
  const taskId = await ensureWithLazyRepair({
    createProjection: async () => ({ taskId: 'task-1' }),
    ensureTeamMode: async () => { opened += 1; },
  });
  assert.equal(taskId, 'task-1');
  assert.equal(opened, 0);
});

test('1.78.1：补开 Team 后仍失败 → 返回 undefined（不假装成功）', async () => {
  const taskId = await ensureWithLazyRepair({
    createProjection: async () => undefined,
    ensureTeamMode: async () => {},
  });
  assert.equal(taskId, undefined);
});
