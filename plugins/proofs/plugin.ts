import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { all, get, json, now, run } from '@/core/db';
import { localFile } from '@/core/file-store';
import { labels, language, mainLanguage, t, withLanguage } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { sendMail } from '@/core/mail';
import { findMedia, timedUrl, type Media } from '@/core/media';
import { option } from '@/core/options';
import type { Plugin } from '@/core/plugins';
import { findPost, formatDate, meta, permalink, type Post } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { gatewayOf } from '../shop/gateways';
import { money, toCents } from '../shop/money';
import type { Order } from '../shop/orders';
import { dayText, EMAIL, go, isDay, reader, say, styled, today } from '../shared/entry';
import { zipOf } from '../shared/zip-stream';
import { charge, moneyOf, waysFor } from './money';

const PROOF = 'proof';
const FIELDS: Field[] = [
  { name: 'pf_photos', label: 'Zdjęcia', type: 'gallery', required: true },
  { name: 'pf_client', label: 'Klient', type: 'text', inner: true, help: 'Imię, którym zwrócimy się w wiadomościach.' },
  { name: 'pf_mail', label: 'E-mail klienta', type: 'email', inner: true, help: 'Tam wyślesz zaproszenie i gotowe zdjęcia.' },
  { name: 'pf_limit', label: 'Ile zdjęć w cenie', type: 'number', min: 0, max: 5000, default: 0, help: '0: bez limitu.' },
  {
    name: 'pf_extra',
    label: 'Cena dodatkowego zdjęcia (zł)',
    type: 'text',
    help: 'Z wtyczką Sklep klient dopłaci od razu po wysłaniu wyboru.',
  },
  { name: 'pf_until', label: 'Galeria czynna do', type: 'date' },
  {
    name: 'pf_ready',
    label: 'Gotowe zdjęcia',
    type: 'gallery',
    inner: true,
    help: 'Klient pobierze je z tej samej galerii, a gdy ma coś dopłacić, dopiero po wpłacie.',
  },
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
  /** Orders made for photographs above the number in the price. */ orders?: number[];
  invited?: string;
  given?: string;
}
const EMPTY: Pick = { chosen: [], notes: {}, name: '', message: '' };
const idsOf = (values: Record<string, any>, field = 'pf_photos'): number[] => [
  ...new Set(
    [values[field] ?? []]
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
/** What the client still has to pay for photographs above the number in the price. */
async function dueOf(values: Record<string, any>, pick: Pick): Promise<{ over: number; due: number; paid: number; waiting: Order | null }> {
  const limit = Number(values.pf_limit) || 0;
  const over = limit ? Math.max(0, pick.chosen.length - limit) : 0;
  const { paid, waiting } = await moneyOf(pick.orders ?? []);
  return { over, due: Math.max(0, over * (toCents(values.pf_extra) ?? 0) - paid), paid, waiting };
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
      fields: [
        { name: 'notify', label: 'Powiadomienia dla Ciebie', type: 'email', help: 'Puste: adres administratora.' },
        {
          name: 'rate',
          label: 'VAT za dodatkowe zdjęcia',
          type: 'select',
          default: '23',
          options: labels({ 23: '23%', 8: '8%', 5: '5%', 0: '0%', zw: 'Zwolniony z VAT' }),
        },
      ],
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
      for (const id of [...idsOf(values), ...idsOf(values, 'pf_ready')])
        await run("UPDATE {media} SET access = 'link' WHERE id = ? AND COALESCE(access, '') = ''", id);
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
        return `${html}${said}${sent ? await payHtml(post, values, pick, visit.url.searchParams.get('blad') ?? '') : ''}${await readyHtml(post, values, pick, until)}${take}<form class="kit-form" method="post" action="/pressa/proofs/pick" data-plugin="proofs" data-limit="${limit}" data-over="${extra === null ? '' : extra}" data-words="${escapeHtml(JSON.stringify({ count: t('Wybrane: {count}'), of: t('Wybrane: {count} z {limit}'), extra: t('Dodatkowe zdjęcia: {count}, dopłata {amount}'), kept: t('Zapisane'), lost: t('Nie zapisano. Sprawdź połączenie.') }))}" data-language="${language()}">
        <p>${limit ? say('W cenie jest {count} zdjęć.', { count: limit }) : say('Zaznacz zdjęcia, które Ci się podobają.')}${limit && extra ? ` ${say('Każde następne: {amount}.', { amount: money(extra, 'PLN', language()) })}` : ''}</p><ul class="pf-grid">${photos.map(figure).join('')}</ul>
        ${sent ? '' : `<div class="kit-two"><label>${say('Imię i nazwisko')}<input name="name" value="${escapeHtml(pick.name)}" maxlength="120" autocomplete="name"></label><label>${say('Wiadomość')}<textarea name="message" rows="2" maxlength="2000">${escapeHtml(pick.message)}</textarea></label></div><input type="hidden" name="id" value="${post.id}"><input type="hidden" name="key" value="${mark}"><div class="pf-bar"><span role="status" data-count></span><button name="do" value="save">${say('Zapisz i wrócę później')}</button><button name="do" value="send">${say('Wyślij wybór')}</button></div>`}</form>`;
      },
      50,
    );
    const picture = (media: Media, until: Date): string => {
      const full = escapeHtml(timedUrl(media, until));
      return `<li><figure><a href="${full}&amp;size=large" target="_blank" rel="noopener"><img src="${full}&amp;size=medium" alt="${escapeHtml(media.alt || nameOf(media))}" loading="lazy"></a><figcaption><small>${escapeHtml(nameOf(media))}</small></figcaption></figure></li>`;
    };
    const readyHtml = async (post: Post, values: Record<string, any>, pick: Pick, until: Date): Promise<string> => {
      const photos = (await Promise.all(idsOf(values, 'pf_ready').map((id) => findMedia(id)))).filter((media): media is Media => !!media);
      if (!photos.length) return '';
      if (await locked(values, pick)) return `<p class="kit-note">${say('Gotowe zdjęcia pobierzesz tutaj po dopłacie.')}</p>`;
      return `<section><h2>${say('Gotowe zdjęcia')}</h2><p><a class="kit-button" href="/pressa/proofs/files?id=${post.id}&key=${markOf(post)}&what=ready">${say('Pobierz gotowe zdjęcia')}</a></p><ul class="pf-grid">${photos.map((media) => picture(media, until)).join('')}</ul></section>`;
    };
    /** Finished photographs wait for the money only when there is a way to pay it here. */
    const locked = async (values: Record<string, any>, pick: Pick): Promise<boolean> => {
      const { due } = await dueOf(values, pick);
      return due > 0 && (await waysFor(due)).length > 0;
    };
    const payHtml = async (post: Post, values: Record<string, any>, pick: Pick, problem: string): Promise<string> => {
      const { over, due, paid, waiting } = await dueOf(values, pick);
      const cash = (amount: number): string => money(amount, 'PLN', language());
      const thanks = paid
        ? `<p class="kit-note" role="status">${say('Dopłata dotarła: {amount}. Dziękujemy.', { amount: cash(paid) })}</p>`
        : '';
      const ways = due ? await waysFor(due) : [];
      if (!due || !ways.length) return thanks;
      const transfer =
        waiting && Number(waiting.items_total) === due && waiting.data.paymentText && !gatewayOf(waiting.payment)
          ? `<p class="kit-note">${escapeHtml(waiting.data.paymentText).replace(/\n/g, '<br>')}<br>${say('Kwota: {amount}', { amount: cash(due) })}<br>${say('Tytuł: {number}', { number: waiting.number })}</p>`
          : '';
      return `${thanks}<form class="kit-form" id="pf-pay" method="post" action="/pressa/proofs/pay"><h2>${say('Dopłata: {amount}', { amount: cash(due) })}</h2><p>${say('Zdjęć ponad cenę: {count}.', { count: over })}</p>${problem ? `<p class="kit-note" role="alert">${say('Płatność się nie udała. Wybierz inny sposób albo spróbuj jeszcze raz.')}</p>` : ''}${transfer}<fieldset><legend>${say('Sposób płatności')}</legend>${ways.map((way, index) => `<label class="kit-tick"><input type="radio" name="way" value="${escapeHtml(way.id)}"${(waiting ? waiting.payment === way.id : !index) ? ' checked' : ''} required>${escapeHtml(way.name)}</label>`).join('')}</fieldset><div class="kit-two"><label>${say('Imię i nazwisko')}<input name="name" value="${escapeHtml(pick.name)}" maxlength="120" autocomplete="name" required></label><label>${say('E-mail')}<input type="email" name="email" maxlength="190" autocomplete="email" required></label></div><input type="hidden" name="id" value="${post.id}"><input type="hidden" name="key" value="${markOf(post)}"><button>${say('Zapłać {amount}', { amount: cash(due) })}</button></form>`;
    };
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
      const before = await pickOf(post.id);
      if (before.sent) return script ? Response.json({ sent: true }, { status: 409 }) : go(back);
      const known = new Set(idsOf(values));
      const chosen = [...new Set(form.getAll('photo').map(Number))].filter((id) => known.has(id));
      const notes = Object.fromEntries(
        [...known].flatMap((id) => {
          const text = read(`note-${id}`, 300);
          return text ? [[id, text]] : [];
        }),
      );
      const pick: Pick = { ...before.pick, chosen, notes, name: read('name', 120), message: read('message', 2000) };
      const send = read('do') === 'send' && chosen.length > 0;
      await keep(post.id, pick, send ? now() : null);
      if (send) {
        const files = (await Promise.all(chosen.map((id) => findMedia(id)))).filter((media): media is Media => !!media);
        const code = mainLanguage();
        const { due } = await dueOf(values, pick);
        await sendMail({
          to: String(api.settings().notify || option('admin_email')),
          subject: t('Wybór zdjęć: {title}', { title: post.title }, code),
          html: `<p>${escapeHtml(t('{name} wybiera zdjęć: {count}.', { name: pick.name || t('Klient', {}, code), count: files.length }, code))}</p>${due ? `<p>${escapeHtml(t('Dopłata za dodatkowe zdjęcia: {amount}', { amount: money(due, 'PLN', code) }, code))}</p>` : ''}${pick.message ? `<p>${escapeHtml(pick.message)}</p>` : ''}<p>${files.map((media) => `${escapeHtml(nameOf(media))}${notes[media.id] ? `: ${escapeHtml(notes[media.id])}` : ''}`).join('<br>')}</p><p><a href="${siteUrl(`/admin/x/proofs/picks?id=${post.id}`)}">${escapeHtml(t('Otwórz', {}, code))}</a></p>`,
        }).catch((error) => console.error('[proofs]', error.message));
      }
      return script ? Response.json({ count: chosen.length, sent: send }) : go(`${back}${send ? '?stan=wyslane' : ''}`);
    });
    api.addRoute('pay', async ({ request }) => {
      if (request.method !== 'POST') return go('/');
      const read = reader(await request.formData());
      const found = await opened(read('id'), read('key'));
      if (!found) return new Response(null, { status: 403 });
      const { post, values } = found;
      const { pick, sent } = await pickOf(post.id);
      const { over, due } = await dueOf(values, pick);
      const back = await permalink(post);
      if (!sent || !due) return go(back);
      const [name, email] = [read('name', 120), read('email', 190)];
      if (!name || !EMAIL.test(email)) return go(`${back}?blad=1#pf-pay`);
      try {
        return go(
          await charge(
            {
              gallery: post.id,
              title: post.title,
              count: over,
              amount: due,
              way: read('way', 60),
              name,
              email,
              language: language(),
              rate: String(api.settings().rate || '23'),
              back: siteUrl(`${back}#pf-pay`),
              orders: pick.orders ?? [],
            },
            async (order) => keep(post.id, { ...pick, orders: [...new Set([...(pick.orders ?? []), order])] }, sent),
          ),
        );
      } catch (error) {
        console.error('[proofs]', (error as Error).message);
        return go(`${back}?blad=1#pf-pay`);
      }
    });
    api.addRoute('files', async ({ url }) => {
      const found = await opened(url.searchParams.get('id') ?? '', url.searchParams.get('key') ?? '');
      const ready = url.searchParams.get('what') === 'ready';
      if (!found || (ready ? await locked(found.values, (await pickOf(found.post.id)).pick) : !found.values.pf_take))
        return new Response(null, { status: 403 });
      const ids = idsOf(found.values, ready ? 'pf_ready' : 'pf_photos');
      if (!ids.length) return new Response(null, { status: 404 });
      const media = (await Promise.all(ids.map((id) => findMedia(id)))).filter((item): item is Media => !!item);
      const files = await Promise.all(media.map(async (item) => ({ name: nameOf(item), path: await localFile(item) })));
      return new Response(Readable.toWeb(Readable.from(zipOf(files))) as ReadableStream, {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${found.post.slug || 'galeria'}${ready ? '-gotowe' : ''}.zip"`,
          'Cache-Control': 'private, no-store',
        },
      });
    });
    /** Writes to the client of a gallery and notes the day. A letter that did not leave says so to the photographer. */
    const write = async (id: number, kind: 'invited' | 'given'): Promise<void> => {
      const post = await findPost(id);
      if (post?.type !== PROOF) throw new Error('Nie ma takiej galerii.');
      if (post.status !== 'publish') throw new Error('Najpierw opublikuj tę galerię.');
      const values = await meta(id);
      const to = String(values.pf_mail ?? '').trim();
      if (!EMAIL.test(to)) throw new Error('Wpisz e-mail klienta w tej galerii.');
      if (isOver(values)) throw new Error('Ta galeria jest już zamknięta. Przesuń datę „Galeria czynna do”.');
      const { pick, sent } = await pickOf(id);
      if (kind === 'given' && !idsOf(values, 'pf_ready').length) throw new Error('Dodaj w tej galerii gotowe zdjęcia.');
      const code = post.language || mainLanguage();
      const waits = kind === 'given' && (await locked(values, pick));
      await withLanguage(code, true, async () => {
        const name = String(values.pf_client ?? '').trim();
        await sendMail({
          to,
          subject:
            kind === 'invited'
              ? t('Zdjęcia do wyboru: {title}', { title: post.title })
              : t('Gotowe zdjęcia: {title}', { title: post.title }),
          html: `<p>${escapeHtml(name ? t('Dzień dobry, {name}!', { name }) : t('Dzień dobry!'))}</p><p>${escapeHtml(kind === 'invited' ? t('Twoja galeria jest gotowa. Obejrzyj zdjęcia i zaznacz te, które Ci się podobają.') : waits ? t('Twoje zdjęcia są gotowe. Pobierzesz je z galerii po dopłacie za dodatkowe zdjęcia.') : t('Twoje zdjęcia są gotowe. Pobierzesz je z galerii.'))}</p><p><a href="${escapeHtml(siteUrl(await permalink(post)))}">${escapeHtml(t('Otwórz galerię'))}</a><br>${escapeHtml(t('Hasło: {password}', { password: post.password ?? '' }))}</p>${isDay(values.pf_until) ? `<p>${escapeHtml(t('Galeria działa do {date}.', { date: dayText(values.pf_until) }))}</p>` : ''}`,
        });
      }).catch((error) => {
        console.error('[proofs]', error.message);
        throw new Error('Wiadomość nie wyszła. Sprawdź ustawienia poczty.');
      });
      await keep(id, { ...pick, [kind]: now() }, sent);
    };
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
        invite: async (form) => {
          await write(Number(form.get('id')), 'invited');
          return 'Zaproszenie wysłane.';
        },
        hand: async (form) => {
          await write(Number(form.get('id')), 'given');
          return 'Klient dostał link do gotowych zdjęć.';
        },
      },
      render: async ({ params }) => {
        const id = Number(params.get('id'));
        const post = id ? await findPost(id) : undefined;
        if (post?.type === PROOF) {
          const { pick, sent } = await pickOf(id);
          const files = (await Promise.all(pick.chosen.map((one) => findMedia(one)))).filter((media): media is Media => !!media);
          const names = files.map(nameOf);
          const values = await meta(id);
          const { due, paid, waiting } = await dueOf(values, pick);
          const ready = idsOf(values, 'pf_ready').length;
          const button = (action: string, label: string, primary = false): string =>
            `<form method="post"><input type="hidden" name="id" value="${id}"><button name="_action" value="${action}"${primary ? ' class="primary"' : ''}>${label}</button></form>`;
          const noted = (at: string | undefined, text: string): string =>
            at ? `<br><small>${say(text, { date: formatDate(at, { dateStyle: 'medium', timeStyle: 'short' }) })}</small>` : '';
          const cash = (amount: number): string => escapeHtml(money(amount, 'PLN', language()));
          const client = `<section class="panel"><h2>${say('Klient')}</h2><p>${escapeHtml([values.pf_client, values.pf_mail].filter(Boolean).join(', ')) || say('Wpisz imię i e-mail klienta w tej galerii.')}${noted(pick.invited, 'Zaproszenie wysłane {date}')}${noted(pick.given, 'Gotowe zdjęcia wysłane {date}')}</p>${due || paid ? `<p>${[paid ? `${say('Dopłacono')}: <strong>${cash(paid)}</strong>` : '', due ? `${say('Do dopłaty')}: <strong>${cash(due)}</strong>` : ''].filter(Boolean).join(', ')}${waiting ? ` <a href="/admin/x/shop/orders?id=${waiting.id}">${escapeHtml(waiting.number)}</a>` : ''}</p>` : ''}<div class="form-foot">${button('invite', pick.invited ? say('Wyślij zaproszenie ponownie') : say('Wyślij zaproszenie'), !pick.invited)}${ready ? button('hand', say('Wyślij gotowe zdjęcia'), !!pick.invited) : ''}<a class="button" href="/admin/content/${PROOF}/${id}">${say('Edytuj galerię')}</a></div></section>`;
          return `<p><a href="?">${say('Wróć do listy')}</a></p>${client}<section class="panel"><h2>${escapeHtml(post.title)}</h2><p>${sent ? say('Wysłane {date}', { date: formatDate(sent, { dateStyle: 'medium', timeStyle: 'short' }) }) : say('Klient jeszcze wybiera.')} ${escapeHtml([pick.name, t('Zdjęć: {count}', { count: files.length })].filter(Boolean).join(', '))}</p>${pick.message ? `<blockquote>${escapeHtml(pick.message)}</blockquote>` : ''}<label class="label" for="pf-names">${say('Nazwy plików do wklejenia w Lightroomie')}</label><textarea id="pf-names" rows="4" readonly>${escapeHtml(names.map((name) => name.replace(/\.\w+$/, '')).join(', '))}</textarea><ul class="plain-list">${files.map((media) => `<li><span>${escapeHtml(nameOf(media))}</span><small>${escapeHtml(pick.notes[media.id] ?? '')}</small></li>`).join('')}</ul>${sent ? `<form method="post"><input type="hidden" name="id" value="${id}"><button name="_action" value="open">${say('Pozwól zmienić wybór')}</button></form>` : ''}</section>`;
        }
        const rows = await all(
          "SELECT p.id, p.title, p.password, k.data, k.sent_at FROM {posts} p LEFT JOIN {pf_picks} k ON k.post_id = p.id WHERE p.type = ? AND p.status <> 'trash' ORDER BY COALESCE(k.updated_at, p.updated_at) DESC LIMIT 200",
          PROOF,
        );
        const list = await Promise.all(
          rows.map(async (row) => {
            const own = await findPost(row.id);
            const values = await meta(row.id);
            return `<tr><td><a href="?id=${row.id}">${escapeHtml(row.title)}</a>${values.pf_client || values.pf_mail ? `<br>${escapeHtml([values.pf_client, values.pf_mail].filter(Boolean).join(', '))}` : ''}<br><small>${escapeHtml(own ? siteUrl(await permalink(own)) : '')}</small></td><td><code>${escapeHtml(row.password ?? '')}</code></td><td>${json<Partial<Pick>>(row.data, {}).chosen?.length ?? 0}</td><td><span class="status ${row.sent_at ? 'ok' : ''}">${row.sent_at ? say('Wysłany') : say('W trakcie')}</span></td></tr>`;
          }),
        );
        return list.length
          ? `<div class="table-wrap"><table class="list"><thead><tr><th>${say('Galeria')}</th><th>${say('Hasło')}</th><th>${say('Zdjęcia')}</th><th>${say('Wybór')}</th></tr></thead><tbody>${list.join('')}</tbody></table></div>`
          : `<div class="panel empty">${say('Dodaj galerię klienta, a jego wybór pojawi się tutaj.')}</div>`;
      },
    });
  },
} satisfies Plugin;
