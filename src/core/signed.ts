import { signedEquals } from './render.ts';

const SIGNED_FOR = 60_000;
/**
 * Checks a call from the command line, which signs the time and the subject with the key of the
 * site. The addresses that use it are therefore of no use to anyone else.
 */
export function isSigned(request: Request, subject: string): boolean {
  const stamp = request.headers.get('x-pressa-time') ?? '';
  return request.method === 'POST' && Math.abs(Date.now() - Number(stamp)) < SIGNED_FOR && signedEquals(`${stamp}:${subject}`, request.headers.get('x-pressa-signature') ?? '');
}
