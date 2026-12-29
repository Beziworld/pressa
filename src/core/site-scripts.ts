import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { option } from './options.ts';
import { findPlugin, pluginSettings } from './plugins.ts';
import { currentVisit } from './visit.ts';

/**
 * Scripts written into pages of the site. Each one that the application, a theme or a plugin prints
 * is noted by its hash for the page being made, and the browser runs only those. A script that got
 * into a page any other way, for example with the text of a comment, has no hash and does not run.
 */
const noted = new WeakMap<object, Set<string>>();
export const hashOf = (code: string): string => `'sha256-${createHash('sha256').update(code).digest('base64')}'`;
/** Whether hashes are needed at all, so that other sites do not pay for them. */
const isNeeded = (): boolean => (option('scripts_guard') && option('scripts_own')) || option('scripts_watch');
function note(code: string): void {
  const visit = currentVisit();
  if (!visit || !isNeeded()) return;
  let set = noted.get(visit);
  if (!set) noted.set(visit, (set = new Set()));
  set.add(hashOf(code));
}
/** Notes a script and returns it unchanged, for a template that writes the tag by itself. */
export function siteCode(code: string): string {
  note(code);
  return code;
}
/** A script for a page of the site. Values never belong inside as they are; put them through `JSON.stringify` and escape `<`. */
export const siteScript = (code: string): string => `<script>${siteCode(code)}</script>`;
/** Notes scripts in markup that comes from the code of a plugin or from the owner, and never from visitors. */
export function trustScripts(html: string): string {
  if (isNeeded() && html.includes('<script'))
    for (const [, attributes, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi))
      if (!/\ssrc\s*=/i.test(attributes) && !/type\s*=\s*["']?application\/(ld\+)?json/i.test(attributes)) note(code);
  return html;
}
let built: string[] | undefined;
/** Hashes of small scripts that the build has written straight into pages. */
function builtHashes(): string[] {
  if (!built) {
    // The file lies at the top of the built application, and this code may sit in a folder below it.
    const file = ['./', '../', '../../']
      .map((up) => new URL(`${up}inline-scripts.json`, import.meta.url))
      .find((place) => existsSync(place));
    built = file ? (JSON.parse(readFileSync(file, 'utf8')) as string[]) : [];
  }
  return built;
}
export const pageHashes = (): string[] => {
  const visit = currentVisit();
  return [...new Set([...builtHashes(), ...((visit && noted.get(visit)) ?? [])])];
};
/** Servers whose scripts the running plugins and the check against spam need. Whoever turns one on agrees to them. */
export const pluginServers = (): string[] => [
  ...new Set([
    ...(option('spam_turnstile_key') ? ['https://challenges.cloudflare.com'] : []),
    ...option('active_plugins').flatMap((slug) => {
      const { scripts } = findPlugin(slug) ?? {};
      const list = typeof scripts === 'function' ? scripts(pluginSettings(slug)) : (scripts ?? []);
      return list.flatMap((address) => (URL.canParse(address) && address.startsWith('https://') ? [new URL(address).origin] : []));
    }),
  ]),
];
const RULES = ['Content-Security-Policy', 'Content-Security-Policy-Report-Only'];
/** Adds a script to a page whose rule has been written already. */
export function admitScript(headers: [string, string][], code: string): [string, string][] {
  if (!code) return headers;
  return headers.map(([name, value]) =>
    RULES.some((rule) => rule.toLowerCase() === name.toLowerCase()) && /script-src [^;]*'sha256-/.test(value)
      ? [name, value.replace('script-src ', `script-src ${hashOf(code)} `)]
      : [name, value],
  );
}
