import { readFile } from 'node:fs/promises';
import { marked } from 'marked';
import path from 'node:path';
import sharp from 'sharp';
import { allows, canCreate, canEdit } from './access.ts';
import { all, get, insert, run, update } from './db.ts';
import { levelOf, noteVisit } from './doc-access.ts';
import { markRemarks, readDocx } from './docx.ts';
import { writeDocx, type Picture } from './docx-out.ts';
import { localFile } from './file-store.ts';
import { labels, t } from './i18n.ts';
import { mediaUrl, storeFile, type Media } from './media.ts';
import { listNotes } from './notes.ts';
import { fetchOutside } from './outside.ts';
import { findPost, savePost, uniqueSlug, workingText, type Post } from './posts.ts';
import { siteUrl } from './render.ts';
import { contentType, DOCUMENT, isPublicType } from './types.ts';
import { can, findUser, type User } from './users.ts';
import { cleanHtml, escapeHtml, forVisitors, plain } from './util.ts';

/** Working documents: texts of the team that may never be published, and the ways they come in and go out. */
export interface Folder {
  id: number;
  name: string;
  count: number;
}
export const foldersOf = (user: User): Promise<Folder[]> =>
  all<Folder>(
    "SELECT f.id, f.name, (SELECT COUNT(*) FROM {doc_visits} v JOIN {posts} p ON p.id = v.post_id WHERE v.folder_id = f.id AND p.status <> 'trash') AS count FROM {doc_folders} f WHERE f.user_id = ? ORDER BY f.name",
    user.id,
  );
export async function saveFolder(user: User, name: string, id = 0): Promise<number> {
  const label = name.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!label) throw new Error('Podaj nazwę folderu.');
  if (id) {
    await run('UPDATE {doc_folders} SET name = ? WHERE id = ? AND user_id = ?', label, id, user.id);
    return id;
  }
  return insert('doc_folders', { user_id: user.id, name: label });
}
/** Removes a folder; what was in it stays, only outside of folders. */
export const dropFolder = async (user: User, id: number): Promise<void> => {
  await run('DELETE FROM {doc_folders} WHERE id = ? AND user_id = ?', id, user.id);
};
export async function putInFolder(user: User, posts: number[], folder: number): Promise<void> {
  if (folder && !(await get('SELECT 1 AS found FROM {doc_folders} WHERE id = ? AND user_id = ?', folder, user.id)))
    throw new Error('Nie ma takiego folderu.');
  for (const id of posts.slice(0, 200)) {
    const post = await findPost(id);
    if (!post || !(await levelOf(user, post))) continue;
    await noteVisit(user, id);
    await run('UPDATE {doc_visits} SET folder_id = ? WHERE post_id = ? AND user_id = ?', folder || null, id, user.id);
  }
}

/** Ready beginnings of documents. Those of the team are ordinary documents marked as templates. */
const SAY: Record<string, string> = labels({
  meeting: 'Notatka ze spotkania',
  who: 'Kto był',
  about: 'O czym rozmawialiśmy',
  settled: 'Co ustaliliśmy',
  tasks: 'Kto co robi i do kiedy',
  brief: 'Zlecenie na tekst',
  reader: 'Dla kogo',
  does: 'Co ma zrobić czytelnik',
  facts: 'Najważniejsze informacje',
  terms: 'Długość, termin i osoba, która zatwierdza',
  plan: 'Plan publikacji',
  aim: 'Cel',
  topics: 'Tematy na ten miesiąc',
  people: 'Kto pisze, a kto sprawdza',
  offer: 'Oferta',
  needs: 'Potrzeby klienta',
  propose: 'Co proponujemy',
  price: 'Cena i termin',
  next: 'Kolejny krok',
});
/** Headings of each beginning; those with a star have a list under them. */
const START: Record<string, string[]> = {
  meeting: ['who*', 'about', 'settled*', 'tasks*'],
  brief: ['reader', 'does', 'facts*', 'terms'],
  plan: ['aim', 'topics*', 'people'],
  offer: ['needs', 'propose*', 'price', 'next'],
};
export const TEMPLATE = '_doc_template';
export const starts = (): { key: string; title: string }[] => Object.keys(START).map((key) => ({ key, title: t(SAY[key]) }));
export const ownTemplates = async (user: User): Promise<{ id: number; title: string }[]> => {
  const rows = await all(
    "SELECT p.id FROM {posts} p JOIN {post_meta} m ON m.post_id = p.id AND m.name = ? WHERE p.type = ? AND p.status <> 'trash' ORDER BY p.title",
    TEMPLATE,
    DOCUMENT,
  );
  const posts = await Promise.all(rows.map((row) => findPost(row.id)));
  const seen = await Promise.all(
    posts.map(async (post) => (post && (await levelOf(user, post)) ? [{ id: post.id, title: post.title }] : [])),
  );
  return seen.flat();
};
export async function newDocument(user: User, from = ''): Promise<Post> {
  if (!canCreate(user, DOCUMENT)) throw new Error('Nie masz uprawnień do tej operacji.');
  let [title, content] = [t('Dokument bez tytułu'), ''];
  if (Object.hasOwn(START, from)) {
    title = t(SAY[from]);
    content = START[from]
      .map((line) => `<h2>${escapeHtml(t(SAY[line.replace('*', '')]))}</h2>${line.endsWith('*') ? '<ul><li><p></p></li></ul>' : '<p></p>'}`)
      .join('');
  } else if (Number(from)) {
    const post = await findPost(Number(from));
    if (!post || !(await levelOf(user, post))) throw new Error('Nie ma takiego dokumentu.');
    [title, content] = [post.title, forVisitors(workingText(post))];
  }
  const made = await savePost({ type: DOCUMENT, title, content, status: 'draft', author_id: user.id }, undefined, user.id);
  await noteVisit(user, made.id);
  return made;
}
/** Turns a working document into an entry of the site, with its history, remarks and people. */
export async function becomeEntry(user: User, doc: Post, type: string): Promise<Post> {
  if (doc.type !== DOCUMENT || !canEdit(user, doc) || !isPublicType(type) || !canCreate(user, type))
    throw new Error('Nie masz uprawnień do tej operacji.');
  await run('DELETE FROM {post_meta} WHERE post_id = ? AND name = ?', doc.id, TEMPLATE);
  await update('posts', doc.id, { type, slug: await uniqueSlug(doc.title, type, doc.id, null, doc.language || undefined) });
  return savePost({ status: 'draft' }, doc.id, user.id);
}

/* Coming in */
const GOOGLE = /^https:\/\/docs\.google\.com\/document\/d\/([\w-]{20,})/;
/** Reads a document of Google that anybody with the link may see. */
export async function fromGoogle(address: string): Promise<Buffer> {
  const [, id] = GOOGLE.exec(address.trim()) ?? [];
  if (!id) throw new Error('Wklej adres z docs.google.com, na przykład https://docs.google.com/document/d/…');
  try {
    const { body } = await fetchOutside(`https://docs.google.com/document/d/${id}/export?format=docx`, {
      limit: 60 * 1048576,
      signal: AbortSignal.timeout(60_000),
    });
    if (body.subarray(0, 2).toString() === 'PK') return body;
  } catch {
    /* said below in the words of a person */
  }
  throw new Error(
    'Google nie oddał dokumentu. W Dokumentach Google ustaw „Każda osoba mająca link” albo pobierz plik Word (.docx) i dodaj go tutaj.',
  );
}
export interface Brought {
  post: Post;
  pictures: number;
  lost: number;
  remarks: number;
  suggestions: number;
}
/** Makes a document of a file: Word, text, Markdown or a web page. */
export async function bringDocument(user: User, name: string, bytes: Buffer, type = DOCUMENT): Promise<Brought> {
  if (!canCreate(user, type)) throw new Error('Nie masz uprawnień do tej operacji.');
  const kind = path.extname(name).toLowerCase();
  const label = path.basename(name, path.extname(name)).slice(0, 200) || t('Dokument bez tytułu');
  if (kind === '.doc') throw new Error('To stary format Worda. Otwórz plik w Wordzie i zapisz go jako .docx.');
  if (kind !== '.docx' && bytes.subarray(0, 2).toString() !== 'PK') {
    if (!['.txt', '.md', '.markdown', '.html', '.htm'].includes(kind)) throw new Error('Obsługujemy pliki .docx, .md, .txt i .html.');
    const text = new TextDecoder().decode(bytes);
    const html =
      kind === '.txt'
        ? text
            .split(/\r?\n\s*\r?\n/)
            .filter((part) => part.trim())
            .map((part) => `<p>${escapeHtml(part.trim()).replace(/\r?\n/g, '<br>')}</p>`)
            .join('')
        : kind.startsWith('.htm')
          ? (/<body[^>]*>([\s\S]*)<\/body>/i.exec(text)?.[1] ?? text)
          : await marked.parse(text);
    // The heading at the top is the title, so it does not stand there twice.
    const [head, , heading] = /^\s*<(h1)[^>]*>([\s\S]*?)<\/\1>/.exec(html) ?? [];
    const post = await savePost(
      {
        type,
        title: heading ? plain(heading) : label,
        content: head ? html.slice(head.length) : html,
        status: 'draft',
        author_id: user.id,
      },
      undefined,
      user.id,
    );
    await noteVisit(user, post.id);
    return { post, pictures: 0, lost: 0, remarks: 0, suggestions: 0 };
  }
  const read = readDocx(bytes);
  let { html } = read;
  let [pictures, lost] = [0, 0];
  for (const { mark, name: file, bytes: content, alt } of read.pictures) {
    let made: Media | null = null;
    if (can(user, 'upload'))
      try {
        const plainFile = /\.(bmp|tiff?)$/i.test(file)
          ? { name: file.replace(/\.\w+$/, '.png'), bytes: await sharp(content).png().toBuffer() }
          : { name: file, bytes: content };
        made = await storeFile(`${label}-${plainFile.name}`, plainFile.bytes, user.id, { alt });
      } catch (error) {
        console.error('[documents]', (error as Error).message);
      }
    if (made) {
      pictures++;
      html = html.replaceAll(`src="${mark}"`, `src="${escapeHtml(mediaUrl(made))}"`);
    } else {
      lost++;
      html = html
        .replace(new RegExp(`<figure class="block-image"><img src="${mark}"[^>]*></figure>`, 'g'), '')
        .replace(new RegExp(`<img src="${mark}"[^>]*>`, 'g'), '');
    }
  }
  const post = await savePost(
    { type, title: read.title || label, content: markRemarks(html, new Map()), status: 'draft', author_id: user.id },
    undefined,
    user.id,
  );
  const ids = new Map<string, number>();
  const when = (date: string): string => (Number.isNaN(Date.parse(date)) ? new Date().toISOString() : new Date(date).toISOString());
  for (const remark of read.remarks) {
    const id = await insert('editorial_notes', {
      post_id: post.id,
      parent_id: null,
      user_id: null,
      guest: remark.author.slice(0, 100) || t('Ktoś'),
      content: remark.text.slice(0, 4000) || '…',
      mentions: ',,',
      quote: remark.quote.trim() || null,
      resolved_at: remark.done ? when(remark.date) : null,
      created_at: when(remark.date),
    });
    ids.set(remark.id, id);
    for (const answer of remark.answers)
      await insert('editorial_notes', {
        post_id: post.id,
        parent_id: id,
        user_id: null,
        guest: answer.author.slice(0, 100) || t('Ktoś'),
        content: answer.text.slice(0, 4000) || '…',
        mentions: ',,',
        quote: null,
        created_at: when(answer.date),
      });
  }
  if (ids.size) {
    // The marks join what is stored already, so this is not a version of its own.
    await run('UPDATE {posts} SET working = ? WHERE id = ?', cleanHtml(markRemarks(html, ids)), post.id);
  }
  await noteVisit(user, post.id);
  return { post: (await findPost(post.id))!, pictures, lost, remarks: ids.size, suggestions: (html.match(/data-suggest="/g) ?? []).length };
}

/* Going out */
/** A picture of the site ready for another program. Only files of the library are read. */
async function pictureOf(src: string): Promise<Picture | null> {
  const address = src.startsWith(siteUrl('/')) ? `/${src.slice(siteUrl('/').length)}` : src;
  const [, file] = /\/uploads\/([\w./%-]+)$/.exec(address.split('?')[0]) ?? [];
  if (!file) return null;
  const name = decodeURIComponent(file);
  const media = await get<Media>('SELECT * FROM {media} WHERE file = ?', decodeURIComponent(file));
  if (!media?.mime.startsWith('image/') || media.access) return null;
  const image = sharp(await readFile(await localFile(media)))
    .rotate()
    .resize({ width: 1600, height: 2000, fit: 'inside', withoutEnlargement: true });
  const clear = (await image.metadata()).hasAlpha;
  const { data, info } = await (clear ? image.png() : image.flatten({ background: '#ffffff' }).jpeg({ quality: 86 })).toBuffer({
    resolveWithObject: true,
  });
  return { bytes: data, type: clear ? 'png' : 'jpeg', width: info.width, height: info.height };
}
const fileName = (post: Post): string =>
  post.title
    .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || t('dokument');
export async function exportDocument(post: Post, format: 'docx' | 'pdf'): Promise<{ name: string; type: string; bytes: Buffer }> {
  const author = (await findUser(post.author_id))?.name ?? '';
  if (format === 'pdf') {
    const { documentPdf } = await import('./document-pdf.ts');
    return {
      name: `${fileName(post)}.pdf`,
      type: 'application/pdf',
      bytes: await documentPdf({ title: post.title, html: forVisitors(workingText(post)), author, picture: pictureOf }),
    };
  }
  const comments = (await listNotes(post.id))
    .filter(
      (note, _, list) => !note.resolved_at && (!note.parent_id || list.some((item) => item.id === note.parent_id && !item.resolved_at)),
    )
    .map((note) => ({
      id: note.id,
      author: note.author || t('Usunięte konto'),
      date: note.created_at,
      text: note.content,
      parent: note.parent_id,
    }));
  return {
    name: `${fileName(post)}.docx`,
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes: await writeDocx({ title: post.title, html: workingText(post), author, comments, picture: pictureOf }),
  };
}
export const kindOf = (type: string): string => contentType(type)?.singular ?? type;
export const mayBecome = (user: User): string[] => ['post', 'page'].filter((type) => allows(user, 'edit', type));
