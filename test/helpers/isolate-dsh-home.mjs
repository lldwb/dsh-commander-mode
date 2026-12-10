/**
 * 测试进程的 **DSH_HOME 隔离**（1.99.6）。
 *
 * ## 为什么需要
 *
 * 分支额度从 1.99.6 起**落盘**（`<DSH_HOME>/commander/branch-quota.json`）。而 `node --test`
 * 里的 mock ctx 不会设 `DSH_HOME`，于是账本会读写**用户真实的** `~/.dsh/commander/`：
 *
 * - 测试读到的额度受真实会话历史影响 → 结果不稳定（本次实测：本该放行的第一个创建被拒）；
 * - 测试写入会污染真实额度 → 更糟，等于测试改了生产数据。
 *
 * 所以在**测试侧**把它隔离掉：这个模块被 import 时（副作用）把 `process.env.DSH_HOME`
 * 指向一个临时目录，进程退出时删掉。node --test 的每个测试文件是独立进程，
 * 所以只需每个文件首行 import 一次，互不影响。
 *
 * 用法（必须是该文件**第一个** import，让副作用先执行）：
 *
 * ```js
 * import './helpers/isolate-dsh-home.mjs';
 * ```
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-home-test-'));
process.env.DSH_HOME = sandbox;
process.env.DSH_PROFILE = 'test';

/** 退出时清理（best-effort：Windows 上偶发占用，失败忽略） */
process.on('exit', () => {
  try {
    fs.rmSync(sandbox, { recursive: true, force: true });
  } catch {
    // 清理失败不影响测试结果
  }
});

export const TEST_DSH_HOME = sandbox;
