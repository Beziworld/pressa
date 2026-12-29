import { errorResponse } from '@/core/error-page';
import { language, t } from '@/core/i18n';
import type { Plugin } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { findJob, isBusy, JOB_STATUS, listJobs } from '@/core/queue';
import { isSigned } from '@/core/signed';
import { escapeHtml as e } from '@/core/util';
import { compareVersions, warningFor } from '@/core/updates';
import { outagesOf, paceOf, TABLES } from './health';
import { addSite, dropSite, findSite, groups, refresh, refreshAll, sites, watch, worries, type Site } from './model';
import { backupRound, PARTS, shareRound, updateRound } from './work';

const PART_NAMES = (): Record<string, string> => ({
  theme: t('Motyw i wygląd'),
  plugins: t('Wtyczki i ich ustawienia'),
  roles: t('Role'),
  content: t('Typy treści i pola'),
  seo: 'SEO',
  settings: t('Pozostałe ustawienia'),
});
const size = (bytes: number): string => `${(bytes / 1048576).toLocaleString(language(), { maximumFractionDigits: 1 })} MB`;

export default {
  slug: 'sites',
  name: 'Witryny',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Jeden panel dla wielu instalacji Pressy: stan, kopie, aktualizacje po kolei i powiadomienia o awarii.',
  needs: { mail: true, schedule: true, network: ['*'] },
  liveOnly: true,
  tables: TABLES,
  settings: [
    {
      title: 'Powiadomienia o awarii',
      help: 'Piszemy po dwóch nieudanych próbach z rzędu i ponownie, gdy witryna wróci.',
      fields: [
        { name: 'emails', label: 'E-maile, po przecinku', type: 'text' },
        { name: 'slack', label: 'Adres webhooka Slacka', type: 'secret' },
        {
          name: 'teams',
          label: 'Adres webhooka Teams',
          type: 'secret',
          help: 'W Teams: Workflows, „Post to a channel when a webhook request is received”.',
        },
      ],
    },
  ],
  register(api) {
    api.handleJob('update', updateRound);
    api.handleJob('share', shareRound);
    api.handleJob('backup', backupRound);
    api.schedule('watch', 'Sprawdzanie, czy witryny działają', watch).everyMinutes(5);
    api.schedule('status', 'Stan witryn i ich aktualizacje', refreshAll).dailyAt('05:40');

    /** Versions somebody may choose, newest first. A site installs only what it offers itself, so the list comes from the sites. */
    const versionsFor = async (): Promise<string[]> =>
      [...new Set((await sites()).flatMap(({ status }) => (status ? [status.fix, status.next] : [])))]
        .filter(Boolean)
        .sort((a, b) => compareVersions(b, a));
    const start = async (ids: number[], version = '', user: number | null = null): Promise<number> => {
      if (!ids.length) throw new Error('Wybierz witryny.');
      if (version && !/^\d+\.\d+\.\d+(-(dev|beta|rc)(\.\d+)?)?$/.test(version)) throw new Error('Nie ma takiej wersji.');
      if (await isBusy('sites/update')) throw new Error('Aktualizacja witryn już trwa.');
      return api.addJob(
        'update',
        t('Aktualizacja witryn: {count}', { count: ids.length }),
        { sites: ids, ...(version ? { version } : {}) },
        user,
      );
    };
    // The command line asks the running server, because only it knows the plugins.
    api.addRoute(
      'run',
      async ({ request }) => {
        const body = await request.text();
        if (!isSigned(request, `sites:${body}`)) return errorResponse(404, { request });
        try {
          const input = JSON.parse(body || '{}');
          if (input.job) {
            const job = await findJob(Number(input.job));
            return Response.json(
              job ? { status: job.status, done: job.done, total: job.total, note: job.note } : { error: 'Nie ma takiej pracy.' },
            );
          }
          if (input.list)
            return Response.json({
              sites: (await sites(input.group ?? '')).map((site) => ({
                name: site.name,
                url: site.url,
                group: site.group_name,
                version: site.status?.version ?? '',
                fix: site.status?.fix ?? '',
                worries: [...(site.problem ? [site.problem] : []), ...worries(site)],
              })),
            });
          return Response.json({
            job: await start(
              (await sites(input.group ?? '')).map((site) => site.id),
              input.version,
            ),
          });
        } catch (error) {
          return Response.json({ error: (error as Error).message }, { status: 422 });
        }
      },
      { foreign: true },
    );

    const ids = (form: FormData): number[] => form.getAll('ids[]').map(Number).filter(Boolean);
    const row = (site: Site): string => {
      const { status } = site;
      const bad = worries(site);
      const newer = status ? status.fix || status.next : '';
      return `<tr><td><input type="checkbox" name="ids[]" value="${site.id}" form="round" aria-label="${e(site.name)}"></td><td><strong><a href="?id=${site.id}">${e(site.name)}</a></strong><br><small><a href="${e(site.url)}" target="_blank" rel="noopener">${e(site.url.replace(/^https?:\/\//, ''))}</a></small></td><td>${e(site.group_name)}</td><td>${site.down_since ? `<span class="status bad">${e(site.problem)}</span>` : bad.length ? `<span class="status pending">${e(bad.join(', '))}</span>` : `<span class="status ok">${t('W porządku')}</span>`}</td><td>${e(status?.version ?? '-')}${newer ? `<br><small>${t('jest {version}', { version: e(newer) })}</small>` : ''}</td><td>${status?.backup ? e(formatDate(status.backup.created, { dateStyle: 'medium' })) : '-'}</td><td>${status?.mail ? t('nie wychodzi') : t('działa')}</td></tr>`;
    };
    api.addScreen({
      slug: 'sites',
      label: 'Witryny',
      icon: 'tree',
      capability: '*',
      group: 'system',
      // Each of these changes other sites, so an open session alone is not enough.
      guarded: ['update', 'share', 'drop'],
      render: async ({ params }) => {
        const one = params.get('id') ? await findSite(Number(params.get('id'))) : null;
        if (one) {
          const { status } = one;
          const facts: [string, string][] = status
            ? [
                [t('Wersja'), status.version],
                [t('Poprawka'), status.fix || '-'],
                [t('Nowa wersja'), status.next || '-'],
                [t('Aktualizuje się sama'), status.installs ? t('tak') : t('nie')],
                [
                  t('Ostatnia kopia'),
                  status.backup
                    ? `${formatDate(status.backup.created, { dateStyle: 'medium', timeStyle: 'short' })}, ${size(status.backup.size)}`
                    : '-',
                ],
                [t('Poczta'), status.mail || t('działa')],
                [t('Spóźnione zadania'), status.late.join(', ') || '-'],
                [t('Pliki aplikacji'), status.tampered ? t('zmienione') : t('bez zmian')],
                [t('Treści i konta'), `${status.posts}, ${status.users}`],
                [t('Baza'), status.database],
                [t('Motyw'), status.theme],
                [t('Wtyczki'), status.plugins.join(', ')],
              ]
            : [];
          const paces = await Promise.all([1, 7, 30].map((back) => paceOf(one.id, back)));
          const breaks = await outagesOf(one.id);
          const percent = (share: number): string =>
            share.toLocaleString(language(), { style: 'percent', maximumFractionDigits: share === 1 ? 0 : 2 });
          const time = (value: string): string => formatDate(value, { dateStyle: 'medium', timeStyle: 'short' });
          const minutes = (item: { started: string; ended: string | null }): number =>
            Math.max(1, Math.round(((item.ended ? Date.parse(item.ended) : Date.now()) - Date.parse(item.started)) / 6e4));
          const health = `<h2>${t('Dostępność i szybkość')}</h2>${
            paces.some(Boolean)
              ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Okres')}</th><th>${t('Działała')}</th><th>${t('Średni czas odpowiedzi')}</th><th>${t('Najdłuższy')}</th></tr></thead><tbody>${paces
                  .map((pace, index) =>
                    pace
                      ? `<tr><td>${[t('Dziś'), t('7 dni'), t('30 dni')][index]}</td><td class="num">${percent(pace.up)}</td><td class="num">${pace.average} ms</td><td class="num">${pace.slowest} ms</td></tr>`
                      : '',
                  )
                  .join(
                    '',
                  )}</tbody></table></div><p class="muted">${t('Mierzymy co pięć minut, jak szybko odpowiada strona główna, licząc od tego panelu.')}</p>`
              : `<p class="muted">${t('Pierwszy pomiar zrobimy w ciągu pięciu minut.')}</p>`
          }<h2>${t('Historia awarii')}</h2>${
            breaks.length
              ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Początek')}</th><th>${t('Koniec')}</th><th>${t('Minut')}</th><th>${t('Co się działo')}</th></tr></thead><tbody>${breaks.map((item) => `<tr><td>${time(item.started)}</td><td>${item.ended ? time(item.ended) : `<span class="status bad">${t('trwa')}</span>`}</td><td class="num">${minutes(item)}</td><td>${e(item.problem)}</td></tr>`).join('')}</tbody></table></div>`
              : `<p class="muted">${t('Od początku zapisów nie było awarii.')}</p>`
          }`;
          if (one.certificate)
            facts.push([
              t('Certyfikat'),
              t('ważny do {date}, wydał {issuer}', {
                date: formatDate(one.certificate.until, { dateStyle: 'medium' }),
                issuer: one.certificate.issuer || '-',
              }),
            ]);
          return `<p><a href="?">${t('Wszystkie witryny')}</a></p><h2>${e(one.name)}</h2>${one.problem ? `<p class="notice error">${e(one.problem)}</p>` : ''}${worries(one).length ? `<p class="notice warning">${e(worries(one).join(', '))}</p>` : ''}<div class="table-wrap"><table class="list"><tbody>${facts.map(([name, value]) => `<tr><th>${name}</th><td>${e(value)}</td></tr>`).join('')}</tbody></table></div>${health}<p class="muted">${one.seen_at ? t('Stan z {date}.', { date: formatDate(one.seen_at, { dateStyle: 'medium', timeStyle: 'short' }) }) : ''}</p><form method="post" class="inline"><input type="hidden" name="id" value="${one.id}"><label for="g_name">${t('Grupa')}</label><input id="g_name" name="group" value="${e(one.group_name)}" maxlength="60"><button name="_action" value="group">${t('Zapisz')}</button><button name="_action" value="look">${t('Sprawdź teraz')}</button><a class="button" href="${e(one.url)}/admin" target="_blank" rel="noopener">${t('Otwórz panel')}</a><button class="plain danger" name="_action" value="drop" data-confirm-text="${t('Wyjąć tę witrynę z panelu? Sama będzie działać dalej.')}">${t('Wyjmij z panelu')}</button></form>`;
        }
        const [list, names, jobs, versions] = [
          await sites(params.get('group') ?? ''),
          await groups(),
          await listJobs('sites', 6),
          await versionsFor(),
        ];
        const down = list.filter((site) => site.down_since).length;
        return `${names.length ? `<nav class="tabs" aria-label="${t('Grupy')}"><a href="?"${params.get('group') ? '' : ' aria-current="page"'}>${t('Wszystkie')}</a>${names.map((name) => `<a href="?group=${encodeURIComponent(name)}"${params.get('group') === name ? ' aria-current="page"' : ''}>${e(name)}</a>`).join('')}</nav>` : ''}
        ${
          list.length
            ? `<p>${t('Witryny: {all}. Nie działa: {down}. Do sprawdzenia: {check}.', { all: list.length, down, check: list.filter((site) => !site.down_since && worries(site).length).length })}</p><div class="table-wrap"><table class="list"><thead><tr><th><input type="checkbox" data-check-all form="round" aria-label="${t('Zaznacz wszystkie')}"></th><th>${t('Witryna')}</th><th>${t('Grupa')}</th><th>${t('Stan')}</th><th>${t('Wersja')}</th><th>${t('Kopia')}</th><th>${t('Poczta')}</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>
        <form method="post" id="round" class="panel"><h2>${t('Z zaznaczonymi')}</h2><div class="fields"><div><label class="label" for="u_version">${t('Wersja do zainstalowania')}</label><select id="u_version" name="version"><option value="">${t('Najnowsza poprawka obecnej wersji')}</option>${versions.map((version) => `<option value="${e(version)}">${e(version)}${warningFor(language(), version) ? ` (${t('z ostrzeżeniem')})` : ''}</option>`).join('')}</select><small>${t('Witryny, które mają już tę wersję albo nowszą, pominiemy. Zanim wybierzesz wyższą wersję, przeczytaj, co się w niej zmienia.')}</small></div></div>${versions.flatMap((version) => (warningFor(language(), version) ? [`<p class="notice warning"><strong>${e(version)}</strong>: ${e(warningFor(language(), version))}</p>`] : [])).join('')}<div class="inline"><button class="primary" name="_action" value="update" data-confirm-text="${t('Zaktualizować zaznaczone witryny po kolei? Pierwszy błąd zatrzyma resztę.')}">${t('Aktualizuj po kolei')}</button><button name="_action" value="backup">${t('Zrób kopie')}</button><button name="_action" value="check">${t('Sprawdź stan')}</button></div>
        <details><summary>${t('Daj im wspólne ustawienia')}</summary><div class="fields"><div><label class="label" for="s_from">${t('Weź z witryny')}</label><select id="s_from" name="from"><option value="0">${t('Ten panel')}</option>${list.map((site) => `<option value="${site.id}">${e(site.name)}</option>`).join('')}</select></div><div class="choices">${Object.entries(
          PART_NAMES(),
        )
          .map(
            ([key, label]) =>
              `<label><input type="checkbox" name="parts[]" value="${key}"${key === 'theme' ? ' checked' : ''}> ${label}</label>`,
          )
          .join(
            '',
          )}</div><small>${t('Wybrane części zastąpią te, które witryny mają teraz. Przed zmianą każda zrobi kopię. Nazwy, menu i treści zostają.')}</small></div><div class="form-foot"><button name="_action" value="share" data-confirm-text="${t('Zastąpić ustawienia zaznaczonych witryn? Obecne wrócą tylko z kopii, którą każda z nich zrobi przed zmianą.')}">${t('Przekaż ustawienia')}</button></div></details></form>`
            : `<div class="panel empty">${t('Nie ma tu jeszcze witryn.')}</div>`
        }
        ${jobs.length ? `<h2>${t('Ostatnie prace')}</h2><div class="table-wrap"><table class="list"><tbody>${jobs.map((job) => `<tr><td>${e(job.label)}</td><td><span class="status${job.status === 'done' ? ' ok' : job.status === 'failed' ? ' bad' : ' pending'}">${t(JOB_STATUS[job.status])}</span> ${job.total && job.status === 'running' ? `${job.done} / ${job.total}` : ''}</td><td>${e(job.note ?? '')}</td><td>${formatDate(job.updated_at, { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <form method="post" class="panel"><h2>${t('Dodaj witrynę')}</h2><p class="muted">${t('W panelu tej witryny otwórz System, Podłączenie do panelu, utwórz kod i wklej go tutaj.')}</p><div class="fields"><div><label class="label" for="a_code">${t('Kod')}</label><textarea id="a_code" name="code" class="code" rows="3" required></textarea></div><div><label class="label" for="a_group">${t('Grupa')}</label><input id="a_group" name="group" maxlength="60" list="groups"><datalist id="groups">${names.map((name) => `<option value="${e(name)}">`).join('')}</datalist></div></div><div class="form-foot"><button class="primary" name="_action" value="add">${t('Dodaj')}</button></div></form>`;
      },
      actions: {
        add: async (form) => {
          const site = await addSite(String(form.get('code') ?? ''), String(form.get('group') ?? ''));
          return t('Dodana: {name}.', { name: site.name });
        },
        group: async (form) => {
          const { update } = await import('@/core/db');
          await update('hub_sites', Number(form.get('id')), {
            group_name: String(form.get('group') ?? '')
              .trim()
              .slice(0, 60),
          });
          return 'Grupa zapisana.';
        },
        look: async (form) => {
          const site = await findSite(Number(form.get('id')));
          if (site) await refresh(site, 'check');
          return 'Stan odczytany.';
        },
        drop: async (form) => {
          const site = await findSite(Number(form.get('id')));
          if (site) await dropSite(site);
          return 'Witryna wyjęta z panelu.';
        },
        update: async (form) => {
          const version = String(form.get('version') ?? '');
          if (version && !(await versionsFor()).includes(version)) throw new Error('Nie ma takiej wersji.');
          await start(ids(form), version);
          return 'Aktualizacja ruszyła. Postęp zobaczysz niżej.';
        },
        backup: async (form) => {
          if (!ids(form).length) throw new Error('Wybierz witryny.');
          await api.addJob('backup', t('Kopie witryn: {count}', { count: ids(form).length }), { sites: ids(form) });
          return 'Kopie ruszyły.';
        },
        check: async (form) => {
          const chosen = ids(form);
          if (!chosen.length) return `${t('Sprawdzone:')} ${await refreshAll()}`;
          let good = 0;
          for (const id of chosen) {
            const site = await findSite(id);
            if (site)
              await refresh(site, 'check').then(
                () => {
                  good++;
                },
                () => undefined,
              );
          }
          return `${t('Sprawdzone:')} ${good}/${chosen.length}`;
        },
        share: async (form) => {
          const parts = form
            .getAll('parts[]')
            .map(String)
            .filter((part) => (PARTS as readonly string[]).includes(part));
          if (!ids(form).length || !parts.length) throw new Error('Wybierz witryny i części ustawień.');
          await api.addJob('share', t('Wspólne ustawienia: {count}', { count: ids(form).length }), {
            sites: ids(form),
            from: Number(form.get('from')) || 0,
            parts,
          });
          return 'Ustawienia ruszyły w drogę.';
        },
      },
    });
  },
} satisfies Plugin;
