#!/usr/bin/env node
// preflight.mjs —— 交前终检的「自动部分」（纯静态检查：不联网、不需要浏览器、零依赖）
// 用法：node scripts/preflight.mjs <index.html | 含 index.html 的目录> [--json]
// 检查：① zip 根目录入口 ② 外链 ③ 绝对路径 / 反斜杠 ④ 引用文件是否存在 + 大小写一致
//       ⑤ 调试残留（console.log / debugger / alert / TODO） ⑥ 危险 API（eval / new Function）
//       ⑦ 新语法提醒（?? / ?. / ??= / .at() 等） ⑧ localStorage 是否包了 try
//       ⑨ 疑似没用的函数（代码瘦身提示） ⑩ 大块 base64 资源（瘦身提示）
// 退出码：0 没有 FAIL（可以有 WARN 提示）；1 有 FAIL；2 用法错误。

import { readFileSync, statSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';

const args = process.argv.slice(2);
const json = args.includes('--json');
const target = args.find((a) => !a.startsWith('--'));
if (!target) {
  console.error('用法: node preflight.mjs <index.html | 含 index.html 的目录> [--json]');
  process.exit(2);
}

const short = (p) => {
  const r = relative(process.cwd(), p);
  return !r || r.startsWith('..') ? p : r;
};
const FAILS = [], WARNS = [], OKS = [];
const fail = (m) => FAILS.push(m);
const warn = (m) => WARNS.push(m);
const ok = (m) => OKS.push(m);

// ---------- 0. 找入口 ----------
const t = resolve(target);
if (!existsSync(t)) { console.error('找不到：' + t); process.exit(2); }
let htmlPath = null, rootDir = null;

if (statSync(t).isDirectory()) {
  rootDir = t;
  const direct = join(t, 'index.html');
  if (existsSync(direct)) {
    htmlPath = direct;
    ok('根目录直接是 index.html（zip 结构对）');
  } else {
    const sub = readdirSync(t, { withFileTypes: true }).filter((d) => d.isDirectory());
    let nested = null;
    if (sub.length === 1 && existsSync(join(t, sub[0].name, 'index.html'))) nested = join(t, sub[0].name, 'index.html');
    if (nested) {
      fail(`根目录没有 index.html，而是多层文件夹（${sub[0].name}/index.html）→ 平台会找不到入口，zip 里把 index.html 提到最外层`);
      htmlPath = nested;
    } else {
      console.error('✗ 目录里找不到 index.html：' + t);
      process.exit(1);
    }
  }
} else {
  htmlPath = t;
  rootDir = dirname(t);
  if (!/\.html?$/i.test(t)) warn('传入的不是 .html 文件，照常扫描：' + t);
}
const baseDir = dirname(htmlPath);
const html = readFileSync(htmlPath, 'utf8');
const bytes = Buffer.byteLength(html, 'utf8');

// 行号查找表
const nl = [];
for (let i = 0; i < html.length; i++) if (html.charCodeAt(i) === 10) nl.push(i);
const lineOf = (idx) => {
  let lo = 0, hi = nl.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (nl[mid] < idx) lo = mid + 1; else hi = mid; }
  return lo + 1;
};
const blank = (s) => s.replace(/[^\n]/g, ' ');
// 去掉注释后再扫（保留换行，行号不变）
const scan = html
  .replace(/<!--[\s\S]*?-->/g, blank)
  .replace(/\/\*[\s\S]*?\*\//g, blank);

// ---------- 1. 体积 ----------
if (bytes > 1048576) warn(`文件 ${(bytes / 1048576).toFixed(2)} MB（>1 MB：小游戏平台可能传不上，考虑压缩/分包）`);
else ok(`文件 ${(bytes / 1024).toFixed(1)} KB（<1 MB）`);

// ---------- 2. 外链 ----------
{
  const hits = [];
  const re = /\b(?:https?:)?\/\/[^\s"'`<>)]+/g;
  let m;
  while ((m = re.exec(scan))) {
    const u = m[0];
    if (/^https?:\/\/www\.w3\.org\//.test(u)) continue; // svg/xmlns 命名空间不算外链
    hits.push(`第 ${lineOf(m.index)} 行 ${u.slice(0, 70)}`);
  }
  if (hits.length) fail(`外链 ${hits.length} 处（平台/断网会加载失败）：\n      · ` + hits.slice(0, 5).join('\n      · ') + (hits.length > 5 ? `\n      · …还有 ${hits.length - 5} 处` : ''));
  else ok('没有外链（http/https/CDN）');
  const wss = scan.match(/\bwss?:\/\/[^\s"'`<>)]+/g) || [];
  if (wss.length) ok(`有 ${wss.length} 个 ws/wss 联机地址（外链检查已放行，确认不含凭据）`);
}

// ---------- 3/4. 引用路径：绝对路径 / 反斜杠 / 存在 / 大小写 ----------
function exactCaseExists(dir, rel) {
  // 逐段对比 readdir，大小写严格一致（Linux/平台服务器敏感）
  let cur = dir, ci = null;
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { cur = dirname(cur); continue; }
    let names;
    try { names = readdirSync(cur); } catch { return { exists: false, caseOk: false }; }
    if (names.includes(seg)) { cur = join(cur, seg); continue; }
    const alt = names.find((n) => n.toLowerCase() === seg.toLowerCase());
    if (alt) { if (ci === null) ci = { wrote: seg, disk: alt }; cur = join(cur, alt); }
    else return { exists: false, caseOk: false };
  }
  try { return { exists: statSync(cur).isFile(), caseOk: existsSync(cur) && !ci, ci }; }
  catch { return { exists: false, caseOk: false }; }
}

const refs = new Map(); // path -> first line
{
  const re = /(?:src|href|poster)\s*=\s*["']([^"']+)["']|url\(\s*["']?([^"')]+?)["']?\s*\)/g;
  let m;
  while ((m = re.exec(scan))) {
    const v = (m[1] || m[2] || '').trim();
    if (!v) continue;
    if (v.startsWith('#')) continue;
    const p = v.split(/[?#]/)[0];
    if (!p || /^(data:|https?:|wss?:|ws:|mailto:|tel:|javascript:|blob:)/i.test(p)) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(p)) continue;
    if (!refs.has(p)) refs.set(p, lineOf(m.index));
  }
  if (refs.size === 0) ok('页面没有引用外部本地文件（单文件自包含）');
  for (const [p, ln] of refs) {
    if (/^[A-Za-z]:[\\/]|^file:/i.test(p)) { fail(`第 ${ln} 行 绝对/本机路径：${p}`); continue; }
    if (p.startsWith('\\')) { fail(`第 ${ln} 行 反斜杠开头的路径：${p}`); continue; }
    if (/^\/[^/]/.test(p)) { fail(`第 ${ln} 行 绝对路径（以 / 开头，上传后会 404）：${p}`); continue; }
    if (p.includes('\\')) { fail(`第 ${ln} 行 反斜杠路径（换成 /）：${p}`); continue; }
    const r = exactCaseExists(baseDir, p);
    if (!r.exists) fail(`第 ${ln} 行 引用的文件不存在：${p}`);
    else if (r.ci) fail(`第 ${ln} 行 大小写不一致：写的 ${r.ci.wrote}，磁盘是 ${r.ci.disk}（服务器区分大小写，会 404）`);
  }
  if (refs.size && !FAILS.some((f) => /引用|路径/.test(f))) ok(`本地引用 ${refs.size} 个：都存在、大小写一致、都是相对路径`);
}

// ---------- 5. 调试残留 ----------
{
  const pats = [
    [/\bdebugger\b/g, 'debugger'],
    [/\bconsole\.(log|debug)\s*\(/g, 'console.log'],
    [/\balert\s*\(/g, 'alert()'],
    [/\bprompt\s*\(/g, 'prompt()'],
    [/\bconfirm\s*\(/g, 'confirm()'],
    [/TODO|FIXME|待补|占位/g, 'TODO/待补'],
  ];
  const hits = [];
  for (const [re, name] of pats) {
    let m;
    while ((m = re.exec(scan))) hits.push(`第 ${lineOf(m.index)} 行 ${name}`);
  }
  if (hits.length) warn(`调试残留 ${hits.length} 处（交前清掉）：\n      · ` + hits.slice(0, 6).join('\n      · ') + (hits.length > 6 ? `\n      · …还有 ${hits.length - 6} 处` : ''));
  else ok('没有调试残留（console.log / debugger / alert / TODO）');
}

// ---------- 6. 危险 API ----------
{
  const hits = [];
  for (const re of [/\beval\s*\(/g, /\bnew\s+Function\s*\(/g]) {
    let m;
    while ((m = re.exec(scan))) hits.push(`第 ${lineOf(m.index)} 行 ${m[0].trim()}`);
  }
  if (hits.length) warn(`eval / new Function ${hits.length} 处（微信/抖音小游戏会拒；Web 端也建议去掉）：` + hits.slice(0, 4).join('；'));
  else ok('没有 eval / new Function');
}

// ---------- 7. 新语法提醒 ----------
{
  const pats = [
    [/\?\?=/g, '??='],
    [/\|\|=/g, '||='],
    [/&&=/g, '&&='],
    [/\bstatic\s*\{/g, 'static {} 块'],
    [/\.at\s*\(/g, '.at()'],
    [/\?\?/g, '??'],
    [/\?\./g, '?.'],
  ];
  const found = new Map();
  for (const [re, name] of pats) {
    const m = scan.match(re);
    if (m && !found.has(name)) found.set(name, lineOf(scan.search(re)));
  }
  if (found.size) warn('新语法（ES2020+，老 WebView / 部分平台可能不认，目标 ES2019 的话改掉）：' + [...found.keys()].join(' '));
  else ok('没有 ES2020+ 新语法（?? / ?. / ??= 等）');
}

// ---------- 8. localStorage 兜底 ----------
{
  const n = (scan.match(/\blocalStorage\b/g) || []).length;
  if (n === 0) ok('没用到 localStorage');
  else {
    const hasTry = /\btry\s*\{/.test(scan);
    if (hasTry) ok(`localStorage ${n} 处，页面里有 try（确认读写都包住了）`);
    else warn(`localStorage ${n} 处，但整页没有 try —— 隐私模式 / 沙箱 iframe 会直接抛异常中断初始化，包 try-catch + 默认值`);
  }
}

// ---------- 9. 疑似没用的函数（瘦身提示） ----------
{
  const re = /(?:^|[^\w$.#])(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>))/g;
  const names = new Set();
  let m;
  while ((m = re.exec(scan))) { const n = m[1] || m[2]; if (n) names.add(n); }
  const unused = [];
  for (const n of names) {
    const c = (scan.match(new RegExp('\\b' + n.replace(/\$/g, '\\$') + '\\b', 'g')) || []).length;
    if (c === 1) unused.push(n);
  }
  if (unused.length) warn(`疑似没用的函数 ${unused.length} 个（人工确认后再删）：${unused.slice(0, 10).join(', ')}${unused.length > 10 ? ' …' : ''}`);
  else ok(`定义了 ${names.size} 个函数，没发现只用一次定义的（疑似无用）函数`);
}

// ---------- 10. 大块 base64 ----------
{
  const re = /data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)/g;
  let m, total = 0;
  const list = [];
  while ((m = re.exec(html))) { const len = m[2].length; total += len; list.push([m[1], len]); }
  if (list.length) {
    list.sort((a, b) => b[1] - a[1]);
    const top = list.slice(0, 3).map(([tp, l]) => `${tp} ${(l / 1024).toFixed(0)}KB`).join(' · ');
    const line = `内联资源 ${list.length} 块 / 共 ${(total / 1024).toFixed(0)} KB（最大：${top}）`;
    if (total > 300 * 1024) warn(line + ' —— 占体积大头，瘦身时优先压图/换格式');
    else ok(line);
  }
}

// ---------- 输出 ----------
const result = {
  file: htmlPath,
  bytes,
  fails: FAILS,
  warns: WARNS,
  oks: OKS,
  pass: FAILS.length === 0,
};

if (json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`\n▶ 交前终检（自动部分）· ${short(htmlPath)} · ${(bytes / 1024).toFixed(1)} KB`);
  for (const s of OKS) console.log('  ✓ ' + s);
  for (const s of WARNS) console.log('  ! ' + s);
  for (const s of FAILS) console.log('  ✗ ' + s);
  console.log('');
  if (FAILS.length === 0) {
    console.log(`PREFLIGHT OK · ${OKS.length} 项通过 · ${WARNS.length} 条提示（人工确认）`);
  } else {
    console.log(`PREFLIGHT FAIL · ${FAILS.length} 项失败 · ${WARNS.length} 条提示 · 修完重跑`);
  }
  console.log('下一步：node scripts/check_html.mjs ' + short(htmlPath) + '  →  node scripts/smoke_template.mjs ' + short(htmlPath) + ' shots/');
  console.log('静态预检替代不了真验：还要按 references/19 去平台前台真打开一次。\n');
}
process.exit(FAILS.length ? 1 : 0);
