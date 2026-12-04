// Inert stand-in for Amazon's apstag.js header bidding library.
(function () {
  'use strict';
  const w = window;
  const old = w.apstag;
  const apstag = {
    fetchBids(cfg, cb) { if (typeof cb === 'function') setTimeout(() => { try { cb([]); } catch { } }, 1); },
    init() {}, setDisplayBids() {}, targetingKeys() { return []; }, renderImp() {}, deleteId() {}, rpa() {}, upa() {},
  };
  w.apstag = apstag;
  if (old && Array.isArray(old._Q)) {
    for (const [name, args] of old._Q) { try { if (typeof apstag[name] === 'function') apstag[name](...args); } catch { } }
  }
})();
