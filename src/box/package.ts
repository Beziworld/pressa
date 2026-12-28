import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Things } from './box.ts';

/** Description of a packaged plugin. It stands inside of the signed part, so nobody can change it on the way. */
export interface Manifest {
  format: 1;
  slug: string;
  name: string;
  version: string;
  author: string;
  description: string;
  homepage?: string;
  license?: string;
  /** Versions of Pressa it works with, such as `>=1.0 <2`. */
  pressa: string;
  needs: PackageNeeds;
  settings: any[];
  provides?: string[];
  tables?: Record<string, TableDefinition>;
  things: Things;
}
export interface PackageNeeds {
  network?: string[];
  mail?: boolean;
  files?: boolean;
  schedule?: boolean;
  accounts?: boolean;
  /** Reading drafts and writing entries. */ content?: boolean;
  /** Scripts and styles of its own on the pages of the site. */ scripts?: boolean;
}
export type ColumnKind = 'text' | 'long' | 'int' | 'number' | 'bool' | 'date';
export interface TableDefinition {
  columns: Record<string, ColumnKind>;
  index?: string[];
}
export interface OpenPackage {
  manifest: Manifest;
  files: Map<string, Buffer>;
  /** Fingerprint of the key of the author. */ key: string;
  publicKey: string;
}

const LIMIT = 5 * 1048576;
const FILES = /^(?:manifest\.json|plugin\.mjs|client\.js|style\.css|icon\.svg|README\.md|lang\/[a-z]{2}\.json)$/;
export const SLUG = /^[a-z][a-z0-9-]{1,40}$/;
export const fingerprint = (publicKey: string): string =>
  (createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex').slice(0, 32).match(/.{4}/g) ?? []).join(' ');
export function makeKeys(): { publicKey: string; privateKey: string } {
  const pair = generateKeyPairSync('ed25519');
  return {
    publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  };
}
export const publicOf = (privateKey: string): string =>
  createPublicKey(createPrivateKey({ key: Buffer.from(privateKey, 'base64'), type: 'pkcs8', format: 'der' }))
    .export({ type: 'spki', format: 'der' })
    .toString('base64');

/** Files in one block: a line of JSON with their sizes, then their bytes. Simpler than an archive, with no paths or links to escape through. */
function join(files: Map<string, Buffer>): Buffer {
  const list = [...files].sort(([a], [b]) => a.localeCompare(b));
  return Buffer.concat([
    Buffer.from(`${JSON.stringify(list.map(([name, data]) => [name, data.length]))}\n`),
    ...list.map(([, data]) => data),
  ]);
}
function split(data: Buffer): Map<string, Buffer> {
  const end = data.indexOf(10);
  const list = JSON.parse(data.subarray(0, end).toString()) as [string, number][];
  const files = new Map<string, Buffer>();
  let at = end + 1;
  for (const [name, size] of list) {
    if (!FILES.test(name) || !Number.isInteger(size) || size < 0 || at + size > data.length || files.has(name)) throw new Error('names');
    files.set(name, data.subarray(at, at + size));
    at += size;
  }
  return files;
}
const HEAD = 'PRESSA-PLUGIN-1\n';
export function seal(files: Map<string, Buffer>, privateKey: string): Buffer {
  for (const name of files.keys()) if (!FILES.test(name)) throw new Error(`Tego pliku nie może być w paczce: ${name}`);
  const body = gzipSync(join(files), { level: 9 });
  if (body.length > LIMIT) throw new Error('Paczka jest za duża, najwyżej 5 MB.');
  const mark = sign(null, body, createPrivateKey({ key: Buffer.from(privateKey, 'base64'), type: 'pkcs8', format: 'der' })).toString(
    'base64',
  );
  return Buffer.concat([Buffer.from(`${HEAD}${JSON.stringify({ key: publicOf(privateKey), mark })}\n`), body]);
}
/** Opens a package whose signature is right. Nothing in it is looked at before that. */
export function open(data: Buffer): OpenPackage {
  try {
    if (data.length > LIMIT + 4096 || data.subarray(0, HEAD.length).toString() !== HEAD) throw new Error('head');
    const end = data.indexOf(10, HEAD.length);
    const { key, mark } = JSON.parse(data.subarray(HEAD.length, end).toString()) as { key: string; mark: string };
    const body = data.subarray(end + 1);
    if (!verify(null, body, createPublicKey({ key: Buffer.from(key, 'base64'), type: 'spki', format: 'der' }), Buffer.from(mark, 'base64')))
      throw new Error('mark');
    const files = split(gunzipSync(body, { maxOutputLength: LIMIT * 6 }));
    const manifest = JSON.parse(files.get('manifest.json')?.toString() ?? '') as Manifest;
    checkManifest(manifest);
    if (!files.has('plugin.mjs')) throw new Error('files');
    return { manifest, files, key: fingerprint(key), publicKey: key };
  } catch (error) {
    throw error instanceof ManifestError ? error : new Error('To nie jest prawidłowa paczka wtyczki albo jej podpis się nie zgadza.');
  }
}
class ManifestError extends Error {}
const COLUMNS: ColumnKind[] = ['text', 'long', 'int', 'number', 'bool', 'date'];
export function checkManifest(manifest: Manifest): void {
  const bad = (text: string): never => {
    throw new ManifestError(`Opis wtyczki jest nieprawidłowy: ${text}`);
  };
  if (manifest?.format !== 1) bad('format');
  if (!SLUG.test(manifest.slug)) bad('slug');
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(manifest.version)) bad('version');
  for (const name of ['name', 'author', 'description', 'pressa'] as const)
    if (typeof manifest[name] !== 'string' || !manifest[name].trim() || manifest[name].length > 500) bad(name);
  const { network = [] } = manifest.needs ?? bad('needs');
  if (!Array.isArray(network) || network.some((host) => typeof host !== 'string' || !/^(\*|(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+)$/i.test(host)))
    bad('needs.network');
  if (!Array.isArray(manifest.settings) || typeof manifest.things !== 'object') bad('settings');
  for (const [name, table] of Object.entries(manifest.tables ?? {}))
    if (
      !/^[a-z][a-z0-9_]{0,24}$/.test(name) ||
      !Object.keys(table.columns ?? {}).length ||
      Object.entries(table.columns).some(
        ([column, kind]) => !/^[a-z][a-z0-9_]{0,30}$/.test(column) || column === 'id' || !COLUMNS.includes(kind),
      ) ||
      (table.index ?? []).some((column) => !(column in table.columns))
    )
      bad(`tables.${name}`);
}

/** Whether a version is in a range such as `>=1.2 <2`, `^1.4.0` or `1.x`. */
export function fits(version: string, range: string): boolean {
  const parts = (text: string): number[] =>
    text
      .split('-')[0]
      .split('.')
      .map((one) => Number.parseInt(one, 10))
      .map((one) => (Number.isNaN(one) ? 0 : one))
      .concat([0, 0, 0])
      .slice(0, 3);
  const compare = (a: number[], b: number[]): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const now = parts(version);
  return range
    .trim()
    .split(/\s*\|\|\s*/)
    .some((choice) =>
      choice
        .split(/\s+/)
        .filter(Boolean)
        .every((rule) => {
          if (rule === '*') return true;
          const [, sign_ = '', text] = /^(>=|<=|>|<|=|\^|~)?v?(.+)$/.exec(rule) ?? [];
          const than = parts(text ?? '');
          if (sign_ === '>=') return compare(now, than) >= 0;
          if (sign_ === '<=') return compare(now, than) <= 0;
          if (sign_ === '>') return compare(now, than) > 0;
          if (sign_ === '<') return compare(now, than) < 0;
          if (sign_ === '^') return compare(now, than) >= 0 && (than[0] ? now[0] === than[0] : now[0] === 0 && now[1] === than[1]);
          if (sign_ === '~') return compare(now, than) >= 0 && now[0] === than[0] && now[1] === than[1];
          const given = (text ?? '')
            .split('.')
            .filter((one) => /^\d+$/.test(one))
            .map(Number);
          return given.every((one, index) => now[index] === one);
        }),
    );
}
export function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((text) => text.split('-')[0].split('.').map(Number));
  for (let at = 0; at < 3; at++) if (x[at] !== y[at]) return x[at] > y[at];
  return !a.includes('-') && b.includes('-');
}
