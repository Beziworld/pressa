import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { count, run } from '../src/core/db.ts';
import { reconcile } from '../src/core/editing.ts';
import { BUILD, dropLive, exchange, savedLive, sourceOf, textVersion, type Answer } from '../src/core/live.ts';
import { findPost, savePost, trashPost, type Post } from '../src/core/posts.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const encode = (data: Uint8Array): string => Buffer.from(data).toString('base64');
let anna: User;
let jan: User;
let post: Post;
/** A browser without a screen: it keeps a document, sends what is new and takes what others did. */
class Browser {
  doc = new Y.Doc();
  epoch = 0;
  after = 0;
  version = 0;
  waiting: Uint8Array[] = [];
  user: User;
  constructor(user: User) {
    this.user = user;
    this.doc.on('update', (change: Uint8Array, origin: unknown) => {
      if (origin !== 'remote') this.waiting.push(change);
    });
  }
  get text(): string {
    return this.doc.getText('text').toString();
  }
  async open(text?: string): Promise<Answer> {
    let answer = await exchange(this.user, post.id, { client: String(this.doc.clientID), build: BUILD });
    this.epoch = answer.epoch;
    if (!answer.seq) {
      const seed = new Y.Doc();
      seed.getText('text').insert(0, text ?? answer.stored!.html.replace(/<[^>]+>/g, ''));
      answer = await exchange(this.user, post.id, {
        epoch: this.epoch,
        after: 0,
        client: String(this.doc.clientID),
        update: encode(Y.encodeStateAsUpdate(seed)),
        seed: true,
        from: answer.version,
      });
    }
    return this.take(answer);
  }
  take(answer: Answer): Answer {
    for (const change of answer.updates) Y.applyUpdate(this.doc, Buffer.from(change, 'base64'), 'remote');
    this.after = answer.seq;
    this.version = answer.version;
    return answer;
  }
  async sync(): Promise<Answer> {
    const sending = this.waiting;
    this.waiting = [];
    const answer = await exchange(this.user, post.id, {
      epoch: this.epoch,
      after: this.after,
      client: String(this.doc.clientID),
      ...(sending.length ? { update: encode(Y.mergeUpdates(sending)) } : {}),
    });
    return answer.epoch === this.epoch ? this.take(answer) : answer;
  }
  type(at: number, text: string): void {
    this.doc.getText('text').insert(at, text);
  }
  source = () => sourceOf(`${this.epoch}:${this.after}:${this.version}`)!;
}
beforeEach(async () => {
  await freshSite();
  anna = await account('anna', 'editor');
  jan = await account('jan', 'editor');
  post = await savePost({ type: 'post', title: 'T', content: '<p>start</p>' }, undefined, anna.id);
});

describe('writing together', () => {
  it('starts from one text, also when two people open it at the same moment', async () => {
    const [a, b] = [new Browser(anna), new Browser(jan)];
    await Promise.all([a.open(), b.open()]);
    await Promise.all([a.sync(), b.sync()]);
    expect([a.text, b.text]).toEqual(['start', 'start']);
  });
  it('opens for many people at once, again and again', async () => {
    for (let round = 0; round < 12; round++) {
      const entry = await savePost({ type: 'post', title: `R${round}`, content: '<p>x</p>' }, undefined, anna.id);
      const answers = await Promise.all(
        Array.from({ length: 6 }, (_, index) => exchange(index % 2 ? jan : anna, entry.id, { client: String(index + 1) })),
      );
      expect(new Set(answers.map((answer) => answer.epoch)).size).toBe(1);
    }
  });
  it('keeps the words of both inside of one sentence', async () => {
    const [a, b] = [new Browser(anna), new Browser(jan)];
    await a.open();
    await b.open();
    a.type(0, 'good ');
    b.type(5, ' now');
    await a.sync();
    await b.sync();
    await a.sync();
    expect([a.text, b.text]).toEqual(['good start now', 'good start now']);
  });
  it('ends with the same text for everybody after any order of changes, losses of connection and packing', async () => {
    const people = [new Browser(anna), new Browser(jan), new Browser(anna)];
    for (const person of people) await person.open();
    let seed = 11;
    const random = (limit: number): number => (seed = (seed * 48271) % 2147483647) % limit;
    const marks: string[] = [];
    for (let round = 0; round < 400; round++) {
      const person = people[random(3)];
      if (random(5) === 0 && person.text.length > 3) {
        const at = random(person.text.length - 1);
        if (!/[<>]/.test(person.text.slice(at, at + 1))) person.doc.getText('text').delete(at, 1);
      } else {
        marks.push(`<${round}>`);
        person.type(random(2) ? 0 : person.text.length, `<${round}>`);
      }
      if (random(3)) await person.sync();
    }
    for (let round = 0; round < 2; round++) for (const person of people) await person.sync();
    expect(new Set(people.map((person) => person.text)).size).toBe(1);
    const late = new Browser(jan);
    await late.open();
    expect(late.text).toBe(people[0].text);
    expect(await count('SELECT COUNT(*) FROM {live_updates}')).toBeLessThanOrEqual(151);
  }, 30_000);
  it('survives several people sending at once', async () => {
    const people = Array.from({ length: 5 }, (_, index) => new Browser(index % 2 ? jan : anna));
    for (const person of people) await person.open();
    for (let round = 0; round < 6; round++) {
      people.forEach((person, index) => person.type(0, `[${round}${index}]`));
      await Promise.all(people.map((person) => person.sync()));
    }
    for (const person of people) await person.sync();
    expect(new Set(people.map((person) => person.text)).size).toBe(1);
    for (let round = 0; round < 6; round++) for (let index = 0; index < 5; index++) expect(people[0].text).toContain(`[${round}${index}]`);
  });
  it('refuses nonsense, foreign versions of the editor and words for an old document', async () => {
    const a = new Browser(anna);
    await a.open();
    await expect(exchange(anna, post.id, { epoch: a.epoch, after: 1, update: 'bm9uc2Vuc2UgdGhhdCBpcyBubyBjaGFuZ2U=' })).rejects.toThrow(
      'Nieprawidłowe',
    );
    await expect(exchange(anna, post.id, { build: '0.0.1' })).rejects.toThrow('nowszą wersję');
    a.type(0, 'x');
    await exchange(anna, post.id, { epoch: a.epoch - 1, after: 1, update: encode(Y.mergeUpdates(a.waiting)) });
    const b = new Browser(jan);
    await b.open();
    expect(b.text).toBe('start');
  });
  it('shows who is here, and only their own window can take the mark away', async () => {
    const [a, b] = [new Browser(anna), new Browser(jan)];
    await a.open();
    await b.open();
    await exchange(jan, post.id, { epoch: b.epoch, after: 1, client: String(b.doc.clientID), state: 'abc' });
    expect((await a.sync()).people).toEqual([{ client: String(b.doc.clientID), id: jan.id, name: 'jan', state: 'abc' }]);
    await exchange(anna, post.id, { epoch: a.epoch, after: 1, client: String(b.doc.clientID), leave: true });
    expect((await a.sync()).people).toHaveLength(1);
    await exchange(jan, post.id, { epoch: b.epoch, after: 1, client: String(b.doc.clientID), leave: true });
    expect((await a.sync()).people).toHaveLength(0);
  });
});

describe('saving a common text', () => {
  const save = async (person: Browser, seen: number, content = person.text): Promise<Post> => {
    const now = (await findPost(post.id))!;
    const text = await textVersion(now, person.source());
    const saved = await savePost(
      await reconcile({ title: 'T', content: `<p>${content}</p>` }, now, seen, { text }),
      post.id,
      person.user.id,
      now.version,
    );
    await savedLive(saved, person.source(), text !== now.version);
    return saved;
  };
  it('never asks people who wrote together, whoever saves and whenever', async () => {
    const [a, b] = [new Browser(anna), new Browser(jan)];
    await a.open();
    await b.open();
    a.type(5, ' A');
    await a.sync();
    await save(a, 1);
    await b.sync();
    b.type(7, ' B');
    await b.sync();
    expect((await b.sync()).unsaved).toMatchObject({ by: 'jan' });
    expect(await save(b, 1)).toMatchObject({ content: '<p>start A B</p>', version: 3 });
    expect((await a.sync()).unsaved).toBeNull();
  });
  it('protects a text saved in another way and starts the document again', async () => {
    const [a, b] = [new Browser(anna), new Browser(jan)];
    await a.open();
    await b.open();
    a.type(5, ' together');
    await a.sync();
    await savePost({ content: '<p>start</p><p>from the API</p>' }, post.id, jan.id);
    expect((await a.sync()).outside).toBe(true);
    expect((await save(a, 1)).content).toBe('<p>start together</p><p>from the API</p>');
    expect((await b.sync()).epoch).toBe(b.epoch + 1);
  });
  it('loads the stored text again when nothing written together would be lost, and otherwise waits', async () => {
    const a = new Browser(anna);
    await a.open();
    await savePost({ content: '<p>new</p>' }, post.id, jan.id);
    expect((await a.sync()).epoch).toBe(a.epoch + 1);
    const b = new Browser(jan);
    await b.open('new');
    b.type(0, 'my ');
    await b.sync();
    await savePost({ content: '<p>newer</p>' }, post.id, anna.id);
    expect((await b.sync()).epoch).toBe(b.epoch);
    await dropLive((await findPost(post.id))!);
    expect((await b.sync()).epoch).toBe(b.epoch + 1);
  });
  it('never starts from a page older than the entry', async () => {
    const first = await exchange(anna, post.id, {});
    const seed = new Y.Doc();
    seed.getText('text').insert(0, 'old page');
    await savePost({ content: '<p>newer</p>' }, post.id, jan.id);
    expect(
      (await exchange(anna, post.id, { epoch: first.epoch, update: encode(Y.encodeStateAsUpdate(seed)), seed: true, from: first.version }))
        .seq,
    ).toBe(0);
    const b = new Browser(jan);
    await b.open();
    expect(b.text).toBe('newer');
  });
  it('keeps words that came while somebody was joining the text with a change from outside', async () => {
    const [a, b] = [new Browser(anna), new Browser(jan)];
    await a.open();
    await b.open();
    a.type(5, ' together');
    await a.sync();
    await b.sync();
    await savePost({ content: '<p>start</p><p>API</p>' }, post.id, jan.id);
    b.type(0, 'late ');
    await b.sync();
    await save(a, 1);
    const later = await a.sync();
    expect(later.epoch).toBe(a.epoch);
    expect(a.text).toBe('late start together');
    // The paragraph now differs from the saved one, so a person decides; nothing disappears before that.
    await expect(save(a, 1)).rejects.toMatchObject({
      items: [{ mine: 'late start together', theirs: expect.stringMatching(/^start together\s*API$/) }],
    });
    expect((await findPost(post.id))!.content).toBe('<p>start together</p><p>API</p>');
  });
  it('forgets its history when everybody has left and nothing waits', async () => {
    const a = new Browser(anna);
    await a.open();
    a.type(0, 'x');
    await a.sync();
    await run('DELETE FROM {live_people}');
    const b = new Browser(jan);
    await b.open();
    expect(b.epoch).toBe(a.epoch);
    await b.sync();
    await save(b, 1);
    await run('DELETE FROM {live_people}');
    const c = new Browser(jan);
    await c.open();
    expect(c.epoch).toBe(a.epoch + 1);
    expect(c.text).toBe('xstart');
  });
  it('takes the document away together with the entry', async () => {
    await new Browser(anna).open();
    await trashPost(post.id);
    await run('DELETE FROM {posts} WHERE id = ?', post.id);
    expect(await count('SELECT COUNT(*) FROM {live_updates}')).toBe(0);
  });
});
