// Decides what the user actually meant to click. Shared by the isolated-world content
// scripts and the MAIN-world pop-up guard (the build script bundles it into each).
//
// A "trap" is a link the user cannot see but clicks anyway: a transparent full-page
// <a target=_blank>, an empty link stretched over a video player, a 1x1 gif link, etc.
// Clicking a visible link is always treated as intentional.

function createIntent(win) {
  const doc = win.document;
  const R = Reflect.apply;
  // Keep references to the browser's own functions so a page cannot fool the checks
  // by overwriting prototypes after we start.
  const N = {
    composedPath: win.Event.prototype.composedPath,
    gcs: win.getComputedStyle,
    efp: win.Document.prototype.elementFromPoint,
    efps: win.Document.prototype.elementsFromPoint,
    rect: win.Element.prototype.getBoundingClientRect,
    closest: win.Element.prototype.closest,
    hasAttr: win.Element.prototype.hasAttribute,
    getAttr: win.Element.prototype.getAttribute,
    contains: win.Node.prototype.contains,
    qs: win.Document.prototype.querySelector,
  };
  const gcs = (el, pseudo) => R(N.gcs, win, pseudo ? [el, pseudo] : [el]);
  const rect = el => R(N.rect, el, []);
  const contains = (a, b) => R(N.contains, a, [b]);
  const MEDIA = new Set(['video', 'iframe', 'embed', 'object', 'canvas']);
  const PLAYERISH = /player|video|jw|plyr|vjs|stream|embed/i;

  function linkFromEvent(e) {
    let path;
    try { path = R(N.composedPath, e, []); } catch { path = [e.target]; }
    for (const n of path) {
      if (!n || n.nodeType !== 1) continue;
      const tag = n.localName;
      if ((tag === 'a' || tag === 'area') && R(N.hasAttr, n, ['href'])) return n;
      if (tag === 'body' || tag === 'html') break;
    }
    return null;
  }

  function opensNewContext(a, e) {
    if (e && (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1)) return true;
    let t = R(N.getAttr, a, ['target']);
    if (t === null) {
      const base = R(N.qs, doc, ['base[target]']);
      t = base ? R(N.getAttr, base, ['target']) : '';
    }
    t = String(t || '').trim().toLowerCase();
    if (t === '' || t === '_self' || t === '_top' || t === '_parent') return false;
    if (t === '_blank') return true;
    try {
      const esc = t.replace(/["\\]/g, '\\$&');
      return !R(N.qs, doc, [`iframe[name="${esc}"],frame[name="${esc}"]`]);
    } catch { return true; }
  }

  function alpha(color) {
    if (!color || color === 'transparent') return 0;
    const m = /rgba?\(([^)]+)\)/.exec(color);
    if (!m) return 1;
    const p = m[1].split(/[\s,\/]+/).filter(Boolean);
    return p.length >= 4 ? parseFloat(p[3]) : 1;
  }

  function effectiveOpacity(el) {
    let o = 1;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const v = parseFloat(gcs(n).opacity);
      if (!Number.isNaN(v)) o *= v;
      if (o < 0.1) break;
    }
    return o;
  }

  const hasPseudoContent = (el, which) => {
    const c = gcs(el, which).content;
    return c && c !== 'none' && c !== 'normal' && c !== '""' && c !== "''";
  };

  function hasVisibleContent(root) {
    let budget = 300;
    const visit = el => {
      if (--budget < 0) return true; // big subtree: assume it shows something
      const s = gcs(el);
      if (s.display === 'none') return false;
      const shown = s.visibility !== 'hidden' && parseFloat(s.opacity) > 0.1;
      if (shown) {
        const tag = el.localName;
        const r = rect(el);
        if (r.width >= 4 && r.height >= 4) {
          if (tag === 'img') {
            if (!el.complete || (el.naturalWidth > 2 && el.naturalHeight > 2)) return true;
          } else if (MEDIA.has(tag) || tag === 'svg' || tag === 'picture' || tag === 'input' ||
                     tag === 'button' || tag === 'select' || tag === 'textarea') {
            return true;
          }
          if (s.backgroundImage && s.backgroundImage !== 'none') return true;
          if (alpha(s.backgroundColor) > 0.1) return true;
          if (s.borderTopStyle !== 'none' && parseFloat(s.borderTopWidth) > 0 && alpha(s.borderTopColor) > 0.1) return true;
          if (hasPseudoContent(el, '::before') || hasPseudoContent(el, '::after')) return true;
        }
        if (alpha(s.color) > 0.1 && parseFloat(s.fontSize) >= 6) {
          for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return true;
        }
      }
      for (const c of el.children) if (visit(c)) return true;
      return false;
    };
    return visit(root);
  }

  // Does the link sit on top of most of a video/player element?
  function coversMedia(a, x, y) {
    let stack;
    try { stack = R(N.efps, doc, [x, y]); } catch { return false; }
    const ar = rect(a);
    for (const el of stack) {
      if (contains(a, el) || contains(el, a)) continue;
      const cls = typeof el.className === 'string' ? el.className : '';
      if (!MEDIA.has(el.localName) && !PLAYERISH.test((el.id || '') + ' ' + cls)) continue;
      const r = rect(el);
      const area = r.width * r.height;
      if (area < 2500) continue;
      const ix = Math.max(0, Math.min(ar.right, r.right) - Math.max(ar.left, r.left));
      const iy = Math.max(0, Math.min(ar.bottom, r.bottom) - Math.max(ar.top, r.top));
      if ((ix * iy) / area >= 0.5) return true;
    }
    return false;
  }

  // e only needs clientX, clientY and detail, so a recorded copy of an event works too.
  function isTrap(a, e) {
    try {
      let url;
      try { url = new URL(a.href, doc.baseURI); } catch { return false; }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
      if (siteOf(url.hostname) === siteOf(win.location.hostname)) return false;
      const x = e.clientX, y = e.clientY;
      // Keyboard activation of a focused link is deliberate. Such clicks carry no pointer type
      // and detail 0 (pointerdown also has detail 0, so detail alone is not enough).
      const keyboard = (e.type === 'click' || e.type === 'auxclick') && e.detail === 0 && !e.pointerType;
      const pointer = typeof x === 'number' && typeof y === 'number' && !(x === 0 && y === 0) && !keyboard;
      if (!pointer) return false;
      let hit = null;
      try { hit = R(N.efp, doc, [x, y]); } catch { }
      const el = hit && contains(a, hit) ? hit : a;
      if (effectiveOpacity(el) < 0.1) return true;
      if (gcs(el).visibility === 'hidden') return true;
      if (!hasVisibleContent(a)) return true;
      if (coversMedia(a, x, y)) return true;
      return false;
    } catch {
      return false;
    }
  }

  function sameSiteUrl(url) {
    try { return siteOf(new URL(url, doc.baseURI).hostname) === siteOf(win.location.hostname); }
    catch { return true; }
  }

  return { linkFromEvent, opensNewContext, isTrap, sameSiteUrl };
}
