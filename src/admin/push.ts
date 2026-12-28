import { at } from './base';
import { t } from './t';

/** Notifications of the panel on this device, and the button that installs the panel like an application. */
export async function startPush(box: HTMLElement): Promise<void> {
  const button = box.querySelector<HTMLButtonElement>('[data-push-on]')!;
  const said = box.querySelector<HTMLElement>('[role=status]')!;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    button.disabled = true;
    // On an iPhone notifications work only after the panel stands on the home screen.
    said.textContent = /iPhone|iPad/.test(navigator.userAgent)
      ? t('Na iPhonie najpierw dodaj panel do ekranu początkowego: Udostępnij, Do ekranu początkowego. Potem otwórz go stamtąd.')
      : t('Ta przeglądarka nie obsługuje powiadomień.');
    return;
  }
  const worker = await navigator.serviceWorker.ready;
  const show = async (): Promise<PushSubscription | null> => {
    const present = await worker.pushManager.getSubscription();
    button.textContent = present ? t('Wyślij próbne powiadomienie') : t('Włącz na tym urządzeniu');
    return present;
  };
  const send = async (values: Record<string, string>): Promise<string> => {
    const body = new FormData();
    for (const [name, value] of Object.entries(values)) body.set(name, value);
    const response = await fetch(at('/admin/api/push'), { method: 'POST', body });
    const result = (await response.json()) as { text?: string; error?: string };
    return result.text ?? result.error ?? '';
  };
  await show();
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      if (await worker.pushManager.getSubscription()) said.textContent = await send({ do: 'try' });
      else if ((await Notification.requestPermission()) !== 'granted')
        said.textContent = t('Przeglądarka blokuje powiadomienia z tej witryny. Zmienisz to przy adresie strony, w ustawieniach witryny.');
      else {
        const key = Uint8Array.from(atob(box.dataset.push!.replace(/-/g, '+').replace(/_/g, '/')), (sign) => sign.charCodeAt(0));
        const made = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        const agent = navigator.userAgent;
        const name = `${/Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : 'Safari'}, ${/Android/.test(agent) ? 'Android' : /iPhone|iPad/.test(agent) ? 'iOS' : /Windows/.test(agent) ? 'Windows' : /Mac/.test(agent) ? 'macOS' : 'Linux'}`;
        said.textContent = await send({ do: 'add', device: JSON.stringify(made), name });
      }
    } catch {
      said.textContent = t('Nie udało się włączyć powiadomień. Spróbuj ponownie.');
    }
    await show();
    button.disabled = false;
  });
}
let offer: (Event & { prompt: () => Promise<void> }) | null = null;
addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  offer = event as typeof offer;
  document.querySelectorAll<HTMLElement>('[data-install]').forEach((button) => {
    button.hidden = false;
  });
});
document.addEventListener('click', (event) => {
  if ((event.target as Element).closest('[data-install]')) void offer?.prompt();
});
