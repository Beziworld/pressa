import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import ssh2, { type FileEntryWithStats, type SFTPWrapper } from 'ssh2';
import { t } from '@/core/i18n';
import type { StoredFile } from '@/core/s3';

/** A folder on another server, reached over SFTP. `print` is the known fingerprint of that server. */
export interface Server {
  host: string;
  port: number;
  user: string;
  password: string;
  print: string;
}
export class UnknownServer extends Error {
  readonly print: string;
  constructor(print: string, known: string) {
    super(
      known
        ? t(
            'Serwer przedstawia się innym kluczem niż wcześniej. Ktoś mógł się pod niego podszyć albo serwer został wymieniony. Nowy odcisk: {print}',
            { print },
          )
        : t('Najpierw sprawdź połączenie na ekranie kopii, żeby zapamiętać klucz serwera.'),
    );
    this.print = print;
  }
}
const STALLED = 90_000;
const printOf = (key: Buffer): string => `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;

/** `quiet` ends the watch for silence; `onSilence` lets the work itself stop first, instead of being left behind. */
interface Watch {
  quiet(): void;
  onSilence?: (error: Error) => void;
}
/** Connects, does the work and always hangs up. The server has to show the known key before the password is sent. */
async function visit<T>(server: Server, work: (sftp: SFTPWrapper, alive: () => void, watch: Watch) => Promise<T>): Promise<T> {
  const client = new ssh2.Client();
  // A server may keep the connection and still stop answering, so silence that lasts ends the visit.
  let silence: NodeJS.Timeout | undefined;
  let stalled: (error: Error) => void = () => undefined;
  const silent = new Promise<never>((_, fail) => {
    stalled = fail;
  });
  silent.catch(() => undefined);
  const alive = (): void => {
    clearTimeout(silence);
    silence = setTimeout(() => (watch.onSilence ?? stalled)(new Error(t('Serwer przestał odpowiadać.'))), STALLED);
  };
  const watch: Watch = { quiet: () => clearTimeout(silence) };
  let seen = '';
  // Late words of a connection that is already over have nobody to go to.
  client.on('error', () => undefined);
  try {
    const sftp = await new Promise<SFTPWrapper>((done, fail) => {
      // Questions and answers are short, and waiting to send them together only slows them down.
      client.on('handshake', () => client.setNoDelay(true));
      client.on('ready', () => client.sftp((error, session) => (error ? fail(error) : done(session))));
      client.on('error', (error) => fail(seen && seen !== server.print ? new UnknownServer(seen, server.print) : error));
      client.on('close', () => fail(new Error(t('Serwer przerwał połączenie.'))));
      client.connect({
        host: server.host,
        port: server.port,
        username: server.user,
        password: server.password,
        readyTimeout: 15_000,
        keepaliveInterval: 20_000,
        hostVerifier: (key: Buffer) => {
          seen = printOf(key);
          return seen === server.print;
        },
      });
    });
    // A line that is cut ends the work at once, without waiting for the silence.
    client.on('close', () => (watch.onSilence ?? stalled)(new Error(t('Serwer przerwał połączenie.'))));
    alive();
    return await Promise.race([work(sftp, alive, watch), silent]);
  } catch (error) {
    if (error instanceof UnknownServer) throw error;
    const { level, code, message } = error as { level?: string; code?: unknown; message: string };
    if (level === 'client-authentication') throw new Error(t('Serwer nie przyjął nazwy użytkownika albo hasła.'));
    if (code === 2) throw Object.assign(new Error(t('Na serwerze nie ma tego pliku albo folderu.')), { absent: true });
    if (code === 3) throw new Error(t('To konto nie ma na serwerze prawa do tej operacji.'));
    throw new Error(t('Nie udało się połączyć z magazynem: {reason}', { reason: message }));
  } finally {
    clearTimeout(silence);
    client.end();
    // A server that does not say goodbye would otherwise hold the connection open.
    setTimeout(() => client.destroy(), 500).unref();
  }
}
/** The file is closed on the server a moment after its last byte, and hanging up before that is an error nobody would catch. */
const shut = (file: NodeJS.EventEmitter): Promise<void> => {
  const closed = new Promise<void>((done, fail) => {
    file.once('close', () => done());
    file.once('error', fail);
  });
  // Whoever reads or writes hears of the error first.
  closed.catch(() => undefined);
  return closed;
};
const ask = <T>(run: (done: (error: Error | null | undefined, value?: T) => void) => void): Promise<T> =>
  new Promise((done, fail) => run((error, value) => (error ? fail(error) : done(value as T))));

/** Fingerprint a server shows now, without sending the password to it. */
export async function meetServer(server: Omit<Server, 'print'>): Promise<string> {
  try {
    await visit({ ...server, password: '', print: '' }, async () => undefined);
  } catch (error) {
    if (error instanceof UnknownServer) return error.print;
    throw error;
  }
  throw new Error(t('Serwer przerwał połączenie.'));
}
/** Name of the unfinished file on the server, by which a broken transfer can go on. */
export interface Going {
  known?: string;
  save?: (draft: string) => Promise<void>;
}
export const putRemote = (server: Server, name: string, source: AsyncIterable<Buffer>, { known, save }: Going = {}): Promise<number> =>
  visit(server, async (sftp, alive, watch) => {
    let folder = '';
    for (const part of path.posix.dirname(name).split('/').filter(Boolean)) {
      folder = folder ? `${folder}/${part}` : `${name.startsWith('/') ? '/' : ''}${part}`;
      await ask<void>((done) => sftp.mkdir(folder, done)).catch(() => undefined);
    }
    let size = 0;
    // The name appears only when the whole file is there, so a broken transfer never looks like a copy.
    const draft = known || `${name}.${randomBytes(4).toString('hex')}.part`;
    const there = known
      ? await ask<{ size: number }>((done) => sftp.stat(known, done)).then(
          (file) => file.size,
          () => 0,
        )
      : 0;
    async function* counted(): AsyncGenerator<Buffer> {
      for await (const part of source) {
        alive();
        const skipped = Math.min(part.length, Math.max(0, there - size));
        size += part.length;
        if (skipped < part.length) yield part.subarray(skipped);
      }
    }
    try {
      const target = sftp.createWriteStream(draft, there ? { flags: 'r+', start: there, mode: 0o600 } : { mode: 0o600 });
      if (!known) await save?.(draft);
      const closed = shut(target);
      // Stops the reading of the file here as well, which would otherwise stay open.
      const cut = new AbortController();
      watch.onSilence = (error) => cut.abort(error);
      try {
        await pipeline(Readable.from(counted()), target, { signal: cut.signal });
      } catch (error) {
        throw cut.signal.aborted ? cut.signal.reason : error;
      } finally {
        watch.onSilence = undefined;
      }
      await closed;
      alive();
      const stored = await ask<{ size: number }>((done) => sftp.stat(draft, done));
      if (stored.size !== size) throw new Error(t('Plik w magazynie ma inny rozmiar niż wysłany.'));
      // OpenSSH replaces a file in one step. Elsewhere the old one steps aside first, so there is always a whole copy.
      await ask<void>((done) => sftp.ext_openssh_rename(draft, name, done)).catch(async () => {
        const old = `${draft}.old`;
        const aside = await ask<void>((done) => sftp.rename(name, old, done)).then(
          () => true,
          () => false,
        );
        try {
          await ask<void>((done) => sftp.rename(draft, name, done));
        } catch (error) {
          if (aside) await ask<void>((done) => sftp.rename(old, name, done)).catch(() => undefined);
          throw error;
        }
        if (aside) await ask<void>((done) => sftp.unlink(old, done)).catch(() => undefined);
      });
    } catch (error) {
      // What has arrived waits for the next attempt when somebody remembers its name.
      if (!save) await ask<void>((done) => sftp.unlink(draft, done)).catch(() => undefined);
      throw error;
    }
    return size;
  });
/** Hands a file over as it arrives. What happens after its last byte may take any time, so only the transfer is watched. */
export const useRemote = <T>(server: Server, name: string, use: (body: AsyncIterable<Buffer>) => Promise<T>): Promise<T> =>
  visit(server, async (sftp, alive, watch) => {
    const file = sftp.createReadStream(name);
    const closed = shut(file);
    const silent = new Promise<never>((_, fail) => {
      watch.onSilence = fail;
    });
    silent.catch(() => undefined);
    const source = file[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
    async function* parts(): AsyncGenerator<Buffer> {
      try {
        for (let part = await Promise.race([source.next(), silent]); !part.done; part = await Promise.race([source.next(), silent])) {
          alive();
          yield part.value;
        }
      } finally {
        watch.quiet();
        file.destroy();
      }
    }
    try {
      return await use(parts());
    } finally {
      watch.quiet();
      file.destroy();
      // A connection that is gone never confirms that the file is closed.
      await Promise.race([
        closed.catch(() => undefined),
        new Promise((done) => {
          setTimeout(done, 2000).unref();
        }),
      ]);
    }
  });
export const deleteRemote = (server: Server, name: string): Promise<void> =>
  visit(server, (sftp) => ask<void>((done) => sftp.unlink(name, done)));
/** Files of a folder, the newest first. A folder that is not there yet is empty. */
export const listRemote = (server: Server, folder: string): Promise<StoredFile[]> =>
  visit(server, async (sftp) => {
    const list = await ask<FileEntryWithStats[]>((done) => sftp.readdir(folder, done)).catch((error) => {
      if (error.code === 2) return [];
      throw error;
    });
    return list
      .filter((item) => item.attrs.isFile())
      .map((item) => ({ name: `${folder}/${item.filename}`, size: item.attrs.size, at: new Date(item.attrs.mtime * 1000).toISOString() }))
      .sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
  });
