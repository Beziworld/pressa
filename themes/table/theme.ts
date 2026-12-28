import type { Theme } from '@/core/themes';
import { factFields } from '../one/parts/facts';

export default {
  slug: 'table',
  name: 'Stół',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  parent: 'one',
  description: 'Motyw dla restauracji i kawiarni: duże zdjęcie na start, telefon i godziny od razu pod ręką, karta złożona z bloków.',
  palette: {
    light: { bg: '#fdfcfa', band: '#f0ede6', text: '#23201a', muted: '#655f53', line: '#dcd6ca' },
    dark: { bg: '#14130f', band: '#201e18', text: '#f0ece2', muted: '#b3ac9c', line: '#38342a' },
  },
  look: { look_head: 'fraunces', look_sans: 'figtree', head_weight: '500', look_button: 'square' },
  options: [
    {
      title: 'Kolory',
      fields: [
        { name: 'accent', label: 'Kolor główny', type: 'color', default: '#8a3312' },
        { name: 'dark', label: 'Kolor ciemnych sekcji', type: 'color', default: '#1f2a22' },
      ],
    },
    {
      title: 'Typografia i kształt',
      fields: [
        {
          name: 'body_font',
          label: 'Krój artykułów',
          type: 'select',
          required: true,
          default: 'sans',
          options: { sans: 'Jak menu i strony', serif: 'Szeryfowy' },
        },
        { name: 'text_size', label: 'Wielkość tekstu artykułu', type: 'range', default: 18, min: 16, max: 23 },
        { name: 'radius', label: 'Zaokrąglenie rogów', type: 'range', default: 2, min: 0, max: 24 },
      ],
    },
    {
      title: 'Strona główna',
      fields: [
        { name: 'intro_image', label: 'Zdjęcie na start', type: 'image' },
        { name: 'intro_link', label: 'Przycisk rezerwacji', type: 'link' },
        { name: 'news_title', label: 'Nagłówek nad wpisami', type: 'text', default: 'Co u nas słychać' },
      ],
    },
    { title: 'Adres i godziny', fields: factFields },
  ],
} satisfies Theme as Theme;
