import { isJudging } from './comment-judge.ts';
import { all, count, json } from './db.ts';
import { mainLanguage, t } from './i18n.ts';
import { option } from './options.ts';
import { isActive, pluginSettings } from './plugins.ts';
import { savePost, type Post } from './posts.ts';
import { escapeHtml } from './util.ts';

/** Companies whose servers the last scan of the site has met. */
async function vendors(): Promise<string[]> {
  const [row] = await all<{ data: string }>(
    "SELECT data FROM {plugin_records} WHERE plugin = 'consent' AND kind = 'scan' ORDER BY id DESC LIMIT 1",
  );
  const { found } = json<{ found: { name: string; kind: string; vendor?: string }[] }>(row?.data, { found: [] });
  return [...new Set(found.filter((item) => item.kind === 'host').map((item) => item.vendor || item.name))].slice(0, 30);
}

/**
 * A draft of the privacy policy that describes what this site really does: only the functions
 * that are switched on, with the periods from the settings. The owner completes the brackets.
 */
export async function policyText(): Promise<string> {
  const code = mainLanguage();
  const say = (text: string, values: Record<string, string | number> = {}): string =>
    escapeHtml(t(text, Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)])), code));
  const parts: [string, string[]][] = [];
  parts.push([
    say('Kto odpowiada za dane'),
    [
      say('Administratorem danych jest [nazwa firmy lub imię i nazwisko, adres]. W sprawach danych napisz na adres {email}.', {
        email: option('admin_email') || '[e-mail]',
      }),
    ],
  ]);
  if (isActive('forms'))
    parts.push([
      say('Formularze'),
      [
        say(
          'Gdy wysyłasz formularz, zapisujemy podane w nim odpowiedzi, żeby na nie odpowiedzieć. Usuwamy je po {days} dniach. Adres IP przechowujemy tylko jako skrót, który chroni przed nadużyciami.',
          {
            days: Math.max(
              pluginSettings('forms').keep_days ?? 365,
              ...((pluginSettings('forms').forms ?? []) as { keep?: number | null }[]).map((form) => form.keep ?? 0),
            ),
          },
        ),
      ],
    ]);
  if (option('comments_enabled'))
    parts.push([
      say('Komentarze'),
      [
        say(
          'Przy komentarzu zapisujemy podpis, adres e-mail i treść. Adresu e-mail nie pokazujemy. Komentarz zostaje, dopóki nie poprosisz o jego usunięcie.',
        ),
        ...(option('contact_days') > 0
          ? [say('Adres e-mail z komentarza usuwamy po {days} dniach.', { days: option('contact_days') })]
          : []),
      ],
    ]);
  if (
    option('registration_open') ||
    (await count("SELECT COUNT(*) FROM {users} WHERE role NOT IN ('administrator') AND no_account = 0")) > 0
  )
    parts.push([
      say('Konta'),
      [
        say(
          'Dla posiadaczy kont przechowujemy login, adres e-mail i skrót hasła, a przy logowaniu adres IP i nazwę przeglądarki. Dziennik zdarzeń usuwamy po {days} dniach.',
          { days: option('activity_days') },
        ),
      ],
    ]);
  const notes = [
    say('Do zalogowania i zapamiętania ustawień używamy tylko własnych plików cookie. Zwykły odwiedzający nie dostaje żadnego.'),
  ];
  if (option('comments_enabled') && option('comments_edit_minutes') > 0)
    notes.push(
      say('Po dodaniu komentarza zapisujemy jeden plik cookie na {minutes} minut, aby można było poprawić własny komentarz.', {
        minutes: option('comments_edit_minutes'),
      }),
    );
  const code_ = isActive('insert-code') ? pluginSettings('insert-code') : {};
  if (['head', 'body', 'footer'].some((name) => String(code_[name] ?? '').trim()))
    notes.push(
      isActive('consent')
        ? say(
            'Dodatkowe skrypty, na przykład statystyki, działają dopiero po Twojej zgodzie. Możesz ją wycofać w każdej chwili przyciskiem „Ustawienia prywatności”.',
          )
        : say('Strona używa skryptów innych firm. [Wymień dostawców, cel i podstawę prawną.]'),
    );
  if (isActive('consent')) {
    const names = await vendors();
    notes.push(
      names.length
        ? say('Ich dostawcy to: {names}. [Sprawdź listę i dopisz cel.]', { names: names.join(', ') })
        : say('[Wymień dostawców skryptów i cel.]'),
    );
  }
  if (isActive('consent'))
    notes.push(
      say('Twoją decyzję zapisujemy z losowym numerem, bez adresu IP, i usuwamy po {days} dniach.', {
        days: pluginSettings('consent').keep_days ?? 1095,
      }),
    );
  parts.push([say('Pliki cookie i skrypty'), notes]);
  const framed =
    (
      await all(
        "SELECT id FROM {posts} WHERE status = 'publish' AND (content LIKE '%<iframe%' OR content LIKE '%youtu%' OR content LIKE '%vimeo.com%') LIMIT 1",
      )
    ).length > 0;
  if (framed)
    parts.push([
      say('Treści z innych witryn'),
      [say('Na stronach są filmy lub mapy innych firm. Po ich włączeniu te firmy dowiadują się o Twojej wizycie i stosują własne zasady.')],
    ]);
  if (option('vitals'))
    parts.push([
      say('Pomiar szybkości'),
      [say('Przeglądarka przysyła nam czas wczytania strony. Nie łączymy go z osobą ani z adresem IP.')],
    ]);
  parts.push([say('Wiadomości'), [say('Dziennik wysłanych wiadomości usuwamy po {days} dniach.', { days: option('mail_log_days') })]]);
  if (option('ai_provider') && !option('ai_off'))
    parts.push([
      say('Sztuczna inteligencja'),
      isJudging()
        ? [
            say('Do tłumaczeń i opisów używamy zewnętrznej usługi AI. Trafiają do niej teksty witryny.'),
            say(
              'Usługa AI pomaga też sprawdzać komentarze. Dostaje samą treść komentarza, bez imienia, adresu e-mail i adresu IP. O tym, co zostanie na stronie, decyduje człowiek.',
            ),
          ]
        : [say('Do tłumaczeń i opisów używamy zewnętrznej usługi AI. Trafiają do niej teksty witryny, a nie dane odwiedzających.')],
    ]);
  parts.push([
    say('Twoje prawa'),
    [
      say(
        'Możesz poprosić o wgląd w swoje dane, ich poprawienie, usunięcie lub ograniczenie, a także wnieść sprzeciw. Możesz też złożyć skargę do organu nadzorczego, w Polsce do Prezesa UODO.',
      ),
    ],
  ]);
  return parts.map(([title, texts]) => `<h2>${title}</h2>${texts.map((text) => `<p>${text}</p>`).join('')}`).join('');
}
export const draftPolicy = async (author: number): Promise<Post> =>
  savePost(
    { type: 'page', status: 'draft', title: t('Polityka prywatności', {}, mainLanguage()), content: await policyText() },
    undefined,
    author,
  );
