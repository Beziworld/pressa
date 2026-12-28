import type { APIRoute } from 'astro';
import { levelOf } from '@/core/doc-access';
import { exportDocument } from '@/core/documents';
import { errorResponse } from '@/core/error-page';
import { findPost } from '@/core/posts';

/** A text as a file of Word or as a PDF, for everybody who may read it here. */
export const GET: APIRoute = async ({ params, locals, request }) => {
  const post = await findPost(Number(params.id));
  const format = params.format === 'docx' || params.format === 'pdf' ? params.format : null;
  if (!post || !format || post.status === 'trash' || !(await levelOf(locals.user, post))) return errorResponse(404, { request });
  const { name, type, bytes } = await exportDocument(post, format);
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
    },
  });
};
