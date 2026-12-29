import { mayRead } from '@/core/closed';
import { all, get, json, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { localFile } from '@/core/file-store';
import { labels, language, mainLanguage, t } from '@/core/i18n';
import { findMedia, mediaUrl, timedUrl, updateMedia, type Media } from '@/core/media';
import type { Plugin, RequestContext } from '@/core/plugins';
import { findPost, formatDate, meta, setMeta, savePost, type Post } from '@/core/posts';
import { findUser, type User } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { jobList } from '@/admin/jobs';
import { option } from '@/core/options';
import { isBusy, listJobs, MORE } from '@/core/queue';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { CATEGORIES, check, coverJpeg, EPISODE, feedUrl, feedXml, MOVES, movesOf, personOf, renewKey, showsOf, type Show } from './feed';
import { copiesOf, copyOf, dropCopies, hasTool, makeCopies, posterFile, sendFile } from './film';
import { episodeHtml, findEpisode, listHtml, privateHtml } from './pages';
import { addShow, fetchFeed, leaveFor, moveEpisodes, saveMove, type Moving } from './move';
import { dayNow, notePlay, playSums } from './plays';
import css from './podcast.css?raw';
import { secondsOf } from './sound';
import { canListen, transcribe } from './speech';
import { addDays } from '../booking/time';
import { isOwnPage } from '../shared/entry';

const go = (to: string): Response => new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'private, no-store' } });
const idIn = (url: URL): number => Number(/\/(\d{1,9})(?:-\d+)?\.\w+$/.exec(url.pathname)?.[1]) || 0;

export default {
  slug: 'podcast',
  name: 'Podcasty i filmy',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Kanał podcastu dla Spotify i Apple, odcinki z rozdziałami i zapisem rozmowy, odcinki dla wspierających oraz filmy w kilku jakościach.',
  needs: { schedule: true, files: true, network: ['*'] },
  options: ['pc_salt', MOVES],
  settings: [
    {
      title: 'Podcasty',
      fields: [
        {
          name: 'shows',
          label: 'Podcasty',
          type: 'repeater',
          button: 'Dodaj podcast',
          max: 20,
          fields: [
            { name: 'name', label: 'Nazwa', type: 'text', required: true },
            {
              name: 'slug',
              label: 'Nazwa w adresie',
              type: 'text',
              required: true,
              placeholder: 'moj-podcast',
              help: 'Małe litery, cyfry i myślniki. Po zgłoszeniu do katalogów już jej nie zmieniaj.',
            },
            { name: 'about', label: 'Opis', type: 'textarea' },
            { name: 'cover', label: 'Okładka', type: 'image', help: 'Kwadrat, od 1400 do 3000 px.' },
            { name: 'author', label: 'Autor', type: 'text', help: 'Pusty: nazwa witryny.' },
            { name: 'email', label: 'E-mail właściciela', type: 'email', help: 'Będzie widoczny w kanale. Spotify wysyła na niego kod.' },
            { name: 'category', label: 'Kategoria', type: 'select', required: true, default: 'Society & Culture', options: CATEGORIES },
            { name: 'language', label: 'Język (kod)', type: 'text', placeholder: 'pl' },
            { name: 'explicit', label: 'Treści dla dorosłych', type: 'toggle' },
            {
              name: 'serial',
              label: 'Odcinki po kolei',
              type: 'toggle',
              help: 'Dla opowieści, których trzeba słuchać od pierwszego odcinka.',
            },
            { name: 'copyright', label: 'Prawa autorskie', type: 'text' },
            { name: 'apple', label: 'Adres w Apple Podcasts', type: 'url' },
            { name: 'spotify', label: 'Adres w Spotify', type: 'url' },
            {
              name: 'other',
              label: 'Inne miejsca',
              type: 'textarea',
              placeholder: 'https://example.com Nazwa',
              help: 'Każde w osobnym wierszu: adres i nazwa.',
            },
          ],
        },
      ],
    },
    {
      title: 'Zapis rozmowy',
      help: 'Usługa zgodna z API OpenAI do rozpoznawania mowy, także własny serwer. Nagranie trafi do niej w całości.',
      fields: [
        { name: 'speech_url', label: 'Adres usługi', type: 'url', placeholder: 'https://api.openai.com/v1' },
        { name: 'speech_key', label: 'Klucz', type: 'secret' },
        { name: 'speech_model', label: 'Model', type: 'text', placeholder: 'whisper-1', help: 'Musi podawać czas wypowiedzi.' },
        { name: 'speech_auto', label: 'Zapisuj każdy nowy odcinek', type: 'toggle' },
      ],
    },
    {
      title: 'Filmy',
      help: 'Z programem FFmpeg na serwerze zrobimy mniejsze wersje filmów z biblioteki i obraz z pierwszej sceny. Bez niego filmy działają jak dotąd.',
      fields: [
        { name: 'films', label: 'Przygotowuj kilka jakości', type: 'toggle' },
        { name: 'ffmpeg', label: 'Ścieżka do FFmpeg', type: 'text', placeholder: 'ffmpeg' },
      ],
    },
  ],
  register(api) {
    const settings = (): Record<string, any> => api.settings();
    api.addType({
      name: EPISODE,
      label: t('Odcinki'),
      singular: t('Odcinek'),
      slug: 'odcinki',
      archive: true,
      supports: ['editor', 'excerpt', 'thumbnail', 'comments', 'revisions'],
      taxonomies: ['tag'],
    });
    api.addPostFields(
      'Odcinek podcastu',
      [
        { name: 'pc_file', label: 'Nagranie', type: 'file', required: true, help: 'MP3 albo M4A.' },
        { name: 'pc_show', label: 'Podcast', type: 'text', help: 'Nazwa w adresie z ustawień. Pusta: pierwszy podcast.' },
        { name: 'pc_season', label: 'Sezon', type: 'number', min: 0, max: 999 },
        { name: 'pc_number', label: 'Numer odcinka', type: 'number', min: 0, max: 99999 },
        {
          name: 'pc_kind',
          label: 'Rodzaj',
          type: 'select',
          required: true,
          default: 'full',
          options: labels({ full: 'Odcinek', trailer: 'Zapowiedź', bonus: 'Dodatek' }),
        },
        { name: 'pc_length', label: 'Długość', type: 'text', placeholder: '42:10', help: 'Pusta: odczytamy ją z pliku.' },
        { name: 'pc_explicit', label: 'Treści dla dorosłych', type: 'toggle' },
        {
          name: 'pc_chapters',
          label: 'Rozdziały',
          type: 'repeater',
          button: 'Dodaj rozdział',
          max: 200,
          fields: [
            { name: 'at', label: 'Od', type: 'text', required: true, placeholder: '12:30' },
            { name: 'title', label: 'Tytuł', type: 'text', required: true },
            { name: 'url', label: 'Odnośnik', type: 'url' },
          ],
        },
        {
          name: 'pc_guests',
          label: 'Goście',
          type: 'repeater',
          button: 'Dodaj osobę',
          max: 30,
          fields: [
            { name: 'name', label: 'Imię i nazwisko', type: 'text', required: true },
            { name: 'role', label: 'Kim jest', type: 'text' },
            { name: 'url', label: 'Strona', type: 'url' },
            { name: 'photo', label: 'Zdjęcie', type: 'image' },
          ],
        },
        {
          name: 'pc_transcript',
          label: 'Zapis rozmowy (WebVTT lub SRT)',
          type: 'textarea',
          help: 'Możesz go zlecić na ekranie „Podcasty”, a potem poprawić tutaj.',
        },
      ],
      { types: [EPISODE] },
    );
    api.addFilter(
      'head',
      (html) =>
        `${html}<style>${css}</style>${showsOf()
          .map(
            (show) =>
              `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(show.name)}" href="${escapeHtml(feedUrl(show))}">`,
          )
          .join('')}`,
    );
    api.addFilter('footer', (html) =>
      showsOf().length
        ? `${html}<div hidden data-plugin="podcast" data-pc-bar data-name="${escapeHtml(t('Odtwarzacz podcastu'))}" data-play="${escapeHtml(t('Odtwórz'))}" data-pause="${escapeHtml(t('Pauza'))}" data-close="${escapeHtml(t('Zamknij'))}"></div>`
        : html,
    );
    api.addFilter(
      'content',
      async (html, post) => (post?.type === EPISODE && (await isOwnPage(post)) ? `${await episodeHtml(post)}${html}` : html),
      50,
    );

    /* Films: smaller copies are offered next to the file from the library */
    const filmsIn = async (html: string): Promise<string> => {
      const names = [...new Set([...html.matchAll(/<video\b[^>]*\ssrc="\/uploads\/([\w./%-]+)"/g)].map((match) => decodeURI(match[1])))];
      if (!names.length || !settings().films) return html;
      const files = new Map(
        (
          await all<Media>(
            `SELECT * FROM {media} WHERE COALESCE(access, '') = '' AND file IN (${names.map(() => '?').join(', ')})`,
            ...names,
          )
        ).map((media) => [media.file, media]),
      );
      return html.replace(
        /<video\b([^>]*)\ssrc="\/uploads\/([\w./%-]+)"([^>]*)>/g,
        (whole, before: string, name: string, after: string) => {
          const media = files.get(decodeURI(name));
          const heights = media ? copiesOf(media.id) : [];
          if (!media || (!heights.length && !posterFile(media.id))) return whole;
          const rest = `${before}${after}`.replace(/\spreload="[^"]*"/, '');
          const poster = !/\sposter=/.test(rest) && posterFile(media.id) ? ` poster="/pressa/podcast/film/${media.id}.jpg"` : '';
          // Without scripts the middle quality plays, which suits most screens and lines.
          const usual = heights.includes(720) ? 720 : heights[0];
          return heights.length
            ? `<video${rest} preload="none"${poster} src="/pressa/podcast/film/${media.id}-${usual}.mp4" data-plugin="podcast" data-label="${escapeHtml(t('Jakość'))}" data-pc-films="${escapeHtml(JSON.stringify(heights.map((height) => ({ height, src: `/pressa/podcast/film/${media.id}-${height}.mp4` }))))}">`
            : `<video${rest} preload="none"${poster} src="/uploads/${name}">`;
        },
      );
    };
    api.addFilter('content', (html) => filmsIn(html), 90);
    api.addRoute('film/*', async ({ request, url }) => {
      const media = await findMedia(idIn(url));
      if (!media || media.access) return errorResponse(404, { request });
      const poster = url.pathname.endsWith('.jpg') ? posterFile(media.id) : null;
      if (poster) return sendFile(poster, 'image/jpeg', request);
      const file = copyOf(media.id, Number(/-(\d+)\.mp4$/.exec(url.pathname)?.[1]));
      return file ? sendFile(file, 'video/mp4', request) : errorResponse(404, { request });
    });
    const isFilm = (media: Media): boolean => /^video\//.test(media.mime) && !media.access;
    const queueFilm = async (media: Media): Promise<void> => {
      if (settings().films && isFilm(media) && (await hasTool()))
        await api.addJob('film', t('Wersje filmu: {name}', { name: media.name }, mainLanguage()), { id: media.id });
    };
    api.handleJob('film', async ({ data, report }) => {
      const media = await findMedia((data as { id: number }).id);
      if (!media || !isFilm(media)) return t('Tego filmu już nie ma.');
      return t('Gotowe wersje: {count}.', { count: await makeCopies(media, report) });
    });
    api.addAction('media.added', queueFilm);
    api.addAction('media.replaced', async (media) => {
      if (/^video\//.test(media.mime)) {
        dropCopies(media.id);
        await queueFilm(media);
      }
    });
    api.addAction('media.deleted', (media) => {
      if (/^video\//.test(media.mime)) dropCopies(media.id);
    });

    /* Episodes */
    const measure = async (post: Post): Promise<void> => {
      if (post.type !== EPISODE) return;
      const fields = await meta(post.id);
      const sound = await findMedia(Number(fields.pc_file) || null);
      if (!sound) return;
      const mark = `${sound.id}:${sound.bytes}`;
      if (fields._pc_measured !== mark) {
        await setMeta(post.id, '_pc_seconds', secondsOf(await readFile(await localFile(sound))));
        await setMeta(post.id, '_pc_measured', mark);
      }
      // An episode for some people is of no use when everybody may open its file.
      if (post.closed && !sound.access)
        await updateMedia(sound.id, { alt: sound.alt, title: sound.title, caption: sound.caption, access: 'link' });
      if (settings().speech_auto && canListen() && !fields.pc_transcript && !fields._pc_asked && post.status !== 'draft') {
        await setMeta(post.id, '_pc_asked', true);
        await api.addJob('speech', t('Zapis rozmowy: {title}', { title: post.title }, mainLanguage()), { id: post.id });
      }
    };
    api.addAction('post.saved', (post) => measure(post).catch((error) => console.error('[podcast]', error.message)));
    api.handleJob('speech', async ({ data, state, report }) => {
      const post = await findPost((data as { id: number }).id);
      const sound = post && (await findMedia(Number((await meta(post.id)).pc_file) || null));
      if (!post || !sound) return t('Tego odcinka już nie ma.');
      const text = await transcribe(sound, post.language || mainLanguage(), state, report);
      // Somebody may have written the text by hand while the service was listening.
      if ((await meta(post.id)).pc_transcript) return t('Odcinek ma już zapis, więc go nie zmieniamy.');
      await savePost({ meta: { pc_transcript: text } }, post.id);
      return t('Zapis gotowy. Przeczytaj go i popraw.');
    });

    /* Addresses for programs */
    const person = async (key: string, user: User | null): Promise<User | null> => {
      const id = await personOf(key);
      const found = id ? await findUser(id) : null;
      return found && !found.disabled ? found : user;
    };
    const episodeFor = async ({
      url,
      user,
    }: RequestContext): Promise<{ found: Awaited<ReturnType<typeof findEpisode>>; open: boolean }> => {
      const found = await findEpisode(idIn(url));
      return { found, open: !!found && (await mayRead(found.post, await person(url.searchParams.get('key') ?? '', user))) };
    };
    api.addRoute('play/*', async (context) => {
      const { found, open } = await episodeFor(context);
      if (!found) return errorResponse(404, { request: context.request });
      if (!open) return errorResponse(403, { request: context.request });
      await notePlay(found.post.id, context.request, context.address).catch((error) => console.error('[podcast]', error.message));
      return go(found.sound.access ? timedUrl(found.sound, new Date(Date.now() + 12 * 36e5)) : mediaUrl(found.sound));
    });
    api.addRoute('feed/*', async ({ request, url }) => {
      const show = showsOf().find((one) => url.pathname.endsWith(`/${one.slug}.xml`));
      const key = url.searchParams.get('key') ?? '';
      const listener = key ? await person(key, null) : null;
      if (!show || (key && !listener)) return errorResponse(404, { request });
      const away = movesOf()[show.slug]?.to;
      // Programs remember a lasting change of address, and people with an address of their own stay here.
      if (away && !key) return new Response(null, { status: 301, headers: { Location: away, 'cache-control': 'public, max-age=300' } });
      const body = await feedXml(show, listener, listener ? key : '');
      const etag = `"${createHash('sha1').update(body).digest('base64url')}"`;
      const headers = {
        etag,
        'cache-control': key ? 'private, no-store' : 'public, max-age=300',
        ...(key ? { 'x-robots-tag': 'noindex' } : {}),
      };
      // A server in front may mark the same body as a weak copy.
      const known = (request.headers.get('if-none-match') ?? '').split(',').map((mark) => mark.trim().replace(/^W\//, ''));
      return known.includes(etag)
        ? new Response(null, { status: 304, headers })
        : new Response(body, { headers: { ...headers, 'content-type': 'application/rss+xml; charset=utf-8' } });
    });
    api.addRoute('key', async ({ request, user, url }) => {
      if (request.method !== 'POST' || !user) return go('/admin/login');
      await renewKey(user.id);
      const from = request.headers.get('referer') ?? '';
      return go(URL.canParse(from) && new URL(from).host === url.host ? new URL(from).pathname : '/');
    });
    api.handleJob('move', async ({ data, state, until, report }) => {
      const given = data as { slug: string; address: string; author: number; status: 'publish' | 'draft' };
      if (!(await moveEpisodes(given, state as Moving, until, report))) return MORE;
      const { made = 0, problems = [] } = state as Moving;
      await api.records.prune('moved', new Date(Date.now() + 1000).toISOString());
      await api.records.add('moved', { ...given, made, problems });
      return t('Przeniesione odcinki: {count}.', { count: made });
    });
    api.addRoute('chapters/*', async (context) => {
      const { found, open } = await episodeFor(context);
      return found && open
        ? Response.json(
            {
              version: '1.2.0',
              chapters: found.chapters.map((chapter) => ({
                startTime: chapter.at,
                title: chapter.title,
                ...(chapter.url ? { url: chapter.url } : {}),
              })),
            },
            { headers: { 'content-type': 'application/json+chapters', 'access-control-allow-origin': '*' } },
          )
        : errorResponse(404, { request: context.request });
    });
    api.addRoute('transcript/*', async (context) => {
      const { found, open } = await episodeFor(context);
      const text = String(found?.fields.pc_transcript ?? '');
      return found && open && text
        ? new Response(/^WEBVTT/.test(text) ? text : `WEBVTT\n\n${text.replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2')}`, {
            headers: { 'content-type': 'text/vtt; charset=utf-8', 'access-control-allow-origin': '*' },
          })
        : errorResponse(404, { request: context.request });
    });
    const covers = new Map<string, Buffer>();
    api.addRoute('cover/*', async ({ request, url }) => {
      const media = await findMedia(idIn(url));
      const used =
        media &&
        (showsOf().some((show) => Number(show.cover) === media.id) ||
          (await all("SELECT 1 AS found FROM {posts} WHERE type = ? AND featured_id = ? AND status = 'publish' LIMIT 1", EPISODE, media.id))
            .length > 0);
      if (!media || !used || !/^image\//.test(media.mime)) return errorResponse(404, { request });
      const name = `${media.id}:${media.bytes}`;
      const body = covers.get(name) ?? (await coverJpeg(media));
      if (covers.size > 8) covers.clear();
      covers.set(name, body);
      return new Response(new Uint8Array(body), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' } });
    });

    const which = { name: 'show', label: 'Podcast', type: 'text' as const, help: 'Nazwa w adresie z ustawień. Pusta: pierwszy podcast.' };
    api.addBlock({
      name: 'podcast-list',
      label: 'Podcast',
      icon: 'audio',
      category: 'dynamic',
      description: 'Okładka, opis i odcinki z odtwarzaczem.',
      keywords: 'audycja odcinki słuchaj',
      fields: [
        which,
        { name: 'count', label: 'Ile odcinków', type: 'number', default: 10, min: 1, max: 200 },
        { name: 'season', label: 'Sezon', type: 'number', default: 0, min: 0, max: 999, help: '0: wszystkie.' },
      ],
      render: ({ show, count, season }) => listHtml(String(show ?? ''), Number(count) || 10, Number(season) || 0),
    });
    api.addBlock({
      name: 'podcast-private',
      label: 'Kanał dla wspierających',
      icon: 'lock',
      category: 'dynamic',
      description: 'Własny adres kanału z odcinkami, do których ktoś ma dostęp.',
      keywords: 'patron premium prywatny rss',
      fields: [which],
      render: ({ show }) => privateHtml(String(show ?? '')),
    });

    const chosen = (form: FormData): Show => {
      const show = showsOf().find((one) => one.slug === form.get('show'));
      if (!show) throw new Error('Nie ma takiego podcastu.');
      return show;
    };
    /** Forms that send a podcast to another place, or keep it here. */
    const awayHtml = (show: Show): string => {
      const move = movesOf()[show.slug] ?? {};
      const hidden = `<input type="hidden" name="show" value="${escapeHtml(show.slug)}">`;
      return `<details${move.to || move.open ? ' open' : ''}><summary>${t('Przenieś do innego miejsca')}</summary>${
        move.to
          ? `<p class="notice warning">${escapeHtml(t('Ten kanał odsyła programy pod adres {address}.', { address: move.to }))}</p><form method="post">${hidden}<div class="form-foot"><button name="_action" value="stay">${t('Zostaw podcast tutaj')}</button></div></form>`
          : `<ol><li>${t('Zdejmij blokadę i podaj adres kanału nowemu dostawcy. Pobierze z niego odcinki.')}</li><li>${t('Wklej tu adres nowego kanału. Sprawdzimy, czy odcinki tam są, i odeślemy tam programy ze słuchaczami.')}</li><li>${t('Nie wyłączaj tej strony jeszcze przez co najmniej cztery tygodnie. Adresy dla wspierających zostają tutaj.')}</li></ol>
          <form method="post">${hidden}<input type="hidden" name="open" value="${move.open ? 0 : 1}"><div class="form-foot"><button name="_action" value="lock">${move.open ? t('Włącz blokadę') : t('Zdejmij blokadę')}</button></div></form>
          <form method="post">${hidden}<div class="fields rows"><div><label class="label" for="pc-to-${show.slug}">${t('Adres nowego kanału')}</label><input id="pc-to-${show.slug}" name="to" type="url" required placeholder="https://example.com/feed.xml"></div></div><div class="form-foot"><button name="_action" value="leave" data-confirm-text="${t('Odesłać programy pod nowy adres?')}" data-busy>${t('Odeślij słuchaczy')}</button></div></form>`
      }</details>`;
    };
    api.addScreen({
      slug: 'shows',
      label: 'Podcasty',
      icon: 'audio',
      capability: 'manage_plugins',
      group: 'content',
      actions: {
        move: async (form, { user }) => {
          const address = String(form.get('address') ?? '').trim();
          if (await isBusy('podcast/move')) throw new Error('Poprzedni podcast jest jeszcze przenoszony.');
          const old = await fetchFeed(address);
          if (old.locked)
            throw new Error(
              'Ten kanał jest zablokowany przed przenoszeniem. Zdejmij blokadę u dotychczasowego dostawcy i spróbuj ponownie.',
            );
          const [limit, largest] = [option('upload_max_mb'), Math.ceil(Math.max(...old.episodes.map((one) => one.bytes)) / 1048576)];
          if (largest > limit)
            throw new Error(
              t(
                'Największe nagranie ma {size} MB, a biblioteka przyjmuje pliki do {limit} MB. Podnieś limit w Ustawieniach, w części Media.',
                {
                  size: largest,
                  limit,
                },
              ),
            );
          const slug = await addShow(old, address, String(form.get('slug') ?? ''), user.id);
          await api.addJob(
            'move',
            t('Przenoszenie podcastu: {name}', { name: old.name }, mainLanguage()),
            { slug, address, author: user.id, status: form.get('status') === 'draft' ? 'draft' : 'publish' },
            user.id,
          );
          return t('Podcast jest w ustawieniach. Odcinki pobieramy w tle: {count}.', { count: old.episodes.length });
        },
        lock: async (form) => {
          const show = chosen(form);
          const open = form.get('open') === '1';
          await saveMove(show.slug, { ...movesOf()[show.slug], open });
          return open ? t('Blokada zdjęta. Nowy dostawca może teraz pobrać ten podcast.') : t('Blokada włączona.');
        },
        leave: async (form) => {
          const absent = await leaveFor(chosen(form), String(form.get('to') ?? '').trim());
          return absent
            ? t('Programy przejdą na nowy adres. Odcinków, których tam brakuje: {count}.', { count: absent })
            : t('Programy przejdą na nowy adres. Nie wyłączaj tej strony jeszcze przez co najmniej cztery tygodnie.');
        },
        stay: async (form) => {
          const show = chosen(form);
          const { to: _, ...move } = movesOf()[show.slug] ?? {};
          await saveMove(show.slug, move);
          return 'Kanał znów działa pod tym adresem.';
        },
        revoke: async (form) => {
          const name = String(form.get('person') ?? '')
            .trim()
            .toLowerCase();
          const person = name
            ? await get('SELECT id, name FROM {users} WHERE LOWER(login) = ? OR LOWER(email) = ?', name, name)
            : undefined;
          if (!person) throw new Error('Nie ma konta o takim loginie ani adresie e-mail.');
          await renewKey(person.id);
          return t('Dotychczasowy adres przestał działać: {name}.', { name: person.name });
        },
        speech: async (form) => {
          const post = await findPost(Number(form.get('id')));
          if (!post || post.type !== EPISODE) throw new Error('Nie ma takiego odcinka.');
          if (!canListen()) throw new Error('Podaj najpierw adres usługi w ustawieniach wtyczki.');
          if ((await meta(post.id)).pc_transcript) throw new Error('Ten odcinek ma już zapis. Usuń go z pól odcinka, jeśli chcesz nowy.');
          await api.addJob('speech', t('Zapis rozmowy: {title}', { title: post.title }, mainLanguage()), { id: post.id });
          return 'Zlecone. Zapis pojawi się w polach odcinka.';
        },
        films: async () => {
          if (!(await hasTool())) throw new Error('Na serwerze nie ma programu FFmpeg.');
          if (!settings().films) throw new Error('Włącz najpierw kilka jakości w ustawieniach wtyczki.');
          const films = (
            await all<Media>(
              "SELECT * FROM {media} WHERE mime LIKE 'video/%' AND COALESCE(access, '') = '' AND trashed_at IS NULL ORDER BY id DESC LIMIT 500",
            )
          ).filter((media) => !copiesOf(media.id).length);
          for (const media of films) await queueFilm(media);
          return t('Zlecone filmy: {count}.', { count: films.length });
        },
      },
      render: async ({ params }) => {
        const shows = showsOf();
        const days = [7, 30, 90, 365].find((count) => count === Number(params.get('days'))) ?? 30;
        const sums = await playSums(days);
        const number = (value: number): string => value.toLocaleString(language());
        const most = Math.max(1, ...sums.days.map((day) => day.plays));
        const checks = (
          await Promise.all(
            shows.map(async (show) => {
              const notes = await check(show);
              const bad = notes.filter((note) => !note.good);
              return `<section class="panel"><h2>${escapeHtml(show.name)}</h2><p><code class="file-name">${escapeHtml(feedUrl(show))}</code></p><p><span class="status ${bad.length ? 'pending' : 'ok'}">${bad.length ? t('Do poprawy: {count}', { count: bad.length }) : t('Gotowy do zgłoszenia')}</span></p><ul class="plain-list">${[
                ...bad,
                ...notes.filter((note) => note.good),
              ]
                .slice(0, 30)
                .map(
                  (note) =>
                    `<li><span>${escapeHtml(note.text)}</span><span class="status ${note.good ? 'ok' : 'bad'}">${note.good ? t('Dobrze') : t('Popraw')}</span></li>`,
                )
                .join(
                  '',
                )}</ul><p class="muted">${t('Zgłoś ten adres w Spotify for Creators i w Apple Podcasts Connect.')}</p>${awayHtml(show)}</section>`;
            }),
          )
        ).join('');
        const episodes = await all<Post & { words: string | null }>(
          "SELECT p.*, m.value AS words FROM {posts} p LEFT JOIN {post_meta} m ON m.post_id = p.id AND m.name = 'pc_transcript' WHERE p.type = ? AND p.status <> 'trash' ORDER BY p.id DESC LIMIT 100",
          EPISODE,
        );
        const plays = new Map(sums.episodes.map((row) => [row.id, row]));
        const moved = (await api.records.list<{ slug: string; made: number; problems: string[] }>('moved', { perPage: 1 }))[0]?.data;
        const jobs = jobList((await listJobs('podcast', 10)).filter((job) => job.kind === 'podcast/move').slice(0, 2));
        const troubles = moved?.problems.length
          ? `<section class="panel"><h2>${t('Nie udało się przenieść')}</h2><ul class="plain-list">${moved.problems.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul><p class="muted">${t('Usuń przyczynę i przenieś ten sam adres jeszcze raz. Pobierzemy tylko brakujące odcinki.')}</p></section>`
          : '';
        const bringing = `<form method="post" class="panel"><h2>${t('Przenieś tu podcast')}</h2><p class="muted">${t('Podaj adres kanału RSS. Pobierzemy opis, okładkę i wszystkie odcinki z nagraniami, a słuchacze nie dostaną ich drugi raz. Przenoś tylko własne podcasty.')}</p><div class="fields rows"><div><label class="label" for="pc-address">${t('Adres kanału RSS')}</label><input id="pc-address" name="address" type="url" required placeholder="https://example.com/feed.xml"></div><div><label class="label" for="pc-slug">${t('Nazwa w adresie')}</label><input id="pc-slug" name="slug" maxlength="50" placeholder="moj-podcast"></div><div><label class="label" for="pc-status">${t('Odcinki będą')}</label><select id="pc-status" name="status"><option value="publish">${t('Opublikowane')}</option><option value="draft">${t('Szkicami')}</option></select></div></div><p class="muted">${t('Gdy wszystko będzie na miejscu, ustaw u dotychczasowego dostawcy przekierowanie 301 na nowy adres i zostaw je na co najmniej cztery tygodnie.')}</p><div class="form-foot"><button name="_action" value="move" data-busy>${t('Przenieś')}</button></div></form>`;
        const closing = shows.length
          ? `<form method="post" class="panel"><h2>${t('Prywatne adresy')}</h2><p class="muted">${t('Gdy adres kanału jednej osoby trafił do innych, unieważnij go. Ta osoba znajdzie nowy na stronie z blokiem „Kanał dla wspierających”.')}</p><div class="fields rows"><div><label class="label" for="pc-person">${t('Login albo e-mail')}</label><input id="pc-person" name="person" required autocomplete="off"></div></div><div class="form-foot"><button name="_action" value="revoke" data-confirm-text="${t('Unieważnić adres tej osoby?')}">${t('Unieważnij')}</button></div></form>`
          : '';
        return `${jobs}${shows.length ? '' : `<div class="panel empty">${t('Dodaj pierwszy podcast w ustawieniach wtyczki.')}<br><a class="button" href="/admin/plugins/podcast">${t('Ustawienia')}</a></div>`}
          <nav class="tabs" aria-label="${t('Okres')}">${[7, 30, 90, 365].map((count) => `<a href="?days=${count}"${count === days ? ' aria-current="page"' : ''}>${t('{count} dni', { count })}</a>`).join('')}</nav>
          <section class="panel"><h2>${t('Odsłuchania: {count}', { count: number(sums.total) })}</h2><p class="muted">${t('Jedna osoba liczy się raz na odcinek i dzień. Nie zapisujemy adresów ani niczego o słuchaczach.')}</p>${
            sums.total
              ? `<svg viewBox="0 0 ${sums.days.length * 10} 80" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(t('Odsłuchania dzień po dniu, najwięcej: {count}', { count: most }))}" style="width:100%;height:90px">${sums.days
                  .map((day, index) => {
                    const tall = Math.round((day.plays / most) * 74);
                    return `<rect x="${index * 10 + 1}" y="${80 - tall}" width="8" height="${tall}" rx="1" fill="var(--accent)"><title>${escapeHtml(`${formatDate(`${day.day}T12:00:00.000Z`, { dateStyle: 'medium' })}: ${number(day.plays)}`)}</title></rect>`;
                  })
                  .join(
                    '',
                  )}</svg><ul class="plain-list">${sums.apps.map((app) => `<li><span>${escapeHtml({ web: t('Przeglądarka'), other: t('Inne programy') }[app.name] ?? app.name)}</span><b>${number(app.plays)}</b></li>`).join('')}</ul>`
              : ''
          }</section>
          ${episodes.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Odcinek')}</th><th>${t('Odsłuchania')}</th><th>${t('Ten tydzień')}</th><th>${t('Zapis rozmowy')}</th></tr></thead><tbody>${episodes.map((post) => `<tr><td><a href="/admin/content/${EPISODE}/${post.id}">${escapeHtml(post.title)}</a></td><td class="num">${number(plays.get(post.id)?.plays ?? 0)}</td><td class="num">${number(plays.get(post.id)?.week ?? 0)}</td><td>${json<string>(post.words, '') ? `<span class="status ok">${t('Jest')}</span>` : canListen() ? `<form method="post"><input type="hidden" name="id" value="${post.id}"><button name="_action" value="speech">${t('Zleć')}</button></form>` : `<span class="status off">${t('Brak')}</span>`}</td></tr>`).join('')}</tbody></table></div>` : ''}${checks}${troubles}${bringing}${closing}
          ${settings().films ? `<form method="post" class="panel"><h2>${t('Filmy')}</h2><p class="muted">${(await hasTool()) ? t('Mniejsze wersje nowych filmów powstają same.') : t('Na serwerze nie ma programu FFmpeg, więc mniejsze wersje nie powstaną.')}</p><div class="form-foot"><button name="_action" value="films">${t('Przygotuj starsze filmy')}</button></div></form>` : ''}`;
      },
    });
    api
      .schedule(
        'plays',
        'Usuwanie starych sum odsłuchań',
        async () => (await run('DELETE FROM {pc_plays} WHERE day < ?', addDays(dayNow(), -3 * 365))).changes,
      )
      .monthlyOn(4, '04:20');
  },
} satisfies Plugin;
