export {};
/** Holds code and frames back until the visitor agrees, and remembers the answer in this browser only. */
interface Answer {
  id: string;
  version: string;
  choices: Record<string, boolean>;
  at: string;
}
const KEY = 'consent';
/** The scan of the panel opens pages in a frame of this name and never touches the answer of the person who runs it. */
const scan = window.top !== window && /^pressa-scan-(all|none)$/.exec(window.name)?.[1];
const banner = document.querySelector<HTMLElement>('section.consent');
const version = banner?.dataset.version ?? '';
const waiting = (): HTMLTemplateElement[] => [...document.querySelectorAll<HTMLTemplateElement>('template[data-consent]')];
/** Purposes this page has something for. Media have a button of their own in their place. */
const asked = [...new Set(waiting().map((item) => item.dataset.consent!))];

function saved(): Answer | null {
  try {
    const answer = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Answer | null;
    return answer?.version === version ? answer : null;
  } catch {
    return null;
  }
}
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
    if (choices[item.dataset.consent!]) open(item);
  });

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
  void fetch(`${document.documentElement.dataset.base ?? ''}/pressa/consent/save`, {
    method: 'POST',
    body: JSON.stringify(answer),
    keepalive: true,
  }).catch(() => undefined);
  document.dispatchEvent(new CustomEvent('pressa:consent', { detail: { ...choices } }));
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
  banner.hidden = false;
  if (reopen) reopen.hidden = true;
  if (focus) banner.querySelector<HTMLElement>('h2')?.focus();
}
const every = (yes: boolean): Record<string, boolean> => Object.fromEntries(boxes.map((box) => [box.name, yes]));
banner?.querySelector('[data-consent-all]')?.addEventListener('click', () => decide(every(true)));
banner?.querySelector('[data-consent-none]')?.addEventListener('click', () => decide(every(false)));
banner
  ?.querySelector('[data-consent-save]')
  ?.addEventListener('click', () => decide(Object.fromEntries(boxes.map((box) => [box.name, box.checked]))));
reopen?.addEventListener('click', () => ask(true));
document.addEventListener('click', (event) => {
  const button = (event.target as Element).closest('[data-consent-once]');
  const item = button?.closest('.consent-media')?.querySelector<HTMLTemplateElement>('template');
  if (item) open(item);
});

const answer = scan ? null : saved();
if (scan) {
  if (scan === 'all') waiting().forEach(open);
} else if (answer) {
  apply(answer.choices);
  if (reopen) reopen.hidden = false;
} else if (asked.some((purpose) => purpose !== 'media')) ask(false);
else if (asked.length && reopen) reopen.hidden = false;
const scanner = document.querySelector<HTMLElement>('[data-consent-scan]');
if (scanner) void import('./scan').then(({ startScan }) => startScan(scanner));
