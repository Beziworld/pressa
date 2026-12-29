import type { APIRoute } from 'astro';
import { commandsFor, type Outcome } from '@/admin/commands';
import { entryCommands, ownCommands } from '@/admin/entry-commands';
import { leaveNotice } from '@/admin/page';
import { record } from '@/core/activity';
import { t } from '@/core/i18n';
import { option, setOption } from '@/core/options';
import { findPost } from '@/core/posts';
import { offerUndo } from '@/core/undo';

const INNER = /^\/admin(\/[\w./-]*)?(\?[^\s]*)?$/;
/** Carries out a command. What a person may do is asked again, by the same lists that offered it. */
export const POST: APIRoute = async (context) => {
  const user = context.locals.user!;
  const form = await context.request.formData();
  const id = String(form.get('id') ?? '');
  const post = await findPost(Number(form.get('on')) || null);
  const command = [...commandsFor(user), ...ownCommands(user), ...(post ? await entryCommands(user, post) : [])].find(
    (item) => item.id === id,
  );
  const back = String(form.get('back') ?? '');
  let to = INNER.test(back) ? back : '/admin';
  try {
    if (!command?.set && !command?.run) throw new Error('Tego polecenia już nie ma.');
    let outcome: Outcome;
    if (command.set) {
      const [name, value] = command.set;
      const before = option(name as 'maintenance');
      await setOption(name, value);
      outcome = {
        text: t('Zrobione: {label}.', { label: command.label }),
        undo: await offerUndo(user.id, command.label, [{ what: 'option', name, value: before, after: value }]),
      };
    } else outcome = await command.run!();
    await record(user, post && command.about ? `${command.label}: ${post.title}` : command.label, '/admin/command', context.locals.address);
    if (outcome.to && INNER.test(outcome.to)) to = outcome.to;
    leaveNotice(context, { ok: true, text: outcome.text, undo: outcome.undo });
  } catch (error) {
    leaveNotice(context, { ok: false, text: t((error as Error).message) });
  }
  return context.redirect(to, 303);
};
