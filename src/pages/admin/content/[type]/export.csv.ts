import type { APIRoute } from 'astro';
import { denied } from '@/admin/page';
import { allows, canCreate } from '@/core/access';
import { exportSheet } from '@/core/csv-import';
import { contentType } from '@/core/types';

export const GET: APIRoute = ({ params, locals }) => {
  const type = contentType(params.type!);
  if (!type || !canCreate(locals.user, type.name)) return denied();
  return new Response(exportSheet(type.name, allows(locals.user, 'others', type.name) ? null : locals.user!.id), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${type.name}-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
};
