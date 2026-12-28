import { spawn } from 'node:child_process';
import { globSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { checkPlugin } from '../src/box/kit.ts';

/** Examples import the kit by its name; here the name leads to the sources. */
const loader = `data:text/javascript,${encodeURIComponent(`import { registerHooks } from 'node:module'; registerHooks({ resolve: (name, context, next) => (name === 'pressa-kit/testing' ? { url: ${JSON.stringify(pathToFileURL(path.resolve('src/box/testing.ts')).href)}, shortCircuit: true } : next(name, context)) });`)}`;
it.each(globSync('examples/plugins/*').map((folder) => path.basename(folder)))(
  'keeps the example %s working and well marked',
  async (name) => {
    const folder = `examples/plugins/${name}`;
    const output = await new Promise<{ code: number | null; text: string }>((resolve) => {
      const child = spawn(process.execPath, ['--no-warnings', '--import', loader, '--test', `${folder}/plugin.test.mjs`], {
        env: { ...process.env, NODE_OPTIONS: '', NODE_TEST_CONTEXT: undefined },
      });
      let text = '';
      child.stdout.on('data', (data) => {
        text += data;
      });
      child.stderr.on('data', (data) => {
        text += data;
      });
      child.on('exit', (code) => resolve({ code, text }));
    });
    expect(output.code, output.text).toBe(0);
    const { report, text } = await checkPlugin(folder);
    expect(report.accessibility, text).toBe(100);
    expect(report.security, text).toBeGreaterThanOrEqual(95);
  },
  60_000,
);
