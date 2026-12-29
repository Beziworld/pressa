import { trapHtml } from '@/core/antispam';
import { all } from '@/core/db';
import { language, t } from '@/core/i18n';
import { formatDate, meta, permalink, findPost, type Post } from '@/core/posts';
import { imageTag } from '@/core/media';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { EVERY, type Every } from '../shop/custom';
import { gatewayOf } from '../shop/gateways';
import { toCents } from '../shop/money';
import { findOrder } from '../shop/orders';
import {
  accountOf,
  CAMPAIGN,
  findGift,
  findMember,
  findPlan,
  GIFT_STATUS,
  giftOf,
  hoursText,
  minutesOf,
  owes,
  PLAN_STATUS,
  readMark,
  settingsOf,
  shiftsFrom,
  SIGN_STATUS,
  sumsOf,
  type Helper,
  type Shift,
  type Signup,
} from './model';
import { amountText, everyText, leastOf, paperUrl, waysFor } from './money';
import { get } from '@/core/db';

const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
const asked = (name: string): string => currentVisit()?.url.searchParams.get(name) ?? '';
const day = (value: string): string => escapeHtml(formatDate(`${value.slice(0, 10)}T12:00:00.000Z`, { dateStyle: 'long' }));
const span = (shift: Shift): string => {
  const [from, to] = [new Date(shift.start_at), new Date(shift.end_at)];
  const same = formatDate(shift.start_at, { dateStyle: 'short' }) === formatDate(shift.end_at, { dateStyle: 'short' });
  return escapeHtml(
    `${formatDate(from.toISOString(), { weekday: 'long', day: 'numeric', month: 'long' })}, ${formatDate(from.toISOString(), { timeStyle: 'short' })} - ${same ? formatDate(to.toISOString(), { timeStyle: 'short' }) : formatDate(to.toISOString(), { dateStyle: 'medium', timeStyle: 'short' })}`,
  );
};
/** Words come from a list, so an address cannot put its own on the page. */
const PROBLEMS = (): Record<string, string> => ({
  data: t('Uzupełnij imię i nazwisko oraz poprawny e-mail.'),
  amount: t('Ta kwota jest za mała albo za duża.'),
  pay: t('Wybierz sposób płatności.'),
  slow: t('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.'),
  many: t('Za dużo prób naraz. Spróbuj ponownie za kilka minut.'),
  over: t('Ta zbiórka już się skończyła.'),
  honour: t('Napisz, w czyim imieniu jest darowizna.'),
  shift: t('Zaznacz co najmniej jeden dyżur.'),
  other: t('Coś poszło nie tak. Spróbuj jeszcze raz.'),
});
const SAID = (): Record<string, string> => ({
  letter: t('Sprawdź pocztę. Wysłaliśmy link, którym potwierdzisz.'),
  saved: t('Zapisane.'),
  joined: t('Dziękujemy za deklarację. Odezwiemy się po jej rozpatrzeniu.'),
});
const told = (form: string): string => {
  const [where, code = ''] = (asked('said') || asked('problem')).split('-');
  const bad = !!asked('problem');
  const text = where === form ? (bad ? PROBLEMS() : SAID())[code] : '';
  return text ? `<p class="gv-message${bad ? '' : ' is-ok'}" role="${bad ? 'alert' : 'status'}">${escapeHtml(text)}</p>` : '';
};
const input = (name: string, label: string, rest = '', value = ''): string =>
  `<label>${say(label)}<input name="${name}" maxlength="200" value="${escapeHtml(value)}" ${rest}></label>`;
const hidden = (page: number, purpose: string): string =>
  `${trapHtml(purpose)}<input type="hidden" name="page" value="${page}"><input type="hidden" name="language" value="${language()}">`;

export async function progressHtml(post: Post, fields: Record<string, any>): Promise<string> {
  const sums = await sumsOf(post.id, fields);
  return `<div class="gv-progress">${sums.goal ? `<div class="gv-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${sums.share}" aria-label="${say('Postęp zbiórki')}"><span style="width:${sums.share}%"></span></div>` : ''}<p><strong>${escapeHtml(amountText(sums.raised))}</strong>${sums.goal ? ` ${say('z {goal} ({share}%)', { goal: amountText(sums.goal), share: sums.share })}` : ''}</p><p class="gv-note">${say('Osoby, które pomogły: {count}', { count: sums.people })}${sums.until && !sums.ended ? `. ${say('Zbieramy do: {day}', { day: formatDate(`${sums.until}T12:00:00.000Z`, { dateStyle: 'long' }) })}` : ''}</p></div>`;
}
/** The form, one for a collection and for general aims. */
export async function formHtml(post: Post | null, page: Post | null): Promise<string> {
  const fields = post ? await meta(post.id) : {};
  const settings = settingsOf();
  if (post && (await sumsOf(post.id, fields)).ended)
    return `<p class="gv-message is-ok">${say('Zbiórka zakończona. Dziękujemy wszystkim!')}</p>`;
  const amounts = String(fields.gv_amounts || settings.amounts || '20, 50, 100, 200')
    .split(/[,;\s]+/)
    .map((item) => toCents(item))
    .filter((item): item is number => !!item)
    .slice(0, 8);
  const least = leastOf(fields);
  // Ways are asked about for the middle amount; each has its own limits, checked again with the real one.
  const ways = await waysFor(amounts[Math.floor(amounts.length / 2)] ?? least);
  if (!ways.length)
    return currentVisit()?.user
      ? `<p class="gv-message">${say('Włącz wtyczkę Sklep i ustaw w niej płatności, żeby przyjmować wpłaty.')}</p>`
      : '';
  const rhythms = (Array.isArray(settings.every) && settings.every.length ? settings.every : ['m1', 'y1']).filter(
    (code: string) => code in EVERY,
  ) as Every[];
  const user = currentVisit()?.user;
  const choice = (name: string, value: string, label: string, checked: boolean, more = ''): string =>
    `<label class="gv-pill"><input type="radio" name="${name}" value="${escapeHtml(value)}"${checked ? ' checked' : ''}${more}><span>${label}</span></label>`;
  const middle = amounts[Math.min(1, amounts.length - 1)];
  return `<form class="gv-form" method="post" action="/pressa/giving/give" data-plugin="giving">${told('give')}
    <fieldset><legend>${say('Kwota')}</legend><div class="gv-pills">${amounts.map((amount) => choice('amount', String(amount / 100), escapeHtml(amountText(amount).replace(/[.,]00(?=\D*$)/, '')), amount === middle)).join('')}${choice('amount', 'own', say('Inna'), !amounts.length)}</div><label>${say('Inna kwota (zł)')}<input name="own" inputmode="decimal" maxlength="12" placeholder="${escapeHtml(String(least / 100))}"></label></fieldset>
    ${settings.regular === false ? '' : `<fieldset><legend>${say('Jak często')}</legend><div class="gv-pills">${choice('every', '', say('Raz'), true)}${rhythms.map((code) => choice('every', code, say(EVERY[code]), false)).join('')}</div><p class="gv-note">${say('Cykliczne wpłaty zmienisz albo zakończysz w każdej chwili, linkiem z wiadomości.')}</p></fieldset>`}
    <fieldset><legend>${say('Twoje dane')}</legend><div class="gv-two">${input('name', 'Imię i nazwisko', 'required autocomplete="name"', user?.name)}${input('email', 'E-mail', 'type="email" required autocomplete="email"', user?.email)}</div>
      ${settings.name ? `<details class="block-details"><summary>${say('Adres do potwierdzenia, gdy odliczasz darowiznę')}</summary><div class="block-details-body gv-two">${input('street', 'Ulica i numer', 'autocomplete="street-address"')}${input('postcode', 'Kod pocztowy', 'autocomplete="postal-code"')}${input('city', 'Miejscowość', 'autocomplete="address-level2"')}${input('nip', 'NIP (dla firm)')}</div></details>` : ''}
      <details class="block-details"><summary>${say('Darowizna w czyimś imieniu')}</summary><div class="block-details-body"><div class="gv-pills">${choice('honour', '', say('Od siebie'), true)}${choice('honour', 'name', say('W imieniu'), false)}${choice('honour', 'memory', say('Ku pamięci'), false)}</div><div class="gv-two">${input('honour_who', 'Czyje imię')}${input('honour_to', 'E-mail osoby, która dostanie kartkę', 'type="email"')}${input('honour_day', 'Dzień wysłania', 'type="date"')}</div><label>${say('Kilka słów na kartce')}<textarea name="honour_text" rows="3" maxlength="500"></textarea></label><p class="gv-note">${say('Bez dnia kartka pójdzie od razu po wpłacie.')}</p></div></details>
      <label class="gv-check"><input type="checkbox" name="show" value="1"><span>${say('Pokaż moje imię na liście osób, które pomogły')}</span></label><label>${say('Słowo od Ciebie (nieobowiązkowe)')}<input name="message" maxlength="200"></label>
      ${settings.contact ? `<label class="gv-check"><input type="checkbox" name="contact" value="1"><span>${escapeHtml(t(settings.contact))}</span></label>` : ''}</fieldset>
    <fieldset><legend>${say('Płatność')}</legend>${ways.map((way, index) => `<label class="gv-check"><input type="radio" name="payment" value="${escapeHtml(way.id)}" required${index ? '' : ' checked'}><span>${escapeHtml(way.name)}${way.about && gatewayOf(way.id) ? `<br><small>${escapeHtml(way.about)}</small>` : ''}</span></label>`).join('')}</fieldset>
    ${settings.privacy ? `<p class="gv-note">${escapeHtml(t(settings.privacy))}</p>` : ''}${hidden(page?.id ?? 0, 'giving')}<input type="hidden" name="post" value="${post?.id ?? 0}"><button>${say('Wpłacam')}</button></form>`;
}
/** Thanks after a gift, details of a transfer, or a gift to be paid. */
async function giftHtml(mark: string): Promise<string> {
  const gift = await findGift(Number(readMark('gift', mark)));
  if (!gift) return '';
  const order = gift.order_id ? await findOrder(gift.order_id) : null;
  const waits = gift.status === 'waiting' && order?.status === 'new';
  return `<section class="gv-box" role="status"><h2>${gift.status === 'paid' ? say('Dziękujemy!') : say(waits ? 'Prawie gotowe' : GIFT_STATUS[gift.status])}</h2><p>${escapeHtml(amountText(gift.amount))}. ${gift.status === 'paid' ? say('Numer: {number}. Szczegóły są też w wiadomości e-mail.', { number: gift.receipt ?? '' }) : ''}</p>
    ${waits && !gatewayOf(order!.payment) ? `<p><strong>${say('Dane do przelewu')}</strong><br>${escapeHtml(order!.data.paymentText).replace(/\n/g, '<br>')}<br>${say('Tytuł: {number}', { number: order!.number })}</p>` : waits ? `<p>${say('Gdy bank potwierdzi wpłatę, napiszemy do Ciebie. Jeśli płatność się nie udała, spróbuj jeszcze raz.')}</p><form method="post" action="/pressa/giving/pay"><input type="hidden" name="gift" value="${escapeHtml(mark)}"><button>${say('Zapłać')}</button></form>` : ''}
    ${gift.status === 'paid' && settingsOf().name ? `<p><a href="${escapeHtml(paperUrl(gift))}">${say('Pobierz potwierdzenie (PDF)')}</a></p>` : ''}</section>`;
}
async function planHtml(mark: string): Promise<string> {
  const plan = await findPlan(Number(readMark('plan', mark)));
  if (!plan) return '';
  const button = (wish: string, label: string): string => `<button name="wish" value="${wish}" class="ghost">${label}</button>`;
  return `<section class="gv-box">${told('plan')}<h2>${say('Cykliczne wpłaty')}</h2><p>${escapeHtml(amountText(plan.amount))}, ${escapeHtml(everyText(plan.every).toLowerCase())}. ${say('Stan')}: <strong>${escapeHtml(PLAN_STATUS[plan.status])}</strong>${plan.status === 'active' ? `<br>${say('Następna wpłata: {day}', { day: formatDate(`${plan.next_on}T12:00:00.000Z`, { dateStyle: 'long' }) })}` : ''}</p>
    ${plan.status === 'ended' ? '' : `<form method="post" action="/pressa/giving/plan" class="gv-form"><input type="hidden" name="plan" value="${escapeHtml(mark)}">${plan.status !== 'waiting' && !plan.member_id ? `<label>${say('Kwota (zł)')}<input name="amount" inputmode="decimal" maxlength="12" value="${plan.amount / 100}"></label><button name="wish" value="amount">${say('Zapisz')}</button>` : ''}<div class="gv-pills">${plan.status === 'active' ? button('pause', say('Wstrzymaj')) : plan.status === 'paused' ? button('resume', say('Wznów')) : ''}${button('end', say('Zakończ wpłaty'))}</div></form>`}</section>`;
}
/** What the address asks for: a gift, a plan, a member or a volunteer. Stands above the form. */
export async function answerHtml(): Promise<string> {
  const [gift, plan] = [asked('gift'), asked('plan')];
  return gift ? giftHtml(gift) : plan ? planHtml(plan) : '';
}
export async function donorsHtml(post: number | null, count = 12): Promise<string> {
  const rows = (
    await all(
      `SELECT * FROM {gv_gifts} WHERE status = 'paid' AND kind = 'gift' ${post ? 'AND post_id = ?' : ''} AND (shown <> '' OR message <> '') ORDER BY paid_on DESC, id DESC LIMIT ?`,
      ...(post ? [post] : []),
      count,
    )
  ).map(giftOf);
  return rows.length
    ? `<ul class="gv-donors">${rows.map((gift) => `<li><strong>${gift.shown ? escapeHtml(gift.shown) : say('Osoba, która chce zostać anonimowa')}</strong> ${escapeHtml(amountText(gift.amount))}${gift.message ? `<br><span>${escapeHtml(gift.message)}</span>` : ''}</li>`).join('')}</ul>`
    : '';
}
/** Everything under the text of a collection. */
export async function campaignHtml(post: Post): Promise<string> {
  const fields = await meta(post.id);
  const answer = await answerHtml();
  const donors = fields.gv_donors === false ? '' : await donorsHtml(post.id);
  const report = fields.gv_report ? await reportHtml(post.id, '') : '';
  const shifts = (await shiftsFrom(undefined, post.id)).length ? await shiftsHtml(post, post.id) : '';
  return `<section class="gv" id="giving" aria-label="${say('Zbiórka')}">${await progressHtml(post, fields)}${fields.gv_number ? `<p class="gv-note">${say('Numer zbiórki publicznej: {number}', { number: String(fields.gv_number) })}</p>` : ''}${answer}${answer ? '' : await formHtml(post, post)}${donors ? `<h2>${say('Pomogli')}</h2>${donors}` : ''}${report}${shifts}</section>`;
}
export async function listHtml(count: number): Promise<string> {
  const posts = await all<Post>(
    "SELECT * FROM {posts} WHERE type = ? AND status = 'publish' AND language IN (?, '') ORDER BY published_at DESC LIMIT ?",
    CAMPAIGN,
    language(),
    count,
  );
  const cards = await Promise.all(
    posts.map(
      async (post) =>
        `<li>${post.featured_id ? await imageTag(post.featured_id, { size: 'medium', alt: '' }) : ''}<h3><a href="${escapeHtml(await permalink(post))}">${escapeHtml(post.title)}</a></h3>${await progressHtml(post, await meta(post.id))}</li>`,
    ),
  );
  return cards.length ? `<ul class="gv-list">${cards.join('')}</ul>` : '';
}
/** Public account: what came in and where it went. */
export async function reportHtml(post: number | null, year: string): Promise<string> {
  const { raised, gifts, spent, costs, outside } = await accountOf(post, year);
  if (!raised && !spent) return '';
  return `<div class="gv-report"><h2>${year ? say('Rozliczenie roku {year}', { year }) : say('Rozliczenie')}</h2><dl class="block-facts"><div><dt>${say('Wpłynęło')}</dt><dd>${escapeHtml(amountText(raised))}</dd></div><div><dt>${say('Wpłaty')}</dt><dd>${gifts}</dd></div><div>${outside ? `<dt>${say('W tym poza stroną')}</dt><dd>${escapeHtml(amountText(outside))}</dd></div><div>` : ''}<dt>${say('Wydaliśmy')}</dt><dd>${escapeHtml(amountText(spent))}</dd></div><div><dt>${say('Zostało')}</dt><dd>${escapeHtml(amountText(raised - spent))}</dd></div></dl>${costs.length ? `<div class="table-scroll" tabindex="0" role="region" aria-label="${say('Wydatki')}"><table><thead><tr><th scope="col">${say('Data')}</th><th scope="col">${say('Na co')}</th><th scope="col">${say('Kwota')}</th></tr></thead><tbody>${costs.map((cost) => `<tr><td>${day(cost.day)}</td><td>${escapeHtml(cost.title)}</td><td>${escapeHtml(amountText(cost.amount))}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`;
}
/** Number of the organisation for the tax return, with the way to enter it. */
export function taxHtml(aim: string): string {
  const { krs, name } = settingsOf();
  if (!krs) return currentVisit()?.user ? `<p class="gv-message">${say('Wpisz numer KRS w ustawieniach wtyczki Darowizny.')}</p>` : '';
  return `<section class="gv-box gv-tax"><h2>${say('Przekaż 1,5% podatku')}</h2><p>${say('Nic Cię to nie kosztuje: to część podatku, który i tak płacisz.')}</p><p class="gv-krs"><span>KRS</span> <strong>${escapeHtml(krs)}</strong></p><ol><li>${say('Otwórz swoje zeznanie, na przykład w usłudze Twój e-PIT na podatki.gov.pl.')}</li><li>${say('Znajdź część „Wniosek o przekazanie 1,5% podatku należnego na rzecz OPP”.')}</li><li>${say('Wpisz numer KRS: {krs}. Nazwa organizacji: {name}.', { krs, name: name || '' })}</li>${aim ? `<li>${say('W polu „Cel szczegółowy” wpisz: {aim}.', { aim: t(aim) })}</li>` : ''}</ol></section>`;
}

/* Volunteers */
export async function shiftsHtml(page: Post | null, campaign: number | null = null): Promise<string> {
  const mark = asked('helper');
  const helper = mark ? await get<Helper>('SELECT * FROM {gv_helpers} WHERE id = ?', Number(readMark('helper', mark)) || 0) : undefined;
  if (helper) return helperHtml(helper, mark);
  const shifts = await shiftsFrom(undefined, campaign);
  const open = shifts.filter((shift) => !shift.need || shift.taken! < shift.need);
  if (!shifts.length) return `<p>${say('Nie ma teraz dyżurów do obsadzenia. Zajrzyj później.')}</p>`;
  return `<section class="gv" aria-label="${say('Wolontariat')}">${campaign ? `<h2>${say('Pomóż na miejscu')}</h2>` : ''}<form class="gv-form" method="post" action="/pressa/giving/help" data-plugin="giving">${told('help')}<fieldset><legend>${say('Kiedy możesz pomóc?')}</legend>${shifts
    .map((shift) => {
      const full = !open.includes(shift);
      return `<label class="gv-check"><input type="checkbox" name="shift" value="${shift.id}"${full ? ' disabled' : ''}><span><strong>${escapeHtml(t(shift.title))}</strong><br>${span(shift)}${shift.place ? `, ${escapeHtml(t(shift.place))}` : ''}${shift.about ? `<br>${escapeHtml(t(shift.about))}` : ''}<br><small>${full ? say('Mamy już komplet') : shift.need ? say('Brakuje osób: {count}', { count: shift.need - shift.taken! }) : ''}</small></span></label>`;
    })
    .join('')}</fieldset>
    ${open.length ? `<fieldset><legend>${say('Twoje dane')}</legend><div class="gv-two">${input('name', 'Imię i nazwisko', 'required autocomplete="name"')}${input('email', 'E-mail', 'type="email" required autocomplete="email"')}${input('phone', 'Telefon', 'type="tel" autocomplete="tel"')}</div><p class="gv-note">${say('Osoba niepełnoletnia potrzebuje zgody opiekuna. Poprosimy o nią przed pierwszym dyżurem.')}</p></fieldset>${hidden(page?.id ?? 0, 'giving-help')}<button>${say('Zgłaszam się')}</button>` : ''}</form></section>`;
}
async function helperHtml(helper: Helper, mark: string): Promise<string> {
  const rows = await all<Signup & Shift & { signup: number; state: Signup['status'] }>(
    'SELECT s.*, g.id AS signup, g.status AS state, g.minutes FROM {gv_signups} g JOIN {gv_shifts} s ON s.id = g.shift_id WHERE g.helper_id = ? ORDER BY s.start_at DESC LIMIT 100',
    helper.id,
  );
  const minutes = await minutesOf(helper.id);
  return `<section class="gv-box">${told('help')}<h2>${escapeHtml(helper.name)}</h2>${minutes ? `<p>${say('Przepracowane godziny: {hours}', { hours: hoursText(minutes) })}. <a href="/pressa/giving/hours?helper=${escapeHtml(encodeURIComponent(mark))}">${say('Pobierz zaświadczenie (PDF)')}</a></p>` : ''}<ul class="gv-donors">${rows.map((row) => `<li><strong>${escapeHtml(t(row.title))}</strong><br>${span(row)}${row.place ? `, ${escapeHtml(t(row.place))}` : ''}<br>${escapeHtml(SIGN_STATUS[row.state])}${row.state === 'yes' && Date.parse(row.start_at) > Date.now() ? `<form method="post" action="/pressa/giving/leave"><input type="hidden" name="helper" value="${escapeHtml(mark)}"><button class="ghost" name="signup" value="${row.signup}">${say('Rezygnuję')}</button></form>` : ''}</li>`).join('')}</ul></section>`;
}

/* Members */
export async function memberHtml(page: Post | null): Promise<string> {
  const mark = asked('member');
  const member = mark ? await findMember(Number(readMark('member', mark))) : null;
  const answer = await answerHtml();
  if (answer) return `<section class="gv" id="giving">${answer}</section>`;
  if (member) {
    const ways = member.status === 'active' ? await waysFor(member.fee) : [];
    return `<section class="gv" id="giving">${told('member')}<h2>${escapeHtml(member.name)}</h2><p>${member.number ? `${say('Numer członkowski: {number}', { number: member.number })}<br>` : ''}${say('Składka')}: <strong>${escapeHtml(amountText(member.fee))}</strong>, ${escapeHtml(everyText(member.every).toLowerCase())}<br>${member.paid_until ? say('Opłacona do: {day}', { day: formatDate(`${member.paid_until}T12:00:00.000Z`, { dateStyle: 'long' }) }) : say('Jeszcze nieopłacona')}${owes(member) ? `<br><strong>${say('Czas zapłacić składkę.')}</strong>` : ''}</p>
      ${ways.length ? `<form class="gv-form" method="post" action="/pressa/giving/fee"><input type="hidden" name="member" value="${escapeHtml(mark)}"><fieldset><legend>${say('Płatność')}</legend>${ways.map((way, index) => `<label class="gv-check"><input type="radio" name="payment" value="${escapeHtml(way.id)}" required${index ? '' : ' checked'}><span>${escapeHtml(way.name)}</span></label>`).join('')}<label class="gv-check"><input type="checkbox" name="regular" value="1"><span>${say('Kolejne składki pobieraj same')}</span></label></fieldset>${hidden(page?.id ?? 0, 'giving-fee')}<button>${say('Zapłać składkę')}</button></form>` : ''}</section>`;
  }
  return `<section class="gv" id="giving">${told('member')}<form class="gv-form" method="post" action="/pressa/giving/member" data-plugin="giving"><fieldset><legend>${say('Jestem członkiem')}</legend><p class="gv-note">${say('Podaj swój e-mail, a wyślemy link do składek.')}</p>${input('email', 'E-mail', 'type="email" required autocomplete="email"')}</fieldset>${hidden(page?.id ?? 0, 'giving-member')}<button name="wish" value="link">${say('Wyślij link')}</button></form>
    ${settingsOf().join ? `<form class="gv-form" method="post" action="/pressa/giving/member" data-plugin="giving"><fieldset><legend>${say('Chcę dołączyć')}</legend><div class="gv-two">${input('name', 'Imię i nazwisko', 'required autocomplete="name"')}${input('email', 'E-mail', 'type="email" required autocomplete="email"')}</div><label>${say('Kilka słów o sobie')}<textarea name="note" rows="3" maxlength="1000"></textarea></label></fieldset>${hidden(page?.id ?? 0, 'giving-member')}<button name="wish" value="join">${say('Składam deklarację')}</button></form>` : ''}</section>`;
}
export const postOf = async (id: unknown): Promise<Post | null> => {
  const post = await findPost(Number(id) || 0);
  return post?.status === 'publish' && !post.password ? post : null;
};
