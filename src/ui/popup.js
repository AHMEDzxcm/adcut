const $ = id => document.getElementById(id);
const send = msg => chrome.runtime.sendMessage(msg);

const DESC = {
  off: 'AdCut is off on this site. Nothing is blocked here.',
  standard: 'Blocks ads, trackers and known pop-up ads using the public filter lists.',
  advanced: "Also blocks every new tab you didn't open yourself, invisible click-through links and click-jacking redirects. Real links still open.",
};

let tab = null;
let state = null;
let initialMode = null;

const STATUS = { off: 'Off on this site', standard: 'Protected · Standard', advanced: 'Protected · Advanced' };

function render() {
  document.body.classList.toggle('paused', state.paused);
  $('power').checked = !state.paused;
  if (!state.supported) {
    $('unsupported').hidden = false;
    $('main').hidden = true;
    $('picker').hidden = true;
    $('zapper').hidden = true;
    return;
  }
  $('main').hidden = false;
  const name = state.site || state.host;
  $('host').textContent = name;
  $('host').title = state.host;
  $('fav').textContent = (name.match(/[a-z0-9]/i) || ['?'])[0];
  $('status').textContent = state.paused ? 'Paused everywhere' : STATUS[state.mode];
  $('dot').className = 'dot ' + (state.paused ? 'off' : state.mode);
  for (const b of document.querySelectorAll('.seg button')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode));
  }
  $('desc').textContent = state.paused ? 'AdCut is paused everywhere.' : DESC[state.mode];
  if (initialMode === null) initialMode = state.mode;
  $('reload').hidden = state.mode === initialMode;
  $('s-blocked').textContent = state.blocked.toLocaleString();
  $('s-popups').textContent = state.popups.toLocaleString();
  $('s-traps').textContent = state.traps.toLocaleString();
  $('s-redirects').textContent = state.redirects.toLocaleString();
  const showTip = state.mode === 'standard' && state.suspicious > 0;
  $('tip').hidden = !showTip;
  if (showTip) {
    $('tip-text').textContent = state.suspicious === 1
      ? 'This site opened a tab you may not have asked for.'
      : `This site opened ${state.suspicious} tabs you may not have asked for.`;
  }
}

// Only rules that actually blocked or replaced something count; allow rules and header edits
// also show up in getMatchedRules and would inflate the number.
async function countBlocked(tabId) {
  const DNR = chrome.declarativeNetRequest;
  const [{ rulesMatchedInfo }, notBlocking, dynamic, session] = await Promise.all([
    DNR.getMatchedRules({ tabId }),
    fetch('../data/not-blocking.json').then(r => r.json()).catch(() => ({})),
    DNR.getDynamicRules(),
    DNR.getSessionRules(),
  ]);
  const skip = {};
  for (const [id, ids] of Object.entries(notBlocking)) skip[id] = new Set(ids);
  const blocks = r => r.action.type === 'block' || r.action.type === 'redirect';
  skip[DNR.DYNAMIC_RULESET_ID] = new Set(dynamic.filter(r => !blocks(r)).map(r => r.id));
  skip[DNR.SESSION_RULESET_ID] = new Set(session.filter(r => !blocks(r)).map(r => r.id));
  return rulesMatchedInfo.filter(m => !(skip[m.rule.rulesetId] && skip[m.rule.rulesetId].has(m.rule.ruleId))).length;
}

async function load() {
  const forced = Number(new URLSearchParams(location.search).get('tab')); // for screenshots/tests
  [tab] = forced ? [await chrome.tabs.get(forced)] : await chrome.tabs.query({ active: true, currentWindow: true });
  state = await send({ type: 'popup-state', tabId: tab.id });
  if (!state) return;
  // Opening the popup grants activeTab for this tab, which is what getMatchedRules needs.
  try {
    state.blocked = await countBlocked(tab.id);
  } catch { /* keep the value from the service worker */ }
  render();
}

async function setMode(mode) {
  state = await send({ type: 'set-site-mode', tabId: tab.id, site: state.site, mode });
  render();
}

document.querySelector('.seg').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b) setMode(b.dataset.mode);
});
$('tip-go').addEventListener('click', () => setMode('advanced'));
$('reload').addEventListener('click', () => { chrome.tabs.reload(tab.id); window.close(); });
$('power').addEventListener('change', async e => {
  await send({ type: 'set-paused', paused: !e.target.checked });
  await load();
  $('reload').hidden = false;
});
for (const [id, mode] of [['picker', 'pick'], ['zapper', 'zap']]) {
  $(id).addEventListener('click', async () => {
    await send({ type: 'start-picker', tabId: tab.id, mode });
    window.close();
  });
}
$('dash').addEventListener('click', e => { e.preventDefault(); chrome.runtime.openOptionsPage(); window.close(); });

load();
