// Unit tests for the filter engine. Run: node test/unit.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseLine } from '../src/lib/parser.js';
import { compileList, networkToDnr, parseListText, ruleKey, re2Compatible } from '../src/lib/compiler.js';
import { PopupMatcher } from '../src/lib/popup.js';
import { siteOf, hostAncestors, entityCandidates } from '../src/lib/domain.js';
import { expandList } from '../src/lib/preprocess.js';

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e).split('\n').slice(0, 3).join('\n       ')); process.exitCode = 1; }
};
const rulesOf = text => compileList(text).rules;

await test('domain helpers', () => {
  assert.equal(siteOf('a.b.example.co.uk'), 'example.co.uk');
  assert.equal(siteOf('www.anime.to'), 'anime.to');
  assert.deepEqual(hostAncestors('a.b.example.com'), ['a.b.example.com', 'b.example.com', 'example.com']);
  assert.deepEqual(entityCandidates('www.example.co.uk'), ['www.example.*', 'example.*']);
});

await test('hostname filters merge into requestDomains', () => {
  const r = rulesOf('||ads.example.com^\n||track.example.net^\n||x.org^$third-party');
  const plain = r.filter(x => !x.condition.domainType);
  assert.equal(plain.reduce((n, x) => n + x.condition.requestDomains.length, 0), 2);
  assert.ok(r.some(x => x.condition.domainType === 'thirdParty' && x.condition.requestDomains[0] === 'x.org'));
});

await test('options map to DNR conditions', () => {
  const [r] = rulesOf('/banner/*/img^$image,domain=a.com|~b.a.com,3p');
  assert.equal(r.condition.urlFilter, '/banner/*/img^');
  assert.deepEqual(r.condition.resourceTypes, ['image']);
  assert.deepEqual(r.condition.initiatorDomains, ['a.com']);
  assert.deepEqual(r.condition.excludedInitiatorDomains, ['b.a.com']);
  assert.equal(r.condition.domainType, 'thirdParty');
  assert.equal(r.action.type, 'block');
});

await test('negated types also exclude main_frame', () => {
  const [r] = rulesOf('||cdn.example.com/ads/$~image');
  assert.deepEqual(r.condition.excludedResourceTypes, ['image', 'main_frame']);
});

await test('exceptions, important, redirect, removeparam, csp, document', () => {
  const r = rulesOf([
    '@@||good.com/ads.js$script',
    '||bad.com/x.js$important',
    '||cdn.com/adsbygoogle.js$script,redirect=googlesyndication_adsbygoogle.js',
    '$removeparam=utm_source',
    '||site.com^$csp=script-src \'self\'',
    '||scam.com^$document',
    '@@||site.com^$document',
  ].join('\n'));
  const by = t => r.filter(x => x.action.type === t);
  assert.equal(by('allow')[0].priority, 20);
  assert.equal(by('block').find(x => x.condition.urlFilter === '||bad.com/x.js').priority, 30);
  assert.ok(by('redirect').some(x => x.action.redirect.extensionPath === '/res/adsbygoogle.js'));
  assert.ok(by('redirect').some(x => x.action.redirect.transform && x.action.redirect.transform.queryTransform.removeParams[0] === 'utm_source'));
  assert.ok(by('modifyHeaders').length === 1);
  assert.ok(by('redirect').some(x => x.action.redirect.extensionPath === '/ui/blocked.html' && x.condition.requestDomains[0] === 'scam.com'));
  assert.ok(by('allowAllRequests').length === 1);
});

await test('badfilter cancels a filter', () => {
  const r = rulesOf('||a.com/ad.js\n||a.com/ad.js$badfilter');
  assert.equal(r.length, 0);
});

await test('unsupported or dangerous filters are dropped', () => {
  assert.equal(parseLine('$script'), null);                         // would block every script
  assert.equal(parseLine('||a.com^$domain=~example.*'), null);       // negated entity
  assert.equal(parseLine('example.com#%#window.x=1'), null);         // raw JS
  assert.equal(parseLine('example.com##body:style(background:url(x))'), null);
  assert.equal(re2Compatible('(?=lookahead)'), false);
  assert.equal(re2Compatible('^https?://[a-z]{8,15}\\.com/'), true);
});

await test('cosmetic filters compile into the right buckets', () => {
  const c = compileList([
    '##.ad-banner', '##div[id^="google_ads"]', 'example.com##.promo', '~foo.com##.sidebar-ad',
    'example.com#@#.ad-banner', 'news.com##.story:has-text(Sponsored)', 'news.com##.x:style(opacity: 0 !important)',
    '@@||quiet.com^$ghide',
  ].join('\n')).cosmetic;
  assert.deepEqual(c.genLow['.ad-banner'], ['.ad-banner']);
  assert.ok(c.genHigh.includes('div[id^="google_ads"]'));
  assert.deepEqual(c.spec['example.com'], ['.promo']);
  assert.ok(c.specEx['example.com'].includes('.ad-banner'));
  assert.ok(c.specEx['foo.com'].includes('.sidebar-ad'));
  assert.deepEqual(c.proc['news.com'], ['.story:has-text(Sponsored)']);
  assert.deepEqual(c.spec['news.com'], ['.x:style(opacity: 0 !important)']);
  assert.deepEqual(c.ghide, ['quiet.com']);
});

await test('scriptlet filters parse with quoted arguments', () => {
  const f = parseLine("site.com,~sub.site.com##+js(set-constant, 'ads, enabled', false)");
  assert.equal(f.t, 'js');
  assert.equal(f.name, 'set-constant');
  assert.deepEqual(f.args, ['ads, enabled', 'false']);
  assert.deepEqual(f.domains.exc, ['sub.site.com']);
  const g = parseLine('site.com##+js(nowoif)');
  assert.deepEqual(g.args, []);
});

await test('pop-up filters', () => {
  const c = compileList('||popads.net^$popup\n*$popup,domain=anime.to\n@@||partner.com^$popup,domain=anime.to\n||ads.com^$popup,3p');
  const m = new PopupMatcher();
  m.add(c.popup);
  assert.equal(m.match('https://x.popads.net/a', 'news.com'), 'block');
  assert.equal(m.match('https://anything.com/', 'www.anime.to'), 'block');
  assert.equal(m.match('https://partner.com/', 'anime.to'), 'allow');
  assert.equal(m.match('https://ads.com/', 'ads.com'), null);
  assert.equal(m.match('https://ads.com/', 'other.com'), 'block');
  assert.equal(m.match('https://fine.com/', 'news.com'), null);
});

await test('preprocessor directives and includes', async () => {
  const files = { 'https://x.org/f/a.txt': '||a.com^\n!#include b.txt\n!#if env_firefox\n||ff.com^\n!#else\n||chrome.com^\n!#endif', 'https://x.org/f/b.txt': '||b.com^' };
  const text = await expandList(files['https://x.org/f/a.txt'], 'https://x.org/f/a.txt', async u => files[u]);
  assert.deepEqual(text.split('\n').filter(Boolean), ['||a.com^', '||b.com^', '||chrome.com^']);
});

await test('real lists: compile is deterministic and a small edit gives a small delta', () => {
  const file = new URL('../build/.cache/easylist.txt', import.meta.url);
  if (!existsSync(file)) { console.log('       (skipped: run build first)'); return; }
  const text = readFileSync(file, 'utf8');
  const a = compileList(text).rules;
  const b = compileList(text).rules;
  assert.deepEqual(a.map(ruleKey), b.map(ruleKey));
  const lines = text.split('\n');
  const edited = lines.filter((l, i) => !(l.startsWith('||') && i % 997 === 0)).concat(['||brand-new-ad-host.example^', '/new-ad-path/*']).join('\n');
  const c = compileList(edited).rules;
  const keysA = new Set(a.map(ruleKey));
  const keysC = new Set(c.map(ruleKey));
  const added = c.filter(r => !keysA.has(ruleKey(r))).length;
  const removed = a.filter(r => !keysC.has(ruleKey(r))).length;
  assert.ok(added > 0 && added < 60, `added ${added}`);
  assert.ok(removed > 0 && removed < 60, `removed ${removed}`);
});

await test('rule budget: every default list fits Chrome limits', () => {
  const meta = new URL('../dist/data/lists.json', import.meta.url);
  if (!existsSync(meta)) { console.log('       (skipped: run build first)'); return; }
  const m = JSON.parse(readFileSync(meta, 'utf8'));
  const total = m.lists.filter(l => l.enabled).reduce((n, l) => n + l.rules, 0);
  assert.ok(total <= 30000, `default rules ${total}`);
  for (const l of m.lists) {
    const rules = JSON.parse(readFileSync(new URL(`../dist/rulesets/${l.id}.json`, import.meta.url), 'utf8'));
    assert.ok(rules.filter(r => r.condition.regexFilter).length <= 1000, `${l.id} regex count`);
    for (const r of rules) {
      assert.ok(Number.isInteger(r.id) && r.id > 0);
      if (r.condition.urlFilter !== undefined) assert.ok(r.condition.urlFilter.length > 0 && !r.condition.urlFilter.startsWith('||*'));
      if (r.condition.resourceTypes) assert.ok(r.condition.resourceTypes.length > 0);
    }
  }
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
