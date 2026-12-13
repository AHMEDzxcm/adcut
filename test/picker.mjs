// End-to-end test of the element picker and zapper in headless Chrome, with real mouse events.
// Saves screenshots of each step to docs/screenshots/picker-*.png.
import http from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { launch } from './cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const sleep = ms => new Promise(r => setTimeout(r, ms));
await mkdir(OUT, { recursive: true });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let PORT = 0;
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/ads/')) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG); }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>News</title><style>
    body{margin:0;font:15px system-ui;background:#f4f4f6;color:#222}
    header{padding:16px 28px;background:#fff;font-weight:700;font-size:20px}
    .wrap{display:flex;gap:24px;padding:24px 28px}
    article{flex:1;background:#fff;border-radius:10px;padding:20px;min-height:600px}
    .sidebar{width:300px;display:flex;flex-direction:column;gap:12px}
    .ad-banner{height:120px;border-radius:10px;background:#ffd8a8;display:grid;place-items:center;font-weight:700;color:#a14b00}
    .promo img{width:300px;height:100px;background:#c5d8ff;display:block;border-radius:10px}
  </style></head><body>
  <header>Daily News</header>
  <div class="wrap">
    <article><h2>Story of the day</h2><p>${'Lorem ipsum dolor sit amet. '.repeat(30)}</p></article>
    <div class="sidebar">
      <div class="ad-banner sponsor" id="ad1">AD 1</div>
      <div class="ad-banner sponsor">AD 2</div>
      <div class="promo"><img id="promo-img" src="http://qqzx.test:${PORT}/ads/banner-300x100.png" alt="Sponsored"></div>
      <div class="ad-banner">AD 3</div>
    </div>
  </div></body></html>`);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
PORT = server.address().port;

const cdp = await launch({ extension: path.join(ROOT, 'dist'), hostRules: 'MAP *.test 127.0.0.1' });
let failures = 0;
const ok = (cond, name) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${name}`); if (!cond) failures++; };

// Find an element inside the picker's closed shadow root (DevTools can see into it).
async function inPicker(s, selector) {
  const { root } = await s.send('DOM.getDocument', { depth: -1, pierce: true });
  const find = n => {
    if (n.localName === 'adcut-picker') return n;
    for (const c of n.children || []) { const r = find(c); if (r) return r; }
    return null;
  };
  const host = find(root);
  if (!host || !host.shadowRoots || !host.shadowRoots[0]) return null;
  const { nodeId } = await s.send('DOM.querySelector', { nodeId: host.shadowRoots[0].nodeId, selector });
  return nodeId || null;
}
async function centerOf(s, nodeId) {
  const { model } = await s.send('DOM.getBoxModel', { nodeId });
  const q = model.border;
  return { x: (q[0] + q[4]) / 2, y: (q[1] + q[5]) / 2 };
}
async function clickPicker(s, selector) {
  const id = await inPicker(s, selector);
  if (!id) throw new Error('not in picker: ' + selector);
  await s.send('DOM.scrollIntoViewIfNeeded', { nodeId: id }).catch(() => {});
  await sleep(80);
  const p = await centerOf(s, id);
  await s.click(p.x, p.y);
  await sleep(250);
}
async function pickerValue(s, selector) {
  const id = await inPicker(s, selector);
  const { object } = await s.send('DOM.resolveNode', { nodeId: id });
  const r = await s.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function(){ return this.value !== undefined ? this.value : this.textContent; }', returnByValue: true });
  return r.result.value;
}
const move = (s, x, y) => s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
const shot = async (s, name) => {
  const { data } = await s.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(OUT, name), Buffer.from(data, 'base64'));
};

try {
  await sleep(2500);
  const id = cdp.extensionId;
  const dash = await cdp.newPage(`chrome-extension://${id}/ui/dashboard.html`);
  const page = await cdp.newPage();
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.goto(`http://news.test:${PORT}/`, 900);
  await cdp.send('Target.activateTarget', { targetId: page.targetId });
  const tabId = await dash.eval(`chrome.tabs.query({}).then(t => t.find(x => (x.url || '').includes('news.test')).id)`);

  console.log('element picker');
  await dash.eval(`chrome.runtime.sendMessage({ type: 'start-picker', tabId: ${tabId}, mode: 'pick' })`);
  await sleep(500);
  ok(!!(await inPicker(page, '.panel')), 'picker opens on the page');

  const ad1 = await page.center('#ad1');
  await move(page, ad1.x, ad1.y);
  await sleep(300);
  await shot(page, 'picker-1-hover.png');

  await page.click(ad1.x, ad1.y);
  await sleep(400);
  const first = await pickerValue(page, 'textarea');
  ok(/^news\.test##/.test(first), `clicking an ad suggests a site filter (${first})`);
  ok(await page.eval(`getComputedStyle(document.querySelector('#ad1')).display !== 'none'`), 'nothing is hidden before Create');
  await shot(page, 'picker-2-dialog.png');

  // Broadest cosmetic candidate for the element: .ad-banner matches all three boxes.
  const cands = await (async () => {
    const id2 = await inPicker(page, '.cands');
    const { object } = await page.send('DOM.resolveNode', { nodeId: id2 });
    const r = await page.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function(){ return [...this.querySelectorAll(".c")].map(c => c.textContent); }', returnByValue: true });
    return r.result.value;
  })();
  ok(cands.some(c => c.startsWith('##.ad-banner') && c.includes('3 matches')), 'candidate list offers .ad-banner (3 matches)');
  await clickPicker(page, `.cands .c:nth-of-type(${cands.findIndex(c => /^##\.ad-banner\d/.test(c)) + 2})`);
  const chosen = await pickerValue(page, 'textarea');
  ok(chosen === 'news.test##.ad-banner', `choosing a candidate fills the filter (${chosen})`);
  ok((await pickerValue(page, '.count')).includes('Matches 3 elements'), 'count shows 3 elements');

  await clickPicker(page, '[data-a="preview"]');
  ok(await page.eval(`[...document.querySelectorAll('.ad-banner')].every(e => getComputedStyle(e).display === 'none')`), 'preview hides all matches');
  await shot(page, 'picker-3-preview.png');
  await clickPicker(page, '[data-a="preview"]');
  ok(await page.eval(`getComputedStyle(document.querySelector('#ad1')).display !== 'none'`), 'turning preview off shows them again');

  await clickPicker(page, '[data-a="all"]');
  ok(await pickerValue(page, 'textarea') === '##.ad-banner', 'All sites drops the site prefix');
  await clickPicker(page, '[data-a="site"]');

  await clickPicker(page, '[data-a="up"]');
  const bigger = await pickerValue(page, 'textarea');
  ok(/sidebar/.test(bigger), `Bigger moves to the container (${bigger})`);
  await clickPicker(page, '[data-a="down"]');

  // Slider: far left is the broadest filter, far right the most precise.
  const range = await inPicker(page, 'input[type=range]');
  const { model } = await page.send('DOM.getBoxModel', { nodeId: range });
  const [x0, y0, x1] = [model.content[0], (model.content[1] + model.content[5]) / 2, model.content[2]];
  await page.click(x1 - 2, y0); await sleep(250);
  const precise = await pickerValue(page, 'textarea');
  await page.click(x0 + 2, y0); await sleep(250);
  const broad = await pickerValue(page, 'textarea');
  ok(precise !== broad, `slider changes the filter (${broad}  ->  ${precise})`);

  // Create the .ad-banner filter
  await clickPicker(page, `.cands .c:nth-of-type(${cands.findIndex(c => /^##\.ad-banner\d/.test(c)) + 2})`);
  await clickPicker(page, '[data-a="create"]');
  await sleep(500);
  ok(!(await inPicker(page, '.panel')), 'Create closes the picker');
  ok(await page.eval(`[...document.querySelectorAll('.ad-banner')].every(e => getComputedStyle(e).display === 'none')`), 'the boxes are hidden');
  const filters = await dash.eval(`chrome.storage.local.get('settings').then(r => r.settings.userFilters)`);
  ok(filters.includes('news.test##.ad-banner'), 'filter saved to My filters');
  await page.goto(`http://news.test:${PORT}/`, 1200);
  ok(await page.eval(`[...document.querySelectorAll('.ad-banner')].every(e => getComputedStyle(e).display === 'none')`), 'still hidden after reload');

  // Network filter for the image
  await dash.eval(`chrome.runtime.sendMessage({ type: 'start-picker', tabId: ${tabId}, mode: 'pick' })`);
  await sleep(500);
  const img = await page.center('#promo-img');
  await page.click(img.x, img.y);
  await sleep(400);
  const all = await (async () => {
    const id2 = await inPicker(page, '.cands');
    const { object } = await page.send('DOM.resolveNode', { nodeId: id2 });
    const r = await page.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function(){ return this.textContent; }', returnByValue: true });
    return r.result.value;
  })();
  ok(all.includes('Block the request it loaded') && all.includes('||qqzx.test/ads/banner-300x100.png'), 'image offers a network filter');
  await shot(page, 'picker-4-network.png');
  const rows = await (async () => {
    const id2 = await inPicker(page, '.cands');
    const { object } = await page.send('DOM.resolveNode', { nodeId: id2 });
    const r = await page.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function(){ return [...this.children].map(c => c.className + "|" + c.textContent); }', returnByValue: true });
    return r.result.value;
  })();
  const netIdx = rows.findIndex(r => r.startsWith('c|||qqzx.test^'));
  await clickPicker(page, `.cands > :nth-child(${netIdx + 1})`);
  const netLine = await pickerValue(page, 'textarea');
  ok(netLine === '||qqzx.test^$domain=news.test', `network filter limited to the site (${netLine})`);
  await clickPicker(page, '[data-a="create"]');
  await sleep(800);
  await page.goto(`http://news.test:${PORT}/`, 1200);
  const loaded = await page.eval(`document.querySelector('#promo-img').naturalWidth`);
  ok(loaded === 0, 'the image request is blocked after reload');

  // Zapper
  console.log('zapper');
  await dash.eval(`chrome.runtime.sendMessage({ type: 'start-picker', tabId: ${tabId}, mode: 'zap' })`);
  await sleep(500);
  const art = await page.center('article h2');
  await move(page, art.x, art.y); await sleep(250);
  await shot(page, 'picker-5-zap.png');
  await page.click(art.x, art.y); await sleep(300);
  ok(await page.eval(`!document.querySelector('article h2')`), 'zap removes the clicked element');
  await clickPicker(page, '[data-a="undo"]');
  ok(await page.eval(`!!document.querySelector('article h2')`), 'undo puts it back');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(300);
  ok(!(await inPicker(page, '.panel')), 'Esc quits');
  const after = await dash.eval(`chrome.storage.local.get('settings').then(r => r.settings.userFilters)`);
  ok(!/article/.test(after), 'zapping saves nothing');
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await cdp.close();
  server.close();
}
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
