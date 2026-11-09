import dgram from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { BEACON_MULTICAST_GROUP, BEACON_PORTS } from '@officemesh/protocol';
import type { DatagramSource, DiscoveryDriver, DiscoveryReach, Logger } from '../interfaces.ts';

export interface Iface {
  address: string;
  broadcast: string;
}

export const LOOPBACK_ONLY = (): Iface[] => [
  { address: '127.0.0.1', broadcast: '127.255.255.255' },
];

/** Usable IPv4 interfaces, or loopback alone when the PC has no network. */
export function ipv4Interfaces(): Iface[] {
  const out: Iface[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const addr = info.address.split('.').map(Number);
      const mask = info.netmask.split('.').map(Number);
      const broadcast = addr.map((b, i) => (b | (~mask[i]! & 0xff)) & 0xff).join('.');
      out.push({ address: info.address, broadcast });
    }
  }
  if (out.length === 0) out.push({ address: '127.0.0.1', broadcast: '127.255.255.255' });
  return out.sort((a, b) => a.address.localeCompare(b.address));
}

export interface UdpDiscoveryOptions {
  /** One port only (tests, to stay off the real LAN). Default: every beacon port. */
  port?: number;
  /** The ports to send to and listen on; the first is the one older builds use. */
  ports?: readonly number[];
  /** Tests: ports to treat as reserved by Windows (listening on them fails with EACCES). */
  refuse?: (port: number) => boolean;
  group?: string;
  logger: Logger;
  /** How often to look for interface changes. */
  interfacePollMs?: number;
  /** How often to try again the ports Windows would not let this PC listen on. */
  rebindMs?: number;
  /** Override interface selection (tests pin discovery to loopback). */
  interfaces?: () => Iface[];
}

/** The same datagram arriving on several of our ports (it was sent to each) is handled once. */
const DUPLICATE_WINDOW_MS = 1_500;
const DUPLICATE_CACHE_LIMIT = 2_000;

/**
 * Beacons over UDP multicast (TTL 1) with subnet broadcast as a fallback, on every active
 * IPv4 interface. Each beacon goes to every beacon port; this PC listens on as many of them as
 * Windows allows (it reserves blocks of ports at boot, and a listener there gets EACCES), and
 * needs just one. A port it could not take is tried again now and then. One send socket per
 * interface pins the outgoing interface.
 */
export class UdpDiscoveryDriver implements DiscoveryDriver {
  private readonly ports: readonly number[];
  private readonly refuseHook: ((port: number) => boolean) | undefined;
  private readonly group: string;
  private readonly logger: Logger;
  /** The sockets listening, by port. */
  private readonly recvs = new Map<number, dgram.Socket>();
  private readonly senders = new Map<string, { socket: dgram.Socket; iface: Iface }>();
  private readonly listeners = new Set<(d: Uint8Array, from: DatagramSource) => void>();
  private readonly changeListeners = new Set<() => void>();
  /** `port@address`: the interfaces each listening socket has joined the group on. */
  private joined = new Set<string>();
  private readonly refused = new Set<number>();
  private readonly recent = new Map<string, number>();
  private readonly listInterfaces: () => Iface[];
  private poll: NodeJS.Timeout | undefined;
  private rebind: NodeJS.Timeout | undefined;
  private closed = false;
  /** Sends handed to the OS but not yet completed; close waits for them (the quit `bye`). */
  private inflight = 0;
  private drained: (() => void) | undefined;

  private constructor(options: UdpDiscoveryOptions) {
    this.ports = options.ports ?? (options.port !== undefined ? [options.port] : BEACON_PORTS);
    this.refuseHook = options.refuse;
    this.group = options.group ?? BEACON_MULTICAST_GROUP;
    this.logger = options.logger;
    this.listInterfaces = options.interfaces ?? ipv4Interfaces;
  }

  /** Never rejects because a port was refused: see `reach` for what could be listened on. */
  static async open(options: UdpDiscoveryOptions): Promise<UdpDiscoveryDriver> {
    const driver = new UdpDiscoveryDriver(options);
    await driver.start(options.interfacePollMs ?? 5_000, options.rebindMs ?? 30_000);
    return driver;
  }

  reach(): DiscoveryReach {
    return {
      listening: [...this.recvs.keys()].sort((a, b) => a - b),
      total: this.ports.length,
      legacy: this.recvs.has(this.ports[0]!),
    };
  }

  private async start(pollMs: number, rebindMs: number): Promise<void> {
    for (const port of this.ports) await this.listenOn(port);
    if (this.recvs.size === 0) {
      this.logger.warn(
        'no beacon port could be listened on; colleagues will open links to this PC instead',
        { ports: this.ports },
      );
    }
    await this.refresh();
    this.poll = setInterval(() => void this.refresh(), pollMs);
    this.poll.unref();
    if (this.recvs.size < this.ports.length) {
      this.rebind = setInterval(() => void this.listenAgain(), rebindMs);
      this.rebind.unref();
    }
  }

  /** Listen on one port; false (and a note in the log) when Windows or another program refuses. */
  private listenOn(port: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const refuse = (err: NodeJS.ErrnoException) => {
        try {
          socket.close();
        } catch {
          // Never bound: nothing to close.
        }
        // Said once; the retries stay quiet.
        const note = { port, code: err.code, err: err.message };
        if (this.refused.has(port)) this.logger.debug('beacon port unavailable', note);
        else this.logger.warn('beacon port unavailable', note);
        this.refused.add(port);
        resolve(false);
      };
      const bound = () => {
        socket.off('error', refuse);
        if (this.closed) {
          socket.close();
          resolve(false);
          return;
        }
        socket.on('error', (err) =>
          this.logger.warn('discovery socket error', { port, err: err.message }),
        );
        socket.on('message', (msg, rinfo) => {
          if (this.duplicate(msg, rinfo.address)) return;
          const from = { address: rinfo.address, port: rinfo.port };
          for (const l of this.listeners) l(msg, from);
        });
        this.recvs.set(port, socket);
        this.refused.delete(port);
        resolve(true);
      };
      socket.once('error', refuse);
      if (this.refuseHook?.(port)) {
        refuse(Object.assign(new Error(`bind EACCES 0.0.0.0:${port}`), { code: 'EACCES' }));
        return;
      }
      try {
        socket.bind({ port, address: '0.0.0.0', exclusive: false }, bound);
      } catch (err) {
        // A port number that cannot be bound at all is thrown, not emitted.
        refuse(err as NodeJS.ErrnoException);
      }
    });
  }

  /** Try the ports we could not listen on; join and tell colleagues when one comes free. */
  private async listenAgain(): Promise<void> {
    if (this.closed) return;
    let gained = false;
    for (const port of this.ports) {
      if (!this.recvs.has(port) && (await this.listenOn(port))) {
        this.logger.info('listening on a beacon port again', { port });
        gained = true;
      }
    }
    if (!gained) return;
    await this.refresh();
    if (this.recvs.size === this.ports.length) clearInterval(this.rebind);
    for (const l of this.changeListeners) l();
  }

  private duplicate(msg: Buffer, address: string): boolean {
    const now = Date.now();
    if (this.recent.size > DUPLICATE_CACHE_LIMIT) this.recent.clear();
    const key = `${address}|${msg.toString('latin1')}`;
    const seen = this.recent.get(key);
    if (seen !== undefined && now - seen < DUPLICATE_WINDOW_MS) return true;
    this.recent.set(key, now);
    if (this.recent.size > 256) {
      for (const [k, at] of this.recent) if (now - at >= DUPLICATE_WINDOW_MS) this.recent.delete(k);
    }
    return false;
  }

  /** Re-read interfaces; join and open senders for new ones, drop gone ones. */
  private async refresh(): Promise<void> {
    if (this.closed) return;
    const ifaces = this.listInterfaces();
    const wanted = new Set(ifaces.map((i) => i.address));
    let changed = false;

    for (const [address, sender] of this.senders) {
      if (wanted.has(address)) continue;
      sender.socket.close();
      this.senders.delete(address);
      changed = true;
    }
    for (const key of this.joined) {
      const at = key.indexOf('@');
      const port = Number(key.slice(0, at));
      const address = key.slice(at + 1);
      if (wanted.has(address)) continue;
      try {
        this.recvs.get(port)?.dropMembership(this.group, address);
      } catch {
        // The interface is already gone.
      }
      this.joined.delete(key);
    }
    for (const iface of ifaces) {
      for (const [port, recv] of this.recvs) {
        const key = `${port}@${iface.address}`;
        if (this.joined.has(key)) continue;
        try {
          recv.addMembership(this.group, iface.address);
          this.joined.add(key);
        } catch (err) {
          this.logger.warn('could not join multicast group', {
            port,
            iface: iface.address,
            err: String(err),
          });
        }
      }
      if (!this.senders.has(iface.address)) {
        try {
          this.senders.set(iface.address, { socket: await this.openSender(iface), iface });
          changed = true;
        } catch (err) {
          this.logger.warn('could not open beacon sender', {
            iface: iface.address,
            err: String(err),
          });
        }
      }
    }
    if (changed && this.joined.size + this.senders.size > 0) {
      for (const l of this.changeListeners) l();
    }
  }

  private openSender(iface: Iface): Promise<dgram.Socket> {
    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.once('error', reject);
      socket.bind({ address: iface.address, port: 0 }, () => {
        socket.off('error', reject);
        socket.on('error', (err) =>
          this.logger.debug('beacon send error', { iface: iface.address, err: err.message }),
        );
        socket.setBroadcast(true);
        socket.setMulticastTTL(1);
        socket.setMulticastLoopback(true);
        socket.setMulticastInterface(iface.address);
        resolve(socket);
      });
    });
  }

  /** To every beacon port, listened on or not: sending to a reserved port is allowed. */
  send(datagram: Uint8Array): void {
    if (this.closed) return;
    const done = () => {
      if (--this.inflight === 0) this.drained?.();
    };
    for (const { socket, iface } of this.senders.values()) {
      for (const port of this.ports) {
        const targets =
          // A /32 interface (typical for VPNs) has no subnet to broadcast to.
          iface.broadcast !== iface.address ? [this.group, iface.broadcast] : [this.group];
        for (const target of targets) {
          this.inflight++;
          try {
            socket.send(datagram, port, target, done);
          } catch (err) {
            done();
            this.logger.debug('beacon send failed', { port, err: String(err) });
          }
        }
      }
    }
  }

  onDatagram(listener: (datagram: Uint8Array, from: DatagramSource) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onNetworkChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  get interfaceCount(): number {
    return this.senders.size;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.poll);
    clearInterval(this.rebind);
    // Closing a socket cancels queued sends: let the final `bye` leave first.
    if (this.inflight > 0) {
      await new Promise<void>((resolve) => {
        this.drained = resolve;
        setTimeout(resolve, 500).unref();
      });
    }
    this.listeners.clear();
    this.changeListeners.clear();
    const closing = [...this.senders.values()].map(
      ({ socket }) => new Promise<void>((r) => socket.close(() => r())),
    );
    for (const recv of this.recvs.values())
      closing.push(new Promise<void>((r) => recv.close(() => r())));
    this.senders.clear();
    this.recvs.clear();
    await Promise.all(closing);
  }
}
