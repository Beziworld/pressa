import { t } from '@/core/i18n';
import { createReadStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { backupFile, createBackup, listBackups, readBackup, removeBackup, restoreBackup } from '@/core/archive';
import { errorResponse } from '@/core/error-page';
import type { Plugin } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { can, checkPassword } from '@/core/users';
import { escapeHtml } from '@/core/util';

const size = (bytes: number): string => (bytes > 1e6 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);

export default {
  slug: 'backup', name: 'Kopie zapasowe', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Kopia bazy i plików w jednym archiwum: na żądanie albo codziennie. Pobieranie i przywracanie z panelu.',
  needs: { files: true, schedule: true },
  settings: [{ title: 'Kopie automatyczne', fields: [
    { name: 'daily', label: 'Twórz kopię codziennie', type: 'toggle', default: true }, { name: 'keep', label: 'Ile kopii zachować', type: 'number', default: 7, min: 1, max: 60, help: 'Starsze znikną po utworzeniu nowej.' },
  ] }],
  register(api) {
    const create = async (): Promise<string> => {
      const name = await createBackup();
      for (const old of listBackups().slice(api.settings().keep)) removeBackup(old.name);
      return name;
    };
    api.addCapability({ name: 'manage_backups', label: 'Kopie zapasowe', help: 'Kopia zawiera wszystkie dane, a jej przywrócenie zastępuje całą witrynę.', powerful: true });
    api.schedule('daily', 'Codzienna kopia zapasowa', create).dailyAt('02:30').when(() => api.settings().daily).timeout(180);
    api.addRoute('download', ({ request, url, user }) => {
      if (!can(user, 'manage_backups')) return errorResponse(403, { request });
      const name = url.searchParams.get('file') ?? '';
      try {
        const file = backupFile(name);
        return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers: { 'Content-Type': 'application/gzip', 'Content-Length': String(statSync(file).size), 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store' } });
      } catch {
        return errorResponse(404, { request, title: 'Nie ma takiej kopii' });
      }
    });
    api.addScreen({
      slug: 'list', label: 'Kopie zapasowe', icon: 'folder', capability: 'manage_backups',
      actions: {
        create: async () => t('Kopia {value} jest gotowa.', { value: await create() }),
        remove: (form) => { removeBackup(String(form.get('file'))); return 'Kopia usunięta.'; },
        restore: async (form, { user }) => {
          if (!(await checkPassword(user.id, String(form.get('password') ?? '')))) throw new Error('Hasło jest nieprawidłowe.');
          const upload = form.get('archive');
          await restoreBackup(upload instanceof File && upload.size ? Buffer.from(await upload.arrayBuffer()) : await readBackup(String(form.get('file') ?? '')));
          return 'Kopia przywrócona. Zaloguj się ponownie.';
        },
      },
      render: () => {
        const copies = listBackups();
        const rows = copies.map((copy) => `<tr><td><a href="/pressa/backup/download?file=${encodeURIComponent(copy.name)}">${escapeHtml(copy.name)}</a></td><td>${size(copy.size)}</td><td class="num">${formatDate(copy.created, { dateStyle: 'medium', timeStyle: 'short' })}</td><td><form method="post" class="actions"><input type="hidden" name="file" value="${escapeHtml(copy.name)}"><button class="plain danger" name="_action" value="remove" data-confirm-text="${t('Usunąć tę kopię?')}">${t('Usuń')}</button></form></td></tr>`).join('');
        return `<div class="filters"><p class="muted">${t('Archiwum zawiera bazę i wgrane pliki. Są w nim skróty haseł i dane z formularzy, więc trzymaj je w bezpiecznym miejscu, także poza tym serwerem.')}</p><form method="post"><button class="primary" name="_action" value="create">${t('Utwórz kopię')}</button></form></div>
          ${rows ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Plik')}</th><th>${t('Rozmiar')}</th><th>${t('Utworzono')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma jeszcze żadnej kopii.')}</div>`}
          <form method="post" enctype="multipart/form-data" class="panel" style="margin-top:16px"><h2>${t('Przywróć kopię')}</h2><div class="fields rows">
            <div><label class="label" for="file">${t('Kopia z serwera')}</label><select id="file" name="file">${copies.map((copy) => `<option>${escapeHtml(copy.name)}</option>`).join('') || `<option value="">${t('Brak kopii')}</option>`}</select></div>
            <div><label class="label" for="archive">${t('Albo plik z dysku')}</label><input id="archive" type="file" name="archive" accept=".gz"></div>
            <div><label class="label" for="password">${t('Twoje hasło')}</label><input id="password" type="password" name="password" autocomplete="current-password" required></div></div>
            <div class="form-foot"><button class="danger" name="_action" value="restore" data-confirm-text="${t('Zastąpić całą zawartość witryny danymi z kopii? Obecne treści i ustawienia znikną.')}">${t('Przywróć kopię')}</button></div></form>`;
      },
    });
  },
} satisfies Plugin;
