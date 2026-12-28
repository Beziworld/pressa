import type { APIContext, APIRoute } from 'astro';
import { runGraphql, type GraphqlInput } from '@/core/graphql';
import { mainLanguage, withLanguage } from '@/core/i18n';
import { option } from '@/core/options';
import { authenticate, explain, Refusal } from '@/core/service';

const HEADERS = { 'Access-Control-Allow-Origin': '*' };
const send = (data: unknown, status: number): Response => Response.json(data, { status, headers: HEADERS });

/** GraphQL with the same content, keys and permissions as the REST API. */
async function respond({ request, url, locals }: APIContext): Promise<Response> {
  if (!option('api_graphql')) throw new Refusal(404, 'To API jest wyłączone.');
  if (!['GET', 'POST'].includes(request.method)) throw new Refusal(405, 'Ten adres nie obsługuje tej metody.');
  const access = await authenticate(request, locals.address, 'GraphQL');
  const reading = request.method === 'GET';
  let input: GraphqlInput | null = null;
  try {
    input = reading
      ? {
          query: url.searchParams.get('query'),
          variables: JSON.parse(url.searchParams.get('variables') || '{}'),
          operationName: url.searchParams.get('operationName'),
        }
      : await request.json();
  } catch {
    // Unreadable input is reported below.
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal(400, 'Wyślij obiekt JSON.');
  const { status, result } = await runGraphql(input, access, reading);
  return send(result, status);
}
export const OPTIONS: APIRoute = () =>
  new Response(null, {
    status: 204,
    headers: {
      ...HEADERS,
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '86400',
    },
  });
export const ALL: APIRoute = (context) =>
  withLanguage(mainLanguage(), false, () =>
    respond(context).catch((error) => {
      const { status, message } = explain(error);
      return send({ errors: [{ message }] }, status);
    }),
  );
