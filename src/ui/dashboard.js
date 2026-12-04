const $ = id => document.getElementById(id);
const send = msg => chrome.runtime.sendMessage(msg);
let state = null;

const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter(k => k !== null && k !== undefined));
  return e;
};

const ago = t => {
  if (!t) return 'never';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

function showSection() {
  const id = (location.hash || '#overview').slice(1);
  for (const s of document.querySelectorAll('main section')) s.hidden = s.id !== id;
  for (const a of document.querySelectorAll('nav a')) a.classList.toggle('on', a.getAttribute('href') === '#' + id);
}
addEventListener('hashchange', showSection);

function renderOverview() {
  const st = state.stats;
  $('st-requests').textContent = (st.popups || 0).toLocaleString();
  $('st-traps').textContent = (st.traps || 0).toLocaleString();
  $('st-redirects').textContent = (st.redirects || 0).toLocaleString();
  $('st-since').textContent = `Since ${new Date(st.since).toLocaleDateString()}. Blocked requests are counted on the toolbar icon for each page.`;
  const enabled = state.lists.filter(l => l.enabled);
  const newest = Math.max(...enabled.map(l => (l.live && l.live.updatedAt) || state.builtAt));
  const errors = enabled.filter(l => l.live && l.live.error);
  let txt = `${enabled.length} lists on · newest data ${ago(newest)}`;
  if (state.updating) txt = 'Updating…';
  else if (errors.length) txt += ` · ${errors.length} could not be reached last time`;
  $('lists-status').textContent = txt;
  $('update-now').disabled = state.updating;
  for (const b of $('default-mode').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === state.settings.defaultMode));
  }
  $('opt-toasts').checked = state.settings.toasts;
  $('opt-update').checked = state.settings.autoUpdate;
}

function renderLists() {
  const root = $('list-groups');
  root.textContent = '';
  const groups = {};
  for (const l of state.lists) (groups[l.group] = groups[l.group] || []).push(l);
  for (const [name, lists] of Object.entries(groups)) {
    const card = el('div', { class: 'card' });
    for (const l of lists) {
      const live = l.live || {};
      const parts = [`${(l.rules || 0).toLocaleString()} rules`];
      if (live.updatedAt) parts.push(`updated ${ago(live.updatedAt)}`);
      if (live.added || live.removed) parts.push(`+${live.added || 0} / −${live.removed || 0} since release`);
      const toggle = el('label', { class: 'switch' },
        el('input', { type: 'checkbox', checked: l.enabled, onchange: async e => { state = await send({ type: 'set-list', id: l.id, enabled: e.target.checked }); render(); } }),
        el('span'));
      card.append(el('div', { class: 'list' },
        toggle,
        el('div', { class: 'grow' },
          el('div', { class: 'name' }, l.name),
          el('div', { class: 'meta' }, parts.join(' · ')),
          l.error ? el('div', { class: 'err' }, 'Chrome has no room for this list right now: ' + l.error) : null,
          live.error ? el('div', { class: 'err' }, 'Last update failed: ' + live.error) : null),
        el('a', { href: l.home, target: '_blank', rel: 'noopener', class: 'small' }, 'Website')));
    }
    root.append(el('div', { class: 'group' }, el('h2', {}, name), card));
  }
  const di = state.dynamicInfo;
  $('rule-room').textContent = [
    state.availableStaticRules !== null ? `Chrome has room for ${state.availableStaticRules.toLocaleString()} more bundled rules.` : '',
    di ? `${di.total.toLocaleString()} rules added since release${di.skipped ? `, ${di.skipped} skipped` : ''}.` : '',
  ].join(' ');
}

function renderSites() {
  const s = state.settings;
  const list = $('site-list');
  list.textContent = '';
  const entries = Object.entries(s.sites).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) list.append(el('div', { class: 'empty' }, 'No sites yet. Use the toolbar button on a site, or add one above.'));
  for (const [site, mode] of entries) {
    const sel = el('select', { onchange: async e => { state = await send({ type: 'set-site', site, mode: e.target.value }); render(); } },
      ...['advanced', 'standard', 'off'].map(m => el('option', { value: m, selected: m === mode }, m[0].toUpperCase() + m.slice(1))));
    list.append(el('div', { class: 'tr' }, el('span', { class: 'grow' }, site), sel,
      el('button', { class: 'link', onclick: async () => { state = await send({ type: 'set-site', site, mode: 'default' }); render(); } }, 'Remove')));
  }
  const allow = $('allow-list');
  allow.textContent = '';
  const pairs = Object.entries(s.popupAllow).flatMap(([site, hosts]) => hosts.map(h => [site, h]));
  if (!pairs.length) allow.append(el('div', { class: 'empty' }, 'Nothing allowed yet.'));
  for (const [site, host] of pairs) {
    allow.append(el('div', { class: 'tr' }, el('span', { class: 'grow' }, `${site}  →  ${host}`),
      el('button', { class: 'link', onclick: async () => { state = await send({ type: 'remove-allow', site, host }); render(); } }, 'Remove')));
  }
}

function renderAbout() {
  const c = $('credits');
  c.textContent = '';
  for (const l of state.lists) {
    c.append(el('div', { class: 'tr' }, el('span', { class: 'grow' }, l.name), el('span', { class: 'muted small' }, l.license),
      el('a', { href: l.home, target: '_blank', rel: 'noopener' }, 'Website')));
  }
  $('ver').textContent = `Version ${state.version} · lists from ${new Date(state.builtAt).toLocaleDateString()}`;
}

function render() {
  if (!state) return;
  renderOverview();
  renderLists();
  renderSites();
  renderAbout();
}

$('update-now').addEventListener('click', async () => {
  $('update-now').disabled = true;
  $('lists-status').textContent = 'Downloading the latest lists…';
  state = await send({ type: 'update-now' });
  render();
});
$('default-mode').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  state = await send({ type: 'set-option', key: 'defaultMode', value: b.dataset.mode });
  render();
});
$('opt-toasts').addEventListener('change', async e => { state = await send({ type: 'set-option', key: 'toasts', value: e.target.checked }); render(); });
$('opt-update').addEventListener('change', async e => { state = await send({ type: 'set-option', key: 'autoUpdate', value: e.target.checked }); render(); });
$('add-site').addEventListener('submit', async e => {
  e.preventDefault();
  let site = $('add-site-name').value.trim().toLowerCase();
  try { if (site.includes('/')) site = new URL(site.includes('://') ? site : 'https://' + site).hostname; } catch { }
  site = site.replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(site)) { $('add-site-name').focus(); return; }
  state = await send({ type: 'set-site', site, mode: $('add-site-mode').value });
  $('add-site-name').value = '';
  render();
});
$('save-filters').addEventListener('click', async () => {
  const r = await send({ type: 'save-filters', text: $('user-filters').value });
  const parts = [`Saved. ${r.rules} network rule${r.rules === 1 ? '' : 's'}, ${r.cosmetic} hiding filter${r.cosmetic === 1 ? '' : 's'}.`];
  if (r.skipped) parts.push(`${r.skipped} line${r.skipped === 1 ? '' : 's'} not understood.`);
  if (r.scriptlets) parts.push('Script (+js) filters only work from the bundled lists.');
  $('filters-result').textContent = parts.join(' ');
});

(async () => {
  showSection();
  state = await send({ type: 'dash-state' });
  $('user-filters').value = state.settings.userFilters;
  render();
})();

// Keep numbers fresh when the user comes back to the tab.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  state = await send({ type: 'dash-state' });
  render();
});
