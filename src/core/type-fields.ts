import { fieldGroups, type Field } from './fields.ts';
import { isActive, postBoxes } from './plugins.ts';

/** Every field entries of a type may have, whatever their template: for lists, tables of the panel and imports. */
export async function typeFields(type: string): Promise<Field[]> {
  const groups = isActive('fields')
    ? (await fieldGroups(true)).filter((group) =>
        group.location.some(
          (rules) =>
            rules.length > 0 &&
            rules.every((rule) => rule.param !== 'type' || (rule.value === type) === (rule.operator === '==')) &&
            rules.some((rule) => rule.param === 'type'),
        ),
      )
    : [];
  const seen = new Set<string>();
  return [...groups, ...postBoxes(type, '')]
    .flatMap((box) => box.fields)
    .filter((field) => !['tab', 'message'].includes(field.type) && !seen.has(field.name) && !!seen.add(field.name));
}
/** Fields by a path such as `adres.miasto`, with labels joined the same way. */
export const flatFields = (fields: Field[], before = '', label = ''): { path: string; label: string; field: Field }[] =>
  fields.flatMap((field) =>
    field.type === 'group'
      ? flatFields(field.fields ?? [], `${before}${field.name}.`, `${label}${field.label}, `)
      : [{ path: `${before}${field.name}`, label: `${label}${field.label}`, field }],
  );
export const valueAt = (values: Record<string, any>, path: string): any =>
  path.split('.').reduce<any>((value, key) => value?.[key], values);
