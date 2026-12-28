import { readdirSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { withLanguage } from '../src/core/i18n.ts';
import { setOption } from '../src/core/options.ts';
import { syncPlugins } from '../src/core/plugins.ts';
import { contentTypes, taxonomies } from '../src/core/types.ts';
import { freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  await setOption(
    'active_plugins',
    readdirSync('plugins').filter((name) => name !== 'shared'),
  );
});
afterEach(async () => {
  await setOption('active_plugins', []);
  syncPlugins();
});

it('names content from plugins in the language of the person, whichever language came first', () => {
  withLanguage('en', false, () => syncPlugins());
  const names = (code: string): string[] =>
    withLanguage(code, false, () => [...contentTypes(), ...taxonomies()].flatMap((item) => [item.label, item.singular]));
  const [polish, english, german] = [names('pl'), names('en'), names('de')];
  expect(polish).toEqual(expect.arrayContaining(['Wydarzenia', 'Kursy', 'Kategoria produktów']));
  expect(english).toEqual(expect.arrayContaining(['Events', 'Courses', 'Product category']));
  expect(german).toEqual(expect.arrayContaining(['Veranstaltungen', 'Kurse', 'Produktkategorie']));
});
