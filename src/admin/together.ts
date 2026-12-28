import { at } from './base';
import { t } from './t';

interface Item {
  key: string;
  name: string;
  mine: string;
  theirs: string;
  text: boolean;
}
export interface Conflict {
  version: number;
  by: string;
  at: string;
  items: Item[];
}
export interface SaveResult {
  ok: boolean;
  text: string;
  url?: string;
  version?: number;
  merged?: boolean;
  conflict?: Conflict;
}
export interface Answers {
  version?: number;
  choices?: Record<string, string>;
}

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/** Shows both versions of every part changed by two people. Returns the choices, or null when the person goes back to writing. */
export function askAbout(conflict: Conflict): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    const who = conflict.by || t('Ktoś inny');
    const dialog = el('dialog', { className: 'conflict' });
    dialog.setAttribute('aria-labelledby', 'conflict-title');
    const parts = conflict.items.map((item, index) => {
      const option = (value: string, label: string, text?: string): HTMLLabelElement =>
        el(
          'label',
          {},
          el('input', { type: 'radio', name: `part-${index}`, value, required: true }),
          el(
            'span',
            {},
            el('b', { textContent: label }),
            ...(text === undefined ? [] : [el('span', { className: 'conflict-text', textContent: text })]),
          ),
        );
      return el(
        'fieldset',
        {},
        el('legend', { textContent: item.name }),
        option('mine', t('Twoja wersja'), item.mine),
        option('theirs', t('Wersja: {name}', { name: who }), item.theirs),
        ...(item.text ? [option('both', t('Zostaw obie, jedna pod drugą'))] : []),
      );
    });
    const form = el(
      'form',
      { method: 'dialog' },
      el('h2', { id: 'conflict-title', textContent: t('Te same fragmenty zmieniły dwie osoby') }),
      el('p', {
        textContent: t('{name} ma nowszą wersję z {date}. Resztę zmian połączymy sami. Nic nie zostało nadpisane.', {
          name: who,
          date: conflict.at,
        }),
      }),
      ...parts,
      el(
        'div',
        { className: 'inline' },
        el('button', { className: 'primary', value: 'save', textContent: t('Zapisz wybrane') }),
        el('button', { type: 'button', textContent: t('Wróć do pisania'), onclick: () => dialog.close() }),
      ),
    );
    dialog.append(form);
    let choices: Record<string, string> | null = null;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      event.stopPropagation();
      choices = Object.fromEntries(conflict.items.map((item, index) => [item.key, String(new FormData(form).get(`part-${index}`))]));
      dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(choices);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

const EVERY = 15_000;
/**
 * Tells the server that the entry is open here, keeps unsaved work there and shows who else is
 * writing. Everything goes in one small request, so it works on ordinary hosting as well.
 */
export function startTogether(
  desk: HTMLFormElement,
  toast: (text: string, ok?: boolean) => void,
): { pause(): Promise<void>; resume(dirty: boolean): void } {
  const people = desk.querySelector<HTMLElement>('[data-people]')!;
  const state = desk.querySelector<HTMLElement>('[data-state]')!;
  const version = desk.querySelector<HTMLInputElement>('[name=version]')!;
  // People who write together see each other's words anyway, so a save by one of them is no news.
  const live = !!desk.dataset.live && desk.dataset.reopened === undefined;
  // Whoever may not change the entry has nothing to keep; the request only says that they are here.
  const limited = desk.dataset.level !== 'edit';
  let edits = 0;
  let kept = 0;
  let paused = false;
  let offline = false;
  let told = 0;
  let going: Promise<void> | null = null;
  let timer = 0;

  const body = (): FormData => {
    const data = new FormData();
    data.set('place', desk.dataset.place!);
    data.set('version', version.value);
    if (edits !== kept && !limited) {
      const secret = new Set([...desk.querySelectorAll<HTMLInputElement>('input[type=password]')].map((input) => input.name));
      data.set('draft', JSON.stringify([...new FormData(desk)].filter(([name, value]) => typeof value === 'string' && !secret.has(name))));
    }
    return data;
  };
  function show(here: { people?: { name: string }[]; version?: number; by?: string; at?: string }): void {
    const names = (here.people ?? []).map((person) => person.name).join(', ');
    const newer =
      here.version && here.version > Number(version.value)
        ? t('Nowsza wersja: {name}, {time}. Przy zapisie połączymy zmiany.', {
            name: here.by || t('Ty, w innym oknie'),
            time: here.at ?? '',
          })
        : '';
    const text = [names && !live && t('Edytuje też: {names}', { names }), newer && !live && t('jest nowsza wersja')]
      .filter(Boolean)
      .join(', ');
    if (people.textContent !== text) people.textContent = text;
    if (newer && !live && told !== here.version) {
      told = here.version!;
      toast(newer, true);
    }
  }
  async function send(): Promise<void> {
    const now = edits;
    try {
      const response = await fetch(at('/admin/api/editing'), { method: 'POST', body: body() });
      if (response.redirected || response.status === 401) {
        offline = true;
        people.textContent = t('Sesja wygasła. Zaloguj się w nowej karcie, tekst zostaje tutaj.');
        return;
      }
      const result = await response.json();
      if (!response.ok) return void (people.textContent = result.error ?? '');
      offline = false;
      if (result.saved && now !== kept) {
        kept = now;
        if (edits === now && !paused) state.textContent = `- ${t('kopia robocza zapisana')}`;
      }
      show(result);
      if (result.notes) dispatchEvent(new CustomEvent('pressa:notes', { detail: result.notes }));
    } catch {
      offline = true;
      people.textContent = t('Brak połączenia. Pisz dalej, zapiszemy po powrocie.');
    }
  }
  const beat = (): Promise<void> =>
    (going ??= send().finally(() => {
      going = null;
    }));
  const plan = (wait: number): void => {
    clearTimeout(timer);
    timer = window.setTimeout(async () => {
      if (!paused && (!document.hidden || edits !== kept)) await beat();
      plan(EVERY);
    }, wait);
  };

  // While a site made with another program shows the preview, words go to it as they are written.
  let shown = false;
  let last = 0;
  desk.querySelector('[data-front]')?.addEventListener('click', () => {
    shown = true;
    if (!paused) plan(0);
  });
  document.addEventListener('pressa:change', (event) => {
    if ((event as CustomEvent).detail?.live && !shown) return;
    edits++;
    if (paused || offline) return;
    if (!shown) return plan(4000);
    const wait = Math.max(300, last + 900 - Date.now());
    last = Date.now() + wait;
    plan(wait);
  });
  addEventListener('online', () => plan(0));
  document.addEventListener('visibilitychange', () => {
    if (!paused) plan(0);
  });
  addEventListener('pagehide', () => {
    if (paused) return;
    const data = body();
    data.set('leave', '1');
    navigator.sendBeacon(at('/admin/api/editing'), data);
  });
  addEventListener('pressa:leave', () => {
    kept = edits;
  });
  plan(0);
  return {
    // A copy still on its way could otherwise arrive after the save and come back as unsaved work.
    async pause() {
      paused = true;
      clearTimeout(timer);
      await going;
    },
    resume(dirty) {
      paused = false;
      if (!dirty) kept = edits;
      plan(dirty ? 4000 : 1000);
    },
  };
}
