// cdp.mjs — 零依赖的 Chrome DevTools Protocol 驱动（Node 22+，用内置的 WebSocket）
// 用法：
//   import { Browser } from './cdp.mjs';
//   const b = new Browser(); await b.launch(); await b.goto('file:///…/index.html');
//   await b.waitFor('window.__READY === true', 30000);
//   console.log(await b.eval('__G.state()'));
//   await b.shot('shot.png'); await b.close();
//
// 说明：
// - 自动找本机 Chrome / Edge；找不到时设环境变量 BROWSER_PATH 指定可执行文件。
// - headless=new 下 WebGL 走 SwiftShader（已加 --enable-unsafe-swiftshader）；有 GPU 的机器可以 new Browser({args:['--use-angle=d3d11','--enable-gpu','--ignore-gpu-blocklist']})。
// - 每实例独立 user-data-dir，可同时开两个 Browser 做联机 E2E。

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import http from 'node:http';

export function findBrowser() {
  const cands = [];
  if (process.env.BROWSER_PATH) cands.push(process.env.BROWSER_PATH);
  if (process.platform === 'win32') {
    const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = process.env['LOCALAPPDATA'] || '';
    cands.push(join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    cands.push(join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    cands.push(join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    cands.push(join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    if (local) {
      cands.push(join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'));
      cands.push(join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    }
  } else if (process.platform === 'darwin') {
    cands.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    cands.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
    cands.push('/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    for (const n of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      const r = spawnSync('which', [n]);
      if (r.status === 0 && String(r.stdout).trim()) cands.push(String(r.stdout).trim());
    }
  }
  for (const c of cands) if (c && existsSync(c)) return c;
  throw new Error('找不到 Chrome / Edge —— 请设置环境变量 BROWSER_PATH 指向浏览器可执行文件');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, (r) => {
      let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.on('error', rej); req.setTimeout(2000, () => req.destroy(new Error('timeout')));
  });
}

export class Browser {
  constructor(opts = {}) {
    this.opts = opts;
    this.logs = [];        // console.* 输出
    this.exceptions = [];  // 未捕获异常文本
    this._id = 0;
    this._pending = new Map();
    this._waiters = [];
    this.proc = null;
  }

  async launch() {
    const exe = this.opts.executablePath || findBrowser();
    const port = await freePort();
    this.userDir = mkdtempSync(join(tmpdir(), 'cdp-prof-'));
    const args = [
      '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${this.userDir}`,
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
      '--hide-scrollbars', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      '--window-size=1280,800',
      ...(this.opts.args || []),
      'about:blank',
    ];
    this.proc = spawn(exe, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    this.proc.stderr.on('data', (c) => { stderr += c; if (stderr.length > 20000) stderr = stderr.slice(-10000); });

    // 等 DevTools 端口
    let ver = null, lastErr = null;
    for (let i = 0; i < 60; i++) {
      try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch (e) { lastErr = e; await sleep(150); }
    }
    if (!ver) throw new Error('浏览器没起来：' + (lastErr && lastErr.message) + '\n' + stderr.slice(-2000));

    await new Promise((res, rej) => {
      this.ws = new WebSocket(ver.webSocketDebuggerUrl);
      this.ws.onopen = () => res();
      this.ws.onerror = (e) => rej(new Error('ws error: ' + (e && e.message)));
      this.ws.onmessage = (ev) => this._onMessage(JSON.parse(ev.data));
    });

    const { targetId } = await this._raw('Target.createTarget', { url: 'about:blank' });
    this.targetId = targetId;
    const { sessionId } = await this._raw('Target.attachToTarget', { targetId, flatten: true });
    this.sessionId = sessionId;

    await this.send('Page.enable');
    await this.send('Runtime.enable');
    try { await this.send('Log.enable'); } catch {}
    try { await this.send('Network.enable'); } catch {}
    return this;
  }

  _onMessage(msg) {
    if (msg.id && this._pending.has(msg.id)) {
      const { resolve, reject } = this._pending.get(msg.id);
      this._pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message + ' ' + (msg.error.data || '')));
      else resolve(msg.result);
      return;
    }
    if (msg.method) {
      const p = msg.params || {};
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = p.exceptionDetails || {};
        this.exceptions.push((d.exception && (d.exception.description || d.exception.value)) || d.text || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        this.logs.push(p.type + ': ' + (p.args || []).map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(' '));
      } else if (msg.method === 'Log.entryAdded') {
        const e = p.entry || {};
        if (e.level === 'error') this.logs.push('log.error: ' + e.text);
      }
      for (let i = this._waiters.length - 1; i >= 0; i--) {
        const w = this._waiters[i];
        if (w.method === msg.method) { this._waiters.splice(i, 1); clearTimeout(w.timer); w.resolve(p); }
      }
    }
  }

  _raw(method, params = {}) {
    const id = ++this._id;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this._pending.has(id)) { this._pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 120000);
    });
  }

  send(method, params = {}) {
    const id = ++this._id;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, sessionId: this.sessionId }));
      setTimeout(() => { if (this._pending.has(id)) { this._pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 120000);
    });
  }

  _waitEvent(method, timeout = 30000) {
    return new Promise((resolve, reject) => {
      const w = { method, resolve };
      w.timer = setTimeout(() => { const i = this._waiters.indexOf(w); if (i >= 0) this._waiters.splice(i, 1); reject(new Error('等待事件超时: ' + method)); }, timeout);
      this._waiters.push(w);
    });
  }

  async setViewport(w, h, { dpr = 1, mobile = false, touch = false } = {}) {
    await this.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile });
    if (touch || mobile) await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    return this;
  }

  async goto(url, waitMs = 500, { waitLoad = true } = {}) {
    const loaded = this._waitEvent('Page.loadEventFired', 30000).catch(() => null);
    await this.send('Page.navigate', { url });
    if (waitLoad) await loaded;
    if (waitMs) await sleep(waitMs);
    return this;
  }

  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('eval 异常: ' + ((d.exception && (d.exception.description || d.exception.value)) || d.text));
    }
    return r.result ? r.result.value : undefined;
  }

  async waitFor(expr, timeout = 30000, poll = 100) {
    const t0 = Date.now();
    for (;;) {
      let v; try { v = await this.eval(expr); } catch { v = undefined; }
      if (v) return v;
      if (Date.now() - t0 > timeout) throw new Error('waitFor 超时: ' + expr + '（可先看 window.__FAIL）');
      await sleep(poll);
    }
  }

  async shot(path) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path, Buffer.from(r.data, 'base64'));
    return path;
  }

  async mouseMove(x, y, buttons = 0) { await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons }); }
  async mouseDown(x, y, button = 'left') { await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: 1, clickCount: 1 }); }
  async mouseUp(x, y, button = 'left') { await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 }); }
  async mouseClick(x, y) { await this.mouseDown(x, y); await this.mouseUp(x, y); }

  async key(code, key = code, vk = 0, holdMs = 40) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk });
    await sleep(holdMs);
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk });
  }

  async resizeWindow(w, h) {
    // headless 下用 setViewport 即可；这个只改浏览器窗口（非 headless 时有用）
    await this._raw('Browser.setWindowBounds', { windowId: (await this._raw('Browser.getWindowForTarget', { targetId: this.targetId })).windowId, bounds: { width: w, height: h } }).catch(() => {});
  }

  async close() {
    try { this.ws && this.ws.close(); } catch {}
    try { this.proc && this.proc.kill(); } catch {}
    await sleep(200);
    try { this.userDir && rmSync(this.userDir, { recursive: true, force: true }); } catch {}
  }
}

export { sleep };
