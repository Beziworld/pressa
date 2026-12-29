import { createHash } from 'node:crypto';
import { trapHtml } from '@/core/antispam';
import { language, mainLanguage, t } from '@/core/i18n';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { settingsOf } from './issues';
import { findPerson, lists, listsOf, readMark, STATUS } from './people';

const say = (text: string, values?: Record<string, string>): string => escapeHtml(t(text, values));
const asked = (name: string): string => currentVisit()?.url.searchParams.get(name) ?? '';
export const consentText = (): string =>
  t(String(settingsOf().consent ?? '').trim() || 'Chcę dostawać newsletter na podany adres. Wypiszę się w każdej chwili.');
const NEWS = (): Record<string, { good: boolean; text: string }> => ({
  sent: { good: true, text: t('Sprawdź pocztę i kliknij link w wiadomości, aby potwierdzić zapis.') },
  saved: { good: true, text: t('Zapisane.') },
  wrong: { good: false, text: t('Podaj poprawny adres e-mail i zaznacz zgodę.') },
  slow: { good: false, text: t('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.') },
  many: { good: false, text: t('Za dużo prób. Spróbuj ponownie za kilka minut.') },
});
const newsHtml = (): string => {
  const news = NEWS()[asked('list')];
  return news
    ? `<p class="nl-message${news.good ? ' is-ok' : ''}" role="${news.good ? 'status' : 'alert'}" id="newsletter-news">${escapeHtml(news.text)}</p>`
    : '';
};
/** Form for joining. The lists a visitor may choose from are shown when there is more than one. */
export async function formHtml(attributes: Record<string, any> = {}): Promise<string> {
  const open = (await lists()).filter((one) => Number(one.open));
  const only = (Array.isArray(attributes.lists) ? attributes.lists : []).map(Number);
  const shown = only.length ? open.filter((one) => only.includes(one.id)) : open;
  if (!shown.length) return currentVisit() ? '' : `<p>${say('Najpierw utwórz listę na ekranie Newsletter, Odbiorcy.')}</p>`;
  return `<form class="nl-form" method="post" action="/pressa/newsletter/join" id="newsletter">${newsHtml()}${attributes.title ? `<h2>${escapeHtml(t(String(attributes.title)))}</h2>` : ''}${attributes.text ? `<p>${escapeHtml(t(String(attributes.text)))}</p>` : ''}<div class="nl-line"><label>${say('E-mail')}<input type="email" name="email" required maxlength="190" autocomplete="email"></label>${attributes.name ? `<label>${say('Imię')}<input name="name" maxlength="100" autocomplete="given-name"></label>` : ''}<button>${escapeHtml(t(String(attributes.button || 'Zapisz się')))}</button></div>${shown.length > 1 ? `<fieldset><legend>${say('Co chcesz dostawać')}</legend>${shown.map((one, index) => `<label class="nl-tick"><input type="checkbox" name="lists" value="${one.id}"${index ? '' : ' checked'}><span>${escapeHtml(t(one.name))}${one.about ? `<br><small>${escapeHtml(t(one.about))}</small>` : ''}</span></label>`).join('')}</fieldset>` : `<input type="hidden" name="lists" value="${shown[0].id}">`}<label class="nl-tick"><input type="checkbox" name="agree" value="1" required><span>${escapeHtml(consentText())}</span></label><input type="hidden" name="language" value="${language()}">${trapHtml('newsletter')}</form>`;
}
/** Settings of a reader, opened with the link from a letter; without one the page offers to join. */
export async function settingsHtml(): Promise<string> {
  const mark = asked('newsletter');
  if (!mark) return formHtml({ name: true });
  const person = await findPerson(readMark(mark));
  if (!person)
    return `<div class="nl-form"><p class="nl-message">${say('Tego adresu nie ma już na liście, więc nic więcej nie wyślemy.')}</p></div>`;
  const [all, mine] = [await lists(), await listsOf(person.id)];
  const shown = all.filter((one) => Number(one.open) || mine.includes(one.id));
  const active = person.status === 'active';
  return `<form class="nl-form" method="post" action="/pressa/newsletter/settings">${newsHtml()}<input type="hidden" name="p" value="${escapeHtml(mark)}"><input type="hidden" name="i" value="${escapeHtml(asked('i'))}"><p>${say('Adres')}: <strong>${escapeHtml(person.email)}</strong><br>${say('Stan')}: <strong>${escapeHtml(STATUS[person.status])}</strong></p>${active ? `<label>${say('Imię')}<input name="name" value="${escapeHtml(person.name)}" maxlength="200" autocomplete="name"></label><fieldset><legend>${say('Co chcesz dostawać')}</legend>${shown.map((one) => `<label class="nl-tick"><input type="checkbox" name="lists" value="${one.id}"${mine.includes(one.id) ? ' checked' : ''}><span>${escapeHtml(t(one.name))}${one.about ? `<br><small>${escapeHtml(t(one.about))}</small>` : ''}</span></label>`).join('')}</fieldset><label class="nl-tick"><input type="checkbox" name="track" value="1"${person.track ? ' checked' : ''}><span>${say('Możecie sprawdzać, które listy otwieram, i wysyłać je o porze, w której czytam. Bez tej zgody liczymy tylko sumy, bez nazwisk.')}</span></label><div class="nl-line"><button name="do" value="save">${say('Zapisz')}</button><button name="do" value="leave" class="ghost">${say('Wypisz mnie ze wszystkiego')}</button></div>` : `<p>${say('Nie dostajesz od nas listów.')}</p><button name="do" value="back">${say('Zapisz mnie ponownie')}</button>`}</form>`;
}

const SEND = "document.querySelector('form').requestSubmit()";
const POLICY = `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${createHash('sha256').update(SEND).digest('base64')}'; form-action 'self'; base-uri 'none'`;
/**
 * A small page on its own. Programs that check links in letters open them without anybody's will, so
 * the change itself needs a form. A browser sends it at once, and the person has nothing more to press.
 */
export function plainPage(
  title: string,
  text: string,
  form: { action: string; mark: string; button: string } | null,
  links: { url: string; label: string }[] = [],
  status = 200,
): Response {
  const site = escapeHtml(option('site_title'));
  return new Response(
    `<!doctype html><html lang="${language() || mainLanguage()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}: ${site}</title><style>:root{color-scheme:light dark}body{max-width:34rem;margin:14vh auto;padding:0 22px;font:18px/1.6 system-ui,sans-serif}h1{font-size:1.6em;line-height:1.25}button{padding:12px 22px;font:inherit;font-weight:700;cursor:pointer}a{color:inherit}</style></head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>${form ? `<form method="post" action="${escapeHtml(form.action)}"><input type="hidden" name="p" value="${escapeHtml(form.mark)}"><button>${escapeHtml(form.button)}</button></form><script>${SEND}</script>` : ''}<p>${[...links, { url: siteUrl('/'), label: option('site_title') }].map((one) => `<a href="${escapeHtml(one.url)}">${escapeHtml(one.label)}</a>`).join(' &nbsp; ')}</p></body></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': POLICY,
        'referrer-policy': 'no-referrer',
      },
    },
  );
}
