// Renders the real UI in headless Chrome and saves PNGs to docs/screenshots (also usable as
// Chrome Web Store screenshots, which must be 1280x800 or 640x400).
import http from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { launch } from './cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const sleep = ms => new Promise(r => setTimeout(r, ms));
await mkdir(OUT, { recursive: true });

let PORT = 0;
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Example video page</title></head>
  <body style="margin:0;background:#101015;color:#ddd;font:15px system-ui,sans-serif">
    <div style="padding:14px 28px;background:#1a1a22;font-weight:700;font-size:20px;color:#fff">example-videos.test</div>
    <div style="display:flex;gap:24px;padding:24px 28px">
      <div style="flex:1">
        <div id="player" style="position:relative;aspect-ratio:16/9;background:linear-gradient(135deg,#232340,#3a2f5e);border-radius:10px;display:grid;place-items:center">
          <div style="width:74px;height:74px;border-radius:50%;background:rgba(255,255,255,.14);display:grid;place-items:center;font-size:30px">▶</div>
          <a href="http://qqzx.test:${PORT}/x" target="_blank" style="position:absolute;inset:0;opacity:.01"></a>
        </div>
        <h2 style="color:#fff">Sample video – mountain timelapse</h2>
        <button id="srv" style="padding:10px 16px;border-radius:8px;border:0;background:#2c2c3a;color:#eee">Play in HD</button>
      </div>
      <div style="width:300px">${'<div style="height:64px;border-radius:8px;background:#1d1d27;margin-bottom:10px"></div>'.repeat(6)}</div>
    </div>
    <script>document.getElementById('srv').addEventListener('click', () => window.open('http://qqzx.test:${PORT}/offer'));</script>
  </body></html>`);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
PORT = server.address().port;
const cdp = await launch({ extension: path.join(ROOT, 'dist'), hostRules: 'MAP *.test 127.0.0.1' });
const shot = async (s, name, w, h, scale = 1) => {
  await cdp.send('Target.activateTarget', { targetId: s.targetId });
  await s.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: false });
  await sleep(400);
  const { data } = await s.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(OUT, name), Buffer.from(data, 'base64'));
  console.log('saved', name);
};
try {
  await sleep(2500);
  const id = cdp.extensionId;
  const dash = await cdp.newPage(`chrome-extension://${id}/ui/dashboard.html`);
  await dash.eval(`chrome.runtime.sendMessage({ type: 'set-site', site: 'example-videos.test', mode: 'advanced' })`);
  const site = await cdp.newPage();
  await shot(site, '_warmup.png', 1280, 800);
  await site.goto(`http://example-videos.test:${PORT}/watch`);
  await site.clickOn('#player');
  await sleep(500);
  await site.clickOn('#srv');
  await sleep(900);
  await shot(site, 'toast.png', 1280, 800);
  const tabId = await dash.eval(`chrome.tabs.query({}).then(t => t.find(x => (x.url || '').includes('example-videos.test')).id)`);

  {
    const p = await cdp.newPage();
    await p.goto(`chrome-extension://${id}/ui/popup.html?tab=${tabId}`);
    await p.send('Emulation.setDeviceMetricsOverride', { width: 336, height: 200, deviceScaleFactor: 2, mobile: false });
    const h = await p.eval('Math.ceil(document.body.getBoundingClientRect().height)');
    await shot(p, 'popup.png', 336, h, 2);
    await p.close();
  }
  for (const [hash, name] of [['#overview', 'dashboard.png'], ['#lists', 'dashboard-lists.png']]) {
    await dash.goto('about:blank', 100);
    await dash.goto(`chrome-extension://${id}/ui/dashboard.html${hash}`, 900);
    await shot(dash, name, 1280, 800);
  }
} finally {
  await cdp.close();
  server.close();
}
