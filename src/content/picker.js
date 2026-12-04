// Element picker: injected into the top frame when the user clicks "Hide an element".
// Hover to highlight, click to choose, then save a site-specific hiding filter.
(() => {
  if (globalThis.__adcutPicker) { globalThis.__adcutPicker(); return; }

  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
  <style>
    .hl { position: fixed; pointer-events: none; background: rgba(67,240,192,.16); outline: 2px solid #43f0c0;
      border-radius: 3px; transition: all .06s; display: none; }
    .panel { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); pointer-events: auto;
      width: min(560px, calc(100vw - 24px)); box-sizing: border-box; padding: 12px; border-radius: 14px;
      background: rgba(24,25,32,.97); color: #f4f6fb; font: 13px/1.4 Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,.08), 0 18px 40px -12px rgba(0,0,0,.75); border: 0; }
    .row { display: flex; gap: 8px; align-items: center; }
    .hint { color: #8b91a7; margin-bottom: 8px; }
    input { flex: 1; min-width: 0; padding: 8px 10px; border-radius: 9px; border: 1px solid rgba(255,255,255,.12);
      background: #0e0f14; color: #f4f6fb; font: 12px ui-monospace, Consolas, monospace; outline: none; }
    input:focus { border-color: #43f0c0; }
    button { padding: 7px 12px; border-radius: 9px; border: 0; cursor: pointer; font: 600 13px Inter, "Segoe UI", system-ui, sans-serif;
      background: rgba(255,255,255,.07); color: #dfe3ee; }
    button:hover { background: rgba(255,255,255,.12); }
    button.primary { background: linear-gradient(135deg, #43f0c0, #4b8bff); color: #04121f; }
    button.primary:hover { filter: brightness(1.08); }
    button:disabled { opacity: .45; cursor: default; }
    .count { color: #8b91a7; white-space: nowrap; min-width: 70px; text-align: right; }
    .btns { margin-top: 10px; justify-content: flex-end; }
  </style>
  <div class="hl"></div>
  <div class="panel">
    <div class="hint">Click the ad or box you want gone. Press Esc to cancel.</div>
    <div class="row"><input spellcheck="false" placeholder="Pick an element…"><span class="count"></span></div>
    <div class="row btns">
      <button data-a="parent" disabled>Bigger</button>
      <button data-a="child" disabled>Smaller</button>
      <span style="flex:1"></span>
      <button data-a="cancel">Cancel</button>
      <button data-a="hide" class="primary" disabled>Hide permanently</button>
    </div>
  </div>`;
  document.documentElement.appendChild(host);

  const hl = root.querySelector('.hl');
  const panel = root.querySelector('.panel');
  const input = root.querySelector('input');
  const count = root.querySelector('.count');
  const btn = a => root.querySelector(`[data-a="${a}"]`);
  let locked = null;
  const trail = [];

  const usable = s => /^[A-Za-z_][\w-]{0,40}$/.test(s) && !/\d{4,}/.test(s);

  function selectorFor(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement && n !== document.body; n = n.parentElement) {
      if (n.id && usable(n.id)) {
        parts.unshift('#' + CSS.escape(n.id));
        if (document.querySelectorAll(parts.join(' > ')).length === 1) break;
        continue;
      }
      let s = n.localName;
      const cls = [...n.classList].filter(usable).slice(0, 3);
      if (cls.length) s += '.' + cls.map(c => CSS.escape(c)).join('.');
      const parent = n.parentElement;
      if (parent && [...parent.children].filter(c => c.matches(s)).length > 1) {
        s += `:nth-of-type(${[...parent.children].filter(c => c.localName === n.localName).indexOf(n) + 1})`;
      }
      parts.unshift(s);
      if (parts.length >= 6) break;
      if ((cls.length || n.id) && document.querySelectorAll(parts.join(' > ')).length === 1) break;
    }
    return parts.join(' > ');
  }

  function box(el) {
    if (!el) { hl.style.display = 'none'; return; }
    const r = el.getBoundingClientRect();
    Object.assign(hl.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  }

  function matches(sel) {
    try { return [...document.querySelectorAll(sel)].filter(e => !host.contains(e)); } catch { return null; }
  }

  function update() {
    const sel = input.value.trim();
    const m = sel ? matches(sel) : [];
    if (m === null) { count.textContent = 'invalid'; btn('hide').disabled = true; return; }
    count.textContent = `${m.length} match${m.length === 1 ? '' : 'es'}`;
    btn('hide').disabled = m.length === 0;
    box(m[0] || locked);
  }

  function choose(el) {
    locked = el;
    input.value = selectorFor(el);
    btn('parent').disabled = !el.parentElement || el.parentElement === document.body;
    btn('child').disabled = trail.length === 0;
    update();
  }

  const fromPoint = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return el && el !== host && el !== document.documentElement && el !== document.body ? el : null;
  };

  const onMove = e => { if (!locked) box(fromPoint(e.clientX, e.clientY)); };
  const onClick = e => {
    if (e.composedPath().includes(panel)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const el = fromPoint(e.clientX, e.clientY);
    if (el) { trail.length = 0; choose(el); }
  };
  const block = e => { if (!e.composedPath().includes(panel)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const onKey = e => { if (e.key === 'Escape') stop(); };

  function stop() {
    removeEventListener('mousemove', onMove, true);
    removeEventListener('click', onClick, true);
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu']) removeEventListener(t, block, true);
    removeEventListener('keydown', onKey, true);
    host.remove();
    delete globalThis.__adcutPicker;
  }
  globalThis.__adcutPicker = stop;

  addEventListener('mousemove', onMove, true);
  addEventListener('click', onClick, true);
  for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu']) addEventListener(t, block, true);
  addEventListener('keydown', onKey, true);
  input.addEventListener('input', update);

  root.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('button') && e.target.closest('button').dataset.a;
    if (!a) return;
    if (a === 'cancel') stop();
    else if (a === 'parent' && locked && locked.parentElement) { trail.push(locked); choose(locked.parentElement); }
    else if (a === 'child' && trail.length) choose(trail.pop());
    else if (a === 'hide') {
      const sel = input.value.trim();
      if (!sel || !matches(sel)) return;
      chrome.runtime.sendMessage({ type: 'picker-add', selector: sel }).catch(() => {});
      for (const el of matches(sel)) el.style.setProperty('display', 'none', 'important');
      stop();
    }
  });
})();
