import { isIP } from 'node:net';
import { all, get } from '@/core/db';
import { deviceCookie, isKnownDevice, isListed } from '@/core/door';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import type { Plugin } from '@/core/plugins';
import { formatDate } from '@/core/posts';
import { digest, findUser } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { cookieOf, currentVisit } from '@/core/visit';

/** One connection usually owns a whole /64 network of IPv6 addresses, so it counts as one address. */
export function network(address: string): string {
  if (isIP(address) !== 6 || address.includes('.')) return address;
  const [head, tail] = address.split('::').map((part) => part.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return `${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}::/64`;
}

/** Guessing one account from many addresses may take this many times more attempts than one address has. */
const ACCOUNT_TIMES = 4;
/**
 * What attempts to one account are counted under. The login and the email are counted apart, and
 * an unknown name in the same way, so nobody learns from the limit which accounts exist.
 */
async function accountOf(typed: string): Promise<{ ref: string; id: number; since: string }> {
  const login = typed.trim().toLowerCase();
  const row = login
    ? await get('SELECT id, email, password_at FROM {users} WHERE login = ? OR email = ?', typed.trim(), typed.trim())
    : null;
  return row
    ? { ref: `${row.id}:${login === row.email.toLowerCase() ? 'email' : 'login'}`, id: row.id, since: row.password_at ?? '' }
    : { ref: digest(login), id: 0, since: '' };
}
/** The owner on a device used before, or signed in with a passkey, is not stopped by attempts of strangers. */
async function isOwner(id: number): Promise<boolean> {
  const visit = currentVisit();
  const user = id && visit ? await findUser(id) : null;
  return !!user && (visit!.proven === id || isKnownDevice(user, cookieOf(visit!.request, deviceCookie(user))));
}

const MINUTE = 6e4;
/** The longest a growing block may take. A day stops a robot, and a person comes back the next morning. */
const LONGEST = 24 * 60;

export default {
  slug: 'limit-login',
  name: 'Ochrona logowania',
  version: '1.1.0',
  author: 'Beziworld Custom Development',
  description: 'Wstrzymuje logowanie z adresu, z którego ktoś zgaduje hasła lub kody.',
  provides: ['login'],
  needs: { schedule: true },
  settings: [
    {
      title: 'Limity',
      fields: [
        { name: 'attempts', label: 'Nieudane próby', type: 'number', default: 5, min: 2, max: 50 },
        {
          name: 'minutes',
          label: 'W ciągu tylu minut',
          type: 'number',
          default: 15,
          min: 1,
          max: 1440,
          help: 'Po tym czasie od ostatnich prób logowanie znów działa.',
        },
        {
          name: 'growing',
          label: 'Wydłużaj kolejne blokady',
          type: 'toggle',
          default: true,
          help: 'Adres, który w ciągu doby znów zgaduje, czeka za każdym razem dwa razy dłużej, najwyżej dobę. Nie dotyczy kont, żeby nikt nie mógł zablokować Ci konta na długo.',
        },
      ],
    },
  ],
  register(api) {
    const since = (): string => new Date(Date.now() - api.settings().minutes * MINUTE).toISOString();
    /** A block that a clock put back has left in the future says nothing about attempts made now. */
    const isPresent = (row: { created_at: string }): boolean => Date.parse(row.created_at) <= Date.now();
    /** Until when an address is held because it has come back for more. */
    const heldTo = async (ref: string): Promise<number> => {
      const last = (await api.records.list<{ until: string }>('block', { ref, perPage: 20 })).find(isPresent);
      return last ? Date.parse(last.data.until) : 0;
    };
    const grow = async (ref: string): Promise<void> => {
      if (api.settings().growing === false || (await heldTo(ref)) > Date.now()) return;
      if ((await api.records.count('failed', { ref, since: since() })) < api.settings().attempts) return;
      const earlier = await api.records.count('block', { ref, since: new Date(Date.now() - 864e5).toISOString() });
      const minutes = Math.min(LONGEST, api.settings().minutes * 2 ** Math.min(earlier, 12));
      await api.records.add('block', { until: new Date(Date.now() + minutes * MINUTE).toISOString() }, ref);
    };
    const drop = async (kind: string, ref: string): Promise<void> => {
      for (const row of await api.records.list(kind, { ref, perPage: 1000 })) await api.records.remove(row.id);
    };
    const freeAddress = async (ref: string): Promise<void> => {
      await drop('failed', ref);
      await drop('block', ref);
    };
    /** Lets one person in: the account under both names, and the addresses it was tried from. */
    const freePerson = async (typed: string): Promise<void> => {
      const row = await get('SELECT id, login, email FROM {users} WHERE login = ? OR email = ?', typed, typed);
      const names = (row ? [row.login, row.email] : [typed]).map((name) => String(name).toLowerCase());
      for (const ref of row ? [`${row.id}:login`, `${row.id}:email`] : names.map(digest)) await drop('account', ref);
      const tried = await api.records.list<{ login: string }>('failed', { perPage: 1000 });
      for (const ref of new Set(tried.filter(({ data }) => names.includes(String(data.login).toLowerCase())).map((one) => one.ref)))
        await freeAddress(ref);
    };
    // An owner who has come back with a link from the mail may try as long as needed.
    const isFriend = (address: string): boolean => !!option('shield_trusted').trim() && isListed(address, option('shield_trusted'));
    const isGuessed = async (login: string): Promise<boolean> => {
      if (!login) return false;
      const account = await accountOf(login);
      // A new password, such as one set with a link from the mail, begins the count anew.
      const from = [since(), account.since].sort().at(-1)!;
      return (
        (await api.records.count('account', { ref: account.ref, since: from })) >= api.settings().attempts * ACCOUNT_TIMES &&
        !(await isOwner(account.id))
      );
    };
    api.addFilter('login.allowed', async (reason, login, address) => {
      if (reason || isFriend(address)) return reason;
      const ref = network(address);
      const left = Math.ceil(((await heldTo(ref)) - Date.now()) / MINUTE);
      return left > 0 || (await api.records.count('failed', { ref, since: since() })) >= api.settings().attempts || (await isGuessed(login))
        ? t('Za dużo nieudanych prób. Spróbuj ponownie za {minutes} min.', { minutes: Math.max(left, api.settings().minutes) })
        : null;
    });
    api.addAction('user.login_failed', async (login, address) => {
      await api.records.add('failed', { login: login.slice(0, 60) }, network(address));
      await grow(network(address));
      if (login) await api.records.add('account', null, (await accountOf(login)).ref);
    });
    const forget = async (before: Date): Promise<void> => {
      for (const kind of ['failed', 'account', 'block']) await api.records.prune(kind, before.toISOString());
    };
    api.schedule('prune', 'Usuwanie starych prób logowania', () => forget(new Date(Date.now() - 30 * 864e5))).dailyAt('03:30');
    api.addScreen({
      slug: 'log',
      label: 'Nieudane logowania',
      icon: 'shield',
      group: 'people',
      actions: {
        clear: async () => {
          await forget(new Date(Date.now() + 1000));
          return 'Blokady zdjęte, dziennik wyczyszczony.';
        },
        free: async (form) => {
          const who = String(form.get('who') ?? '').trim();
          if (!who) throw new Error('Wpisz login, e-mail albo adres IP.');
          if (isIP(who)) await freeAddress(network(who));
          else if (who.endsWith('::/64')) await freeAddress(who);
          else await freePerson(who);
          return t('{who} może się znów logować.', { who });
        },
      },
      render: async () => {
        const held = new Map<string, string>();
        for (const row of await all<{ ref: string }>(
          "SELECT ref FROM {plugin_records} WHERE plugin = 'limit-login' AND kind = 'failed' AND created_at >= ? GROUP BY ref HAVING COUNT(*) >= ? LIMIT 100",
          since(),
          api.settings().attempts,
        ))
          held.set(row.ref, new Date(Date.now() + api.settings().minutes * MINUTE).toISOString());
        for (const row of await api.records.list<{ until: string }>('block', { perPage: 200 }))
          if (isPresent(row) && row.data.until > new Date().toISOString() && (held.get(row.ref) ?? '') < row.data.until)
            held.set(row.ref, row.data.until);
        const people = (
          await all<{ ref: string }>(
            "SELECT ref FROM {plugin_records} WHERE plugin = 'limit-login' AND kind = 'account' AND created_at >= ? GROUP BY ref HAVING COUNT(*) >= ? LIMIT 100",
            since(),
            api.settings().attempts * ACCOUNT_TIMES,
          )
        ).map((row) => Number(/^(\d+):/.exec(row.ref)?.[1]));
        const names = await Promise.all([...new Set(people.filter(Boolean))].map((id) => findUser(id)));
        const button = (who: string): string =>
          `<form method="post" class="actions"><input type="hidden" name="who" value="${escapeHtml(who)}"><button name="_action" value="free">${t('Odblokuj')}</button></form>`;
        const blocked = [
          ...names.flatMap((user) =>
            user ? [`<tr><td>${escapeHtml(user.login)}</td><td>${t('Konto')}</td><td></td><td>${button(user.login)}</td></tr>`] : [],
          ),
          ...[...held].map(
            ([ref, until]) =>
              `<tr><td><code>${escapeHtml(ref)}</code></td><td>${t('Adres IP')}</td><td class="num">${formatDate(until, { dateStyle: 'medium', timeStyle: 'short' })}</td><td>${button(ref)}</td></tr>`,
          ),
        ].join('');
        const now_ = `<section class="panel"><h2>${t('Zablokowani teraz')}</h2>${blocked ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kto')}</th><th>${t('Rodzaj')}</th><th>${t('Najdłużej do')}</th><th></th></tr></thead><tbody>${blocked}</tbody></table></div>` : `<p class="muted">${t('Nikt nie jest zablokowany.')}</p>`}
          <form method="post" class="inline"><label>${t('Login, e-mail albo adres IP')} <input name="who" required maxlength="190" autocomplete="off"></label><button name="_action" value="free">${t('Odblokuj')}</button></form></section>`;
        const rows = (await api.records.list<{ login: string }>('failed', { perPage: 200 }))
          .map(
            (row) =>
              `<tr><td>${escapeHtml(row.data.login || t('rejestracja'))}</td><td><code>${escapeHtml(row.ref)}</code></td><td class="num">${formatDate(row.created_at, { dateStyle: 'medium', timeStyle: 'medium' })}</td></tr>`,
          )
          .join('');
        return rows
          ? `${now_}<div class="filters"><p class="muted">${t('Ostatnie 200 prób z 30 dni.')}</p><form method="post"><button name="_action" value="clear">${t('Zdejmij blokady')}</button></form></div><div class="table-wrap"><table class="list"><thead><tr><th>${t('Login')}</th><th>${t('Adres IP')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
          : `${now_}<div class="panel empty">${t('Nie było nieudanych logowań.')}</div>`;
      },
    });
  },
} satisfies Plugin;
