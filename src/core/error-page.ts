import { homePath, directionOf, language, t } from './i18n.ts';
import { escapeHtml } from './util.ts';

export const ERRORS: Record<number, { title: string; text: string }> = {
  400: { title: 'Nie udało się odczytać tego formularza', text: 'Wróć do poprzedniej strony, odśwież ją i wyślij formularz jeszcze raz.' },
  403: {
    title: 'Nie masz tu dostępu',
    text: 'Twoje konto nie ma uprawnień do tego miejsca. Jeśli powinno je mieć, poproś administratora.',
  },
  404: { title: 'Nie ma takiej strony', text: 'Adres mógł się zmienić albo zawiera literówkę.' },
  410: { title: 'Tej strony już nie ma', text: 'Usunęliśmy ją na stałe. Poszukaj podobnej treści na stronie głównej.' },
  451: {
    title: 'Ta treść jest niedostępna z powodów prawnych',
    text: 'Usunęliśmy ją stąd, bo wymaga tego prawo albo decyzja urzędu lub sądu.',
  },
  500: { title: 'Coś się zepsuło po naszej stronie', text: 'Zapisaliśmy szczegóły błędu w dzienniku serwera. Odśwież stronę za chwilę.' },
  503: { title: 'Strona zaraz wróci', text: 'Nie możemy teraz połączyć się z bazą danych. Spróbuj ponownie za kilka minut.' },
};

/** The status written with three overlapping shapes; decorative, so hidden from screen readers. */
export function errorArt(status: number): string {
  const inks = ['#ff5a36', '#3b72ff', '#ffc93d'];
  return `<svg class="error-art" viewBox="0 0 420 210" aria-hidden="true"><g style="mix-blend-mode:multiply"><circle cx="90" cy="100" r="88" fill="${inks[2]}"/><rect x="62" y="28" width="296" height="154" rx="10" fill="${inks[1]}" style="mix-blend-mode:multiply"/><path d="M262 205a78 78 0 0 1 156 0z" fill="${inks[0]}" style="mix-blend-mode:multiply"/></g><text x="210" y="153" text-anchor="middle" font-family="'Schibsted Grotesk Variable',system-ui,sans-serif" font-size="136" font-weight="800" letter-spacing="-8" fill="#fff">${status}</text></svg>`;
}

/**
 * A complete error document with no scripts, files or database queries, so it also works
 * during an outage. Clients that do not ask for HTML receive plain text.
 */
export function errorResponse(
  status: number,
  {
    request,
    title,
    text,
    home = homePath(),
    number = '',
  }: {
    request?: Request;
    title?: string;
    text?: string;
    home?: string;
    /** Number of the fault, by which the owner finds it in the log. */ number?: string;
  } = {},
): Response {
  const known = ERRORS[status] ?? ERRORS[500];
  const heading = t(title ?? known.title);
  const message = t(text ?? known.text);
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(status === 503 ? { 'Retry-After': '120' } : {}),
  };
  if (request && !request.headers.get('accept')?.includes('text/html'))
    return new Response(`${heading}. ${message}${number ? ` ${t('Numer błędu: {number}', { number })}` : ''}`, {
      status,
      headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
    });
  const retry = status >= 500 ? `<a class="main" href="">${t('Odśwież stronę')}</a>` : '';
  return new Response(
    `<!doctype html>
<html lang="${language()}" dir="${directionOf(language())}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(heading)}</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0f131d);--text:light-dark(#141a2b,#eaedf5);--muted:light-dark(#566079,#a1abc1);--line:light-dark(#c3cad6,#414a5f);--accent:light-dark(#2145d6,#93a9ff);--on:light-dark(#fff,#0f131d)}
*{box-sizing:border-box}body{display:grid;place-items:center;min-height:100vh;margin:0;padding:32px 24px;background:var(--bg);color:var(--text);font:400 18px/1.55 'Schibsted Grotesk Variable',system-ui,sans-serif}
main{width:100%;max-width:560px}.error-art{display:block;width:min(420px,100%);height:auto;margin-bottom:36px}
h1{margin:0;font-size:clamp(32px,6vw,48px);font-weight:760;letter-spacing:-.04em;line-height:1.08;text-wrap:balance}p{margin:14px 0 0;color:var(--muted);text-wrap:pretty}
nav{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}a{padding:11px 18px;border:1px solid var(--line);border-radius:7px;color:var(--text);font-size:16px;font-weight:600;text-decoration:none}a:hover{border-color:currentColor}.main{border-color:var(--accent);background:var(--accent);color:var(--on)}a:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
</style></head><body><main>${errorArt(status)}<h1>${escapeHtml(heading)}</h1><p>${escapeHtml(message)}</p>${number ? `<p><small>${escapeHtml(t('Numer błędu: {number}', { number }))}</small></p>` : ''}<nav>${retry}<a${retry ? '' : ' class="main"'} href="${escapeHtml(home)}">${home === '/admin' ? t('Wróć do kokpitu') : t('Strona główna')}</a></nav></main></body></html>`,
    { status, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } },
  );
}
