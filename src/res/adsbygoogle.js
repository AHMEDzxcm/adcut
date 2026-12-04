// Inert stand-in for AdSense's adsbygoogle.js.
(function () {
  'use strict';
  const w = window;
  const queue = Array.isArray(w.adsbygoogle) ? w.adsbygoogle : [];
  w.adsbygoogle = { loaded: true, push() {}, length: 0 };
  void queue;
  const collapse = () => {
    for (const ins of document.querySelectorAll('ins.adsbygoogle')) {
      ins.setAttribute('data-adsbygoogle-status', 'done');
      ins.style.setProperty('display', 'none', 'important');
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', collapse, { once: true });
  else collapse();
})();
