import { searchManual } from '@/core/manual';
import { commandsFor, findCommands, type Command } from '@/admin/commands';
import { entryCommands, ownCommands } from '@/admin/entry-commands';
import { icon } from '@/icons';
import { settingsSections } from '@/admin/settings-sections';
import { t } from '@/core/i18n';
import { listMedia } from '@/core/media';
import { findPost, formatDate, STATUS } from '@/core/posts';
import { isActive, plugins, settingsFields } from '@/core/plugins';
import { searchOwn } from '@/core/search';
import { fold } from '@/core/seo/words';
import { contentType } from '@/core/types';
import { can, listUsers, type User } from '@/core/users';

export interface Finding {
  label: string;
  url: string;
  detail: string;
  icon?: string;
  /** Something to do and not a place to go; it stands before the rest. */ order?: boolean;
  /** A command carried out at once. */ command?: string;
  /** An element of the open screen that does the same. */ press?: string;
}
const orderRow = (command: Command): Finding => ({
  label: command.label,
  url: command.url ?? '',
  detail: command.about ?? t('Polecenie'),
  icon: icon(command.icon, 17),
  order: true,
  command: command.set || command.run ? command.id : undefined,
  press: command.press,
});
/** What can be done with the open entry, before anything has been typed. */
export async function openCommands(user: User, open: number | null): Promise<Finding[]> {
  const post = await findPost(open);
  return post ? (await entryCommands(user, post)).map(orderRow) : [];
}
/** Looks through everything an account may open in the panel: entries, files, accounts, and settings by their names. */
export async function findAnything(question: string, user: User, address: string, open: number | null = null): Promise<Finding[]> {
  const asked = fold(question).split(/\s+/).filter(Boolean);
  if (!asked.length || question.length < 2) return [];
  const fits = (...texts: (string | undefined)[]): boolean => {
    const text = fold(texts.join(' '));
    return asked.every((word) => text.includes(word));
  };
  const settings: Finding[] = [];
  if (can(user, 'manage_options'))
    for (const [key, section] of Object.entries(settingsSections(user, address))) {
      for (const field of section.fields)
        if (fits(field.label, section.title, field.help))
          settings.push({
            label: field.label,
            url: `/admin/settings/${key}#f-${field.name}`,
            detail: `${t('Ustawienia')}: ${section.title}`,
          });
    }
  if (can(user, 'manage_plugins'))
    for (const plugin of plugins().filter((item) => isActive(item.slug))) {
      for (const field of settingsFields(plugin))
        if (fits(t(field.label), t(plugin.name)))
          settings.push({ label: t(field.label), url: `/admin/plugins/${plugin.slug}`, detail: t(plugin.name) });
    }
  // A setting with this very name is what somebody means; one that only mentions the words comes after the entries.
  const named = settings.filter((item) => fits(item.label)).slice(0, 5);
  const mentioned = settings.filter((item) => !named.includes(item)).slice(0, 3);
  const posts = (await searchOwn(question, user)).map((post) => ({
    label: post.title || t('(bez tytułu)'),
    url: `/admin/content/${post.type}/${post.id}`,
    detail: [
      contentType(post.type)?.singular,
      post.status === 'publish' ? formatDate(post.published_at, { dateStyle: 'short' }) : STATUS[post.status],
    ]
      .filter(Boolean)
      .join(', '),
  }));
  const files = can(user, 'upload')
    ? (await listMedia({ search: question, perPage: 4 })).items.map((file) => ({
        label: file.title || file.name,
        url: `/admin/media/${file.id}`,
        detail: t('Plik'),
      }))
    : [];
  const people = can(user, 'manage_users')
    ? (await listUsers())
        .filter((item) => fits(item.name, item.login, item.email))
        .slice(0, 4)
        .map((item) => ({ label: item.name, url: `/admin/users/${item.id}`, detail: t('Użytkownik') }))
    : [];
  const post = await findPost(open);
  const orders = findCommands(question, [...(post ? await entryCommands(user, post) : []), ...commandsFor(user), ...ownCommands(user)]).map(
    orderRow,
  );
  const pages = searchManual(question)
    .slice(0, 3)
    .map(({ chapter }) => ({
      label: chapter.title,
      url: `/admin/manual/${chapter.slug}`,
      detail: t('Podręcznik'),
      icon: icon('help', 17),
    }));
  return [...orders, ...named, ...posts, ...mentioned, ...files, ...people, ...pages];
}
