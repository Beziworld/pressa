import { t } from '@/core/i18n';
import type { Message } from '@/core/mail';

export interface Access {
  key: string;
  domain: string;
  region: string;
}
interface Letter {
  from: { name: string; email: string };
  message: Message;
}
interface Call {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}
/** A service reached over HTTPS, which works also where a hosting blocks the ports of mail. */
interface Api {
  label: string;
  call: (letter: Letter, access: Access) => Call;
}
/** A service reached over SMTP, with everything but the account filled in. */
interface Preset {
  label: string;
  host: (access: Access) => string;
  port: number;
}

const written = ({ from }: Letter): string => (from.name ? `"${from.name.replace(/["\\]/g, '')}" <${from.email}>` : from.email);
export const APIS: Record<string, Api> = {
  brevo: {
    label: 'Brevo',
    call: ({ from, message }, { key }) => ({
      url: 'https://api.brevo.com/v3/smtp/email',
      headers: { 'api-key': key },
      body: {
        sender: from,
        to: [{ email: message.to }],
        ...(message.replyTo ? { replyTo: { email: message.replyTo } } : {}),
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
        ...(message.headers ? { headers: message.headers } : {}),
      },
    }),
  },
  mailgun: {
    label: 'Mailgun',
    call: (letter, { key, domain, region }) => ({
      url: `https://${region === 'eu' ? 'api.eu' : 'api'}.mailgun.net/v3/${encodeURIComponent(domain || letter.from.email.split('@')[1])}/messages`,
      headers: { Authorization: `Basic ${Buffer.from(`api:${key}`).toString('base64')}` },
      body: new URLSearchParams({
        from: written(letter),
        to: letter.message.to,
        subject: letter.message.subject,
        html: letter.message.html,
        text: letter.message.text ?? '',
        ...(letter.message.replyTo ? { 'h:Reply-To': letter.message.replyTo } : {}),
        ...Object.fromEntries(Object.entries(letter.message.headers ?? {}).map(([name, value]) => [`h:${name}`, value])),
      }),
    }),
  },
  postmark: {
    label: 'Postmark',
    call: (letter, { key }) => ({
      url: 'https://api.postmarkapp.com/email',
      headers: { 'X-Postmark-Server-Token': key },
      body: {
        From: written(letter),
        To: letter.message.to,
        ReplyTo: letter.message.replyTo,
        Subject: letter.message.subject,
        HtmlBody: letter.message.html,
        TextBody: letter.message.text,
        MessageStream: 'outbound',
        ...(letter.message.headers ? { Headers: Object.entries(letter.message.headers).map(([Name, Value]) => ({ Name, Value })) } : {}),
      },
    }),
  },
  resend: {
    label: 'Resend',
    call: (letter, { key }) => ({
      url: 'https://api.resend.com/emails',
      headers: { Authorization: `Bearer ${key}` },
      body: {
        from: written(letter),
        to: [letter.message.to],
        reply_to: letter.message.replyTo,
        subject: letter.message.subject,
        html: letter.message.html,
        text: letter.message.text,
        ...(letter.message.headers ? { headers: letter.message.headers } : {}),
      },
    }),
  },
  sendgrid: {
    label: 'SendGrid',
    call: ({ from, message }, { key, region }) => ({
      url: `https://${region === 'eu' ? 'api.eu' : 'api'}.sendgrid.com/v3/mail/send`,
      headers: { Authorization: `Bearer ${key}` },
      body: {
        personalizations: [{ to: [{ email: message.to }] }],
        from,
        ...(message.headers ? { headers: message.headers } : {}),
        ...(message.replyTo ? { reply_to: { email: message.replyTo } } : {}),
        subject: message.subject,
        content: [
          { type: 'text/plain', value: message.text || ' ' },
          { type: 'text/html', value: message.html },
        ],
      },
    }),
  },
};
export const PRESETS: Record<string, Preset> = {
  gmail: { label: 'Gmail / Google Workspace', host: () => 'smtp.gmail.com', port: 465 },
  microsoft: { label: 'Microsoft 365', host: () => 'smtp.office365.com', port: 587 },
  mailjet: { label: 'Mailjet', host: () => 'in-v3.mailjet.com', port: 587 },
  ses: {
    label: 'Amazon SES',
    host: ({ region }) => `email-smtp.${/^[a-z]{2}(-[a-z]+)+-\d$/.test(region) ? region : 'eu-central-1'}.amazonaws.com`,
    port: 587,
  },
};

/** Hands a message to the service. A refusal carries a code the log understands: 4xx is worth repeating, 5xx is not. */
export async function sendByApi(name: string, message: Message, access: Access): Promise<void> {
  const match = /^(?:"([^"]*)" )?<?([^<>]+)>?$/.exec(message.from ?? '');
  if (!match) throw new Error('Brak adresu nadawcy.');
  const { url, headers, body } = APIS[name].call({ from: { name: match[1] ?? '', email: match[2] }, message }, access);
  const form = body instanceof URLSearchParams;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', ...(form ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: form ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    });
  } catch (error) {
    throw Object.assign(new Error(t('Usługa {name} nie odpowiada.', { name: APIS[name].label }), { cause: error }), {
      code: 'ECONNECTION',
    });
  }
  if (response.ok) {
    await response.body?.cancel();
    return;
  }
  const reply = (await response.text().catch(() => '')).slice(0, 2000);
  let reason = reply;
  try {
    const data = JSON.parse(reply);
    reason = data.message ?? data.Message ?? data.errors?.[0]?.message ?? reply;
  } catch {
    /* The service answered with plain text. */
  }
  throw Object.assign(
    new Error(
      t('{name} nie przyjmuje wiadomości ({status}): {reason}', {
        name: APIS[name].label,
        status: response.status,
        reason: String(reason).slice(0, 300),
      }),
    ),
    {
      responseCode: response.status === 429 || response.status >= 500 ? 450 : 550,
      // A wrong key or an unpaid account is a trouble of the service, and not of this letter.
      ...([401, 402, 403].includes(response.status) ? { access: true } : {}),
    },
  );
}
