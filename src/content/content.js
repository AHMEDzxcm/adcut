// Isolated-world content script, injected into every frame at document_start.
//  - asks the service worker for this page's cosmetic filters (it injects the CSS)
//  - reports class/id names so generic "hide .ad-banner" filters can be applied lazily
//  - runs procedural filters
//  - tells the service worker when the user deliberately opens a link in a new tab, so the
//    pop-up guard can tell real clicks from ad pop-ups
//  - shows the small "pop-up blocked" notice in the top frame

(() => {
  if (globalThis.__adcutContent) return;
  globalThis.__adcutContent = true;

  const I = globalThis.__adcutIntent || (globalThis.__adcutIntent = createIntent(window));
  const isTop = window === window.top;
  const hideAttr = 'data-' + Math.random().toString(36).slice(2, 10);
  let cfg = null;
  let alive = true;

  const send = msg => {
    if (!alive) return Promise.resolve();
    try {
      return chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      alive = false; // extension was reloaded or removed
      return Promise.resolve();
    }
  };

  // ------------------------------------------------------------ user intent

  const onUser = e => {
    if (!e.isTrusted) return;
    const a = I.linkFromEvent(e);
    if (!a) {
      if (e.type === 'click') {
        const btn = e.target instanceof Element ? e.target.closest('button,input[type=submit],input[type=image]') : null;
        const form = btn && btn.form;
        const ft = form ? (form.getAttribute('target') || '').toLowerCase() : '';
        if (form && ft && ft !== '_self' && ft !== '_top' && ft !== '_parent') {
          send({ type: 'approve', href: form.action, ttl: 5000 });
        } else if (cfg && cfg.mode === 'advanced') {
          send({ type: 'gesture' });
        }
      }
      return;
    }
    let href;
    try { href = new URL(a.href, document.baseURI).href; } catch { return; }
    if (!/^https?:/.test(href)) return;
    if (e.type === 'mousedown' && e.button !== 1) return;
    if (I.isTrap(a, e)) return; // never vouch for invisible links
    if (e.type === 'contextmenu') { send({ type: 'approve', href, ttl: 60000 }); return; }
    if (I.opensNewContext(a, e)) send({ type: 'approve', href, ttl: 5000 });
    else if (cfg && cfg.mode === 'advanced') send({ type: 'gesture', href });
  };
  for (const t of ['click', 'auxclick', 'mousedown', 'contextmenu']) {
    window.addEventListener(t, onUser, true);
  }
  // Remember what was right-clicked, so "Block element…" in the menu starts from it.
  window.addEventListener('contextmenu', e => {
    if (e.isTrusted && e.target instanceof Element) globalThis.__adcutContextTarget = { el: e.target, t: Date.now() };
  }, true);

  // Reports from the MAIN-world guard (see guard-main.js). Treated as hints only:
  // the service worker never trusts them to *allow* anything.
  let reports = 0;
  document.addEventListener('adcut-blocked', e => {
    if (++reports > 30 || typeof e.detail !== 'string') return;
    try {
      const d = JSON.parse(e.detail);
      if (typeof d.url === 'string') send({ type: 'main-blocked', url: d.url.slice(0, 2048), kind: d.kind === 'redirect' ? 'redirect' : 'popup' });
    } catch { }
  }, true);

  // --------------------------------------------------------------- cosmetic

  function startTokens() {
    const seen = new Set();
    let pending = [];
    let timer = 0;
    const flush = () => {
      timer = 0;
      if (!pending.length) return;
      const tokens = pending;
      pending = [];
      send({ type: 'cs-tokens', tokens });
    };
    const add = tok => {
      if (seen.has(tok)) return;
      seen.add(tok);
      pending.push(tok);
      if (!timer) timer = setTimeout(flush, seen.size < 300 ? 20 : 120);
    };
    const collect = el => {
      const id = el.id;
      if (id && typeof id === 'string') add('#' + id);
      const cl = el.classList;
      if (cl) for (let i = 0; i < cl.length; i++) add('.' + cl[i]);
    };
    const scan = root => {
      collect(root);
      for (const el of root.querySelectorAll('[id],[class]')) collect(el);
    };
    const root = document.documentElement;
    if (!root) return;
    scan(root);
    new MutationObserver(muts => {
      for (const m of muts) {
        if (m.type === 'attributes') collect(m.target);
        else for (const n of m.addedNodes) if (n.nodeType === 1) scan(n);
      }
    }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['id', 'class'] });
  }

  send({ type: 'cs-init', hideAttr }).then(r => {
    if (!r) return;
    cfg = r;
    if (r.mode === 'off') return;
    try {
      document.dispatchEvent(new CustomEvent('adcut-config', { detail: JSON.stringify({ allow: r.allow || [] }) }));
    } catch { }
    if (r.genericTokens) startTokens();
    if (r.proc && r.proc.length) createProcedural().start(r.proc, hideAttr);
  });

  // ------------------------------------------------------------------ toast

  let host = null, shadow = null, hideTimer = 0;
  const items = [];

  const CSS = `
    :host { all: initial; }
    .wrap { position: fixed; right: 18px; bottom: 18px; z-index: 2147483647; display: flex;
      flex-direction: column; gap: 8px; font: 13px/1.35 Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif;
      -webkit-font-smoothing: antialiased; }
    .card { display: flex; align-items: center; gap: 11px; max-width: 400px; padding: 9px 9px 9px 12px;
      border-radius: 15px; background: rgba(24, 25, 32, .96); color: #f4f6fb;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,.08), 0 18px 40px -12px rgba(0,0,0,.75);
      animation: in .22s cubic-bezier(.2,.9,.3,1.2); }
    @keyframes in { from { opacity: 0; transform: translateY(10px) scale(.98); } to { opacity: 1; transform: none; } }
    .ico { flex: none; width: 26px; height: 26px; display: block; }
    .txt { flex: 1; min-width: 0; }
    .t1 { font-weight: 600; }
    .t2 { color: #8b91a7; font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    button { all: unset; cursor: pointer; padding: 6px 10px; border-radius: 9px; font-weight: 600; font-size: 12px;
      color: #dfe3ee; background: rgba(255,255,255,.07); white-space: nowrap; transition: filter .12s, background .12s; }
    button:hover { background: rgba(255,255,255,.12); }
    button.go { color: #04121f; background: linear-gradient(135deg, #43f0c0, #4b8bff); }
    button.go:hover { filter: brightness(1.08); }
    button.x { background: none; color: #6b7187; padding: 6px 7px; }
    button.x:hover { color: #f4f6fb; background: rgba(255,255,255,.06); }`;

  function render() {
    if (!items.length) { if (host) host.remove(); return; }
    if (!host) {
      host = document.createElement('div');
      shadow = host.attachShadow({ mode: 'closed' });
    }
    if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
    shadow.textContent = '';
    const style = document.createElement('style');
    style.textContent = CSS;
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    for (const it of items.slice(-3)) {
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `<svg class="ico" viewBox="-2 -5 69 69"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#43f0c0"/><stop offset="1" stop-color="#4b8bff"/></linearGradient><clipPath id="lo"><polygon points="-2,20 44,66 -2,66"/></clipPath><clipPath id="hi"><polygon points="-2,20 44,66 66,66 66,-2 -2,-2"/></clipPath></defs><g clip-path="url(#lo)"><rect width="64" height="64" rx="19" fill="url(#g)"/><rect width="64" height="64" rx="19" fill="#000" opacity=".16"/></g><g transform="translate(3.5,-3.5)"><g clip-path="url(#hi)"><rect width="64" height="64" rx="19" fill="url(#g)"/></g></g></svg><div class="txt"><div class="t1"></div><div class="t2"></div></div>`;
      card.querySelector('.t1').textContent = it.kind === 'redirect'
        ? 'Blocked a redirect'
        : it.count > 1 ? `Blocked ${it.count} pop-up tabs` : 'Blocked a pop-up tab';
      card.querySelector('.t2').textContent = it.host || it.url;
      card.querySelector('.t2').title = it.url;
      const open = document.createElement('button');
      open.textContent = it.kind === 'redirect' ? 'Go anyway' : 'Open';
      open.onclick = () => act(it, 'open');
      const always = document.createElement('button');
      always.className = 'go';
      always.textContent = 'Always allow';
      always.title = `Always allow ${it.host} on this site`;
      always.onclick = () => act(it, 'always');
      const close = document.createElement('button');
      close.className = 'x';
      close.textContent = '✕';
      close.setAttribute('aria-label', 'Dismiss');
      close.onclick = () => { items.splice(items.indexOf(it), 1); render(); };
      card.append(open, always, close);
      wrap.append(card);
    }
    shadow.append(style, wrap);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { items.length = 0; render(); }, 7000);
  }

  function act(it, action) {
    send({ type: 'toast-action', id: it.id, action });
    items.splice(items.indexOf(it), 1);
    render();
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg && msg.type === 'toast' && isTop) {
      const same = items.find(x => x.host === msg.host && x.kind === msg.kind);
      if (same) { same.count++; same.id = msg.id; same.url = msg.url; }
      else items.push({ id: msg.id, url: msg.url, host: msg.host, kind: msg.kind, count: 1 });
      render();
      reply(true);
    }
  });
})();
