import { createDocument } from '@tiptap/core';
import type { Schema } from '@tiptap/pm/model';
import { prosemirrorToYXmlFragment } from '@tiptap/y-tiptap';
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { at } from '../base';
import { t } from '../t';

interface Answer {
  epoch: number;
  seq: number;
  version: number;
  saved: number;
  outside: boolean;
  unsaved: { by: string; at: string } | null;
  updates: string[];
  people: { client: string; id: number; name: string; state: string }[];
  stored: { title: string; html: string } | null;
  error?: string;
}
export interface Left {
  base: string;
  html: string;
  forget(): void;
}
export interface Live {
  doc: Y.Doc;
  awareness: Awareness;
  me: { name: string; color: string };
  /** Whether somebody else has the document open now. */
  others(): string[];
  /** Everybody here, under the numbers of their windows. */
  here(): { client: string; name: string }[];
  onPeople(run: () => void): void;
  /** Called in one of the windows when the entry was saved in another way, while words written here still wait. */
  onOutside(run: () => Promise<void>): void;
  /** Sends what is left and tells which state the text comes from; empty when the connection is gone. */
  flush(): Promise<string>;
  onChange(run: (what: { remote: boolean; saved: boolean; waiting: boolean; offline: boolean }) => void): void;
  /** Called when the document has to be loaded again; `own` tells that this window holds words nobody else has. */
  onReset(run: (own: boolean) => void): void;
  unsaved: { by: string; at: string } | null;
  /** Texts written here without a connection, whose common document is gone. */
  left: Left[];
  /** Gives the way to read the text as HTML, kept beside changes that could not be sent. */
  onRead(run: () => string): void;
  drop(): Promise<void>;
}
export const FIELD = 'text';
const encode = (data: Uint8Array): string => {
  let text = '';
  for (let index = 0; index < data.length; index += 0x8000) text += String.fromCharCode(...data.subarray(index, index + 0x8000));
  return btoa(text);
};
const decode = (text: string): Uint8Array => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
const COLORS = ['#b3261e', '#0b6644', '#7a4b00', '#6b3fa0', '#0b6b7a', '#a12b6b', '#2145d6', '#4d6100'];

/** Joins the document of an entry. Returns null when that is not possible, and the editor then works alone as before. */
export async function openLive(
  post: string,
  build: string,
  me: { id: number; name: string; photo?: string },
  schema: Schema,
  html: string,
  { edits = true, refused = () => undefined }: { edits?: boolean; refused?: (reason: string) => void } = {},
): Promise<Live | null> {
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  const client = String(doc.clientID);
  // Each window keeps its own words, because two of them may be without a connection at once.
  const places = `pressa:live:${me.id}:${location.pathname}:`;
  const place = `${places}${client}`;
  let base = html;
  const person = { id: me.id, name: me.name, color: COLORS[me.id % COLORS.length], photo: me.photo ?? '' };
  awareness.setLocalStateField('user', person);
  let [epoch, after, version, saved] = [0, 0, 0, 0];
  let waiting: Uint8Array[] = [];
  let moved = true;
  let offline = false;
  let back = false;
  let stopped = false;
  let timer = 0;
  let going: Promise<void> | null = null;
  let here: Answer['people'] = [];
  let met: () => void = () => undefined;
  let joinOutside: () => Promise<void> = async () => undefined;
  let joining = false;
  const listeners: Parameters<Live['onChange']>[0][] = [];
  let reset: (own: boolean) => void = () => undefined;
  const tell = (remote = false): void =>
    listeners.forEach((run) => run({ remote, saved: after <= saved && !waiting.length, waiting: waiting.length > 0, offline }));

  async function talk(message: object): Promise<Answer> {
    const body = new FormData();
    body.set('post', post);
    body.set('message', JSON.stringify({ epoch, after, client, build, ...message }));
    const response = await fetch(at('/admin/api/live'), { method: 'POST', body });
    if (response.redirected) throw new Error();
    const answer = (await response.json()) as Answer;
    if (!response.ok) throw Object.assign(new Error(answer.error), { refused: response.status < 500 });
    return answer;
  }
  const take = (answer: Answer): void => {
    for (const change of answer.updates) Y.applyUpdate(doc, decode(change), 'remote');
    [after, version, saved] = [answer.seq, answer.version, answer.saved];
    here = answer.people;
    const present = new Set(answer.people.map((item) => Number(item.client)));
    const gone = [...awareness.getStates().keys()].filter((id) => id !== doc.clientID && !present.has(id));
    if (gone.length) removeAwarenessStates(awareness, gone, 'remote');
    for (const { state } of answer.people)
      if (state)
        try {
          applyAwarenessUpdate(awareness, decode(state), 'remote');
        } catch {
          /* the mark of a person is not worth an error */
        }
    met();
    // One window is enough to bring in what came from outside: the one with the lowest number.
    const first = Math.min(doc.clientID, ...here.map((item) => Number(item.client))) === doc.clientID;
    if (answer.outside && edits && first && !joining) {
      joining = true;
      setTimeout(
        () =>
          void joinOutside()
            .catch(() => undefined)
            .finally(() => {
              setTimeout(() => {
                joining = false;
              }, 5000);
            }),
        0,
      );
    }
  };

  let first: Answer;
  try {
    first = await talk({});
    epoch = first.epoch;
    if (!first.seq) {
      // The page may be older than the entry, so the text comes from the server together with its version.
      if (!first.stored) throw new Error();
      base = first.stored.html;
      const start = new Y.Doc();
      prosemirrorToYXmlFragment(createDocument(base, schema), start.getXmlFragment(FIELD));
      start.getText('title').insert(0, first.stored.title);
      first = await talk({ update: encode(Y.encodeStateAsUpdate(start)), seed: true, from: first.version });
      start.destroy();
      if (!first.seq || first.epoch !== epoch) throw new Error();
    }
    take(first);
  } catch (error) {
    if ((error as { refused?: boolean }).refused && (error as Error).message) refused((error as Error).message);
    awareness.destroy();
    doc.destroy();
    return null;
  }

  // Words written without a connection wait in this browser until the same document is open again.
  const adopted: string[] = [];
  const left: Left[] = [];
  let read = (): string => base;
  try {
    for (const name of Object.keys(localStorage).filter((item) => item.startsWith(places))) {
      const kept = JSON.parse(localStorage.getItem(name) ?? 'null') as { epoch: number; change: string; base: string; html: string } | null;
      if (kept?.epoch === epoch) {
        const change = decode(kept.change);
        waiting.push(change);
        Y.applyUpdate(doc, change, 'remote');
        adopted.push(name);
      } else if (kept?.html && kept.html !== kept.base)
        left.push({ base: kept.base, html: kept.html, forget: () => localStorage.removeItem(name) });
      else localStorage.removeItem(name);
    }
  } catch {
    /* storage is disabled */
  }
  const keep = (): void => {
    try {
      if (waiting.length)
        return localStorage.setItem(place, JSON.stringify({ epoch, change: encode(Y.mergeUpdates(waiting)), base, html: read() }));
      for (const name of [place, ...adopted.splice(0)]) localStorage.removeItem(name);
    } catch {
      /* storage is full or disabled */
    }
  };

  async function send(): Promise<void> {
    const sending = waiting;
    const state = moved ? encode(encodeAwarenessUpdate(awareness, [doc.clientID])) : undefined;
    moved = false;
    try {
      const answer = await talk({
        ...(sending.length ? { update: encode(Y.mergeUpdates(sending)) } : {}),
        ...(state ? { state } : {}),
        ...(back ? { back } : {}),
      });
      back = false;
      offline = false;
      if (answer.epoch !== epoch) {
        stopped = true;
        reset(waiting.length > 0 || after > saved);
        return;
      }
      waiting = waiting.slice(sending.length);
      const news = answer.updates.length > (sending.length ? 1 : 0);
      take(answer);
      keep();
      tell(news);
    } catch (error) {
      moved = true;
      if ((error as { refused?: boolean }).refused) {
        stopped = true;
        offline = true;
        keep();
        tell();
        refused((error as Error).message);
        throw error;
      }
      offline = true;
      keep();
      tell();
    }
  }
  const beat = (): Promise<void> =>
    (going ??= send()
      .catch(() => undefined)
      .finally(() => {
        going = null;
      }));
  const rest = (): number => (offline ? 3000 : waiting.length ? 300 : document.hidden ? 15_000 : here.length ? 1000 : 4000);
  const plan = (wait: number): void => {
    clearTimeout(timer);
    if (!stopped)
      timer = window.setTimeout(async () => {
        await beat();
        plan(rest());
      }, wait);
  };
  doc.on('update', (change: Uint8Array, origin: unknown) => {
    if (origin === 'remote') return;
    waiting.push(change);
    tell();
    if (!going && !offline) plan(300);
  });
  awareness.on('update', ({ added, updated }: { added: number[]; updated: number[] }, origin: unknown) => {
    if (origin !== 'remote' && [...added, ...updated].includes(doc.clientID)) {
      moved = true;
      if (here.length && !going && !offline) plan(300);
    }
  });
  document.addEventListener('visibilitychange', () => plan(0));
  addEventListener('online', () => plan(0));
  addEventListener('pagehide', () => {
    if (stopped) return;
    keep();
    const data = new FormData();
    data.set('post', post);
    data.set(
      'message',
      JSON.stringify({ epoch, after, client, build, leave: true, ...(waiting.length ? { update: encode(Y.mergeUpdates(waiting)) } : {}) }),
    );
    navigator.sendBeacon(at('/admin/api/live'), data);
  });
  addEventListener('pageshow', (event) => {
    if (event.persisted) {
      back = moved = true;
      plan(0);
    }
  });
  plan(0);
  return {
    doc,
    awareness,
    me: person,
    unsaved: first.unsaved,
    left,
    onRead(run) {
      read = run;
    },
    others: () => here.map((item) => item.name),
    here: () => here,
    onPeople(run) {
      met = run;
    },
    onOutside(run) {
      joinOutside = run;
    },
    async flush() {
      await going;
      if (!stopped) await beat();
      // The state is named also without a connection to the document, so the save knows where the text began.
      return waiting.length && !stopped ? '' : `${epoch}:${after}:${version}`;
    },
    onChange(run) {
      listeners.push(run);
    },
    onReset(run) {
      reset = run;
    },
    async drop() {
      const body = new FormData();
      body.set('post', post);
      body.set('action', 'drop');
      stopped = true;
      clearTimeout(timer);
      waiting = [];
      keep();
      await fetch(at('/admin/api/live'), { method: 'POST', body });
      location.reload();
    },
  };
}

/** Mark of another person in the text: a line with the name above it. */
export function caret(user: Record<string, any>): HTMLElement {
  const color = /^#[0-9a-f]{6}$/i.test(String(user.color)) ? String(user.color) : '#2145d6';
  const mark = Object.assign(document.createElement('span'), { className: 'live-caret' });
  mark.style.setProperty('--person', color);
  mark.append(Object.assign(document.createElement('span'), { className: 'live-name', textContent: String(user.name ?? '').slice(0, 60) }));
  return mark;
}
export const marked = (user: Record<string, any>): Record<string, string> => ({
  class: 'live-selection',
  style: `--person: ${/^#[0-9a-f]{6}$/i.test(String(user.color)) ? user.color : '#2145d6'}`,
});

/** The text of this window joined with an entry that was saved in another way, for example by an assistant or an import. */
export async function ownText(
  post: string,
  epoch: string,
  mine: string,
): Promise<{ html: string; title: string; baseTitle: string; version: number } | null> {
  const body = new FormData();
  for (const [name, value] of Object.entries({ post, action: 'outside', epoch, mine })) body.set(name, value);
  const response = await fetch(at('/admin/api/live'), { method: 'POST', body });
  return response.ok ? response.json() : null;
}
/** Says that the document now holds the version saved in another way. */
export async function tellJoined(post: string, epoch: string, version: number): Promise<void> {
  const body = new FormData();
  for (const [name, value] of Object.entries({ post, action: 'joined', epoch, version: String(version) })) body.set(name, value);
  await fetch(at('/admin/api/live'), { method: 'POST', body });
}
/** Keeps the present state in the history: under a name, or by itself once in a while. */
export async function sendMoment(post: string, title: string, html: string, name = ''): Promise<boolean> {
  const body = new FormData();
  for (const [key, value] of Object.entries({ post, action: 'moment', title, html, name })) body.set(key, value);
  const response = await fetch(at('/admin/api/live'), { method: 'POST', body }).catch(() => null);
  return !!response?.ok && !!((await response.json()) as { kept: boolean }).kept;
}
/** Joins a text written apart with what others did in the meantime; where both changed the same part, both stay. */
export async function joinHtml(post: string, base: string, mine: string, theirs: string): Promise<string> {
  const body = new FormData();
  for (const [name, value] of Object.entries({ post, action: 'merge', base, mine, theirs })) body.set(name, value);
  const response = await fetch(at('/admin/api/live'), { method: 'POST', body });
  if (!response.ok) throw new Error(t('Nie udało się połączyć zmian. Sprawdź połączenie i spróbuj ponownie.'));
  return ((await response.json()) as { html: string }).html;
}

/** Keeps a plain field the same for everybody. Only the changed part is sent, so two people can type in it at once. */
export function shareText(doc: Y.Doc, name: string, field: HTMLTextAreaElement | HTMLInputElement, changed: () => void): void {
  const shared = doc.getText(name);
  field.value = shared.toString();
  field.addEventListener('input', (event) => {
    // The form counts this field among its own; here it is a part of the common document.
    event.stopPropagation();
    const [before, now] = [shared.toString(), field.value];
    let from = 0;
    while (from < before.length && from < now.length && before[from] === now[from]) from++;
    let end = 0;
    while (end < before.length - from && end < now.length - from && before[before.length - 1 - end] === now[now.length - 1 - end]) end++;
    doc.transact(() => {
      shared.delete(from, before.length - from - end);
      shared.insert(from, now.slice(from, now.length - end));
    });
    changed();
  });
  shared.observe((event, transaction) => {
    if (transaction.local) return;
    let [start, stop, index] = [field.selectionStart ?? 0, field.selectionEnd ?? 0, 0];
    for (const part of event.delta) {
      if (part.retain) index += part.retain;
      const added = typeof part.insert === 'string' ? part.insert.length : 0;
      if (added) {
        if (index < start || (index === start && document.activeElement !== field)) start += added;
        if (index < stop) stop += added;
        index += added;
      }
      if (part.delete) {
        start -= Math.min(part.delete, Math.max(0, start - index));
        stop -= Math.min(part.delete, Math.max(0, stop - index));
      }
    }
    field.value = shared.toString();
    if (document.activeElement === field) field.setSelectionRange(start, Math.max(start, stop));
    changed();
  });
}
