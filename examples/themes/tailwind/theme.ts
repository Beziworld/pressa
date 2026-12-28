import type { Theme } from '@/core/themes';

/**
 * A child of One whose front page is written with Tailwind. Everything else, such as the header,
 * posts and the shop, comes from the parent.
 */
export default {
  slug: 'tailwind',
  name: 'Tailwind',
  version: '1.0.0',
  author: 'Pressa',
  parent: 'one',
  description: 'Przykład motywu potomnego ze stroną główną w Tailwindzie.',
  options: [
    {
      title: 'Strona główna',
      fields: [
        { name: 'intro_title', label: 'Hasło', type: 'text', default: 'Piszemy o tym, co zrobiliśmy sami' },
        {
          name: 'intro_text',
          label: 'Wprowadzenie',
          type: 'textarea',
          default: 'Notatki z warsztatu, bez teorii, której nie sprawdziliśmy.',
        },
      ],
    },
  ],
} satisfies Theme as Theme;
