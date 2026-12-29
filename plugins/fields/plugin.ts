import { entryFields } from '@/core/entry-fields';
import type { Field } from '@/core/fields';
import { findMedia, mediaUrl } from '@/core/media';
import { field, formatDate, type Post } from '@/core/posts';
import type { Plugin } from '@/core/plugins';
import { fieldHtml } from '@/core/show-field';
import { escapeHtml, safeUrl } from '@/core/util';

const STYLES = ['short', 'medium', 'long', 'full'] as const;
/** A field as it reads in a sentence. Numbers stay as they were typed, because one of them may be a year or a code. */
async function inText(known: Field, value: any, { format = '', text = '' }: Record<string, string>): Promise<string> {
  if (value === null || value === undefined || value === '') return '';
  const link = (url: string, label: string): string => (url ? `<a href="${escapeHtml(url)}">${escapeHtml(text || label)}</a>` : '');
  switch (known.type) {
    case 'date':
      return Number.isNaN(Date.parse(String(value)))
        ? ''
        : escapeHtml(
            formatDate(`${value}T12:00:00.000Z`, { dateStyle: STYLES.find((style) => style === format) ?? 'long', timeZone: 'UTC' }),
          );
    case 'link':
      return link(safeUrl(String(value.url ?? '')), value.label || value.url);
    case 'url':
    case 'email':
      return text ? link(known.type === 'email' ? `mailto:${value}` : safeUrl(String(value)), text) : fieldHtml(known, value);
    case 'file': {
      const media = await findMedia(Number([value].flat()[0]) || null);
      return media ? link(mediaUrl(media), media.title || media.name) : '';
    }
    case 'image':
    case 'post':
    case 'relationship':
    case 'term':
    case 'select':
    case 'radio':
    case 'checkbox':
    case 'toggle':
    case 'place':
      return fieldHtml(known, value);
    default:
      return ['string', 'number'].includes(typeof value) ? escapeHtml(value) : '';
  }
}
/** The value of a field of an entry. Fields kept for the people who edit it are never shown. */
async function shown(post: Post, attributes: Record<string, string>): Promise<string> {
  const { name = '' } = attributes;
  if (!name || name.startsWith('_')) return '';
  const known = (await entryFields(post.type, post.id, post.template ?? '')).find((item) => item.name === name);
  if (known?.inner || known?.type === 'secret') return '';
  const value = await field(name, post);
  if (known) return inText(known, value, attributes);
  return ['string', 'number'].includes(typeof value) ? escapeHtml(value) : '';
}

/** Turns on the field-group editor of the core and lets editors print simple fields in the content. */
export default {
  slug: 'fields',
  name: 'Pola własne',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Grupy pól dla wpisów, stron i własnych typów: obrazy, relacje, pola powtarzalne i elastyczna treść.',
  register(api) {
    api.addShortcode('pole', async (attributes, _, post) => (post ? shown(post, attributes) : ''));
  },
} satisfies Plugin;
