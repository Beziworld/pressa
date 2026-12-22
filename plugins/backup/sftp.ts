import { createHash } from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import ssh2, { type FileEntryWithStats, type SFTPWrapper } from 'ssh2';
import { t } from '@/core/i18n';
import type { StoredFile } from '@/core/s3';

/** A folder on another server, reached over SFTP. `print` is the known fingerprint of that server. */
export interface Server { host: string; port: number; user: string; password: string; print: string }
export class UnknownServer extends Error {
  readonly print: string;
  constructor(print: string, known: string) {
    super(known ? t('Serwer przedstawia się innym kluczem niż wcześniej. Ktoś mógł się pod niego podszyć albo serwer został wymieniony. Nowy odcisk: {print}', { print }) : t('Najpierw sprawdź połączenie na ekranie kopii, żeby zapamiętać klucz serwera.'));
    this.print = print;
  }
}
const printOf = (key: Buffer): string => `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;

/** Connects, does the work and always hangs up. The server has to show the known key before the password is sent. */
async function visit<T>(server: Server, work: (sftp: SFTPWrapper) => Promise<T>): Promise<T> {
  const client = new ssh2.Client();
  let seen = '';
  // Late words of a connection that is already over have nobody to go to.
  client.on('error', () => undefined);
  try {
    const sftp = await new Promise<SFTPWrapper>((done, fail) => {
      client.on('ready', () => client.sftp((error, session) => (error ? fail(error) : done(session))));
      client.on('error', (error) => fail(seen && seen !== server.print ? new UnknownServer(seen, server.print) : error));
      client.on('close', () => fail(new Error(t('Serwer przerwał połączenie.'))));
      client.connect({ host: server.host, port: server.port, username: server.user, password: server.password, readyTimeout: 15_000, keepaliveInterval: 20_000, hostVerifier: (key: Buffer) => { seen = printOf(key); return seen === server.print; } });
    });
    return await work(sftp);
  } catch (error) {
    if (error instanceof UnknownServer) throw error;
    const { level, code, message } = error as { level?: string; code?: unknown; message: string };
    if (level === 'client-authentication') throw new Error(t('Serwer nie przyjął nazwy użytkownika albo hasła.'));
    if (code === 2) throw Object.assign(new Error(t('Na serwerze nie ma tego pliku albo folderu.')), { absent: true });
    if (code === 3) throw new Error(t('To konto nie ma na serwerze prawa do tej operacji.'));
    throw new Error(t('Nie udało się połączyć z magazynem: {reason}', { reason: message }));
  } finally {
    client.end();
  }
}
/** The file is closed on the server a moment after its last byte, and hanging up before that is an error nobody would catch. */
const shut = (file: NodeJS.EventEmitter): Promise<void> => new Promise((done) => { file.once('close', () => done()); file.once('error', () => done()); });
const ask = <T>(run: (done: (error: Error | null | undefined, value?: T) => void) => void): Promise<T> => new Promise((done, fail) => run((error, value) => (error ? fail(error) : done(value as T))));

/** Fingerprint a server shows now, without sending the password to it. */
export async function meetServer(server: Omit<Server, 'print'>): Promise<string> {
  try { await visit({ ...server, print: '' }, async () => undefined); } catch (error) { if (error instanceof UnknownServer) return error.print; throw error; }
  throw new Error(t('Serwer przerwał połączenie.'));
}
export const putRemote = (server: Server, name: string, source: AsyncIterable<Buffer>): Promise<number> => visit(server, async (sftp) => {
  let folder = '';
  for (const part of path.posix.dirname(name).split('/').filter(Boolean)) { folder = folder ? `${folder}/${part}` : `${name.startsWith('/') ? '/' : ''}${part}`; await ask<void>((done) => sftp.mkdir(folder, done)).catch(() => undefined); }
  let size = 0;
  async function* counted(): AsyncGenerator<Buffer> { for await (const part of source) { size += part.length; yield part; } }
  // The name appears only when the whole file is there, so a broken transfer never looks like a copy.
  const draft = `${name}.part`;
  try {
    const target = sftp.createWriteStream(draft, { mode: 0o600 });
    const closed = shut(target);
    await pipeline(Readable.from(counted()), target);
    await closed;
    const stored = await ask<{ size: number }>((done) => sftp.stat(draft, done));
    if (stored.size !== size) throw new Error(t('Plik w magazynie ma inny rozmiar niż wysłany.'));
    await ask<void>((done) => sftp.unlink(name, done)).catch(() => undefined);
    await ask<void>((done) => sftp.rename(draft, name, done));
  } catch (error) {
    await ask<void>((done) => sftp.unlink(draft, done)).catch(() => undefined);
    throw error;
  }
  return size;
});
export const getRemote = (server: Server, name: string): Promise<Buffer> => visit(server, async (sftp) => {
  const file = sftp.createReadStream(name);
  const closed = shut(file);
  const parts: Buffer[] = [];
  for await (const part of file) parts.push(part as Buffer);
  await closed;
  return Buffer.concat(parts);
});
export const deleteRemote = (server: Server, name: string): Promise<void> => visit(server, (sftp) => ask<void>((done) => sftp.unlink(name, done)));
/** Files of a folder, the newest first. A folder that is not there yet is empty. */
export const listRemote = (server: Server, folder: string): Promise<StoredFile[]> => visit(server, async (sftp) => {
  const list = await ask<FileEntryWithStats[]>((done) => sftp.readdir(folder, done)).catch((error) => { if (error.code === 2) return []; throw error; });
  return list.filter((item) => item.attrs.isFile()).map((item) => ({ name: `${folder}/${item.filename}`, size: item.attrs.size, at: new Date(item.attrs.mtime * 1000).toISOString() })).sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
});
