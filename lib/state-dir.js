/**
 * 指挥者模式的**状态目录**解析（3.0.0）。
 *
 * ## 为什么单独抽成一个模块
 *
 * 3.0.0 删掉了自建的任务登记册（`lib/ledger*.js`），但**状态目录的路径语义必须原样保留**：
 * 分支额度账本（`branch-ledger.json`）与外部事件队列（`events/`）都落在这个目录里，
 * 换路径等于让用户已累计的分支额度与排队中的事件「消失」。
 *
 * 所以路径规则从 `lib/ledger.js` 原样搬到这里（唯一事实源），消费方只剩两个：
 *
 * - `lib/branch-ledger.js` 的落盘路径（`agent.js` 里拼 `branch-ledger.json`）；
 * - `lib/events.js` 的外部事件队列目录（`<dir>/events`）。
 *
 * ## 路径语义（与 9.x 的账本路径逐字兼容）
 *
 * | `stateDir` 配置 | 解析结果 |
 * |---|---|
 * | 空 | `<DSH_HOME>/commander/<profile>.json`（取其 `dirname` = `<DSH_HOME>/commander`） |
 * | 目录 | `<stateDir>/ledger.json`（取其 `dirname` = `<stateDir>`） |
 * | 以 `.json` 结尾 | 该文件本身（取其 `dirname` = 该文件所在目录） |
 * | 相对路径 | 相对 `<DSH_HOME>` 解析，再按前两行判 |
 *
 * `DSH_HOME` 缺省是 `~/.dsh`；`DSH_PROFILE` 缺省是 `default`。
 *
 * @module dsh-commander-mode/lib/state-dir
 */

import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

/** 状态目录里保留的历史文件名（9.x 的账本文件，3.0.0 起只用于定位目录）。 */
const LEGACY_FILE_NAME = 'ledger.json';

/**
 * 把 profile 名清洗成一个安全的路径段。
 *
 * @param {unknown} profile - 原始 profile 名。
 * @returns {string} 安全路径段（空串回落到 `default`）。
 */
function safeSegment(profile) {
  const text = typeof profile === 'string' ? profile.trim() : '';
  if (text === '') return 'default';
  const cleaned = text.replace(/[^A-Za-z0-9._-]+/gu, '-').replace(/^[.-]+/u, '').slice(0, 64);
  return cleaned === '' ? 'default' : cleaned;
}

/**
 * 解析状态目录。
 *
 * @param {object} [input] - 解析参数。
 * @param {string} [input.stateDir] - 配置里的 `stateDir`。
 * @param {NodeJS.ProcessEnv} [input.env] - 环境变量（默认 `process.env`）。
 * @param {string} [input.home] - 用户目录（默认 `os.homedir()`）。
 * @returns {string} 状态目录的绝对路径（不保证存在）。
 */
export function resolveStateDir({ stateDir, env = process.env, home = homedir() } = {}) {
  const dshHome = typeof env?.DSH_HOME === 'string' && env.DSH_HOME.trim() !== ''
    ? env.DSH_HOME
    : join(home, '.dsh');
  const profile = typeof env?.DSH_PROFILE === 'string' && env.DSH_PROFILE.trim() !== ''
    ? env.DSH_PROFILE
    : 'default';
  const base = typeof stateDir === 'string' ? stateDir.trim() : '';
  if (base === '') return join(dshHome, 'commander');
  const resolved = isAbsolute(base) ? base : join(dshHome, base);
  // `.json` 结尾视为文件（9.x 的 stateDir 允许直接指向账本文件）；否则视为目录。
  return /\.json$/i.test(resolved) ? dirname(resolved) : resolved;
}

/**
 * 解析状态目录里的某个文件。
 *
 * @param {string} name - 文件名（如 `branch-ledger.json`）。
 * @param {object} [input] - 同 {@link resolveStateDir}。
 * @returns {string} 文件的绝对路径。
 */
export function resolveStateFile(name, input) {
  return join(resolveStateDir(input), name);
}

/** 历史文件名（导出给"旧账本定位"这类诊断用；3.0.0 起不再读写它）。 */
export const STATE_DIR_LEGACY_FILE = LEGACY_FILE_NAME;
