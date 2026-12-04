// Inert stand-in for the comScore beacon.
(function () {
  'use strict';
  window.COMSCORE = { beacon() {}, purge() { window._comscore = []; } };
})();
