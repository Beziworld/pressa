import { isIP } from 'node:net';
import { get } from '@/core/db';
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

export default {
  slug: 'limit-login',
  name: 'Ochrona logowania',
  version: '1.0.0',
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
      ],
    },
  ],
  register(api) {
    const since = (): string => new Date(Date.now() - api.settings().minutes * 6e4).toISOString();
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
    api.addFilter('login.allowed', async (reason, login, address) =>
      isFriend(address)
        ? reason
        : (reason ??
          ((await api.records.count('failed', { ref: network(address), since: since() })) >= api.settings().attempts ||
          (await isGuessed(login))
            ? t('Za dużo nieudanych prób. Spróbuj ponownie za {minutes} min.', { minutes: api.settings().minutes })
            : null)),
    );
    api.addAction('user.login_failed', async (login, address) => {
      await api.records.add('failed', { login: login.slice(0, 60) }, network(address));
      if (login) await api.records.add('account', null, (await accountOf(login)).ref);
    });
    const forget = async (before: Date): Promise<void> => {
      for (const kind of ['failed', 'account']) await api.records.prune(kind, before.toISOString());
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
      },
      render: async () => {
        const rows = (await api.records.list<{ login: string }>('failed', { perPage: 200 }))
          .map(
            (row) =>
              `<tr><td>${escapeHtml(row.data.login || t('rejestracja'))}</td><td><code>${escapeHtml(row.ref)}</code></td><td class="num">${formatDate(row.created_at, { dateStyle: 'medium', timeStyle: 'medium' })}</td></tr>`,
          )
          .join('');
        return rows
          ? `<div class="filters"><p class="muted">${t('Ostatnie 200 prób z 30 dni.')}</p><form method="post"><button name="_action" value="clear">${t('Zdejmij blokady')}</button></form></div><div class="table-wrap"><table class="list"><thead><tr><th>${t('Login')}</th><th>${t('Adres IP')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
          : `<div class="panel empty">${t('Nie było nieudanych logowań.')}</div>`;
      },
    });
  },
} satisfies Plugin;
