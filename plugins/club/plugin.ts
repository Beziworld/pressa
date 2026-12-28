import { labels, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { option } from '@/core/options';
import { findPost, meta, permalink } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { imageTag } from '@/core/media';
import { local } from '../booking/time';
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
  { name: 'cl_own', label: 'Nazwa naszej drużyny w tabeli', type: 'text', help: 'Wyróżnimy jej wiersz.' },
  {
    name: 'cl_games',
    label: 'Mecze',
    type: 'repeater',
    button: 'Dodaj mecz',
    max: 600,
    help: 'Tabelę policzymy z wyników.',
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
    async function games(team: number, kind: string, count: number): Promise<string> {
      const list = (await entries(MATCH)).filter(
        ({ values }) => isDay(values.cl_day) && (!team || Number([values.cl_team].flat()[0]) === team),
      );
      const at = (values: Record<string, any>): string => `${values.cl_day}T${String(values.cl_hour || '23:59').slice(0, 5)}`;
      const coming = list
        .filter(({ values }) => !result(values) && at(values) >= now())
        .sort((a, b) => at(a.values).localeCompare(at(b.values)));
      const past = list.filter(({ values }) => result(values)).sort((a, b) => at(b.values).localeCompare(at(a.values)));
      const chosen = kind === 'results' ? past : kind === 'next' ? coming.slice(0, 1) : coming;
      const rows = await Promise.all(
        chosen.slice(0, count).map(async ({ post, values }) => {
          const [home, away] = pair(await nameOf(values.cl_team), values);
          return `<tr><td>${escapeHtml(dayText(values.cl_day, { weekday: 'short', day: 'numeric', month: 'short' }))}${values.cl_hour ? `, ${escapeHtml(String(values.cl_hour).slice(0, 5))}` : ''}</td><td><a href="${escapeHtml(await permalink(post))}">${escapeHtml(home)} - ${escapeHtml(away)}</a>${values.cl_round || values.cl_place ? `<br><small>${escapeHtml([values.cl_round, values.cl_place].filter(Boolean).join(', '))}</small>` : ''}</td><td><b>${result(values)}</b></td></tr>`;
        }),
      );
      return rows.length
        ? `<div class="kit-scroll" tabindex="0" role="region" aria-label="${say('Mecze')}"><table class="kit-table"><thead><tr><th scope="col">${say('Termin')}</th><th scope="col">${say('Mecz')}</th><th scope="col">${say('Wynik')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`
        : `<p>${kind === 'results' ? say('Nie ma jeszcze wyników.') : say('Nie ma zaplanowanych meczów.')}</p>`;
    }
    const table = (values: Record<string, any>): string => {
      const rows = standings(values);
      return rows.length
        ? `<div class="kit-scroll" tabindex="0" role="region" aria-label="${say('Tabela')}"><table class="kit-table"><thead><tr>${[t('Miejsce'), t('Drużyna'), t('Mecze'), t('Wygrane'), t('Remisy'), t('Porażki'), t('Bramki'), t('Punkty')].map((label) => `<th scope="col">${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>${rows.map((row, index) => `<tr${row.name === String(values.cl_own ?? '').trim() ? ' class="is-own"' : ''}><td>${index + 1}</td><th scope="row">${escapeHtml(row.name)}</th><td>${row.games}</td><td>${row.won}</td><td>${row.drawn}</td><td>${row.lost}</td><td>${row.scored}:${row.conceded}</td><td><b>${row.points}</b></td></tr>`).join('')}</tbody></table></div>`
        : `<p>${say('Tabela pojawi się po pierwszych wynikach.')}</p>`;
    };
    around(api, TEAM, async (post, values) => ({
      before: await facts(TEAMS.slice(0, 3), values),
      after: `${Array.isArray(values.cl_players) && values.cl_players.length ? `<h2>${say('Skład')}</h2><ul class="kit-cards">${(await Promise.all(values.cl_players.map(async (row: any) => (row?.name ? `<li>${Number(row.photo) ? await imageTag(Number(row.photo), { size: 'medium', sizes: '240px', alt: '' }) : ''}<p>${row.number ? `<b>${escapeHtml(row.number)}</b> ` : ''}${escapeHtml(row.name)}${row.role ? `<br><small>${escapeHtml(row.role)}</small>` : ''}</p></li>` : '')))).join('')}</ul>` : ''}<h2>${say('Najbliższe mecze')}</h2>${await games(post.id, 'coming', 5)}<h2>${say('Ostatnie wyniki')}</h2>${await games(post.id, 'results', 5)}`,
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
    around(api, LEAGUE, async (_, values) => ({ before: table(values) }));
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
      render: (attributes) => games(Number(attributes.team) || 0, String(attributes.kind), Math.min(100, Number(attributes.count) || 10)),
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
        return league?.type === LEAGUE && league.status === 'publish'
          ? table(await meta(league.id))
          : `<p>${say('Wybierz tabelę w ustawieniach bloku.')}</p>`;
      },
    });
  },
} satisfies Plugin;
