#!/usr/bin/env node
// selftest.mjs —— 一条命令验货：静态预检 + 语法检查 + 27 条冒烟断言 + 2 张截图
// 用法：node scripts/selftest.mjs   （在任意目录运行都可以）
// 需要：Node 22+，本机有 Chrome 或 Edge（找不到时设环境变量 BROWSER_PATH）
// 退出码：0 全过；1 有失败。

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { existsSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const entry = join(root, 'examples', 'starter_2d.html');
const shotDir = join(root, 'shots');

if (!existsSync(entry)) { console.error('找不到样板: ' + entry); process.exit(2); }

console.log('▶ [1/3] 静态预检  node scripts/preflight.mjs examples/starter_2d.html');
let r = spawnSync(process.execPath, [join(here, 'preflight.mjs'), entry], { stdio: 'inherit' });
if (r.status !== 0) { console.error('\n✗ 静态预检失败'); process.exit(1); }

console.log('\n▶ [2/3] 语法检查  node scripts/check_html.mjs examples/starter_2d.html');
r = spawnSync(process.execPath, [join(here, 'check_html.mjs'), entry], { stdio: 'inherit' });
if (r.status !== 0) { console.error('\n✗ 语法检查失败'); process.exit(1); }

console.log('\n▶ [3/3] 冒烟断言  node scripts/smoke_template.mjs examples/starter_2d.html shots/');
r = spawnSync(process.execPath, [join(here, 'smoke_template.mjs'), entry, shotDir], { stdio: 'inherit' });
if (r.status !== 0) { console.error('\n✗ 冒烟失败'); process.exit(1); }

console.log('\n==================================================');
console.log(' SELFTEST ALL PASS · 预检 OK · 语法 OK · 冒烟全过 · 截图在 shots/');
console.log('==================================================');
process.exit(0);
