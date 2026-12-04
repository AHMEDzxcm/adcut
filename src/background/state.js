// Settings, statistics and the in-memory filtering engine (cosmetic + pop-up filters).
import { siteOf, hostAncestors, entityCandidates } from '../lib/domain.js';
import { PopupMatcher } from '../lib/popup.js';
import { compileList } from '../lib/compiler.js';

// ------------------------------------------------------------------ settings

const DEFAULTS = {
  paused: false,
  defaultMode: 'standard', // 'standard' | 'advanced'
  sites: {},               // site -> 'off' | 'standard' | 'advanced'
  popupAllow: {},          // site -> [host, ...] pop-up / redirect destinations always allowed
  lists: {},               // listId -> boolean (overrides the list default)
  userFilters: '',
  autoUpdate: true,
  toasts: true,
};

let settingsCache = null;

export async function getSettings() {
  if (settingsCache) return settingsCache;
  const { settings } = await chrome.storage.local.get('settings');
  settingsCache = { ...structuredClone(DEFAULTS), ...(settings || {}) };
  return settingsCache;
}

export async function saveSettings(patch) {
  const s = await getSettings();
  Object.assign(s, patch);
  await chrome.storage.local.set({ settings: s });
  return s;
}

export function modeFor(settings, site) {
  if (settings.paused) return 'off';
  return settings.sites[site] || settings.defaultMode;
}

export function isListEnabled(settings, list) {
  return settings.lists[list.id] ?? list.enabled;
}

// --------------------------------------------------------------------- stats

let stats = null;
let statsTimer = 0;

export async function getStats() {
  if (!stats) {
    const r = await chrome.storage.local.get('stats');
    stats = r.stats || { popups: 0, traps: 0, redirects: 0, since: Date.now() };
  }
  return stats;
}

export async function bumpStat(key, n = 1) {
  const s = await getStats();
  s[key] = (s[key] || 0) + n;
  clearTimeout(statsTimer);
  statsTimer = setTimeout(() => chrome.storage.local.set({ stats: s }), 2000);
}

export async function resetStats() {
  stats = { popups: 0, traps: 0, redirects: 0, since: Date.now() };
  await chrome.storage.local.set({ stats });
}

// -------------------------------------------------------------------- engine

export async function fetchJson(path) {
  const res = await fetch(chrome.runtime.getURL(path));
  return res.json();
}

let buildMeta = null;
export async function getBuildMeta() {
  if (!buildMeta) buildMeta = await fetchJson('data/lists.json');
  return buildMeta;
}

let enginePromise = null;

export function invalidateEngine() {
  enginePromise = null;
}

export function getEngine() {
  if (!enginePromise) enginePromise = buildEngine().catch(e => { enginePromise = null; throw e; });
  return enginePromise;
}

const prepare = c => ({
  spec: c.spec || {}, specEx: c.specEx || {}, genLow: c.genLow || {}, genHigh: c.genHigh || [],
  proc: c.proc || {}, gh: new Set(c.ghide || []), eh: new Set(c.ehide || []), sh: new Set(c.shide || []),
});

export function compileUserFilters(text) {
  // Scriptlet (+js) lines in user filters are ignored on purpose: only bundled lists may
  // select scriptlets. Network and cosmetic user filters are supported.
  return compileList(text || '', { maxRegex: 200 });
}

async function buildEngine() {
  const settings = await getSettings();
  const meta = await getBuildMeta();
  const enabled = meta.lists.filter(l => isListEnabled(settings, l));
  const keys = enabled.flatMap(l => ['cos:' + l.id, 'pop:' + l.id]);
  const live = keys.length ? await chrome.storage.local.get(keys) : {};
  const cos = [];
  const popup = new PopupMatcher();
  await Promise.all(enabled.map(async l => {
    const [c, p] = await Promise.all([
      live['cos:' + l.id] || fetchJson(`data/cosmetic/${l.id}.json`),
      live['pop:' + l.id] || fetchJson(`data/popup/${l.id}.json`),
    ]);
    cos.push(prepare(c));
    popup.add(p);
  }));
  if (settings.userFilters.trim()) {
    const u = compileUserFilters(settings.userFilters);
    cos.push(prepare(u.cosmetic));
    popup.add(u.popup);
  }
  const genHigh = [...new Set(cos.flatMap(c => c.genHigh))];
  return { cos, popup, genHigh, cache: new Map() };
}

// Cosmetic filters that apply to a frame whose hostname is `host`.
export function cosmeticFor(engine, host) {
  const hit = engine.cache.get(host);
  if (hit) return hit;
  const anc = hostAncestors(host);
  const keys = anc.concat(entityCandidates(host));
  const ex = new Set();
  let ghide = false, ehide = false, shide = false;
  for (const c of engine.cos) {
    for (const k of keys) {
      const e = c.specEx[k];
      if (e) for (const s of e) ex.add(s);
    }
    for (const h of anc) {
      if (c.gh.has(h)) ghide = true;
      if (c.eh.has(h)) ehide = true;
      if (c.sh.has(h)) shide = true;
    }
  }
  const spec = [], proc = [];
  if (!ehide) {
    for (const c of engine.cos) {
      for (const k of keys) {
        if (!shide) { const l = c.spec[k]; if (l) for (const s of l) if (!ex.has(s)) spec.push(s); }
        const p = c.proc[k];
        if (p) for (const s of p) if (!ex.has(s)) proc.push(s);
      }
    }
  }
  const out = { ex, ghide: ghide || ehide, ehide, spec: [...new Set(spec)], proc: [...new Set(proc)] };
  if (engine.cache.size > 300) engine.cache.clear();
  engine.cache.set(host, out);
  return out;
}

export function genericFor(engine, info, tokens) {
  const out = [];
  if (info.ghide) return out;
  for (const t of tokens) {
    if (typeof t !== 'string' || t.length > 256) continue;
    for (const c of engine.cos) {
      const l = c.genLow[t];
      if (l) for (const s of l) if (!info.ex.has(s)) out.push(s);
    }
  }
  return out;
}

export function cssFor(selectors) {
  let css = '';
  for (const s of selectors) {
    const m = /^(.+?):style\((.+)\)$/.exec(s);
    css += m ? `${m[1]}{${m[2]}}\n` : `${s}{display:none!important}\n`;
  }
  return css;
}

export { siteOf };
