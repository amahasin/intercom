/**
 * What the "Show more" dialog shows (M6.32), as plain data: four headline tiles, then tabs in the
 * order CPU-Z has them, each a list of groups of labelled rows. The dialog draws it and "Copy as
 * text" writes it out, so both always say the same. A row whose value is not known is left out,
 * and so is a group or a tab with no rows.
 */
import type { HardwareReport } from '@officemesh/protocol';
import { strings } from '../strings.ts';

export interface HardwareRow {
  label: string;
  value: string;
  /** Codes and versions, drawn in a fixed-width font. */
  mono?: boolean;
}
export interface HardwareGroup {
  title?: string;
  rows: HardwareRow[];
}
export interface HardwareTab {
  id: 'cpu' | 'board' | 'memory' | 'graphics' | 'storage' | 'devices' | 'system';
  title: string;
  groups: HardwareGroup[];
}
export interface HardwareTile {
  id: 'cpu' | 'memory' | 'graphics' | 'storage';
  label: string;
  value: string;
  note?: string;
}

const GIB = 1024 ** 3;

/** Memory as Windows counts it (binary): "64 GB", "512 MB", "7.8 GB". */
export function memorySize(bytes: number): string {
  if (bytes < GIB) return `${Math.round(bytes / 1024 ** 2)} MB`;
  const gb = bytes / GIB;
  return `${Number.isInteger(gb) ? gb : +gb.toFixed(1)} GB`;
}

/** A drive as it is sold (decimal), so it matches the name on it: "1 TB", "2 TB", "512 GB". */
export function driveSize(bytes: number): string {
  if (bytes >= 1e12) return `${+(bytes / 1e12).toFixed(2)} TB`;
  return `${Math.round(bytes / 1e9)} GB`;
}

/** A cache, "36 MB" or "640 KB". */
function cacheSize(kb: number): string {
  return kb >= 1024 ? `${+(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
}

function clock(mhz: number): string {
  return mhz >= 1000 ? `${+(mhz / 1000).toFixed(2)} GHz` : `${mhz} MHz`;
}

function date(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

/** Rows from `[label, value, mono?]`, the unknown values left out. */
function rows(...items: Array<[string, string | number | undefined | false, boolean?]>) {
  return items
    .filter(([, v]) => v !== undefined && v !== false && v !== '')
    .map(([label, value, mono]) => ({ label, value: String(value), ...(mono && { mono: true }) }));
}

/** The most common memory type and running speed of the modules ("DDR5", 4800). */
function memoryHeadline(r: HardwareReport) {
  const modules = r.memory?.modules ?? [];
  const type = modules.find((m) => m.type)?.type;
  const speed = modules.map((m) => m.configuredMts ?? m.speedMts).find((s) => s !== undefined);
  return { type, speed };
}

/** The graphics card that matters most: the one with the most video memory. */
function mainGpu(r: HardwareReport) {
  return [...(r.graphics ?? [])].sort((a, b) => (b.vramBytes ?? 0) - (a.vramBytes ?? 0))[0];
}

export function hardwareTiles(r: HardwareReport): HardwareTile[] {
  const t = strings.hardware.tile;
  const tiles: HardwareTile[] = [];
  const cpu = r.cpu;
  if (cpu?.name || cpu?.cores) {
    tiles.push({
      id: 'cpu',
      label: t.cpu,
      value:
        cpu.cores !== undefined && cpu.threads !== undefined
          ? t.coresThreads(cpu.cores, cpu.threads)
          : (cpu.name ?? ''),
      ...(cpu.name && { note: cpu.name }),
    });
  }
  if (r.memory?.totalBytes) {
    const { type, speed } = memoryHeadline(r);
    const note = [type, speed && strings.hardware.memory.mts(speed)].filter(Boolean).join(' · ');
    tiles.push({
      id: 'memory',
      label: t.memory,
      value: memorySize(r.memory.totalBytes),
      ...(note && { note }),
    });
  }
  const gpu = mainGpu(r);
  if (gpu?.name) {
    tiles.push({
      id: 'graphics',
      label: t.graphics,
      value: gpu.vramBytes ? memorySize(gpu.vramBytes) : gpu.name,
      note: gpu.name,
    });
  }
  const drives = r.drives ?? [];
  const total = drives.reduce((a, d) => a + (d.sizeBytes ?? 0), 0);
  if (total > 0) {
    const ssd = drives.filter((d) => d.media === 'ssd').length;
    const hdd = drives.filter((d) => d.media === 'hdd').length;
    const note = t.ssdHdd(ssd, hdd);
    tiles.push({ id: 'storage', label: t.storage, value: driveSize(total), ...(note && { note }) });
  }
  return tiles;
}

export function hardwareTabs(r: HardwareReport): HardwareTab[] {
  const h = strings.hardware;
  const tabs: HardwareTab[] = [];

  const c = r.cpu;
  if (c) {
    const signature =
      c.family !== undefined && c.model !== undefined
        ? `${c.family} / ${c.model}${c.stepping !== undefined ? ` / ${c.stepping}` : ''}`
        : undefined;
    tabs.push({
      id: 'cpu',
      title: h.tabs.cpu,
      groups: [
        {
          rows: rows(
            [h.cpu.name, c.name],
            [h.cpu.vendor, c.vendor],
            [h.cpu.socket, c.socket],
            [h.cpu.signature, signature, true],
            [h.cpu.packages, c.packages !== undefined && c.packages > 1 && c.packages],
            [h.cpu.cores, c.cores],
            [h.cpu.threads, c.threads],
            [h.cpu.baseClock, c.baseMhz && clock(c.baseMhz)],
            [h.cpu.busClock, c.busMhz && `${c.busMhz} MHz`],
            [h.cpu.l1, c.l1Kb && cacheSize(c.l1Kb)],
            [h.cpu.l2, c.l2Kb && cacheSize(c.l2Kb)],
            [h.cpu.l3, c.l3Kb && cacheSize(c.l3Kb)],
            [h.cpu.instructions, c.instructions?.join(', ')],
            [h.cpu.virtualization, c.virtualization && h.cpu.virt[c.virtualization]],
          ),
        },
      ],
    });
  }

  const b = h.board;
  const board: HardwareGroup[] = [
    {
      title: b.mainboard,
      rows: rows(
        [b.manufacturer, r.board?.manufacturer],
        [b.product, r.board?.product],
        [b.version, r.board?.version],
        [b.chipset, r.board?.chipset?.join('\n')],
      ),
    },
    {
      title: b.bios,
      rows: rows(
        [b.vendor, r.bios?.vendor],
        [b.biosVersion, r.bios?.version, true],
        [b.date, r.bios?.date && date(r.bios.date)],
        [b.smbios, r.bios?.smbios],
        [b.firmware, r.bios?.firmware && b[r.bios.firmware]],
        [b.secureBoot, r.bios?.secureBoot !== undefined && (r.bios.secureBoot ? b.on : b.off)],
      ),
    },
    {
      title: b.system,
      rows: rows(
        [b.manufacturer, r.system?.manufacturer],
        [b.model, r.system?.model],
        [b.family, r.system?.family],
        [b.chassis, r.system?.chassis],
      ),
    },
  ];
  tabs.push({ id: 'board', title: h.tabs.board, groups: board });

  const m = r.memory;
  if (m) {
    const mm = h.memory;
    const { type, speed } = memoryHeadline(r);
    const used = m.modules?.length;
    tabs.push({
      id: 'memory',
      title: h.tabs.memory,
      groups: [
        {
          title: mm.summary,
          rows: rows(
            [mm.total, m.totalBytes && memorySize(m.totalBytes)],
            [mm.type, type],
            [mm.speed, speed && mm.mts(speed)],
            [mm.slots, used !== undefined && m.slots ? mm.slotsValue(used, m.slots) : undefined],
            [mm.max, m.maxBytes && memorySize(m.maxBytes)],
            [mm.ecc, m.ecc !== undefined && (m.ecc ? mm.yes : mm.no)],
          ),
        },
        ...(m.modules ?? []).map((x, i) => ({
          title: x.slot ? mm.module(x.slot) : mm.moduleN(i + 1),
          rows: rows(
            [mm.size, x.sizeBytes && memorySize(x.sizeBytes)],
            [mm.type, [x.type, x.formFactor].filter(Boolean).join(' ')],
            [mm.manufacturer, x.manufacturer],
            [mm.part, x.partNumber, true],
            [mm.rated, x.speedMts && mm.mts(x.speedMts)],
            [mm.running, x.configuredMts && mm.mts(x.configuredMts)],
            [mm.voltage, x.voltageMv && mm.volts(x.voltageMv)],
          ),
        })),
      ],
    });
  }

  if (r.graphics?.length) {
    const g = h.graphics;
    tabs.push({
      id: 'graphics',
      title: h.tabs.graphics,
      groups: r.graphics.map((x, i) => ({
        ...((r.graphics?.length ?? 0) > 1 && { title: g.card(i + 1) }),
        rows: rows(
          [g.name, x.name],
          [g.vendor, x.vendor],
          [g.vram, x.vramBytes && memorySize(x.vramBytes)],
          [g.coreClock, x.maxCoreMhz && g.mhz(x.maxCoreMhz)],
          [g.memoryClock, x.maxMemoryMhz && g.mhz(x.maxMemoryMhz)],
          [g.pcie, x.pcie],
          [g.power, x.powerLimitW && g.watts(x.powerLimitW)],
          [
            g.mode,
            x.width && x.height
              ? g.modeValue(x.width, x.height, x.refreshHz, x.bitsPerPixel)
              : undefined,
          ],
          [g.driver, x.driver, true],
          [g.driverDate, x.driverDate && date(x.driverDate)],
          [g.vbios, x.vbios, true],
          [g.pciId, x.pciId, true],
        ),
      })),
    });
  }

  const s = h.storage;
  tabs.push({
    id: 'storage',
    title: h.tabs.storage,
    groups: [
      ...(r.drives ?? []).map((d, i) => ({
        title: s.drive(i + 1),
        rows: rows(
          [s.model, d.model],
          [s.size, d.sizeBytes && driveSize(d.sizeBytes)],
          [s.media, d.media && s.mediaKind[d.media]],
          [s.bus, d.bus],
          [s.health, d.health && s.healthKind[d.health]],
          [s.firmware, d.firmware, true],
        ),
      })),
      {
        title: s.volumes,
        rows: (r.volumes ?? [])
          .filter((v) => v.sizeBytes)
          .map((v) => ({
            label: v.drive,
            value: s.volumeValue(
              memorySize(v.freeBytes ?? 0),
              memorySize(v.sizeBytes!),
              v.fileSystem,
            ),
          })),
      },
    ],
  });

  const d = h.devices;
  tabs.push({
    id: 'devices',
    title: h.tabs.devices,
    groups: [
      ...(r.displays ?? []).map((x, i) => ({
        title: (r.displays?.length ?? 0) > 1 ? d.display(i + 1) : d.displays,
        rows: rows(
          [d.name, x.name],
          [d.size, x.inches && d.inches(x.inches)],
          [d.maker, x.maker, true],
          [d.year, x.year],
        ),
      })),
      {
        title: d.network,
        rows: (r.network ?? [])
          .filter((n) => n.name)
          .map((n) => ({ label: n.name!, value: n.speedMbps ? d.linkSpeed(n.speedMbps) : '' })),
      },
      {
        title: d.audio,
        rows: (r.audio ?? []).map((name) => ({ label: name, value: '' })),
      },
      {
        title: d.battery,
        rows: rows(
          [d.name, r.battery?.name],
          [d.charge, r.battery?.chargePercent !== undefined && d.percent(r.battery.chargePercent)],
          [
            d.wear,
            r.battery?.fullMwh && r.battery.designMwh
              ? d.wearValue(r.battery.fullMwh, r.battery.designMwh)
              : undefined,
          ],
        ),
      },
    ],
  });

  const o = r.os;
  if (o) {
    const y = h.system;
    tabs.push({
      id: 'system',
      title: h.tabs.system,
      groups: [
        {
          rows: rows(
            [y.edition, o.name],
            [y.release, o.release],
            [y.build, o.build, true],
            [y.arch, o.arch],
            [y.installed, o.installed && date(o.installed)],
            [
              y.started,
              o.bootAt &&
                new Date(o.bootAt).toLocaleString(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }),
            ],
          ),
        },
      ],
    });
  }

  return tabs
    .map((tab) => ({ ...tab, groups: tab.groups.filter((g) => g.rows.length > 0) }))
    .filter((tab) => tab.groups.length > 0);
}

/** The whole report as plain text, for pasting into a mail or a spreadsheet note. */
export function hardwareText(title: string, r: HardwareReport): string {
  const lines = [title, ''];
  for (const tile of hardwareTiles(r))
    lines.push(
      `${tile.label}: ${tile.value}${tile.note && tile.note !== tile.value ? ` (${tile.note})` : ''}`,
    );
  for (const tab of hardwareTabs(r)) {
    lines.push('', `== ${tab.title} ==`);
    for (const group of tab.groups) {
      if (group.title) lines.push(`-- ${group.title}`);
      for (const row of group.rows)
        lines.push(row.value ? `${row.label}: ${row.value.replace(/\n/g, '; ')}` : row.label);
    }
  }
  return lines.join('\n');
}
