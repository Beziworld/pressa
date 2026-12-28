import type { Theme } from '@/core/themes';

export default {
  slug: 'stage',
  name: 'Scena',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  parent: 'one',
  description: 'Motyw dla klubu, festiwalu i zespołu: ciemne tło, wielkie litery i program jako lista dat.',
  palette: {
    light: { bg: '#ffffff', band: '#f1f0f4', text: '#17131f', muted: '#5e586b', line: '#d8d4e0' },
    dark: { bg: '#0d0b12', band: '#1a1722', text: '#f3f0f8', muted: '#aba4ba', line: '#332e40' },
  },
  look: {
    look_head: 'bricolage-grotesque',
    look_sans: 'bricolage-grotesque',
    head_weight: '700',
    look_button: 'pill',
    dark_accent: '#ff8a5c',
  },
  options: [
    {
      title: 'Kolory',
      fields: [
        { name: 'accent', label: 'Kolor główny', type: 'color', default: '#b83a0c' },
        { name: 'dark', label: 'Kolor ciemnych sekcji', type: 'color', default: '#1a1722' },
        {
          name: 'scheme',
          label: 'Tryb',
          type: 'select',
          required: true,
          default: 'dark',
          options: { light: 'Jasny', dark: 'Ciemny', auto: 'Jak w systemie czytelnika' },
        },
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
        { name: 'radius', label: 'Zaokrąglenie rogów', type: 'range', default: 4, min: 0, max: 24 },
      ],
    },
    {
      title: 'Strona główna',
      fields: [
        { name: 'programme_title', label: 'Nagłówek programu', type: 'text', default: 'Program' },
        {
          name: 'programme',
          label: 'Program',
          type: 'repeater',
          button: 'Dodaj datę',
          max: 60,
          help: 'Pusty: pokażemy wpisy. Minione daty znikną same.',
          fields: [
            { name: 'day', label: 'Dzień', type: 'date' },
            { name: 'name', label: 'Kto albo co', type: 'text' },
            { name: 'place', label: 'Miejsce i godzina', type: 'text' },
            { name: 'link', label: 'Bilety', type: 'link' },
          ],
        },
      ],
    },
  ],
} satisfies Theme as Theme;
