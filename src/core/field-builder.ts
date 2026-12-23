import { FIELD_LABELS, type Field, type FieldType, type LocationRule } from './fields.ts';
import { roles } from './roles.ts';
import { contentTypes, taxonomies } from './types.ts';
import { slugify } from './util.ts';

const NESTED: FieldType[] = ['group', 'repeater'];
const NUMERIC: FieldType[] = ['number', 'range'];
const CHOICE: FieldType[] = ['select', 'radio', 'checkbox'];
const labels = ({ secret: _, ...types }: Record<string, string>, nested: boolean) => (nested ? types : Object.fromEntries(Object.entries(types).filter(([type]) => ![...NESTED, 'flexible'].includes(type as FieldType))));

/** Form that describes a field; nested fields are offered down to the given depth. */
export function builderFields(depth = 2): Field[] {
  const nested: Field[] = depth > 0 ? [
    { name: 'fields', label: 'Pola w środku', type: 'repeater', button: 'Dodaj pole', fields: builderFields(depth - 1), when: { field: 'type', is: NESTED } },
    { name: 'layouts', label: 'Układy', type: 'repeater', button: 'Dodaj układ', when: { field: 'type', is: ['flexible'] }, fields: [
      { name: 'label', label: 'Nazwa układu', type: 'text' }, { name: 'name', label: 'Nazwa techniczna', type: 'text', placeholder: 'z nazwy' },
      { name: 'fields', label: 'Pola układu', type: 'repeater', button: 'Dodaj pole', fields: builderFields(0) },
    ] },
  ] : [];
  return [
    { name: 'label', label: 'Etykieta', type: 'text' },
    { name: 'name', label: 'Nazwa techniczna', type: 'text', placeholder: 'z etykiety', help: 'Tą nazwą odczytasz wartość w szablonie. Nie zmieniaj jej, gdy pole ma już dane.' },
    { name: 'type', label: 'Rodzaj', type: 'select', required: true, default: 'text', options: labels(FIELD_LABELS, depth > 0) },
    { name: 'help', label: 'Podpowiedź', type: 'text' }, { name: 'video', label: 'Film z instrukcją', type: 'url', help: 'Adres z YouTube, Vimeo albo pliku MP4 z biblioteki. Pokażemy go przy polu.' },
    ...(depth === 2 ? [{ name: 'roles', label: 'Kto może zmieniać', type: 'checkbox', options: Object.fromEntries(Object.entries(roles()).filter(([key]) => key !== 'administrator').map(([key, role]) => [key, role.label])), help: 'Puste: każdy, kto edytuje tę treść. Administrator może zawsze.' } satisfies Field] : []),
    { name: 'required', label: 'Wymagane do publikacji', type: 'toggle' },
    { name: 'default', label: 'Wartość domyślna', type: 'text', when: { field: 'type', is: ['text', 'textarea', 'number', 'range', 'select', 'radio', 'color'] } },
    { name: 'options', label: 'Opcje', type: 'textarea', help: 'Jedna w wierszu, w postaci wartosc : Etykieta.', when: { field: 'type', is: CHOICE } },
    { name: 'min', label: 'Minimum', type: 'number', when: { field: 'type', is: NUMERIC } },
    { name: 'max', label: 'Maksimum', type: 'number', when: { field: 'type', is: [...NUMERIC, 'repeater'] } },
    { name: 'step', label: 'Krok', type: 'text', when: { field: 'type', is: NUMERIC } },
    { name: 'postType', label: 'Tylko typ treści', type: 'select', options: Object.fromEntries(contentTypes().map((type) => [type.name, type.label])), when: { field: 'type', is: ['post', 'relationship'] } },
    { name: 'taxonomy', label: 'Tylko taksonomia', type: 'select', options: Object.fromEntries(taxonomies().map((item) => [item.name, item.label])), when: { field: 'type', is: ['term'] } },
    { name: 'button', label: 'Tekst przycisku dodawania', type: 'text', when: { field: 'type', is: ['repeater'] } },
    { name: 'when_field', label: 'Pokaż tylko, gdy pole', type: 'text', help: 'Nazwa techniczna innego pola z tego samego poziomu.' },
    { name: 'when_is', label: 'ma wartość', type: 'text', help: 'Kilka wartości oddziel przecinkami. Dla „Tak / nie” wpisz 1.' },
    ...nested,
  ];
}

const technical = (value: string): string => slugify(value).replace(/-/g, '_').slice(0, 60);
/** Turns the submitted form into a field definition. */
export function buildFields(rows: Record<string, any>[]): Field[] {
  const used = new Set<string>();
  return rows.filter((row) => row.label || row.name).map((row) => {
    const type = row.type as FieldType;
    let name = technical(row.name || row.label) || 'pole';
    for (let suffix = 2; used.has(name); suffix++) name = `${technical(row.name || row.label)}_${suffix}`;
    used.add(name);
    const field: Field = { name, label: row.label || name, type };
    for (const key of ['help', 'postType', 'taxonomy', 'button'] as const) if (row[key]) field[key] = row[key];
    if (row.video) field.video = row.video;
    if (Array.isArray(row.roles) && row.roles.length) field.roles = row.roles;
    if (row.required) field.required = true;
    if (row.default !== '' && row.default !== undefined) field.default = NUMERIC.includes(type) ? Number(row.default) || 0 : row.default;
    for (const key of ['min', 'max'] as const) if (typeof row[key] === 'number') field[key] = row[key];
    if (Number(row.step) > 0) field.step = Number(row.step);
    if (CHOICE.includes(type)) field.options = Object.fromEntries(String(row.options ?? '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => { const [key, ...rest] = line.split(':'); return [key.trim(), rest.join(':').trim() || key.trim()]; }));
    if (row.when_field && row.when_is !== '') field.when = { field: technical(row.when_field), is: String(row.when_is).split(',').map((item) => item.trim()) };
    if (NESTED.includes(type)) field.fields = buildFields(row.fields ?? []);
    if (type === 'flexible') field.layouts = (row.layouts ?? []).filter((item: any) => item.label || item.name).map((item: any) => ({ name: technical(item.name || item.label), label: item.label || item.name, fields: buildFields(item.fields ?? []) }));
    return field;
  });
}
/** The reverse of `buildFields`, for editing. */
export const describeFields = (fields: Field[]): Record<string, any>[] => fields.map((field) => ({
  ...field, options: Object.entries(field.options ?? {}).map(([key, label]) => `${key} : ${label}`).join('\n'), when_field: field.when?.field, when_is: field.when?.is.join(', '),
  fields: describeFields(field.fields ?? []), layouts: (field.layouts ?? []).map((layout) => ({ ...layout, fields: describeFields(layout.fields) })),
}));

export const locationFields = (templates: Record<string, string>): Field[] => [{ name: 'location', label: 'Pokaż grupę, gdy', type: 'repeater', button: 'Dodaj warunek „lub”', help: 'Wystarczy, że jeden z warunków jest spełniony. „Oraz” zawęża warunek.', fields: [
  { name: 'type', label: 'Typ treści', type: 'select', options: Object.fromEntries(contentTypes().map((type) => [type.name, type.label])) },
  { name: 'template', label: 'Oraz szablon strony', type: 'select', options: templates },
  { name: 'page', label: 'Oraz konkretna treść', type: 'post' },
] }];
export const buildLocation = (rows: Record<string, any>[]): LocationRule[][] => rows.map((row) => (['type', 'template', 'page'] as const).filter((param) => row[param]).map((param) => ({ param, operator: '==' as const, value: String(row[param]) }))).filter((rules) => rules.length);
export const describeLocation = (location: LocationRule[][]): Record<string, any>[] => location.map((rules) => Object.fromEntries(rules.map((rule) => [rule.param, rule.value])));
