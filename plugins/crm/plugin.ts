import { secret } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { leadFrom, toHubspot, toLivespace, toPipedrive, type Keys, type Lead } from './systems';

const SYSTEMS = { hubspot: 'HubSpot', pipedrive: 'Pipedrive', livespace: 'Livespace' };
const SEND = { hubspot: toHubspot, pipedrive: toPipedrive, livespace: toLivespace };

export default {
  slug: 'crm',
  name: 'CRM',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Przekazuje osoby z formularzy i zamówień do HubSpota, Pipedrive albo Livespace.',
  liveOnly: true,
  needs: { network: ['*'] },
  settings: [
    {
      title: 'CRM',
      help: 'Dane ludzi trafią do firmy, która prowadzi ten system. Wymień ją w polityce prywatności.',
      fields: [
        { name: 'system', label: 'System', type: 'select', options: SYSTEMS },
        {
          name: 'hubspot',
          label: 'Token aplikacji prywatnej',
          type: 'secret',
          when: { field: 'system', is: ['hubspot'] },
          help: 'Z uprawnieniami crm.objects.contacts.write i crm.objects.notes.write.',
        },
        {
          name: 'pipedrive_company',
          label: 'Adres firmy w Pipedrive',
          type: 'text',
          placeholder: 'firma.pipedrive.com',
          when: { field: 'system', is: ['pipedrive'] },
        },
        { name: 'pipedrive', label: 'Klucz API', type: 'secret', when: { field: 'system', is: ['pipedrive'] } },
        {
          name: 'livespace_url',
          label: 'Adres Livespace',
          type: 'url',
          placeholder: 'https://firma.livespace.io',
          when: { field: 'system', is: ['livespace'] },
        },
        { name: 'livespace_key', label: 'Klucz API', type: 'secret', when: { field: 'system', is: ['livespace'] } },
        { name: 'livespace_secret', label: 'Sekret API', type: 'secret', when: { field: 'system', is: ['livespace'] } },
      ],
    },
    {
      title: 'Kogo przekazywać',
      fields: [
        { name: 'forms', label: 'Osoby z formularzy', type: 'toggle', default: true },
        {
          name: 'only',
          label: 'Tylko z tych formularzy',
          type: 'text',
          help: 'Tytuły po przecinku. Puste: ze wszystkich, w których jest e-mail.',
        },
        { name: 'orders', label: 'Klienci sklepu', type: 'toggle' },
      ],
    },
  ],
  register(api) {
    const keys = (): Keys => {
      const s = api.settings();
      const open = (name: string): string => secret(String(s[name] ?? ''));
      return {
        hubspot: open('hubspot'),
        pipedrive: open('pipedrive'),
        pipedriveCompany: String(s.pipedrive_company ?? ''),
        livespaceUrl: String(s.livespace_url ?? ''),
        livespaceKey: open('livespace_key'),
        livespaceSecret: open('livespace_secret'),
      };
    };
    api.addChannel('lead', async ({ system, lead }: { system: keyof typeof SEND; lead: Lead }) => {
      await SEND[system](lead, keys());
    });
    api.onEvent(async (event, data) => {
      const { system, forms = true, only = '', orders } = api.settings();
      if (!Object.hasOwn(SEND, system ?? '')) return;
      let lead: Lead | null = null;
      const chosen = String(only)
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
      if (event === 'form.sent' && forms && (!chosen.length || chosen.includes(String(data.form).toLowerCase())))
        lead = leadFrom(data.fields, data.email, data.form);
      if (event === 'order.created' && orders)
        lead = {
          email: data.email,
          name: data.customer.name,
          phone: data.customer.phone,
          company: data.customer.company,
          subject: `#${data.number}`,
          note: `${data.total} ${data.currency}`,
          value: data.total,
          currency: data.currency,
        };
      // Without an address nobody could be found again there.
      if (lead?.email) await api.send('lead', `${SYSTEMS[system as keyof typeof SYSTEMS]}: ${lead.subject}`, { system, lead });
    });
  },
} satisfies Plugin;
