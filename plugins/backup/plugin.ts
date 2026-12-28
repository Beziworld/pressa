import { jobList } from '@/admin/jobs';
import { isBusy, listJobs } from '@/core/queue';
import { t } from '@/core/i18n';
import { createReadStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import {
  backupFile,
  backupPassword,
  baseOf,
  completed,
  isGuard,
  listBackups,
  LOST,
  openArchive,
  openBackup,
  openHere,
  plainName,
  removeBackup,
  restoreBackup,
  SEALED,
  sealsHere,
} from '@/core/archive';
import { errorResponse } from '@/core/error-page';
import type { Plugin } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { sureAddress } from '@/core/sure';
import { can, checkPassword } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { bringBack, browse } from './browse';
import {
  AWAY,
  RHYTHMS,
  acceptServer,
  alarm,
  awayIn,
  folderOf,
  knownPrint,
  lock,
  make,
  metPrint,
  remember,
  remoteCopies,
  send,
  sends,
  state,
  tryConnection,
  tryOut,
  useCopy,
  finish,
  unfinished,
  unlock,
  type Settings,
} from './offsite';

const size = (bytes: number): string => (bytes > 1e6 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);

export default {
  slug: 'backup',
  name: 'Kopie zapasowe',
  version: '2.0.0',
  author: 'Beziworld Custom Development',
  description: 'Kopia bazy i plików: codziennie albo na żądanie, zaszyfrowana hasłem, także poza serwerem. Co tydzień próbne przywracanie.',
  provides: ['backup'],
  needs: { files: true, schedule: true, network: ['*'] },
  options: ['backup_state', 'backup_place', 'backup_met', 'backup_server', 'backup_transfer', 'backup_sealed'],
  settings: [
    {
      title: 'Kopie automatyczne',
      fields: [
        { name: 'daily', label: 'Twórz kopie automatycznie', type: 'toggle', default: true },
        {
          name: 'rhythm',
          label: 'Jak często',
          type: 'select',
          required: true,
          default: 'daily',
          options: {
            hourly: 'Co godzinę',
            six: 'Co 6 godzin',
            daily: 'Codziennie w nocy',
            weekly: 'Co tydzień, w nocy z niedzieli na poniedziałek',
          },
          help: 'Kopia ma też wszystkie pliki, więc przy dużej bibliotece rzadszy rytm oszczędza miejsce na dysku.',
          when: { field: 'daily', is: ['1'] },
        },
        {
          name: 'changes',
          label: 'Między pełnymi kopiami zapisuj tylko zmienione pliki',
          type: 'toggle',
          default: false,
          help: 'Oszczędza miejsce i łącze przy dużej bibliotece. Baza jest w każdej kopii w całości. Kopia zmian potrzebuje pełnej, więc pełna nie zniknie, dopóki coś się na niej opiera.',
          when: { field: 'daily', is: ['1'] },
        },
        {
          name: 'whole_days',
          label: 'Pełna kopia co ile dni',
          type: 'number',
          default: 7,
          min: 1,
          max: 60,
          when: { field: 'changes', is: ['1'] },
        },
        {
          name: 'guard',
          label: 'Twórz kopię przed importem i usuwaniem wielu treści',
          type: 'toggle',
          default: true,
          help: 'Obejmuje bazę i tylko te pliki, które zmiana zastąpi albo usunie. Zostaje pięć ostatnich.',
        },
        {
          name: 'check',
          label: 'Co tydzień próbuj przywrócić najnowszą kopię',
          type: 'toggle',
          default: true,
          help: 'Próba odbywa się w osobnej bazie w pamięci i niczego nie zmienia w witrynie.',
        },
      ],
    },
    {
      title: 'Jak długo zachować kopie',
      fields: [
        {
          name: 'keep',
          label: 'Ile najnowszych',
          type: 'number',
          default: 7,
          min: 1,
          max: 200,
          help: 'Starsze znikną po utworzeniu nowej, chyba że zatrzyma je jedno z pól poniżej.',
        },
        {
          name: 'keep_days',
          label: 'Po jednej z tylu ostatnich dni',
          type: 'number',
          default: 0,
          min: 0,
          max: 366,
          help: 'Przydatne, gdy kopia powstaje częściej niż raz dziennie. 0: wcale.',
        },
        { name: 'keep_weeks', label: 'Po jednej z tylu ostatnich tygodni', type: 'number', default: 0, min: 0, max: 104 },
        {
          name: 'keep_months',
          label: 'Po jednej z tylu ostatnich miesięcy',
          type: 'number',
          default: 0,
          min: 0,
          max: 60,
          help: 'Dni, tygodnie i miesiące dotyczą też kopii poza serwerem.',
        },
      ],
    },
    {
      title: 'Kopie poza serwerem',
      fields: [
        {
          name: 'offsite',
          label: 'Dokąd wysyłać kopie',
          type: 'select',
          default: '',
          options: { '': 'Nigdzie', s3: 'Magazyn zgodny z S3', sftp: 'Inny serwer przez SFTP' },
          help: 'Kopia na tym samym serwerze przepada razem z nim. Do S3 pasują między innymi Amazon S3, Cloudflare R2, Backblaze B2, OVH, Hetzner i MinIO.',
        },
        {
          name: 'endpoint',
          label: 'Adres magazynu',
          type: 'url',
          placeholder: 'https://s3.eu-central-1.amazonaws.com',
          when: { field: 'offsite', is: ['s3'] },
        },
        {
          name: 'region',
          label: 'Region',
          type: 'text',
          placeholder: 'us-east-1',
          help: 'Puste pole oznacza region z adresu.',
          when: { field: 'offsite', is: ['s3'] },
        },
        { name: 'bucket', label: 'Nazwa magazynu (bucket)', type: 'text', when: { field: 'offsite', is: ['s3'] } },
        { name: 'host', label: 'Adres serwera', type: 'text', placeholder: 'kopie.example.com', when: { field: 'offsite', is: ['sftp'] } },
        { name: 'port', label: 'Port', type: 'number', default: 22, min: 1, max: 65535, when: { field: 'offsite', is: ['sftp'] } },
        { name: 'user', label: 'Użytkownik', type: 'text', when: { field: 'offsite', is: ['sftp'] } },
        { name: 'server_password', label: 'Hasło użytkownika', type: 'secret', when: { field: 'offsite', is: ['sftp'] } },
        {
          name: 'directory',
          label: 'Katalog na serwerze',
          type: 'text',
          placeholder: 'kopie',
          help: 'Puste pole oznacza katalog domowy tego konta.',
          when: { field: 'offsite', is: ['sftp'] },
        },
        {
          name: 'folder',
          label: 'Folder',
          type: 'text',
          help: 'Puste pole oznacza nazwę utworzoną z domeny. Każda witryna potrzebuje własnego folderu.',
          when: { field: 'offsite', is: ['s3', 'sftp'] },
        },
        { name: 'key', label: 'Identyfikator klucza', type: 'text', when: { field: 'offsite', is: ['s3'] } },
        { name: 'secret', label: 'Klucz', type: 'secret', when: { field: 'offsite', is: ['s3'] } },
        {
          name: 'password',
          label: 'Hasło do kopii',
          type: 'secret',
          help: 'Co najmniej 12 znaków. Kopie są szyfrowane, zanim opuszczą serwer. Zapisz to hasło w innym miejscu: bez niego nikt nie otworzy kopii, my też nie. Kopie na tym serwerze zaszyfrujesz tym samym hasłem na ekranie Kopie zapasowe.',
          when: { field: 'offsite', is: ['s3', 'sftp'] },
        },
        {
          name: 'lock_days',
          label: 'Zablokuj usuwanie na tyle dni',
          type: 'number',
          default: 0,
          min: 0,
          max: 3650,
          help: 'Przez ten czas nikt nie usunie ani nie podmieni kopii, nawet z Twoim kluczem i nawet Ty. Chroni przed włamaniem na serwer. Magazyn musi mieć włączony Object Lock. 0: bez blokady.',
          when: { field: 'offsite', is: ['s3'] },
        },
        {
          name: 'keep_offsite',
          label: 'Ile najnowszych kopii zachować w magazynie',
          type: 'number',
          default: 30,
          min: 1,
          max: 1000,
          when: { field: 'offsite', is: ['s3', 'sftp'] },
        },
      ],
    },
  ],
  register(api) {
    const settings = (): Settings => api.settings() as Settings;
    /** Every step ends with a look at what should be said, also when it failed. */
    const told = async <T>(work: () => Promise<T>): Promise<T> => {
      try {
        return await work();
      } finally {
        warn();
      }
    };
    const warn = (): void => {
      const text = alarm(settings());
      api.notice(text ? { type: 'warning', text, link: { screen: 'list', label: 'Kopie zapasowe' } } : null);
    };
    const create = (byHand: boolean): Promise<string> => told(() => make(settings(), byHand));
    warn();
    api.handleJob('create', async () => t('Kopia {value} jest gotowa.', { value: await create(true) }));
    api.addCapability({
      name: 'manage_backups',
      label: 'Kopie zapasowe',
      help: 'Kopia zawiera wszystkie dane, a jej przywrócenie zastępuje całą witrynę.',
      powerful: true,
    });
    api
      .schedule('daily', 'Kopia zapasowa', () => create(false))
      .follow(() => RHYTHMS[String(settings().rhythm)] ?? RHYTHMS.daily)
      .when(() => !!settings().daily)
      .timeout(180);
    api
      .schedule('check', 'Próbne przywracanie kopii', () => told(() => tryOut(settings())))
      .weeklyOn(0, '03:30')
      .when(() => settings().check !== false)
      .timeout(120);
    api
      .schedule('watch', 'Pilnowanie kopii zapasowych', async () => {
        if (!state().since) await remember({ since: new Date().toISOString() });
        await finish(settings()).catch((error) => console.error('[backup]', error.message));
        warn();
      })
      .hourlyAt(50)
      .timeout(180);
    api.addRoute('download', ({ request, url, user, sure }) => {
      if (!can(user, 'manage_backups')) return errorResponse(403, { request });
      if (!sure)
        return new Response(null, {
          status: 302,
          headers: { Location: sureAddress(url.pathname + url.search), 'Cache-Control': 'private, no-store' },
        });
      const name = url.searchParams.get('file') ?? '';
      try {
        const file = backupFile(name);
        return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
          headers: {
            'Content-Type': name.endsWith(SEALED) ? 'application/octet-stream' : 'application/gzip',
            'Content-Length': String(statSync(file).size),
            'Content-Disposition': `attachment; filename="${name}"`,
            'Cache-Control': 'private, no-store',
          },
        });
      } catch {
        return errorResponse(404, { request, title: 'Nie ma takiej kopii' });
      }
    });
    api.addScreen({
      slug: 'list',
      label: 'Kopie zapasowe',
      icon: 'folder',
      capability: 'manage_backups',
      group: 'system',
      guarded: ['remove', 'piece', 'trust', 'lock', 'unlock'],
      actions: {
        create: async (_, { user }) => {
          if (await isBusy('backup/create')) throw new Error('Kopia właśnie powstaje.');
          await api.addJob('create', 'Kopia zapasowa', {}, user.id);
          return 'Kopia powstaje. Możesz zamknąć tę stronę.';
        },
        // The first copy of the new kind is made at once, so the trial and the next copies of changes have something to lean on.
        lock: async (form, { user }) => {
          await lock(String(form.get('new_password') ?? '').trim(), String(form.get('again') ?? '').trim());
          if (!(await isBusy('backup/create'))) await api.addJob('create', 'Kopia zapasowa', {}, user.id);
          return 'Nowe kopie będą zaszyfrowane tym hasłem. Pierwsza właśnie powstaje. Zapisz hasło w innym miejscu.';
        },
        unlock: async (_, { user }) => {
          await unlock();
          if (!(await isBusy('backup/create'))) await api.addJob('create', 'Kopia zapasowa', {}, user.id);
          return 'Nowe kopie na tym serwerze nie będą zaszyfrowane. Starsze zaszyfrowane nadal wymagają hasła.';
        },
        check: async () => {
          const found = await told(() => tryOut(settings()));
          return found
            ? found.missing
              ? t('Bazę da się przywrócić, ale brakuje plików z biblioteki: {count}.', { count: found.missing })
              : t('Kopię da się przywrócić. Treści: {posts}, konta: {users}, pliki: {files}.', {
                  posts: found.posts,
                  users: found.users,
                  files: found.files,
                })
            : 'Nie ma jeszcze żadnej kopii.';
        },
        connect: async () => {
          await tryConnection(settings());
          return 'Połączenie z magazynem działa.';
        },
        trust: async (form) => {
          await acceptServer(settings(), String(form.get('print') ?? ''));
          await tryConnection(settings());
          return 'Klucz serwera jest zapamiętany, a połączenie działa.';
        },
        send: async (form) => {
          await told(() => send(settings(), String(form.get('file'))));
          return 'Kopia jest poza serwerem.';
        },
        remove: (form) => {
          const name = String(form.get('file'));
          if (listBackups().some((copy) => baseOf(copy.name) === plainName(name)))
            throw new Error('Na tej kopii opierają się kopie zmian. Usuń najpierw je.');
          removeBackup(name);
          return 'Kopia usunięta.';
        },
        piece: (form, { user }) => bringBack(settings(), form, user),
        restore: async (form, { user }) => {
          if (!(await checkPassword(user.id, String(form.get('password') ?? '')))) throw new Error('Hasło jest nieprawidłowe.');
          const upload = form.get('archive');
          const name = String(form.get('file') ?? '');
          const password = String(form.get('archive_password') ?? '').trim() || backupPassword();
          if (upload instanceof File && upload.size)
            await restoreBackup(
              completed(await openArchive(upload.stream() as unknown as AsyncIterable<Buffer>, password), openHere(password)),
            );
          else if (awayIn(name)) await useCopy(settings(), awayIn(name), restoreBackup, password);
          else await restoreBackup(openBackup(name, password));
          return 'Kopia przywrócona. Zaloguj się ponownie.';
        },
      },
      render: async ({ params, user }) => {
        if (params.get('file')) return browse(settings(), params.get('file')!, params, user);
        const copies = listBackups();
        const { offsite } = settings();
        const { made, sent, checked } = state();
        let remote: Awaited<ReturnType<typeof remoteCopies>> = [];
        let trouble = '';
        const met = offsite === 'sftp' ? metPrint(settings()) : '';
        const folder = offsite ? await folderOf(settings()) : '';
        if (offsite)
          await remoteCopies(settings()).then(
            (list) => {
              remote = list;
            },
            (error) => {
              trouble = t(error.message);
            },
          );
        const when = (value?: string): string =>
          value ? formatDate(value, { dateStyle: 'medium', timeStyle: 'short' }) : t('jeszcze nie');
        const line = (label: string, value: string, error?: string): string =>
          `<tr><th scope="row">${label}</th><td>${escapeHtml(value)}${error ? `<br><b class="danger">${escapeHtml(error)}</b>` : ''}</td></tr>`;
        const status = `<section class="panel"><h2>${t('Stan kopii')}</h2><div class="table-wrap"><table class="list"><tbody>
          ${line(t('Ostatnia kopia'), made ? `${when(made.at)}, ${size(made.size)}` : when(copies.find((copy) => !isGuard(copy.name))?.created), made?.small ? t('Jest dużo mniejsza niż zwykle.') : '')}
          ${line(t('Szyfrowanie na tym serwerze'), sealsHere() ? t('włączone') : t('wyłączone, plik kopii odczyta każdy, kto go zdobędzie'), sealsHere() && !backupPassword() ? t(LOST) : '')}
          ${line(t('Poza serwerem'), offsite ? `${when(sent?.at)}, ${t('folder {name}', { name: folder })}${offsite === 'sftp' && knownPrint(settings()) ? `, ${t('klucz serwera')} ${knownPrint(settings())}` : ''}` : t('wyłączone, kopie zginą razem z serwerem'), trouble || sent?.error || (unfinished() ? t('Wysyłanie {name} przerwało się i ruszy dalej w ciągu godziny.', { name: unfinished()!.name }) : ''))}
          ${met ? line(t('Klucz serwera'), met, t('Porównaj go z odciskiem podanym przez hosting. Hasło nie zostanie wysłane, dopóki go nie zaakceptujesz.')) : ''}
          ${line(t('Próbne przywrócenie'), checked?.found && !checked.error ? `${when(checked.at)}. ${t('Treści: {posts}, konta: {users}, pliki: {files}.', { posts: checked.found.posts, users: checked.found.users, files: checked.found.files })}` : when(checked?.error ? checked.at : undefined), checked?.error || (checked?.found?.missing ? t('Brakuje plików z biblioteki: {count}.', { count: checked.found.missing }) : ''))}
          </tbody></table></div><form method="post" class="inline form-foot"><button name="_action" value="check" data-busy>${t('Sprawdź teraz')}</button>${offsite ? `<button name="_action" value="connect" data-busy>${t('Sprawdź połączenie')}</button>${met ? `<input type="hidden" name="print" value="${escapeHtml(met)}"><button class="danger" name="_action" value="trust" data-confirm-text="${escapeHtml(t('Zaakceptować ten klucz serwera? {print}', { print: met }))}">${t('Zaakceptuj klucz serwera')}</button>` : ''}` : `<a class="button" href="/admin/plugins/backup">${t('Włącz kopie poza serwerem')}</a>`}</form></section>`;
        const away = remote.length
          ? `<section class="panel"><h2>${t('W magazynie')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Plik')}</th><th>${t('Rozmiar')}</th><th>${t('Utworzono')}</th><th></th></tr></thead><tbody>${remote
              .slice(0, 50)
              .map(
                (copy) =>
                  `<tr><td>${escapeHtml(copy.name)}</td><td>${size(copy.size)}</td><td class="num">${when(copy.at)}</td><td><a class="button plain" href="?file=${encodeURIComponent(AWAY + copy.name)}">${t('Przywróć wybrane')}</a></td></tr>`,
              )
              .join(
                '',
              )}</tbody></table></div><p class="muted">${t('Tych kopii nie da się usunąć przyciskiem w panelu. Pełną ochronę daje klucz bez prawa do usuwania albo blokada plików w magazynie.')}</p></section>`
          : '';
        const names = new Set(remote.map((copy) => copy.name));
        const rows = copies
          .map(
            (copy) =>
              `<tr><td><a data-sure href="/pressa/backup/download?file=${encodeURIComponent(copy.name)}">${escapeHtml(copy.name)}</a>${isGuard(copy.name) ? `<br><small class="muted">${t('Przed dużą zmianą, bez pozostałych plików')}</small>` : baseOf(copy.name) ? `<br><small class="muted">${t('Tylko zmiany, razem z {name}', { name: baseOf(copy.name) })}</small>` : ''}${copy.name.endsWith(SEALED) ? `<br><small class="muted">${t('Zaszyfrowana')}</small>` : ''}</td><td>${size(copy.size)}</td><td class="num">${formatDate(copy.created, { dateStyle: 'medium', timeStyle: 'short' })}</td><td><form method="post" class="actions"><a class="button plain" href="?file=${encodeURIComponent(copy.name)}">${t('Przywróć wybrane')}</a><input type="hidden" name="file" value="${escapeHtml(copy.name)}">${sends(settings()) && !isGuard(copy.name) && !names.has(plainName(copy.name) + SEALED) ? `<button class="plain" name="_action" value="send" data-busy>${t('Wyślij poza serwer')}</button>` : ''}<button class="plain danger" name="_action" value="remove" data-confirm-text="${t('Usunąć tę kopię?')}">${t('Usuń')}</button></form></td></tr>`,
          )
          .join('');
        const jobs = jobList((await listJobs('backup', 1)).filter((job) => job.status !== 'done'));
        return `${jobs}${status}<div class="filters"><p class="muted">${t('Archiwum zawiera bazę i wgrane pliki. Są w nim skróty haseł i dane z formularzy, więc trzymaj je w bezpiecznym miejscu, także poza tym serwerem.')}</p><form method="post"><button class="primary" name="_action" value="create">${t('Utwórz kopię')}</button></form></div>
          ${rows ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Plik')}</th><th>${t('Rozmiar')}</th><th>${t('Utworzono')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="panel empty">${t('Nie ma jeszcze żadnej kopii.')}</div>`}
          ${away}
          <form method="post" class="panel"><h2>${t('Hasło do kopii')}</h2>
            <p>${t('Z hasłem każda nowa kopia jest zaszyfrowana: ręczna, automatyczna, sprzed dużej zmiany i wysłana poza serwer. Chroni to plik, który ktoś pobierze albo wykradnie. Nie chroni przed kimś, kto przejmie serwer, bo hasło jest na nim zapisane, żeby kopie powstawały same.')}</p>
            <p class="muted">${t('Starsze kopie się nie zmieniają. Niezaszyfrowane nadal odczyta każdy, a zaszyfrowane wcześniejszym hasłem wymagają tamtego hasła.')}</p>
            <p class="notice warning">${t('Zapisz hasło w innym miejscu. Kto je zgubi, traci kopie: bez hasła nikt ich nie otworzy, my też nie.')}</p>
            <div class="fields rows">
            <div><label class="label" for="new_password">${sealsHere() ? t('Nowe hasło do kopii') : t('Hasło do kopii')}</label><input id="new_password" type="password" name="new_password" autocomplete="new-password" minlength="12" required><small>${t('Co najmniej 12 znaków.')}${offsite && !sealsHere() && backupPassword() ? ` ${t('Zastąpi obecne hasło kopii poza serwerem. Możesz wpisać to samo.')}` : ''}</small></div>
            <div><label class="label" for="again">${t('Powtórz hasło do kopii')}</label><input id="again" type="password" name="again" autocomplete="new-password" minlength="12" required></div></div>
            <div class="form-foot"><button class="primary" name="_action" value="lock">${sealsHere() ? t('Zmień hasło') : t('Włącz szyfrowanie')}</button>${sealsHere() ? `<button class="danger" name="_action" value="unlock" formnovalidate data-confirm-text="${escapeHtml(t('Wyłączyć szyfrowanie? Nowe kopie na tym serwerze odczyta każdy, kto zdobędzie plik.'))}">${t('Wyłącz szyfrowanie')}</button>` : ''}</div></form>
          <form method="post" enctype="multipart/form-data" class="panel"><h2>${t('Przywróć kopię')}</h2><div class="fields rows">
            <div><label class="label" for="file">${t('Zapisana kopia')}</label><select id="file" name="file">${[...copies.map(({ name }) => [name, name]), ...remote.map(({ name }) => [AWAY + name, `${name} (${t('poza serwerem')})`])].map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join('') || `<option value="">${t('Brak kopii')}</option>`}</select></div>
            <div><label class="label" for="archive">${t('Albo plik z dysku')}</label><input id="archive" type="file" name="archive" accept=".gz,.enc"><small>${t('Wysyłany plik musi zmieścić się w pamięci serwera. Dużą kopię przywróć poleceniem restore.')}</small></div>
            <div><label class="label" for="archive_password">${t('Hasło do kopii, jeśli jest zaszyfrowana')}</label><input id="archive_password" type="password" name="archive_password" autocomplete="off"><small>${t('Puste pole oznacza obecne hasło. Kopia sprzed jego zmiany wymaga wcześniejszego.')}</small></div>
            <div><label class="label" for="password">${t('Twoje hasło')}</label><input id="password" type="password" name="password" autocomplete="current-password" required></div></div>
            <div class="form-foot"><button class="danger" name="_action" value="restore" data-confirm-text="${t('Zastąpić całą zawartość witryny danymi z kopii? Obecne treści i ustawienia znikną.')}">${t('Przywróć kopię')}</button></div></form>`;
      },
    });
  },
} satisfies Plugin;
