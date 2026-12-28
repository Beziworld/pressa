import nodemailer from 'nodemailer';
import { secret } from '@/core/fields';
import type { Message } from '@/core/mail';
import type { Plugin } from '@/core/plugins';
import { APIS, PRESETS, sendByApi, type Access } from './services';

const API = Object.keys(APIS);
const READY = Object.keys(PRESETS);
const names = (list: Record<string, { label: string }>): Record<string, string> =>
  Object.fromEntries(Object.entries(list).map(([key, { label }]) => [key, label]));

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
      fields: [
        {
          name: 'service',
          label: 'Przez co wysyłać',
          type: 'select',
          required: true,
          default: 'smtp',
          options: { smtp: 'Własny serwer SMTP', ...names(APIS), ...names(PRESETS) },
        },
        {
          name: 'key',
          label: 'Klucz API',
          type: 'secret',
          help: 'Zapisane w postaci zaszyfrowanej. Puste: bez zmian.',
          when: { field: 'service', is: API },
        },
        {
          name: 'domain',
          label: 'Domena w Mailgun',
          type: 'text',
          placeholder: 'mg.example.com',
          help: 'Puste: domena z adresu nadawcy.',
          when: { field: 'service', is: ['mailgun'] },
        },
        {
          name: 'region',
          label: 'Region',
          type: 'select',
          required: true,
          default: 'eu',
          options: { eu: 'Unia Europejska', us: 'Stany Zjednoczone' },
          help: 'Ten, w którym założono konto.',
          when: { field: 'service', is: ['mailgun', 'sendgrid'] },
        },
        { name: 'aws_region', label: 'Region AWS', type: 'text', default: 'eu-central-1', when: { field: 'service', is: ['ses'] } },
        {
          name: 'login',
          label: 'Użytkownik',
          type: 'text',
          help: 'Gmail i Microsoft: adres e-mail. Mailjet i Amazon SES: nazwa z panelu usługi.',
          when: { field: 'service', is: READY },
        },
        {
          name: 'pass',
          label: 'Hasło',
          type: 'secret',
          help: 'Gmail wymaga hasła do aplikacji, które utworzysz na koncie Google. Puste: bez zmian.',
          when: { field: 'service', is: READY },
        },
      ],
    },
    {
      title: 'Serwer',
      help: 'Wypełnij, gdy wybierasz własny serwer SMTP. Zmienne SMTP_HOST, SMTP_PORT, SMTP_USER i SMTP_PASS na serwerze mają pierwszeństwo przed wszystkim powyżej.',
      fields: [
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
      ],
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
  register(api) {
    const connection = () => {
      const { env } = process;
      const settings = api.settings();
      if (env.SMTP_HOST) {
        const port = Number(env.SMTP_PORT || 587);
        return { host: env.SMTP_HOST, port, secure: port === 465, requireTLS: port === 587, user: env.SMTP_USER, pass: env.SMTP_PASS };
      }
      const access: Access = {
        key: secret(settings.key),
        domain: String(settings.domain ?? '').trim(),
        region: String((settings.service === 'ses' ? settings.aws_region : settings.region) ?? ''),
      };
      if (Object.hasOwn(APIS, settings.service)) return { api: settings.service as string, access, host: access.key && settings.service };
      const ready = Object.hasOwn(PRESETS, settings.service) ? PRESETS[settings.service] : null;
      if (ready)
        return {
          host: settings.login && ready.host(access),
          port: ready.port,
          secure: ready.port === 465,
          requireTLS: true,
          user: settings.login as string,
          pass: secret(settings.pass),
        };
      return {
        host: settings.host as string,
        port: Number(settings.port),
        secure: settings.security === 'tls',
        requireTLS: settings.security === 'starttls',
        ignoreTLS: settings.security === 'none',
        user: settings.user as string,
        pass: secret(settings.password),
      };
    };
    const send = async (message: Message): Promise<void> => {
      const chosen = connection();
      if ('api' in chosen) return sendByApi(chosen.api!, message, chosen.access!);
      const { user, pass, ...server } = chosen;
      await nodemailer
        .createTransport({
          ...server,
          auth: user ? { user, pass } : undefined,
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 20_000,
        })
        .sendMail(message);
    };
    api.addFilter('mail.transport', (transport) => (connection().host ? { name: 'smtp', send } : transport));
    api.addFilter('mail', (message) => {
      const { from_name: name, from_email: email } = api.settings();
      const address = email || message.from?.match(/<([^>]+)>/)?.[1];
      const label = name || message.from?.match(/^"([^"]*)"/)?.[1] || '';
      return address ? { ...message, from: `"${String(label).replace(/["\r\n]/g, '')}" <${address}>` } : message;
    });
  },
} satisfies Plugin;
