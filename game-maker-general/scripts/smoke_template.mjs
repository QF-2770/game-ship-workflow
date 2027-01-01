// smoke_template.mjs — 通用冒烟模板（默认对着 ../examples/starter_2d.html 跑）
//
// 用法：node scripts/smoke_template.mjs [index.html] [截图输出目录]
// 退出码：0 全过；1 有失败。
//
// 契约（任何单文件游戏都能照这个抄）：
//   页面暴露 window.__READY（初始化完 = true）、window.__FAIL（出错写字符串）
//   以及 window.__G 调试钩子：state() / start() / reset() / pause(v) / step(n, dt) / sim(sec) /
//   setInput({}) / setAutoSpawn(b) / clearItems() / spawn(type, xf, yf) / warpPlayer(frac) / setMobile(b) / over()
//
// 换到你的游戏：保留 ① ② ⑨ ⑩（它们与玩法无关），把 ③~⑧ 换成你的玩法的断言即可。

import { Browser, sleep } from './cdp.mjs';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const file = resolve(process.argv[2] || join(here, '..', 'examples', 'starter_2d.html'));
const outDir = resolve(process.argv[3] || join(here, '..', 'shots'));
if (!existsSync(file)) { console.error('找不到文件: ' + file); process.exit(2); }
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
const url = pathToFileURL(file).href;

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
};

/* ---------- 静态检查（不开浏览器先查一遍） ---------- */
const html = readFileSync(file, 'utf8');
const sizeKB = Math.round(statSync(file).size / 1024);
ok('① 单文件体积 < 1MB', statSync(file).size < 1024 * 1024, `${sizeKB} KB`);
const extHit = (html.match(/<(?:script|link|img|audio|video|source|iframe)[^>]+(?:src|href)\s*=\s*["']https?:/i) || [])[0]
  || (html.match(/url\(\s*["']?https?:/i) || [])[0];
ok('① 无外链素材 / 外部脚本（file:// 可直接跑）', !extHit, extHit || '');

const b = new Browser();
try {
  await b.launch();
  await b.setViewport(1280, 720);
  await b.goto(url, 300);
  await b.waitFor('window.__READY === true', 30000);

  /* ---------- ② 启动健康 ---------- */
  ok('② 启动：__READY 且无 __FAIL', (await b.eval('window.__FAIL || null')) === null, String(await b.eval('window.__FAIL || ""')));
  ok('② 启动后无未捕获异常', b.exceptions.length === 0, b.exceptions.join(' | ').slice(0, 200));

  await b.eval('localStorage.clear()');
  await b.goto(url, 200);
  await b.waitFor('window.__READY === true', 30000);
  let s = await b.eval('__G.state()');
  ok('② 清档后默认：菜单 / 0 分 / 无最佳', s.mode === 'menu' && s.score === 0 && s.best === 0, JSON.stringify(s));

  /* ---------- ③ 开始一局 + 暂停推帧（测试期间先关掉随机刷怪，保证可复现） ---------- */
  s = await b.eval('(() => { __G.start(); __G.setAutoSpawn(false); __G.clearItems(); __G.pause(true); return __G.state(); })()');
  ok('③ 开始：进入 play、3 条命、0 分', s.mode === 'play' && s.lives === 3 && s.score === 0, JSON.stringify(s));

  /* ---------- ④ 输入：移动 + 边界夹住 ---------- */
  let r = await b.eval(`(() => {
    __G.warpPlayer(0.5); const x0 = __G.state().px;
    __G.setInput({ right: true }); __G.sim(0.3); __G.setInput({ right: false });
    return { x0, x1: __G.state().px };
  })()`);
  ok('④ 向右 0.3 秒：位置右移', r.x1 > r.x0 + 40, `${r.x0} → ${r.x1}`);

  r = await b.eval(`(() => {
    __G.setInput({ right: true }); __G.sim(2.5); __G.setInput({ right: false });
    const a = __G.state().px;
    __G.setInput({ left: true }); __G.sim(3.0); __G.setInput({ left: false });
    const c = __G.state().px;
    return { a, c, w: __G.state().w };
  })()`);
  ok('④ 顶到右边界被夹住（不飞出屏幕）', Math.abs(r.a - (r.w - 44)) <= 1, `px=${r.a} w=${r.w}`);
  ok('④ 顶到左边界被夹住', r.c <= 44 && r.c >= 43, `px=${r.c}`);

  /* ---------- ⑤ 接住奖励：星星 +10、宝石 +50 ---------- */
  r = await b.eval(`(() => {
    __G.setAutoSpawn(false); __G.clearItems(); __G.warpPlayer(0.5); __G.sim(0.1);
    const a = __G.state().score;
    __G.spawn('star', 0.5, 0.5); __G.sim(3); const b1 = __G.state().score;
    __G.spawn('gem', 0.5, 0.5); __G.sim(3); const c = __G.state().score;
    return { a, b1, c, lives: __G.state().lives };
  })()`);
  ok('⑤ 接住星星 +10', r.b1 - r.a === 10, `${r.a} → ${r.b1}`);
  ok('⑤ 接住宝石 +50', r.c - r.b1 === 50, `${r.b1} → ${r.c}`);
  ok('⑤ 接奖励不掉命', r.lives === 3, 'lives=' + r.lives);

  /* ---------- ⑥ 漏接不加分 ---------- */
  r = await b.eval(`(() => {
    const a = __G.state().score;
    __G.warpPlayer(0.9); __G.spawn('star', 0.05, 0.5); __G.sim(3);
    return { a, b: __G.state().score };
  })()`);
  ok('⑥ 漏接：不加分', r.a === r.b, `${r.a} → ${r.b}`);
  await b.eval('__G.warpPlayer(0.5)');

  /* ---------- ⑦ 受伤 → 游戏结束 → 最佳成绩落盘 ---------- */
  r = await b.eval(`(() => {
    __G.warpPlayer(0.5); __G.spawn('bomb', 0.5, 0.5); __G.sim(3);
    return { lives: __G.state().lives, score: __G.state().score, mode: __G.state().mode };
  })()`);
  ok('⑦ 接到炸弹：掉 1 条命、不加分', r.lives === 2 && r.score === 60, JSON.stringify(r));

  r = await b.eval(`(() => {
    __G.spawn('bomb', 0.5, 0.5); __G.sim(3);
    __G.spawn('bomb', 0.5, 0.5); __G.sim(3);
    return { lives: __G.state().lives, mode: __G.state().mode, best: __G.state().best, stored: localStorage.getItem('starter2d_best_v1') };
  })()`);
  ok('⑦ 命掉光 → 进入结算（over）', r.mode === 'over' && r.lives === 0, JSON.stringify(r));
  ok('⑦ 最佳成绩写入 localStorage', r.stored === '60' && r.best === 60, 'stored=' + r.stored);

  /* ---------- ⑧ 刷新后最佳还在；重开一局清零 ---------- */
  await b.goto(url, 200);
  await b.waitFor('window.__READY === true', 30000);
  s = await b.eval('__G.state()');
  ok('⑧ 刷新后：最佳成绩从存档读回', s.best === 60 && s.mode === 'menu', JSON.stringify({ best: s.best, mode: s.mode }));

  s = await b.eval('(() => { __G.start(); __G.pause(true); return __G.state(); })()');
  ok('⑧ 重开：分数 / 命 / 时间清零', s.mode === 'play' && s.score === 0 && s.lives === 3 && s.t === 0, JSON.stringify(s));

  /* ---------- ⑨ 暂停：真实时间流逝但游戏时间不走 ---------- */
  await b.eval('__G.pause(false)');
  let tRun = 0;
  try { tRun = Number(await b.waitFor('__G.state().t > 0.05 ? __G.state().t : 0', 4000)); } catch { tRun = 0; }   // 最多等 4 秒（慢机器也稳）
  await b.eval('__G.pause(true)');
  const t0 = await b.eval('__G.state().t');
  await sleep(400);
  const t1 = await b.eval('__G.state().t');
  ok('⑨ 不暂停：真实时间会推进游戏', tRun > 0.05, 't=' + tRun);
  ok('⑨ 暂停：等待 400ms 游戏时间不动', t0 === t1, `${t0} → ${t1}`);

  /* ---------- ⑩ 桌面截图 ---------- */
  await b.eval(`(() => {
    __G.start(); __G.pause(true); __G.setAutoSpawn(false); __G.clearItems(); __G.warpPlayer(0.5);
    __G.spawn('star', 0.5, 0.35); __G.spawn('gem', 0.5, 0.35); __G.sim(2.8);   // 先接住两颗，分数变 60
    __G.setAutoSpawn(true); __G.sim(2.2);                                       // 再让随机掉落物出现在画面里
    __G.pause(true); __G.step(1);
    document.getElementById('pauseTip').classList.add('hidden');                // 截图时隐藏「已暂停」提示
    __G.draw();                                                                  // 同步重画一帧（不依赖 rAF，机器卡也截得对）
  })()`);
  await sleep(150);
  await b.shot(join(outDir, 'starter_2d_desktop.png'));

  /* ---------- ⑪ 手机横屏 844×390：触控按钮可见、不挡 HUD、不越界 ---------- */
  await b.setViewport(844, 390, { dpr: 2, mobile: true, touch: true });
  await sleep(250);
  await b.eval('window.dispatchEvent(new Event("resize"))');       // 视口切换后强制重排一次（防 resize 竞态：慢机器上偶发画布只画了 1/4）
  await sleep(150);
  await b.eval('(() => { __G.setMobile(true); __G.pause(true); __G.step(1); document.getElementById("pauseTip").classList.add("hidden"); __G.draw(); })()');
  await sleep(120);
  const m = await b.eval(`(() => {
    const rect = (id) => { const e = document.getElementById(id); const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
    return { vw: innerWidth, vh: innerHeight, w: __G.state().w, h: __G.state().h,
      left: rect('mLeft'), right: rect('mRight'), score: rect('score'), pause: rect('btnPause'),
      touchDisplay: getComputedStyle(document.getElementById('touch')).display,
      hasMobile: document.body.classList.contains('mobile') };
  })()`);
  const inside = (q, W, H) => q[0] >= 0 && q[1] >= 0 && q[2] <= W && q[3] <= H;
  ok('⑪ 手机视口：画布跟着变成 844×390', m.w === 844 && m.h === 390, `${m.w}×${m.h}`);
  ok('⑪ 手机模式：body.mobile + 触控按钮显示', m.hasMobile && m.touchDisplay === 'flex', `display=${m.touchDisplay}`);
  ok('⑪ 左右按钮在视口内、不相交', inside(m.left, m.vw, m.vh) && inside(m.right, m.vw, m.vh) && m.left[2] < m.right[0],
    `left=${m.left} right=${m.right}`);
  ok('⑪ 得分 / 暂停按钮在视口内', inside(m.score, m.vw, m.vh) && inside(m.pause, m.vw, m.vh), `score=${m.score} pause=${m.pause}`);
  ok('⑪ 左上得分不与左下按钮重叠', m.score[3] < m.left[1], `score.bottom=${m.score[3]} left.top=${m.left[1]}`);
  await b.eval('__G.step(1); __G.draw()');                         // 截图前再推一帧并同步重画
  await sleep(120);
  await b.shot(join(outDir, 'starter_2d_mobile.png'));

  /* ---------- ⑫ 收尾 ---------- */
  ok('⑫ 全程无未捕获异常', b.exceptions.length === 0, b.exceptions.slice(0, 3).join(' | ').slice(0, 300));
  const errLogs = b.logs.filter((l) => /^error:/.test(l));
  ok('⑫ 全程无 console.error', errLogs.length === 0, errLogs.slice(0, 3).join(' | ').slice(0, 200));
} catch (e) {
  fail++;
  console.error('脚本异常：', (e && e.stack) || e);
} finally {
  await b.close();
}

console.log(fail === 0 ? `\nALL PASS (${pass})` : `\nFAILED ${fail} / ${pass + fail}`);
console.log('截图目录：' + outDir);
process.exit(fail ? 1 : 0);
