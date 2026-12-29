/**
 * Program of the process a packaged plugin lives in. It is kept as text, because it is written to
 * a file and started by Node on its own, with the permission model on: no disk except the folder
 * of the plugin, no other processes, no workers and no addons. The rest is closed here before the
 * first line of the plugin runs. Everything the plugin wants from the site goes as a message to
 * the application, which decides.
 */
export const RUNNER = String.raw`
import { registerHooks, isBuiltin } from 'node:module';
const [entry] = process.argv.slice(2);
const base = new URL('./', entry).href;
const send = process.send.bind(process);
const listen = process.on.bind(process);
const leave = process.exit.bind(process);
const OPEN = new Set(['buffer', 'crypto', 'events', 'path', 'querystring', 'stream', 'string_decoder', 'url', 'util'].map((name) => 'node:' + name));
registerHooks({ resolve(name, context, next) {
  if (isBuiltin(name)) {
    const full = name.startsWith('node:') ? name : 'node:' + name;
    if (!OPEN.has(full)) throw new Error('Moduł ' + full + ' nie jest dostępny dla wtyczek.');
    return next(full, context);
  }
  const found = next(name, context);
  if (!found.url.startsWith(base)) throw new Error('Wtyczka może wczytać tylko własne pliki.');
  return found;
} });
for (const name of Object.keys(process.env)) delete process.env[name];
for (const name of ['getBuiltinModule', 'binding', '_linkedBinding', 'dlopen', 'mainModule', 'kill', 'send', 'report', '_debugProcess', '_startProfilerIdleNotifier']) try { Object.defineProperty(process, name, { value: undefined, configurable: false, writable: false }); } catch { /* Not there in this version of Node. */ }

let turn = 0;
const waiting = new Map();
const ask = (method, ...args) => new Promise((resolve, reject) => { const id = ++turn; waiting.set(id, { resolve, reject }); send({ ask: id, method, args }); });
const things = { actions: [], filters: [], blocks: [], shortcodes: [], screens: [], routes: [], tasks: [], jobs: [], fields: [], types: [], taxonomies: [], capabilities: [], postActions: [], commands: [], widgets: [], tiles: [], live: [], tools: [], events: [], channels: [] };
const work = new Map();
const keep = (kind, name, run) => { if (typeof run !== 'function') throw new TypeError(kind + ' ' + name + ': brakuje funkcji.'); const key = kind + ':' + name + ':' + work.size; work.set(key, run); return key; };
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
let settings = {};
let slug = '';
const site = { url: '', language: 'pl', name: '' };
const headersOf = (value) => Object.fromEntries(new Headers(value ?? {}));
const fetchThrough = async (input, init = {}) => {
  const request = new Request(input, init);
  const body = ['GET', 'HEAD'].includes(request.method) ? null : Buffer.from(await request.arrayBuffer()).toString('base64');
  const answer = await ask('fetch', { url: request.url, method: request.method, headers: headersOf(request.headers), body, redirect: request.redirect });
  return new Response([101, 204, 205, 304].includes(answer.status) ? null : Buffer.from(answer.body, 'base64'), { status: answer.status, statusText: answer.statusText, headers: answer.headers });
};
for (const name of ['WebSocket', 'EventSource']) Object.defineProperty(globalThis, name, { value: undefined, configurable: false, writable: false });
Object.defineProperty(globalThis, 'fetch', { value: fetchThrough, configurable: false, writable: false });
const api = {
  site,
  settings: () => settings,
  saveSettings: (values) => ask('settings.save', plain(values)),
  changed: () => ask('site.changed'),
  addAction: (name, run) => void things.actions.push({ name, key: keep('action', name, run) }),
  addFilter: (name, run, priority = 10) => void things.filters.push({ name, priority, key: keep('filter', name, run) }),
  addShortcode: (name, run) => void things.shortcodes.push({ name, key: keep('shortcode', name, run) }),
  addBlock: ({ render, ...block }) => void things.blocks.push({ ...plain(block), key: keep('block', block.name, render) }),
  addScreen: ({ render, actions = {}, ...screen }) => void things.screens.push({ ...plain(screen), key: keep('screen', screen.slug, render), actions: Object.fromEntries(Object.entries(actions).map(([name, run]) => [name, keep('screen-action', name, run)])) }),
  addRoute: (path, run, options = {}) => void things.routes.push({ path, foreign: !!options.foreign, key: keep('route', path, run) }),
  schedule: (name, label, cron, run) => void things.tasks.push({ name, label, cron, key: keep('task', name, run) }),
  handleJob: (kind, run) => void things.jobs.push({ kind, key: keep('job', kind, run) }),
  addJob: (kind, label, data) => ask('job.add', kind, label, plain(data)),
  addPostFields: (title, fields, where = {}) => void things.fields.push(plain({ title, fields, where })),
  addType: (type) => void things.types.push(plain(type)),
  addTaxonomy: (item) => void things.taxonomies.push(plain(item)),
  addCapability: (item) => void things.capabilities.push(plain(item)),
  addPostAction: ({ run, ...item }) => void things.postActions.push({ ...plain(item), key: keep('post-action', item.name, run) }),
  addCommand: ({ run, ...command }) => void things.commands.push({ ...plain(command), key: run ? keep('command', command.name, run) : '' }),
  addWidget: ({ render, ...widget }) => void things.widgets.push({ ...plain(widget), key: keep('widget', widget.type, render) }),
  addTile: ({ render, ...tile }) => void things.tiles.push({ ...plain(tile), key: keep('tile', tile.name, render) }),
  addLivePart: (name, run) => void things.live.push({ name, key: keep('live', name, run) }),
  livePart: (name, before = '', argument = '') => '<span data-use="live" data-part="' + api.escape(slug + '/' + name) + '" data-argument="' + api.escape(String(argument).slice(0, 100)) + '">' + before + '</span>',
  addTool: ({ run, ...tool }) => void things.tools.push({ ...plain(tool), key: keep('tool', tool.name, run) }),
  notice: (notice) => ask('notice', plain(notice)),
  onEvent: (run) => void things.events.push({ key: keep('event', 'any', run) }),
  addChannel: (name, run) => void things.channels.push({ name, key: keep('channel', name, run) }),
  send: (channel, label, data) => ask('send', channel, label, plain(data)),
  terms: { list: (taxonomy, language) => ask('terms.list', taxonomy, language ?? null), of: (post) => ask('terms.of', post), save: (data, id) => ask('terms.save', plain(data), id ?? null), assign: (post, taxonomy, ids) => ask('terms.assign', post, taxonomy, plain(ids)), remove: (id) => ask('terms.remove', id) },
  media: { list: (query) => ask('media.list', plain(query)), get: (id) => ask('media.get', id), add: (name, data, about) => ask('media.add', name, Buffer.from(data).toString('base64'), plain(about)), update: (id, data) => ask('media.update', id, plain(data)) },
  comments: { list: (query) => ask('comments.list', plain(query)), add: (data) => ask('comments.add', plain(data)), setStatus: (id, status) => ask('comments.status', id, status), remove: (id) => ask('comments.remove', id) },
  posts: { list: (query) => ask('posts.list', plain(query)), get: (id) => ask('posts.get', id), save: (data, id) => ask('posts.save', plain(data), id ?? null) },
  records: { add: (kind, data, ref) => ask('records.add', kind, plain(data), ref ?? ''), list: (kind, options) => ask('records.list', kind, plain(options)), count: (kind, options) => ask('records.count', kind, plain(options)), remove: (id) => ask('records.remove', id), prune: (kind, before) => ask('records.prune', kind, before) },
  table: (name) => ({ insert: (values) => ask('table.insert', name, plain(values)), find: (where, options) => ask('table.find', name, plain(where), plain(options)), count: (where) => ask('table.count', name, plain(where)), update: (where, values) => ask('table.update', name, plain(where), plain(values)), remove: (where) => ask('table.remove', name, plain(where)) }),
  files: { read: async (name) => { const data = await ask('files.read', name); return data === null ? null : Buffer.from(data, 'base64'); }, write: (name, data) => ask('files.write', name, Buffer.from(data).toString('base64')), list: () => ask('files.list'), remove: (name) => ask('files.remove', name) },
  users: () => ask('users'),
  sendMail: (message) => ask('mail', plain(message)),
  t: (text, values = {}) => String(texts[text] || text).replace(/\{(\w+)\}/g, (whole, name) => (name in values ? String(values[name]) : whole)),
  escape: (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
};
let texts = {};
/** Requests and answers cross as plain data and look like the usual ones on this side. */
const requestOf = (data) => new Request(data.url, { method: data.method, headers: data.headers, ...(data.body ? { body: Buffer.from(data.body, 'base64') } : {}) });
const formOf = (pairs) => { const form = new FormData(); for (const [name, value] of pairs) form.append(name, value); return form; };
async function run({ key, args, context }) {
  const job = work.get(key);
  if (!job) throw new Error('unknown');
  ({ settings, texts } = context);
  Object.assign(site, context.site);
  const kind = key.split(':')[0];
  if (kind === 'route') {
    const [data] = args;
    const answer = await job({ request: requestOf(data), url: new URL(data.url), user: data.user, address: data.address });
    if (!(answer instanceof Response)) throw new TypeError('Trasa musi zwrócić Response.');
    return { status: answer.status, headers: headersOf(answer.headers), body: Buffer.from(await answer.arrayBuffer()).toString('base64') };
  }
  if (kind === 'screen') return job({ url: new URL(args[0].url), params: new URL(args[0].url).searchParams, user: args[0].user });
  if (kind === 'screen-action') return job(formOf(args[0].form), { url: new URL(args[0].url), params: new URL(args[0].url).searchParams, user: args[0].user });
  if (kind === 'migrate') return job(args[0], api);
  if (kind === 'job') { const data = args[0]; return job({ ...data, report: (done, total) => ask('job.report', data.id, done, total) }); }
  return job(...args);
}
listen('message', (message) => {
  if (message.ping) return void send({ pong: message.ping });
  if (message.answer) { const item = waiting.get(message.answer); waiting.delete(message.answer); if (item) message.error === undefined ? item.resolve(message.value) : item.reject(new Error(message.error)); return; }
  if (message.call) run(message).then((value) => send({ done: message.call, value: value === undefined ? null : plain(value) }), (error) => send({ done: message.call, error: String(error?.message ?? error).slice(0, 500) }));
});
listen('disconnect', () => leave(0));
listen('unhandledRejection', (error) => send({ log: String(error?.stack ?? error).slice(0, 2000) }));
try {
  const plugin = (await import(entry)).default;
  if (!plugin || typeof plugin.register !== 'function') throw new Error('Wtyczka musi mieć export default z funkcją register.');
  slug = String(plugin.slug ?? '');
  await plugin.register(api);
  const { register: _, migrate, ...about } = plugin;
  if (migrate) work.set('migrate', migrate);
  send({ ready: { about: plain(about), things } });
} catch (error) { send({ failed: String(error?.message ?? error).slice(0, 500) }, () => leave(1)); }
`;
