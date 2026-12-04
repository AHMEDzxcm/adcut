// Neutered replacement files for `$redirect=` filters. They live in /res and are bundled with
// the extension (nothing is fetched remotely). Unknown resource names fall back to plain blocking.
export const RESOURCES = {
  'noop.js': 'noop.js', 'noopjs': 'noop.js', 'blank-js': 'noop.js',
  'noop.txt': 'noop.txt', 'nooptext': 'noop.txt', 'blank-text': 'noop.txt',
  'noop.html': 'noop.html', 'noopframe': 'noop.html', 'blank-html': 'noop.html',
  'noop.css': 'noop.css', 'blank-css': 'noop.css',
  'noop.json': 'noop.json',
  '1x1.gif': '1x1.gif', '1x1-transparent.gif': '1x1.gif', '1x1-transparent-gif': '1x1.gif',
  '2x2.png': '2x2.png', '2x2-transparent.png': '2x2.png', '2x2-transparent-png': '2x2.png',
  '3x2.png': '3x2.png', '3x2-transparent.png': '3x2.png', '3x2-transparent-png': '3x2.png',
  '32x32.png': '32x32.png', '32x32-transparent.png': '32x32.png', '32x32-transparent-png': '32x32.png',
  'noop-vmap1.0.xml': 'noop-vmap1.xml', 'noop-vmap1.xml': 'noop-vmap1.xml',
  'noop-vast2.xml': 'noop-vast2.xml', 'noop-vast3.xml': 'noop-vast3.xml', 'noop-vast4.xml': 'noop-vast4.xml',
  'googlesyndication_adsbygoogle.js': 'adsbygoogle.js', 'googlesyndication.com/adsbygoogle.js': 'adsbygoogle.js',
  'google-analytics_analytics.js': 'analytics.js', 'google-analytics.com/analytics.js': 'analytics.js',
  'google-analytics_ga.js': 'analytics.js', 'google-analytics.com/ga.js': 'analytics.js',
  'googletagmanager_gtm.js': 'gtm.js', 'googletagmanager.com/gtm.js': 'gtm.js',
  'googletagservices_gpt.js': 'gpt.js', 'googletagservices.com/gpt.js': 'gpt.js',
  'scorecardresearch_beacon.js': 'beacon.js', 'scorecardresearch.com/beacon.js': 'beacon.js',
  'amazon_apstag.js': 'apstag.js',
};
