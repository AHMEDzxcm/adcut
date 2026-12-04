// Inert stand-in for Google Tag Manager. Runs eventCallback functions pages pushed into
// dataLayer so navigation that waits on them is not stuck.
(function () {
  'use strict';
  const noop = function () {};
  const w = window;
  const dl = w.dataLayer;
  if (!(dl instanceof Object)) return;
  if (dl.hide instanceof Object && typeof dl.hide.end === 'function') { dl.hide.end(); dl.hide.end = noop; }
  const run = item => {
    if (!(item instanceof Object) || typeof item.eventCallback !== 'function') return;
    const cb = item.eventCallback;
    item.eventCallback = noop;
    setTimeout(() => { try { cb(); } catch { } }, 1);
  };
  if (typeof dl.push === 'function') {
    dl.push = new Proxy(dl.push, {
      apply(target, thisArg, args) { run(args[0]); return Reflect.apply(target, thisArg, args); },
    });
  }
  if (Array.isArray(dl)) for (const item of dl.slice()) run(item);
})();
