import { at } from './base';
import { t } from './t';

/** Files up to this size go at once; larger ones in parts, which small limits of a hosting let through. */
const WHOLE = 1.5 * 1048576;
const PART = 1.5 * 1048576;
const TRIES = 4;

/** The same file gives the same name, so a sending that was cut off goes on when the file is chosen again. */
async function nameOf(file: File): Promise<string> {
  const text = `${file.name}:${file.size}:${file.lastModified}`;
  let [one, two] = [0x811c9dc5, 0x1000193];
  for (const letter of text) { one = Math.imul(one ^ letter.codePointAt(0)!, 0x01000193) >>> 0; two = Math.imul(two + letter.codePointAt(0)!, 0x85ebca6b) >>> 0; }
  return one.toString(16).padStart(8, '0') + two.toString(16).padStart(8, '0');
}
async function answer<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({ error: t('Serwer nie przyjął pliku.') }));
  if (!response.ok) throw Object.assign(new Error(data.error), { final: response.status === 422 || response.status === 403 });
  return data as T;
}
/** Sends a file to the library and says how far it has got, from 0 to 1. */
export async function sendFile<T>(file: File, folder: string, progress: (share: number) => void = () => undefined): Promise<T> {
  if (file.size <= WHOLE) {
    const body = new FormData();
    body.append('file', file);
    body.append('folder', folder);
    return answer<T>(await fetch(at('/admin/api/media'), { method: 'POST', body }));
  }
  const id = await nameOf(file);
  const begun = async (): Promise<number> => (await answer<{ size: number }>(await fetch(at(`/admin/api/part?id=${id}`)))).size;
  let start = await begun().catch(() => 0);
  // A whole file that was never finished sends its last part once more.
  if (start >= file.size) start = Math.max(0, file.size - PART);
  for (let failures = 0; ;) {
    progress(start / file.size);
    const body = new FormData();
    for (const [name, value] of Object.entries({ id, folder, name: file.name, start: String(start), total: String(file.size) })) body.append(name, value);
    body.append('part', file.slice(start, start + PART), 'part');
    try {
      const data = await answer<T & { size?: number }>(await fetch(at('/admin/api/part'), { method: 'POST', body }));
      if (typeof data.size !== 'number') { progress(1); return data; }
      start = data.size;
      failures = 0;
    } catch (error) {
      if ((error as { final?: boolean }).final || ++failures >= TRIES) throw error;
      await new Promise((resolve) => { setTimeout(resolve, 1000 * 2 ** failures); });
      start = await begun().catch(() => start);
    }
  }
}
