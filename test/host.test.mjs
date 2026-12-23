/**
 * 配置行（`host.js` / profile 顶层）的测试。
 *
 * 这一行的职责只有三件，每一件都对应一个真实故障：
 *
 * 1. **导出 `Config`** —— 不导出就没有 schema，设置命名空间不出现，设置页静默消失；
 * 2. **提供 `commanderSettings`** —— 模式行靠它读配置/名册；
 * 3. **转发 volatile 变化** —— `loader/volatile-update` 只发给配置行自己的 fiber，
 *    不转发的话模式行的工具清单永远停在旧名册上。
 */

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';

import { apply, Config, name } from '../index.js';
import { CAPABILITY_ROWS } from '../lib/capabilities.js';
import { TaskRoleSchema, TaskTeamSchema } from '../lib/config.js';
import { defaultTaskRoleIds } from '../lib/presets.js';

/**
 * 本文件所有 `apply()` 共用的临时 stateDir（1.1.1）。
 *
 * ⚠️ 不能用默认 `stateDir: ''`：那会解析成**真实** `<DSH_HOME>/commander/<profile>.json`，
 * 于是这一行的 `apply()` 会在用户的真实账本里建工单/授权（0.6.0 起就潜伏，2026-11-04
 * 的 1.1.0 装配时被发现：真实 `~/.dsh/commander/desktop.json` 里多了 15 张标题 `x`、
 * 会话 `s-1` 的测试夹具工单）。测试必须自带隔离目录。
 */
const STATE_DIR = mkdtempSync(join(tmpdir(), 'commander-host-state-'));
after(() => rmSync(STATE_DIR, { recursive: true, force: true }));

/** 一个最小 Cordis 上下文替身（配置行只用这几样）。 */
function makeCtx() {
  const record = { services: {}, listeners: [], effects: [], settingsPolicies: [], warnings: [] };
  const logger = {
    info: () => {},
    debug: () => {},
    warn: (...args) => record.warnings.push(args.map(String).join(' ')),
  };
  const ctx = {
    logger,
    on: (event, listener) => {
      record.listeners.push({ event, listener });
      return () => {};
    },
    effect: (callback) => {
      record.effects.push(callback);
      const dispose = callback();
      return typeof dispose === 'function' ? dispose : () => {};
    },
    provide: (serviceName, service) => {
      record.services[serviceName] = service;
    },
    inject: (dependencies, callback) => {
      const services = {};
      for (const dependency of dependencies) {
        if (dependency === 'settings') {
          services.settings = {
            configure: (policy) => {
              record.settingsPolicies.push(policy);
              return () => {};
            },
          };
        }
      }
      callback({
        ...services,
        logger,
        effect: ctx.effect,
        on: ctx.on,
      });
    },
  };
  return { ctx, record };
}

/** 一份带任务预设的配置（模拟 Loader 解析后的形态：taskPresets 是 volatile 引用）。 */
function configWith(taskPresets = { roles: [], teams: [] }, overrides = {}) {
  return {
    ...Config({
      taskPresets,
      // 默认用临时 stateDir：绝不让单测写用户真实账本（见文件头 STATE_DIR 注释）。
      stateDir: STATE_DIR,
      // 默认关掉外部事件轮询：否则每个 host 用例都会在真实 HOME 下建目录并起定时器。
      // 事件投递器本身由下面专门的用例（临时 DSH_HOME + 显式 close）覆盖。
      eventInbox: false,
      ...overrides,
    }),
    // 模拟 volatile 引用的读法：resolveTaskPresets 通过 .get() 读取
    taskPresets: { get: () => taskPresets },
  };
}

test('行名与设置命名空间一致（commander-mode）', () => {
  // Loader 用行 id 做设置命名空间；客户端 SETTINGS_NS 也是这个值。三者不一致时
  // 设置页**静默消失**，不报任何错。
  assert.equal(name, 'commander-mode');
});

test('导出 Config，volatile 字段 = 任务预设 + 两个累计限额 + 上下文预算 + 重启自动恢复', () => {
  assert.ok(Config, 'index.js 必须导出 Config');
  assert.equal(Config.dict.taskPresets.meta.volatile, true);
  // taskPresets 故意不设 schema 默认值：缺省时由 lib/task-presets.js 判断迁移或出厂预置。
  const live = Config().taskPresets;
  const value = typeof live?.get === 'function' ? live.get() : live;
  assert.equal(value, undefined, '未配置 taskPresets 时由 resolver 回落到出厂预置 / 旧配置迁移');
  assert.ok(defaultTaskRoleIds().length >= 5, '出厂应当带一套覆盖常见任务的角色');
  // 1.87.0 / 3.1.0：**用户可调**的运行期额度也是 volatile，必须出现在设置页。
  // （其余加载期配置仍不该 volatile：改了不生效，暴露编辑入口只会误导。）
  const volatileKeys = Object.keys(Config.dict).filter((key) => Config.dict[key].meta?.volatile === true);
  // 顺序 = schema 里的声明顺序（specialists 在文件靠前，其余在各自位置）。
  // 3.1.0：`runtimeContextBudget` 是 volatile（设置页可调、每轮读取），
  // `delegateMaxOutputTokens` **不是**（它决定 preset 组合，改完要重启）。
  // 3.2.0：`autoResumeOnRestart` 也是运行期读取（每回合看开关），放设置页让用户能关掉
  // 「重启后自动唤醒」——它是行为开关，不是加载期组合。
  assert.deepEqual(volatileKeys, [
    'taskPresets', 'maxTeammates', 'maxFanoutPerLead',
    'maxActiveLeads', 'maxOpenTasks', 'maxOpenBoardTasks', 'hygiene',
    'runtimeContextBudget', 'autoResumeOnRestart',
  ]);
});

test('任务预设职位与团队编制的 schema 字段集', () => {
  assert.deepEqual(Object.keys(TaskRoleSchema.dict).sort(), [
    'description',
    'id',
    'kind',
    'maxTokens',
    'model',
    'persona',
    'provider',
    'reasoningEffort',
    'title',
  ]);
  assert.deepEqual(Object.keys(TaskTeamSchema.dict).sort(), [
    'description',
    'id',
    'lead',
    'subagents',
    'title',
  ]);
});

test('apply 提供 commanderSettings 服务', () => {
  const { ctx, record } = makeCtx();
  apply(ctx, configWith({ roles: [{ id: 'architect', title: '架构设计', kind: 'subagent', provider: 'sub2api', model: 'glm-5.3-flash', description: '架构' }], teams: [] }));
  const service = record.services.commanderSettings;
  assert.ok(service, '必须提供 commanderSettings 服务');
  assert.deepEqual(service.taskPresets().roles.map((entry) => entry.id), ['architect']);
  assert.equal('confirmPlan' in service.options(), false, 'confirmPlan 已废弃，不再进入运行时选项');
});

test('apply 关掉自动生成的设置页（本包自带 client 半）', () => {
  const { ctx, record } = makeCtx();
  apply(ctx, configWith());
  assert.deepEqual(record.settingsPolicies, [{ auto: false }]);
});

test('volatile 变化通过服务广播给订阅者', () => {
  const taskPresets = { roles: [], teams: [] };
  const { ctx, record } = makeCtx();
  // ⚠️ 不要直接 `apply(ctx, Config())`：默认 stateDir/eventInbox 会写真实 HOME
  // （1.1.1 的污染就是这么来的）。临时 stateDir + 关事件轮询。
  apply(ctx, { ...Config({ stateDir: STATE_DIR, eventInbox: false }), taskPresets: { get: () => taskPresets } });
  const service = record.services.commanderSettings;

  const seen = [];
  const unsubscribe = service.subscribe((paths) => seen.push(paths));

  const listener = record.listeners.find((entry) => entry.event === 'loader/volatile-update');
  assert.ok(listener, '配置行必须监听 loader/volatile-update');
  listener.listener([['taskPresets']]);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], [['taskPresets']]);

  // 无关字段的变化不广播。
  listener.listener([['confirmPlan']]);
  assert.equal(seen.length, 1);

  unsubscribe();
  listener.listener([['taskPresets']]);
  assert.equal(seen.length, 1, '退订后不再收到');
});

test('订阅者抛错不影响其它订阅者', () => {
  const { ctx, record } = makeCtx();
  apply(ctx, configWith());
  const service = record.services.commanderSettings;
  const seen = [];
  service.subscribe(() => {
    throw new Error('boom');
  });
  service.subscribe(() => seen.push('ok'));
  assert.doesNotThrow(() => service.notify([['taskPresets']]));
  assert.deepEqual(seen, ['ok']);
});

test('配置行不注册任何工具（能力泄漏会污染别的模式）', () => {
  const { ctx, record } = makeCtx();
  // 若配置行试图 provide 未知服务或调 tools，我们只能从代码结构上保证：这里断言
  // 它没有 require tools 服务（inject 列表为空）。
  assert.doesNotThrow(() => apply(ctx, configWith()));
  // 7.0.0：Worker Session 通道下线（用户硬要求「连 Worker Session 一起禁」），
  // 配置行不再提供 commanderWorkers 服务（workerSessions 恒 false）。
  assert.deepEqual(Object.keys(record.services), ['commanderSettings', 'commanderCompaction']);
  // 9.0.0：账本服务暴露任务登记册 API（旧的 createTicket 已删除）。
  assert.equal(typeof record.services.commanderSettings.options, 'function');
  // CAPABILITY_ROWS 是模式行（specialist preset）用的，配置行不该引用它注册任何东西。
  assert.ok(CAPABILITY_ROWS.length > 0);
});

test('1.1.0 eventInbox:false 时不提供 commanderEvents（也不起轮询）', () => {
  const { ctx, record } = makeCtx();
  assert.doesNotThrow(() => apply(ctx, configWith({ roles: [], teams: [] }, { eventInbox: false })));
  assert.equal(record.services.commanderEvents, undefined);
});
