import { mayRead } from '@/core/closed';
import { all, json, run } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { localFile } from '@/core/file-store';
import { labels, language, mainLanguage, t } from '@/core/i18n';
import { findMedia, mediaUrl, timedUrl, updateMedia, type Media } from '@/core/media';
import type { Plugin, RequestContext } from '@/core/plugins';
import { findPost, formatDate, meta, permalink, setMeta, savePost, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { findUser, type User } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { readFile } from 'node:fs/promises';
import { CATEGORIES, check, coverJpeg, EPISODE, feedUrl, feedXml, personOf, showsOf } from './feed';
import { copiesOf, copyOf, dropCopies, hasTool, makeCopies, posterFile, sendFile } from './film';
import { episodeHtml, findEpisode, listHtml, privateHtml } from './pages';
import { notePlay, playSums } from './plays';
import css from './podcast.css?raw';
import { secondsOf } from './sound';
import { canListen, transcribe } from './speech';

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
  options: ['pc_salt'],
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
    const isOwn = async (post: Post): Promise<boolean> => {
      const visit = currentVisit();
      return !!visit && decodeURI(new URL(siteUrl(await permalink(post))).pathname) === decodeURI(visit.url.pathname);
    };
    api.addFilter(
      'content',
      async (html, post) => (post?.type === EPISODE && !post.password && (await isOwn(post)) ? `${await episodeHtml(post)}${html}` : html),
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
      const id = personOf(key);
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
      return new Response(await feedXml(show, listener, listener ? key : ''), {
        headers: {
          'content-type': 'application/rss+xml; charset=utf-8',
          'cache-control': key ? 'private, no-store' : 'public, max-age=300',
          ...(key ? { 'x-robots-tag': 'noindex' } : {}),
        },
      });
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

    api.addScreen({
      slug: 'shows',
      label: 'Podcasty',
      icon: 'audio',
      capability: 'manage_plugins',
      group: 'content',
      actions: {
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
                .join('')}</ul><p class="muted">${t('Zgłoś ten adres w Spotify for Creators i w Apple Podcasts Connect.')}</p></section>`;
            }),
          )
        ).join('');
        const episodes = await all<Post & { words: string | null }>(
          "SELECT p.*, m.value AS words FROM {posts} p LEFT JOIN {post_meta} m ON m.post_id = p.id AND m.name = 'pc_transcript' WHERE p.type = ? AND p.status <> 'trash' ORDER BY p.id DESC LIMIT 100",
          EPISODE,
        );
        const plays = new Map(sums.episodes.map((row) => [row.id, row]));
        return `${shows.length ? '' : `<div class="panel empty">${t('Dodaj pierwszy podcast w ustawieniach wtyczki.')}<br><a class="button" href="/admin/plugins/podcast">${t('Ustawienia')}</a></div>`}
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
          ${episodes.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Odcinek')}</th><th>${t('Odsłuchania')}</th><th>${t('Ten tydzień')}</th><th>${t('Zapis rozmowy')}</th></tr></thead><tbody>${episodes.map((post) => `<tr><td><a href="/admin/content/${EPISODE}/${post.id}">${escapeHtml(post.title)}</a></td><td class="num">${number(plays.get(post.id)?.plays ?? 0)}</td><td class="num">${number(plays.get(post.id)?.week ?? 0)}</td><td>${json<string>(post.words, '') ? `<span class="status ok">${t('Jest')}</span>` : canListen() ? `<form method="post"><input type="hidden" name="id" value="${post.id}"><button name="_action" value="speech">${t('Zleć')}</button></form>` : `<span class="status off">${t('Brak')}</span>`}</td></tr>`).join('')}</tbody></table></div>` : ''}${checks}
          ${settings().films ? `<form method="post" class="panel"><h2>${t('Filmy')}</h2><p class="muted">${(await hasTool()) ? t('Mniejsze wersje nowych filmów powstają same.') : t('Na serwerze nie ma programu FFmpeg, więc mniejsze wersje nie powstaną.')}</p><div class="form-foot"><button name="_action" value="films">${t('Przygotuj starsze filmy')}</button></div></form>` : ''}`;
      },
    });
    api
      .schedule(
        'plays',
        'Usuwanie starych sum odsłuchań',
        async () =>
          (await run('DELETE FROM {pc_plays} WHERE day < ?', new Date(Date.now() - 3 * 365 * 864e5).toISOString().slice(0, 10))).changes,
      )
      .monthlyOn(4, '04:20');
  },
} satisfies Plugin;
