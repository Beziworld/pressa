import { readFileSync } from 'node:fs';
import path from 'node:path';
import { printSchema } from 'graphql';
import ts from 'typescript';
import { beforeEach, expect, it } from 'vitest';
import { ROUTES, SHAPES } from '../src/core/api-description.ts';
import { EVENTS } from '../src/core/events.ts';
import { schema } from '../src/core/graphql.ts';
import { toolsFor } from '../src/core/mcp.ts';
import webhooks from '../plugins/webhooks/plugin.ts';
import { account, freshSite } from './setup.ts';

/**
 * What plugins, themes and other programs may rely on, written down in one file. A difference
 * stops the build, so nothing of it changes by accident. After a change made on purpose, and
 * allowed by docs/compatibility.md, `npx vitest run tests/public-api.test.ts -u` writes it anew.
 */
const TYPES: Record<string, string[]> = {
  plugins: ['Plugin', 'PluginApi', 'PluginRecord', 'Screen', 'ScreenContext', 'ScreenGroup', 'RequestContext', 'PostAction'],
  hooks: ['Actions', 'Filters', 'PageContext'],
  permissions: ['Needs'],
  notices: ['PluginNotice'],
  fields: ['Field', 'Layout', 'LocationRule', 'FieldGroup'],
  blocks: ['Block'],
  widgets: ['Widget'],
  shortcodes: ['Shortcode'],
  types: ['Feature', 'ContentType', 'Taxonomy'],
  themes: ['Theme'],
  mcp: ['Tool'],
  roles: ['CapabilityInfo'],
  query: ['QueryKind', 'SiteQuery'],
};
const root = path.join(import.meta.dirname, '..');
function declarations(file: string, names: string[]): string[] {
  const tree = ts.createSourceFile(file, readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
  const printer = ts.createPrinter({ removeComments: true });
  return names.map((name) => {
    const found = tree.statements.find(
      (item) => (ts.isInterfaceDeclaration(item) || ts.isTypeAliasDeclaration(item)) && item.name.text === name,
    );
    if (!found) throw new Error(`${file} no longer has ${name}.`);
    return printer.printNode(ts.EmitHint.Unspecified, found, tree);
  });
}
beforeEach(freshSite);

it('changes only on purpose', async () => {
  const user = await account('boss', 'administrator');
  const commands = [...readFileSync(path.join(root, 'scripts/cli.ts'), 'utf8').matchAll(/^    usage: '([^']+)'/gm)]
    .map((match) => match[1])
    .sort();
  const events = Object.keys((webhooks.settings![0].fields[0].fields ?? []).find((field) => field.name === 'events')!.options!).sort();
  const text = [
    '# Types of plugins and themes',
    ...Object.entries(TYPES).flatMap(([file, names]) => declarations(`src/core/${file}.ts`, names)),
    '# Plugins installed in the panel',
    ...declarations('src/box/api.ts', ['BoxPost', 'BoxUser', 'BoxTable', 'BoxScreen', 'BoxApi', 'BoxPlugin']),
    ...declarations('src/box/package.ts', ['PackageNeeds', 'TableDefinition']),
    '# REST',
    ...ROUTES.map((route) => JSON.stringify(route, (key, value) => (key === 'about' ? undefined : value))),
    ...Object.entries(SHAPES).map(
      ([name, { properties }]) =>
        `${name} ${Object.entries(properties)
          .map(([key, { kind, rare }]) => `${key}${rare ? '?' : ''}: ${kind}`)
          .join(', ')}`,
    ),
    ...EVENTS,
    '# Commands',
    ...commands,
    '# Webhooks',
    ...events,
    '# MCP',
    ...toolsFor({ user, writes: true } as Parameters<typeof toolsFor>[0])
      .map(
        (tool) =>
          `${tool.name} ${JSON.stringify((tool as unknown as { input?: unknown; inputSchema?: unknown }).input ?? (tool as any).inputSchema ?? {})}`,
      )
      .sort(),
    '# GraphQL',
    printSchema(schema),
  ].join('\n\n');
  await expect(`${text.trim()}\n`).toMatchFileSnapshot('./public-api.txt');
});
