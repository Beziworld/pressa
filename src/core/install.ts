import { configure, count, dbConfig, type DbConfig } from './db.ts';
import { labels, PANEL, t } from './i18n.ts';
import { DEFAULTS, loadOptions, setOption } from './options.ts';
import { addSamples } from './samples.ts';
import { saveUser, userCount } from './users.ts';

export interface InstallInput {
  site_title: string;
  login: string;
  email: string;
  password: string;
  name?: string;
  hidden?: boolean;
  samples?: boolean;
  url?: string;
  /** Language of the site and of the first account. */ language?: string;
}

/** Explains the usual connection problems in the words of the installer form. */
export function databaseProblem(error: any): string {
  const messages: Record<string, string> = labels({
    ECONNREFUSED: 'Serwer bazy nie odpowiada pod tym adresem i portem.',
    ENOTFOUND: 'Nie znaleziono serwera bazy o tej nazwie.',
    ETIMEDOUT: 'Serwer bazy nie odpowiedział na czas.',
    ER_ACCESS_DENIED_ERROR: 'Baza odrzuciła użytkownika lub hasło.',
    '28P01': 'Baza odrzuciła użytkownika lub hasło.',
    '28000': 'Baza odrzuciła użytkownika lub hasło.',
    '3D000': 'Nie ma takiej bazy, a użytkownik nie może jej utworzyć.',
    '42501': 'Ten użytkownik nie ma uprawnień do podanej bazy.',
    ER_DBACCESS_DENIED_ERROR: 'Ten użytkownik nie ma uprawnień do podanej bazy.',
    ER_NOT_SUPPORTED_AUTH_MODE: 'Baza używa nieobsługiwanej metody logowania.',
  });
  return messages[error?.code] ?? t('Nie udało się przygotować bazy: {message}', { message: error?.message ?? '' });
}
export async function setupDatabase(config: DbConfig): Promise<void> {
  try {
    await configure(config);
  } catch (error) {
    throw new Error(databaseProblem(error));
  }
}

/** Settings that differ from the initial ones in sites that begin in another language. */
const STARTS: Record<string, { timezone: string; category_base: string }> = {
  en: { timezone: 'Europe/London', category_base: 'category' },
  de: { timezone: 'Europe/Berlin', category_base: 'kategorie' },
};

/** Creates the administrator, the basic settings and, on request, sample content. */
export async function install(input: InstallInput): Promise<number> {
  if (!dbConfig()) throw new Error('Najpierw wskaż bazę danych.');
  if (await userCount()) throw new Error('Ta witryna jest już zainstalowana.');
  await loadOptions();
  const admin = await saveUser({
    login: input.login,
    email: input.email,
    name: input.name || input.login,
    password: input.password,
    role: 'administrator',
    language: input.language && PANEL.includes(input.language) ? input.language : '',
  });
  const start = STARTS[input.language ?? ''];
  await setOption('native_slugs', true);
  if (start)
    for (const [name, value] of Object.entries({ language: input.language!, ...start }))
      await setOption(name as 'language', value as string);
  await setOption('site_title', input.site_title.trim() || DEFAULTS.site_title);
  if (input.url) await setOption('site_url', input.url);
  await setOption('tagline', '');
  await setOption('contact_days', 365);
  await setOption('admin_email', input.email.trim());
  await setOption('discourage_search', !!input.hidden);
  await setOption('theme', DEFAULTS.theme);
  await setOption('active_plugins', DEFAULTS.active_plugins);
  if (input.samples !== false && !(await count('SELECT COUNT(*) FROM {posts}'))) await addSamples(admin);
  return admin;
}
