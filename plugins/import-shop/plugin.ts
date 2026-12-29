import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { jobList } from '@/admin/jobs';
import { secret } from '@/core/fields';
import { t } from '@/core/i18n';
import { encrypt } from '@/core/options';
import { fetchOutside } from '@/core/outside';
import { isActive, type Plugin } from '@/core/plugins';
import { isBusy, JobStop, listJobs, MORE } from '@/core/queue';
import { escapeHtml } from '@/core/util';
import { reviewsFrom } from './lists';
import {
  bringCategory,
  bringCode,
  bringCustomer,
  bringOrder,
  bringPasswords,
  bringProduct,
  bringReview,
  emptyTally,
  type Source,
  type Tally,
  type Way,
} from './model';
import { presta } from './presta';
import { pages, shopify } from './shopify';
import { woo, type Ask } from './woo';

/** What can be brought, in the order in which one thing needs another. */
const STAGES = ['categories', 'products', 'customers', 'orders', 'reviews', 'codes'] as const;
interface Task {
  kind: 'woo' | 'presta' | 'shopify';
  address: string;
  key: string;
  secret: string;
  gross: boolean;
  rates: Record<string, number>;
  file: string;
  stages: (typeof STAGES)[number][];
  user: number;
  /** Writes nothing and only says what would come. */ trial?: boolean;
  /** Takes prices and stock of products that are here already. */ update?: boolean;
}
/** A run that has ended, with what it was asked for when it was only a trial. */
type Done = Tally & { trial?: boolean; task?: Task };
/** Asks the old shop, more slowly when it says that it is too much. */
function asker(base: string, name: string, password: string): Ask {
  const headers = { authorization: `Basic ${Buffer.from(`${name}:${password}`).toString('base64')}`, accept: 'application/json' };
  return async (path) => {
    for (let turn = 0; ; turn++) {
      try {
        const { body, headers: said } = await fetchOutside(`${base}/${path}`, {
          headers,
          limit: 60 * 1048576,
          signal: AbortSignal.timeout(60_000),
        });
        return { data: JSON.parse(body.toString()), headers: said };
      } catch (error) {
        if (turn >= 3) throw error;
        await new Promise((resolve) => {
          setTimeout(resolve, 1500 * 2 ** turn);
        });
      }
    }
  };
}
export function sourceOf(task: Task, files: () => string[]): Source {
  const base = task.address.replace(/\/+$/, '');
  if (task.kind === 'shopify') return shopify(files());
  const source =
    task.kind === 'woo'
      ? woo(asker(`${base}/wp-json/wc/v3`, secret(task.key), secret(task.secret)), { gross: task.gross })
      : presta(asker(`${base}/api`, secret(task.key), ''), base, { rates: task.rates });
  if (!task.file) return source;
  // Reviews from a file come first, as their number is known; a run taken up again finds its place.
  const extra = files().flatMap((text) => reviewsFrom(text, task.kind) ?? []);
  const [added, own, count] = [pages(extra), source.reviews ?? NOTHING, Math.ceil(extra.length / PER)];
  return {
    ...source,
    reviews: async (page) => (page > count ? own(page - count) : { items: (await added(page)).items, more: true }),
  };
}
/** How many reviews of a file make one page. */
const PER = 50;
const NOTHING = async (): Promise<{ items: never[]; more: boolean }> => ({ items: [], more: false });
/** Puts one thing in its place. */
export async function bringOne(stage: Task['stages'][number], item: any, user: number, tally: Tally, way: Way): Promise<void> {
  if (stage === 'products') return bringProduct(item, user, tally, way);
  if (stage === 'categories') return bringCategory(item, tally, way);
  if (stage === 'customers') return bringCustomer(item, tally, way);
  if (stage === 'orders') return bringOrder(item, tally, way);
  return stage === 'reviews' ? bringReview(item, tally, way) : bringCode(item, tally, way);
}

export default {
  slug: 'import-shop',
  name: 'Przeniesienie sklepu',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Przenosi produkty, kategorie, klientów, zamówienia, opinie, kody i hasła z WooCommerce, PrestaShop i Shopify. Po przenosinach możesz ją wyłączyć.',
  needs: { network: ['*'], files: true, accounts: true, schedule: true },
  register(api) {
    api.handleJob('move', async ({ data, state, until, report }) => {
      const task = data as Task;
      const file = task.file ? path.join(api.dataDir(), task.file) : '';
      if (file && !existsSync(file)) throw new JobStop('Plików eksportu już nie ma. Wgraj je jeszcze raz.');
      const source = sourceOf(task, () => JSON.parse(readFileSync(file, 'utf8')) as string[]);
      // Work begun by an older version has no numbers for what that version did not bring.
      const tally = (state.tally = { ...emptyTally(), ...state.tally }) as Tally;
      const way: Way = { trial: task.trial, update: task.update, products: task.stages.includes('products') };
      state.stage ??= 0;
      state.page ??= 1;
      state.at ??= 0;
      while (state.stage < task.stages.length) {
        const stage = task.stages[state.stage];
        const { items, more } = await (source[stage] ?? NOTHING)(state.page);
        // The place on the page is kept as well, because one page with many pictures can take long.
        for (; state.at < items.length; state.at++) {
          if (Date.now() > until) {
            await report(tally.products + tally.customers + tally.orders, 0);
            return MORE;
          }
          const item = items[state.at] as any;
          try {
            await bringOne(stage, item, task.user, tally, way);
          } catch (error) {
            if (tally.problems.length < 100)
              tally.problems.push(
                `${item.title ?? item.number ?? item.code ?? item.email ?? item.names?.join(' / ')}: ${(error as Error).message}`.slice(
                  0,
                  300,
                ),
              );
          }
        }
        state.at = 0;
        if (more) state.page++;
        else {
          state.stage++;
          state.page = 1;
        }
      }
      await api.records.prune('moved', new Date(Date.now() + 1000).toISOString());
      // The file and the keys wait for the answer to the trial; after the real run neither is needed.
      await api.records.add('moved', task.trial ? { ...tally, trial: true, task } : tally);
      if (file && !task.trial) rmSync(file, { force: true });
      return task.trial ? 'Próba zakończona. Nic nie zostało zapisane.' : 'Przeniesienie zakończone.';
    });
    api.addScreen({
      slug: 'move',
      label: 'Przenieś sklep',
      icon: 'upload',
      capability: 'manage_plugins',
      group: 'shop',
      actions: {
        /** Does for real what the trial has shown. */
        go: async (_, { user }) => {
          if (!isActive('shop')) throw new Error('Najpierw włącz wtyczkę Sklep.');
          const last = (await api.records.list<Done>('moved', { perPage: 1 }))[0]?.data;
          if (!last?.trial || !last.task) throw new Error('Najpierw zrób próbę.');
          if (await isBusy('import-shop/move')) throw new Error('Poprzednie przenoszenie jeszcze trwa.');
          await api.addJob('move', 'Przenoszenie sklepu', { ...last.task, trial: false, user: user.id }, user.id);
          return 'Przenoszenie ruszyło. Możesz zamknąć tę stronę, praca toczy się dalej na serwerze.';
        },
        start: async (form, { user }) => {
          const read = (name: string): string => String(form.get(name) ?? '').trim();
          if (!isActive('shop')) throw new Error('Najpierw włącz wtyczkę Sklep.');
          const kind = (['woo', 'presta', 'shopify'] as const).find((one) => one === read('kind'));
          const stages = STAGES.filter((stage) => form.has(stage));
          if (!kind || !stages.length) throw new Error('Wybierz sklep i to, co chcesz przenieść.');
          if (await isBusy('import-shop/move')) throw new Error('Poprzednie przenoszenie jeszcze trwa.');
          const task: Task = {
            kind,
            address: '',
            key: '',
            secret: '',
            gross: form.has('gross'),
            rates: Object.fromEntries(
              read('rates')
                .split(/[\n,;]+/)
                .map((line) => line.split('=').map((part) => Number(part.trim())))
                .filter(([id, rate]) => id > 0 && rate >= 0)
                .map(([id, rate]) => [String(id), rate]),
            ),
            file: '',
            stages,
            user: user.id,
            trial: form.has('trial'),
            update: form.has('update'),
          };
          const files = form.getAll('files').filter((item): item is File => item instanceof File && item.size > 0);
          const texts = await Promise.all(files.map((item) => item.text()));
          if (kind === 'shopify') {
            if (!files.length) throw new Error('Wgraj pliki wyeksportowane z Shopify.');
            await sourceOf(task, () => texts).products(1);
          } else {
            const address = read('address');
            if (texts.some((text) => !reviewsFrom(text, kind)))
              throw new Error('W tym pliku nie ma opinii. Potrzebne są kolumny z oceną, treścią i numerem albo kodem produktu.');
            if (!URL.canParse(address) || !address.startsWith('https://') || !read('key'))
              throw new Error('Podaj adres sklepu z https i klucz dostępu.');
            Object.assign(task, { address, key: encrypt(read('key')), secret: encrypt(read('secret')) });
            // One question now, so a wrong key is known at once.
            try {
              await sourceOf(task, () => []).products(1);
            } catch (error) {
              throw new Error(t('Stary sklep nie odpowiada tak, jak trzeba: {reason}', { reason: (error as Error).message }));
            }
          }
          // A file left by an earlier trial is not needed any more.
          const before = (await api.records.list<Done>('moved', { perPage: 1 }))[0]?.data.task?.file;
          if (before) rmSync(path.join(api.dataDir(), before), { force: true });
          if (texts.length) {
            task.file = `${randomUUID()}.json`;
            writeFileSync(path.join(api.dataDir(), task.file), JSON.stringify(texts), { mode: 0o600 });
          }
          await api.addJob('move', task.trial ? 'Próba przeniesienia sklepu' : 'Przenoszenie sklepu', task, user.id);
          if (task.trial) return 'Próba ruszyła. Wynik pokaże się tutaj, a w sklepie nic się nie zmieni.';
          return 'Przenoszenie ruszyło. Możesz zamknąć tę stronę, praca toczy się dalej na serwerze.';
        },
        passwords: async (form) => {
          const file = form.get('file');
          if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik z hasłami.');
          const { done, unknown, strange } = await bringPasswords(await file.text());
          return t('Przeniesione hasła: {done}. Pominięte konta: {unknown}. Nieznany rodzaj hasła: {strange}.', { done, unknown, strange });
        },
      },
      render: async () => {
        if (!isActive('shop'))
          return `<div class="panel empty">${t('Najpierw włącz wtyczkę Sklep.')} <a href="/admin/plugins">${t('Wtyczki')}</a></div>`;
        const kept = (await api.records.list<Done>('moved', { perPage: 1 }))[0]?.data;
        const last = kept && { ...emptyTally(), ...kept };
        const field = (name: string, label: string, more: string, help = ''): string =>
          `<div><label class="label" for="m_${name}">${label}</label><input id="m_${name}" name="${name}" ${more}>${help ? `<small class="muted">${help}</small>` : ''}</div>`;
        const tick = (name: string, label: string, on = true): string =>
          `<label class="check"><input type="checkbox" name="${name}" value="1"${on ? ' checked' : ''}> ${label}</label>`;
        const e = escapeHtml;
        const summary = last
          ? `<section class="panel"><h2>${last.trial ? t('Wynik próby') : t('Ostatnie przeniesienie')}</h2>${last.trial ? `<p class="muted">${t('Nic nie zostało zapisane. Tyle przyjdzie, gdy zatwierdzisz.')}</p>` : ''}<p>${t('Produkty: {products}. Klienci: {customers}. Zamówienia: {orders}. Zdjęcia: {pictures}. Przekierowania: {redirects}. Pominięte, bo już są: {skipped}.', { ...last, problems: undefined, sample: undefined, task: undefined } as unknown as Record<string, number>)} ${t('Kategorie: {categories}. Opinie: {reviews}. Kody: {codes}. Zmienione ceny i stany: {updated}.', { categories: last.categories, reviews: last.reviews, codes: last.codes, updated: last.updated })}</p>${last.trial && last.sample.length ? `<div class="table-wrap"><table class="list"><caption class="visually-hidden">${t('Pierwsze produkty')}</caption><thead><tr><th>${t('Produkt')}</th><th>${t('Cena')}</th><th>${t('Stan')}</th><th>${t('Kategoria')}</th></tr></thead><tbody>${last.sample.map((row) => `<tr><td>${e(row.title)}</td><td>${e(row.price)}</td><td>${e(row.stock)}</td><td>${e(row.category)}</td></tr>`).join('')}</tbody></table></div>` : ''}${last.trial && last.task ? `<form method="post" class="form-foot"><button name="_action" value="go" class="primary">${t('Przenieś to teraz')}</button></form>` : ''}${last.problems.length ? `<h3>${t('Do sprawdzenia')}</h3><ul class="plain-list">${last.problems.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : ''}</section>`
          : '';
        return `${jobList(await listJobs('import-shop', 3))}<form method="post" enctype="multipart/form-data" class="panel"><p class="muted">${t('Przeniesiemy produkty ze zdjęciami i wariantami, kategorie, konta klientów, historię zamówień, opinie i kody rabatowe, a stare adresy przekierujemy. Powtórzenie pominie to, co już jest. Nikt nie dostanie żadnej wiadomości.')}</p>
          <div class="fields"><div><label class="label" for="m_kind">${t('Skąd')}</label><select id="m_kind" name="kind"><option value="woo">WooCommerce</option><option value="presta">PrestaShop</option><option value="shopify">Shopify</option></select></div>${field('address', t('Adres sklepu (WooCommerce, PrestaShop)'), 'type="url" placeholder="https://sklep.pl"')}${field('key', t('Klucz dostępu'), 'autocomplete="off"', t('WooCommerce: Ustawienia, Zaawansowane, REST API, klucz do odczytu. PrestaShop: Zaawansowane, API, klucz z prawem odczytu.'))}${field('secret', t('Sekret klucza (WooCommerce)'), 'type="password" autocomplete="off"')}<label class="check"><input type="checkbox" name="gross" value="1" checked> ${t('W WooCommerce ceny są wpisane z VAT')}</label>${field('rates', t('Stawki grup podatkowych PrestaShop'), 'placeholder="1=23, 2=8"', t('Numer grupy i procent. Bez tego przyjmiemy 23%.'))}${field('files', t('Pliki CSV'), 'type="file" multiple accept=".csv"', t('Shopify: eksport produktów, klientów, zamówień, rabatów i opinii. PrestaShop: opinie, których jej API nie oddaje; kolumny id_product, grade, content, customer_name i date_add z tabeli ps_product_comment.'))}</div>
          <div class="inline">${tick('products', t('Produkty'))}${tick('categories', t('Kategorie'))}${tick('customers', t('Klienci'))}${tick('orders', t('Zamówienia'))}${tick('reviews', t('Opinie'))}${tick('codes', t('Kody rabatowe'))}</div>
          <div class="fields">${tick('trial', t('Najpierw próba: pokaż, co przyjdzie, i nic nie zapisuj'))}<div>${tick('update', t('Zaktualizuj ceny i stany produktów, które już są'), false)}<small class="muted">${t('Ceny, promocje i liczba sztuk będą takie jak w starym sklepie, także po sprzedaży tutaj. Opisy i zdjęcia zostaną Twoje.')}</small></div></div><div class="form-foot"><button name="_action" value="start" class="primary">${t('Zaczynaj')}</button></div></form>${summary}
          <form method="post" enctype="multipart/form-data" class="panel"><h2>${t('Hasła klientów')}</h2><p class="muted">${t('Stary sklep nie oddaje haseł przez API. Jeśli masz dostęp do jego bazy, zapisz do pliku dwie kolumny: e-mail i skrót hasła. Klienci zalogują się starym hasłem, a po pierwszym logowaniu zapiszemy je naszym, mocniejszym sposobem. Działa ze skrótami WordPressa i PrestaShop od wersji 1.7.')}</p><pre><code>SELECT user_email, user_pass FROM wp_users;\nSELECT email, passwd FROM ps_customer WHERE is_guest = 0;</code></pre><div class="fields"><div><label class="label" for="m_file">${t('Plik CSV')}</label><input id="m_file" type="file" name="file" accept=".csv,.txt" required></div></div><div class="form-foot"><button name="_action" value="passwords">${t('Przenieś hasła')}</button></div></form>`;
      },
    });
  },
} satisfies Plugin;
