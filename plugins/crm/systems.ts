import { createHash } from 'node:crypto';
import { call, Refused } from '@/core/outbox';

/** A person who wrote to the site or bought something, as a system for sales wants to see them. */
export interface Lead {
  email: string;
  name: string;
  phone: string;
  company: string;
  subject: string;
  note: string;
  value?: number;
  currency?: string;
}
export interface Keys {
  hubspot: string;
  pipedriveCompany: string;
  pipedrive: string;
  livespaceUrl: string;
  livespaceKey: string;
  livespaceSecret: string;
}
const post = (body: unknown, headers: Record<string, string>): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});
export const partsOf = (name: string): { first: string; last: string } => {
  const words = name.trim().split(/\s+/);
  return words.length > 1 ? { first: words.slice(0, -1).join(' '), last: words.at(-1)! } : { first: words[0] ?? '', last: '' };
};

/* Fields of forms have names chosen by people, so they are recognised by words */
const FIELDS: [keyof Pick<Lead, 'email' | 'phone' | 'company' | 'name'>, RegExp][] = [
  ['email', /e-?mail|poczta/i],
  ['phone', /telefon|phone|kom[oó]rk|mobil/i],
  ['company', /firma|company|unternehmen|organizac/i],
  ['name', /imi[eę]|nazwisk|name\b|vorname/i],
];
export function leadFrom(fields: Record<string, string>, email: string, subject: string): Lead {
  const lead: Lead = {
    email,
    name: '',
    phone: '',
    company: '',
    subject,
    note: Object.entries(fields)
      .filter(([, value]) => value)
      .map(([label, value]) => `${label}: ${value}`)
      .join('\n'),
  };
  for (const [label, value] of Object.entries(fields)) {
    const key = FIELDS.find(([, test]) => test.test(label))?.[0];
    if (!key || !value) continue;
    if (key === 'name') lead.name = `${lead.name} ${value}`.trim();
    else if (!lead[key]) lead[key] = value;
  }
  return lead;
}

export async function toHubspot(lead: Lead, { hubspot }: Keys): Promise<void> {
  const headers = { Authorization: `Bearer ${hubspot}` };
  const base = 'https://api.hubapi.com/crm/v3/objects';
  const { first, last } = partsOf(lead.name);
  const properties = Object.fromEntries(
    Object.entries({ email: lead.email, firstname: first, lastname: last, phone: lead.phone, company: lead.company }).filter(
      ([, value]) => value,
    ),
  );
  const found = await call(
    `${base}/contacts/batch/upsert`,
    post({ inputs: [{ idProperty: 'email', id: lead.email, properties }] }, headers),
  );
  const id = found?.results?.[0]?.id;
  if (!id) throw new Refused('HubSpot nie zwrócił numeru kontaktu.');
  // 202 joins a note with a contact in the numbering of this system.
  await call(
    `${base}/notes`,
    post(
      {
        properties: {
          hs_timestamp: new Date().toISOString(),
          hs_note_body: `${lead.subject}\n${lead.note}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>'),
        },
        associations: [{ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }],
      },
      headers,
    ),
  );
}
export async function toPipedrive(lead: Lead, { pipedrive, pipedriveCompany }: Keys): Promise<void> {
  const base = `https://${pipedriveCompany
    .replace(/^https?:\/\//, '')
    .replace(/\.pipedrive\.com.*$/, '')
    .replace(/[^\w-]/g, '')}.pipedrive.com`;
  const headers = { 'x-api-token': pipedrive };
  const found = await call(
    `${base}/api/v2/persons/search?${new URLSearchParams({ term: lead.email, fields: 'email', exact_match: 'true', limit: '1' })}`,
    { headers },
  );
  const person =
    found?.data?.items?.[0]?.item?.id ??
    (
      await call(
        `${base}/api/v2/persons`,
        post(
          {
            name: lead.name || lead.email,
            emails: [{ value: lead.email, primary: true, label: 'work' }],
            ...(lead.phone ? { phones: [{ value: lead.phone, primary: true, label: 'work' }] } : {}),
          },
          headers,
        ),
      )
    )?.data?.id;
  if (!person) throw new Refused('Pipedrive nie zwrócił numeru osoby.');
  const made = await call(
    `${base}/api/v1/leads`,
    post(
      {
        title: lead.subject.slice(0, 200),
        person_id: person,
        ...(lead.value && lead.currency ? { value: { amount: lead.value, currency: lead.currency } } : {}),
      },
      headers,
    ),
  );
  if (lead.note && made?.data?.id)
    await call(
      `${base}/api/v1/notes`,
      post({ content: lead.note.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>'), lead_id: made.data.id }, headers),
    );
}
export async function toLivespace(lead: Lead, { livespaceUrl, livespaceKey, livespaceSecret }: Keys): Promise<void> {
  const base = `${livespaceUrl.replace(/\/+$/, '')}/api/public/json`;
  /** Every call needs a token of its own. */
  const ask = async (action: string, data: Record<string, unknown>): Promise<any> => {
    const { data: pass } = await call(`${base}/_Api/auth_call/_api_method/getToken`, {
      method: 'POST',
      body: new URLSearchParams({ _api_auth: 'key', _api_key: livespaceKey }),
    });
    if (!pass?.token) throw new Refused('Livespace odrzucił klucz API.');
    const sha = createHash('sha1')
      .update(livespaceKey + pass.token + livespaceSecret)
      .digest('hex');
    const answer = await call(`${base}/${action}`, {
      method: 'POST',
      body: new URLSearchParams({
        data: JSON.stringify({ _api_auth: 'key', _api_key: livespaceKey, _api_sha: sha, _api_session: pass.session_id, ...data }),
      }),
    });
    // This system says about errors in the body, with the usual code of success.
    if (answer?.status !== true)
      throw new Refused(`Livespace: ${answer?.result ?? ''} ${JSON.stringify(answer?.error ?? '').slice(0, 200)}`);
    return answer.data;
  };
  const { first, last } = partsOf(lead.name || lead.email);
  const made = await ask('Contact/addContact', {
    contact: {
      firstname: first,
      lastname: last || first,
      emails: [lead.email],
      ...(lead.phone ? { phones: [lead.phone] } : {}),
      ...(lead.company ? { company: { name: lead.company } } : {}),
      __check_if_exists: true,
    },
  });
  const id = made?.contact?.id ?? made?.id;
  if (id) await ask('Contact/addContactNote', { contact: { id, note: `${lead.subject}\n${lead.email}\n${lead.note}` } });
}
