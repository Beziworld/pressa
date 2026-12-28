import type { APIContext, APIRoute } from 'astro';
import { mainLanguage, withLanguage } from '@/core/i18n';
import { answer } from '@/core/mcp';
import { option } from '@/core/options';
import { authenticate, explain, Refusal } from '@/core/service';

/**
 * Address for AI assistants (Model Context Protocol, streamable HTTP without sessions).
 * Every request carries a key: `Authorization: Bearer pressa_...`.
 */
async function respond({ request, locals }: APIContext): Promise<Response> {
  if (!option('api_mcp') || option('ai_off')) throw new Refusal(404, 'To API jest wyłączone.');
  if (request.method !== 'POST') throw new Refusal(405, 'Ten adres nie obsługuje tej metody.');
  const access = await authenticate(request, locals.address, 'MCP', 'use_mcp');
  if (!access.user) throw new Refusal(401, 'Ta operacja wymaga klucza API.');
  const call = await request.json().catch(() => null);
  if (!call || typeof call !== 'object' || Array.isArray(call))
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
  const result = await answer(call, access);
  return result ? Response.json(result) : new Response(null, { status: 202 });
}
export const ALL: APIRoute = (context) =>
  withLanguage(mainLanguage(), false, () =>
    respond(context).catch((error) => {
      const { status, message } = explain(error);
      return Response.json(
        { jsonrpc: '2.0', id: null, error: { code: -32000, message } },
        { status, headers: { ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}), ...(status === 405 ? { Allow: 'POST' } : {}) } },
      );
    }),
  );
