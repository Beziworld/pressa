import { keyOf, numbers, sumText, visible, type Input, type Values } from './logic';

/** Makes forms livelier: hides fields that do not apply, counts sums, shows one step at a time and sends without leaving the page. */
interface Setup { inputs: Input[]; words: { next: string; back: string; step: string; failed: string } }

function start(form: HTMLFormElement): void {
  const { inputs, words } = JSON.parse(form.dataset.form!) as Setup;
  const base = document.documentElement.dataset.base ?? '';
  const boxes = inputs.map((_, index) => form.querySelector<HTMLElement>(`[data-input="${index}"]`));
  const read = (): Values => {
    const data = new FormData(form);
    const values: Values = {};
    inputs.forEach((input, index) => { const key = keyOf(input); values[key] ??= data.getAll(`f${index}`).map((value) => (typeof value === 'string' ? value : value.name)); });
    return values;
  };
  const refresh = (): void => {
    const values = read();
    const shown = visible(inputs, values);
    const sums = numbers(inputs, values, shown);
    boxes.forEach((box, index) => {
      if (!box) return;
      box.hidden = !shown[index];
      // A hidden field must not stop the form because it is required.
      box.querySelectorAll<HTMLInputElement>('input, select, textarea').forEach((control) => { control.disabled = !shown[index]; });
      const output = box.querySelector('output');
      if (output) output.textContent = sumText(sums[keyOf(inputs[index])], inputs[index].unit, document.documentElement.lang) || '-';
    });
  };
  // Disabled fields are not in the data, and a field may appear because of one that has just appeared.
  const settle = (): void => { refresh(); refresh(); };
  form.querySelectorAll<HTMLInputElement>('[data-required]').forEach((control) => { control.required = true; });
  form.addEventListener('input', settle);
  form.addEventListener('change', settle);
  settle();

  const steps = [...form.querySelectorAll<HTMLElement>('[data-step]')];
  const send = form.querySelector<HTMLButtonElement>('button[data-send]')!;
  let current = 0;
  if (steps.length > 1) {
    const place = Object.assign(document.createElement('p'), { className: 'form-steps' });
    place.setAttribute('role', 'status');
    steps[0].before(place);
    const back = Object.assign(document.createElement('button'), { type: 'button', className: 'ghost', textContent: words.back });
    const next = Object.assign(document.createElement('button'), { type: 'button', textContent: words.next });
    send.before(back, next);
    const show = (index: number, focus = true): void => {
      current = index;
      steps.forEach((step, at) => { step.hidden = at !== index; });
      back.hidden = index === 0;
      next.hidden = index === steps.length - 1;
      send.hidden = index !== steps.length - 1;
      place.textContent = words.step.replace('{page}', String(index + 1)).replace('{pages}', String(steps.length)) + (steps[index].dataset.step ? `: ${steps[index].dataset.step}` : '');
      if (focus) steps[index].querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')?.focus();
    };
    const valid = (): boolean => [...steps[current].querySelectorAll<HTMLInputElement>('input, select, textarea')].every((control) => control.disabled || control.reportValidity());
    back.addEventListener('click', () => show(current - 1));
    next.addEventListener('click', () => { if (valid()) show(current + 1); });
    // Enter goes to the next step before the last one sends.
    form.addEventListener('keydown', (event) => { if (event.key === 'Enter' && current < steps.length - 1 && (event.target as Element).matches('input:not([type=checkbox])')) { event.preventDefault(); next.click(); } });
    show(0, false);
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    const say = (state: string, text?: string): void => {
      form.querySelectorAll<HTMLElement>('.form-message').forEach((message) => { message.classList.toggle('is-shown', message.id.endsWith(`-${state}`)); });
      const message = form.querySelector<HTMLElement>(`.form-message[id$="-${state}"]`);
      if (message && text) message.textContent = text;
      message?.scrollIntoView({ block: 'center' });
    };
    send.disabled = true;
    try {
      const response = await fetch(base + '/pressa/forms/send', { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } });
      const answer = (await response.json()) as { state: string; text?: string };
      say(answer.state, answer.text);
      // What was sent is over; after a failure everything stays where it was.
      if (answer.state === 'ok') form.querySelectorAll<HTMLElement>('[data-step], .form-steps, button, .form-field, .form-check, .form-choices').forEach((part) => { part.hidden = true; });
    } catch {
      say('error', words.failed);
    }
    send.disabled = false;
  });
}
document.querySelectorAll<HTMLFormElement>('form[data-form]').forEach(start);
