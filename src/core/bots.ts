import { reverse, resolve } from 'node:dns/promises';
import { isIP } from 'node:net';
import { all, insert, run } from './db.ts';
import { option } from './options.ts';
import { SELF_AGENT } from './self.ts';

/**
 * Programs that read the site. Search engines, assistants and collectors of training data are
 * told apart by the names they give, because the owner may welcome some of them and not others.
 */
export type BotKind = 'engine' | 'search' | 'training' | 'assistant' | 'seo' | 'social' | 'feed' | 'monitor' | 'other';
export interface Bot {
  name: string;
  kind: BotKind;
}
interface Known extends Bot {
  test: RegExp;
  /** Names understood in robots.txt. */ tokens?: string[];
  /** Domains the addresses of the program belong to. */ hosts?: RegExp;
}

/** The more exact names stand first, because some programs carry the name of their maker as well. */
const KNOWN: Known[] = [
  { name: 'GPTBot (OpenAI)', kind: 'training', test: /gptbot/i, tokens: ['GPTBot'] },
  { name: 'ClaudeBot (Anthropic)', kind: 'training', test: /claudebot|anthropic-ai|claude-web/i, tokens: ['ClaudeBot', 'anthropic-ai'] },
  { name: 'CCBot (Common Crawl)', kind: 'training', test: /ccbot/i, tokens: ['CCBot'] },
  { name: 'Bytespider (ByteDance)', kind: 'training', test: /bytespider/i, tokens: ['Bytespider'] },
  { name: 'Meta-ExternalAgent', kind: 'training', test: /meta-externalagent|facebookbot/i, tokens: ['meta-externalagent', 'FacebookBot'] },
  { name: 'Amazonbot', kind: 'training', test: /amazonbot/i, tokens: ['Amazonbot'] },
  { name: 'Cohere', kind: 'training', test: /cohere-/i, tokens: ['cohere-training-data-crawler', 'cohere-ai'] },
  { name: 'Diffbot', kind: 'training', test: /diffbot/i, tokens: ['Diffbot'] },
  { name: 'AI2Bot', kind: 'training', test: /ai2bot/i, tokens: ['AI2Bot'] },
  { name: 'Webz.io', kind: 'training', test: /omgili|webzio/i, tokens: ['omgili', 'omgilibot', 'webzio-extended'] },
  { name: 'img2dataset', kind: 'training', test: /img2dataset/i, tokens: ['img2dataset'] },
  { name: 'OAI-SearchBot (OpenAI)', kind: 'search', test: /oai-searchbot/i, tokens: ['OAI-SearchBot'] },
  { name: 'Claude-SearchBot (Anthropic)', kind: 'search', test: /claude-searchbot/i, tokens: ['Claude-SearchBot'] },
  { name: 'PerplexityBot', kind: 'search', test: /perplexitybot/i, tokens: ['PerplexityBot'] },
  { name: 'ChatGPT-User (OpenAI)', kind: 'assistant', test: /chatgpt/i, tokens: ['ChatGPT-User'] },
  { name: 'Claude-User (Anthropic)', kind: 'assistant', test: /claude/i, tokens: ['Claude-User'] },
  { name: 'Perplexity-User', kind: 'assistant', test: /perplexity/i, tokens: ['Perplexity-User'] },
  { name: 'MistralAI-User', kind: 'assistant', test: /mistralai/i, tokens: ['MistralAI-User'] },
  { name: 'DuckAssistBot', kind: 'assistant', test: /duckassist/i, tokens: ['DuckAssistBot'] },
  { name: 'Meta-ExternalFetcher', kind: 'assistant', test: /meta-externalfetcher/i, tokens: ['meta-externalfetcher'] },
  {
    name: 'Google',
    kind: 'engine',
    test: /googlebot|google-|googleother|storebot-google|apis-google|adsbot|mediapartners/i,
    hosts: /\.(googlebot|google|googleusercontent)\.com$/,
  },
  { name: 'Bing', kind: 'engine', test: /bingbot|bingpreview|adidxbot/i, hosts: /\.search\.msn\.com$/ },
  { name: 'Yandex', kind: 'engine', test: /yandex/i, hosts: /\.yandex\.(ru|net|com)$/ },
  { name: 'Baidu', kind: 'engine', test: /baidu/i, hosts: /\.(baidu\.com|baidu\.jp)$/ },
  { name: 'Seznam', kind: 'engine', test: /seznambot/i, hosts: /\.seznam\.cz$/ },
  { name: 'Apple', kind: 'engine', test: /applebot/i, hosts: /\.applebot\.apple\.com$/ },
  { name: 'DuckDuckGo', kind: 'engine', test: /duckduck/i },
  { name: 'Meta', kind: 'social', test: /facebookexternalhit|facebot/i },
  { name: 'Ahrefs', kind: 'seo', test: /ahrefs/i },
  { name: 'Semrush', kind: 'seo', test: /semrush/i },
  { name: 'Majestic', kind: 'seo', test: /mj12/i },
  {
    name: 'Podgląd odnośników',
    kind: 'social',
    test: /whatsapp|telegram|slack|discord|linkedinbot|pinterest|twitterbot|skypeuri|embedly/i,
  },
  { name: 'Monitoring', kind: 'monitor', test: /uptime|pingdom|statuscake|monitor/i },
  { name: 'RSS', kind: 'feed', test: /feed|rss/i },
  {
    name: 'Skrypty',
    kind: 'other',
    test: /python|curl|wget|httpclient|okhttp|go-http|java\/|guzzle|axios|node-fetch|undici|libwww|php\/|ruby|perl/i,
  },
  { name: 'Przeglądarki sterowane programem', kind: 'other', test: /headless|phantom|puppeteer|playwright|selenium|lighthouse|pagespeed/i },
];
/** Programs that say what they are, and ones that people do not read pages with. */
const BOTS =
  /bot\b|bot[/;_-]|crawl|spider|slurp|scrap|archiver|preview|facebookexternalhit|embedly|quora link|outbrain|pinterest\/|whatsapp|telegram|skypeuri|lighthouse|pagespeed|headless|phantom|puppeteer|playwright|selenium|python|curl|wget|libwww|httpclient|okhttp|axios|node-fetch|undici|go-http|java\/|ruby|perl|php\/|guzzle|postman|insomnia|monitor|uptime|pingdom|statuscake|feed|rss|validator|checker|dataprovider|chatgpt-user|gptbot|claude|anthropic|perplexity|mistralai|cohere-|meta-external|omgili|webzio|img2dataset|bytespider|semrush|ahrefs|mj12|yandex|baidu|duckduckgo-fav|google-|googleother|apis-google|mediapartners|adsbot|storebot|nutch|scan|masscan|nmap|zgrab|censys|nikto|sqlmap/i;

/** What a request says about the program behind it, or null for a person with a browser. */
export function botOf(headers: Headers): Bot | null {
  const agent = headers.get('user-agent') ?? '';
  if (BOTS.test(agent)) {
    const known = KNOWN.find((item) => item.test.test(agent));
    return known
      ? { name: known.name, kind: known.kind }
      : { name: (/([\w.-]*(?:bot|crawler|spider)[\w.-]*)/i.exec(agent)?.[1] ?? 'Inne').slice(0, 60), kind: 'other' };
  }
  // Every browser says who it is and which languages its reader knows.
  return agent.length < 20 || !headers.get('accept-language') || !/mozilla/i.test(agent) ? { name: 'Bez nazwy', kind: 'other' } : null;
}

export type Policy = 'search' | 'training' | 'assistant';
const RULES: Record<Policy, 'bots_search' | 'bots_training' | 'bots_assistants'> = {
  search: 'bots_search',
  training: 'bots_training',
  assistant: 'bots_assistants',
};
export const isWelcome = (kind: BotKind): boolean => !Object.hasOwn(RULES, kind) || option(RULES[kind as Policy]);
/** Whether pages offer a search to the assistant a visitor has in the browser. It is one more assistant, so the same rule holds for it. */
export const hasWebTools = (): boolean => option('web_tools') && option('bots_assistants') && !option('ai_off');
/** Names that exist only in robots.txt: the crawlers of these companies serve their search engines too. */
const ONLY_ROBOTS = ['Google-Extended', 'Applebot-Extended'];
/** Rules for robots.txt that turn away the kinds the owner does not want. */
export function robotsRules(): string {
  const names = [
    ...KNOWN.filter((item) => !isWelcome(item.kind)).flatMap((item) => item.tokens ?? []),
    ...(isWelcome('training') ? [] : ONLY_ROBOTS),
  ];
  return names.length ? `${names.map((name) => `User-agent: ${name}`).join('\n')}\nDisallow: /\n\n` : '';
}

/* Limit */

/** Part of every minute that programs together may keep the server busy with. */
const SHARE = 0.1;
const BURST = 6000;
const TOLD_APART = 5000;
const DAY = 864e5;
interface Tally {
  requests: number;
  refused: number;
  ms: number;
}
interface State {
  minute: number;
  seen: Map<string, number>;
  busy: number;
  at: number;
  real: Map<string, { real: boolean | null; at: number }>;
  rows: Map<string, Tally & { day: string; name: string; kind: string }>;
  timer?: NodeJS.Timeout;
}
const store = globalThis as unknown as { __pressaBots?: State };
const state = (): State =>
  (store.__pressaBots ??= { minute: 0, seen: new Map(), busy: 0, at: Date.now(), real: new Map(), rows: new Map() });
export const forgetBots = (): void => {
  clearTimeout(state().timer);
  store.__pressaBots = undefined;
};

const isLocal = (address: string): boolean =>
  !isIP(address) || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|::ffff:|f[cd]|fe80)/i.test(address);
/**
 * Whether an address belongs to the search engine it claims to be: its name has to lie in the
 * domain of the engine and lead back to the same address. Null means that nobody can tell.
 */
export async function isGenuine(name: string, address: string, dns = { reverse, resolve }): Promise<boolean | null> {
  const hosts = KNOWN.find((item) => item.name === name)?.hosts;
  if (!hosts || isLocal(address)) return null;
  const known = state().real.get(address);
  if (known && Date.now() - known.at < DAY) return known.real;
  const ask = async (): Promise<boolean | null> => {
    try {
      const own = (await dns.reverse(address)).filter((host) => hosts.test(host.toLowerCase()));
      for (const host of own.slice(0, 2))
        if (((await dns.resolve(host, address.includes(':') ? 'AAAA' : 'A')) as string[]).includes(address)) return true;
      return false;
    } catch (error) {
      return ['ENOTFOUND', 'ENODATA'].includes((error as NodeJS.ErrnoException).code ?? '') ? false : null;
    }
  };
  const real = await Promise.race([
    ask(),
    new Promise<null>((done) => {
      setTimeout(done, 2000, null).unref();
    }),
  ]);
  if (state().real.size >= TOLD_APART) state().real.clear();
  state().real.set(address, { real, at: Date.now() });
  return real;
}

/** Addresses that exist for programs, and files, which cost next to nothing. */
const FREE =
  /^\/(robots\.txt|llms\.txt|ads\.txt|security\.txt|sitemap(-(\d+|news))?\.xml|\.well-known\/|uploads\/|api\/|pressa\/|feed$|.*\/feed$)/;
export interface Guard {
  bot: Bot | null;
  /** Why the request is turned away. */ refuse?: 'rules' | 'limit';
  /** Set when only a page that waits ready may be given. */ onlyKept?: boolean;
}
/** Decides whether a request of a program may go on. People never wait for this. */
export async function guard(request: Request, path: string, address: string): Promise<Guard> {
  const bot = request.headers.get('user-agent') === SELF_AGENT ? null : botOf(request.headers);
  if (!bot || !['GET', 'HEAD'].includes(request.method) || FREE.test(path)) return { bot };
  if (!isWelcome(bot.kind)) return { bot, refuse: 'rules' };
  const limit = option('bots_limit');
  if (limit <= 0) return { bot };
  const current = state();
  const minute = Math.floor(Date.now() / 6e4);
  if (current.minute !== minute) {
    current.minute = minute;
    current.seen.clear();
  }
  // Known crawlers come from many addresses at once; a nameless script is one address.
  const key = bot.kind === 'other' || bot.kind === 'feed' ? `${bot.name} ${address}` : bot.name;
  const seen = (current.seen.get(key) ?? 0) + 1;
  if (current.seen.size < TOLD_APART || current.seen.has(key)) current.seen.set(key, seen);
  const now_ = Date.now();
  current.busy = Math.max(0, current.busy - Math.max(0, now_ - current.at) * SHARE);
  current.at = now_;
  const tired = current.busy > BURST;
  if (seen <= limit && !tired) return { bot };
  if (bot.kind === 'engine') {
    // Behind a proxy that is not announced every address is the one of the proxy.
    const hidden =
      process.env.TRUST_PROXY !== '1' && ['x-forwarded-for', 'cf-connecting-ip', 'x-real-ip'].some((name) => request.headers.has(name));
    const real = hidden ? null : await isGenuine(bot.name, address);
    if (real || (real === null && seen <= limit * 10)) return { bot };
  }
  return seen > limit ? { bot, refuse: 'limit' } : { bot, onlyKept: true };
}
/** Writes down what a request has cost. Time spent on programs counts towards their share. */
export function noteCost({ bot, refuse }: Guard, ms: number, refused = !!refuse): void {
  const current = state();
  if (bot && bot.kind !== 'engine') current.busy += ms;
  const day = new Date().toISOString().slice(0, 10);
  const name = bot?.name ?? '';
  const key = `${day} ${name}`;
  // Made-up names must not fill the table.
  const chosen =
    current.rows.has(key) || current.rows.size < 200 || !bot
      ? { key, name, kind: bot?.kind ?? '' }
      : { key: `${day} Inne`, name: 'Inne', kind: 'other' };
  const row = current.rows.get(chosen.key) ?? { day, name: chosen.name, kind: chosen.kind, requests: 0, refused: 0, ms: 0 };
  row.requests++;
  if (refused) row.refused++;
  row.ms += ms;
  current.rows.set(chosen.key, row);
  current.timer ??= setTimeout(() => void flushBots(), 30_000).unref();
}
export async function flushBots(): Promise<void> {
  const current = state();
  clearTimeout(current.timer);
  current.timer = undefined;
  const rows = [...current.rows.values()];
  current.rows.clear();
  try {
    for (const row of rows) {
      const values = { requests: row.requests, refused: row.refused, ms: Math.round(row.ms) };
      const add = async (): Promise<number> =>
        (
          await run(
            'UPDATE {bot_visits} SET requests = requests + ?, refused = refused + ?, ms = ms + ? WHERE day = ? AND name = ?',
            values.requests,
            values.refused,
            values.ms,
            row.day,
            row.name,
          )
        ).changes;
      // Another process may have made the row a moment earlier.
      if (!(await add())) await insert('bot_visits', { day: row.day, name: row.name, kind: row.kind, ...values }).catch(add);
    }
  } catch (error) {
    console.error('[bots]', error);
  }
}
const since = (days: number): string => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
export const pruneBots = async (): Promise<number> => (await run('DELETE FROM {bot_visits} WHERE day < ?', since(90))).changes;

export interface BotRow {
  name: string;
  kind: BotKind;
  requests: number;
  refused: number;
  ms: number;
}
export interface BotReport {
  rows: BotRow[];
  people: { requests: number; ms: number };
  bots: { requests: number; refused: number; ms: number };
}
/** Who came in the last days, the most expensive first. */
export async function botReport(days: number): Promise<BotReport> {
  await flushBots();
  const found = (
    await all(
      'SELECT name, MIN(kind) AS kind, SUM(requests) AS requests, SUM(refused) AS refused, SUM(ms) AS ms FROM {bot_visits} WHERE day > ? GROUP BY name',
      since(days),
    )
  ).map((row) => ({
    name: String(row.name),
    kind: row.kind as BotKind,
    requests: Number(row.requests),
    refused: Number(row.refused),
    ms: Number(row.ms),
  }));
  const rows = found.filter((row) => row.name).sort((a, b) => b.ms - a.ms || b.requests - a.requests);
  const people = found.find((row) => !row.name);
  const sum = (key: 'requests' | 'refused' | 'ms'): number => rows.reduce((total, row) => total + row[key], 0);
  return {
    rows,
    people: { requests: people?.requests ?? 0, ms: people?.ms ?? 0 },
    bots: { requests: sum('requests'), refused: sum('refused'), ms: sum('ms') },
  };
}
