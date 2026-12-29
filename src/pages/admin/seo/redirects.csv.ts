import type { APIRoute } from 'astro';
import { redirectsCsv } from '@/core/redirects-csv';
import { can } from '@/core/users';

export const GET: APIRoute = async ({ locals }) =>
  can(locals.user, 'manage_seo')
    ? new Response(await redirectsCsv(), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="redirects.csv"',
          'Cache-Control': 'private, no-store',
        },
      })
    : new Response(null, { status: 403 });
