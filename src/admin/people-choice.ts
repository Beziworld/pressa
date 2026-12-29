import { t } from './t';

/** From this many people a list is hard to look through. */
const MANY = 15;
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/gi, 'l').toLowerCase();

/**
 * Adds a search field to long lists of people. The list itself stays an ordinary one, so the form,
 * the keyboard and screen readers work with it as before.
 */
export function searchPeople(root: ParentNode = document): void {
  root.querySelectorAll<HTMLSelectElement>('select[data-people]').forEach((select) => {
    const all = [...select.options];
    if (all.length < MANY || select.parentElement?.classList.contains('people-choice')) return;
    const box = document.createElement('span');
    box.className = 'people-choice';
    const input = Object.assign(document.createElement('input'), {
      type: 'search',
      placeholder: t('Szukaj osoby'),
      autocomplete: 'off',
    });
    input.setAttribute('aria-label', t('Szukaj osoby'));
    select.before(box);
    box.append(input, select);
    const filter = (): void => {
      const wanted = plain(input.value.trim());
      const chosen = select.selectedOptions[0];
      const fitting = all.filter((option) => !wanted || (option.value && plain(option.text).includes(wanted)));
      // The present choice stays on the list, or searching alone would change it.
      select.replaceChildren(...(chosen && !fitting.includes(chosen) ? [chosen, ...fitting] : fitting));
      if (chosen) select.value = chosen.value;
    };
    // Searching is not a change of the form.
    for (const name of ['input', 'change'])
      input.addEventListener(name, (event) => {
        event.stopPropagation();
        filter();
      });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const wanted = input.value.trim();
      const first = [...select.options].find((option) => option.value && plain(option.text).includes(plain(wanted)));
      if (!wanted || !first) return;
      select.value = first.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      select.focus();
    });
  });
}
searchPeople();
