// Parser for Adblock Plus / uBlock Origin / AdGuard filter syntax.
// Produces plain objects; anything we cannot honour faithfully is dropped (returns null),
// because a half-understood filter is more likely to break a site than to help.

import { toASCIIHost } from './domain.js';

const TYPE_MAP = {
  script: ['script'], image: ['image'], img: ['image'], stylesheet: ['stylesheet'], css: ['stylesheet'],
  object: ['object'], 'object-subrequest': ['object'], xmlhttprequest: ['xmlhttprequest'],
  xhr: ['xmlhttprequest'], subdocument: ['sub_frame'], frame: ['sub_frame'], ping: ['ping'],
  beacon: ['ping'], websocket: ['websocket'], media: ['media'], font: ['font'], other: ['other'],
  document: ['main_frame'], doc: ['main_frame'],
};

const IGNORED_OPTIONS = new Set(['_', '__', 'cname', 'reason', 'webrtc']);
const METHODS = new Set(['connect', 'delete', 'get', 'head', 'options', 'patch', 'post', 'put']);

export const PROCEDURAL_RE = /:(?:has-text|-abp-contains|contains|-abp-has|upward|nth-ancestor|xpath|matches-css(?:-before|-after)?|matches-attr|matches-path|matches-prop|matches-media|min-text-length|watch-attr|others|remove|remove-attr|remove-class|style|if|if-not|-abp-properties|shadow)\(/;

const COSMETIC_SEP_RE = /^(.*?)(#@?(?:\$\??|\?|%)?#)(.*)$/;
const DOMAIN_LIST_RE = /^[^\s\/|^$"'`{}\[\]\\]*$/;

export function parseLine(line) {
  if (!line || line.length > 4096) return null;
  const c0 = line.charCodeAt(0);
  if (c0 === 33 /* ! */ || c0 === 91 /* [ */) return null;
  if (c0 === 35 /* # */ && (line.length === 1 || line[1] === ' ')) return null;

  // hosts-file style lines
  const hosts = /^(?:0\.0\.0\.0|127\.0\.0\.1|::1?)\s+([^\s#]+)/.exec(line);
  if (hosts) {
    const h = toASCIIHost(hosts[1]);
    if (!h || h === 'localhost' || h === '0.0.0.0' || !h.includes('.')) return null;
    return parseNetwork('||' + h + '^');
  }

  if (line.includes('#')) {
    const m = COSMETIC_SEP_RE.exec(line);
    if (m && DOMAIN_LIST_RE.test(m[1])) return parseCosmetic(m[1], m[2], m[3].trim(), line);
  }
  if (line.includes('$$') || line.includes('$@$')) return null; // AdGuard HTML filtering
  return parseNetwork(line);
}

function parseDomains(str) {
  const inc = [], exc = [];
  if (!str) return { inc, exc };
  for (let d of str.split(',')) {
    d = d.trim();
    if (!d) continue;
    let neg = false;
    if (d.startsWith('~')) { neg = true; d = d.slice(1); }
    const isEntity = d.endsWith('.*');
    let h = isEntity ? d.slice(0, -2) : d;
    h = toASCIIHost(h);
    if (!h || !/^[a-z0-9_.*-]+$/.test(h)) return null;
    if (isEntity) h += '.*';
    (neg ? exc : inc).push(h);
  }
  return { inc, exc };
}

// ---------------------------------------------------------------- cosmetic

function splitScriptletArgs(s) {
  const args = [];
  let i = 0;
  while (i <= s.length) {
    while (s[i] === ' ') i++;
    const q = s[i];
    let arg = '';
    if (q === '"' || q === "'" || q === '`') {
      const end = (() => {
        for (let j = i + 1; j < s.length; j++) {
          if (s[j] === '\\') { j++; continue; }
          if (s[j] === q) return j;
        }
        return -1;
      })();
      if (end !== -1) {
        arg = s.slice(i + 1, end).replace(new RegExp('\\\\' + q, 'g'), q);
        i = end + 1;
        while (s[i] === ' ') i++;
        if (i < s.length && s[i] !== ',') return null;
        args.push(arg);
        i++;
        continue;
      }
    }
    let j = i;
    for (; j < s.length; j++) {
      if (s[j] === '\\' && s[j + 1] === ',') { arg += ','; j++; continue; }
      if (s[j] === ',') break;
      arg += s[j];
    }
    args.push(arg.trim());
    i = j + 1;
  }
  return args;
}

function parseCosmetic(domainStr, sep, body, raw) {
  const domains = parseDomains(domainStr);
  if (!domains || !body) return null;
  const ex = sep.includes('@');
  const kind = sep.replace('@', '');

  if (kind === '#%#' || kind === '#$?#') return null; // raw JavaScript / unsupported

  if (kind === '#$#') {
    // AdGuard CSS injection: selector { declarations }
    const m = /^(.+?)\s*\{([^{}]*)\}\s*$/.exec(body);
    if (!m) return null; // ABP snippets are not supported
    const decl = m[2].trim();
    if (/^remove\s*:\s*true\s*;?$/.test(decl)) return cosmeticSelector(domains, ex, m[1] + ':remove()', raw);
    return cosmeticSelector(domains, ex, m[1] + ':style(' + decl + ')', raw);
  }

  if (kind === '##' && body.startsWith('+js(')) {
    if (!body.endsWith(')')) return null;
    const inner = body.slice(4, -1).trim();
    if (inner === '') return ex ? { t: 'js', ex, domains, name: '', args: [], raw } : null;
    const args = splitScriptletArgs(inner);
    if (!args || !args[0]) return null;
    let name = args.shift();
    if (name.endsWith('.js')) name = name.slice(0, -3);
    return { t: 'js', ex, domains, name, args, raw };
  }
  if (body.startsWith('^') || body.startsWith('+')) return null; // HTML filtering etc.
  return cosmeticSelector(domains, ex, body, raw);
}

function cosmeticSelector(domains, ex, sel, raw) {
  sel = sel.trim();
  if (!sel || sel.length > 2048) return null;
  if (/[{}]/.test(sel.replace(/:style\([^]*\)$/, ''))) return null;
  const procedural = PROCEDURAL_RE.test(sel);
  const out = { t: 'css', ex, domains, sel, raw };
  if (procedural) {
    const st = /^(.+?):style\((.+)\)$/.exec(sel);
    if (st && !PROCEDURAL_RE.test(st[1])) {
      if (/url\(|expression|\\|\/\*|[{}]/i.test(st[2])) return null;
      out.style = st[2].trim();
      out.sel = st[1].trim();
    } else {
      out.proc = true;
    }
  }
  return out;
}

// ----------------------------------------------------------------- network

function splitOptions(s) {
  const out = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === ',') { cur += '\\,'; i++; continue; }
    if (c === ',') { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

const OPTION_TOKEN_RE = /^~?[a-z0-9_-]+(=.*)?$/i;

function parseDomainOption(val, f, which) {
  const inc = [], exc = [];
  for (let d of String(val || '').split('|')) {
    d = d.trim();
    if (!d) continue;
    let neg = false;
    if (d.startsWith('~')) { neg = true; d = d.slice(1); }
    if (d.startsWith('/')) return false; // regex domains: unsupported
    if (d.endsWith('.*')) {
      // DNR cannot express entity wildcards. Dropping an include keeps the filter narrower
      // (safe); dropping an exclusion would make it broader, so give up instead.
      if (neg) return false;
      f.droppedEntity = true;
      continue;
    }
    const h = toASCIIHost(d);
    if (!h || !/^[a-z0-9_.-]+$/.test(h)) return false;
    (neg ? exc : inc).push(h);
  }
  if (inc.length === 0 && exc.length === 0) return false;
  if (inc.length === 0 && f.droppedEntity) return false;
  if (which === 'initiator') {
    if (inc.length) f.initiatorDomains = inc;
    if (exc.length) f.excludedInitiatorDomains = exc;
  } else {
    if (inc.length) f.requestDomains = inc;
    if (exc.length) f.excludedRequestDomains = exc;
  }
  return true;
}

export function parseNetwork(line) {
  const f = { t: 'net', raw: line, ex: false };
  let s = line;
  if (s.startsWith('@@')) { f.ex = true; s = s.slice(2); }

  let pattern = s, optStr = null;
  const d = s.lastIndexOf('$');
  if (d !== -1) {
    const cand = s.slice(d + 1);
    const toks = splitOptions(cand);
    if (cand !== '' && toks.every(t => OPTION_TOKEN_RE.test(t))) {
      pattern = s.slice(0, d);
      optStr = cand;
    }
  }

  const types = new Set(), notTypes = new Set();
  const optNames = [];
  if (optStr !== null) {
    for (const tok of splitOptions(optStr)) {
      const neg = tok.startsWith('~');
      let name = neg ? tok.slice(1) : tok;
      let val = null;
      const eq = name.indexOf('=');
      if (eq !== -1) { val = name.slice(eq + 1).replace(/\\,/g, ','); name = name.slice(0, eq); }
      name = name.toLowerCase();
      if (name !== 'badfilter') optNames.push(tok.toLowerCase());
      if (TYPE_MAP[name]) {
        for (const t of TYPE_MAP[name]) (neg ? notTypes : types).add(t);
        if (name === 'document' || name === 'doc') f.doc = !neg;
        continue;
      }
      if (IGNORED_OPTIONS.has(name)) continue;
      switch (name) {
        case 'third-party': case '3p': case 'strict3p': f.party = neg ? 'first' : 'third'; break;
        case 'first-party': case '1p': case 'strict1p': f.party = neg ? 'third' : 'first'; break;
        case 'domain': case 'from':
          if (!parseDomainOption(val, f, 'initiator')) return null; break;
        case 'to':
          if (!parseDomainOption(val, f, 'request')) return null; break;
        case 'denyallow': {
          const list = String(val || '').split('|').map(x => toASCIIHost(x.trim())).filter(Boolean);
          if (!list.length || list.some(x => !/^[a-z0-9_.-]+$/.test(x))) return null;
          f.excludedRequestDomains = list;
          break;
        }
        case 'important': f.important = true; break;
        case 'match-case': f.matchCase = true; break;
        case 'badfilter': f.badfilter = true; break;
        case 'popup': case 'popunder': f.popup = !neg; break;
        case 'all': f.all = true; f.popup = true; break;
        case 'generichide': case 'ghide': f.cosEx = 'ghide'; break;
        case 'elemhide': case 'ehide': f.cosEx = 'ehide'; break;
        case 'specifichide': case 'shide': f.cosEx = 'shide'; break;
        case 'redirect': case 'rewrite': {
          let r = String(val || '');
          if (r.startsWith('abp-resource:')) r = r.slice(13);
          r = r.replace(/:\d+$/, '');
          if (!r) return null;
          f.redirect = r;
          break;
        }
        case 'empty': f.redirect = 'noop.txt'; break;
        case 'mp4': f.redirect = 'noopmp4-1s'; break;
        case 'removeparam': case 'queryprune': {
          const v = String(val || '');
          if (v.startsWith('~') || v.startsWith('/') || /[|\s]/.test(v)) return null;
          f.removeparam = v;
          break;
        }
        case 'csp':
          if (!val) return null;
          f.csp = val; break;
        case 'inline-script': f.csp = "script-src 'unsafe-eval' * blob: data:"; break;
        case 'inline-font': f.csp = 'font-src *'; break;
        case 'method': {
          for (let m of String(val || '').split('|')) {
            m = m.trim().toLowerCase();
            const mneg = m.startsWith('~');
            if (mneg) m = m.slice(1);
            if (!METHODS.has(m)) return null;
            const key = mneg ? 'excludedMethods' : 'methods';
            (f[key] = f[key] || []).push(m);
          }
          break;
        }
        default:
          return null; // redirect-rule, header, permissions, replace, urlskip, ... unsupported
      }
    }
  }
  f.types = [...types].sort();
  f.notTypes = [...notTypes].sort();
  f.key = (f.ex ? '@@' : '') + pattern + (optNames.length ? '$' + optNames.sort().join(',') : '');

  if (f.cosEx) {
    if (!f.ex) return null;
    const m = /^\|\|([a-z0-9.\-_]+)\^?\|?$/i.exec(pattern);
    if (!m) return null;
    f.host = m[1].toLowerCase();
    return f;
  }

  if (pattern.length > 2 && pattern.startsWith('/') && pattern.endsWith('/')) {
    f.re = pattern.slice(1, -1);
    return f;
  }

  pattern = pattern.replace(/\*{2,}/g, '*');
  if (pattern.startsWith('||*')) pattern = pattern.slice(2);
  if (pattern.startsWith('|*')) pattern = pattern.slice(1);
  pattern = pattern.replace(/^\*+/, '');
  if (pattern.endsWith('*') && !pattern.endsWith('\\*')) pattern = pattern.replace(/\*+$/, '');
  if (pattern === '|' || pattern === '||' || pattern === '^') pattern = '';
  if (/\s/.test(pattern)) return null;
  if (!f.matchCase) pattern = pattern.toLowerCase();
  if (/[^\x21-\x7e]/.test(pattern)) {
    const m = /^\|\|([^\/^*|:?]+)(.*)$/.exec(pattern);
    if (!m) return null;
    const h = toASCIIHost(m[1]);
    if (!h || /[^\x21-\x7e]/.test(m[2])) return null;
    pattern = '||' + h + m[2];
  }
  const hm = /^\|\|([a-z0-9_-]+(?:\.[a-z0-9_-]+)+)\^?$/.exec(pattern);
  if (hm) f.host = hm[1];
  f.pattern = pattern;

  // A pattern-less filter needs something to narrow it down, or it would hit every request.
  if (!pattern && !f.initiatorDomains && !f.requestDomains && !f.removeparam) return null;
  return f;
}
