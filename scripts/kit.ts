import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { rolldown } from 'rolldown';
import ts from 'typescript';
import { FIELD_LABELS } from '../src/core/fields.ts';

/**
 * Builds the kit for authors of plugins into one npm package, without the rest of Pressa:
 * `node scripts/kit.ts`. A release publishes it as pressa-kit.tgz.
 */
const root = path.join(import.meta.dirname, '..');
const out = path.join(root, 'release', 'kit');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
/** Types taken out of the sources one by one, so that the kit does not drag the types of the whole application along. */
const TYPES: Record<string, string[]> = {
  'src/core/fields.ts': ['Field', 'Layout'],
  'src/core/own-tables.ts': ['FindOptions'],
  'src/box/package.ts': ['PackageNeeds', 'ColumnKind', 'TableDefinition'],
  'src/box/api.ts': [
    'BoxPost',
    'BoxTerm',
    'BoxMedia',
    'BoxComment',
    'BoxUser',
    'BoxRow',
    'BoxTable',
    'Html',
    'BoxScreen',
    'BoxApi',
    'BoxPlugin',
  ],
};
const TESTING: Record<string, string[]> = { 'src/box/testing.ts': ['FakeSite', 'TestedPlugin'] };
const printer = ts.createPrinter();
function take(list: Record<string, string[]>): string {
  return Object.entries(list)
    .flatMap(([file, names]) => {
      const tree = ts.createSourceFile(file, readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
      return names.map((name) => {
        const found = tree.statements.find(
          (item) => (ts.isInterfaceDeclaration(item) || ts.isTypeAliasDeclaration(item)) && item.name.text === name,
        );
        if (!found) throw new Error(`${file} no longer has ${name}.`);
        const text = printer.printNode(ts.EmitHint.Unspecified, found, tree);
        return text.startsWith('export') || /\n\s*export (interface|type)|^\/\*\*[\s\S]*?\*\/\s*export/.test(text)
          ? text
          : `export ${text}`;
      });
    })
    .join('\n');
}
export function kitTypes(): { main: string; testing: string } {
  return {
    main: `/** Types of Pressa ${version} for authors of plugins. */\nexport type FieldType = ${Object.keys(FIELD_LABELS)
      .map((name) => `'${name}'`)
      .join(
        ' | ',
      )};\n${take(TYPES)}\n/** Gives a plugin its types and returns it as it is. */\nexport declare const definePlugin: (plugin: BoxPlugin) => BoxPlugin;\n`,
    testing: `import type { BoxComment, BoxMedia, BoxPost, BoxRow, BoxTerm, PackageNeeds } from './index.js';\nexport interface Manifest { slug: string; name: string; version: string; needs: PackageNeeds; settings: unknown[]; things: Record<string, unknown> }\n${take(TESTING)}\nexport declare function startPlugin(folder: string, start?: Partial<FakeSite>): Promise<TestedPlugin>;\n`,
  };
}
async function bundle(input: string, file: string, head = ''): Promise<void> {
  const build = await rolldown({ input, platform: 'node', external: ['rolldown', 'sanitize-html'], logLevel: 'warn' });
  await build.write({ file, format: 'esm', codeSplitting: false, banner: head });
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const packed = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  writeFileSync(
    path.join(out, 'cli.entry.ts'),
    `import { runKit } from '${path.join(root, 'src/box/kit.ts').replaceAll('\\', '/')}';\ntry { process.exitCode = await runKit(process.argv.slice(2)); } catch (error) { console.error((error as Error).message); process.exitCode = 1; }\n`,
  );
  await bundle(path.join(out, 'cli.entry.ts'), path.join(out, 'cli.js'), '#!/usr/bin/env node');
  await bundle(path.join(root, 'src/box/testing.ts'), path.join(out, 'testing.js'));
  rmSync(path.join(out, 'cli.entry.ts'));
  writeFileSync(path.join(out, 'index.js'), 'export const definePlugin = (plugin) => plugin;\n');
  const types = kitTypes();
  writeFileSync(path.join(out, 'index.d.ts'), types.main);
  writeFileSync(path.join(out, 'testing.d.ts'), types.testing);
  writeFileSync(
    path.join(out, 'package.json'),
    `${JSON.stringify({ name: 'pressa-kit', version, description: 'Tools for authors of Pressa plugins: types, tests, checks and signed packages.', type: 'module', license: packed.license, engines: packed.engines, bin: { 'pressa-kit': './cli.js' }, exports: { '.': { types: './index.d.ts', default: './index.js' }, './testing': { types: './testing.d.ts', default: './testing.js' } }, dependencies: { rolldown: packed.devDependencies.rolldown, 'sanitize-html': packed.dependencies['sanitize-html'] } }, null, 2)}\n`,
  );
  cpSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE'));
  const done = spawnSync('npm', ['pack', '--pack-destination', '..'], { cwd: out, shell: process.platform === 'win32', encoding: 'utf8' });
  if (done.status) throw new Error(done.stderr);
  const file = path.join(root, 'release', 'pressa-kit.tgz');
  rmSync(file, { force: true });
  cpSync(path.join(root, 'release', done.stdout.trim().split('\n').at(-1)!), file);
  console.log(file);
}
