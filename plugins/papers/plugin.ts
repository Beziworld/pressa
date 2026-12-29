import { language, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { findMedia, mediaUrl } from '@/core/media';
import type { Plugin } from '@/core/plugins';
import { option } from '@/core/options';
import { permalink, postTerms, terms } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { around, dayText, entries, facts, isDay, newDay, say, styled, today } from '../shared/entry';

const PAPER = 'paper';
const GROUP = 'paper_group';
const FIELDS: Field[] = [
  { name: 'pa_file', label: 'Plik', type: 'file', required: true },
  {
    name: 'pa_more',
    label: 'Załączniki',
    type: 'repeater',
    button: 'Dodaj załącznik',
    max: 40,
    fields: [
      { name: 'name', label: 'Nazwa', type: 'text', required: true },
      { name: 'file', label: 'Plik', type: 'file', required: true },
    ],
  },
  { name: 'pa_day', label: 'Z dnia', type: 'date' },
  { name: 'pa_number', label: 'Numer', type: 'text' },
  { name: 'pa_until', label: 'Ważny do', type: 'date', help: 'Potem dokument trafi do nieaktualnych.' },
];
const size = (bytes: number): string =>
  bytes > 1048576
    ? `${(bytes / 1048576).toLocaleString(language(), { maximumFractionDigits: 1 })} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
/** A link that says what it opens, because on a phone nobody wants to fetch a large file by surprise. */
export async function fileLink(id: unknown, name: string): Promise<string> {
  const media = await findMedia(Number([id].flat()[0]) || null);
  return media
    ? `<a href="${escapeHtml(mediaUrl(media))}">${escapeHtml(name)}</a> <small>(${escapeHtml((media.file.split('.').pop() ?? '').toUpperCase())}, ${size(Number(media.bytes))})</small>`
    : '';
}

export default {
  slug: 'papers',
  name: 'Dokumenty do pobrania',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Regulaminy, wzory, uchwały i materiały prasowe w grupach, z datą ważności.',
  needs: { schedule: true },
  register(api) {
    api.addType({
      name: PAPER,
      label: t('Do pobrania'),
      singular: t('Plik do pobrania'),
      slug: 'do-pobrania',
      archive: true,
      supports: ['editor', 'excerpt', 'revisions'],
      taxonomies: [GROUP],
    });
    api.addTaxonomy({ name: GROUP, label: t('Grupy dokumentów'), singular: t('Grupa dokumentów'), slug: 'dokumenty', hierarchical: true });
    api.addPostFields('Dokument', FIELDS, { types: [PAPER] });
    styled(api);
    newDay(api);
    around(api, PAPER, async (post, values) => ({
      before: `<ul class="kit-files"><li>${await fileLink(values.pa_file, post.title)}</li>${(await Promise.all((Array.isArray(values.pa_more) ? values.pa_more : []).map(async (row: any) => `<li>${await fileLink(row?.file, String(row?.name ?? ''))}</li>`))).join('')}</ul>${await facts(FIELDS.slice(2), values)}`,
    }));
    api.addBlock({
      name: 'papers-list',
      label: 'Dokumenty do pobrania',
      icon: 'file',
      category: 'dynamic',
      description: 'Lista plików w grupach, z wielkością i datą.',
      keywords: 'pliki regulamin wzory pdf',
      fields: [
        { name: 'group', label: 'Grupa', type: 'term', taxonomy: GROUP, help: 'Pusta: wszystkie grupy.' },
        { name: 'old', label: 'Pokaż też nieaktualne', type: 'toggle' },
      ],
      render: async (attributes) => {
        const day = today(option('timezone'));
        const only = Number(attributes.group);
        const all = await Promise.all(
          (await entries(PAPER, 2000, only ? { term: only } : {})).map(async (item) => ({
            ...item,
            groups: (await postTerms(item.post.id, GROUP)).map((term) => Number(term.id)),
            old: isDay(item.values.pa_until) && item.values.pa_until < day,
          })),
        );
        const line = async ({ post, values, old }: (typeof all)[number]): Promise<string> => {
          const link = await fileLink(values.pa_file, post.title);
          return `<li>${link || `<a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a>`}${Array.isArray(values.pa_more) && values.pa_more.length ? ` <a href="${escapeHtml(await permalink(post))}"><small>${say('załączniki: {count}', { count: values.pa_more.length })}</small></a>` : ''}${isDay(values.pa_day) || values.pa_number ? `<br><small>${escapeHtml([values.pa_number, isDay(values.pa_day) ? dayText(values.pa_day) : ''].filter(Boolean).join(', '))}</small>` : ''}${old ? ` <span class="kit-tag">${say('nieaktualny')}</span>` : ''}${post.excerpt ? `<br><small>${escapeHtml(post.excerpt)}</small>` : ''}</li>`;
        };
        const list = async (items: typeof all): Promise<string> =>
          `<ul class="kit-files">${(await Promise.all(items.sort((a, b) => String(b.values.pa_day ?? '').localeCompare(String(a.values.pa_day ?? ''))).map(line))).join('')}</ul>`;
        const shown = all.filter((item) => attributes.old || !item.old);
        if (!shown.length) return `<p>${say('Nie ma tu jeszcze dokumentów.')}</p>`;
        if (only) return list(shown);
        const groups = await Promise.all(
          (await terms(GROUP)).map(async (term) => {
            const items = shown.filter((item) => item.groups.includes(Number(term.id)));
            return items.length ? `<h3>${escapeHtml(term.name)}</h3>${await list(items)}` : '';
          }),
        );
        const loose = shown.filter((item) => !item.groups.length);
        return groups.join('') + (loose.length ? await list(loose) : '');
      },
    });
  },
} satisfies Plugin;
