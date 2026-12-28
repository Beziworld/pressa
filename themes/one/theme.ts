import type { Theme } from '@/core/themes';

export default {
  slug: 'one',
  name: 'One',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Motyw domyślny dla firm i redakcji: strona główna w układzie magazynu, artykuł ze spisem treści i strony składane z bloków.',
  menus: { primary: 'Menu główne', footer: 'Menu w stopce' },
  areas: { sidebar: 'Panel boczny list', footer: 'Kolumny w stopce' },
  pageTemplates: { landing: 'Bez tytułu i marginesów' },
  options: [
    {
      title: 'Nagłówek',
      fields: [
        { name: 'logo', label: 'Logo', type: 'image', help: 'Bez logo pojawi się nazwa witryny.' },
        { name: 'cta', label: 'Przycisk w menu', type: 'link' },
        { name: 'search', label: 'Wyszukiwarka w nagłówku', type: 'toggle', default: true },
        {
          name: 'languages',
          label: 'Przełącznik języków',
          type: 'toggle',
          default: true,
          help: 'Pojawi się, gdy witryna ma więcej niż jeden język.',
        },
        { name: 'breadcrumbs', label: 'Okruszki nad tytułem', type: 'toggle', default: true },
        { name: 'sticky', label: 'Nagłówek przyklejony do góry', type: 'toggle', default: true },
      ],
    },
    {
      title: 'Kolory',
      fields: [
        { name: 'accent', label: 'Kolor główny', type: 'color', default: '#2145d6' },
        { name: 'dark', label: 'Kolor ciemnych sekcji', type: 'color', default: '#141a2b' },
        {
          name: 'scheme',
          label: 'Tryb',
          type: 'select',
          required: true,
          default: 'light',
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
          default: 'serif',
          options: { serif: 'Szeryfowy (Literata)', sans: 'Bezszeryfowy (Schibsted Grotesk)' },
        },
        { name: 'text_size', label: 'Wielkość tekstu artykułu', type: 'range', default: 19, min: 16, max: 23 },
        { name: 'radius', label: 'Zaokrąglenie rogów', type: 'range', default: 6, min: 0, max: 24 },
      ],
    },
    {
      title: 'Strona główna',
      fields: [
        { name: 'intro_title', label: 'Hasło nad wpisami', type: 'text' },
        { name: 'intro_text', label: 'Tekst pod hasłem', type: 'textarea' },
        { name: 'by_category', label: 'Działy z kategorii pod najnowszymi', type: 'toggle', default: true },
      ],
    },
    {
      title: 'Artykuł',
      fields: [
        { name: 'toc', label: 'Spis treści', type: 'toggle', default: true },
        { name: 'show_author', label: 'Autor', type: 'toggle', default: true },
        { name: 'share', label: 'Udostępnianie', type: 'toggle', default: true },
        { name: 'related', label: 'Podobne wpisy', type: 'toggle', default: true },
      ],
    },
    {
      title: 'Stopka',
      fields: [
        { name: 'footer_text', label: 'Opis pod nazwą', type: 'textarea', help: 'Gdy jest pusty, użyjemy opisu witryny.' },
        { name: 'copyright', label: 'Informacja o prawach', type: 'text' },
        {
          name: 'social',
          label: 'Profile',
          type: 'repeater',
          button: 'Dodaj profil',
          max: 8,
          fields: [
            { name: 'label', label: 'Nazwa', type: 'text' },
            { name: 'url', label: 'Adres', type: 'url' },
          ],
        },
      ],
    },
  ],
} satisfies Theme as Theme;
