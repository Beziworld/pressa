import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { encryptionKey } from './options.ts';

/** What each plugin adds to a page that is being weighed: bytes of text and addresses of files. */
export interface Added {
  bytes: number;
  files: string[];
}
const store = ((globalThis as unknown as { __pressaWeighing?: AsyncLocalStorage<Record<string, Added>> }).__pressaWeighing ??=
  new AsyncLocalStorage());
export const WEIGH = 'x-pressa-weigh';
export const weighKey = (path: string): string => createHmac('sha256', encryptionKey()).update(`weigh:${path}`).digest('base64url');
export function isWeighing(request: Request, path: string): boolean {
  const [given, wanted] = [Buffer.from(request.headers.get(WEIGH) ?? ''), Buffer.from(weighKey(path))];
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
export function noting<T>(work: (added: () => Record<string, Added>) => T): T {
  const list: Record<string, Added> = {};
  return store.run(list, () => work(() => list));
}
const filesOf = (html: string): string[] =>
  [...html.matchAll(/<(?:script|img|link|iframe)\b[^>]*?\s(?:src|href)="([^"]+)"/g)].map((match) => match[1].replace(/&amp;/g, '&'));
export function noteGrowth(owner: string, before: string, after: string): void {
  const list = store.getStore();
  if (!list || owner === 'core' || before === after) return;
  const item = (list[owner] ??= { bytes: 0, files: [] });
  item.bytes += Math.max(0, Buffer.byteLength(after) - Buffer.byteLength(before));
  const old = new Set(filesOf(before));
  item.files.push(
    ...filesOf(after)
      .filter((file) => !old.has(file))
      .slice(0, 50),
  );
}
