import type { Theme } from '@/core/themes';

/** The smallest complete theme: one layout, three templates and no parent. A good place to begin your own. */
export default {
  slug: 'bare',
  name: 'Szkielet',
  version: '1.0.0',
  author: 'Pressa',
  description: 'Najmniejszy kompletny motyw, od którego zaczniesz własny.',
  menus: { primary: 'Menu główne' },
  areas: { footer: 'Stopka' },
  options: [{ title: 'Kolory', fields: [{ name: 'accent', label: 'Kolor główny', type: 'color', default: '#8a2b0e' }] }],
} satisfies Theme as Theme;
