import nodemailer from 'nodemailer';
import { applyFilters } from './hooks.ts';
import { option } from './options.ts';

export interface Message { to: string; subject: string; html: string; text?: string; from?: string; replyTo?: string }
export interface Transport { name: string; send: (message: Message) => Promise<void> }

const sendmail: Transport = {
  name: 'sendmail',
  send: async (message) => { await nodemailer.createTransport({ sendmail: true, newline: 'unix', path: '/usr/sbin/sendmail' }).sendMail(message); },
};

/** Sends through the transport chosen by a plugin (SMTP), or the local sendmail when none is active. */
export async function sendMail(message: Message): Promise<void> {
  const from = option('admin_email') ? `"${option('site_title').replace(/["\r\n]/g, '')}" <${option('admin_email')}>` : undefined;
  const prepared = await applyFilters('mail', {
    from,
    text: message.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    ...message,
    subject: message.subject.replace(/[\r\n]+/g, ' '),
  });
  const transport = (await applyFilters('mail.transport', null)) ?? sendmail;
  await transport.send(prepared);
}
