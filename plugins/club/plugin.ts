import { labels, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { mayRead } from '@/core/closed';
import { option } from '@/core/options';
import { errorResponse } from '@/core/error-page';
import { byFact, whereFact, type FactTest } from '@/core/facts';
import { findPost, meta, permalink, queryPosts, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { imageTag } from '@/core/media';
import { calendar, type CalendarItem } from '../booking/ics';
import { addDays, iso, local, moment } from '../booking/time';
import { around, dayText, describe, entries, facts, isDay, newDay, say, styled } from '../shared/entry';

const TEAM = 'team';
const MATCH = 'match';
const LEAGUE = 'league';
const TEAMS: Field[] = [
  { name: 'cl_coach', label: 'Trener', type: 'text' },
  { name: 'cl_train', label: 'Treningi', type: 'textarea' },
  { name: 'cl_age', label: 'Rocznik', type: 'text' },
  {
    name: 'cl_players',
    label: 'Skład',
    type: 'repeater',
    button: 'Dodaj osobę',
    max: 80,
    fields: [
      { name: 'number', label: 'Numer', type: 'text' },
      { name: 'name', label: 'Imię i nazwisko', type: 'text', required: true },
      { name: 'role', label: 'Pozycja', type: 'text' },
      { name: 'photo', label: 'Zdjęcie', type: 'image' },
    ],
  },
];
const MATCHES: Field[] = [
  { name: 'cl_team', label: 'Nasza drużyna', type: 'post', postType: TEAM, required: true },
  { name: 'cl_rival', label: 'Rywal', type: 'text', required: true },
  { name: 'cl_day', label: 'Dzień', type: 'date', required: true },
  { name: 'cl_hour', label: 'Godzina', type: 'time' },
  { name: 'cl_away', label: 'Gramy na wyjeździe', type: 'toggle' },
  { name: 'cl_place', label: 'Miejsce', type: 'text' },
  { name: 'cl_round', label: 'Rozgrywki i kolejka', type: 'text' },
  {
    name: 'cl_league',
    label: 'Licz do tabeli',
    type: 'post',
    postType: LEAGUE,
    help: 'Wynik sam trafi do tej tabeli. Nie musisz wpisywać go tam drugi raz.',
  },
  { name: 'cl_us', label: 'Nasz wynik', type: 'number', min: 0, max: 999 },
  { name: 'cl_them', label: 'Wynik rywala', type: 'number', min: 0, max: 999 },
  {
    name: 'cl_moves',
    label: 'Przebieg',
    type: 'repeater',
    button: 'Dodaj wydarzenie',
    max: 80,
    fields: [
      { name: 'minute', label: 'Minuta', type: 'text' },
      { name: 'what', label: 'Co się stało', type: 'text', required: true },
      { name: 'who', label: 'Kto', type: 'text' },
    ],
  },
];
const LEAGUES: Field[] = [
  { name: 'cl_win', label: 'Punkty za wygraną', type: 'number', default: 3, min: 0, max: 10 },
  { name: 'cl_draw', label: 'Punkty za remis', type: 'number', default: 1, min: 0, max: 10 },
  {
    name: 'cl_own',
    label: 'Nazwa naszej drużyny w tabeli',
    type: 'text',
    help: 'Wyróżnimy jej wiersz. Puste pole: weźmiemy nazwę drużyny z meczów.',
  },
  {
    name: 'cl_games',
    label: 'Mecze',
    type: 'repeater',
    button: 'Dodaj mecz',
    max: 600,
    help: 'Tabelę policzymy z wyników. Mecze naszych drużyn dopiszą się same, jeśli wskażesz w nich tę tabelę. Tu wpisz pozostałe.',
    fields: [
      { name: 'home', label: 'Gospodarz', type: 'text', required: true },
      { name: 'away', label: 'Gość', type: 'text', required: true },
      { name: 'hs', label: 'Bramki gospodarza', type: 'number', min: 0 },
      { name: 'as', label: 'Bramki gościa', type: 'number', min: 0 },
    ],
  },
];
export interface Row {
  name: string;
  games: number;
  won: number;
  drawn: number;
  lost: number;
  scored: number;
  conceded: number;
  points: number;
}
const score = (value: unknown): number | null =>
  value === '' || value === null || value === undefined || !Number.isInteger(Number(value)) || Number(value) < 0 ? null : Number(value);
const sameName = (one: unknown, other: unknown): boolean =>
  String(one ?? '')
    .trim()
    .toLowerCase() ===
  String(other ?? '')
    .trim()
    .toLowerCase();
/**
 * Puts results of own matches among those typed in the table. A match typed there already, with
 * the same score or still without one, is counted once. Names take the spelling of the table.
 */
export function withMatches(typed: unknown, matches: { home: string; away: string; hs: number; as: number }[]): Record<string, any>[] {
  const rows = (Array.isArray(typed) ? typed : []).map((row) => ({ ...row }));
  const spelled = (name: string): string =>
    rows.flatMap((row) => [String(row.home ?? '').trim(), String(row.away ?? '').trim()]).find((known) => sameName(known, name)) ??
    name.trim();
  const used = new Set<object>();
  for (const match of matches) {
    const same = rows.filter((row) => !used.has(row) && sameName(row.home, match.home) && sameName(row.away, match.away));
    const found =
      same.find((row) => score(row.hs) === match.hs && score(row.as) === match.as) ??
      same.find((row) => score(row.hs) === null || score(row.as) === null);
    const row = found
      ? Object.assign(found, { hs: match.hs, as: match.as })
      : { ...match, home: spelled(match.home), away: spelled(match.away) };
    if (!found) rows.push(row);
    used.add(row);
  }
  return rows;
}
/** A table counted from results: points, then goals between the teams that are level, then the difference, then goals scored. */
export function standings(values: Record<string, any>): Row[] {
  const [win, draw] = [Number(values.cl_win ?? 3), Number(values.cl_draw ?? 1)];
  const games = (Array.isArray(values.cl_games) ? values.cl_games : []).flatMap((row: any) => {
    const [home, away] = [String(row?.home ?? '').trim(), String(row?.away ?? '').trim()];
    return home && away && home !== away ? [{ home, away, hs: score(row.hs), as: score(row.as) }] : [];
  });
  const count = (list: typeof games, only?: Set<string>): Map<string, Row> => {
    const table = new Map<string, Row>();
    const of = (name: string): Row => {
      if (!table.has(name)) table.set(name, { name, games: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0, points: 0 });
      return table.get(name)!;
    };
    for (const game of list) {
      if (only && !(only.has(game.home) && only.has(game.away))) continue;
      const pair = [of(game.home), of(game.away)];
      if (game.hs === null || game.as === null) continue;
      for (const [row, ours, theirs] of [
        [pair[0], game.hs, game.as],
        [pair[1], game.as, game.hs],
      ] as [Row, number, number][]) {
        row.games++;
        row.scored += ours;
        row.conceded += theirs;
        if (ours > theirs) {
          row.won++;
          row.points += win;
        } else if (ours === theirs) {
          row.drawn++;
          row.points += draw;
        } else row.lost++;
      }
    }
    return table;
  };
  const all = [...count(games).values()];
  const between = new Map<number, Map<string, Row>>();
  for (const points of new Set(all.map((row) => row.points)))
    between.set(points, count(games, new Set(all.filter((row) => row.points === points).map((row) => row.name))));
  const own = (row: Row): [number, number] => {
    const found = between.get(row.points)?.get(row.name);
    return found ? [found.points, found.scored - found.conceded] : [0, 0];
  };
  return all.sort(
    (a, b) =>
      b.points - a.points ||
      own(b)[0] - own(a)[0] ||
      own(b)[1] - own(a)[1] ||
      b.scored - b.conceded - (a.scored - a.conceded) ||
      b.scored - a.scored ||
      a.name.localeCompare(b.name, 'pl'),
  );
}

export default {
  slug: 'club',
  name: 'Klub sportowy',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Drużyny ze składem, terminarz, wyniki i tabela liczona z meczów.',
  needs: { schedule: true },
  register(api) {
    const now = (): string => local(Date.now(), option('timezone'));
    api.addType({
      name: TEAM,
      label: t('Drużyny'),
      singular: t('Drużyna'),
      slug: 'druzyny',
      archive: true,
      supports: ['editor', 'excerpt', 'thumbnail', 'revisions'],
      taxonomies: [],
    });
    api.addType({
      name: MATCH,
      label: t('Mecze'),
      singular: t('Mecz'),
      slug: 'mecze',
      archive: true,
      supports: ['editor', 'excerpt', 'thumbnail', 'revisions'],
      taxonomies: [],
    });
    api.addType({
      name: LEAGUE,
      label: t('Tabele'),
      singular: t('Tabela'),
      slug: 'tabele',
      archive: true,
      supports: ['editor', 'revisions'],
      taxonomies: [],
    });
    api.addPostFields('Drużyna', TEAMS, { types: [TEAM] });
    api.addPostFields('Mecz', MATCHES, { types: [MATCH] });
    api.addPostFields('Tabela', LEAGUES, { types: [LEAGUE] });
    styled(api, '.cl-score{font-size:1.5em;font-weight:800}');
    newDay(api);
    const pair = (ours: string, values: Record<string, any>): [string, string] =>
      values.cl_away ? [String(values.cl_rival ?? ''), ours] : [ours, String(values.cl_rival ?? '')];
    const result = (values: Record<string, any>): string => {
      const [us, them] = [score(values.cl_us), score(values.cl_them)];
      return us === null || them === null ? '' : values.cl_away ? `${them}:${us}` : `${us}:${them}`;
    };
    const nameOf = async (id: unknown): Promise<string> => (await findPost(Number([id].flat()[0]) || null))?.title ?? option('site_title');
    interface Game {
      post: Post;
      values: Record<string, any>;
    }
    const at = ({ values }: Game): string => `${values.cl_day}T${String(values.cl_hour || '23:59').slice(0, 5)}`;
    async function matches(tests: [string, FactTest][], limit: number, down = false, language?: null): Promise<Game[]> {
      const { posts } = await queryPosts({
        type: MATCH,
        open: true,
        total: false,
        perPage: limit,
        only: tests.map(([name, test]) => whereFact(name, test)),
        by: byFact('cl_day', 'word', down),
        ...(language === null ? { language } : {}),
      });
      const list = await Promise.all(posts.map(async (post) => ({ post, values: await meta(post.id) })));
      return list.filter(({ values }) => isDay(values.cl_day)).sort((a, b) => at(a).localeCompare(at(b)) * (down ? -1 : 1));
    }
    async function games(team: number, kind: string, count: number): Promise<string> {
      const day = now().slice(0, 10);
      const own: [string, FactTest][] = team ? [['cl_team', { is: [String(team)] }]] : [];
      // A match stays on the first list through its whole day, and goes to the second with its result or on the next day without one.
      const list = await matches(
        [...own, ['cl_day', kind === 'results' ? { before: day } : { after: day }]],
        count + 30,
        kind === 'results',
      );
      const over = ({ values }: Game): boolean => values.cl_day < day || (values.cl_day === day && !!result(values));
      const fitting = list.filter((game) => over(game) === (kind === 'results'));
      const chosen = kind === 'next' ? [fitting.find((game) => at(game) >= now()) ?? fitting[0]].filter(Boolean) : fitting;
      const rows = await Promise.all(
        chosen.slice(0, count).map(async ({ post, values }) => {
          const [home, away] = pair(await nameOf(values.cl_team), values);
          return `<tr><td>${escapeHtml(dayText(values.cl_day, { weekday: 'short', day: 'numeric', month: 'short' }))}${values.cl_hour ? `, ${escapeHtml(String(values.cl_hour).slice(0, 5))}` : ''}</td><td><a href="${escapeHtml(await permalink(post))}">${escapeHtml(home)} - ${escapeHtml(away)}</a>${values.cl_round || values.cl_place ? `<br><small>${escapeHtml([values.cl_round, values.cl_place].filter(Boolean).join(', '))}</small>` : ''}</td><td>${result(values) ? `<b>${result(values)}</b>` : kind === 'results' ? `<small>${say('czekamy na wynik')}</small>` : ''}</td></tr>`;
        }),
      );
      return rows.length
        ? `<div class="kit-scroll" tabindex="0" role="region" aria-label="${say('Mecze')}"><table class="kit-table"><thead><tr><th scope="col">${say('Termin')}</th><th scope="col">${say('Mecz')}</th><th scope="col">${say('Wynik')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`
        : `<p>${kind === 'results' ? say('Nie ma jeszcze wyników.') : say('Nie ma zaplanowanych meczów.')}</p>`;
    }
    const calendarLinks = (team: number): string => {
      const address = `/pressa/club/matches.ics${team ? `?team=${team}` : ''}`;
      return `<p><small><a href="${escapeHtml(siteUrl(address).replace(/^https?:/, 'webcal:'))}">${say('Dodaj terminarz do kalendarza')}</a> · <a href="${escapeHtml(address)}" download="mecze.ics">${say('Pobierz plik')}</a></small></p>`;
    };
    /** Results of our teams that point at a table, and the names our teams have in it. */
    async function played(
      league: number,
      values: Record<string, any>,
    ): Promise<{ own: string[]; games: Parameters<typeof withMatches>[1] }> {
      const list = (await matches([['cl_league', { is: [String(league)] }]], 1000)).filter((game) => result(game.values));
      const teams = [...new Set(list.map((game) => Number([game.values.cl_team].flat()[0]) || 0))];
      const own = String(values.cl_own ?? '').trim();
      // The name from the table fits one team only; two teams of a club in one league go under their own names.
      const names = new Map(
        await Promise.all(teams.map(async (id): Promise<[number, string]> => [id, teams.length === 1 && own ? own : await nameOf(id)])),
      );
      return {
        own: [own, ...names.values()],
        games: list.map((game) => {
          const [home, away] = pair(names.get(Number([game.values.cl_team].flat()[0]) || 0)!, game.values);
          const [hs, as] = result(game.values).split(':').map(Number);
          return { home, away, hs, as };
        }),
      };
    }
    const table = async (league: number, values: Record<string, any>): Promise<string> => {
      const { own, games: ours } = await played(league, values);
      const rows = standings({ ...values, cl_games: withMatches(values.cl_games, ours) });
      return rows.length
        ? `<div class="kit-scroll" tabindex="0" role="region" aria-label="${say('Tabela')}"><table class="kit-table"><thead><tr>${[t('Miejsce'), t('Drużyna'), t('Mecze'), t('Wygrane'), t('Remisy'), t('Porażki'), t('Bramki'), t('Punkty')].map((label) => `<th scope="col">${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>${rows.map((row, index) => `<tr${own.some((name) => name && sameName(name, row.name)) ? ' class="is-own"' : ''}><td>${index + 1}</td><th scope="row">${escapeHtml(row.name)}</th><td>${row.games}</td><td>${row.won}</td><td>${row.drawn}</td><td>${row.lost}</td><td>${row.scored}:${row.conceded}</td><td><b>${row.points}</b></td></tr>`).join('')}</tbody></table></div>`
        : `<p>${say('Tabela pojawi się po pierwszych wynikach.')}</p>`;
    };
    around(api, TEAM, async (post, values) => ({
      before: await facts(TEAMS.slice(0, 3), values),
      after: `${Array.isArray(values.cl_players) && values.cl_players.length ? `<h2>${say('Skład')}</h2><ul class="kit-cards">${(await Promise.all(values.cl_players.map(async (row: any) => (row?.name ? `<li>${Number(row.photo) ? await imageTag(Number(row.photo), { size: 'medium', sizes: '240px', alt: '' }) : ''}<p>${row.number ? `<b>${escapeHtml(row.number)}</b> ` : ''}${escapeHtml(row.name)}${row.role ? `<br><small>${escapeHtml(row.role)}</small>` : ''}</p></li>` : '')))).join('')}</ul>` : ''}<h2>${say('Najbliższe mecze')}</h2>${await games(post.id, 'coming', 5)}${calendarLinks(post.id)}<h2>${say('Ostatnie wyniki')}</h2>${await games(post.id, 'results', 5)}`,
    }));
    around(api, MATCH, async (_, values) => {
      const [home, away] = pair(await nameOf(values.cl_team), values);
      return {
        before: `<p class="cl-score">${escapeHtml(home)} ${result(values) || '-'} ${escapeHtml(away)}</p>${await facts(
          MATCHES.filter((field) => ['cl_day', 'cl_hour', 'cl_place', 'cl_round'].includes(field.name)),
          values,
        )}`,
        after:
          Array.isArray(values.cl_moves) && values.cl_moves.length
            ? `<h2>${say('Przebieg meczu')}</h2><ul class="kit-files">${values.cl_moves.map((row: any) => `<li>${row?.minute ? `<b>${escapeHtml(row.minute)}'</b> ` : ''}${escapeHtml(row?.what ?? '')}${row?.who ? `, ${escapeHtml(row.who)}` : ''}</li>`).join('')}</ul>`
            : '',
      };
    });
    around(api, LEAGUE, async (post, values) => ({ before: await table(post.id, values) }));
    describe(api, MATCH, async (post, values, url) => {
      if (!isDay(values.cl_day)) return null;
      const [home, away] = pair(await nameOf(values.cl_team), values);
      return {
        '@type': 'SportsEvent',
        name: post.title,
        url,
        startDate: `${values.cl_day}${values.cl_hour ? `T${String(values.cl_hour).slice(0, 5)}` : ''}`,
        homeTeam: { '@type': 'SportsTeam', name: home },
        awayTeam: { '@type': 'SportsTeam', name: away },
        ...(values.cl_place ? { location: { '@type': 'Place', name: values.cl_place } } : {}),
      };
    });
    const kinds = labels({ coming: 'Terminarz', results: 'Wyniki', next: 'Najbliższy mecz' });
    api.addBlock({
      name: 'club-matches',
      label: 'Mecze',
      icon: 'calendar',
      category: 'dynamic',
      description: 'Terminarz, wyniki albo najbliższy mecz.',
      keywords: 'sport klub terminarz wyniki',
      fields: [
        { name: 'team', label: 'Drużyna', type: 'post', postType: TEAM, help: 'Pusta: wszystkie.' },
        { name: 'kind', label: 'Co pokazać', type: 'select', required: true, default: 'coming', options: kinds },
        { name: 'count', label: 'Ile', type: 'number', default: 10, min: 1, max: 100 },
      ],
      render: async (attributes) => {
        const team = Number(attributes.team) || 0;
        const list = await games(team, String(attributes.kind), Math.min(100, Number(attributes.count) || 10));
        return `${list}${attributes.kind === 'results' || !list.includes('<table') ? '' : calendarLinks(team)}`;
      },
    });
    api.addRoute('matches.ics', async ({ url, request }) => {
      const wanted = url.searchParams.get('team');
      const team = wanted ? await findPost(Number(wanted) || null) : null;
      if (wanted && (team?.type !== TEAM || team.status !== 'publish' || team.password || team.closed))
        return errorResponse(404, { request });
      const zone = option('timezone');
      // The nearest matches matter most, so they come first when there are more than a calendar should carry.
      const list = await matches(
        [
          ...(team ? ([['cl_team', { is: [String(team.id)] }]] as [string, FactTest][]) : []),
          ['cl_day', { after: addDays(now().slice(0, 10), -365) }],
        ],
        1000,
        false,
        ...(team ? ([null] as const) : []),
      );
      const items = await Promise.all(
        list.map(async ({ post, values }): Promise<CalendarItem> => {
          const [home, away] = pair(await nameOf(values.cl_team), values);
          const hour = /^\d\d:\d\d/.exec(String(values.cl_hour ?? ''))?.[0];
          const start = hour ? moment(`${values.cl_day}T${hour}`, zone) : Date.parse(`${values.cl_day}T00:00:00Z`);
          return {
            uid: `match-${post.id}@${new URL(siteUrl('/')).hostname}`,
            start: iso(start),
            end: iso(start + (hour ? 2 * 36e5 : 864e5)),
            title: `${home} - ${away}${result(values) ? ` ${result(values)}` : ''}`,
            place: String(values.cl_place ?? '') || undefined,
            about: String(values.cl_round ?? '') || undefined,
            url: siteUrl(await permalink(post)),
            changed: post.updated_at,
          };
        }),
      );
      const text = calendar(team ? `${option('site_title')}: ${team.title}` : option('site_title'), items);
      // A match without an hour takes the whole day; no other one lasts from midnight to midnight.
      return new Response(
        text.replace(/DTSTART:(\d{8})T000000Z\r\nDTEND:(\d{8})T000000Z/g, 'DTSTART;VALUE=DATE:$1\r\nDTEND;VALUE=DATE:$2'),
        {
          headers: {
            'content-type': 'text/calendar; charset=utf-8',
            'content-disposition': 'inline; filename="mecze.ics"',
            'cache-control': 'public, max-age=900',
            'x-robots-tag': 'noindex',
          },
        },
      );
    });
    api.addBlock({
      name: 'club-table',
      label: 'Tabela rozgrywek',
      icon: 'table',
      category: 'dynamic',
      description: 'Miejsca i punkty liczone z wyników.',
      keywords: 'sport liga punkty',
      fields: [{ name: 'league', label: 'Tabela', type: 'post', postType: LEAGUE, required: true }],
      render: async (attributes) => {
        const league = (await findPost(Number(attributes.league) || null)) ?? (await entries(LEAGUE, 1))[0]?.post;
        if (league && (league.password || !(await mayRead(league, currentVisit()?.user)))) return '';
        return league?.type === LEAGUE && league.status === 'publish'
          ? table(league.id, await meta(league.id))
          : `<p>${say('Wybierz tabelę w ustawieniach bloku.')}</p>`;
      },
    });
  },
} satisfies Plugin;
