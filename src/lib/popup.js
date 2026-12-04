// Matches `$popup` filters (e.g. ||adnetwork.com^$popup or *$popup,domain=site.com)
// against new tabs. Chrome's network rules cannot tell a pop-up from a normal navigation,
// so the service worker does this check itself when a page opens a new tab.

import { hostAncestors, siteOf } from './domain.js';

export function abpToRegExp(p, matchCase) {
  let re = '';
  let i = 0;
  let end = '';
  if (p.startsWith('||')) { re = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^\\/?#]*\\.)?'; i = 2; }
  else if (p.startsWith('|')) { re = '^'; i = 1; }
  if (p.length > i && p.endsWith('|')) { end = '$'; p = p.slice(0, -1); }
  for (; i < p.length; i++) {
    const c = p[i];
    if (c === '*') re += '.*';
    else if (c === '^') re += '(?:[^\\w.%-]|$)';
    else re += c.replace(/[.+?${}()|[\]\\\/]/g, '\\$&');
  }
  return new RegExp(re + end, matchCase ? '' : 'i');
}

const domainMatch = (host, list) => list.some(d => host === d || host.endsWith('.' + d));

export class PopupMatcher {
  constructor() {
    this.byHost = new Map();
    this.others = [];
    this.size = 0;
  }
  add(entries) {
    for (const e of entries || []) {
      this.size++;
      if (e.h) {
        if (!this.byHost.has(e.h)) this.byHost.set(e.h, []);
        this.byHost.get(e.h).push(e);
      } else {
        this.others.push(e);
      }
    }
  }
  _test(e, url, urlHost, openerHost) {
    if (e.d && !domainMatch(openerHost, e.d)) return false;
    if (e.nd && domainMatch(openerHost, e.nd)) return false;
    if (e.party) {
      const third = siteOf(urlHost) !== siteOf(openerHost);
      if ((e.party === 'third') !== third) return false;
    }
    if (e.h) return true;
    if (e.re !== undefined || e.p) {
      if (!e._rx) {
        try { e._rx = e.re !== undefined ? new RegExp(e.re, e.mc ? '' : 'i') : abpToRegExp(e.p, e.mc); }
        catch { e._rx = /$^/; }
      }
      return e._rx.test(url);
    }
    return true; // pattern-less, e.g. *$popup,domain=site.com
  }
  // Returns 'block', 'allow' (explicit exception) or null.
  match(url, openerHost) {
    let urlHost;
    try { urlHost = new URL(url).hostname; } catch { return null; }
    if (!/^https?:/.test(url) && url !== 'about:blank') return null;
    const cands = [];
    for (const h of hostAncestors(urlHost)) {
      const l = this.byHost.get(h);
      if (l) cands.push(...l);
    }
    let block = false, allow = false;
    for (const e of cands.concat(this.others)) {
      if (!this._test(e, url, urlHost, openerHost)) continue;
      if (e.x) allow = true;
      else if (e.i) return 'block';
      else block = true;
    }
    return allow ? 'allow' : block ? 'block' : null;
  }
}
