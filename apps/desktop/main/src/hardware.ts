import { execFile } from 'node:child_process';

/**
 * Reads this PC's hardware for the "Show more" dialog on the Computer card (M6.32), about what
 * CPU-Z shows: processor, caches and instruction sets, mainboard, firmware, every memory module,
 * graphics cards (their real video memory, and clocks and the PCIe link from `nvidia-smi` where
 * there is one), displays, drives, network cards, sound, battery and Windows itself.
 *
 * Only Windows' own inventory is used (WMI, a few registry values readable by any user); nothing
 * is installed, no administrator right is needed, and it takes about three seconds. The output
 * is raw JSON: `describeHardware` in the core picks what is shown and checks every value. Serial
 * numbers, volume names and anything about the person are not read.
 */
const SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$r = [ordered]@{}
function Q($class, $props, $ns = 'root/cimv2', $filter) {
  try {
    $p = @{ ClassName = $class; Namespace = $ns; ErrorAction = 'Stop'; OperationTimeoutSec = 15 }
    if ($filter) { $p.Filter = $filter }
    , @(Get-CimInstance @p | Select-Object -Property $props)
  } catch { , @() }
}
function Day($d) { if ($d) { try { ([datetime]$d).ToString('yyyy-MM-dd') } catch { $null } } }
function Reg($path, $names) {
  try {
    $k = Get-ItemProperty -Path $path -ErrorAction Stop
    $o = [ordered]@{}
    foreach ($n in $names) { $o[$n] = $k.$n }
    $o
  } catch { $null }
}
function Chars($a) { if ($a) { (-join ($a | Where-Object { $_ -gt 0 } | ForEach-Object { [char]$_ })).Trim() } }

$r.cpu = Q Win32_Processor Name, Manufacturer, SocketDesignation, MaxClockSpeed, ExtClock, L2CacheSize, L3CacheSize, NumberOfCores, NumberOfLogicalProcessors, VirtualizationFirmwareEnabled
$r.cpuReg = Reg 'HKLM:\HARDWARE\DESCRIPTION\System\CentralProcessor\0' @('Identifier', 'VendorIdentifier', '~MHz')
$r.cache = Q Win32_CacheMemory Level, InstalledSize
try {
  Add-Type -Namespace InterCom -Name Cpu -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool IsProcessorFeaturePresent(uint f);' -ErrorAction Stop
  $r.features = @(0..63 | Where-Object { [InterCom.Cpu]::IsProcessorFeaturePresent($_) })
} catch { $r.features = $null }

$r.system = Q Win32_ComputerSystem Manufacturer, Model, SystemFamily, HypervisorPresent, TotalPhysicalMemory
$r.board = Q Win32_BaseBoard Manufacturer, Product, Version
$r.enclosure = Q Win32_SystemEnclosure ChassisTypes
# Q's result is one array object in a pipeline: it is put in a variable first, which unrolls it.
$bios = Q Win32_BIOS Manufacturer, SMBIOSBIOSVersion, ReleaseDate, SMBIOSMajorVersion, SMBIOSMinorVersion
$r.bios = @($bios | ForEach-Object {
  [ordered]@{ Manufacturer = $_.Manufacturer; Version = $_.SMBIOSBIOSVersion; Date = (Day $_.ReleaseDate); Major = $_.SMBIOSMajorVersion; Minor = $_.SMBIOSMinorVersion } })
$r.firmware = Reg 'HKLM:\SYSTEM\CurrentControlSet\Control' @('PEFirmwareType')
$r.secureBoot = Reg 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' @('UEFISecureBootEnabled')
$r.chipset = Q Win32_PnPEntity Name 'root/cimv2' "Name LIKE '%LPC%' OR Name LIKE '%eSPI%' OR Name LIKE '%SMBus%' OR Name LIKE '%Chipset%'"

$r.memory = Q Win32_PhysicalMemory BankLabel, DeviceLocator, Capacity, Speed, ConfiguredClockSpeed, Manufacturer, PartNumber, SMBIOSMemoryType, FormFactor, ConfiguredVoltage, DataWidth, TotalWidth
$r.memoryArray = Q Win32_PhysicalMemoryArray MemoryDevices, MaxCapacityEx, MemoryErrorCorrection, Use

$video = Q Win32_VideoController Name, AdapterCompatibility, AdapterRAM, DriverVersion, DriverDate, CurrentHorizontalResolution, CurrentVerticalResolution, CurrentRefreshRate, CurrentBitsPerPixel, PNPDeviceID
$r.video = @($video | ForEach-Object { $_.DriverDate = (Day $_.DriverDate); $_ })
$vram = @()
foreach ($k in (Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}')) {
  try {
    $v = Get-ItemProperty -Path $k.PSPath -ErrorAction Stop
    $size = $v.'HardwareInformation.qwMemorySize'
    if ($null -eq $size) {
      $raw = $v.'HardwareInformation.MemorySize'
      if ($raw -is [byte[]] -and $raw.Length -ge 4) { $size = [BitConverter]::ToUInt32($raw, 0) } elseif ($raw) { $size = $raw }
    }
    if ($v.DriverDesc -and $size) { $vram += [ordered]@{ Name = $v.DriverDesc; Bytes = $size } }
  } catch {}
}
$r.vram = $vram
$smi = @("$env:SystemRoot\System32\nvidia-smi.exe", "$env:ProgramFiles\NVIDIA Corporation\NVSMI\nvidia-smi.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($smi) {
  try { $r.nvidia = @(& $smi '--query-gpu=name,memory.total,clocks.max.graphics,clocks.max.memory,pcie.link.gen.max,pcie.link.width.max,power.limit,vbios_version' '--format=csv,noheader,nounits' 2>$null) } catch {}
}

$ids = Q WmiMonitorID UserFriendlyName, ManufacturerName, YearOfManufacture, InstanceName 'root/wmi'
$sizes = Q WmiMonitorBasicDisplayParams MaxHorizontalImageSize, MaxVerticalImageSize, InstanceName 'root/wmi'
$r.monitors = @($ids | ForEach-Object {
  $id = $_
  $s = $sizes | Where-Object { $_.InstanceName -eq $id.InstanceName } | Select-Object -First 1
  [ordered]@{ Name = (Chars $id.UserFriendlyName); Maker = (Chars $id.ManufacturerName); Year = $id.YearOfManufacture; WidthCm = $s.MaxHorizontalImageSize; HeightCm = $s.MaxVerticalImageSize } })

$r.disks = Q MSFT_PhysicalDisk FriendlyName, MediaType, BusType, Size, FirmwareVersion, HealthStatus 'root/microsoft/windows/storage'
if ($r.disks.Count -eq 0) { $r.diskDrives = Q Win32_DiskDrive Model, Size, InterfaceType }
$r.volumes = Q Win32_LogicalDisk DeviceID, FileSystem, Size, FreeSpace 'root/cimv2' 'DriveType=3'

$r.network = Q Win32_NetworkAdapter Name, Speed, NetConnectionID 'root/cimv2' 'PhysicalAdapter=TRUE AND NetEnabled=TRUE'
$r.audio = Q Win32_SoundDevice Name
$r.battery = Q Win32_Battery Name, EstimatedChargeRemaining
if ($r.battery.Count -gt 0) {
  $r.batteryDesign = Q BatteryStaticData DesignedCapacity 'root/wmi'
  $r.batteryFull = Q BatteryFullChargedCapacity FullChargedCapacity 'root/wmi'
}

$os = Q Win32_OperatingSystem Caption, Version, OSArchitecture, InstallDate, LastBootUpTime
$r.os = @($os | ForEach-Object {
  [ordered]@{ Caption = $_.Caption; Version = $_.Version; Arch = $_.OSArchitecture; Installed = (Day $_.InstallDate); Boot = $(if ($_.LastBootUpTime) { ([datetime]$_.LastBootUpTime).ToUniversalTime().ToString('o') }) } })
$r.osReg = Reg 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' @('DisplayVersion', 'UBR')

$r | ConvertTo-Json -Depth 5 -Compress
`;

/** The script as PowerShell's `-EncodedCommand` wants it (UTF-16LE, base64): no quoting, no policy. */
const ENCODED = Buffer.from(SCRIPT, 'utf16le').toString('base64');

export function hardwareInventory(): Promise<unknown> {
  return new Promise((resolve, reject) =>
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', ENCODED],
      { timeout: 90_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          resolve(JSON.parse(stdout.replace(/^\uFEFF/, '').trim()));
        } catch (e) {
          reject(e as Error);
        }
      },
    ),
  );
}
