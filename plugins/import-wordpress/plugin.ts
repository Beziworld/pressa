import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { jobList } from '@/admin/jobs';
import { t } from '@/core/i18n';
import { isBusy, JobStop, listJobs, MORE } from '@/core/queue';
import type { Plugin } from '@/core/plugins';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { byOldNumber, checkFiles, importFile, type Report } from './import';

export default {
  slug: 'import-wordpress', name: 'Import z WordPressa', version: '2.2.0', author: 'Beziworld Custom Development',
  description: 'Przenosi treści, kategorie, menu, autorów, komentarze, pliki i ustawienia SEO z pliku eksportu, a stare adresy przekierowuje.',
  needs: { network: ['*'], files: true, accounts: true, schedule: true },
  register(api) {
    api.addFilter('request', async (response, url) => {
      const number = url.pathname === '/' ? (url.searchParams.get('p') ?? url.searchParams.get('page_id')) : null;
      const address = !response && number && /^\d{1,12}$/.test(number) ? await byOldNumber(number) : null;
      return address ? new Response(null, { status: 301, headers: { Location: address } }) : response;
    });
    api.handleJob('import', async ({ data, state, until, report }) => {
      const file = path.join(api.dataDir(), data.file);
      if (!existsSync(file)) throw new JobStop('Pliku eksportu już nie ma. Wgraj go jeszcze raz.');
      const { xml, forms } = JSON.parse(readFileSync(file, 'utf8')) as { xml: string; forms: string[] };
      const part = await importFile(xml, data.author, { files: data.files, forms, authors: data.authors, budget: Math.max(5000, until - Date.now()) });
      // Files come in parts, and each part counts only what it has brought.
      const total = { ...part };
      for (const [name, value] of Object.entries(state.report ?? {})) if (typeof value === 'number' && !['waiting', 'skipped'].includes(name)) (total as any)[name] += value;
      state.report = total;
      await report(total.files, total.files + part.waiting);
      if (part.waiting) return MORE;
      await api.records.prune('report', new Date(Date.now() + 1000).toISOString());
      await api.records.add('report', total);
      rmSync(file, { force: true });
      return 'Import zakończony.';
    });
    api.addScreen({
      slug: 'import', label: 'Import', icon: 'upload', group: 'system',
      actions: {
        run: async (form, { user }) => {
          const file = form.get('file');
          if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik eksportu.');
          const extra = form.getAll('forms').filter((item): item is File => item instanceof File && item.size > 0);
          if (await isBusy('import-wordpress/import')) throw new Error('Poprzedni import jeszcze trwa.');
          // The export is read here once, so a wrong file is refused at once and not by a job nobody watches.
          const [xml, forms] = [await file.text(), await Promise.all(extra.map((item) => item.text()))];
          checkFiles(xml, forms);
          const name = `${randomUUID()}.json`;
          writeFileSync(path.join(api.dataDir(), name), JSON.stringify({ xml, forms }), { mode: 0o600 });
          await api.addJob('import', 'Import z WordPressa', { file: name, author: user.id, files: form.get('files') === '1', authors: form.get('authors') === '1' && can(user, 'manage_users') }, user.id);
          return 'Import ruszył. Możesz zamknąć tę stronę, praca toczy się dalej na serwerze.';
        },
      },
      render: async ({ user }) => {
        const jobs = jobList(await listJobs('import-wordpress', 3));
        const report = (await api.records.list<Report>('report', { perPage: 1 }))[0]?.data;
        const lines = (title: string, items: string[] = []): string => (items.length ? `<h3>${title}</h3><ul class="plain-list">${items.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : '');
        const counts: [string, number | undefined][] = report ? [[t('Wpisy'), report.posts], [t('Strony'), report.pages], [t('Kategorie i tagi'), report.terms], [t('Komentarze'), report.comments], [t('Pliki'), report.files], [t('Autorzy'), report.authors], [t('Formularze'), report.forms], [t('Menu'), report.menus], [t('Przekierowania'), report.redirects], [t('Pominięte'), report.skipped]] : [];
        const next = [...(report?.menus ? [`<a href="/admin/menus">${t('Przypisz menu do miejsc w motywie')}</a>`] : []), ...(report?.forms ? [`<a href="/admin/plugins/forms">${t('Sprawdź formularze')}</a>`] : []), ...(report?.redirects ? [`<a href="/admin/seo/redirects">${t('Zobacz przekierowania ze starych adresów')}</a>`] : [])];
        const summary = report ? `<section class="panel"><h2>${t('Ostatni import')}</h2>${report.waiting ? `<p class="notice warning">${t('Plików, które czekają na pobranie: {count}. Wgraj ten sam plik eksportu ponownie, a import ruszy od tego miejsca.', { count: report.waiting })}</p>` : ''}<div class="table-wrap"><table class="list"><tbody>${counts.filter(([, count]) => count).map(([label, count]) => `<tr><td>${label}</td><td class="num">${count}</td></tr>`).join('')}</tbody></table></div>${next.length ? `<p>${next.join(' · ')}</p>` : ''}${lines(t('Do sprawdzenia'), report.review)}${lines(t('Nie udało się przenieść'), report.problems)}</section>` : '';
        return `${jobs}<form method="post" enctype="multipart/form-data" class="panel"><p class="muted">${t('W starej witrynie wybierz Narzędzia, Eksport, Wszystko i wgraj tutaj pobrany plik. Ponowny import pominie to, co już przeniesiono.')}</p>
          <div class="fields rows"><div><label class="label" for="file">${t('Plik eksportu (.xml)')}</label><input id="file" type="file" name="file" accept=".xml" required></div><div><label class="label" for="forms">${t('Formularze z WPForms, Gravity Forms i Fluent Forms (.json)')}</label><input id="forms" type="file" name="forms" accept=".json" multiple><small>${t('Te wtyczki eksportują formularze osobno, na swoim ekranie eksportu. Formularze Contact Form 7 i Elementora są już w pliku eksportu.')}</small></div><div><label class="toggle"><input type="checkbox" name="files" value="1" checked>${t('Pobierz obrazy i pliki ze starej witryny')}</label></div>${can(user, 'manage_users') ? `<div><label class="toggle"><input type="checkbox" name="authors" value="1">${t('Utwórz konta autorów')}</label><small>${t('Dostaną rolę Autor, a hasło ustawią przez „Nie pamiętam hasła”. Bez tego autorem treści będzie Twoje konto.')}</small></div>` : ''}</div>
          <div class="form-foot"><button class="primary" name="_action" value="run">${t('Importuj')}</button></div></form>${summary}`;
      },
    });
  },
} satisfies Plugin;
