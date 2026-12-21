import type { Plugin } from '@/core/plugins';

export default {
  slug: 'insert-code', name: 'Własny kod', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Kod w nagłówku, na początku i na końcu strony, na przykład statystyki lub czat.',
  settings: [{ title: 'Kod na stronach witryny', help: 'Kod trafia na stronę bez zmian, więc wklejaj tylko fragmenty z zaufanych źródeł. Skrypty śledzące mogą wymagać zgody odwiedzających.', fields: [
    { name: 'head', label: 'W nagłówku strony, w sekcji head', type: 'code' }, { name: 'body', label: 'Na początku strony, tuż po otwarciu body', type: 'code' }, { name: 'footer', label: 'Na końcu strony, przed zamknięciem body', type: 'code' },
  ] }],
  register(api) {
    const append = (name: string) => (html: string): string => `${html}\n${api.settings()[name] ?? ''}`;
    api.addFilter('head', append('head'), 90);
    api.addFilter('body.start', append('body'), 90);
    api.addFilter('footer', append('footer'), 90);
  },
} satisfies Plugin;
