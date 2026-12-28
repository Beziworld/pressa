import type { Theme } from '@/core/themes';
import { factFields } from '../one/parts/facts';

export default {
  slug: 'practice',
  name: 'Gabinet',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  parent: 'one',
  description: 'Motyw dla lekarza, prawnika i doradcy: spokojny start z telefonem i godzinami, a pod nim usługi jako osobne strony.',
  palette: {
    light: { bg: '#ffffff', band: '#eef4f4', text: '#142a2c', muted: '#4f6567', line: '#d2dfdf' },
    dark: { bg: '#0c1718', band: '#142325', text: '#e4eeee', muted: '#9fb5b6', line: '#263a3c' },
  },
  look: { look_head: 'manrope', look_sans: 'manrope', head_weight: '600' },
  options: [
    {
      title: 'Kolory',
      fields: [
        { name: 'accent', label: 'Kolor główny', type: 'color', default: '#0b6b6f' },
        { name: 'dark', label: 'Kolor ciemnych sekcji', type: 'color', default: '#12393c' },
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
        { name: 'radius', label: 'Zaokrąglenie rogów', type: 'range', default: 10, min: 0, max: 24 },
      ],
    },
    {
      title: 'Strona główna',
      fields: [
        { name: 'intro_image', label: 'Zdjęcie obok hasła', type: 'image' },
        { name: 'intro_link', label: 'Przycisk umawiania', type: 'link' },
        { name: 'services_title', label: 'Nagłówek usług', type: 'text', default: 'W czym pomagamy' },
        { name: 'services', label: 'Strony z usługami', type: 'relationship', postType: 'page' },
      ],
    },
    { title: 'Adres i godziny', fields: factFields },
  ],
} satisfies Theme as Theme;
