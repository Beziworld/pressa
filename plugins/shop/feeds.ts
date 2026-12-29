import { all } from '@/core/db';
import { mainLanguage } from '@/core/i18n';
import { mediaUrl } from '@/core/media';
import { option } from '@/core/options';
import { permalink } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { plain } from '@/core/util';
import { openText } from '@/core/when';
import { priceOf, today, TYPE } from './catalog';
import { categoryTogether, mediaTogether, metaTogether, postTogether, shownTogether } from './gather';

/** Text inside CDATA, without what XML does not allow. */
const wrap = (text: string): string =>
  `<![CDATA[${text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`;
const attr = (value: string | number): string => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
export const FEEDS = ['google', 'ceneo'] as const;
export type Feed = (typeof FEEDS)[number];

/** Everything on sale as a file for a price comparison. Read in parts, so a large shop does not fill the memory. */
export async function* feed(kind: Feed): AsyncGenerator<string> {
  const title = option('site_title');
  yield kind === 'google'
    ? `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${wrap(title)}</title><link>${attr(siteUrl('/'))}</link><description>${wrap(title)}</description>\n`
    : '<?xml version="1.0" encoding="utf-8"?>\n<offers xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="1">\n';
  const names = new Map(
    (
      await all<{ id: number; name: string; parent_id: number | null }>(
        "SELECT id, name, parent_id FROM {terms} WHERE taxonomy = 'product_category'",
      )
    ).map((term) => [Number(term.id), term]),
  );
  const pathOf = (id: number): string[] => {
    const list: string[] = [];
    for (let at = names.get(id); at && list.length < 10; at = names.get(Number(at.parent_id))) list.unshift(at.name);
    return list;
  };
  for (let last = 0; ;) {
    const ids = (
      await all<{ id: number }>(
        "SELECT id FROM {posts} WHERE type = ? AND status = 'publish' AND COALESCE(password, '') = '' AND COALESCE(language, '') IN (?, '') AND id > ? ORDER BY id LIMIT 100",
        TYPE,
        mainLanguage(),
        last,
      )
    ).map((row) => Number(row.id));
    if (!ids.length) break;
    last = ids.at(-1)!;
    // Products of one part ask the database together, so their number hardly changes the number of questions.
    yield (await Promise.all(ids.map((id) => productXml(kind, id, pathOf)))).join('');
  }
  yield kind === 'google' ? '</channel></rss>\n' : '</offers>\n';
}
async function productXml(kind: Feed, id: number, pathOf: (id: number) => string[]): Promise<string> {
  const [post, fields] = await Promise.all([postTogether(id), metaTogether(id)]);
  const items = await shownTogether(id, fields);
  // What not everybody may see or buy does not belong in a public file.
  if (!post || fields.shop_members || fields.shop_secret || fields.shop_adult || fields.shop_nofeed || !items.length) return '';
  const url = siteUrl(await permalink(post));
  const term = await categoryTogether(id);
  const category = term ? pathOf(term) : [];
  const pictures = await Promise.all(
    [post.featured_id, ...(Array.isArray(fields.shop_gallery) ? fields.shop_gallery : [])]
      .filter(Boolean)
      .slice(0, 11)
      .map(async (one) => {
        const media = await mediaTogether(Number(one));
        return media ? siteUrl(mediaUrl(media)) : '';
      }),
  ).then((list) => list.filter(Boolean));
  const text = plain(post.excerpt || openText(post.content)).slice(0, 5000) || post.title;
  const brand = String(fields.shop_brand ?? '').trim();
  const release = String(fields.shop_release ?? '');
  const early = release > today();
  return items
    .map((item) => {
      const price = priceOf(item);
      const here = item.stock === null || item.stock > 0;
      const name = item.name ? `${post.title}, ${item.name}` : post.title;
      const main = item.image_id ? '' : (pictures[0] ?? '');
      if (kind === 'ceneo') {
        // Only what can really be ordered may be shown there.
        if (!here || price.now <= 0) return '';
        const facts = [
          ['Producent', brand],
          ['Kod producenta', item.sku],
          ['EAN', item.ean],
          ...(Array.isArray(fields.shop_features) ? fields.shop_features : []).map((row: any) => [
            String(row?.name ?? ''),
            String(row?.value ?? ''),
          ]),
        ].filter(([key, value]) => key && value);
        return `<o id="${item.id}" url="${attr(url)}" price="${(price.now / 100).toFixed(2)}" avail="${early ? 110 : 1}"${item.weight ? ` weight="${(item.weight / 1000).toFixed(2)}"` : ''}${item.stock === null ? '' : ` stock="${item.stock}"`} basket="1"><cat>${wrap(category.join('/') || 'Inne')}</cat><name>${wrap(name)}</name>${
          pictures.length
            ? `<imgs><main url="${attr(pictures[0])}"/>${pictures
                .slice(1)
                .map((one) => `<i url="${attr(one)}"/>`)
                .join('')}</imgs>`
            : ''
        }<desc>${wrap(text)}</desc>${facts.length ? `<attrs>${facts.map(([key, value]) => `<a name="${attr(key)}">${wrap(value)}</a>`).join('')}</attrs>` : ''}</o>\n`;
      }
      const tag = (key: string, value: string): string => (value ? `<g:${key}>${wrap(value)}</g:${key}>` : '');
      const amount = (cents: number): string => `${(cents / 100).toFixed(2)} PLN`;
      return `<item>${tag('id', String(item.id))}${tag('title', name.slice(0, 150))}${tag('description', text)}${tag('link', url)}${tag('image_link', main || pictures[0] || '')}${pictures
        .slice(1)
        .map((one) => tag('additional_image_link', one))
        .join(
          '',
        )}${tag('availability', early ? 'preorder' : here ? 'in_stock' : 'out_of_stock')}${early ? tag('availability_date', release) : ''}${tag('price', amount(price.regular))}${price.onSale ? tag('sale_price', amount(price.now)) : ''}${tag('condition', 'new')}${tag('brand', brand)}${tag('gtin', item.ean)}${tag('mpn', item.sku)}${brand && (item.ean || item.sku) ? '' : tag('identifier_exists', 'no')}${tag('product_type', category.join(' > '))}${items.length > 1 ? tag('item_group_id', String(id)) : ''}${item.weight ? tag('shipping_weight', `${item.weight} g`) : ''}</item>\n`;
    })
    .join('');
}
