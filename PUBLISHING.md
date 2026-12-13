# Publishing AdCut on the Chrome Web Store

## 1. Why this design passes the Chrome Web Store rules

The rule that sinks most "auto-updating" ad blockers is the ban on **remotely hosted code**
(Program Policies → *Code Readability* and the Manifest V3 requirements). It forbids running code
fetched at runtime, including "building an interpreter to run complex commands fetched from a
remote source, even if those commands are fetched as data".

AdCut is built so every runtime download is plain declarative data:

| What | Where it comes from | Why it is allowed |
|---|---|---|
| All JavaScript (service worker, content scripts, scriptlets, stand-in scripts) | Bundled in the package | Reviewed with each release. Nothing is `eval`'d, no remote `<script>`. |
| Network rules (block/allow/redirect) | Bundled rulesets + refreshed lists | Become `declarativeNetRequest` rules that **Chrome** evaluates. This is exactly what dynamic DNR rules are for. |
| Element-hiding CSS selectors | Bundled + refreshed lists | Plain CSS injected with `scripting.insertCSS`. Not code. |
| `$popup` filters | Bundled + refreshed lists | URL patterns matched against new tabs. Not code. |
| Scriptlets (`##+js(...)`) and procedural filters | **Bundled only**, frozen at build time | Downloads never decide which code runs in a page. They refresh with each release. |

Other policies:

- **Single purpose**: blocking ads, trackers and pop-ups. All features serve that.
- **Minimum permissions**: every permission is used (justifications below). No `tabs`,
  no `cookies`, no `history`, no `declarativeNetRequestFeedback`.
- **Privacy**: no data leaves the browser. The only network requests are downloads of the public
  filter lists from their official hosts. No analytics, no accounts, no remote config.
- **No deceptive behaviour**: the extension never injects its own ads, affiliate links or
  "acceptable ads" deals, and never changes search engines or new tab pages.
- **Licensing**: the uBlock Origin lists are GPL-3.0 and EasyList is GPL-3.0/CC BY-SA 3.0, so
  AdCut is GPL-3.0-or-later and credits every list in its dashboard.
- **Naming**: "AdCut" does not use anyone's trademark. Don't call it "uBlock" anything, and don't
  use other blockers' logos or descriptions.

## 2. Before you submit

1. Pick the final name and check it isn't taken on the store (the name lives in
   `src/manifest.json` and the UI files).
2. `LICENSE` holds the full GPL-3.0 text and `NOTICE` the copyright notice; both are copied into
   the extension package.
3. Publish the source on GitHub and use the repository's `PRIVACY.md` as the privacy policy URL.
4. Run `npm run release`. It downloads fresh lists, runs the tests and writes
   `adcut-<version>.zip`.
5. Load `dist/` unpacked once and browse your usual sites in Standard and Advanced mode.

## 3. Submitting

1. Register at https://chrome.google.com/webstore/devconsole (one-time USD 5 fee) and verify your email.
2. **New item** → upload `adcut-<version>.zip`.
3. **Store listing**
   - Category: *Productivity* → *Tools*.
   - Screenshots: `docs/screenshots/toast.png`, `dashboard.png`, `dashboard-lists.png` are
     1280×800. Add one or two of your own taken on real pages.
   - Icon: `dist/icons/icon-128.png`.
   - Description: see section 5.
4. **Privacy practices** tab
   - Single purpose: *"Block ads, trackers and unwanted pop-up tabs on websites."*
   - Permission justifications: section 4.
   - Remote code: **No, I am not using remote code.** Explanation: *"All JavaScript is bundled.
     The extension downloads public ad-blocking filter lists (plain text data) and turns them into
     declarativeNetRequest rules and CSS selectors. Downloaded data never selects or runs code."*
   - Data usage: tick nothing (no data is collected), then tick the three certification boxes.
   - Privacy policy URL: the hosted `PRIVACY.md`.
5. **Distribution**: Public, all regions. Submit. Ad blockers with `<all_urls>` get an in-depth
   review, which usually takes a few days.

## 4. Permission justifications (paste into the form)

- **declarativeNetRequest**: Blocks requests to ad, tracking and malware servers using public filter lists. Chrome evaluates the rules itself.
- **activeTab**: Shows how many requests were blocked on the current tab when the user opens the toolbar popup.
- **scripting**: Injects element-hiding CSS, the pop-up guard and the bundled anti-ad scripts into the pages the user visits.
- **storage / unlimitedStorage**: Stores the user's settings and the refreshed filter lists, which take several megabytes.
- **webNavigation**: Detects new tabs that a page opens by itself (pop-up ads) and redirects caused by click-jacking, so they can be closed or undone.
- **alarms**: Refreshes the public filter lists every few hours.
- **contextMenus**: Adds "Block element…" and "Zap element" to the right-click menu, so the user can pick the exact element they right-clicked.
- **Host permission `<all_urls>`**: Ads and pop-ups appear on any website, so blocking and hiding must work on every site. Also used to download the filter lists from their public hosts.

## 5. Store description (draft)

> **Stop ads, trackers and those tabs that open every time you click.**
>
> AdCut blocks ads and trackers with the same public filter lists used by the best-known
> blockers, and keeps them up to date on its own.
>
> Its Advanced mode is made for pages where clicking a video player or a button opens an ad
> tab:
> • Pop-up and pop-under tabs you didn't ask for are closed instantly
> • Invisible ad links over the player are disarmed, so your first click plays the video
> • "Click anywhere and the page jumps to an ad" redirects are undone
> • Real links still open normally. If something real gets caught, one click opens it
>
> Also: hide any element with the picker, write your own filters, switch AdCut off per site.
>
> Private by design: no account, no analytics, no data collected. Free and open source (GPL-3.0).

## 6. Keeping it current after launch

Every release refreshes the bundled lists and scriptlets. A good rhythm is weekly or every two weeks:

1. Bump `version` in `package.json`.
2. `npm run release`.
3. Upload the zip in the developer console (or with the Chrome Web Store API from CI).

Between releases the extension refreshes network, hiding and pop-up filters by itself.

Chrome's "skip review" fast track for rule-only updates applies only when a new version changes
nothing but static DNR rulesets. AdCut releases also update hiding and scriptlet data, so they go
through normal review (usually quick for small updates).
