import { beforeEach, describe, expect, it, vi } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { canEdit } from '../src/core/access.ts';
import { all, get } from '../src/core/db.ts';
import {
  askAccess,
  askedOf,
  giveAccess,
  hasShared,
  levelOf,
  listDocs,
  membersOf,
  noteVisit,
  star,
  takeAccess,
} from '../src/core/doc-access.ts';
import { copyPoint, keepMoment, namePoint, paintedAt, piecesOf, pointsOf, restoreMoment, restorePiece } from '../src/core/history.ts';
import { exchange, joinedOutside, joinOutside, savedLive, wordsTogether } from '../src/core/live.ts';
import { pairWords } from '../src/core/merge.ts';
import {
  addNote,
  answerByMail,
  assignNote,
  listNotes,
  markNote,
  marksOf,
  noteBehind,
  notesMark,
  resolveNote,
  waitingFor,
} from '../src/core/notes.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, savePost, type Post } from '../src/core/posts.ts';
import { sign } from '../src/core/render.ts';
import { keepsake, needsPassword, opensLink, shareEntry, sharedEntry } from '../src/core/share.ts';
import type { User } from '../src/core/users.ts';
import { writersOf } from '../src/core/writers.ts';
import { account, freshSite } from './setup.ts';

let anna: User;
let jan: User;
let guest: User;
let post: Post;
const letters = async (to: User) =>
  (await all('SELECT subject, body FROM {mail_log} WHERE recipient = ? ORDER BY id', to.email)).map((row) => ({
    subject: row.subject as string,
    body: String(row.body),
  }));
beforeEach(async () => {
  await freshSite();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  [anna, jan, guest] = [await account('anna', 'editor'), await account('jan', 'author'), await account('gosc', 'subscriber')];
  post = await savePost(
    { type: 'post', title: 'Umowa', content: '<p>Pierwsze zdanie umowy.</p><p>Drugie zdanie.</p>', author_id: anna.id },
    undefined,
    anna.id,
  );
});

/** One browser window writing in the document, without an editor. */
class Window {
  doc = new Y.Doc();
  epoch = 0;
  after = 0;
  readonly user: User;
  readonly role: 'read' | 'comment' | 'suggest' | 'edit';
  constructor(user: User, role: Window['role'] = 'edit') {
    this.user = user;
    this.role = role;
  }
  paragraphs(): Y.XmlText[] {
    return this.doc
      .getXmlFragment('text')
      .toArray()
      .map((node) => (node as Y.XmlElement).get(0) as Y.XmlText);
  }
  async open(texts: string[] = ['Pierwsze zdanie umowy.', 'Drugie zdanie.']): Promise<this> {
    let answer = await exchange(this.user, post.id, { client: String(this.doc.clientID) }, this.role);
    this.epoch = answer.epoch;
    if (!answer.seq) {
      const seed = new Y.Doc();
      seed.getText('title').insert(0, answer.stored!.title);
      seed.getXmlFragment('text').insert(
        0,
        texts.map((text) => {
          const node = new Y.XmlElement('paragraph');
          node.insert(0, [new Y.XmlText(text)]);
          return node;
        }),
      );
      answer = await this.say({ update: Y.encodeStateAsUpdate(seed), seed: true, from: answer.version });
    }
    for (const update of answer.updates) Y.applyUpdate(this.doc, Buffer.from(update, 'base64'));
    this.after = answer.seq;
    return this;
  }
  say({ update, ...rest }: { update?: Uint8Array; seed?: boolean; from?: number }) {
    return exchange(
      this.user,
      post.id,
      {
        epoch: this.epoch,
        after: this.after,
        client: String(this.doc.clientID),
        ...(update ? { update: Buffer.from(update).toString('base64') } : {}),
        ...rest,
      },
      this.role,
    );
  }
  /** Makes a change and sends it; a refused one is taken back here. */
  async write(change: (doc: Y.Doc, texts: Y.XmlText[]) => void): Promise<void> {
    const kept = Y.encodeStateAsUpdate(this.doc);
    const before = Y.encodeStateVector(this.doc);
    change(this.doc, this.paragraphs());
    try {
      const answer = await this.say({ update: Y.encodeStateAsUpdate(this.doc, before) });
      for (const update of answer.updates) Y.applyUpdate(this.doc, Buffer.from(update, 'base64'));
      this.after = answer.seq;
    } catch (error) {
      const id = this.doc.clientID;
      this.doc = new Y.Doc();
      this.doc.clientID = id;
      Y.applyUpdate(this.doc, kept);
      throw error;
    }
  }
}
const added = (by: string) => ({ suggestAdded: { id: 'abcd1234', by, at: '2026-12-23' } });
const removed = (by: string) => ({ suggestRemoved: { id: 'abcd1234', by, at: '2026-12-23' } });

describe('access to one document', () => {
  it('opens that one and nothing more, as far as the role goes', async () => {
    const other = await savePost({ type: 'post', title: 'Inny', content: '<p>x</p>', author_id: anna.id }, undefined, anna.id);
    expect([await levelOf(guest, post), await levelOf(jan, post), await levelOf(anna, post), await hasShared(guest)]).toEqual([
      null,
      null,
      'edit',
      false,
    ]);
    await expect(giveAccess(jan, post, guest, 'edit')).rejects.toThrow('uprawnień');
    await giveAccess(anna, post, guest, 'comment', 'Zerknij proszę');
    expect([await levelOf(guest, post), await levelOf(guest, other), canEdit(guest, post), await hasShared(guest)]).toEqual([
      'comment',
      null,
      false,
      true,
    ]);
    expect((await letters(guest)).map((mail) => mail.subject)).toEqual(['Masz dostęp do dokumentu: Umowa']);
    expect((await letters(guest))[0].body).toContain('Zerknij proszę');
    await giveAccess(anna, post, guest, 'edit');
    expect([await levelOf(guest, post), (await letters(guest)).length]).toEqual(['edit', 1]);
    await savePost({ status: 'publish' }, post.id, anna.id);
    expect(await levelOf(guest, (await findPost(post.id))!)).toBe('suggest');
    await takeAccess(anna, post, guest.id);
    expect(await levelOf(guest, post)).toBeNull();
    // A role made for suggesting works in all texts.
    expect(await levelOf(await account('recenzent', 'reviewer'), post)).toBe('suggest');
  });
  it('can be asked for and is given by the author', async () => {
    await askAccess(guest, post, 'comment', 'Jestem z kancelarii');
    await askAccess(guest, post, 'suggest', 'Jednak chcę poprawiać');
    expect((await letters(anna)).length).toBe(1);
    expect((await askedOf(anna)).map(({ name, role, note }) => [name, role, note])).toEqual([
      [guest.name, 'suggest', 'Jednak chcę poprawiać'],
    ]);
    expect([await levelOf(guest, post), await askedOf(jan)]).toEqual([null, []]);
    await giveAccess(anna, post, guest, 'suggest');
    expect([await levelOf(guest, post), (await letters(guest)).length, await askedOf(anna)]).toEqual(['suggest', 1, []]);
    expect((await membersOf(post)).map((item) => [item.name, item.role, item.seen_at])).toEqual([[guest.name, 'suggest', null]]);
    await noteVisit(guest, post.id);
    expect((await membersOf(post))[0].seen_at).toBeTruthy();
  });
  it('puts documents on shelves and searches in their text', async () => {
    const other = await savePost(
      { type: 'post', title: 'Oferta 100%', content: '<p>Zażółć gęślą jaźń</p>', author_id: jan.id },
      undefined,
      jan.id,
    );
    await giveAccess(anna, post, guest, 'read');
    await noteVisit(anna, other.id);
    await star(anna, post.id, true);
    const names = async (user: User, options: Parameters<typeof listDocs>[1]) =>
      (await listDocs(user, options)).map((doc) => doc.title).sort();
    expect([
      await names(anna, {}),
      await names(anna, { shelf: 'mine' }),
      await names(anna, { shelf: 'starred' }),
      await names(anna, { shelf: 'all' }),
    ]).toEqual([['Oferta 100%', 'Umowa'], ['Umowa'], ['Umowa'], ['Oferta 100%', 'Umowa']]);
    expect([await names(guest, { shelf: 'all' }), await names(guest, { shelf: 'shared' }), await names(jan, { shelf: 'all' })]).toEqual([
      ['Umowa'],
      ['Umowa'],
      ['Oferta 100%'],
    ]);
    expect([
      await names(anna, { search: 'gęślą zażółć' }),
      await names(anna, { search: '100%' }),
      await names(anna, { search: '1_0' }),
      await names(guest, { search: 'gęślą' }),
    ]).toEqual([['Oferta 100%'], ['Oferta 100%'], [], []]);
  });
});

describe('the server judges every change', () => {
  it('lets a person who suggests only suggest, and only as themselves', async () => {
    const editor = await new Window(anna).open();
    const helper = await new Window(guest, 'suggest').open();
    await helper.write((_, [text]) => {
      text.insert(9, 'nowe ', added(guest.name));
      text.format(0, 8, removed(guest.name));
    });
    await helper.write((_, [text]) => {
      text.format(0, 5, { remark: { note: 1 } });
    });
    for (const change of [
      (_: Y.Doc, [text]: Y.XmlText[]) => text.insert(0, 'Podrzucone ', {}),
      (_: Y.Doc, [text]: Y.XmlText[]) => text.delete(15, 3),
      (_: Y.Doc, [text]: Y.XmlText[]) => text.insert(0, 'Cudze ', added(anna.name)),
      (doc: Y.Doc) => doc.getText('title').insert(0, 'X'),
      (doc: Y.Doc) => doc.getMap('form').set('excerpt', { on: [], values: ['x'] }),
      (doc: Y.Doc) => doc.getXmlFragment('text').delete(1, 1),
      (_: Y.Doc, [, text]: Y.XmlText[]) => text.format(0, 6, { bold: {} }),
    ])
      await expect(helper.write(change)).rejects.toThrow('rola');
    // A suggestion of somebody else stays, their own may go.
    await editor.write((_, [, text]) => text.insert(0, 'Oraz ', added(anna.name)));
    await helper.write(() => undefined);
    await expect(helper.write((_, [, text]) => text.delete(0, 5))).rejects.toThrow('rola');
    await helper.write((_, [text]) => text.delete(9, 5));
    await editor.write(() => undefined);
    expect(JSON.stringify(yXmlFragmentToProsemirrorJSON(editor.doc.getXmlFragment('text')))).not.toMatch(/nowe|Podrzucone|Cudze/);
  });
  it('lets a person who comments only mark words, and a reader nothing', async () => {
    await new Window(anna).open();
    const [commenter, reader] = [await new Window(guest, 'comment').open(), await new Window(guest, 'read').open()];
    await commenter.write((_, [text]) => text.format(0, 5, { remark: { note: 7 } }));
    await expect(commenter.write((_, [text]) => text.insert(0, 'a', added(guest.name)))).rejects.toThrow('rola');
    await expect(reader.write((_, [text]) => text.format(0, 5, { remark: { note: 8 } }))).rejects.toThrow('rola');
  });
  it('takes the first document only when it says what the entry says', async () => {
    await expect(new Window(guest, 'comment').open(['Pierwsze zdanie umowy.', 'Podmienione.'])).rejects.toThrow('rola');
    await expect(new Window(guest, 'suggest').open(['Pierwsze zdanie umowy.'])).rejects.toThrow('rola');
    await new Window(guest, 'suggest').open();
  });
  it('gives each window to one person, so nobody signs words with another name', async () => {
    const window = await new Window(anna).open();
    await window.write((_, [text]) => text.insert(0, 'Moje '));
    const thief = await new Window(jan).open();
    thief.doc.clientID = window.doc.clientID;
    await expect(thief.write((_, [text]) => text.insert(0, 'Cudze '))).rejects.toThrow('Nieprawidłowe');
  });
  it('has a limit of people', async () => {
    await setOption('live_people_max', 1);
    await new Window(anna).open();
    await new Window(anna).open();
    await expect(new Window(jan).open()).rejects.toThrow('W tym dokumencie pracuje już 1 osób');
  });
});

describe('the history', () => {
  it('knows who wrote which words, also when several people wrote at once', async () => {
    expect(await writersOf(post)).toEqual([[anna.id, 5]]);
    const [a, b] = [await new Window(anna).open(), await new Window(jan).open()];
    await a.write((_, [text]) => text.insert(9, 'bardzo '));
    await b.write((_, [, text]) => text.insert(0, 'Janowe słowa oraz '));
    const answer = await a.say({});
    const source = { epoch: a.epoch, seq: answer.seq, version: answer.version };
    const saved = await savePost(
      { content: '<p>Pierwsze bardzo zdanie umowy.</p><p>Janowe słowa oraz Drugie zdanie.</p>' },
      post.id,
      anna.id,
      undefined,
      await wordsTogether(post, source),
    );
    await savedLive(saved, source, false);
    expect(await writersOf(saved)).toEqual([
      [anna.id, 4],
      [jan.id, 3],
      [anna.id, 2],
    ]);
    const next = await savePost(
      { content: '<p>Pierwsze bardzo zdanie umowy.</p><p>Janowe słowa oraz całkiem nowe zdanie.</p>' },
      post.id,
      guest.id,
    );
    expect(await writersOf(next)).toEqual([
      [anna.id, 4],
      [jan.id, 3],
      [guest.id, 2],
      [anna.id, 1],
    ]);
    const painted = (await paintedAt(next, 0))!;
    expect(painted.people.map(({ name, words }) => [name, words])).toEqual([
      [anna.name, 5],
      [jan.name, 3],
      [guest.name, 2],
    ]);
    expect(painted.html).toMatch(new RegExp(`title="${jan.name}">Janowe słowa oraz</span>`));
    // The state before the last save remembers its own writers, and a change of the title takes them along.
    expect((await paintedAt(next, (await pointsOf(next))[1].id))!.people).toHaveLength(2);
    expect(await writersOf(await savePost({ title: 'Nowy' }, post.id, jan.id))).toHaveLength(4);
  });
  it('keeps named versions and brings back a text, a fragment or a copy', async () => {
    const html = '<p>Jeden.</p><p>Dwa.</p><p>Trzy.</p>';
    let now_ = await savePost({ content: html }, post.id, anna.id);
    await namePoint(now_, 0, '  przed   prawnikiem ');
    now_ = await savePost({ content: '<p>Jeden zmieniony.</p><p>Dwa.</p><p>Trzy zmienione.</p><p>Cztery.</p>' }, post.id, jan.id);
    const named = (await pointsOf(now_)).find((item) => item.name)!;
    expect([named.name, named.author, named.id < 0]).toEqual(['przed prawnikiem', anna.name, true]);
    const pieces = await piecesOf(now_, named.id);
    expect(pieces.map(({ was, now }) => [was, now])).toEqual([
      ['<p>Jeden.</p>', '<p>Jeden zmieniony.</p>'],
      ['<p>Trzy.</p>', '<p>Trzy zmienione.</p><p>Cztery.</p>'],
    ]);
    await expect(restorePiece(now_, named.id, pieces[0].index, 'coś innego', anna)).rejects.toThrow('fragmentu');
    now_ = await restorePiece(now_, named.id, pieces[0].index, pieces[0].was, anna);
    expect(now_.content).toBe('<p>Jeden.</p><p>Dwa.</p><p>Trzy zmienione.</p><p>Cztery.</p>');
    expect((await restoreMoment(now_, named.id, anna)).content).toBe(html);
    const copy = await copyPoint(now_, named.id, jan);
    expect([copy.title, copy.content, copy.status, copy.author_id]).toEqual(['Umowa (kopia)', html, 'draft', jan.id]);
    await expect(namePoint(now_, 0, ' ')).rejects.toThrow('nazwę');
  });
  it('notes a state by itself only now and then, cleaned like any text', async () => {
    const keep = (content: string, name = '') => keepMoment(post, anna, { title: 'Umowa', content, name });
    expect([
      await keep(post.content),
      await keep('<p>Nowe<script>x()</script></p>'),
      await keep('<p>Jeszcze nowsze</p>'),
      await keep('<p>Jeszcze nowsze</p>', 'wersja A'),
    ]).toEqual([false, true, false, true]);
    expect(await all('SELECT content, name FROM {moments} ORDER BY id')).toEqual([
      { content: '<p>Nowe</p>', name: '' },
      { content: '<p>Jeszcze nowsze</p>', name: 'wersja A' },
    ]);
  });
  it('pairs words of long texts by what is unique in them', () => {
    const long = Array.from({ length: 6000 }, (_, index) => `slowo${index}`);
    const next = ['nowe', ...long.slice(0, 3000), 'wstawka', ...long.slice(3001), 'koniec'];
    const pairs = pairWords(long, next);
    expect(pairs).toHaveLength(5999);
    expect(pairs.every(([a, b]) => long[a] === next[b])).toBe(true);
  });
  it('brings what was saved elsewhere into the open document', async () => {
    const window = await new Window(anna).open();
    await window.write((_, [text]) => text.insert(0, 'Moje '));
    const saved = await savePost({ content: '<p>Pierwsze zdanie umowy.</p><p>Drugie z API.</p>', title: 'Umowa 2' }, post.id, jan.id);
    expect((await window.say({})).outside).toBe(true);
    const joined = (await joinOutside(saved, window.epoch, '<p>Moje Pierwsze zdanie umowy.</p><p>Drugie zdanie.</p>'))!;
    expect(joined).toEqual({
      html: '<p>Moje Pierwsze zdanie umowy.</p><p>Drugie z API.</p>',
      title: 'Umowa 2',
      baseTitle: 'Umowa',
      version: saved.version,
    });
    await joinedOutside(saved, window.epoch, saved.version);
    expect((await window.say({})).outside).toBe(false);
    expect(await joinOutside(saved, window.epoch, 'x')).toBeNull();
  });
});

describe('remarks', () => {
  it('become tasks, get marks and explain suggestions', async () => {
    await giveAccess(anna, post, guest, 'comment');
    const { added: id } = await addNote(post, anna, 'Sprawdź kwotę', null, { assign: guest.id, suggestion: 'abcd1234' });
    expect((await listNotes(post.id))[0]).toMatchObject({ assignee: guest.name, suggestion: 'abcd1234' });
    expect((await letters(guest)).at(-1)!.subject).toBe('Zadanie dla Ciebie: Umowa');
    expect((await waitingFor(guest)).notes.map((note) => note.id)).toEqual([id]);
    const mark = await notesMark(post.id);
    await markNote(post, id, guest, '👍');
    await markNote(post, id, anna, '👍');
    expect(await notesMark(post.id)).not.toBe(mark);
    expect((await marksOf(post.id)).map((item) => item.name).sort()).toEqual([anna.name, guest.name].sort());
    await markNote(post, id, guest, '👍');
    expect(await marksOf(post.id)).toHaveLength(1);
    await expect(markNote(post, id, guest, '<b>')).rejects.toThrow();
    await expect(assignNote(post, id, anna, jan.id)).rejects.toThrow('nie ma dostępu');
    await assignNote(post, id, anna, null);
    expect((await listNotes(post.id))[0].assigned_to).toBeNull();
    await resolveNote(post, id, true);
    expect((await waitingFor(guest)).notes).toEqual([]);
  });
  it('are answered from a letter, by its reader only and as long as they have access', async () => {
    await giveAccess(anna, post, guest, 'comment');
    const { added: id } = await addNote(post, anna, 'Co myślisz?', null, { others: [guest.id] });
    const key = `${id}-${guest.id}-${sign(`note:${id}:${guest.id}`).slice(0, 24)}`;
    expect((await letters(guest)).at(-1)!.body).toContain(`/pressa/reply/${key}`);
    expect((await noteBehind(key))?.user.id).toBe(guest.id);
    expect(await noteBehind(key.replace(`-${guest.id}-`, `-${jan.id}-`))).toBeUndefined();
    const references = `<note-${key}-aabbccddeeff@example.com>`;
    expect(await answerByMail({ from: jan.email, references, text: 'Podszywam się' })).toBe(false);
    expect(await answerByMail({ from: guest.email.toUpperCase(), references, text: 'Zgoda.' })).toBe(true);
    expect((await listNotes(post.id)).map((note) => [note.author, note.content, note.parent_id])).toEqual([
      [anna.name, 'Co myślisz?', null],
      [guest.name, 'Zgoda.', id],
    ]);
    await takeAccess(anna, post, guest.id);
    expect([await noteBehind(key), await answerByMail({ from: guest.email, references, text: 'Jeszcze raz' })]).toEqual([undefined, false]);
  });
});

describe('links for people without an account', () => {
  it('open with a password, which the key alone does not replace', async () => {
    await expect(shareEntry(anna, post, 7, { password: '123' })).rejects.toThrow('6 znaków');
    const token = (await shareEntry(anna, post, 7, { password: 'tajne-haslo', role: 'comment' })).url.split('/').pop()!;
    expect([await needsPassword(token), await sharedEntry(token), await sharedEntry(`${token}.x`), await opensLink(token, 'zle')]).toEqual([
      true,
      undefined,
      undefined,
      false,
    ]);
    expect(await opensLink(token, 'tajne-haslo')).toBe(true);
    expect(await sharedEntry(await keepsake(token))).toMatchObject({ id: post.id, shareRole: 'comment' });
    for (let turn = 0; turn < 10; turn++) await opensLink(token, 'zle');
    await expect(opensLink(token, 'tajne-haslo')).rejects.toThrow('kwadrans');
    const open = (await shareEntry(anna, post, 7)).url.split('/').pop()!;
    expect([await needsPassword(open), (await sharedEntry(await keepsake(open)))?.shareRole]).toEqual([false, 'read']);
    expect((await get('SELECT password FROM {share_links} WHERE password IS NOT NULL'))!.password).not.toContain('tajne');
  });
});

it('an assistant proposes changes, which wait for a person', async () => {
  const { suggestChange } = await import('../src/core/service.ts');
  const access = { user: guest, writes: true, via: 'test', address: '127.0.0.1' };
  await expect(suggestChange(access, 'post', post.id, { find: 'Pierwsze' })).rejects.toThrow();
  await giveAccess(anna, post, guest, 'suggest');
  await savePost({ content: '<p>Cena <strong>100 & 200</strong> zł, zł.</p>' }, post.id, anna.id);
  const { suggestion } = await suggestChange(access, 'post', post.id, { find: '100 & 200', replace: '<300>', why: 'Nowy cennik' });
  const saved = (await findPost(post.id))!;
  expect([saved.content, saved.working]).toEqual([
    '<p>Cena <strong>100 &amp; 200</strong> zł, zł.</p>',
    expect.stringMatching(
      new RegExp(
        `<strong><del data-suggest="removed:${suggestion}" data-by="Asystent AI \\(${guest.name}\\)" data-at="[^"]+">100 &amp; 200</del><ins data-suggest="added:${suggestion}"[^>]*>&lt;300&gt;</ins></strong>`,
      ),
    ),
  ]);
  expect((await listNotes(post.id))[0]).toMatchObject({ suggestion, content: 'Nowy cennik' });
  for (const find of ['zł', 'nie ma', '100 & 200', ' ']) await expect(suggestChange(access, 'post', post.id, { find })).rejects.toThrow();
});
