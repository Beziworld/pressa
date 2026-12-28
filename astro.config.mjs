import { existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// The application reads its configuration from the process, not from the bundler.
if (existsSync('.env')) process.loadEnvFile('.env');

// Loaded only for themes that ask for it, so a site without one does not need it at all.
const wantsTailwind = globSync('themes/*/style.css').some((file) => /@import\s+["']tailwindcss/.test(readFileSync(file, 'utf8')));
const tailwind = wantsTailwind ? [(await import('@tailwindcss/vite')).default()] : [];

export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // The middleware compares the origin with the configured address, which also works behind a proxy.
  security: { checkOrigin: false },
  devToolbar: { enabled: false },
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
