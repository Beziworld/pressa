import { json } from './db.ts';
import { t } from './i18n.ts';

/** The setup of a site by the name of a file, without the ending. */
export type ConfigFiles = Record<string, unknown>;
export const CONFIG_FILES = ['settings', 'content', 'menus', 'widgets', 'roles', 'plugins', 'theme', 'texts', 'seo', 'redirects'] as const;
export interface Change {
  file: string;
  path: string;
  kind: 'added' | 'changed' | 'removed';
  before: string;
  after: string;
}

/** Orders names of properties, so an unchanged site always gives the same text. The order of choices in a list has a meaning and stays. */
export function ordered(value: any, name = ''): any {
  if (Array.isArray(value)) return value.map((item) => ordered(item));
  if (!value || typeof value !== 'object') return value;
  const keys = Object.keys(value);
  return Object.fromEntries((name === 'options' ? keys : keys.sort()).map((key) => [key, ordered(value[key], key)]));
}
export const configText = (value: unknown): string => `${JSON.stringify(ordered(value), null, 2)}\n`;

/** Reads files given by their names, such as `config/menus.json`. */
export function parseConfig(files: { name: string; text: string }[]): ConfigFiles {
  return Object.fromEntries(
    files.flatMap(({ name, text }) => {
      const key = name
        .split('/')
        .at(-1)!
        .match(/^([a-z]+)\.json$/)?.[1];
      if (!key || !(CONFIG_FILES as readonly string[]).includes(key)) return [];
      const value = json<unknown>(text, undefined);
      if (value === undefined) throw new Error(t('Plik {name}.json ma nieprawidłową zawartość.', { name: key }));
      return [[key, value]];
    }),
  );
}
