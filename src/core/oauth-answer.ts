import type { APIRoute } from 'astro';
import { isOauthOn, OauthError } from './oauth.ts';

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version',
  'Cache-Control': 'no-store',
};
/** An address read by applications, also from a page of another site: no cookie is ever looked at here. */
export const oauthRoute =
  (method: 'GET' | 'POST', work: (request: Request, address: string) => Promise<Response> | Response): APIRoute =>
  async ({ request, locals }) => {
    const fail = (status: number, error: string, description: string): Response =>
      Response.json({ error, error_description: description }, { status, headers: HEADERS });
    if (!isOauthOn()) return fail(404, 'not_found', 'This is switched off');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
    if (request.method !== method) return fail(405, 'invalid_request', `Use ${method}`);
    try {
      const response = await work(request, locals.address);
      for (const [name, value] of Object.entries(HEADERS)) response.headers.set(name, value);
      return response;
    } catch (error) {
      if (error instanceof OauthError) return fail(error.status, error.code, error.message);
      console.error('[oauth]', error);
      return fail(500, 'server_error', 'Something went wrong');
    }
  };
/** The body of a form, not longer than such a form ever is. */
export async function formOf(request: Request): Promise<URLSearchParams> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/x-www-form-urlencoded'))
    throw new OauthError('invalid_request', 'Send a form: application/x-www-form-urlencoded');
  const text = await request.text();
  if (text.length > 20_000) throw new OauthError('invalid_request', 'The request is too long', 413);
  return new URLSearchParams(text);
}
