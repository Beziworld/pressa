import { partsOf } from './blocks/when-text';
import { fill as put } from './trusted.ts';
import { analyse, DESCRIPTION, gradeOf, TITLE_WIDTH, titleWidth, type Check, type Grade, type Result } from '@/core/seo/analysis';
import { checkAccess } from '@/core/seo/access';
import { at } from './base';
import { describeCheck } from './seo-texts';
import { t } from './t';

interface Setup {
  id: number;
  language: string;
  host: string;
  crumb: string;
  site: string;
  tagline: string;
  sep: string;
  title: string;
  description: string;
  category: string;
  author: string;
  date: string;
  image: string;
  ai: boolean;
}
interface Suggestion {
  id: number;
  title: string;
  url: string;
  phrase: string;
  cornerstone: boolean;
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
const LABEL: Record<Grade, () => string> = {
  good: () => t('Dobrze'),
  ok: () => t('Do poprawy'),
  bad: () => t('Słabo'),
  info: () => t('Brak oceny'),
};

/** The search panel of the entry editor: previews, live analysis and links worth adding. */
export function startSeo(
  panel: HTMLElement,
  desk: HTMLFormElement,
  tools: { toast: (text: string, ok?: boolean) => void; touch: () => void },
): void {
  const setup: Setup = JSON.parse(panel.querySelector('script')!.textContent!);
  const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => panel.querySelector<T>(selector)!;
  const input = (name: string): HTMLInputElement | HTMLTextAreaElement => panel.querySelector(`[name="fields[${name}]"]`)!;
  const checked = (name: string): boolean => !!(input(name) as HTMLInputElement | null)?.checked;
  const area = desk.querySelector<HTMLTextAreaElement>('#content');
  /** The text as visitors would get it now: suggestions that still wait do not count. */
  const visible = (): string => {
    const html = area?.value ?? '';
    if (!/data-(suggest|when)/.test(html)) return html;
    const holder = document.createElement('template');
    put(holder, html);
    holder.content.querySelectorAll('[data-suggest^="added"]').forEach((node) => node.remove());
    // Search engines read what a guest gets now. The clock of this computer is close enough for a preview.
    const now = new Date().toLocaleString('sv-SE').slice(0, 16).replace(' ', 'T');
    for (const block of holder.content.querySelectorAll<HTMLElement>('[data-when]')) {
      const { who, from, until } = partsOf(block.dataset.when ?? '');
      if (who === 'members' || (from && now < from) || (until && now >= until)) block.remove();
    }
    return holder.innerHTML;
  };
  const heading = desk.querySelector<HTMLTextAreaElement>('#post-title')!;
  const slug = desk.querySelector<HTMLInputElement>('#slug');
  const excerpt = desk.querySelector<HTMLTextAreaElement>('[name=excerpt]');
  const list = (value: string): string[] =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  let used: { id: number; type: string; title: string }[] = [];
  let device: 'phone' | 'desktop' = 'phone';

  /** The same rules as `fillTemplate` on the server. */
  function fill(template: string): string {
    const text = visible()
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ');
    const values: Record<string, string> = {
      title: heading.value.trim(),
      site: setup.site,
      tagline: setup.tagline,
      sep: setup.sep,
      page: '',
      category: setup.category,
      author: setup.author,
      date: setup.date,
      year: String(new Date().getFullYear()),
      excerpt: excerpt?.value.trim() || (text.length > 26 ? `${text.slice(0, 26).join(' ')}…` : text.join(' ')),
      description: excerpt?.value.trim() ?? '',
    };
    const sign = setup.sep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return template
      .replace(/%(\w+)%/g, (_, name: string) => values[name] ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(new RegExp(`(?:\\s${sign})+(?=\\s${sign}\\s|\\s${sign}$)`, 'g'), '')
      .replace(new RegExp(`^(?:${sign}\\s)+|(?:\\s${sign})+$`, 'g'), '')
      .trim();
  }
  const texts = () => {
    const title = fill(input('seo_title').value || setup.title);
    const description = fill(input('seo_description').value || setup.description).slice(0, 320);
    return {
      title,
      description,
      socialTitle: input('seo_social_title').value ? fill(input('seo_social_title').value) : title,
      socialDescription: input('seo_social_description').value ? fill(input('seo_social_description').value) : description,
    };
  };
  const cut = (text: string, width: number): string => {
    if (titleWidth(text) <= width) return text;
    let short = text;
    while (short && titleWidth(`${short} …`) > width) short = short.slice(0, -1);
    return `${short.trimEnd()} …`;
  };

  function drawPreview(): void {
    const { title, description, socialTitle, socialDescription } = texts();
    const limit = device === 'phone' ? 120 : DESCRIPTION[1];
    const [name, address, link, text] = ['.snippet-site b', '.snippet-site small', '.snippet-title', '.snippet-text'].map((selector) =>
      $(selector),
    );
    name.textContent = setup.site;
    address.textContent = `${setup.host} › ${slug?.value || setup.crumb || '…'}`;
    link.textContent = title ? cut(title, device === 'phone' ? 760 : TITLE_WIDTH) : t('Tytuł');
    text.textContent = description
      ? description.length > limit
        ? `${description.slice(0, limit).trimEnd()} …`
        : description
      : t('Wyszukiwarka wybierze fragment treści sama.');
    $('.snippet').classList.toggle('is-desktop', device === 'desktop');
    const picture =
      panel.querySelector<HTMLImageElement>('[data-field=seo_image] .pick img')?.src ??
      desk.querySelector<HTMLImageElement>('[name=featured_id] ~ ul img')?.src ??
      setup.image;
    $('.card-image').style.backgroundImage = picture ? `url("${encodeURI(decodeURI(picture)).replace(/"/g, '%22')}")` : '';
    $('.card-image').classList.toggle('is-empty', !picture);
    $('.card-host').textContent = setup.host;
    $('.card-title').textContent = socialTitle || t('Tytuł');
    $('.card-text').textContent = socialDescription;
    meter($('[data-meter=title]'), titleWidth(title), 220, TITLE_WIDTH);
    meter($('[data-meter=description]'), description.length, DESCRIPTION[0], DESCRIPTION[1]);
  }
  function meter(bar: HTMLElement, value: number, low: number, high: number): void {
    (bar.firstElementChild as HTMLElement).style.width = `${Math.min(100, (value / high) * 100)}%`;
    bar.className = `meter ${value > high ? 'bad' : value >= low ? 'good' : value ? 'ok' : ''}`;
  }

  const row = (check: Check): HTMLElement =>
    el(
      'li',
      { className: check.grade },
      el('span', { className: 'dot', role: 'img', ariaLabel: LABEL[check.grade]() }),
      describeCheck(check),
    );
  const ORDER: Grade[] = ['bad', 'ok', 'info', 'good'];
  const sorted = (checks: Check[]): HTMLElement[] => checks.toSorted((a, b) => ORDER.indexOf(a.grade) - ORDER.indexOf(b.grade)).map(row);
  function badge(selector: string, value: number): void {
    const grade = value ? gradeOf(value) : 'info';
    for (const item of document.querySelectorAll<HTMLElement>(selector)) {
      item.className = `score ${grade}`;
      item.textContent = LABEL[grade]();
    }
  }
  function judge(): Result {
    const { title, description } = texts();
    const result = analyse({
      title,
      description,
      slug: slug?.value || setup.crumb,
      html: visible(),
      language: setup.language,
      phrase: input('seo_focus').value,
      synonyms: list(input('seo_synonyms').value),
      related: list(input('seo_related').value),
      cornerstone: checked('seo_cornerstone'),
      host: setup.host,
      usedIn: used.length,
    });
    $('.checks-seo').replaceChildren(...sorted(result.seo));
    $('.checks-reading').replaceChildren(...sorted(result.reading));
    $('.checks-related').replaceChildren(
      ...result.related.map((item) =>
        el(
          'details',
          {},
          el(
            'summary',
            {},
            item.phrase,
            el('span', { className: `score ${gradeOf(item.score)}`, textContent: LABEL[gradeOf(item.score)]() }),
          ),
          el('ul', { className: 'checks' }, ...sorted(item.checks)),
        ),
      ),
    );
    $('.checks-access').replaceChildren(...sorted(checkAccess(visible())));
    badge('[data-score=seo]', input('seo_focus').value.trim() ? result.seoScore : 0);
    badge('[data-score=reading]', result.readingScore);
    $('.seo-used').replaceChildren(
      ...used.map((item) =>
        el('li', {}, el('a', { href: at(`/admin/content/${item.type}/${item.id}`), target: '_blank', textContent: item.title })),
      ),
    );
    return result;
  }

  async function ask(action: string, fields: Record<string, string> = {}): Promise<any> {
    const body = new FormData();
    for (const [name, value] of Object.entries({
      action,
      post: String(setup.id),
      language: setup.language,
      type: desk.dataset.type ?? '',
      ...fields,
    }))
      body.set(name, value);
    const response = await fetch(at('/admin/api/seo'), { method: 'POST', body }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (!response?.ok) {
      tools.toast(data?.error ?? t('Nie udało się połączyć. Spróbuj ponownie.'));
      return null;
    }
    return data;
  }
  async function findUsed(): Promise<void> {
    const phrase = input('seo_focus').value;
    used = phrase.trim() ? ((await ask('used', { phrase }))?.items ?? []) : [];
    judge();
  }
  async function findLinks(): Promise<void> {
    const box = $('.seo-links');
    const data = (await ask('links', { html: visible() })) as { items: Suggestion[] } | null;
    if (!data) return;
    box.replaceChildren(
      ...(data.items.length
        ? data.items.map((item) =>
            el(
              'li',
              {},
              el(
                'span',
                {},
                el('a', { href: at(item.url), target: '_blank', textContent: item.title }),
                ...(item.cornerstone ? [el('small', { textContent: ` ${t('treść kluczowa')}` })] : []),
              ),
              el('button', {
                type: 'button',
                className: 'plain',
                textContent: t('Kopiuj adres'),
                onclick: () => {
                  void navigator.clipboard
                    .writeText(item.url)
                    .then(() => tools.toast(t('Skopiowano. Zaznacz tekst i wklej adres po Ctrl+K.'), true));
                },
              }),
            ),
          )
        : [el('li', { textContent: t('Nie znaleźliśmy treści o podobnym temacie.') })]),
    );
  }

  let timer = 0;
  let quiet = 0;
  const refresh = (): void => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      drawPreview();
      judge();
    }, 250);
  };
  document.addEventListener('pressa:change', refresh);
  for (const field of [heading, slug, excerpt]) field?.addEventListener('input', refresh);
  panel.addEventListener('input', (event) => {
    refresh();
    if (event.target === input('seo_focus')) {
      clearTimeout(quiet);
      quiet = window.setTimeout(() => void findUsed(), 700);
    }
  });
  panel.addEventListener('click', async (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-seo]');
    if (!button) return;
    const [action, value] = button.dataset.seo!.split(':');
    if (action === 'device') {
      device = value as typeof device;
      for (const item of panel.querySelectorAll('[data-seo^=device]')) item.setAttribute('aria-pressed', String(item === button));
      drawPreview();
    }
    if (action === 'links') {
      button.classList.add('busy');
      await findLinks();
      button.classList.remove('busy');
    }
    if (action === 'suggest') {
      button.classList.add('busy');
      const data = await ask('suggest', { title: heading.value, html: visible(), phrase: input('seo_focus').value });
      button.classList.remove('busy');
      if (!data) return;
      $('.seo-ideas').replaceChildren(
        ...(data.ideas as { title: string; description: string }[]).map((idea) =>
          el(
            'li',
            {},
            el('strong', { textContent: idea.title }),
            el('p', { textContent: idea.description }),
            el('button', {
              type: 'button',
              textContent: t('Użyj'),
              onclick: () => {
                input('seo_title').value = idea.title;
                input('seo_description').value = idea.description;
                tools.touch();
                refresh();
              },
            }),
          ),
        ),
      );
    }
  });
  for (const button of document.querySelectorAll('[data-open-seo]'))
    button.addEventListener('click', () => {
      panel.scrollIntoView({ behavior: 'smooth' });
      input('seo_focus').focus({ preventScroll: true });
    });
  drawPreview();
  judge();
  if (input('seo_focus').value.trim()) void findUsed();
}
