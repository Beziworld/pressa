import { all, count, get, insert, now, run } from '@/core/db';
import { language, t } from '@/core/i18n';
import { formatDate, permalink, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { cleanHtml, escapeHtml, plain } from '@/core/util';

export interface Note {
  id: number;
  post_id: number;
  title: string;
  html: string;
  strong: number;
  author: string;
  at: string;
  changed_at: string;
  gone: number;
}
const PAGE = 50;
export const notesOf = (post: number, before = '', limit = PAGE): Promise<Note[]> =>
  all<Note>(
    `SELECT * FROM {nr_live} WHERE post_id = ? AND gone = 0 ${before ? 'AND at < ?' : ''} ORDER BY at DESC, id DESC LIMIT ?`,
    post,
    ...(before ? [before] : []),
    limit,
  );
/** Lets pages kept for other visitors know that they are old, and says that the entry has changed. */
const touch = async (post: number): Promise<void> => {
  await run('UPDATE {posts} SET updated_at = ? WHERE id = ?', now(), post);
};
export async function addNote(post: number, note: { title: string; html: string; strong: boolean; author: string }): Promise<number> {
  const html = cleanHtml(note.html).trim();
  if (!note.title.trim() && !plain(html).trim() && !/<img|<iframe/.test(html)) throw new Error('Napisz, co się stało.');
  const id = await insert('nr_live', {
    post_id: post,
    title: note.title.trim().slice(0, 190),
    html,
    strong: Number(note.strong),
    author: note.author.slice(0, 190),
    at: now(),
    changed_at: now(),
    gone: 0,
  });
  await touch(post);
  return id;
}
export async function changeNote(post: number, id: number, note: { title: string; html: string; strong: boolean }): Promise<void> {
  if (
    !(
      await run(
        'UPDATE {nr_live} SET title = ?, html = ?, strong = ?, changed_at = ? WHERE id = ? AND post_id = ?',
        note.title.trim().slice(0, 190),
        cleanHtml(note.html).trim(),
        Number(note.strong),
        now(),
        id,
        post,
      )
    ).changes
  )
    throw new Error('Nie ma takiego wpisu.');
  await touch(post);
}
/** A removed note stays for a while as a mark, so pages that are open take it away as well. */
export async function dropNote(post: number, id: number): Promise<void> {
  await run("UPDATE {nr_live} SET gone = 1, title = '', html = '', changed_at = ? WHERE id = ? AND post_id = ?", now(), id, post);
  await touch(post);
}
export async function noteHtml(note: Note, address: string): Promise<string> {
  return `<li id="live-${note.id}" class="nr-note${note.strong ? ' is-strong' : ''}" data-live="${note.id}"><p class="nr-when"><a href="${escapeHtml(address)}#live-${note.id}"><time datetime="${note.at}">${escapeHtml(formatDate(note.at, { timeStyle: 'short' }))}</time></a> <small>${escapeHtml(formatDate(note.at, { day: 'numeric', month: 'long' }))}${note.author ? `, ${escapeHtml(note.author)}` : ''}${note.changed_at > new Date(Date.parse(note.at) + 6e4).toISOString() ? `, ${escapeHtml(t('zmienione o {time}', { time: formatDate(note.changed_at, { timeStyle: 'short' }) }))}` : ''}</small></p>${note.title ? `<h3>${escapeHtml(note.title)}</h3>` : ''}${note.html}</li>`;
}
export async function liveHtml(post: Post, going: boolean): Promise<string> {
  const notes = await notesOf(post.id);
  const address = await permalink(post);
  const more = (await count('SELECT COUNT(*) FROM {nr_live} WHERE post_id = ? AND gone = 0', post.id)) > notes.length;
  const strong = notes.filter((note) => note.strong && note.title).slice(0, 8);
  const facts = {
    '@context': 'https://schema.org',
    '@type': 'LiveBlogPosting',
    '@id': `${siteUrl(address)}#live`,
    headline: post.title,
    url: siteUrl(address),
    inLanguage: language(),
    coverageStartTime: notes.at(-1)?.at ?? post.published_at,
    ...(going ? {} : { coverageEndTime: notes[0]?.at ?? post.updated_at }),
    liveBlogUpdate: notes.slice(0, 30).map((note) => ({
      '@type': 'BlogPosting',
      headline: note.title || plain(note.html).slice(0, 110),
      articleBody: plain(note.html),
      datePublished: note.at,
      dateModified: note.changed_at,
      url: `${siteUrl(address)}#live-${note.id}`,
      ...(note.author ? { author: { '@type': 'Person', name: note.author } } : {}),
    })),
  };
  return `<section class="nr-live" data-plugin="newsroom" data-nr-live="${post.id}"${going ? ' data-going' : ''} data-last="${notes.reduce((last, note) => (note.changed_at > last ? note.changed_at : last), '')}"><p class="nr-state">${going ? `<strong>${escapeHtml(t('Relacja na żywo'))}</strong> <button type="button" hidden></button>` : escapeHtml(t('Relacja zakończona'))}</p>${strong.length ? `<div class="nr-short"><h2>${escapeHtml(t('Najważniejsze'))}</h2><ul>${strong.map((note) => `<li><a href="#live-${note.id}">${escapeHtml(note.title)}</a></li>`).join('')}</ul></div>` : ''}<ol aria-live="off">${(await Promise.all(notes.map((note) => noteHtml(note, address)))).join('')}</ol>${more ? `<p><button type="button" class="ghost" data-nr-more>${escapeHtml(t('Pokaż wcześniejsze'))}</button></p>` : ''}<script type="application/ld+json">${JSON.stringify(facts).replace(/</g, '\\u003c')}</script></section>`;
}
/** What has changed since a page was opened. A second more is taken, because two notes may have come at one moment. */
export async function changesSince(
  post: Post,
  since: string,
): Promise<{ last: string; notes: { id: number; html: string }[]; gone: number[] }> {
  const rows = await all<Note>('SELECT * FROM {nr_live} WHERE post_id = ? AND changed_at > ? ORDER BY at, id LIMIT 100', post.id, since);
  const address = await permalink(post);
  return {
    last: rows.reduce((last, note) => (note.changed_at > last ? note.changed_at : last), since),
    notes: await Promise.all(rows.filter((note) => !note.gone).map(async (note) => ({ id: note.id, html: await noteHtml(note, address) }))),
    gone: rows.filter((note) => note.gone).map((note) => note.id),
  };
}
export const findNote = (post: number, id: number): Promise<Note | undefined> =>
  get<Note>('SELECT * FROM {nr_live} WHERE id = ? AND post_id = ? AND gone = 0', id, post);
