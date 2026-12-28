import { at } from './base';
import { canUsePasskeys, usePasskey } from './passkey';
import { t } from './t';

/** Asks for the password before operations that the screen marks as risky, and then goes on with them. */
const risky = (document.body.dataset.sure ?? '').split(' ').filter(Boolean);
let until = Date.now() + Number(document.body.dataset.sureLeft ?? 0);
/** Leaves time for the request itself. */
const isSure = (): boolean => Date.now() < until - 5000;

async function send(values: Record<string, string>): Promise<string> {
  try {
    const response = await fetch(at('/admin/sure'), {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams(values),
    });
    if (!response.headers.get('content-type')?.includes('json'))
      return t('Sesja wygasła. Zaloguj się w nowej karcie, tekst zostaje tutaj.');
    const data = (await response.json()) as { error?: string; left?: number };
    if (data.left) until = Date.now() + data.left;
    return data.error ?? '';
  } catch {
    return t('Brak połączenia. Spróbuj ponownie.');
  }
}

/** Resolves with true once the password is right, and with false when the person gives up. */
function ask(): Promise<boolean> {
  const dialog = Object.assign(document.createElement('dialog'), { className: 'sure' });
  dialog.setAttribute('aria-labelledby', 'sure-title');
  const form = document.createElement('form');
  form.method = 'dialog';
  const title = Object.assign(document.createElement('h2'), { id: 'sure-title', textContent: t('Potwierdź, że to Ty') });
  const about = Object.assign(document.createElement('p'), {
    className: 'muted',
    textContent: t('Ta operacja dużo zmienia. Po podaniu hasła nie zapytamy o nie przez 15 minut.'),
  });
  const label = Object.assign(document.createElement('label'), {
    className: 'label',
    htmlFor: 'sure-password',
    textContent: t('Twoje hasło'),
  });
  const input = Object.assign(document.createElement('input'), {
    id: 'sure-password',
    type: 'password',
    autocomplete: 'current-password',
    required: true,
  });
  input.setAttribute('aria-describedby', 'sure-error');
  const error = Object.assign(document.createElement('p'), { id: 'sure-error', className: 'danger' });
  error.setAttribute('role', 'alert');
  let done = false;
  const foot = Object.assign(document.createElement('div'), { className: 'form-foot' });
  const confirm = Object.assign(document.createElement('button'), { className: 'primary', textContent: t('Potwierdź') });
  const cancel = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: t('Anuluj') });
  foot.append(confirm, cancel);
  if (document.body.dataset.keys && canUsePasskeys()) {
    const key = Object.assign(document.createElement('button'), { type: 'button', textContent: t('Użyj klucza dostępu') });
    confirm.after(key);
    key.onclick = async () => {
      key.disabled = true;
      const problem = await usePasskey().then(
        (answer) => send({ _action: 'passkey', ...answer }),
        (reason: Error) => reason.message,
      );
      key.disabled = false;
      if (!dialog.open) return;
      if (problem) {
        error.textContent = problem;
        return;
      }
      done = true;
      dialog.close();
    };
  }
  // The company asks in a new tab, and this one goes on when the person comes back.
  if (document.body.dataset.firm)
    foot.append(
      Object.assign(document.createElement('a'), {
        className: 'button',
        href: at(document.body.dataset.firm),
        target: '_blank',
        textContent: t('Potwierdź przez firmę'),
      }),
    );
  const back = async (): Promise<void> => {
    const data = (await fetch(at('/admin/sure'), { headers: { Accept: 'application/json' } }).then(
      (response) => response.json(),
      () => null,
    )) as { left?: number } | null;
    if (!data?.left || !dialog.open) return;
    until = Date.now() + data.left;
    done = true;
    dialog.close();
  };
  if (document.body.dataset.firm) addEventListener('focus', back);
  form.append(title, about, label, input, error, foot);
  dialog.append(form);
  document.body.append(dialog);
  return new Promise((resolve) => {
    cancel.onclick = () => dialog.close();
    dialog.onclose = () => {
      removeEventListener('focus', back);
      dialog.remove();
      resolve(done);
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      event.stopPropagation();
      confirm.disabled = true;
      const problem = await send({ _action: 'confirm', password: input.value });
      confirm.disabled = false;
      if (!dialog.open) return;
      if (!problem) {
        done = true;
        dialog.close();
        return;
      }
      error.textContent = problem;
      input.setAttribute('aria-invalid', 'true');
      input.select();
    };
    dialog.showModal();
    input.focus();
  });
}

if (risky.length)
  document.addEventListener(
    'submit',
    async (event) => {
      const form = event.target as HTMLFormElement;
      const button = event.submitter as HTMLButtonElement | null;
      const address = form.getAttribute('action');
      // Other forms of the frame, such as closing a message, belong to other addresses.
      if (
        form.getAttribute('method')?.toLowerCase() !== 'post' ||
        (address && new URL(address, location.href).pathname !== location.pathname)
      )
        return;
      const named = form.elements.namedItem('_action');
      const action = button?.name === '_action' ? button.value : named instanceof HTMLInputElement ? named.value : 'save';
      if (!risky.includes(action) || isSure()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (await ask()) form.requestSubmit(button);
    },
    true,
  );

document.addEventListener('click', async (event) => {
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-sure]');
  if (!link || isSure()) return;
  event.preventDefault();
  if (await ask()) location.assign(link.href);
});
