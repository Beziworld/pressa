import { t } from '@/core/i18n';
import type { Check } from '@/core/seo/analysis';
import { accessTexts } from './access-texts';

/** Names of the kinds of obstacles, for lists. */
const NAMES: Record<string, () => string> = {
  'a11y-heading-skip': () => t('Pominięte poziomy nagłówków'),
  'a11y-heading-empty': () => t('Puste nagłówki'),
  'a11y-heading-fake': () => t('Udawane nagłówki'),
  'a11y-alt-none': () => t('Obrazy bez opisu'),
  'a11y-alt-file': () => t('Nazwy plików zamiast opisów'),
  'a11y-alt-long': () => t('Za długie opisy'),
  'a11y-link-empty': () => t('Puste odnośniki'),
  'a11y-link-vague': () => t('Niejasne odnośniki'),
  'a11y-link-address': () => t('Adresy zamiast nazw'),
  'a11y-link-same': () => t('Te same nazwy odnośników'),
  'a11y-table-head': () => t('Tabele bez nagłówków'),
  'a11y-film-captions': () => t('Filmy bez napisów'),
  'a11y-transcript': () => t('Nagrania bez transkrypcji'),
  'a11y-capitals': () => t('Wielkie litery'),
};
export const describeAccess = ({ id, values = {} }: Check, short = false): string =>
  ((short ? NAMES : accessTexts(t))[id]?.() ?? id).replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  );
