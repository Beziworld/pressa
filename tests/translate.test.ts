import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isReady, listUsage, usedCharacters } from '../src/core/ai.ts';
import { exportConfig } from '../src/core/config.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { meta, savePost } from '../src/core/posts.ts';
import { apiFor, stopPlugin } from '../src/core/plugins.ts';
import { Collector, isFaithful } from '../src/core/segments.ts';
import { translateEntry } from '../src/core/translate.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const upper = (text: string): string =>
  text
    .split(/(<[^>]+>|&\w+;|\{\w+\})/)
    .map((part, index) => (index % 2 ? part : part.toUpperCase()))
    .join('');
const turn = (html: string): [string[], string] => {
  const list = new Collector();
  const put = list.html(html);
  return [
    list.texts.map((text) => text.source),
    put(list.texts.map((text) => (text.html ? upper(text.source) : text.source.toUpperCase()))),
  ];
};

describe('segments', () => {
  it('keeps structure and formatting', () => {
    const [texts, html] = turn(
      '<h2 class="size-xl">Hello</h2>\n<p>One <strong>two <em>three</em></strong> &amp; <a href="/a/">four</a>.<br>Five</p><ul><li><p>Six</p></li></ul>',
    );
    expect(texts).toEqual(['Hello', 'One <g0>two <g1>three</g1></g0> &amp; <g2>four</g2>.<x3/>Five', 'Six']);
    expect(html).toBe(
      '<h2 class="size-xl">HELLO</h2>\n<p>ONE <strong>TWO <em>THREE</em></strong> &amp; <a href="/a/">FOUR</a>.<br>FIVE</p><ul><li><p>SIX</p></li></ul>',
    );
  });
  it('leaves code, shortcodes and numbers alone', () => {
    const [texts, html] = turn('<pre><code>let a = 1</code></pre><p>Use <code>npm run</code> and [form id="x"] now</p><p>12 345</p>');
    expect(texts).toEqual(['Use <x0/> and <x1/> now']);
    expect(html).toBe('<pre><code>let a = 1</code></pre><p>USE <code>npm run</code> AND [form id="x"] NOW</p><p>12 345</p>');
  });
  it('reaches descriptions of images and settings of blocks', () => {
    const [, html] = turn(
      '<figure><img src="/uploads/a.png" alt="A &quot;cat&quot;" /></figure><div data-block="search" data-attrs="{&quot;button&quot;:&quot;Find&quot;}"></div>',
    );
    expect(html).toContain('alt="A &quot;CAT&quot;"');
    expect(html).toContain('src="/uploads/a.png"');
    expect(html).toContain('{&quot;button&quot;:&quot;FIND&quot;}');
  });
  it('refuses lost, doubled and crossed marks and new markup', () => {
    const text = { source: '<g0>a</g0> <x1/> {name}', html: true };
    expect(isFaithful(text, '{name} <x1/> <g0>b</g0>')).toBe(true);
    for (const bad of ['<g0>b</g0> {name}', '<g0>b</g0> <x1/> <x1/> {name}', '</g0>b<g0> <x1/> {name}', '<g0>b</g0> <x1/>', '', 7])
      expect(isFaithful(text, bad), String(bad)).toBe(false);
    const list = new Collector();
    const put = list.html('<p>Safe</p>');
    expect(put(['<script>x()</script> & more'])).toBe('<p>&lt;script&gt;x()&lt;/script&gt; &amp; more</p>');
  });
});

describe('automatic translation', () => {
  let server: Server;
  let admin: User;
  let calls: { url?: string; headers: IncomingMessage['headers']; body: any }[] = [];
  let answer: (texts: string[], call: number) => unknown;
  let status = 200;
  beforeAll(async () => {
    server = createServer(async (request, response) => {
      let text = '';
      for await (const part of request) text += part;
      const body = JSON.parse(text);
      calls.push({ url: request.url, headers: request.headers, body });
      const claude = request.url === '/v1/messages';
      const content = JSON.stringify({ texts: answer(JSON.parse(body.messages.at(-1).content), calls.length) });
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(
        JSON.stringify(
          status !== 200
            ? { error: { message: 'no' } }
            : claude
              ? {
                  stop_reason: 'end_turn',
                  content: [
                    { type: 'thinking', thinking: '' },
                    { type: 'text', text: content },
                  ],
                  usage: { input_tokens: 10, output_tokens: 5 },
                }
              : { choices: [{ message: { content } }], usage: { prompt_tokens: 7, completion_tokens: 3 } },
        ),
      );
    });
    await new Promise<void>((done) => {
      server.listen(0, '127.0.0.1', done);
    });
  });
  afterAll(() => void server.close());
  beforeEach(async () => {
    await freshSite();
    admin = await account('admin', 'administrator');
    calls = [];
    status = 200;
    answer = (texts) => texts.map(upper);
    await setOption('languages', ['en']);
    await setOption('ai_provider', 'anthropic');
    await setOption('ai_key', encrypt('secret-key'));
    await setOption('ai_url', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  });
  const original = () =>
    savePost(
      {
        type: 'post',
        status: 'publish',
        title: 'Tytuł',
        excerpt: 'Zajawka',
        content: '<p>Pierwszy <strong>akapit</strong></p>',
        meta: { note: 'Notatka', size: 'xl' },
      },
      undefined,
      admin.id,
    );

  it('makes a linked draft and counts the use', async () => {
    apiFor('test').addPostFields('Extra', [
      { name: 'note', label: 'Note', type: 'text' },
      { name: 'size', label: 'Size', type: 'select' },
    ]);
    const source = await original();
    const { post, kept } = await translateEntry(source, 'en', admin);
    stopPlugin('test');
    expect(post).toMatchObject({
      status: 'draft',
      language: 'en',
      translation: source.id,
      title: 'TYTUŁ',
      excerpt: 'ZAJAWKA',
      content: '<p>PIERWSZY <strong>AKAPIT</strong></p>',
    });
    expect(await meta(post.id)).toMatchObject({ note: 'NOTATKA', size: 'xl' });
    expect(kept).toBe(0);
    expect(calls[0]).toMatchObject({
      url: '/v1/messages',
      headers: { 'x-api-key': 'secret-key' },
      body: { model: 'claude-opus-5-6', output_config: { format: { type: 'json_schema' } } },
    });
    expect(await listUsage()).toMatchObject([{ subject: 'Tytuł', language: 'en', input_tokens: 10, output_tokens: 5 }]);
    await expect(translateEntry(source, 'en', admin)).rejects.toThrow();
    await expect(translateEntry(source, 'de', admin)).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });
  it('asks again for a damaged text and then keeps the original', async () => {
    answer = (texts, call) => texts.map((text) => (text.includes('<g0>') ? 'LOST' : call === 1 ? upper(text) : text));
    const { post, kept } = await translateEntry(await original(), 'en', admin);
    expect(post).toMatchObject({ title: 'TYTUŁ', content: '<p>Pierwszy <strong>akapit</strong></p>' });
    expect(kept).toBe(1);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].body.messages.at(-1).content)).toHaveLength(1);
  });
  it('stops at the monthly limit before spending anything', async () => {
    await setOption('ai_limit', 20);
    await expect(translateEntry(await original(), 'en', admin)).rejects.toThrow(/limit/);
    expect(calls).toHaveLength(0);
    expect(await usedCharacters()).toBe(0);
  });
  it('speaks the protocol of OpenAI too', async () => {
    await setOption('ai_provider', 'openai');
    expect(isReady()).toBe(false);
    await setOption('ai_model', 'local');
    expect((await translateEntry(await original(), 'en', admin)).post.title).toBe('TYTUŁ');
    expect(calls[0]).toMatchObject({ url: '/chat/completions', headers: { authorization: 'Bearer secret-key' }, body: { model: 'local' } });
  });
  it('explains a refused key and leaves no draft', async () => {
    status = 401;
    const source = await original();
    await expect(translateEntry(source, 'en', admin)).rejects.toThrow(/klucz/);
    status = 200;
    expect((await translateEntry(source, 'en', admin)).post.status).toBe('draft');
  });
  it('does not export the key', async () => expect(JSON.stringify(await exportConfig())).not.toMatch(/enc:|ai_key/));
});
