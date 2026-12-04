// Scriptlets: small defusing functions that run in the page (MAIN world) on sites named by
// the bundled filter lists, e.g. `example.com##+js(nowoif)` stops window.open pop-unders.
// All code here is bundled with the extension. Filter lists only choose *which* bundled
// function runs on *which* site with *which* plain-string arguments, and that choice is
// frozen into the package at build time (see build/build.mjs), never downloaded at runtime.
//
// Every scriptlet is (H, ...args) => void, where H is the helper object built by helpers().
// Functions must be self-contained: the build script serializes them with Function#toString.

export function helpers() {
  const H = {};
  const W = self;
  H.escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  H.toRegex = (pattern, flags = '', anchored = false) => {
    if (pattern === '' || pattern === undefined) return /^/;
    const m = /^\/(.+)\/([dgimsuy]*)$/.exec(pattern);
    if (m) { try { return new RegExp(m[1], m[2] || flags); } catch { return /[^\s\S]/; } }
    const esc = H.escape(pattern);
    return new RegExp(anchored ? `^${esc}$` : esc, flags);
  };
  H.options = (extra) => {
    const o = {};
    for (let i = 0; i + 1 < extra.length; i += 2) o[extra[i]] = extra[i + 1];
    return o;
  };
  // Calls fn(node) for every node in the document now and as the parser adds more.
  // Mutation callbacks run before a parser-inserted <script> executes, so script text
  // can still be changed in time.
  H.eachNode = (fn) => {
    const visit = n => {
      fn(n);
      if (n.nodeType === 1) {
        const it = document.createTreeWalker(n, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        for (let c = it.nextNode(); c; c = it.nextNode()) fn(c);
      }
    };
    if (document.documentElement) visit(document.documentElement);
    const mo = new MutationObserver(muts => {
      for (const m of muts) for (const n of m.addedNodes) visit(n);
    });
    mo.observe(document, { childList: true, subtree: true });
    return mo;
  };
  // uBlock-style needle: optional leading "!" negates.
  H.needle = (pattern = '') => {
    let not = false;
    if (pattern.startsWith('!')) { not = true; pattern = pattern.slice(1); }
    return { re: H.toRegex(pattern), not, any: pattern === '' && !not };
  };
  H.test = (n, s) => n.re.test(String(s)) !== n.not;
  H.magic = () => String.fromCharCode(Date.now() % 26 + 97) + Math.floor(Math.random() * 982451653 + 982451653).toString(36);
  H.silence = magic => {
    const onerror = W.onerror;
    W.onerror = function (msg, ...rest) {
      if (typeof msg === 'string' && msg.includes(magic)) return true;
      if (onerror instanceof Function) return onerror.call(this, msg, ...rest);
    };
  };
  H.constant = (raw) => {
    const BAD = H.BAD;
    switch (raw) {
      case 'undefined': return undefined;
      case 'false': return false;
      case 'true': return true;
      case 'null': return null;
      case "''": case '""': case 'emptyStr': return '';
      case '[]': case 'emptyArr': return [];
      case '{}': case 'emptyObj': return {};
      case 'noopFunc': return function () {};
      case 'trueFunc': return function () { return true; };
      case 'falseFunc': return function () { return false; };
      case 'throwFunc': return function () { throw new Error(); };
      case 'noopCallbackFunc': return function () { return function () {}; };
      case 'yes': return 'yes';
      case 'no': return 'no';
      case 'NaN': return NaN;
      case 'Infinity': return Infinity;
      case '-Infinity': return -Infinity;
    }
    if (/^-?\d+(?:\.\d+)?$/.test(raw)) {
      const n = Number(raw);
      return Math.abs(n) > 0x7FFF ? BAD : n;
    }
    return BAD;
  };
  H.BAD = Symbol('bad');
  H.ready = (fn) => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  };
  // Runs fn now, when the DOM is ready, and (throttled) after DOM mutations.
  H.watch = (fn, attributes = false) => {
    let timer = 0;
    const run = () => { timer = 0; try { fn(); } catch { } };
    const schedule = () => { if (!timer) timer = setTimeout(run, 50); };
    try { fn(); } catch { }
    H.ready(() => {
      run();
      new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, attributes });
    });
    W.addEventListener('load', schedule, { once: true });
  };
  H.fakeWindow = (url) => {
    let doc;
    try { doc = document.implementation.createHTMLDocument(''); } catch { doc = null; }
    const w = {
      closed: false, opener: null, name: '', document: doc, length: 0, frames: [],
      location: { href: String(url || 'about:blank'), assign() {}, replace() {}, reload() {}, toString() { return this.href; } },
      close() { this.closed = true; }, focus() {}, blur() {}, postMessage() {}, moveTo() {}, moveBy() {},
      resizeTo() {}, resizeBy() {}, scrollTo() {}, print() {}, stop() {},
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    };
    w.self = w.window = w.top = w.parent = w;
    return w;
  };
  // Walks/prunes JSON-like objects: "a.b.c", "a.[].b", "*.x"
  H.findOwner = (root, path, prune = false) => {
    let owner = root;
    let chain = path;
    for (;;) {
      if (typeof owner !== 'object' || owner === null) return false;
      const pos = chain.indexOf('.');
      if (pos === -1) {
        if (!prune) return Object.prototype.hasOwnProperty.call(owner, chain);
        if (chain === '*') { for (const k of Object.keys(owner)) delete owner[k]; return true; }
        if (Object.prototype.hasOwnProperty.call(owner, chain)) { delete owner[chain]; return true; }
        return false;
      }
      const prop = chain.slice(0, pos);
      const next = chain.slice(pos + 1);
      if ((prop === '[]' && Array.isArray(owner)) || prop === '*') {
        let found = false;
        for (const k of Object.keys(owner)) found = H.findOwner(owner[k], next, prune) || found;
        return found;
      }
      if (!Object.prototype.hasOwnProperty.call(owner, prop)) return false;
      owner = owner[prop];
      chain = next;
    }
  };
  H.scriptText = (el) => {
    let text = el.textContent;
    if (text.trim() !== '') return text;
    const m = /^data:([^,]*),(.+)$/.exec((el.src || '').trim());
    if (!m) return '';
    try { return m[1].endsWith(';base64') ? atob(m[2]) : decodeURIComponent(m[2]); } catch { return ''; }
  };
  H.parseProps = (s = '') => {
    const out = {};
    if (!s || s === '*') return out;
    for (const part of s.split(/\s+/)) {
      if (!part) continue;
      const i = part.indexOf(':');
      if (i === -1) out.url = part;
      else out[part.slice(0, i)] = part.slice(i + 1);
    }
    return out;
  };
  H.matchProps = (props, details) => {
    for (const [k, v] of Object.entries(props)) {
      if (!H.test(H.needle(v), details[k] ?? '')) return false;
    }
    return true;
  };
  return H;
}

// ------------------------------------------------------------------ scriptlets

function setConstant(H, chain = '', raw = '') {
  if (!chain) return;
  let value = H.constant(raw);
  if (value === H.BAD) return;
  let aborted = false;
  // If the page assigns a value of another type, give up instead of breaking the page.
  const mustAbort = v => {
    if (aborted) return true;
    aborted = v !== undefined && v !== null && value !== undefined && value !== null && typeof v !== typeof value;
    return aborted;
  };
  const trapProp = (owner, prop, configurable, handler) => {
    const odesc = Object.getOwnPropertyDescriptor(owner, prop);
    let getter, setter;
    if (odesc instanceof Object) {
      if (odesc.configurable === false) return;
      if (odesc.get instanceof Function) getter = odesc.get;
      if (odesc.set instanceof Function) setter = odesc.set;
    }
    try {
      Object.defineProperty(owner, prop, {
        configurable,
        get() { if (getter) getter.call(owner); return handler.getter(); },
        set(a) { if (setter) setter.call(owner, a); handler.setter(a); },
      });
    } catch { }
  };
  const trapChain = (owner, chain) => {
    const pos = chain.indexOf('.');
    if (pos === -1) {
      trapProp(owner, chain, false, {
        getter: () => value,
        setter: a => { if (mustAbort(a)) value = a; },
      });
      return;
    }
    const prop = chain.slice(0, pos);
    const v = owner[prop];
    const rest = chain.slice(pos + 1);
    if (v instanceof Object || (typeof v === 'object' && v !== null)) { trapChain(v, rest); return; }
    let cur = v;
    trapProp(owner, prop, true, {
      getter: () => cur,
      setter: a => { cur = a; if (a instanceof Object) trapChain(a, rest); },
    });
  };
  trapChain(self, chain);
}

function abortOnPropertyRead(H, chain = '') {
  if (!chain) return;
  const magic = H.magic();
  const abort = () => { throw new ReferenceError(magic); };
  const make = (owner, chain) => {
    const pos = chain.indexOf('.');
    if (pos === -1) {
      const d = Object.getOwnPropertyDescriptor(owner, chain);
      if (d && d.configurable === false) return;
      try { Object.defineProperty(owner, chain, { get: abort, set() {} }); } catch { }
      return;
    }
    const prop = chain.slice(0, pos);
    let v = owner[prop];
    const rest = chain.slice(pos + 1);
    if (v) { make(v, rest); return; }
    const d = Object.getOwnPropertyDescriptor(owner, prop);
    if (d && (d.set !== undefined || d.configurable === false)) return;
    try {
      Object.defineProperty(owner, prop, {
        get() { return v; },
        set(a) { v = a; if (a instanceof Object) make(a, rest); },
      });
    } catch { }
  };
  make(self, chain);
  H.silence(magic);
}

function abortOnPropertyWrite(H, prop = '') {
  if (!prop) return;
  const magic = H.magic();
  let owner = self;
  const parts = prop.split('.');
  const last = parts.pop();
  for (const p of parts) { owner = owner[p]; if (!(owner instanceof Object)) return; }
  try {
    delete owner[last];
    Object.defineProperty(owner, last, { set() { throw new ReferenceError(magic); } });
  } catch { }
  H.silence(magic);
}

function abortCurrentScript(H, target = '', needle = '', context = '') {
  if (!target) return;
  const reNeedle = H.toRegex(needle);
  const reContext = H.toRegex(context);
  const magic = H.magic();
  const thisScript = document.currentScript;
  let owner = self;
  let chain = target;
  let prop;
  for (;;) {
    const pos = chain.indexOf('.');
    if (pos === -1) { prop = chain; break; }
    owner = owner[chain.slice(0, pos)];
    if (!(owner instanceof Object)) return;
    chain = chain.slice(pos + 1);
  }
  let value;
  let desc = Object.getOwnPropertyDescriptor(owner, prop);
  if (!(desc instanceof Object) || !(desc.get instanceof Function)) { value = owner[prop]; desc = undefined; }
  const validate = () => {
    const e = document.currentScript;
    if (!(e instanceof HTMLScriptElement) || e === thisScript) return;
    if (context !== '' && !reContext.test(e.src)) return;
    if (needle !== '' && !reNeedle.test(H.scriptText(e))) return;
    throw new ReferenceError(magic);
  };
  try {
    Object.defineProperty(owner, prop, {
      get() { validate(); return desc ? desc.get.call(owner) : value; },
      set(a) { validate(); if (desc) { if (desc.set) desc.set.call(owner, a); } else value = a; },
    });
  } catch { return; }
  H.silence(magic);
}

function abortOnStackTrace(H, chain = '', needle = '') {
  if (!chain) return;
  const reNeedle = H.toRegex(needle);
  const magic = H.magic();
  const check = () => { if (reNeedle.test(new Error().stack || '')) throw new ReferenceError(magic); };
  let owner = self;
  const parts = chain.split('.');
  const prop = parts.pop();
  for (const p of parts) { owner = owner[p]; if (!(owner instanceof Object)) return; }
  let value = owner[prop];
  try {
    Object.defineProperty(owner, prop, {
      get() { check(); return value; },
      set(a) { check(); value = a; },
    });
  } catch { return; }
  H.silence(magic);
}

function noWindowOpenIf(H, pattern = '', delay = '', decoy = '') {
  const n = H.needle(pattern);
  self.open = new Proxy(self.open, {
    apply(target, thisArg, args) {
      const url = String(args[0] ?? '');
      if (!H.test(n, url)) return Reflect.apply(target, thisArg, args);
      if (delay !== '' && parseInt(delay, 10) < 0) return null;
      return H.fakeWindow(url);
    },
  });
}

function preventAddEventListener(H, type = '', pattern = '') {
  const reType = H.toRegex(type);
  const n = H.needle(pattern);
  const proto = self.EventTarget.prototype;
  proto.addEventListener = new Proxy(proto.addEventListener, {
    apply(target, thisArg, args) {
      let t = '', h = '';
      try {
        t = String(args[0]);
        const fn = args[1];
        h = fn instanceof Function ? String(fn) : (fn && fn.handleEvent instanceof Function ? String(fn.handleEvent) : String(fn));
      } catch { }
      if (reType.test(t) && H.test(n, h)) return;
      return Reflect.apply(target, thisArg, args);
    },
  });
}

function preventTimer(H, which, needle = '', delay = '') {
  const n = H.needle(needle);
  let delayNot = false;
  let d = delay;
  if (d.startsWith('!')) { delayNot = true; d = d.slice(1); }
  const dv = d === '' ? null : parseInt(d, 10);
  self[which] = new Proxy(self[which], {
    apply(target, thisArg, args) {
      const a = String(args[0]);
      const b = args[1];
      let defuse = H.test(n, a);
      if (dv !== null) defuse = defuse && ((b === dv) !== delayNot);
      if (defuse) args[0] = function () {};
      return Reflect.apply(target, thisArg, args);
    },
  });
}
function preventSetTimeout(H, needle, delay) { preventTimer(H, 'setTimeout', needle, delay); }
function preventSetInterval(H, needle, delay) { preventTimer(H, 'setInterval', needle, delay); }

function adjustTimer(H, which, needle = '', delay = '1000', boost = '0.05') {
  const n = H.needle(needle);
  const dv = delay === '*' ? null : parseInt(delay, 10) || 1000;
  let b = parseFloat(boost);
  if (!(b >= 0.001 && b <= 50)) b = 0.05;
  self[which] = new Proxy(self[which], {
    apply(target, thisArg, args) {
      const [a, t] = args;
      if ((dv === null || t === dv) && H.test(n, String(a))) args[1] = t * b;
      return Reflect.apply(target, thisArg, args);
    },
  });
}
function adjustSetTimeout(H, needle, delay, boost) { adjustTimer(H, 'setTimeout', needle, delay, boost); }
function adjustSetInterval(H, needle, delay, boost) { adjustTimer(H, 'setInterval', needle, delay, boost); }

function preventRequestAnimationFrame(H, needle = '') {
  const n = H.needle(needle);
  self.requestAnimationFrame = new Proxy(self.requestAnimationFrame, {
    apply(target, thisArg, args) {
      if (H.test(n, String(args[0]))) args[0] = function () {};
      return Reflect.apply(target, thisArg, args);
    },
  });
}

function preventEvalIf(H, needle = '') {
  const n = H.needle(needle);
  self.eval = new Proxy(self.eval, {
    apply(target, thisArg, args) {
      if (H.test(n, String(args[0]))) return;
      return Reflect.apply(target, thisArg, args);
    },
  });
}
function noeval(H) {
  self.eval = new Proxy(self.eval, { apply() { } });
}

function preventFetch(H, props = '', body = '') {
  const want = H.parseProps(props);
  const bodies = { '': '', emptyObj: '{}', emptyArr: '[]', emptyStr: '' };
  if (!(body in bodies)) return;
  self.fetch = new Proxy(self.fetch, {
    apply(target, thisArg, args) {
      let details;
      try {
        const [res, opts] = args;
        details = res instanceof Request
          ? { url: res.url, method: res.method }
          : { url: String(res), method: (opts && opts.method) || 'GET' };
      } catch { return Reflect.apply(target, thisArg, args); }
      if (props === '' || !H.matchProps(want, details)) return Reflect.apply(target, thisArg, args);
      const r = new Response(bodies[body], { status: 200, statusText: 'OK' });
      try { Object.defineProperty(r, 'url', { value: details.url }); } catch { }
      return Promise.resolve(r);
    },
  });
}

function preventXhr(H, props = '') {
  if (props === '') return;
  const want = H.parseProps(props);
  const XHR = self.XMLHttpRequest;
  const hits = new WeakMap();
  self.XMLHttpRequest = class extends XHR {
    open(method, url, ...rest) {
      const d = { method: String(method), url: String(url) };
      if (H.matchProps(want, d)) hits.set(this, d); else hits.delete(this);
      return super.open(method, url, ...rest);
    }
    send(...args) {
      const d = hits.get(this);
      if (!d) return super.send(...args);
      const define = (k, v) => { try { Object.defineProperty(this, k, { value: v, configurable: true }); } catch { } };
      define('readyState', 4); define('response', ''); define('responseText', '');
      define('responseURL', d.url); define('status', 200); define('statusText', 'OK');
      setTimeout(() => {
        for (const t of ['readystatechange', 'load', 'loadend']) this.dispatchEvent(new Event(t));
      }, 1);
    }
  };
}

function jsonPrune(H, rawPrune = '', rawNeedle = '') {
  const prune = rawPrune.split(/ +/).filter(Boolean);
  if (!prune.length) return;
  const needles = rawNeedle.split(/ +/).filter(Boolean);
  const apply = obj => {
    try {
      if (needles.length && !needles.every(p => H.findOwner(obj, p))) return obj;
      for (const p of prune) H.findOwner(obj, p, true);
    } catch { }
    return obj;
  };
  JSON.parse = new Proxy(JSON.parse, { apply(t, th, a) { return apply(Reflect.apply(t, th, a)); } });
  Response.prototype.json = new Proxy(Response.prototype.json, {
    apply(t, th, a) { return Reflect.apply(t, th, a).then(apply); },
  });
}

function removeAttr(H, attrs = '', selector = '', behavior = '') {
  const list = attrs.split(/\s*\|\s*/).filter(Boolean);
  if (!list.length) return;
  const sel = selector || list.map(a => `[${CSS.escape(a)}]`).join(',');
  const run = () => {
    for (const el of document.querySelectorAll(sel)) for (const a of list) el.removeAttribute(a);
  };
  H.watch(run, true);
}

function removeClass(H, classes = '', selector = '', behavior = '') {
  const list = classes.split(/\s*\|\s*/).filter(Boolean);
  if (!list.length) return;
  const sel = selector || list.map(c => '.' + CSS.escape(c)).join(',');
  const run = () => {
    for (const el of document.querySelectorAll(sel)) el.classList.remove(...list);
  };
  H.watch(run, true);
}

function setAttr(H, selector = '', attr = '', value = '') {
  if (!selector || !attr || /^on/i.test(attr)) return;
  const copy = /^\[([\w-]+)\]$/.exec(value);
  if (!copy && !/^(?:|true|false|-?\d+)$/.test(value)) return;
  const run = () => {
    for (const el of document.querySelectorAll(selector)) {
      const v = copy ? el.getAttribute(copy[1]) : value;
      if (v !== null && el.getAttribute(attr) !== v) el.setAttribute(attr, v);
    }
  };
  H.watch(run, true);
}

function removeNodeText(H, nodeName = '', pattern = '') {
  if (!nodeName) return;
  const reName = H.toRegex(nodeName, 'i', true);
  const reText = H.toRegex(pattern, 'ms');
  H.eachNode(node => {
    const target = node.nodeType === 3 && node.parentNode && reName.test(node.parentNode.nodeName) ? node.parentNode : node;
    if (!reName.test(target.nodeName)) return;
    if (reText.test(target.textContent || '')) target.textContent = '';
  });
}

function replaceNodeText(H, nodeName = '', pattern = '', replacement = '', ...extra) {
  if (!nodeName || !pattern) return;
  const reName = H.toRegex(nodeName, 'i', true);
  const rePattern = H.toRegex(pattern, 'gms');
  const opts = H.options(extra);
  const reCond = opts.condition ? H.toRegex(opts.condition, 'ms') : null;
  const max = parseInt(opts.sedCount, 10) || 0;
  let count = 0;
  let done = false;
  let mo = null;
  mo = H.eachNode(node => {
    if (done) return;
    const target = node.nodeType === 3 && node.parentNode && reName.test(node.parentNode.nodeName) ? node.parentNode : node;
    if (!reName.test(target.nodeName)) return;
    const text = target.textContent;
    if (!text || (reCond && !reCond.test(text))) return;
    rePattern.lastIndex = 0;
    if (!rePattern.test(text)) return;
    rePattern.lastIndex = 0;
    target.textContent = text.replace(rePattern, replacement);
    if (max && ++count >= max) { done = true; if (mo) mo.disconnect(); }
  });
}

function jsonPruneFetchResponse(H, rawPrune = '', rawNeedle = '', ...extra) {
  const prune = rawPrune.split(/ +/).filter(Boolean);
  if (!prune.length) return;
  const needles = rawNeedle.split(/ +/).filter(Boolean);
  const want = H.parseProps(H.options(extra).propsToMatch || '');
  const apply = obj => {
    if (needles.length && !needles.every(p => H.findOwner(obj, p))) return false;
    let changed = false;
    for (const p of prune) changed = H.findOwner(obj, p, true) || changed;
    return changed;
  };
  self.fetch = new Proxy(self.fetch, {
    apply(target, thisArg, args) {
      const p = Reflect.apply(target, thisArg, args);
      let details;
      try {
        const [res, o] = args;
        details = res instanceof Request ? { url: res.url, method: res.method } : { url: String(res), method: (o && o.method) || 'GET' };
      } catch { return p; }
      if (!H.matchProps(want, details)) return p;
      return p.then(res => res.clone().json().then(obj => {
        if (!apply(obj)) return res;
        const r = new Response(JSON.stringify(obj), { status: res.status, statusText: res.statusText, headers: res.headers });
        try { Object.defineProperty(r, 'url', { value: res.url }); } catch { }
        return r;
      }).catch(() => res));
    },
  });
}

function noWebrtc(H) {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    const C = self[name];
    if (typeof C !== 'function') continue;
    const resolved = () => Promise.resolve();
    self[name] = new Proxy(C, {
      construct() {
        return {
          close() {}, createDataChannel() { return { close() {}, send() {} }; },
          createOffer: resolved, createAnswer: resolved, setLocalDescription: resolved, setRemoteDescription: resolved,
          addIceCandidate: resolved, addEventListener() {}, removeEventListener() {}, getStats: resolved,
        };
      },
    });
  }
}

function popadsDummy(H) {
  try {
    delete self.PopAds;
    delete self.popns;
    Object.defineProperties(self, { PopAds: { value: {} }, popns: { value: {} } });
  } catch { }
}

function noFuckAdBlock(H) {
  const noop = function () {};
  function Detector() {}
  Detector.prototype = {
    check: noop, clearEvent: noop, emitEvent: noop, setOption: noop, options: { set: noop, get: noop },
    on() { return this; }, onDetected() { return this; },
    onNotDetected(fn) { if (typeof fn === 'function') { try { fn(); } catch { } } return this; },
  };
  const d = new Detector();
  try {
    Object.defineProperties(self, {
      FuckAdBlock: { value: Detector }, BlockAdBlock: { value: Detector }, SniffAdBlock: { value: Detector },
      fuckAdBlock: { value: d }, blockAdBlock: { value: d }, sniffAdBlock: { value: d },
    });
  } catch { }
}

function refreshDefuser(H, arg = '') {
  H.ready(() => {
    const meta = document.querySelector('meta[http-equiv="refresh" i][content]');
    if (!meta) return;
    const ms = Math.max(parseFloat(arg === '' ? meta.getAttribute('content') : arg) || 0, 0) * 1000;
    setTimeout(() => { window.stop(); }, ms <= 50 ? 50 : ms - 50);
  });
}

function setStorageItem(H, which, key = '', raw = '') {
  if (!key) return;
  const ok = ['undefined', 'false', 'true', 'null', '', 'emptyArr', 'emptyObj', 'yes', 'no', 'on', 'off', '$remove$'];
  if (!ok.includes(raw) && !/^\d{1,5}$/.test(raw)) return;
  const map = { emptyArr: '[]', emptyObj: '{}' };
  try {
    const store = self[which];
    if (raw === '$remove$') store.removeItem(key);
    else store.setItem(key, map[raw] ?? raw);
  } catch { }
}
function setLocalStorageItem(H, key, value) { setStorageItem(H, 'localStorage', key, value); }
function setSessionStorageItem(H, key, value) { setStorageItem(H, 'sessionStorage', key, value); }

function setCookie(H, name = '', value = '', path = '') {
  if (!name || /[;=\s]/.test(name)) return;
  const ok = /^(?:true|false|yes|no|y|n|on|off|ok|accept|accepted|reject|rejected|allow|allowed|deny|denied|necessary|required|hide|hidden|essential|nonessential|checked|unchecked|forbidden|forever|\d{1,5}|)$/i;
  if (!ok.test(value)) return;
  const p = path === 'none' ? '' : '; path=/';
  try {
    if (document.cookie.split(/;\s*/).some(c => c === `${name}=${value}`)) return;
    document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}${p}`;
  } catch { }
}

function removeCookie(H, needle = '') {
  const re = H.toRegex(needle);
  const run = () => {
    const host = location.hostname;
    const domains = ['', host, '.' + host];
    const parts = host.split('.');
    if (parts.length > 2) domains.push('.' + parts.slice(-2).join('.'));
    for (const c of document.cookie.split(';')) {
      const name = c.split('=')[0].trim();
      if (!name || !re.test(name)) continue;
      for (const d of domains) {
        document.cookie = `${name}=; Max-Age=-1000; path=/${d ? '; domain=' + d : ''}`;
      }
    }
  };
  try { run(); } catch { }
  self.addEventListener('beforeunload', () => { try { run(); } catch { } });
}

function hrefSanitizer(H, selector = '', source = '') {
  if (!selector) return;
  const fromText = el => {
    const t = (el.textContent || '').trim();
    return /^https?:\/\/\S+$/.test(t) ? t : '';
  };
  const extract = el => {
    if (source === '' || source === 'text') return fromText(el);
    const attr = /^\[([\w-]+)\]$/.exec(source);
    if (attr) return el.getAttribute(attr[1]) || '';
    const param = /^\?([\w-]+)$/.exec(source);
    if (param) {
      try { return new URL(el.href, location.href).searchParams.get(param[1]) || ''; } catch { return ''; }
    }
    return '';
  };
  H.watch(() => {
    for (const el of document.querySelectorAll(selector)) {
      const v = extract(el);
      if (/^https?:\/\//.test(v) && el.getAttribute('href') !== v) el.setAttribute('href', v);
    }
  });
}

function disableNewtabLinks(H) {
  document.addEventListener('click', ev => {
    const a = ev.target instanceof Element ? ev.target.closest('a[target]') : null;
    if (a && a.target !== '' && a.target !== '_self') { ev.stopPropagation(); ev.preventDefault(); }
  }, true);
}

function closeWindow(H, pattern = '') {
  const re = H.toRegex(pattern);
  if (re.test(location.href)) { try { self.close(); } catch { } }
}

// --------------------------------------------------------------------- registry

export const SCRIPTLETS = {
  'set-constant': setConstant,
  'abort-on-property-read': abortOnPropertyRead,
  'abort-on-property-write': abortOnPropertyWrite,
  'abort-current-script': abortCurrentScript,
  'abort-on-stack-trace': abortOnStackTrace,
  'no-window-open-if': noWindowOpenIf,
  'prevent-addEventListener': preventAddEventListener,
  'prevent-setTimeout': preventSetTimeout,
  'prevent-setInterval': preventSetInterval,
  'adjust-setTimeout': adjustSetTimeout,
  'adjust-setInterval': adjustSetInterval,
  'prevent-requestAnimationFrame': preventRequestAnimationFrame,
  'prevent-eval-if': preventEvalIf,
  'noeval': noeval,
  'prevent-fetch': preventFetch,
  'prevent-xhr': preventXhr,
  'json-prune': jsonPrune,
  'remove-attr': removeAttr,
  'remove-class': removeClass,
  'set-attr': setAttr,
  'remove-node-text': removeNodeText,
  'replace-node-text': replaceNodeText,
  'json-prune-fetch-response': jsonPruneFetchResponse,
  'nowebrtc': noWebrtc,
  'popads-dummy': popadsDummy,
  'fuckadblock': noFuckAdBlock,
  'refresh-defuser': refreshDefuser,
  'set-local-storage-item': setLocalStorageItem,
  'set-session-storage-item': setSessionStorageItem,
  'set-cookie': setCookie,
  'remove-cookie': removeCookie,
  'href-sanitizer': hrefSanitizer,
  'disable-newtab-links': disableNewtabLinks,
  'close-window': closeWindow,
};

// Functions a scriptlet needs besides itself (serialized into the same file).
export const DEPENDENCIES = {
  'prevent-setTimeout': [preventTimer],
  'prevent-setInterval': [preventTimer],
  'adjust-setTimeout': [adjustTimer],
  'adjust-setInterval': [adjustTimer],
  'set-local-storage-item': [setStorageItem],
  'set-session-storage-item': [setStorageItem],
};

export const ALIASES = {
  'set': 'set-constant',
  'aopr': 'abort-on-property-read',
  'aopw': 'abort-on-property-write',
  'acs': 'abort-current-script', 'acis': 'abort-current-script',
  'abort-current-inline-script': 'abort-current-script',
  'aost': 'abort-on-stack-trace',
  'nowoif': 'no-window-open-if', 'prevent-window-open': 'no-window-open-if',
  'window.open-defuser': 'no-window-open-if',
  'aeld': 'prevent-addEventListener', 'addEventListener-defuser': 'prevent-addEventListener',
  'nostif': 'prevent-setTimeout', 'no-setTimeout-if': 'prevent-setTimeout',
  'setTimeout-defuser': 'prevent-setTimeout',
  'nosiif': 'prevent-setInterval', 'no-setInterval-if': 'prevent-setInterval',
  'setInterval-defuser': 'prevent-setInterval',
  'nano-stb': 'adjust-setTimeout', 'nano-setTimeout-booster': 'adjust-setTimeout',
  'nano-sib': 'adjust-setInterval', 'nano-setInterval-booster': 'adjust-setInterval',
  'norafif': 'prevent-requestAnimationFrame', 'no-requestAnimationFrame-if': 'prevent-requestAnimationFrame',
  'noeval-if': 'prevent-eval-if',
  'no-fetch-if': 'prevent-fetch',
  'no-xhr-if': 'prevent-xhr',
  'ra': 'remove-attr', 'rc': 'remove-class',
  'rmnt': 'remove-node-text',
  'rpnt': 'replace-node-text',
  'jpfr': 'json-prune-fetch-response',
  'nofab': 'fuckadblock', 'fuckadblock.js-3.2.0': 'fuckadblock',
  'prevent-refresh': 'refresh-defuser',
  'cookie-remover': 'remove-cookie',
  'window-close-if': 'close-window',
};

export function canonicalName(name) {
  const n = ALIASES[name] || name;
  return SCRIPTLETS[n] ? n : null;
}
