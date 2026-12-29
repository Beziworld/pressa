import { OauthError, registerClient } from '@/core/oauth';
import { oauthRoute } from '@/core/oauth-answer';

export const ALL = oauthRoute('POST', async (request, address) => {
  const text = await request.text();
  if (text.length > 20_000) throw new OauthError('invalid_client_metadata', 'The request is too long', 413);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new OauthError('invalid_client_metadata', 'Send a JSON object');
  return Response.json(await registerClient(data as Record<string, unknown>, address), { status: 201 });
});
