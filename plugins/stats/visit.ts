/** What can be told about a visit from the request alone. Nothing here is written down as it is. */
export type Device = 'phone' | 'tablet' | 'computer';
/** Programs that say what they are, and ones that people do not read pages with. */
const BOTS = /bot\b|bot[/;_-]|crawl|spider|slurp|scrap|archiver|preview|facebookexternalhit|embedly|quora link|outbrain|pinterest\/|whatsapp|telegram|skypeuri|lighthouse|pagespeed|headless|phantom|puppeteer|playwright|selenium|python|curl|wget|libwww|httpclient|okhttp|axios|node-fetch|undici|go-http|java\/|ruby|perl|php\/|guzzle|postman|insomnia|monitor|uptime|pingdom|statuscake|feed|rss|validator|checker|dataprovider|chatgpt-user|gptbot|claude|anthropic|perplexity|ccbot|bytespider|amazonbot|applebot|semrush|ahrefs|mj12|dotbot|yandex|baidu|duckduckgo-fav|google-|googleother|apis-google|mediapartners|adsbot|storebot|bingpreview|nutch|scan|masscan|nmap|zgrab|censys|nikto|sqlmap/i;
const NAMES: [RegExp, string][] = [[/googlebot|google-|googleother|storebot-google|apis-google|adsbot|mediapartners/i, 'Google'], [/bingbot|bingpreview|adidxbot/i, 'Bing'], [/yandex/i, 'Yandex'], [/baidu/i, 'Baidu'], [/duckduck/i, 'DuckDuckGo'], [/applebot/i, 'Apple'], [/gptbot|chatgpt|oai-search/i, 'OpenAI'], [/claude|anthropic/i, 'Anthropic'], [/perplexity/i, 'Perplexity'], [/ccbot/i, 'Common Crawl'], [/bytespider/i, 'ByteDance'], [/amazonbot/i, 'Amazon'], [/facebookexternalhit|meta-external|facebot/i, 'Meta'], [/ahrefs/i, 'Ahrefs'], [/semrush/i, 'Semrush'], [/mj12/i, 'Majestic'], [/uptime|pingdom|statuscake|monitor/i, 'Monitoring'], [/feed|rss/i, 'RSS'], [/python|curl|wget|httpclient|okhttp|axios|node|undici|go-http|java|ruby|perl|php|guzzle/i, 'Skrypty']];
/** Name of a program, or an empty string for a person with a browser. */
export function botName(headers: Headers): string {
  const agent = headers.get('user-agent') ?? '';
  if (BOTS.test(agent)) return NAMES.find(([test]) => test.test(agent))?.[1] ?? (/([\w.-]*(?:bot|crawler|spider)[\w.-]*)/i.exec(agent)?.[1] ?? 'Inne').slice(0, 60);
  // Every browser says who it is and which languages its reader knows.
  return agent.length < 20 || !headers.get('accept-language') || !/mozilla/i.test(agent) ? 'Bez nazwy' : '';
}
export const deviceOf = (agent: string): Device => (/ipad|tablet|kindle|silk|android(?!.*mobile)/i.test(agent) ? 'tablet' : /mobi|iphone|ipod|android/i.test(agent) ? 'phone' : 'computer');
/** Pages opened ahead of a click were not read by anybody yet. */
export const isAhead = (headers: Headers): boolean => /prefetch|preview|prerender/i.test(`${headers.get('sec-purpose') ?? ''} ${headers.get('purpose') ?? ''} ${headers.get('x-moz') ?? ''}`);

const PLACES: [RegExp, string][] = [
  [/(^|\.)google\.[a-z.]+$|^com\.google\.android\.googlequicksearchbox$/, 'Google'], [/(^|\.)bing\.com$/, 'Bing'], [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'], [/(^|\.)(search\.)?yahoo\.[a-z.]+$/, 'Yahoo'], [/(^|\.)ecosia\.org$/, 'Ecosia'], [/(^|\.)yandex\.[a-z.]+$/, 'Yandex'], [/(^|\.)search\.brave\.com$/, 'Brave'], [/(^|\.)startpage\.com$/, 'Startpage'], [/(^|\.)qwant\.com$/, 'Qwant'],
  [/(^|\.)(facebook\.com|fb\.me|fb\.com)$/, 'Facebook'], [/(^|\.)instagram\.com$/, 'Instagram'], [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'X'], [/(^|\.)(linkedin\.com|lnkd\.in)$|^com\.linkedin\.android$/, 'LinkedIn'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'], [/(^|\.)tiktok\.com$/, 'TikTok'], [/(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, 'Pinterest'], [/(^|\.)reddit\.com$|^com\.reddit\.frontpage$/, 'Reddit'], [/(^|\.)wykop\.pl$/, 'Wykop'], [/(^|\.)(threads\.net|threads\.com)$/, 'Threads'], [/(^|\.)bsky\.app$/, 'Bluesky'],
  [/(^|\.)(chatgpt\.com|chat\.openai\.com)$/, 'ChatGPT'], [/(^|\.)claude\.ai$/, 'Claude'], [/(^|\.)perplexity\.ai$/, 'Perplexity'], [/(^|\.)gemini\.google\.com$/, 'Gemini'], [/(^|\.)copilot\.microsoft\.com$/, 'Copilot'],
  [/(^|\.)(mail\.google\.com|outlook\.(live|office)\.com|poczta\.\w+\.pl|mail\.yahoo\.com)$|^com\.google\.android\.gm$/, 'E-mail'],
];
/** Where somebody came from: a name people know, or the domain. Pages of the site itself are no source. */
export function sourceOf(referer: string, own: string): string {
  if (!referer) return '';
  let host = '';
  try { host = new URL(referer).hostname.toLowerCase(); } catch { return ''; }
  if (!host || host === own.toLowerCase() || host.replace(/^www\./, '') === own.toLowerCase().replace(/^www\./, '')) return '';
  // More exact places stand before the search engines that own them.
  return [...PLACES].sort((a, b) => Number(/mail|gemini/.test(b[1].toLowerCase() + b[0].source)) - Number(/mail|gemini/.test(a[1].toLowerCase() + a[0].source))).find(([test]) => test.test(host))?.[1] ?? host.replace(/^www\./, '').slice(0, 120);
}
const clean = (text: string | null): string => (text ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 100);
/** Campaign of a marked link. The source written by hand is taken before the one of the browser. */
export function campaignOf(params: URLSearchParams): { source: string; campaign: string } {
  const [source, medium, name] = ['utm_source', 'utm_medium', 'utm_campaign'].map((key) => clean(params.get(key)));
  return { source: source || (params.has('gclid') ? 'Google Ads' : params.has('fbclid') ? 'Facebook' : ''), campaign: [source, medium, name].some(Boolean) ? [source || '-', medium || '-', name || '-'].join(' / ') : '' };
}
