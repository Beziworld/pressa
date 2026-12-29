import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import type { Change } from '../src/core/config-files.ts';

process.chdir(path.join(import.meta.dirname, '..'));
if (existsSync('.env')) process.loadEnvFile('.env');

type Flags = Record<string, string | boolean | undefined>;
interface Command {
  usage: string;
  about: string;
  run: (args: string[], flags: Flags) => Promise<void> | void;
}
class Problem extends Error {}
const text = (flags: Flags, name: string, fallback = ''): string => (typeof flags[name] === 'string' ? (flags[name] as string) : fallback);

const address = (flags: Flags = {}): string => {
  const host = text(flags, 'host', process.env.HOST || '127.0.0.1');
  return `http://${['0.0.0.0', '::'].includes(host) ? '127.0.0.1' : host}:${text(flags, 'port', process.env.PORT || '4321')}`;
};
function start(command: string, args: string[], env: Record<string, string> = {}): Promise<number> {
  const child = spawn(process.execPath, [command, ...args], {
    stdio: 'inherit',
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', ...env },
  });
  // The terminal sends Ctrl+C to the whole group, so this process only waits for the server to finish.
  process.on('SIGINT', () => undefined);
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  return new Promise((resolve, reject) => child.on('exit', (code) => resolve(code ?? 0)).on('error', reject));
}
const astro = (...args: string[]): Promise<number> => start('node_modules/astro/bin/astro.mjs', args);

/** The first request starts the timer of the schedule, so a quiet site also runs its tasks. */
async function wake(url: string): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (
      await fetch(`${url}/admin/login`, { redirect: 'manual' }).then(
        () => true,
        () => false,
      )
    )
      return console.log(`\n  Pressa: ${url}\n  Panel:  ${url}/admin\n`);
  }
}

/** Calls the running server, because plugins and themes exist only there. */
async function callServer(path: string, subject: string, flags: Flags, body = ''): Promise<any> {
  const { signCall } = await import('../src/core/signed.ts');
  const stamp = String(Date.now());
  const response = await fetch(`${address(flags)}/pressa/${path}`, {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/json', 'X-Pressa-Time': stamp, 'X-Pressa-Signature': signCall(stamp, subject) },
  }).catch(() => {
    throw new Problem(`Serwer nie odpowiada pod adresem ${address(flags)}. Uruchom go: npm run pressa serve`);
  });
  const data = await response.json().catch(() => null);
  if (!data) throw new Problem('Serwer odrzucił wywołanie. Polecenie i serwer muszą używać tego samego DATA_DIR.');
  if (data.error) throw new Problem(data.error);
  return data;
}

const callSchedule = (task: string, flags: Flags): Promise<any> =>
  callServer(`schedule?task=${encodeURIComponent(task)}`, `schedule:${task}`, flags);
const callConfig = (mode: string, flags: Flags, files: unknown = {}): Promise<any> => {
  const body = JSON.stringify(files);
  return callServer(`config?mode=${mode}`, `config:${mode}:${body}`, flags, body);
};

/** Folder with the sites that share this copy of the application. */
const SITES = process.env.SITES_DIR || 'sites';
const callSites = (input: unknown, flags: Flags): Promise<any> => {
  const body = JSON.stringify(input);
  return callServer('sites/run', `sites:${body}`, flags, body);
};

async function connected() {
  const db = await import('../src/core/db.ts');
  if (!db.dbConfig()) throw new Problem('Pressa nie jest jeszcze zainstalowana. Użyj: npm run pressa install');
  await (await import('../src/core/options.ts')).loadOptions();
  return db;
}
async function account(login: string | undefined) {
  if (!login) throw new Problem('Podaj login konta.');
  const db = await connected();
  const row = await db.get<{ id: number; login: string; email: string; name: string }>(
    'SELECT id, login, email, name FROM {users} WHERE login = ? OR email = ?',
    login,
    login,
  );
  if (!row) throw new Problem(`Nie ma konta „${login}”.`);
  return { db, user: row };
}
const newPassword = (flags: Flags): string =>
  text(flags, 'password', process.env.PRESSA_PASSWORD || '') || randomBytes(12).toString('base64url');

function scaffold(kind: 'theme' | 'plugin', slug: string | undefined): string {
  if (!slug || !/^[a-z][a-z0-9-]{1,40}$/.test(slug))
    throw new Problem('Podaj nazwę z małych liter, cyfr i myślników, na przykład: moja-nazwa');
  const dir = `${kind}s/${slug}`;
  if (existsSync(dir)) throw new Problem(`Katalog ${dir} już istnieje.`);
  return dir;
}
const titleOf = (slug: string): string => slug.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase());

/** Brings a version from the official repository: a fix of the present line, or the newest version of a higher one. */
async function bringVersion(kind: 'fix' | 'next', onlyShow: boolean, agreed: boolean): Promise<void> {
  const { canInstall, checkUpdates, installUpdate, isPackage, notesFor, updateOffers, VERSION } = await import('../src/core/updates.ts');
  const state = await checkUpdates();
  if (state.error) throw new Problem(state.error);
  const { fix, next } = updateOffers();
  const release = kind === 'fix' ? fix : next;
  if (!release)
    return console.log(
      kind === 'fix'
        ? `Pressa ${VERSION} ma wszystkie poprawki.${next ? ` Jest też nowa wersja ${next.version}: npm run pressa upgrade` : ''}`
        : `Nie ma nowszej wersji niż ${VERSION}.`,
    );
  console.log(`${VERSION} → ${release.version}\n\n${notesFor(release.notes, 'pl')}\n`);
  if (kind === 'next' && fix) throw new Problem(`Najpierw zainstaluj poprawkę ${fix.version}: npm run pressa update`);
  if (onlyShow || !agreed)
    return console.log(kind === 'fix' ? 'Zainstaluje ją: npm run pressa update' : 'Przejdziesz na nią: npm run pressa upgrade -- --yes');
  if (canInstall()) {
    console.log(
      `Zainstalowana wersja ${await installUpdate(release.version)}. Uruchom Pressę ponownie, jeśli nie robi tego za Ciebie hosting.`,
    );
    return;
  }
  if (isPackage()) throw new Problem('Na Windows zatrzymaj Pressę i rozpakuj nową paczkę na obecne pliki.');
  // An installation from the repository: the steps are done one by one, and the first that fails stops the rest.
  const { createBackup } = await import('../src/core/archive.ts');
  const { execFileSync } = await import('node:child_process');
  const ran = (program: string, ...args: string[]): void => {
    console.log(`> ${program} ${args.join(' ')}`);
    execFileSync(program, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  };
  if (execFileSync('git', ['status', '--porcelain', '--untracked-files=no']).toString().trim())
    throw new Problem('Masz w kodzie zmiany, których nie ma w git. Zapisz je najpierw commitem.');
  if (!/^\d+\.\d+\.\d+(-[a-z]+\.\d+)?$/.test(release.version)) throw new Problem('Nieznana wersja.');
  console.log(`Kopia: ${await createBackup()}`);
  ran('git', 'fetch', '--tags', 'origin');
  ran('git', 'checkout', `v${release.version}`);
  ran('npm', 'ci');
  ran('npm', 'run', 'build');
  console.log(`Gotowe. Uruchom Pressę ponownie, żeby działała wersja ${release.version}.`);
}

/**
 * Opens a copy from a file, together with the whole copy it is based on from the same folder. An
 * encrypted one takes the password from BACKUP_PASSWORD, and without it the one saved on this site.
 */
async function openCopy(file: string): Promise<AsyncIterable<Buffer>> {
  const { backupPassword, completed, openArchive } = await import('../src/core/archive.ts');
  const { isSealed } = await import('../src/core/vault.ts');
  const start: Buffer[] = [];
  for await (const part of createReadStream(file, { end: 7 })) start.push(part as Buffer);
  let password = process.env.BACKUP_PASSWORD ?? '';
  if (!password && isSealed(Buffer.concat(start))) {
    // A copy can be opened also where there is no site, or where its database does not answer.
    if ((await import('../src/core/db.ts')).dbConfig())
      await (await import('../src/core/options.ts')).loadOptions().then(
        () => {
          password = backupPassword();
        },
        () => undefined,
      );
    if (!password) throw new Problem('Ta kopia jest zaszyfrowana. Podaj hasło w zmiennej BACKUP_PASSWORD.');
  }
  const open = (name: string): Promise<AsyncIterable<Buffer>> => openArchive(createReadStream(name) as AsyncIterable<Buffer>, password);
  return completed(await open(file), async (name, use) => {
    const base = [name, `${name}.enc`].map((item) => path.join(path.dirname(file), item)).find((item) => existsSync(item));
    if (!base) throw new Problem(`Ta kopia zawiera tylko zmiany. Połóż obok niej kopię ${name}.`);
    return use(await open(base));
  });
}

const commands: Record<string, Command> = {
  serve: {
    usage: 'serve [--port 4321] [--host 127.0.0.1] [--prod]',
    about: 'Uruchamia serwer lokalny. Z --prod buduje projekt i startuje wersję produkcyjną.',
    run: async (_, flags) => {
      const url = address(flags);
      const { hostname, port } = new URL(url);
      const host = text(flags, 'host', process.env.HOST || hostname);
      void wake(url);
      if (!flags.prod) {
        process.exitCode = await astro('dev', '--host', host, '--port', port);
        return;
      }
      const failed = await astro('build');
      if (failed) {
        process.exitCode = failed;
        return;
      }
      process.exitCode = await start('dist/server/entry.mjs', [], { HOST: host, PORT: port, SITE_URL: process.env.SITE_URL || url });
    },
  },
  install: {
    usage: 'install [--driver sqlite|mysql|postgres] [--title] [--login] [--email] [--password] [--language pl|en|de] [--empty]',
    about: 'Instaluje witrynę bez przeglądarki. O brakujące dane zapyta.',
    run: async (_, flags) => {
      const { dbConfig } = await import('../src/core/db.ts');
      const { databaseProblem, install, setupDatabase } = await import('../src/core/install.ts');
      const prompt = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : null;
      const ask = async (name: string, question: string, fallback = ''): Promise<string> =>
        text(flags, name) || (prompt ? (await prompt.question(`${question}${fallback ? ` [${fallback}]` : ''}: `)).trim() : '') || fallback;
      try {
        if (!dbConfig()) {
          const { defaultPort, driverName } = await import('../src/core/db.ts');
          const driver = driverName(await ask('driver', 'Baza: sqlite, mysql (także MariaDB) albo postgres', 'sqlite'));
          const prefix = text(flags, 'db-prefix', 'pr_');
          await setupDatabase(
            driver === 'sqlite'
              ? { driver, prefix }
              : {
                  driver,
                  prefix,
                  host: await ask('db-host', 'Serwer bazy', '127.0.0.1'),
                  port: Number(await ask('db-port', 'Port', String(defaultPort(driver)))),
                  database: await ask('db-name', 'Nazwa bazy', 'pressa'),
                  user: await ask('db-user', 'Użytkownik bazy'),
                  password: process.env.DB_PASSWORD ?? (await ask('db-password', 'Hasło bazy')),
                },
          );
        }
        const login = await ask('login', 'Login administratora', 'admin');
        const email = await ask('email', 'E-mail administratora');
        const title = await ask('title', 'Nazwa witryny', 'Pressa');
        const password = newPassword(flags);
        await install({ site_title: title, login, email, password, samples: !flags.empty, language: text(flags, 'language') || undefined });
        console.log(
          `Witryna jest gotowa.\nLogin: ${login}${flags.password || process.env.PRESSA_PASSWORD ? '' : `\nHasło: ${password}`}\nUruchom ją: npm run pressa serve`,
        );
      } catch (error: any) {
        throw error?.code ? new Problem(databaseProblem(error)) : error;
      } finally {
        prompt?.close();
      }
    },
  },
  'schedule:run': {
    usage: 'schedule:run [zadanie]',
    about: 'Wykonuje zadania, na które przyszła pora, albo jedno wskazane. Do crona serwera, co minutę.',
    run: async ([task = ''], flags) => {
      const result = await callSchedule(task, flags);
      if (task)
        console.log(
          `${task}: ${result.status === 'ok' ? 'wykonane' : 'błąd'}${result.output ? ` (${result.output})` : ''}, ${result.duration} ms`,
        );
      else console.log(result.done.length ? `Wykonane: ${result.done.join(', ')}` : 'Żadne zadanie nie czeka.');
      if (result.status === 'failed') process.exitCode = 1;
    },
  },
  'schedule:list': {
    usage: 'schedule:list',
    about: 'Wypisuje zadania z harmonogramem i następnym uruchomieniem.',
    run: async (_, flags) => {
      for (const task of await callSchedule('list', flags))
        console.log(
          `${task.expression.padEnd(16)} ${task.name.padEnd(24)} ${task.next?.slice(0, 16).replace('T', ' ') ?? '-'} UTC  ${task.label}`,
        );
    },
  },
  safe: {
    usage: 'safe <on|off>',
    about: 'Włącza albo wyłącza tryb awaryjny: Pressę bez wtyczek i z prostym motywem.',
    run: async ([state]) => {
      if (state !== 'on' && state !== 'off') throw new Problem('Podaj on albo off.');
      await connected();
      const { setOption } = await import('../src/core/options.ts');
      await setOption('safe_mode', state === 'on');
      console.log(
        state === 'on'
          ? 'Tryb awaryjny jest włączony. Wyłączysz go w panelu, w Narzędziach, albo poleceniem safe off.'
          : 'Tryb awaryjny jest wyłączony.',
      );
    },
  },
  freeze: {
    usage: 'freeze <on|off> [--note]',
    about: 'Wstrzymuje albo przywraca wszystkie zmiany na witrynie i w panelu. Czytanie, logowanie i kopie działają dalej.',
    run: async ([state], flags) => {
      if (state !== 'on' && state !== 'off') throw new Problem('Podaj on albo off.');
      await connected();
      const { freeze, thaw } = await import('../src/core/freeze.ts');
      await (state === 'on' ? freeze({ note: typeof flags.note === 'string' ? flags.note : '' }) : thaw());
      console.log(
        state === 'on'
          ? 'Zmiany są wstrzymane. Przywrócisz je w panelu, w Narzędziach, albo poleceniem freeze off.'
          : 'Zmiany znów działają.',
      );
    },
  },
  'user:password': {
    usage: 'user:password <login> [--password]',
    about: 'Ustawia nowe hasło i wylogowuje konto ze wszystkich urządzeń. Bez --password wylosuje hasło.',
    run: async ([login], flags) => {
      const { db, user } = await account(login);
      const { hashPassword } = await import('../src/core/users.ts');
      const { knownOf, passwordFault } = await import('../src/core/passwords.ts');
      const password = newPassword(flags);
      const problem = await passwordFault(password, knownOf(user));
      if (problem) throw new Problem(problem);
      await db.run('UPDATE {users} SET password = ?, password_at = ? WHERE id = ?', await hashPassword(password), db.now(), user.id);
      await db.run('DELETE FROM {sessions} WHERE user_id = ?', user.id);
      console.log(`Hasło konta ${user.login} zmienione.${flags.password ? '' : ` Nowe hasło: ${password}`}`);
    },
  },
  'user:2fa-off': {
    usage: 'user:2fa-off <login>',
    about: 'Wyłącza 2FA konta, którego właściciel stracił telefon i kody zapasowe.',
    run: async ([login]) => {
      const { db, user } = await account(login);
      await db.run('DELETE FROM {two_factor} WHERE user_id = ?', user.id);
      console.log(`2FA konta ${user.login} jest wyłączone.`);
    },
  },
  unblock: {
    usage: 'unblock [adres]',
    about: 'Zdejmuje blokadę z adresu IP i już go nie blokuje. Bez adresu zdejmuje wszystkie blokady.',
    run: async ([address]) => {
      await connected();
      const { lift, liftAll } = await import('../src/core/shield.ts');
      if (!address) return console.log(`Zdjęte blokady: ${await liftAll()}. Strona zauważy to w ciągu 20 sekund.`);
      const { option, setOption } = await import('../src/core/options.ts');
      await lift(address);
      await setOption('shield_trusted', `${option('shield_trusted')}\n${address}`.trim());
      console.log(`Adres ${address} jest odblokowany. Strona zauważy to w ciągu 20 sekund.`);
    },
  },
  backup: {
    usage: 'backup',
    about: 'Tworzy archiwum bazy i plików w katalogu danych. Gdy w panelu jest hasło do kopii, archiwum jest zaszyfrowane.',
    run: async () => {
      const { dataDir } = await connected();
      const { createBackup } = await import('../src/core/archive.ts');
      console.log(path.join(dataDir('backups'), await createBackup()));
    },
  },
  restore: {
    usage: 'restore <plik.tar.gz|plik.tar.gz.enc> --yes',
    about:
      'Zastępuje całą witrynę danymi z archiwum. Potem uruchom serwer ponownie. Hasło do zaszyfrowanej kopii podaj w zmiennej BACKUP_PASSWORD, chyba że to obecne hasło tej witryny.',
    run: async ([file], flags) => {
      if (!file || !existsSync(file)) throw new Problem('Podaj ścieżkę do archiwum.');
      if (!flags.yes) throw new Problem('Obecne treści i ustawienia znikną. Dodaj --yes, aby potwierdzić.');
      await connected();
      const { restoreBackup } = await import('../src/core/archive.ts');
      await restoreBackup(await openCopy(file));
      console.log('Kopia przywrócona.');
    },
  },
  'backup:check': {
    usage: 'backup:check <plik>',
    about: 'Sprawdza, czy kopię da się przywrócić, bez zmian w witrynie. Hasło do zaszyfrowanej kopii podaj w zmiennej BACKUP_PASSWORD.',
    run: async ([file]) => {
      if (!file || !existsSync(file)) throw new Problem('Podaj ścieżkę do archiwum.');
      const { checkBackup } = await import('../src/core/archive.ts');
      const found = await checkBackup(await openCopy(file));
      if (found.missing)
        throw new Problem(`Bazę da się przywrócić, ale w kopii brakuje plików z biblioteki: ${found.missing} z ${found.files}.`);
      console.log(`Kopia jest dobra. Treści: ${found.posts}, konta: ${found.users}, pliki: ${found.files}.`);
    },
  },
  update: {
    usage: 'update [--check]',
    about: 'Instaluje najnowszą poprawkę obecnej wersji. Z --check tylko sprawdza, czy jest.',
    run: async (_, flags) => {
      await connected();
      await bringVersion('fix', flags.check === true, true);
    },
  },
  upgrade: {
    usage: 'upgrade [--yes]',
    about: 'Przechodzi na nową wersję, na przykład z 1.2 na 1.3. Bez --yes pokazuje, co się zmieni.',
    run: async (_, flags) => {
      await connected();
      await bringVersion('next', flags.yes !== true, flags.yes === true);
    },
  },
  'db:check': {
    usage: 'db:check [--fix]',
    about: 'Sprawdza spójność bazy. Z --fix robi kopię i naprawia to, co da się naprawić bez strat.',
    run: async (_, flags) => {
      await connected();
      const { checkDatabase, kindName, repairDatabase } = await import('../src/core/db-check.ts');
      const list = await checkDatabase();
      if (!list.length) return console.log('Baza jest spójna.');
      for (const item of list)
        console.log(
          `${item.safe ? 'do naprawy' : 'do obejrzenia'}: ${kindName(item.kind)}, ${item.table}${item.column ? `.${item.column} → ${item.target}` : ''}, ${item.total}${item.note ? ` (${item.note})` : ''}`,
        );
      if (!flags.fix)
        throw new Problem(
          list.some((item) => item.safe) ? 'Dodaj --fix, aby naprawić.' : 'Tego nie naprawiamy sami. Przywróć kopię albo poproś o pomoc.',
        );
      const { createBackup } = await import('../src/core/archive.ts');
      console.log(`Kopia: ${await createBackup()}`);
      console.log(`Naprawione wiersze: ${await repairDatabase(list)}.`);
    },
  },
  'backup:drill': {
    usage: 'backup:drill <plik> [--keep]',
    about:
      'Ćwiczenie awarii: odtwarza witrynę z kopii w osobnym katalogu, uruchamia ją i mierzy czas. Działającej witryny nie zmienia. Hasło do kopii podaj w zmiennej BACKUP_PASSWORD.',
    run: async ([file], flags) => {
      if (!file || !existsSync(file)) throw new Problem('Podaj ścieżkę do archiwum.');
      const { drill } = await import('./drill.ts');
      const report = await drill(await openCopy(file), { keep: flags.keep === true, say: (text) => console.log(text) });
      console.log(
        `\nStrona wróciła po ${report.total} s: kopia odczytana po ${report.read} s, baza i pliki przywrócone po ${report.restored} s, sprawdzonych stron: ${report.pages}.`,
      );
      if (report.folder) console.log(`Odtworzona witryna została w katalogu ${report.folder}.`);
    },
  },
  'config:export': {
    usage: 'config:export [katalog=config]',
    about: 'Zapisuje ustawienia, menu, widgety, typy treści, role, wtyczki i motyw jako pliki JSON, bez haseł i kluczy.',
    run: async ([dir = 'config'], flags) => {
      const files = await callConfig('export', flags);
      const { configText } = await import('../src/core/config-files.ts');
      mkdirSync(dir, { recursive: true });
      for (const [name, value] of Object.entries(files)) writeFileSync(path.join(dir, `${name}.json`), configText(value));
      console.log(`Zapisane pliki: ${Object.keys(files).length}, katalog ${dir}.`);
    },
  },
  'config:import': {
    usage: 'config:import [katalog=config] [--yes]',
    about: 'Pokazuje, co zmienią pliki JSON. Z --yes wprowadza te zmiany, wszystkie albo żadnej.',
    run: async ([dir = 'config'], flags) => {
      if (!existsSync(dir)) throw new Problem(`Nie ma katalogu ${dir}.`);
      const { parseConfig } = await import('../src/core/config-files.ts');
      const files = parseConfig(
        readdirSync(dir)
          .filter((name) => name.endsWith('.json'))
          .map((name) => ({ name, text: readFileSync(path.join(dir, name), 'utf8') })),
      );
      const { changes } = (await callConfig('compare', flags, files)) as { changes: Change[] };
      const sign = { added: '+', changed: '~', removed: '-' };
      for (const change of changes)
        console.log(
          `${sign[change.kind]} ${change.file}: ${change.path}${change.before && `  ${change.before.slice(0, 80)}`}${change.after && ` -> ${change.after.slice(0, 80)}`}`,
        );
      if (!changes.length) {
        console.log('Witryna jest zgodna z plikami.');
        return;
      }
      if (!flags.yes) {
        console.log(`\nZmiany: ${changes.length}. Dodaj --yes, aby je wprowadzić.`);
        return;
      }
      const { remarks } = (await callConfig('import', flags, files)) as { remarks: string[] };
      console.log(['Ustawienia wczytane.', ...remarks].join('\n'));
    },
  },
  clone: {
    usage: 'clone <katalog-danych> [--url http://127.0.0.1:4322] [--driver sqlite|mysql|postgres] [--db-prefix test_]',
    about: 'Tworzy kopię witryny do testów: osobne pliki i osobna baza albo prefiks tabel.',
    run: async ([dir], flags) => {
      if (!dir) throw new Problem('Podaj katalog, w którym mają być dane kopii.');
      const { dbConfig } = await connected();
      const { defaultPort, driverName } = await import('../src/core/db.ts');
      const source = dbConfig()!;
      const driver = flags.driver ? driverName(text(flags, 'driver')) : source.driver;
      const same = driver === source.driver;
      const prefix = text(flags, 'db-prefix', driver === 'sqlite' ? source.prefix : 'test_');
      const config =
        driver === 'sqlite'
          ? { driver, prefix }
          : {
              driver,
              prefix,
              host: text(flags, 'db-host', (same && source.host) || '127.0.0.1'),
              port: Number(text(flags, 'db-port', String((same && source.port) || defaultPort(driver)))),
              database: text(flags, 'db-name', same ? source.database : 'pressa_test'),
              user: text(flags, 'db-user', same ? source.user : ''),
              password: text(flags, 'db-password', process.env.TEST_DB_PASSWORD ?? (same ? source.password : '')),
            };
      const url = text(flags, 'url', 'http://127.0.0.1:4322');
      if (!URL.canParse(url)) throw new Problem('Podaj pełny adres kopii, na przykład --url https://test.example.com');
      await (await import('../src/core/clone.ts')).cloneSite(dir, config, url);
      if (flags.live) {
        // From here on this process works on the copy, which becomes a site of its own instead of a place for tests.
        const { loadOptions, setOption } = await import('../src/core/options.ts');
        await loadOptions();
        await setOption('environment', 'production');
        await setOption('site_url', url);
        if (text(flags, 'title')) await setOption('site_title', text(flags, 'title'));
        console.log(`Witryna jest gotowa w katalogu ${path.resolve(dir)}.`);
        return;
      }
      console.log(
        `Kopia jest gotowa. Wyszukiwarki jej nie zobaczą, a poczta wyjdzie tylko do osób z kontem.\nUruchom ją ze zmiennymi: DATA_DIR=${path.resolve(dir)} PORT=${new URL(url).port || '4322'} SITE_URL=${url}${process.env.DB_DRIVER ? ' oraz bez zmiennych DB_*, bo wskazują bazę oryginału' : ''}`,
      );
    },
  },
  'sites:serve': {
    usage: 'sites:serve [--port 8080] [--host 0.0.0.0]',
    about: 'Uruchamia wszystkie witryny z katalogu SITES_DIR (domyślnie sites). Każda ma własny proces, bazę i domenę.',
    run: async (_, flags) => {
      if (!existsSync('dist/server/entry.mjs')) throw new Problem('Najpierw zbuduj projekt: npm run build');
      const { serveSites, readSites } = await import('./sites-server.ts');
      const port = Number(text(flags, 'port', process.env.PORT || '8080'));
      const all = await serveSites({ root: SITES, port, host: text(flags, 'host', '0.0.0.0') });
      console.log(`Witryny: ${readSites(SITES).sites.length}. Port: ${port}.`);
      await new Promise<void>((resolve) => {
        for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void all.stop().then(resolve));
      });
    },
  },
  'sites:add': {
    usage: 'sites:add <nazwa> --domain example.com[,www.example.com] [--url https://example.com] [--from wzorcowa] [--title "Nazwa"]',
    about: 'Dodaje witrynę do katalogu witryn: pustą albo na wzór innej. Bazę i konto podasz jak w poleceniu install.',
    run: async ([name = ''], flags) => {
      const { checkEntry, readSites, siteFolder, writeSites } = await import('./sites-server.ts');
      const data = readSites(SITES);
      const domains = text(flags, 'domain')
        .toLowerCase()
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      const entry = { name, domains, url: text(flags, 'url', `https://${domains[0] ?? ''}`).replace(/\/+$/, '') };
      checkEntry(data, entry);
      if (!URL.canParse(entry.url)) throw new Problem('Podaj pełny adres, na przykład --url https://example.com');
      const folder = path.resolve(siteFolder(SITES, name));
      if (existsSync(folder) && readdirSync(folder).length) throw new Problem(`Katalog ${folder} nie jest pusty.`);
      const pass = (...names: string[]): string[] => names.flatMap((item) => (text(flags, item) ? [`--${item}`, text(flags, item)] : []));
      const database = ['driver', 'db-host', 'db-port', 'db-name', 'db-user', 'db-password', 'db-prefix'];
      const from = text(flags, 'from');
      if (from && !data.sites.some((site) => site.name === from)) throw new Problem(`Nie ma witryny ${from}.`);
      const code = from
        ? await start('scripts/cli.ts', ['clone', folder, '--live', '--url', entry.url, ...pass('title', ...database)], {
            DATA_DIR: path.resolve(siteFolder(SITES, from)),
          })
        : await start(
            'scripts/cli.ts',
            ['install', ...pass('title', 'login', 'email', 'password', ...database), ...(flags.empty ? ['--empty'] : [])],
            { DATA_DIR: folder, SITE_URL: entry.url },
          );
      if (code) throw new Problem('Nie udało się utworzyć witryny. Lista jest bez zmian.');
      const now = readSites(SITES);
      checkEntry(now, entry);
      writeSites(SITES, { ...now, sites: [...now.sites, entry] });
      console.log(`Dodana: ${name} (${domains.join(', ')}). Działający serwer witryn zobaczy ją sam.`);
    },
  },
  'sites:list': {
    usage: 'sites:list',
    about: 'Wypisuje witryny z katalogu witryn.',
    run: async () => {
      const { readSites } = await import('./sites-server.ts');
      for (const site of readSites(SITES).sites) console.log(`${site.name.padEnd(24)} ${site.url.padEnd(36)} ${site.domains.join(', ')}`);
    },
  },
  'sites:out': {
    usage: 'sites:out <nazwa> <katalog>',
    about: 'Wyjmuje witrynę z grupy: kopiuje ją do osobnego katalogu i skreśla z listy. Dawny katalog zostaje, dopóki go nie usuniesz.',
    run: async ([name = '', target = ''], flags) => {
      const { readSites, siteFolder, writeSites } = await import('./sites-server.ts');
      const data = readSites(SITES);
      const site = data.sites.find((item) => item.name === name);
      if (!site) throw new Problem(`Nie ma witryny ${name || '(podaj nazwę)'}.`);
      if (!target) throw new Problem('Podaj katalog, do którego przenieść witrynę.');
      const source = path.resolve(siteFolder(SITES, name));
      const code = await start(
        'scripts/cli.ts',
        [
          'clone',
          target,
          '--live',
          '--url',
          site.url,
          ...['driver', 'db-host', 'db-port', 'db-name', 'db-user', 'db-password', 'db-prefix'].flatMap((item) =>
            text(flags, item) ? [`--${item}`, text(flags, item)] : [],
          ),
        ],
        { DATA_DIR: source },
      );
      if (code) throw new Problem('Nie udało się skopiować witryny. Nadal działa w grupie.');
      writeSites(SITES, { ...readSites(SITES), sites: readSites(SITES).sites.filter((item) => item.name !== name) });
      console.log(
        `Wyjęta: ${name}. Uruchom ją osobno: DATA_DIR=${path.resolve(target)} SITE_URL=${site.url} npm start\nDawne dane zostały w ${source}.`,
      );
    },
  },
  'sites:status': {
    usage: 'sites:status [--group nazwa]',
    about: 'Wypisuje stan witryn, którymi opiekuje się ten panel (wtyczka Witryny).',
    run: async (_, flags) => {
      for (const site of (await callSites({ list: true, group: text(flags, 'group') }, flags)).sites)
        console.log(
          `${site.name.padEnd(28)} ${String(site.version).padEnd(12)} ${site.fix ? `poprawka ${site.fix}`.padEnd(20) : ''.padEnd(20)} ${site.worries.join(', ') || 'w porządku'}`,
        );
    },
  },
  'sites:update': {
    usage: 'sites:update [--group nazwa] [--version 1.0.1]',
    about: 'Aktualizuje po kolei wszystkie witryny panelu albo jednej grupy. Pierwszy błąd zatrzymuje resztę.',
    run: async (_, flags) => {
      const { job } = await callSites({ group: text(flags, 'group'), version: text(flags, 'version') || undefined }, flags);
      for (let last = ''; ;) {
        const state = await callSites({ job }, flags);
        const line = `${state.done} / ${state.total || '?'}`;
        if (line !== last) console.log((last = line));
        if (state.status === 'done') return console.log(state.note);
        if (state.status === 'failed' || state.status === 'stopped') throw new Problem(state.note || 'Aktualizacja zatrzymana.');
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    },
  },
  'make:theme': {
    usage: 'make:theme <nazwa> [--from one]',
    about: 'Tworzy motyw jako kopię innego motywu.',
    run: ([slug], flags) => {
      const dir = scaffold('theme', slug);
      const from = `themes/${text(flags, 'from', 'one')}`;
      if (!/^themes\/[a-z0-9-]+$/.test(from) || !existsSync(`${from}/theme.ts`)) throw new Problem(`Nie ma motywu w katalogu ${from}.`);
      cpSync(from, dir, { recursive: true, filter: (file) => !/screenshot\.\w+$/.test(file) });
      const file = `${dir}/theme.ts`;
      writeFileSync(
        file,
        readFileSync(file, 'utf8').replace(
          /slug: '[^']*', name: '[^']*', version: '[^']*', author: '[^']*'/,
          `slug: '${slug}', name: '${titleOf(slug!)}', version: '1.0.0', author: ''`,
        ),
      );
      console.log(`Motyw jest w katalogu ${dir}. Włączysz go w panelu, na ekranie Motywy.`);
    },
  },
  'make:plugin': {
    usage: 'make:plugin <nazwa>',
    about: 'Tworzy wtyczkę z przykładowym ustawieniem, blokiem i zadaniem.',
    run: ([slug]) => {
      const dir = scaffold('plugin', slug);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        `${dir}/plugin.ts`,
        `import type { Plugin } from '@/core/plugins';
import { escapeHtml } from '@/core/util';

export default {
  slug: '${slug}', name: '${titleOf(slug!)}', version: '1.0.0', author: '',
  description: 'Opis widoczny na liście wtyczek.',
  // Also possible: network: ['api.example.com'], mail, files, accounts.
  needs: { schedule: true },
  settings: [{ title: 'Ustawienia', fields: [{ name: 'greeting', label: 'Powitanie', type: 'text', default: 'Dzień dobry' }] }],
  register(api) {
    api.addBlock({
      name: '${slug}', label: '${titleOf(slug!)}', icon: 'plug', category: 'dynamic', description: 'Pokazuje powitanie z ustawień.', fields: [],
      render: () => \`<p>\${escapeHtml(api.settings().greeting)}</p>\`,
    });
    api.addAction('post.published', (post) => console.log('Opublikowano:', post.title));
    api.schedule('example', 'Przykładowe zadanie', () => 'gotowe').dailyAt('04:00');
  },
} satisfies Plugin;
`,
      );
      console.log(`Wtyczka jest w katalogu ${dir}. Włączysz ją w panelu, na ekranie Wtyczki.`);
    },
  },
  'plugin:new': {
    usage: 'plugin:new <katalog>',
    about: 'Zaczyna repozytorium wtyczki do instalowania z panelu: kod, test, wydawanie i klucz autora.',
    run: async ([folder]) => {
      if (!folder) throw new Problem('Podaj katalog.');
      const { newPlugin } = await import('../src/box/kit.ts');
      const { slug, key } = newPlugin(folder);
      console.log(`Wtyczka ${slug} jest gotowa do pracy. Klucz: ${key}. Zachowaj kopię pliku .pressa-key.`);
    },
  },
  'plugin:pack': {
    usage: 'plugin:pack <katalog> [plik.pressa]',
    about: 'Buduje i podpisuje paczkę wtyczki, którą zainstalujesz z panelu.',
    run: async ([folder, out]) => {
      if (!folder) throw new Problem('Podaj katalog.');
      const { packPlugin } = await import('../src/box/kit.ts');
      const { file, key } = await packPlugin(folder, out);
      console.log(`${file}\nKlucz: ${key}`);
    },
  },
  'plugin:check': {
    usage: 'plugin:check <katalog|plik.pressa>',
    about: 'Uruchamia wtyczkę w zamkniętym procesie i ocenia bezpieczeństwo, szybkość i dostępność.',
    run: async ([target]) => {
      if (!target) throw new Problem('Podaj katalog albo plik.');
      const { checkPlugin } = await import('../src/box/kit.ts');
      const { text, good } = await checkPlugin(target);
      console.log(text);
      if (!good) process.exitCode = 1;
    },
  },
  'plugin:strings': {
    usage: 'plugin:strings <katalog> [en de]',
    about: 'Zbiera teksty wtyczki do tłumaczenia w plikach lang/xx.json.',
    run: async ([folder, ...languages]) => {
      if (!folder) throw new Problem('Podaj katalog.');
      const { collectStrings } = await import('../src/box/kit.ts');
      console.log((await collectStrings(folder, languages)).join('\n'));
    },
  },
  'plugin:install': {
    usage: 'plugin:install <plik.pressa> [--yes]',
    about: 'Instaluje albo aktualizuje wtyczkę z pliku. Najpierw pokazuje, czego chce; z --yes zgadza się na to.',
    run: async ([file], flags) => {
      if (!file || !existsSync(file)) throw new Problem('Podaj plik wtyczki.');
      const body = JSON.stringify({ archive: readFileSync(file).toString('base64'), yes: !!flags.yes });
      const answer = await callServer('config?mode=plugin', `config:plugin:${body}`, flags, body);
      console.log(answer.text);
      if (!answer.done) process.exitCode = 1;
    },
  },
  'theme:new': {
    usage: 'theme:new <katalog> [--parent one]',
    about: 'Zaczyna motyw bez kodu do instalowania z panelu: opis, style, układ i klucz autora.',
    run: async ([folder], flags) => {
      if (!folder) throw new Problem('Podaj katalog.');
      const { newTheme } = await import('../src/box/kit.ts');
      const { slug, key } = newTheme(folder, text(flags, 'parent', 'one'));
      console.log(`Motyw ${slug} jest gotowy do pracy. Klucz: ${key}. Zachowaj kopię pliku .pressa-key.`);
    },
  },
  'theme:pack': {
    usage: 'theme:pack <katalog> [plik.pressa]',
    about: 'Sprawdza i podpisuje paczkę motywu, którą zainstalujesz z panelu.',
    run: async ([folder, out]) => {
      if (!folder) throw new Problem('Podaj katalog.');
      const { packThemeTo } = await import('../src/box/kit.ts');
      const { file, key } = packThemeTo(folder, out);
      console.log(`${file}\nKlucz: ${key}`);
    },
  },
  'theme:install': {
    usage: 'theme:install <plik.pressa> [--yes]',
    about: 'Instaluje albo aktualizuje motyw z pliku. Najpierw pokazuje uwagi; z --yes instaluje.',
    run: async ([file], flags) => {
      if (!file || !existsSync(file)) throw new Problem('Podaj plik motywu.');
      const body = JSON.stringify({ archive: readFileSync(file).toString('base64'), yes: !!flags.yes });
      const answer = await callServer('config?mode=theme', `config:theme:${body}`, flags, body);
      console.log(answer.text);
      if (!answer.done) process.exitCode = 1;
    },
  },
  strings: {
    usage: 'strings',
    about: 'Zbiera teksty interfejsu z kodu do tłumaczenia i pokazuje, ile brakuje w katalogach języków.',
    run: async () => {
      await import('./strings.ts');
    },
  },
};

const {
  values: flags,
  positionals: [name = 'help', ...args],
} = parseArgs({
  allowPositionals: true,
  strict: false,
  options: {
    live: { type: 'boolean' },
    ...Object.fromEntries(['domain', 'group', 'version', 'sleep'].map((name) => [name, { type: 'string' }])),
    prod: { type: 'boolean' },
    yes: { type: 'boolean' },
    empty: { type: 'boolean' },
    ...Object.fromEntries(
      [
        'port',
        'host',
        'from',
        'note',
        'driver',
        'title',
        'url',
        'login',
        'email',
        'password',
        'db-host',
        'db-port',
        'db-name',
        'db-user',
        'db-password',
        'db-prefix',
      ].map((item) => [item, { type: 'string' as const }]),
    ),
  },
});
const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
if (!command) {
  if (name !== 'help') console.error(`Nieznane polecenie: ${name}\n`);
  console.log(
    `npm run pressa <polecenie>\n\n${Object.values(commands)
      .map((item) => `  ${item.usage}\n      ${item.about}`)
      .join('\n')}`,
  );
  process.exitCode = name === 'help' ? 0 : 1;
} else {
  try {
    await command.run(args, flags as Flags);
  } catch (error) {
    if (!(error instanceof Error) || 'code' in error) console.error(error);
    else console.error(error.message);
    process.exitCode = 1;
  }
  // Pictures made in the background would open the database again once it is closed.
  if ((globalThis as { __pressaPictures?: { busy: boolean } }).__pressaPictures?.busy)
    await (await import('../src/core/pictures.ts')).picturesReady();
  // A pool of database connections would keep the process alive.
  if (name !== 'serve') await (await import('../src/core/db.ts')).closeDb();
}
