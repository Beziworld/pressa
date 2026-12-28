import type { Field } from '@/core/fields';

/** Settings for the part with contact details, shared by themes of places that people visit. */
export const factFields: Field[] = [
  { name: 'phone', label: 'Telefon', type: 'text' },
  { name: 'address', label: 'Adres', type: 'text' },
  {
    name: 'hours',
    label: 'Godziny otwarcia',
    type: 'repeater',
    button: 'Dodaj dni',
    max: 10,
    fields: [
      { name: 'days', label: 'Dni', type: 'text', placeholder: 'Poniedziałek - piątek' },
      { name: 'time', label: 'Godziny', type: 'text', placeholder: '9:00 - 17:00' },
    ],
  },
];
