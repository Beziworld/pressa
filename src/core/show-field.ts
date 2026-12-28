import type { Field } from './fields.ts';
import { language, t } from './i18n.ts';
import { findMedia, imageTag, mediaUrl } from './media.ts';
import { findPost, findTerm, formatDate, permalink } from './posts.ts';
import { findUser } from './users.ts';
import { escapeHtml, plain } from './util.ts';

const list = (value: unknown): any[] =>
  Array.isArray(value) ? value : value === null || value === undefined || value === '' ? [] : [value];
/** The value of a field as text, for tables, sheets and messages. */
export async function fieldText(field: Field, value: any, raw = false): Promise<string> {
  if (value === null || value === undefined || value === '') return '';
  switch (field.type) {
    case 'toggle':
      return raw ? (value ? '1' : '0') : value ? t('Tak') : t('Nie');
    case 'select':
    case 'radio':
      return raw ? String(value) : t(field.options?.[value] ?? String(value));
    case 'checkbox':
      return list(value)
        .map((item) => (raw ? String(item) : t(field.options?.[item] ?? String(item))))
        .join(raw ? '|' : ', ');
    case 'number':
    case 'range':
    case 'computed':
      return typeof value === 'number' && !raw
        ? `${new Intl.NumberFormat(language()).format(value)}${field.unit ? `\u00a0${field.unit}` : ''}`
        : String(value);
    case 'date':
      return raw ? String(value) : formatDate(`${value}T12:00:00.000Z`, { dateStyle: 'medium' });
    case 'post':
    case 'relationship':
      return (
        await Promise.all(
          list(value).map(async (id) => {
            const post = await findPost(Number(id));
            return post && post.status !== 'trash' ? (raw ? String(id) : post.title) : '';
          }),
        )
      )
        .filter(Boolean)
        .join(raw ? '|' : ', ');
    case 'term':
      return raw ? String(value) : ((await findTerm(Number(value)))?.name ?? '');
    case 'user':
      return raw ? String(value) : ((await findUser(Number(value)))?.name ?? '');
    case 'image':
    case 'file':
    case 'gallery':
      return (
        await Promise.all(
          list(value).map(async (id) => {
            const media = await findMedia(Number(id));
            return media ? (raw ? mediaUrl(media) : media.title || media.name) : '';
          }),
        )
      )
        .filter(Boolean)
        .join(raw ? '|' : ', ');
    case 'link':
      return value.url ? (raw ? value.url : value.label || value.url) : '';
    case 'place':
      return raw ? `${value.lat},${value.lng}` : value.label || `${value.lat}, ${value.lng}`;
    case 'wysiwyg':
      return raw ? String(value) : plain(String(value)).slice(0, 300);
    case 'secret':
      return '';
    case 'group':
    case 'repeater':
    case 'flexible':
      return raw ? JSON.stringify(value) : field.type === 'group' ? '' : String(list(value).length);
    default:
      return String(value);
  }
}
/** The value of a field as safe HTML for the site, with links to entries and pictures shown. */
export async function fieldHtml(field: Field, value: any): Promise<string> {
  if (field.type === 'image') return imageTag(Number(value), { size: 'medium', sizes: '240px' });
  if ((field.type === 'post' || field.type === 'relationship') && value)
    return (
      await Promise.all(
        list(value).map(async (id) => {
          const post = await findPost(Number(id));
          return post?.status === 'publish' ? `<a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a>` : '';
        }),
      )
    )
      .filter(Boolean)
      .join(', ');
  if (field.type === 'link' && value?.url) return `<a href="${escapeHtml(value.url)}">${escapeHtml(value.label || value.url)}</a>`;
  if (field.type === 'url' && value)
    return `<a href="${escapeHtml(value)}">${escapeHtml(
      String(value)
        .replace(/^https?:\/\//, '')
        .replace(/\/$/, ''),
    )}</a>`;
  if (field.type === 'email' && value) return `<a href="mailto:${escapeHtml(value)}">${escapeHtml(value)}</a>`;
  return escapeHtml(await fieldText(field, value));
}
