import { surely } from '@/core/db';
import { secret } from '@/core/fields';
import { EVENTS, signBody } from '@/core/happenings';
import { t } from '@/core/i18n';
import { call } from '@/core/outbox';
import type { Plugin } from '@/core/plugins';
import { formatDate, STATUS } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { contentType, contentTypes } from '@/core/types';
import { escapeHtml } from '@/core/util';
import { passes, ruleFields, type Rules } from './rules';
import { changeInbox, inboxes, makeInbox, mapOf, OPTION, receive, removeInbox, showKey, valueAt } from './inbox';

interface Hook extends Rules {
  url: string;
  events: string[];
  secret: string;
}
interface Delivery {
  event: string;
  url: string;
  status: number;
  error: string;
}
/** Tells receivers with the same address apart and gives nothing of the secret away. */
const markOf = (hook: Hook): string => signBody(hook.url, secret(hook.secret)).slice(7, 39);

export default {
  slug: 'webhooks',
  name: 'Webhooki',
  version: '2.0.0',
  author: 'Beziworld Custom Development',
  description: 'Powiadamia inne systemy podpisanym żądaniem POST i przyjmuje od nich dane jako treści.',
  liveOnly: true,
  needs: { network: ['*'], schedule: true },
  options: [OPTION],
  settings: [
    {
      title: 'Odbiorcy',
      help: 'Każde żądanie ma nagłówek X-Pressa-Signature: sha256 treści liczone wspólnym sekretem. Gdy odbiorca nie odpowiada, próbujemy przez trzy dni.',
      fields: [
        {
          name: 'hooks',
          label: 'Webhooki',
          type: 'repeater',
          button: 'Dodaj odbiorcę',
          fields: [
            { name: 'url', label: 'Adres', type: 'url', required: true, placeholder: 'https://' },
            { name: 'events', label: 'Zdarzenia', type: 'checkbox', options: EVENTS },
            ...ruleFields(),
            { name: 'secret', label: 'Sekret', type: 'secret', help: 'Zapisane w postaci zaszyfrowanej. Puste: bez zmian.' },
          ],
        },
      ],
    },
  ],
  register(api) {
    const hooks = (): Hook[] => (api.settings().hooks ?? []) as Hook[];
    api.addChannel('hook', async ({ url, event, body, mark }: { url: string; event: string; body: string; mark?: string }) => {
      const same = hooks().filter((item) => item.url === url);
      // With a secret changed while the message waited, or a message without a mark, the address has to be enough.
      const hook = same.find((item) => markOf(item) === mark) ?? same[0];
      // A receiver removed in the meantime wants nothing any more.
      if (hook) await deliver(hook, event, body);
    });
    async function deliver(hook: Hook, event: string, body: string): Promise<void> {
      const { url } = hook;
      const key = secret(hook.secret);
      // Without this note a message the receiver already has would look like one that failed, and would go again.
      const note = (status: number, error = ''): Promise<number> =>
        surely(() => api.records.add('delivery', { event, url, status, error } satisfies Delivery));
      try {
        await call(
          url,
          {
            method: 'POST',
            body,
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': 'Pressa',
              'X-Pressa-Event': event,
              ...(key ? { 'X-Pressa-Signature': signBody(body, key) } : {}),
            },
          },
          8000,
        );
      } catch (error) {
        await note(Number(/HTTP (\d{3})/.exec((error as Error).message)?.[1]) || 0, (error as Error).message.slice(0, 300));
        throw error;
      }
      await note(200);
    }
    api.onEvent(async (event, data) => {
      const body = JSON.stringify({ event, site: siteUrl(), sent_at: new Date().toISOString(), data });
      for (const hook of hooks())
        if (/^https?:\/\//.test(hook.url) && URL.canParse(hook.url) && hook.events?.includes(event) && passes(hook, event, data))
          await api.send('hook', `${event} → ${new URL(hook.url).host}`, { url: hook.url, event, body, mark: markOf(hook) });
    });
    api
      .schedule('prune', 'Usuwanie starych wysyłek webhooków', () =>
        api.records.prune('delivery', new Date(Date.now() - 30 * 864e5).toISOString()),
      )
      .dailyAt('03:55');
    api.addRoute('in', ({ request, url }) => receive(request, url.searchParams.get('key') ?? ''), { foreign: true });

    api.addScreen({
      slug: 'in',
      label: 'Webhooki przychodzące',
      icon: 'inbox',
      capability: 'manage_plugins',
      actions: {
        make: async (form) => {
          await makeInbox(String(form.get('name') ?? ''), contentType(String(form.get('type')))?.name ?? 'post');
          return t('Adres gotowy. Skopiuj go i wyślij na niego pierwszą wiadomość.');
        },
        map: async (form) => {
          const map = Object.fromEntries(
            [...form].flatMap(([name, value]) => {
              const key = /^map\[(.+)\]$/.exec(name)?.[1];
              return key && value ? [[key, String(value)]] : [];
            }),
          );
          if (!map.title) throw new Error('Wskaż, skąd wziąć tytuł.');
          const status = String(form.get('status'));
          await changeInbox(String(form.get('id')), {
            map,
            same: String(form.get('same') ?? ''),
            status: ['publish', 'draft', 'pending'].includes(status) ? (status as 'draft') : 'draft',
            sign: String(form.get('sign') ?? '').trim() || undefined,
          });
          return t('Zapisano.');
        },
        remove: async (form) => {
          await removeInbox(String(form.get('id')));
          return t('Adres usunięty. Treści zostały.');
        },
      },
      render: async () => {
        const e = escapeHtml;
        const pick = (name: string, label: string, options: string[], chosen: string, none = t('(pomiń)')): string =>
          `<select id="${e(name)}" name="${e(name)}" aria-label="${e(label)}"><option value="">${e(none)}</option>${[...new Set([...options, ...(chosen ? [chosen] : [])])].map((option) => `<option${option === chosen ? ' selected' : ''}>${e(option)}</option>`).join('')}</select>`;
        const cards = await Promise.all(
          inboxes().map(async (inbox) => {
            const { targets, paths, map } = await mapOf(inbox);
            const key = await showKey(inbox);
            const head = `<h2>${e(inbox.name)}</h2><p class="muted">${e(contentType(inbox.type)?.label ?? inbox.type)}${inbox.last ? `. ${t('Ostatnia wiadomość: {date}', { date: formatDate(inbox.last.at, { dateStyle: 'medium', timeStyle: 'short' }) })}` : ''}</p>${inbox.last && !inbox.last.ok ? `<p class="notice error">${e(t(inbox.last.text))}</p>` : ''}${key ? `<p class="notice warning">${t('Skopiuj go teraz. Nie pokażemy go drugi raz.')}</p><p><code class="file-name">${e(siteUrl(`/pressa/webhooks/in?key=${key}`))}</code></p>` : ''}`;
            const remove = `<button class="plain danger" name="_action" value="remove" formnovalidate data-confirm-text="${t('Usunąć ten adres? Program, który z niego korzysta, dostanie odmowę.')}">${t('Usuń')}</button>`;
            if (!inbox.sample)
              return `<section class="panel">${head}<p>${t('Czekamy na pierwszą wiadomość. Potem wskażesz, co jest czym.')}</p><form method="post" class="form-foot"><input type="hidden" name="id" value="${inbox.id}">${remove}</form></section>`;
            return `<section class="panel">${head}<form method="post" data-guard><input type="hidden" name="id" value="${inbox.id}"><div class="table-wrap"><table class="list"><thead><tr><th>${t('Miejsce w Pressie')}</th><th>${t('Pole w danych')}</th><th>${t('Przykład')}</th></tr></thead><tbody>${targets.map((target) => `<tr><td>${e(target.label)}</td><td>${pick(`map[${target.key}]`, target.label, paths, map[target.key] ?? '')}</td><td>${e(valueAt(inbox.sample, map[target.key] ?? ''))}</td></tr>`).join('')}</tbody></table></div>
            <div class="fields rows"><div><label class="label" for="same">${t('Numer, który się nie zmienia')}</label>${pick('same', t('Numer, który się nie zmienia'), paths, inbox.same || (paths.includes('id') ? 'id' : ''), t('Brak: każda wiadomość to nowa treść'))}</div><div><label class="label" for="status">${t('Status nowych treści')}</label><select id="status" name="status">${(['draft', 'pending', 'publish'] as const).map((status) => `<option value="${status}"${inbox.status === status ? ' selected' : ''}>${e(STATUS[status])}</option>`).join('')}</select></div>
            <div><label class="label" for="sign">${t('Klucz podpisu')}</label><input id="sign" type="password" name="sign" autocomplete="new-password" placeholder="${inbox.sign ? t('Zapisany. Puste: bez zmian.') : ''}"><small>${t('Gdy drugi program podpisuje wiadomości (HMAC SHA-256). Bez podpisu wystarczy sam adres, więc traktuj go jak hasło.')}</small></div></div>
            <div class="form-foot"><button class="primary" name="_action" value="map">${t('Zapisz')}</button>${remove}</div></form></section>`;
          }),
        );
        return `${cards.join('')}<form method="post" class="panel"><h2>${t('Nowy adres')}</h2><div class="fields rows"><div><label class="label" for="name">${t('Nazwa')}</label><input id="name" name="name" required maxlength="80"></div><div><label class="label" for="type">${t('Rodzaj treści')}</label><select id="type" name="type">${contentTypes()
          .map((type) => `<option value="${type.name}">${e(type.label)}</option>`)
          .join(
            '',
          )}</select></div></div><div class="form-foot"><button class="primary" name="_action" value="make">${t('Utwórz adres')}</button></div></form>`;
      },
    });
    api.addScreen({
      slug: 'log',
      label: 'Webhooki',
      icon: 'webhook',
      capability: 'manage_plugins',
      actions: {
        test: async (form) => {
          const hook = hooks()[Number(form.get('hook'))];
          if (!hook || !/^https?:\/\//.test(hook.url) || !URL.canParse(hook.url)) throw new Error('Nie ma takiego odbiorcy.');
          await deliver(
            hook,
            'ping',
            JSON.stringify({ event: 'ping', site: siteUrl(), sent_at: new Date().toISOString(), data: { test: true } }),
          );
          return t('Odbiorca {host} przyjął próbną wiadomość.', { host: new URL(hook.url).host });
        },
      },
      render: async () => {
        const receivers = hooks()
          .map(
            (hook, index) =>
              `<tr><td><code class="file-name">${escapeHtml(hook.url)}</code></td><td>${escapeHtml((hook.events ?? []).map((event) => EVENTS[event as keyof typeof EVENTS] ?? event).join(', ') || t('Nie wybrano zdarzeń'))}</td><td><form method="post" class="actions"><input type="hidden" name="hook" value="${index}"><button name="_action" value="test">${t('Wyślij próbę')}</button></form></td></tr>`,
          )
          .join('');
        const list = receivers
          ? `<h2>${t('Odbiorcy')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Adres')}</th><th>${t('Zdarzenia')}</th><th></th></tr></thead><tbody>${receivers}</tbody></table></div><p class="muted">${t('Próba ma zdarzenie „ping” i podpis jak każda wiadomość.')}</p>`
          : '';
        const rows = (await api.records.list<Delivery>('delivery', { perPage: 100 }))
          .map(
            ({ data, created_at }) =>
              `<tr><td>${escapeHtml(data.event === 'ping' ? t('Próba') : (EVENTS[data.event as keyof typeof EVENTS] ?? data.event))}</td><td>${escapeHtml(data.url)}</td><td><span class="status ${data.status >= 200 && data.status < 300 ? 'ok' : 'bad'}">${data.status || t('Brak odpowiedzi')}</span>${data.error ? `<br><small>${escapeHtml(data.error)}</small>` : ''}</td><td class="num">${formatDate(created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`,
          )
          .join('');
        const add = `<a class="button" href="/admin/plugins/webhooks">${t('Dodaj odbiorcę')}</a>`;
        return rows
          ? `${list}<h2>${t('Ostatnie wysyłki')}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Zdarzenie')}</th><th>${t('Adres')}</th><th>${t('Odpowiedź')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
          : `${list}<div class="panel empty">${t('Nic jeszcze nie wysłano.')}${list ? '' : `<br>${add}`}</div>`;
      },
    });
  },
} satisfies Plugin;
