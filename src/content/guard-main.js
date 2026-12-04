// Advanced mode, page (MAIN) world, injected at document_start before any page script.
// Wraps the ways a page can open a tab or window by itself:
//   window.open(), <a target=_blank>.click(), dispatchEvent(click) on such links,
//   form.submit() into a new window, and window.open taken from a fresh <iframe>.
// A new tab is only let through when it goes where a link the user really clicked points.
// Everything else gets a harmless fake window. The service worker double-checks every
// new tab anyway (see background/guard.js), so this layer exists to stop the flash of an
// ad tab before it ever appears.

const win = window;
const I = createIntent(win);
const R = Reflect.apply;
const now = () => performance.now();
const docRef = win.document;
const CustomEventCtor = win.CustomEvent;
const dispatch = win.EventTarget.prototype.dispatchEvent;
const URLCtor = win.URL;
const ours = new WeakSet();

let gesture = null;
let allowHosts = [];

const onGesture = e => {
  if (!e.isTrusted) return;
  gesture = {
    t: now(),
    a: I.linkFromEvent(e),
    ev: {
      type: e.type, pointerType: e.pointerType, clientX: e.clientX, clientY: e.clientY, detail: e.detail,
      button: e.button, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey,
    },
  };
};
for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick', 'touchstart', 'touchend', 'keydown', 'contextmenu']) {
  win.addEventListener(t, onGesture, { capture: true, passive: true });
}
docRef.addEventListener('adcut-config', e => {
  try { const c = JSON.parse(e.detail); if (Array.isArray(c.allow)) allowHosts = c.allow.map(String); } catch { }
});

const resolve = u => {
  if (u === undefined || u === null || u === '') return 'about:blank';
  try { return new URLCtor(String(u), docRef.baseURI).href; } catch { return String(u); }
};
const hostOfUrl = u => { try { return new URLCtor(u).hostname; } catch { return ''; } };
const recent = () => gesture && now() - gesture.t < 1000;

// Did the user just click a real, visible link that goes to `url`?
const userMeant = url => {
  if (!recent() || !gesture.a) return false;
  if (I.isTrap(gesture.a, gesture.ev)) return false;
  let href;
  try { href = new URLCtor(gesture.a.href, docRef.baseURI); } catch { return false; }
  try {
    const u = new URLCtor(url);
    href.hash = u.hash = '';
    return href.href === u.href || href.hostname === u.hostname;
  } catch { return false; }
};
const allowListed = url => {
  const h = hostOfUrl(url);
  return !!h && allowHosts.some(d => h === d || h.endsWith('.' + d));
};
const report = (url, kind) => {
  try { R(dispatch, docRef, [new CustomEventCtor('adcut-blocked', { detail: JSON.stringify({ url: String(url), kind }) })]); } catch { }
};

const fakeWindow = url => {
  let d = null;
  try { d = docRef.implementation.createHTMLDocument(''); } catch { }
  const w = {
    closed: false, opener: null, name: '', document: d, length: 0, frames: [],
    location: { href: url, assign() {}, replace() {}, reload() {}, toString() { return url; } },
    close() { this.closed = true; }, focus() {}, blur() {}, postMessage() {}, moveTo() {}, moveBy() {},
    resizeTo() {}, resizeBy() {}, scrollTo() {}, print() {}, stop() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
  };
  w.self = w.window = w.top = w.parent = w;
  return w;
};

// Returns null to allow, or { url, kind } to block.
const judge = (url, newContext) => {
  if (newContext) {
    if (userMeant(url) || allowListed(url)) return null;
    return { url, kind: 'popup' };
  }
  // Same-tab navigation: only a click on something that is not a link to there
  // (the classic "click the player, land on an ad site") is stopped.
  if (/^https?:/.test(url) && !I.sameSiteUrl(url) && recent() && !userMeant(url) && !allowListed(url)) {
    return { url, kind: 'redirect' };
  }
  return null;
};

const wrap = (obj, key, handler) => {
  const orig = obj[key];
  if (typeof orig !== 'function' || ours.has(orig)) return;
  const p = new Proxy(orig, { apply: handler });
  ours.add(p);
  try { obj[key] = p; } catch { }
};

const anchorOf = el => {
  try {
    if (!el || el.nodeType !== 1) return null;
    return el.closest('a[href],area[href]');
  } catch { return null; }
};

function install(w) {
  let proto;
  try {
    if (ours.has(w.open)) return;
    proto = w.HTMLElement.prototype;
  } catch { return; } // cross-origin window

  wrap(w, 'open', (target, thisArg, args) => {
    const url = resolve(args[0]);
    const t = String(args[1] ?? '').trim().toLowerCase();
    let newContext = !(t === '_self' || t === '_parent' || t === '_top');
    if (newContext && t && !t.startsWith('_')) {
      try { if (docRef.querySelector(`iframe[name="${t.replace(/["\\]/g, '\\$&')}"]`)) newContext = false; } catch { }
    }
    const verdict = judge(url, newContext);
    if (!verdict) return R(target, thisArg, args);
    report(verdict.url, verdict.kind);
    return newContext ? fakeWindow(url) : null;
  });

  const checkAnchor = (el, ev) => {
    const a = anchorOf(el);
    if (!a || a.hasAttribute('download')) return null;
    const url = resolve(a.getAttribute('href'));
    if (!/^https?:/.test(url)) return null;
    return judge(url, I.opensNewContext(a, ev));
  };

  wrap(proto, 'click', (target, thisArg, args) => {
    const v = checkAnchor(thisArg, null);
    if (v) { report(v.url, v.kind); return; }
    return R(target, thisArg, args);
  });

  wrap(w.EventTarget.prototype, 'dispatchEvent', (target, thisArg, args) => {
    const ev = args[0];
    if (ev && ev.type === 'click' && !ev.isTrusted) {
      const v = checkAnchor(thisArg, ev);
      if (v) { report(v.url, v.kind); return false; }
    }
    return R(target, thisArg, args);
  });

  const formProto = w.HTMLFormElement.prototype;
  const checkForm = (target, thisArg, args) => {
    try {
      const t = String(thisArg.getAttribute('target') || '').toLowerCase();
      if (t && t !== '_self' && t !== '_top' && t !== '_parent') {
        const url = resolve(thisArg.getAttribute('action') || docRef.location.href);
        const v = judge(url, true);
        if (v) { report(v.url, v.kind); return; }
      }
    } catch { }
    return R(target, thisArg, args);
  };
  wrap(formProto, 'submit', checkForm);
  wrap(formProto, 'requestSubmit', checkForm);

  // Pages sometimes grab window.open from a brand-new iframe to dodge wrappers like this one.
  const iframeProto = w.HTMLIFrameElement.prototype;
  for (const key of ['contentWindow', 'contentDocument']) {
    const desc = Object.getOwnPropertyDescriptor(iframeProto, key);
    if (!desc || !desc.get || ours.has(desc.get)) continue;
    const getter = new Proxy(desc.get, {
      apply(target, thisArg, args) {
        const r = R(target, thisArg, args);
        if (r) { try { install(key === 'contentWindow' ? r : r.defaultView); } catch { } }
        return r;
      },
    });
    ours.add(getter);
    try { Object.defineProperty(iframeProto, key, { ...desc, get: getter }); } catch { }
  }
}

install(win);
