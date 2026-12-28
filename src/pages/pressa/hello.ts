import type { APIRoute } from 'astro';
import { helloAnswer } from '@/core/address';

/** Proves that an address leads to this installation. */
export const GET: APIRoute = ({ url }) => {
  const word = url.searchParams.get('word') ?? '';
  return new Response(/^[0-9a-f]{24}$/.test(word) ? helloAnswer(word) : '', {
    headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' },
  });
};
