import { XMLParser } from 'fast-xml-parser';
import { t } from '@/core/i18n';
import { Refused } from './gateways';

export const xml = (value: unknown): string =>
  String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
/** An element with its content, which is text or elements made here before. Empty ones are left out. */
export const el = (name: string, value: string | number | boolean | null | undefined | string[]): string =>
  value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)
    ? ''
    : `<${name}>${Array.isArray(value) ? value.join('') : xml(value)}</${name}>`;
export const attributes = (values: Record<string, string | number | undefined>): string =>
  Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([name, value]) => ` ${name}="${xml(value)}"`)
    .join('');
const reader = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  textNodeName: '#text',
});
export const list = (value: any): any[] =>
  value === undefined || value === null || value === '' ? [] : Array.isArray(value) ? value : [value];

/** Calls a SOAP service and gives the content of the answer. */
export async function soap({
  name,
  url,
  body,
  action = '',
  basic,
  head = '',
}: {
  name: string;
  url: string;
  body: string;
  action?: string;
  basic?: string;
  /** Content of the header of the envelope, for services that want the login there. */ head?: string;
}): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(40_000),
      headers: {
        'content-type': 'text/xml; charset=utf-8',
        soapaction: `"${action}"`,
        ...(basic ? { authorization: `Basic ${Buffer.from(basic).toString('base64')}` } : {}),
      },
      body: `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">${head ? `<soapenv:Header>${head}</soapenv:Header>` : ''}<soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`,
    });
  } catch (error) {
    throw new Error(t('{name} nie odpowiada.', { name }), { cause: error });
  }
  const text = await response.text();
  let answer: any;
  try {
    answer = reader.parse(text)?.Envelope?.Body;
  } catch {
    /* Something other than SOAP, dealt with below. */
  }
  const fault = answer?.Fault;
  if (fault) {
    const said = fault.faultstring?.['#text'] ?? fault.faultstring ?? fault.Reason?.Text?.['#text'] ?? '';
    throw new Refused(t('{name} odmawia: {reason}', { name, reason: String(said || response.status).slice(0, 500) }));
  }
  if (response.status === 401 || response.status === 403)
    throw new Refused(t('{name} odmawia: {reason}', { name, reason: t('błędny login lub hasło') }));
  if (!response.ok || !answer) throw new Error(t('{name} nie odpowiada.', { name }));
  return Object.entries(answer).find(([key]) => key !== '?xml')?.[1] ?? {};
}
