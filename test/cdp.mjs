// Minimal Chrome DevTools Protocol client + headless browser launcher for the e2e tests.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Plain Chrome/Chromium only: browsers with a built-in blocker (Helium ships uBlock Origin)
// would mix their blocking into the results.
export const BROWSERS = [
  process.env.ADCUT_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
  'C:/Program Files/Chromium/Application/chrome.exe',
].filter(Boolean);

// The extension is loaded with CDP Extensions.loadUnpacked over --remote-debugging-pipe,
// which works in branded Chrome (where --load-extension is no longer honoured).
export async function launch({ extension, hostRules, width = 1280, height = 900 }) {
  const exe = BROWSERS.find(p => existsSync(p));
  if (!exe) throw new Error('Chrome or Chromium not found (set ADCUT_BROWSER)');
  const profile = await mkdtemp(path.join(tmpdir(), 'adcut-e2e-'));
  const args = [
    '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-popup-blocking', '--disable-sync', '--disable-component-update',
    `--window-size=${width},${height}`, `--host-resolver-rules=${hostRules}`,
    '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable', 'about:blank',
  ];
  const proc = spawn(exe, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const cdp = new CDP(new PipeTransport(proc.stdio[3], proc.stdio[4]));
  cdp.exe = exe;
  let version = null;
  for (let i = 0; i < 50 && !version; i++) {
    try { version = await cdp.send('Browser.getVersion', {}, undefined, 1000); } catch { await sleep(200); }
  }
  if (!version) { proc.kill(); throw new Error('Browser did not start'); }
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: extension });
  cdp.extensionId = id;
  cdp.version = version.product;
  cdp.close = async () => {
    try { await cdp.send('Browser.close'); } catch { }
    await sleep(500);
    try { proc.kill(); } catch { }
    for (let i = 0; i < 10; i++) {
      try { await rm(profile, { recursive: true, force: true }); break; } catch { await sleep(300); }
    }
  };
  return cdp;
}

class PipeTransport {
  constructor(writable, readable) {
    this.out = writable;
    let buf = '';
    readable.setEncoding('utf8');
    readable.on('data', chunk => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\0')) !== -1) {
        const msg = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (this.onmessage) this.onmessage(msg);
      }
    });
  }
  send(str) { this.out.write(str + '\0'); }
}

export class CDP {
  constructor(transport) {
    this.t = transport;
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    transport.onmessage = data => {
      const msg = JSON.parse(data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) {
        for (const l of this.listeners) l(msg);
      }
    };
  }
  send(method, params = {}, sessionId, timeout = 30000) {
    const id = ++this.id;
    this.t.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout ' + method)); } }, timeout);
    });
  }
  on(fn) { this.listeners.push(fn); }

  async pageTargets() {
    const { targetInfos } = await this.send('Target.getTargets');
    return targetInfos.filter(t => t.type === 'page');
  }
  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    return new Session(this, sessionId, targetId);
  }
  async newPage(url) {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const s = await this.attach(targetId);
    await s.send('Page.enable');
    await s.send('Runtime.enable');
    if (url) await s.goto(url);
    return s;
  }
}

export class Session {
  constructor(cdp, sessionId, targetId) { this.cdp = cdp; this.sessionId = sessionId; this.targetId = targetId; }
  send(method, params) { return this.cdp.send(method, params, this.sessionId); }
  async goto(url, settle = 600) {
    await this.send('Page.navigate', { url });
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      try { if (await this.eval('document.readyState') === 'complete') break; } catch { }
    }
    await sleep(settle);
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
    return r.result.value;
  }
  async center(selector) {
    return this.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  }
  // A real (trusted) mouse click, exactly like a user's.
  async click(x, y, { button = 'left', modifiers = 0 } = {}) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1, modifiers });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1, modifiers });
  }
  async clickOn(selector, opts) {
    const p = await this.center(selector);
    if (!p) throw new Error('no element ' + selector);
    await this.click(p.x, p.y, opts);
  }
  close() { return this.cdp.send('Target.closeTarget', { targetId: this.targetId }); }
}
