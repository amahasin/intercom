/**
 * M6.31: Windows reserves blocks of ports at boot (Hyper-V, WSL, Docker) and refuses to let a
 * program listen on them. InterCom used to listen on one fixed UDP port and not start without it.
 * Now beacons go to several ports, a PC listens on as many as it is allowed, and one that can hear
 * none is reached by the links colleagues open to it. Real UDP and TLS on loopback; a port Windows
 * would refuse is simulated with the driver's `refuse` hook (a reserved port cannot be made here).
 */
import dgram from 'node:dgram';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Core,
  createTlsTransport,
  encodeBeacon,
  generateIdentityKeyPair,
  LOOPBACK_ONLY,
  silentLogger,
  UdpDiscoveryDriver,
  userIdFromSpki,
} from '@officemesh/core';
import { InsecureTestKeyProtector } from '@officemesh/core/testing';
import { BEACON_PORT, BEACON_PORTS, BeaconBody } from '@officemesh/protocol';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

type DriverOptions = Parameters<typeof UdpDiscoveryDriver.open>[0];

/** A port the OS will let this process listen on (an ephemeral one is never reserved). */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', () => {
      const { port } = socket.address();
      socket.close(() => resolve(port));
    });
  });
}

async function driver(options: Partial<DriverOptions>): Promise<UdpDiscoveryDriver> {
  const d = await UdpDiscoveryDriver.open({
    logger: silentLogger,
    interfaces: LOOPBACK_ONLY,
    ...options,
  });
  cleanups.push(() => d.close());
  return d;
}

async function waitFor(cond: () => boolean, timeoutMs: number): Promise<void> {
  const started = performance.now();
  while (!cond()) {
    if (performance.now() - started > timeoutMs) throw new Error(`timed out after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'officemesh-ports-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}

async function peer(root: string, profile: string, name: string, discovery: UdpDiscoveryDriver) {
  const core = await Core.start({
    dataDir: join(root, profile),
    profile,
    appVersion: 'test',
    keyProtector: new InsecureTestKeyProtector(),
    logger: silentLogger,
    defaultDisplayName: async () => name,
    network: {
      discovery,
      transport: (identity) =>
        createTlsTransport(identity, { port: 0, host: '127.0.0.1', logger: silentLogger }),
    },
  });
  cleanups.push(() => core.close());
  return core;
}

/** The texts in a conversation, or none while the colleague has not heard of it yet. */
const textsOf = (core: Core, convId: string): string[] => {
  try {
    return core.listMessages(convId).map((m) => m.text ?? '');
  } catch {
    return [];
  }
};

const sees = (core: Core, userId: string) =>
  core.people().some((p) => p.userId === userId && p.online && p.displayName);

describe('M6.31 beacon ports', () => {
  it('sends to several ports, far apart, with the old one first', () => {
    expect(BEACON_PORTS[0]).toBe(BEACON_PORT);
    expect(new Set(BEACON_PORTS).size).toBe(BEACON_PORTS.length);
    // Windows reserves blocks of about a hundred ports: none of these are close to another.
    const sorted = [...BEACON_PORTS].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++)
      expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThan(1_000);
  });

  it('a beacon with the new flag is read, and one without it still is (older builds)', () => {
    const keys = generateIdentityKeyPair();
    const body = {
      v: 1,
      kind: 'alive',
      userId: userIdFromSpki(keys.spki),
      pub: keys.spki.toString('base64url'),
      port: 47801,
      presence: 'available',
      profileVer: 1,
      ts: Date.now(),
    };
    expect(BeaconBody.safeParse(body).success).toBe(true);
    expect(BeaconBody.safeParse({ ...body, deaf: true }).data?.deaf).toBe(true);
    expect(BeaconBody.safeParse({ ...body, deaf: 'yes' }).success).toBe(false);
  });
});

describe('M6.31 the driver when Windows refuses ports', () => {
  it('starts, and listens on the ports it is allowed', async () => {
    const [a, b, c] = [await freePort(), await freePort(), await freePort()];
    const d = await driver({ ports: [a, b, c], refuse: (port) => port === b });
    expect(d.reach()).toEqual({ listening: [a, c].sort((x, y) => x - y), total: 3, legacy: true });
  });

  it('knows when the old port is the one it could not take', async () => {
    const [a, b] = [await freePort(), await freePort()];
    const d = await driver({ ports: [a, b], refuse: (port) => port === a });
    expect(d.reach()).toEqual({ listening: [b], total: 2, legacy: false });
  });

  it('starts even when every port is refused, and still sends', async () => {
    const [a, b] = [await freePort(), await freePort()];
    const listener = await driver({ ports: [a, b] });
    const heard: number[] = [];
    listener.onDatagram((d) => heard.push(d.length));
    const deaf = await driver({ ports: [a, b], refuse: () => true });
    expect(deaf.reach()).toEqual({ listening: [], total: 2, legacy: false });
    deaf.send(new Uint8Array([1, 2, 3]));
    await waitFor(() => heard.length > 0, 3_000);
    expect(heard).toEqual([3]);
  });

  it('hears a beacon once though it was sent to every port', async () => {
    const ports = [await freePort(), await freePort(), await freePort()];
    const listener = await driver({ ports });
    const heard: Uint8Array[] = [];
    listener.onDatagram((d) => heard.push(d));
    const sender = await driver({ ports });
    sender.send(new Uint8Array([7, 7, 7]));
    await waitFor(() => heard.length > 0, 3_000);
    await new Promise((r) => setTimeout(r, 500));
    expect(heard).toHaveLength(1);
  });

  it('listens on a port again when Windows lets go of it, and says so', async () => {
    const [a, b] = [await freePort(), await freePort()];
    let reserved = true;
    const d = await driver({
      ports: [a, b],
      rebindMs: 100,
      refuse: (port) => reserved && port === a,
    });
    expect(d.reach().listening).toEqual([b]);
    let told = 0;
    d.onNetworkChange(() => told++);
    reserved = false;
    await waitFor(() => d.reach().legacy, 3_000);
    expect(d.reach().listening).toEqual([a, b].sort((x, y) => x - y));
    expect(told).toBeGreaterThan(0);
  });
});

describe('M6.31 colleagues are found when this PC cannot listen', () => {
  it('on the old port only: a colleague that sends to the other ports is still heard', async () => {
    const root = tempRoot();
    const [old, other] = [await freePort(), await freePort()];
    // Alice could not take the old port; Bob (a new build) sends to both.
    const alice = await peer(
      root,
      'alice',
      'Asha Rahman',
      await driver({ ports: [old, other], refuse: (p) => p === old }),
    );
    const bob = await peer(root, 'bob', 'Bilal Chowdhury', await driver({ ports: [old, other] }));
    await waitFor(() => sees(alice, bob.userId) && sees(bob, alice.userId), 15_000);
  });

  it('on no port at all: colleagues link to it, and it sees them over the link', async () => {
    const root = tempRoot();
    const port = await freePort();
    const alice = await peer(
      root,
      'alice',
      'Asha Rahman',
      await driver({ ports: [port], refuse: () => true }),
    );
    const bob = await peer(root, 'bob', 'Bilal Chowdhury', await driver({ ports: [port] }));
    const carol = await peer(root, 'carol', 'Chitra Das', await driver({ ports: [port] }));
    await waitFor(
      () =>
        sees(bob, alice.userId) &&
        sees(alice, bob.userId) &&
        sees(alice, carol.userId) &&
        sees(carol, alice.userId),
      20_000,
    );
    // Alice hears no beacon, so her colleagues are kept up to date over their links.
    expect(alice.network!.isRemote(bob.userId)).toBe(true);
    expect(alice.network!.links.isReady(bob.userId)).toBe(true);
    expect(alice.network!.discoveryReach).toEqual({ listening: [], total: 1, legacy: false });
    expect(alice.networkStatus().discoveryPorts).toEqual({ listening: [], total: 1 });

    // Bob's beacons do not reach her, so a change of his status goes to her over the link.
    bob.setPresence('away');
    await waitFor(
      () => alice.people().some((p) => p.userId === bob.userId && p.presence === 'away'),
      15_000,
    );

    // And a message gets through.
    const conv = alice.openDirect(bob.userId);
    alice.sendMessage(conv.convId, 'Can you hear me?');
    await waitFor(() => textsOf(bob, conv.convId).includes('Can you hear me?'), 10_000);
    await waitFor(() => alice.listMessages(conv.convId)[0]?.status === 'delivered', 10_000);
  });

  it(
    'a colleague on an older build (the old port only) is found again by its last address',
    { timeout: 90_000 },
    async () => {
      const root = tempRoot();
      const [old, other] = [await freePort(), await freePort()];
      // Bob is a build before 0.20.1: he sends to, and listens on, the old port only.
      const bob = await peer(root, 'bob', 'Bilal Chowdhury', await driver({ ports: [old] }));
      let alice = await peer(root, 'alice', 'Asha Rahman', await driver({ ports: [old, other] }));
      await waitFor(() => sees(alice, bob.userId) && sees(bob, alice.userId), 15_000);
      // Her next beacon is heard in 5 s: until then she knows Bob only by his link, which has no address.
      await waitFor(() => alice.network!.directory.get(bob.userId)?.address !== undefined, 15_000);
      const aliceId = alice.userId;
      await alice.close();
      await waitFor(() => !sees(bob, aliceId), 10_000);

      // Alice starts again on a PC where Windows now reserves the old port.
      alice = await peer(
        root,
        'alice',
        'Asha Rahman',
        await driver({ ports: [old, other], refuse: (p) => p === old }),
      );
      expect(alice.network!.discoveryReach).toMatchObject({ legacy: false, listening: [other] });
      // Bob's beacons go to the old port and are not heard: she looks for him by his last address.
      await waitFor(() => sees(alice, bob.userId), 40_000);
      expect(alice.network!.links.isReady(bob.userId)).toBe(true);
    },
  );
});

describe('M6.31 the beacon blaster still counts for the CPU budget', () => {
  it('a single port (as the tests configure it) behaves as before', async () => {
    const port = await freePort();
    const d = await driver({ port });
    expect(d.reach()).toEqual({ listening: [port], total: 1, legacy: true });
    const keys = generateIdentityKeyPair();
    const heard: Uint8Array[] = [];
    d.onDatagram((x) => heard.push(x));
    d.send(
      encodeBeacon(
        { ...keys, userId: userIdFromSpki(keys.spki) },
        { kind: 'alive', port: 9, presence: 'available', profileVer: 1, ts: Date.now() },
      ),
    );
    await waitFor(() => heard.length > 0, 3_000);
  });
});
