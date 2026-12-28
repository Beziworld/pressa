import { createHash } from 'node:crypto';
import { t } from './i18n.ts';
import { option } from './options.ts';

/** Beginnings that lead every list of leaked passwords. What matters is the word, so digits and signs around it are left out. */
const COMMON = new Set(
  'password passwort haslo hasło qwerty qwertyuiop qwertz azerty zaq12wsx 1qaz2wsx qazwsx abc abcd abcdef admin administrator letmein welcome witaj monkey dragon master login user test start iloveyou kocham kochanie sunshine princess football baseball superman batman polska misiek bartek marcin karolina mateusz natalia monika kasia pressa wordpress'.split(
    ' ',
  ),
);
const ROWS = ['abcdefghijklmnopqrstuvwxyz', '01234567890123456789', 'qwertyuiopasdfghjklzxcvbnm', 'qwertzuiopasdfghjklyxcvbnm'];
const plain = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll('0', 'o')
    .replaceAll('1', 'i')
    .replaceAll('3', 'e')
    .replaceAll('4', 'a')
    .replaceAll('@', 'a')
    .replaceAll('$', 's')
    .replaceAll('5', 's');
/** The word a password is built on, without what people add in front of it and behind it. */
const cores = (low: string): string[] => [
  low.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, ''),
  low.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''),
  plain(low.replace(/^[^\p{L}@$]+|[^\p{L}]+$/gu, '')),
];

/** What is wrong with a password, found without asking anybody. `about` are words others know, such as the login. */
export function weakness(password: string, about: string[] = [], shortest = 10): string | null {
  if (password.length < shortest) return t('Hasło musi mieć co najmniej {count} znaków.', { count: shortest });
  const low = password.toLowerCase();
  const back = [...low].reverse().join('');
  if (new Set(low).size < 4 || ROWS.some((row) => row.includes(low) || row.includes(back)))
    return t('To hasło jest zbyt łatwe do odgadnięcia. Użyj kilku niepowiązanych słów albo menedżera haseł.');
  // The whole word counts, never a part of a longer one. With enough added to it the password is strong again.
  if (cores(low).some((word) => COMMON.has(word) && low.length - word.length < 12))
    return t('To hasło jest zbyt łatwe do odgadnięcia. Użyj kilku niepowiązanych słów albo menedżera haseł.');
  for (const word of about.map((item) => item.toLowerCase().trim()).filter((item) => item.length >= 4))
    if (low.includes(word) && password.length - word.length < 8)
      return t('Hasło nie może być oparte na loginie, imieniu ani adresie e-mail.');
  return null;
}
/** Words about an account that others may know. */
export const knownOf = (user: { login: string; email: string; name: string }): string[] => [
  user.login,
  user.email,
  user.email.split('@')[0],
  user.name,
  ...user.name.split(/\s+/),
];
/**
 * How many times a password was seen in known leaks. Only five characters of its fingerprint leave
 * the server, shared by hundreds of other passwords; the comparison happens here. Null when the
 * service does not answer, because nobody should be stopped by that.
 */
export async function leaks(password: string, ask: typeof fetch = fetch): Promise<number | null> {
  const print = createHash('sha1').update(password).digest('hex').toUpperCase();
  try {
    const answer = await ask(`https://api.pwnedpasswords.com/range/${print.slice(0, 5)}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'Pressa' },
      signal: AbortSignal.timeout(3000),
    });
    if (!answer.ok) return null;
    return Number(
      (await answer.text())
        .split('\n')
        .map((line) => line.trim().split(':'))
        .find(([rest]) => rest === print.slice(5))?.[1] ?? 0,
    );
  } catch {
    return null;
  }
}
/** Everything a new password has to pass, also the check against leaks when the owner switched it on. */
export async function passwordFault(password: string, about: string[] = [], role = ''): Promise<string | null> {
  const own = Number(option<{ role: string; length?: number }[]>('role_rules', []).find((rule) => rule.role === role)?.length) || 0;
  const weak = weakness(password, about, Math.max(10, Math.min(own, 128)));
  if (weak || !option('leak_check')) return weak;
  return (await leaks(password)) ? t('To hasło znamy z wycieków danych, więc ktoś może je wypróbować. Wybierz inne.') : null;
}
