import { revoke } from '@/core/oauth';
import { formOf, oauthRoute } from '@/core/oauth-answer';

export const ALL = oauthRoute('POST', async (request) => {
  await revoke(await formOf(request));
  return new Response(null, { status: 200 });
});
