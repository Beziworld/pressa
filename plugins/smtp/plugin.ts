import type { Field } from '@/core/fields';
import { mainLanguage, t } from '@/core/i18n';
import { option, setOption } from '@/core/options';
import { siteUrl } from '@/core/render';
import type { Plugin } from '@/core/plugins';
import { lineOf, lineOfServer, sendBy, wake } from './lines';
import { APIS, PRESETS } from './services';

const API = Object.keys(APIS);
const READY = Object.keys(PRESETS);
const names = (list: Record<string, { label: string }>): Record<string, string> =>
  Object.fromEntries(Object.entries(list).map(([key, { label }]) => [key, label]));

/** Fields of one way out for letters. The spare one has the same, under names with a beginning of its own. */
const serviceFields = (prefix: '' | 'b_'): Field[] =>
  (
    [
      {
        name: 'service',
        label: prefix ? 'Przez co wysyłać, gdy pierwsza usługa zawiedzie' : 'Przez co wysyłać',
        type: 'select',
        ...(prefix
          ? { options: { '': 'Brak', smtp: 'Własny serwer SMTP', ...names(APIS), ...names(PRESETS) }, default: '' }
          : { options: { smtp: 'Własny serwer SMTP', ...names(APIS), ...names(PRESETS) }, required: true, default: 'smtp' }),
      },
      {
        name: 'key',
        label: 'Klucz API',
        type: 'secret',
        help: 'Zapisane w postaci zaszyfrowanej. Puste: bez zmian.',
        when: { field: `${prefix}service`, is: API },
      },
      {
        name: 'domain',
        label: 'Domena w Mailgun',
        type: 'text',
        placeholder: 'mg.example.com',
        help: 'Puste: domena z adresu nadawcy.',
        when: { field: `${prefix}service`, is: ['mailgun'] },
      },
      {
        name: 'region',
        label: 'Region',
        type: 'select',
        required: true,
        default: 'eu',
        options: { eu: 'Unia Europejska', us: 'Stany Zjednoczone' },
        help: 'Ten, w którym założono konto.',
        when: { field: `${prefix}service`, is: ['mailgun', 'sendgrid'] },
      },
      { name: 'aws_region', label: 'Region AWS', type: 'text', default: 'eu-central-1', when: { field: `${prefix}service`, is: ['ses'] } },
      {
        name: 'login',
        label: 'Użytkownik',
        type: 'text',
        help: 'Gmail i Microsoft: adres e-mail. Mailjet i Amazon SES: nazwa z panelu usługi.',
        when: { field: `${prefix}service`, is: READY },
      },
      {
        name: 'pass',
        label: 'Hasło',
        type: 'secret',
        help: 'Gmail wymaga hasła do aplikacji, które utworzysz na koncie Google. Puste: bez zmian.',
        when: { field: `${prefix}service`, is: READY },
      },
    ] as Field[]
  ).map((field) => ({ ...field, name: `${prefix}${field.name}` }));
const serverFields = (prefix: '' | 'b_'): Field[] =>
  (
    [
      { name: 'host', label: 'Serwer SMTP', type: 'text', placeholder: 'smtp.example.com' },
      {
        name: 'security',
        label: 'Szyfrowanie',
        type: 'select',
        required: true,
        default: 'starttls',
        options: { starttls: 'STARTTLS (zwykle port 587)', tls: 'TLS (zwykle port 465)', none: 'Bez szyfrowania' },
      },
      { name: 'port', label: 'Port', type: 'number', default: 587, min: 1, max: 65535 },
      { name: 'user', label: 'Użytkownik', type: 'text' },
      { name: 'password', label: 'Hasło', type: 'secret', help: 'Zapisane w postaci zaszyfrowanej. Puste: bez zmian.' },
    ] as Field[]
  ).map((field) => ({ ...field, name: `${prefix}${field.name}`, ...(prefix ? { when: { field: 'b_service', is: ['smtp'] } } : {}) }));

export default {
  slug: 'smtp',
  name: 'Poczta SMTP',
  version: '1.1.0',
  author: 'Beziworld Custom Development',
  description: 'Wysyła wiadomości przez popularną usługę albo wskazany serwer SMTP. Dziennik i wiadomość testowa są na ekranie Poczta.',
  provides: ['mail'],
  needs: { network: ['*'], mail: true },
  settings: [
    {
      title: 'Usługa',
      help: 'Usługi z listy są już ustawione, wystarczy klucz albo konto. Domenę nadawcy potwierdź wcześniej w panelu usługi.',
      fields: serviceFields(''),
    },
    {
      title: 'Serwer',
      help: 'Wypełnij, gdy wybierasz własny serwer SMTP. Zmienne SMTP_HOST, SMTP_PORT, SMTP_USER i SMTP_PASS na serwerze mają pierwszeństwo przed wszystkim powyżej.',
      fields: serverFields(''),
    },
    {
      title: 'Usługa zapasowa',
      help: 'Gdy pierwsza usługa nie odpowiada albo odrzuca Twój klucz, listy idą tędy, a po pięciu minutach znów próbujemy pierwszej. Domenę nadawcy potwierdź w obu usługach.',
      fields: [...serviceFields('b_'), ...serverFields('b_')],
    },
    {
      title: 'Nadawca',
      fields: [
        { name: 'from_name', label: 'Nazwa nadawcy', type: 'text', help: 'Puste: nazwa witryny.' },
        {
          name: 'from_email',
          label: 'Adres nadawcy',
          type: 'email',
          help: 'Puste: adres administracyjny. Wiele serwerów wymaga adresu z własnej domeny.',
        },
      ],
    },
  ],
  options: ['smtp_spare'],
  register(api) {
    const { env } = process;
    const first = () => (env.SMTP_HOST ? lineOfServer(env) : lineOf(api.settings()));
    /** The owner hears once that letters go the other way, and the warning goes away by itself. */
    const told = (fault: string): void => {
      if (fault === option('smtp_spare', '') || (fault && option('smtp_spare', ''))) return;
      void (async () => {
        await setOption('smtp_spare', fault);
        warn();
        if (!fault) return;
        const say = (text: string, values = {}): string => t(text, values, mainLanguage());
        await api.doAction('site:alarm', {
          source: 'smtp',
          title: say('Poczta idzie przez usługę zapasową'),
          text: say('Pierwsza usługa nie działa: {reason}', { reason: fault }),
          url: siteUrl('/admin/plugins/smtp'),
        });
      })().catch((error) => console.error('[smtp]', error.message));
    };
    const warn = (): void => {
      const fault = option('smtp_spare', '');
      api.notice(
        fault
          ? {
              type: 'warning',
              text: 'Poczta idzie przez usługę zapasową, bo pierwsza nie działa: {reason}',
              values: { reason: fault },
            }
          : null,
      );
    };
    warn();
    // New settings are tried at once.
    api.addAction('option.saved', async (name: string) => {
      if (name !== 'plugin_smtp') return;
      wake();
      if (option('smtp_spare', '')) {
        await setOption('smtp_spare', '');
        warn();
      }
    });
    api.addFilter('mail.transport', (transport) => {
      const [main, spare] = [first(), lineOf(api.settings(), 'b_')];
      return main.host ? { name: 'smtp', send: (message) => sendBy(main, spare, message, told) } : transport;
    });
    api.addFilter('mail', (message) => {
      const { from_name: name, from_email: email } = api.settings();
      const address = email || message.from?.match(/<([^>]+)>/)?.[1];
      const label = name || message.from?.match(/^"([^"]*)"/)?.[1] || '';
      return address ? { ...message, from: `"${String(label).replace(/["\r\n]/g, '')}" <${address}>` } : message;
    });
  },
} satisfies Plugin;
