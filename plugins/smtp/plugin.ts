import nodemailer from 'nodemailer';
import { secret } from '@/core/fields';
import type { Message } from '@/core/mail';
import type { Plugin } from '@/core/plugins';


export default {
  slug: 'smtp', name: 'Poczta SMTP', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Wysyła wiadomości przez wskazany serwer SMTP. Dziennik i wiadomość testowa są na ekranie Poczta.',
  needs: { network: ['*'], mail: true },
  settings: [
    { title: 'Serwer', help: 'Zmienne SMTP_HOST, SMTP_PORT, SMTP_USER i SMTP_PASS na serwerze mają pierwszeństwo przed tymi polami.', fields: [
      { name: 'host', label: 'Serwer SMTP', type: 'text', placeholder: 'smtp.example.com' },
      { name: 'security', label: 'Szyfrowanie', type: 'select', required: true, default: 'starttls', options: { starttls: 'STARTTLS (zwykle port 587)', tls: 'TLS (zwykle port 465)', none: 'Bez szyfrowania' } },
      { name: 'port', label: 'Port', type: 'number', default: 587, min: 1, max: 65535 },
      { name: 'user', label: 'Użytkownik', type: 'text' }, { name: 'password', label: 'Hasło', type: 'secret', help: 'Zapisane w postaci zaszyfrowanej. Puste: bez zmian.' },
    ] },
    { title: 'Nadawca', fields: [
      { name: 'from_name', label: 'Nazwa nadawcy', type: 'text', help: 'Puste: nazwa witryny.' }, { name: 'from_email', label: 'Adres nadawcy', type: 'email', help: 'Puste: adres administracyjny. Wiele serwerów wymaga adresu z własnej domeny.' },
    ] },
  ],
  register(api) {
    const connection = () => {
      const { env } = process;
      const settings = api.settings();
      if (env.SMTP_HOST) { const port = Number(env.SMTP_PORT || 587); return { host: env.SMTP_HOST, port, secure: port === 465, requireTLS: port === 587, user: env.SMTP_USER, pass: env.SMTP_PASS }; }
      return { host: settings.host as string, port: Number(settings.port), secure: settings.security === 'tls', requireTLS: settings.security === 'starttls', ignoreTLS: settings.security === 'none', user: settings.user as string, pass: secret(settings.password) };
    };
    const send = async (message: Message): Promise<void> => {
      const { user, pass, ...server } = connection();
      await nodemailer.createTransport({ ...server, auth: user ? { user, pass } : undefined, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 }).sendMail(message);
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
