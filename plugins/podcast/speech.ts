import { readFile } from 'node:fs/promises';
import { secret } from '@/core/fields';
import { localFile } from '@/core/file-store';
import { t } from '@/core/i18n';
import type { Media } from '@/core/media';
import { option } from '@/core/options';
import { JobStop } from '@/core/queue';
import { cut, toVtt, type Cue } from './sound';

/** Services take files up to 25 MB, and a little is left for the rest of the request. */
const LIMIT = 24 * 1048576;
const settingsOf = (): Record<string, any> => option('plugin_podcast', {});
export const canListen = (): boolean => !!String(settingsOf().speech_url ?? '').trim();
/** Lines on a screen: at most two, of about forty signs. Longer speech is divided by time in the same measure. */
export function tidy(cues: Cue[], most = 84): Cue[] {
  return cues.flatMap((cue): Cue[] => {
    const words = cue.text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    const lines: string[] = [];
    for (const word of words)
      if (lines.length && lines.at(-1)!.length + word.length + 1 <= most) lines[lines.length - 1] += ` ${word}`;
      else lines.push(word);
    const signs = lines.reduce((sum, line) => sum + line.length, 0) || 1;
    let at = cue.from;
    return lines.map((text) => {
      const from = at;
      at += ((cue.to - cue.from) * text.length) / signs;
      return { from, to: at, text };
    });
  });
}
async function ask(bytes: Buffer, name: string, language: string): Promise<Cue[]> {
  const { speech_url: url, speech_key: key, speech_model: model } = settingsOf();
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(bytes)]), name);
  form.set('model', String(model || 'whisper-1'));
  form.set('response_format', 'verbose_json');
  if (language) form.set('language', language.slice(0, 2));
  const own = secret(String(key ?? ''));
  const answer = await fetch(`${String(url).replace(/\/+$/, '')}/audio/transcriptions`, {
    method: 'POST',
    headers: own ? { Authorization: `Bearer ${own}` } : {},
    body: form,
    signal: AbortSignal.timeout(20 * 6e4),
  });
  const data: any = await answer.json().catch(() => null);
  if (answer.status === 401 || answer.status === 403) throw new JobStop('Usługa rozpoznawania mowy odrzuciła klucz.');
  if (!answer.ok)
    throw new Error(
      t('Usługa rozpoznawania mowy zgłosiła błąd: {message}', { message: String(data?.error?.message ?? answer.status).slice(0, 300) }),
    );
  const cues = (Array.isArray(data?.segments) ? data.segments : [])
    .filter((part: any) => typeof part?.text === 'string' && Number.isFinite(Number(part.start)))
    .map((part: any): Cue => ({
      from: Number(part.start),
      to: Math.max(Number(part.start) + 0.3, Number(part.end) || 0),
      text: part.text,
    }));
  if (!cues.length && data?.text) throw new JobStop('Ta usługa nie podaje czasu słów. Wybierz inny model, na przykład whisper-1.');
  return cues;
}
/** Writes down what is said in a recording. Long ones are sent in parts, and `state` lets the work go on after a break. */
export async function transcribe(
  sound: Media,
  language: string,
  state: Record<string, any>,
  report: (done: number, total: number) => Promise<void>,
): Promise<string> {
  const data = await readFile(await localFile(sound));
  const parts = data.length <= LIMIT ? [{ from: 0, bytes: data }] : sound.mime === 'audio/mpeg' ? cut(data, LIMIT) : [];
  if (!parts.length) throw new JobStop('Ten plik jest za duży, a dzielić umiemy tylko MP3. Zapisz nagranie jako MP3.');
  state.cues ??= [];
  for (let index = Number(state.next ?? 0); index < parts.length; index++) {
    state.cues.push(
      ...(await ask(parts[index].bytes, sound.name || 'audio.mp3', language)).map((cue) => ({
        ...cue,
        from: cue.from + parts[index].from,
        to: cue.to + parts[index].from,
      })),
    );
    state.next = index + 1;
    await report(index + 1, parts.length);
  }
  return toVtt(tidy(state.cues));
}
