// Expands uBlock-style preprocessor directives in a filter list:
//   !#if <expr> / !#else / !#endif   and   !#include <relative file>
// The same code runs at build time (Node) and in the extension (live updates).

const ENV = {
  ext_ublock: true, ext_ubol: false, ext_devbuild: false, ext_abp: false,
  env_chromium: true, env_mv3: true, env_firefox: false, env_edge: false, env_safari: false,
  env_mobile: false, env_legacy: false, cap_html_filtering: false, cap_user_stylesheet: true,
  cap_ipaddress: false, adguard: false, adguard_ext_chromium: false, adguard_app_windows: false,
  true: true, false: false,
};

function evalCondition(expr) {
  const tokens = expr.match(/!|&&|\|\||\(|\)|[\w-]+/g) || [];
  let i = 0;
  const peek = () => tokens[i];
  const or = () => {
    let v = and();
    while (peek() === '||') { i++; v = and() || v; }
    return v;
  };
  const and = () => {
    let v = not();
    while (peek() === '&&') { i++; v = not() && v; }
    return v;
  };
  const not = () => {
    if (peek() === '!') { i++; return !not(); }
    if (peek() === '(') { i++; const v = or(); if (peek() === ')') i++; return v; }
    const name = tokens[i++];
    return ENV[name] === true;
  };
  try { return or(); } catch { return false; }
}

// fetchText(url) -> Promise<string>; included files are resolved relative to baseUrl.
export async function expandList(text, baseUrl, fetchText, depth = 0) {
  const out = [];
  const stack = [];
  let active = true;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('!#')) {
      if (line.startsWith('!#if ')) {
        const cond = evalCondition(line.slice(5));
        stack.push({ parent: active, cond });
        active = active && cond;
      } else if (line === '!#else') {
        const top = stack[stack.length - 1];
        if (top) active = top.parent && !top.cond;
      } else if (line === '!#endif') {
        const top = stack.pop();
        active = top ? top.parent : true;
      } else if (line.startsWith('!#include ') && active && depth < 3 && fetchText) {
        const file = line.slice(10).trim();
        let url;
        try { url = new URL(file, baseUrl); } catch { continue; }
        // Only same-directory includes are allowed, like uBlock does.
        const base = new URL('.', baseUrl).href;
        if (!url.href.startsWith(base)) continue;
        try {
          const sub = await fetchText(url.href);
          const expanded = await expandList(sub, url.href, fetchText, depth + 1);
          out.push(expanded);
        } catch { /* a missing include must not break the whole list */ }
      }
      continue;
    }
    if (active) out.push(line);
  }
  return out.join('\n');
}

export function listHeader(text) {
  const head = text.slice(0, 4000);
  const pick = re => { const m = re.exec(head); return m ? m[1].trim() : ''; };
  const expires = pick(/^!\s*Expires:\s*(.+)$/mi);
  let ms = 2 * 86400000;
  const m = /(\d+)\s*(day|hour)/i.exec(expires);
  if (m) ms = parseInt(m[1], 10) * (m[2].toLowerCase() === 'day' ? 86400000 : 3600000);
  ms = Math.min(Math.max(ms, 12 * 3600000), 7 * 86400000);
  return {
    title: pick(/^!\s*Title:\s*(.+)$/mi),
    version: pick(/^!\s*Version:\s*(.+)$/mi) || pick(/^!\s*Last modified:\s*(.+)$/mi),
    expiresMs: ms,
  };
}
