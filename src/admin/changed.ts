import { t } from './t';

/** Whether a value typed in a form is another than the start of its field; colours may differ in the size of letters. */
export const differs = (now: string | boolean, start: unknown): boolean =>
  typeof now === 'boolean'
    ? now !== !!start
    : now.trim().toLowerCase() !==
      String(start ?? '')
        .trim()
        .toLowerCase();

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
/**
 * Marks settings that differ from the start given by the theme and lets every one of them go back.
 * A closed section says how many of its settings differ, so nobody has to open them all.
 */
export function watchStarts(form: HTMLFormElement): void {
  const fields = [...form.querySelectorAll<HTMLElement>('[data-start]')].flatMap((box) => {
    const control = box.querySelector<Control>('[name]:not([type=hidden])');
    return control ? [{ box, control, start: JSON.parse(box.dataset.start!) as unknown }] : [];
  });
  const valueOf = (control: Control): string | boolean =>
    control instanceof HTMLInputElement && control.type === 'checkbox' ? control.checked : control.value;
  const draw = (): void => {
    const counts = new Map<Element, number>();
    for (const { box, control, start } of fields) {
      const changed = differs(valueOf(control), start);
      const button = box.querySelector(':scope > .changed-here');
      const fold = box.closest('.fold');
      if (changed && fold) counts.set(fold, (counts.get(fold) ?? 0) + 1);
      if (!changed) button?.remove();
      else if (!button) {
        const label = box.querySelector('.label, .toggle span')?.textContent?.trim() ?? '';
        const back = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'changed-here',
          textContent: t('Zmienione tutaj. Przywróć'),
        });
        back.setAttribute('aria-label', t('Zmienione tutaj: {label}. Przywróć ustawienie początkowe', { label }));
        back.addEventListener('click', () => {
          if (control instanceof HTMLInputElement && control.type === 'checkbox') control.checked = !!start;
          else control.value = String(start ?? '');
          control.focus();
          // The preview, the picker of a colour and the note about unsaved changes all listen to this.
          control.dispatchEvent(new Event('input', { bubbles: true }));
          control.dispatchEvent(new Event('change', { bubbles: true }));
        });
        (box.querySelector(':scope > .label') ?? box.lastElementChild)!.after(back);
      }
    }
    for (const fold of form.querySelectorAll('.fold')) {
      const summary = fold.querySelector('summary')!;
      const count = counts.get(fold) ?? 0;
      let badge = summary.querySelector<HTMLElement>('.changed-count');
      if (!count) badge?.remove();
      else {
        if (!badge) {
          badge = Object.assign(document.createElement('span'), { className: 'changed-count' });
          summary.append(badge);
        }
        badge.textContent = t('zmienione: {count}', { count });
      }
    }
  };
  form.addEventListener('input', draw);
  form.addEventListener('change', draw);
  draw();
}
