import type { APIContext, APIRoute } from 'astro';
import { mainLanguage, withLanguage } from '@/core/i18n';
import { serveCall } from '@/core/mcp';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { authenticate, explain, Refusal } from '@/core/service';

/** A page of another site has no business here: assistants are programs, not pages. */
function isForeign(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin || !/^https?:/.test(origin) || !URL.canParse(origin)) return false;
  return ![new URL(siteUrl()).host, request.headers.get('host')].includes(new URL(origin).host);
}
/**
 * Address for AI assistants (Model Context Protocol, streamable HTTP without sessions).
 * Every request carries a key: `Authorization: Bearer pressa_...`, made by hand in the panel or
 * given to an application by a person who let it in.
 */
async function respond({ request, locals }: APIContext): Promise<Response> {
  if (!option('api_mcp') || option('ai_off')) throw new Refusal(404, 'To API jest wyłączone.');
  if (isForeign(request)) throw new Refusal(403, 'Nie masz uprawnień do tej operacji.');
  if (request.method !== 'POST') throw new Refusal(405, 'Ten adres nie obsługuje tej metody.');
  const access = await authenticate(request, locals.address, 'MCP', 'use_mcp');
  if (!access.user) throw new Refusal(401, 'Ta operacja wymaga klucza API.');
  const call = await request.json().catch(() => null);
  if (!call || typeof call !== 'object' || Array.isArray(call))
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
  const { status, body } = await serveCall(call, access, request.headers);
  return body ? Response.json(body, { status }) : new Response(null, { status });
}
/** Tells an application where to ask a person for a key. */
const wayIn = (): string => `Bearer resource_metadata="${siteUrl('/.well-known/oauth-protected-resource')}", scope="read draft"`;
export const ALL: APIRoute = (context) =>
  withLanguage(mainLanguage(), false, () =>
    respond(context).catch((error) => {
      const { status, message } = explain(error);
      return Response.json(
        { jsonrpc: '2.0', id: null, error: { code: -32000, message } },
        { status, headers: { ...(status === 401 ? { 'WWW-Authenticate': wayIn() } : {}), ...(status === 405 ? { Allow: 'POST' } : {}) } },
      );
    }),
  );
