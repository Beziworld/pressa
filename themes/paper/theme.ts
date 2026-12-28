import type { Theme } from '@/core/themes';

export default {
  slug: 'paper',
  name: 'Gazeta',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  parent: 'one',
  description: 'Motyw dla redakcji i magazynu: winieta z datą, trzy szpalty na pierwszej stronie i działy z krótkimi tytułami.',
  palette: {
    light: { bg: '#ffffff', band: '#f4f4f2', text: '#161616', muted: '#5b5b58', line: '#cfcfca' },
    dark: { bg: '#121212', band: '#1d1d1c', text: '#ececea', muted: '#ababa6', line: '#383836' },
  },
  look: { look_head: 'newsreader', look_sans: 'archivo', look_serif: 'newsreader', head_weight: '600', look_button: 'square' },
  options: [
    {
      title: 'Kolory',
      fields: [
        { name: 'accent', label: 'Kolor główny', type: 'color', default: '#9b1c1c' },
        { name: 'dark', label: 'Kolor ciemnych sekcji', type: 'color', default: '#1a1a1a' },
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
          default: 'serif',
          options: { serif: 'Szeryfowy', sans: 'Jak menu i strony' },
        },
        { name: 'text_size', label: 'Wielkość tekstu artykułu', type: 'range', default: 20, min: 16, max: 24 },
        { name: 'radius', label: 'Zaokrąglenie rogów', type: 'range', default: 0, min: 0, max: 24 },
      ],
    },
    {
      title: 'Strona główna',
      fields: [
        { name: 'dateline', label: 'Data pod winietą', type: 'toggle', default: true },
        { name: 'sections_count', label: 'Najwyżej działów', type: 'range', default: 4, min: 0, max: 8 },
      ],
    },
  ],
} satisfies Theme as Theme;
