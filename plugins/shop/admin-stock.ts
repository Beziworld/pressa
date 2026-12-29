import { keepSheet } from '@/core/csv-import';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { closeCounting, countedShelves, countings, countPiece, dropCounting, findCounting, noteCount, openCounting } from './counting';
import { groupsOf } from './firms';
import { money } from './money';
import { applySheet, planStock, planTiers, type SheetPlan } from './sheets';

const e = escapeHtml;
const settingsOf = (): Record<string, any> => option('plugin_shop', {});
const KINDS = ['stock', 'tiers'] as const;
type Kind = (typeof KINDS)[number];
const kindOf = (value: unknown): Kind => KINDS.find((one) => one === value) ?? 'stock';
const planOf = (kind: Kind, token: string, group: string): Promise<SheetPlan> =>
  kind === 'stock' ? planStock(token) : planTiers(settingsOf(), token, group);
const groupOf = (value: unknown): string => {
  const key = String(value ?? '*');
  return groupsOf(settingsOf()).some((one) => one.key === key) || key === '' ? key : '*';
};

async function sheetScreen(params: URLSearchParams): Promise<string> {
  const token = params.get('sheet');
  if (token) return previewScreen(kindOf(params.get('kind')), token, groupOf(params.get('group')));
  const groups = groupsOf(settingsOf());
  const upload = (kind: Kind, more: string): string =>
    `<form method="post" enctype="multipart/form-data"><input type="hidden" name="kind" value="${kind}"><div class="fields">${more}<div><label class="label" for="file_${kind}">${t('Plik CSV')}</label><input type="file" id="file_${kind}" name="file" accept=".csv,text/csv" required></div></div><div class="form-foot"><button name="_action" value="load" class="primary">${t('Pokaż, co się zmieni')}</button></div></form>`;
  const pick = groups.length
    ? `<div><label class="label" for="tier_group">${t('Cennik, gdy plik nie ma kolumny Grupa')}</label><select id="tier_group" name="group"><option value="">${t('Wszyscy klienci')}</option>${groups.map((one) => `<option value="${e(one.key)}">${e(one.name)}</option>`).join('')}</select></div>`
    : '';
  return `<div class="two"><section class="panel"><h2>${t('Stan magazynu')}</h2><p>${t('Pobierz arkusz, wpisz liczby w kolumnie Nowy stan magazynu i wczytaj go z powrotem. Sztuki sprzedane w międzyczasie odliczymy sami.')}</p><div class="inline"><a class="button" href="/pressa/shop/stock.csv">${t('Pobierz stan (CSV)')}</a></div>${upload('stock', '')}<p class="muted">${t('Plik z hurtowni też zadziała, gdy ma kolumnę Kod albo EAN i kolumnę Stan. Puste pole pomijamy, a kreska oznacza sztuki bez liczenia.')}</p></section>
    <section class="panel"><h2>${t('Cenniki i ceny za ilość')}</h2><p>${t('Jeden wiersz to cena dla grupy klientów albo od podanej liczby sztuk. Pusta grupa oznacza wszystkich, a pusta cena usuwa tę cenę.')}</p><p class="inline"><a class="button" href="/pressa/shop/tiers.csv">${t('Pobierz te ceny (CSV)')}</a><a class="button" href="/pressa/shop/tiers.csv?all=1">${t('Pobierz ze wszystkimi produktami')}</a></p>${upload('tiers', pick)}<p class="muted">${t('Kolumny: Kod albo EAN, Grupa, Od ilu sztuk, Cena brutto.')}${groups.length ? '' : ` ${t('Grupy cenowe dodasz w ustawieniach sklepu.')}`}</p></section></div>`;
}
async function previewScreen(kind: Kind, token: string, group: string): Promise<string> {
  const back = `<p><a href="?">${t('Wczytaj inny plik')}</a></p>`;
  let plan: SheetPlan;
  try {
    plan = await planOf(kind, token, group);
  } catch (error) {
    return `${back}<p class="notice error">${e(t((error as Error).message))}</p>`;
  }
  const good = plan.steps.filter((step) => !step.wrong);
  const bad = plan.steps.filter((step) => step.wrong);
  const facts = `<p>${t('Zmieni się: {count}. Bez zmian: {same}. Do poprawienia: {wrong}.', { count: good.length, same: plan.same, wrong: bad.length })}</p>`;
  const wrong = bad.length
    ? `<section class="panel"><h2>${t('Tych wierszy nie wczytamy')}</h2><ul class="plain-list">${bad
        .slice(0, 100)
        .map(
          (step) =>
            `<li><span>${t('Wiersz {line}', { line: step.line })}${step.name ? `, ${e(step.name)}` : ''}</span><span>${e(step.wrong!)}</span></li>`,
        )
        .join('')}</ul></section>`
    : '';
  if (!good.length) return `${back}${facts}${wrong}<div class="panel empty">${t('Ten plik niczego nie zmienia.')}</div>`;
  return `${back}${facts}<form method="post"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="group" value="${e(group)}"><input type="hidden" name="sheet" value="${e(token)}"><input type="hidden" name="count" value="${good.length}"><button name="_action" value="apply" class="primary">${t('Wczytaj zmiany')}</button></form>${wrong}<div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Teraz')}</th><th>${t('Po zmianie')}</th></tr></thead><tbody>${good
    .slice(0, 200)
    .map(
      (step) =>
        `<tr><td>${e(step.name)}${step.note ? `<br><small>${e(step.note)}</small>` : ''}</td><td class="num">${e(step.before)}</td><td class="num"><strong>${e(step.after)}</strong></td></tr>`,
    )
    .join('')}</tbody></table></div>${good.length > 200 ? `<p class="muted">${t('Pokazujemy pierwsze 200.')}</p>` : ''}`;
}

const when = (value: string): string => formatDate(value, { dateStyle: 'medium', timeStyle: 'short' });
async function countingList(): Promise<string> {
  const rows = await countings();
  return `<form method="post" class="panel"><h2>${t('Nowa inwentaryzacja')}</h2><p class="muted">${t('Sklep może w tym czasie sprzedawać. Poprawimy tylko różnicę między półką a tym, co powinno na niej być.')}</p><div class="inline"><label>${t('Nazwa')} <input name="name" maxlength="200" required placeholder="${t('Regał A, koniec roku')}"></label> <button name="_action" value="open" class="primary">${t('Zacznij liczyć')}</button></div></form>${
    rows.length
      ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Nazwa')}</th><th>${t('Policzone')}</th><th>${t('Stan')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows.map((row) => `<tr><td><a href="?id=${row.id}">${e(row.name)}</a></td><td class="num">${row.rows}</td><td><span class="status ${row.closed_at ? 'ok' : 'pending'}">${row.closed_at ? t('Zamknięta') : t('W toku')}</span></td><td class="num">${when(row.created_at)}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="panel empty">${t('Nie było jeszcze inwentaryzacji.')}</div>`
  }`;
}
async function countingScreen(id: number, params: URLSearchParams): Promise<string> {
  const counting = await findCounting(id);
  if (!counting) return `<div class="panel empty">${t('Nic tu nie ma.')}</div>`;
  const everything = await countedShelves(id);
  const show = ['left', 'diff'].find((one) => one === params.get('show')) ?? '';
  const search = (params.get('q') ?? '').trim();
  const plain = search.toLowerCase();
  const open = !counting.closed_at;
  const differs = (one: (typeof everything)[number]): boolean => one.counted !== null && one.counted !== one.expected;
  const list = everything
    .filter((one) => (open ? true : one.counted !== null))
    .filter((one) => (show === 'left' ? one.counted === null : show === 'diff' ? differs(one) : true))
    .filter((one) => !plain || [one.name, one.sku, one.ean, one.about].some((text) => text.toLowerCase().includes(plain)));
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pages = Math.ceil(list.length / 50);
  const link = (more: Record<string, string>): string =>
    e(`?${new URLSearchParams(Object.entries({ id: String(id), show, q: search, ...more }).filter(([, value]) => value))}`);
  const done = everything.filter((one) => one.counted !== null).length;
  const value = everything.reduce(
    (sum, one) => sum + (differs(one) && one.cost !== null ? (one.counted! - one.expected) * one.cost : 0),
    0,
  );
  const tabs: [string, string][] = [
    ['', t('Wszystkie')],
    ...(open ? [['left', t('Niepoliczone')] as [string, string]] : []),
    ['diff', t('Różnice')],
  ];
  const keep = `<input type="hidden" name="id" value="${id}">`;
  const scan = open
    ? `<form method="post" class="panel">${keep}<div class="fields"><div><label class="label" for="code">${t('Zeskanuj kod produktu')}</label><input id="code" name="code" autofocus autocomplete="off" required></div></div><div class="form-foot"><button name="_action" value="scan" class="primary">${t('Dodaj sztukę')}</button></div></form>`
    : '';
  const rows = list.slice((page - 1) * 50, page * 50).map((one) => {
    const by = one.counted === null ? null : one.counted - one.expected;
    const label = e([one.name, one.about].filter(Boolean).join(', '));
    return `<tr><td>${e(one.name)}<br><small>${e([one.about, one.sku, one.ean].filter(Boolean).join(', '))}</small></td><td class="num">${one.stock === null && one.counted === null ? t('bez liczenia') : one.expected}${one.waiting && one.counted === null ? `<br><small>${t('w tym czeka na wysyłkę: {count}', { count: one.waiting })}</small>` : ''}</td><td>${open ? `<form method="post" class="inline">${keep}<input type="hidden" name="item" value="${one.item}"><input type="hidden" name="lot" value="${one.lot}"><input name="counted" value="${one.counted ?? ''}" inputmode="numeric" size="6" aria-label="${t('Policzone')}: ${label}"><button name="_action" value="note">${t('Zapisz')}</button></form>` : one.counted}</td><td class="num">${by === null ? '' : `<strong${by ? ' class="danger"' : ''}>${by > 0 ? '+' : ''}${by}</strong>`}</td></tr>`;
  });
  const close = open
    ? `<form method="post" class="panel">${keep}<h2>${t('Zakończ')}</h2><p>${t('Policzone: {done} z {all}. Różnica wartości netto: {value}.', { done, all: everything.length, value: money(value) })}</p><div class="fields"><div><label class="label" for="rest">${t('Rzeczy, których nikt nie policzył')}</label><select id="rest" name="rest"><option value="leave">${t('zostaw bez zmian')}</option><option value="zero">${t('uznaj za brak na półce')}</option></select></div></div><div class="form-foot"><button name="_action" value="close" class="primary" data-confirm-text="${t('Zamknąć inwentaryzację i poprawić stan magazynu?')}">${t('Popraw stan i zamknij')}</button><button name="_action" value="drop" class="danger" data-confirm-text="${t('Usunąć tę inwentaryzację? Stan zostanie bez zmian.')}">${t('Porzuć')}</button></div></form>`
    : '';
  return `<p><a href="?">${t('Wszystkie inwentaryzacje')}</a></p><div class="panel-head"><h2>${e(counting.name)}</h2><a class="button" href="/pressa/shop/counting.csv?id=${id}">${t('Pobierz protokół (CSV)')}</a></div>${counting.closed_at ? `<p class="muted">${t('Zamknięta {date}. Zmiany są w historii produktów.', { date: when(counting.closed_at) })}</p>` : `<div class="two">${scan}${close}</div>`}<div class="filters"><nav class="tabs" aria-label="${t('Pokaż')}">${tabs.map(([key, label]) => `<a href="${link({ show: key, page: '' })}"${key === show ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav><form class="inline">${keep}${show ? `<input type="hidden" name="show" value="${show}">` : ''}<input type="search" name="q" value="${e(search)}" aria-label="${t('Szukaj')}" placeholder="${t('Nazwa, kod lub EAN')}"><button>${t('Szukaj')}</button></form></div>${
    rows.length
      ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Produkt')}</th><th>${t('Powinno być')}</th><th>${t('Policzone')}</th><th>${t('Różnica')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`
      : `<div class="panel empty">${t('Nic tu nie ma.')}</div>`
  }${pages > 1 ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a href="${link({ page: String(page - 1) })}">${t('Poprzednia')}</a>` : ''}<span>${t('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="${link({ page: String(page + 1) })}">${t('Następna')}</a>` : ''}</nav>` : ''}`;
}

export function addStockScreens(api: PluginApi): void {
  const id = (form: FormData): number => Number(form.get('id')) || 0;
  api.addScreen({
    slug: 'counting',
    label: 'Inwentaryzacja',
    icon: 'archive',
    capability: 'shop_stock',
    group: 'shop',
    actions: {
      open: async (form, { user }) => {
        const name = String(form.get('name') ?? '').trim();
        if (!name) throw new Error('Wpisz nazwę.');
        return { text: t('Możesz liczyć.'), to: `?id=${await openCounting(name, user.id)}` };
      },
      scan: async (form, { user }) => {
        const { name, counted } = await countPiece(id(form), String(form.get('code') ?? ''), user.id);
        return t('{name}: {count}', { name, count: counted });
      },
      note: async (form, { user }) => {
        const text = String(form.get('counted') ?? '').trim();
        if (text && !/^\d{1,7}$/.test(text)) throw new Error('Podaj liczbę sztuk.');
        await noteCount(id(form), Number(form.get('item')), Number(form.get('lot')) || 0, text ? Number(text) : null, user.id);
        return 'Zapisane.';
      },
      close: async (form, { user }) => {
        const { changed, problems } = await closeCounting(id(form), form.get('rest') === 'zero' ? 'zero' : 'leave', user.id);
        return `${t('Inwentaryzacja zamknięta. Poprawione stany: {count}.', { count: changed })}${problems.length ? ` ${t('Nie udało się: {list}', { list: problems.slice(0, 5).join('; ') })}` : ''}`;
      },
      drop: async (form) => {
        await dropCounting(id(form));
        return { text: t('Inwentaryzacja usunięta.'), to: '?' };
      },
    },
    render: ({ params }) => (Number(params.get('id')) ? countingScreen(Number(params.get('id')), params) : countingList()),
  });
  api.addScreen({
    slug: 'sheets',
    label: 'Stan i cenniki z CSV',
    icon: 'inbox',
    capability: 'shop_stock',
    group: 'shop',
    actions: {
      load: async (form) => {
        const file = form.get('file');
        if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik CSV.');
        if (file.size > 10 * 1024 * 1024) throw new Error('Plik jest za duży.');
        const token = keepSheet(Buffer.from(await file.arrayBuffer()));
        const kind = kindOf(form.get('kind'));
        const query = new URLSearchParams({ kind, sheet: token, ...(form.has('group') ? { group: String(form.get('group')) } : {}) });
        return { text: t('Plik wczytany. Sprawdź zmiany.'), to: `?${query}` };
      },
      apply: async (form, { user }) => {
        const plan = await planOf(kindOf(form.get('kind')), String(form.get('sheet') ?? ''), groupOf(form.get('group')));
        // Something was sold or saved since the preview, so the person looks again before anything happens.
        if (plan.steps.filter((step) => !step.wrong).length !== Number(form.get('count')))
          throw new Error('Produkty zmieniły się od podglądu. Sprawdź go jeszcze raz.');
        const { done, problems } = await applySheet(plan, user.id);
        return {
          text: `${t('Wczytane zmiany: {count}.', { count: done })}${problems.length ? ` ${t('Nie udało się: {list}', { list: problems.slice(0, 5).join('; ') })}` : ''}`,
          to: '?',
        };
      },
    },
    render: ({ params }) => sheetScreen(params),
  });
}
