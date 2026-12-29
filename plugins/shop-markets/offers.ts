import { all, count } from '@/core/db';
import { t } from '@/core/i18n';
import { panelScript } from '@/core/panel-scripts';
import { escapeHtml } from '@/core/util';
import { MARKET, type OfferRow } from './market';

const EACH = 30;
/** Suggests products while somebody types. */
const SUGGEST = `(() => {
  const list = document.querySelector('#m_goods');
  const address = document.querySelector('[data-goods]').href;
  let timer, last = '';
  document.querySelector('[data-offers]').addEventListener('input', (event) => {
    const text = event.target.value.trim();
    if (event.target.name !== 'item' || text.length < 2 || text === last || /#\\d+$/.test(text)) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      last = text;
      const answer = await fetch(address + '?q=' + encodeURIComponent(text)).catch(() => null);
      if (!answer || !answer.ok) return;
      list.replaceChildren(...(await answer.json()).map((one) => {
        const option = document.createElement('option');
        option.value = one.label;
        return option;
      }));
    }, 250);
  });
})();`;
/** Offers of the marketplaces with what each of them sells from, and a place to choose it by hand. */
export async function offersHtml(params: URLSearchParams): Promise<string> {
  if (!(await count('SELECT COUNT(*) FROM {x_shop_markets_offers}'))) return '';
  const tied = params.get('offers') === 'tied';
  const search = (params.get('q') ?? '').trim().slice(0, 100);
  const like = `%${search.replace(/[%_!]/g, '!$&')}%`;
  const from = `FROM {x_shop_markets_offers} f LEFT JOIN {shop_links} l ON l.kind = 'offer' AND l.target = f.market AND l.outside_id = f.offer LEFT JOIN {shop_items} i ON i.id = l.ref LEFT JOIN {posts} p ON p.id = i.post_id WHERE l.id IS ${tied ? 'NOT ' : ''}NULL AND (f.name LIKE ? ESCAPE '!' OR f.code LIKE ? ESCAPE '!' OR f.offer LIKE ? ESCAPE '!')`;
  const total = await count(`SELECT COUNT(*) ${from}`, like, like, like);
  const pages = Math.max(1, Math.ceil(total / EACH));
  const page = Math.min(pages, Math.max(1, Number(params.get('page')) || 1));
  const rows = await all<OfferRow & { title: string | null; variant: string | null }>(
    `SELECT f.*, p.title, i.name AS variant ${from} ORDER BY f.name, f.id LIMIT ${EACH} OFFSET ${(page - 1) * EACH}`,
    like,
    like,
    like,
  );
  const link = (more: Record<string, string>): string =>
    escapeHtml(
      `?${new URLSearchParams(Object.entries({ offers: tied ? 'tied' : '', q: search, ...more }).filter(([, value]) => value))}#offers`,
    );
  const tab = (value: string, label: string): string =>
    `<a href="${link({ offers: value })}"${(value === 'tied') === tied ? ' aria-current="page"' : ''}>${label}</a>`;
  const nameOf = (row: OfferRow): string =>
    row.market === 'allegro' && /^\d+$/.test(row.offer)
      ? `<a href="https://allegro.pl/oferta/${row.offer}" target="_blank" rel="noopener">${escapeHtml(row.name || row.offer)}</a>`
      : escapeHtml(row.name || row.offer);
  const body = rows.map((row) => {
    const now = [row.title, row.variant].filter(Boolean).join(', ');
    return `<tr><td>${nameOf(row)}<br><small class="muted">${escapeHtml([MARKET[row.market], row.code].filter(Boolean).join(', '))}</small></td><td>${escapeHtml(now)}${row.item_id ? `<br><small class="muted">${t('Wybrane ręcznie')}</small>` : ''}</td><td><form method="post" class="inline"><input type="hidden" name="id" value="${row.id}"><input name="item" list="m_goods" autocomplete="off" maxlength="300" aria-label="${escapeHtml(t('Produkt dla oferty: {name}', { name: row.name || row.offer }))}" placeholder="${t('Nazwa, kod lub EAN')}"><button name="_action" value="tie">${tied ? t('Zmień') : t('Połącz')}</button>${row.item_id ? ` <button name="_action" value="untie" formnovalidate>${t('Odłącz')}</button>` : ''}</form></td></tr>`;
  });
  return `<section id="offers"><h2>${t('Oferty')}</h2><div class="filters"><nav class="tabs" aria-label="${t('Oferty')}">${tab('', t('Niepołączone'))}${tab('tied', t('Połączone'))}</nav><form class="inline">${tied ? '<input type="hidden" name="offers" value="tied">' : ''}<input type="search" name="q" value="${escapeHtml(search)}" aria-label="${t('Szukaj')}" placeholder="${t('Nazwa, kod lub numer oferty')}"><button>${t('Szukaj')}</button></form></div><p class="muted">${t('Oferty z tym samym kodem łączą się same. Pozostałym wskaż produkt tutaj.')}</p>${rows.length ? `<div class="table-wrap" data-offers><table class="list"><thead><tr><th>${t('Oferta')}</th><th>${t('Produkt w sklepie')}</th><th>${t('Wskaż produkt')}</th></tr></thead><tbody>${body.join('')}</tbody></table></div><datalist id="m_goods"></datalist><a hidden data-goods href="/pressa/shop/goods"></a>${panelScript(SUGGEST)}` : `<div class="panel empty">${t('Nic tu nie ma.')}</div>`}${pages > 1 ? `<nav class="pager">${page > 1 ? `<a class="button" href="${link({ page: String(page - 1) })}">${t('Poprzednia')}</a>` : ''}<span>${page} / ${pages}</span>${page < pages ? `<a class="button" href="${link({ page: String(page + 1) })}">${t('Następna')}</a>` : ''}</nav>` : ''}</section>`;
}
