import type { APIRoute } from 'astro';
import { siteFeed } from '@/core/feed';

export const GET: APIRoute = () => siteFeed();
