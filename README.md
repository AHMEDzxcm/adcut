# AdCut – Ad & Pop-up Blocker

Source: https://github.com/AHMEDzxcm/adcut · Privacy policy: [PRIVACY.md](PRIVACY.md)

A Manifest V3 ad blocker for Chrome (and other Chromium browsers) built for the sites where ads
are at their worst: pages where every click on a video player or button throws you into a new
ad tab.

It runs on the same public filter lists as uBlock Origin, keeps them up to date by itself, and adds
an **Advanced mode** that stops pop-up ads no list knows about yet.

![Pop-up blocked notice](docs/screenshots/toast.png)

## What it does

**Standard mode** (every site, by default)
- Blocks ad, tracker, malware and crypto-miner requests using EasyList, EasyPrivacy, Peter Lowe's
  list and the uBlock Origin lists (about 22,000 Chrome rules after merging 130,000+ filters).
- Hides leftover ad boxes (cosmetic filtering, including uBlock's procedural `:has-text()`,
  `:upward()`, `:xpath()` and friends).
- Runs the lists' site-specific "scriptlets" (29,000 site rules), e.g. defusing pop-under scripts,
  stubbing the PopAds network and neutralising anti-adblock checks.
- Closes new tabs that match the lists' `$popup` filters (known pop-up ad networks).
- Replaces known scam/malware pages with a warning page (with "Open it anyway").

**Advanced mode** (per site, one click in the toolbar popup)
- A new tab or window only opens when you actually asked for it: you clicked a **visible** link that
  goes there, middle-clicked, Ctrl/Shift-clicked, or used "Open link in new tab". Everything else
  is closed, however the page tried to open it (`window.open`, fake link clicks, form tricks,
  `window.open` borrowed from a fresh iframe).
- Invisible links laid over the video player are disarmed, and your click is passed through to the
  player underneath, so the first click plays the video instead of opening an ad.
- "Click anywhere → the whole tab jumps to an ad site" redirects are undone.
- A small notice says what was blocked and offers **Open** / **Always allow**, so a real link that
  got caught is one click away.

**Also**
- **Element picker**, like uBlock Origin's: click anything on a page (or right-click → "Block element…"),
  then make the filter broader or more precise with a slider, pick a bigger container, choose
  between hiding the element or blocking the request it loaded, preview it, and save it for this
  site or all sites.
- **Element zapper**: click elements to remove them until the page reloads. Nothing is saved.
- My filters: your own network and hiding filters in standard syntax.
- Per-site Off switch and a global pause.

## How "real link" vs "ad" is decided

AdCut never trusts the page. Three layers check every new tab:

1. **Page layer** (`content/guard-main.js`, Advanced only): wraps `window.open`, link `.click()`,
   synthetic click events, `form.submit()` and iframe-borrowed `window.open`. A tab may open only if
   the user's last real click (≤ 1 s ago) was on a visible link to the same address. Blocked calls
   get a harmless fake window so the page's script doesn't fall back to something worse.
2. **Click layer** (`content/guard-iso.js` + `content/intent.js`): looks at what is really under
   your pointer. A link counts as a trap when it is invisible (opacity, `visibility`, transparent
   text, empty box, 1×1 gif) or covers most of a video/player. Traps are disarmed and the click is
   re-sent to the element below. Real link clicks are reported to the background as "approved".
3. **Browser layer** (`background/guard.js`): every new tab any page opens goes through
   `webNavigation.onCreatedNavigationTarget`. In Advanced mode, a tab without an approval from a
   trusted (`isTrusted`) click is closed. Pages cannot fake approvals: they come from the extension's
   isolated world, which only reacts to real user input.

## Project layout

```
src/
  manifest.json            template (rulesets are filled in by the build)
  background/              service worker: settings, engine, live updates, pop-up guard
  content/                 content scripts (bundled into classic scripts by the build)
  lib/                     filter parser, DNR compiler, pop-up matcher (shared by build + runtime)
  scriptlets/scriptlets.js the bundled scriptlet implementations
  ui/                      toolbar popup, dashboard, blocked-page warning
  res/                     inert stand-ins for blocked ad scripts ($redirect resources)
build/                     list download, build, icon/PNG and zip writers
test/                      unit tests, headless-Chrome end-to-end tests, screenshot script
dist/                      the built extension (load this folder)
```

## Build, test, install

Requires Node.js 20+ (no npm packages are used).

```powershell
npm run build      # downloads the latest lists and builds dist/
npm test           # unit tests (filter engine)
npm run e2e        # loads dist/ into headless Chrome and clicks through fake ad pages
npm run release    # build + tests + adcut-<version>.zip for the Chrome Web Store
```

To try it in your browser: open `chrome://extensions`, turn on **Developer mode**, click
**Load unpacked** and pick the `dist` folder.

The end-to-end tests use your installed Google Chrome in a throwaway headless profile (no window
appears) and load the extension through the DevTools pipe. Browsers with a built-in blocker
(Helium ships uBlock Origin) would mix their own blocking into the results, so they are not used.

## Keeping lists fresh

- **Between releases** the service worker re-downloads the lists every few hours (respecting each
  list's `Expires:` header), compiles them with the same compiler as the build, diffs the result
  against the rules bundled in the package, and applies only the difference (new rules as dynamic
  rules, removed ones disabled). Hiding filters and `$popup` filters are replaced wholesale.
- **With each release** the bundled snapshot, scriptlets and procedural filters are refreshed.
  Publishing a new version every week or two keeps everything current. See `PUBLISHING.md`.

## License

GPL-3.0-or-later, the same license as the uBlock Origin filter lists it bundles. The full text is
in [`LICENSE`](LICENSE); the copyright notice and filter list credits are in [`NOTICE`](NOTICE).
Filter lists remain the work of their authors (see the dashboard's About page for credits).

"AdCut" and the AdCut logo are the project's name and mark. The GPL covers the code, not the
name: if you publish a modified version, please give it a different name and logo.
