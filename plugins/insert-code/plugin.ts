import { labels, t } from '@/core/i18n';
import { setOption } from '@/core/options';
import { formatDate } from '@/core/posts';
import { mayPrint } from '@/core/scripts';
import { isActive, type Plugin, type ScreenContext } from '@/core/plugins';
import type { PageContext } from '@/core/hooks';
import { can } from '@/core/users';
import { escapeHtml as e } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { isMeant, kinds, OPTION, PLACES, PURPOSES, readSnippet, running, snippets, STATES, WHERE, WHO, type Snippet } from './snippets';

const PURPOSE = {
  type: 'select' as const,
  required: true,
  default: '',
  options: { '': 'Niezbędny, działa zawsze', statistics: 'Statystyki', marketing: 'Marketing' },
};
/** Earlier forms of one snippet that are kept. */
const VERSIONS = 30;
const MOST = 100;
const DONE = labels({ made: 'Dodanie', changed: 'Zmiana', back: 'Przywrócenie', gone: 'Usunięcie' });
interface Version {
  what: keyof typeof DONE;
  by: string;
  snippet: Snippet;
}

export default {
  slug: 'insert-code',
  name: 'Własny kod',
  version: '1.1.0',
  author: 'Beziworld Custom Development',
  description: 'Kod w nagłówku, na początku i na końcu strony, na przykład statystyki lub czat. Każdy fragment może mieć własne warunki.',
  needs: { schedule: true },
  options: [OPTION, 'insert_code_state'],
  settings: [
    {
      title: 'Kod na wszystkich stronach witryny',
      help: 'Kod trafia na stronę bez zmian, więc wklejaj tylko fragmenty z zaufanych źródeł. Skrypty śledzące wymagają zgody odwiedzających: włącz wtyczkę „Zgody odwiedzających”, a kod inny niż niezbędny zaczeka na nią. Kod tylko dla części stron dodasz w „Fragmentach kodu”.',
      fields: [
        { name: 'head', label: 'W nagłówku strony, w sekcji head', type: 'code' },
        { name: 'head_for', label: 'Czemu służy kod w nagłówku', ...PURPOSE },
        { name: 'body', label: 'Na początku strony, tuż po otwarciu body', type: 'code' },
        { name: 'body_for', label: 'Czemu służy kod na początku', ...PURPOSE },
        { name: 'footer', label: 'Na końcu strony, przed zamknięciem body', type: 'code' },
        { name: 'footer_for', label: 'Czemu służy kod na końcu', ...PURPOSE },
      ],
    },
  ],
  register(api) {
    /** Code that follows people although nobody asks them about it. */
    const unasked = (): boolean =>
      !isActive('consent') &&
      (['head', 'body', 'footer'].some((name) => String(api.settings()[name] ?? '').trim() && api.settings()[`${name}_for`]) ||
        snippets().some((item) => item.state !== 'off' && item.purpose));
    const warn = (): void =>
      api.notice(
        unasked()
          ? {
              type: 'warning',
              text: 'Kod statystyk albo marketingu działa bez pytania odwiedzających o zgodę. Włącz wtyczkę „Zgody odwiedzających”.',
              link: { screen: 'snippets', label: 'Zobacz kod' },
            }
          : null,
      );
    // Without the plugin of consents nobody holds the code back, and it works at once.
    const append =
      (name: keyof typeof PLACES) =>
      async (html: string, context: PageContext): Promise<string> => {
        const own = String(api.settings()[name] ?? '');
        const user = currentVisit()?.user ?? null;
        const person = { signed: !!user, boss: can(user, 'manage_plugins') };
        const list = [
          { code: own, about: t('Własny kod'), purpose: String(api.settings()[`${name}_for`] ?? '') },
          ...snippets()
            .filter((item) => item.place === name && isMeant(item, context, person))
            .map((item) => ({ code: item.code, about: item.name, purpose: item.purpose as string })),
        ];
        for (const { code, about, purpose } of list)
          // With consent to scripts switched on, a new code waits for the administrator.
          if (code.trim() && (await mayPrint(code, about))) html += `\n${await api.applyFilters('consent:gate', code, purpose)}`;
        return html;
      };
    api.addFilter('head', append('head'), 90);
    api.addFilter('body.start', append('body'), 90);
    api.addFilter('footer', append('footer'), 90);

    api.addAction('type.renamed', async (kind, from, to) => {
      if (kind !== 'type' || !snippets().some((item) => item.kinds.includes(from))) return;
      const list = snippets().map((item) => ({ ...item, kinds: item.kinds.map((name) => (name === from ? to : name)) }));
      await setOption(OPTION as never, list as never);
    });
    api.addAction('site.ready', warn);
    api.addAction('option.saved', (name) => {
      if ([OPTION, 'plugin_insert-code', 'active_plugins'].includes(name)) warn();
    });
    // The option is not private to the plugin, so its change also makes pages anew.
    api
      .schedule('days', 'Włączanie i wyłączanie fragmentów kodu według dat', () =>
        setOption('insert_code_state' as never, running() as never),
      )
      .dailyAt('00:01')
      .when(() => snippets().some((item) => item.from || item.to));

    const save = async (list: Snippet[], version: Version): Promise<void> => {
      await setOption(OPTION as never, list as never);
      await api.records.add('version', version, version.snippet.id);
      const old = await api.records.list('version', { ref: version.snippet.id, perPage: VERSIONS + 20 });
      for (const { id } of old.slice(VERSIONS)) await api.records.remove(id);
    };
    const pick = (form: FormData): Snippet => {
      const found = snippets().find((item) => item.id === form.get('id'));
      if (!found) throw new Error('Nie ma już takiego fragmentu.');
      return found;
    };
    const swap = (item: Snippet): Snippet[] => [...snippets().filter((one) => one.id !== item.id), item];
    const status = (item: Snippet): string =>
      `<span class="status ${item.state === 'on' ? 'ok' : item.state === 'trial' ? 'pending' : ''}">${e(STATES[item.state])}</span>`;

    function form(item?: Snippet): string {
      const select = (name: string, label: string, list: Record<string, string>, value: string, help = ''): string =>
        `<div><label class="label" for="s_${name}">${e(label)}</label><select id="s_${name}" name="${name}">${Object.entries(list)
          .map(([key, text]) => `<option value="${e(key)}"${key === value ? ' selected' : ''}>${e(text)}</option>`)
          .join('')}</select>${help ? `<small>${e(help)}</small>` : ''}</div>`;
      const date = (name: 'from' | 'to', label: string): string =>
        `<div><label class="label" for="s_${name}">${e(label)}</label><input type="date" id="s_${name}" name="${name}" value="${e(item?.[name] ?? '')}"></div>`;
      return `<form method="post" class="panel" data-guard><h2>${item ? e(item.name) : t('Nowy fragment')}</h2>${item ? `<input type="hidden" name="id" value="${e(item.id)}">` : ''}
        <div class="fields"><div><label class="label" for="s_name">${t('Nazwa')}</label><input id="s_name" name="name" required maxlength="100" value="${e(item?.name ?? '')}"></div>${select('state', t('Stan'), STATES, item?.state ?? 'trial', t('Próbę widzi tylko zalogowany administrator.'))}</div>
        <div><label class="label" for="s_code">${t('Kod')}</label><textarea id="s_code" name="code" rows="10" class="code" spellcheck="false" required>${e(item?.code ?? '')}</textarea></div>
        <div class="fields">${select('place', t('Miejsce'), PLACES, item?.place ?? 'footer')}${select('purpose', t('Do czego służy'), PURPOSES, item?.purpose ?? '', isActive('consent') ? '' : t('Bez wtyczki „Zgody odwiedzających” kod działa od razu, także śledzący.'))}</div>
        <div class="fields">${select('where', t('Gdzie'), WHERE, item?.where ?? 'all')}${select('who', t('Dla kogo'), WHO, item?.who ?? 'all')}</div>
        <fieldset><legend>${t('Wybrane strony')}</legend>${Object.entries(kinds())
          .map(
            ([name, label]) =>
              `<label class="check"><input type="checkbox" name="kinds" value="${e(name)}"${item?.kinds.includes(name) ? ' checked' : ''}> ${e(label)}</label>`,
          )
          .join(
            '',
          )}<label class="label" for="s_paths">${t('Adresy')}</label><textarea id="s_paths" name="paths" rows="3" placeholder="/kontakt/&#10;/sklep/*">${e((item?.paths ?? []).join('\n'))}</textarea><small>${t('Każdy w osobnym wierszu. Gwiazdka zastępuje dowolny tekst.')}</small></fieldset>
        <div class="fields">${date('from', t('Od dnia'))}${date('to', t('Do dnia włącznie'))}<div><label class="label" for="s_order">${t('Kolejność')}</label><input type="number" id="s_order" name="order" min="0" max="999" value="${item?.order ?? 0}"><small>${t('Mniejsza liczba oznacza wcześniejsze miejsce.')}</small></div></div>
        <div class="form-foot"><button class="primary" name="_action" value="save">${t('Zapisz')}</button><a href="?">${t('Wróć do listy')}</a></div></form>`;
    }
    async function history(id: string): Promise<string> {
      const rows = await api.records.list<Version>('version', { ref: id, perPage: VERSIONS });
      if (!rows.length) return '';
      const current = JSON.stringify(snippets().find((item) => item.id === id));
      return `<h2>${t('Historia')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Kiedy')}</th><th>${t('Kto')}</th><th>${t('Co')}</th><th>${t('Kod')}</th><th></th></tr></thead><tbody>${rows
        .map(
          (row) =>
            `<tr><td class="num">${formatDate(row.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td><td>${e(row.data.by)}</td><td>${e(DONE[row.data.what])}<br>${status(row.data.snippet)}</td><td><details><summary>${e(row.data.snippet.name)}</summary><pre><code>${e(row.data.snippet.code)}</code></pre></details></td><td>${JSON.stringify(row.data.snippet) === current ? `<small>${t('Obecna wersja')}</small>` : `<form method="post" class="actions"><input type="hidden" name="version" value="${row.id}"><button name="_action" value="restore">${t('Przywróć')}</button></form>`}</td></tr>`,
        )
        .join('')}</tbody></table></div>`;
    }
    api.addScreen({
      slug: 'snippets',
      label: 'Fragmenty kodu',
      icon: 'layout',
      group: 'look',
      capability: 'manage_plugins',
      actions: {
        save: async (data, { user }) => {
          const before = data.get('id') ? pick(data) : undefined;
          const item = readSnippet(data, before?.id);
          if (!before && snippets().length >= MOST) throw new Error('Fragmentów może być najwyżej 100.');
          if (before && JSON.stringify(before) === JSON.stringify(item)) return 'Nic się nie zmieniło.';
          await save(swap(item), { what: before ? 'changed' : 'made', by: user.name, snippet: item });
          return 'Zapisane.';
        },
        remove: async (data, { user }) => {
          const item = pick(data);
          await save(
            snippets().filter((one) => one.id !== item.id),
            { what: 'gone', by: user.name, snippet: item },
          );
          return 'Fragment usunięty. Znajdziesz go w historii.';
        },
        restore: async (data, { user }) => {
          const wanted = Number(data.get('version'));
          const found = (await api.records.list<Version>('version', { perPage: 5000 })).find((row) => row.id === wanted);
          if (!found) throw new Error('Nie ma już takiej wersji.');
          const { snippet } = found.data;
          await save(swap(snippet), { what: 'back', by: user.name, snippet });
          return 'Przywrócone.';
        },
      },
      render: async ({ params }: ScreenContext) => {
        const id = params.get('id') ?? '';
        const item = snippets().find((one) => one.id === id);
        if (item) return `${form(item)}${await history(item.id)}`;
        if (params.has('new')) return form();
        const list = snippets();
        const where = (one: Snippet): string =>
          one.where === 'all'
            ? WHERE.all
            : `${WHERE[one.where]}: ${[...one.kinds.map((name) => kinds()[name] ?? name), ...one.paths].join(', ')}`;
        const span = (one: Snippet): string =>
          one.from || one.to ? `<br><small>${e([one.from, one.to].map((date) => date || '...').join(' - '))}</small>` : '';
        const table = list.length
          ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Nazwa')}</th><th>${t('Stan')}</th><th>${t('Miejsce')}</th><th>${t('Do czego służy')}</th><th>${t('Gdzie')}</th><th></th></tr></thead><tbody>${list
              .map(
                (one) =>
                  `<tr><td><a href="?id=${e(one.id)}">${e(one.name)}</a></td><td>${status(one)}${span(one)}</td><td>${e(PLACES[one.place])}</td><td>${e(PURPOSES[one.purpose])}</td><td>${e(where(one))}${one.who === 'all' ? '' : `<br><small>${e(WHO[one.who])}</small>`}</td><td><form method="post" class="actions"><input type="hidden" name="id" value="${e(one.id)}"><button class="danger" name="_action" value="remove" data-confirm-text="${t('Usunąć ten fragment? Zostanie w historii.')}">${t('Usuń')}</button></form></td></tr>`,
              )
              .join('')}</tbody></table></div>`
          : `<div class="panel empty">${t('Nie ma jeszcze fragmentów.')}</div>`;
        const gone = (await api.records.list<Version>('version', { perPage: 500 })).filter(
          (row, index, all) => !list.some((one) => one.id === row.ref) && all.findIndex((other) => other.ref === row.ref) === index,
        );
        const bin = gone.length
          ? `<details><summary>${t('Usunięte: {count}', { count: gone.length })}</summary><ul class="plain-list">${gone.map((row) => `<li><form method="post" class="inline"><span>${e(row.data.snippet.name)}</span><input type="hidden" name="version" value="${row.id}"><button name="_action" value="restore">${t('Przywróć')}</button></form></li>`).join('')}</ul></details>`
          : '';
        return `<div class="filters"><p class="muted">${t('Każdy fragment ma nazwę, warunki i historię zmian. Kod ze statystykami lub reklamą czeka na zgodę odwiedzającego.')}</p><a class="button primary" href="?new">${t('Dodaj fragment')}</a></div>${table}${bin}`;
      },
    });
  },
} satisfies Plugin;
