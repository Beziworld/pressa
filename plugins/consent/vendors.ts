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
const TRACES: [pattern: RegExp, name: string, purpose: 'statistics' | 'marketing'][] = [
  [/^_(ga|gid|gat)/, 'Google Analytics', 'statistics'],
  [/^_gcl/, 'Google Ads', 'marketing'],
  [/^_fb[pc]$/, 'Meta (Facebook)', 'marketing'],
  [/^_hj/, 'Hotjar', 'statistics'],
  [/^_cl(ck|sk)$/, 'Microsoft Clarity', 'statistics'],
  [/^_pk_/, 'Matomo', 'statistics'],
  [/^(_ttp|_tt_)/, 'TikTok', 'marketing'],
  [/^(li_|_li)/, 'LinkedIn', 'marketing'],
  [/^__hs|^hubspot/, 'HubSpot', 'marketing'],
];
export const vendorOf = (host: string): { name: string; purpose: string } => {
  const found = HOSTS.find(([pattern]) => pattern.test(host));
  return { name: found?.[1] ?? '', purpose: found?.[2] ?? '' };
};
export const traceOf = (name: string): { name: string; purpose: string } => {
  const found = TRACES.find(([pattern]) => pattern.test(name));
  return { name: found?.[1] ?? '', purpose: found?.[2] ?? '' };
};
