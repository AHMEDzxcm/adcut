// The public filter lists AdCut uses. Every list is bundled at build time (so blocking works
// offline from the first second) and then refreshed in the background from these URLs.
const UASSETS = [
  'https://ublockorigin.github.io/uAssets/filters/',
  'https://ublockorigin.pages.dev/filters/',
  'https://cdn.jsdelivr.net/gh/uBlockOrigin/uAssets@latest/filters/',
];
const ubo = file => UASSETS.map(base => base + file);

export const LISTS = [
  {
    id: 'ubo-filters', name: 'uBlock filters – Ads', group: 'Ads', enabled: true,
    urls: ubo('filters.txt'), home: 'https://github.com/uBlockOrigin/uAssets', license: 'GPL-3.0',
  },
  {
    id: 'easylist', name: 'EasyList', group: 'Ads', enabled: true,
    urls: ['https://easylist.to/easylist/easylist.txt', 'https://ublockorigin.github.io/uAssets/thirdparties/easylist.txt'],
    home: 'https://easylist.to/', license: 'GPL-3.0 / CC BY-SA 3.0',
  },
  {
    id: 'ubo-badware', name: 'uBlock filters – Badware risks', group: 'Security', enabled: true,
    urls: ubo('badware.txt'), home: 'https://github.com/uBlockOrigin/uAssets', license: 'GPL-3.0',
  },
  {
    id: 'ubo-quick-fixes', name: 'uBlock filters – Quick fixes', group: 'Ads', enabled: true,
    urls: ubo('quick-fixes.txt'), home: 'https://github.com/uBlockOrigin/uAssets', license: 'GPL-3.0',
  },
  {
    id: 'ubo-unbreak', name: 'uBlock filters – Unbreak', group: 'Ads', enabled: true,
    urls: ubo('unbreak.txt'), home: 'https://github.com/uBlockOrigin/uAssets', license: 'GPL-3.0',
  },
  {
    id: 'easyprivacy', name: 'EasyPrivacy', group: 'Privacy', enabled: true,
    urls: ['https://easylist.to/easylist/easyprivacy.txt', 'https://ublockorigin.github.io/uAssets/thirdparties/easyprivacy.txt'],
    home: 'https://easylist.to/', license: 'GPL-3.0 / CC BY-SA 3.0',
  },
  {
    id: 'ubo-privacy', name: 'uBlock filters – Privacy', group: 'Privacy', enabled: true,
    urls: ubo('privacy.txt'), home: 'https://github.com/uBlockOrigin/uAssets', license: 'GPL-3.0',
  },
  {
    id: 'peter-lowe', name: "Peter Lowe's Ad and tracking server list", group: 'Ads', enabled: true,
    urls: ['https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext'],
    home: 'https://pgl.yoyo.org/adservers/', license: 'McRae GPL',
  },
  {
    id: 'ubo-resource-abuse', name: 'uBlock filters – Resource abuse (crypto miners)', group: 'Security', enabled: true,
    urls: ubo('resource-abuse.txt'), home: 'https://github.com/uBlockOrigin/uAssets', license: 'GPL-3.0',
  },
  {
    id: 'ubo-annoyances', name: 'uBlock filters – Annoyances', group: 'Annoyances', enabled: false,
    urls: ubo('annoyances.txt'), home: 'https://github.com/uBlockOrigin/uAssets', license: 'GPL-3.0',
  },
  {
    id: 'easylist-cookie', name: 'EasyList Cookie (cookie banners)', group: 'Annoyances', enabled: false,
    urls: ['https://secure.fanboy.co.nz/fanboy-cookiemonster.txt'],
    home: 'https://easylist.to/', license: 'GPL-3.0 / CC BY-SA 3.0',
  },
];

export const USER_LIST_ID = 'user';
