import { t } from '@/core/i18n';
import type { Plugin } from '@/core/plugins';
import { escapeHtml } from '@/core/util';
import { importFile, type Report } from './import';

export default {
  slug: 'import-wordpress', name: 'Import z WordPressa', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Przenosi wpisy, strony, kategorie, tagi, komentarze, pola i pliki z pliku eksportu XML.',
  needs: { network: ['*'], files: true },
  register(api) {
    api.addScreen({
      slug: 'import', label: 'Import', icon: 'upload',
      actions: {
        run: async (form, { user }) => {
          const file = form.get('file');
          if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik eksportu.');
          const report = await importFile(await file.text(), user.id, form.get('files') === '1');
          await api.records.prune('report', new Date(Date.now() + 1000).toISOString());
          await api.records.add('report', report);
          return 'Import zakończony.';
        },
      },
      render: async () => {
        const report = (await api.records.list<Report>('report', { perPage: 1 }))[0]?.data;
        const problems = report?.problems.length ? `<h3 style="margin:16px 0 8px">${t('Nie udało się przenieść')}</h3><ul class="plain-list">${report.problems.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : '';
        const summary = report ? `<section class="panel" style="margin-top:16px"><h2>${t('Ostatni import')}</h2><p>${t('Wpisy: {posts}, strony: {pages}, kategorie i tagi: {terms}, komentarze: {comments}, pliki: {files}, pominięte: {skipped}.', { posts: report.posts, pages: report.pages, terms: report.terms, comments: report.comments, files: report.files, skipped: report.skipped })}</p>${problems}</section>` : '';
        return `<form method="post" enctype="multipart/form-data" class="panel"><p class="muted" style="margin-bottom:18px">${t('W starej witrynie wybierz Narzędzia, Eksport, Wszystko i wgraj tutaj pobrany plik. Autorem treści będzie Twoje konto. Ponowny import pominie to, co już przeniesiono.')}</p>
          <div class="fields rows"><div><label class="label" for="file">${t('Plik eksportu (.xml)')}</label><input id="file" type="file" name="file" accept=".xml" required></div><div><label class="toggle"><input type="checkbox" name="files" value="1" checked>${t('Pobierz obrazy i pliki ze starej witryny')}</label></div></div>
          <div class="form-foot"><button class="primary" name="_action" value="run">${t('Importuj')}</button></div></form>${summary}`;
      },
    });
  },
} satisfies Plugin;
