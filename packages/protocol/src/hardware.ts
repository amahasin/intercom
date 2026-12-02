import { z } from 'zod';
import { EpochMs } from './common.ts';

/**
 * A detailed description of a PC's hardware, about what CPU-Z shows: the processor (clocks,
 * caches, instruction sets), the mainboard and its firmware, every memory module, the graphics
 * cards, the displays, the drives and the devices. It is read from Windows' own inventory once
 * after start and then every few hours, and told to colleagues in `hello` (M6.32), so the
 * "Show more" dialog on a colleague's Computer card has it even while they are offline.
 *
 * Plain facts about the machine only: no serial numbers, no user or volume names, nothing about
 * what is on it. Every field is optional (a PC tells what it can) and every list is bounded.
 */
const Text = z.string().max(120);
const Short = z.string().max(40);
const Bytes = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Mhz = z.number().int().nonnegative().max(1_000_000);
const Kb = z.number().int().nonnegative().max(1_073_741_824);
const Small = z.number().int().nonnegative().max(100_000);
/** A calendar day, "2026-04-16". */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const HardwareCpu = z.object({
  name: Text.optional(),
  vendor: Short.optional(),
  socket: Short.optional(),
  /** Family, model and stepping as the processor numbers them ("Family 6 Model 183 Stepping 1"). */
  family: Small.optional(),
  model: Small.optional(),
  stepping: Small.optional(),
  /** Physical processors (sockets); 1 on almost every PC. */
  packages: Small.optional(),
  cores: Small.optional(),
  threads: Small.optional(),
  baseMhz: Mhz.optional(),
  busMhz: Mhz.optional(),
  /** Cache sizes over the whole processor, in KB. */
  l1Kb: Kb.optional(),
  l2Kb: Kb.optional(),
  l3Kb: Kb.optional(),
  /** "SSE4.2", "AVX2", "AVX-512F", "NEON"... the ones Windows says are there. */
  instructions: z.array(Short).max(40).optional(),
  /** Hardware virtualisation: `hypervisor` when a hypervisor (Hyper-V, WSL) is already using it. */
  virtualization: z.enum(['enabled', 'disabled', 'hypervisor']).optional(),
});
export type HardwareCpu = z.infer<typeof HardwareCpu>;

export const HardwareSystem = z.object({
  manufacturer: Text.optional(),
  model: Text.optional(),
  family: Text.optional(),
  /** Desktop, Laptop, Mini PC... as the enclosure says. */
  chassis: Short.optional(),
});

export const HardwareBoard = z.object({
  manufacturer: Text.optional(),
  product: Text.optional(),
  version: Short.optional(),
  /** The chipset's controllers, by the names Windows gives them ("Intel(R) LPC Controller/eSPI Controller - 7A04"). */
  chipset: z.array(Text).max(4).optional(),
});

export const HardwareBios = z.object({
  vendor: Text.optional(),
  version: Short.optional(),
  date: Day.optional(),
  /** SMBIOS version, "3.5". */
  smbios: Short.optional(),
  firmware: z.enum(['uefi', 'legacy']).optional(),
  secureBoot: z.boolean().optional(),
});

export const HardwareMemoryModule = z.object({
  /** Where it sits, "Controller0-DIMM0" / "BANK 0". */
  slot: Short.optional(),
  bank: Short.optional(),
  sizeBytes: Bytes.optional(),
  /** "DDR5", "LPDDR4X"... */
  type: Short.optional(),
  /** "DIMM", "SODIMM"... */
  formFactor: Short.optional(),
  /** The speed it is rated for, and the one it runs at, in MT/s. */
  speedMts: Mhz.optional(),
  configuredMts: Mhz.optional(),
  manufacturer: Text.optional(),
  partNumber: Short.optional(),
  voltageMv: Small.optional(),
});

export const HardwareMemory = z.object({
  totalBytes: Bytes.optional(),
  /** Memory slots on the board, and the most memory it takes. */
  slots: Small.optional(),
  maxBytes: Bytes.optional(),
  ecc: z.boolean().optional(),
  modules: z.array(HardwareMemoryModule).max(32).optional(),
});

export const HardwareGpu = z.object({
  name: Text.optional(),
  vendor: Text.optional(),
  /** Dedicated video memory (the real size, not the 4 GB the old inventory field stops at). */
  vramBytes: Bytes.optional(),
  /** PCI vendor and device, "10DE:2504". */
  pciId: Short.optional(),
  driver: Short.optional(),
  driverDate: Day.optional(),
  /** What it is driving now. */
  width: Small.optional(),
  height: Small.optional(),
  refreshHz: Small.optional(),
  bitsPerPixel: Small.optional(),
  /** From the card's own tool when there is one (NVIDIA): top clocks, the slot's link, power and firmware. */
  maxCoreMhz: Mhz.optional(),
  maxMemoryMhz: Mhz.optional(),
  pcie: Short.optional(),
  powerLimitW: Small.optional(),
  vbios: Short.optional(),
});

export const HardwareDisplay = z.object({
  name: Text.optional(),
  /** The three-letter maker code in the display's EDID ("HPN", "DEL"). */
  maker: Short.optional(),
  year: Small.optional(),
  /** The diagonal, from the size the display reports. */
  inches: z.number().nonnegative().max(1_000).optional(),
});

export const HardwareDrive = z.object({
  model: Text.optional(),
  media: z.enum(['ssd', 'hdd', 'scm', 'other']).optional(),
  /** "NVMe", "SATA", "USB"... */
  bus: Short.optional(),
  sizeBytes: Bytes.optional(),
  firmware: Short.optional(),
  health: z.enum(['healthy', 'warning', 'unhealthy']).optional(),
});

export const HardwareVolume = z.object({
  /** "C:" */
  drive: z.string().max(4),
  fileSystem: Short.optional(),
  sizeBytes: Bytes.optional(),
  freeBytes: Bytes.optional(),
});

export const HardwareNetworkCard = z.object({
  name: Text.optional(),
  /** The speed of the link now, in Mbit/s. */
  speedMbps: z.number().int().nonnegative().max(10_000_000).optional(),
});

export const HardwareBattery = z.object({
  name: Text.optional(),
  chargePercent: z.number().int().min(0).max(100).optional(),
  /** What it held new, and what it holds charged now (its wear), in mWh. */
  designMwh: z.number().int().nonnegative().max(10_000_000).optional(),
  fullMwh: z.number().int().nonnegative().max(10_000_000).optional(),
});

export const HardwareOs = z.object({
  name: Text.optional(),
  /** "26H2" */
  release: Short.optional(),
  /** "10.0.26300.9974" */
  build: Short.optional(),
  arch: Short.optional(),
  installed: Day.optional(),
  bootAt: EpochMs.optional(),
});

export const HardwareReport = z.object({
  /** When this PC read it. */
  at: EpochMs,
  cpu: HardwareCpu.optional(),
  system: HardwareSystem.optional(),
  board: HardwareBoard.optional(),
  bios: HardwareBios.optional(),
  memory: HardwareMemory.optional(),
  graphics: z.array(HardwareGpu).max(8).optional(),
  displays: z.array(HardwareDisplay).max(8).optional(),
  drives: z.array(HardwareDrive).max(16).optional(),
  volumes: z.array(HardwareVolume).max(26).optional(),
  network: z.array(HardwareNetworkCard).max(8).optional(),
  audio: z.array(Text).max(8).optional(),
  battery: HardwareBattery.optional(),
  os: HardwareOs.optional(),
});
export type HardwareReport = z.infer<typeof HardwareReport>;
