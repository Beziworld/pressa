import { at } from './base';
import { fromHeic, isHeic } from './heic';
import { t } from './t';

/** Files up to this size go at once; larger ones in parts, which small limits of a hosting let through. */
const PART = Math.min(1.5 * 1048576, Number(document.documentElement.dataset.part) || Infinity);
const WHOLE = PART;
const TRIES = 4;

/** The same file gives the same name, so a sending that was cut off goes on when the file is chosen again. */
async function nameOf(file: File): Promise<string> {
  const text = `${file.name}:${file.size}:${file.lastModified}`;
  let [one, two] = [0x811c9dc5, 0x1000193];
  for (const letter of text) {
    one = Math.imul(one ^ letter.codePointAt(0)!, 0x01000193) >>> 0;
    two = Math.imul(two + letter.codePointAt(0)!, 0x85ebca6b) >>> 0;
  }
  return one.toString(16).padStart(8, '0') + two.toString(16).padStart(8, '0');
}
async function answer<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({ error: t('Serwer nie przyjął pliku.') }));
  if (!response.ok) throw Object.assign(new Error(data.error), { final: response.status === 422 || response.status === 403 });
  return data as T;
}
/**
 * A photo from a phone is made smaller before it is sent, which saves the time and the data of the
 * person. Its original stays on the phone. A browser that cannot do it sends the file as it is.
 */
export async function lighter(given: File): Promise<File> {
  const file = isHeic(given) ? await fromHeic(given) : given;
  const limit = Number(document.documentElement.dataset.imageMax) || 0;
  if (!limit || !/^image\/(jpeg|webp|png)$/.test(file.type) || file.size < 700_000) return file;
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const share = limit / Math.max(picture.width, picture.height);
    if (share >= 1) {
      picture.close();
      return file;
    }
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width: Math.round(picture.width * share), height: Math.round(picture.height * share) });
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const made = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, file.type, 0.9);
    });
    return made && made.type === file.type && made.size < file.size * 0.9
      ? new File([made], file.name, { type: file.type, lastModified: file.lastModified })
      : file;
  } catch {
    return file;
  }
}
/** Sends a file to the library and says how far it has got, from 0 to 1. */
export async function sendFile<T>(given: File, folder: string, progress: (share: number) => void = () => undefined): Promise<T> {
  const file = await lighter(given);
  if (file.size <= WHOLE) {
    const body = new FormData();
    body.append('file', file);
    body.append('folder', folder);
    return answer<T>(await fetch(at('/admin/api/media'), { method: 'POST', body }));
  }
  return sendParts<T>(file, { folder }, progress);
}
/** Sends a file in parts. `values` go with each of them. */
async function sendParts<T>(file: File, values: Record<string, string>, progress: (share: number) => void): Promise<T> {
  const id = await nameOf(file);
  const begun = async (): Promise<number> => (await answer<{ size: number }>(await fetch(at(`/admin/api/part?id=${id}`)))).size;
  let start = await begun().catch(() => 0);
  // A whole file that was never finished sends its last part once more.
  if (start >= file.size) start = Math.max(0, file.size - PART);
  for (let failures = 0; ;) {
    progress(start / file.size);
    const body = new FormData();
    for (const [name, value] of Object.entries({ id, ...values, name: file.name, start: String(start), total: String(file.size) }))
      body.append(name, value);
    body.append('part', file.slice(start, start + PART), 'part');
    try {
      const data = await answer<T & { size?: number }>(await fetch(at('/admin/api/part'), { method: 'POST', body }));
      if (typeof data.size !== 'number') {
        progress(1);
        return data;
      }
      start = data.size;
      failures = 0;
    } catch (error) {
      if ((error as { final?: boolean }).final || ++failures >= TRIES) throw error;
      await new Promise((resolve) => {
        setTimeout(resolve, 1000 * 2 ** failures);
      });
      start = await begun().catch(() => start);
    }
  }
}
/**
 * Forms with large files: each file goes first, in parts, and the form follows with a note where it
 * waits. So a backup of several gigabytes gets through a hosting that takes eight megabytes at once.
 */
export function watchForms(tell: (text: string, ok?: boolean) => void): void {
  document.addEventListener('submit', (event) => {
    const form = event.target as HTMLFormElement;
    const fields = [...form.querySelectorAll<HTMLInputElement>('input[type=file]')].filter(
      (field) => !field.disabled && field.name && [...(field.files ?? [])].some((file) => file.size > WHOLE),
    );
    if (event.defaultPrevented || !fields.length || form.method.toLowerCase() !== 'post') return;
    event.preventDefault();
    const button = event.submitter as HTMLButtonElement | null;
    const line = Object.assign(document.createElement('p'), { className: 'muted' });
    line.setAttribute('role', 'status');
    form.append(line);
    if (button) button.disabled = true;
    void (async () => {
      const made: HTMLInputElement[] = [];
      for (const field of fields)
        for (const file of field.files!) {
          if (file.size <= WHOLE) throw new Error(t('Wybierz małe i duże pliki osobno.'));
          const { handed } = await sendParts<{ handed: string }>(file, { handed: '1' }, (share) => {
            line.textContent = t('Wysyłam {name}: {percent}%', { name: file.name, percent: Math.floor(share * 100) });
          });
          made.push(
            Object.assign(document.createElement('input'), {
              type: 'hidden',
              name: `_handed:${field.name}`,
              value: `${handed}|${file.size}|${file.name}`,
            }),
          );
        }
      // The files are there already, so the form takes only their marks.
      for (const field of fields) {
        field.required = false;
        field.value = '';
      }
      form.append(...made);
      line.textContent = t('Plik jest na serwerze. Teraz go przetwarzamy.');
      if (button) button.disabled = false;
      form.requestSubmit(button);
    })().catch((error: Error) => {
      line.remove();
      if (button) button.disabled = false;
      tell(error.message, false);
    });
  });
}
