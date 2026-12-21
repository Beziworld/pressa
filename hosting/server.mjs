import { createHash, timingSafeEqual } from 'node:crypto';
import { chmodSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';

/**
 * Entry point of the package for hosting. It listens on a socket for `index.php`, or on PORT
 * when the hosting runs Node.js applications itself.
 */
process.env.ASTRO_NODE_AUTOSTART = 'disabled';
process.env.PRESSA_HOME ??= import.meta.dirname;
if (!process.env.DATA_DIR) process.env.DATA_DIR = `${import.meta.dirname}/data`;
const { PRESSA_LISTEN: listen, PRESSA_SECRET: secret } = process.env;
const { handler } = await import('./app/dist/server/entry.mjs');

const digest = (value) => createHash('sha256').update(String(value ?? '')).digest();
const server = createServer((request, response) => {
  if (secret) {
    if (!timingSafeEqual(digest(request.headers['x-pressa-secret']), digest(secret))) return response.writeHead(403).end();
    delete request.headers['x-pressa-secret'];
    if (request.headers['x-pressa-ping']) return response.writeHead(204).end();
  }
  handler(request, response);
});
const socket = listen && !/^\d+$/.test(listen);
if (socket) rmSync(listen, { force: true });
if (socket) process.umask(0o077);
server.listen(...(socket ? [listen] : [Number(listen || process.env.PORT || 4321), listen ? '127.0.0.1' : process.env.HOST]), () => {
  if (socket) { chmodSync(listen, 0o600); process.umask(0o022); }
  // The new version works, so the launcher does not have to bring back the previous one.
  rmSync(`${import.meta.dirname}/updated`, { force: true });
});
server.on('error', (error) => { console.error(error); process.exit(1); });
process.on('uncaughtException', (error) => { console.error(error); process.exit(1); });

let closing = false;
function stop() {
  if (closing) return;
  closing = true;
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
