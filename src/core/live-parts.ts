import { asOwner, isMuted } from './permissions.ts';
import { escapeHtml } from './util.ts';
import type { User } from './users.ts';

/**
 * Small parts of a page that differ from person to person, such as the number of things in a
 * basket. The page itself is the same for everybody and stays in the memory; these parts are asked
 * for separately once it is open.
 */
export interface LiveVisit {
  request: Request;
  user: User | null;
  /** Address of the page the part stands on. */ path: string;
}
export type LivePart = (visit: LiveVisit, argument: string) => string | Promise<string>;
const store = globalThis as unknown as { __pressaLive?: Map<string, { run: LivePart; owner: string }> };
const parts = (): Map<string, { run: LivePart; owner: string }> => (store.__pressaLive ??= new Map());
export const registerLivePart = (name: string, run: LivePart, owner: string): void => void parts().set(name, { run, owner });
export const removeLiveParts = (owner: string): void => {
  for (const [name, part] of parts()) if (part.owner === owner) parts().delete(name);
};
const NAME = /^[\w-]{1,60}\/[\w-]{1,60}$/;
/** The place of a part. `before` is shown until the part comes, and stays for browsers without scripts. */
export const livePart = (name: string, before = '', argument = ''): string =>
  `<span data-use="live" data-part="${escapeHtml(name)}"${argument ? ` data-argument="${escapeHtml(argument.slice(0, 100))}"` : ''}>${before}</span>`;
/** Answers for several places of one page at once. A part that fails leaves its place as it is. */
export async function liveParts(wanted: { name: string; argument: string }[], visit: LiveVisit): Promise<(string | null)[]> {
  return Promise.all(
    wanted.slice(0, 30).map(async ({ name, argument }) => {
      const part = NAME.test(name) ? parts().get(name) : undefined;
      if (!part || isMuted(part.owner)) return null;
      try {
        return await asOwner(part.owner, () => part.run(visit, argument));
      } catch (error) {
        console.error(`[live] ${name}`, error);
        return null;
      }
    }),
  );
}
