import { AsyncLocalStorage } from 'node:async_hooks';
import type { User } from './users.ts';

/** The request a page is being made for. */
export interface Visit {
  /** The page being made, known once its address has been read. */
  page?: {
    context: import('./hooks.ts').PageContext;
    options: Record<string, any>;
    /** Theme of the page, which differs in a preview. */ theme?: string;
  };
  request: Request;
  url: URL;
  user: User | null;
  address: string;
  /** Entry opened with a link for people without an account. */ shared?: number;
  /** Account whose owner has signed in with something nobody can guess, such as a passkey. */
  proven?: number;
}
const store = ((globalThis as unknown as { __pressaVisit?: AsyncLocalStorage<Visit> }).__pressaVisit ??= new AsyncLocalStorage());
export const duringVisit = <T>(visit: Visit, work: () => T): T => store.run(visit, work);
/**
 * Who a block or a shortcode is shown to, for parts such as a basket that differ from person to
 * person. A page with such a part must not be kept for others: return false from `cache.page`.
 */
export const currentVisit = (): Visit | undefined => store.getStore();
/** For whom a part of a page is meant; empty for everybody. Kept pages are made for guests only, so they may differ. */
export type Whom = 'guests' | 'members';
export const whom = (value: unknown): Whom | undefined => (value === 'guests' || value === 'members' ? value : undefined);
export const meantFor = (value: unknown): boolean => !whom(value) || (value === 'members') === !!currentVisit()?.user;
export const cookieOf = (request: Request, name: string): string =>
  new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(request.headers.get('cookie') ?? '')?.[1] ?? '';
