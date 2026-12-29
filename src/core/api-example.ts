import { ROUTES, SHAPES, type Route } from './api-description.ts';

/** Values that stand in examples for the parts of an address. */
const PARTS: Record<string, string> = { type: 'post', taxonomy: 'category', key: '1', id: '1', place: 'primary' };
/** Names of the parts of an address, in the order in which they stand in it. */
export const partsOf = (route: Route): string[] => [...route.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
export const partExample = (name: string): string => PARTS[name] ?? '1';
const valueOf = (kind: string, name: string): unknown => {
  const plain = kind.replace(/\?$/, '');
  if (plain.endsWith('[]')) return [];
  if (plain === 'integer') return 1;
  if (plain === 'boolean') return true;
  if (plain === 'date') return '2030-01-01T09:00:00.000Z';
  if (plain === 'html') return '<p>Text</p>';
  if (plain === 'string') return name === 'status' ? 'draft' : name === 'language' ? 'en' : 'Text';
  return {};
};
/** A short body: what has to be given, or the first properties when nothing has to. */
export function bodyExample(shape: string): Record<string, unknown> {
  const all = Object.entries(SHAPES[shape]?.properties ?? {});
  const needed = all.filter(([, property]) => !property.rare);
  return Object.fromEntries((needed.length ? needed : all.slice(0, 1)).map(([name, { kind }]) => [name, valueOf(kind, name)]));
}
/** Closes a value in quotation marks for a shell, whatever it holds. */
const quoted = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;
/** A ready command for a terminal. The key is a word to replace, never a real one. */
export function curlOf(route: Route, base: string): string {
  const address = `${base}${route.path === '/' ? '' : route.path.replace(/\{(\w+)\}/g, (_, name: string) => partExample(name))}`;
  const lines = [`curl ${route.method === 'GET' ? '' : `-X ${route.method} `}${quoted(address)}`];
  if (route.key === 'read' || route.key === 'write') lines.push(`-H 'Authorization: Bearer YOUR_KEY'`);
  if (route.body) lines.push(`-H 'Content-Type: application/json'`, `-d ${quoted(JSON.stringify(bodyExample(route.body)))}`);
  for (const [name, { kind, rare }] of Object.entries(route.form ?? {}))
    if (!rare) lines.push(`-F ${quoted(`${name}=${kind === 'file' ? '@picture.jpg' : valueOf(kind, name)}`)}`);
  return lines.join(' \\\n  ');
}
/** The API answers to keys alone and never to the session of the panel, so only what everybody may read can be tried there. */
export const isTriable = (route: Route): boolean => route.method === 'GET' && route.key === 'none';
/** Operations by the first part of their address, in the order of the description. */
export function groupedRoutes(): Map<string, Route[]> {
  const groups = new Map<string, Route[]>();
  for (const route of ROUTES) {
    const name = route.path.split('/')[1] ?? '';
    groups.set(name, [...(groups.get(name) ?? []), route]);
  }
  return groups;
}
