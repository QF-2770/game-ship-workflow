#!/usr/bin/env node
// check_html.mjs — 抽取 HTML 里所有内联 <script> 并逐个 node --check（3 秒发现补丁打崩的语法）
// 用法：node scripts/check_html.mjs index.html
// 退出码：0 全过；1 有语法错误。

import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const file = process.argv[2];
if (!file) { console.error('用法: node check_html.mjs <index.html>'); process.exit(2); }

const html = readFileSync(file, 'utf8');
const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const dir = mkdtempSync(join(tmpdir(), 'htmlcheck-'));
let n = 0, total = 0, bad = 0;
let m;
while ((m = re.exec(html))) {
  const attrs = m[1] || '';
  const code = m[2] || '';
  if (/\bsrc\s*=/.test(attrs)) continue;                       // 外链脚本不查
  if (/type\s*=\s*["'](application\/json|text\/template|text\/html)["']/i.test(attrs)) continue;
  if (!code.trim()) continue;
  n++;
  const isModule = /type\s*=\s*["']module["']/i.test(attrs);
  const f = join(dir, `inline_${n}.${isModule ? 'mjs' : 'js'}`);
  writeFileSync(f, code, 'utf8');
  total += code.length;
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) {
    bad++;
    const msg = (r.stderr || '').split('\n').slice(0, 8).join('\n');
    console.error(`✗ 第 ${n} 段 <script> 语法错误（${code.length} 字符）：\n${msg}`);
  }
}
rmSync(dir, { recursive: true, force: true });

// 顺手检查一下：文件里不能有未闭合的 <script> 标记
const opens = (html.match(/<script\b/gi) || []).length;
const closes = (html.match(/<\/script\s*>/gi) || []).length;
if (opens !== closes) { bad++; console.error(`✗ <script> 开闭标签数量不一致: ${opens} vs ${closes}`); }

if (n === 0) { console.error('没找到内联 <script>'); process.exit(1); }
const sizeMB = (Buffer.byteLength(html, 'utf8') / 1048576).toFixed(2);
if (bad === 0) {
  console.log(`OK  ${n} 段内联脚本语法通过 · 脚本共 ${total.toLocaleString()} 字符 · 文件 ${sizeMB} MB`);
  process.exit(0);
} else {
  console.error(`FAIL  ${bad} 处问题（共 ${n} 段脚本）`);
  process.exit(1);
}
