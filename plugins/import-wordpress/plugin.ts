import { t } from '@/core/i18n';
import type { Plugin } from '@/core/plugins';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { byOldNumber, importFile, type Report } from './import';

export default {
  slug: 'import-wordpress', name: 'Import z WordPressa', version: '2.0.0', author: 'Beziworld Custom Development',
  description: 'Przenosi treści, kategorie, menu, autorów, komentarze, pliki i ustawienia SEO z pliku eksportu, a stare adresy przekierowuje.',
  needs: { network: ['*'], files: true, accounts: true },
  register(api) {
    api.addFilter('request', async (response, url) => {
      const number = url.pathname === '/' ? (url.searchParams.get('p') ?? url.searchParams.get('page_id')) : null;
      const address = !response && number && /^\d{1,12}$/.test(number) ? await byOldNumber(number) : null;
      return address ? new Response(null, { status: 301, headers: { Location: address } }) : response;
    });
    api.addScreen({
      slug: 'import', label: 'Import', icon: 'upload', group: 'system',
      actions: {
        run: async (form, { user }) => {
          const file = form.get('file');
          if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik eksportu.');
          const extra = form.get('wpforms');
          const report = await importFile(await file.text(), user.id, { files: form.get('files') === '1', wpforms: extra instanceof File && extra.size ? await extra.text() : undefined, authors: form.get('authors') === '1' && can(user, 'manage_users') });
          await api.records.prune('report', new Date(Date.now() + 1000).toISOString());
          await api.records.add('report', report);
          if (report.waiting) return 'To jeszcze nie koniec: część plików czeka. Wgraj ten sam plik eksportu ponownie.';
          return 'Import zakończony.';
        },
      },
      render: async ({ user }) => {
        const report = (await api.records.list<Report>('report', { perPage: 1 }))[0]?.data;
        const lines = (title: string, items: string[] = []): string => (items.length ? `<h3 style="margin:16px 0 8px">${title}</h3><ul class="plain-list">${items.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : '');
        const counts: [string, number | undefined][] = report ? [[t('Wpisy'), report.posts], [t('Strony'), report.pages], [t('Kategorie i tagi'), report.terms], [t('Komentarze'), report.comments], [t('Pliki'), report.files], [t('Autorzy'), report.authors], [t('Formularze'), report.forms], [t('Menu'), report.menus], [t('Przekierowania'), report.redirects], [t('Pominięte'), report.skipped]] : [];
        const next = [...(report?.menus ? [`<a href="/admin/menus">${t('Przypisz menu do miejsc w motywie')}</a>`] : []), ...(report?.forms ? [`<a href="/admin/plugins/forms">${t('Sprawdź formularze')}</a>`] : []), ...(report?.redirects ? [`<a href="/admin/seo/redirects">${t('Zobacz przekierowania ze starych adresów')}</a>`] : [])];
        const summary = report ? `<section class="panel" style="margin-top:16px"><h2>${t('Ostatni import')}</h2>${report.waiting ? `<p class="notice warning">${t('Plików, które czekają na pobranie: {count}. Wgraj ten sam plik eksportu ponownie, a import ruszy od tego miejsca.', { count: report.waiting })}</p>` : ''}<div class="table-wrap"><table class="list"><tbody>${counts.filter(([, count]) => count).map(([label, count]) => `<tr><td>${label}</td><td class="num">${count}</td></tr>`).join('')}</tbody></table></div>${next.length ? `<p style="margin-top:14px">${next.join(' · ')}</p>` : ''}${lines(t('Do sprawdzenia'), report.review)}${lines(t('Nie udało się przenieść'), report.problems)}</section>` : '';
        return `<form method="post" enctype="multipart/form-data" class="panel"><p class="muted" style="margin-bottom:18px">${t('W starej witrynie wybierz Narzędzia, Eksport, Wszystko i wgraj tutaj pobrany plik. Ponowny import pominie to, co już przeniesiono.')}</p>
          <div class="fields rows"><div><label class="label" for="file">${t('Plik eksportu (.xml)')}</label><input id="file" type="file" name="file" accept=".xml" required></div><div><label class="label" for="wpforms">${t('Formularze z WPForms (.json)')}</label><input id="wpforms" type="file" name="wpforms" accept=".json"><small>${t('Tylko gdy stara witryna ma WPForms. Plik pobierzesz tam z WPForms, Narzędzia, Eksport. Formularze Contact Form 7 są już w pliku eksportu.')}</small></div><div><label class="toggle"><input type="checkbox" name="files" value="1" checked>${t('Pobierz obrazy i pliki ze starej witryny')}</label></div>${can(user, 'manage_users') ? `<div><label class="toggle"><input type="checkbox" name="authors" value="1">${t('Utwórz konta autorów')}</label><small>${t('Dostaną rolę Autor, a hasło ustawią przez „Nie pamiętam hasła”. Bez tego autorem treści będzie Twoje konto.')}</small></div>` : ''}</div>
          <div class="form-foot"><button class="primary" name="_action" value="run">${t('Importuj')}</button></div></form>${summary}`;
      },
    });
  },
} satisfies Plugin;
