import type { APIRoute } from 'astro';
import { leaveNotice } from '@/admin/page';
import { togglePin } from '@/admin/pins';
import { saveRows } from '@/admin/rows';
import { t } from '@/core/i18n';

/** Small choices of one person about the panel: a screen kept in the menu and the length of lists. */
export const POST: APIRoute = async (context) => {
  const user = context.locals.user!;
  const form = await context.request.formData();
  const back = String(form.get('back') ?? '');
  try {
    if (form.has('rows')) {
      await saveRows(user.id, Number(form.get('rows')));
      leaveNotice(context, { ok: true, text: t('Tyle pozycji zobaczysz na stronie każdej listy.') });
    } else {
      const pinned = await togglePin(user.id, { label: String(form.get('label') ?? ''), url: String(form.get('url') ?? '') });
      leaveNotice(context, { ok: true, text: pinned ? t('Przypięto na górze menu.') : t('Odpięto od menu.') });
    }
  } catch (error) {
    leaveNotice(context, { ok: false, text: t((error as Error).message) });
  }
  return context.redirect(/^\/admin(\/[\w./-]*)?(\?[^\s]*)?$/.test(back) ? back : '/admin', 303);
};
