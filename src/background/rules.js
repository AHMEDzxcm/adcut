// Keeps Chrome's declarativeNetRequest state and the registered content scripts in line with
// the settings, and keeps the filter lists fresh in the background.
//
// Live list updates (no extension update needed):
//   1. download the list text from its public URL (data only, never code)
//   2. compile it with the same deterministic compiler used at build time
//   3. diff the result against the rules bundled in the package:
//        rules that disappeared -> disabled in the static ruleset (updateStaticRules)
//        rules that are new     -> added as dynamic rules
//      plain CSS hiding rules and $popup filters are replaced wholesale.
// Scriptlet and procedural filters are not taken from downloads: they refresh with each
// extension release, so no remotely-fetched data ever decides what code runs in a page.

import { compileList, ruleKey } from '../lib/compiler.js';
import { expandList, listHeader } from '../lib/preprocess.js';
import { fnv1a } from '../lib/domain.js';
import {
  getSettings, getBuildMeta, isListEnabled, fetchJson, invalidateEngine, compileUserFilters,
} from './state.js';

const DNR = chrome.declarativeNetRequest;
const ID_OFF_SITES = 1;
const ID_PAUSE = 2;
const ID_USER = 1000;
const ID_DELTA = 100000;

// ---------------------------------------------------------------- rulesets

export async function syncRulesets() {
  const settings = await getSettings();
  const meta = await getBuildMeta();
  const want = meta.lists.filter(l => isListEnabled(settings, l)).map(l => l.id);
  const cur = await DNR.getEnabledRulesets();
  const enable = want.filter(id => !cur.includes(id));
  const disable = cur.filter(id => !want.includes(id));
  const errors = {};
  if (enable.length || disable.length) {
    try {
      await DNR.updateEnabledRulesets({ enableRulesetIds: enable, disableRulesetIds: disable });
    } catch {
      // Enable one at a time so that one list not fitting does not block the others.
      if (disable.length) await DNR.updateEnabledRulesets({ disableRulesetIds: disable }).catch(() => {});
      for (const id of enable) {
        try { await DNR.updateEnabledRulesets({ enableRulesetIds: [id] }); }
        catch (e) { errors[id] = String(e.message || e); }
      }
    }
  }
  await chrome.storage.local.set({ rulesetErrors: errors });
}

// ------------------------------------------------------------ dynamic rules

const isUnsafe = r => r.action.type === 'redirect' || r.action.type === 'modifyHeaders';
// Downloaded list updates are data only: they may never decide which script runs in a page.
// A redirect to one of the bundled stand-in scripts (res/*.js) therefore only ships with a
// release (in the static rulesets); live updates can still redirect to inert images and the like.
const redirectsToCode = r => r.action.type === 'redirect' &&
  /^\/res\/.*\.m?js$/i.test((r.action.redirect && r.action.redirect.extensionPath) || '');

async function regexOk(r) {
  if (r.condition.regexFilter === undefined) return true;
  try {
    const res = await DNR.isRegexSupported({ regex: r.condition.regexFilter, isCaseSensitive: !!r.condition.isUrlFilterCaseSensitive });
    return res.isSupported;
  } catch { return false; }
}

async function replaceDynamicRules(rules) {
  const existing = await DNR.getDynamicRules();
  const removeRuleIds = existing.map(r => r.id);
  let addRules = rules;
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      await DNR.updateDynamicRules({ removeRuleIds, addRules });
      return rules.length - addRules.length;
    } catch (e) {
      const m = /id (\d+)/i.exec(String(e && e.message || e));
      if (m) { const bad = +m[1]; addRules = addRules.filter(r => r.id !== bad); continue; }
      if (addRules.some(r => r.id >= ID_DELTA)) { addRules = addRules.filter(r => r.id < ID_DELTA); continue; }
      if (addRules.some(r => r.id >= ID_USER)) { addRules = addRules.filter(r => r.id < ID_USER); continue; }
      throw e;
    }
  }
  return rules.length - addRules.length;
}

export async function syncDynamicRules() {
  const settings = await getSettings();
  const meta = await getBuildMeta();
  const rules = [];
  const off = Object.entries(settings.sites).filter(([, m]) => m === 'off').map(([s]) => s).sort();
  if (off.length) {
    rules.push({ id: ID_OFF_SITES, priority: 100, action: { type: 'allowAllRequests' }, condition: { requestDomains: off, resourceTypes: ['main_frame'] } });
  }
  if (settings.paused) {
    rules.push({ id: ID_PAUSE, priority: 100, action: { type: 'allowAllRequests' }, condition: { resourceTypes: ['main_frame'] } });
  }

  const maxRules = (DNR.MAX_NUMBER_OF_DYNAMIC_RULES || 30000) - 10;
  const maxUnsafe = (DNR.MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES || 5000) - 10;
  const maxRegex = Math.min(DNR.MAX_NUMBER_OF_REGEX_RULES || 1000, 900);
  let unsafe = 0, regex = 0, skipped = 0;
  const tryAdd = async (r, id) => {
    if (rules.length >= maxRules) { skipped++; return; }
    if (isUnsafe(r) && unsafe >= maxUnsafe) { skipped++; return; }
    if (r.condition.regexFilter !== undefined) {
      if (regex >= maxRegex || !(await regexOk(r))) { skipped++; return; }
      regex++;
    }
    if (isUnsafe(r)) unsafe++;
    rules.push({ id, ...r });
  };

  let userCount = 0;
  if (settings.userFilters.trim()) {
    const u = compileUserFilters(settings.userFilters);
    let id = ID_USER;
    for (const r of u.rules.slice(0, 40000)) { await tryAdd(r, id++); userCount++; }
  }

  const enabled = meta.lists.filter(l => isListEnabled(settings, l));
  const stored = await chrome.storage.local.get(enabled.map(l => 'delta:' + l.id));
  let id = ID_DELTA;
  for (const l of enabled) {
    const d = stored['delta:' + l.id];
    if (d) for (const r of d.add) {
      if (redirectsToCode(r)) { skipped++; continue; }
      await tryAdd(r, id++);
    }
  }
  const dropped = await replaceDynamicRules(rules);

  // Static rules that the fresh lists no longer contain.
  const maxDisabled = (DNR.MAX_NUMBER_OF_DISABLED_STATIC_RULES || 5000) - 10;
  let disabledTotal = 0;
  for (const l of meta.lists) {
    const d = isListEnabled(settings, l) ? stored['delta:' + l.id] : null;
    const room = Math.max(0, maxDisabled - disabledTotal);
    const want = new Set(d ? d.disable.slice(0, room) : []);
    disabledTotal += want.size;
    let cur = [];
    try { cur = await DNR.getDisabledRuleIds({ rulesetId: l.id }); } catch { continue; }
    const curSet = new Set(cur);
    const enableRuleIds = cur.filter(x => !want.has(x));
    const disableRuleIds = [...want].filter(x => !curSet.has(x));
    if (enableRuleIds.length || disableRuleIds.length) {
      await DNR.updateStaticRules({ rulesetId: l.id, enableRuleIds, disableRuleIds }).catch(() => {});
    }
  }
  await chrome.storage.local.set({ dynamicInfo: { total: rules.length, user: userCount, skipped: skipped + dropped, at: Date.now() } });
}

// ---------------------------------------------------------- content scripts

const sitePattern = s => (/^[\d.]+$/.test(s) ? `*://${s}/*` : `*://*.${s}/*`);

export async function syncContentScripts() {
  const settings = await getSettings();
  const scripts = [];
  if (!settings.paused) {
    const sl = await fetchJson('data/scriptlets.json');
    const offSites = Object.entries(settings.sites).filter(([, m]) => m === 'off').map(([s]) => sitePattern(s));
    const exclude = offSites.concat(sl.excludeMatches || []);
    for (const r of sl.scripts) {
      const reg = {
        id: r.id, js: [r.file], matches: r.matches, allFrames: true, matchOriginAsFallback: true,
        runAt: 'document_start', world: 'MAIN', persistAcrossSessions: true,
      };
      if (exclude.length) reg.excludeMatches = exclude;
      scripts.push(reg);
    }
    let advMatches, advExclude = [];
    if (settings.defaultMode === 'advanced') {
      advMatches = ['<all_urls>'];
      advExclude = Object.entries(settings.sites).filter(([, m]) => m !== 'advanced').map(([s]) => sitePattern(s));
    } else {
      advMatches = Object.entries(settings.sites).filter(([, m]) => m === 'advanced').map(([s]) => sitePattern(s));
    }
    if (advMatches.length) {
      const common = { matches: advMatches, allFrames: true, matchOriginAsFallback: true, runAt: 'document_start', persistAcrossSessions: true };
      if (advExclude.length) common.excludeMatches = advExclude;
      scripts.push({ id: 'guard-main', js: ['content/guard-main.js'], world: 'MAIN', ...common });
      scripts.push({ id: 'guard-iso', js: ['content/guard-iso.js'], world: 'ISOLATED', ...common });
    }
  }
  const existing = await chrome.scripting.getRegisteredContentScripts();
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map(s => s.id) });
  if (!scripts.length) return;
  try {
    await chrome.scripting.registerContentScripts(scripts);
  } catch {
    for (const s of scripts) await chrome.scripting.registerContentScripts([s]).catch(e => console.warn('register', s.id, e));
  }
}

// ------------------------------------------------------------- live updates

let updating = null;

async function fetchText(url) {
  const res = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length < 50 || /^\s*<(!doctype|html)/i.test(text)) throw new Error('Not a filter list');
  return text;
}

async function downloadList(list) {
  let lastErr;
  for (const url of list.urls) {
    try {
      const raw = await fetchText(url);
      return await expandList(raw, url, fetchText);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('No URL');
}

async function computeDelta(listId, rules) {
  const bundled = await fetchJson(`rulesets/${listId}.json`);
  const staticKeys = new Map();
  for (const r of bundled) staticKeys.set(ruleKey(r), r.id);
  const fresh = new Set();
  const add = [];
  for (const r of rules) {
    const k = JSON.stringify(r);
    fresh.add(k);
    if (!staticKeys.has(k)) add.push(r);
  }
  const disable = [];
  for (const [k, id] of staticKeys) if (!fresh.has(k)) disable.push(id);
  return { add, disable };
}

export async function getLiveState() {
  const { liveState } = await chrome.storage.local.get('liveState');
  return liveState || {};
}

export async function resetLiveData() {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter(k => /^(cos|pop|delta):/.test(k));
  if (keys.length) await chrome.storage.local.remove(keys);
  const meta = await getBuildMeta();
  const liveState = {};
  for (const l of meta.lists) liveState[l.id] = { checkedAt: meta.builtAt, updatedAt: meta.builtAt, version: l.version, bundled: true };
  await chrome.storage.local.set({ liveState });
}

export function updateLists({ force = false, only = null } = {}) {
  if (updating) return updating;
  updating = (async () => {
    const settings = await getSettings();
    const meta = await getBuildMeta();
    const state = await getLiveState();
    let changed = false;
    for (const l of meta.lists) {
      if (only && l.id !== only) continue;
      if (!isListEnabled(settings, l)) continue;
      const s = state[l.id] || {};
      const expires = s.expiresMs || 2 * 86400000;
      if (!force && s.checkedAt && Date.now() - s.checkedAt < expires) continue;
      try {
        const text = await downloadList(l);
        const hash = fnv1a(text).toString(36) + ':' + text.length;
        const header = listHeader(text);
        if (hash === s.hash) {
          state[l.id] = { ...s, checkedAt: Date.now(), error: undefined };
          continue;
        }
        const compiled = compileList(text);
        const delta = await computeDelta(l.id, compiled.rules);
        const bundledCos = await fetchJson(`data/cosmetic/${l.id}.json`);
        compiled.cosmetic.proc = bundledCos.proc || {};
        await chrome.storage.local.set({
          ['cos:' + l.id]: compiled.cosmetic,
          ['pop:' + l.id]: compiled.popup,
          ['delta:' + l.id]: delta,
        });
        state[l.id] = {
          checkedAt: Date.now(), updatedAt: Date.now(), version: header.version, expiresMs: header.expiresMs,
          hash, added: delta.add.length, removed: delta.disable.length, rules: compiled.rules.length,
        };
        changed = true;
      } catch (e) {
        // Try again in an hour rather than hammering the server.
        state[l.id] = { ...s, checkedAt: Date.now() - expires + 3600000, error: String(e && e.message || e) };
      }
    }
    await chrome.storage.local.set({ liveState: state });
    if (changed) {
      await syncDynamicRules();
      invalidateEngine();
    }
    return changed;
  })().finally(() => { updating = null; });
  return updating;
}

export function isUpdating() {
  return !!updating;
}
