import { sign, signedEquals } from './render.ts';

export const PHONE_COOKIE = 'pressa_look';
/** Key of an appearance that is not saved yet, for a phone without an account. It works for an hour and shows nothing but the look. */
export function phoneLook(user: number, theme: string, until = Date.now() + 36e5): string {
  const text = `${until}.${user}.${theme}`;
  return `${text}.${sign(`look:${text}`)}`;
}
export function readPhoneLook(key: string | undefined): { user: number; theme: string } | undefined {
  const parts = /^(\d{13})\.(\d+)\.([\w-]+)\.([\w-]+)$/.exec(key ?? '');
  if (!parts || Number(parts[1]) < Date.now() || !signedEquals(`look:${parts.slice(1, 4).join('.')}`, parts[4])) return undefined;
  return { user: Number(parts[2]), theme: parts[3] };
}
