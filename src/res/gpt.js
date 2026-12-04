// Inert stand-in for Google Publisher Tag, served instead of the real script so pages
// that call googletag.* keep working without loading ads.
(function () {
  'use strict';
  const noop = function () {};
  const noopthis = function () { return this; };
  const noopnull = function () { return null; };
  const nooparray = function () { return []; };
  const noopstr = function () { return ''; };
  const service = {
    addEventListener: noopthis, removeEventListener: noop, clear: noop, clearCategoryExclusions: noopthis,
    clearTagForChildDirectedTreatment: noopthis, clearTargeting: noopthis, collapseEmptyDivs: noop,
    defineOutOfPagePassback() { return new Passback(); }, definePassback() { return new Passback(); },
    disableInitialLoad: noop, display: noop, enableAsyncRendering: noop, enableLazyLoad: noop,
    enableSingleRequest: noop, enableSyncRendering: noop, enableVideoAds: noop, get: noopnull,
    getAttributeKeys: nooparray, getTargeting: nooparray, getTargetingKeys: nooparray, getSlots: nooparray,
    isInitialLoadDisabled() { return true; }, refresh: noop, set: noopthis, setCategoryExclusion: noopthis,
    setCentering: noop, setCookieOptions: noopthis, setForceSafeFrame: noopthis, setLocation: noopthis,
    setPrivacySettings: noopthis, setPublisherProvidedId: noopthis, setRequestNonPersonalizedAds: noopthis,
    setSafeFrameConfig: noopthis, setTagForChildDirectedTreatment: noopthis, setTargeting: noopthis,
    setVideoContent: noopthis, updateCorrelator: noop, setContent: noop, enableSyncLoading: noop,
    setRefreshUnfilledSlots: noop,
  };
  function Passback() {}
  for (const k of ['set', 'setClickUrl', 'setTagForChildDirectedTreatment', 'setTargeting', 'updateTargetingFromMap']) Passback.prototype[k] = noopthis;
  Passback.prototype.display = noop;
  Passback.prototype.get = noopnull;
  function Slot() {}
  const sp = Slot.prototype;
  for (const k of ['addService', 'clearCategoryExclusions', 'clearTargeting', 'defineSizeMapping', 'set', 'setCategoryExclusion',
    'setClickUrl', 'setCollapseEmptyDiv', 'setConfig', 'setForceSafeFrame', 'setSafeFrameConfig', 'setTargeting',
    'updateTargetingFromMap']) sp[k] = noopthis;
  for (const k of ['getAdUnitPath', 'getAttributeKeys', 'getCategoryExclusions', 'getSizes', 'getTargeting', 'getTargetingKeys']) sp[k] = nooparray;
  sp.get = noopnull;
  sp.getResponseInformation = noopnull;
  sp.getDomId = noopstr;
  sp.getSlotElementId = noopstr;
  sp.getSlotId = noopthis;
  function SizeMapping() { this.add = noopthis; this.build = noopnull; }

  const gpt = window.googletag || {};
  const queued = Array.isArray(gpt.cmd) ? gpt.cmd.slice() : [];
  Object.assign(gpt, {
    apiReady: true, pubadsReady: true,
    companionAds() { return service; }, content() { return service; }, pubads() { return service; },
    defineOutOfPageSlot() { return new Slot(); }, defineSlot() { return new Slot(); },
    destroySlots: noop, disablePublisherConsole: noop, display: noop, enableServices: noop,
    getVersion: noopstr, setAdIframeTitle: noop, sizeMapping() { return new SizeMapping(); },
    enums: { OutOfPageFormat: { BOTTOM_ANCHOR: 3, INTERSTITIAL: 5, REWARDED: 4, TOP_ANCHOR: 2 } },
  });
  gpt.cmd = [];
  gpt.cmd.push = function (fn) { try { fn(); } catch { } return 1; };
  window.googletag = gpt;
  for (const fn of queued) gpt.cmd.push(fn);
})();
