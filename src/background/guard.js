// The pop-up guard as seen from the browser: every new tab or window a page opens passes
// through here (webNavigation.onCreatedNavigationTarget), whatever trick the page used.
//
// Standard mode:  close new tabs that match $popup filters from the lists (known ad pop-ups).
// Advanced mode:  also close every new tab the user did not ask for. "Asked for" means the
//                 content script saw a real click on a visible link to that address (or a
//                 middle-click / Ctrl+click / "Open in new tab"). Clicks on invisible links
//                 never count. A small notice offers "Open" in case we got it wrong.
//                 Also undoes "click anywhere -> whole tab jumps to an ad site" redirects.

import { siteOf, hostOf } from '../lib/domain.js';
import { getSettings, saveSettings, modeFor, getEngine, bumpStat } from './state.js';

const DNR = chrome.declarativeNetRequest;
const tabs = new Map();
const ownTabs = new Set();       // tabs we opened ourselves ("Open anyway")
const handledTargets = new Set();
const watched = new Map();       // new tabs that may still redirect to a known pop-up ad
const pendingToasts = new Map();
let toastSeq = 0;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const stripHash = u => { try { const x = new URL(u); x.hash = ''; return x.href; } catch { return u; } };

export function tabState(id) {
  let s = tabs.get(id);
  if (!s) {
    s = { approvals: [], gesture: null, popups: 0, traps: 0, redirects: 0, suspicious: 0, url: '', lastAttempt: '', allowNav: null };
    tabs.set(id, s);
  }
  return s;
}

export function forgetTab(id) {
  tabs.delete(id);
  ownTabs.delete(id);
  handledTargets.delete(id);
  watched.delete(id);
}

export function approve(tabId, href, ttl) {
  if (typeof href !== 'string' || !/^https?:/.test(href)) return;
  const s = tabState(tabId);
  s.approvals.push({ url: stripHash(href), host: hostOf(href), exp: Date.now() + Math.min(Math.max(+ttl || 5000, 1000), 60000) });
  if (s.approvals.length > 30) s.approvals.shift();
}

export function gesture(tabId, href) {
  const link = typeof href === 'string' && /^https?:/.test(href);
  tabState(tabId).gesture = { t: Date.now(), link, host: link ? hostOf(href) : null };
}

function consume(s, url) {
  const now = Date.now();
  s.approvals = s.approvals.filter(a => a.exp > now);
  const u = stripHash(url);
  const h = hostOf(url);
  let i = s.approvals.findIndex(a => a.url === u);
  if (i === -1 && h) i = s.approvals.findIndex(a => a.host === h);
  if (i === -1) return false;
  s.approvals.splice(i, 1);
  return true;
}

function allowedDest(settings, site, url) {
  const h = hostOf(url);
  const list = settings.popupAllow[site] || [];
  return !!h && list.some(d => h === d || h.endsWith('.' + d));
}

function badgeBump(tabId) {
  DNR.setExtensionActionOptions({ tabUpdate: { tabId, increment: 1 } }).catch(() => {});
}

async function toast(tabId, url, kind, site, delay = 0) {
  const settings = await getSettings();
  if (!settings.toasts) return;
  const id = ++toastSeq;
  pendingToasts.set(id, { tabId, url, kind, site, t: Date.now() });
  for (const [k, v] of pendingToasts) if (Date.now() - v.t > 120000) pendingToasts.delete(k);
  if (delay) await sleep(delay);
  chrome.tabs.sendMessage(tabId, { type: 'toast', id, url, host: hostOf(url) || url, kind }, { frameId: 0 }).catch(() => {});
}

export async function toastAction(id, action, sender) {
  const p = pendingToasts.get(id);
  if (!p || !sender.tab || sender.tab.id !== p.tabId) return;
  pendingToasts.delete(id);
  if (!/^https?:/.test(p.url)) return;
  if (action === 'always') {
    const s = await getSettings();
    const list = new Set(s.popupAllow[p.site] || []);
    list.add(hostOf(p.url));
    await saveSettings({ popupAllow: { ...s.popupAllow, [p.site]: [...list] } });
  }
  if (p.kind === 'redirect') {
    tabState(p.tabId).allowNav = { site: siteOf(hostOf(p.url)), until: Date.now() + 10000 };
    await chrome.tabs.update(p.tabId, { url: p.url }).catch(() => {});
  } else {
    const src = await chrome.tabs.get(p.tabId).catch(() => null);
    const t = await chrome.tabs.create({
      url: p.url, openerTabId: p.tabId, active: true,
      ...(src ? { index: src.index + 1, windowId: src.windowId } : {}),
    }).catch(() => null);
    if (t) ownTabs.add(t.id);
  }
}

async function closePopup(tabId, src, url, notify) {
  chrome.tabs.remove(tabId).catch(() => {});
  chrome.tabs.update(src.id, { active: true }).catch(() => {});
  chrome.windows.update(src.windowId, { focused: true }).catch(() => {});
  const st = tabState(src.id);
  st.popups++;
  bumpStat('popups');
  badgeBump(src.id);
  if (notify) toast(src.id, url, 'popup', siteOf(hostOf(src.url || '')));
}

async function sourceInfo(sourceTabId) {
  const src = await chrome.tabs.get(sourceTabId).catch(() => null);
  if (!src) return null;
  const srcUrl = src.url || src.pendingUrl || '';
  if (!/^https?:/.test(srcUrl)) return null; // only web pages are guarded
  const host = hostOf(srcUrl);
  if (!host) return null;
  const settings = await getSettings();
  const site = siteOf(host);
  return { src, host, site, settings, mode: modeFor(settings, site) };
}

export async function onCreatedNavigationTarget(d) {
  const { sourceTabId, tabId, url } = d;
  handledTargets.add(tabId);
  if (ownTabs.has(tabId) || sourceTabId === undefined || sourceTabId < 0) return;
  const info = await sourceInfo(sourceTabId);
  if (!info || info.mode === 'off') return;
  const { src, host, site, settings, mode } = info;
  const engine = await getEngine();
  const st = tabState(sourceTabId);
  const verdict = engine.popup.match(url, host);
  if (verdict === 'block') return closePopup(tabId, src, url, false);
  if (verdict === 'allow') return;
  watched.set(tabId, { host, until: Date.now() + 8000, src });
  if (consume(st, url) || allowedDest(settings, site, url)) return;
  if (mode !== 'advanced') {
    if (url === 'about:blank' || siteOf(hostOf(url)) !== site) st.suspicious++;
    return;
  }
  // The approval message from the click may arrive a moment after the tab is created.
  await sleep(150);
  if (consume(st, url)) return;
  return closePopup(tabId, src, url, true);
}

// window.open() with no URL creates a blank tab without a navigation event.
export async function onTabCreated(tab) {
  if (tab.openerTabId === undefined || ownTabs.has(tab.id)) return;
  const pending = tab.pendingUrl || tab.url || '';
  if (pending && pending !== 'about:blank') return;
  await sleep(500);
  if (handledTargets.has(tab.id)) return;
  const cur = await chrome.tabs.get(tab.id).catch(() => null);
  if (!cur) return;
  const curUrl = cur.pendingUrl || cur.url || '';
  if (curUrl && curUrl !== 'about:blank') return;
  const info = await sourceInfo(tab.openerTabId);
  if (!info || info.mode !== 'advanced') return;
  if (consume(tabState(tab.openerTabId), 'about:blank')) return;
  return closePopup(tab.id, info.src, 'about:blank', false);
}

// A tab opened from a page may hop through redirects before landing on the ad.
async function checkWatched(tabId, url) {
  const w = watched.get(tabId);
  if (!w) return;
  if (Date.now() > w.until) { watched.delete(tabId); return; }
  const engine = await getEngine();
  if (engine.popup.match(url, w.host) === 'block') {
    watched.delete(tabId);
    closePopup(tabId, w.src, url, false);
  }
}

export function onBeforeNavigate(d) {
  if (d.frameId !== 0) return;
  if (/^https?:/.test(d.url)) tabState(d.tabId).lastAttempt = d.url;
  if (watched.has(d.tabId)) checkWatched(d.tabId, d.url);
}

export async function onTopCommitted(d) {
  if (watched.has(d.tabId)) checkWatched(d.tabId, d.url);
  const st = tabState(d.tabId);
  const prevUrl = st.url;
  st.url = d.url;
  const q = d.transitionQualifiers || [];
  const backForward = q.includes('forward_back');
  if (!backForward && d.transitionType !== 'reload') {
    st.popups = st.traps = st.redirects = st.suspicious = 0;
  }
  if (d.transitionType !== 'link' || backForward || q.includes('from_address_bar')) return;
  const prevHost = hostOf(prevUrl), newHost = hostOf(d.url);
  if (!prevHost || !newHost || !/^https?:/.test(d.url)) return;
  const prevSite = siteOf(prevHost), newSite = siteOf(newHost);
  if (prevSite === newSite) return;
  const settings = await getSettings();
  if (modeFor(settings, prevSite) !== 'advanced') return;
  const g = st.gesture;
  if (!g || Date.now() - g.t > 2000) return;            // not caused by a click
  if (g.link) {
    if (siteOf(g.host) === newSite) return;             // the user clicked a link to there
    // A real link that the site sends through its own redirector ("exit" links) is fine.
    if (q.includes('server_redirect') || q.includes('client_redirect')) return;
  }
  if (st.allowNav && st.allowNav.site === newSite && Date.now() < st.allowNav.until) return;
  if (consume(st, d.url) || allowedDest(settings, prevSite, d.url)) return;
  st.gesture = null;
  chrome.tabs.goBack(d.tabId).catch(() => {});
  st.redirects++;
  bumpStat('redirects');
  badgeBump(d.tabId);
  toast(d.tabId, d.url, 'redirect', prevSite, 700);
}

// Frames from other sites inside an Advanced-mode tab do not match the registered
// guard scripts (those are keyed by the frame's own URL), so inject them here.
export async function onSubframeCommitted(d) {
  if (!/^https?:/.test(d.url)) return;
  const st = tabs.get(d.tabId);
  let topUrl = st && st.url;
  if (!topUrl) {
    const t = await chrome.tabs.get(d.tabId).catch(() => null);
    topUrl = t ? t.url : '';
  }
  const settings = await getSettings();
  if (modeFor(settings, siteOf(hostOf(topUrl))) !== 'advanced') return;
  if (modeFor(settings, siteOf(hostOf(d.url))) === 'advanced') return; // registered script covers it
  const target = { tabId: d.tabId, frameIds: [d.frameId] };
  chrome.scripting.executeScript({ target, files: ['content/guard-main.js'], world: 'MAIN', injectImmediately: true }).catch(() => {});
  chrome.scripting.executeScript({ target, files: ['content/guard-iso.js'], injectImmediately: true }).catch(() => {});
}

export async function onMainBlocked(sender, url, kind) {
  const tab = sender.tab;
  if (!tab || typeof url !== 'string') return;
  const site = siteOf(hostOf(tab.url || ''));
  const settings = await getSettings();
  if (modeFor(settings, site) !== 'advanced') return;
  const st = tabState(tab.id);
  if (kind === 'redirect') { st.redirects++; bumpStat('redirects'); }
  else { st.popups++; bumpStat('popups'); }
  badgeBump(tab.id);
  if (/^https?:/.test(url)) toast(tab.id, url, kind, site);
}

export function onTrap(sender) {
  if (!sender.tab) return;
  tabState(sender.tab.id).traps++;
  bumpStat('traps');
  badgeBump(sender.tab.id);
}
