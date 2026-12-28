import { randomBytes } from 'node:crypto';
import { hasForeignPlugins } from './plugins.ts';
import { currentVisit } from './visit.ts';

/**
 * Scripts of the panel. The browser runs only files of the application and scripts that carry the
 * key of this one page, so text that found its way into a screen as a script stays text.
 */
const keys = new WeakMap<object, string>();
/** The key of the page being made; empty outside of a request. */
export function scriptKey(): string {
  const visit = currentVisit();
  if (!visit) return '';
  let key = keys.get(visit);
  if (!key) keys.set(visit, (key = randomBytes(16).toString('base64')));
  return key;
}
/** A script written by a plugin for its own screen. Values never belong inside; pass them in data attributes. */
export const panelScript = (code: string): string => `<script nonce="${scriptKey()}">${code}</script>`;
/** The rule for browsers. A plugin of somebody else that runs inside of the application may print scripts of its own, so the rule waits for sites without one. */
export const panelPolicy = (): string => (hasForeignPlugins() ? '' : `; script-src 'self' 'nonce-${scriptKey()}'`);
