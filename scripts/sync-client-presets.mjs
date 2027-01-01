#!/usr/bin/env node
/**
 * 把 Host `lib/presets.js` 的 `DEFAULT_TASK_PRESETS` 同步进 `client.js` 的内嵌副本。
 *
 * 背景（5.8.2）：`client.js` 的注释一直写着「脚本注入，禁止手改」，但仓库里
 * 并没有这个脚本；每次改任务预设只能在 lib/presets.js 与 client.js 两处手工同步，
 * 容易把 JSON 写成双层大括号或格式漂移。这里把「唯一来源 + 可执行同步 + 可检查」
 * 补齐：
 *   - 默认运行：把 lib/presets.js 的 DEFAULT_TASK_PRESETS 写进 client.js 的
 *     `const DEFAULT_TASK_PRESETS = Object.freeze(...)` 块；
 *   - `--check`：只检查是否一致，不一致时退出码 1 并打印修复命令（供测试/CI 当门禁）。
 *
 * 用法：
 *   node scripts/sync-client-presets.mjs            # 同步写入
 *   node scripts/sync-client-presets.mjs --check    # 只检查（漂移则退出 1）
 *
 * @module dsh-commander-mode/scripts/sync-client-presets
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { DEFAULT_TASK_PRESETS } from '../lib/presets.js';

const CLIENT_PATH = fileURLToPath(new URL('../client.js', import.meta.url));
const COMMENT_PREFIX = '    // 与 Host `lib/presets.js` 的 DEFAULT_TASK_PRESETS 逐项同值';
const CANONICAL_COMMENT = '    // 与 Host `lib/presets.js` 的 DEFAULT_TASK_PRESETS 逐项同值（由 scripts/sync-client-presets.mjs 生成，禁止手改；改动 lib/presets.js 后运行 npm run sync:presets）。';
const DECL_PREFIX = '    const DEFAULT_TASK_PRESETS = Object.freeze(';
const BLOCK_END = '\n});\n';

/**
 * 生成与当前 `DEFAULT_TASK_PRESETS` 同值的 client.js 源码。
 * @param {string} source - 当前 client.js 源码。
 * @returns {string} 同步后的源码。
 */
export function buildSyncedSource(source) {
  const start = source.indexOf(COMMENT_PREFIX);
  if (start < 0) throw new Error('client.js 缺少 DEFAULT_TASK_PRESETS 注入注释标记');
  const declIndex = source.indexOf(DECL_PREFIX, start);
  if (declIndex < 0) throw new Error('client.js 缺少 DEFAULT_TASK_PRESETS = Object.freeze( 声明');
  const endIndex = source.indexOf(BLOCK_END, declIndex);
  if (endIndex < 0) throw new Error('client.js 缺少 DEFAULT_TASK_PRESETS 块结束的 });');
  const json = JSON.stringify(DEFAULT_TASK_PRESETS, null, 2);
  const replacement = `${CANONICAL_COMMENT}\n${DECL_PREFIX}${json});`;
  const next = source.slice(0, start) + replacement + source.slice(endIndex + BLOCK_END.length - 1);
  if (!next.includes('const ITEM_ARTWORK_ID')) throw new Error('同步后 client.js 结构校验失败（缺少 ITEM_ARTWORK_ID）');
  return next;
}

/** CLI 主流程。 */
export function main(argv = process.argv.slice(2)) {
  const checkOnly = argv.includes('--check');
  const source = fs.readFileSync(CLIENT_PATH, 'utf8');
  const next = buildSyncedSource(source);
  const inSync = next === source;
  if (checkOnly) {
    if (inSync) {
      console.log('✓ client.js 默认任务预设与 lib/presets.js 一致（--check 通过）');
      return 0;
    }
    console.error('✗ client.js 默认任务预设与 lib/presets.js 不一致；请运行 `node scripts/sync-client-presets.mjs` 重新生成。');
    return 1;
  }
  if (inSync) {
    console.log('✓ client.js 默认任务预设已是最新，无需写入');
    return 0;
  }
  fs.writeFileSync(CLIENT_PATH, next, 'utf8');
  console.log(`✓ 已同步 client.js 默认任务预设（${source.length} → ${next.length} 字符）`);
  return 0;
}

const isDirectRun = process.argv[1] !== undefined
  && fileURLToPath(import.meta.url) === (await import('node:fs')).realpathSync(process.argv[1]);
if (isDirectRun) {
  process.exitCode = main();
}
