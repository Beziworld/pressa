import nodemailer, { type Transporter } from 'nodemailer';
import { secret } from '@/core/fields';
import type { Message } from '@/core/mail';
import { APIS, PRESETS, sendByApi, type Access } from './services';

type Settings = Record<string, any>;
export interface Line {
  /** Empty when the settings are not complete. */ host: string;
  send: (message: Message) => Promise<void>;
}
interface Server {
  host: string;
  port: number;
  secure: boolean;
  requireTLS?: boolean;
  ignoreTLS?: boolean;
  user?: string;
  pass?: string;
}

/** Time without a letter after which an open connection is closed. */
const IDLE = 10_000;
const open = new Map<string, { transport: Transporter; busy: number; timer?: NodeJS.Timeout }>();
/**
 * One connection carries letter after letter, because meeting the server anew takes longer than the
 * letter itself and many servers refuse a client that keeps knocking. A change of the settings gives
 * another key, so an old connection is never used with them.
 */
async function sendBySmtp({ user, pass, ...server }: Server, message: Message): Promise<void> {
  const key = JSON.stringify([server, user, pass]);
  let line = open.get(key);
  if (!line) {
    line = {
      busy: 0,
      transport: nodemailer.createTransport({
        ...server,
        pool: true,
        maxConnections: 2,
        maxMessages: 100,
        auth: user ? { user, pass } : undefined,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      }) as Transporter,
    };
    open.set(key, line);
  }
  const current = line;
  clearTimeout(current.timer);
  current.busy++;
  try {
    await current.transport.sendMail(message);
  } finally {
    current.busy--;
    clearTimeout(current.timer);
    current.timer = setTimeout(() => {
      if (current.busy) return;
      if (open.get(key) === current) open.delete(key);
      current.transport.close();
    }, IDLE);
  }
}

/** A way out for letters, read from settings whose names begin with `prefix`. */
export function lineOf(settings: Settings, prefix: '' | 'b_' = ''): Line {
  const value = (name: string): any => settings[`${prefix}${name}`];
  const service = String(value('service') ?? '');
  const access: Access = {
    key: secret(value('key')),
    domain: String(value('domain') ?? '').trim(),
    region: String((service === 'ses' ? value('aws_region') : value('region')) ?? ''),
  };
  if (Object.hasOwn(APIS, service)) return { host: access.key && service, send: (message) => sendByApi(service, message, access) };
  const ready = Object.hasOwn(PRESETS, service) ? PRESETS[service] : null;
  const server: Server = ready
    ? {
        host: value('login') ? ready.host(access) : '',
        port: ready.port,
        secure: ready.port === 465,
        requireTLS: true,
        user: value('login'),
        pass: secret(value('pass')),
      }
    : {
        host: prefix && service !== 'smtp' ? '' : String(value('host') ?? ''),
        port: Number(value('port')) || 587,
        secure: value('security') === 'tls',
        requireTLS: value('security') !== 'tls' && value('security') !== 'none',
        ignoreTLS: value('security') === 'none',
        user: value('user'),
        pass: secret(value('password')),
      };
  return { host: server.host, send: (message) => sendBySmtp(server, message) };
}
/** Access given on the server goes before the settings in the panel. */
export function lineOfServer(env: NodeJS.ProcessEnv): Line {
  const port = Number(env.SMTP_PORT || 587);
  const server = { host: env.SMTP_HOST!, port, secure: port === 465, requireTLS: port === 587, user: env.SMTP_USER, pass: env.SMTP_PASS };
  return { host: server.host, send: (message) => sendBySmtp(server, message) };
}

/** Faults of the service and not of the letter, so another service may still take it. */
export function isFault(error: any): boolean {
  if (error?.access || error?.code === 'EAUTH' || error?.code === 'ENOAUTH') return true;
  const status = Number(error?.responseCode) || 0;
  return status ? status < 500 : true;
}
/** How long a service that failed is left alone, so each letter does not wait for it again. */
const REST = 5 * 60_000;
let resting = 0;
export const wake = (): void => void (resting = 0);
/** Sends by the first way, and by the second one when the first is out of order. `told` hears about each change. */
export async function sendBy(first: Line, second: Line | null, message: Message, told: (fault: string) => void): Promise<void> {
  if (!second?.host) return first.send(message);
  if (Date.now() >= resting)
    try {
      await first.send(message);
      resting = 0;
      return told('');
    } catch (error) {
      if (!isFault(error)) throw error;
      resting = Date.now() + REST;
      told((error as Error).message);
    }
  await second.send(message);
}
