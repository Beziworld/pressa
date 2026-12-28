import { t } from '@/core/i18n';
import { mayPrint } from '@/core/scripts';
import type { Plugin } from '@/core/plugins';

const PURPOSE = {
  type: 'select' as const,
  required: true,
  default: '',
  options: { '': 'Niezbędny, działa zawsze', statistics: 'Statystyki', marketing: 'Marketing' },
};

export default {
  slug: 'insert-code',
  name: 'Własny kod',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Kod w nagłówku, na początku i na końcu strony, na przykład statystyki lub czat.',
  settings: [
    {
      title: 'Kod na stronach witryny',
      help: 'Kod trafia na stronę bez zmian, więc wklejaj tylko fragmenty z zaufanych źródeł. Skrypty śledzące wymagają zgody odwiedzających: włącz wtyczkę „Zgody odwiedzających”, a kod inny niż niezbędny zaczeka na nią.',
      fields: [
        { name: 'head', label: 'W nagłówku strony, w sekcji head', type: 'code' },
        { name: 'head_for', label: 'Czemu służy kod w nagłówku', ...PURPOSE },
        { name: 'body', label: 'Na początku strony, tuż po otwarciu body', type: 'code' },
        { name: 'body_for', label: 'Czemu służy kod na początku', ...PURPOSE },
        { name: 'footer', label: 'Na końcu strony, przed zamknięciem body', type: 'code' },
        { name: 'footer_for', label: 'Czemu służy kod na końcu', ...PURPOSE },
      ],
    },
  ],
  register(api) {
    // Without the plugin of consents nobody holds the code back, and it works at once.
    const append =
      (name: string) =>
      async (html: string): Promise<string> => {
        const code = String(api.settings()[name] ?? '');
        // With consent to scripts switched on, a new code waits for the administrator.
        if (!code.trim() || !(await mayPrint(code, t('Własny kod')))) return html;
        return `${html}\n${await api.applyFilters('consent:gate', code, String(api.settings()[`${name}_for`] ?? ''))}`;
      };
    api.addFilter('head', append('head'), 90);
    api.addFilter('body.start', append('body'), 90);
    api.addFilter('footer', append('footer'), 90);
  },
} satisfies Plugin;
