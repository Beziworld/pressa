/** An answer of the site other than a success. `status` is the HTTP status, or 0 when the site did not answer. */
export class PressaError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'PressaError';
    this.status = status;
  }
}
const wait = (ms, signal) =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });

/** Connects to a site made with Pressa. Works in browsers, Node, Deno, Bun and workers. */
export function createClient({ url, key = '', timeout = 15_000, fetch: send = globalThis.fetch } = {}) {
  if (!url) throw new TypeError('Give the address of the site as `url`.');
  const root = `${String(url).replace(/\/+$/, '')}/api`;
  const part = encodeURIComponent;
  const address = (path, query = {}) => {
    const list = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== null) list.set(name, String(value));
    const text = String(list);
    return `${root}${path}${text && `?${text}`}`;
  };
  const headers = (more = {}) => ({ ...(key ? { Authorization: `Bearer ${key}` } : {}), ...more });
  async function call(method, path, { query, json, form, token } = {}) {
    let response;
    try {
      response = await send(address(path, query), {
        method,
        headers: headers({
          Accept: 'application/json',
          ...(json ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        }),
        body: json ? JSON.stringify(json) : form,
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      throw new PressaError(0, error?.message ?? String(error));
    }
    if (response.status === 204) return undefined;
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new PressaError(response.status, data?.error ?? response.statusText);
    return data;
  }
  /** Reads a stream of events and connects again after a break, from the last event it got. */
  function listen(path, { query = {}, token, onEvent, onError }) {
    const stop = new AbortController();
    void (async () => {
      let last = '';
      let pause = 1000;
      while (!stop.signal.aborted) {
        try {
          const response = await send(address(path, query), {
            headers: {
              ...headers(),
              Accept: 'text/event-stream',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
              ...(last ? { 'Last-Event-ID': last } : {}),
            },
            signal: stop.signal,
            cache: 'no-store',
          });
          if (!response.ok) {
            const data = await response.json().catch(() => null);
            const error = new PressaError(response.status, data?.error ?? response.statusText);
            if (response.status < 500 && response.status !== 429) {
              onError?.(error);
              return;
            }
            throw error;
          }
          pause = 1000;
          let text = '';
          const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
          for (let piece = await reader.read(); !piece.done; piece = await reader.read()) {
            text += piece.value;
            for (let end = text.indexOf('\n\n'); end >= 0; end = text.indexOf('\n\n')) {
              const lines = text.slice(0, end).split('\n');
              text = text.slice(end + 2);
              const read = (name) =>
                lines
                  .filter((line) => line.startsWith(`${name}: `))
                  .map((line) => line.slice(name.length + 2))
                  .join('\n');
              if (read('id')) last = read('id');
              if (read('event')) onEvent(read('event'), JSON.parse(read('data')), Number(read('id')) || 0);
            }
          }
        } catch (error) {
          if (stop.signal.aborted) return;
          onError?.(error);
          pause = Math.min(30_000, pause * 2);
        }
        await wait(pause, stop.signal);
      }
    })();
    return () => stop.abort();
  }
  const client = {
    site: () => call('GET', '/v1'),
    list: (type, query) => call('GET', `/v1/content/${part(type)}`, { query }),
    async *all(type, query = {}) {
      for (let page = 1; ; page++) {
        const { items, pages } = await client.list(type, { per_page: 100, ...query, page });
        yield* items;
        if (page >= pages) return;
      }
    },
    entry: (type, id) => call('GET', `/v1/content/${part(type)}/${part(id)}`),
    find: (type, id) =>
      client.entry(type, id).catch((error) => {
        if (error.status === 404) return null;
        throw error;
      }),
    create: (type, input) => call('POST', `/v1/content/${part(type)}`, { json: input }),
    update: (type, id, input) => call('PATCH', `/v1/content/${part(type)}/${part(id)}`, { json: input }),
    remove: (type, id) => call('DELETE', `/v1/content/${part(type)}/${part(id)}`),
    terms: async (taxonomy) => (await call('GET', `/v1/terms/${part(taxonomy)}`)).items,
    addTerm: (taxonomy, input) => call('POST', `/v1/terms/${part(taxonomy)}`, { json: input }),
    changeTerm: (taxonomy, id, input) => call('PATCH', `/v1/terms/${part(taxonomy)}/${part(id)}`, { json: input }),
    removeTerm: (taxonomy, id) => call('DELETE', `/v1/terms/${part(taxonomy)}/${part(id)}`),
    authors: async () => (await call('GET', '/v1/authors')).items,
    media: (query) => call('GET', '/v1/media', { query }),
    upload: (file, { name = file.name ?? 'file', ...values } = {}) => {
      const form = new FormData();
      form.set('file', file, name);
      for (const [key, value] of Object.entries(values)) if (value !== undefined) form.set(key, String(value));
      return call('POST', '/v1/media', { form });
    },
    describeMedia: (id, input) => call('PATCH', `/v1/media/${part(id)}`, { json: input }),
    removeMedia: (id) => call('DELETE', `/v1/media/${part(id)}`),
    navigation: async (place, query) => (await call('GET', `/v1/navigation/${part(place)}`, { query })).items,
    menus: async () => (await call('GET', '/v1/menus')).items,
    menu: (id) => call('GET', `/v1/menus/${part(id)}`),
    addMenu: (input) => call('POST', '/v1/menus', { json: input }),
    changeMenu: (id, input) => call('PATCH', `/v1/menus/${part(id)}`, { json: input }),
    removeMenu: (id) => call('DELETE', `/v1/menus/${part(id)}`),
    comments: (query) => call('GET', '/v1/comments', { query }),
    comment: (input) => call('POST', '/v1/comments', { json: input }),
    changeComment: (id, input) => call('PATCH', `/v1/comments/${part(id)}`, { json: input }),
    removeComment: (id) => call('DELETE', `/v1/comments/${part(id)}`),
    hooks: async () => (await call('GET', '/v1/hooks')).items,
    subscribe: (input) => call('POST', '/v1/hooks', { json: input }),
    unsubscribe: (id) => call('DELETE', `/v1/hooks/${part(id)}`),
    folders: async () => (await call('GET', '/v1/folders')).items,
    graphql: async (query, variables = {}) => {
      const { data, errors } = await call('POST', '/graphql', { json: { query, variables } });
      if (errors?.length) throw new PressaError(200, errors.map((error) => error.message).join('\n'));
      return data;
    },
    eventsAfter: (after, names = []) => call('GET', '/v1/events', { query: { after, names: names.join(',') || undefined } }),
    onEvent: (handler, { names = [], onError } = {}) =>
      listen('/v1/events', {
        query: { names: names.join(',') || undefined },
        onError,
        onEvent: (name, { at, ...data }, id) => handler({ id, name, data, at }),
      }),
    preview: (token) => call('GET', '/v1/preview', { token }),
    onPreview: (token, handler, { onError } = {}) => {
      const stop = listen('/v1/preview/events', {
        token,
        onError,
        onEvent: (name, data) => {
          if (name === 'preview') handler(data);
          else {
            stop();
            onError?.(new PressaError(401, data.error));
          }
        },
      });
      return stop;
    },
  };
  return client;
}
