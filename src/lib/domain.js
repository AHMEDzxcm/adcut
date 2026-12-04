// Hostname helpers shared by the build script, the service worker and the content scripts.
// "Site" means the registrable domain (example.co.uk for a.b.example.co.uk). We use a compact
// list of common multi-label public suffixes instead of shipping the full Public Suffix List.

const MULTI_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'co.nz', 'net.nz', 'org.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'co.kr', 'or.kr',
  'com.br', 'net.br', 'org.br', 'com.cn', 'net.cn', 'org.cn', 'gov.cn',
  'com.hk', 'com.tw', 'com.sg', 'com.my', 'com.ph', 'com.vn', 'com.tr', 'com.mx', 'com.ar',
  'com.co', 'com.pe', 'com.ve', 'com.ec', 'com.uy', 'com.py', 'com.bo', 'com.pk', 'com.bd',
  'com.np', 'com.eg', 'com.sa', 'com.ng', 'co.za', 'co.in', 'net.in', 'org.in', 'co.id',
  'or.id', 'web.id', 'co.il', 'org.il', 'co.th', 'in.th', 'com.ua', 'co.ua', 'com.pl',
  'net.pl', 'org.pl', 'com.ru', 'com.es', 'com.pt', 'com.gr', 'co.at', 'or.at',
  'github.io', 'gitlab.io', 'blogspot.com', 'herokuapp.com', 'netlify.app', 'vercel.app',
  'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com', 'appspot.com', 'azurewebsites.net',
  'cloudfront.net', 'wordpress.com', 'tumblr.com', 'glitch.me', 'onrender.com', 'fly.dev',
  'surge.sh', 'neocities.org', 'ngrok.io', 'ngrok-free.app', 'r2.dev', 'b-cdn.net',
]);

export function siteOf(host) {
  host = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!host || /^[\d.]+$/.test(host) || host.includes(':')) return host;
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  if (MULTI_SUFFIXES.has(parts.slice(-2).join('.'))) return parts.slice(-3).join('.');
  if (parts[parts.length - 1].length === 2 &&
      /^(co|com|net|org|gov|edu|ac|or|ne|go|gob|mil|nic|ltd|plc|sch)$/.test(parts[parts.length - 2])) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

// a.b.example.com -> [a.b.example.com, b.example.com, example.com]
export function hostAncestors(host) {
  const out = [];
  const site = siteOf(host);
  let h = host;
  for (;;) {
    out.push(h);
    if (h === site) break;
    const dot = h.indexOf('.');
    if (dot === -1) break;
    h = h.slice(dot + 1);
  }
  return out;
}

// www.example.co.uk -> [www.example.*, example.*] (uBlock-style "entity" names)
export function entityCandidates(host) {
  const site = siteOf(host);
  const dot = site.indexOf('.');
  if (dot === -1) return [];
  const suffix = site.slice(dot + 1);
  return hostAncestors(host).map(h => h.slice(0, h.length - suffix.length) + '*');
}

export function isSameSite(a, b) {
  return siteOf(a) === siteOf(b);
}

export function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

// Converts an internationalized hostname to punycode. Returns '' when invalid.
export function toASCIIHost(host) {
  if (/^[\x21-\x7e]*$/.test(host)) return host.toLowerCase();
  try { return new URL('http://' + host + '/').hostname; } catch { return ''; }
}

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
