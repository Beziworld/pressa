import { keyOf, numbers, sumText, visible, type Input, type Values } from './logic';

/** Makes forms livelier: hides fields that do not apply, counts sums, shows one step at a time and sends without leaving the page. */
interface Setup {
  inputs: Input[];
  words: {
    next: string;
    back: string;
    step: string;
    failed: string;
    sign: string;
    clear: string;
    save?: string;
    saved: string;
    copy: string;
    copied: string;
    mail: string;
    send: string;
    loaded: string;
    gone: string;
  };
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, values: Partial<HTMLElementTagNameMap[K]>): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), values);

/** Adds a place to sign by hand. The typed name stays the answer, so a signature is possible with a keyboard alone. */
function signature(box: HTMLElement, words: Setup['words']): void {
  const drawn = box.querySelector<HTMLInputElement>('input[type=hidden]')!;
  const canvas = make('canvas', { width: 600, height: 200 });
  const help = make('small', { textContent: words.sign });
  const clear = make('button', { type: 'button', className: 'ghost', textContent: words.clear, hidden: true });
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', words.sign);
  box.append(help, canvas, clear);
  const pen = canvas.getContext('2d')!;
  Object.assign(pen, { lineWidth: 3, lineCap: 'round', lineJoin: 'round', strokeStyle: '#14213d', fillStyle: '#14213d' });
  const at = (event: PointerEvent): [number, number] => {
    const place = canvas.getBoundingClientRect();
    return [((event.clientX - place.left) * canvas.width) / place.width, ((event.clientY - place.top) * canvas.height) / place.height];
  };
  let active = false;
  canvas.addEventListener('pointerdown', (event) => {
    active = true;
    canvas.setPointerCapture(event.pointerId);
    pen.beginPath();
    pen.moveTo(...at(event));
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!active) return;
    pen.lineTo(...at(event));
    pen.stroke();
  });
  const stop = (): void => {
    if (!active) return;
    active = false;
    drawn.value = canvas.toDataURL('image/png');
    clear.hidden = false;
  };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
  clear.addEventListener('click', () => {
    pen.clearRect(0, 0, canvas.width, canvas.height);
    drawn.value = '';
    clear.hidden = true;
  });
}

function start(form: HTMLFormElement): void {
  const { inputs, words } = JSON.parse(form.dataset.form!) as Setup;
  const base = document.documentElement.dataset.base ?? '';
  const boxes = inputs.map((_, index) => form.querySelector<HTMLElement>(`[data-input="${index}"]`));
  const read = (): Values => {
    const data = new FormData(form);
    const values: Values = {};
    inputs.forEach((input, index) => {
      const key = keyOf(input);
      values[key] ??= data.getAll(`f${index}`).map((value) => (typeof value === 'string' ? value : value.name));
    });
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
      box.querySelectorAll<HTMLInputElement>('input, select, textarea').forEach((control) => {
        control.disabled = !shown[index];
      });
      const output = box.querySelector('output');
      if (output) output.textContent = sumText(sums[keyOf(inputs[index])], inputs[index].unit, document.documentElement.lang) || '-';
    });
  };
  // Disabled fields are not in the data, and a field may appear because of one that has just appeared.
  const settle = (): void => {
    refresh();
    refresh();
  };
  form.querySelectorAll<HTMLInputElement>('[data-required]').forEach((control) => {
    control.required = true;
  });
  boxes.forEach((box, index) => {
    if (box && inputs[index].type === 'signature') signature(box, words);
  });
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
      steps.forEach((step, at) => {
        step.hidden = at !== index;
      });
      back.hidden = index === 0;
      next.hidden = index === steps.length - 1;
      send.hidden = index !== steps.length - 1;
      place.textContent =
        words.step.replace('{page}', String(index + 1)).replace('{pages}', String(steps.length)) +
        (steps[index].dataset.step ? `: ${steps[index].dataset.step}` : '');
      if (focus) steps[index].querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')?.focus();
    };
    const valid = (): boolean =>
      [...steps[current].querySelectorAll<HTMLInputElement>('input, select, textarea')].every(
        (control) => control.disabled || control.reportValidity(),
      );
    back.addEventListener('click', () => show(current - 1));
    next.addEventListener('click', () => {
      if (valid()) show(current + 1);
    });
    // Enter goes to the next step before the last one sends.
    form.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && current < steps.length - 1 && (event.target as Element).matches('input:not([type=checkbox])')) {
        event.preventDefault();
        next.click();
      }
    });
    show(0, false);
  }

  let draft = '';
  if (words.save) {
    const slug = form.querySelector<HTMLInputElement>('input[name=form]')!.value;
    const ask = async (
      step: string,
      more: Record<string, string> = {},
    ): Promise<{ state: string; text?: string; token?: string; values?: Values }> => {
      const data = step === 'save' ? new FormData(form) : new FormData();
      // Files and signatures stay here, so nothing large travels for no reason.
      for (const [name, value] of [...data]) if (typeof value !== 'string' || name.endsWith('-drawn')) data.delete(name);
      const fixed = Object.fromEntries(
        ['form', 'language', 'stamp', 'check'].map((name) => [
          name,
          form.querySelector<HTMLInputElement>(`input[name=${name}]`)?.value ?? '',
        ]),
      );
      for (const [name, value] of Object.entries({ ...fixed, step, draft, ...more })) data.set(name, value);
      return fetch(`${base}/pressa/forms/draft`, { method: 'POST', body: data })
        .then((response) => response.json())
        .catch(() => ({ state: 'error' }));
    };
    const box = make('div', { className: 'form-saved', hidden: true });
    const note = make('p', {});
    note.setAttribute('role', 'status');
    const save = make('button', { type: 'button', className: 'ghost form-save', textContent: words.save });
    const link = make('input', { type: 'text', readOnly: true, ariaLabel: words.saved });
    const copy = make('button', { type: 'button', className: 'ghost', textContent: words.copy });
    const to = make('input', { type: 'email', autocomplete: 'email' });
    to.setAttribute('form', '');
    const label = make('label', { textContent: words.mail });
    const post = make('button', { type: 'button', className: 'ghost', textContent: words.send });
    label.append(to);
    // These controls are not a part of the answers and never stop the form.
    box.append(note, link, copy, label, post);
    form.append(save, box);
    const show = (text: string, full: boolean): void => {
      box.hidden = false;
      note.textContent = text;
      for (const part of [link, copy, label, post]) part.hidden = !full;
    };
    save.addEventListener('click', async () => {
      save.disabled = true;
      const answer = await ask('save');
      save.disabled = false;
      if (answer.state !== 'ok') {
        show(answer.text ?? words.failed, false);
        return;
      }
      draft = answer.token!;
      link.value = `${location.origin}${location.pathname}#form-${slug}-draft-${draft}`;
      to.value ||= form.querySelector<HTMLInputElement>('.form-field input[type=email]')?.value ?? '';
      show(words.saved, true);
      link.select();
    });
    copy.addEventListener('click', async () => {
      link.select();
      await navigator.clipboard?.writeText(link.value).then(
        () => {
          note.textContent = words.copied;
        },
        () => undefined,
      );
    });
    post.addEventListener('click', async () => {
      if (!to.value || !to.reportValidity()) {
        to.focus();
        return;
      }
      post.disabled = true;
      const answer = await ask('mail', { to: to.value });
      post.disabled = false;
      show(answer.text ?? words.failed, true);
    });
    const opened = location.hash.startsWith(`#form-${slug}-draft-`) ? location.hash.slice(`#form-${slug}-draft-`.length) : '';
    if (opened) {
      draft = opened;
      void ask('read').then(({ state, values }) => {
        form.scrollIntoView({ block: 'start' });
        if (state !== 'ok' || !values) {
          draft = '';
          show(words.gone, false);
          return;
        }
        inputs.forEach((input, index) => {
          const given = values[keyOf(input)];
          if (!given) return;
          form.querySelectorAll<HTMLInputElement>(`[name="f${index}"]`).forEach((control) => {
            if (control.type === 'checkbox') control.checked = given.includes(control.value);
            else if (control.type !== 'file') control.value = given[0] ?? '';
          });
        });
        settle();
        show(words.loaded, false);
      });
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    const say = (state: string, text?: string): void => {
      form.querySelectorAll<HTMLElement>('.form-message').forEach((message) => {
        message.classList.toggle('is-shown', message.id.endsWith(`-${state}`));
      });
      const message = form.querySelector<HTMLElement>(`.form-message[id$="-${state}"]`);
      if (message && text) message.textContent = text;
      message?.scrollIntoView({ block: 'center' });
    };
    send.disabled = true;
    const body = new FormData(form);
    if (draft) body.set('draft', draft);
    try {
      const response = await fetch(base + '/pressa/forms/send', { method: 'POST', body, headers: { Accept: 'application/json' } });
      const answer = (await response.json()) as { state: string; text?: string };
      say(answer.state, answer.text);
      // What was sent is over; after a failure everything stays where it was.
      if (answer.state === 'ok')
        form
          .querySelectorAll<HTMLElement>('[data-step], .form-steps, button, .form-field, .form-check, .form-choices, .form-saved')
          .forEach((part) => {
            part.hidden = true;
          });
    } catch {
      say('error', words.failed);
    }
    send.disabled = false;
  });
}
document.querySelectorAll<HTMLFormElement>('form[data-form]').forEach(start);
