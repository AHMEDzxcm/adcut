// Procedural cosmetic filters (uBlock / AdGuard extended syntax), e.g.
//   site.com##div.post:has-text(Sponsored)
//   site.com##.player-wrap > div:upward(2):remove()
// The selector text comes from the bundled filter lists; this file only evaluates it.

function createProcedural() {
  const OPS = new Set([
    'has-text', '-abp-contains', 'contains', 'has', '-abp-has', 'if', 'not', 'if-not', 'upward',
    'nth-ancestor', 'xpath', 'matches-css', 'matches-css-before', 'matches-css-after',
    'matches-attr', 'matches-path', 'matches-prop', 'matches-media', 'min-text-length',
    'watch-attr', 'others', 'remove', 'remove-attr', 'remove-class', 'style', '-abp-properties', 'shadow',
  ]);
  const ACTIONS = new Set(['remove', 'remove-attr', 'remove-class', 'style']);
  const PROC_RE = /:(?:has-text|-abp-contains|contains|-abp-has|upward|nth-ancestor|xpath|matches-[a-z-]+|min-text-length|watch-attr|others|remove|remove-attr|remove-class|style|if|if-not|-abp-properties|shadow)\(/;

  const findClose = (s, i) => {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (c === '\\') { j++; continue; }
      if (c === '(') depth++;
      else if (c === ')' && --depth === 0) return j;
    }
    return -1;
  };
  const findBracket = (s, i) => {
    let q = null;
    for (let j = i + 1; j < s.length; j++) {
      const c = s[j];
      if (c === '\\') { j++; continue; }
      if (q) { if (c === q) q = null; continue; }
      if (c === '"' || c === "'") q = c;
      else if (c === ']') return j;
    }
    return -1;
  };
  const unquote = s => {
    s = s.trim();
    return /^(["']).*\1$/.test(s) ? s.slice(1, -1) : s;
  };
  const toRegex = (s, anchored) => {
    s = unquote(s);
    const m = /^\/(.+)\/([gimsu]*)$/.exec(s);
    if (m) return new RegExp(m[1], m[2].replace('g', ''));
    const esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(anchored ? `^${esc}$` : esc);
  };
  const validSelector = s => { try { document.createDocumentFragment().querySelector(s); return true; } catch { return false; } };

  function compileOp(name, arg) {
    switch (name) {
      case 'has-text': case 'contains': case '-abp-contains':
        return ['text', toRegex(arg, false)];
      case 'has': case '-abp-has': case 'if': {
        const inner = parse(arg); return inner ? ['has', inner] : null;
      }
      case 'not': case 'if-not': {
        const inner = parse(arg); return inner ? ['not', inner] : null;
      }
      case 'upward': {
        if (/^\d+$/.test(arg.trim())) {
          const n = parseInt(arg, 10);
          return n >= 1 && n <= 256 ? ['up', n] : null;
        }
        return validSelector(arg) ? ['upsel', arg] : null;
      }
      case 'nth-ancestor': {
        const n = parseInt(arg, 10);
        return n >= 1 && n <= 256 ? ['up', n] : null;
      }
      case 'xpath': return ['xpath', arg];
      case 'matches-css': case 'matches-css-before': case 'matches-css-after': {
        const i = arg.indexOf(':');
        if (i === -1) return null;
        const pseudo = name.endsWith('before') ? '::before' : name.endsWith('after') ? '::after' : null;
        return ['mcss', pseudo, arg.slice(0, i).trim(), toRegex(arg.slice(i + 1), true)];
      }
      case 'matches-attr': {
        const m = /^\s*(\/.+?\/[a-z]*|"[^"]*"|'[^']*'|[^=]+?)\s*(?:=\s*(.+))?\s*$/.exec(arg);
        if (!m) return null;
        return ['mattr', toRegex(m[1], true), m[2] === undefined ? null : toRegex(m[2], true)];
      }
      case 'matches-path': return ['mpath', toRegex(arg, false)];
      case 'matches-media': return ['mmedia', arg];
      case 'min-text-length': {
        const n = parseInt(arg, 10);
        return n > 0 ? ['mintext', n] : null;
      }
    }
    return null;
  }

  function parse(raw) {
    const tasks = [];
    let css = '';
    let action = ['hide'];
    let watchAttr = null;
    let i = 0;
    const pushCss = () => { if (css.trim()) tasks.push(['css', css]); css = ''; };
    try {
      while (i < raw.length) {
        const c = raw[i];
        if (c === '\\') { css += raw.slice(i, i + 2); i += 2; continue; }
        if (c === '[') {
          const j = findBracket(raw, i);
          if (j < 0) return null;
          css += raw.slice(i, j + 1); i = j + 1; continue;
        }
        if (c === ':') {
          const m = /^:([a-z-]+)\(/.exec(raw.slice(i, i + 40));
          if (m && OPS.has(m[1])) {
            const open = i + m[0].length - 1;
            const close = findClose(raw, open);
            if (close < 0) return null;
            const name = m[1];
            const arg = raw.slice(open + 1, close);
            if ((name === 'has' || name === 'not') && !PROC_RE.test(arg)) {
              css += raw.slice(i, close + 1); i = close + 1; continue;
            }
            pushCss();
            if (ACTIONS.has(name)) {
              if (raw.slice(close + 1).trim() !== '') return null;
              if (name === 'style' && /url\(|expression|\\/i.test(arg)) return null;
              action = [name, arg];
            } else if (name === 'watch-attr') {
              watchAttr = arg.split('|').map(s => s.trim()).filter(Boolean);
            } else {
              const t = compileOp(name, arg);
              if (!t) return null;
              tasks.push(t);
            }
            i = close + 1;
            continue;
          }
        }
        css += c; i++;
      }
      pushCss();
    } catch { return null; }
    if (!tasks.length) return null;
    for (const t of tasks) {
      if (t[0] !== 'css') continue;
      const s = t[1].trim();
      if (!validSelector(/^[>+~]/.test(s) ? ':scope ' + s : s)) return null;
    }
    return { tasks, action, watchAttr };
  }

  const uniq = a => (a.length > 1 ? [...new Set(a)] : a);

  function exec(tasks, input, relative) {
    let nodes = input;
    for (let ti = 0; ti < tasks.length && nodes.length; ti++) {
      const [op, a, b, c] = tasks[ti];
      const out = [];
      switch (op) {
        case 'css': {
          const t = a.trimStart();
          const combinator = /^[>+~]/.test(t) || /^\s/.test(a);
          for (const n of nodes) {
            if (n.nodeType === 9 || (ti === 0 && (!relative || !combinator))) {
              for (const e of n.querySelectorAll(t)) out.push(e);
            } else if (combinator) {
              if (t[0] === '+' || t[0] === '~') {
                const p = n.parentElement;
                if (!p) continue;
                const idx = Array.prototype.indexOf.call(p.children, n) + 1;
                for (const e of p.querySelectorAll(`:scope > :nth-child(${idx}) ${t}`)) out.push(e);
              } else {
                for (const e of n.querySelectorAll(':scope ' + t)) out.push(e);
              }
            } else if (n.matches && n.matches(t)) {
              out.push(n);
            }
          }
          break;
        }
        case 'text':
          for (const n of nodes) if (a.test(n.textContent || '')) out.push(n);
          break;
        case 'has':
          for (const n of nodes) if (exec(a.tasks, [n], true).length) out.push(n);
          break;
        case 'not':
          for (const n of nodes) if (!exec(a.tasks, [n], true).length) out.push(n);
          break;
        case 'up':
          for (const n of nodes) {
            let p = n;
            for (let k = 0; k < a && p; k++) p = p.parentElement;
            if (p) out.push(p);
          }
          break;
        case 'upsel':
          for (const n of nodes) {
            const p = n.parentElement && n.parentElement.closest(a);
            if (p) out.push(p);
          }
          break;
        case 'xpath':
          for (const n of nodes) {
            const r = document.evaluate(a, n, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
            for (let k = 0; k < r.snapshotLength; k++) {
              const e = r.snapshotItem(k);
              if (e && e.nodeType === 1) out.push(e);
            }
          }
          break;
        case 'mcss':
          for (const n of nodes) {
            if (n.nodeType !== 1) continue;
            if (c.test(getComputedStyle(n, a).getPropertyValue(b))) out.push(n);
          }
          break;
        case 'mattr':
          for (const n of nodes) {
            if (n.nodeType !== 1) continue;
            for (const at of n.attributes) {
              if (a.test(at.name) && (b === null || b.test(at.value))) { out.push(n); break; }
            }
          }
          break;
        case 'mpath':
          if (a.test(location.pathname + location.search)) out.push(...nodes);
          break;
        case 'mmedia':
          if (matchMedia(a).matches) out.push(...nodes);
          break;
        case 'mintext':
          for (const n of nodes) if ((n.textContent || '').length >= a) out.push(n);
          break;
      }
      nodes = uniq(out);
    }
    return nodes;
  }

  function applyAction(n, action) {
    const [name, arg] = action;
    if (name === 'remove') { n.remove(); return; }
    if (name === 'remove-attr' || name === 'remove-class') {
      const re = toRegex(arg, true);
      if (name === 'remove-attr') {
        for (const at of [...n.attributes]) if (re.test(at.name)) n.removeAttribute(at.name);
      } else {
        for (const c of [...n.classList]) if (re.test(c)) n.classList.remove(c);
      }
      return;
    }
    if (name === 'style') {
      for (const decl of arg.split(';')) {
        const i = decl.indexOf(':');
        if (i === -1) continue;
        const prop = decl.slice(0, i).trim();
        const val = decl.slice(i + 1).replace(/!\s*important/i, '').trim();
        if (prop) n.style.setProperty(prop, val, 'important');
      }
    }
  }

  // Runs the filters now and whenever the page changes. hideAttr is styled display:none.
  function start(selectors, hideAttr) {
    const filters = [];
    const attrs = new Set();
    for (const s of selectors) {
      const f = parse(s);
      if (!f) continue;
      filters.push(f);
      if (f.watchAttr) f.watchAttr.forEach(x => attrs.add(x));
    }
    if (!filters.length) return;
    let hidden = new Set();
    let timer = 0;
    let runs = 0;
    const run = () => {
      timer = 0;
      runs++;
      const now = new Set();
      for (const f of filters) {
        let nodes;
        try { nodes = exec(f.tasks, [document], false); } catch { continue; }
        for (const n of nodes) {
          if (n.nodeType !== 1 || n === document.documentElement || n === document.body) continue;
          if (f.action[0] === 'hide') now.add(n);
          else try { applyAction(n, f.action); } catch { }
        }
      }
      for (const n of now) if (!hidden.has(n)) n.setAttribute(hideAttr, '');
      for (const n of hidden) if (!now.has(n)) n.removeAttribute(hideAttr);
      hidden = now;
    };
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(run, runs < 20 ? 30 : 200);
    };
    const begin = () => {
      run();
      const opts = { childList: true, subtree: true, characterData: true };
      if (attrs.size) { opts.attributes = true; opts.attributeFilter = [...attrs]; }
      new MutationObserver(schedule).observe(document.documentElement, opts);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
    else begin();
    addEventListener('load', schedule, { once: true });
  }

  return { parse, exec, start };
}
