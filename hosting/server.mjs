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
const FOLDER = /^(\/[\w.~-]+)+$/;
const fixedBase = (process.env.BASE_PATH ?? '').replace(/\/+$/, '');
const { handler } = await import('./app/dist/server/entry.mjs');

const digest = (value) =>
  createHash('sha256')
    .update(String(value ?? ''))
    .digest();
const server = createServer((request, response) => {
  if (secret) {
    if (!timingSafeEqual(digest(request.headers['x-pressa-secret']), digest(secret))) return response.writeHead(403).end();
    delete request.headers['x-pressa-secret'];
    if (request.headers['x-pressa-ping']) return response.writeHead(204).end();
  }
  // A site in a subfolder: index.php names the folder, or BASE_PATH does when the hosting runs Node.js itself.
  const base = secret || process.env.PRESSA_COPY_SECRET ? String(request.headers['x-pressa-base'] ?? '') : fixedBase;
  delete request.headers['x-pressa-base'];
  if (FOLDER.test(base)) inFolder(base, request, response);
  handler(request, response);
});
/** Takes the folder off the address of the request and puts it back on redirects and cookies. */
function inFolder(base, request, response) {
  const url = request.url ?? '/';
  if (url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`))
    request.url = url.slice(base.length).replace(/^(?!\/)/, '/');
  request.headers['x-pressa-base'] = base;
  const move = (address) =>
    /^\/(?!\/)/.test(address) && address !== base && !address.startsWith(`${base}/`) && !address.startsWith(`${base}?`)
      ? base + address
      : address;
  const cookie = (line) => String(line).replace(/;\s*path=(\/[^;]*)/i, (_, path) => `; Path=${path === '/' ? base : move(path)}`);
  const fix = (name, value) => {
    const key = name.toLowerCase();
    if (key === 'location') return move(String(value));
    if (key === 'set-cookie') return Array.isArray(value) ? value.map(cookie) : cookie(value);
    return value;
  };
  const setHeader = response.setHeader.bind(response);
  response.setHeader = (name, value) => setHeader(name, fix(name, value));
  const writeHead = response.writeHead.bind(response);
  response.writeHead = (status, ...rest) => {
    const index = rest.findIndex((part) => part && typeof part === 'object');
    if (index >= 0) {
      const headers = rest[index];
      if (Array.isArray(headers)) {
        for (let i = 0; i + 1 < headers.length; i += 2) headers[i + 1] = fix(headers[i], headers[i + 1]);
      } else {
        for (const name of Object.keys(headers)) headers[name] = fix(name, headers[name]);
      }
    }
    return writeHead(status, ...rest);
  };
}

const socket = listen && !/^\d+$/.test(listen);
if (socket) rmSync(listen, { force: true });
if (socket) process.umask(0o077);
server.listen(...(socket ? [listen] : [Number(listen || process.env.PORT || 4321), listen ? '127.0.0.1' : process.env.HOST]), () => {
  if (socket) {
    chmodSync(listen, 0o600);
    process.umask(0o022);
  }
  // The new version works, so the launcher does not have to bring back the previous one.
  rmSync(`${import.meta.dirname}/updated`, { force: true });
});
server.on('error', (error) => {
  console.error(error);
  process.exit(1);
});
process.on('uncaughtException', (error) => {
  console.error(error);
  process.exit(1);
});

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
