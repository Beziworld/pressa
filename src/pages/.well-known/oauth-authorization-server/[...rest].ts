import { serverMetadata } from '@/core/oauth';
import { oauthRoute } from '@/core/oauth-answer';

export const ALL = oauthRoute('GET', () => Response.json(serverMetadata()));
