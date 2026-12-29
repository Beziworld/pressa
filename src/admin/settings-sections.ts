import { DEFAULT_MODEL, PROVIDERS } from '@/core/ai';
import { SIGN_NAMES, SIGNS } from '@/core/reactions';
import { bare } from '@/core/door';
import type { Field } from '@/core/fields';
import { LANGUAGES, siteLanguages, t } from '@/core/i18n';
import { option, siteAddress } from '@/core/options';
import { inFolder } from '@/core/public-files';
import { siteUrl } from '@/core/render';
import { isSensitive, outranks, roles as allRoles } from '@/core/roles';
import { contentTypes, PATTERN } from '@/core/types';
import type { User } from '@/core/users';

/** Programs look for some files only in the root of a domain, where a site in a folder cannot put them by itself. */
const rootNote = (file: string): string =>
  inFolder()
    ? ` ${t('Witryna działa w podkatalogu, a programy szukają tego pliku pod adresem {root}. Skopiuj go tam z {own} po każdej zmianie.', { root: `${new URL(siteAddress()).origin}${file}`, own: siteUrl(file) })}`
    : '';

/** Sections of the settings with their fields, for an account at an address. The screen shows them and the search of the panel looks through them. */
export function settingsSections(
  user: User,
  address: string,
  folders: { id: number; name: string }[] = [],
): Record<string, { title: string; fields: Field[] }> {
  const roles = Object.fromEntries(
    Object.entries(allRoles())
      .filter(([key, role]) => outranks(user.role, key) && !role.caps.some(isSensitive))
      .map(([key, role]) => [key, role.label]),
  );
  const zones = Object.fromEntries(Intl.supportedValuesOf('timeZone').map((zone) => [zone, zone.replaceAll('_', ' ')]));
  return {
    general: {
      title: t('Ogólne'),
      fields: [
        { name: 'site_title', label: t('Nazwa witryny'), type: 'text', required: true },
        { name: 'tagline', label: t('Opis'), type: 'text', help: t('Jedno zdanie o witrynie.') },
        ...(process.env.SITE_URL
          ? []
          : [
              {
                name: 'site_url',
                label: t('Adres witryny'),
                type: 'url',
                required: true,
                help: t('Z https, jeśli domena ma certyfikat SSL. Trafia do linków w wiadomościach, kanale i mapie witryny.'),
              } satisfies Field,
            ]),
        { name: 'site_icon', label: t('Ikona witryny'), type: 'image', help: t('Kwadrat, co najmniej 512 × 512 px.') },
        {
          name: 'admin_email',
          label: t('E-mail administracyjny'),
          type: 'email',
          required: true,
          help: t('Nadawca wiadomości i odbiorca powiadomień.'),
        },
        { name: 'timezone', label: t('Strefa czasowa'), type: 'select', required: true, options: zones },
        {
          name: 'date_format',
          label: t('Format daty'),
          type: 'select',
          required: true,
          options: { full: t('poniedziałek, 21 grudnia 2026'), long: '21 grudnia 2026', medium: '21 gru 2026', short: '21.12.2026' },
        },
        { name: 'registration_open', label: t('Każdy może założyć konto'), type: 'toggle' },
        {
          name: 'registration_confirm',
          label: t('Nowe konto wymaga potwierdzenia adresu'),
          type: 'toggle',
          help: t('Konto powstaje dopiero po otwarciu odnośnika z wiadomości. Potrzebna jest działająca poczta.'),
          when: { field: 'registration_open', is: ['1'] },
        },
        {
          name: 'default_role',
          label: t('Rola nowych kont'),
          type: 'select',
          required: true,
          options: roles,
          when: { field: 'registration_open', is: ['1'] },
        },
      ],
    },
    maintenance: {
      title: t('Tryb serwisowy'),
      fields: [
        {
          name: 'maintenance',
          label: t('Zamknij witrynę dla odwiedzających'),
          type: 'toggle',
          help: t('Zobaczą stronę o trwających pracach. Konta, które tworzą treści, po zalogowaniu widzą całą witrynę.'),
        },
        {
          name: 'maintenance_text',
          label: t('Komunikat'),
          type: 'textarea',
          placeholder: t('Zmieniamy coś na lepsze. Zajrzyj tu za chwilę.'),
        },
      ],
    },
    languages: {
      title: t('Języki'),
      fields: [
        {
          name: 'language',
          label: t('Główny język witryny'),
          type: 'select',
          required: true,
          options: LANGUAGES,
          help: t('Jego adresy nie mają przedrostka, na przykład /kontakt/.'),
        },
        {
          name: 'languages',
          label: t('Dodatkowe języki'),
          type: 'checkbox',
          options: LANGUAGES,
          help: t(
            'Ich adresy dostaną przedrostek, na przykład /en/contact/. Tłumaczenia treści dodasz w edytorze, a teksty motywu na ekranie Tłumaczenia.',
          ),
        },
        ...(siteLanguages().length > 1
          ? [
              {
                name: 'language_fallback',
                label: t('Gdy treść nie ma tłumaczenia'),
                type: 'select',
                options: {
                  '': t('Nie pokazuj jej na listach'),
                  ...Object.fromEntries(
                    siteLanguages().map((code) => [code, t('Pokaż wersję: {language}', { language: LANGUAGES[code] })]),
                  ),
                },
                help: t('Dotyczy list wpisów w pozostałych językach. Tłumaczenie zastąpi ją, gdy tylko się ukaże.'),
              } satisfies Field,
              {
                name: 'language_domains',
                label: t('Osobne domeny'),
                type: 'group',
                help: t(
                  'Pełny adres z https, na przykład https://example.de. Domena musi prowadzić na ten sam serwer. Puste: przedrostek w adresie.',
                ),
                fields: siteLanguages()
                  .slice(1)
                  .map((code) => ({ name: code, label: LANGUAGES[code], type: 'url' as const })),
              } satisfies Field,
            ]
          : []),
      ],
    },
    api: {
      title: 'API',
      fields: [
        {
          name: 'api_rest',
          label: 'REST',
          type: 'toggle',
          help: t('Adres: {url}. Bez klucza oddaje tylko opublikowane treści.', { url: siteUrl('/api/v1') }),
        },
        {
          name: 'api_graphql',
          label: 'GraphQL',
          type: 'toggle',
          help: t('Adres: {url}. Bez klucza oddaje tylko opublikowane treści.', { url: siteUrl('/api/graphql') }),
        },
        {
          name: 'front_preview',
          label: t('Podgląd na osobnej witrynie'),
          type: 'text',
          placeholder: 'https://example.com/preview?type={type}&id={id}&token={token}',
          help: t(
            'Dla witryny zbudowanej w innym narzędziu. Przycisk Podgląd w edytorze otworzy ten adres, a witryna pokaże tekst w trakcie pisania. Możesz użyć: {fields}.',
            { fields: '{id} {type} {slug} {language} {token}' },
          ),
        },
        {
          name: 'api_mcp',
          label: t('Asystenci AI (MCP)'),
          type: 'toggle',
          help: t('Adres: {url}. Działa tylko z kluczem API konta, którego rola na to pozwala.', { url: siteUrl('/api/mcp') }),
        },
      ],
    },
    security: {
      title: t('Bezpieczeństwo'),
      fields: [
        {
          name: 'two_factor_roles',
          label: t('Wymagaj logowania dwuskładnikowego (2FA)'),
          type: 'checkbox',
          options: Object.fromEntries(Object.entries(allRoles()).map(([key, role]) => [key, role.label])),
          help: t('Konta z tych ról skonfigurują 2FA przy najbliższym wejściu do panelu.'),
        },
        {
          name: 'role_rules',
          label: t('Hasła i sesje według roli'),
          type: 'repeater',
          button: t('Dodaj rolę'),
          max: 30,
          help: t('Puste pole: bez osobnej zasady. Hasło ma zawsze co najmniej 10 znaków, a sesja trwa dobę albo 30 dni.'),
          fields: [
            {
              name: 'role',
              label: t('Rola'),
              type: 'select',
              required: true,
              options: Object.fromEntries(Object.entries(allRoles()).map(([key, role]) => [key, role.label])),
            },
            { name: 'length', label: t('Najkrótsze hasło (znaki)'), type: 'number', min: 10, max: 128 },
            { name: 'age', label: t('Zmiana hasła co (dni)'), type: 'number', min: 0, max: 3650 },
            { name: 'hours', label: t('Najdłuższa sesja (godziny)'), type: 'number', min: 0, max: 720 },
            { name: 'idle', label: t('Wyloguj po bezczynności (minuty)'), type: 'number', min: 0, max: 10_080 },
          ],
        },
        { name: 'device_alerts', label: t('Powiadamiaj właściciela konta o logowaniu z nowego urządzenia'), type: 'toggle' },
        {
          name: 'leak_check',
          label: t('Sprawdzaj nowe hasła w bazie wycieków'),
          type: 'toggle',
          help: t(
            'Pytamy serwis Have I Been Pwned. Dostaje tylko pięć znaków skrótu hasła, wspólnych dla setek innych, więc nie pozna samego hasła.',
          ),
        },
        {
          name: 'scripts_guard',
          label: t('Każdy nowy skrypt wymaga zgody administratora'),
          type: 'toggle',
          help: t(
            'Przeglądarka nie uruchomi skryptu z serwera, na który nikt się nie zgodził, także wczytanego przez inny skrypt. Zgody są na ekranie Skrypty na stronie.',
          ),
        },
        {
          name: 'panel_addresses',
          label: t('Wpuszczaj do panelu tylko z tych adresów IP'),
          type: 'textarea',
          placeholder: '203.0.113.7\n198.51.100.0/24',
          help: t('Każdy w osobnym wierszu, także zakresy. Puste: z każdego. Twój obecny adres: {address}.', { address: bare(address) }),
        },
      ],
    },
    reading: {
      title: t('Czytanie'),
      fields: [
        {
          name: 'front_page',
          label: t('Strona główna'),
          type: 'post',
          postType: 'page',
          help: t('Puste: na stronie głównej są najnowsze wpisy.'),
        },
        {
          name: 'posts_page',
          label: t('Strona z wpisami'),
          type: 'post',
          postType: 'page',
          help: t('Potrzebna, gdy strona główna jest stroną.'),
        },
        { name: 'posts_per_page', label: t('Wpisów na stronie'), type: 'number', min: 1, max: 100, default: 10 },
        { name: 'feed_items', label: t('Wpisów w kanale RSS'), type: 'number', min: 1, max: 100, default: 10 },
        {
          name: 'search_fields',
          label: t('Szukaj też w polach własnych'),
          type: 'text',
          placeholder: 'sku, producent',
          help: t(
            'Nazwy techniczne pól, po przecinku. Ich treść pojawi się w wynikach wyszukiwania, więc nie podawaj pól z danymi poufnymi.',
          ),
        },
        {
          name: 'search_filters',
          label: t('Filtruj wyniki po polach własnych'),
          type: 'text',
          placeholder: 'kolor, rozmiar',
          help: t('Nazwy techniczne pól, najwyżej sześć. Wyniki zawsze można zawęzić do rodzaju treści, kategorii i roku.'),
        },
        {
          name: 'search_synonyms',
          label: t('Słowa, które znaczą to samo'),
          type: 'textarea',
          placeholder: 'auto, samochód, pojazd\ntelefon, komórka, smartfon',
          help: t('Każda grupa w osobnym wierszu, słowa po przecinku. Kto zapyta o jedno, znajdzie też treści z pozostałymi.'),
        },
        { name: 'search_suggest', label: t('Podpowiadaj wyniki w trakcie pisania'), type: 'toggle' },
        { name: 'discourage_search', label: t('Proś wyszukiwarki, aby nie indeksowały witryny'), type: 'toggle' },
      ],
    },
    approval: {
      title: t('Zatwierdzanie'),
      fields: [
        {
          name: 'approvals',
          label: t('Kto zatwierdza przed publikacją'),
          type: 'repeater',
          button: t('Dodaj rodzaj treści'),
          help: t(
            'Kroki idą po kolei. Zmiana już opublikowanej treści też czeka, a goście widzą do tego czasu poprzednią wersję. Role z uprawnieniem „Publikowanie bez zatwierdzania” omijają kroki.',
          ),
          fields: [
            {
              name: 'type',
              label: t('Rodzaj treści'),
              type: 'select',
              required: true,
              options: Object.fromEntries(contentTypes().map((type) => [type.name, type.label])),
            },
            {
              name: 'steps',
              label: t('Kroki'),
              type: 'repeater',
              button: t('Dodaj krok'),
              max: 10,
              fields: [
                {
                  name: 'role',
                  label: t('Zatwierdza'),
                  type: 'select',
                  required: true,
                  options: Object.fromEntries(Object.entries(allRoles()).map(([key, role]) => [key, role.label])),
                },
              ],
            },
          ],
        },
        {
          name: 'layout_lock',
          label: t('Zablokowany układ'),
          type: 'checkbox',
          options: Object.fromEntries(contentTypes().map((type) => [type.name, type.label])),
          help: t(
            'W tych treściach osoby bez uprawnienia do zmiany układu poprawią tekst i zdjęcia, ale nie dodadzą, nie przesuną i nie usuną bloków. Pojedynczą stronę zablokujesz w edytorze.',
          ),
        },
      ],
    },
    panel: {
      title: t('Panel i raporty'),
      fields: [
        {
          name: 'panel_name',
          label: t('Nazwa panelu'),
          type: 'text',
          placeholder: 'Pressa',
          help: t('Widać ją przy logowaniu i w tytule karty.'),
        },
        { name: 'panel_logo', label: t('Logo panelu'), type: 'image' },
        { name: 'panel_color', label: t('Kolor panelu'), type: 'color', optional: true, against: ['#ffffff'], default: '' },
        {
          name: 'panel_help',
          label: t('Kontakt w sprawie strony'),
          type: 'text',
          placeholder: 'pomoc@example.com',
          help: t('Pokażemy go w menu konta. Podaj e-mail albo adres strony.'),
        },
        {
          name: 'guides',
          label: t('Instrukcje na ekranach'),
          type: 'repeater',
          button: t('Dodaj instrukcję'),
          max: 60,
          fields: [
            { name: 'screen', label: t('Adres ekranu'), type: 'text', required: true, placeholder: '/admin/media' },
            { name: 'title', label: t('Tytuł'), type: 'text' },
            { name: 'text', label: t('Treść'), type: 'wysiwyg' },
            { name: 'video', label: t('Adres filmu'), type: 'url', help: t('YouTube, Vimeo albo plik MP4 z biblioteki.') },
          ],
        },
        {
          name: 'report_to',
          label: t('Raport miesięczny na adresy'),
          type: 'text',
          help: t('Po przecinku. Wyjdzie drugiego dnia miesiąca: kopie, aktualizacje, treści i ruch. Puste: bez raportu.'),
        },
        { name: 'report_text', label: t('Wstęp do raportu'), type: 'textarea' },
      ],
    },
    writing: {
      title: t('Pisanie'),
      fields: [
        {
          name: 'starters',
          label: t('Nowe treści zaczynają się od wzoru'),
          type: 'group',
          help: t('Wzór trafia do nowej treści jako kopia. Puste: pusta kartka.'),
          fields: contentTypes()
            .filter((type) => type.supports.includes('editor'))
            .map((type) => ({ name: type.name, label: type.label, type: 'post', postType: PATTERN })),
        },
        {
          name: 'publish_mail',
          label: t('Potwierdzaj e-mailem, że zaplanowana treść wyszła'),
          type: 'toggle',
          help: t('Wiadomość dostanie osoba, która zapisała ją jako ostatnia. Napiszemy też po dacie wycofania.'),
        },
        {
          name: 'publish_chat',
          label: t('Adres powiadomień Slacka'),
          type: 'secret',
          help: t(
            'Incoming webhook ze Slacka albo zgodnego programu, na przykład Mattermost. Napiszemy tam o każdej publikacji. Puste: bez zmian.',
          ),
        },
        {
          name: 'spelling_url',
          label: t('Serwer LanguageTool'),
          type: 'url',
          placeholder: 'http://127.0.0.1:8081',
          help: t(
            'Pełny słownik i gramatyka w edytorze. Adres własnego serwera LanguageTool. Trafia tam tekst otwartej treści. Puste: bez wysyłania, działają podpowiedzi Pressy i słownik przeglądarki.',
          ),
        },
        {
          name: 'checklist',
          label: t('Lista przed publikacją'),
          type: 'repeater',
          button: t('Dodaj punkt'),
          help: t('Pokażemy ją w edytorze. Bez odhaczenia wymaganych punktów treść się nie opublikuje.'),
          fields: [
            { name: 'text', label: t('Co sprawdzić'), type: 'text', placeholder: t('Tekst przeczytała druga osoba') },
            {
              name: 'type',
              label: t('Rodzaj treści'),
              type: 'select',
              options: { '': t('Wszystkie'), ...Object.fromEntries(contentTypes().map((type) => [type.name, type.label])) },
            },
            { name: 'required', label: t('Wymagane'), type: 'toggle' },
          ],
        },
      ],
    },
    discussion: {
      title: t('Dyskusja'),
      fields: [
        { name: 'comments_enabled', label: t('Komentarze włączone'), type: 'toggle' },
        { name: 'comments_moderation', label: t('Każdy komentarz wymaga zatwierdzenia'), type: 'toggle' },
        {
          name: 'comments_ai',
          label: t('Ocena komentarzy przez AI'),
          type: 'select',
          options: {
            '': t('Wyłączona'),
            hint: t('Tylko podpowiedź dla moderatora'),
            hold: t('Podejrzane czekają na decyzję człowieka'),
          },
          help: t(
            'Działa z usługą wybraną w sekcji Sztuczna inteligencja i liczy się do jej limitu. Wysyłamy samą treść komentarza, bez podpisu, e-maila i adresu IP. Niczego nie usuwa ani nie publikuje. Gdy usługa nie odpowie, zostaje zwykły filtr. Po włączeniu popraw politykę prywatności.',
          ),
        },
        { name: 'comments_notify', label: t('Powiadamiaj e-mailem o nowych komentarzach'), type: 'toggle' },
        {
          name: 'comments_close_days',
          label: t('Zamykaj komentarze po tylu dniach'),
          type: 'number',
          min: 0,
          max: 3650,
          default: 0,
          help: t('0: nigdy.'),
        },
        {
          name: 'comments_per_hour',
          label: t('Komentarzy z jednego adresu na godzinę'),
          type: 'number',
          min: 0,
          max: 1000,
          default: 10,
          help: t('0: bez limitu.'),
        },
        {
          name: 'comments_members',
          label: t('Komentują tylko zalogowani'),
          type: 'toggle',
          help: t('Pozostali zobaczą komentarze i odnośnik do logowania.'),
        },
        {
          name: 'comments_edit_minutes',
          label: t('Czas na poprawienie własnego komentarza (minuty)'),
          type: 'number',
          min: 0,
          max: 1440,
          default: 10,
          help: t('Przeglądarka zapamięta w ciasteczku, który komentarz jest jej, tylko na ten czas. 0: bez poprawek.'),
        },
        {
          name: 'comments_hide_after',
          label: t('Ukryj komentarz po tylu zgłoszeniach'),
          type: 'number',
          min: 0,
          max: 1000,
          default: 3,
          help: t('Czeka wtedy na Twoją decyzję. Gdy go zatwierdzisz, kolejne zgłoszenia już go nie ukryją. 0: nie ukrywaj.'),
        },
        {
          name: 'reactions',
          label: t('Reakcje pod treścią'),
          type: 'checkbox',
          options: Object.fromEntries(Object.entries(SIGNS).map(([name, sign]) => [name, `${sign} ${t(SIGN_NAMES[name])}`])),
          help: t('Jedno kliknięcie zamiast komentarza, bez ciasteczek. Pusty wybór: bez reakcji.'),
        },
      ],
    },
    spam: {
      title: t('Ochrona przed spamem'),
      fields: [
        {
          name: 'spam_guard',
          label: t('Siła ochrony'),
          type: 'select',
          required: true,
          options: { auto: t('Sama się zaostrza podczas ataku'), strict: t('Zawsze zaostrzona'), normal: t('Zawsze zwykła') },
          help: t(
            'Dotyczy komentarzy, formularzy i zakładania kont. Przy zaostrzonej wiadomość z przeglądarki bez JavaScriptu trafia do zatrzymanych.',
          ),
        },
        {
          name: 'comments_blocked',
          label: t('Zablokowane słowa i adresy'),
          type: 'textarea',
          help: t('W każdym wierszu słowo, zwrot, e-mail, domena albo adres IP. Pasującą wiadomość zatrzymamy.'),
        },
        {
          name: 'spam_akismet',
          label: t('Klucz Akismet'),
          type: 'secret',
          help: t(
            'Opcjonalnie. Każda wiadomość, jej autor i adres IP trafią wtedy do tej usługi, więc wymień ją w polityce prywatności. Puste: bez zmian.',
          ),
        },
        {
          name: 'spam_turnstile_key',
          label: t('Klucz witryny Cloudflare Turnstile'),
          type: 'text',
          help: t('Opcjonalnie. Przeglądarka odwiedzającego połączy się wtedy z Cloudflare.'),
        },
        {
          name: 'spam_turnstile_secret',
          label: t('Sekret Cloudflare Turnstile'),
          type: 'secret',
          help: t('Zapisane w postaci zaszyfrowanej. Puste: bez zmian.'),
        },
      ],
    },
    retention: {
      title: t('Przechowywanie danych'),
      fields: [
        {
          name: 'activity_days',
          label: t('Przechowuj dziennik zdarzeń (dni)'),
          type: 'number',
          min: 1,
          max: 3650,
          default: 90,
          help: t('Zapisujemy w nim, kto i skąd zmieniał coś w panelu.'),
        },
        {
          name: 'activity_url',
          label: t('Wysyłaj dziennik zdarzeń na adres'),
          type: 'url',
          help: t('Co minutę wyślemy nowe wpisy w JSON do systemu, który zbiera dzienniki firmy. Puste: nie wysyłaj.'),
        },
        {
          name: 'activity_secret',
          label: t('Klucz podpisu dziennika'),
          type: 'secret',
          help: t('Podpiszemy nim wpisy w nagłówku X-Pressa-Signature. Puste: bez zmian.'),
        },
        {
          name: 'mail_log_days',
          label: t('Przechowuj dziennik poczty (dni)'),
          type: 'number',
          min: 1,
          max: 365,
          default: 30,
          help: t('Dziennik ma treść powiadomień, ale nigdy treści wiadomości z odnośnikami do logowania.'),
        },
        { name: 'spam_days', label: t('Usuwaj zatrzymany spam po (dni)'), type: 'number', min: 1, max: 365, default: 30 },
        {
          name: 'contact_days',
          label: t('Usuwaj e-mail i adres WWW z komentarzy po (dni)'),
          type: 'number',
          min: 0,
          max: 3650,
          default: 0,
          help: t('Komentarz i podpis zostają. 0: nigdy.'),
        },
        {
          name: 'search_days',
          label: t('Przechowuj listę wyszukiwań (dni)'),
          type: 'number',
          min: 1,
          max: 3650,
          default: 180,
          help: t('Bez informacji o tym, kto pytał.'),
        },
        { name: 'missing_days', label: t('Przechowuj listę brakujących stron (dni)'), type: 'number', min: 1, max: 3650, default: 30 },
        {
          name: 'draft_days',
          label: t('Usuwaj porzucone kopie robocze po (dni)'),
          type: 'number',
          min: 1,
          max: 3650,
          default: 90,
          help: t('To niezapisana praca z edytora, a nie szkice treści.'),
        },
        {
          name: 'revision_days',
          label: t('Usuwaj stare wersje treści po (dni)'),
          type: 'number',
          min: 0,
          max: 3650,
          default: 0,
          help: t('0: nigdy.'),
        },
        {
          name: 'trash_days',
          label: t('Usuwaj z kosza po tylu dniach'),
          type: 'number',
          min: 0,
          max: 3650,
          default: 30,
          help: t('Dotyczy treści, komentarzy i plików. 0: nigdy.'),
        },
      ],
    },
    mail: {
      title: t('Poczta'),
      fields: [
        {
          name: 'mail_logo',
          label: t('Logo w wiadomościach'),
          type: 'image',
          help: t('PNG albo JPG, wysokość co najmniej 88 px. Puste: nazwa witryny. Kolor bierzemy z motywu.'),
        },
        { name: 'mail_footer', label: t('Stopka wiadomości'), type: 'textarea', placeholder: t('Nazwa firmy, adres, telefon') },
      ],
    },
    ai: {
      title: t('Sztuczna inteligencja'),
      fields: [
        {
          name: 'ai_off',
          label: t('Wyłącz całą sztuczną inteligencję'),
          type: 'toggle',
          help: t('Znikają tłumaczenia, podpowiedzi i pomoc w pisaniu, a asystenci tracą dostęp do witryny. Ustawienia zostają.'),
        },
        {
          name: 'ai_label',
          label: t('Informuj czytelników o tekstach przygotowanych z AI'),
          type: 'toggle',
          help: t('Pod treścią, którą tak oznaczysz w edytorze, pojawi się jedno zdanie.'),
        },
        {
          name: 'ai_provider',
          label: t('Usługa'),
          type: 'select',
          options: { '': t('Wyłączone'), ...PROVIDERS },
          help: t(
            'Teksty wysyłamy dopiero wtedy, gdy ktoś naciśnie przycisk. Tylko ocena komentarzy, jeśli ją włączysz w sekcji Dyskusja, działa sama. Wynik jest zawsze propozycją. Przy własnym modelu nic nie opuszcza Twojego serwera.',
          ),
        },
        {
          name: 'ai_key',
          label: t('Klucz API'),
          type: 'secret',
          help: t('Zapisane w postaci zaszyfrowanej. Puste: bez zmian. Własny model zwykle go nie potrzebuje.'),
          when: { field: 'ai_provider', is: Object.keys(PROVIDERS) },
        },
        {
          name: 'ai_model',
          label: t('Model'),
          type: 'text',
          help: t('Puste przy Claude: {model}. Tańszy i szybszy jest claude-haiku-5-5. Przy OpenAI wpisz nazwę modelu.', {
            model: DEFAULT_MODEL,
          }),
          when: { field: 'ai_provider', is: Object.keys(PROVIDERS) },
        },
        {
          name: 'ai_url',
          label: t('Adres API'),
          type: 'url',
          help: t(
            'Puste: adres wybranej usługi. Dla własnego modelu podaj adres zgodny z API OpenAI, na przykład http://127.0.0.1:11434/v1 w Ollamie.',
          ),
          when: { field: 'ai_provider', is: Object.keys(PROVIDERS) },
        },
        {
          name: 'ai_glossary',
          label: t('Słownik pojęć'),
          type: 'repeater',
          button: t('Dodaj pojęcie'),
          max: 500,
          help: t('Nazwy, które tłumaczenie ma zostawić albo oddawać zawsze tak samo.'),
          when: { field: 'ai_provider', is: Object.keys(PROVIDERS) },
          fields: [
            { name: 'term', label: t('Pojęcie'), type: 'text', required: true },
            {
              name: 'language',
              label: t('Język'),
              type: 'select',
              options: {
                '': t('Wszystkie'),
                ...Object.fromEntries(
                  siteLanguages()
                    .slice(1)
                    .map((code) => [code, LANGUAGES[code]]),
                ),
              },
            },
            { name: 'translation', label: t('Tłumaczenie'), type: 'text', help: t('Puste: nie tłumacz.') },
          ],
        },
        {
          name: 'ai_limit',
          label: t('Miesięczny limit znaków'),
          type: 'number',
          min: 0,
          max: 100_000_000,
          default: 200_000,
          help: t('Liczymy znaki tekstu źródłowego. Po przekroczeniu tłumaczenie czeka do następnego miesiąca. 0: bez limitu.'),
          when: { field: 'ai_provider', is: Object.keys(PROVIDERS) },
        },
      ],
    },
    bots: {
      title: t('Boty'),
      fields: [
        {
          name: 'bots_search',
          label: t('Wpuszczaj wyszukiwarki AI'),
          type: 'toggle',
          help: t(
            'Na przykład OAI-SearchBot i PerplexityBot. Dzięki nim odpowiedzi asystentów mogą podawać odnośnik do Ciebie. Google i Bing to osobna sprawa, ich nie dotyczy.',
          ),
        },
        {
          name: 'bots_assistants',
          label: t('Wpuszczaj asystentów, gdy ktoś poprosi ich o Twoją stronę'),
          type: 'toggle',
          help: t('Na przykład ChatGPT-User i Claude-User.'),
        },
        {
          name: 'bots_training',
          label: t('Pozwalaj uczyć modele na Twoich treściach'),
          type: 'toggle',
          help: t(
            'Na przykład GPTBot, ClaudeBot i CCBot. Po wyłączeniu zastrzegamy to w robots.txt i w nagłówku TDM-Reservation, a boty, które podają swoją nazwę, dostają odmowę.',
          ),
        },
        {
          name: 'web_tools',
          label: t('Pozwól asystentowi w przeglądarce gościa przeszukać witrynę'),
          type: 'toggle',
          help: t(
            'Asystent pyta wtedy wyszukiwarkę witryny, zamiast klikać po stronach. Znajdzie tylko to, co widzi każdy gość. Działa w przeglądarkach z WebMCP, na razie w próbnej wersji. Potrzebna jest też zgoda na asystentów powyżej.',
          ),
        },
        {
          name: 'bots_limit',
          label: t('Najwięcej stron na minutę dla jednego bota'),
          type: 'number',
          min: 0,
          max: 100_000,
          default: 120,
          help: t(
            'Ludzi i prawdziwych wyszukiwarek nie ograniczamy. Pozostałe programy dostają też najwyżej dziesiątą część czasu serwera. 0: bez limitu.',
          ),
        },
      ],
    },
    files: {
      title: t('Pliki dla programów'),
      fields: [
        {
          name: 'ads_txt',
          label: t('Sprzedawcy reklam (ads.txt)'),
          type: 'textarea',
          placeholder: 'google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0',
          help: `${t('Każdy sprzedawca w osobnym wierszu, tak jak podaje go sieć reklamowa. Puste: pliku nie ma.')}${rootNote('/ads.txt')}`,
        },
        {
          name: 'security_contact',
          label: t('Kontakt w sprawie luk w zabezpieczeniach (security.txt)'),
          type: 'textarea',
          placeholder: 'security@example.com\nhttps://example.com/kontakt/',
          help: `${t('E-mail, telefon albo adres strony, każdy w osobnym wierszu. Zacznij od najważniejszego. Każdy może go przeczytać. Puste: pliku nie ma.')}${rootNote('/.well-known/security.txt')}`,
        },
        {
          name: 'security_expires',
          label: t('Plik security.txt jest ważny do'),
          type: 'date',
          help: t('Najlepiej nie dłużej niż rok. Przypomnimy o przedłużeniu 30 dni wcześniej.'),
        },
        {
          name: 'security_policy',
          label: t('Zasady zgłaszania luk'),
          type: 'url',
          placeholder: 'https://',
          help: t('Adres strony, na której piszesz, co wolno sprawdzać i kiedy odpowiesz. Nieobowiązkowe.'),
        },
        {
          name: 'security_key',
          label: t('Klucz do szyfrowania zgłoszeń'),
          type: 'url',
          placeholder: 'https://',
          help: t('Adres klucza OpenPGP. Nieobowiązkowe.'),
        },
        {
          name: 'security_thanks',
          label: t('Strona z podziękowaniami'),
          type: 'url',
          placeholder: 'https://',
          help: t('Lista osób, które zgłosiły luki. Nieobowiązkowe.'),
        },
      ],
    },
    speed: {
      title: t('Szybkość'),
      fields: [
        {
          name: 'cache_pages',
          label: t('Pamiętaj gotowe strony dla odwiedzających'),
          type: 'toggle',
          help: t(
            'Strona powstaje raz, a potem trafia do kolejnych osób od razu. Zmiana treści odświeża od razu strony, na których ją widać.',
          ),
        },
        {
          name: 'cache_warm',
          label: t('Przygotowuj najczęściej odwiedzane strony po zmianie'),
          type: 'toggle',
          when: { field: 'cache_pages', is: ['1'] },
        },
        {
          name: 'links_ahead',
          label: t('Wczytuj stronę, zanim ktoś kliknie odnośnik'),
          type: 'toggle',
          help: t(
            'Gdy kursor zatrzyma się na odnośniku, przeglądarka pobierze gotową stronę i otworzy ją od razu. Koszyka, kasy i panelu to nie dotyczy. Działa w Chrome i Edge.',
          ),
          when: { field: 'cache_pages', is: ['1'] },
        },
        {
          name: 'cache_skip_paths',
          label: t('Te strony twórz zawsze od nowa'),
          type: 'textarea',
          placeholder: '/kalkulator/*',
          help: t('Każdy adres w osobnym wierszu. Gwiazdka zastępuje dowolny ciąg.'),
          when: { field: 'cache_pages', is: ['1'] },
        },
        {
          name: 'cache_params',
          label: t('Parametry, które zmieniają stronę'),
          type: 'text',
          placeholder: 'miasto, sort',
          help: t(
            'Po przecinku. Strona z takim parametrem w adresie dostanie własną kopię. Parametry kampanii, na przykład utm_source, pomijamy sami.',
          ),
          when: { field: 'cache_pages', is: ['1'] },
        },
        {
          name: 'cache_skip_cookies',
          label: t('Ciasteczka, przy których strona powstaje od nowa'),
          type: 'text',
          placeholder: 'moja_wtyczka_*',
          help: t('Po przecinku. Logowanie i koszyk rozpoznajemy sami.'),
          when: { field: 'cache_pages', is: ['1'] },
        },
        {
          name: 'edge',
          label: t('Sieć CDN przed witryną'),
          type: 'select',
          options: { '': t('Brak'), cloudflare: 'Cloudflare', bunny: 'Bunny', url: t('Inna: wyślij powiadomienie na adres') },
          help: t('Po każdej zmianie poprosimy sieć o usunięcie starych kopii.'),
        },
        {
          name: 'edge_zone',
          label: t('Identyfikator strefy'),
          type: 'text',
          help: t('Cloudflare: Zone ID z zakładki Overview, a puste znajdziemy sami. Bunny: numer Pull Zone.'),
          when: { field: 'edge', is: ['cloudflare', 'bunny'] },
        },
        {
          name: 'edge_url',
          label: t('Adres powiadomienia'),
          type: 'url',
          help: t('Wyślemy POST z listą adresów w JSON, podpisany kluczem w nagłówku X-Pressa-Signature.'),
          when: { field: 'edge', is: ['url'] },
        },
        {
          name: 'edge_token',
          label: t('Klucz'),
          type: 'secret',
          help: t(
            'Cloudflare: API Token z prawami Zone Read, Cache Purge i Cache Rules Edit dla tej strefy. Zapisujemy go w postaci zaszyfrowanej. Puste: bez zmian.',
          ),
          when: { field: 'edge', is: ['cloudflare', 'bunny', 'url'] },
        },
        {
          name: 'frames_later',
          label: t('Wczytuj filmy i mapy dopiero po kliknięciu'),
          type: 'toggle',
          help: t('Do tego czasu widać obraz z Twojego serwera, a YouTube, Vimeo i Google nie wiedzą o odwiedzającym.'),
        },
        {
          name: 'weight_budget',
          label: t('Największa waga strony (KB)'),
          type: 'number',
          min: 0,
          max: 100_000,
          default: 1500,
          help: t('Cięższe strony pokażemy w kokpicie razem z winowajcą. 0: nie sprawdzaj.'),
        },
        {
          name: 'quiet_hour',
          label: t('Spokojna pora'),
          type: 'select',
          options: {
            '': t('Znajdź sama na podstawie ruchu'),
            ...Object.fromEntries(Array.from({ length: 24 }, (_, hour) => [String(hour), `${hour}:00`])),
          },
          help: t('Wtedy robimy kopie, porządki i inne długie prace.'),
        },
        {
          name: 'calm',
          label: t('Oszczędzaj procesor'),
          type: 'toggle',
          help: t(
            'Na tanim hostingu, który ogranicza konta. Prace w tle, na przykład przygotowanie obrazów, będą odpoczywać po każdym kroku i potrwają około cztery razy dłużej.',
          ),
        },
        {
          name: 'vitals',
          label: t('Mierz szybkość u odwiedzających'),
          type: 'toggle',
          help: t('Przeglądarka przysyła czas wczytania strony, bez ciasteczek i bez danych o osobie. Wynik jest w kokpicie.'),
        },
      ],
    },
    pictures: {
      title: t('Obrazy'),
      fields: [
        {
          name: 'image_sizes',
          label: t('Szerokości obrazów w pikselach'),
          type: 'group',
          fields: [
            { name: 'thumbnail', label: t('Miniatura'), type: 'number', min: 50, max: 4000, default: 320 },
            { name: 'medium', label: t('Średni'), type: 'number', min: 50, max: 4000, default: 768 },
            { name: 'large', label: t('Duży'), type: 'number', min: 50, max: 4000, default: 1280 },
          ],
        },
        {
          name: 'image_format',
          label: t('Format mniejszych wersji'),
          type: 'select',
          required: true,
          options: { auto: t('AVIF, a dla starszych przeglądarek WebP'), webp: t('Tylko WebP') },
          help: t('AVIF jest lżejszy, ale jego przygotowanie bardziej obciąża serwer. Robimy to w tle.'),
        },
        {
          name: 'image_ready',
          label: t('Przygotowuj wersje od razu po dodaniu pliku'),
          type: 'toggle',
          help: t('Wyłączone: powstaną dopiero, gdy ktoś otworzy stronę z obrazem.'),
        },
        { name: 'image_soft', label: t('Pokazuj rozmyty zarys, zanim obraz się wczyta'), type: 'toggle' },
        {
          name: 'image_max',
          label: t('Zmniejszaj duże zdjęcia przed wysłaniem do (px)'),
          type: 'number',
          min: 0,
          max: 12_000,
          default: 2560,
          help: t('Dłuższy bok. Zdjęcie zmniejsza przeglądarka, więc z telefonu dojdzie szybciej. 0: wysyłaj bez zmian.'),
        },
        {
          name: 'image_space_mb',
          label: t('Miejsce na mniejsze wersje (MB)'),
          type: 'number',
          min: 0,
          max: 1_000_000,
          default: 2048,
          help: t('0: bez limitu.'),
        },
        {
          name: 'mark_image',
          label: t('Znak wodny'),
          type: 'image',
          help: t(
            'Najlepiej PNG z przezroczystym tłem albo SVG. Oryginał zostaje czysty: znak widzą tylko odwiedzający. Puste: bez znaku.',
          ),
        },
        {
          name: 'mark_place',
          label: t('Miejsce znaku'),
          type: 'select',
          required: true,
          options: {
            br: t('Na dole po prawej'),
            bl: t('Na dole po lewej'),
            tr: t('U góry po prawej'),
            tl: t('U góry po lewej'),
            center: t('Na środku'),
          },
        },
        { name: 'mark_size', label: t('Szerokość znaku (% obrazu)'), type: 'number', min: 5, max: 100, default: 20 },
        { name: 'mark_opacity', label: t('Widoczność znaku (%)'), type: 'number', min: 5, max: 100, default: 60 },
        ...(folders.length
          ? [
              {
                name: 'mark_folders',
                label: t('Tylko w tych folderach'),
                type: 'checkbox',
                options: Object.fromEntries(folders.map((folder) => [String(folder.id), folder.name])),
                help: t('Nic nie zaznaczone: na wszystkich obrazach.'),
              } satisfies Field,
            ]
          : []),
      ],
    },
    media: {
      title: t('Media'),
      fields: [
        {
          name: 'strip_place',
          label: t('Usuwaj ze zdjęć miejsce ich wykonania'),
          type: 'toggle',
          help: t('Telefony zapisują w zdjęciu współrzędne. Dotyczy nowych plików.'),
        },
        {
          name: 'media_store',
          label: t('Gdzie trzymać pliki'),
          type: 'select',
          options: { '': t('Na tym serwerze'), s3: t('W magazynie zgodnym z S3') },
          help: t('Amazon, Cloudflare R2, Backblaze B2, OVH, Hetzner, MinIO i inne. Adresy plików się nie zmienią.'),
        },
        {
          name: 'store_endpoint',
          label: t('Adres magazynu'),
          type: 'url',
          placeholder: 'https://s3.eu-central-1.amazonaws.com',
          when: { field: 'media_store', is: ['s3'] },
        },
        { name: 'store_region', label: t('Region'), type: 'text', placeholder: 'eu-central-1', when: { field: 'media_store', is: ['s3'] } },
        { name: 'store_bucket', label: t('Nazwa magazynu (bucket)'), type: 'text', when: { field: 'media_store', is: ['s3'] } },
        {
          name: 'store_folder',
          label: t('Folder'),
          type: 'text',
          default: 'media',
          help: t('Każda witryna potrzebuje własnego folderu.'),
          when: { field: 'media_store', is: ['s3'] },
        },
        { name: 'store_key', label: t('Identyfikator klucza'), type: 'text', when: { field: 'media_store', is: ['s3'] } },
        {
          name: 'store_secret',
          label: t('Klucz'),
          type: 'secret',
          help: t('Zapisane w postaci zaszyfrowanej. Puste: bez zmian.'),
          when: { field: 'media_store', is: ['s3'] },
        },
        {
          name: 'store_free',
          label: t('Zwalniaj miejsce na serwerze po (dni)'),
          type: 'number',
          min: 0,
          max: 3650,
          default: 0,
          help: t(
            'Plik, który jest już w magazynie, znika wtedy z serwera i wraca, gdy ktoś o niego poprosi. Kopia zapasowa nie obejmie takich plików. 0: nigdy.',
          ),
          when: { field: 'media_store', is: ['s3'] },
        },
        { name: 'upload_max_mb', label: t('Największy plik (MB)'), type: 'number', min: 1, max: 1024, default: 25 },
      ],
    },
    permalinks: {
      title: t('Adresy'),
      fields: [
        {
          name: 'permalink',
          label: t('Adres wpisu'),
          type: 'text',
          required: true,
          help: t(
            'Znaczniki: %slug%, %id%, %year%, %month%, %day%, %category%, %author%. Na końcu musi być %slug% albo %id%. Stare adresy wpisów przekierują na nowe.',
          ),
        },
        { name: 'category_base', label: t('Adres kategorii'), type: 'text', required: true },
        { name: 'tag_base', label: t('Adres tagów'), type: 'text', required: true },
      ],
    },
  };
}
