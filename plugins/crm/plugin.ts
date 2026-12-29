import { secret } from '@/core/fields';
import { t } from '@/core/i18n';
import type { Plugin } from '@/core/plugins';
import { escapeHtml, slugify } from '@/core/util';
import { formNames } from '../webhooks/rules';
import { leadFrom, toHubspot, toLivespace, toPipedrive, type Keys, type Lead, type Mapping } from './systems';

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
          type: 'checkbox',
          get options() {
            return formNames();
          },
          when: { field: 'forms', is: ['1'] },
          help: 'Bez wyboru: ze wszystkich, w których jest e-mail.',
        },
        { name: 'orders', label: 'Klienci sklepu', type: 'toggle' },
        { name: 'bookings', label: 'Osoby, które rezerwują termin', type: 'toggle' },
        { name: 'newsletter', label: 'Osoby zapisane na newsletter', type: 'toggle', help: 'Tylko adres i imię, bez szansy sprzedaży.' },
        { name: 'accounts', label: 'Osoby, które założyły konto', type: 'toggle', help: 'Tylko adres i imię, bez szansy sprzedaży.' },
      ],
    },
    {
      title: 'Które pole dokąd',
      help: 'Imię, telefon i firmę rozpoznajemy po nazwach pól formularza. Tu wskażesz własne miejsca. Wszystkie odpowiedzi i tak trafią do notatki.',
      fields: [
        {
          name: 'map',
          label: 'Pola',
          type: 'repeater',
          button: 'Dodaj pole',
          max: 40,
          fields: [
            { name: 'label', label: 'Pole formularza', type: 'text', required: true, help: 'Etykieta pola.' },
            {
              name: 'to',
              label: 'Miejsce w CRM',
              type: 'select',
              required: true,
              default: 'own',
              options: {
                name: 'Imię i nazwisko',
                phone: 'Telefon',
                company: 'Firma',
                subject: 'Temat',
                own: 'Własne pole osoby (tekst)',
                number: 'Własne pole osoby (liczba)',
                deal: 'Własne pole szansy sprzedaży',
              },
            },
            {
              name: 'code',
              label: 'Kod pola w CRM',
              type: 'text',
              when: { field: 'to', is: ['own', 'number', 'deal'] },
              help: 'W HubSpocie nazwa wewnętrzna właściwości, w Pipedrive klucz API pola. Livespace przyjmie tylko pola standardowe.',
            },
          ],
        },
      ],
    },
  ],
  register(api) {
    /** Titles written before by hand, or identifiers chosen from the list. */
    const chosenForms = (): string[] => {
      const { only } = api.settings();
      return (Array.isArray(only) ? only : String(only ?? '').split(',')).map((item) => slugify(String(item))).filter(Boolean);
    };
    api.addAction('site.ready', async () => {
      const { only } = api.settings();
      if (typeof only !== 'string') return;
      const names = Object.entries(formNames());
      await api.saveSettings({
        only: chosenForms().flatMap((item) => names.find(([slug, title]) => slug === item || slugify(title) === item)?.[0] ?? item),
      });
    });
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
      const { system, forms = true, orders, bookings, newsletter, accounts, map = [] } = api.settings();
      if (!Object.hasOwn(SEND, system ?? '')) return;
      let lead: Lead | null = null;
      const chosen = chosenForms();
      const plain = { name: String(data.name ?? ''), phone: String(data.phone ?? ''), company: '', note: '' };
      if (
        event === 'form.sent' &&
        forms &&
        (!chosen.length || chosen.includes(data.form_id) || chosen.includes(slugify(String(data.form))))
      )
        lead = leadFrom(data.fields, data.email, data.form, map as Mapping[]);
      if (event === 'booking.made' && bookings)
        lead = {
          ...plain,
          email: data.email,
          subject: data.service,
          note: String(data.starts_at).slice(0, 16).replace('T', ' '),
        };
      if ((event === 'newsletter.joined' && newsletter) || (event === 'user.created' && accounts))
        lead = { ...plain, email: data.email, subject: data.email, only: true };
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
    api.addScreen({
      slug: 'state',
      label: 'CRM',
      icon: 'transfer',
      group: 'reach',
      capability: 'manage_plugins',
      actions: {
        test: async (_form, { user }) => {
          const { system } = api.settings();
          if (!Object.hasOwn(SEND, system ?? '')) throw new Error('Najpierw wybierz system w ustawieniach.');
          const name = SYSTEMS[system as keyof typeof SYSTEMS];
          await SEND[system as keyof typeof SEND](
            {
              email: user.email,
              name: user.name,
              phone: '',
              company: '',
              subject: t('Próba połączenia z witryną'),
              note: t('Tę osobę i wpis możesz usunąć.'),
            },
            keys(),
          );
          return t('{name} przyjął próbną osobę. Możesz ją tam usunąć.', { name });
        },
      },
      render: () => {
        const { system, forms = true, orders, bookings, newsletter, accounts } = api.settings();
        const settings = `<a class="button" href="/admin/plugins/crm">${t('Ustawienia')}</a>`;
        if (!Object.hasOwn(SEND, system ?? '')) return `<div class="panel empty">${t('Nie wybrano jeszcze systemu.')}<br>${settings}</div>`;
        const kinds = [
          forms && t('Osoby z formularzy'),
          orders && t('Klienci sklepu'),
          bookings && t('Osoby, które rezerwują termin'),
          newsletter && t('Osoby zapisane na newsletter'),
          accounts && t('Osoby, które założyły konto'),
        ].filter(Boolean);
        return `<section class="panel"><h2>${escapeHtml(SYSTEMS[system as keyof typeof SYSTEMS])}</h2><p>${t('Przekazujemy:')} ${escapeHtml(kinds.join(', ') || t('nikogo'))}.</p><p class="muted">${t('To, co jeszcze nie dotarło, znajdziesz na ekranie „Wysyłka”.')}</p><form method="post" class="form-foot"><button name="_action" value="test" data-confirm-text="${t('W CRM powstanie próbna osoba z Twoim adresem. Wysłać?')}">${t('Wyślij próbną osobę')}</button>${settings}</form></section>`;
      },
    });
  },
} satisfies Plugin;
