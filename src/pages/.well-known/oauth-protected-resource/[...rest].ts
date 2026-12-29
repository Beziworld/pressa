import { resourceMetadata } from '@/core/oauth';
import { oauthRoute } from '@/core/oauth-answer';

export const ALL = oauthRoute('GET', () => Response.json(resourceMetadata()));
