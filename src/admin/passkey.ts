import { at } from './base';
import { t } from './t';

type Question = {
  challenge: string;
  host: string;
  name: string;
  user: { id: string; name: string; label: string };
  known: string[];
  algorithms: number[];
};
const bytes = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));
const text = (data: ArrayBuffer | null): string =>
  btoa(String.fromCharCode(...new Uint8Array(data ?? new ArrayBuffer(0))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export const canUsePasskeys = (): boolean => window.isSecureContext && 'PublicKeyCredential' in window;
async function question(step: string): Promise<Question> {
  const response = await fetch(at('/admin/passkey'), { method: 'POST', body: new URLSearchParams({ step }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? t('Brak połączenia. Spróbuj ponownie.'));
  // The device refuses keys of another address, so people learn at once where theirs works.
  if (location.hostname !== data.host) throw new Error(t('Klucz działa tylko pod adresem {host}.', { host: data.host }));
  return data;
}
/** What the device says to people is enough; a window somebody closed is not an error. */
const explain = (error: unknown): Error =>
  error instanceof DOMException
    ? new Error(error.name === 'InvalidStateError' ? t('Ten klucz jest już dodany.') : t('Urządzenie nie potwierdziło klucza.'))
    : (error as Error);

export async function makePasskey(): Promise<Record<string, string>> {
  const asked = await question('add');
  try {
    const made = (await navigator.credentials.create({
      publicKey: {
        challenge: bytes(asked.challenge),
        rp: { id: asked.host, name: asked.name },
        user: { id: bytes(asked.user.id), name: asked.user.name, displayName: asked.user.label },
        pubKeyCredParams: asked.algorithms.map((alg) => ({ type: 'public-key', alg })),
        excludeCredentials: asked.known.map((id) => ({ type: 'public-key', id: bytes(id) })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
        timeout: 120_000,
      },
    })) as PublicKeyCredential;
    const answer = made.response as AuthenticatorAttestationResponse;
    return {
      credential: text(made.rawId),
      client: text(answer.clientDataJSON),
      device: text(answer.getAuthenticatorData()),
      key: text(answer.getPublicKey()),
      algorithm: String(answer.getPublicKeyAlgorithm()),
    };
  } catch (error) {
    throw explain(error);
  }
}
export async function usePasskey(): Promise<Record<string, string>> {
  const asked = await question('use');
  try {
    const found = (await navigator.credentials.get({
      publicKey: { challenge: bytes(asked.challenge), rpId: asked.host, userVerification: 'required', timeout: 120_000 },
    })) as PublicKeyCredential;
    const answer = found.response as AuthenticatorAssertionResponse;
    return {
      credential: text(found.rawId),
      client: text(answer.clientDataJSON),
      device: text(answer.authenticatorData),
      signature: text(answer.signature),
    };
  } catch (error) {
    throw explain(error);
  }
}

/** Forms marked with `data-passkey` ask the device first and then send its answer as hidden fields. */
for (const form of document.querySelectorAll<HTMLFormElement>('form[data-passkey]')) {
  if (!canUsePasskeys()) continue;
  form.hidden = false;
  let ready = false;
  form.addEventListener('submit', async (event) => {
    if (ready) return;
    event.preventDefault();
    const button = event.submitter as HTMLButtonElement;
    const word = form.querySelector<HTMLElement>('[role=alert]')!;
    word.textContent = '';
    button.disabled = true;
    try {
      const values = await (form.dataset.passkey === 'add' ? makePasskey() : usePasskey());
      for (const [name, value] of Object.entries(values)) {
        form.querySelector(`input[name=${name}]`)?.remove();
        form.append(Object.assign(document.createElement('input'), { type: 'hidden', name, value }));
      }
      ready = true;
      button.disabled = false;
      form.requestSubmit(button);
    } catch (error) {
      word.textContent = (error as Error).message;
      button.disabled = false;
    }
  });
}
