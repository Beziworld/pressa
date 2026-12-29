import { mkdirSync } from 'node:fs';
import { hostPlugins } from '../src/box/cage.ts';

/**
 * Runs packaged plugins in a container without a network and without the data of the site:
 * `node scripts/plugin-host.ts`. The site gives orders through the socket `PLUGIN_HOST` and leaves
 * the code of plugins in `PACKAGES_DIR`. Used by `deploy/compose.yml`.
 */
const { PLUGIN_HOST, PACKAGES_DIR } = process.env;
if (!PLUGIN_HOST || !PACKAGES_DIR) throw new Error('Set PLUGIN_HOST and PACKAGES_DIR.');
mkdirSync(PACKAGES_DIR, { recursive: true });
const server = hostPlugins(PLUGIN_HOST, PACKAGES_DIR);
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });
