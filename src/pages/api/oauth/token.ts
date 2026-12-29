import { exchange } from '@/core/oauth';
import { formOf, oauthRoute } from '@/core/oauth-answer';

export const ALL = oauthRoute('POST', async (request) => Response.json(await exchange(await formOf(request))));
