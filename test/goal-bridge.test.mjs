/**
 * 「目标桥」的测试（`lib/goal-bridge.js`）。
 *
 * 三件事必须钉住：
 *
 * 1. **只读**：只调 `getService('goals').get(agent)`，绝不写 goal；
 * 2. **降级**：没有服务 / 读不到 / 抛错都返回 `undefined`，整条规则链静默跳过；
 * 3. **监视器单调**：`rounds` 只增；`signature` 不变才 `unchangedRounds + 1`。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  goalSuggestions,
  nextGoalMonitor,
  readGoal,
  renderGoalLine,
} from '../lib/goal-bridge.js';

const AGENT = { id: 'session-a', session: { id: 'session-a' } };

/** 造一个 goals 服务替身。 */
function makeService(raw) {
  const calls = [];
  return {
    calls,
    get: (agent) => {
      calls.push(agent);
      if (raw instanceof Error) throw raw;
      return raw;
    },
  };
}

/** 造一条任务记录。 */
function makeTask(overrides = {}) {
  return {
    id: 't-1',
    state: 'done',
    acceptance: [{ id: 'ac-1', text: '做完', state: 'pass', evidenceRefs: [] }],
    evidence: [{ kind: 'commit', ref: 'abc1234' }],
    ...overrides,
  };
}

// ---------------------------------------------------------------- readGoal ---

test('readGoal：没有 getService / 没有 goals 服务 → undefined', () => {
  assert.equal(readGoal({}), undefined);
  assert.equal(readGoal({ getService: () => undefined, agent: AGENT }), undefined);
  assert.equal(readGoal({ getService: () => ({}), agent: AGENT }), undefined);
  assert.equal(readGoal({ getService: () => ({ get: 'not-a-function' }), agent: AGENT }), undefined);
});

test('readGoal：正常归一化，并只在 getService("goals") 上取服务', () => {
  const service = makeService({
    id: 'g-7',
    revision: 3,
    objective: '把导出功能做完',
    phase: 'active',
    roundsStarted: 2,
    maxGoalRounds: 20,
    activation: 'armed',
    blockedReason: null,
    extra: 'ignored',
  });
  const requested = [];
  const goal = readGoal({ getService: (name) => { requested.push(name); return service; }, agent: AGENT });
  assert.deepEqual(requested, ['goals']);
  assert.deepEqual(service.calls, [AGENT], '必须把 agent 原样传给 goals.get');
  assert.deepEqual(goal, {
    id: 'g-7',
    revision: 3,
    objective: '把导出功能做完',
    phase: 'active',
    roundsStarted: 2,
    maxGoalRounds: 20,
    activation: 'armed',
    blockedReason: null,
  });
});

test('readGoal：运行时字段名有差异时做只读归一（status/rounds 兜底）', () => {
  const goal = readGoal({
    getService: () => makeService({ id: 'g-1', objective: 'x', status: 'active', rounds: 4 }),
    agent: AGENT,
  });
  assert.equal(goal.phase, 'active');
  assert.equal(goal.roundsStarted, 4);
  assert.equal(goal.maxGoalRounds, null);
});

test('readGoal：原始值为 null / 抛错 / 非对象 → undefined（绝不向上抛）', () => {
  assert.equal(readGoal({ getService: () => makeService(null), agent: AGENT }), undefined);
  assert.equal(readGoal({ getService: () => makeService(new Error('boom')), agent: AGENT }), undefined);
  assert.equal(readGoal({ getService: () => makeService('string'), agent: AGENT }), undefined);
  assert.equal(readGoal({ getService: () => { throw new Error('boom'); }, agent: AGENT }), undefined);
});

test('readGoal 是只读的：整个过程只调用 goals.get，不调用任何写方法', () => {
  const service = makeService({ id: 'g-1', phase: 'active', objective: 'x' });
  readGoal({ getService: () => service, agent: AGENT });
  assert.deepEqual(Object.keys(service).sort(), ['calls', 'get']);
});

// ------------------------------------------------------------ renderGoalLine ---

test('renderGoalLine：一行说清目标、阶段与轮次', () => {
  const line = renderGoalLine({ objective: '把导出功能做完', phase: 'active', roundsStarted: 2, maxGoalRounds: 20 });
  assert.equal(line, '目标：把导出功能做完（active，第 2/20 轮）');
  // 没有上限时只写当前轮。
  assert.equal(
    renderGoalLine({ objective: 'x', phase: 'active', roundsStarted: 1, maxGoalRounds: null }),
    '目标：x（active，第 1 轮）',
  );
  assert.equal(renderGoalLine(undefined), '');
  assert.equal(renderGoalLine(null), '');
});

// --------------------------------------------------------- goalSuggestions ---

test('goalSuggestions：连续 3 轮无进展 → 建议标 blocked', () => {
  const suggestions = goalSuggestions({
    goal: { id: 'g-1', phase: 'active', objective: 'x' },
    tasks: [makeTask()],
    monitor: { unchangedRounds: 3 },
  });
  const stalled = suggestions.find((entry) => entry.code === 'goal-progress-stalled');
  assert.ok(stalled !== undefined);
  assert.ok(stalled.detail.includes('update_goal'), stalled.detail);
});

test('goalSuggestions：全部任务完成且证据齐 → 建议标 complete', () => {
  const suggestions = goalSuggestions({
    goal: { id: 'g-1', phase: 'active', objective: 'x' },
    tasks: [makeTask(), makeTask({ id: 't-2', state: 'cancelled' })],
    monitor: { unchangedRounds: 0 },
  });
  const completable = suggestions.find((entry) => entry.code === 'goal-completable');
  assert.ok(completable !== undefined);
  assert.ok(completable.detail.includes('complete'), completable.detail);
});

test('goalSuggestions：goal 不是 active / 没有 goal / 有未完成任务 → 不给建议', () => {
  assert.deepEqual(goalSuggestions({ goal: undefined, tasks: [makeTask()] }), []);
  assert.deepEqual(goalSuggestions({ goal: { phase: 'blocked' }, tasks: [makeTask()], monitor: { unchangedRounds: 9 } }), []);
  assert.deepEqual(goalSuggestions({ goal: { phase: 'active' }, tasks: [makeTask({ state: 'working' })], monitor: {} }), []);
});

// ---------------------------------------------------------- nextGoalMonitor ---

test('nextGoalMonitor：rounds 只增，signature 不变则 unchangedRounds+1', () => {
  const tasks = [makeTask({ id: 't-1', state: 'working' })];
  const first = nextGoalMonitor({ monitor: undefined, goal: { id: 'g-1', revision: 1 }, tasks, now: 1000 });
  assert.equal(first.goalId, 'g-1');
  assert.equal(first.rounds, 1);
  assert.equal(first.unchangedRounds, 0);
  assert.equal(first.at, 1000);
  assert.equal(typeof first.signature, 'string');

  const second = nextGoalMonitor({ monitor: first, goal: { id: 'g-1', revision: 1 }, tasks, now: 2000 });
  assert.equal(second.rounds, 2);
  assert.equal(second.unchangedRounds, 1);
  assert.equal(second.signature, first.signature);

  const third = nextGoalMonitor({ monitor: second, goal: { id: 'g-1', revision: 1 }, tasks, now: 3000 });
  assert.equal(third.rounds, 3);
  assert.equal(third.unchangedRounds, 2);
});

test('nextGoalMonitor：任务状态变化 → unchangedRounds 清零', () => {
  const before = nextGoalMonitor({ monitor: undefined, goal: { id: 'g-1' }, tasks: [makeTask({ state: 'working' })], now: 1 });
  const unchanged = nextGoalMonitor({ monitor: before, goal: { id: 'g-1' }, tasks: [makeTask({ state: 'working' })], now: 2 });
  assert.equal(unchanged.unchangedRounds, 1);
  const changed = nextGoalMonitor({ monitor: unchanged, goal: { id: 'g-1' }, tasks: [makeTask({ state: 'done' })], now: 3 });
  assert.equal(changed.unchangedRounds, 0);
});

test('nextGoalMonitor：换了一个 goal → 监视器重置（不把旧目标的轮数带过去）', () => {
  const previous = { goalId: 'g-1', revision: 1, rounds: 9, signature: 'x', unchangedRounds: 5, at: 1 };
  const monitor = nextGoalMonitor({ monitor: previous, goal: { id: 'g-2' }, tasks: [], now: 2 });
  assert.equal(monitor.goalId, 'g-2');
  assert.equal(monitor.unchangedRounds, 0);
  assert.equal(monitor.rounds, 10, 'rounds 是"看了多少轮"，继续累加');
});

test('nextGoalMonitor：读不到 goal → goalId null，rounds 继续累加', () => {
  const monitor = nextGoalMonitor({ monitor: { goalId: 'g-1', rounds: 4, unchangedRounds: 2, signature: 's' }, goal: undefined, tasks: [], now: 7 });
  assert.equal(monitor.goalId, null);
  assert.equal(monitor.unchangedRounds, 0);
  assert.equal(monitor.rounds, 5);
});

test('nextGoalMonitor：签名与顺序无关（任务数组顺序变化不算"有进展"）', () => {
  const a = [makeTask({ id: 't-1', state: 'working' }), makeTask({ id: 't-2', state: 'queued' })];
  const b = [makeTask({ id: 't-2', state: 'queued' }), makeTask({ id: 't-1', state: 'working' })];
  const first = nextGoalMonitor({ monitor: undefined, goal: { id: 'g-1' }, tasks: a, now: 1 });
  const second = nextGoalMonitor({ monitor: first, goal: { id: 'g-1' }, tasks: b, now: 2 });
  assert.equal(second.signature, first.signature);
  assert.equal(second.unchangedRounds, 1);
});
