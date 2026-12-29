import { createHash } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// The application reads its configuration from the process, not from the bundler.
if (existsSync('.env')) process.loadEnvFile('.env');

// Loaded only for themes that ask for it, so a site without one does not need it at all.
const wantsTailwind = globSync('themes/*/style.css').some((file) => /@import\s+["']tailwindcss/.test(readFileSync(file, 'utf8')));
const tailwind = wantsTailwind ? [(await import('@tailwindcss/vite')).default()] : [];

/** Where the server of this build goes. A package is built in a folder of its own. */
let server;

export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // The middleware compares the origin with the configured address, which also works behind a proxy.
  security: { checkOrigin: false },
  devToolbar: { enabled: false },
  integrations: [
    {
      name: 'inline-scripts',
      hooks: {
        'astro:config:done': ({ config }) => {
          server = config.build.server;
        },
        // Browsers run a script written into a page only by its hash, and only the build knows the ones it has written there.
        'astro:build:ssr': ({ manifest }) => {
          const hashes = manifest.inlinedScripts.map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
          writeFileSync(new URL('./inline-scripts.json', server), JSON.stringify([...new Set(hashes)]));
        },
      },
    },
    {
      name: 'languages',
      hooks: {
        // Texts of the application, themes and plugins in one file for each language, read when the language is first needed.
        'astro:build:ssr': () => {
          const words = {};
          for (const pattern of ['src/lang/??.json', 'themes/*/lang/??.json', 'plugins/*/lang/??.json'])
            for (const file of globSync(pattern).sort())
              Object.assign((words[path.basename(file, '.json')] ??= {}), JSON.parse(readFileSync(file, 'utf8')));
          const folder = new URL('./lang/', server);
          mkdirSync(folder, { recursive: true });
          for (const [code, texts] of Object.entries(words)) writeFileSync(new URL(`${code}.json`, folder), JSON.stringify(texts));
        },
      },
    },
  ],
  vite: {
    // Browsers run scripts of the panel only from files, and on the site two small ones save a request each.
    build: { assetsInlineLimit: (file) => (file.endsWith('.js') && !/(Foot|Windows)\.astro/.test(file) ? false : undefined) },
    plugins: tailwind,
    // Compressed data that plugins carry inside of their code.
    assetsInclude: ['**/*.gz'],
    // Styles point at fonts relative to themselves and scripts read the folder from the page, so a site works in a subfolder.
    experimental: {
      renderBuiltUrl: (file, { hostType, ssr }) => {
        // Built styles always sit in _astro, next to the files they point at.
        if (hostType === 'css') return path.posix.relative('_astro', file);
        if (hostType === 'js' && !ssr) return { runtime: `(document.documentElement.dataset.base || '') + ${JSON.stringify(`/${file}`)}` };
        return undefined;
      },
    },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    ssr: {
      external: ['sharp', 'mysql2', 'nodemailer', 'sanitize-html', 'ssh2', 'pdfkit'],
      ...(process.env.PRESSA_PACKAGE ? { noExternal: true } : {}),
    },
  },
});
