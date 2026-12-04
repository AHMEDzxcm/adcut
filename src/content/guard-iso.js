// Advanced mode, isolated world. Catches clicks that land on invisible ad links laid over
// the page (typically over the video player), stops them, disarms the overlay and passes
// the click through to whatever the user was really aiming at.

(() => {
  if (globalThis.__adcutGuardIso) return;
  globalThis.__adcutGuardIso = true;
  const I = globalThis.__adcutIntent || (globalThis.__adcutIntent = createIntent(window));

  let last = null;
  const trapOf = e => {
    if (!e.isTrusted) return null;
    const a = I.linkFromEvent(e);
    if (!a) return null;
    const now = performance.now();
    if (last && last.a === a && now - last.t < 1500 && Math.abs(last.x - e.clientX) < 6 && Math.abs(last.y - e.clientY) < 6) {
      return last.trap ? a : null;
    }
    const trap = I.isTrap(a, e);
    last = { a, t: now, x: e.clientX, y: e.clientY, trap };
    return trap ? a : null;
  };

  const swallow = e => { if (trapOf(e)) e.stopImmediatePropagation(); };
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'touchend']) {
    window.addEventListener(t, swallow, true);
  }

  window.addEventListener('auxclick', e => {
    if (trapOf(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  window.addEventListener('click', e => {
    const a = trapOf(e);
    if (!a) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    a.style.setProperty('pointer-events', 'none', 'important');
    last = null;
    try { chrome.runtime.sendMessage({ type: 'trap', href: a.href }).catch(() => {}); } catch { }
    let under = null;
    try { under = document.elementFromPoint(e.clientX, e.clientY); } catch { }
    if (!under || under === a || a.contains(under)) return;
    const init = {
      bubbles: true, cancelable: true, composed: true, view: window, button: 0,
      clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY,
    };
    try {
      under.dispatchEvent(new PointerEvent('pointerdown', init));
      under.dispatchEvent(new MouseEvent('mousedown', init));
      under.dispatchEvent(new PointerEvent('pointerup', init));
      under.dispatchEvent(new MouseEvent('mouseup', init));
      under.dispatchEvent(new MouseEvent('click', init));
    } catch { }
  }, true);
})();
