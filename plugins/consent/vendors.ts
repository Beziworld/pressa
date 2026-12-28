/** Outside servers people meet most often, with the purpose their code serves. The first match counts. */
const HOSTS: [pattern: RegExp, name: string, purpose: 'statistics' | 'marketing' | 'media' | ''][] = [
  [/(^|\.)(google-analytics|analytics\.google)\.com$/, 'Google Analytics', 'statistics'],
  [/(^|\.)googletagmanager\.com$/, 'Google Tag Manager', 'statistics'],
  [/(^|\.)clarity\.ms$/, 'Microsoft Clarity', 'statistics'],
  [/(^|\.)hotjar\.(com|io)$/, 'Hotjar', 'statistics'],
  [/(^|\.)(matomo\.cloud|plausible\.io|simpleanalytics\.com)$/, 'Matomo, Plausible', 'statistics'],
  [/(^|\.)(doubleclick\.net|googleadservices\.com|googlesyndication\.com)$/, 'Google Ads', 'marketing'],
  [/(^|\.)facebook\.(net|com)$/, 'Meta (Facebook)', 'marketing'],
  [/(^|\.)tiktok\.com$/, 'TikTok', 'marketing'],
  [/(^|\.)(licdn|linkedin)\.com$/, 'LinkedIn', 'marketing'],
  [/(^|\.)(ads-twitter|twitter|x)\.com$/, 'X (Twitter)', 'marketing'],
  [/(^|\.)pinimg\.com$|(^|\.)pinterest\.com$/, 'Pinterest', 'marketing'],
  [/(^|\.)hs-(scripts|analytics)\.(com|net)$/, 'HubSpot', 'marketing'],
  [/(^|\.)(youtube(-nocookie)?|ytimg)\.com$/, 'YouTube', 'media'],
  [/(^|\.)vimeo(cdn)?\.com$/, 'Vimeo', 'media'],
  [/^(maps|www)\.google\.\w+$|^maps\.g(oogleapis|static)\.com$/, 'Google (Maps)', 'media'],
  [/(^|\.)openstreetmap\.org$/, 'OpenStreetMap', 'media'],
  [/(^|\.)(spotify|soundcloud)\.com$/, 'Spotify, SoundCloud', 'media'],
  [/^fonts\.(googleapis|gstatic)\.com$/, 'Google Fonts', ''],
  [/(^|\.)(jsdelivr\.net|unpkg\.com|cloudflare\.com)$/, 'CDN', ''],
];
/** Cookies and entries of the browser storage by their names. */
const TRACES: [pattern: RegExp, name: string][] = [
  [/^_(ga|gid|gat)/, 'Google Analytics'],
  [/^_gcl/, 'Google Ads'],
  [/^_fb[pc]$/, 'Meta (Facebook)'],
  [/^_hj/, 'Hotjar'],
  [/^_cl(ck|sk)$/, 'Microsoft Clarity'],
  [/^_pk_/, 'Matomo'],
  [/^(_ttp|_tt_)/, 'TikTok'],
  [/^(li_|_li)/, 'LinkedIn'],
  [/^__hs|^hubspot/, 'HubSpot'],
];
export const vendorOf = (host: string): { name: string; purpose: string } => {
  const found = HOSTS.find(([pattern]) => pattern.test(host));
  return { name: found?.[1] ?? '', purpose: found?.[2] ?? '' };
};
export const traceOf = (name: string): string => TRACES.find(([pattern]) => pattern.test(name))?.[1] ?? '';
