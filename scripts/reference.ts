import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { ROUTES, SHAPES, type Property, type Route } from '../src/core/api-description.ts';
import { FIELD_LABELS } from '../src/core/fields.ts';
import { ACTIONS, FILTERS } from '../src/core/package-hooks.ts';

/**
 * Writes everything that repeats the code: the reference of the API and of plugins, the types of
 * the client for JavaScript and the classes of the one for PHP. `node scripts/reference.ts`
 * writes the files, and a test compares them with what this script would write.
 */
const root = path.join(import.meta.dirname, '..');
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');

const jsType = (kind: string): string => {
  if (kind.endsWith('?')) return `${jsType(kind.slice(0, -1))} | null`;
  if (kind.endsWith('[]')) return `${jsType(kind.slice(0, -2))}[]`;
  const map = /^map<(.+)>$/.exec(kind)?.[1];
  if (map) return `Record<string, ${jsType(map)}>`;
  return SHAPES[kind]
    ? kind
    : (({ integer: 'number', boolean: 'boolean', map: 'Record<string, any>', any: 'unknown', file: 'Blob' } as Record<string, string>)[
        kind
      ] ?? 'string');
};
const jsFields = (properties: Record<string, Property>, optional = false): string =>
  Object.entries(properties)
    .map(([name, { kind, about, rare }]) => `  /** ${about} */\n  ${name}${rare || optional ? '?' : ''}: ${jsType(kind)};`)
    .join('\n');
/** Lists that hold nothing but items are given by the client as plain lists. */
const onlyItems = (answer: string): string | undefined => {
  const properties = Object.entries(SHAPES[answer]?.properties ?? {});
  return properties.length === 1 && properties[0]![0] === 'items' ? properties[0]![1].kind : undefined;
};
/** A method of the client for a route: parts of the path come first, then the body or the query. */
function jsMethod({ name, path: address, query: asked, body, answer }: Route): string {
  const given = [...address.matchAll(/\{(\w+)\}/g)].map(([, part]) => `${part}: ${part === 'id' ? 'number | string' : 'string'}`);
  if (body) given.push(`input: ${body}`);
  if (asked) {
    const values = Object.entries(asked).map(([key, { kind }]) => `${key}?: ${jsType(kind)}`);
    given.push(`query?: { ${values.join('; ')} }`);
  }
  return `${name}(${given.join(', ')}): Promise<${answer ? jsType(onlyItems(answer) ?? answer) : 'void'}>;`;
}
const query = (name: string): string =>
  `export interface ${name[0].toUpperCase()}${name.slice(1)}Query {\n${jsFields(ROUTES.find((route) => route.name === name)!.query!, true)}\n}`;
function jsTypes(): string {
  return `// Written by scripts/reference.ts from src/core/api-description.ts.
${Object.entries(SHAPES)
  .map(
    ([name, { about, properties }]) =>
      `/** ${about} */\nexport interface ${name === 'Event' ? 'SiteEvent' : name} {\n${jsFields(properties)}\n}`,
  )
  .join('\n')
  .replace(/\bEvent\[\]/g, 'SiteEvent[]')}
${query('list')}
${query('media')}
export interface ClientOptions { /** Address of the site. */ url: string; /** Key from the Security screen of an account. Never put it in a page: it acts as that account. */ key?: string; /** Milliseconds to wait for an answer. */ timeout?: number; fetch?: typeof fetch }
export interface Client {
${ROUTES.filter(
  (route) =>
    !['list', 'entry', 'create', 'update', 'remove', 'terms', 'authors', 'media', 'upload', 'folders', 'events', 'preview'].includes(
      route.name,
    ),
)
  .map((route) => `  /** ${route.about} */\n  ${jsMethod(route)}`)
  .join('\n')}
  /** Entries of a type, newest first unless asked otherwise. */
  list(type: string, query?: ListQuery): Promise<EntryList>;
  /** Every entry of a list, read page by page. */
  all(type: string, query?: ListQuery): AsyncGenerator<Entry, void, void>;
  entry(type: string, id: number | string): Promise<Entry>;
  /** Like \`entry\`, with null when there is none. */
  find(type: string, id: number | string): Promise<Entry | null>;
  create(type: string, input: EntryInput): Promise<Entry>;
  update(type: string, id: number | string, input: EntryInput): Promise<Entry>;
  remove(type: string, id: number | string): Promise<void>;
  terms(taxonomy: string): Promise<Term[]>;
  authors(): Promise<Author[]>;
  media(query?: MediaQuery): Promise<MediaList>;
  upload(file: Blob, values?: { name?: string; title?: string; alt?: string; folder?: number }): Promise<Media>;
  folders(): Promise<Folder[]>;
  graphql<T = any>(query: string, variables?: Record<string, unknown>): Promise<T>;
  /** Events after the given number, for places without lasting connections. */
  eventsAfter(after?: number, names?: string[]): Promise<EventList>;
  /** Calls the handler for every change of the site and gives a function that ends it. */
  onEvent(handler: (event: SiteEvent) => void, options?: { names?: string[]; onError?: (error: Error) => void }): () => void;
  /** The entry with unsaved work, with the pass from the address opened by the editor. */
  preview(token: string): Promise<Entry>;
  /** Calls the handler with the entry now and after every change, and gives a function that ends it. */
  onPreview(token: string, handler: (entry: Entry) => void, options?: { onError?: (error: Error) => void }): () => void;
}
export declare class PressaError extends Error { status: number }
export declare function createClient(options: ClientOptions): Client;
`;
}

const phpType = (kind: string): string => {
  if (kind.endsWith('?')) return `?${phpType(kind.slice(0, -1))}`;
  if (kind.endsWith('[]') || kind.startsWith('map')) return 'array';
  return SHAPES[kind]
    ? kind
    : (({ integer: 'int', boolean: 'bool', any: 'mixed', date: '\\DateTimeImmutable' } as Record<string, string>)[kind] ?? 'string');
};
const phpDoc = (kind: string): string => {
  if (kind.endsWith('?')) return `${phpDoc(kind.slice(0, -1))}|null`;
  if (kind.endsWith('[]')) return `list<${phpDoc(kind.slice(0, -2))}>`;
  const map = /^map<(.+)>$/.exec(kind)?.[1];
  return map ? `array<string, ${phpDoc(map)}>` : kind === 'map' ? 'array<string, mixed>' : phpType(kind);
};
const phpValue = (kind: string, value: string): string => {
  const plain = kind.replace(/\?$/, '');
  const make = (one: string, from: string): string =>
    SHAPES[one] ? `${one}::from(${from})` : one === 'date' ? `new \\DateTimeImmutable(${from})` : from;
  const deep = /^map<(\w+)\[\]>$/.exec(plain)?.[1];
  if (deep && SHAPES[deep]) return `array_map(static fn (array $list): array => array_map(${deep}::from(...), $list), ${value} ?? [])`;
  const list = /^(\w+)\[\]$/.exec(plain)?.[1];
  if (list && SHAPES[list]) return `array_map(${list}::from(...), ${value})`;
  return kind.endsWith('?') && make(plain, value) !== value ? `isset(${value}) ? ${make(plain, value)} : null` : make(plain, value);
};
function phpClass(name: string): string {
  const { about, properties } = SHAPES[name];
  const all = Object.entries(properties);
  const lines = all.map(([key, { kind, about: text, rare }]) => {
    const type = phpType(kind);
    const nullable = rare && !type.startsWith('?') && type !== 'mixed';
    return `        /** @var ${phpDoc(kind)}${nullable ? '|null' : ''} ${text} */\n        public ${nullable ? '?' : ''}${type} $${key},`;
  });
  const values = all.map(
    ([key, { kind, rare }]) =>
      `            ${key}: ${rare && !kind.endsWith('?') ? (phpValue(kind, `$data['${key}']`) === `$data['${key}']` ? `$data['${key}'] ?? null` : `isset($data['${key}']) ? ${phpValue(kind, `$data['${key}']`)} : null`) : kind.endsWith('?') && phpValue(kind, `$data['${key}']`) === `$data['${key}']` ? `$data['${key}'] ?? null` : phpValue(kind, `$data['${key}']`)},`,
  );
  return `<?php

declare(strict_types=1);

namespace Pressa;

/** ${about} Written by scripts/reference.ts. */
final readonly class ${name}
{
    public function __construct(
${lines.join('\n')}
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
${values.join('\n')}
        );
    }
}
`;
}

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const table = (properties: Record<string, Property>): string =>
  `| Name | Kind | About |\n| --- | --- | --- |\n${Object.entries(properties)
    .map(([name, { kind, about }]) => `| \`${name}\` | \`${cell(kind)}\` | ${cell(about)} |`)
    .join('\n')}`;
const KEYS = { none: 'not needed', read: 'needed', write: 'needed, with the right to write', preview: 'the pass of a preview' };
function restReference(): string {
  return `<!-- Written by \`npm run reference\`. Change src/core/api-description.ts instead. -->
# REST reference

Addresses begin with \`/api/v1\`. The same list in the OpenAPI 3.1 format is at \`/api/v1/openapi.json\` of every site. How keys and permissions work is in [REST, GraphQL and MCP](api.md).

A kind with \`?\` may be null, and one with \`[]\` is a list. \`map<Term[]>\` is an object whose values are lists of terms.

## Requests

${ROUTES.map((route) => `### \`${route.method} ${route.path}\`\n\n${route.about}\n\n- Key: ${KEYS[route.key]}.\n- Answer: ${route.answer ? `[${route.answer}](#${route.answer.toLowerCase()})` : 'empty'}${route.status ? `, status ${route.status}` : ''}.${route.body ? `\n- Body: [${route.body}](#${route.body.toLowerCase()}) as JSON.` : ''}${route.query ? `\n\n${table(route.query)}` : ''}${route.form ? `\n\nFields of the form:\n\n${table(route.form)}` : ''}`).join('\n\n')}

## Shapes

${Object.entries(SHAPES)
  .map(([name, { about, properties }]) => `### ${name}\n\n${about}\n\n${table(properties)}`)
  .join('\n\n')}
`;
}

const printer = ts.createPrinter({ removeComments: true });
/** Members of an interface with the comments written next to them. */
function members(file: string, name: string): { name: string; type: string; about: string }[] {
  const source = read(file);
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = tree.statements.find((item): item is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(item) && item.name.text === name);
  if (!found) throw new Error(`${file} no longer has ${name}.`);
  return found.members.map((member) => ({
    name: member.name ? member.name.getText(tree).replace(/^'|'$/g, '') : '',
    type: printer
      .printNode(ts.EmitHint.Unspecified, member, tree)
      .replace(/;$/, '')
      .replace(/^\s*(?:'[^']+'|[\w$]+)\??(?::\s*)?/, ''),
    about: (ts.getLeadingCommentRanges(source, member.getFullStart()) ?? [])
      .filter((range) => range.kind === ts.SyntaxKind.MultiLineCommentTrivia)
      .map((range) =>
        source
          .slice(range.pos, range.end)
          .replace(/^\/\*\*?|\*\/$/g, '')
          .replace(/^\s*\* ?/gm, '')
          .trim(),
      )
      .join(' ')
      .replace(/\s+/g, ' '),
  }));
}
const list = (file: string, name: string, second: string): string =>
  `| Name | ${second} | About |\n| --- | --- | --- |\n${members(file, name)
    .filter((member) => member.name && !member.name.startsWith('['))
    .map((member) => `| \`${member.name}\` | \`${cell(member.type)}\` | ${cell(member.about)} |`)
    .join('\n')}`;
function pluginReference(): string {
  return `<!-- Written by \`npm run reference\` from the types in the code. -->
# Reference for plugins and themes

How to begin is in [Plugins](plugins.md) and [Themes](themes.md). What stays the same in every 1.x is in [Compatibility](compatibility.md).

## Plugins installed in the panel

\`definePlugin\` takes:

${list('src/box/api.ts', 'BoxPlugin', 'Kind')}

\`register\` gets \`api\`:

${list('src/box/api.ts', 'BoxApi', 'Kind')}

Actions it can hear: ${Object.keys(ACTIONS)
    .map((name) => `\`${name}\``)
    .join(', ')}, and those of other plugins named \`plugin:event\`.

Filters it can take part in: ${Object.entries(FILTERS)
    .map(([name, { scripts }]) => `\`${name}\`${scripts ? ' (with \`scripts\`)' : ''}`)
    .join(', ')}.

What such a plugin may ask for in \`needs\`:

${list('src/box/package.ts', 'PackageNeeds', 'Kind')}

## Plugins in the code of the site

${list('src/core/plugins.ts', 'Plugin', 'Kind')}

\`register\` and \`setup\` of a theme get \`api\`:

${list('src/core/plugins.ts', 'PluginApi', 'Kind')}

## Fields

Kinds: ${Object.keys(FIELD_LABELS)
    .map((name) => `\`${name}\``)
    .join(', ')}.

${list('src/core/fields.ts', 'Field', 'Kind')}

## Actions

An action tells that something has happened.

${list('src/core/hooks.ts', 'Actions', 'What it gives')}

## Filters

A filter gets a value and returns it, changed or not.

${list('src/core/hooks.ts', 'Filters', 'What it gets')}

## Theme

${list('src/core/themes.ts', 'Theme', 'Kind')}
`;
}

/** Every file with the text it should have. */
export function written(): Record<string, string> {
  return {
    'docs/reference-api.md': restReference(),
    'docs/reference-plugins.md': pluginReference(),
    'clients/js/index.d.ts': jsTypes(),
    ...Object.fromEntries(
      Object.keys(SHAPES)
        .filter((name) => name !== 'EntryInput')
        .map((name) => [`clients/php/src/${name}.php`, phpClass(name)]),
    ),
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  for (const [file, text] of Object.entries(written())) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  console.log(Object.keys(written()).join('\n'));
}
