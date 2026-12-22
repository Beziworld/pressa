import { t } from '@/core/i18n';
import { count } from '@/core/db';
import { applyFilters } from '@/core/hooks';
import { isActive, screens } from '@/core/plugins';
import { availableUpdate } from '@/core/updates';
import { allTypes, taxonomies, PATTERN } from '@/core/types';
import { can, type User } from '@/core/users';
import { canCreate } from '@/core/access';

export interface NavItem { label: string; url: string; icon: string; badge?: number; children?: NavItem[] }
export interface NavGroup { label: string; items: NavItem[] }

/** Panel menu for an account; screens without permission are left out. */
export async function navigation(user: User): Promise<NavGroup[]> {
  const show = (capability: string, ...items: NavItem[]): NavItem[] => (can(user, capability) ? items : []);
  const names = taxonomies();
  const content = allTypes().filter((type) => canCreate(user, type.name)).map((type) => ({
    label: type.label, url: `/admin/content/${type.name}`, icon: type.name === 'post' ? 'post' : type.name === 'page' ? 'page' : type.name === PATTERN ? 'blocks' : 'shapes',
    children: can(user, 'manage_terms') ? names.filter((item) => type.taxonomies.includes(item.name)).map((item) => ({ label: item.label, url: `/admin/terms/${item.name}`, icon: 'tag' })) : [],
  }));
  const pending = can(user, 'moderate') ? await count("SELECT COUNT(*) FROM {comments} WHERE status = 'pending'") : 0;
  const own = screens().filter((screen) => can(user, screen.capability ?? 'manage_options')).map((screen) => ({ label: t(screen.label), url: `/admin/x/${screen.plugin}/${screen.slug}`, icon: screen.icon ?? 'plug' }));
  const groups: NavGroup[] = [
    { label: '', items: [{ label: t('Kokpit'), url: '/admin', icon: 'dashboard' }] },
    { label: t('Treść'), items: [...content, ...(can(user, 'upload') ? [{ label: t('Media'), url: '/admin/media', icon: 'image' }] : []), ...(can(user, 'manage_seo') ? [{ label: 'SEO', url: '/admin/seo/overview', icon: 'seo' }] : []), ...(can(user, 'moderate') ? [{ label: t('Komentarze'), url: '/admin/comments', icon: 'comments', badge: pending }] : [])] },
    { label: t('Wygląd'), items: [...show('manage_themes', { label: t('Motywy'), url: '/admin/themes', icon: 'theme' }, { label: t('Dostosuj'), url: '/admin/customize', icon: 'sliders' }), ...show('edit_menus', { label: t('Menu'), url: '/admin/menus', icon: 'menu' }), ...show('manage_themes', { label: t('Widgety'), url: '/admin/widgets', icon: 'widgets' }), ...show('translate', { label: t('Tłumaczenia'), url: '/admin/translations', icon: 'languages' })] },
    { label: t('Wtyczki'), items: [...show('manage_plugins', { label: t('Zainstalowane'), url: '/admin/plugins', icon: 'plug' }), ...(isActive('fields') ? show('manage_types', { label: t('Pola własne'), url: '/admin/fields', icon: 'form' }) : []), ...own] },
    { label: t('System'), items: [
      ...show('manage_users', { label: t('Użytkownicy'), url: '/admin/users', icon: 'users' }), ...show('manage_roles', { label: t('Role i uprawnienia'), url: '/admin/roles', icon: 'key' }),
      ...show('manage_types', { label: t('Typy treści'), url: '/admin/types', icon: 'shapes' }), ...show('manage_options', { label: t('Ustawienia'), url: '/admin/settings/general', icon: 'settings' }, { label: t('Zadania'), url: '/admin/schedule', icon: 'clock' }, { label: t('Poczta'), url: '/admin/mail', icon: 'mail' }, { label: t('Narzędzia'), url: '/admin/tools', icon: 'wrench' }, ...(can(user, '*') ? [{ label: t('Przenoszenie'), url: '/admin/transfer', icon: 'transfer' }] : []), { label: t('Aktualizacje'), url: '/admin/updates', icon: 'update', badge: availableUpdate() ? 1 : 0 }),
      ...show('view_activity', { label: t('Dziennik zdarzeń'), url: '/admin/activity', icon: 'activity' }),
    ] },
  ];
  return (await applyFilters('admin.menu', groups, user)).filter((group) => group.items.length);
}
export const isCurrent = (item: NavItem, path: string): boolean =>
  item.url === '/admin' ? path === '/admin' : item.url.startsWith('/admin/seo/') ? path.startsWith('/admin/seo/') : item.url.startsWith('/admin/settings/') ? path.startsWith('/admin/settings/') : path === item.url || path.startsWith(`${item.url}/`);
