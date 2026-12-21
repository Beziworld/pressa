import { t } from '@/core/i18n';
import nodemailer from 'nodemailer';
import { secret } from '@/core/fields';
import type { Message } from '@/core/mail';
import { sendMail } from '@/core/mail';
import { formatDate } from '@/core/posts';
import type { Plugin } from '@/core/plugins';
import { escapeHtml } from '@/core/util';

interface Entry { to: string; subject: string; ok: boolean; error?: string }
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export default {
  slug: 'smtp', name: 'Poczta SMTP', version: '1.0.0', author: 'Beziworld',
  description: 'Wysyła wiadomości przez wskazany serwer SMTP, prowadzi dziennik i pozwala wysłać wiadomość testową.',
  settings: [
    { title: 'Serwer', help: 'Zmienne SMTP_HOST, SMTP_PORT, SMTP_USER i SMTP_PASS na serwerze mają pierwszeństwo przed tymi polami.', fields: [
      { name: 'host', label: 'Serwer SMTP', type: 'text', placeholder: 'smtp.example.com' },
      { name: 'security', label: 'Szyfrowanie', type: 'select', required: true, default: 'starttls', options: { starttls: 'STARTTLS (zwykle port 587)', tls: 'TLS (zwykle port 465)', none: 'Bez szyfrowania' } },
      { name: 'port', label: 'Port', type: 'number', default: 587, min: 1, max: 65535 },
      { name: 'user', label: 'Użytkownik', type: 'text' }, { name: 'password', label: 'Hasło', type: 'secret', help: 'Zapisane w postaci zaszyfrowanej. Puste: bez zmian.' },
    ] },
    { title: 'Nadawca', fields: [
      { name: 'from_name', label: 'Nazwa nadawcy', type: 'text', help: 'Puste: nazwa witryny.' }, { name: 'from_email', label: 'Adres nadawcy', type: 'email', help: 'Puste: adres administracyjny. Wiele serwerów wymaga adresu z własnej domeny.' },
      { name: 'keep_days', label: 'Przechowuj dziennik (dni)', type: 'number', default: 30, min: 1, max: 365 },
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
      const entry: Entry = { to: message.to, subject: message.subject, ok: true };
      try {
        await nodemailer.createTransport({ ...server, auth: user ? { user, pass } : undefined, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 }).sendMail(message);
      } catch (error) {
        Object.assign(entry, { ok: false, error: (error as Error).message.slice(0, 500) });
        throw error;
      } finally {
        await api.records.add('mail', entry);
      }
    };
    api.addFilter('mail.transport', (transport) => (connection().host ? { name: 'smtp', send } : transport));
    api.addFilter('mail', (message) => {
      const { from_name: name, from_email: email } = api.settings();
      const address = email || message.from?.match(/<([^>]+)>/)?.[1];
      const label = name || message.from?.match(/^"([^"]*)"/)?.[1] || '';
      return address ? { ...message, from: `"${String(label).replace(/["\r\n]/g, '')}" <${address}>` } : message;
    });
    api.schedule('prune', 'Usuwanie starych wpisów w dzienniku poczty', () => api.records.prune('mail', new Date(Date.now() - api.settings().keep_days * 864e5).toISOString())).dailyAt('03:50');
    api.addScreen({
      slug: 'log', label: 'Poczta', icon: 'mail',
      actions: {
        test: async (form) => {
          const to = String(form.get('to') ?? '').trim();
          if (!EMAIL.test(to)) throw new Error('Podaj poprawny adres e-mail.');
          if (!connection().host) throw new Error('Najpierw podaj serwer SMTP w ustawieniach wtyczki.');
          try {
            await sendMail({ to, subject: t('Wiadomość testowa'), html: `<p>${t('Poczta z Twojej witryny działa.')}</p>` });
          } catch (error) {
            throw new Error(t('Serwer nie przyjął wiadomości: {message}', { message: (error as Error).message }));
          }
          return t('Wiadomość wysłana na {to}. Sprawdź też folder ze spamem.', { to });
        },
      },
      render: async ({ user }) => {
        const entries = await api.records.list<Entry>('mail', { perPage: 100 });
        const rows = entries.map(({ data, created_at }) => `<tr><td>${escapeHtml(data.subject)}${data.error ? `<br><small>${escapeHtml(data.error)}</small>` : ''}</td><td>${escapeHtml(data.to)}</td><td><span class="status ${data.ok ? 'ok' : 'bad'}">${data.ok ? 'Wysłana' : 'Błąd'}</span></td><td class="num">${formatDate(created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`).join('');
        return `<form method="post" class="panel" style="margin-bottom:16px"><div class="panel-head"><h2>${t('Wiadomość testowa')}</h2><a class="button" href="/admin/plugins/smtp">${t('Ustawienia poczty')}</a></div><div class="inline"><label for="to">${t('Wyślij na')}</label><input id="to" type="email" name="to" value="${escapeHtml(user.email)}" required style="width:320px"><button class="primary" name="_action" value="test">${t('Wyślij')}</button></div></form>
          ${rows ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Temat')}</th><th>${t('Odbiorca')}</th><th>${t('Stan')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="panel empty">${t('Tu pojawią się wysłane wiadomości i błędy serwera.')}</div>`}`;
      },
    });
  },
} satisfies Plugin;
