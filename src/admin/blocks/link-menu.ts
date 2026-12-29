import { relWords } from '@/core/link-words';
import { at } from '../base';
import { t } from '../t';
import { switcher } from './controls';
import { h } from './dom';
import { withWord } from './link-words';

/** A link: where it leads, how it opens and what it says to search engines. */
export interface Link {
  href: string;
  blank: boolean;
  rel: string;
}
export const linkOf = (attributes: Record<string, any>): Link => ({
  href: String(attributes.href ?? ''),
  blank: attributes.blank === true || attributes.target === '_blank',
  rel: relWords(attributes.rel),
});
/** Whether the text is an address already, and not words to look for. */
export const isAddress = (text: string): boolean => /^(https?:|mailto:|tel:|\/|#)/i.test(text);

interface Found {
  label: string;
  detail: string;
  link: string;
}
const look = async (path: string, words: string): Promise<Found[]> => {
  const response = await fetch(at(`/admin/api/${path}?${new URLSearchParams({ q: words })}`)).catch(() => null);
  return response?.ok ? (await response.json()).items : [];
};
/** What stands in the menu of a link. Nothing is saved until the person asks for it. */
export function linkForm(link: Link, { save, pickFile }: { save: (link: Link) => void; pickFile: () => Promise<string> }): HTMLElement[] {
  const now = { ...link };
  const input = h('input', {
    type: 'text',
    value: link.href,
    placeholder: t('Adres albo tytuł treści'),
    'aria-label': t('Adres odnośnika'),
  });
  const list = h('div', { className: 'ed-found', 'aria-live': 'polite' });
  let timer = 0;
  let turn = 0;
  const done = (href: string): void => save({ ...now, href: href.trim() });
  const take = (href: string): void => {
    input.value = href;
    list.replaceChildren();
    input.focus();
  };
  input.oninput = () => {
    clearTimeout(timer);
    const mine = ++turn;
    if (isAddress(input.value) || input.value.trim().length < 2) return list.replaceChildren();
    timer = window.setTimeout(async () => {
      const [entries, categories] = await Promise.all([look('posts', input.value), look('terms', input.value)]);
      if (mine !== turn) return;
      list.replaceChildren(
        ...[...entries.slice(0, 6), ...categories.slice(0, 4)].map((item) =>
          h('button', { type: 'button', onclick: () => done(item.link) }, item.label, h('small', {}, item.detail)),
        ),
      );
    }, 220);
  };
  input.onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      done(input.value);
    }
  };
  return [
    h(
      'div',
      { className: 'ed-link' },
      input,
      h('button', { type: 'button', className: 'primary', onclick: () => done(input.value) }, t('Zapisz')),
      ...(link.href ? [h('button', { type: 'button', className: 'plain', onclick: () => done('') }, t('Usuń'))] : []),
    ),
    list,
    h(
      'div',
      { className: 'ed-link-manner' },
      h(
        'button',
        {
          type: 'button',
          onclick: async () => {
            const href = await pickFile();
            if (href) take(href);
          },
        },
        t('Wybierz plik'),
      ),
      switcher(t('Otwieraj w nowej karcie'), now.blank, (blank) => {
        now.blank = blank;
      }),
      switcher(t('Nie polecaj tej strony wyszukiwarkom (nofollow)'), now.rel.includes('nofollow'), (on) => {
        now.rel = withWord(now.rel, 'nofollow', on);
      }),
      switcher(t('Odnośnik płatny lub partnerski (sponsored)'), now.rel.includes('sponsored'), (on) => {
        now.rel = withWord(now.rel, 'sponsored', on);
      }),
    ),
  ];
}
