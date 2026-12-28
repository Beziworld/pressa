import { t } from '@/core/i18n';
import { nameOfOption, type OptionChange } from '@/core/option-log';
import { findPlugin, settingsFields } from '@/core/plugins';
import { activeTheme, findTheme, optionFields } from '@/core/themes';
import type { User } from '@/core/users';
import { settingsSections } from './settings-sections';

/** Names of settings as their screens call them, for lists of changes. */
export function optionLabels(user: User): { name(option: string): string; part(option: string, path: string): string } {
  const labels = new Map(
    Object.values(settingsSections(user, '', [])).flatMap((section) => section.fields.map((field) => [field.name, field.label] as const)),
  );
  labels.set('site_title', labels.get('site_title') ?? t('Nazwa witryny'));
  return {
    name: (option) => {
      if (labels.has(option)) return labels.get(option)!;
      const plugin = option.startsWith('plugin_') ? findPlugin(option.slice(7)) : undefined;
      return plugin ? t('Wtyczka: {name}', { name: t(plugin.name) }) : nameOfOption(option);
    },
    part: (option, path) => {
      const plugin = option.startsWith('plugin_') ? findPlugin(option.slice(7)) : undefined;
      const theme = option.startsWith('theme_') ? option.slice(6) : '';
      const fields = plugin ? settingsFields(plugin) : theme && findTheme(theme) ? optionFields(activeTheme(theme)) : [];
      const [first, ...rest] = path.split('.');
      const field = fields.find((item) => item.name === first);
      return field ? [t(field.label), ...rest].join(', ') : path;
    },
  };
}
export type Labels = ReturnType<typeof optionLabels>;
export type { OptionChange };
