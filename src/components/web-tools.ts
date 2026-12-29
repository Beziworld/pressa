import type { ToolContext } from './web-tools-context';

/**
 * A tool that lets the assistant in the browser of a visitor search the site (WebMCP). It only
 * reads, and finds what any visitor would find, because it asks the public search without cookies.
 */
interface Found {
  title: string;
  url: string;
  type: string;
  text?: string;
}
const MOST = 10;

export function searchTool(origin: string, base = '', language = '', ask: typeof fetch = fetch): Record<string, unknown> {
  const inputSchema = {
    type: 'object',
    properties: {
      query: { type: 'string', minLength: 2, maxLength: 100, description: 'Words to look for, in the language of the site.' },
      limit: { type: 'integer', minimum: 1, maximum: MOST, description: `The most results to return, ${MOST} when left out.` },
    },
    required: ['query'],
  };
  const outputSchema = {
    type: 'object',
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: { title: { type: 'string' }, url: { type: 'string' }, type: { type: 'string' }, text: { type: 'string' } },
          required: ['title', 'url'],
        },
      },
    },
    required: ['results'],
  };
  const description =
    'Searches the published content of this website. Returns titles, addresses and short pieces of text of matching pages.';
  return {
    name: 'search_site',
    // The draft keeps what an assistant reads in `naturalLanguageProperties`; browsers with the earlier form read it from the tool itself.
    description,
    inputSchema,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    naturalLanguageProperties: {
      description,
      inputSchema,
      outputSchema,
      annotations: { effectHint: 'none', outputTrustHint: 'untrusted', audienceHint: 'user' },
    },
    async execute(input: { query?: unknown; limit?: unknown } = {}, options: { signal?: AbortSignal } = {}): Promise<{ results: Found[] }> {
      const query = typeof input.query === 'string' ? input.query.trim().slice(0, 100) : '';
      // A refusal reaches the assistant as a failed call; an empty list would mean that nothing was found.
      if (query.length < 2) throw new Error('Give at least two characters to look for.');
      const limit = typeof input.limit === 'number' ? Math.min(MOST, Math.max(1, Math.floor(input.limit))) : MOST;
      const answer = await ask(`${origin}${base}/pressa/search?${new URLSearchParams({ q: query, language, text: '1' })}`, {
        credentials: 'omit',
        headers: { Accept: 'application/json' },
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!answer.ok) throw new Error(`The search did not answer (${answer.status}).`);
      const { items } = (await answer.json()) as { items: Found[] };
      return {
        results: items.slice(0, limit).map(({ title, url, type, text }) => ({
          title,
          url: new URL(base && url.startsWith('/') && !url.startsWith(`${base}/`) ? base + url : url, origin).href,
          type,
          text: text ?? '',
        })),
      };
    },
  };
}
export async function offerSearch(context: ToolContext): Promise<void> {
  const { dataset, lang } = document.documentElement;
  try {
    await context.registerTool(searchTool(location.origin, dataset.base ?? '', lang));
  } catch (error) {
    console.warn('[web tools]', error);
  }
}
