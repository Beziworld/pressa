import { failedSendings } from '@/core/outbox';
import { freshFaults } from '@/core/faults';
import { approvalsFor, mayApprove } from '@/core/approvals';
import { mayRelease } from '@/core/releases';
import { option } from '@/core/options';
import { roles } from '@/core/roles';
import { isGuarded, wantedScripts } from '@/core/scripts';
import { isMultilingual, t } from '@/core/i18n';
import { count } from '@/core/db';
import { applyFilters } from '@/core/hooks';
import { isActive, screens, type ScreenGroup } from '@/core/plugins';
import { availableUpdate } from '@/core/updates';
import { allTypes, PART, PATTERN, taxonomies, type ContentType, DOCUMENT } from '@/core/types';
import { mayConnect } from '@/core/tokens';
import { can, type KnownCapability, type User } from '@/core/users';
import { askedOf, hasShared } from '@/core/doc-access';
import { canCreate } from '@/core/access';

export interface NavItem {
  label: string;
  url: string;
  icon: string;
  badge?: number;
  children?: NavItem[];
}
/** `name` lets the panel remember whether the group is folded; one with `open: false` starts folded. */
export interface NavGroup {
  name?: string;
  label: string;
  items: NavItem[];
  open?: boolean;
}

/** Panel menu for an account; screens without permission are left out. */
/** Menu without the screens that the role of the account has left out. The start screen and the present one always stay. */
export async function navigation(user: User): Promise<NavGroup[]> {
  const hidden = new Set(can(user, '*') ? [] : (roles()[user.role]?.hidden ?? []));
  const groups = await fullNavigation(user);
  return hidden.size
    ? groups
        .map((group) => ({ ...group, items: group.items.filter((item) => item.url === '/admin' || !hidden.has(item.url)) }))
        .filter((group) => group.items.length)
    : groups;
}
export async function fullNavigation(user: User): Promise<NavGroup[]> {
  const unsent = can(user, 'manage_options') ? await failedSendings() : 0;
  const faults = can(user, 'manage_options') ? await freshFaults(option('faults_seen', '')) : 0;
  const show = (capability: KnownCapability, ...items: NavItem[]): NavItem[] => (can(user, capability) ? items : []);
  const names = taxonomies();
  const typeItem = (type: ContentType): NavItem => ({
    label: type.label,
    url: `/admin/content/${type.name}`,
    icon: type.name === 'post' ? 'post' : type.name === 'page' ? 'page' : type.name === PATTERN ? 'blocks' : (type.icon ?? 'shapes'),
    children: can(user, 'manage_terms')
      ? names
          .filter((item) => type.taxonomies.includes(item.name))
          .map((item) => ({ label: item.label, url: `/admin/terms/${item.name}`, icon: 'tag' }))
      : [],
  });
  const types = allTypes().filter((type) => canCreate(user, type.name) && type.name !== DOCUMENT);
  const documents =
    types.length || (await hasShared(user))
      ? [{ label: t('Dokumenty'), url: '/admin/docs', icon: 'page', badge: (await askedOf(user)).length }]
      : [];
  const pending = can(user, 'moderate') ? await count("SELECT COUNT(*) FROM {comments} WHERE status = 'pending'") : 0;
  /** Screens of plugins stand where people look for them; those that do not say where go to the extensions. */
  const own = (group: ScreenGroup): NavItem[] =>
    screens()
      .filter((screen) => (screen.group ?? 'extend') === group && can(user, screen.capability ?? 'manage_options'))
      .map((screen) => ({ label: t(screen.label), url: `/admin/x/${screen.plugin}/${screen.slug}`, icon: screen.icon ?? 'plug' }));
  const groups: NavGroup[] = [
    {
      label: '',
      items: [
        { label: t('Kokpit'), url: '/admin', icon: 'dashboard' },
        ...(option('approvals').length
          ? await approvalsFor(user).then((list) =>
              list.length || can(user, '*')
                ? [
                    {
                      label: t('Do zatwierdzenia'),
                      url: '/admin/approvals',
                      icon: 'check',
                      badge: list.filter((item) => mayApprove(user, item)).length,
                    },
                  ]
                : [],
            )
          : []),
      ],
    },
    {
      name: 'content',
      label: t('Treść'),
      items: [
        ...documents,
        ...types.filter((type) => ![PATTERN, PART].includes(type.name) && type.group !== 'shop').map(typeItem),
        ...(types.some((type) => ![PATTERN, PART].includes(type.name))
          ? [{ label: t('Kalendarz'), url: '/admin/calendar', icon: 'clock' }]
          : []),
        ...(mayRelease(user) ? [{ label: t('Wydania'), url: '/admin/releases', icon: 'calendar' }] : []),
        ...show('upload', { label: t('Media'), url: '/admin/media', icon: 'image' }),
        ...show('moderate', { label: t('Komentarze'), url: '/admin/comments', icon: 'comments', badge: pending }),
        ...own('content'),
      ],
    },
    {
      name: 'shop',
      label: t('Sklep'),
      items: [...own('shop').slice(0, 1), ...types.filter((type) => type.group === 'shop').map(typeItem), ...own('shop').slice(1)],
    },
    {
      name: 'look',
      label: t('Wygląd'),
      items: [
        ...show(
          'manage_themes',
          { label: t('Motywy'), url: '/admin/themes', icon: 'theme' },
          { label: t('Dostosuj'), url: '/admin/customize', icon: 'sliders' },
          { label: t('Części witryny'), url: '/admin/parts', icon: 'tree' },
          { label: t('Czcionki'), url: '/admin/fonts', icon: 'heading' },
        ),
        ...show('edit_menus', { label: t('Menu'), url: '/admin/menus', icon: 'menu' }),
        ...show('manage_themes', { label: t('Widgety'), url: '/admin/widgets', icon: 'widgets' }),
        ...types.filter((type) => type.name === PATTERN).map(typeItem),
        ...own('look'),
      ],
    },
    {
      name: 'reach',
      label: t('Widoczność'),
      items: [
        ...show(
          'manage_seo',
          { label: 'SEO', url: '/admin/seo/overview', icon: 'seo' },
          { label: t('Dostępność cyfrowa'), url: '/admin/accessibility', icon: 'eye' },
          { label: t('Wyszukiwania'), url: '/admin/searches', icon: 'search' },
        ),
        ...show('manage_options', { label: t('Boty i AI'), url: '/admin/bots', icon: 'sparkles' }),
        ...show(
          'translate',
          ...(isMultilingual() ? [{ label: t('Wersje językowe'), url: '/admin/multilingual', icon: 'languages' }] : []),
          { label: t('Tłumaczenia'), url: '/admin/translations', icon: 'languages' },
        ),
        ...own('reach'),
      ],
    },
    {
      name: 'people',
      label: t('Ludzie'),
      open: false,
      items: [
        ...show('manage_users', { label: t('Użytkownicy'), url: '/admin/users', icon: 'users' }),
        ...show('manage_roles', { label: t('Role i uprawnienia'), url: '/admin/roles', icon: 'key' }),
        ...show('manage_users', { label: t('Pokaż panel'), url: '/admin/guest', icon: 'eye' }),
        ...(can(user, '*') ? [{ label: t('Konta firmowe'), url: '/admin/company', icon: 'logos' }] : []),
        ...show('manage_users', { label: t('Klucze i aplikacje'), url: '/admin/keys', icon: 'key' }),
        ...(mayConnect(user) || can(user, 'manage_users') ? [{ label: t('Opis API'), url: '/admin/rest', icon: 'braces' }] : []),
        ...show('view_activity', { label: t('Dziennik zdarzeń'), url: '/admin/activity', icon: 'activity' }),
        ...own('people'),
      ],
    },
    {
      name: 'extend',
      label: t('Rozbudowa'),
      open: false,
      items: [
        ...show('manage_plugins', { label: t('Wtyczki'), url: '/admin/plugins', icon: 'plug' }),
        ...show('manage_types', { label: t('Typy treści'), url: '/admin/types', icon: 'shapes' }),
        ...(isActive('fields') ? show('manage_types', { label: t('Pola własne'), url: '/admin/fields', icon: 'form' }) : []),
        ...show('manage_options', { label: t('Źródła danych'), url: '/admin/sources', icon: 'database' }),
        ...own('extend'),
      ],
    },
    {
      name: 'system',
      label: t('System'),
      open: false,
      items: [
        ...show(
          'manage_options',
          { label: t('Ustawienia'), url: '/admin/settings/general', icon: 'settings' },
          { label: t('Poczta'), url: '/admin/mail', icon: 'mail' },
          { label: t('Zadania'), url: '/admin/schedule', icon: 'clock' },
          { label: t('Raport o stronie'), url: '/admin/report', icon: 'news' },
        ),
        ...(can(user, '*') && isGuarded()
          ? [{ label: t('Skrypty na stronie'), url: '/admin/scripts', icon: 'code', badge: wantedScripts().length }]
          : []),
        ...own('system'),
        ...(can(user, '*') ? [{ label: t('Podłączenie do panelu'), url: '/admin/hub', icon: 'external' }] : []),
        ...(can(user, '*') ? [{ label: t('Przenoszenie'), url: '/admin/transfer', icon: 'transfer' }] : []),
        ...(can(user, '*') ? [{ label: t('Kopia testowa'), url: '/admin/copy', icon: 'copy' }] : []),
        ...show(
          'manage_options',
          { label: t('Adres i serwer'), url: '/admin/server', icon: 'globe' },
          { label: t('Ochrona'), url: '/admin/shield', icon: 'shield' },
          { label: t('Historia ustawień'), url: '/admin/changes', icon: 'clock' },
          { label: t('Zdrowie strony'), url: '/admin/pulse', icon: 'activity' },
          { label: t('Dziennik błędów'), url: '/admin/faults', icon: 'activity', badge: faults },
          { label: t('Wysyłka'), url: '/admin/outbox', icon: 'webhook', badge: unsent },
          { label: t('Szybkość'), url: '/admin/speed', icon: 'gauge' },
          { label: t('Narzędzia'), url: '/admin/tools', icon: 'wrench' },
          { label: t('Aktualizacje'), url: '/admin/updates', icon: 'update', badge: availableUpdate() ? 1 : 0 },
        ),
      ],
    },
  ];
  return (await applyFilters('admin.menu', groups, user)).filter((group) => group.items.length);
}
export const isCurrent = (item: NavItem, path: string): boolean =>
  item.url === '/admin'
    ? path === '/admin'
    : item.url.startsWith('/admin/seo/')
      ? path.startsWith('/admin/seo/')
      : item.url.startsWith('/admin/settings/')
        ? path.startsWith('/admin/settings/')
        : path === item.url || path.startsWith(`${item.url}/`);

/** From a screen about one thing to the list it stands on; screens of the menu itself have no way back. */
export function wayBack(groups: NavGroup[], path: string): { label: string; url: string } | undefined {
  for (const item of groups.flatMap((group) => group.items)) {
    if (item.children?.some((child) => isCurrent(child, path))) return { label: item.label, url: item.url };
    // Settings and SEO have tabs for their parts.
    if (isCurrent(item, path) && path !== item.url && !/^\/admin\/(settings|seo)\//.test(item.url))
      return { label: item.label, url: item.url };
  }
  return undefined;
}

/** Groups folded or unfolded by the person, as `people:1,look:0`. The cookie never leaves the panel. */
export const FOLDS = 'pressa_nav';
/** The group with the current screen is always unfolded, so people see where they are. */
export function isUnfolded(group: NavGroup, path: string, folds: string): boolean {
  if (group.items.some((item) => isCurrent(item, path) || item.children?.some((child) => isCurrent(child, path)))) return true;
  const own = folds
    .split(',')
    .map((part) => part.split(':'))
    .find(([name]) => name === encodeURIComponent(group.name ?? group.label));
  return own ? own[1] === '1' : group.open !== false;
}
