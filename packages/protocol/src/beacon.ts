import { z } from 'zod';
import { EpochMs, PublicKeyB64, SignatureB64, UserId } from './common.ts';
import { PresenceState } from './presence.ts';

export const BEACON_MULTICAST_GROUP = '239.255.77.77';
export const BEACON_PORT = 47800;
/**
 * Every port a build sends its beacon to, and listens on (it needs just one). Windows reserves
 * blocks of ports at boot (Hyper-V, WSL, Docker) and refuses to let a program listen on them, so
 * one fixed port can fail on a PC; these are far apart, so that all of them are never reserved
 * together. 47800 stays first: builds before 0.20.1 listen on it alone.
 */
export const BEACON_PORTS: readonly number[] = [47800, 38800, 29800, 24800, 56800];
export const DEFAULT_LINK_PORT = 47801;
export const BEACON_INTERVAL_MS = 5_000;
export const PEER_OFFLINE_AFTER_MS = 15_000;
export const MAX_BEACON_CLOCK_SKEW_MS = 30_000;
export const MAX_BEACON_BYTES = 512;

/**
 * UDP discovery beacon. Carries only versions; details are fetched over a peer link.
 * `alive` is sent every 5 s and on change; `bye` on quit and before sleep.
 */
export const BeaconBody = z.object({
  v: z.number().int().min(1),
  kind: z.enum(['alive', 'bye']),
  userId: UserId,
  pub: PublicKeyB64,
  port: z.number().int().min(1).max(65535),
  presence: PresenceState,
  /** In a call (shown as "In a call"; `presence` still says busy for builds that do not know this). */
  inCall: z.boolean().optional(),
  profileVer: z.number().int().nonnegative(),
  /** When this PC's presence last changed (newer builds): "last seen 40 min ago" for someone away. */
  since: EpochMs.optional(),
  /**
   * This PC could listen on none of the beacon ports (Windows had reserved them all), so it
   * cannot hear colleagues: they open a link to it, which then carries their presence.
   */
  deaf: z.boolean().optional(),
  ts: EpochMs,
});
export type BeaconBody = z.infer<typeof BeaconBody>;

export const SignedBeacon = BeaconBody.extend({ sig: SignatureB64 });
export type SignedBeacon = z.infer<typeof SignedBeacon>;
