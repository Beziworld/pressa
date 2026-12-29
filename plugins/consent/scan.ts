/**
 * Looks at the site the way a visitor does: opens its pages in hidden frames, first without a
 * consent and then with every consent, and writes down which outside servers they reach and what
 * they leave in the browser. It works on the computer of the person who runs it.
 */
interface Seen {
  hosts: Record<string, string[]>;
  traces: Record<string, string[]>;
  /** How many days a trace stays, where the browser tells; 0 means until the browser is closed. */ days?: Record<string, number>;
}
export interface Findings {
  none: Seen;
  all: Seen;
  before: string[];
  pages: number;
}
/** Scripts often start one another, so a page gets a moment after it has loaded. */
const SETTLE = 3000;
const LONGEST = 12_000;
const TOGETHER = 3;
/** Names the site itself uses, which are needed for it to work. */
const OWN = /^(pressa[:_-]|consent(-hosts)?$)/;
/** Only some browsers say when a cookie ends. */
async function endings(view: Window): Promise<Record<string, number>> {
  const store = (view as unknown as { cookieStore?: { getAll: () => Promise<{ name: string; expires?: number | null }[]> } }).cookieStore;
  const list = (await store?.getAll().catch(() => [])) ?? [];
  return Object.fromEntries(
    list
      .filter((item) => item.expires !== undefined)
      .map((item) => [item.name, item.expires ? Math.max(1, Math.round((item.expires - Date.now()) / 864e5)) : 0]),
  );
}

const names = (view: Window): string[] => {
  let stored: string[] = [];
  try {
    stored = Object.keys(view.localStorage);
  } catch {
    /* The browser keeps no storage. */
  }
  return [...new Set([...view.document.cookie.split(';').map((part) => part.split('=')[0].trim()), ...stored])].filter(
    (name) => name && !OWN.test(name),
  );
};
async function visit(address: string, mode: 'none' | 'all', seen: Seen): Promise<void> {
  const frame = document.createElement('iframe');
  frame.name = `pressa-scan-${mode}`;
  frame.className = 'visually-hidden';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-3000px;width:1280px;height:900px';
  const loaded = new Promise<void>((resolve) => {
    frame.addEventListener('load', () => resolve(), { once: true });
    setTimeout(resolve, LONGEST);
  });
  frame.src = address;
  document.body.append(frame);
  await loaded;
  await new Promise((resolve) => {
    setTimeout(resolve, SETTLE);
  });
  try {
    const view = frame.contentWindow!;
    const page = new URL(address).pathname;
    const note = (list: Record<string, string[]>, name: string): void => {
      if (!(list[name] ??= []).includes(page)) list[name].push(page);
    };
    const used = [
      ...view.performance.getEntriesByType('resource').map((entry) => entry.name),
      ...[...view.document.querySelectorAll<HTMLElement>('script[src], iframe[src], img[src], link[rel=stylesheet][href]')].map(
        (item) => item.getAttribute('src') ?? item.getAttribute('href') ?? '',
      ),
    ];
    for (const target of used)
      if (URL.canParse(target, address)) {
        const { host, protocol } = new URL(target, address);
        if (/^https?:$/.test(protocol) && host !== location.host) note(seen.hosts, host);
      }
    for (const name of names(view)) note(seen.traces, name);
    seen.days = { ...seen.days, ...(await endings(view)) };
  } catch {
    /* The page led to another site, which does not let itself be looked at. */
  }
  frame.remove();
}

export function startScan(box: HTMLElement): void {
  const button = box.querySelector<HTMLButtonElement>('button')!;
  const progress = box.querySelector<HTMLElement>('[role=status]')!;
  const form = box.querySelector<HTMLFormElement>('form')!;
  button.addEventListener('click', async () => {
    button.disabled = true;
    const pages = JSON.parse(box.dataset.pages!) as string[];
    const findings: Findings = {
      none: { hosts: {}, traces: {} },
      all: { hosts: {}, traces: {} },
      before: names(window),
      pages: pages.length,
    };
    let done = 0;
    for (const mode of ['none', 'all'] as const) {
      const queue = [...pages];
      await Promise.all(
        Array.from({ length: TOGETHER }, async () => {
          for (let page = queue.shift(); page; page = queue.shift()) {
            progress.textContent = box.dataset.progress!.replace('{done}', String(++done)).replace('{total}', String(pages.length * 2));
            await visit(new URL(page, location.origin).href, mode, findings[mode]);
          }
        }),
      );
    }
    form.querySelector<HTMLInputElement>('input[name=findings]')!.value = JSON.stringify(findings);
    form.requestSubmit(form.querySelector<HTMLButtonElement>('button[value=scan]')!);
  });
}
