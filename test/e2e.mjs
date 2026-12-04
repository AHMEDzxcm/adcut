// End-to-end tests: loads dist/ into a headless Chromium with a throwaway profile, serves fake
// sites from a local server (every *.test hostname resolves to it) and clicks like a user.
// Run: node test/e2e.mjs [--no-network]   (--no-network skips the live filter-list update test)
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launch } from './cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = p => JSON.parse(readFileSync(path.join(DIST, p), 'utf8'));

// ------------------------------------------------- pick real hosts from the lists

const easyRules = readJson('rulesets/easylist.json');
const adHost = easyRules.find(r => r.action.type === 'block' && Object.keys(r.condition).join() === 'requestDomains').condition.requestDomains[0];
const docHost = easyRules.find(r => r.action.type === 'redirect' && r.action.redirect.extensionPath === '/ui/blocked.html' &&
  Object.keys(r.condition).join() === 'requestDomains,resourceTypes').condition.requestDomains[0];
const popupHost = readJson('data/popup/easylist.json').find(e => e.h && !e.d && !e.nd && !e.party && !e.x).h;
const easyCos = readJson('data/cosmetic/easylist.json');
const genToken = Object.keys(easyCos.genLow).find(k => /^\.[a-z][a-z0-9-]{3,}$/.test(k) && easyCos.genLow[k].includes(k));
const scriptlets = readJson('data/scriptlets.json');
const hostOfScriptlet = id => scriptlets.scripts.find(s => s.id === id).matches[0].replace(/^\*:\/\/\*\.|\/\*$/g, '');
const nowoifHost = hostOfScriptlet('sl-no-window-open-if');
const popadsHost = hostOfScriptlet('sl-popads-dummy');
console.log({ adHost, docHost, popupHost, genToken, nowoifHost, popadsHost });

// --------------------------------------------------------------------- server

const hits = [];
let PORT = 0;
const page = body => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body style="margin:0;font:16px sans-serif">${body}</body></html>`;
const PAGES = {
  '/net.html': () => page(`
    <script src="http://${adHost}:${PORT}/ads/ad.js"></script>
    <img src="http://${adHost}:${PORT}/ads/banner.gif">
    <script src="http://cdn.test:${PORT}/lib/app.js"></script>
    <div class="${genToken.slice(1)}" id="gen">ad box</div>
    <div class="article" id="keep">real content</div>`),
  '/player.html': () => page(`
    <div id="player" style="position:relative;width:640px;height:360px;background:#222;margin:20px">
      <video style="width:100%;height:100%"></video>
      <a id="overlay" href="http://qqzx.test:${PORT}/landing" target="_blank" style="position:absolute;inset:0;z-index:10;opacity:0.01"></a>
    </div>
    <button id="play" style="margin:10px;padding:14px">Play episode</button>
    <p><a id="legit" href="http://partner.test:${PORT}/download" target="_blank">Download episode 5 here</a></p>
    <p><a id="samesite" href="/episode-2.html" target="_blank">Next episode in a new tab</a></p>
    <div id="hijack" style="width:300px;height:50px;background:#ccc">Server 2</div>
    <button id="iframe-trick">Iframe trick</button>
    <button id="anchor-trick">Anchor trick</button>
    <script>
      window.playerClicks = 0;
      document.getElementById('player').addEventListener('click', () => window.playerClicks++);
      document.addEventListener('click', e => { if (e.target.id === 'play') window.open('http://qqzx.test:${PORT}/r/x7q2'); }, true);
      document.getElementById('hijack').addEventListener('click', () => { location.href = 'http://qqzx.test:${PORT}/hijack'; });
      document.getElementById('iframe-trick').addEventListener('click', () => {
        const f = document.createElement('iframe'); f.style.display = 'none'; document.body.appendChild(f);
        f.contentWindow.open('http://qqzx.test:${PORT}/iframe-trick');
      });
      document.getElementById('anchor-trick').addEventListener('click', () => {
        const a = document.createElement('a'); a.href = 'http://qqzx.test:${PORT}/anchor-trick'; a.target = '_blank'; a.click();
      });
    </script>`),
  '/popuplist.html': () => page(`<button id="open" style="padding:14px">open</button>
    <script>document.getElementById('open').onclick = () => window.open('http://${popupHost}:${PORT}/');</script>`),
  '/user.html': () => page(`
    <div class="post" id="p1">Real post</div>
    <div class="post" id="p2">Sponsored: buy now</div>
    <div class="picked" id="picked">picked</div>
    <script src="http://tracker.test:${PORT}/t.js"></script>`),
  '/plain.html': () => page('<p>plain</p>'),
  '/episode-2.html': () => page('<p>episode 2</p>'),
};
const server = http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  hits.push(host + req.url.split('?')[0]);
  const fn = PAGES[req.url.split('?')[0]];
  if (fn) { res.writeHead(200, { 'content-type': 'text/html' }); res.end(fn()); return; }
  if (req.url.endsWith('.js')) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('window.loaded = (window.loaded || 0) + 1;'); return; }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(page(`<p>${host}${req.url}</p>`));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
PORT = server.address().port;
const u = (host, p) => `http://${host}:${PORT}${p}`;
const hitCount = (host, p = '') => hits.filter(h => h.startsWith(host + p)).length;

// ---------------------------------------------------------------------- tests

const hostRules = ['*.test', adHost, docHost, popupHost, nowoifHost, popadsHost].map(h => `MAP ${h} 127.0.0.1`).join(', ');
const cdp = await launch({ extension: DIST, hostRules });
console.log(`browser: ${cdp.version} (${cdp.exe}), extension ${cdp.extensionId}`);
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + String(e.message || e).split('\n')[0]); }
};
const pagesOn = async host => (await cdp.pageTargets()).filter(t => t.url.includes(host + ':'));

try {
  // Wait for the extension to finish installing.
  const extId = cdp.extensionId;
  for (let i = 0; i < 100; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    if (targetInfos.some(t => t.type === 'service_worker' && t.url.includes(extId))) break;
    await sleep(100);
  }
  const dash = await cdp.newPage(`chrome-extension://${extId}/ui/dashboard.html`);
  const msg = m => dash.eval(`chrome.runtime.sendMessage(${JSON.stringify(m)})`);
  for (let i = 0; i < 100; i++) {
    const ok = await dash.eval(`(async () => (await chrome.declarativeNetRequest.getEnabledRulesets()).length >= 9 && (await chrome.scripting.getRegisteredContentScripts()).length > 10)()`);
    if (ok) break;
    await sleep(200);
  }

  await test('extension installs with all default rulesets and scriptlets', async () => {
    const r = await dash.eval('chrome.declarativeNetRequest.getEnabledRulesets()');
    assert.equal(r.length, 9, `enabled rulesets: ${r}`);
    const n = await dash.eval('chrome.scripting.getRegisteredContentScripts().then(s => s.length)');
    assert.equal(n, scriptlets.scripts.length);
  });

  const tab = await cdp.newPage();

  await test('network: ad requests are blocked, normal ones load', async () => {
    await tab.goto(u('news.test', '/net.html'));
    assert.equal(hitCount(adHost), 0, 'ad host was contacted');
    assert.equal(hitCount('cdn.test', '/lib/app.js'), 1, 'normal script did not load');
  });

  await test('cosmetic: generic hiding filter hides the ad box only', async () => {
    const r = await tab.eval(`[getComputedStyle(document.getElementById('gen')).display, getComputedStyle(document.getElementById('keep')).display]`);
    assert.deepEqual(r, ['none', 'block']);
  });

  await test('standard mode: known pop-up ad from the lists is closed', async () => {
    await tab.goto(u('std.test', '/popuplist.html'));
    await tab.clickOn('#open');
    await sleep(1500);
    assert.equal((await pagesOn(popupHost)).length, 0, 'pop-up tab still open');
  });

  await test('standard mode: unknown pop-under is left alone but counted', async () => {
    await tab.goto(u('std.test', '/player.html'));
    await tab.clickOn('#play');
    await sleep(1200);
    const open = await pagesOn('qqzx.test');
    assert.equal(open.length, 1, 'standard mode should not block unknown pop-ups');
    for (const t of open) await cdp.send('Target.closeTarget', { targetId: t.targetId });
    const tabs = await dash.eval(`chrome.tabs.query({}).then(t => t.filter(x => (x.url || '').includes('std.test')).map(x => x.id))`);
    const st = await msg({ type: 'popup-state', tabId: tabs[0] });
    assert.ok(st.suspicious >= 1, 'suggestion counter did not increase');
  });

  await test('scriptlets from the lists run on their sites', async () => {
    await tab.goto(u(nowoifHost, '/plain.html'));
    const s = await tab.eval('Function.prototype.toString.call(window.open)');
    assert.ok(!/function open\(\)/.test(s), 'window.open was not wrapped: ' + s);
  });

  await test('scriptlets: PopAds pop-under network is stubbed out', async () => {
    await tab.goto(u(popadsHost, '/plain.html'));
    const v = await tab.eval(`(() => { try { window.PopAds = { live: 1 }; } catch (e) {} return window.PopAds && window.PopAds.live; })()`);
    assert.equal(v, undefined);
  });

  await test('known scam/ad page is replaced by the blocked page', async () => {
    await tab.goto(u(docHost, '/'));
    const url = await tab.eval('location.href');
    assert.ok(url.startsWith(`chrome-extension://${extId}/ui/blocked.html`), url);
    await tab.goto(u('news.test', '/plain.html'));
  });

  // ---------------------------------------------------------------- advanced
  await msg({ type: 'set-site', site: 'anime.test', mode: 'advanced' });
  await sleep(300);

  await test('advanced: click on the video player is not hijacked by an invisible ad link', async () => {
    await tab.goto(u('anime.test', '/player.html'));
    await tab.clickOn('#player');
    await sleep(1200);
    assert.equal((await pagesOn('qqzx.test')).length, 0, 'ad tab opened');
    assert.equal(hitCount('qqzx.test', '/landing'), 0, 'the ad page was requested (stopped too late)');
    assert.equal(await tab.eval('window.playerClicks'), 1, 'click did not reach the player');
    assert.equal(await tab.eval(`getComputedStyle(document.getElementById('overlay')).pointerEvents`), 'none', 'overlay not disarmed');
  });

  await test('advanced: pop-under on button click is blocked', async () => {
    await tab.clickOn('#play');
    await sleep(1200);
    assert.equal((await pagesOn('qqzx.test')).length, 0);
    assert.equal(hitCount('qqzx.test', '/r/x7q2'), 1, 'only the Standard-mode run should have reached the server');
  });

  await test('advanced: iframe window.open trick is blocked', async () => {
    await tab.clickOn('#iframe-trick');
    await sleep(1200);
    assert.equal((await pagesOn('qqzx.test')).length, 0);
  });

  await test('advanced: programmatic <a target=_blank>.click() is blocked', async () => {
    await tab.clickOn('#anchor-trick');
    await sleep(1200);
    assert.equal((await pagesOn('qqzx.test')).length, 0);
  });

  await test('advanced: a real link to another site still opens in a new tab', async () => {
    await tab.clickOn('#legit');
    await sleep(1200);
    const open = await pagesOn('partner.test');
    assert.equal(open.length, 1, 'legit link was blocked');
    for (const t of open) await cdp.send('Target.closeTarget', { targetId: t.targetId });
  });

  await test('advanced: a same-site new-tab link still opens', async () => {
    await tab.clickOn('#samesite');
    await sleep(1200);
    const open = (await cdp.pageTargets()).filter(t => t.url.includes('/episode-2.html'));
    assert.equal(open.length, 1);
    for (const t of open) await cdp.send('Target.closeTarget', { targetId: t.targetId });
  });

  await test('advanced: middle-click on a link opens it', async () => {
    await tab.clickOn('#legit', { button: 'middle' });
    await sleep(1200);
    const open = await pagesOn('partner.test');
    assert.equal(open.length, 1, 'middle-click was blocked');
    for (const t of open) await cdp.send('Target.closeTarget', { targetId: t.targetId });
  });

  await test('advanced: click that throws the whole tab to an ad site is undone', async () => {
    await tab.clickOn('#hijack');
    await sleep(2500);
    const url = await tab.eval('location.href');
    assert.ok(url.startsWith(u('anime.test', '/player.html')), 'tab stayed on ' + url);
  });

  await test('advanced: counters show what was blocked', async () => {
    const tabs = await dash.eval(`chrome.tabs.query({}).then(t => t.filter(x => (x.url || '').includes('anime.test')).map(x => x.id))`);
    const st = await msg({ type: 'popup-state', tabId: tabs[0] });
    assert.equal(st.mode, 'advanced');
    assert.ok(st.redirects >= 1, 'redirects ' + st.redirects);
    const stats = (await msg({ type: 'dash-state' })).stats;
    assert.ok(stats.popups >= 3 && stats.traps >= 1, JSON.stringify(stats));
  });

  // ------------------------------------------------------------- user filters
  await test('my filters: network, hiding and procedural filters apply', async () => {
    const r = await msg({ type: 'save-filters', text: '||tracker.test^\nanime.test##.picked\nanime.test##.post:has-text(Sponsored)\n' });
    assert.equal(r.rules, 1);
    await sleep(300);
    await tab.goto(u('anime.test', '/user.html'), 900);
    assert.equal(hitCount('tracker.test'), 0, 'tracker was contacted');
    const d = await tab.eval(`['p1','p2','picked'].map(id => getComputedStyle(document.getElementById(id)).display)`);
    assert.deepEqual(d, ['block', 'none', 'none']);
  });

  await test('site set to Off: nothing is blocked there', async () => {
    await msg({ type: 'set-site', site: 'news.test', mode: 'off' });
    await sleep(300);
    const before = hitCount(adHost);
    await tab.goto(u('news.test', '/net.html'));
    assert.ok(hitCount(adHost) > before, 'ad request still blocked on an Off site');
    const disp = await tab.eval(`getComputedStyle(document.getElementById('gen')).display`);
    assert.equal(disp, 'block');
    await msg({ type: 'set-site', site: 'news.test', mode: 'default' });
  });

  if (!process.argv.includes('--no-network')) {
    await test('live update: downloads the public lists and applies the difference', async () => {
      const st = await msg({ type: 'update-now' });
      const failedLists = st.lists.filter(l => l.enabled && l.live && l.live.error);
      assert.equal(failedLists.length, 0, failedLists.map(l => `${l.id}: ${l.live.error}`).join('; '));
      const updated = st.lists.filter(l => l.enabled && l.live && l.live.hash);
      assert.ok(updated.length >= 8, `only ${updated.length} lists updated`);
      const dyn = await dash.eval('chrome.declarativeNetRequest.getDynamicRules().then(r => r.length)');
      console.log(`       ${updated.map(l => `${l.id} +${l.live.added || 0}/-${l.live.removed || 0}`).join(', ')}; dynamic rules: ${dyn}`);
      await tab.goto(u('news.test', '/net.html'));
      const before = hitCount(adHost);
      await tab.goto(u('news.test', '/net.html'));
      assert.equal(hitCount(adHost), before, 'blocking broke after the update');
    });
  }
} finally {
  await cdp.close();
  server.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
