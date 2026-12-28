import { randomBytes } from 'node:crypto';
import { all, now } from '@/core/db';
import { language, t } from '@/core/i18n';
import { option, setOption } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { formatDate, permalink, terms, type Post } from '@/core/posts';
import { contentTypes, taxonomies } from '@/core/types';
import { can, listUsers } from '@/core/users';
import { escapeHtml as e, safeUrl } from '@/core/util';
import { iso, local, moment } from '../booking/time';
import { money, toCents } from '../shop/money';
import { BAR, barNow, FIRST, frontAt, frontsOf, LOOKS, OPTION, type Bar, type Front, type Look, type Section } from './front';
import { addNote, changeNote, dropNote, findNote, notesOf } from './live';
import { billsFor, PAGE, ratesOf, RATES, type Rate } from './pay';

const zone = (): string => option('timezone');
const read = (form: FormData, name: string, most = 200): string =>
  String(form.get(name) ?? '')
    .trim()
    .slice(0, most);
const field = (id: string, label: string, control: string): string =>
  `<div><label class="label" for="${id}">${e(t(label))}</label>${control}</div>`;
const select = (name: string, label: string, options: [string | number, string][], chosen: string | number): string =>
  `<select name="${name}" id="${name}" aria-label="${e(t(label))}">${options.map(([value, text]) => `<option value="${e(String(value))}"${String(value) === String(chosen) ? ' selected' : ''}>${e(text)}</option>`).join('')}</select>`;
const when = (value: string): string => e(formatDate(value, { dateStyle: 'medium', timeStyle: 'short' }));
const sum = (cents: number): string => e(money(cents, 'PLN', language()));
const kinds = () => contentTypes().filter((type) => type.name !== 'page' && type.supports.includes('editor'));
const readTime = (text: string): string => {
  if (!text) return now();
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(text)) throw new Error('Podaj datę i godzinę.');
  return iso(moment(text, zone()));
};

/* Front page */
const lookName = (look: Look): string =>
  ({ lead: t('Duży tekst'), grid: t('Kafelki'), list: t('Lista ze zdjęciem'), line: t('Same tytuły z godziną') })[look];
async function frontScreen(params: URLSearchParams): Promise<string> {
  const fronts = frontsOf();
  const current = frontAt(now());
  const one = params.has('new') ? null : (fronts.find((front) => front.id === params.get('id')) ?? current);
  const sections = one?.sections ?? current?.sections ?? FIRST;
  const pinned = [...new Set(sections.flatMap((section) => section.pins).filter(Boolean))];
  const names = kinds().map((type) => type.name);
  const recent = await all<Pick<Post, 'id' | 'title' | 'status' | 'published_at'>>(
    `SELECT id, title, status, published_at FROM {posts} WHERE type IN (${names.map(() => '?').join(', ')}) AND status IN ('publish', 'future') ORDER BY published_at DESC LIMIT 150`,
    ...names,
  );
  const missing = pinned.filter((id) => !recent.some((post) => post.id === id));
  const known = [
    ...recent,
    ...(missing.length
      ? await all<Pick<Post, 'id' | 'title' | 'status' | 'published_at'>>(
          `SELECT id, title, status, published_at FROM {posts} WHERE id IN (${missing.map(() => '?').join(', ')})`,
          ...missing,
        )
      : []),
  ];
  const texts: [number, string][] = [
    [0, t('(według zasady)')],
    ...known.map((post): [number, string] => [
      post.id,
      `${post.title}${post.status === 'future' ? ` (${formatDate(post.published_at!, { dateStyle: 'short', timeStyle: 'short' })})` : ''}`,
    ]),
  ];
  const groups: [number, string][] = [
    [0, t('Wszystkie')],
    ...(
      await Promise.all(
        taxonomies()
          .filter((item) => item.hierarchical)
          .map(async (item) => (await terms(item.name, null)).map((term): [number, string] => [term.id, term.name])),
      )
    ).flat(),
  ];
  const at = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const cards = sections
    .map(
      (
        section,
        index,
      ) => `<section class="panel"><div class="panel-head"><h2>${e(section.name || t('Część {number}', { number: index + 1 }))}</h2><div class="inline"><button name="_action" value="up-${index}"${index ? '' : ' disabled'}>${t('W górę')}</button><button class="plain danger" name="_action" value="drop-${index}">${t('Usuń')}</button></div></div>
    <div class="fields rows">${field(`s_${index}_name`, 'Tytuł nad tekstami', `<input id="s_${index}_name" name="s_${index}_name" value="${e(section.name)}" maxlength="100">`)}${field(
      `s_${index}_look`,
      'Wygląd',
      select(
        `s_${index}_look`,
        'Wygląd',
        LOOKS.map((look): [string, string] => [look, lookName(look)]),
        section.look,
      ),
    )}${field(`s_${index}_count`, 'Ile tekstów', `<input id="s_${index}_count" name="s_${index}_count" type="number" min="1" max="40" value="${section.count}">`)}</div>
    <h3>${t('Zasada dla wolnych miejsc')}</h3><div class="inline">${select(
      `s_${index}_type`,
      'Rodzaj',
      [
        ['', t('Wpisy')],
        ...kinds()
          .filter((type) => type.name !== 'post')
          .map((type): [string, string] => [type.name, type.label]),
        ['*', t('Wszystkie rodzaje')],
      ],
      section.type,
    )}${select(`s_${index}_term`, 'Dział', groups, section.term)}${select(
      `s_${index}_order`,
      'Kolejność',
      [
        ['new', t('Najnowsze')],
        ['changed', t('Ostatnio zmienione')],
        ['old', t('Najstarsze')],
      ],
      section.order,
    )}${select(
      `s_${index}_hours`,
      'Z jakiego czasu',
      [
        [0, t('Bez względu na wiek')],
        [6, t('Z 6 godzin')],
        [24, t('Z doby')],
        [72, t('Z 3 dni')],
        [168, t('Z tygodnia')],
        [720, t('Z miesiąca')],
      ],
      section.hours,
    )}</div>
    <h3>${t('Teksty wybrane ręcznie')}</h3><ol class="nr-pins">${Array.from({ length: Math.min(12, section.count) }, (_, place) => `<li>${select(`s_${index}_pin_${place}`, 'Miejsce', texts, section.pins[place] ?? 0)}</li>`).join('')}</ol></section>`,
    )
    .join('');
  const tabs = fronts.length
    ? `<nav class="tabs">${fronts.map((front) => `<a href="?id=${front.id}"${front.id === one?.id ? ' aria-current="page"' : ''}>${front.id === current?.id ? t('Teraz') : when(front.from)}</a>`).join('')}<a href="?new"${one ? '' : ' aria-current="page"'}>${t('Nowy układ')}</a></nav>`
    : '';
  return `${tabs}<p class="muted">${t('Ręcznie wybrany tekst stoi na swoim miejscu, a resztę dobiera zasada. Żaden tekst nie pojawi się dwa razy. Wstaw na stronie głównej blok „Strona główna redakcji”.')}</p>
    <form method="get" action="/" target="_blank" class="inline"><label>${t('Zobacz stronę z chwili')} <input type="datetime-local" name="nr_at" value="${at}T08:00"></label><button>${t('Podgląd')}</button></form>
    <form method="post" data-guard><input type="hidden" name="id" value="${one?.id ?? ''}"><input type="hidden" name="count" value="${sections.length}">${cards}<section class="panel"><div class="fields rows">${field('from', 'Obowiązuje od', `<input id="from" name="from" type="datetime-local" value="${one && one.id !== current?.id ? local(one.from, zone()) : ''}">`)}</div><p class="muted">${t('Puste: od zaraz. Układ z przyszłą datą włączy się sam.')}</p><div class="form-foot"><button class="primary" name="_action" value="save">${t('Zapisz układ')}</button><button name="_action" value="add">${t('Dodaj część')}</button>${one && fronts.length > 1 ? `<button class="danger" name="_action" value="remove" data-confirm-text="${e(t('Usunąć ten układ?'))}">${t('Usuń układ')}</button>` : ''}</div></section></form><style>.nr-pins{display:grid;gap:8px;margin:0;padding-inline-start:22px}.nr-pins select{width:100%}</style>`;
}
function readSections(form: FormData): Section[] {
  return Array.from({ length: Math.min(40, Number(form.get('count')) || 0) }, (_, index): Section => {
    const get = (name: string): string => read(form, `s_${index}_${name}`, 100);
    const count = Math.min(40, Math.max(1, Number(get('count')) || 1));
    return {
      name: get('name'),
      look: LOOKS.includes(get('look') as Look) ? (get('look') as Look) : 'grid',
      count,
      pins: Array.from({ length: Math.min(12, count) }, (__, place) => Number(get(`pin_${place}`)) || 0),
      type: get('type'),
      term: Number(get('term')) || 0,
      order: ['new', 'changed', 'old'].includes(get('order')) ? (get('order') as Section['order']) : 'new',
      hours: Math.max(0, Number(get('hours')) || 0),
    };
  });
}
async function saveFront(form: FormData, by: string, change: (sections: Section[]) => Section[] = (sections) => sections): Promise<string> {
  const sections = change(readSections(form));
  if (!sections.length) throw new Error('Zostaw co najmniej jedną część.');
  const id = read(form, 'id', 20);
  const known = frontsOf().find((front) => front.id === id);
  const from = read(form, 'from', 16) ? readTime(read(form, 'from', 16)) : known && known.from <= now() ? known.from : now();
  const front: Front = { id: known?.id ?? randomBytes(5).toString('hex'), from, by, sections };
  const rest = frontsOf().filter((one) => one.id !== front.id);
  // Old arrangements stay for a look back, but not for ever.
  const past = rest.filter((one) => one.from <= now()).slice(-20);
  await setOption(OPTION, [...past, ...rest.filter((one) => one.from > now()), front]);
  return from > now()
    ? t('Układ zacznie obowiązywać: {date}.', { date: formatDate(from, { dateStyle: 'medium', timeStyle: 'short' }) })
    : 'Układ zapisany.';
}

/* Live reports */
async function liveScreen(params: URLSearchParams): Promise<string> {
  const posts = await all<Post>(
    "SELECT p.* FROM {posts} p JOIN {post_meta} m ON m.post_id = p.id AND m.name = 'nr_live' AND m.value = 'true' WHERE p.status <> 'trash' ORDER BY p.updated_at DESC LIMIT 50",
  );
  if (!posts.length)
    return `<div class="panel empty">${t('Włącz „Relacja na żywo” w polach wpisu, a potem dodawaj tu kolejne minuty.')}</div>`;
  const post = posts.find((item) => item.id === Number(params.get('post'))) ?? posts[0];
  const [notes, edited] = [await notesOf(post.id), params.get('note') ? await findNote(post.id, Number(params.get('note'))) : undefined];
  return `<form method="get" class="inline">${select(
    'post',
    'Relacja',
    posts.map((item): [number, string] => [item.id, item.title]),
    post.id,
  )}<button>${t('Pokaż')}</button> <a class="button" href="${e(await permalink(post))}" target="_blank">${t('Zobacz na stronie')}</a></form>
    <form method="post" class="panel" data-guard><input type="hidden" name="post" value="${post.id}">${edited ? `<input type="hidden" name="note" value="${edited.id}">` : ''}<h2>${edited ? t('Popraw') : t('Co się dzieje?')}</h2><div class="fields"><div><label class="label" for="l_title">${t('Tytuł (nieobowiązkowy)')}</label><input id="l_title" name="title" maxlength="190" value="${e(edited?.title ?? '')}"></div><div><label class="label" for="l_text">${t('Treść')}</label><textarea id="l_text" name="html" rows="5"${edited ? '' : ' autofocus'}>${e(edited ? edited.html.replace(/<\/p>\s*<p>/g, '\n\n').replace(/^<p>|<\/p>$/g, '') : '')}</textarea><small>${t('Pusty wiersz zaczyna akapit. Możesz wkleić HTML ze zdjęciem.')}</small></div><p><label class="check"><input type="checkbox" name="strong" value="1"${edited?.strong ? ' checked' : ''}> ${t('Ważne: pokaż tytuł w skrócie na górze')}</label></p></div><div class="form-foot"><button class="primary" name="_action" value="save">${edited ? t('Zapisz') : t('Opublikuj')}</button>${edited ? `<a class="button" href="?post=${post.id}">${t('Anuluj')}</a>` : ''}</div></form>
    ${notes.length ? `<ul class="plain-list panel">${notes.map((note) => `<li><span><small>${when(note.at)}, ${e(note.author)}</small><br>${note.title ? `<b>${e(note.title)}</b><br>` : ''}${e(note.html.replace(/<[^>]+>/g, ' ').slice(0, 220))}</span><form method="post" class="inline"><input type="hidden" name="post" value="${post.id}"><input type="hidden" name="note" value="${note.id}"><a href="?post=${post.id}&amp;note=${note.id}">${t('Popraw')}</a><button class="plain danger" name="_action" value="drop" data-confirm-text="${e(t('Usunąć ten wpis z relacji?'))}">${t('Usuń')}</button></form></li>`).join('')}</ul>` : ''}`;
}

/* Pay */
const monthOf = (params: URLSearchParams): string =>
  /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('month') ?? '') ? params.get('month')! : local(Date.now(), zone()).slice(0, 7);
async function payScreen(params: URLSearchParams): Promise<string> {
  const month = monthOf(params);
  const bills = await billsFor(month);
  const { usual, people } = ratesOf();
  const writers = (await listUsers()).filter((user) => can(user, 'edit_posts') || bills.some((bill) => bill.id === user.id));
  const kindsOf: [string, string][] = [
    ['page', t('za stronę ({count} znaków)', { count: PAGE })],
    ['thousand', t('za 1000 znaków')],
    ['text', t('za tekst')],
  ];
  const rate = (name: string, value: Rate | undefined, label: string): string =>
    `<tr><td>${e(label)}</td><td><input class="short" name="${name}_amount" inputmode="decimal" value="${value ? value.amount / 100 : ''}" aria-label="${e(t('Stawka: {name}', { name: label }))}"></td><td>${select(`${name}_kind`, 'Za co', kindsOf, value?.kind ?? usual.kind)}</td></tr>`;
  return `<form method="get" class="inline"><label>${t('Miesiąc')} <input type="month" name="month" value="${month}"></label><button>${t('Pokaż')}</button> <a class="button" href="/pressa/newsroom/pay?month=${month}">${t('Pobierz CSV')}</a></form>
    ${bills.length ? bills.map((bill) => `<details class="panel"><summary><b>${e(bill.name)}</b>: ${t('teksty: {count}', { count: bill.lines.length })}, ${bill.signs.toLocaleString(language())} ${t('znaków')}, <b>${sum(bill.fee)}</b></summary><div class="table-wrap"><table class="list"><thead><tr><th>${t('Tekst')}</th><th>${t('Data')}</th><th>${t('Znaki')}</th><th>${t('Kwota')}</th></tr></thead><tbody>${bill.lines.map((line) => `<tr><td><a href="/admin/content/${line.post.type}/${line.post.id}">${e(line.post.title)}</a></td><td class="num">${when(line.post.published_at!)}</td><td class="num">${line.signs.toLocaleString(language())}</td><td class="num">${sum(line.fee)}${line.own ? `<br><small>${t('ustalona')}</small>` : ''}</td></tr>`).join('')}</tbody></table></div></details>`).join('') : `<div class="panel empty">${t('W tym miesiącu nic nie opublikowano.')}</div>`}
    <form method="post" class="panel"><h2>${t('Stawki')}</h2><p class="muted">${t('Kwoty brutto w złotych. Osoba bez własnej stawki ma zwykłą. Kwotę za jeden tekst wpiszesz w jego polach.')}</p><div class="table-wrap"><table class="list"><thead><tr><th>${t('Kto')}</th><th>${t('Stawka')}</th><th>${t('Za co')}</th></tr></thead><tbody>${rate('usual', usual, t('Zwykła stawka'))}${writers.map((user) => rate(`u${user.id}`, people[user.id], user.name)).join('')}</tbody></table></div><div class="form-foot"><button class="primary" name="_action" value="save">${t('Zapisz stawki')}</button></div></form>`;
}
async function printScreen(params: URLSearchParams): Promise<string> {
  const names = kinds().map((type) => type.name);
  const days = Math.min(365, Math.max(1, Number(params.get('days')) || 7));
  const posts = await all<Post>(
    `SELECT * FROM {posts} WHERE type IN (${names.map(() => '?').join(', ')}) AND status = 'publish' AND password IS NULL AND published_at >= ? ORDER BY published_at DESC LIMIT 200`,
    ...names,
    new Date(Date.now() - days * 864e5).toISOString(),
  );
  return `<form method="get" class="inline"><label>${t('Teksty z ostatnich dni')} <input class="short" type="number" name="days" min="1" max="365" value="${days}"></label><button>${t('Pokaż')}</button></form>
    <form method="get" action="/pressa/newsroom/issue" class="panel"><div class="fields rows">${field('i_title', 'Tytuł wydania', `<input id="i_title" name="title" required maxlength="100" value="${e(option('site_title'))}">`)}${field('i_about', 'Podtytuł', `<input id="i_about" name="about" maxlength="200" value="${e(formatDate(now(), { dateStyle: 'long' }))}">`)}${field(
      'i_columns',
      'Kolumny',
      select(
        'columns',
        'Kolumny',
        [
          [1, '1'],
          [2, '2'],
          [3, '3'],
        ],
        2,
      ),
    )}</div>${posts.length ? `<div class="table-wrap"><table class="list"><thead><tr><th class="check"><input type="checkbox" data-check-all aria-label="${t('Zaznacz wszystkie')}"></th><th>${t('Tekst')}</th><th>${t('Miejsce')}</th><th>${t('Data')}</th></tr></thead><tbody>${posts.map((post) => `<tr><td class="check"><input type="checkbox" name="post" value="${post.id}" aria-label="${e(t('Zaznacz: {title}', { title: post.title }))}"></td><td>${e(post.title)}</td><td><input class="short" type="number" min="1" max="200" name="place_${post.id}" aria-label="${e(t('Miejsce: {title}', { title: post.title }))}"></td><td class="num">${when(post.published_at!)}</td></tr>`).join('')}</tbody></table></div>` : `<p>${t('W tym czasie nic nie opublikowano.')}</p>`}<div class="form-foot"><button class="primary">${t('Pobierz PDF')}</button></div></form>`;
}
export function addScreens(api: PluginApi): void {
  const steps = Object.fromEntries(
    Array.from({ length: 40 }, (_, index) => [
      [
        `up-${index}`,
        (form: FormData, { user }: { user: { name: string } }) =>
          saveFront(form, user.name, (sections) => {
            const next = [...sections];
            if (index) [next[index - 1], next[index]] = [next[index], next[index - 1]];
            return next.filter(Boolean);
          }),
      ],
      [
        `drop-${index}`,
        (form: FormData, { user }: { user: { name: string } }) =>
          saveFront(form, user.name, (sections) => sections.filter((_section, place) => place !== index)),
      ],
    ]).flat(),
  );
  api.addScreen({
    slug: 'front',
    label: 'Strona główna redakcji',
    icon: 'layout',
    capability: 'newsroom',
    group: 'content',
    render: ({ params }) => frontScreen(params),
    actions: {
      ...steps,
      save: (form, { user }) => saveFront(form, user.name),
      add: (form, { user }) =>
        saveFront(form, user.name, (sections) => [
          ...sections,
          { name: '', look: 'grid', count: 3, pins: [], type: '', term: 0, order: 'new', hours: 0 },
        ]),
      remove: async (form) => {
        if (frontsOf().length < 2) throw new Error('Zostaw co najmniej jeden układ.');
        await setOption(
          OPTION,
          frontsOf().filter((front) => front.id !== read(form, 'id', 20)),
        );
        return 'Układ usunięty.';
      },
    },
  });
  api.addScreen({
    slug: 'bar',
    label: 'Pilna wiadomość',
    icon: 'bell',
    capability: 'newsroom',
    group: 'content',
    render: () => {
      const bar = barNow();
      return `<form method="post" class="panel"><div class="fields rows">${field('b_text', 'Treść', `<input id="b_text" name="text" maxlength="200" required value="${e(bar?.text ?? '')}">`)}${field('b_url', 'Dokąd prowadzi', `<input id="b_url" name="url" value="${e(bar?.url ?? '')}" placeholder="/moj-tekst/">`)}${field('b_until', 'Pokazuj do', `<input id="b_until" name="until" type="datetime-local" value="${bar?.until ? local(bar.until, zone()) : local(Date.now() + 6 * 36e5, zone())}">`)}</div><p><label class="check"><input type="checkbox" name="loud" value="1"${bar?.loud ? ' checked' : ''}> ${t('Ostrzeżenie: czerwony pasek')}</label></p><div class="form-foot"><button class="primary" name="_action" value="save">${t('Pokaż na stronie')}</button>${bar ? `<button name="_action" value="hide" formnovalidate>${t('Zdejmij')}</button>` : ''}</div></form>`;
    },
    actions: {
      save: async (form) => {
        const text = read(form, 'text');
        if (!text) throw new Error('Napisz treść.');
        const until = readTime(read(form, 'until', 16));
        if (read(form, 'until', 16) && until <= now()) throw new Error('Ta chwila już minęła.');
        await setOption(BAR, {
          text,
          url: safeUrl(read(form, 'url', 500)),
          until: read(form, 'until', 16) ? until : '',
          loud: form.has('loud'),
        } satisfies Bar);
        return 'Wiadomość jest na stronie.';
      },
      hide: async () => {
        await setOption(BAR, null);
        return 'Wiadomość zdjęta.';
      },
    },
  });
  api.addScreen({
    slug: 'live',
    label: 'Relacje na żywo',
    icon: 'timer',
    capability: 'newsroom',
    group: 'content',
    render: ({ params }) => liveScreen(params),
    actions: {
      save: async (form, { user }) => {
        const [post, text] = [Number(form.get('post')), read(form, 'html', 50_000)];
        const html = /<(p|h\d|ul|ol|img|figure|blockquote|iframe)\b/i.test(text)
          ? text
          : text
              .split(/\n\s*\n/)
              .filter((part) => part.trim())
              .map((part) => `<p>${part.trim().replace(/\n/g, '<br>')}</p>`)
              .join('');
        const note = { title: read(form, 'title', 190), html, strong: form.has('strong') };
        if (form.get('note')) {
          await changeNote(post, Number(form.get('note')), note);
          return 'Poprawione.';
        }
        await addNote(post, { ...note, author: user.name });
        return 'Opublikowane.';
      },
      drop: async (form) => {
        await dropNote(Number(form.get('post')), Number(form.get('note')));
        return 'Usunięte.';
      },
    },
  });
  api.addScreen({
    slug: 'pay',
    label: 'Wierszówki',
    icon: 'gauge',
    capability: 'newsroom_pay',
    group: 'content',
    render: ({ params }) => payScreen(params),
    actions: {
      save: async (form) => {
        const rate = (name: string): Rate | null => {
          const amount = toCents(read(form, `${name}_amount`, 14));
          const kind = read(form, `${name}_kind`, 10);
          return amount === null || !read(form, `${name}_amount`, 14)
            ? null
            : { amount, kind: ['page', 'text', 'thousand'].includes(kind) ? (kind as Rate['kind']) : 'page' };
        };
        const people: Record<string, Rate> = {};
        for (const name of form.keys()) {
          const id = /^u(\d+)_amount$/.exec(name)?.[1];
          const own = id ? rate(`u${id}`) : null;
          if (id && own) people[id] = own;
        }
        await setOption(RATES, { usual: rate('usual') ?? { kind: 'page', amount: 0 }, people });
        return 'Stawki zapisane.';
      },
    },
  });
  api.addScreen({
    slug: 'print',
    label: 'Wydanie do druku',
    icon: 'file',
    capability: 'newsroom',
    group: 'content',
    render: ({ params }) => printScreen(params),
  });
}
