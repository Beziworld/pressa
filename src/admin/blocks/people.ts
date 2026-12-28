import type { Editor } from '@tiptap/core';
import type { Awareness } from 'y-protocols/awareness';
import { t } from '../t';

interface Person {
  client: number;
  id: number;
  name: string;
  color: string;
  photo: string;
  top: [number, number] | null;
}
const MUTED = 'pressa:quiet';
const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]>,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/** People in the document: their pictures, the way to the place where they write, following their view, and news for those who listen. */
export function startPeople(
  editor: Editor,
  awareness: Awareness,
  names: () => { client: string; name: string }[],
  {
    box,
    scroller,
    mount,
    toast,
  }: { box: HTMLElement; scroller: HTMLElement; mount: HTMLElement; toast: (text: string, ok?: boolean) => void },
): { quiet(): boolean; turn(): void; changed(): void } {
  const said = document.body.appendChild(Object.assign(document.createElement('p'), { className: 'sr-only' }));
  said.setAttribute('role', 'status');
  const bar = el('div', { className: 'ed-following', hidden: true });
  document.body.append(bar);
  let quiet = false;
  try {
    quiet = localStorage.getItem(MUTED) === '1';
  } catch {
    /* storage is disabled */
  }
  let followed: number | null = null;
  let known: Map<number, string> | null = null;
  const queue: string[] = [];
  let timer = 0;
  /** Messages come one after another, so a screen reader has the time to say each of them. */
  const speak = (text: string): void => {
    if (quiet) return;
    if (queue.at(-1) !== text) queue.push(text);
    if (queue.length > 4) queue.shift();
    if (!timer)
      timer = window.setInterval(() => {
        const next = queue.shift();
        if (!next) {
          clearInterval(timer);
          timer = 0;
          return;
        }
        said.textContent = next;
      }, 1500);
  };
  const people = (): Person[] => {
    // The name comes from the server, so nobody can sit here under the name of another person.
    const present = new Map(names().map((item) => [Number(item.client), item.name]));
    return [...awareness.getStates()]
      .filter(([client]) => client !== awareness.clientID && present.has(client))
      .map(([client, state]) => {
        const user = (state.user ?? {}) as Record<string, unknown>;
        const top =
          Array.isArray(state.top) && state.top.every((item: unknown) => typeof item === 'number') ? (state.top as [number, number]) : null;
        return {
          client,
          id: Number(user.id) || 0,
          name: present.get(client)!,
          color: /^#[0-9a-f]{6}$/i.test(String(user.color)) ? String(user.color) : '#2145d6',
          photo: /^\/(?!\/)[\w./-]+$/.test(String(user.photo ?? '')) ? String(user.photo) : '',
          top,
        };
      });
  };
  const blocks = (): HTMLElement[] =>
    [...(mount.querySelector('.ProseMirror')?.children ?? [])].filter(
      (node): node is HTMLElement => node instanceof HTMLElement && node.offsetHeight > 0,
    );
  function caretOf(name: string, color: string): HTMLElement | null {
    return (
      [...mount.querySelectorAll<HTMLElement>('.live-caret')].find(
        (mark) => mark.textContent === name && mark.style.getPropertyValue('--person') === color,
      ) ?? null
    );
  }
  function show(person: Person): void {
    if (!person.top) return;
    const block = blocks()[person.top[0]];
    if (!block) return;
    const base = scroller.getBoundingClientRect().top;
    scroller.scrollTo({
      top: scroller.scrollTop + block.getBoundingClientRect().top - base + block.offsetHeight * person.top[1],
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }
  const stop = (): void => {
    followed = null;
    bar.hidden = true;
    draw();
  };
  function follow(person: Person): void {
    followed = person.client;
    const end = el('button', { type: 'button', className: 'plain', textContent: t('Przestań'), onclick: stop });
    bar.style.setProperty('--person', person.color);
    bar.replaceChildren(t('Widzisz to, co pokazuje {name}.', { name: person.name }), end);
    bar.hidden = false;
    show(person);
    draw();
  }
  let drawn = '';
  function draw(): void {
    const all = people();
    const now = new Map(all.map((person) => [person.client, person.name]));
    if (known) {
      for (const [client, name] of now) if (!known.has(client)) speak(t('{name} dołącza do dokumentu.', { name }));
      for (const [client, name] of known) if (!now.has(client)) speak(t('{name} wychodzi z dokumentu.', { name }));
    }
    known = now;
    if (followed !== null && !now.has(followed)) {
      followed = null;
      bar.hidden = true;
    }
    const mark = JSON.stringify([all.map(({ client, name, photo }) => [client, name, photo]), followed]);
    if (mark === drawn) return;
    drawn = mark;
    const face = (person: Person): HTMLElement => {
      const picture = el(
        'summary',
        { className: 'ed-face', title: person.name },
        ...(person.photo ? [Object.assign(new Image(), { src: person.photo, alt: '' })] : [initials(person.name)]),
      );
      picture.style.setProperty('--person', person.color);
      picture.setAttribute('aria-label', person.name);
      const menu = el(
        'details',
        { className: 'ed-person drop' },
        picture,
        el(
          'div',
          { className: 'ed-person-menu' },
          el('b', { textContent: person.name }),
          el('button', {
            type: 'button',
            textContent: t('Pokaż, gdzie pisze'),
            onclick: () => {
              menu.open = false;
              const place = caretOf(person.name, person.color);
              if (place) place.scrollIntoView({ block: 'center' });
              else {
                const fresh = people().find((item) => item.client === person.client);
                if (fresh?.top) show(fresh);
                else toast(t('Ta osoba jeszcze nic nie zaznaczyła.'));
              }
            },
          }),
          el('button', {
            type: 'button',
            textContent: followed === person.client ? t('Przestań śledzić') : t('Śledź jej widok'),
            onclick: () => {
              menu.open = false;
              if (followed === person.client) stop();
              else {
                const fresh = people().find((item) => item.client === person.client);
                if (fresh) follow(fresh);
              }
            },
          }),
        ),
      );
      return menu;
    };
    box.replaceChildren(
      ...all.slice(0, 6).map(face),
      ...(all.length > 6
        ? [
            el('span', {
              className: 'ed-face more',
              textContent: `+${all.length - 6}`,
              title: all
                .slice(6)
                .map((person) => person.name)
                .join(', '),
            }),
          ]
        : []),
    );
  }
  let last = '';
  let pending = 0;
  scroller.addEventListener(
    'scroll',
    () => {
      clearTimeout(pending);
      pending = window.setTimeout(() => {
        const base = scroller.getBoundingClientRect().top;
        const list = blocks();
        const index = list.findIndex((block) => block.getBoundingClientRect().bottom > base + 1);
        if (index < 0) return;
        const box_ = list[index].getBoundingClientRect();
        const top: [number, number] = [index, Math.round(Math.max(0, (base - box_.top) / box_.height) * 100) / 100];
        if (JSON.stringify(top) !== last) {
          last = JSON.stringify(top);
          awareness.setLocalStateField('top', top);
        }
      }, 250);
    },
    { passive: true },
  );
  // Whoever starts to move or write on their own no longer follows anybody.
  for (const name of ['wheel', 'touchmove', 'keydown'])
    scroller.addEventListener(
      name,
      () => {
        if (followed !== null) stop();
      },
      { passive: true },
    );
  awareness.on('change', ({ updated }: { updated: number[] }) => {
    draw();
    if (followed !== null && updated.includes(followed)) {
      const person = people().find((item) => item.client === followed);
      if (person) show(person);
    }
  });
  let told = 0;
  editor.on('transaction', ({ transaction, editor: { state } }) => {
    if (quiet || !transaction.docChanged || !transaction.getMeta('y-sync$') || Date.now() - told < 6000) return;
    const start = transaction.before.content.findDiffStart(state.doc.content);
    if (start === null) return;
    told = Date.now();
    const block = state.doc.resolve(Math.min(start, state.doc.content.size)).parent;
    const words = block.isTextblock ? block.textContent.trim().slice(0, 80) : '';
    const all = people();
    const who = all.length === 1 ? all[0].name : t('Ktoś');
    speak(words ? t('{name} zmienia: {words}', { name: who, words }) : t('{name} zmienia dokument.', { name: who }));
  });
  draw();
  return {
    quiet: () => quiet,
    changed: draw,
    turn() {
      quiet = !quiet;
      queue.length = 0;
      try {
        localStorage.setItem(MUTED, quiet ? '1' : '0');
      } catch {
        /* storage is disabled */
      }
      toast(quiet ? t('Nie zapowiadamy zmian innych osób.') : t('Czytnik ekranu usłyszy, kto dołącza i co zmienia.'), true);
    },
  };
}
