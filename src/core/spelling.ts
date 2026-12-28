import { option } from './options.ts';

/** Spelling and grammar checked by a LanguageTool server of the owner. The text goes there and nowhere else. */
export interface Found {
  from: number;
  to: number;
  kind: 'server';
  fixes: string[];
  text: string;
}
const TAGS: Record<string, string> = { pl: 'pl-PL', en: 'en-US', de: 'de-DE', uk: 'uk-UA', es: 'es', fr: 'fr', it: 'it' };
const MOST = 60_000;
const GAP = '\n\n';

export async function checkTexts(texts: string[], language: string): Promise<Found[][]> {
  const base = option('spelling_url')
    .replace(/\/+$/, '')
    .replace(/\/v2(\/check)?$/, '');
  if (!base) throw new Error('Serwer LanguageTool nie jest ustawiony.');
  const results: Found[][] = texts.map(() => []);
  // Paragraphs go together, because one question for each of them would take a long time.
  let group: number[] = [];
  const flush = async (): Promise<void> => {
    if (!group.length) return;
    const starts: number[] = [];
    let text = '';
    for (const index of group) {
      starts.push(text.length);
      text += texts[index] + GAP;
    }
    let data: { matches?: { offset: number; length: number; message: string; replacements?: { value: string }[] }[] };
    try {
      const response = await fetch(`${base}/v2/check`, {
        method: 'POST',
        body: new URLSearchParams({ text, language: TAGS[language] ?? language }),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(String(response.status));
      data = (await response.json()) as typeof data;
    } catch {
      throw new Error('Serwer LanguageTool nie odpowiada. Sprawdź jego adres w Ustawieniach, Pisanie.');
    }
    for (const match of data.matches ?? []) {
      const at = starts.findLastIndex((start) => start <= match.offset);
      const [from, to] = [match.offset - starts[at], match.offset - starts[at] + match.length];
      if (at < 0 || to > texts[group[at]].length) continue;
      results[group[at]].push({
        from,
        to,
        kind: 'server',
        fixes: (match.replacements ?? []).slice(0, 3).map((item) => String(item.value)),
        text: String(match.message).slice(0, 300),
      });
    }
    group = [];
  };
  let size = 0;
  for (const [index, text] of texts.entries()) {
    if (text.length > MOST) continue;
    if (size + text.length > MOST) {
      await flush();
      size = 0;
    }
    group.push(index);
    size += text.length + GAP.length;
  }
  await flush();
  return results;
}
