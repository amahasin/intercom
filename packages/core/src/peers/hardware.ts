import { HardwareReport } from '@officemesh/protocol';

/**
 * Turns what the host read from Windows' inventory (WMI classes, a few registry values and, on a
 * PC with an NVIDIA card, `nvidia-smi`) into the `HardwareReport` colleagues see behind "Show
 * more" on the Computer card (M6.32). The host passes the raw JSON on; everything here is
 * defensive: a value of the wrong kind is skipped, a placeholder a maker left in its firmware
 * ("To be filled by O.E.M.") is no answer, text is tidied and cut to length, and lists are
 * bounded. What comes out always parses with `HardwareReport`; nothing that cannot be read is
 * `undefined`.
 */

type Raw = Record<string, unknown>;

const obj = (v: unknown): Raw | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : undefined;
const list = (v: unknown): Raw[] =>
  (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v])
    .map(obj)
    .filter((x): x is Raw => x !== undefined);

/** Text a maker leaves in firmware when it has nothing to say. */
const PLACEHOLDER =
  /^(to be filled( by o\.?e\.?m\.?)?|default string|system (product name|manufacturer|version)|not (specified|applicable|available)|o\.?e\.?m\.?|none|n\/a|unknown|undefined|sku|x\.x|0+|123456789|base board.*|chassis.*)$/i;

function text(v: unknown, max = 120): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t || PLACEHOLDER.test(t)) return undefined;
  return t.slice(0, max);
}

function int(v: unknown, max = Number.MAX_SAFE_INTEGER): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return undefined;
  const r = Math.round(n);
  return r <= max ? r : undefined;
}

/** A positive number (0 is how WMI says "not known" for sizes, clocks and speeds). */
const pos = (v: unknown, max?: number): number | undefined => {
  const n = int(v, max);
  return n !== undefined && n > 0 ? n : undefined;
};

const day = (v: unknown): string | undefined =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !v.startsWith('1601') ? v : undefined;

/** Drops the keys whose value is `undefined`, so the report carries only what is known. */
function known<T extends object>(o: T): T | undefined {
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** `IsProcessorFeaturePresent` numbers (winnt.h `PF_*`), and the name each is known by. */
const FEATURES: ReadonlyArray<readonly [number, string]> = [
  [3, 'MMX'],
  [7, '3DNow!'],
  [6, 'SSE'],
  [10, 'SSE2'],
  [13, 'SSE3'],
  [36, 'SSSE3'],
  [37, 'SSE4.1'],
  [38, 'SSE4.2'],
  [39, 'AVX'],
  [40, 'AVX2'],
  [41, 'AVX-512F'],
  [17, 'XSAVE'],
  [28, 'RDRAND'],
  [32, 'RDTSCP'],
  [33, 'RDPID'],
  [42, 'ERMS'],
  [14, 'CMPXCHG16B'],
  [22, 'FSGSBASE'],
  [35, 'MONITORX'],
  [12, 'NX'],
  [9, 'PAE'],
  [19, 'NEON'],
  [29, 'ARMv8'],
  [30, 'ARMv8 Crypto'],
  [31, 'CRC32'],
  [34, 'ARMv8.1 Atomics'],
  [43, 'ARMv8.2 DotProd'],
  [44, 'ARMv8.3 JSCVT'],
  [45, 'ARMv8.3 LRCPC'],
];

/** SMBIOS memory types (Win32_PhysicalMemory.SMBIOSMemoryType). */
const MEMORY_TYPES: Record<number, string> = {
  18: 'DDR',
  19: 'DDR2',
  20: 'DDR',
  21: 'DDR2',
  22: 'DDR2 FB-DIMM',
  24: 'DDR3',
  26: 'DDR4',
  27: 'LPDDR',
  28: 'LPDDR2',
  29: 'LPDDR3',
  30: 'LPDDR4',
  32: 'HBM',
  33: 'HBM2',
  34: 'DDR5',
  35: 'LPDDR5',
  36: 'HBM3',
};

const FORM_FACTORS: Record<number, string> = {
  7: 'SIMM',
  8: 'DIMM',
  9: 'TSOP',
  11: 'RIMM',
  12: 'SODIMM',
  13: 'SRIMM',
  14: 'SMD',
  16: 'BGA',
  17: 'FB-DIMM',
  21: 'Soldered',
};

/** SMBIOS enclosure types (Win32_SystemEnclosure.ChassisTypes). */
const CHASSIS: Record<number, string> = {
  3: 'Desktop',
  4: 'Low-profile desktop',
  5: 'Pizza box',
  6: 'Mini tower',
  7: 'Tower',
  8: 'Portable',
  9: 'Laptop',
  10: 'Notebook',
  11: 'Handheld',
  12: 'Docking station',
  13: 'All-in-one',
  14: 'Sub-notebook',
  15: 'Space-saving',
  16: 'Lunch box',
  17: 'Main server chassis',
  23: 'Rack mount',
  24: 'Sealed-case PC',
  30: 'Tablet',
  31: 'Convertible',
  32: 'Detachable',
  33: 'IoT gateway',
  34: 'Embedded PC',
  35: 'Mini PC',
  36: 'Stick PC',
};

/** MSFT_PhysicalDisk.BusType */
const BUS_TYPES: Record<number, string> = {
  1: 'SCSI',
  2: 'ATAPI',
  3: 'ATA',
  4: 'FireWire',
  5: 'SSA',
  6: 'Fibre Channel',
  7: 'USB',
  8: 'RAID',
  9: 'iSCSI',
  10: 'SAS',
  11: 'SATA',
  12: 'SD',
  13: 'MMC',
  15: 'Virtual',
  16: 'Storage Spaces',
  17: 'NVMe',
  18: 'SCM',
  19: 'UFS',
};

/** Display adapters that are no graphics card (the same idea as on the Computer card). */
const NOT_A_CARD =
  /basic (display|render)|remote|virtual|mirror|meta |parsec|citrix|indirect|idd|vnc/i;
/** Network adapters that are no network card: tunnels, VPNs, virtual switches. */
const NOT_A_NETWORK_CARD =
  /virtual|vethernet|vmware|vmnet|hyper-v|vbox|host-only|docker|wsl|\btap\b|\btun\b|tunnel|vpn|loopback|bluetooth|teredo|isatap|npcap|zerotier|tailscale|hamachi|wireguard|pseudo|wan miniport/i;
/** Audio "devices" that are a driver's stand-in rather than hardware. */
const NOT_AUDIO_HARDWARE = /virtual|steam streaming|vb-audio|voicemeeter|nvidia broadcast/i;

function describeCpu(raw: Raw): HardwareReport['cpu'] {
  const cpus = list(raw.cpu);
  const first = cpus[0];
  const reg = obj(raw.cpuReg);
  if (!first && !reg) return undefined;
  const identifier = typeof reg?.Identifier === 'string' ? reg.Identifier : '';
  const part = (name: string) =>
    int(new RegExp(`${name} (\\d+)`, 'i').exec(identifier)?.[1], 100_000);
  const sum = (key: string) => {
    const values = cpus.map((c) => int(c[key], 1_000_000)).filter((n) => n !== undefined);
    return values.length ? values.reduce((a, b) => a + b, 0) : undefined;
  };
  // L1 is not on Win32_Processor: it is the "primary" (level 3) entries of Win32_CacheMemory,
  // one per kind of core on a hybrid processor, added up.
  const l1 = list(raw.cache)
    .filter((c) => c.Level === 3)
    .map((c) => int(c.InstalledSize) ?? 0)
    .reduce((a, b) => a + b, 0);
  const present = new Set(
    (Array.isArray(raw.features) ? raw.features : []).filter(
      (n): n is number => typeof n === 'number',
    ),
  );
  const instructions = FEATURES.filter(([n]) => present.has(n)).map(([, name]) => name);
  const system = list(raw.system)[0];
  const virtualization =
    system?.HypervisorPresent === true
      ? 'hypervisor'
      : first?.VirtualizationFirmwareEnabled === true
        ? 'enabled'
        : first?.VirtualizationFirmwareEnabled === false
          ? 'disabled'
          : undefined;
  return known({
    name: text(first?.Name),
    vendor: text(first?.Manufacturer ?? reg?.VendorIdentifier, 40),
    socket: text(first?.SocketDesignation, 40),
    family: part('Family'),
    model: part('Model'),
    stepping: part('Stepping'),
    packages: cpus.length > 0 ? cpus.length : undefined,
    cores: pos(sum('NumberOfCores'), 100_000),
    threads: pos(sum('NumberOfLogicalProcessors'), 100_000),
    baseMhz: pos(first?.MaxClockSpeed, 1_000_000) ?? pos(reg?.['~MHz'], 1_000_000),
    busMhz: pos(first?.ExtClock, 1_000_000),
    l1Kb: l1 > 0 ? l1 : undefined,
    l2Kb: pos(first?.L2CacheSize),
    l3Kb: pos(first?.L3CacheSize),
    instructions: instructions.length ? instructions : undefined,
    virtualization,
  } satisfies NonNullable<HardwareReport['cpu']>);
}

function describeMemory(raw: Raw): HardwareReport['memory'] {
  const modules = list(raw.memory)
    .slice(0, 32)
    .map((m) =>
      known({
        slot: text(m.DeviceLocator, 40),
        bank: text(m.BankLabel, 40),
        sizeBytes: pos(m.Capacity),
        type: MEMORY_TYPES[int(m.SMBIOSMemoryType) ?? -1],
        formFactor: FORM_FACTORS[int(m.FormFactor) ?? -1],
        speedMts: pos(m.Speed, 1_000_000),
        configuredMts: pos(m.ConfiguredClockSpeed, 1_000_000),
        manufacturer: text(m.Manufacturer),
        partNumber: text(m.PartNumber, 40),
        voltageMv: pos(m.ConfiguredVoltage, 100_000),
      }),
    )
    .filter((m) => m !== undefined);
  const arrays = list(raw.memoryArray).filter((a) => a.Use === undefined || a.Use === 3);
  const slots = arrays.map((a) => int(a.MemoryDevices) ?? 0).reduce((a, b) => a + b, 0);
  const maxKb = arrays.map((a) => int(a.MaxCapacityEx) ?? 0).reduce((a, b) => a + b, 0);
  // 3 none, 4 parity, 5 single-bit ECC, 6 multi-bit ECC, 7 CRC; else a module wider than its data.
  const correction = arrays.map((a) => int(a.MemoryErrorCorrection)).find((n) => n !== undefined);
  const wider = list(raw.memory).some(
    (m) => (int(m.TotalWidth) ?? 0) > (int(m.DataWidth) ?? Number.MAX_SAFE_INTEGER),
  );
  const ecc =
    correction !== undefined && correction >= 3 && correction <= 7
      ? correction >= 5 || wider
      : wider || undefined;
  const fromModules = modules.reduce((a, m) => a + (m.sizeBytes ?? 0), 0);
  return known({
    totalBytes: fromModules > 0 ? fromModules : pos(list(raw.system)[0]?.TotalPhysicalMemory),
    slots: slots > 0 ? Math.min(slots, 100_000) : undefined,
    maxBytes: maxKb > 0 ? maxKb * 1024 : undefined,
    ecc,
    modules: modules.length ? modules : undefined,
  });
}

/** One line of `nvidia-smi --format=csv,noheader,nounits`, in the order the host asks for. */
function nvidiaLine(line: string) {
  const [name, memMb, core, mem, gen, width, power, vbios] = line.split(',').map((s) => s.trim());
  const n = (s: string | undefined) => (s && /^[\d.]+$/.test(s) ? Number(s) : undefined);
  return {
    name: name ?? '',
    vramBytes: n(memMb) !== undefined ? Math.round(n(memMb)! * 1_048_576) : undefined,
    maxCoreMhz: pos(n(core), 1_000_000),
    maxMemoryMhz: pos(n(mem), 1_000_000),
    pcie: n(gen) && n(width) ? `PCIe ${n(gen)}.0 x${n(width)}` : undefined,
    powerLimitW: pos(n(power), 100_000),
    vbios: text(vbios, 40),
  };
}

function describeGraphics(raw: Raw): HardwareReport['graphics'] {
  const vram = list(raw.vram);
  const nvidia = (Array.isArray(raw.nvidia) ? raw.nvidia : [])
    .filter((l): l is string => typeof l === 'string')
    .map(nvidiaLine);
  const cards = list(raw.video).filter((v) => typeof v.Name === 'string');
  const real = cards.filter((v) => !NOT_A_CARD.test(v.Name as string));
  const shown = (real.length > 0 ? real : cards).slice(0, 8).map((v) => {
    const name = text(v.Name);
    // The driver's own figure is the real size; AdapterRAM is 32-bit and stops at 4 GB.
    const fromDriver = pos(vram.find((r) => text(r.Name) === name)?.Bytes);
    const smi = nvidia.find((g) => text(g.name) === name);
    const pci = /VEN_([0-9A-F]{4})&DEV_([0-9A-F]{4})/i.exec(String(v.PNPDeviceID ?? ''));
    return known({
      name,
      vendor: text(v.AdapterCompatibility),
      vramBytes: smi?.vramBytes ?? fromDriver ?? pos(v.AdapterRAM),
      pciId: pci ? `${pci[1]!.toUpperCase()}:${pci[2]!.toUpperCase()}` : undefined,
      driver: text(v.DriverVersion, 40),
      driverDate: day(v.DriverDate),
      width: pos(v.CurrentHorizontalResolution, 100_000),
      height: pos(v.CurrentVerticalResolution, 100_000),
      refreshHz: pos(v.CurrentRefreshRate, 100_000),
      bitsPerPixel: pos(v.CurrentBitsPerPixel, 100_000),
      maxCoreMhz: smi?.maxCoreMhz,
      maxMemoryMhz: smi?.maxMemoryMhz,
      pcie: smi?.pcie,
      powerLimitW: smi?.powerLimitW,
      vbios: smi?.vbios,
    });
  });
  const out = shown.filter((g) => g !== undefined);
  return out.length ? out : undefined;
}

function describeDisplays(raw: Raw): HardwareReport['displays'] {
  const out = list(raw.monitors)
    .slice(0, 8)
    .map((m) => {
      const w = pos(m.WidthCm, 10_000);
      const h = pos(m.HeightCm, 10_000);
      return known({
        name: text(m.Name),
        maker: text(m.Maker, 40),
        year: pos(m.Year, 100_000),
        inches: w && h ? Math.round(Math.hypot(w, h) / 2.54) : undefined,
      });
    })
    .filter((d) => d !== undefined);
  return out.length ? out : undefined;
}

function describeDrives(raw: Raw): HardwareReport['drives'] {
  const media = (n: number | undefined) =>
    n === 4 ? 'ssd' : n === 3 ? 'hdd' : n === 5 ? 'scm' : n === undefined ? undefined : 'other';
  const health = (n: number | undefined) =>
    n === 0 ? 'healthy' : n === 1 ? 'warning' : n === 2 ? 'unhealthy' : undefined;
  const disks = list(raw.disks).map((d) =>
    known({
      model: text(d.FriendlyName),
      media: media(int(d.MediaType)),
      bus: BUS_TYPES[int(d.BusType) ?? -1],
      sizeBytes: pos(d.Size),
      firmware: text(d.FirmwareVersion, 40),
      health: health(int(d.HealthStatus)),
    } as const),
  );
  // Without the storage inventory (an older or trimmed Windows), the plain disk list.
  const drives: Array<NonNullable<HardwareReport['drives']>[number] | undefined> =
    disks.length > 0
      ? disks
      : list(raw.diskDrives).map((d) =>
          known({
            model: text(d.Model),
            bus: text(d.InterfaceType, 40),
            sizeBytes: pos(d.Size),
          }),
        );
  const out = drives.filter((d) => d !== undefined).slice(0, 16);
  return out.length ? out : undefined;
}

function describeVolumes(raw: Raw): HardwareReport['volumes'] {
  const out = list(raw.volumes)
    .filter((v) => typeof v.DeviceID === 'string' && /^[A-Z]:$/i.test(v.DeviceID))
    .slice(0, 26)
    .map((v) => ({
      drive: (v.DeviceID as string).toUpperCase(),
      ...known({
        fileSystem: text(v.FileSystem, 40),
        sizeBytes: pos(v.Size),
        freeBytes: int(v.FreeSpace),
      }),
    }));
  return out.length ? out : undefined;
}

function describeNetwork(raw: Raw): HardwareReport['network'] {
  const out = list(raw.network)
    .filter((n) => {
      const name = `${String(n.Name ?? '')} ${String(n.NetConnectionID ?? '')}`;
      return typeof n.Name === 'string' && !NOT_A_NETWORK_CARD.test(name);
    })
    .slice(0, 8)
    .map((n) => {
      const bps = int(n.Speed);
      return known({
        name: text(n.Name),
        // WMI says 9223372036854775807 for "not known".
        speedMbps: bps && bps < 1e15 ? Math.round(bps / 1_000_000) : undefined,
      });
    })
    .filter((n) => n !== undefined);
  return out.length ? out : undefined;
}

function describeAudio(raw: Raw): HardwareReport['audio'] {
  const names = list(raw.audio)
    .map((a) => text(a.Name))
    .filter((n): n is string => n !== undefined && !NOT_AUDIO_HARDWARE.test(n));
  const out = [...new Set(names)].slice(0, 8);
  return out.length ? out : undefined;
}

function describeBattery(raw: Raw): HardwareReport['battery'] {
  const battery = list(raw.battery)[0];
  if (!battery) return undefined;
  const design = list(raw.batteryDesign)
    .map((b) => int(b.DesignedCapacity) ?? 0)
    .reduce((a, b) => a + b, 0);
  const full = list(raw.batteryFull)
    .map((b) => int(b.FullChargedCapacity) ?? 0)
    .reduce((a, b) => a + b, 0);
  return known({
    name: text(battery.Name),
    chargePercent: int(battery.EstimatedChargeRemaining, 100),
    designMwh: design > 0 && design <= 10_000_000 ? design : undefined,
    fullMwh: full > 0 && full <= 10_000_000 ? full : undefined,
  });
}

function describeOs(raw: Raw): HardwareReport['os'] {
  const os = list(raw.os)[0];
  const reg = obj(raw.osReg);
  if (!os && !reg) return undefined;
  const version = text(os?.Version, 30);
  const ubr = int(reg?.UBR);
  const boot = typeof os?.Boot === 'string' ? Date.parse(os.Boot) : NaN;
  return known({
    name: text(
      typeof os?.Caption === 'string' ? os.Caption.replace(/^Microsoft\s+/i, '') : undefined,
    ),
    release: text(reg?.DisplayVersion, 40),
    build: version ? `${version}${ubr !== undefined ? `.${ubr}` : ''}` : undefined,
    arch: text(os?.Arch, 40),
    installed: day(os?.Installed),
    bootAt: Number.isFinite(boot) && boot > 0 ? boot : undefined,
  });
}

export function describeHardware(input: unknown, now: number): HardwareReport | undefined {
  const raw = obj(input);
  if (!raw) return undefined;
  const system = list(raw.system)[0];
  const board = list(raw.board)[0];
  const bios = list(raw.bios)[0];
  const chassis = list(raw.enclosure)
    .flatMap((e) => (Array.isArray(e.ChassisTypes) ? e.ChassisTypes : []))
    .map((n) => CHASSIS[int(n) ?? -1])
    .find((c) => c !== undefined);
  const secure = obj(raw.secureBoot)?.UEFISecureBootEnabled;
  const peType = int(obj(raw.firmware)?.PEFirmwareType);
  const chipset = [
    ...new Set(
      list(raw.chipset)
        .map((c) => text(c.Name))
        .filter((n): n is string => n !== undefined),
    ),
  ].slice(0, 4);
  const major = int(bios?.Major, 1_000);
  const minor = int(bios?.Minor, 1_000);
  const sections = {
    cpu: describeCpu(raw),
    system: known({
      manufacturer: text(system?.Manufacturer),
      model: text(system?.Model),
      family: text(system?.SystemFamily),
      chassis,
    }),
    board: known({
      manufacturer: text(board?.Manufacturer),
      product: text(board?.Product),
      version: text(board?.Version, 40),
      chipset: chipset.length ? chipset : undefined,
    }),
    bios: known({
      vendor: text(bios?.Manufacturer),
      version: text(bios?.Version, 40),
      date: day(bios?.Date),
      smbios: major !== undefined && minor !== undefined ? `${major}.${minor}` : undefined,
      // The Secure Boot key exists only on a PC started from UEFI.
      firmware:
        peType === 2 || (peType === undefined && secure !== undefined && secure !== null)
          ? 'uefi'
          : peType === 1
            ? 'legacy'
            : undefined,
      secureBoot: secure === 1 ? true : secure === 0 ? false : undefined,
    } as const),
    memory: describeMemory(raw),
    graphics: describeGraphics(raw),
    displays: describeDisplays(raw),
    drives: describeDrives(raw),
    volumes: describeVolumes(raw),
    network: describeNetwork(raw),
    audio: describeAudio(raw),
    battery: describeBattery(raw),
    os: describeOs(raw),
  };
  // The last word, section by section: one that slipped through is dropped rather than sent,
  // and does not take the rest with it.
  const report: Record<string, unknown> = { at: now };
  for (const [key, value] of Object.entries(sections)) {
    if (value === undefined) continue;
    const parsed = HardwareReport.shape[key as keyof typeof sections].safeParse(value);
    if (parsed.success && parsed.data !== undefined) report[key] = parsed.data;
  }
  return Object.keys(report).length > 1 ? HardwareReport.parse(report) : undefined;
}

/** The same report, apart from when it was read: no need to tell colleagues again. */
export function sameHardware(
  a: HardwareReport | undefined,
  b: HardwareReport | undefined,
): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify({ ...a, at: 0 }) === JSON.stringify({ ...b, at: 0 });
}
