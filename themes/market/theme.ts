import type { Theme } from '@/core/themes';

export default {
  slug: 'market',
  name: 'Kram',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  parent: 'one',
  description: 'Motyw dla sklepu: wyszukiwarka na środku nagłówka, najnowsze produkty na start i czytelne kafelki.',
  palette: {
    light: { bg: '#ffffff', band: '#f1f4f1', text: '#16211b', muted: '#55625a', line: '#d9e0db' },
    dark: { bg: '#0e1411', band: '#17201b', text: '#e8efea', muted: '#a0afa6', line: '#2a372f' },
  },
  look: { look_head: 'figtree', look_sans: 'figtree', head_weight: '700', look_button: 'pill' },
  options: [
    {
      title: 'Kolory',
      fields: [
        { name: 'accent', label: 'Kolor główny', type: 'color', default: '#c2331f' },
        { name: 'dark', label: 'Kolor ciemnych sekcji', type: 'color', default: '#16302a' },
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
        { name: 'radius', label: 'Zaokrąglenie rogów', type: 'range', default: 14, min: 0, max: 24 },
      ],
    },
    {
      title: 'Strona główna',
      fields: [
        { name: 'intro_link', label: 'Przycisk pod hasłem', type: 'link' },
        { name: 'intro_image', label: 'Obraz obok hasła', type: 'image' },
        { name: 'products_title', label: 'Nagłówek nad produktami', type: 'text', default: 'Nowe w sklepie' },
        { name: 'products_count', label: 'Liczba produktów', type: 'range', default: 8, min: 4, max: 24 },
        {
          name: 'promises',
          label: 'Obietnice pod hasłem',
          type: 'repeater',
          button: 'Dodaj obietnicę',
          max: 4,
          fields: [
            { name: 'title', label: 'Tekst', type: 'text' },
            { name: 'about', label: 'Dopisek', type: 'text' },
          ],
        },
      ],
    },
  ],
} satisfies Theme as Theme;
