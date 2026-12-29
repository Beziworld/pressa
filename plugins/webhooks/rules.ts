import type { Field } from '@/core/fields';
import type { EventName } from '@/core/happenings';
import { option } from '@/core/options';
import { contentTypes } from '@/core/types';
import { slugify } from '@/core/util';
import { ORDER_STATUS } from '../shop/orders';

/** What somebody wants to hear about within the chosen events. Everything left empty lets everything through. */
export interface Rules {
  only_types?: string[];
  only_forms?: string[];
  only_status?: string[];
  least?: number | null;
}
interface Listed {
  title: string;
  slug?: string;
  inputs?: { label: string; type: string }[];
}
export const formsOfSite = (): Listed[] => option<{ forms?: Listed[] }>('plugin_forms', {}).forms ?? [];
/** Forms by their identifiers, which stay the same when a title changes. */
export const formNames = (): Record<string, string> => {
  const list = formsOfSite().map((form) => [slugify(form.slug || form.title), form.title]);
  return Object.fromEntries(list.length ? list : [['kontakt', 'Kontakt']]);
};
function posts(): EventName[] {
  return ['post.published', 'post.updated', 'post.removed'];
}
function money(): EventName[] {
  return ['order.created', 'order.status', 'order.refunded', 'gift.paid'];
}

/**
 * Fields that narrow the events down, for every row of a list with a field `events`. Plugins call it
 * while they are still being loaded, so it touches nothing of other modules until a form is shown.
 */
export function ruleFields(): Field[] {
  return [
    {
      name: 'only_types',
      label: 'Tylko te rodzaje treści',
      type: 'checkbox',
      get options() {
        return Object.fromEntries(contentTypes().map((type) => [type.name, type.label]));
      },
      when: { field: 'events', is: posts() },
      help: 'Bez wyboru: wszystkie.',
    },
    {
      name: 'only_forms',
      label: 'Tylko te formularze',
      type: 'checkbox',
      get options() {
        return formNames();
      },
      when: { field: 'events', is: ['form.sent'] },
      help: 'Bez wyboru: wszystkie.',
    },
    {
      name: 'only_status',
      label: 'Tylko te stany zamówienia',
      type: 'checkbox',
      get options() {
        return ORDER_STATUS;
      },
      when: { field: 'events', is: ['order.status'] },
      help: 'Bez wyboru: wszystkie.',
    },
    {
      name: 'least',
      label: 'Tylko od kwoty',
      type: 'number',
      min: 0,
      step: 0.01,
      when: { field: 'events', is: money() },
      help: 'Dotyczy zamówień i darowizn. Puste: każda kwota.',
    },
  ];
}
export function passes(rules: Rules, event: EventName, data: Record<string, any>): boolean {
  const among = (list: string[] | undefined, value: unknown): boolean => !list?.length || list.includes(String(value ?? ''));
  if (posts().includes(event)) return among(rules.only_types, data.type);
  if (event === 'form.sent') return among(rules.only_forms, data.form_id || slugify(String(data.form ?? '')));
  if (event === 'order.status' && !among(rules.only_status, data.status)) return false;
  return !money().includes(event) || !rules.least || Number(data.total ?? data.amount) >= rules.least;
}
