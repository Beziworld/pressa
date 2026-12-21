import { t } from '@/core/i18n';
import type { Plugin } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { escapeHtml, safeUrl } from '@/core/util';

const clean = (address: string): string => `/${address.trim().replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '').replace(/^\/+|\/+$/g, '')}`;

export default {
  slug: 'redirects', name: 'Przekierowania', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Przekierowania 301 i 302 oraz lista adresów, których odwiedzający nie znaleźli.',
  needs: { schedule: true },
  settings: [{ title: 'Przekierowania', help: 'Gwiazdka na końcu starego adresu obejmuje wszystkie adresy pod nim, a gwiazdka w nowym wstawia dalszą część.', fields: [
    { name: 'rules', label: 'Reguły', type: 'repeater', button: 'Dodaj przekierowanie', fields: [
      { name: 'from', label: 'Stary adres', type: 'text', required: true, placeholder: '/stary-adres' }, { name: 'to', label: 'Nowy adres', type: 'text', required: true, placeholder: '/nowy-adres/' },
      { name: 'code', label: 'Rodzaj', type: 'select', required: true, default: '301', options: { 301: 'Stałe (301)', 302: 'Tymczasowe (302)' } },
    ] },
    { name: 'log', label: 'Zapisuj nieznalezione adresy', type: 'toggle', default: true },
  ] }],
  register(api) {
    api.addFilter('request', (response, url) => {
      if (response) return response;
      let path = url.pathname;
      try { path = decodeURI(path); } catch { return response; }
      path = clean(path);
      for (const rule of (api.settings().rules ?? []) as { from: string; to: string; code: string }[]) {
        const wild = rule.from.endsWith('*');
        const from = clean(rule.from.replace(/\*$/, ''));
        const inside = wild && (from === '/' || path === from || path.startsWith(`${from}/`));
        if (!inside && path !== from) continue;
        const target = safeUrl(rule.to.replace('*', () => encodeURI(path.slice(from.length).replace(/^\//, ''))));
        // A rule that leads back to the same address would never end.
        if (!target || (target.startsWith('/') && clean(target) === path)) continue;
        return new Response(null, { status: rule.code === '302' ? 302 : 301, headers: { Location: target + (target.includes('?') ? '' : url.search) } });
      }
      return response;
    });
    api.addFilter('template', async (list, { query, url }) => {
      if (query.kind === '404' && api.settings().log && (await api.records.count('missing')) < 2000) await api.records.add('missing', {}, url.pathname.slice(0, 190));
      return list;
    });
    api.schedule('prune', 'Usuwanie starych wpisów o brakujących stronach', () => api.records.prune('missing', new Date(Date.now() - 30 * 864e5).toISOString())).dailyAt('03:40');
    api.addScreen({
      slug: 'missing', label: 'Nieznalezione', icon: 'redirect',
      actions: { clear: async () => { await api.records.prune('missing', new Date(Date.now() + 1000).toISOString()); return 'Lista wyczyszczona.'; } },
      render: async () => {
        const totals = new Map<string, { total: number; last: string }>();
        for (const row of await api.records.list('missing', { perPage: 2000 })) { const item = totals.get(row.ref); totals.set(row.ref, { total: (item?.total ?? 0) + 1, last: item?.last ?? row.created_at }); }
        const rows = [...totals].sort((a, b) => b[1].total - a[1].total).slice(0, 200).map(([path, item]) => `<tr><td><code>${escapeHtml(path)}</code></td><td>${item.total}</td><td class="num">${formatDate(item.last, { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`).join('');
        return rows
          ? `<div class="filters"><p class="muted">${t('Adresy z ostatnich 30 dni, których nie ma w witrynie.')}</p><div class="inline"><a class="button primary" href="/admin/plugins/redirects">${t('Dodaj przekierowanie')}</a><form method="post"><button name="_action" value="clear" data-confirm-text="${t('Wyczyścić listę?')}">${t('Wyczyść')}</button></form></div></div><div class="table-wrap"><table class="list"><thead><tr><th>${t('Adres')}</th><th>${t('Wejścia')}</th><th>${t('Ostatnio')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
          : `<div class="panel empty">${t('Nikt nie trafił ostatnio na brakującą stronę.')}<br><a class="button" href="/admin/plugins/redirects">${t('Przekierowania')}</a></div>`;
      },
    });
  },
} satisfies Plugin;
