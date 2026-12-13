// AdCut service worker: wires browser events and messages to the modules.
import { siteOf, hostOf } from '../lib/domain.js';
import * as S from './state.js';
import * as R from './rules.js';
import * as G from './guard.js';

const DNR = chrome.declarativeNetRequest;
const EXT_ORIGIN = chrome.runtime.getURL('');
const UPDATE_ALARM = 'update-lists';

// ------------------------------------------------------------- lifecycle

async function setup(reason) {
  if (reason === 'install' || reason === 'update') await R.resetLiveData();
  await R.syncRulesets().catch(e => console.warn('rulesets', e));
  await R.syncDynamicRules().catch(e => console.warn('dynamic rules', e));
  await R.syncContentScripts().catch(e => console.warn('content scripts', e));
  await ensureAlarm();
  setupMenus();
  await refreshAllIcons();
}

async function ensureAlarm() {
  const a = await chrome.alarms.get(UPDATE_ALARM);
  if (!a) chrome.alarms.create(UPDATE_ALARM, { delayInMinutes: 30, periodInMinutes: 360 });
}

chrome.runtime.onInstalled.addListener(d => { setup(d.reason).catch(console.error); });
chrome.runtime.onStartup.addListener(() => { ensureAlarm(); setupMenus(); refreshAllIcons(); });
chrome.alarms.onAlarm.addListener(async a => {
  if (a.name !== UPDATE_ALARM) return;
  const s = await S.getSettings();
  if (s.autoUpdate) R.updateLists().catch(e => console.warn('update', e));
});

DNR.setExtensionActionOptions({ displayActionCountAsBadgeText: true }).catch(() => {});
chrome.action.setBadgeBackgroundColor({ color: '#2fd9b0' }).catch(() => {});
chrome.action.setBadgeTextColor?.({ color: '#04241b' })?.catch(() => {});

// ------------------------------------------------------------------ icons

const ICON_ON = { 16: '/icons/icon-16.png', 32: '/icons/icon-32.png' };
const ICON_OFF = { 16: '/icons/off-16.png', 32: '/icons/off-32.png' };

async function setTabIcon(tabId, url) {
  const settings = await S.getSettings();
  const host = hostOf(url || '');
  const off = settings.paused || (host && S.modeFor(settings, siteOf(host)) === 'off');
  chrome.action.setIcon({ tabId, path: off ? ICON_OFF : ICON_ON }).catch(() => {});
}

async function refreshAllIcons() {
  const all = await chrome.tabs.query({});
  for (const t of all) setTabIcon(t.id, t.url);
}

// -------------------------------------------------------------- navigation

chrome.webNavigation.onBeforeNavigate.addListener(d => G.onBeforeNavigate(d));
chrome.webNavigation.onCommitted.addListener(d => {
  if (d.frameId === 0) {
    G.onTopCommitted(d).catch(() => {});
    setTabIcon(d.tabId, d.url);
  } else {
    G.onSubframeCommitted(d).catch(() => {});
  }
});
chrome.webNavigation.onCreatedNavigationTarget.addListener(d => { G.onCreatedNavigationTarget(d).catch(() => {}); });
chrome.tabs.onCreated.addListener(t => { G.onTabCreated(t).catch(() => {}); });
chrome.tabs.onRemoved.addListener(id => G.forgetTab(id));

// ------------------------------------------------------------------ cosmetic

function insertCss(sender, css) {
  const target = sender.documentId
    ? { tabId: sender.tab.id, documentIds: [sender.documentId] }
    : { tabId: sender.tab.id, frameIds: [sender.frameId] };
  return chrome.scripting.insertCSS({ target, css, origin: 'USER' }).catch(() => {});
}

async function csInit(msg, sender) {
  const tab = sender.tab;
  if (!tab) return null;
  const settings = await S.getSettings();
  const site = siteOf(hostOf(tab.url || '') || hostOf(sender.url || ''));
  const mode = S.modeFor(settings, site);
  if (mode === 'off') return { mode };
  const reply = { mode, allow: settings.popupAllow[site] || [], genericTokens: false, proc: [] };
  const host = hostOf(sender.url || '');
  if (!host) return reply;
  const engine = await S.getEngine();
  const info = S.cosmeticFor(engine, host);
  let sels = info.spec;
  if (!info.ghide) sels = sels.concat(engine.genHigh.filter(s => !info.ex.has(s)));
  let css = S.cssFor(sels);
  if (typeof msg.hideAttr === 'string' && /^data-[a-z0-9]{4,12}$/.test(msg.hideAttr)) {
    css += `[${msg.hideAttr}]{display:none!important}\n`;
  }
  if (css) insertCss(sender, css);
  reply.genericTokens = !info.ghide;
  reply.proc = info.proc;
  return reply;
}

async function csTokens(msg, sender) {
  if (!sender.tab || !Array.isArray(msg.tokens)) return;
  const host = hostOf(sender.url || '');
  if (!host) return;
  const engine = await S.getEngine();
  const info = S.cosmeticFor(engine, host);
  const sels = S.genericFor(engine, info, msg.tokens.slice(0, 5000));
  if (sels.length) insertCss(sender, S.cssFor(sels));
}

// A filter made with the element picker. Only two shapes are accepted: an element hiding filter
// (optionally limited to the current site) or a plain network filter (optionally limited to the
// current site with $domain=). Anything else is refused.
async function pickerAdd(msg, sender) {
  const host = hostOf(sender.url || '');
  const line = String(msg.filter || '').trim();
  if (!host || !line || line.length > 1000 || /[\n\r]/.test(line)) return false;
  const site = host.replace(/^www\./, '');
  let css = null, net = false;
  const cos = /^([a-z0-9.-]*)##(.+)$/i.exec(line);
  if (cos) {
    if (cos[1] && cos[1] !== site && cos[1] !== host) return false;
    if (/[{}]/.test(cos[2])) return false;
    css = cos[2];
  } else if (/^\|\|[^\s$|]+(?:\$domain=[a-z0-9.-]+)?$/i.test(line)) {
    const d = /\$domain=(.+)$/.exec(line);
    if (d && d[1] !== site && d[1] !== host) return false;
    net = true;
  } else return false;
  const s = await S.getSettings();
  if (!s.userFilters.split('\n').includes(line)) {
    await S.saveSettings({ userFilters: (s.userFilters.trim() ? s.userFilters.trimEnd() + '\n' : '') + line + '\n' });
    S.invalidateEngine();
    if (net) await R.syncDynamicRules();
  }
  if (css) insertCss(sender, S.cssFor([css]));
  return true;
}

async function startPicker(tabId, frameId, mode, useContext) {
  const target = { tabId, frameIds: [frameId || 0] };
  await chrome.scripting.executeScript({
    target, func: (m, c) => { globalThis.__adcutPickMode = m; globalThis.__adcutUseContext = c; }, args: [mode, !!useContext],
  });
  await chrome.scripting.executeScript({ target, files: ['content/picker.js'] });
}

// Right-click menu, like uBlock Origin's "Block element...".
function setupMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'adcut-pick', title: 'Block element…', contexts: ['all'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'adcut-zap', title: 'Zap element (until reload)', contexts: ['all'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
  });
}
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || tab.id === undefined) return;
  if (info.menuItemId === 'adcut-pick') startPicker(tab.id, info.frameId, 'pick', true).catch(() => {});
  else if (info.menuItemId === 'adcut-zap') startPicker(tab.id, info.frameId, 'zap', false).catch(() => {});
});

// ------------------------------------------------------------ UI requests

async function popupState(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const settings = await S.getSettings();
  const url = tab ? tab.url || '' : '';
  const host = hostOf(url);
  const site = siteOf(host);
  const st = G.tabState(tabId);
  return {
    url, host, site, supported: /^https?:/.test(url),
    paused: settings.paused, defaultMode: settings.defaultMode,
    siteMode: settings.sites[site] || null,
    mode: S.modeFor(settings, site),
    blocked: 0,
    popups: st.popups, traps: st.traps, redirects: st.redirects, suspicious: st.suspicious,
    allow: settings.popupAllow[site] || [],
  };
}

async function setSiteMode(site, mode) {
  if (typeof site !== 'string' || !site) return;
  const s = await S.getSettings();
  const sites = { ...s.sites };
  if (mode === 'default' || mode === s.defaultMode && mode !== 'off') delete sites[site];
  else if (['off', 'standard', 'advanced'].includes(mode)) sites[site] = mode;
  else return;
  await S.saveSettings({ sites });
  await R.syncDynamicRules();
  await R.syncContentScripts();
  S.invalidateEngine();
  await refreshAllIcons();
}

async function dashState() {
  const settings = await S.getSettings();
  const meta = await S.getBuildMeta();
  const live = await R.getLiveState();
  const { rulesetErrors, dynamicInfo } = await chrome.storage.local.get(['rulesetErrors', 'dynamicInfo']);
  const enabledRulesets = await DNR.getEnabledRulesets();
  let available = null;
  try { available = await DNR.getAvailableStaticRuleCount(); } catch { }
  return {
    settings, builtAt: meta.builtAt, version: chrome.runtime.getManifest().version,
    lists: meta.lists.map(l => ({
      id: l.id, name: l.name, group: l.group, home: l.home, license: l.license,
      defaultEnabled: l.enabled, enabled: S.isListEnabled(settings, l), active: enabledRulesets.includes(l.id),
      bundledVersion: l.version, rules: l.rules, stats: l.stats, live: live[l.id] || null,
      error: (rulesetErrors || {})[l.id] || null,
    })),
    dynamicInfo: dynamicInfo || null, availableStaticRules: available,
    stats: await S.getStats(), updating: R.isUpdating(),
  };
}

async function blockedProceed(sender, url) {
  if (!sender.tab || typeof url !== 'string' || !/^https?:/.test(url)) return;
  const host = hostOf(url);
  const rules = await DNR.getSessionRules();
  const id = rules.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  await DNR.updateSessionRules({
    addRules: [{ id, priority: 200, action: { type: 'allow' }, condition: { requestDomains: [host], resourceTypes: ['main_frame'], tabIds: [sender.tab.id] } }],
  });
  await chrome.tabs.update(sender.tab.id, { url });
}

// --------------------------------------------------------------- messages

const fromExtensionPage = sender => sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(EXT_ORIGIN);

async function handle(msg, sender) {
  if (!msg || typeof msg.type !== 'string') return null;
  const tabId = sender.tab && sender.tab.id;
  switch (msg.type) {
    // from content scripts
    case 'cs-init': return csInit(msg, sender);
    case 'cs-tokens': return csTokens(msg, sender);
    case 'approve': if (tabId !== undefined) G.approve(tabId, msg.href, msg.ttl); return null;
    case 'gesture': if (tabId !== undefined) G.gesture(tabId, msg.href); return null;
    case 'main-blocked': return G.onMainBlocked(sender, msg.url, msg.kind);
    case 'trap': return G.onTrap(sender);
    case 'toast-action': return G.toastAction(msg.id, msg.action, sender);
    case 'picker-add': return pickerAdd(msg, sender);
  }
  if (!fromExtensionPage(sender)) return null;
  switch (msg.type) {
    case 'popup-state': return popupState(msg.tabId);
    case 'set-site-mode': await setSiteMode(msg.site, msg.mode); return popupState(msg.tabId);
    case 'set-paused':
      await S.saveSettings({ paused: !!msg.paused });
      await R.syncDynamicRules();
      await R.syncContentScripts();
      await refreshAllIcons();
      return true;
    case 'start-picker':
      await startPicker(msg.tabId, 0, msg.mode === 'zap' ? 'zap' : 'pick', false);
      return true;
    case 'dash-state': return dashState();
    case 'set-list': {
      const s = await S.getSettings();
      await S.saveSettings({ lists: { ...s.lists, [msg.id]: !!msg.enabled } });
      await R.syncRulesets();
      await R.syncDynamicRules();
      S.invalidateEngine();
      return dashState();
    }
    case 'update-now':
      await R.updateLists({ force: true });
      return dashState();
    case 'save-filters': {
      const text = String(msg.text || '').slice(0, 500000);
      await S.saveSettings({ userFilters: text });
      S.invalidateEngine();
      await R.syncDynamicRules();
      const c = S.compileUserFilters(text);
      return { rules: c.rules.length, cosmetic: c.stats.cosmetic, skipped: c.stats.skipped, scriptlets: c.stats.scriptlets };
    }
    case 'set-option': {
      const allowed = { defaultMode: v => v === 'standard' || v === 'advanced', toasts: v => typeof v === 'boolean', autoUpdate: v => typeof v === 'boolean' };
      if (!allowed[msg.key] || !allowed[msg.key](msg.value)) return null;
      await S.saveSettings({ [msg.key]: msg.value });
      if (msg.key === 'defaultMode') await R.syncContentScripts();
      return dashState();
    }
    case 'set-site': await setSiteMode(msg.site, msg.mode); return dashState();
    case 'remove-allow': {
      const s = await S.getSettings();
      const list = (s.popupAllow[msg.site] || []).filter(h => h !== msg.host);
      const popupAllow = { ...s.popupAllow };
      if (list.length) popupAllow[msg.site] = list; else delete popupAllow[msg.site];
      await S.saveSettings({ popupAllow });
      return dashState();
    }
    case 'reset-stats': await S.resetStats(); return dashState();
    case 'blocked-info': return { url: tabId !== undefined ? G.tabState(tabId).lastAttempt : '' };
    case 'blocked-proceed': return blockedProceed(sender, msg.url);
  }
  return null;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg, sender).then(reply, e => { console.warn('message', msg && msg.type, e); reply(null); });
  return true;
});
