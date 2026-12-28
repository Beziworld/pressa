import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

/** A door in front of a server that can be shut or go silent, for checks of what a site does then. */
export interface Proxy {
  port: number;
  /** Breaks every connection and refuses new ones. */ cut: () => Promise<void>;
  /** Takes connections and passes nothing on, like a network that swallows packets. */ stall: () => void;
  /** Works again. What waited in a silent connection goes on. */ mend: () => Promise<void>;
  close: () => Promise<void>;
}
export async function openProxy(host: string, port: number): Promise<Proxy> {
  const pairs = new Set<[Socket, Socket]>();
  let silent = false;
  const quiet = (pair: [Socket, Socket]): void => {
    for (const socket of pair)
      if (silent) socket.pause();
      else socket.resume();
  };
  const make = () =>
    createServer((near) => {
      const far = connect(port, host);
      const pair: [Socket, Socket] = [near, far];
      pairs.add(pair);
      for (const [from, to] of [
        [near, far],
        [far, near],
      ]) {
        from.setNoDelay(true);
        from.on('data', (data) => {
          to.write(data);
        });
        from.on('error', () => undefined);
        from.on('close', () => {
          pairs.delete(pair);
          to.destroy();
        });
      }
      quiet(pair);
    });
  let server = make();
  const listen = (at: number): Promise<number> =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(at, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
    });
  const own = await listen(0);
  const cut = async (): Promise<void> => {
    if (!server.listening) return;
    const closed = new Promise((resolve) => {
      server.close(resolve);
    });
    for (const pair of pairs) for (const socket of pair) socket.destroy();
    await closed;
  };
  return {
    port: own,
    cut,
    close: cut,
    stall: () => {
      silent = true;
      for (const pair of pairs) quiet(pair);
    },
    mend: async () => {
      silent = false;
      for (const pair of pairs) quiet(pair);
      if (!server.listening) {
        server = make();
        await listen(own);
      }
    },
  };
}
/** A server that accepts connections and never says a word. */
export async function openSilence(): Promise<{
  port: number;
  /** How many connections it has taken. */ taken: () => number;
  close: () => void;
}> {
  let taken = 0;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    taken++;
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.resume();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    taken: () => taken,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
