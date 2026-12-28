import { createHmac, timingSafeEqual } from 'node:crypto';
import { instanceKey } from './options.ts';

const SIGNED_FOR = 60_000;
/** Signature of a call from the command line. It covers the time and the subject. */
export const signCall = (stamp: string, subject: string): string =>
  createHmac('sha256', instanceKey()).update(`${stamp}:${subject}`).digest('base64url');
/** Checks a call from the command line; the addresses that use it are of no use to anyone else. */
export function isSigned(request: Request, subject: string): boolean {
  const stamp = request.headers.get('x-pressa-time') ?? '';
  const expected = Buffer.from(signCall(stamp, subject));
  const actual = Buffer.from(request.headers.get('x-pressa-signature') ?? '');
  return (
    request.method === 'POST' &&
    Math.abs(Date.now() - Number(stamp)) < SIGNED_FOR &&
    expected.length === actual.length &&
    timingSafeEqual(expected, actual)
  );
}
