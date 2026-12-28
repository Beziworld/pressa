import { readFile } from 'node:fs/promises';
import { all, run, upsert } from './db.ts';
import { localFile } from './file-store.ts';
import type { Media } from './media.ts';

/** Bounds of what one file may cost: a scan of a whole book must not hold the site. */
const PAGES = 300;
const LETTERS = 400_000;
const TIME = 20_000;
const BYTES = 60 * 1048576;

/** Text of a PDF as people read it. A file made of pictures only gives an empty text. */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  // The library is large and most sites never need it, so it is loaded only here.
  const { getDocumentProxy } = await import('unpdf');
  const document = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const end = Date.now() + TIME;
  let text = '';
  try {
    for (let number = 1; number <= Math.min(document.numPages, PAGES) && text.length < LETTERS && Date.now() < end; number++) {
      const page = await document.getPage(number);
      const { items } = await page.getTextContent();
      text += `${items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('')}\n`;
      page.cleanup();
    }
  } finally {
    await document.loadingTask.destroy();
  }
  // A word divided at the end of a line is one word.
  return text
    .replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LETTERS);
}

/** Files of the library an entry links to. */
export const linkedPdfs = (html: string): string[] =>
  [...new Set([...html.matchAll(/\/uploads\/([\w./-]+\.pdf)\b/gi)].map((match) => match[1]))].slice(0, 50);
/**
 * Texts of linked files. Reading a file takes a while, so somebody who saves an entry does not wait
 * for it: without `read` the answer is only what is known, and `complete` says whether that is all.
 */
export async function linkedTexts(html: string, read: boolean): Promise<{ text: string; complete: boolean }> {
  const files = linkedPdfs(html);
  if (!files.length) return { text: '', complete: true };
  const rows = await all<Pick<Media, 'id' | 'file' | 'bytes' | 'stored_at'> & { text: string | null }>(
    `SELECT m.id, m.file, m.bytes, m.stored_at, x.text FROM {media} m LEFT JOIN {media_texts} x ON x.media_id = m.id WHERE m.trashed_at IS NULL AND COALESCE(m.access, '') = '' AND m.file IN (${files.map(() => '?').join(', ')})`,
    ...files,
  );
  let complete = true;
  for (const row of rows) {
    if (row.text !== null) continue;
    if (!read) {
      complete = false;
      continue;
    }
    // A broken or locked file is remembered as empty, so nobody tries it every minute.
    row.text =
      row.bytes > BYTES
        ? ''
        : await localFile(row)
            .then((file) => readFile(file))
            .then(pdfText)
            .catch(() => '');
    await upsert('media_texts', ['media_id'], { media_id: row.id, text: row.text });
  }
  return { text: rows.map((row) => row.text ?? '').join(' '), complete };
}
/** Forgets the text of a file whose content has changed, and has the entries that link to it read again. */
export async function forgetText(media: Media): Promise<void> {
  if (!/\.pdf$/i.test(media.file)) return;
  await run('DELETE FROM {media_texts} WHERE media_id = ?', media.id);
  await run(
    "UPDATE {search_state} SET rules = '' WHERE post_id IN (SELECT id FROM {posts} WHERE content LIKE ? ESCAPE '!')",
    `%/uploads/${media.file.replace(/[%_!]/g, '!$&')}%`,
  );
}
