import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { dialect, get, insert, json, now, run, transaction, upsert } from './db.ts';
import { decrypt, encrypt, option } from './options.ts';
import { can, digest, findUser, type User } from './users.ts';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30;
const FAILURES = 10;
const LOCK_MINUTES = 15;
const CHALLENGE_MINUTES = 10;

export function base32(bytes: Buffer): string {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  return bits
    .match(/.{1,5}/g)!
    .map((part) => ALPHABET[parseInt(part.padEnd(5, '0'), 2)])
    .join('');
}
export function fromBase32(value: string): Buffer {
  const bits = [...value.toUpperCase().replace(/[^A-Z2-7]/g, '')]
    .map((char) => ALPHABET.indexOf(char).toString(2).padStart(5, '0'))
    .join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((part) => parseInt(part, 2)));
}

/** One-time code of a 30-second step, as described in RFC 6238 with SHA-1 and six digits. */
export function totp(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Returns the matching step, allowing for a clock that is off by one step, or null. */
export function matchStep(secret: string, code: string, time = Date.now()): number | null {
  const current = Math.floor(time / 1000 / STEP);
  return [current, current - 1, current + 1].find((step) => same(totp(secret, step), code)) ?? null;
}

const createCodes = (): string[] =>
  Array.from({ length: 10 }, () =>
    Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)])
      .join('')
      .replace(/^(.{5})/, '$1-'),
  );
const codeDigest = (code: string): string => digest(code.toUpperCase().replace(/[^A-Z2-7]/g, ''));

/** The company checks the second proof of people who can sign in only with its system. */
export const isRequired = (user: User): boolean =>
  !user.two_factor && !(user.external && option('sso_only') && !can(user, '*')) && option('two_factor_roles').includes(user.role);

/** Starts or resumes the setup. The secret does nothing until a code from the application confirms it. */
export async function beginSetup(user: User): Promise<{ secret: string; uri: string }> {
  const row = await get('SELECT secret, confirmed FROM {two_factor} WHERE user_id = ?', user.id);
  if (row?.confirmed) throw new Error('2FA jest już włączone.');
  let secret = row ? decrypt(row.secret) : '';
  if (!secret) {
    secret = base32(randomBytes(20));
    await upsert('two_factor', ['user_id'], {
      user_id: user.id,
      secret: encrypt(secret),
      confirmed: 0,
      last_step: 0,
      recovery: '[]',
      failures: 0,
      locked_until: null,
    });
  }
  const issuer = encodeURIComponent(option('site_title'));
  return { secret, uri: `otpauth://totp/${issuer}:${encodeURIComponent(user.login)}?secret=${secret}&issuer=${issuer}` };
}
/** Turns the second step on, signs out every session of the account and returns the recovery codes. */
export async function confirmSetup(user: User, code: string): Promise<string[]> {
  const row = await get('SELECT secret, confirmed FROM {two_factor} WHERE user_id = ?', user.id);
  const step = row && !row.confirmed ? matchStep(decrypt(row.secret), code.replace(/\s/g, '')) : null;
  if (step === null) throw new Error('Kod jest nieprawidłowy. Sprawdź, czy telefon ma dokładny czas.');
  const codes = createCodes();
  await transaction(async () => {
    await run(
      'UPDATE {two_factor} SET confirmed = 1, last_step = ?, recovery = ?, failures = 0, locked_until = NULL WHERE user_id = ?',
      step,
      JSON.stringify(codes.map(codeDigest)),
      user.id,
    );
    await run('DELETE FROM {sessions} WHERE user_id = ?', user.id);
  });
  return codes;
}
export async function renewCodes(user: User): Promise<string[]> {
  const codes = createCodes();
  await run('UPDATE {two_factor} SET recovery = ? WHERE user_id = ? AND confirmed = 1', JSON.stringify(codes.map(codeDigest)), user.id);
  return codes;
}
export const codesLeft = async (userId: number): Promise<number> =>
  json<string[]>((await get('SELECT recovery FROM {two_factor} WHERE user_id = ?', userId))?.recovery, []).length;
export const removeTwoFactor = async (userId: number): Promise<void> => {
  await run('DELETE FROM {two_factor} WHERE user_id = ?', userId);
};

/**
 * Accepts a code from the application or an unused recovery code. A code works once, and
 * repeated mistakes lock the second step of the account for a while.
 */
export async function checkCode(userId: number, input: string): Promise<boolean> {
  return transaction(async () => {
    // Attempts made at one moment go one after another, so each of them counts and none ends with a fault.
    const row = await get(
      `SELECT * FROM {two_factor} WHERE user_id = ? AND confirmed = 1${(await dialect()) === 'sqlite' ? '' : ' FOR UPDATE'}`,
      userId,
    );
    if (!row) return false;
    if (row.locked_until && row.locked_until > now()) return false;
    const code = input.replace(/\s/g, '');
    if (/^\d{6}$/.test(code)) {
      const step = matchStep(decrypt(row.secret), code);
      if (
        step !== null &&
        (
          await run(
            'UPDATE {two_factor} SET last_step = ?, failures = 0, locked_until = NULL WHERE user_id = ? AND last_step < ?',
            step,
            userId,
            step,
          )
        ).changes
      )
        return true;
    } else {
      const codes = json<string[]>(row.recovery, []);
      const used = codeDigest(code);
      if (
        codes.includes(used) &&
        (
          await run(
            'UPDATE {two_factor} SET recovery = ?, failures = 0, locked_until = NULL WHERE user_id = ? AND recovery = ?',
            JSON.stringify(codes.filter((item) => item !== used)),
            userId,
            row.recovery,
          )
        ).changes
      )
        return true;
    }
    await run('UPDATE {two_factor} SET failures = failures + 1 WHERE user_id = ?', userId);
    await run(
      'UPDATE {two_factor} SET failures = 0, locked_until = ? WHERE user_id = ? AND failures >= ?',
      new Date(Date.now() + LOCK_MINUTES * 6e4).toISOString(),
      userId,
      FAILURES,
    );
    return false;
  });
}

/** Remembers that the password was right while the second step is pending. */
export async function startChallenge(userId: number, remember: boolean): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await run('DELETE FROM {login_challenges} WHERE expires_at < ?', now());
  await insert('login_challenges', {
    token: digest(token),
    user_id: userId,
    remember,
    expires_at: new Date(Date.now() + CHALLENGE_MINUTES * 6e4).toISOString(),
  });
  return token;
}
export async function findChallenge(token?: string): Promise<{ user: User; remember: boolean } | null> {
  const row = token
    ? await get('SELECT user_id, remember FROM {login_challenges} WHERE token = ? AND expires_at > ?', digest(token), now())
    : undefined;
  const user = row && (await findUser(row.user_id));
  return user ? { user, remember: !!row.remember } : null;
}
export const endChallenge = async (token?: string): Promise<void> => {
  if (token) await run('DELETE FROM {login_challenges} WHERE token = ?', digest(token));
};
