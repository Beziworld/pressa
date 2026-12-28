import { createHmac } from 'node:crypto';
import { t } from './i18n.ts';
import { encryptionKey, option } from './options.ts';
import { sign, signedEquals } from './render.ts';
import { escapeHtml } from './util.ts';

const QUICKEST = 1500;
const LONGEST = 864e5;
/** Verdict on a sender: a program that filled the trap, a form sent too fast or too late, or a person. */
export type Verdict = 'bot' | 'time' | 'human';

/** How hard the puzzle of a browser is, in leading zero bits: a moment that nobody notices, or a good part of a second during an attack. */
export const effort = (strict: boolean): number => (strict ? 17 : 12);
const isGuarded = (): boolean =>
  option('spam_guard') === 'strict' || (option('spam_guard') === 'auto' && option('spam_until', '') > new Date().toISOString());
/** Hidden inputs that tell people from programs without any outside service: a trap and a signed moment of display. */
export function trapHtml(purpose: string): string {
  const stamp = String(Date.now());
  return `<p hidden><input name="website_confirm" tabindex="-1" autocomplete="off" aria-label="${escapeHtml(t('Zostaw puste'))}"></p><input type="hidden" name="stamp" value="${stamp}"><input type="hidden" name="check" value="${sign(`${purpose}:${stamp}`)}"><input type="hidden" name="work" data-bits="${effort(isGuarded())}">${option('spam_turnstile_key') ? `<div class="cf-turnstile" data-sitekey="${escapeHtml(option('spam_turnstile_key'))}"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : ''}`;
}
export function judge(purpose: string, read: (name: string) => string): Verdict {
  if (read('website_confirm')) return 'bot';
  const age = Date.now() - Number(read('stamp'));
  return signedEquals(`${purpose}:${read('stamp')}`, read('check')) && age >= QUICKEST && age <= LONGEST ? 'human' : 'time';
}

/** The address of a visitor is stored only as a keyed hash that serves the sending limits. */
export const visitorKey = (purpose: string, address: string): string =>
  createHmac('sha256', encryptionKey()).update(`${purpose}:${address}`).digest('hex').slice(0, 32);

/** Whether a text or a sender matches the list of the owner, which has a word, phrase, email or IP address in each line. */
export function isBlocked(list: string, texts: string[], address: string): boolean {
  const haystack = texts.join('\n').toLowerCase();
  return list
    .split('\n')
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean)
    .some((line) => line === address.toLowerCase() || haystack.includes(line));
}
