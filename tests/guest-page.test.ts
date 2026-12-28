import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { guestPage } from '@/steps/guest-page';
import { freshSite } from './setup.ts';

/** Copies of pages are kept only outside of the development mode. */
beforeEach(() => void vi.stubEnv('DEV', false));
afterEach(() => vi.unstubAllEnvs());
const open = async (response: Response): Promise<Response> => {
  await freshSite();
  const url = new URL('http://localhost:4321/api/v1/events');
  const context = { url, request: new Request(url), cookies: { get: () => undefined, headers: () => [] } };
  const draw = async (): Promise<Response> => response;
  return guestPage({ context: context as never, url, draw, plain: draw, visitor: null });
};

it('passes a stream of events on as it comes', async () => {
  const body = new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(new TextEncoder().encode('retry: 3000\n\n')) });
  const answer = await Promise.race([
    open(new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })),
    new Promise<null>((resolve) => {
      setTimeout(resolve, 5000, null);
    }),
  ]);
  expect(answer, 'the answer waits for the end of the stream').not.toBeNull();
  const reader = answer!.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toBe('retry: 3000\n\n');
  await reader.cancel();
});
