import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { all, get, json, now, run } from '@/core/db';
import { localFile } from '@/core/file-store';
import { language, mainLanguage, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { sendMail } from '@/core/mail';
import { findMedia, timedUrl, type Media } from '@/core/media';
import { option } from '@/core/options';
import type { Plugin } from '@/core/plugins';
import { findPost, formatDate, meta, permalink, type Post } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { money, toCents } from '../shop/money';
import { go, isDay, reader, say, styled, today } from '../shared/entry';
import { zipOf } from '../shared/zip-stream';

const PROOF = 'proof';
const FIELDS: Field[] = [
  { name: 'pf_photos', label: 'Zdjęcia', type: 'gallery', required: true },
  { name: 'pf_client', label: 'Klient', type: 'text', inner: true },
  { name: 'pf_mail', label: 'E-mail klienta', type: 'email', inner: true },
  { name: 'pf_limit', label: 'Ile zdjęć w cenie', type: 'number', min: 0, max: 5000, default: 0, help: '0: bez limitu.' },
  { name: 'pf_extra', label: 'Cena dodatkowego zdjęcia (zł)', type: 'text' },
  { name: 'pf_until', label: 'Galeria czynna do', type: 'date' },
  { name: 'pf_take', label: 'Klient może pobrać pliki', type: 'toggle' },
  {
    name: 'pf_close',
    label: 'Chroń pliki zdjęć',
    type: 'toggle',
    default: true,
    help: 'Pliki otworzy tylko ta galeria. Wyłącz, jeśli używasz tych samych zdjęć także gdzie indziej na stronie.',
  },
];
export interface Pick {
  chosen: number[];
  notes: Record<string, string>;
  name: string;
  message: string;
}
const EMPTY: Pick = { chosen: [], notes: {}, name: '', message: '' };
const idsOf = (values: Record<string, any>): number[] => [
  ...new Set(
    [values.pf_photos ?? []]
      .flat()
      .flatMap((item) => String(item).split(','))
      .map(Number)
      .filter(Boolean),
  ),
];
export async function pickOf(post: number): Promise<{ pick: Pick; sent: string | null }> {
  const row = await get('SELECT data, sent_at FROM {pf_picks} WHERE post_id = ?', post);
  return { pick: { ...EMPTY, ...json<Partial<Pick>>(row?.data, {}) }, sent: row?.sent_at ?? null };
}
async function keep(post: number, pick: Pick, sent: string | null): Promise<void> {
  const { changes } = await run(
    'UPDATE {pf_picks} SET data = ?, sent_at = ?, updated_at = ? WHERE post_id = ?',
    JSON.stringify(pick),
    sent,
    now(),
    post,
  );
  if (!changes)
    await run('INSERT INTO {pf_picks} (post_id, data, sent_at, updated_at) VALUES (?, ?, ?, ?)', post, JSON.stringify(pick), sent, now());
}
/** Only a page that has been opened with the password knows this mark, so nobody else can choose or fetch. */
const markOf = (post: Post): string => sign(`proof:${post.id}:${post.password ?? ''}`);
const nameOf = (media: Media): string => media.name || media.file.split('/').pop()!;

export default {
  slug: 'proofs',
  name: 'Galerie dla klientów',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Zdjęcia pod hasłem, z których klient wybiera do obróbki. Wybór wraca do Ciebie jako lista nazw plików.',
  needs: { mail: true, schedule: true },
  settings: [
    {
      title: 'Galerie dla klientów',
      fields: [{ name: 'notify', label: 'Powiadomienia dla Ciebie', type: 'email', help: 'Puste: adres administratora.' }],
    },
  ],
  register(api) {
    const isOver = (values: Record<string, any>): boolean => isDay(values.pf_until) && values.pf_until < today(option('timezone'));
    api.addType({
      name: PROOF,
      label: t('Galerie klientów'),
      singular: t('Galeria klienta'),
      slug: 'galeria',
      archive: false,
      supports: ['editor', 'revisions'],
      taxonomies: [],
    });
    api.addPostFields('Galeria', FIELDS, { types: [PROOF] });
    styled(
      api,
      '.pf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr));gap:16px;padding:0;list-style:none}.pf-grid figure{margin:0}.pf-grid img{width:100%;aspect-ratio:3/2;object-fit:contain;background:#0001}.pf-grid li{padding:8px;border:2px solid transparent;border-radius:8px}.pf-grid li:has(:checked){border-color:var(--accent,#2145d6)}.pf-grid small{display:block;overflow-wrap:anywhere}.pf-bar{position:sticky;bottom:0;display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:12px;background:var(--bg,#fff);border-top:1px solid var(--line,#d9dde5)}',
    );
    api.addFilter('post.data', (data, previous) => {
      if ((data.type ?? previous?.type) !== PROOF) return data;
      // A gallery of somebody's wedding never opens without a password and never shows up in a search.
      const password = data.password === undefined ? previous?.password : data.password;
      return {
        ...data,
        ...(password ? {} : { password: randomBytes(6).toString('base64url') }),
        meta: { ...data.meta, seo_noindex: true },
      };
    });
    api.addAction('post.saved', async (post) => {
      if (post.type !== PROOF) return;
      const values = await meta(post.id);
      if (values.pf_close === false || values.pf_close === '') return;
      for (const id of idsOf(values)) await run("UPDATE {media} SET access = 'link' WHERE id = ? AND COALESCE(access, '') = ''", id);
    });
    api.addFilter(
      'content',
      async (html, post) => {
        const visit = currentVisit();
        if (
          post?.type !== PROOF ||
          !visit ||
          decodeURI(new URL(siteUrl(await permalink(post))).pathname) !== decodeURI(new URL(siteUrl(visit.url.pathname)).pathname)
        )
          return html;
        const values = await meta(post.id);
        if (isOver(values))
          return `${html}<p class="kit-note">${say('Ta galeria jest już zamknięta. Napisz do nas, jeśli jej potrzebujesz.')}</p>`;
        const { pick, sent } = await pickOf(post.id);
        const until = new Date(Date.now() + 6 * 36e5);
        const photos = (await Promise.all(idsOf(values).map((id) => findMedia(id)))).filter(
          (media): media is Media => !!media?.mime.startsWith('image/'),
        );
        const mark = markOf(post);
        const limit = Number(values.pf_limit) || 0;
        const extra = toCents(values.pf_extra);
        const take = values.pf_take
          ? `<p><a class="kit-button" href="/pressa/proofs/files?id=${post.id}&key=${mark}">${say('Pobierz wszystkie pliki')}</a></p>`
          : '';
        const said =
          visit.url.searchParams.get('stan') === 'wyslane' || sent
            ? `<p class="kit-note" role="status">${say('Wybór jest wysłany. Zdjęć: {count}. Zmiany odblokuje fotograf.', { count: pick.chosen.length })}</p>`
            : '';
        const figure = (media: Media, index: number): string => {
          const full = escapeHtml(timedUrl(media, until));
          return `<li><figure><a href="${full}&amp;size=large" target="_blank" rel="noopener"><img src="${full}&amp;size=medium" alt="${escapeHtml(media.alt || t('Zdjęcie {number}', { number: index + 1 }))}" loading="lazy"></a><figcaption><label class="kit-tick"><input type="checkbox" name="photo" value="${media.id}"${pick.chosen.includes(media.id) ? ' checked' : ''}${sent ? ' disabled' : ''}>${say('Wybieram')}</label><small>${escapeHtml(nameOf(media))}</small><input name="note-${media.id}" value="${escapeHtml(pick.notes[media.id] ?? '')}" maxlength="300" placeholder="${say('Uwaga do zdjęcia')}" aria-label="${say('Uwaga do zdjęcia {name}', { name: nameOf(media) })}"${sent ? ' disabled' : ''}></figcaption></figure></li>`;
        };
        return `${html}${said}${take}<form class="kit-form" method="post" action="/pressa/proofs/pick" data-plugin="proofs" data-limit="${limit}" data-over="${extra === null ? '' : extra}" data-words="${escapeHtml(JSON.stringify({ count: t('Wybrane: {count}'), of: t('Wybrane: {count} z {limit}'), extra: t('Dodatkowe zdjęcia: {count}, dopłata {amount}'), kept: t('Zapisane'), lost: t('Nie zapisano. Sprawdź połączenie.') }))}" data-language="${language()}">
        <p>${limit ? say('W cenie jest {count} zdjęć.', { count: limit }) : say('Zaznacz zdjęcia, które Ci się podobają.')}${limit && extra ? ` ${say('Każde następne: {amount}.', { amount: money(extra, 'PLN', language()) })}` : ''}</p><ul class="pf-grid">${photos.map(figure).join('')}</ul>
        ${sent ? '' : `<div class="kit-two"><label>${say('Imię i nazwisko')}<input name="name" value="${escapeHtml(pick.name)}" maxlength="120" autocomplete="name"></label><label>${say('Wiadomość')}<textarea name="message" rows="2" maxlength="2000">${escapeHtml(pick.message)}</textarea></label></div><input type="hidden" name="id" value="${post.id}"><input type="hidden" name="key" value="${mark}"><div class="pf-bar"><span role="status" data-count></span><button name="do" value="save">${say('Zapisz i wrócę później')}</button><button name="do" value="send">${say('Wyślij wybór')}</button></div>`}</form>`;
      },
      50,
    );
    const opened = async (id: string, key: string): Promise<{ post: Post; values: Record<string, any> } | null> => {
      const post = await findPost(Number(id) || null);
      if (post?.type !== PROOF || post.status !== 'publish' || !signedEquals(`proof:${post.id}:${post.password ?? ''}`, key)) return null;
      const values = await meta(post.id);
      return isOver(values) ? null : { post, values };
    };
    api.addRoute('pick', async ({ request }) => {
      if (request.method !== 'POST') return go('/');
      const form = await request.formData();
      const read = reader(form);
      const found = await opened(read('id'), read('key'));
      if (!found) return new Response(null, { status: 403 });
      const { post, values } = found;
      const script = request.headers.get('accept') === 'application/json';
      const back = await permalink(post);
      if ((await pickOf(post.id)).sent) return script ? Response.json({ sent: true }, { status: 409 }) : go(back);
      const known = new Set(idsOf(values));
      const chosen = [...new Set(form.getAll('photo').map(Number))].filter((id) => known.has(id));
      const notes = Object.fromEntries(
        [...known].flatMap((id) => {
          const text = read(`note-${id}`, 300);
          return text ? [[id, text]] : [];
        }),
      );
      const pick: Pick = { chosen, notes, name: read('name', 120), message: read('message', 2000) };
      const send = read('do') === 'send' && chosen.length > 0;
      await keep(post.id, pick, send ? now() : null);
      if (send) {
        const files = (await Promise.all(chosen.map((id) => findMedia(id)))).filter((media): media is Media => !!media);
        const code = mainLanguage();
        await sendMail({
          to: String(api.settings().notify || option('admin_email')),
          subject: t('Wybór zdjęć: {title}', { title: post.title }, code),
          html: `<p>${escapeHtml(t('{name} wybiera zdjęć: {count}.', { name: pick.name || t('Klient', {}, code), count: files.length }, code))}</p>${pick.message ? `<p>${escapeHtml(pick.message)}</p>` : ''}<p>${files.map((media) => `${escapeHtml(nameOf(media))}${notes[media.id] ? `: ${escapeHtml(notes[media.id])}` : ''}`).join('<br>')}</p><p><a href="${siteUrl(`/admin/x/proofs/picks?id=${post.id}`)}">${escapeHtml(t('Otwórz', {}, code))}</a></p>`,
        }).catch((error) => console.error('[proofs]', error.message));
      }
      return script ? Response.json({ count: chosen.length, sent: send }) : go(`${back}${send ? '?stan=wyslane' : ''}`);
    });
    api.addRoute('files', async ({ url }) => {
      const found = await opened(url.searchParams.get('id') ?? '', url.searchParams.get('key') ?? '');
      if (!found?.values.pf_take) return new Response(null, { status: 403 });
      const media = (await Promise.all(idsOf(found.values).map((id) => findMedia(id)))).filter((item): item is Media => !!item);
      const files = await Promise.all(media.map(async (item) => ({ name: nameOf(item), path: await localFile(item) })));
      return new Response(Readable.toWeb(Readable.from(zipOf(files))) as ReadableStream, {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${found.post.slug || 'galeria'}.zip"`,
          'Cache-Control': 'private, no-store',
        },
      });
    });
    api.addScreen({
      slug: 'picks',
      label: 'Wybory klientów',
      icon: 'gallery',
      capability: 'edit.*',
      group: 'content',
      actions: {
        open: async (form) => {
          const id = Number(form.get('id'));
          await keep(id, (await pickOf(id)).pick, null);
          return 'Klient może znowu zmieniać wybór.';
        },
      },
      render: async ({ params }) => {
        const id = Number(params.get('id'));
        const post = id ? await findPost(id) : undefined;
        if (post?.type === PROOF) {
          const { pick, sent } = await pickOf(id);
          const files = (await Promise.all(pick.chosen.map((one) => findMedia(one)))).filter((media): media is Media => !!media);
          const names = files.map(nameOf);
          return `<p><a href="?">${say('Wróć do listy')}</a></p><section class="panel"><h2>${escapeHtml(post.title)}</h2><p>${sent ? say('Wysłane {date}', { date: formatDate(sent, { dateStyle: 'medium', timeStyle: 'short' }) }) : say('Klient jeszcze wybiera.')} ${escapeHtml([pick.name, t('Zdjęć: {count}', { count: files.length })].filter(Boolean).join(', '))}</p>${pick.message ? `<blockquote>${escapeHtml(pick.message)}</blockquote>` : ''}<label class="label" for="pf-names">${say('Nazwy plików do wklejenia w Lightroomie')}</label><textarea id="pf-names" rows="4" readonly>${escapeHtml(names.map((name) => name.replace(/\.\w+$/, '')).join(', '))}</textarea><ul class="plain-list">${files.map((media) => `<li><span>${escapeHtml(nameOf(media))}</span><small>${escapeHtml(pick.notes[media.id] ?? '')}</small></li>`).join('')}</ul>${sent ? `<form method="post"><input type="hidden" name="id" value="${id}"><button name="_action" value="open">${say('Pozwól zmienić wybór')}</button></form>` : ''}</section>`;
        }
        const rows = await all(
          "SELECT p.id, p.title, p.password, k.data, k.sent_at FROM {posts} p LEFT JOIN {pf_picks} k ON k.post_id = p.id WHERE p.type = ? AND p.status <> 'trash' ORDER BY COALESCE(k.updated_at, p.updated_at) DESC LIMIT 200",
          PROOF,
        );
        const list = await Promise.all(
          rows.map(async (row) => {
            const own = await findPost(row.id);
            return `<tr><td><a href="?id=${row.id}">${escapeHtml(row.title)}</a><br><small>${escapeHtml(own ? siteUrl(await permalink(own)) : '')}</small></td><td><code>${escapeHtml(row.password ?? '')}</code></td><td>${json<Partial<Pick>>(row.data, {}).chosen?.length ?? 0}</td><td><span class="status ${row.sent_at ? 'ok' : ''}">${row.sent_at ? say('Wysłany') : say('W trakcie')}</span></td></tr>`;
          }),
        );
        return list.length
          ? `<div class="table-wrap"><table class="list"><thead><tr><th>${say('Galeria')}</th><th>${say('Hasło')}</th><th>${say('Zdjęcia')}</th><th>${say('Wybór')}</th></tr></thead><tbody>${list.join('')}</tbody></table></div>`
          : `<div class="panel empty">${say('Dodaj galerię klienta, a jego wybór pojawi się tutaj.')}</div>`;
      },
    });
  },
} satisfies Plugin;
