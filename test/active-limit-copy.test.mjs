/**
 * 1.84.0：协议文本里**不再写死「活跃任务上限 = 4」**。
 *
 * 用户现场（session-6ea5019d，小组长会话）：
 *
 * > 现在按恢复指引：新建小组长接管。考虑活跃任务上限 4，我先合并：
 *
 * 但 1.87.2 起 `maxActiveTasks` 默认是 **6**（1.68.0~1.87.1 是 8），账本硬上限 `MAX_ACTIVE_TASKS` 是 **100**，
 * 且 `0` = 不限。真正的问题是：**协议的「同区域串行」那条一直写着"默认 4"**，
 * 而这段协议**对小组长也渲染**（实测 `renderCommanderSection({ delegated: true })` 与
 * 指挥官逐字相同、都是 19778 字符）——于是小组长按"上限 4"自己合并任务，
 * 与真实配置（6 / 0=不限）不符。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { renderCommanderSection } from '../lib/protocol.js';
import { readMaxActiveTasks } from '../lib/config.js';

test('1.84.0：协议不再把「活跃任务上限」写成 4', () => {
  const text = renderCommanderSection({});
  // 注意：`maxFanoutPerLead` 的默认 **4** 是另一件事（一位小组长扇出几个子智能体），
  // 断言只针对"同时在跑的任务数"这句，避免误伤。
  const index = text.indexOf('同时在跑的任务');
  assert.ok(index >= 0, '协议里应有这句');
  const sentence = text.slice(index, index + 200);
  assert.ok(!sentence.includes('默认 4'), `不应把活跃任务上限写成 4：${sentence}`);
  assert.ok(!sentence.includes('上限 4'), `不应把活跃任务上限写成 4：${sentence}`);
});

test('1.92.0：协议说明配置项名、真实默认值 8、以及 0=不限', () => {
  const text = renderCommanderSection({});
  assert.ok(text.includes('maxActiveTasks'), text.slice(0, 200));
  const index = text.indexOf('同时在跑的任务');
  assert.ok(index >= 0, '协议里应有这句');
  const sentence = text.slice(index, index + 200);
  assert.ok(sentence.includes('默认 8'), `应说明真实默认值 8：${sentence}`);
  assert.ok(sentence.includes('0 = 不限'), '应说明 0 表示不限');
});

test('1.84.0：协议要求"看门禁拒因取当前生效值"，而不是凭默认值猜', () => {
  const text = renderCommanderSection({});
  assert.ok(text.includes('当前生效值'), '否则模型会拿默认值当事实');
});

test('1.84.0：小组长拿到的协议与指挥官一致（所以这条文案对两层都生效）', () => {
  const leader = renderCommanderSection({ delegated: true });
  const commander = renderCommanderSection({});
  assert.equal(leader, commander, '两层渲染应逐字相同——这正是当初误导读到的原因');
  const index = leader.indexOf('同时在跑的任务');
  assert.ok(index >= 0);
  assert.ok(!leader.slice(index, index + 200).includes('默认 4'), '小组长看到的也不能是 4');
});

test('1.92.0：readMaxActiveTasks 的缺省回退是 8，0 表示不限', () => {
  assert.equal(readMaxActiveTasks(undefined), 8);
  assert.equal(readMaxActiveTasks(0), 0);
  assert.equal(readMaxActiveTasks(4), 4, '显式配置仍然生效（用户想收紧时可以写 4）');
});
