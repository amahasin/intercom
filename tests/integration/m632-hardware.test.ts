/**
 * M6.32: "Show more" on the Computer card. The host reads Windows' inventory (WMI, a few registry
 * values, `nvidia-smi`) as raw JSON; the core turns it into a checked `HardwareReport`, tells
 * colleagues in `hello` and keeps theirs; the dialog asks for it with `hardware.get`, and draws it
 * as tiles and tabs (the same model "Copy as text" writes out).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Core } from '@officemesh/core';
import { FakeClock } from '@officemesh/core/testing';
import { HardwareReport, HelloBody, MAX_TEXT_FRAME_BYTES } from '@officemesh/protocol';
import { startInProcessPeers, type InProcessSim } from '@officemesh/sim';
import { describeHardware, sameHardware } from '../../packages/core/src/peers/hardware.ts';
import {
  driveSize,
  hardwareTabs,
  hardwareText,
  hardwareTiles,
  memorySize,
} from '../../apps/desktop/renderer/src/people/hardwareSections.ts';
import { allKnowEachOther, run, until } from './helpers.ts';

/** What the host reads on a desktop PC (shaped as `hardware.ts` prints it). */
function desktop(): Record<string, unknown> {
  return {
    cpu: [
      {
        Name: 'Intel(R) Core(TM) i9-14900K',
        Manufacturer: 'GenuineIntel',
        SocketDesignation: 'LGA1700',
        MaxClockSpeed: 3200,
        ExtClock: 100,
        L2CacheSize: 32768,
        L3CacheSize: 36864,
        NumberOfCores: 24,
        NumberOfLogicalProcessors: 32,
        VirtualizationFirmwareEnabled: false,
      },
    ],
    cpuReg: {
      Identifier: 'Intel64 Family 6 Model 183 Stepping 1',
      VendorIdentifier: 'GenuineIntel',
    },
    // A hybrid processor: L1 data and instruction, for each kind of core.
    cache: [
      { Level: 3, InstalledSize: 384 },
      { Level: 3, InstalledSize: 256 },
      { Level: 4, InstalledSize: 16384 },
      { Level: 5, InstalledSize: 36864 },
      { Level: 3, InstalledSize: 512 },
      { Level: 3, InstalledSize: 1024 },
    ],
    features: [2, 3, 6, 10, 13, 14, 36, 37, 38, 39, 40, 60, 61],
    system: [
      {
        Manufacturer: 'ASUS',
        Model: 'System Product Name',
        SystemFamily: 'To be filled by O.E.M.',
        HypervisorPresent: true,
        TotalPhysicalMemory: 68388196352,
      },
    ],
    board: [
      { Manufacturer: 'ASUSTeK COMPUTER INC.', Product: 'Z790-AYW WIFI W II', Version: 'Rev 1.xx' },
    ],
    enclosure: [{ ChassisTypes: [3] }],
    bios: [
      {
        Manufacturer: 'American Megatrends Inc.',
        Version: '1836',
        Date: '2026-04-16',
        Major: 3,
        Minor: 5,
      },
    ],
    firmware: { PEFirmwareType: null },
    secureBoot: { UEFISecureBootEnabled: 1 },
    chipset: [
      { Name: 'Intel(R) LPC Controller/eSPI Controller - 7A04' },
      { Name: 'Intel(R) SMBus - 7A23' },
    ],
    memory: [0, 1].map((i) => ({
      BankLabel: 'BANK 0',
      DeviceLocator: `Controller${i}-DIMM0`,
      Capacity: 34359738368,
      Speed: 4000,
      ConfiguredClockSpeed: 4000,
      Manufacturer: 'G Skill Intl',
      PartNumber: 'F5-6000J3238G32G    ',
      SMBIOSMemoryType: 34,
      FormFactor: 8,
      ConfiguredVoltage: 1100,
      DataWidth: 64,
      TotalWidth: 64,
    })),
    memoryArray: [{ MemoryDevices: 4, MaxCapacityEx: 268435456, MemoryErrorCorrection: 3, Use: 3 }],
    video: [
      {
        Name: 'NVIDIA GeForce RTX 3060',
        AdapterCompatibility: 'NVIDIA',
        AdapterRAM: 4293918720,
        DriverVersion: '32.0.16.1088',
        DriverDate: '2026-07-22',
        CurrentHorizontalResolution: 1920,
        CurrentVerticalResolution: 1080,
        CurrentRefreshRate: 60,
        CurrentBitsPerPixel: 32,
        PNPDeviceID: 'PCI\\VEN_10DE&DEV_2504&SUBSYS_397D1462&REV_A1\\4&256A0AA8&0&0008',
      },
      {
        Name: 'Intel(R) UHD Graphics 770',
        AdapterCompatibility: 'Intel Corporation',
        AdapterRAM: 2147479552,
        DriverDate: '2026-06-17',
        PNPDeviceID: 'PCI\\VEN_8086&DEV_A780&SUBSYS_88821043&REV_04\\3&11583659&0&10',
      },
      { Name: 'Microsoft Remote Display Adapter' },
    ],
    vram: [
      { Name: 'NVIDIA GeForce RTX 3060', Bytes: 12884901888 },
      { Name: 'Intel(R) UHD Graphics 770', Bytes: 2147479552 },
    ],
    nvidia: ['NVIDIA GeForce RTX 3060, 12288, 2130, 7501, 4, 16, 170.00, 94.06.2f.40.f7'],
    monitors: [{ Name: 'HP M22f FHD', Maker: 'HPN', Year: 2022, WidthCm: 48, HeightCm: 29 }],
    disks: [
      {
        FriendlyName: 'Samsung SSD 990 PRO 1TB',
        MediaType: 4,
        BusType: 17,
        Size: 1000204886016,
        FirmwareVersion: '8B2QJXD7',
        HealthStatus: 0,
      },
      {
        FriendlyName: 'TOSHIBA DT01ACA200     LENOVO',
        MediaType: 3,
        BusType: 11,
        Size: 2000398934016,
        HealthStatus: 1,
      },
    ],
    volumes: [
      { DeviceID: 'C:', FileSystem: 'NTFS', Size: 999079014400, FreeSpace: 122771804160 },
      { DeviceID: 'bogus', Size: 1 },
    ],
    network: [
      {
        Name: 'Realtek PCIe 2.5GbE Family Controller',
        Speed: 1000000000,
        NetConnectionID: 'Ethernet',
      },
      { Name: 'Tailscale Tunnel', Speed: 100000000000, NetConnectionID: 'Tailscale' },
      {
        Name: 'Intel(R) Wi-Fi 6E AX211', // int64 max, as JSON.parse gives it.
        Speed: 2 ** 63,
        NetConnectionID: 'Wi-Fi',
      },
    ],
    audio: [
      { Name: 'Realtek High Definition Audio' },
      { Name: 'NVIDIA Virtual Audio Device (Wave Extensible) (WDM)' },
      { Name: 'Realtek High Definition Audio' },
    ],
    battery: [],
    os: [
      {
        Caption: 'Microsoft Windows 11 Pro',
        Version: '10.0.26300',
        Arch: '64-bit',
        Installed: '2025-08-04',
        Boot: '2026-11-26T02:46:18.5000000Z',
      },
    ],
    osReg: { DisplayVersion: '26H2', UBR: 9974 },
  };
}

const NOW = Date.UTC(2026, 11, 2, 9, 0);

describe('M6.32 reading what Windows says', () => {
  it('describes a desktop PC about as CPU-Z does', () => {
    const r = describeHardware(desktop(), NOW)!;
    expect(HardwareReport.safeParse(r).success).toBe(true);
    expect(r.at).toBe(NOW);
    expect(r.cpu).toEqual({
      name: 'Intel(R) Core(TM) i9-14900K',
      vendor: 'GenuineIntel',
      socket: 'LGA1700',
      family: 6,
      model: 183,
      stepping: 1,
      packages: 1,
      cores: 24,
      threads: 32,
      baseMhz: 3200,
      busMhz: 100,
      // L1 is the four primary caches added up; L2 and L3 come from the processor.
      l1Kb: 2176,
      l2Kb: 32768,
      l3Kb: 36864,
      // Known feature numbers by name, in a fixed order; unknown ones (60, 61) left out.
      instructions: [
        'MMX',
        'SSE',
        'SSE2',
        'SSE3',
        'SSSE3',
        'SSE4.1',
        'SSE4.2',
        'AVX',
        'AVX2',
        'CMPXCHG16B',
      ],
      // The firmware flag reads false under Hyper-V: the hypervisor is what is said.
      virtualization: 'hypervisor',
    });
    // Placeholders a maker leaves in its firmware are no answer.
    expect(r.system).toEqual({ manufacturer: 'ASUS', chassis: 'Desktop' });
    expect(r.board?.chipset).toHaveLength(2);
    expect(r.bios).toEqual({
      vendor: 'American Megatrends Inc.',
      version: '1836',
      date: '2026-04-16',
      smbios: '3.5',
      firmware: 'uefi',
      secureBoot: true,
    });
    expect(r.memory).toMatchObject({ totalBytes: 64 * 1024 ** 3, slots: 4, ecc: false });
    expect(r.memory?.modules?.[0]).toEqual({
      slot: 'Controller0-DIMM0',
      bank: 'BANK 0',
      sizeBytes: 32 * 1024 ** 3,
      type: 'DDR5',
      formFactor: 'DIMM',
      speedMts: 4000,
      configuredMts: 4000,
      manufacturer: 'G Skill Intl',
      partNumber: 'F5-6000J3238G32G',
      voltageMv: 1100,
    });
  });

  it('gives the real video memory, the card tool’s clocks, and leaves virtual adapters out', () => {
    const r = describeHardware(desktop(), NOW)!;
    expect(r.graphics?.map((g) => g.name)).toEqual([
      'NVIDIA GeForce RTX 3060',
      'Intel(R) UHD Graphics 770',
    ]);
    expect(r.graphics?.[0]).toMatchObject({
      // Not the 4 GB the 32-bit AdapterRAM stops at.
      vramBytes: 12 * 1024 ** 3,
      pciId: '10DE:2504',
      maxCoreMhz: 2130,
      maxMemoryMhz: 7501,
      pcie: 'PCIe 4.0 x16',
      powerLimitW: 170,
      vbios: '94.06.2f.40.f7',
    });
    // Without a registry figure, AdapterRAM is used (and the integrated card has no clocks).
    const noRegistry = { ...desktop(), vram: [], nvidia: undefined };
    expect(describeHardware(noRegistry, NOW)!.graphics?.[0]?.vramBytes).toBe(4293918720);
    expect(r.graphics?.[1]?.maxCoreMhz).toBeUndefined();
  });

  it('drives, volumes, displays, network and sound', () => {
    const r = describeHardware(desktop(), NOW)!;
    expect(r.drives).toEqual([
      {
        model: 'Samsung SSD 990 PRO 1TB',
        media: 'ssd',
        bus: 'NVMe',
        sizeBytes: 1000204886016,
        firmware: '8B2QJXD7',
        health: 'healthy',
      },
      // Spaces tidied, a drive Windows warns about says so.
      {
        model: 'TOSHIBA DT01ACA200 LENOVO',
        media: 'hdd',
        bus: 'SATA',
        sizeBytes: 2000398934016,
        health: 'warning',
      },
    ]);
    expect(r.volumes).toEqual([
      { drive: 'C:', fileSystem: 'NTFS', sizeBytes: 999079014400, freeBytes: 122771804160 },
    ]);
    expect(r.displays).toEqual([{ name: 'HP M22f FHD', maker: 'HPN', year: 2022, inches: 22 }]);
    // A VPN tunnel is no network card; "not known" (int64 max) is no speed.
    expect(r.network).toEqual([
      { name: 'Realtek PCIe 2.5GbE Family Controller', speedMbps: 1000 },
      { name: 'Intel(R) Wi-Fi 6E AX211' },
    ]);
    expect(r.audio).toEqual(['Realtek High Definition Audio']);
    expect(r.battery).toBeUndefined();
    expect(r.os).toEqual({
      name: 'Windows 11 Pro',
      release: '26H2',
      build: '10.0.26300.9974',
      arch: '64-bit',
      installed: '2025-08-04',
      bootAt: Date.parse('2026-11-26T02:46:18.500Z'),
    });
  });

  it('a laptop battery, and its wear', () => {
    const r = describeHardware(
      {
        ...desktop(),
        enclosure: [{ ChassisTypes: [10] }],
        battery: [{ Name: 'DELL 1VX1H24', EstimatedChargeRemaining: 87 }],
        batteryDesign: [{ DesignedCapacity: 54000 }],
        batteryFull: [{ FullChargedCapacity: 43200 }],
      },
      NOW,
    )!;
    expect(r.system?.chassis).toBe('Notebook');
    expect(r.battery).toEqual({
      name: 'DELL 1VX1H24',
      chargePercent: 87,
      designMwh: 54000,
      fullMwh: 43200,
    });
  });

  it('a part it cannot read is left out, and the rest still told', () => {
    const raw = desktop();
    // A value of the wrong kind in one module, and a nonsense date.
    (raw.memory as Array<Record<string, unknown>>)[0]!.Capacity = 'lots';
    (raw.bios as Array<Record<string, unknown>>)[0]!.Date = '1601-01-01';
    raw.cpu = 'not a list';
    const r = describeHardware(raw, NOW)!;
    expect(r.memory?.modules?.[0]?.sizeBytes).toBeUndefined();
    expect(r.memory?.modules?.[1]?.sizeBytes).toBe(32 * 1024 ** 3);
    expect(r.bios?.date).toBeUndefined();
    // The processor from the registry alone.
    expect(r.cpu).toMatchObject({ vendor: 'GenuineIntel', family: 6, model: 183 });
    expect(r.graphics).toHaveLength(2);
    // Nothing at all to read: no report.
    expect(describeHardware(undefined, NOW)).toBeUndefined();
    expect(describeHardware('oops', NOW)).toBeUndefined();
    expect(describeHardware({}, NOW)).toBeUndefined();
  });

  it('stays small, and never fails the handshake', () => {
    // As big as it can be: every list full, every text at its longest.
    const long = 'x'.repeat(500);
    const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
    const raw = {
      ...desktop(),
      memory: many(40, (i) => ({
        ...(desktop().memory as object[])[0],
        DeviceLocator: `${long}${i}`,
        Manufacturer: long,
        PartNumber: long,
      })),
      video: many(12, (i) => ({
        Name: `${long}${i}`,
        AdapterCompatibility: long,
        DriverVersion: long,
      })),
      disks: many(20, (i) => ({
        FriendlyName: `${long}${i}`,
        Size: 1e12,
        MediaType: 4,
        BusType: 17,
      })),
      volumes: many(30, (i) => ({
        DeviceID: `${String.fromCharCode(65 + (i % 26))}:`,
        Size: 1e12,
        FreeSpace: 1e11,
        FileSystem: long,
      })),
      audio: many(20, (i) => ({ Name: `${long}${i}` })),
      monitors: many(12, (i) => ({ Name: `${long}${i}`, Maker: long })),
    };
    const r = describeHardware(raw, NOW)!;
    expect(r.memory?.modules).toHaveLength(32);
    expect(r.graphics).toHaveLength(8);
    expect(r.drives).toHaveLength(16);
    expect(r.volumes).toHaveLength(26);
    const bytes = Buffer.byteLength(JSON.stringify(r));
    expect(bytes).toBeLessThan(MAX_TEXT_FRAME_BYTES / 8);

    const hello = { protocol: 1, app: '0.21.0', userId: 'a'.repeat(32), caps: [] };
    // An older build sends none; a newer one may send what this build cannot read: the
    // handshake parses either way (the report is read on its own, and dropped).
    expect(HelloBody.safeParse(hello).success).toBe(true);
    expect(HelloBody.safeParse({ ...hello, hardware: { at: 'yesterday', cpu: 7 } }).success).toBe(
      true,
    );
    expect(HardwareReport.safeParse({ at: 'yesterday' }).success).toBe(false);
  });

  it('a new read that only differs in when it was read is the same', () => {
    const a = describeHardware(desktop(), NOW)!;
    const b = describeHardware(desktop(), NOW + 6 * 3_600_000)!;
    expect(sameHardware(a, b)).toBe(true);
    const raw = desktop();
    (raw.volumes as Array<Record<string, unknown>>)[0]!.FreeSpace = 1;
    expect(sameHardware(a, describeHardware(raw, NOW))).toBe(false);
    expect(sameHardware(undefined, undefined)).toBe(true);
    expect(sameHardware(a, undefined)).toBe(false);
  });
});

describe('M6.32 the dialog’s tiles and tabs', () => {
  it('headline tiles for comparing PCs at a glance', () => {
    const tiles = hardwareTiles(describeHardware(desktop(), NOW)!);
    expect(tiles.map((t) => [t.id, t.value, t.note])).toEqual([
      ['cpu', '24 cores · 32 threads', 'Intel(R) Core(TM) i9-14900K'],
      ['memory', '64 GB', 'DDR5 · 4000 MT/s'],
      // The card with the most video memory.
      ['graphics', '12 GB', 'NVIDIA GeForce RTX 3060'],
      ['storage', '3 TB', '1 SSD + 1 HDD'],
    ]);
  });

  it('tabs in CPU-Z’s order, with nothing empty shown', () => {
    const r = describeHardware(desktop(), NOW)!;
    const tabs = hardwareTabs(r);
    expect(tabs.map((t) => t.id)).toEqual([
      'cpu',
      'board',
      'memory',
      'graphics',
      'storage',
      'devices',
      'system',
    ]);
    const cpu = Object.fromEntries(tabs[0]!.groups[0]!.rows.map((x) => [x.label, x.value]));
    expect(cpu).toMatchObject({
      'Family / model / stepping': '6 / 183 / 1',
      'Base clock': '3.2 GHz',
      'L1 cache': '2.1 MB',
      'L3 cache': '36 MB',
    });
    // One processor is not said.
    expect(cpu.Processors).toBeUndefined();
    const memory = tabs.find((t) => t.id === 'memory')!;
    expect(memory.groups.map((g) => g.title)).toEqual([
      'General',
      'Module in Controller0-DIMM0',
      'Module in Controller1-DIMM0',
    ]);
    expect(memory.groups[0]!.rows.find((x) => x.label === 'Slots used')?.value).toBe('2 of 4');
    // No battery on a desktop: no battery group.
    const devices = tabs.find((t) => t.id === 'devices')!;
    expect(devices.groups.map((g) => g.title)).toEqual(['Displays', 'Network cards', 'Sound']);
    // A PC that told little: only what it told.
    expect(hardwareTabs({ at: NOW, os: { name: 'Windows 11 Home' } }).map((t) => t.id)).toEqual([
      'system',
    ]);
    expect(hardwareTiles({ at: NOW })).toEqual([]);
  });

  it('sizes as people know them, and the whole as text', () => {
    expect(memorySize(64 * 1024 ** 3)).toBe('64 GB');
    expect(memorySize(8.4e9)).toBe('7.8 GB');
    expect(memorySize(512 * 1024 ** 2)).toBe('512 MB');
    expect(driveSize(1000204886016)).toBe('1 TB');
    expect(driveSize(512110190592)).toBe('512 GB');
    const text = hardwareText('PC-7: hardware', describeHardware(desktop(), NOW)!);
    expect(text.split('\n')[0]).toBe('PC-7: hardware');
    expect(text).toContain('== Processor ==');
    expect(text).toContain('Memory: 64 GB (DDR5 · 4000 MT/s)');
    expect(text).toContain('Video memory: 12 GB');
    // A list in one value goes on one line.
    expect(text).toContain(
      'Chipset: Intel(R) LPC Controller/eSPI Controller - 7A04; Intel(R) SMBus - 7A23',
    );
  });
});

describe('M6.32 told to colleagues and kept', () => {
  const sims: InProcessSim[] = [];
  afterEach(async () => {
    for (const s of sims.splice(0)) await s.stop();
  });

  /** Two colleagues; A's host reads `readA()` (it may change between reads). */
  async function pair(readA: () => Promise<unknown>) {
    const clock = new FakeClock();
    const sim = await startInProcessPeers({
      count: 2,
      clock,
      coreOptions: (i) =>
        i === 0
          ? {
              host: { fixFirewall: async () => {}, openNetworkSettings: () => {}, hardware: readA },
            }
          : {},
    });
    sims.push(sim);
    const [a, b] = [0, 1].map((i) => sim.peers[i]!.core) as [Core, Core];
    await until(clock, () => allKnowEachOther([a, b]), 20_000);
    return { clock, a, b };
  }

  it('a colleague sees the report, and it is stored for when they are offline', async () => {
    const { clock, a, b } = await pair(async () => desktop());
    expect(a.hardwareView().self).toBe(true);
    expect(a.hardwareView().report?.cpu?.cores).toBe(24);
    expect(a.hardwareView(a.userId).report?.cpu?.cores).toBe(24);
    b.openDirect(a.userId);
    await until(clock, () => b.hardwareView(a.userId).report !== undefined, 10_000);
    const seen = b.hardwareView(a.userId);
    expect(seen.self).toBe(false);
    expect(seen.reportedAt).toBeGreaterThan(0);
    expect(seen.report).toEqual(a.hardwareView().report);
    // Kept in the peers table, not in the people list (it would travel with every update).
    expect(b.people().find((p) => p.userId === a.userId)).not.toHaveProperty('hardware');
    const stored = b.store.db
      .prepare('SELECT info_json AS json FROM peers WHERE user_id = ?')
      .get(a.userId) as { json: string };
    expect(JSON.parse(stored.json).hardware.cpu.cores).toBe(24);
    // B told nothing (its host cannot read it): A has no report for B.
    expect(a.hardwareView(b.userId).report).toBeUndefined();
    expect(b.hardwareView().report).toBeUndefined();
  });

  it('a host that cannot tell leaves no report, and the app carries on', async () => {
    const { clock, a, b } = await pair(async () => {
      throw new Error('WMI is broken');
    });
    b.openDirect(a.userId);
    await run(clock, 3_000);
    expect(a.hardwareView().report).toBeUndefined();
    expect(b.hardwareView(a.userId).report).toBeUndefined();
    expect(b.people().find((p) => p.userId === a.userId)?.machine).toBeDefined();
  });

  it('a change is told again after the next read', async () => {
    let free = 122771804160;
    const { clock, a, b } = await pair(async () => {
      const raw = desktop();
      (raw.volumes as Array<Record<string, unknown>>)[0]!.FreeSpace = free;
      return raw;
    });
    b.openDirect(a.userId);
    await until(clock, () => b.hardwareView(a.userId).report !== undefined, 10_000);
    const first = b.hardwareView(a.userId).report!;
    free = 1_000_000;
    await run(clock, 6 * 3_600_000 + 2_000, 60_000);
    // The link may have closed while idle; an open page connects again (`people.refresh`), and the new `hello` carries it.
    b.refreshPerson(a.userId);
    await until(
      clock,
      () => b.hardwareView(a.userId).report?.volumes?.[0]?.freeBytes === 1_000_000,
      20_000,
    );
    expect(b.hardwareView(a.userId).report!.at).toBeGreaterThan(first.at);
  });
});
