import { createHash, createHmac } from 'node:crypto';
import bcrypt from 'bcryptjs';

/**
 * Passwords brought from another system. Their old hashes are weaker than ours and are never kept
 * as they are: only the salt stays, and what the old method would make of the password is hashed
 * again with the present one. After the first sign-in an ordinary hash takes its place.
 */
const LETTERS = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
function portable(password: string, setting: string): string {
  const rounds = LETTERS.indexOf(setting[3]);
  if (rounds < 7 || rounds > 24) return '';
  let hash = createHash('md5')
    .update(setting.slice(4, 12) + password)
    .digest();
  for (let turn = 2 ** rounds; turn > 0; turn--)
    hash = createHash('md5')
      .update(Buffer.concat([hash, Buffer.from(password)]))
      .digest();
  let out = '';
  for (let at = 0; at < 16;) {
    let value = hash[at++];
    out += LETTERS[value & 63];
    if (at < 16) value |= hash[at] << 8;
    out += LETTERS[(value >> 6) & 63];
    if (at++ >= 16) break;
    if (at < 16) value |= hash[at] << 16;
    out += LETTERS[(value >> 12) & 63];
    if (at++ >= 16) break;
    out += LETTERS[(value >> 18) & 63];
  }
  return setting.slice(0, 12) + out;
}
/** What of an old hash has to be kept to work it out again. Null when the kind is not known. */
export function settingOf(hash: string): string | null {
  if (/^\$[PH]\$[./0-9A-Za-z]{31}$/.test(hash)) return hash.slice(0, 12);
  const found = /^(\$wp)?(\$2[aby]\$(\d\d)\$[./0-9A-Za-z]{22})[./0-9A-Za-z]{31}$/.exec(hash);
  // More rounds than this would let somebody hold the server up with sign-in attempts.
  return found && Number(found[3]) <= 14 ? `${found[1] ?? ''}${found[2]}` : null;
}
/** The old hash of a password, worked out from its setting. */
export async function oldHash(password: string, setting: string): Promise<string> {
  if (/^\$[PH]\$/.test(setting)) return portable(password, setting);
  const wordpress = setting.startsWith('$wp');
  const salt = wordpress ? setting.slice(3) : setting;
  const given = wordpress ? createHmac('sha384', 'wp-sha384').update(password.trim()).digest('base64') : password;
  return `${wordpress ? '$wp' : ''}${await bcrypt.hash(given, salt.replace(/^\$2y/, '$2b'))}`.replace('$2b$', () => salt.slice(0, 4));
}
