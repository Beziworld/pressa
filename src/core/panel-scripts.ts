import { randomBytes } from 'node:crypto';
import { t } from './i18n.ts';
import { option, setOption } from './options.ts';
import { foreignPlugins, hasForeignPlugins } from './plugins.ts';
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
/** The word about wasm lets the decoder of photographs from iPhones start; it does not let text run as a script. */
const RULE = (): string => `script-src 'self' 'nonce-${scriptKey()}' 'wasm-unsafe-eval'`;
/** Text turns into markup in the panel only through the named rules, which take scripts out of it. Browsers report every other place. */
const TYPES = "require-trusted-types-for 'script'; trusted-types pressa default ProseMirrorClipboard";
/** Where the panel may send data from the browser: to the site only, so a stolen screen has no way out. */
const CONNECT = "connect-src 'self' blob: data:";
/** The editor also brings pictures of a pasted text from the places they lie in. */
const isEditor = (): boolean => !!currentVisit()?.url.pathname.startsWith('/admin/content/');
/** The rule for browsers. A plugin of somebody else that runs inside of the application may print scripts of its own, so the part about scripts waits for sites without one. */
export const panelPolicy = (): string => `; ${CONNECT}${isEditor() ? ' https: http:' : ''}${hasForeignPlugins() ? '' : `; ${RULE()}`}`;
/** What browsers only report: the rule that waits, and markup made outside of the common place. */
export const panelTrial = (): string => `${hasForeignPlugins() ? `${RULE()} 'report-sample'; ` : ''}${TYPES}; report-uri /pressa/scripts`;
const STOPPED = 'panel_stopped';
/** Notes a screen whose script the full rule would stop. Reports may come from anybody, so only a plain address of the panel is kept. */
export async function noteStopped(place: string): Promise<void> {
  const list = option<string[]>(STOPPED, []);
  if (!/^\/admin(\/[\w.-]+)*$/.test(place) || place.length > 120 || list.includes(place) || list.length >= 20) return;
  await setOption(STOPPED, [...list, place]);
}
/** Says who has switched that rule off, because a protection that is missing in silence is taken for one that works. */
export function policyWarning(): string {
  const names = foreignPlugins().map((name) => t(name));
  if (!names.length) return '';
  const places = option<string[]>(STOPPED, []);
  return [
    t(
      'Ochrona panelu przed obcymi skryptami jest wyłączona, bo działają wtyczki spoza Pressy: {names}. Wyłącz je albo poproś autora o wydanie w paczce, a ochrona wróci sama.',
      { names: names.join(', ') },
    ),
    places.length ? t('Ich skrypty działają na ekranach: {places}.', { places: places.join(', ') }) : '',
  ]
    .filter(Boolean)
    .join(' ');
}
