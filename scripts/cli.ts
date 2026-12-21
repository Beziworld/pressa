import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

process.chdir(path.join(import.meta.dirname, '..'));
if (existsSync('.env')) process.loadEnvFile('.env');

type Flags = Record<string, string | boolean | undefined>;
interface Command { usage: string; about: string; run: (args: string[], flags: Flags) => Promise<void> | void }
class Problem extends Error {}
const text = (flags: Flags, name: string, fallback = ''): string => (typeof flags[name] === 'string' ? (flags[name] as string) : fallback);

const address = (flags: Flags = {}): string => {
  const host = text(flags, 'host', process.env.HOST || '127.0.0.1');
  return `http://${['0.0.0.0', '::'].includes(host) ? '127.0.0.1' : host}:${text(flags, 'port', process.env.PORT || '4321')}`;
};
function start(command: string, args: string[], env: Record<string, string> = {}): Promise<number> {
  const child = spawn(process.execPath, [command, ...args], { stdio: 'inherit', env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', ...env } });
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
    if (await fetch(`${url}/admin/login`, { redirect: 'manual' }).then(() => true, () => false)) return console.log(`\n  Pressa: ${url}\n  Panel:  ${url}/admin\n`);
  }
}

/** Calls the running server, because the tasks of plugins exist only there. */
async function callSchedule(task: string, flags: Flags): Promise<any> {
  const { encryptionKey } = await import('../src/core/options.ts');
  const stamp = String(Date.now());
  const signature = createHmac('sha256', encryptionKey()).update(`schedule:${stamp}:${task}`).digest('base64url');
  const response = await fetch(`${address(flags)}/pressa/schedule?task=${encodeURIComponent(task)}`, { method: 'POST', headers: { 'X-Pressa-Time': stamp, 'X-Pressa-Signature': signature } })
    .catch(() => { throw new Problem(`Serwer nie odpowiada pod adresem ${address(flags)}. Uruchom go: npm run pressa serve`); });
  const data = await response.json().catch(() => null);
  if (!data) throw new Problem('Serwer odrzucił wywołanie. Polecenie i serwer muszą używać tego samego DATA_DIR albo APP_KEY.');
  if (data.error) throw new Problem(data.error);
  return data;
}

async function connected() {
  const db = await import('../src/core/db.ts');
  if (!db.dbConfig()) throw new Problem('Pressa nie jest jeszcze zainstalowana. Użyj: npm run pressa install');
  await (await import('../src/core/options.ts')).loadOptions();
  return db;
}
async function account(login: string | undefined) {
  if (!login) throw new Problem('Podaj login konta.');
  const db = await connected();
  const row = await db.get<{ id: number; login: string }>('SELECT id, login FROM {users} WHERE login = ? OR email = ?', login, login);
  if (!row) throw new Problem(`Nie ma konta „${login}”.`);
  return { db, user: row };
}
const newPassword = (flags: Flags): string => text(flags, 'password', process.env.PRESSA_PASSWORD || '') || randomBytes(12).toString('base64url');

function scaffold(kind: 'theme' | 'plugin', slug: string | undefined): string {
  if (!slug || !/^[a-z][a-z0-9-]{1,40}$/.test(slug)) throw new Problem('Podaj nazwę z małych liter, cyfr i myślników, na przykład: moja-nazwa');
  const dir = `${kind}s/${slug}`;
  if (existsSync(dir)) throw new Problem(`Katalog ${dir} już istnieje.`);
  return dir;
}
const titleOf = (slug: string): string => slug.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase());

const commands: Record<string, Command> = {
  serve: {
    usage: 'serve [--port 4321] [--host 127.0.0.1] [--prod]', about: 'Uruchamia serwer lokalny. Z --prod buduje projekt i startuje wersję produkcyjną.',
    run: async (_, flags) => {
      const url = address(flags);
      const { hostname, port } = new URL(url);
      const host = text(flags, 'host', process.env.HOST || hostname);
      void wake(url);
      if (!flags.prod) { process.exitCode = await astro('dev', '--host', host, '--port', port); return; }
      const failed = await astro('build');
      if (failed) { process.exitCode = failed; return; }
      process.exitCode = await start('dist/server/entry.mjs', [], { HOST: host, PORT: port, SITE_URL: process.env.SITE_URL || url });
    },
  },
  install: {
    usage: 'install [--driver sqlite|mysql|postgres] [--title] [--login] [--email] [--password] [--empty]', about: 'Instaluje witrynę bez przeglądarki. O brakujące dane zapyta.',
    run: async (_, flags) => {
      const { dbConfig } = await import('../src/core/db.ts');
      const { databaseProblem, install, setupDatabase } = await import('../src/core/install.ts');
      const prompt = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : null;
      const ask = async (name: string, question: string, fallback = ''): Promise<string> => text(flags, name) || (prompt ? (await prompt.question(`${question}${fallback ? ` [${fallback}]` : ''}: `)).trim() : '') || fallback;
      try {
        if (!dbConfig()) {
          const { defaultPort, driverName } = await import('../src/core/db.ts');
          const driver = driverName(await ask('driver', 'Baza: sqlite, mysql (także MariaDB) albo postgres', 'sqlite'));
          const prefix = text(flags, 'db-prefix', 'pr_');
          await setupDatabase(driver === 'sqlite' ? { driver, prefix } : {
            driver, prefix, host: await ask('db-host', 'Serwer bazy', '127.0.0.1'), port: Number(await ask('db-port', 'Port', String(defaultPort(driver)))), database: await ask('db-name', 'Nazwa bazy', 'pressa'),
            user: await ask('db-user', 'Użytkownik bazy'), password: process.env.DB_PASSWORD ?? await ask('db-password', 'Hasło bazy'),
          });
        }
        const login = await ask('login', 'Login administratora', 'admin');
        const email = await ask('email', 'E-mail administratora');
        const title = await ask('title', 'Nazwa witryny', 'Pressa');
        const password = newPassword(flags);
        await install({ site_title: title, login, email, password, samples: !flags.empty });
        console.log(`Witryna jest gotowa.\nLogin: ${login}${flags.password || process.env.PRESSA_PASSWORD ? '' : `\nHasło: ${password}`}\nUruchom ją: npm run pressa serve`);
      } catch (error: any) {
        throw error?.code ? new Problem(databaseProblem(error)) : error;
      } finally {
        prompt?.close();
      }
    },
  },
  'schedule:run': {
    usage: 'schedule:run [zadanie]', about: 'Wykonuje zadania, na które przyszła pora, albo jedno wskazane. Do crona serwera, co minutę.',
    run: async ([task = ''], flags) => {
      const result = await callSchedule(task, flags);
      if (task) console.log(`${task}: ${result.status === 'ok' ? 'wykonane' : 'błąd'}${result.output ? ` (${result.output})` : ''}, ${result.duration} ms`);
      else console.log(result.done.length ? `Wykonane: ${result.done.join(', ')}` : 'Żadne zadanie nie czeka.');
      if (result.status === 'failed') process.exitCode = 1;
    },
  },
  'schedule:list': {
    usage: 'schedule:list', about: 'Wypisuje zadania z harmonogramem i następnym uruchomieniem.',
    run: async (_, flags) => { for (const task of await callSchedule('list', flags)) console.log(`${task.expression.padEnd(16)} ${task.name.padEnd(24)} ${task.next?.slice(0, 16).replace('T', ' ') ?? '-'} UTC  ${task.label}`); },
  },
  'user:password': {
    usage: 'user:password <login> [--password]', about: 'Ustawia nowe hasło i wylogowuje konto ze wszystkich urządzeń. Bez --password wylosuje hasło.',
    run: async ([login], flags) => {
      const { db, user } = await account(login);
      const { hashPassword, passwordProblem } = await import('../src/core/users.ts');
      const password = newPassword(flags);
      const problem = passwordProblem(password);
      if (problem) throw new Problem(problem);
      await db.run('UPDATE {users} SET password = ? WHERE id = ?', await hashPassword(password), user.id);
      await db.run('DELETE FROM {sessions} WHERE user_id = ?', user.id);
      console.log(`Hasło konta ${user.login} zmienione.${flags.password ? '' : ` Nowe hasło: ${password}`}`);
    },
  },
  'user:2fa-off': {
    usage: 'user:2fa-off <login>', about: 'Wyłącza 2FA konta, którego właściciel stracił telefon i kody zapasowe.',
    run: async ([login]) => { const { db, user } = await account(login); await db.run('DELETE FROM {two_factor} WHERE user_id = ?', user.id); console.log(`2FA konta ${user.login} jest wyłączone.`); },
  },
  backup: {
    usage: 'backup', about: 'Tworzy archiwum bazy i plików w katalogu danych.',
    run: async () => { const { dataDir } = await connected(); const { createBackup } = await import('../src/core/archive.ts'); console.log(path.join(dataDir('backups'), await createBackup())); },
  },
  restore: {
    usage: 'restore <plik.tar.gz> --yes', about: 'Zastępuje całą witrynę danymi z archiwum. Potem uruchom serwer ponownie.',
    run: async ([file], flags) => {
      if (!file || !existsSync(file)) throw new Problem('Podaj ścieżkę do archiwum.');
      if (!flags.yes) throw new Problem('Obecne treści i ustawienia znikną. Dodaj --yes, aby potwierdzić.');
      await connected();
      await (await import('../src/core/archive.ts')).restoreBackup(readFileSync(file));
      console.log('Kopia przywrócona.');
    },
  },
  'make:theme': {
    usage: 'make:theme <nazwa> [--from one]', about: 'Tworzy motyw jako kopię innego motywu.',
    run: ([slug], flags) => {
      const dir = scaffold('theme', slug);
      const from = `themes/${text(flags, 'from', 'one')}`;
      if (!/^themes\/[a-z0-9-]+$/.test(from) || !existsSync(`${from}/theme.ts`)) throw new Problem(`Nie ma motywu w katalogu ${from}.`);
      cpSync(from, dir, { recursive: true, filter: (file) => !/screenshot\.\w+$/.test(file) });
      const file = `${dir}/theme.ts`;
      writeFileSync(file, readFileSync(file, 'utf8').replace(/slug: '[^']*', name: '[^']*', version: '[^']*', author: '[^']*'/, `slug: '${slug}', name: '${titleOf(slug!)}', version: '1.0.0', author: ''`));
      console.log(`Motyw jest w katalogu ${dir}. Włączysz go w panelu, na ekranie Motywy.`);
    },
  },
  'make:plugin': {
    usage: 'make:plugin <nazwa>', about: 'Tworzy wtyczkę z przykładowym ustawieniem, blokiem i zadaniem.',
    run: ([slug]) => {
      const dir = scaffold('plugin', slug);
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/plugin.ts`, `import type { Plugin } from '@/core/plugins';
import { escapeHtml } from '@/core/util';

export default {
  slug: '${slug}', name: '${titleOf(slug!)}', version: '1.0.0', author: '',
  description: 'Opis widoczny na liście wtyczek.',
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
`);
      console.log(`Wtyczka jest w katalogu ${dir}. Włączysz ją w panelu, na ekranie Wtyczki.`);
    },
  },
  strings: {
    usage: 'strings', about: 'Zbiera teksty interfejsu z kodu do tłumaczenia i pokazuje, ile brakuje w katalogach języków.',
    run: async () => { await import('./strings.ts'); },
  },
};

const { values: flags, positionals: [name = 'help', ...args] } = parseArgs({
  allowPositionals: true, strict: false,
  options: { prod: { type: 'boolean' }, yes: { type: 'boolean' }, empty: { type: 'boolean' }, ...Object.fromEntries(['port', 'host', 'from', 'driver', 'title', 'login', 'email', 'password', 'db-host', 'db-port', 'db-name', 'db-user', 'db-password', 'db-prefix'].map((item) => [item, { type: 'string' as const }])) },
});
const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
if (!command) {
  if (name !== 'help') console.error(`Nieznane polecenie: ${name}\n`);
  console.log(`npm run pressa <polecenie>\n\n${Object.values(commands).map((item) => `  ${item.usage}\n      ${item.about}`).join('\n')}`);
  process.exitCode = name === 'help' ? 0 : 1;
} else {
  try {
    await command.run(args, flags as Flags);
  } catch (error) {
    if (!(error instanceof Error) || 'code' in error) console.error(error);
    else console.error(error.message);
    process.exitCode = 1;
  }
  // A pool of database connections would keep the process alive.
  if (name !== 'serve') await (await import('../src/core/db.ts')).closeDb();
}
