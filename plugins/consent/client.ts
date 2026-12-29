import { cookiesOf, domainsOf, MARK, markAfter } from './cookies';

/** Holds code and frames back until the visitor agrees, and remembers the answer in this browser only. */
interface Answer {
  id: string;
  version: string;
  choices: Record<string, boolean>;
  at: string;
}
const KEY = 'consent';
/** Outside sites whose films and maps this person always wants to see. */
const HOSTS = 'consent-hosts';
/** The scan of the panel opens pages in a frame of this name and never touches the answer of the person who runs it. */
const scan = window.top !== window && /^pressa-scan-(all|none)$/.exec(window.name)?.[1];
const banner = document.querySelector<HTMLElement>('section.consent');
const version = banner?.dataset.version ?? '';
const waiting = (): HTMLTemplateElement[] => [...document.querySelectorAll<HTMLTemplateElement>('template[data-consent]')];
/** Purposes this page has something for. Media have a button of their own in their place. */
const asked = [...new Set(waiting().flatMap((item) => item.dataset.consent!.split(' ')))];
/** Global Privacy Control: a wish set in the browser, by which its owner refuses to pass data on. */
const refuses =
  banner?.dataset.gpc !== undefined && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

function saved(): Answer | null {
  try {
    const answer = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Answer | null;
    return answer?.version === version ? answer : null;
  } catch {
    return null;
  }
}
function hosts(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(HOSTS) ?? '[]');
    return Array.isArray(list) ? list.filter((one) => typeof one === 'string') : [];
  } catch {
    return [];
  }
}
function keepHosts(list: string[]): void {
  try {
    localStorage.setItem(HOSTS, JSON.stringify([...new Set(list)].slice(-50)));
  } catch {
    /* the choice holds for this page */
  }
}
/** Announces what is agreed to, before anything that waited for it starts. */
const announce = (choices: Record<string, boolean>): void => {
  document.dispatchEvent(new CustomEvent('pressa:consent', { detail: { ...choices } }));
};
/** Puts what waited in a template into the page. Scripts have to be made anew, because copied ones never run. */
function open(item: HTMLTemplateElement): void {
  const content = document.importNode(item.content, true);
  for (const old of content.querySelectorAll('script')) {
    const script = document.createElement('script');
    for (const { name, value } of old.attributes) script.setAttribute(name, value);
    // Scripts added by hand load in any order unless they are told otherwise.
    if (old.src && !old.hasAttribute('async')) script.async = false;
    script.textContent = old.textContent;
    old.replaceWith(script);
  }
  const box = item.closest('.consent-media');
  if (box) box.replaceWith(content);
  else item.replaceWith(content);
}
const apply = (choices: Record<string, boolean>): void =>
  waiting().forEach((item) => {
    if (item.dataset.consent!.split(' ').some((purpose) => choices[purpose])) open(item);
  });
/** Everything on the page from the sites a person has chosen for good. */
const openHosts = (list: string[]): void =>
  document.querySelectorAll<HTMLElement>('.consent-media[data-host]').forEach((box) => {
    const item = list.includes(box.dataset.host!) && box.querySelector('template');
    if (item) open(item);
  });

/** Removes what code of the refused purposes has left, and returns the values, by which the server finds what it still keeps. */
function forget(choices: Record<string, boolean>): string[] {
  const jar = new Map(
    document.cookie
      .split('; ')
      .filter(Boolean)
      .map((part): [string, string] => [part.split('=')[0], part.slice(part.indexOf('=') + 1)]),
  );
  const base = `${document.documentElement.dataset.base ?? ''}/`;
  const drop = (name: string): void => {
    for (const domain of domainsOf(location.hostname))
      for (const path of new Set(['/', base])) document.cookie = `${name}=;path=${path};max-age=0${domain ? `;domain=${domain}` : ''}`;
  };
  const gone = ['statistics', 'marketing'].filter((purpose) => !choices[purpose]).flatMap((purpose) => cookiesOf(purpose, [...jar.keys()]));
  gone.forEach(drop);
  const mark = jar.get(MARK) ?? '';
  const left = markAfter(mark, choices);
  if (mark && !left) drop(MARK);
  else if (left !== mark)
    document.cookie = `${MARK}=${left};path=/;max-age=86400;samesite=lax${location.protocol === 'https:' ? ';secure' : ''}`;
  return gone.filter((name) => /^(_ga|_fbp)$/.test(name)).map((name) => jar.get(name)!.slice(0, 200));
}

function decide(choices: Record<string, boolean>): void {
  const before = saved();
  const answer: Answer = {
    id:
      before?.id ??
      crypto.randomUUID?.() ??
      '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (digit) =>
        (Number(digit) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(digit) / 4)))).toString(16),
      ),
    version,
    choices,
    at: new Date().toISOString(),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(answer));
  } catch {
    /* the answer holds for this page */
  }
  const gone = forget(choices);
  void fetch(`${document.documentElement.dataset.base ?? ''}/pressa/consent/save`, {
    method: 'POST',
    body: JSON.stringify({ ...answer, gone }),
    keepalive: true,
  }).catch(() => undefined);
  announce(choices);
  // What already runs cannot be stopped, so taking a consent back opens the page anew.
  if (before && Object.entries(before.choices).some(([name, yes]) => yes && !choices[name])) {
    location.reload();
    return;
  }
  close();
  apply(choices);
}

const reopen = document.querySelector<HTMLElement>('[data-consent-open]');
const boxes = [...(banner?.querySelectorAll<HTMLInputElement>('input[type=checkbox]') ?? [])];
function close(): void {
  if (banner) banner.hidden = true;
  if (reopen) reopen.hidden = false;
}
function ask(focus: boolean): void {
  if (!banner) return;
  const { choices = {}, id = '' } = saved() ?? {};
  const number = banner.querySelector<HTMLElement>('.consent-id');
  if (number && id) {
    number.hidden = false;
    number.querySelector('code')!.textContent = id;
  }
  boxes.forEach((box) => {
    box.checked = !!choices[box.name];
  });
  const note = banner.querySelector<HTMLElement>('[data-consent-gpc]');
  if (note) note.hidden = !refuses;
  listHosts();
  banner.hidden = false;
  if (reopen) reopen.hidden = true;
  if (focus) banner.querySelector<HTMLElement>('h2')?.focus();
}
/** Sites chosen for good, each with a button that takes the choice back. */
function listHosts(): void {
  const box = banner?.querySelector<HTMLElement>('[data-consent-hosts]');
  if (!box) return;
  const list = hosts();
  box.hidden = !list.length;
  box.querySelector('ul')!.replaceChildren(
    ...list.map((host) => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = box.dataset.consentHosts!;
      button.setAttribute('aria-label', `${box.dataset.consentHosts}: ${host}`);
      button.addEventListener('click', () => {
        keepHosts(hosts().filter((one) => one !== host));
        listHosts();
      });
      row.append(`${host} `, button);
      return row;
    }),
  );
}
/** A general yes does not outweigh the wish set in the browser; ticking the purpose by hand does. */
const every = (yes: boolean): Record<string, boolean> =>
  Object.fromEntries(boxes.map((box) => [box.name, yes && (!(refuses && box.name === 'marketing') || box.checked)]));
banner?.querySelector('[data-consent-all]')?.addEventListener('click', () => decide(every(true)));
banner?.querySelector('[data-consent-none]')?.addEventListener('click', () => {
  keepHosts([]);
  decide(every(false));
});
banner
  ?.querySelector('[data-consent-save]')
  ?.addEventListener('click', () => decide(Object.fromEntries(boxes.map((box) => [box.name, box.checked]))));
reopen?.addEventListener('click', () => ask(true));
document.addEventListener('click', (event) => {
  const button = (event.target as Element).closest('[data-consent-once], [data-consent-always]');
  const box = button?.closest<HTMLElement>('.consent-media');
  const item = box?.querySelector<HTMLTemplateElement>('template');
  if (!box || !item) return;
  if (button!.matches('[data-consent-always]') && box.dataset.host) {
    keepHosts([...hosts(), box.dataset.host]);
    openHosts([box.dataset.host]);
    if (reopen && banner?.hidden) reopen.hidden = false;
  } else open(item);
});

const answer = scan ? null : saved();
if (scan) {
  if (scan === 'all') {
    announce(every(true));
    waiting().forEach(open);
  }
} else {
  const chosen = hosts();
  openHosts(chosen);
  if (answer) {
    forget(answer.choices);
    announce(answer.choices);
    apply(answer.choices);
    if (reopen) reopen.hidden = false;
  } else if (asked.some((purpose) => purpose !== 'media' && !(refuses && purpose === 'marketing'))) ask(false);
  else if ((asked.length || chosen.length) && reopen) reopen.hidden = false;
}
const scanner = document.querySelector<HTMLElement>('[data-consent-scan]');
if (scanner) void import('./scan').then(({ startScan }) => startScan(scanner));
