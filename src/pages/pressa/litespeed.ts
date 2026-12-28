import type { APIRoute } from 'astro';
import { answerLiteSpeed } from '@/core/litespeed';

/** Orders for the cache of the web server, which the site signs and gives to itself. */
export const ALL: APIRoute = ({ request, url }) => answerLiteSpeed(request, url);
