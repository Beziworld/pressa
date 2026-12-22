import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// The application reads its configuration from the process, not from the bundler.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // The middleware compares the origin with the configured address, which also works behind a proxy.
  security: { checkOrigin: false },
  devToolbar: { enabled: false },
  vite: {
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
    ssr: { external: ['sharp', 'mysql2', 'nodemailer', 'sanitize-html', 'ssh2', 'pdfkit'], ...(process.env.PRESSA_PACKAGE ? { noExternal: true } : {}) },
  },
});
