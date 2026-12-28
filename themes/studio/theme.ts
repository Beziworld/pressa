import type { Theme } from '@/core/themes';

export default {
  slug: 'studio',
  name: 'Studio',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  parent: 'one',
  description:
    'Motyw dla pracowni i firm usługowych: duże hasło na starcie, wybrane realizacje w szerokich kadrach i wpisy w formie spisu.',
  palette: {
    light: { band: '#eef3f0', text: '#0c1713', muted: '#4f5f58', line: '#d3ddd8' },
    dark: { bg: '#0b1210', band: '#14201b', text: '#e9f0ec', muted: '#9db0a7', line: '#283a33' },
  },
  options: [
    {
      title: 'Kolory',
      fields: [
        { name: 'accent', label: 'Kolor główny', type: 'color', default: '#0a6b4d' },
        { name: 'dark', label: 'Kolor ciemnych sekcji', type: 'color', default: '#0c2019' },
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
          options: { sans: 'Bezszeryfowy (Onest)', serif: 'Szeryfowy (Literata)' },
        },
        { name: 'text_size', label: 'Wielkość tekstu artykułu', type: 'range', default: 18, min: 16, max: 23 },
        { name: 'radius', label: 'Zaokrąglenie rogów', type: 'range', default: 0, min: 0, max: 24 },
      ],
    },
    { title: 'Strona główna', fields: [{ name: 'by_category', label: 'Spis starszych wpisów', type: 'toggle', default: true }] },
    {
      title: 'Wybrane realizacje',
      fields: [
        { name: 'featured_title', label: 'Nagłówek', type: 'text', default: 'Wybrane realizacje' },
        { name: 'featured_count', label: 'Liczba dużych kadrów', type: 'range', default: 3, min: 1, max: 5 },
      ],
    },
  ],
} satisfies Theme as Theme;
