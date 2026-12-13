// Element picker and zapper, modelled on uBlock Origin's.
//
// Picker: hover to highlight, click to choose. A panel then offers candidate filters for the
// element and its containers (hide the element, or block the request it loaded), a slider from
// "broader" to "more precise", live highlighting of everything the filter matches, a preview,
// and "this site / all sites". "Create" saves the filter to My filters.
// Zapper: click elements to remove them from the page until it reloads. Nothing is saved.
//
// Injected on demand by the service worker (popup buttons or the right-click menu). Before
// injecting it may set globalThis.__adcutPickMode ('pick' | 'zap') and __adcutUseContext (start
// from the element that was right-clicked, recorded by content.js).
(() => {
  if (globalThis.__adcutPicker) globalThis.__adcutPicker();
  const MODE = globalThis.__adcutPickMode === 'zap' ? 'zap' : 'pick';
  const useContext = !!globalThis.__adcutUseContext;
  delete globalThis.__adcutPickMode;
  delete globalThis.__adcutUseContext;

  const doc = document;
  const hooks = {}; // zapper overrides for click / key / button handling
  const HOST = location.hostname.replace(/^www\./, '');

  // ------------------------------------------------------------------- UI shell

  const host = doc.createElement('adcut-picker');
  host.style.cssText = 'all:initial !important;position:fixed !important;inset:0 !important;z-index:2147483647 !important;display:block !important;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
  <style>
    :host { all: initial; }
    * { box-sizing: border-box; }
    .catch { position: fixed; inset: 0; cursor: crosshair; background: transparent; }
    .box { position: fixed; pointer-events: none; border-radius: 3px; display: none; }
    .box.cur { background: rgba(67,240,192,.18); outline: 2px solid #43f0c0; }
    .box.m { background: rgba(75,139,255,.14); outline: 1px dashed #4b8bff; }
    .zap .box.cur { background: rgba(255,90,110,.22); outline: 2px solid #ff5a6e; }
    .tag { position: fixed; pointer-events: none; display: none; padding: 3px 7px; border-radius: 6px;
      background: #04121f; color: #c9f7ea; font: 600 11px/1.3 "Cascadia Mono", Consolas, monospace;
      white-space: nowrap; max-width: 60vw; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 4px 14px rgba(0,0,0,.4); }
    .zap .tag { background: #2a0910; color: #ffd0d6; }
    .panel { position: fixed; right: 18px; bottom: 18px; width: min(460px, calc(100vw - 24px)); pointer-events: auto;
      border-radius: 16px; background: rgba(21,22,28,.98); color: #f4f6fb; cursor: default;
      font: 13px/1.4 Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; -webkit-font-smoothing: antialiased;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,.08), 0 22px 50px -14px rgba(0,0,0,.85); user-select: none; }
    .head { display: flex; align-items: center; gap: 9px; padding: 11px 10px 11px 14px; cursor: move; }
    .head b { font-size: 13.5px; font-weight: 650; letter-spacing: -.02em; }
    .head .sub { color: #8b91a7; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
    .mark { width: 18px; height: 18px; flex: none; }
    .body { padding: 0 14px 14px; display: flex; flex-direction: column; gap: 10px; }
    .panel.min .body { display: none; }
    textarea { width: 100%; resize: vertical; min-height: 54px; max-height: 160px; padding: 9px 10px; border-radius: 10px;
      border: 0; outline: none; background: #0e0f14; color: #f4f6fb; user-select: text;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,.1); font: 12px/1.5 "Cascadia Mono", Consolas, ui-monospace, monospace; }
    textarea:focus { box-shadow: inset 0 0 0 1px #43f0c0, 0 0 0 3px rgba(67,240,192,.14); }
    .row { display: flex; align-items: center; gap: 8px; }
    .grow { flex: 1; }
    .count { font-size: 12px; color: #8b91a7; }
    .count b { color: #43f0c0; font-weight: 600; }
    .count.bad b { color: #ff7a8a; }
    .lbl { font-size: 10.5px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: #5d6378; }
    .seg { display: inline-flex; background: #0e0f14; border-radius: 9px; padding: 2px; box-shadow: inset 0 0 0 1px rgba(255,255,255,.06); }
    .seg button { background: transparent; color: #8b91a7; padding: 5px 10px; font-weight: 500; box-shadow: none; }
    .seg button.on { background: #262833; color: #fff; box-shadow: inset 0 0 0 1px rgba(255,255,255,.08); }
    input[type=range] { flex: 1; accent-color: #43f0c0; height: 18px; }
    .end { font-size: 11px; color: #8b91a7; white-space: nowrap; }
    button { all: unset; box-sizing: border-box; cursor: pointer; padding: 7px 12px; border-radius: 9px; font: 600 12px Inter, "Segoe UI", system-ui, sans-serif;
      background: rgba(255,255,255,.07); color: #dfe3ee; white-space: nowrap; text-align: center; }
    button:hover { background: rgba(255,255,255,.12); }
    button:focus-visible { outline: 2px solid #43f0c0; outline-offset: 2px; }
    button.primary { background: linear-gradient(135deg, #43f0c0, #4b8bff); color: #04121f; }
    button.primary:hover { filter: brightness(1.08); }
    button.on.toggle { background: rgba(67,240,192,.16); color: #43f0c0; }
    button[disabled] { opacity: .4; cursor: default; }
    button.ic { padding: 5px 8px; background: transparent; color: #8b91a7; font-size: 14px; line-height: 1; }
    button.ic:hover { color: #fff; background: rgba(255,255,255,.08); }
    .cands { max-height: 170px; overflow: auto; border-radius: 10px; background: #0e0f14; box-shadow: inset 0 0 0 1px rgba(255,255,255,.06); padding: 4px; }
    .cands .g { font-size: 10.5px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: #5d6378; padding: 6px 8px 3px; }
    .cands .c { display: flex; gap: 8px; align-items: baseline; padding: 4px 8px; border-radius: 7px; cursor: pointer;
      font: 11.5px/1.45 "Cascadia Mono", Consolas, monospace; color: #c9cfe0; }
    .cands .c:hover { background: rgba(255,255,255,.06); }
    .cands .c.on { background: rgba(67,240,192,.12); color: #fff; }
    .cands .c span:first-child { flex: 1; word-break: break-all; }
    .cands .c span:last-child { color: #5d6378; font-family: Inter, "Segoe UI", sans-serif; font-size: 11px; white-space: nowrap; }
    .hint { color: #8b91a7; font-size: 12.5px; }
    kbd { font: 600 11px Consolas, monospace; background: #262833; border-radius: 5px; padding: 1px 5px; color: #dfe3ee; }
  </style>
  <div class="wrap ${MODE}">
    <div class="catch"></div>
    <div class="boxes"></div>
    <div class="tag"></div>
    <div class="panel">
      <div class="head">
        <svg class="mark" viewBox="-2 -5 69 69"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#43f0c0"/><stop offset="1" stop-color="#4b8bff"/></linearGradient><clipPath id="lo"><polygon points="-2,20 44,66 -2,66"/></clipPath><clipPath id="hi"><polygon points="-2,20 44,66 66,66 66,-2 -2,-2"/></clipPath></defs><g clip-path="url(#lo)"><rect width="64" height="64" rx="19" fill="url(#g)"/><rect width="64" height="64" rx="19" fill="#000" opacity=".16"/></g><g transform="translate(3.5,-3.5)"><g clip-path="url(#hi)"><rect width="64" height="64" rx="19" fill="url(#g)"/></g></g></svg>
        <b class="title"></b><span class="sub"></span>
        <button class="ic" data-a="min" title="Minimise">&#8211;</button>
        <button class="ic" data-a="quit" title="Quit (Esc)">&#10005;</button>
      </div>
      <div class="body"></div>
    </div>
  </div>`;
  (doc.body || doc.documentElement).appendChild(host);

  const $ = s => root.querySelector(s);
  const wrap = $('.wrap'), panel = $('.panel'), body = $('.body'), boxesEl = $('.boxes'), tagEl = $('.tag');
  $('.title').textContent = MODE === 'zap' ? 'Zap element' : 'Block element';

  // ------------------------------------------------------------- page helpers

  const isOurs = el => el === host || host.contains(el);
  const usable = s => /^[A-Za-z_-][\w-]{0,60}$/.test(s) && !/\d{5,}|[a-f0-9]{8,}/i.test(s) && !/^(?:css|sc|jsx|svelte|emotion)-/.test(s);
  const esc = s => CSS.escape(s);

  function elementAt(x, y) {
    for (const el of doc.elementsFromPoint(x, y)) {
      if (isOurs(el)) continue;
      if (el === doc.documentElement || el === doc.body) return null;
      return el;
    }
    return null;
  }

  function query(sel) {
    try { return [...doc.querySelectorAll(sel)].filter(e => !isOurs(e)); } catch { return null; }
  }

  function describe(el) {
    let s = el.localName;
    if (el.id) s += '#' + el.id;
    else if (el.classList.length) s += '.' + [...el.classList].slice(0, 2).join('.');
    const r = el.getBoundingClientRect();
    return `${s}   ${Math.round(r.width)}×${Math.round(r.height)}`;
  }

  // ---------------------------------------------------------------- highlighting

  let shown = [];   // elements highlighted as matches
  let current = null;
  const pool = [];
  function boxFor(i) {
    if (!pool[i]) { const d = doc.createElement('div'); d.className = 'box'; boxesEl.appendChild(d); pool[i] = d; }
    return pool[i];
  }
  function paint() {
    const list = [];
    if (current) list.push([current, 'cur']);
    for (const el of shown) if (el !== current && list.length < 300) list.push([el, 'm']);
    let i = 0;
    for (const [el, cls] of list) {
      if (!el.isConnected) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const b = boxFor(i++);
      b.className = 'box ' + cls;
      Object.assign(b.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    }
    for (; i < pool.length; i++) pool[i].style.display = 'none';
  }
  let raf = 0;
  const loop = () => { paint(); raf = requestAnimationFrame(loop); };
  raf = requestAnimationFrame(loop);

  function showTag(el, x, y) {
    if (!el) { tagEl.style.display = 'none'; return; }
    tagEl.textContent = describe(el);
    tagEl.style.display = 'block';
    const w = tagEl.offsetWidth;
    tagEl.style.left = Math.min(x + 14, innerWidth - w - 8) + 'px';
    tagEl.style.top = Math.min(y + 18, innerHeight - 28) + 'px';
  }

  // ------------------------------------------------------- candidate filters

  // Precise structural path for an element: walks up until the selector is unique.
  function pathFor(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== doc.documentElement; n = n.parentElement) {
      if (n === doc.body) { parts.unshift('body'); break; }
      if (n.id && usable(n.id)) {
        parts.unshift('#' + esc(n.id));
        if ((query(parts.join(' > ')) || []).length === 1) break;
        continue;
      }
      let s = n.localName;
      const cls = [...n.classList].filter(usable).slice(0, 2);
      if (cls.length) s += '.' + cls.map(esc).join('.');
      const p = n.parentElement;
      if (p) {
        const same = [...p.children].filter(c => c.localName === n.localName);
        if (same.length > 1 && [...p.children].filter(c => { try { return c.matches(s); } catch { return false; } }).length > 1) {
          s += `:nth-of-type(${same.indexOf(n) + 1})`;
        }
      }
      parts.unshift(s);
      if ((query(parts.join(' > ')) || []).length === 1) break;
      if (parts.length >= 8) break;
    }
    return parts.join(' > ');
  }

  const ATTRS = ['alt', 'title', 'aria-label', 'name', 'data-ad', 'data-ad-slot', 'data-testid', 'role'];
  const urlPrefix = u => { try { const x = new URL(u, location.href); return x.origin + x.pathname; } catch { return ''; } };

  // Cosmetic candidates for one element, from broad to precise.
  function cosmeticFor(el) {
    const out = new Set();
    const tag = el.localName;
    const cls = [...el.classList].filter(usable);
    for (const c of cls) out.add('.' + esc(c));
    if (cls.length > 1) out.add('.' + cls.slice(0, 3).map(esc).join('.'));
    if (cls.length) out.add(tag + '.' + cls.slice(0, 3).map(esc).join('.'));
    if (el.id && usable(el.id)) { out.add('#' + esc(el.id)); out.add(tag + '#' + esc(el.id)); }
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v && v.length <= 80 && !/["\\\n]/.test(v)) out.add(`${tag}[${a}="${v}"]`);
    }
    for (const a of ['src', 'href', 'data-src']) {
      const v = el.getAttribute(a);
      if (!v || /^(?:javascript|data|blob):/i.test(v)) continue;
      const p = urlPrefix(v);
      if (p && p.length <= 200 && !/["\\]/.test(p)) {
        try { out.add(`${tag}[${a}^="${new URL(p).origin}"]`); } catch { }
        out.add(`${tag}[${a}^="${p}"]`);
      }
    }
    out.add(pathFor(el));
    return [...out].filter(Boolean);
  }

  // Network candidates: the request that loaded this element (image, frame, video...).
  function networkFor(el) {
    const urls = [];
    for (const a of ['src', 'data', 'poster']) { const v = el.getAttribute && el.getAttribute(a); if (v) urls.push(v); }
    if (el.currentSrc) urls.push(el.currentSrc);
    const bg = getComputedStyle(el).backgroundImage;
    const m = bg && /url\("?([^")]+)"?\)/.exec(bg);
    if (m) urls.push(m[1]);
    const out = new Set();
    for (const raw of urls) {
      let u; try { u = new URL(raw, location.href); } catch { continue; }
      if (!/^https?:$/.test(u.protocol)) continue;
      const h = u.hostname.replace(/^www\./, '');
      out.add(`||${h}${u.pathname}`);
      const dir = u.pathname.replace(/[^/]*$/, '');
      if (dir.length > 1) out.add(`||${h}${dir}`);
      out.add(`||${h}^`);
    }
    return [...out];
  }

  // Network filter -> elements on the page that loaded something it matches (for preview/count).
  function netMatches(f) {
    const pat = f.replace(/^\|\|/, '').replace(/\^$/, '');
    const slash = pat.indexOf('/');
    const ph = slash < 0 ? pat : pat.slice(0, slash);
    const pp = slash < 0 ? '' : pat.slice(slash);
    const hit = raw => {
      let u; try { u = new URL(raw, location.href); } catch { return false; }
      const h = u.hostname;
      return (h === ph || h.endsWith('.' + ph)) && (u.pathname + u.search).startsWith(pp);
    };
    return [...doc.querySelectorAll('img,iframe,video,audio,source,embed,object,[style*="url("]')].filter(el => {
      if (isOurs(el)) return false;
      const urls = [el.getAttribute('src'), el.getAttribute('data'), el.currentSrc];
      const bg = el.style && el.style.backgroundImage;
      const m = bg && /url\("?([^")]+)"?\)/.exec(bg);
      if (m) urls.push(m[1]);
      return urls.some(x => x && hit(x));
    });
  }

  // ------------------------------------------------------------------ zapper

  if (MODE === 'zap') {
    $('.sub').textContent = 'Click to remove, until the page reloads';
    body.innerHTML = `<div class="hint">Click anything to remove it. <kbd>Del</kbd> removes what's highlighted, <kbd>Esc</kbd> quits. Nothing is saved.</div>
      <div class="row"><span class="count zc"></span><span class="grow"></span><button data-a="undo" disabled>Undo</button><button data-a="quit" class="primary">Done</button></div>`;
    const removed = [];
    const zc = $('.zc');
    const refresh = () => { zc.innerHTML = `<b>${removed.length}</b> removed`; $('[data-a="undo"]').disabled = !removed.length; };
    refresh();
    const zap = el => {
      if (!el) return;
      removed.push({ el, parent: el.parentNode, next: el.nextSibling });
      el.remove();
      // Ads often lock scrolling with an overlay; undo that like uBlock's zapper does.
      for (const n of [doc.documentElement, doc.body]) {
        if (n && getComputedStyle(n).overflowY === 'hidden') n.style.setProperty('overflow', 'auto', 'important');
      }
      current = null; refresh();
    };
    hooks.click = (el) => zap(el);
    hooks.key = e => { if (e.key === 'Delete' || e.key === 'Backspace') { zap(current); return true; } return false; };
    hooks.action = a => {
      if (a === 'undo') {
        const r = removed.pop();
        if (r && r.parent) r.parent.insertBefore(r.el, r.next && r.next.parentNode === r.parent ? r.next : null);
        refresh();
      }
    };
  }

  // ------------------------------------------------------------------ picker

  function startPicker() {
    $('.sub').textContent = 'Click the element you want gone';
    body.innerHTML = `<div class="hint">Hover over the page and click the ad or box you want to block. <kbd>Esc</kbd> quits.</div>`;
  }

  function openDialog(el) {
    picked = el;
    current = el;
    chain = [];
    for (let n = el; n && n !== doc.body && n !== doc.documentElement && chain.length < 12; n = n.parentElement) chain.push(n);
    depth = 0;
    $('.sub').textContent = HOST;
    body.innerHTML = `
      <textarea spellcheck="false" aria-label="Filter"></textarea>
      <div class="row"><span class="count"></span><span class="grow"></span>
        <div class="seg"><button data-a="site" class="on">This site</button><button data-a="all">All sites</button></div></div>
      <div><div class="row"><span class="lbl">Element</span><span class="grow"></span>
          <button data-a="up" title="Select the bigger box around it">Bigger ↑</button><button data-a="down" title="Back to the smaller box">Smaller ↓</button></div></div>
      <div class="row"><span class="end">Broader</span><input type="range" min="0" max="0" value="0" aria-label="Broader or more precise"><span class="end">More precise</span></div>
      <div class="cands"></div>
      <div class="row"><button data-a="pick">Pick again</button><button data-a="preview" class="toggle">Preview</button><span class="grow"></span>
        <button data-a="quit">Quit</button><button data-a="create" class="primary">Create</button></div>`;
    ta = $('textarea');
    ta.addEventListener('input', () => { manual = true; syncFromText(); });
    $('input[type=range]').addEventListener('input', e => { manual = false; useCandidate(slider[+e.target.value]); });
    buildForDepth(true);
  }

  // Slider entries for the selected element: cosmetic selectors sorted broad -> precise.
  function buildForDepth(first) {
    const el = chain[depth];
    current = el;
    const cos = cosmeticFor(el).map(s => ({ kind: 'css', text: s, n: (query(s) || []).length })).filter(c => c.n > 0);
    cos.sort((a, b) => b.n - a.n || a.text.length - b.text.length);
    slider = cos;
    const range = $('input[type=range]');
    range.max = Math.max(0, slider.length - 1);
    // Default: the shortest filter that matches only this element (most precise end of the slider).
    let best = slider.length - 1;
    const exact = slider.map((c, i) => [c, i]).filter(([c]) => c.n === 1);
    if (exact.length) best = exact.sort((a, b) => a[0].text.length - b[0].text.length)[0][1];
    range.value = best;
    $('[data-a="up"]').disabled = depth >= chain.length - 1;
    $('[data-a="down"]').disabled = depth === 0;
    renderCandidates();
    if (first || !manual) useCandidate(slider[best]);
  }

  function renderCandidates() {
    const box = $('.cands');
    box.textContent = '';
    const add = (label, list) => {
      if (!list.length) return;
      const g = doc.createElement('div'); g.className = 'g'; g.textContent = label; box.appendChild(g);
      for (const c of list) {
        const row = doc.createElement('div');
        row.className = 'c';
        const a = doc.createElement('span'); a.textContent = c.kind === 'css' ? '##' + c.text : c.text;
        const b = doc.createElement('span'); b.textContent = c.n === 1 ? '1 match' : `${c.n} matches`;
        row.append(a, b);
        row.addEventListener('click', () => { manual = false; useCandidate(c); });
        row.addEventListener('mouseenter', () => { hoverPreview = c; });
        row.addEventListener('mouseleave', () => { hoverPreview = null; });
        row._c = c;
        box.appendChild(row);
      }
    };
    const css = slider.slice();
    const net = [];
    for (const el of chain.slice(0, 3)) for (const f of networkFor(el)) if (!net.some(x => x.text === f)) net.push({ kind: 'net', text: f, n: netMatches(f).length });
    add('Hide the element', css.slice().reverse());
    add('Block the request it loaded', net.filter(c => c.n > 0));
  }

  function lineFor(c) {
    if (c.kind === 'net') return scope === 'site' ? `${c.text}$domain=${HOST}` : c.text;
    return (scope === 'site' ? HOST : '') + '##' + c.text;
  }

  function useCandidate(c) {
    if (!c) return;
    chosen = c;
    ta.value = lineFor(c);
    for (const row of root.querySelectorAll('.cands .c')) row.classList.toggle('on', row._c === c);
    const i = slider.indexOf(c);
    if (i >= 0) $('input[type=range]').value = i;
    syncFromText();
  }

  // Parse whatever is in the box (it can be edited by hand) and update count + highlights.
  function parseLine(line) {
    line = line.trim();
    if (!line || /\n/.test(line)) return null;
    if (line.startsWith('||') || line.startsWith('|http')) {
      const f = line.replace(/\$.*$/, '');
      return { kind: 'net', text: f, els: netMatches(f) };
    }
    const i = line.indexOf('##');
    if (i < 0) return null;
    const sel = line.slice(i + 2).trim();
    if (!sel || /[{}]/.test(sel)) return null;
    const els = query(sel);
    return els ? { kind: 'css', text: sel, els } : null;
  }

  function syncFromText() {
    const p = parseLine(ta.value);
    const count = $('.count');
    if (!p) {
      count.className = 'count bad'; count.innerHTML = '<b>Not a valid filter</b>';
      shown = []; $('[data-a="create"]').disabled = true; applyPreview(); return;
    }
    const n = p.els.length;
    count.className = n ? 'count' : 'count bad';
    count.innerHTML = p.kind === 'net'
      ? `Blocks the request · <b>${n}</b> element${n === 1 ? '' : 's'} on this page use it`
      : `Matches <b>${n}</b> element${n === 1 ? '' : 's'}`;
    shown = p.els;
    $('[data-a="create"]').disabled = false;
    applyPreview();
  }

  // Preview hides the matches with a temporary style on each element.
  const PREV = 'data-adcut-preview';
  let previewStyle = null;
  function applyPreview() {
    for (const el of doc.querySelectorAll('[' + PREV + ']')) el.removeAttribute(PREV);
    if (!previewOn) return;
    if (!previewStyle) {
      previewStyle = doc.createElement('style');
      previewStyle.textContent = `[${PREV}]{display:none!important}`;
      (doc.head || doc.documentElement).appendChild(previewStyle);
    }
    for (const el of shown) el.setAttribute(PREV, '');
  }

  function create() {
    const line = ta.value.trim();
    const p = parseLine(line);
    if (!p) return;
    chrome.runtime.sendMessage({ type: 'picker-add', filter: line }).catch(() => {});
    for (const el of p.els) el.style.setProperty('display', 'none', 'important');
    stop();
  }

  // ------------------------------------------------------------ shared state

  let picked = null, chain = [], depth = 0, slider = [], chosen = null, ta = null;
  let scope = 'site', previewOn = false, manual = false, hoverPreview = null;
  const dialogOpen = () => !!picked;

  // ----------------------------------------------------------- input events

  const catcher = $('.catch');
  catcher.addEventListener('mousemove', e => {
    const el = elementAt(e.clientX, e.clientY);
    if (MODE === 'zap' || !dialogOpen()) { current = el; shown = []; }
    showTag(el, e.clientX, e.clientY);
  });
  catcher.addEventListener('mouseleave', () => showTag(null));
  catcher.addEventListener('click', e => {
    e.preventDefault(); e.stopPropagation();
    const el = elementAt(e.clientX, e.clientY);
    if (!el) return;
    if (MODE === 'zap') hooks.click(el);
    else { previewOn = false; openDialog(el); }
  });
  catcher.addEventListener('contextmenu', e => e.preventDefault());

  root.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('button');
    const a = btn && !btn.disabled && btn.dataset.a;
    if (!a) return;
    if (a === 'quit') return stop();
    if (a === 'min') { panel.classList.toggle('min'); return; }
    if (hooks.action) hooks.action(a);
    if (MODE !== 'pick') return;
    if (a === 'pick') { picked = null; current = null; shown = []; previewOn = false; applyPreview(); startPicker(); }
    else if (a === 'up' && depth < chain.length - 1) { depth++; manual = false; buildForDepth(); }
    else if (a === 'down' && depth > 0) { depth--; manual = false; buildForDepth(); }
    else if (a === 'site' || a === 'all') {
      scope = a;
      $('[data-a="site"]').classList.toggle('on', a === 'site');
      $('[data-a="all"]').classList.toggle('on', a === 'all');
      if (chosen && !manual) useCandidate(chosen);
      else if (manual) { // rewrite the prefix of a hand-edited filter
        const p = parseLine(ta.value);
        if (p) { ta.value = lineFor({ kind: p.kind, text: p.text }); syncFromText(); }
      }
    }
    else if (a === 'preview') { previewOn = !previewOn; btn.classList.toggle('on', previewOn); applyPreview(); }
    else if (a === 'create') create();
  });

  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(); return; }
    if (hooks.key && hooks.key(e)) { e.preventDefault(); e.stopPropagation(); }
  };
  addEventListener('keydown', onKey, true);

  // Drag the panel by its header.
  $('.head').addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    const r = panel.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = ev => {
      panel.style.left = Math.max(4, Math.min(innerWidth - r.width - 4, ev.clientX - dx)) + 'px';
      panel.style.top = Math.max(4, Math.min(innerHeight - 40, ev.clientY - dy)) + 'px';
      panel.style.right = 'auto'; panel.style.bottom = 'auto';
    };
    const up = () => { removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
  });

  // Hovering a candidate highlights what it would match.
  setInterval(() => {
    if (!hoverPreview || !dialogOpen()) return;
    shown = hoverPreview.kind === 'net' ? netMatches(hoverPreview.text) : (query(hoverPreview.text) || []);
  }, 120);

  function stop() {
    cancelAnimationFrame(raf);
    previewOn = false;
    for (const el of doc.querySelectorAll('[' + PREV + ']')) el.removeAttribute(PREV);
    if (previewStyle) previewStyle.remove();
    removeEventListener('keydown', onKey, true);
    host.remove();
    delete globalThis.__adcutPicker;
  }
  globalThis.__adcutPicker = stop;

  // ------------------------------------------------------------------ start

  if (MODE === 'pick') {
    const ctx = globalThis.__adcutContextTarget;
    if (useContext && ctx && ctx.el && ctx.el.isConnected && Date.now() - ctx.t < 30000 && ctx.el !== doc.body && ctx.el !== doc.documentElement) openDialog(ctx.el);
    else startPicker();
  }
})();
