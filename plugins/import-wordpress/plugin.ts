import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { jobList } from '@/admin/jobs';
import { labels, t } from '@/core/i18n';
import { isBusy, JobStop, listJobs, MORE } from '@/core/queue';
import type { Plugin } from '@/core/plugins';
import { can } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { decrypt, encrypt } from '@/core/options';
import { comparePage, type Compared } from './compare';
import { byOldNumber, checkFiles, importFile, list, readChannel, sortExtras, type Report } from './import';
import { planImport, type Plan } from './plan';
import { ghost, readSource, type Channel, type Origin } from './sources';

export default {
  slug: 'import-wordpress',
  name: 'Import z innych systemów',
  version: '3.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Przenosi treści z WordPressa, Joomli, Drupala, Ghosta, Squarespace, Wixa i innych stron: teksty, obrazy, kategorie, menu, pola, formularze i ustawienia SEO. Stare adresy przekierowuje.',
  needs: { network: ['*'], files: true, accounts: true, schedule: true },
  register(api) {
    api.addFilter('request', async (response, url) => {
      const number = url.pathname === '/' ? (url.searchParams.get('p') ?? url.searchParams.get('page_id')) : null;
      const address = !response && number && /^\d{1,12}$/.test(number) ? await byOldNumber(number) : null;
      return address ? new Response(null, { status: 301, headers: { Location: address } }) : response;
    });
    const placeOf = (name: string): string => path.join(api.dataDir(), path.basename(name));
    const drop = (name?: string): void => {
      if (name) rmSync(placeOf(name), { force: true });
    };
    interface Waiting {
      file: string;
      plan: Plan;
      origin: Origin;
    }
    const waiting = async (): Promise<(Waiting & { id: number }) | null> => {
      const row = (await api.records.list<Waiting>('plan', { perPage: 1 }))[0];
      return row && existsSync(placeOf(row.data.file)) ? { ...row.data, id: row.id } : null;
    };
    /** Keeps what has been read and shows what it holds before anything is saved. */
    async function keep(channel: Channel, extra: string[], origin: Origin): Promise<void> {
      const plan = await planImport(channel, sortExtras(extra));
      const earlier = await waiting();
      drop(earlier?.file);
      const file = `${randomUUID()}.json`;
      writeFileSync(placeOf(file), JSON.stringify({ channel, forms: extra }), { mode: 0o600 });
      await api.records.prune('plan', new Date(Date.now() + 1000).toISOString());
      await api.records.add('plan', { file, plan, origin } satisfies Waiting);
    }
    api.handleJob('import', async ({ data, state, until, report }) => {
      const file = placeOf(data.file);
      if (!existsSync(file)) throw new JobStop('Pliku eksportu już nie ma. Wgraj go jeszcze raz.');
      const { xml, channel, forms } = JSON.parse(readFileSync(file, 'utf8')) as { xml?: string; channel?: Channel; forms: string[] };
      const { pairs = [], ...part } = await importFile(channel ?? xml ?? '', data.author, {
        files: data.files,
        forms,
        authors: data.authors,
        types: data.types !== false,
        budget: Math.max(5000, until - Date.now()),
      });
      // Files come in parts, and each part counts only what it has brought.
      const total = { ...part };
      for (const [name, value] of Object.entries(state.report ?? {}))
        if (typeof value === 'number' && !['waiting', 'skipped'].includes(name)) (total as any)[name] = ((total as any)[name] ?? 0) + value;
      state.report = total;
      await report(total.files, total.files + part.waiting);
      if (part.waiting) return MORE;
      await api.records.prune('report', new Date(Date.now() + 1000).toISOString());
      await api.records.add('report', total);
      await api.records.prune('pairs', new Date(Date.now() + 1000).toISOString());
      if (pairs.length) await api.records.add('pairs', pairs);
      rmSync(file, { force: true });
      return 'Import zakończony.';
    });
    api.handleJob('fetch', async ({ data, report }) => {
      const channel = await readSource({ ...data.source, key: data.source.key ? decrypt(data.source.key) : '' }, report);
      if (!list(channel.item).length) throw new JobStop('Nie znaleźliśmy tam żadnych treści.');
      await keep(channel, [], data.source.origin);
      return 'Odczytane. Sprawdź podgląd i zacznij import.';
    });
    api.handleJob('compare', async ({ state, until, report }) => {
      const pairs = (await api.records.list<[string, string][]>('pairs', { perPage: 1 }))[0]?.data ?? [];
      if (!pairs.length) throw new JobStop('Nie ma czego porównać. Najpierw zaimportuj treści.');
      state.rows ??= [];
      for (state.at ??= 0; state.at < pairs.length; state.at++) {
        if (Date.now() > until) return MORE;
        const [old, now] = pairs[state.at];
        state.rows.push(
          await comparePage(old, now).catch(
            (error) =>
              ({
                old,
                path: now,
                status: [0, 0],
                way: 'lost',
                words: 0,
                images: [0, 0],
                title: [String(error.message).slice(0, 100), ''],
                grade: 'look',
              }) satisfies Compared,
          ),
        );
        await report(state.at + 1, pairs.length);
      }
      await api.records.prune('compare', new Date(Date.now() + 1000).toISOString());
      await api.records.add('compare', state.rows);
      return 'Porównanie gotowe.';
    });
    const ORIGINS: Record<string, string> = labels({
      file: 'Plik z WordPressa lub Squarespace',
      wordpress: 'Działający WordPress',
      ghost: 'Ghost',
      joomla: 'Joomla',
      drupal: 'Drupal',
      site: 'Wix i inne strony',
    });
    api.addScreen({
      slug: 'import',
      label: 'Import',
      icon: 'upload',
      group: 'system',
      actions: {
        check: async (form, { user }) => {
          const origin = String(form.get('origin') ?? 'file');
          const extra = await Promise.all(
            form
              .getAll('forms')
              .filter((item): item is File => item instanceof File && item.size > 0)
              .map((item) => item.text()),
          );
          if (origin === 'file' || origin === 'ghost') {
            const file = form.get('file');
            if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik eksportu.');
            const source = await file.text();
            await keep(
              origin === 'ghost' ? ghost(source, String(form.get('address') ?? '')) : readChannel(source),
              extra,
              origin === 'ghost' ? 'ghost' : 'wordpress',
            );
            return 'Plik odczytany. Sprawdź podgląd i zacznij import.';
          }
          if (!Object.hasOwn(ORIGINS, origin)) throw new Error('Wybierz, skąd przenosisz treści.');
          if (await isBusy('import-wordpress/fetch')) throw new Error('Poprzednia strona jest jeszcze czytana.');
          const address = String(form.get('address') ?? '')
            .trim()
            .replace(/^(?!https?:\/\/)/, 'https://');
          if (!URL.canParse(address)) throw new Error('Podaj adres starej strony.');
          // The password lies in the list of jobs for a while, so it is kept unreadable there.
          await api.addJob(
            'fetch',
            'Czytanie starej strony',
            {
              source: {
                origin,
                address,
                user: String(form.get('user') ?? '').trim(),
                key: form.get('key') ? encrypt(String(form.get('key')).trim()) : '',
              },
            },
            user.id,
          );
          return 'Czytamy starą stronę. Nic jeszcze nie zapisujemy, najpierw pokażemy podgląd.';
        },
        start: async (form, { user }) => {
          const plan = await waiting();
          if (!plan) throw new Error('Ten podgląd już nie jest aktualny. Wczytaj plik jeszcze raz.');
          if (await isBusy('import-wordpress/import')) throw new Error('Poprzedni import jeszcze trwa.');
          await api.records.remove(plan.id);
          await api.addJob(
            'import',
            'Import z innej strony',
            {
              file: plan.file,
              author: user.id,
              files: form.get('files') === '1',
              types: form.get('types') === '1',
              authors: form.get('authors') === '1' && can(user, 'manage_users'),
            },
            user.id,
          );
          return 'Import ruszył. Możesz zamknąć tę stronę, praca toczy się dalej na serwerze.';
        },
        drop: async () => {
          const plan = await waiting();
          drop(plan?.file);
          if (plan) await api.records.remove(plan.id);
          return 'Podgląd zamknięty. Nic nie zostało zapisane.';
        },
        compare: async (_, { user }) => {
          if (await isBusy('import-wordpress/compare')) throw new Error('Porównanie już trwa.');
          await api.addJob('compare', 'Porównanie starej i nowej strony', {}, user.id);
          return 'Porównujemy strony w tle.';
        },
        run: async (form, { user }) => {
          const file = form.get('file');
          if (!(file instanceof File) || !file.size) throw new Error('Wybierz plik eksportu.');
          const extra = form.getAll('forms').filter((item): item is File => item instanceof File && item.size > 0);
          if (await isBusy('import-wordpress/import')) throw new Error('Poprzedni import jeszcze trwa.');
          // The export is read here once, so a wrong file is refused at once and not by a job nobody watches.
          const [xml, forms] = [await file.text(), await Promise.all(extra.map((item) => item.text()))];
          checkFiles(xml, forms);
          const name = `${randomUUID()}.json`;
          writeFileSync(placeOf(name), JSON.stringify({ xml, forms }), { mode: 0o600 });
          await api.addJob(
            'import',
            'Import z innej strony',
            {
              file: name,
              author: user.id,
              files: form.get('files') === '1',
              authors: form.get('authors') === '1' && can(user, 'manage_users'),
            },
            user.id,
          );
          return 'Import ruszył. Możesz zamknąć tę stronę, praca toczy się dalej na serwerze.';
        },
      },
      render: async ({ user, url }) => {
        const jobs = jobList(await listJobs('import-wordpress', 4));
        const e = escapeHtml;
        const table = (rows: [string, string | number | undefined, string?][]): string => {
          const full = rows.filter(([, count]) => count);
          return full.length
            ? `<div class="table-wrap"><table class="list"><tbody>${full.map(([label, count, more = '']) => `<tr><td>${label}${more && `<br><small>${more}</small>`}</td><td class="num">${count}</td></tr>`).join('')}</tbody></table></div>`
            : '';
        };
        const plan = await waiting();
        if (plan) {
          const p = plan.plan;
          const FATE = { known: t('jest już taki typ'), new: t('nowy typ, utworzymy go'), shop: t('przeniesie je Import sklepu') };
          const fresh = p.types.some((type) => type.fate === 'new') || p.groups > 0;
          return `${jobs}<section class="panel"><h2>${e(p.title || p.address)}</h2><p class="muted">${t('Tak wygląda to, co znaleźliśmy. Nic jeszcze nie zapisaliśmy.')}</p>
            <h3>${t('Co przejdzie')}</h3>${table([...p.types.map((type): [string, number, string] => [e({ post: t('Wpisy'), page: t('Strony') }[type.name] ?? type.name), type.count, ['post', 'page'].includes(type.name) ? '' : FATE[type.fate]]), [t('Pliki'), p.files], [t('Kategorie i tagi'), p.terms], [t('Komentarze'), p.comments], [t('Menu'), p.menus], [t('Formularze'), p.forms], [t('Grupy pól ACF'), p.groups], [t('Autorzy'), p.authors], [t('Treści z ustawieniami SEO'), p.seo], [t('Przekierowania'), p.rules], [t('Języki'), p.languages.join(', ').toUpperCase()]])}
            ${Object.keys(p.builders).length ? `<h3>${t('Strony z kreatorów')}</h3><p>${t('Zamienimy je na bloki, które poprawisz w edytorze. Kolory i odstępy da motyw, więc przejrzyj te strony po imporcie.')}</p>${table(Object.entries(p.builders).map(([name, count]) => [name, count]))}` : ''}
            ${p.missing.length || p.left || p.here ? `<h3>${t('Czego nie przeniesiemy')}</h3>${table([[t('Treści przeniesione wcześniej'), p.here], [t('Kosz, wersje i zapisy innych wtyczek'), p.left], ...p.missing.slice(0, 6).map(([name, count]): [string, number] => [`<code>${e(name)}</code>`, count])])}${p.missing.length > 6 ? `<details><summary>${t('i jeszcze {count}', { count: p.missing.length - 6 })}</summary>${table(p.missing.slice(6).map(([name, count]) => [`<code>${e(name)}</code>`, count]))}</details>` : ''}${p.missing.length ? `<small>${t('To elementy, które na starej stronie rysowała wtyczka. Ich tekst zostaje, gdy da się go odczytać.')}</small>` : ''}` : ''}
            <form method="post"><div class="fields"><label class="toggle"><input type="checkbox" name="files" value="1" checked>${t('Pobierz obrazy i pliki ze starej witryny')}</label>${fresh || p.languages.length ? `<label class="toggle"><input type="checkbox" name="types" value="1" checked>${t('Utwórz brakujące typy treści, pola i języki')}</label>` : '<input type="hidden" name="types" value="1">'}${can(user, 'manage_users') && p.authors ? `<label class="toggle"><input type="checkbox" name="authors" value="1">${t('Utwórz konta autorów')}</label><small>${t('Dostaną rolę Autor, a hasło ustawią przez „Nie pamiętam hasła”. Bez tego autorem treści będzie Twoje konto.')}</small>` : ''}</div>
            <div class="form-foot"><button class="primary" name="_action" value="start">${t('Zacznij import')}</button><button name="_action" value="drop">${t('Zrezygnuj')}</button></div></form></section>`;
        }
        const report = (await api.records.list<Report>('report', { perPage: 1 }))[0]?.data;
        const lines = (title: string, items: string[] = []): string =>
          items.length ? `<h3>${title}</h3><ul class="plain-list">${items.map((line) => `<li>${e(line)}</li>`).join('')}</ul>` : '';
        const next = [
          ...(report?.menus ? [`<a href="/admin/menus">${t('Przypisz menu do miejsc w motywie')}</a>`] : []),
          ...(report?.forms ? [`<a href="/admin/plugins/forms">${t('Sprawdź formularze')}</a>`] : []),
          ...(report?.types ? [`<a href="/admin/types">${t('Zobacz nowe typy treści')}</a>`] : []),
          ...(report?.groups ? [`<a href="/admin/fields">${t('Zobacz grupy pól')}</a>`] : []),
          ...(report?.redirects ? [`<a href="/admin/seo/redirects">${t('Zobacz przekierowania ze starych adresów')}</a>`] : []),
        ];
        const pairs = (await api.records.list<[string, string][]>('pairs', { perPage: 1 }))[0]?.data ?? [];
        const summary = report
          ? `<section class="panel"><h2>${t('Ostatni import')}</h2>${report.waiting ? `<p class="notice warning">${t('Plików, które czekają na pobranie: {count}. Wgraj ten sam plik eksportu ponownie, a import ruszy od tego miejsca.', { count: report.waiting })}</p>` : ''}${table(
              [
                [t('Wpisy i inne treści'), report.posts],
                [t('Strony'), report.pages],
                [t('Kategorie i tagi'), report.terms],
                [t('Komentarze'), report.comments],
                [t('Pliki'), report.files],
                [t('Autorzy'), report.authors],
                [t('Formularze'), report.forms],
                [t('Menu'), report.menus],
                [t('Nowe typy treści i podziały'), report.types],
                [t('Grupy pól'), report.groups],
                [t('Nowe języki'), report.languages],
                [t('Przekierowania'), report.redirects + (report.rules ?? 0)],
                [t('Pominięte'), report.skipped],
              ],
            )}${next.length ? `<p>${next.join(' · ')}</p>` : ''}${lines(t('Do sprawdzenia'), report.review)}${lines(t('Nie udało się przenieść'), report.problems)}${pairs.length ? `<h3>${t('Porównaj obie strony')}</h3><p class="muted">${t('Otworzymy każdy stary adres i jego nową stronę, a potem porównamy teksty, obrazy i przekierowania. Stara strona musi jeszcze działać. Adresów: {count}.', { count: pairs.length })}</p><form method="post"><button name="_action" value="compare">${t('Porównaj')}</button></form>` : ''}</section>`
          : '';
        const compared = (await api.records.list<Compared[]>('compare', { perPage: 1 }))[0]?.data ?? [];
        const GRADE = { good: ['ok', t('Zgodna')], look: ['pending', t('Do obejrzenia')], bad: ['bad', t('Do poprawy')] } as const;
        const WAY = { same: t('ten sam adres'), moved: t('stary adres przekierowuje'), lost: t('stary adres nie działa') };
        const order = { bad: 0, look: 1, good: 2 };
        const shown = compared.toSorted((a, b) => order[a.grade] - order[b.grade] || a.words - b.words).slice(0, 200);
        const comparison = compared.length
          ? `<section class="panel" id="compare"><h2>${t('Porównanie stron')}</h2><p>${t('Zgodne: {good}. Do obejrzenia: {look}. Do poprawy: {bad}.', { good: compared.filter((row) => row.grade === 'good').length, look: compared.filter((row) => row.grade === 'look').length, bad: compared.filter((row) => row.grade === 'bad').length })}</p><div class="table-wrap"><table class="list"><thead><tr><th>${t('Strona')}</th><th>${t('Wynik')}</th><th>${t('Tekst')}</th><th>${t('Obrazy')}</th><th>${t('Adres')}</th></tr></thead><tbody>${shown.map((row) => `<tr><td><a href="${e(row.path)}" target="_blank" rel="noopener">${e(row.title[1] || row.title[0] || row.path)}</a><br><small><a href="${e(row.old)}" target="_blank" rel="noopener">${t('stara strona')}</a></small></td><td><span class="status ${GRADE[row.grade][0]}">${GRADE[row.grade][1]}</span></td><td class="num">${row.status[0] === 200 ? `${Math.round(row.words * 100)}%` : t('stara nie odpowiada')}</td><td class="num">${row.images[1]} / ${row.images[0]}</td><td>${WAY[row.way]}</td></tr>`).join('')}</tbody></table></div></section>`
          : '';
        const chosen = Object.hasOwn(ORIGINS, url.searchParams.get('from') ?? '') ? url.searchParams.get('from')! : 'file';
        const about: Record<string, string> = {
          file: t(
            'W starej witrynie wybierz Narzędzia, Eksport, Wszystko i wgraj tutaj pobrany plik. Ponowny import pominie to, co już przeniesiono.',
          ),
          wordpress: t(
            'Czytamy stronę przez REST API. Bez hasła dostaniemy to, co widzą goście. Z hasłem aplikacji także szkice, menu i bloki: utworzysz je w WordPressie, w swoim profilu.',
          ),
          ghost: t('W Ghoście wybierz Settings, Export i wgraj plik JSON. Obrazy pobierzemy z podanego adresu.'),
          joomla: t('Czytamy artykuły i kategorie przez Web Services. Token API jest w Joomli, w Twoim profilu użytkownika.'),
          drupal: t('Czytamy treści przez JSON:API, moduł z rdzenia Drupala. Login i hasło są potrzebne tylko do szkiców.'),
          site: t(
            'Otworzymy podstrony z mapy witryny, tak jak widzą je goście, i zostawimy sam tekst z obrazami. Najwyżej 300 stron, spokojnym tempem. Przenoś tylko strony, do których masz prawa.',
          ),
        };
        const field = (name: string, label: string, attributes: string, help = ''): string =>
          `<div><label class="label" for="i-${name}">${label}</label><input id="i-${name}" name="${name}" ${attributes}>${help && `<small>${help}</small>`}</div>`;
        const inputs = [
          ...(['file', 'ghost'].includes(chosen)
            ? [
                field(
                  'file',
                  chosen === 'ghost' ? t('Plik eksportu (.json)') : t('Plik eksportu (.xml)'),
                  `type="file" accept="${chosen === 'ghost' ? '.json' : '.xml'}" required`,
                ),
              ]
            : []),
          ...(chosen === 'file'
            ? [
                field(
                  'forms',
                  t('Pliki innych wtyczek (nieobowiązkowe)'),
                  'type="file" accept=".json,.csv" multiple',
                  t(
                    'Formularze z WPForms, Gravity Forms i Fluent Forms, grupy pól z ACF oraz przekierowania z Redirection i Yoast SEO Premium. Rozpoznamy je sami.',
                  ),
                ),
              ]
            : [field('address', t('Adres starej strony'), 'type="url" placeholder="https://example.com" required')]),
          ...(['wordpress', 'drupal'].includes(chosen) ? [field('user', t('Login'), 'autocomplete="off"')] : []),
          ...(['wordpress', 'drupal', 'joomla'].includes(chosen)
            ? [
                field(
                  'key',
                  chosen === 'joomla' ? t('Token API') : chosen === 'wordpress' ? t('Hasło aplikacji') : t('Hasło'),
                  `type="password" autocomplete="new-password"${chosen === 'joomla' ? ' required' : ''}`,
                ),
              ]
            : []),
        ].join('');
        return `${jobs}<nav class="tabs" aria-label="${t('Skąd przenosisz treści')}">${Object.entries(ORIGINS)
          .map(([key, label]) => `<a href="?from=${key}"${key === chosen ? ' aria-current="page"' : ''}>${label}</a>`)
          .join('')}</nav>
          <form method="post" enctype="multipart/form-data" class="panel"><p class="muted">${about[chosen]}</p><input type="hidden" name="origin" value="${chosen}"><div class="fields rows">${inputs}</div>
          <div class="form-foot"><button class="primary" name="_action" value="check" data-busy>${t('Sprawdź, co przejdzie')}</button></div></form>${comparison}${summary}`;
      },
    });
  },
} satisfies Plugin;
