import { globSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const FOLDER = 'src/pages/admin/';
/**
 * Screens open to everybody who is signed in, or to everybody, each with the reason. A new screen
 * has to ask for a capability or be named here on purpose.
 */
const OPEN: Record<string, string> = {
  '[...missing].astro': 'says that an address does not exist',
  'app-icon.ts': 'an icon',
  'app.webmanifest.ts': 'the name and icons of the panel',
  'sw.js.ts': 'a script without data',
  'install.astro': 'works only before the installation',
  'login.astro': 'the way in',
  'reset.astro': 'the way in',
  'register.astro': 'the way in, closed by a setting',
  'passkey.ts': 'the way in and keys of the own account',
  'guest.astro': 'the way in with a pass',
  'sure.astro': 'asks for the own password',
  'security.astro': 'the own account',
  'manual/[...slug].astro': 'the manual',
  'undo.astro': 'own operations',
  'pins.ts': 'own choices about the panel',
  'my-menu.astro': 'the own menu of the panel',
  'ask/[id].astro': 'asks the author for access',
};
const ASKS = /\b(can|can[A-Z]\w*|may[A-Z]\w*|holds|allows|isWriter|levelOf|commandsFor)\(/;

it('has no screen of the panel that forgets to ask who may see it', () => {
  const files = globSync(`${FOLDER}**/*.{astro,ts}`).map((file) => file.replaceAll('\\', '/').slice(FOLDER.length));
  expect(files.length).toBeGreaterThan(60);
  expect(files.filter((file) => !(file in OPEN) && !ASKS.test(readFileSync(FOLDER + file, 'utf8')))).toEqual([]);
  expect(Object.keys(OPEN).filter((file) => !files.includes(file))).toEqual([]);
});
