import {
  constants,
  createCipheriv,
  createHash,
  createPrivateKey,
  publicEncrypt,
  randomBytes,
  sign as signWith,
  X509Certificate,
  type KeyObject,
} from 'node:crypto';
import { all, now, run } from '@/core/db';
import { secret } from '@/core/fields';
import { mainLanguage, t } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { today } from './catalog';
import { findInvoice, hydrateInvoice, mailInvoice, mailOffline, sellerOf, verifyUrl, type Invoice } from './invoices';

type Settings = Record<string, any>;
const HOSTS: Record<string, string> = {
  test: 'https://api-test.ksef.mf.gov.pl/v2',
  demo: 'https://api-demo.ksef.mf.gov.pl/v2',
  prod: 'https://api.ksef.mf.gov.pl/v2',
};
/** KSeF answered and will say the same next time, unlike a broken connection. */
export class KsefError extends Error {
  readonly code: number;
  constructor(message: string, code = 0) {
    super(message);
    this.code = code;
  }
}
const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function call(
  env: string,
  path: string,
  { method = 'GET', body, token, xml }: { method?: string; body?: unknown; token?: string; xml?: string } = {},
): Promise<Response> {
  const response = await fetch(`${HOSTS[env]}${path}`, {
    method,
    headers: {
      accept: 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(xml ? { 'content-type': 'application/xml' } : body ? { 'content-type': 'application/json' } : {}),
    },
    body: xml ?? (body ? JSON.stringify(body) : undefined),
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  });
  if (response.ok) return response;
  const text = await response.text();
  let said = '';
  let code = 0;
  try {
    const answer = JSON.parse(text);
    const list: any[] = answer.exception?.exceptionDetailList ?? answer.errors ?? [];
    code = Number(list[0]?.exceptionCode ?? list[0]?.code) || 0;
    said =
      list
        .map((one) => [one.exceptionDescription ?? one.description ?? one.message, ...(one.details ?? [])].filter(Boolean).join(': '))
        .join('; ') ||
      answer.detail ||
      answer.title ||
      '';
  } catch {
    /* The answer is not JSON, so only the status says something. */
  }
  // Too many questions and faults of the system pass; other refusals do not.
  if (response.status === 429 || response.status >= 500) throw new Error(`KSeF: HTTP ${response.status}${said ? `, ${said}` : ''}`);
  throw new KsefError(`KSeF: ${said || `HTTP ${response.status}`}`.slice(0, 1000), code || response.status);
}
const ask = async <T>(...input: Parameters<typeof call>): Promise<T> => (await call(...input)).json() as Promise<T>;

/** Encrypts for the Ministry with the newest key that is valid for the purpose. */
async function encryptFor(env: string, usage: string, data: Buffer): Promise<{ value: string; publicKeyId: string }> {
  const at = Date.now();
  const [key] = (
    await ask<{ certificate: string; publicKeyId: string; validFrom: string; validTo: string; usage: string[] }[]>(
      env,
      '/security/public-key-certificates',
    )
  )
    .filter((one) => one.usage.includes(usage) && Date.parse(one.validFrom) <= at && Date.parse(one.validTo) > at)
    .sort((a, b) => Date.parse(b.validFrom) - Date.parse(a.validFrom));
  if (!key) throw new Error(`KSeF: no public key for ${usage}`);
  const { publicKey } = new X509Certificate(Buffer.from(key.certificate, 'base64'));
  return {
    value: publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, data).toString('base64'),
    publicKeyId: key.publicKeyId,
  };
}

/** Content of a PEM file, also when a form field has taken its line breaks away. */
function pemBody(text: string, kind: RegExp): { type: string; der: Buffer } | null {
  const found = new RegExp(`-----BEGIN (${kind.source})-----([\\s\\S]+?)-----END \\1-----`).exec(text);
  return found ? { type: found[1], der: Buffer.from(found[2].replace(/\s/g, ''), 'base64') } : null;
}
/** `ksef_offline` is the other certificate, which only marks invoices handed over before KSeF has them. */
export function readCertificate(
  settings: Settings,
  name: 'ksef' | 'ksef_offline' = 'ksef',
): { certificate: X509Certificate; key: KeyObject } {
  const cert = pemBody(String(settings[`${name}_cert`] ?? ''), /CERTIFICATE/);
  const own = pemBody(secret(settings[`${name}_key`]), /ENCRYPTED PRIVATE KEY|PRIVATE KEY/);
  if (!cert || !own) throw new KsefError(t('Wklej certyfikat KSeF i jego klucz razem z wierszami BEGIN i END.'));
  let pair: { certificate: X509Certificate; key: KeyObject };
  try {
    pair = {
      certificate: new X509Certificate(cert.der),
      key: createPrivateKey({ key: own.der, format: 'der', type: 'pkcs8', passphrase: secret(settings[`${name}_password`]) || undefined }),
    };
  } catch {
    throw new KsefError(t('Nie można otworzyć klucza certyfikatu KSeF. Sprawdź hasło.'));
  }
  if (!pair.certificate.checkPrivateKey(pair.key)) throw new KsefError(t('Ten klucz nie pasuje do certyfikatu KSeF.'));
  if (Date.parse(pair.certificate.validTo) < Date.now()) throw new KsefError(t('Certyfikat KSeF stracił ważność.'));
  return pair;
}
/**
 * Whether the buyer may get an invoice that has no number yet. It happens only after sending has failed
 * and with a certificate for it, because such a picture must carry both codes and be declared as offline.
 */
export function isOffline(invoice: Invoice): boolean {
  if (invoice.ksef_number || !['waiting', 'sending', 'sent'].includes(invoice.ksef_status)) return false;
  const settings = option<Settings>('plugin_shop', {});
  if (!settings.ksef_offline_cert) return false;
  return !!invoice.data.handed || (invoice.ksef_status === 'waiting' && invoice.ksef_tries > 0);
}
/** The second code of an offline invoice: it proves who issued it before KSeF knows the invoice. */
export function certificateUrl(invoice: Invoice): string {
  const { certificate, key } = readCertificate(option<Settings>('plugin_shop', {}), 'ksef_offline');
  const nip = invoice.data.seller.nip;
  const path = `${new URL(verifyUrl(invoice)).host}/certificate/Nip/${nip}/${nip}/${certificate.serialNumber}/${invoice.hash}`;
  const signature = signWith(
    'sha256',
    Buffer.from(path),
    key.asymmetricKeyType === 'ec'
      ? { key, dsaEncoding: 'ieee-p1363' }
      : { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST },
  );
  return `https://${path}/${signature.toString('base64url')}`;
}
/** Writes down that the picture without a number has left, so KSeF hears that the invoice was issued offline. */
export async function handOver(invoice: Invoice): Promise<boolean> {
  if (invoice.data.handed) return true;
  const data = { ...invoice.data, handed: now() };
  return !!(
    await run(
      "UPDATE {shop_invoices} SET data = ? WHERE id = ? AND ksef_status = 'waiting' AND ksef_number = ''",
      JSON.stringify(data),
      invoice.id,
    )
  ).changes;
}
/** Days to the end of the certificates in use, the shortest first. */
export function certificateDays(settings: Settings): { name: string; days: number }[] {
  if (!(String(settings.ksef) in HOSTS)) return [];
  return [
    ...(settings.ksef_by === 'certificate' ? [{ name: t('do logowania'), text: settings.ksef_cert }] : []),
    { name: t('do faktur offline'), text: settings.ksef_offline_cert },
  ]
    .flatMap(({ name, text }) => {
      const found = pemBody(String(text ?? ''), /CERTIFICATE/);
      if (!found) return [];
      try {
        return [{ name, days: Math.floor((Date.parse(new X509Certificate(found.der).validTo) - Date.now()) / 864e5) }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.days - b.days);
}
const LAST_OLD = '2027-11-30';
/**
 * Days to the day a token may stop working, which is an estimate: KSeF does not say when a token was made,
 * so the day it was put into the settings stands for it. Without that day it comes from before 2027.
 */
export function tokenDays(settings: Settings, saved: string): number | null {
  if (!(String(settings.ksef) in HOSTS) || settings.ksef_by === 'certificate' || !settings.ksef_token) return null;
  // Until the end of September 2027 the token may be of the old kind, good for 90 days. Later ones last a year at most.
  const end = saved < '2027-01-01' ? Date.parse(LAST_OLD) : Date.parse(saved) + (saved <= '2027-09-30' ? 90 : 365) * 864e5;
  return Math.round((end - Date.parse(today())) / 864e5);
}
const DS = 'http://www.w3.org/2000/09/xmldsig#';
const XADES = 'http://uri.etsi.org/01903/v1.3.2#';
const SHA = 'http://www.w3.org/2001/04/xmlenc#sha256';
const C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';
const sha = (data: string | Buffer): string => createHash('sha256').update(data).digest('base64');
const xmlText = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/**
 * Signs the request to sign in with an enveloped XAdES signature. Every part is written in its
 * canonical form from the start (no spaces, full closing tags, namespaces where exclusive
 * canonicalization puts them), so what is hashed here is what the receiver works out.
 */
export function signedRequest(
  challenge: string,
  nip: string,
  { certificate, key }: { certificate: X509Certificate; key: KeyObject },
  at = new Date(),
): string {
  const open = '<AuthTokenRequest xmlns="http://ksef.mf.gov.pl/auth/token/2.0">';
  const inside = `<Challenge>${xmlText(challenge)}</Challenge><ContextIdentifier><Nip>${nip}</Nip></ContextIdentifier><SubjectIdentifierType>certificateSubject</SubjectIdentifierType>`;
  const ds = ` xmlns:ds="${DS}"`;
  // The issuer in the order RFC 2253 asks for, the most precise part first.
  const issuer = certificate.issuer.split('\n').reverse().join(',');
  const digest = (space: string, value: string): string =>
    `<ds:DigestMethod${space} Algorithm="${SHA}"></ds:DigestMethod><ds:DigestValue${space}>${value}</ds:DigestValue>`;
  const properties = (root: string, space: string): string =>
    `<xades:SignedProperties${root} Id="SignedProperties"><xades:SignedSignatureProperties><xades:SigningTime>${at.toISOString().slice(0, 19)}Z</xades:SigningTime><xades:SigningCertificate><xades:Cert><xades:CertDigest>${digest(space, sha(certificate.raw))}</xades:CertDigest><xades:IssuerSerial><ds:X509IssuerName${space}>${xmlText(issuer)}</ds:X509IssuerName><ds:X509SerialNumber${space}>${BigInt(`0x${certificate.serialNumber}`)}</ds:X509SerialNumber></xades:IssuerSerial></xades:Cert></xades:SigningCertificate></xades:SignedSignatureProperties></xades:SignedProperties>`;
  const elliptic = key.asymmetricKeyType === 'ec';
  const method = elliptic ? 'http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256' : 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
  const info = (space: string): string =>
    `<ds:SignedInfo${space}><ds:CanonicalizationMethod Algorithm="${C14N}"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="${method}"></ds:SignatureMethod><ds:Reference Id="Document" URI=""><ds:Transforms><ds:Transform Algorithm="${DS}enveloped-signature"></ds:Transform><ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms>${digest('', sha(`${open}${inside}</AuthTokenRequest>`))}</ds:Reference><ds:Reference Type="http://uri.etsi.org/01903#SignedProperties" URI="#SignedProperties"><ds:Transforms><ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms>${digest('', sha(properties(` xmlns:xades="${XADES}"`, ds)))}</ds:Reference></ds:SignedInfo>`;
  const value = signWith('sha256', Buffer.from(info(ds)), { key, ...(elliptic ? { dsaEncoding: 'ieee-p1363' as const } : {}) }).toString(
    'base64',
  );
  return `${open}${inside}<ds:Signature${ds} Id="Signature">${info('')}<ds:SignatureValue>${value}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certificate.raw.toString('base64')}</ds:X509Certificate></ds:X509Data></ds:KeyInfo><ds:Object><xades:QualifyingProperties xmlns:xades="${XADES}" Target="#Signature">${properties('', '')}</xades:QualifyingProperties></ds:Object></ds:Signature></AuthTokenRequest>`;
}

const passes = new Map<string, { token: string; until: number }>();
/** Signs in with a token or a certificate and keeps the pass until shortly before it ends. */
export async function signIn(settings: Settings): Promise<string> {
  const env = String(settings.ksef);
  const { nip } = sellerOf(settings);
  const byToken = settings.ksef_by !== 'certificate';
  const mark = sha(JSON.stringify([env, nip, byToken ? secret(settings.ksef_token) : [settings.ksef_cert, secret(settings.ksef_key)]]));
  const known = passes.get(mark);
  if (known && known.until > Date.now() + 120_000) return known.token;
  if (byToken && !secret(settings.ksef_token)) throw new KsefError(t('Wpisz token KSeF w ustawieniach sklepu.'));
  const pair = byToken ? null : readCertificate(settings);
  const { challenge, timestampMs } = await ask<{ challenge: string; timestampMs: number }>(env, '/auth/challenge', { method: 'POST' });
  let begun: { referenceNumber: string; authenticationToken: { token: string } };
  if (pair) begun = await ask(env, '/auth/xades-signature', { method: 'POST', xml: signedRequest(challenge, nip, pair) });
  else {
    const { value, publicKeyId } = await encryptFor(
      env,
      'KsefTokenEncryption',
      Buffer.from(`${secret(settings.ksef_token).trim()}|${timestampMs}`),
    );
    begun = await ask(env, '/auth/ksef-token', {
      method: 'POST',
      body: { challenge, contextIdentifier: { type: 'Nip', value: nip }, encryptedToken: value, publicKeyId },
    });
  }
  const own = begun.authenticationToken.token;
  for (let turn = 0; ; turn++) {
    const { status } = await ask<{ status: Said }>(env, `/auth/rev2/${encodeURIComponent(begun.referenceNumber)}`, { token: own });
    if (status.code === 200) break;
    if (status.code >= 400) throw new KsefError(`KSeF: ${[status.description, ...(status.details ?? [])].join(': ')}`, status.code);
    if (turn >= 20) throw new Error(`KSeF: signing in takes too long (${turn})`);
    await wait(Math.min(2000, 300 + turn * 200));
  }
  const { accessToken } = await ask<{ accessToken: { token: string; validUntil: string } }>(env, '/auth/token/redeem', {
    method: 'POST',
    token: own,
  });
  passes.clear();
  passes.set(mark, { token: accessToken.token, until: Date.parse(accessToken.validUntil) });
  return accessToken.token;
}
interface Said {
  code: number;
  description: string;
  details?: string[] | null;
  extensions?: Record<string, string | null> | null;
}

async function tellOwner(subject: string, invoice: Invoice, text: string): Promise<void> {
  const to = option<Settings>('plugin_shop', {}).notify || option('admin_email');
  if (to)
    await sendMail({
      to,
      subject,
      html: `<p>${escapeHtml(text)}</p><p><a href="${siteUrl(`/admin/x/shop/invoices?id=${invoice.id}`)}">${escapeHtml(invoice.number)}</a></p>`,
    }).catch((error) => console.error('[shop]', error.message));
}
/** Puts an invoice back in the queue after a passing problem, each time for longer, and tells the owner before the time for sending runs out. */
async function later(invoice: Invoice, error: Error): Promise<void> {
  const tries = invoice.ksef_tries + 1;
  await run(
    "UPDATE {shop_invoices} SET ksef_status = 'waiting', ksef_error = ?, ksef_tries = ?, ksef_next = ? WHERE id = ? AND ksef_status IN ('waiting', 'sending')",
    error.message.slice(0, 1000),
    tries,
    new Date(Date.now() + Math.min(60, 2 ** tries) * 6e4).toISOString(),
    invoice.id,
  );
  const long = tries === (error instanceof KsefError ? 1 : 6);
  const now_ = long ? await findInvoice(invoice.id) : null;
  if (now_ && isOffline(now_) && (await handOver(now_))) await mailOffline(now_);
  if (long)
    await tellOwner(
      t('Faktura {number} nie doszła do KSeF', { number: invoice.number }, mainLanguage()),
      invoice,
      `${error.message}. ${t('Wyślemy ją sami, gdy problem minie. Masz na to czas do następnego dnia roboczego.', {}, mainLanguage())}`,
    );
}
async function finish(invoice: Invoice, number: string, upo: string | null): Promise<void> {
  if (
    !(
      await run(
        "UPDATE {shop_invoices} SET ksef_status = 'done', ksef_number = ?, ksef_error = '', ksef_next = NULL, upo = ? WHERE id = ? AND ksef_status = 'sent'",
        number,
        upo,
        invoice.id,
      )
    ).changes
  )
    return;
  await mailInvoice(invoice.id);
}
export async function receiptOf(invoice: Invoice, token: string): Promise<string | null> {
  return call(
    invoice.ksef_env,
    `/sessions/${encodeURIComponent(invoice.ksef_session)}/invoices/${encodeURIComponent(invoice.ksef_reference)}/upo`,
    { token },
  )
    .then((response) => response.text())
    .catch(() => null);
}
/** Asks what became of an invoice. True when it is settled one way or the other. */
async function check(invoice: Invoice, token: string): Promise<boolean> {
  const said = await ask<{ ksefNumber?: string | null; status: Said }>(
    invoice.ksef_env,
    `/sessions/${encodeURIComponent(invoice.ksef_session)}/invoices/${encodeURIComponent(invoice.ksef_reference)}`,
    { token },
  );
  const { code, description, details, extensions } = said.status;
  if (code === 200 && said.ksefNumber) {
    await finish(invoice, said.ksefNumber, await receiptOf(invoice, token));
    return true;
  }
  if (code < 400) return false;
  // Sent before, but the answer got lost: the invoice KSeF has is ours when it is the same to the byte.
  const original = code === 440 ? extensions?.originalKsefNumber : null;
  if (original) {
    const theirs = await call(invoice.ksef_env, `/invoices/ksef/${encodeURIComponent(original)}`, { token }).then(async (response) =>
      Buffer.from(await response.arrayBuffer()),
    );
    if (createHash('sha256').update(theirs).digest('base64url') === invoice.hash) {
      await finish(invoice, original, null);
      return true;
    }
  }
  const text = [description, ...(details ?? [])].join(': ').slice(0, 2000);
  if (
    (
      await run(
        "UPDATE {shop_invoices} SET ksef_status = 'failed', ksef_error = ?, ksef_next = NULL WHERE id = ? AND ksef_status = 'sent'",
        text,
        invoice.id,
      )
    ).changes
  )
    await tellOwner(t('KSeF odrzucił fakturę {number}', { number: invoice.number }, mainLanguage()), invoice, text);
  return true;
}
async function send(invoices: Invoice[], env: string, token: string): Promise<void> {
  const [key, iv] = [randomBytes(32), randomBytes(16)];
  const { value, publicKeyId } = await encryptFor(env, 'SymmetricKeyEncryption', key);
  const { referenceNumber: session } = await ask<{ referenceNumber: string }>(env, '/sessions/online', {
    method: 'POST',
    token,
    body: {
      formCode: { systemCode: 'FA (3)', schemaVersion: '1-0E', value: 'FA' },
      encryption: { encryptedSymmetricKey: value, initializationVector: iv.toString('base64'), publicKeyId },
    },
  });
  for (const invoice of invoices) {
    const plain = Buffer.from(invoice.xml!);
    const cipher = createCipheriv('aes-256-cbc', key, iv);
    const hidden = Buffer.concat([cipher.update(plain), cipher.final()]);
    try {
      const { referenceNumber } = await ask<{ referenceNumber: string }>(env, `/sessions/online/${encodeURIComponent(session)}/invoices`, {
        method: 'POST',
        token,
        body: {
          invoiceHash: sha(plain),
          invoiceSize: plain.length,
          encryptedInvoiceHash: sha(hidden),
          encryptedInvoiceSize: hidden.length,
          encryptedInvoiceContent: hidden.toString('base64'),
          ...(invoice.data.handed ? { offlineMode: true } : {}),
        },
      });
      await run(
        "UPDATE {shop_invoices} SET ksef_status = 'sent', ksef_env = ?, ksef_session = ?, ksef_reference = ?, ksef_error = '', ksef_next = NULL WHERE id = ? AND ksef_status = 'sending'",
        env,
        session,
        referenceNumber,
        invoice.id,
      );
    } catch (error) {
      await later(invoice, error as Error);
    }
  }
  await call(env, `/sessions/online/${encodeURIComponent(session)}/close`, { method: 'POST', token }).catch((error) =>
    console.error('[shop]', error.message),
  );
}
/** Sends waiting invoices and asks about those on their way. Safe to run many times at once. */
export async function workKsef(patience = 8): Promise<number> {
  const settings = option<Settings>('plugin_shop', {});
  const env = String(settings.ksef ?? 'off');
  // One left in the middle of sending comes back; if it did arrive, KSeF calls it a duplicate and `check` knows it.
  await run("UPDATE {shop_invoices} SET ksef_status = 'waiting' WHERE ksef_status = 'sending' AND ksef_next < ?", now());
  if (!(env in HOSTS)) return 0;
  const waiting = (
    await all(
      "SELECT * FROM {shop_invoices} WHERE ksef_status = 'waiting' AND (ksef_next IS NULL OR ksef_next <= ?) ORDER BY id LIMIT 50",
      now(),
    )
  ).map(hydrateInvoice);
  const mine: Invoice[] = [];
  for (const invoice of waiting)
    if (
      (
        await run(
          "UPDATE {shop_invoices} SET ksef_status = 'sending', ksef_next = ? WHERE id = ? AND ksef_status = 'waiting'",
          new Date(Date.now() + 15 * 6e4).toISOString(),
          invoice.id,
        )
      ).changes
    )
      mine.push(invoice);
  const asked = async (): Promise<Invoice[]> =>
    (await all("SELECT * FROM {shop_invoices} WHERE ksef_status = 'sent' AND ksef_env = ? ORDER BY id LIMIT 100", env)).map(hydrateInvoice);
  if (!mine.length && !(await asked()).length) return 0;
  let token: string;
  try {
    token = await signIn(settings);
    if (mine.length) await send(mine, env, token);
  } catch (error) {
    for (const invoice of mine) if ((await findInvoice(invoice.id))?.ksef_status === 'sending') await later(invoice, error as Error);
    if (!mine.length) console.error('[shop]', (error as Error).message);
    return 0;
  }
  let done = 0;
  for (let turn = 0; ; turn++) {
    let open = 0;
    for (const invoice of await asked()) {
      if (
        await check(invoice, token).catch((error) => {
          console.error('[shop]', error.message);
          return false;
        })
      )
        done++;
      else open++;
    }
    if (!open || turn >= patience) return done;
    await wait(1000 + turn * 250);
  }
}
