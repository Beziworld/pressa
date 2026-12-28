import { isWriter } from '@/core/access';
import { siteUrl } from '@/core/render';
import { sessionUser } from '@/core/users';
import type { APIContext } from 'astro';

export const SIGNED = ['/pressa/schedule', '/pressa/config', '/pressa/hub', '/pressa/move', '/pressa/hello', '/pressa/copy', '/pressa/deploy', '/pressa/litespeed'];
export const OPEN = ['/admin/guest', '/admin/sw.js', '/admin/login', '/admin/passkey', '/admin/reset', '/admin/register', '/admin/install'];
export const OUTAGE = /^(ECONN|ETIMEDOUT|ENOTFOUND|PROTOCOL_|ER_(ACCESS_DENIED|DBACCESS|BAD_DB|CON_COUNT|SERVER_SHUTDOWN)|ERR_SQLITE)/;
/** What the runtime says of a body that is not the form its address waits for: the fault of the sender, so no fault of the site. */
export const UNREADABLE = /^(Content-Type was not one of|Failed to parse body as FormData)/;

const areaOf = (address: string): string => /^\/(admin|api|pressa)(?=\/|$)/.exec(address)?.[1] ?? '';
/**
 * Whether an address was read in two ways: a backslash hidden in it leads the router to one part
 * of the application and the rules of access to another. No honest address does that.
 */
export const isAmbiguous = (path: string, pattern = ''): boolean => !!areaOf(pattern) && areaOf(pattern) !== areaOf(path);

/** Accepts state-changing requests only from pages of this site. */
export function sameOrigin(request: Request, url: URL): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
  // The API ignores cookies, and the addresses of the command line check their own signature.
  if (url.pathname.startsWith('/api/') || SIGNED.includes(url.pathname)) return true;
  const origin = request.headers.get('origin');
  if (!origin || origin === 'null') return request.headers.get('sec-fetch-site') === 'same-origin';
  return [new URL(siteUrl()).host, request.headers.get('host') ?? url.host].includes(URL.canParse(origin) ? new URL(origin).host : '');
}

/** A visitor who has already left has no address any more. That is their right and not a fault of the site. */
export const addressOf = (context: APIContext): string => { try { return context.clientAddress ?? ''; } catch { return ''; } };
/** People who work on the site come in also from a blocked address, for example a shared one of an office. */
export const isStaff = async (session: string | undefined): Promise<boolean> => { const user = session ? await sessionUser(session) : null; return !!user && isWriter(user); };
