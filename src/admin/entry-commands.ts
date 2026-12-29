import type { Command } from '@/admin/commands';
import { pinsOf, togglePin } from '@/admin/pins';
import { allows, canCreate, canDelete, canEdit } from '@/core/access';
import { changeMany, LABELS, type Change } from '@/core/bulk';
import { copyPost } from '@/core/copies';
import { isMultilingual, LANGUAGES, mainLanguage, siteLanguages, t } from '@/core/i18n';
import { pluginCommands, postActions } from '@/core/plugins';
import { permalink, STATUS, translations, type Post } from '@/core/posts';
import { contentType, isPublicType } from '@/core/types';
import { offerUndo } from '@/core/undo';
import { can, type User } from '@/core/users';

/** What can be done with the entry that is open, asked for in the same search as everything else. */
export async function entryCommands(user: User, post: Post): Promise<Command[]> {
  const type = contentType(post.type);
  if (!type || !canEdit(user, post)) return [];
  const url = `/admin/content/${post.type}/${post.id}`;
  const title = post.title || t('(bez tytułu)');
  const change = (what: Change['what'], label: string, words: string, icon: string, press?: string): Command => ({
    id: `entry-${what}`,
    label,
    words,
    icon,
    press,
    run: async () => {
      const done = await changeMany(user, [post.id], { type: post.type, what });
      if (done.wrong.length) throw new Error(done.wrong[0]);
      const text = `${LABELS()[what]}: ${title}.`;
      return { text, undo: await offerUndo(user.id, text, done.steps), ...(what === 'trash' ? { to: `/admin/content/${post.type}` } : {}) };
    },
  });
  const copy = (languages: boolean): Command => ({
    id: languages ? 'entry-copy-languages' : 'entry-copy',
    label: languages ? t('Powiel ze wszystkimi językami') : t('Powiel tę treść'),
    words: t('kopia skopiuj duplikuj duplikat'),
    icon: 'copy',
    run: async () => {
      const made = await copyPost(post, user, languages);
      const text = languages
        ? t('Powstały szkice w językach: {count}.', { count: made.length })
        : t('To jest kopia. Zmień ją i opublikuj.');
      const steps = made.map((item) => ({ what: 'made' as const, id: item.id, version: item.version }));
      return {
        text,
        to: `/admin/content/${post.type}/${made[0].id}`,
        undo: await offerUndo(user.id, `${t('Skopiowano')}: ${title}`, steps),
      };
    },
  });
  if (post.status === 'trash')
    return canDelete(user, post) ? [change('restore', t('Przywróć z kosza'), t('cofnij usunięcie'), 'undo')] : [];
  const versions = isMultilingual() ? (await translations(post)).filter((item) => item.id !== post.id && item.status !== 'trash') : [];
  const own = post.language || mainLanguage();
  const live = ['publish', 'future', 'private'].includes(post.status);
  const publishes = allows(user, 'publish', post.type);
  const pinned = pinsOf(user.id).some((pin) => pin.url === url);
  const seen = post.status === 'publish' && isPublicType(post.type);
  const list: (Command | false)[] = [
    !live &&
      publishes &&
      change('publish', t('Opublikuj tę treść'), t('publikacja wydaj pokaż'), 'upload', '[name=_action][value=publish]'),
    live && publishes && change('draft', t('Zmień w szkic'), t('zdejmij ukryj cofnij publikację'), 'file'),
    {
      id: 'entry-view',
      label: seen ? t('Zobacz na stronie') : t('Podgląd tej treści'),
      words: t('otwórz pokaż podejrzyj'),
      icon: 'eye',
      url: seen ? await permalink(post) : `/?preview=${post.id}`,
    },
    { id: 'entry-edit', label: t('Edytuj tę treść'), words: t('popraw zmień edytor'), icon: 'post', url },
    {
      id: 'entry-share',
      label: t('Udostępnij tę treść'),
      words: t('link podziel się zaproś'),
      icon: 'users',
      press: '[data-open-share]',
      url: `${url}?share=open`,
    },
    {
      id: 'entry-history',
      label: t('Historia zmian tej treści'),
      words: t('wersje poprzednia przywróć'),
      icon: 'history',
      url: `/admin/versions/${post.id}`,
    },
    canCreate(user, post.type) && copy(false),
    canCreate(user, post.type) && versions.length > 0 && copy(true),
    ...(isMultilingual() ? siteLanguages().filter((code) => code !== own) : []).map((code): Command | false => {
      const version = versions.find((item) => (item.language || mainLanguage()) === code);
      if (version ? !canEdit(user, version) : !canCreate(user, post.type)) return false;
      return {
        id: `entry-in-${code}`,
        label: version
          ? t('Otwórz wersję: {language}', { language: LANGUAGES[code] })
          : t('Dodaj wersję: {language}', { language: LANGUAGES[code] }),
        words: t('tłumaczenie język przetłumacz'),
        icon: 'languages',
        url: version ? `/admin/content/${post.type}/${version.id}` : `/admin/content/${post.type}/new?from=${post.id}&language=${code}`,
      };
    }),
    ...postActions()
      .filter(([, action]) => !action.types || action.types.includes(post.type))
      .map(([key, action]): Command => ({
        id: `action-${key}`,
        label: t(action.label),
        words: '',
        icon: 'plug',
        run: async () => ({ text: await action.run(post, user) }),
      })),
    {
      id: 'entry-pin',
      label: pinned ? t('Odepnij od menu') : t('Przypnij do menu'),
      words: t('ulubione skrót zakładka'),
      icon: 'star',
      run: async () => ({
        text: (await togglePin(user.id, { label: title, url })) ? t('Przypięto na górze menu.') : t('Odpięto od menu.'),
      }),
    },
    canDelete(user, post) && change('trash', t('Przenieś do kosza'), t('usuń skasuj wyrzuć'), 'trash', '[name=_action][value=trash]'),
  ];
  return list
    .filter((item): item is Command => !!item)
    .map((item) => ({ ...item, about: `${type.singular}, ${STATUS[post.status].toLowerCase()}` }));
}
/** Commands added by plugins, for those who may use them. */
export const ownCommands = (user: User): Command[] =>
  pluginCommands()
    .filter(([, item]) => (item.url || item.run) && can(user, item.capability ?? 'manage_options'))
    .map(([key, item]) => {
      const { run } = item;
      return {
        id: `plugin-${key}`,
        label: t(item.label),
        words: t(item.words ?? ''),
        icon: item.icon ?? 'plug',
        url: item.url,
        ...(run && {
          run: async () => {
            const answer = await run(user);
            return typeof answer === 'object' && answer
              ? { text: answer.text ?? t('Gotowe.'), to: answer.to }
              : { text: answer || t('Gotowe.') };
          },
        }),
      };
    });
