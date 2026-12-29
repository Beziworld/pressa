import { t } from '../t';
import { row, selected } from './controls';
import { h } from './dom';
import { joined, partsOf, type Parts } from './when-text';

/** Settings of when and for whom a block is shown. */
export function whenControls(value: string, save: (value: string) => void): HTMLElement[] {
  const now = partsOf(value);
  const change = (part: Partial<Parts>): void => save(joined({ ...now, ...part }));
  const moment = (label: string, name: 'from' | 'until'): HTMLElement => {
    const input = h('input', { type: 'datetime-local', value: now[name] });
    // A half-filled field is empty for the browser, so only a full date or a cleared field counts.
    input.onchange = () => {
      if (!input.validity.badInput) change({ [name]: input.value.slice(0, 16) });
    };
    return row(label, input);
  };
  return [
    selected(t('Dla kogo'), now.who, { '': t('Dla wszystkich'), guests: t('Dla niezalogowanych'), members: t('Dla zalogowanych') }, (who) =>
      change({ who: who ?? '' }),
    ),
    moment(t('Pokazuj od'), 'from'),
    moment(t('Pokazuj do'), 'until'),
    ...(now.from && now.until && now.from >= now.until
      ? [h('p', { className: 'notice bad', role: 'alert' }, t('Koniec jest przed początkiem, więc bloku nikt nie zobaczy.'))]
      : []),
    h('small', {}, t('Czas według strefy witryny. Treść, za którą się płaci, zamknij polem „Kto może czytać”.')),
  ];
}
