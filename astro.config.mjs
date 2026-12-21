import { existsSync } from 'node:fs';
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
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    ssr: { external: ['sharp', 'mysql2', 'nodemailer', 'sanitize-html'], ...(process.env.PRESSA_PACKAGE ? { noExternal: true } : {}) },
  },
});
