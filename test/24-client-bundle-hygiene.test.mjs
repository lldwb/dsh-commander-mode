/**
 * **手写 client bundle 的卫生门禁** + **清单无 BOM** 检查。
 *
 * ## 为什么（2026-12-10 现场）
 *
 * 1. 清单被 PowerShell 的 `Set-Content -Encoding utf8` 写进了 **UTF-8 BOM**：`package.json`
 *    首字节 `EF BB BF`，发版门禁报 `manifest-unreadable: Unexpected token '﻿'`——
 *    文件"看起来正常"，只是首字节多了 3 个字节。
 * 2. 看板最初写成 hooks 风格（`useState`/`useEffect`），而本插件 `client.js` 只
 *    `require('react/jsx-runtime')`。**hooks 来自 `react` 包**，不 require 它渲染时就会抛，
 *    而且只在浏览器里报——单测与 `node --check` 都看不见。
 * 3. `sidebar.panellist` 的 `id` 与 `main` 的 `key` 必须同值，否则点击左栏不切面板，**且不报错**。
 *
 * ⚠️ 一条**被修正的错误认知**（写在这里防止后人再踩）：
 * 工作区里流传过"手写 bundle 没有 `react` 本体"。实测**不成立**——`dsh-session-enhance`
 * 就 `require('react')` 并在真实界面正常工作（`react` 在宿主**平台 seed 表**里）。
 * 正确的规则是：**要用 hooks 就必须显式 `require('react')`**，而只 require jsx-runtime
 * 的 bundle 不能用 hooks。devkit 的 `check-client-bundle.mjs` 按这条判定。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

/** 读仓库根下的文本文件。 */
function readRepoFile(relative) {
  return fs.readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');
}

/** 读仓库根下的二进制。 */
function readRepoBytes(relative) {
  return fs.readFileSync(new URL(`../${relative}`, import.meta.url));
}

/** 剥掉注释（保留行号），避免把注释里的示例当代码。 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^([^'"\n]*?)\/\/.*$/gmu, (line, head) => head + ' '.repeat(Math.max(0, line.length - head.length)));
}

// ------------------------------------------------------------ 手写 bundle ---

test('client.js 只 require 平台 seed 表里的说明符', () => {
  const source = stripComments(readRepoFile('client.js'));
  const allowed = new Set(['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives']);
  const used = [...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/gu)].map((match) => match[1]);
  const bad = [...new Set(used)].filter((name) => !allowed.has(name) && /^[\x20-\x7e]+$/u.test(name));
  assert.deepEqual(bad, [], `client.js 里有解析不到的 require：${bad.join(', ')}`);
});

test('client.js 用了 hooks 就必须 require(react)（否则渲染时才抛）', () => {
  const source = stripComments(readRepoFile('client.js'));
  const usesHooks = /\b(useState|useEffect|useCallback|useMemo|useRef)\s*\(/u.test(source)
    || /React\.(useState|useEffect|useCallback|useMemo|useRef)\s*\(/u.test(source);
  const requiresReact = /require\(\s*['"]react['"]\s*\)/u.test(source);
  if (usesHooks) {
    assert.equal(requiresReact, true, '用了 hooks 却没 require(react)：只在浏览器里抛，单测看不见');
  }
  // 本插件当前是 props 驱动（槽位 inject 的 hooks），不该出现 hooks 调用。
  assert.equal(usesHooks, false, '本插件看板是 props 驱动（槽位 inject），不应直接调 hooks');
});

test('看板两个槽位必须用同一个 id（否则点左栏不切面板，且不报错）', () => {
  const source = readRepoFile('client.js');
  assert.match(source, /id:\s*BOARD_ID/u, 'sidebar.panellist 必须用 BOARD_ID');
  assert.match(source, /key:\s*BOARD_ID/u, 'main 必须用同一个 BOARD_ID');
  const idMatch = /const BOARD_ID = '([^']+)';/u.exec(source);
  assert.ok(idMatch !== null);
  assert.equal(idMatch[1], 'commander-board');
});

test('看板不得依赖插件侧猜工作区（必须用面板的 useWorkspaces）', () => {
  const source = readRepoFile('client.js');
  assert.match(source, /props\.useWorkspaces/u, '面板必须从槽位标准 props 取工作区');
  assert.match(source, /actions\.setWorkspace\(workspaceFromSlot\)/u, '面板必须把工作区报给控制器');
});

// ------------------------------------------------------------ 清单 BOM ---

test('package.json 与 locale/*.json 不得有 UTF-8 BOM（会让清单解析失败）', () => {
  const files = ['package.json', 'locale/zh.json', 'locale/en.json'];
  for (const file of files) {
    const bytes = readRepoBytes(file);
    const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    assert.equal(hasBom, false, `${file} 带 UTF-8 BOM：发版门禁会报 manifest-unreadable（用 write 工具或 Node 脚本改文件，别用 PowerShell 重定向）`);
  }
});

test('所有 JSON 清单都能解析（BOM/尾逗号这类问题一次抓干净）', () => {
  for (const file of ['package.json', 'locale/zh.json', 'locale/en.json']) {
    assert.doesNotThrow(() => JSON.parse(readRepoFile(file)), `${file} 不是合法 JSON`);
  }
});

// ------------------------------------------------------------ 版本与清单 ---

test('版本号是合法 semver 且与 CHANGELOG 顶部一致', () => {
  const pkg = JSON.parse(readRepoFile('package.json'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/u, `版本号不是三段式：${pkg.version}`);
  const changelog = readRepoFile('CHANGELOG.md');
  const first = /^## (\d+\.\d+\.\d+)/mu.exec(changelog);
  assert.ok(first !== null, 'CHANGELOG 顶部必须有一条 `## x.y.z`');
  assert.equal(first[1], pkg.version, 'CHANGELOG 顶部版本必须等于 package.json.version（改了就升版并写一条）');
});
