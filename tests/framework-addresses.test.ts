import { describe, expect, it } from 'vitest';
import { onRequest } from '@/middleware';

const visit = async (path: string, routePattern: string): Promise<{ response: Response; passed: boolean }> => {
  const url = new URL(path, 'http://localhost:4321');
  let passed = false;
  const context = { url, request: new Request(url), locals: {}, cookies: { get: () => undefined }, routePattern };
  const response = await onRequest(context as never, async () => { passed = true; return new Response('ok'); });
  return { response: response as Response, passed };
};

describe('addresses that start with an underscore', () => {
  it.each(['/_debug', '/_profiler/phpinfo', '/_'])('answers 404 when no route of the framework takes %s', async (path) => {
    const { response, passed } = await visit(path, '/[...path]');
    expect(response.status).toBe(404);
    expect(passed).toBe(false);
  });

  it('hands the addresses of the framework over untouched', async () => {
    const { response, passed } = await visit('/_image', '/_image');
    expect(response.status).toBe(200);
    expect(passed).toBe(true);
  });
});
