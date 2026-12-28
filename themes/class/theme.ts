import type { Theme } from '@/core/themes';
import { factFields } from '../one/parts/facts';

export default {
  slug: 'class',
  name: 'Klasa',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  parent: 'one',
  description: 'Motyw dla szkoły, przedszkola i kursów: ogłoszenia na górze, skróty dla rodziców i duży, wyraźny tekst.',
  palette: {
    light: { bg: '#ffffff', band: '#eaf3fb', text: '#12263a', muted: '#4b6075', line: '#cfdfec' },
    dark: { bg: '#0c1622', band: '#142436', text: '#e6eff8', muted: '#a3b7ca', line: '#26394d' },
  },
  look: { look_head: 'nunito', look_sans: 'nunito', look_serif: 'nunito', head_weight: '800' },
  options: [
    {
      title: 'Kolory',
      fields: [
        { name: 'accent', label: 'Kolor główny', type: 'color', default: '#0a5fae' },
        { name: 'dark', label: 'Kolor ciemnych sekcji', type: 'color', default: '#12304c' },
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
        { name: 'text_size', label: 'Wielkość tekstu artykułu', type: 'range', default: 19, min: 16, max: 23 },
        { name: 'radius', label: 'Zaokrąglenie rogów', type: 'range', default: 16, min: 0, max: 24 },
      ],
    },
    {
      title: 'Strona główna',
      fields: [
        { name: 'notices_term', label: 'Kategoria ogłoszeń', type: 'term', taxonomy: 'category', help: 'Pusta: pokażemy najnowsze wpisy.' },
        { name: 'notices_title', label: 'Nagłówek ogłoszeń', type: 'text', default: 'Ogłoszenia' },
        {
          name: 'shortcuts',
          label: 'Skróty',
          type: 'repeater',
          button: 'Dodaj skrót',
          max: 8,
          fields: [
            { name: 'link', label: 'Dokąd', type: 'link' },
            { name: 'about', label: 'Dopisek', type: 'text' },
          ],
        },
      ],
    },
    { title: 'Adres i godziny', fields: factFields },
  ],
} satisfies Theme as Theme;
