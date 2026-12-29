import { all } from './db.ts';
import { PANEL, SOURCE, mainLanguage, t } from './i18n.ts';
import { handOver } from './mail.ts';
import { option } from './options.ts';
import { addChannel, send } from './outbox.ts';
import { siteUrl } from './render.ts';
import { escapeHtml } from './util.ts';

/** Who learns about a new address: everybody who can sign in. */
export const movedReaders = (): Promise<{ id: number; email: string; language: string }[]> =>
  all("SELECT id, email, language FROM {users} WHERE disabled = 0 AND no_account = 0 AND email <> '' ORDER BY id");

/** Puts one letter for each account on the list of things to send, so a mail server that is down for a while loses none of them. */
export async function tellMoved(from: string): Promise<number> {
  const people = await movedReaders();
  for (const { id } of people) await send('moved', t('Nowy adres strony'), { id, from });
  return people.length;
}
addChannel('moved', async ({ id, from }: { id: number; from: string }) => {
  // The account may have been closed while the letter was waiting.
  const person = (await movedReaders()).find((one) => Number(one.id) === id);
  if (!person) return;
  const code = PANEL.includes(person.language) ? person.language : PANEL.includes(mainLanguage()) ? mainLanguage() : SOURCE;
  const say = (text: string, values?: Record<string, string>): string => t(text, values, code);
  const address = siteUrl('/admin/login');
  await handOver({
    // It says where to sign in, so waiting for it in the panel makes no sense.
    direct: true,
    to: person.email,
    subject: say('Nowy adres strony: {site}', { site: option('site_title') }),
    html: `<p>${escapeHtml(say('Strona {site} ma nowy adres. Do panelu zalogujesz się teraz tutaj:', { site: option('site_title') }))}</p><p><a href="${escapeHtml(address)}">${escapeHtml(address)}</a></p><p>${escapeHtml(say('Poprzedni adres: {address}. Login i hasło się nie zmieniły. Klucz dostępu z poprzedniej domeny trzeba dodać na nowo.', { address: from }))}</p>`,
  });
});
