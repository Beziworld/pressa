import { botOf } from '@/core/bots';

/** What can be told about a visit from the request alone. Nothing here is written down as it is. */
export type Device = 'phone' | 'tablet' | 'computer';
/** Name of a program, or an empty string for a person with a browser. */
export const botName = (headers: Headers): string => botOf(headers)?.name ?? '';
export const deviceOf = (agent: string): Device =>
  /ipad|tablet|kindle|silk|android(?!.*mobile)/i.test(agent) ? 'tablet' : /mobi|iphone|ipod|android/i.test(agent) ? 'phone' : 'computer';
/** Pages opened ahead of a click were not read by anybody yet. */
export const isAhead = (headers: Headers): boolean =>
  /prefetch|preview|prerender/i.test(`${headers.get('sec-purpose') ?? ''} ${headers.get('purpose') ?? ''} ${headers.get('x-moz') ?? ''}`);

/** Names of assistants among the places below. */
export const ASSISTANTS = ['ChatGPT', 'Claude', 'Perplexity', 'Gemini', 'Copilot', 'Mistral', 'Grok', 'DeepSeek', 'Meta AI'];
const PLACES: [RegExp, string][] = [
  [/(^|\.)google\.[a-z.]+$|^com\.google\.android\.googlequicksearchbox$/, 'Google'],
  [/(^|\.)bing\.com$/, 'Bing'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'],
  [/(^|\.)(search\.)?yahoo\.[a-z.]+$/, 'Yahoo'],
  [/(^|\.)ecosia\.org$/, 'Ecosia'],
  [/(^|\.)yandex\.[a-z.]+$/, 'Yandex'],
  [/(^|\.)search\.brave\.com$/, 'Brave'],
  [/(^|\.)startpage\.com$/, 'Startpage'],
  [/(^|\.)qwant\.com$/, 'Qwant'],
  [/(^|\.)(facebook\.com|fb\.me|fb\.com)$/, 'Facebook'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'X'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$|^com\.linkedin\.android$/, 'LinkedIn'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, 'Pinterest'],
  [/(^|\.)reddit\.com$|^com\.reddit\.frontpage$/, 'Reddit'],
  [/(^|\.)wykop\.pl$/, 'Wykop'],
  [/(^|\.)(threads\.net|threads\.com)$/, 'Threads'],
  [/(^|\.)bsky\.app$/, 'Bluesky'],
  [/(^|\.)(chatgpt\.com|chat\.openai\.com)$/, 'ChatGPT'],
  [/(^|\.)claude\.ai$/, 'Claude'],
  [/(^|\.)perplexity\.ai$/, 'Perplexity'],
  [/(^|\.)gemini\.google\.com$/, 'Gemini'],
  [/(^|\.)copilot\.microsoft\.com$/, 'Copilot'],
  [/(^|\.)chat\.mistral\.ai$/, 'Mistral'],
  [/(^|\.)grok\.com$/, 'Grok'],
  [/(^|\.)chat\.deepseek\.com$/, 'DeepSeek'],
  [/(^|\.)meta\.ai$/, 'Meta AI'],
  [/(^|\.)(mail\.google\.com|outlook\.(live|office)\.com|poczta\.\w+\.pl|mail\.yahoo\.com)$|^com\.google\.android\.gm$/, 'E-mail'],
];
/** Where somebody came from: a name people know, or the domain. Pages of the site itself are no source. */
export function sourceOf(referer: string, own: string): string {
  if (!referer) return '';
  let host = '';
  try {
    host = new URL(referer).hostname.toLowerCase();
  } catch {
    return '';
  }
  if (!host || host === own.toLowerCase() || host.replace(/^www\./, '') === own.toLowerCase().replace(/^www\./, '')) return '';
  // More exact places stand before the search engines that own them.
  return (
    [...PLACES]
      .sort(
        (a, b) =>
          Number(/mail|gemini/.test(b[1].toLowerCase() + b[0].source)) - Number(/mail|gemini/.test(a[1].toLowerCase() + a[0].source)),
      )
      .find(([test]) => test.test(host))?.[1] ?? host.replace(/^www\./, '').slice(0, 120)
  );
}
const clean = (text: string | null): string =>
  (text ?? '')
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 100);
/** Campaign of a marked link. The source written by hand is taken before the one of the browser. */
export function campaignOf(params: URLSearchParams): { source: string; campaign: string } {
  const [source, medium, name] = ['utm_source', 'utm_medium', 'utm_campaign'].map((key) => clean(params.get(key)));
  return {
    source: source || (params.has('gclid') ? 'Google Ads' : params.has('fbclid') ? 'Facebook' : ''),
    campaign: [source, medium, name].some(Boolean) ? [source || '-', medium || '-', name || '-'].join(' / ') : '',
  };
}
