import type { APIRoute } from 'astro';
import { commandsFor } from '@/admin/commands';
import { leaveNotice } from '@/admin/page';
import { record } from '@/core/activity';
import { t } from '@/core/i18n';
import { option, setOption } from '@/core/options';
import { offerUndo } from '@/core/undo';

/** Carries out a command that switches a setting. What a person may do is asked again, by the same list that offered it. */
export const POST: APIRoute = async (context) => {
  const user = context.locals.user!;
  const form = await context.request.formData();
  const command = commandsFor(user).find((item) => item.id === String(form.get('id') ?? ''));
  const back = String(form.get('back') ?? '');
  if (command?.set) {
    const [name, value] = command.set;
    const before = option(name as 'maintenance');
    await setOption(name, value);
    await record(user, command.label, '/admin/command', context.locals.address);
    leaveNotice(context, {
      ok: true,
      text: t('Zrobione: {label}.', { label: command.label }),
      undo: await offerUndo(user.id, command.label, [{ what: 'option', name, value: before, after: value }]),
    });
  } else leaveNotice(context, { ok: false, text: t('Tego polecenia już nie ma.') });
  return context.redirect(/^\/admin(\/[\w./-]*)?(\?[^\s]*)?$/.test(back) ? back : '/admin', 303);
};
