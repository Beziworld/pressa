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
import { bringCustomer, bringOrder, bringPasswords, bringProduct, emptyTally, type Source, type Tally } from './model';
import { presta } from './presta';
import { shopify } from './shopify';
import { woo, type Ask } from './woo';

const STAGES = ['products', 'customers', 'orders'] as const;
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
}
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
  return task.kind === 'woo'
    ? woo(asker(`${base}/wp-json/wc/v3`, secret(task.key), secret(task.secret)), { gross: task.gross })
    : presta(asker(`${base}/api`, secret(task.key), ''), base, { rates: task.rates });
}

export default {
  slug: 'import-shop',
  name: 'Przeniesienie sklepu',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Przenosi produkty, klientów, zamówienia i hasła z WooCommerce, PrestaShop i Shopify. Po przenosinach możesz ją wyłączyć.',
  needs: { network: ['*'], files: true, accounts: true, schedule: true },
  register(api) {
    api.handleJob('move', async ({ data, state, until, report }) => {
      const task = data as Task;
      const file = task.file ? path.join(api.dataDir(), task.file) : '';
      if (file && !existsSync(file)) throw new JobStop('Plików eksportu już nie ma. Wgraj je jeszcze raz.');
      const source = sourceOf(task, () => JSON.parse(readFileSync(file, 'utf8')) as string[]);
      const tally = (state.tally ??= emptyTally()) as Tally;
      state.stage ??= 0;
      state.page ??= 1;
      state.at ??= 0;
      while (state.stage < task.stages.length) {
        const stage = task.stages[state.stage];
        const { items, more } = await source[stage](state.page);
        // The place on the page is kept as well, because one page with many pictures can take long.
        for (; state.at < items.length; state.at++) {
          if (Date.now() > until) {
            await report(tally.products + tally.customers + tally.orders, 0);
            return MORE;
          }
          const item = items[state.at] as any;
          try {
            if (stage === 'products') await bringProduct(item, task.user, tally);
            else if (stage === 'customers') await bringCustomer(item, tally);
            else await bringOrder(item, tally);
          } catch (error) {
            if (tally.problems.length < 100)
              tally.problems.push(`${item.title ?? item.number ?? item.email}: ${(error as Error).message}`.slice(0, 300));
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
      await api.records.add('moved', tally);
      if (file) rmSync(file, { force: true });
      return 'Przeniesienie zakończone.';
    });
    api.addScreen({
      slug: 'move',
      label: 'Przenieś sklep',
      icon: 'upload',
      capability: 'manage_plugins',
      group: 'shop',
      actions: {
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
          };
          if (kind === 'shopify') {
            const files = form.getAll('files').filter((item): item is File => item instanceof File && item.size > 0);
            if (!files.length) throw new Error('Wgraj pliki wyeksportowane z Shopify.');
            const texts = await Promise.all(files.map((item) => item.text()));
            await sourceOf(task, () => texts).products(1);
            task.file = `${randomUUID()}.json`;
            writeFileSync(path.join(api.dataDir(), task.file), JSON.stringify(texts), { mode: 0o600 });
          } else {
            const address = read('address');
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
          await api.addJob('move', 'Przenoszenie sklepu', task, user.id);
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
        const last = (await api.records.list<Tally>('moved', { perPage: 1 }))[0]?.data;
        const field = (name: string, label: string, more: string, help = ''): string =>
          `<div><label class="label" for="m_${name}">${label}</label><input id="m_${name}" name="${name}" ${more}>${help ? `<small class="muted">${help}</small>` : ''}</div>`;
        const tick = (name: string, label: string): string =>
          `<label class="check"><input type="checkbox" name="${name}" value="1" checked> ${label}</label>`;
        const summary = last
          ? `<section class="panel"><h2>${t('Ostatnie przeniesienie')}</h2><p>${t('Produkty: {products}. Klienci: {customers}. Zamówienia: {orders}. Zdjęcia: {pictures}. Przekierowania: {redirects}. Pominięte, bo już są: {skipped}.', { ...last, problems: undefined } as unknown as Record<string, number>)}</p>${last.problems.length ? `<h3>${t('Do sprawdzenia')}</h3><ul class="plain-list">${last.problems.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : ''}</section>`
          : '';
        return `${jobList(await listJobs('import-shop', 3))}<form method="post" enctype="multipart/form-data" class="panel"><p class="muted">${t('Przeniesiemy produkty ze zdjęciami i wariantami, konta klientów i historię zamówień, a stare adresy produktów przekierujemy. Powtórzenie pominie to, co już jest. Nikt nie dostanie żadnej wiadomości.')}</p>
          <div class="fields"><div><label class="label" for="m_kind">${t('Skąd')}</label><select id="m_kind" name="kind"><option value="woo">WooCommerce</option><option value="presta">PrestaShop</option><option value="shopify">Shopify</option></select></div>${field('address', t('Adres sklepu (WooCommerce, PrestaShop)'), 'type="url" placeholder="https://sklep.pl"')}${field('key', t('Klucz dostępu'), 'autocomplete="off"', t('WooCommerce: Ustawienia, Zaawansowane, REST API, klucz do odczytu. PrestaShop: Zaawansowane, API, klucz z prawem odczytu.'))}${field('secret', t('Sekret klucza (WooCommerce)'), 'type="password" autocomplete="off"')}<label class="check"><input type="checkbox" name="gross" value="1" checked> ${t('W WooCommerce ceny są wpisane z VAT')}</label>${field('rates', t('Stawki grup podatkowych PrestaShop'), 'placeholder="1=23, 2=8"', t('Numer grupy i procent. Bez tego przyjmiemy 23%.'))}${field('files', t('Pliki CSV z Shopify: produkty, klienci, zamówienia'), 'type="file" multiple accept=".csv"')}</div>
          <div class="inline">${tick('products', t('Produkty'))}${tick('customers', t('Klienci'))}${tick('orders', t('Zamówienia'))}</div><div class="form-foot"><button name="_action" value="start" class="primary">${t('Przenieś')}</button></div></form>${summary}
          <form method="post" enctype="multipart/form-data" class="panel"><h2>${t('Hasła klientów')}</h2><p class="muted">${t('Stary sklep nie oddaje haseł przez API. Jeśli masz dostęp do jego bazy, zapisz do pliku dwie kolumny: e-mail i skrót hasła. Klienci zalogują się starym hasłem, a po pierwszym logowaniu zapiszemy je naszym, mocniejszym sposobem. Działa ze skrótami WordPressa i PrestaShop od wersji 1.7.')}</p><pre><code>SELECT user_email, user_pass FROM wp_users;\nSELECT email, passwd FROM ps_customer WHERE is_guest = 0;</code></pre><div class="fields"><div><label class="label" for="m_file">${t('Plik CSV')}</label><input id="m_file" type="file" name="file" accept=".csv,.txt" required></div></div><div class="form-foot"><button name="_action" value="passwords">${t('Przenieś hasła')}</button></div></form>`;
      },
    });
  },
} satisfies Plugin;
