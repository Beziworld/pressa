import type { APIRoute } from 'astro';
import { denied, leaveNotice } from '@/admin/page';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import { exportTheme } from '@/core/theme-install';
import { can } from '@/core/users';
import { slugify } from '@/core/util';

/** Makes a file with the look of this site. */
export const POST: APIRoute = async (page) => {
  if (!can(page.locals.user, 'manage_themes')) return denied();
  const form = await page.request.formData();
  const text = (name: string): string =>
    String(form.get(name) ?? '')
      .replace(/[<>]/g, '')
      .trim();
  try {
    const name = text('name').slice(0, 60);
    const slug = slugify(name)
      .replace(/^[^a-z]+/, '')
      .slice(0, 40)
      .replace(/-+$/, '');
    if (slug.length < 2) throw new Error('Podaj nazwę motywu.');
    const picture = form.get('picture');
    const { data, lost } = await exportTheme(
      {
        slug,
        name,
        version: text('version') || '1.0.0',
        author: text('author') || option('site_title') || name,
        description: text('description') || name,
      },
      picture instanceof File && picture.size ? Buffer.from(await picture.arrayBuffer()) : undefined,
    );
    if (lost.length)
      leaveNotice(page, { ok: true, text: t('Plik gotowy. Zostało tutaj: {list}.', { list: lost.join(', ').slice(0, 1500) }) });
    return new Response(new Uint8Array(data), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${slug}.pressa"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    leaveNotice(page, { ok: false, text: t((error as Error).message) });
    return page.redirect('/admin/themes', 303);
  }
};
