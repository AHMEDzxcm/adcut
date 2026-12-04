// Turns filter-list text into:
//   - declarativeNetRequest rules (network blocking, done by Chrome itself)
//   - cosmetic data (CSS selectors to hide, procedural selectors)
//   - pop-up filters ($popup), applied by the service worker to new tabs
//   - scriptlet filters (only used at build time; see build/build.mjs)
// It is deterministic: the same text always yields the same rules, which lets the
// service worker diff a freshly downloaded list against the rules bundled at build time.

import { parseLine } from './parser.js';
import { fnv1a } from './domain.js';
import { RESOURCES } from './resources.js';

export const PRIORITY = {
  block: 10, redirect: 11, modify: 12, allow: 20, important: 30, importantRedirect: 31, user: 100,
};

const ALL_TYPES = [
  'csp_report', 'font', 'image', 'main_frame', 'media', 'object', 'other', 'ping', 'script',
  'stylesheet', 'sub_frame', 'webbundle', 'websocket', 'webtransport', 'xmlhttprequest',
];
const BLOCKED_PAGE = '/ui/blocked.html';
const uniqSort = a => [...new Set(a)].sort();

export function parseListText(text) {
  const network = [], cosmetic = [], scriptlets = [];
  const bad = new Set();
  let lines = 0, skipped = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.charCodeAt(0) === 33) continue;
    lines++;
    const f = parseLine(line);
    if (!f) { skipped++; continue; }
    if (f.t === 'net') {
      if (f.badfilter) bad.add(f.key);
      else network.push(f);
    } else if (f.t === 'css') cosmetic.push(f);
    else if (f.t === 'js') scriptlets.push(f);
  }
  return {
    network: bad.size ? network.filter(f => !bad.has(f.key)) : network,
    cosmetic, scriptlets, stats: { lines, skipped },
  };
}

// RE2 (used by Chrome for regexFilter) lacks look-arounds, back-references and a few escapes.
export function re2Compatible(re) {
  if (re.length > 400 || /[^\x20-\x7e]/.test(re)) return false;
  if (/\(\?[=!<]|\\[1-9]|\\k<|\\u|\\c|\[\^\]/.test(re)) return false;
  for (const m of re.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
    if (+m[1] > 1000 || (m[2] && +m[2] > 1000)) return false;
  }
  try { new RegExp(re); } catch { return false; }
  return true;
}

function convertFilter(f) {
  let types = f.all ? ALL_TYPES.slice() : f.types.slice();
  if (f.popup && !f.all && types.length === 0) return null; // pop-up only
  const notTypes = f.notTypes.filter(t => !types.includes(t));
  const cond = {};
  if (f.re !== undefined) {
    if (!re2Compatible(f.re)) return null;
    cond.regexFilter = f.re;
  } else if (f.pattern) {
    cond.urlFilter = f.pattern;
  }
  if (f.matchCase) cond.isUrlFilterCaseSensitive = true;
  if (f.initiatorDomains) cond.initiatorDomains = uniqSort(f.initiatorDomains);
  if (f.excludedInitiatorDomains) cond.excludedInitiatorDomains = uniqSort(f.excludedInitiatorDomains);
  if (f.requestDomains) cond.requestDomains = uniqSort(f.requestDomains);
  if (f.excludedRequestDomains) cond.excludedRequestDomains = uniqSort(f.excludedRequestDomains);
  if (f.party) cond.domainType = f.party === 'third' ? 'thirdParty' : 'firstParty';
  if (f.methods) cond.requestMethods = uniqSort(f.methods);
  if (f.excludedMethods) cond.excludedRequestMethods = uniqSort(f.excludedMethods);

  const withTypes = (t) => {
    const c = { ...cond };
    if (t.length) c.resourceTypes = uniqSort(t);
    else if (notTypes.length) c.excludedResourceTypes = uniqSort([...notTypes, 'main_frame']);
    return c;
  };

  if (f.ex) {
    if (f.redirect || f.csp || f.removeparam !== undefined) return null;
    if (f.doc) return [{ priority: PRIORITY.allow, action: { type: 'allowAllRequests' }, condition: withTypes(['main_frame', 'sub_frame']) }];
    return [{ priority: PRIORITY.allow, action: { type: 'allow' }, condition: withTypes(types) }];
  }
  if (f.removeparam !== undefined) {
    if (f.removeparam === '' && !cond.urlFilter && !cond.regexFilter) return null;
    const transform = f.removeparam === ''
      ? { query: '' }
      : { queryTransform: { removeParams: [f.removeparam] } };
    if (!cond.urlFilter && !cond.regexFilter) cond.urlFilter = f.removeparam + '=';
    return [{
      priority: PRIORITY.modify, action: { type: 'redirect', redirect: { transform } },
      condition: withTypes(types.length ? types : ['main_frame', 'sub_frame', 'xmlhttprequest']),
    }];
  }
  if (f.csp) {
    const t = types.length ? types.filter(x => x === 'main_frame' || x === 'sub_frame') : ['main_frame', 'sub_frame'];
    if (!t.length || /[\r\n]/.test(f.csp)) return null;
    return [{
      priority: PRIORITY.modify,
      action: { type: 'modifyHeaders', responseHeaders: [{ header: 'content-security-policy', operation: 'append', value: f.csp }] },
      condition: withTypes(t),
    }];
  }
  const out = [];
  const imp = !!f.important;
  if (types.includes('main_frame')) {
    out.push({
      priority: imp ? PRIORITY.important : PRIORITY.block,
      action: { type: 'redirect', redirect: { extensionPath: BLOCKED_PAGE } },
      condition: withTypes(['main_frame']),
    });
    types = types.filter(t => t !== 'main_frame');
    if (!types.length) return out;
  }
  if (f.redirect && RESOURCES[f.redirect]) {
    out.push({
      priority: imp ? PRIORITY.importantRedirect : PRIORITY.redirect,
      action: { type: 'redirect', redirect: { extensionPath: '/res/' + RESOURCES[f.redirect] } },
      condition: withTypes(types),
    });
    return out;
  }
  out.push({ priority: imp ? PRIORITY.important : PRIORITY.block, action: { type: 'block' }, condition: withTypes(types) });
  return out;
}

function popupEntry(f) {
  const e = {};
  if (f.ex) e.x = 1;
  if (f.important) e.i = 1;
  if (f.re !== undefined) e.re = f.re;
  else if (f.host) e.h = f.host;
  else if (f.pattern) e.p = f.pattern;
  if (f.matchCase) e.mc = 1;
  if (f.initiatorDomains) e.d = f.initiatorDomains;
  if (f.excludedInitiatorDomains) e.nd = f.excludedInitiatorDomains;
  if (f.party) e.party = f.party;
  return e;
}

// Hostname-only filters (||host^) that share every other property are merged into one rule
// with a requestDomains list, split into 16 stable buckets so a list update only touches a few.
export function networkToDnr(filters, { maxRegex = 900 } = {}) {
  const singles = [], groups = new Map(), popup = [];
  const cosEx = { ghide: [], ehide: [], shide: [] };
  let unsupported = 0, regexCount = 0;
  for (const f of filters) {
    if (f.cosEx) { cosEx[f.cosEx].push(f.host); continue; }
    if (f.ex && f.doc && f.host) cosEx.ehide.push(f.host);
    if (f.popup) popup.push(popupEntry(f));
    const rules = convertFilter(f);
    if (!rules) { if (!f.popup) unsupported++; continue; }
    for (const r of rules) {
      const c = r.condition;
      if (c.regexFilter !== undefined) {
        if (regexCount >= maxRegex) { unsupported++; continue; }
        regexCount++;
      }
      if (f.host && (c.urlFilter === '||' + f.host + '^' || c.urlFilter === '||' + f.host) &&
          !c.requestDomains && !c.excludedRequestDomains) {
        const { urlFilter, ...rest } = c;
        const tpl = { priority: r.priority, action: r.action, condition: rest };
        const key = JSON.stringify(tpl);
        let g = groups.get(key);
        if (!g) groups.set(key, g = { tpl, hosts: new Set() });
        g.hosts.add(f.host);
      } else {
        singles.push(r);
      }
    }
  }
  const out = [];
  for (const { tpl, hosts } of groups.values()) {
    const buckets = new Map();
    for (const h of hosts) {
      const b = fnv1a(h) & 15;
      if (!buckets.has(b)) buckets.set(b, []);
      buckets.get(b).push(h);
    }
    for (const b of [...buckets.keys()].sort((x, y) => x - y)) {
      out.push({
        priority: tpl.priority, action: tpl.action,
        condition: { requestDomains: buckets.get(b).sort(), ...tpl.condition },
      });
    }
  }
  const seen = new Set();
  const rules = [];
  for (const r of out.concat(singles)) {
    const k = JSON.stringify(r);
    if (seen.has(k)) continue;
    seen.add(k);
    rules.push(r);
  }
  for (const k of Object.keys(cosEx)) cosEx[k] = uniqSort(cosEx[k]);
  return { rules, popup, cosEx, unsupported };
}

// ----------------------------------------------------------------- cosmetic

export function leadingToken(sel) {
  if (sel.includes(',')) return null;
  const m = /^(?:[a-zA-Z][a-zA-Z0-9-]*|\*)?([.#])(-?[A-Za-z_][\w-]*)(?![\w\\-])/.exec(sel);
  return m ? m[1] + m[2] : null;
}

export function compileCosmetic(filters, cosEx) {
  const spec = {}, specEx = {}, genLow = {}, proc = {};
  let genHigh = [];
  const globalEx = new Set();
  const add = (map, key, v) => { (map[key] || (map[key] = [])).push(v); };
  for (const c of filters) {
    const s = c.style ? `${c.sel}:style(${c.style})` : c.sel;
    const { inc, exc } = c.domains;
    if (c.ex) {
      if (inc.length === 0) globalEx.add(s);
      for (const d of inc) add(specEx, d, s);
      continue;
    }
    if (inc.length === 0) {
      if (c.proc || c.style) continue; // generic procedural/style filters are too costly to run everywhere
      for (const d of exc) add(specEx, d, s);
      const tok = leadingToken(s);
      if (tok) add(genLow, tok, s); else genHigh.push(s);
      continue;
    }
    for (const d of inc) add(c.proc ? proc : spec, d, s);
    for (const d of exc) add(specEx, d, s);
  }
  const clean = (map, dropGlobal) => {
    for (const k of Object.keys(map)) {
      let v = uniqSort(map[k]);
      if (dropGlobal) v = v.filter(s => !globalEx.has(s));
      if (v.length) map[k] = v; else delete map[k];
    }
    return map;
  };
  genHigh = uniqSort(genHigh).filter(s => !globalEx.has(s));
  return {
    spec: clean(spec), specEx: clean(specEx), genLow: clean(genLow, true), genHigh,
    proc: clean(proc),
    ghide: cosEx ? cosEx.ghide : [], ehide: cosEx ? cosEx.ehide : [], shide: cosEx ? cosEx.shide : [],
  };
}

export function compileList(text, opts = {}) {
  const parsed = parseListText(text);
  const net = networkToDnr(parsed.network, opts);
  const cosmetic = compileCosmetic(parsed.cosmetic, net.cosEx);
  return {
    rules: net.rules,
    popup: net.popup,
    cosmetic,
    scriptlets: parsed.scriptlets,
    stats: {
      lines: parsed.stats.lines,
      network: parsed.network.length,
      cosmetic: parsed.cosmetic.length,
      scriptlets: parsed.scriptlets.length,
      rules: net.rules.length,
      popup: net.popup.length,
      skipped: parsed.stats.skipped + net.unsupported,
    },
  };
}

export function ruleKey(rule) {
  const { id, ...rest } = rule;
  return JSON.stringify(rest);
}
