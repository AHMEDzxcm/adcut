// Inert stand-in for Google Analytics (analytics.js / ga.js). Calls any callbacks a page
// passed in, so links and forms that wait for an analytics hit still work.
(function () {
  'use strict';
  const noop = function () {};
  function Tracker() {}
  Tracker.prototype.get = noop;
  Tracker.prototype.set = noop;
  Tracker.prototype.send = noop;
  const w = window;
  const name = w.GoogleAnalyticsObject || 'ga';
  const queue = w[name];
  const ga = function (...args) {
    if (!args.length) return;
    const last = args[args.length - 1];
    let fn;
    if (last instanceof Object && typeof last.hitCallback === 'function') fn = last.hitCallback;
    else if (typeof last === 'function') fn = () => last(new Tracker());
    else {
      const i = args.indexOf('hitCallback');
      if (i !== -1 && typeof args[i + 1] === 'function') fn = args[i + 1];
    }
    if (fn) { try { fn(); } catch { } }
  };
  ga.create = () => new Tracker();
  ga.getByName = () => new Tracker();
  ga.getAll = () => [new Tracker()];
  ga.remove = noop;
  ga.loaded = true;
  w[name] = ga;
  if (typeof queue === 'function' && Array.isArray(queue.q)) for (const entry of queue.q) ga(...entry);
  w._gaq = w._gaq || { push: noop };
  const dl = w.dataLayer;
  if (dl instanceof Object) {
    if (dl.hide instanceof Object && typeof dl.hide.end === 'function') { dl.hide.end(); dl.hide.end = noop; }
  }
})();
