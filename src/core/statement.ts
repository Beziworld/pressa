import { mainLanguage, t } from './i18n.ts';
import { option, siteAddress } from './options.ts';
import { savePost, type Post } from './posts.ts';
import { escapeHtml } from './util.ts';

/**
 * A draft of an accessibility statement. The version for public bodies in Poland follows the
 * technical conditions of the Ministry of Digital Affairs, with the identifiers programs look for.
 * Companies get a shorter one. The owner completes the brackets, because a program cannot tell
 * whether a building has a ramp.
 */
export type StatementKind = 'public' | 'company';
export function statementText(kind: StatementKind, problems: string[], today = new Date().toISOString().slice(0, 10)): string {
  const site = escapeHtml(option('site_title'));
  const address = escapeHtml(siteAddress());
  const email = escapeHtml(option('admin_email') || '[e-mail]');
  const list = problems.length ? `<ul>${problems.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '';
  if (kind === 'public') {
    // The words of the act are given by the ministry, so they stay in Polish whatever the language of the site.
    const act = 'z dnia 4 kwietnia 2019 r. o dostępności cyfrowej stron internetowych i aplikacji mobilnych podmiotów publicznych';
    const status = problems.length
      ? `Strona internetowa jest częściowo zgodna z ustawą ${act} z powodu niezgodności lub wyłączeń wymienionych poniżej.`
      : `Strona internetowa jest zgodna z ustawą ${act}.`;
    return `<p id="a11y-wstep"><span id="a11y-podmiot">${site}</span> zobowiązuje się zapewnić dostępność swojej strony internetowej zgodnie z przepisami ustawy ${act}. Oświadczenie w sprawie dostępności ma zastosowanie do strony internetowej <span id="a11y-url"><a href="${address}">${address}</a></span>.</p>
<p>Data publikacji strony internetowej: <span id="a11y-data-publikacja">[rrrr-mm-dd]</span>. Data ostatniej istotnej aktualizacji: <span id="a11y-data-aktualizacja">${today}</span>.</p>
<h2>Status pod względem zgodności z ustawą</h2><p id="a11y-status">${status}</p>${list}
<h2>Przygotowanie deklaracji</h2><p>Oświadczenie sporządzono dnia: <span id="a11y-data-sporzadzenie">${today}</span>. Deklarację sporządzono na podstawie samooceny przeprowadzonej przez podmiot publiczny.</p>
<p>Na stronie internetowej można używać standardowych skrótów klawiaturowych przeglądarki.</p>
<h2 id="a11y-kontakt">Informacje zwrotne i dane kontaktowe</h2><p>W przypadku problemów z dostępnością strony internetowej prosimy o kontakt. Osobą kontaktową jest <span id="a11y-osoba">[imię i nazwisko]</span>, <span id="a11y-email"><a href="mailto:${email}">${email}</a></span>. Kontaktować można się także, dzwoniąc na numer telefonu <span id="a11y-telefon">[numer]</span>. Tą samą drogą można składać wnioski o udostępnienie informacji niedostępnej oraz składać skargi na brak zapewnienia dostępności.</p>
<h2>Informacje na temat procedury</h2><p id="a11y-procedura">Każdy ma prawo do wystąpienia z żądaniem zapewnienia dostępności cyfrowej strony internetowej lub jakiegoś jej elementu. Można także zażądać udostępnienia informacji za pomocą alternatywnego sposobu dostępu, na przykład przez odczytanie niedostępnego cyfrowo dokumentu. Żądanie powinno zawierać dane osoby zgłaszającej, wskazanie, o którą stronę chodzi, oraz sposób kontaktu. Podmiot publiczny powinien zrealizować żądanie niezwłocznie, nie później niż w ciągu 7 dni. Jeżeli dotrzymanie tego terminu nie jest możliwe, informuje, kiedy realizacja będzie możliwa, a termin ten nie może być dłuższy niż 2 miesiące. W przypadku odmowy można złożyć skargę, a po wyczerpaniu tej procedury także wniosek do Rzecznika Praw Obywatelskich.</p><p><a href="https://bip.brpo.gov.pl/">Strona internetowa Rzecznika Praw Obywatelskich</a></p>
<h2 id="a11y-architektura">Dostępność architektoniczna</h2><p>[Opisz dla każdej siedziby: wejście, korytarze, schody i windy, pochylnie, platformy i pętle indukcyjne, miejsca parkingowe, prawo wstępu z psem asystującym, tłumacza języka migowego.]</p>`;
  }
  const say = (text: string, values: Record<string, string> = {}): string => t(text, values, mainLanguage());
  return `<p>${say('{site} chce, żeby z tej strony mógł korzystać każdy, także osoby, które używają czytnika ekranu, samej klawiatury albo dużego powiększenia. Kierujemy się wytycznymi WCAG 2.2 na poziomie AA.', { site })}</p>
<h2>${say('Co działa')}</h2><ul><li>${say('Całą stronę obsłużysz klawiaturą, a miejsce, w którym jesteś, jest wyraźnie zaznaczone.')}</li><li>${say('Tekst powiększysz w przeglądarce do 200% bez utraty treści.')}</li><li>${say('Strona ma nagłówki i nazwane części, po których porusza się czytnik ekranu.')}</li></ul>
<h2>${say('Co jeszcze poprawiamy')}</h2>${list || `<p>${say('[Wymień znane braki albo usuń tę część.]')}</p>`}
<h2>${say('Napisz do nas')}</h2><p>${say('Jeśli coś utrudnia Ci korzystanie ze strony, napisz na adres {email}. Odpowiemy w ciągu [liczba] dni i podamy potrzebną informację w innej formie.', { email: `<a href="mailto:${email}">${email}</a>` })}</p>
<h2>${say('Jak oceniliśmy stronę')}</h2><p>${say('Oświadczenie przygotowaliśmy {date} na podstawie [samooceny albo badania firmy zewnętrznej].', { date: today })}</p>`;
}
export const draftStatement = (kind: StatementKind, problems: string[], author: number): Promise<Post> =>
  savePost(
    {
      type: 'page',
      status: 'draft',
      title: kind === 'public' ? 'Deklaracja dostępności' : t('Oświadczenie o dostępności', {}, mainLanguage()),
      content: statementText(kind, problems),
    },
    undefined,
    author,
  );
