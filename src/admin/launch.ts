import { t } from '@/core/i18n';
import { isTest, option } from '@/core/options';
import { isActive, pluginSettings } from '@/core/plugins';
import { untouched } from '@/core/samples';
import { themeOptions } from '@/core/themes';
import { can, type KnownCapability, type User } from '@/core/users';

export interface SetupStep {
  label: string;
  done: boolean;
  url: string;
}
/** What a new site still needs, without the parts this person cannot change. */
export function setupSteps(user: User): SetupStep[] {
  if (!can(user, 'manage_options')) return [];
  const steps: (SetupStep & { needs?: KnownCapability })[] = [
    { label: t('Dodaj opis witryny'), done: !!option('tagline'), url: '/admin/settings/general' },
    { label: t('Wgraj logo'), done: !!themeOptions().logo, url: '/admin/customize', needs: 'manage_themes' },
    { label: t('Ułóż menu główne'), done: !!option('menu_locations').primary, url: '/admin/menus', needs: 'edit_menus' },
    {
      label: t('Skonfiguruj pocztę'),
      done: !!process.env.SMTP_HOST || (isActive('smtp') && !!pluginSettings('smtp').host),
      url: '/admin/plugins/smtp',
      needs: 'manage_plugins',
    },
  ];
  return steps.filter((step) => !step.needs || can(user, step.needs));
}
/** A copy for tests stays hidden whatever the setting says, so it has nothing to launch. */
export const isBeforeLaunch = (user: User): boolean => can(user, 'manage_options') && option('discourage_search') && !isTest();
/** What is worth a look before search engines are let in. Nothing here stops the launch. */
export async function launchSteps(user: User): Promise<SetupStep[]> {
  return [
    ...setupSteps(user),
    { label: t('Usuń przykładowe treści'), done: !(await untouched()).length, url: '/admin' },
    { label: t('Otwórz witrynę dla odwiedzających'), done: !option('maintenance'), url: '/admin/settings/maintenance' },
    ...(can(user, 'manage_plugins')
      ? [
          {
            label: t('Włącz kopie zapasowe'),
            done: isActive('backup'),
            url: isActive('backup') ? '/admin/x/backup/list' : '/admin/plugins',
          },
        ]
      : []),
  ];
}
