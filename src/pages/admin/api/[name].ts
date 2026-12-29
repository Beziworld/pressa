import { addDevice, devicesOf, pushTo } from '@/core/push';
import { renderSVG } from 'uqr';
import { phoneLook } from '@/core/look-phone';
import { siteUrl } from '@/core/render';
import type { APIRoute } from 'astro';
import { readFields } from '@/core/fields';
import { folderExists } from '@/core/folders';
import { locate } from '@/core/geocode';
import { mainLanguage, t } from '@/core/i18n';
import { dismissNotice } from '@/core/notices';
import { findMedia, findTwin, listMedia, mediaUrl, rendition, storeFile, type Media } from '@/core/media';
import { setOption } from '@/core/options';
import { blockTypes, renderBlock } from '@/core/blocks';
import { library, readyPages } from '@/core/library';
import { exportActivity, record } from '@/core/activity';
import { shareEntry, shareItems, stopSharing } from '@/core/share';
import { beHere, isPlace, keepDraft, leave } from '@/core/editing';
import { findAnything, openCommands } from '@/admin/find';
import { noteItems } from '@/admin/note-items';
import { addNote, assignNote, deleteNote, listNotes, markNote, marksOf, notesMark, resolveNote, returnPost, type Note } from '@/core/notes';
import { findPost, formatDate, permalink, queryPosts, savePost, termLink, terms, type Post } from '@/core/posts';
import { findTheme, activeTheme, optionFields } from '@/core/themes';
import { plainPattern, visiblePattern } from '@/core/patterns';
import { slotsOf } from '@/core/slots';
import { contentType, contentTypes, PATTERN, taxonomies } from '@/core/types';
import { describeImage, outline, REWRITES, rewrite, suggestMeta, summarise, type Rewrite } from '@/core/ai';
import { addPart, received, takeWhole } from '@/core/upload-parts';
import { readFile } from 'node:fs/promises';
import { phraseUsers, suggestLinks } from '@/core/seo/links';
import { allows, canCreate, canEdit, isWriter } from '@/core/access';
import { giveAccess, hasShared, isDocRole, levelOf, reaches, takeAccess } from '@/core/doc-access';
import { peopleItems, personFor } from '@/admin/share-people';
import { checkTexts } from '@/core/spelling';
import { can } from '@/core/users';
import { forVisitors, parseForm } from '@/core/util';

const mediaItem = (media: Media) => ({
  id: media.id,
  label: media.alt || media.title || media.name,
  url: mediaUrl(media, 'large'),
  image: media.mime.startsWith('image/') ? mediaUrl(media, 'thumbnail') : '',
});
const refuse = (error: string, status = 403): Response => Response.json({ error: t(error) }, { status });

/** Lists for the picker dialog. */
export const GET: APIRoute = async ({ params, url, locals }) => {
  if (params.name === 'activity') {
    if (!can(locals.user, 'view_activity')) return refuse('Brak uprawnień.');
    const lines = exportActivity();
    const body = new ReadableStream<Uint8Array>({
      pull: async (out) => {
        const { value, done } = await lines.next();
        if (done) out.close();
        else out.enqueue(new TextEncoder().encode(value));
      },
    });
    return new Response(body, {
      headers: {
        'Content-Type': 'application/jsonl; charset=utf-8',
        'Content-Disposition': `attachment; filename="activity-${new Date().toISOString().slice(0, 10)}.jsonl"`,
        'Cache-Control': 'private, no-store',
      },
    });
  }
  // People who only look after settings search as well, each within what they may open.
  if (!isWriter(locals.user) && params.name !== 'find') return refuse('Brak uprawnień.');
  const search = url.searchParams.get('q') ?? '';
  const kind = url.searchParams.get('kind') ?? '';
  const folder = url.searchParams.get('folder') ?? '';
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  if (params.name === 'locate') {
    try {
      const spot = await locate(search);
      return spot ? Response.json(spot) : refuse('Nie znaleźliśmy tego miejsca.', 404);
    } catch (error) {
      return refuse((error as Error).message, 502);
    }
  }
  if (params.name === 'media') {
    const result = await listMedia({ search, kind, page, ...(folder ? { folder: Number(folder) || null } : {}) });
    return Response.json({ items: result.items.map(mediaItem), pages: result.pages });
  }
  // Names of files and entries that a block keeps as numbers.
  if (params.name === 'chosen') {
    const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').map(Number))].filter((id) => id > 0).slice(0, 100);
    if (kind === 'media') {
      const files = await Promise.all(ids.map((id) => findMedia(id)));
      return Response.json({ items: files.flatMap((media) => (media ? [mediaItem(media)] : [])) });
    }
    const posts = (await Promise.all(ids.map((id) => findPost(id)))).filter(
      (post): post is Post =>
        !!post && !!contentType(post.type) && post.status !== 'trash' && (post.status === 'publish' || canEdit(locals.user, post)),
    );
    return Response.json({ items: posts.map((post) => ({ id: post.id, label: post.title || t('(bez tytułu)') })) });
  }
  if (params.name === 'part' && (can(locals.user, 'upload') || can(locals.user, 'manage_options')))
    try {
      return Response.json({ size: received(locals.user!.id, url.searchParams.get('id') ?? '') });
    } catch (error) {
      return refuse((error as Error).message, 422);
    }
  if (params.name === 'find') {
    const open = Number(url.searchParams.get('on')) || null;
    return Response.json({
      items: search ? await findAnything(search, locals.user!, locals.address, open) : await openCommands(locals.user!, open),
    });
  }
  if (params.name === 'library') {
    // A section made of a block that is not on this site would be empty.
    const known = new Set(blockTypes().map((block) => block.name));
    const sections = library().filter((item) => [...item.html.matchAll(/data-block="([\w-]+)"/g)].every(([, name]) => known.has(name)));
    return Response.json({ sections, pages: readyPages() });
  }
  if (params.name === 'posts') {
    // Patterns are offered to everybody who writes, but only finished ones.
    if (kind === PATTERN) {
      const found = await queryPosts({ type: PATTERN, language: null, open: true, search, page, perPage: 20, order: 'title' });
      return Response.json({
        items: found.posts.map((post) => ({
          id: post.id,
          type: post.type,
          link: '',
          label: post.title || t('(bez tytułu)'),
          detail: t('Wzór'),
        })),
        pages: found.pages,
      });
    }
    const result = await queryPosts({
      type: contentType(kind) ? kind : contentTypes().map((type) => type.name),
      status: contentTypes().every((type) => allows(locals.user, 'others', type.name))
        ? ['publish', 'draft', 'pending', 'revise', 'future', 'private']
        : 'publish',
      search,
      page,
      perPage: 30,
      order: 'updated',
    });
    const titled = (post: { title: string }): number => Number(!post.title.toLowerCase().includes(search.toLowerCase()));
    result.posts.sort((a, b) => titled(a) - titled(b));
    return Response.json({
      items: await Promise.all(
        result.posts.map(async (post) => ({
          id: post.id,
          type: post.type,
          link: await permalink(post),
          label: post.title || t('(bez tytułu)'),
          detail: `${contentType(post.type)?.singular}, ${formatDate(post.published_at ?? post.updated_at, { dateStyle: 'short' })}`,
        })),
      ),
      pages: result.pages,
    });
  }
  if (params.name === 'terms') {
    // Categories and tags a link may lead to; the address is the public one, so there is nothing to check per person.
    const words = search.trim().toLowerCase();
    if (words.length < 2) return Response.json({ items: [] });
    const lists = await Promise.all(
      taxonomies().map(async (item) => (await terms(item.name, null)).map((term) => ({ term, detail: t(item.singular) }))),
    );
    const found = lists.flat().filter(({ term }) => term.name.toLowerCase().includes(words));
    return Response.json({
      items: found.slice(0, 20).map(({ term, detail }) => ({ id: term.id, label: term.name, detail, link: termLink(term) })),
    });
  }
  if (params.name === 'patterns') {
    const code = url.searchParams.get('language') || undefined;
    const id = Number(url.searchParams.get('id'));
    const item = async (post: Post) => ({ id: post.id, label: post.title || t('(bez tytułu)'), html: await plainPattern(post, code) });
    if (id) {
      const post = await visiblePattern(id, code);
      return Response.json({
        items: post ? [{ ...(await item(post)), slots: slotsOf(forVisitors(post.content)) }] : [],
        pages: 1,
      });
    }
    const result = await queryPosts({ type: PATTERN, language: null, open: true, perPage: 20, page, order: 'title', search });
    return Response.json({ items: await Promise.all(result.posts.map(item)), pages: result.pages });
  }
  return refuse('Nie znaleziono.', 404);
};

export const POST: APIRoute = async ({ params, request, locals }) => {
  const form = await request.formData();
  if (params.name === 'media') {
    if (!can(locals.user, 'upload')) return refuse('Nie masz prawa dodawać plików.');
    const file = form.get('file');
    const folder = Number(form.get('folder')) || null;
    if (!(file instanceof File)) return refuse('Nie wybrano pliku.', 422);
    try {
      const content = Buffer.from(await file.arrayBuffer());
      // The same picture added again is the one that is already here.
      return Response.json(
        mediaItem(
          (await findTwin(file.name, content)) ??
            (await storeFile(file.name, content, locals.user!.id, { folder_id: (await folderExists(folder)) ? folder : null })),
        ),
      );
    } catch (error) {
      return refuse(t((error as Error).message), 422);
    }
  }
  if (params.name === 'part') {
    // A file for a form of the panel waits on the disk until the form comes; the form itself checks who may send it.
    const handed = form.get('handed') === '1' && can(locals.user, 'manage_options');
    if (!handed && !can(locals.user, 'upload')) return refuse('Nie masz prawa dodawać plików.');
    const [part, id, total] = [form.get('part'), String(form.get('id') ?? ''), Number(form.get('total'))];
    const folder = Number(form.get('folder')) || null;
    if (!(part instanceof File)) return refuse('Nie wybrano pliku.', 422);
    try {
      const size = addPart(
        locals.user!.id,
        id,
        Number(form.get('start')),
        Buffer.from(await part.arrayBuffer()),
        total,
        handed ? 100 * 1024 : undefined,
      );
      if (size < total || handed) return Response.json(size < total ? { size } : { handed: id });
      const [name, content] = [String(form.get('name') ?? ''), await takeWhole(locals.user!.id, id)];
      return Response.json(
        mediaItem(
          (await findTwin(name, content)) ??
            (await storeFile(name, content, locals.user!.id, { folder_id: (await folderExists(folder)) ? folder : null })),
        ),
      );
    } catch (error) {
      return refuse(t((error as Error).message), 422);
    }
  }
  if (params.name === 'describe') {
    if (!can(locals.user, 'use_ai')) return refuse('Brak uprawnień.');
    const media = await findMedia(Number(form.get('id')));
    if (!media?.mime.startsWith('image/') || media.mime === 'image/svg+xml') return refuse('Tego pliku nie da się opisać.', 422);
    try {
      const small = await rendition(media, 'large');
      return Response.json({
        alt: await describeImage(
          { type: 'image/webp', data: (await readFile(small!)).toString('base64') },
          { name: media.title || media.name, language: mainLanguage() },
          locals.user!,
        ),
      });
    } catch (error) {
      return refuse(t((error as Error).message), 422);
    }
  }
  if (params.name === 'writing') {
    const user = locals.user!;
    if (!can(user, 'use_ai')) return refuse('Brak uprawnień.');
    const post = Number(form.get('post')) ? await findPost(Number(form.get('post'))) : undefined;
    if (post ? !canEdit(user, post) : !canCreate(user, String(form.get('type') ?? ''))) return refuse('Brak uprawnień.');
    const [title, language, html, what] = ['title', 'language', 'html', 'what'].map((name) => String(form.get(name) ?? ''));
    const entry = { title: title.slice(0, 300), language: language || mainLanguage() };
    try {
      if (what === 'summary') return Response.json({ text: await summarise({ ...entry, html: html.slice(0, 500_000) }, user) });
      if (what === 'outline') return Response.json({ parts: await outline({ ...entry, about: String(form.get('about') ?? '') }, user) });
      if (Object.hasOwn(REWRITES, what))
        return Response.json({ html: await rewrite(html.slice(0, 100_000), what as Rewrite, entry, user) });
    } catch (error) {
      return refuse((error as Error).message, 422);
    }
    return refuse('Brak uprawnień.');
  }
  if (params.name === 'seo') {
    const user = locals.user!;
    const type = String(form.get('type') ?? '');
    const id = Number(form.get('post')) || 0;
    const post = id ? await findPost(id) : undefined;
    if (post ? !canEdit(user, post) : !canCreate(user, type)) return refuse('Brak uprawnień.');
    const language = String(form.get('language') ?? '');
    const html = String(form.get('html') ?? '').slice(0, 500_000);
    const phrase = String(form.get('phrase') ?? '').slice(0, 200);
    try {
      if (form.get('action') === 'used') return Response.json({ items: await phraseUsers(phrase, id, user) });
      if (form.get('action') === 'links') return Response.json({ items: await suggestLinks({ id, language }, html) });
      if (form.get('action') === 'suggest' && can(user, 'use_ai'))
        return Response.json({
          ideas: await suggestMeta({ title: String(form.get('title') ?? '').slice(0, 300), html, phrase, language }, user),
        });
    } catch (error) {
      return refuse((error as Error).message, 422);
    }
    return refuse('Brak uprawnień.');
  }
  if (params.name === 'notes') {
    const user = locals.user!;
    const post = await findPost(Number(form.get('post')));
    const level = post && post.status !== 'trash' ? await levelOf(user, post) : null;
    const action = String(form.get('action'));
    if (!post || !level || !(reaches(level, 'comment') || action === 'list')) return refuse('Nie masz uprawnień do tej operacji.');
    const id = Number(form.get('id'));
    const text = String(form.get('text') ?? '');
    const answer = async (notes: Note[], more: object = {}): Promise<Response> =>
      Response.json({ notes: noteItems(notes, user, await marksOf(post.id)), ...more });
    try {
      switch (action) {
        case 'add': {
          const list = await addNote(post, user, text, Number(form.get('parent')) || null, {
            quote: String(form.get('quote') ?? ''),
            assign: Number(form.get('assign')) || null,
            suggestion: String(form.get('suggestion') ?? ''),
          });
          return answer(list, { added: list.added });
        }
        case 'list':
          return answer(await listNotes(post.id));
        case 'return':
          await returnPost(post, user, text);
          return Response.json({ ok: true });
        case 'resolve':
        case 'reopen':
          return answer(await resolveNote(post, id, action === 'resolve'));
        case 'mark':
          return answer(await markNote(post, id, user, text));
        case 'assign':
          return answer(await assignNote(post, id, user, Number(form.get('person')) || null));
        case 'delete':
          return answer(await deleteNote(post, id, user));
        default:
          return refuse('Nieznana operacja.', 422);
      }
    } catch (error) {
      return refuse(t((error as Error).message), 422);
    }
  }
  if (params.name === 'editing') {
    const user = locals.user!;
    const place = String(form.get('place') ?? '');
    if (!isPlace(place)) return refuse('Nie znaleziono.', 404);
    const [type, name] = place.split('/');
    const post = /^\d+$/.test(name) ? await findPost(Number(name)) : undefined;
    if (/^\d+$/.test(name) && post?.type !== type) return refuse('Nie znaleziono.', 404);
    const level = post && (await levelOf(user, post));
    if (post ? !level : !canCreate(user, type)) return refuse('Brak uprawnień.');
    try {
      const draft = !post || level === 'edit' ? form.get('draft') : null;
      const saved =
        typeof draft === 'string' ? await keepDraft(user, place, post, Number(form.get('version')) || 0, JSON.parse(draft)) : null;
      if (form.get('leave')) {
        if (post) await leave(user, post.id);
        return Response.json({ saved });
      }
      const here = post && (await beHere(user, post, saved !== null));
      return Response.json({
        saved,
        ...(here ? { ...here, at: formatDate(here.at, { timeStyle: 'short' }), notes: await notesMark(post.id) } : {}),
      });
    } catch (error) {
      return refuse(error instanceof SyntaxError ? 'Nieprawidłowe dane.' : (error as Error).message, 422);
    }
  }
  if (params.name === 'share') {
    const user = locals.user!;
    const post = await findPost(Number(form.get('post')));
    if (!post || !canEdit(user, post)) return refuse('Nie masz uprawnień do tej operacji.');
    try {
      const id = Number(form.get('id'));
      const action = String(form.get('action'));
      const note = (text: string): Promise<void> => record(user, text, `/admin/content/${post.type}/${post.id}`, locals.address);
      const state = async (more: object = {}): Promise<Response> =>
        Response.json({ links: await shareItems(post.id), people: await peopleItems(post), ...more });
      if (action === 'create') {
        const role = String(form.get('role') ?? 'read');
        const fresh = await shareEntry(user, post, Number(form.get('days')), {
          password: String(form.get('password') ?? ''),
          role: role === 'comment' ? 'comment' : 'read',
        });
        await note(t('Link do podglądu: {title}', { title: post.title }));
        return state({ fresh });
      }
      if (action === 'stop') {
        if (await stopSharing(post.id, id)) await note(t('Wyłączony link do podglądu: {title}', { title: post.title }));
        return state();
      }
      if (action === 'invite') {
        const role = form.get('role');
        if (!isDocRole(role)) return refuse('Nieznana operacja.', 422);
        const person = await personFor(user, String(form.get('person') ?? ''), id);
        await giveAccess(user, post, person, role, String(form.get('note') ?? ''));
        await note(t('Dostęp do „{title}” dla: {name}', { title: post.title, name: person.name }));
        return state();
      }
      if (action === 'remove') {
        await takeAccess(user, post, id);
        await note(t('Koniec dostępu do: {title}', { title: post.title }));
        return state();
      }
      if (action === 'people') return state();
      return refuse('Nieznana operacja.', 422);
    } catch (error) {
      return refuse((error as Error).message, 422);
    }
  }
  // A place of a pattern as ordinary blocks, together with what was written in that place.
  if (params.name === 'pattern-text') {
    const code = String(form.get('language') ?? '') || undefined;
    const post = await visiblePattern(Number(form.get('id')), code);
    if (!post) return refuse('Tego wzoru nie ma w bibliotece.', 404);
    try {
      return Response.json({ html: await plainPattern(post, code, [], JSON.parse(String(form.get('words') ?? '[]')) ?? []) });
    } catch {
      return refuse('Nieprawidłowe dane.', 422);
    }
  }
  if (params.name === 'pattern') {
    const user = locals.user!;
    if (!canCreate(user, PATTERN)) return refuse('Nie masz prawa dodawać wzorów.');
    const title = String(form.get('title') ?? '').trim();
    if (!title) return refuse('Podaj nazwę wzoru.', 422);
    // Whoever may not publish leaves the pattern for somebody who may.
    const saved = await savePost(
      {
        type: PATTERN,
        title,
        content: forVisitors(String(form.get('html') ?? '')),
        status: allows(user, 'publish', PATTERN) ? 'publish' : 'pending',
      },
      undefined,
      user.id,
    );
    await record(user, t('Nowy wzór: {title}', { title: saved.title }), `/admin/content/${PATTERN}/${saved.id}`, locals.address);
    return Response.json({ id: saved.id, ready: saved.status === 'publish' });
  }
  if (params.name === 'keys') {
    let wanted: Record<string, unknown> | null;
    try {
      wanted = JSON.parse(String(form.get('keys') ?? '{}'));
    } catch {
      return refuse('Nieprawidłowe dane.', 422);
    }
    await setOption(
      `prefs_keys_${locals.user!.id}`,
      Object.fromEntries(
        Object.entries(wanted ?? {})
          .filter(
            ([id, combo]) =>
              /^[a-z]{2,20}$/.test(id) && typeof combo === 'string' && /^(Ctrl\+)?(Alt\+)?(Shift\+)?[A-Za-z0-9]{1,20}$/.test(combo),
          )
          .slice(0, 60),
      ),
    );
    return Response.json({ ok: true });
  }
  if (params.name === 'spelling') {
    if (!isWriter(locals.user)) return refuse('Nieznana operacja.');
    try {
      return Response.json({
        hints: await checkTexts(
          (JSON.parse(String(form.get('texts') ?? '[]')) as unknown[]).map(String),
          String(form.get('language') ?? ''),
        ),
      });
    } catch (error) {
      return refuse((error as Error).message, 502);
    }
  }
  if (params.name === 'push') {
    const user = locals.user!;
    try {
      if (form.get('do') === 'add')
        await addDevice(user.id, JSON.parse(String(form.get('device') ?? '{}')), String(form.get('name') ?? ''));
      const devices = await devicesOf(user.id);
      const sent = await Promise.allSettled(
        devices.map((device) =>
          pushTo(device, { title: t('Powiadomienia działają'), body: t('Tak będzie wyglądać wiadomość z panelu.'), url: '/admin' }),
        ),
      );
      return sent.some((item) => item.status === 'fulfilled' && item.value)
        ? Response.json({ text: t('Wysłaliśmy próbne powiadomienie.') })
        : refuse('Usługa powiadomień nie przyjęła wiadomości. Spróbuj ponownie za chwilę.', 502);
    } catch (error) {
      return refuse(error instanceof SyntaxError ? 'Nieprawidłowe dane.' : (error as Error).message, 422);
    }
  }
  if (params.name === 'notice') {
    if (locals.user) await dismissNotice(locals.user, String(form.get('plugin') ?? ''));
    const back = request.headers.get('referer') ?? '';
    return new Response(null, {
      status: 303,
      headers: {
        Location:
          URL.canParse(back) && new URL(back).host === request.headers.get('host')
            ? new URL(back).pathname + new URL(back).search
            : '/admin',
      },
    });
  }
  if (params.name === 'block') {
    if (!isWriter(locals.user) && !(locals.user && (await hasShared(locals.user)))) return refuse('Brak uprawnień.');
    let data = {};
    try {
      data = JSON.parse(String(form.get('data') ?? '{}')) ?? {};
    } catch {
      return refuse('Niepoprawne ustawienia bloku.', 422);
    }
    return new Response(await renderBlock(String(form.get('name') ?? ''), data, null), {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  if (params.name === 'customize') {
    if (!can(locals.user, 'manage_themes')) return refuse('Brak uprawnień.');
    const theme = findTheme(String(form.get('theme') ?? ''));
    if (!theme) return refuse('Nie ma takiego motywu.', 404);
    await setOption(`customize_${locals.user!.id}`, readFields(optionFields(activeTheme(theme.slug)), parseForm(form).options));
    return Response.json({ ok: true });
  }
  if (params.name === 'customize-phone') {
    if (!can(locals.user, 'manage_themes')) return refuse('Brak uprawnień.');
    const theme = findTheme(String(form.get('theme') ?? ''));
    if (!theme) return refuse('Nie ma takiego motywu.', 404);
    await setOption(`customize_${locals.user!.id}`, readFields(optionFields(activeTheme(theme.slug)), parseForm(form).options));
    const url = siteUrl(`/?look=${phoneLook(locals.user!.id, theme.slug)}`);
    return Response.json({ url, code: renderSVG(url, { border: 2 }), local: /^(localhost|127\.|\[::1\])/.test(new URL(url).hostname) });
  }
  return refuse('Nie znaleziono.', 404);
};
