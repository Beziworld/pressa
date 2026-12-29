import { randomBytes } from 'node:crypto';
import { trapHtml } from '@/core/antispam';
import { language, t } from '@/core/i18n';
import { imageTag } from '@/core/media';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { money, toCents } from '../shop/money';
import { hoursText } from '../booking/time';
import { option } from '@/core/options';
import { dayText, say } from '../shared/entry';
import {
  ALLERGENS,
  cardOf,
  DIETS,
  mealOf,
  pausedUntil,
  settingsOf,
  STATUS,
  timesFree,
  waysFor,
  whenText,
  within,
  zonesOf,
  type Dish,
} from './model';
import { local } from '../booking/time';

const price = (cents: number): string => escapeHtml(money(cents, 'PLN', language()));
const number = (name: string): number => Object.keys(ALLERGENS).indexOf(name) + 1;
const marks = (dish: Dish): string =>
  `${dish.diets.map((name) => ` <span class="kit-tag">${say(DIETS[name])}</span>`).join('')}${dish.allergens.length ? ` <small class="rs-allergens">${say('Alergeny')}: ${dish.allergens.map((name) => `<abbr title="${say(ALLERGENS[name])}">${number(name)}</abbr>`).join(', ')}</small>` : ''}`;

const servedHtml = (dish: Dish): string =>
  dish.hours ? `<p><small>${say('Podajemy')}: ${escapeHtml(hoursText(dish.hours, language()).replace(/\n/g, '; '))}</small></p>` : '';

/** The card with sections, prices and allergens. Choices travel in the address, so it works without scripts. */
export async function cardHtml({
  only = '',
  pictures = true,
  filter = true,
}: {
  only?: string;
  pictures?: boolean;
  filter?: boolean;
}): Promise<string> {
  const query = currentVisit()?.url.searchParams ?? new URLSearchParams();
  const without = filter ? query.getAll('bez').filter((name) => name in ALLERGENS) : [];
  const diet = filter && (query.get('dieta') ?? '') in DIETS ? query.get('dieta')! : '';
  const card = (await cardOf()).filter(({ section }) => !only || section.toLowerCase() === only.toLowerCase());
  const used = [...new Set(card.flatMap(({ dishes }) => dishes.flatMap((dish) => dish.allergens)))].sort((a, b) => number(a) - number(b));
  const diets = [...new Set(card.flatMap(({ dishes }) => dishes.flatMap((dish) => dish.diets)))].filter((name) => name !== 'new');
  const fits = (dish: Dish): boolean =>
    !dish.allergens.some((name) => without.includes(name)) &&
    (!diet || dish.diets.includes(diet) || (diet === 'vegetarian' && dish.diets.includes('vegan')));
  const list = card.map(({ section, dishes }) => ({ section, dishes: dishes.filter(fits) })).filter(({ dishes }) => dishes.length);
  const form =
    filter && (used.length || diets.length)
      ? `<form class="rs-filter" method="get">${diets.length ? `<label>${say('Dieta')} <select name="dieta"><option value="">${say('Wszystko')}</option>${diets.map((name) => `<option value="${name}"${name === diet ? ' selected' : ''}>${say(DIETS[name])}</option>`).join('')}</select></label>` : ''}${used.length ? `<details${without.length ? ' open' : ''}><summary>${say('Bez alergenów')}</summary><div>${used.map((name) => `<label class="kit-tick"><input type="checkbox" name="bez" value="${name}"${without.includes(name) ? ' checked' : ''}>${say(ALLERGENS[name])}</label>`).join('')}</div></details>` : ''}<button class="kit-button">${say('Pokaż')}</button></form>`
      : '';
  const dishHtml = async (dish: Dish): Promise<string> =>
    `<li${dish.out ? ' class="is-out"' : ''}>${pictures && dish.image ? await imageTag(dish.image, { size: 'thumbnail', sizes: '96px', alt: '' }) : ''}<div><h3>${escapeHtml(dish.title)}</h3>${dish.about ? `<p>${escapeHtml(dish.about)}</p>` : ''}<p>${marks(dish)}</p>${servedHtml(dish)}${dish.extras.length ? `<p><small>${say('Dodatki')}: ${dish.extras.map((extra) => `${escapeHtml(extra.name)}${extra.price ? ` ${price(extra.price)}` : ''}`).join(', ')}</small></p>` : ''}${dish.out ? `<p><strong>${say('Dziś niedostępne')}</strong></p>` : ''}</div><div class="rs-price">${dish.portions.map((portion) => `<span>${portion.name ? `${escapeHtml(portion.name)} ` : ''}<b>${price(portion.price)}</b></span>`).join('')}</div></li>`;
  const body = (
    await Promise.all(
      list.map(
        async ({ section, dishes }) =>
          `<section>${section ? `<h2>${escapeHtml(section)}</h2>` : ''}<ul class="rs-dishes">${(await Promise.all(dishes.map(dishHtml))).join('')}</ul></section>`,
      ),
    )
  ).join('');
  return `<div class="rs-card">${form}${body || `<p>${card.length ? say('Nic w karcie nie pasuje do tego wyboru.') : say('Karta jest jeszcze pusta.')}</p>`}${used.length ? `<p class="rs-legend"><small>${say('Alergeny')}: ${used.map((name) => `${number(name)} ${say(ALLERGENS[name])}`).join(', ')}. ${say('Zapytaj obsługę, jeśli masz silną alergię.')}</small></p>` : ''}</div>`;
}
const PROBLEMS = (): Record<string, string> => ({
  dish: t('Jednego z dań już nie ma. Sprawdź zamówienie jeszcze raz.'),
  empty: t('Wybierz przynajmniej jedno danie.'),
  least: t('Zamówienie jest poniżej najmniejszej kwoty.'),
  area: t('Pod ten adres nie dowozimy. Wybierz odbiór na miejscu.'),
  pay: t('Wybierz sposób płatności.'),
  extra: t('Wybierz dodatki jeszcze raz. Z każdej grupy weź jeden.'),
  hours: t('Jednego z dań nie podajemy o tej godzinie. Godziny są przy daniu.'),
  pause: t('Kuchnia właśnie wstrzymała zamówienia. Spróbuj później.'),
  time: t('Ta godzina jest już zajęta. Wybierz inną.'),
  data: t('Uzupełnij imię, telefon i poprawny e-mail.'),
  slow: t('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.'),
  many: t('Za dużo zamówień naraz. Zadzwoń do nas.'),
  other: t('Nie udało się przyjąć zamówienia. Zadzwoń do nas.'),
});
/** The form for an order: every dish with a number of portions, a time and a person. */
export async function orderHtml(): Promise<string> {
  const visit = currentVisit();
  const query = visit?.url.searchParams ?? new URLSearchParams();
  const meal = query.get('meal') ? await mealOf(query.get('meal')!) : null;
  if (meal)
    return `<section class="kit-note" id="meal" role="status"><h2>${say('Twoje zamówienie: {status}', { status: t(STATUS[meal.status]) })}</h2><p>${escapeHtml(whenText(meal))}, ${meal.kind === 'pickup' ? say('odbiór na miejscu') : say('dostawa')}</p><ul>${meal.data.lines.map((line) => `<li>${line.quantity} × ${escapeHtml(line.name)}</li>`).join('')}</ul><p><b>${say('Razem: {amount}', { amount: money(meal.total, 'PLN', language()) })}</b> ${meal.data.paid ? say('Zapłacone.') : meal.status === 'held' ? say('Czekamy na płatność.') : say('Płatność przy odbiorze.')}</p></section>`;
  const settings = settingsOf();
  const card = (await cardOf())
    .map(({ section, dishes }) => ({ section, dishes: dishes.filter((dish) => dish.away && !dish.out && dish.portions.length) }))
    .filter(({ dishes }) => dishes.length);
  const times = await timesFree();
  const until = pausedUntil();
  if (until === 'always') return `<p class="kit-note">${say('Teraz nie przyjmujemy zamówień przez stronę. Zadzwoń do nas.')}</p>`;
  if (!card.length || !times.length)
    return `<p class="kit-note">${card.length ? say('Teraz nie przyjmujemy zamówień przez stronę. Zadzwoń do nas.') : say('Karta na wynos jest jeszcze pusta.')}</p>`;
  const ways = await waysFor(100_000);
  const zones = zonesOf(settings);
  const named = zones.some((zone) => zone.name);
  const [{ fee, free }] = zones;
  const zone = option('timezone');
  /** Things to add to a dish: one of each group, and any number of the rest. */
  const extrasHtml = (dish: Dish): string => {
    if (!dish.extras.length) return '';
    const groups = [...new Set(dish.extras.map((extra) => extra.group).filter(Boolean))];
    const cost = (cents: number): string => (cents ? ` (+${price(cents)})` : '');
    return `<details class="rs-extras" data-extras="${dish.id}"${groups.length ? ' data-choice' : ''}><summary>${say('Dodatki')}: ${escapeHtml(dish.title)}</summary>${groups
      .map(
        (group, at) =>
          `<label>${escapeHtml(group)}<select name="g${dish.id}-${at}"><option value="">${say('Wybierz')}</option>${dish.extras.map((extra, index) => (extra.group === group ? `<option value="${index}" data-price="${extra.price}">${escapeHtml(extra.name)}${cost(extra.price)}</option>` : '')).join('')}</select></label>`,
      )
      .join('')}${dish.extras
      .map((extra, index) =>
        extra.group
          ? ''
          : `<label class="rs-row"><span>${escapeHtml(extra.name)}</span><span>${price(extra.price)}</span><input type="number" name="e${dish.id}-${index}" min="0" max="250" value="0" inputmode="numeric" data-price="${extra.price}" aria-label="${say('Ile razy: {name}', { name: extra.name })}"></label>`,
      )
      .join('')}</details>`;
  };
  const least = toCents(settings.least) ?? 0;
  const days = [...new Set(times.map((time) => time.day))];
  const problem = PROBLEMS()[query.get('problem') ?? ''];
  const input = (name: string, label: string, rest: string): string =>
    `<label>${say(label)}<input name="${name}" maxlength="200" ${rest}></label>`;
  return `<form class="kit-form rs-order" method="post" action="/pressa/restaurant/order" data-plugin="restaurant" data-zones="${escapeHtml(JSON.stringify(zones.map(({ areas, fee: cost, free: from, least: lowest, name }) => ({ areas, fee: cost, free: from, least: lowest, name }))))}" data-least="${least}" data-late="${say('Tego dania nie podajemy o wybranej godzinie.')}" data-far="${say('Pod ten kod nie dowozimy.')}" data-language="${language()}" id="order">
    ${problem ? `<p class="kit-note" role="alert">${escapeHtml(problem)}</p>` : ''}${until ? `<p class="kit-note">${say('Kuchnia ma dużo pracy. Najbliższe zamówienia przyjmujemy na później.')}</p>` : ''}
    ${card.map(({ section, dishes }) => `<fieldset><legend>${section ? escapeHtml(section) : say('Dania')}</legend>${dishes.map((dish) => `${dish.portions.map((portion, index) => `<label class="rs-row"><span><b>${escapeHtml(dish.title)}</b>${portion.name ? `, ${escapeHtml(portion.name)}` : ''}${dish.about && !index ? `<small>${escapeHtml(dish.about)}</small>` : ''}<small>${marks(dish)}</small>${index ? '' : servedHtml(dish)}</span><span>${price(portion.price)}</span><input type="number" name="d${dish.id}-${index}" min="0" max="50" value="0" inputmode="numeric" data-price="${portion.price}" data-dish="${dish.id}"${dish.hours ? ` data-times="${times.map((time) => (within(dish.hours!, local(time.at, zone)) ? 1 : 0)).join('')}"` : ''} aria-label="${say('Ile porcji: {name}', { name: `${dish.title}${portion.name ? `, ${portion.name}` : ''}` })}"></label>`).join('')}${extrasHtml(dish)}`).join('')}</fieldset>`).join('')}
    ${settings.deliver ? `<fieldset><legend>${say('Odbiór')}</legend><label class="kit-tick"><input type="radio" name="kind" value="pickup" checked>${say('Odbiorę na miejscu')}</label><label class="kit-tick"><input type="radio" name="kind" value="delivery">${say('Dostawa')}${fee && !named ? ` (${price(fee)}${free ? `, ${say('od {amount} za darmo', { amount: money(free, 'PLN', language()) })}` : ''})` : ''}</label>${named ? `<ul class="rs-zones">${zones.map((one) => `<li><b>${escapeHtml(one.name)}</b>: ${one.fee ? price(one.fee) : say('za darmo')}${one.fee && one.free ? `, ${say('od {amount} za darmo', { amount: money(one.free, 'PLN', language()) })}` : ''}${one.least ? `, ${say('najmniej za {amount}', { amount: money(one.least, 'PLN', language()) })}` : ''}</li>`).join('')}</ul>` : ''}<div class="kit-two" data-delivery>${input('street', 'Ulica i numer', 'autocomplete="street-address"')}${input('postcode', 'Kod pocztowy', 'autocomplete="postal-code"')}${input('city', 'Miejscowość', 'autocomplete="address-level2"')}</div></fieldset>` : ''}
    <fieldset><legend>${say('Na kiedy')}</legend><label>${say('Godzina')}<select name="at" required>${days
      .map(
        (day) =>
          `<optgroup label="${escapeHtml(dayText(day, { weekday: 'long', day: 'numeric', month: 'long' }))}">${times
            .filter((time) => time.day === day)
            .map((time) => `<option value="${time.at}">${time.clock}</option>`)
            .join('')}</optgroup>`,
      )
      .join('')}</select></label></fieldset>
    <fieldset><legend>${say('Twoje dane')}</legend><div class="kit-two">${input('name', 'Imię i nazwisko', 'required autocomplete="name"')}${input('phone', 'Telefon', 'type="tel" required autocomplete="tel"')}${input('email', 'E-mail', 'type="email" required autocomplete="email"')}</div><label>${say('Uwagi do zamówienia')}<textarea name="note" rows="2" maxlength="500"></textarea></label></fieldset>
    ${ways.length ? `<fieldset><legend>${say('Płatność')}</legend><label class="kit-tick"><input type="radio" name="way" value="place" checked>${say('Przy odbiorze')}</label>${ways.map((way) => `<label class="kit-tick"><input type="radio" name="way" value="${escapeHtml(way.id)}">${escapeHtml(way.name)}</label>`).join('')}</fieldset>` : ''}
    ${least ? `<p><small>${say('Najmniejsze zamówienie: {amount}.', { amount: money(least, 'PLN', language()) })}</small></p>` : ''}
    <p class="rs-sum" role="status" data-sum hidden></p>
    ${trapHtml('meal')}<input type="hidden" name="key" value="${randomBytes(18).toString('base64url')}"><input type="hidden" name="language" value="${language()}"><input type="hidden" name="page" value="${escapeHtml(visit?.url.pathname ?? '/')}"><button>${say('Zamawiam')}</button></form>`;
}
