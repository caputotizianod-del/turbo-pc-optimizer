/**
 * MÓDULO — “MODO EXTREMO 100% — PC VOLADA”
 * Configura Windows 10 y Windows 11 con persistencia atómica auditable en 3 archivos:
 * - backup_pre_extremo.json (respaldo íntegro previo a cualquier cambio)
 * - historial_cambios.json (valor anterior, valor nuevo, fecha/hora, categoría, comando/API, estado de reversión)
 * - estado_actual.json (estado persistente tras cerrar la app y reiniciar Windows)
 */

const fs = require('fs');
const si = require('systeminformation');
const { runPowerShell, runPowerShellJson, runCommand } = require('../utils/powershell');
const { isRunningAsAdmin } = require('../utils/permissions');
const {
  isCriticalProcess,
  isProtectedGameOrLauncher,
  GAME_MODE_BACKGROUND_TARGETS,
} = require('../utils/safetyLists');
const {
  BACKUP_PRE_EXTREMO_FILE,
  ESTADO_ACTUAL_FILE,
  getFilePath,
  readJson,
  writeJson,
} = require('../utils/storage');

const telemetryService = require('./telemetryService');
const turboService = require('./turboService');
const startupProcessService = require('./startupProcessService');
const gameModeService = require('./gameModeService');
const diskAnalyzerService = require('./diskAnalyzerService');
const healthService = require('./healthService');
const historyService = require('./historyService');

let electronShell = null;
try {
  const electronMod = require('electron');
  if (electronMod && typeof electronMod === 'object' && electronMod.shell) {
    electronShell = electronMod.shell;
  }
} catch {
  electronShell = null;
}

const LEGACY_EXTREME_STATE_FILE = 'extreme-mode-state.json';

let servicesStatusCache = { ts: 0, data: null, inFlight: null };
let gpuExtremeCache = { ts: 0, data: null, inFlight: null };
let networkPingCache = { ts: 0, data: null, inFlight: null };

function invalidateExtremeCaches() {
  servicesStatusCache.ts = 0;
  servicesStatusCache.data = null;
  gpuExtremeCache.ts = 0;
  gpuExtremeCache.data = null;
  networkPingCache.ts = 0;
  networkPingCache.data = null;
}

/**
 * Catálogo estrictamente seguro de Servicios de Windows para "Servicios Gaming Extremo".
 * JAMÁS incluye Windows Defender, Firewall, Windows Update, Audio, Red, Bluetooth activo ni GPU.
 */
const SAFE_GAMING_SERVICES = [
  {
    name: 'Spooler',
    simpleName: 'Cola de Impresión (Print Spooler)',
    explanation: 'Administra trabajos de impresoras físicas o PDF en segundo plano. Si no imprimís mientras jugás, pausarlo ahorra RAM y ciclos de CPU.',
    risk: 'Bajo',
    optionalKey: null,
  },
  {
    name: 'Fax',
    simpleName: 'Servicio de Fax Heredado',
    explanation: 'Módulo antiguo de envío y recepción de faxes analógicos. Totalmente innecesario en una PC gaming.',
    risk: 'Seguro',
    optionalKey: null,
  },
  {
    name: 'MapsBroker',
    simpleName: 'Administrador de Mapas Descargados',
    explanation: 'Actualiza mapas sin conexión en segundo plano consumiendo red y disco.',
    risk: 'Seguro',
    optionalKey: null,
  },
  {
    name: 'WerSvc',
    simpleName: 'Informe de Errores de Windows (WER)',
    explanation: 'Genera y envía diagnósticos pesados cuando una aplicación falla. En modo Manual evita lecturas de disco inesperadas.',
    risk: 'Seguro',
    optionalKey: null,
  },
  {
    name: 'DiagTrack',
    simpleName: 'Telemetría y Experiencias Conectadas',
    explanation: 'Recopila métricas de diagnóstico no críticas en segundo plano; pausarlo reduce micro-cortes de CPU y red.',
    risk: 'Bajo',
    optionalKey: null,
  },
  {
    name: 'SysMain',
    simpleName: 'SysMain (Superfetch)',
    explanation: 'Precarga programas frecuentes en memoria. En equipos con SSD y juegos pesados puede causar picos de uso de disco en partida.',
    risk: 'Bajo',
    optionalKey: null,
  },
  {
    name: 'WSearch',
    simpleName: 'Indexación de Búsqueda de Windows',
    explanation: 'Indexa archivos del disco continuamente. Solo se pausa si lo autorizás explícitamente; las búsquedas seguirán funcionando pero sin índice instantáneo.',
    risk: 'Precaución',
    optionalKey: 'disableSearchIndexing',
  },
];

/**
 * Palabras clave de programas de inicio que NUNCA deben desactivarse automáticamente
 * (seguridad, audio, red, drivers de video, mouse/teclado gaming).
 */
const PROTECTED_STARTUP_KEYWORDS = [
  'securityhealth', 'defender', 'antivirus', 'avast', 'avg', 'kaspersky', 'bitdefender',
  'eset', 'malwarebytes', 'norton', 'realtek', 'rthdvcpl', 'ravbg', 'nahimic', 'dolby',
  'nvbackend', 'nvidia', 'radeon', 'amd', 'igfx', 'intel', 'lghub', 'logitech',
  'rzsynapse', 'razer', 'corsair', 'icue', 'steelseries', 'vanguard', 'vgtray',
];

const DEFAULT_ESTADO_ACTUAL = {
  active: false,
  modeStatus: 'INACTIVO', // 'ACTIVO' | 'INACTIVO'
  activeProfile: 'EXTREMO_100', // 'EQUILIBRADO' | 'GAMING' | 'EXTREMO_100'
  submodeTotal: false,
  optimizationScore: 0,
  activatedAt: null,
  lastOptimizationAt: null,
  restoredAt: null,
  isAdminUsed: false,
  ultimatePowerGuid: null,
  appliedChangesCount: 0,
  activeChangesCount: 0,
  revertedChangesCount: 0,
  lastSummary: null,
  updatedAt: null,
};

/**
 * Lee estado_actual.json (con migración transparente desde extreme-mode-state.json si existía).
 */
function getEstadoActual() {
  const estadoPath = getFilePath(ESTADO_ACTUAL_FILE);
  if (!fs.existsSync(estadoPath)) {
    const legacyPath = getFilePath(LEGACY_EXTREME_STATE_FILE);
    if (fs.existsSync(legacyPath)) {
      const legacy = readJson(LEGACY_EXTREME_STATE_FILE, {});
      const counts = historyService.getChangeCounts();
      const migrated = {
        ...DEFAULT_ESTADO_ACTUAL,
        active: Boolean(legacy.active),
        modeStatus: legacy.active ? 'ACTIVO' : 'INACTIVO',
        activeProfile: legacy.activeProfile || 'EXTREMO_100',
        submodeTotal: Boolean(legacy.submodeTotal),
        optimizationScore: Number(legacy.optimizationScore) || 0,
        activatedAt: legacy.activatedAt || null,
        lastOptimizationAt: legacy.activatedAt || legacy.lastSummary?.completedAt || null,
        isAdminUsed: Boolean(legacy.lastSummary?.isAdminUsed),
        appliedChangesCount: counts.appliedCount,
        activeChangesCount: counts.activeCount,
        revertedChangesCount: counts.revertedCount,
        lastSummary: legacy.lastSummary || null,
        updatedAt: new Date().toISOString(),
      };
      writeJson(ESTADO_ACTUAL_FILE, migrated);
      if (legacy.originalBackup && !fs.existsSync(getFilePath(BACKUP_PRE_EXTREMO_FILE))) {
        writeJson(BACKUP_PRE_EXTREMO_FILE, {
          ...legacy.originalBackup,
          reversionState: legacy.active ? 'ACTIVO_PENDIENTE_RESTAURAR' : 'REVERTIDO',
        });
      }
      return migrated;
    }
    return { ...DEFAULT_ESTADO_ACTUAL };
  }
  return { ...DEFAULT_ESTADO_ACTUAL, ...readJson(ESTADO_ACTUAL_FILE, DEFAULT_ESTADO_ACTUAL) };
}

function saveEstadoActual(partial) {
  const counts = historyService.getChangeCounts();
  const current = getEstadoActual();
  const nextActive = partial.active !== undefined ? Boolean(partial.active) : current.active;
  const next = {
    ...current,
    ...partial,
    active: nextActive,
    modeStatus: nextActive ? 'ACTIVO' : 'INACTIVO',
    appliedChangesCount: counts.appliedCount,
    activeChangesCount: counts.activeCount,
    revertedChangesCount: counts.revertedCount,
    updatedAt: new Date().toISOString(),
  };
  writeJson(ESTADO_ACTUAL_FILE, next);
  return next;
}

/**
 * Lee backup_pre_extremo.json sin sobrescribirlo.
 */
function getBackupPreExtremo() {
  const backupPath = getFilePath(BACKUP_PRE_EXTREMO_FILE);
  if (!fs.existsSync(backupPath)) {
    // Revisar si había respaldo heredado en extreme-mode-state.json
    const legacyPath = getFilePath(LEGACY_EXTREME_STATE_FILE);
    if (fs.existsSync(legacyPath)) {
      const legacy = readJson(LEGACY_EXTREME_STATE_FILE, {});
      if (legacy.originalBackup) {
        const migrated = {
          ...legacy.originalBackup,
          reversionState: legacy.active ? 'ACTIVO_PENDIENTE_RESTAURAR' : 'REVERTIDO',
        };
        writeJson(BACKUP_PRE_EXTREMO_FILE, migrated);
        return migrated;
      }
    }
    return null;
  }
  const data = readJson(BACKUP_PRE_EXTREMO_FILE, null);
  return data && typeof data === 'object' ? data : null;
}

function saveBackupPreExtremo(backupObj) {
  writeJson(BACKUP_PRE_EXTREMO_FILE, backupObj);
  return backupObj;
}

function getChangeLedger() {
  return historyService.getHistorialCambios();
}

function appendLedgerEntry({
  category,
  label,
  previousValue,
  newValue,
  commandOrApi = 'Windows API / PowerShell',
  reversionState = 'ACTIVO',
  changeKey = null,
}) {
  return historyService.recordSystemChange({
    category,
    label,
    previousValue,
    newValue,
    commandOrApi,
    reversionState,
    changeKey,
  });
}

/**
 * 1. Diagnóstico de Batería / Notebook.
 */
async function detectPowerAndBatteryContext() {
  try {
    const bat = await si.battery();
    const isLaptop = Boolean(bat.hasBattery);
    const onBattery = isLaptop && bat.acConnected === false;
    return {
      isLaptop,
      acConnected: isLaptop ? Boolean(bat.acConnected) : true,
      batteryPercent: isLaptop ? bat.percent : 100,
      onBatteryWarning: onBattery
        ? `Atención: Se detectó que tu notebook está funcionando con batería (${bat.percent}%). El Modo Extremo 100% eleva el consumo eléctrico y la temperatura; te recomendamos enchufar el cargador.`
        : null,
    };
  } catch {
    return { isLaptop: false, acConnected: true, batteryPercent: 100, onBatteryWarning: null };
  }
}

/**
 * 5. Obtiene el estado actual en tiempo real de los Servicios Gaming Extremo.
 */
async function getGamingServicesStatus(force = false) {
  const now = Date.now();
  if (!force && servicesStatusCache.data && now - servicesStatusCache.ts < 4000) {
    return servicesStatusCache.data;
  }
  if (!force && servicesStatusCache.inFlight) {
    return servicesStatusCache.inFlight;
  }

  servicesStatusCache.inFlight = (async () => {
    const isAdmin = await isRunningAsAdmin();
    const namesList = SAFE_GAMING_SERVICES.map((s) => `'${s.name}'`).join(',');
    const ps = `
      $svcs = Get-CimInstance -ClassName Win32_Service -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -in @(${namesList}) } |
        Select-Object Name, State, StartMode
      $svcs | ConvertTo-Json -Compress
    `;
    const raw = await runPowerShellJson(ps, [], 10000);
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const mapByName = new Map(list.map((s) => [String(s.Name).toLowerCase(), s]));

    const backupDoc = getBackupPreExtremo();
    const savedServicesBackup = backupDoc?.services || {};

    const res = SAFE_GAMING_SERVICES.map((meta) => {
      const live = mapByName.get(meta.name.toLowerCase());
      const backup = savedServicesBackup[meta.name] || null;
      const modifiedByApp = Boolean(
        backup &&
        live &&
        (String(live.StartMode) !== String(backup.startMode) ||
          (String(live.State).toLowerCase() === 'running') !== Boolean(backup.running))
      );
      return {
        ...meta,
        exists: Boolean(live),
        running: live ? String(live.State).toLowerCase() === 'running' : false,
        stateLabel: live ? live.State : 'No instalado',
        startMode: live ? live.StartMode : 'N/A', // 'Auto', 'Manual', 'Disabled'
        requiresAdmin: true,
        isAdmin,
        canRevert: Boolean(backup),
        modifiedByApp,
        originalStartMode: backup?.startMode || null,
        originalRunning: backup?.running ?? null,
      };
    });

    servicesStatusCache.data = res;
    servicesStatusCache.ts = Date.now();
    return res;
  })().finally(() => {
    servicesStatusCache.inFlight = null;
  });

  return servicesStatusCache.inFlight;
}

/**
 * Revierte un servicio individual a su estado original respaldado (validando lista blanca).
 */
async function revertSingleService(serviceName) {
  const allowedMeta = SAFE_GAMING_SERVICES.find(
    (s) => s.name.toLowerCase() === String(serviceName || '').trim().toLowerCase()
  );
  if (!allowedMeta) {
    return {
      ok: false,
      blocked: true,
      message: `Operación rechazada por seguridad: "${serviceName}" no pertenece al catálogo seguro de servicios.`,
    };
  }

  const canonicalName = allowedMeta.name;
  const isAdmin = await isRunningAsAdmin();
  if (!isAdmin) {
    return {
      ok: false,
      requiresAdmin: true,
      message: 'Se requieren permisos de Administrador para revertir servicios de Windows.',
    };
  }

  const backupDoc = getBackupPreExtremo();
  const backup = backupDoc?.services?.[canonicalName];
  if (!backup) {
    return {
      ok: false,
      message: `No existe un cambio previo respaldado por la aplicación para el servicio ${canonicalName}.`,
    };
  }

  const targetStart =
    backup.startMode === 'Auto'
      ? 'Automatic'
      : backup.startMode === 'Disabled'
        ? 'Disabled'
        : 'Manual';
  const shouldStart = Boolean(backup.running);

  const ps = `
    Set-Service -Name '${canonicalName}' -StartupType ${targetStart} -ErrorAction Stop
    if (${shouldStart ? '$true' : '$false'}) {
      Start-Service -Name '${canonicalName}' -ErrorAction SilentlyContinue
    }
    Write-Output 'OK'
  `;
  const res = await runPowerShell(ps, 12000);
  if (res.ok && res.stdout.includes('OK')) {
    servicesStatusCache.ts = 0;
    servicesStatusCache.data = null;
    historyService.markChangesReverted((e) => e.changeKey === `service:${canonicalName}`);
    historyService.logAction({
      module: 'MODO EXTREMO',
      title: `Servicio ${canonicalName} revertido`,
      details: `Devuelto a inicio ${targetStart}${shouldStart ? ' y en ejecución' : ''}.`,
    });
    return {
      ok: true,
      message: `El servicio ${canonicalName} volvió a su estado original (${targetStart}).`,
    };
  }
  return {
    ok: false,
    message: `No se pudo revertir ${canonicalName}: ${res.stderr || 'servicio protegido por el sistema'}`,
  };
}

/**
 * 6. Diagnóstico completo de GPU, Driver (antigüedad), Game Mode, Juegos en Ventana y HAGS.
 */
async function getGpuExtremeStatus(force = false) {
  const now = Date.now();
  if (!force && gpuExtremeCache.data && now - gpuExtremeCache.ts < 10000) {
    return gpuExtremeCache.data;
  }
  if (!force && gpuExtremeCache.inFlight) {
    return gpuExtremeCache.inFlight;
  }

  gpuExtremeCache.inFlight = (async () => {
    const isAdmin = await isRunningAsAdmin();
    const ps = `
      $vc = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -notmatch 'Basic|Remote|Virtual' } |
        Select-Object -First 1 Name, DriverVersion, DriverDate, AdapterCompatibility

      $hags = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers' -Name 'HwSchMode' -ErrorAction SilentlyContinue).HwSchMode
      $gm = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name 'AutoGameModeEnabled' -ErrorAction SilentlyContinue).AutoGameModeEnabled
      $dxGlobal = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name 'DirectXUserGlobalSettings' -ErrorAction SilentlyContinue).DirectXUserGlobalSettings

      [PSCustomObject]@{
        gpuName = if ($vc) { [string]$vc.Name } else { '' }
        driverVersion = if ($vc) { [string]$vc.DriverVersion } else { '' }
        driverDate = if ($vc -and $vc.DriverDate) { $vc.DriverDate.ToString('o') } else { $null }
        hagsValue = if ($null -eq $hags) { 0 } else { [int]$hags }
        gameModeEnabled = if ($null -eq $gm) { $true } else { ([int]$gm -eq 1) }
        windowedOptEnabled = if ($dxGlobal -and $dxGlobal -match 'SwapEffectUpgradeEnable=1') { $true } else { $false }
      } | ConvertTo-Json -Compress
    `;

    const info = await runPowerShellJson(ps, {}, 12000);
    const hw = await telemetryService.getStaticHardware();
    const vendor = hw.gpuVendor; // 'NVIDIA' | 'AMD' | 'INTEL' | 'GENERIC'

    let driverAgeDays = null;
    let driverOutdated = false;
    if (info?.driverDate) {
      const dt = new Date(info.driverDate);
      if (!Number.isNaN(dt.getTime())) {
        driverAgeDays = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 86400000));
        driverOutdated = driverAgeDays > 150;
      }
    }

    let vendorPanelUrl = 'ms-settings:display-advancedgraphics';
    let vendorDownloadUrl = 'https://www.microsoft.com/windows';
    let vendorActionLabel = 'Abrir Configuración de Gráficos';

    if (vendor === 'NVIDIA') {
      vendorDownloadUrl = 'https://www.nvidia.com/es-la/geforce/drivers/';
      vendorActionLabel = 'Abrir Descarga Oficial NVIDIA GeForce';
    } else if (vendor === 'AMD') {
      vendorDownloadUrl = 'https://www.amd.com/es/support/download/drivers.html';
      vendorActionLabel = 'Abrir Soporte Oficial AMD Radeon';
    } else if (vendor === 'INTEL') {
      vendorDownloadUrl = 'https://www.intel.la/content/www/xl/es/download-center/home.html';
      vendorActionLabel = 'Abrir Centro de Drivers Intel';
    }

    const result = {
      vendor,
      model: info?.gpuName || hw.gpuModel,
      driverVersion: info?.driverVersion || 'Detectado por Windows',
      driverDate: info?.driverDate || null,
      driverAgeDays,
      driverOutdated,
      hagsEnabled: Number(info?.hagsValue) === 2,
      hagsValue: Number(info?.hagsValue) || 0,
      gameModeEnabled: Boolean(info?.gameModeEnabled),
      windowedOptEnabled: Boolean(info?.windowedOptEnabled),
      vendorPanelUrl,
      vendorDownloadUrl,
      vendorActionLabel,
      isAdmin,
    };
    gpuExtremeCache.data = result;
    gpuExtremeCache.ts = Date.now();
    return result;
  })().finally(() => {
    gpuExtremeCache.inFlight = null;
  });

  return gpuExtremeCache.inFlight;
}

/**
 * Permite activar o revertir HAGS (Programación de GPU acelerada por hardware) con permiso explícito.
 */
async function setHagsEnabled(enable) {
  const isAdmin = await isRunningAsAdmin();
  if (!isAdmin) {
    return {
      ok: false,
      requiresAdmin: true,
      message: 'Cambiar la Programación de GPU Acelerada por Hardware (HAGS) requiere permisos de Administrador.',
    };
  }

  const current = await getGpuExtremeStatus();
  const backupDoc = await ensureOriginalBackupSnapshot();
  if (backupDoc && backupDoc.hagsValue === undefined) {
    backupDoc.hagsValue = current.hagsValue || 1;
    saveBackupPreExtremo(backupDoc);
  }

  const targetVal = enable ? 2 : 1;
  const res = await runPowerShell(`
    $p = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers'
    Set-ItemProperty -Path $p -Name 'HwSchMode' -Value ${targetVal} -Type DWord -Force -ErrorAction Stop
    Write-Output 'OK'
  `);

  if (res.ok && res.stdout.includes('OK')) {
    gpuExtremeCache.ts = 0;
    gpuExtremeCache.data = null;
    appendLedgerEntry({
      category: 'GPU',
      label: 'Programación de GPU Acelerada por Hardware (HAGS)',
      previousValue: current.hagsEnabled ? 'Activado (2)' : 'Desactivado (1)',
      newValue: enable ? 'Activado (2 — aplica tras reiniciar)' : 'Desactivado (1 — aplica tras reiniciar)',
      commandOrApi: `HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers\\HwSchMode = ${targetVal}`,
      reversionState: 'ACTIVO',
      changeKey: 'gpu:hags',
    });
    return {
      ok: true,
      hagsEnabled: enable,
      message: enable
        ? 'HAGS activado correctamente. Windows aplicará el cambio la próxima vez que reinicies la PC.'
        : 'HAGS revertido. Se aplicará en el próximo reinicio.',
    };
  }
  return { ok: false, message: 'Tu placa de video o versión de WDDM no admite modificar HAGS por registro.' };
}

/**
 * Abre el sitio oficial o panel de drivers de NVIDIA / AMD / Intel sin instalar nada sin permiso.
 */
async function openOfficialGpuDriverPage(url) {
  const safeAllowed = [
    'https://www.nvidia.com/es-la/geforce/drivers/',
    'https://www.amd.com/es/support/download/drivers.html',
    'https://www.intel.la/content/www/xl/es/download-center/home.html',
    'ms-settings:display-advancedgraphics',
  ];
  const target = safeAllowed.includes(url) ? url : 'ms-settings:display-advancedgraphics';
  if (electronShell) {
    await electronShell.openExternal(target);
  }
  return { ok: true, target };
}

/**
 * 7. Diagnóstico de Red, Tipo de Conexión (Wi-Fi vs Ethernet), Ping, Jitter y Pérdida de Paquetes.
 */
async function testNetworkAndPing(force = false) {
  const now = Date.now();
  if (!force && networkPingCache.data && now - networkPingCache.ts < 20000) {
    return networkPingCache.data;
  }
  if (!force && networkPingCache.inFlight) {
    return networkPingCache.inFlight;
  }

  networkPingCache.inFlight = (async () => {
    const isAdmin = await isRunningAsAdmin();
    const netPs = `
      $adapter = Get-NetAdapter -Physical -ErrorAction SilentlyContinue |
        Where-Object { $_.Status -eq 'Up' } |
        Select-Object -First 1 Name, InterfaceDescription, MediaType, LinkSpeed

      $dns = @()
      if ($adapter) {
        $dnsObj = Get-DnsClientServerAddress -InterfaceAlias $adapter.Name -AddressFamily IPv4 -ErrorAction SilentlyContinue
        if ($dnsObj -and $dnsObj.ServerAddresses) {
          $dns = @($dnsObj.ServerAddresses)
        }
      }

      [PSCustomObject]@{
        adapterName = if ($adapter) { [string]$adapter.Name } else { 'Red Activa' }
        description = if ($adapter) { [string]$adapter.InterfaceDescription } else { '' }
        mediaType = if ($adapter) { [string]$adapter.MediaType } else { '' }
        linkSpeed = if ($adapter) { [string]$adapter.LinkSpeed } else { '' }
        dnsServers = $dns
      } | ConvertTo-Json -Compress
    `;

    const [adapterInfo, pingCmd] = await Promise.all([
      runPowerShellJson(netPs, {}, 8000),
      runCommand('ping', ['-n', '2', '-w', '750', '1.1.1.1'], 4000),
    ]);

    const combinedDesc = `${adapterInfo?.adapterName || ''} ${adapterInfo?.description || ''} ${adapterInfo?.mediaType || ''}`.toLowerCase();
    const isWifi =
      combinedDesc.includes('wi-fi') ||
      combinedDesc.includes('wifi') ||
      combinedDesc.includes('wireless') ||
      combinedDesc.includes('802.11') ||
      combinedDesc.includes('wlan');

    const connectionType = isWifi ? 'Wi-Fi (Inalámbrico)' : 'Ethernet (Cable LAN)';

    // Parsear salida de ping.exe (compatible con Windows en Español e Inglés)
    let avgPingMs = null;
    let packetLossPercent = 0;
    let jitterMs = null;

    const out = pingCmd.stdout || '';
    const lossMatch = out.match(/\((\d+)%\s*(perdidos|loss)/i);
    if (lossMatch) {
      packetLossPercent = parseInt(lossMatch[1], 10) || 0;
    }

    const sampleMatches = [...out.matchAll(/(?:tiempo|time)[=<]\s*(\d+)\s*ms/gi)].map((m) => parseInt(m[1], 10));
    if (sampleMatches.length > 0) {
      const sum = sampleMatches.reduce((a, b) => a + b, 0);
      avgPingMs = Math.round(sum / sampleMatches.length);
      if (sampleMatches.length >= 2) {
        const min = Math.min(...sampleMatches);
        const max = Math.max(...sampleMatches);
        jitterMs = max - min;
      }
    }

    const result = {
      adapterName: adapterInfo?.adapterName || 'Adaptador Principal',
      description: adapterInfo?.description || 'Interfaz de Red de Windows',
      linkSpeed: adapterInfo?.linkSpeed || 'Activa',
      connectionType,
      isWifi,
      wifiAdvice: isWifi
        ? 'Estás conectado por Wi-Fi. Conectar un cable Ethernet RJ45 a tu router eliminará picos de jitter y micro-cortes en shooters competitivos.'
        : 'Excelente: Conexión por cable Ethernet detectada para mínima latencia y cero interferencia.',
      dnsServers: adapterInfo?.dnsServers || [],
      pingMs: avgPingMs,
      jitterMs,
      packetLossPercent,
      isAdmin,
    };
    networkPingCache.data = result;
    networkPingCache.ts = Date.now();
    return result;
  })().finally(() => {
    networkPingCache.inFlight = null;
  });

  return networkPingCache.inFlight;
}

/**
 * Cambia DNS únicamente cuando el usuario lo solicita explícitamente (Cloudflare, Google o Automático DHCP),
 * guardando primero los DNS originales para "RESTAURAR PC ORIGINAL".
 */
async function applyOptionalFastDns(preset = 'cloudflare') {
  const isAdmin = await isRunningAsAdmin();
  if (!isAdmin) {
    return {
      ok: false,
      requiresAdmin: true,
      message: 'Cambiar servidores DNS del adaptador requiere permisos de Administrador.',
    };
  }

  const netStatus = await testNetworkAndPing();
  const alias = netStatus.adapterName.replace(/'/g, "''");
  if (!alias) {
    return { ok: false, message: 'No se detectó un adaptador físico activo.' };
  }

  const backupDoc = await ensureOriginalBackupSnapshot();
  if (backupDoc && !backupDoc.dnsBackup) {
    backupDoc.dnsBackup = {
      adapterName: netStatus.adapterName,
      servers: netStatus.dnsServers || [],
    };
    saveBackupPreExtremo(backupDoc);
  }

  let ps = '';
  let newLabel = '';
  let cmdUsed = '';
  if (preset === 'dhcp') {
    ps = `Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ResetServerAddresses -ErrorAction Stop; ipconfig /flushdns | Out-Null; Write-Output 'OK'`;
    newLabel = 'Automático (DHCP del proveedor)';
    cmdUsed = `Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ResetServerAddresses`;
  } else if (preset === 'google') {
    ps = `Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ServerAddresses ('8.8.8.8','8.8.4.4') -ErrorAction Stop; ipconfig /flushdns | Out-Null; Write-Output 'OK'`;
    newLabel = 'Google Public DNS (8.8.8.8 / 8.8.4.4)';
    cmdUsed = `Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ServerAddresses ('8.8.8.8','8.8.4.4')`;
  } else {
    ps = `Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ServerAddresses ('1.1.1.1','1.0.0.1') -ErrorAction Stop; ipconfig /flushdns | Out-Null; Write-Output 'OK'`;
    newLabel = 'Cloudflare Gaming DNS (1.1.1.1 / 1.0.0.1)';
    cmdUsed = `Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ServerAddresses ('1.1.1.1','1.0.0.1')`;
  }

  const res = await runPowerShell(ps, 12000);
  if (res.ok && res.stdout.includes('OK')) {
    networkPingCache.ts = 0;
    networkPingCache.data = null;
    appendLedgerEntry({
      category: 'RED Y DNS',
      label: `DNS en ${netStatus.adapterName}`,
      previousValue: (netStatus.dnsServers || []).join(', ') || 'DHCP Automático',
      newValue: newLabel,
      commandOrApi: cmdUsed,
      reversionState: preset === 'dhcp' ? 'REVERTIDO' : 'ACTIVO',
      changeKey: 'network:dns',
    });
    historyService.logAction({
      module: 'MODO EXTREMO',
      title: `DNS actualizados: ${newLabel}`,
      details: `Aplicado bajo autorización del usuario en ${netStatus.adapterName}.`,
      reversible: true,
    });
    return { ok: true, message: `DNS configurados en ${newLabel} y caché DNS purgada.` };
  }
  return { ok: false, message: `No se pudo aplicar DNS: ${res.stderr || 'adaptador protegido'}` };
}

/**
 * 9. Medición del estado completo del panel Modo Extremo.
 */
async function getExtremeDashboardStatus() {
  const [
    isAdmin,
    batteryCtx,
    services,
    gpuStatus,
    netStatus,
    diskData,
    startupItems,
    gamesData,
    bootDiag,
  ] = await Promise.all([
    isRunningAsAdmin(),
    detectPowerAndBatteryContext(),
    getGamingServicesStatus(),
    getGpuExtremeStatus(),
    testNetworkAndPing(),
    diskAnalyzerService.analyzeDisks(),
    startupProcessService.getStartupItems(),
    gameModeService.detectGames(),
    runPowerShellJson(`
      $evt = Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-Diagnostics-Performance/Operational'; Id=100} -MaxEvents 1 -ErrorAction SilentlyContinue
      $bootMs = $null
      if ($evt -and $evt.Properties.Count -ge 7) {
        $bootMs = [int]$evt.Properties[6].Value
      }
      $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
      $uptimeMin = if ($os -and $os.LastBootUpTime) { [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalMinutes) } else { 0 }
      [PSCustomObject]@{ bootTimeMs = $bootMs; uptimeMinutes = $uptimeMin } | ConvertTo-Json -Compress
    `, { bootTimeMs: null, uptimeMinutes: 0 }, 8000),
  ]);

  const highMedEnabledStartups = startupItems.filter(
    (s) => s.enabled && (s.impact === 'Alto' || s.impact === 'Medio') &&
      !PROTECTED_STARTUP_KEYWORDS.some((kw) => `${s.name} ${s.command}`.toLowerCase().includes(kw))
  );

  const realBootSeconds = bootDiag?.bootTimeMs
    ? Number((bootDiag.bootTimeMs / 1000).toFixed(1))
    : null;
  const estimatedBootSeconds = realBootSeconds !== null
    ? realBootSeconds
    : Number((12.5 + highMedEnabledStartups.length * 1.4).toFixed(1));

  // Discos con menos del 15% libre (>85% usado)
  const lowSpaceDrives = (diskData.drives || []).filter((d) => d.usePercent >= 85);

  const state = getEstadoActual();
  const backupDoc = getBackupPreExtremo();

  let score = 20;
  if (state.active) {
    score = state.activeProfile === 'EXTREMO_100' ? 96 : state.activeProfile === 'GAMING' ? 82 : 68;
    if (isAdmin) score = Math.min(100, score + 4);
  } else {
    if (gpuStatus.gameModeEnabled) score += 12;
    if (gpuStatus.windowedOptEnabled) score += 8;
    if (highMedEnabledStartups.length <= 2) score += 15;
    if (!netStatus.isWifi) score += 10;
    if (lowSpaceDrives.length === 0) score += 10;
  }

  return {
    isAdmin,
    state: {
      ...state,
      hasOriginalBackup: Boolean(backupDoc && backupDoc.reversionState !== 'REVERTIDO'),
      optimizationScore: Math.min(100, score),
    },
    battery: batteryCtx,
    boot: {
      realBootSeconds,
      estimatedBootSeconds,
      isEstimated: realBootSeconds === null,
      uptimeMinutes: bootDiag?.uptimeMinutes || 0,
      delayingStartupsCount: highMedEnabledStartups.length,
      delayingStartups: highMedEnabledStartups.slice(0, 8),
    },
    services,
    gpu: gpuStatus,
    network: netStatus,
    disks: {
      allDrives: diskData.drives || [],
      lowSpaceDrives,
      tempRecoverableBytes: diskData.tempRecoverableBytes || 0,
    },
    games: gamesData.games || [],
    ledger: getChangeLedger().slice(0, 120),
  };
}

/**
 * Captura el snapshot maestro "PC ORIGINAL" en backup_pre_extremo.json ANTES de cualquier cambio.
 * Si ya existe un backup activo no revertido, lo preserva intacto para nunca contaminarlo con ejecuciones repetidas.
 * Además verifica si Modo TURBO / Game Mode ya había guardado un plan de energía o VisualFX previo en snapshots.
 */
async function ensureOriginalBackupSnapshot() {
  const existingBackup = getBackupPreExtremo();
  if (
    existingBackup &&
    existingBackup.capturedAt &&
    existingBackup.reversionState !== 'REVERTIDO'
  ) {
    return existingBackup;
  }

  // Consultar si Modo TURBO o Game Mode ya había alterado Energía o VisualFX antes de entrar a Modo Extremo
  const priorSnapshots = historyService.getSnapshots();

  // Obtener GUID y nombre real del plan activo vía CIM (inmune a codificación OEM CP850) + powercfg
  const activePlanInfo = await runPowerShellJson(`
    $active = Get-CimInstance -Namespace root\\cimv2\\power -ClassName Win32_PowerPlan -ErrorAction SilentlyContinue |
      Where-Object { $_.IsActive -eq $true } | Select-Object -First 1 ElementName, InstanceID
    if ($active -and $active.InstanceID -match '([a-fA-F0-9-]{36})') {
      [PSCustomObject]@{ guid = $Matches[1].ToLower(); name = [string]$active.ElementName } | ConvertTo-Json -Compress
    } else {
      [PSCustomObject]@{ guid = $null; name = $null } | ConvertTo-Json -Compress
    }
  `, { guid: null, name: null }, 8000);

  let detectedGuid = activePlanInfo?.guid || null;
  let detectedPlanName = activePlanInfo?.name || 'Equilibrado (Windows)';
  if (!detectedGuid) {
    const activeSchemeRes = await runCommand('powercfg', ['/getactivescheme']);
    const guidMatch = (activeSchemeRes.stdout || '').match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
    detectedGuid = guidMatch ? guidMatch[1].toLowerCase() : '381b4222-f694-41f0-9685-ff5bb260df2e';
  }

  const originalPowerGuid =
    priorSnapshots.originalPowerPlanGuid && priorSnapshots.turboPowerApplied
      ? priorSnapshots.originalPowerPlanGuid.toLowerCase()
      : detectedGuid;

  if (originalPowerGuid !== detectedGuid) {
    // Obtener el nombre real del plan original guardado en snapshots
    const origPlanLookup = await runPowerShellJson(`
      $p = Get-CimInstance -Namespace root\\cimv2\\power -ClassName Win32_PowerPlan -ErrorAction SilentlyContinue |
        Where-Object { $_.InstanceID -match '${originalPowerGuid}' } | Select-Object -First 1 ElementName
      [PSCustomObject]@{ name = if ($p) { [string]$p.ElementName } else { 'Plan Original Respaldado' } } | ConvertTo-Json -Compress
    `, { name: 'Plan Original Respaldado' }, 6000);
    detectedPlanName = origPlanLookup?.name || 'Plan Original Respaldado';
  }

  const regRead = await runPowerShellJson(`
    $vfx = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects' -Name 'VisualFXSetting' -ErrorAction SilentlyContinue).VisualFXSetting
    $trans = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' -Name 'EnableTransparency' -ErrorAction SilentlyContinue).EnableTransparency
    $minAnim = (Get-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -Name 'MinAnimate' -ErrorAction SilentlyContinue).MinAnimate
    $dragFull = (Get-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'DragFullWindows' -ErrorAction SilentlyContinue).DragFullWindows
    $tbAnim = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced' -Name 'TaskbarAnimations' -ErrorAction SilentlyContinue).TaskbarAnimations
    $lvShadow = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced' -Name 'ListviewShadow' -ErrorAction SilentlyContinue).ListviewShadow
    $widgets = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced' -Name 'TaskbarDa' -ErrorAction SilentlyContinue).TaskbarDa
    $toast = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications' -Name 'ToastEnabled' -ErrorAction SilentlyContinue).ToastEnabled
    $gm = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name 'AutoGameModeEnabled' -ErrorAction SilentlyContinue).AutoGameModeEnabled
    $dvr = (Get-ItemProperty -Path 'HKCU:\\System\\GameConfigStore' -Name 'GameDVR_Enabled' -ErrorAction SilentlyContinue).GameDVR_Enabled
    $dxGlobal = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name 'DirectXUserGlobalSettings' -ErrorAction SilentlyContinue).DirectXUserGlobalSettings
    $netThrot = (Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile' -Name 'NetworkThrottlingIndex' -ErrorAction SilentlyContinue).NetworkThrottlingIndex
    $sysResp = (Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile' -Name 'SystemResponsiveness' -ErrorAction SilentlyContinue).SystemResponsiveness

    [PSCustomObject]@{
      visualFXSetting = if ($null -eq $vfx) { 0 } else { [int]$vfx }
      enableTransparency = if ($null -eq $trans) { 1 } else { [int]$trans }
      minAnimate = if ($null -eq $minAnim) { '1' } else { [string]$minAnim }
      dragFullWindows = if ($null -eq $dragFull) { '1' } else { [string]$dragFull }
      taskbarAnimations = if ($null -eq $tbAnim) { 1 } else { [int]$tbAnim }
      listviewShadow = if ($null -eq $lvShadow) { 1 } else { [int]$lvShadow }
      taskbarWidgets = if ($null -eq $widgets) { 1 } else { [int]$widgets }
      toastEnabled = if ($null -eq $toast) { 1 } else { [int]$toast }
      autoGameMode = if ($null -eq $gm) { 1 } else { [int]$gm }
      gameDvrEnabled = if ($null -eq $dvr) { 0 } else { [int]$dvr }
      dxGlobalSettings = if ($null -eq $dxGlobal) { '' } else { [string]$dxGlobal }
      networkThrottlingIndex = if ($null -eq $netThrot) { 10 } else { $netThrot }
      systemResponsiveness = if ($null -eq $sysResp) { 20 } else { [int]$sysResp }
    } | ConvertTo-Json -Compress
  `, {}, 12000);

  if (priorSnapshots.turboVisualApplied && priorSnapshots.originalVisualFXSetting !== null && regRead) {
    regRead.visualFXSetting = priorSnapshots.originalVisualFXSetting;
  }

  // Respaldar servicios seguros actuales
  const svcNames = SAFE_GAMING_SERVICES.map((s) => `'${s.name}'`).join(',');
  const svcList = await runPowerShellJson(`
    Get-CimInstance -ClassName Win32_Service -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -in @(${svcNames}) } |
      Select-Object Name, State, StartMode | ConvertTo-Json -Compress
  `, [], 10000);

  const servicesMap = {};
  for (const s of (Array.isArray(svcList) ? svcList : svcList ? [svcList] : [])) {
    servicesMap[s.Name] = {
      startMode: s.StartMode,
      running: String(s.State).toLowerCase() === 'running',
    };
  }

  const capturedAt = new Date().toISOString();
  const items = [
    {
      category: 'ENERGÍA',
      parameter: 'ActivePowerScheme',
      previousValue: `${detectedPlanName} (${originalPowerGuid})`,
      targetNewValue: 'Máximo rendimiento / Alto rendimiento',
      capturedAt,
      commandOrApi: 'Win32_PowerPlan / powercfg /getactivescheme',
      reversionState: 'RESPALDADO',
    },
    {
      category: 'EFECTOS VISUALES',
      parameter: 'VisualEffects & Transparency',
      previousValue: JSON.stringify({
        visualFXSetting: regRead?.visualFXSetting ?? 0,
        enableTransparency: regRead?.enableTransparency ?? 1,
        minAnimate: regRead?.minAnimate ?? '1',
        dragFullWindows: regRead?.dragFullWindows ?? '1',
      }),
      targetNewValue: 'VisualFXSetting=3, EnableTransparency=0, MinAnimate=0',
      capturedAt,
      commandOrApi: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects + SystemParametersInfo',
      reversionState: 'RESPALDADO',
    },
    {
      category: 'SERVICIOS',
      parameter: 'SafeGamingServices',
      previousValue: JSON.stringify(servicesMap),
      targetNewValue: 'Manual (Detenido en sesión gaming; respeta Disabled)',
      capturedAt,
      commandOrApi: 'Win32_Service / Set-Service',
      reversionState: 'RESPALDADO',
    },
    {
      category: 'GPU Y JUEGOS',
      parameter: 'GameBar / GameDVR / DirectXUserGlobalSettings',
      previousValue: JSON.stringify({
        autoGameMode: regRead?.autoGameMode ?? 1,
        gameDvrEnabled: regRead?.gameDvrEnabled ?? 0,
        dxGlobalSettings: regRead?.dxGlobalSettings ?? '',
      }),
      targetNewValue: 'AutoGameModeEnabled=1, GameDVR_Enabled=0, SwapEffectUpgradeEnable=1',
      capturedAt,
      commandOrApi: 'HKCU\\Software\\Microsoft\\GameBar + HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences',
      reversionState: 'RESPALDADO',
    },
  ];

  const backup = {
    schemaVersion: 2,
    capturedAt,
    restoredAt: null,
    reversionState: 'ACTIVO_PENDIENTE_RESTAURAR',
    originalPowerGuid,
    originalPowerName: detectedPlanName,
    registry: regRead || {},
    services: servicesMap,
    disabledStartups: [], // Se agregan con detalle completo a medida que el modo desactiva inicios
    loweredPids: [],
    dnsBackup: null,
    hagsValue: undefined,
    items,
  };

  saveBackupPreExtremo(backup);
  return backup;
}

/**
 * Busca o desbloquea el plan Ultimate Performance sin crear duplicados por errores de acentos OEM CP850.
 */
async function resolveTargetGamingPowerPlan(isExtreme, acConnected) {
  if (!isExtreme || !acConnected) {
    return {
      guid: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
      name: 'Alto rendimiento',
    };
  }

  const currentEstado = getEstadoActual();
  const savedUltGuid = currentEstado.ultimatePowerGuid;

  const cimCheck = await runPowerShellJson(`
    $plans = @(Get-CimInstance -Namespace root\\cimv2\\power -ClassName Win32_PowerPlan -ErrorAction SilentlyContinue)
    $found = $null
    if ('${savedUltGuid || ''}' -ne '') {
      $found = $plans | Where-Object { $_.InstanceID -match '${savedUltGuid || ''}' } | Select-Object -First 1
    }
    if (-not $found) {
      $found = $plans | Where-Object { $_.ElementName -match 'Ultimate Performance|M.*ximo rendimiento' } | Select-Object -First 1
    }
    if ($found -and $found.InstanceID -match '([a-fA-F0-9-]{36})') {
      [PSCustomObject]@{ guid = $Matches[1].ToLower(); name = [string]$found.ElementName } | ConvertTo-Json -Compress
    } else {
      [PSCustomObject]@{ guid = $null; name = $null } | ConvertTo-Json -Compress
    }
  `, { guid: null, name: null }, 8000);

  if (cimCheck?.guid) {
    if (cimCheck.guid !== savedUltGuid) {
      saveEstadoActual({ ultimatePowerGuid: cimCheck.guid });
    }
    return {
      guid: cimCheck.guid,
      name: cimCheck.name || 'Máximo rendimiento (Ultimate Performance)',
    };
  }

  // Solo si realmente no existe ninguno en Win32_PowerPlan, desbloquear una única vez
  const dupRes = await runCommand('powercfg', ['-duplicatescheme', 'e9a42b02-d5df-448d-aa00-03f14749eb61']);
  const dupGuidMatch = (dupRes.stdout || '').match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
  if (dupGuidMatch) {
    const newGuid = dupGuidMatch[1].toLowerCase();
    saveEstadoActual({ ultimatePowerGuid: newGuid });
    return {
      guid: newGuid,
      name: 'Máximo rendimiento (Ultimate Performance)',
    };
  }

  return {
    guid: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
    name: 'Alto rendimiento',
  };
}

/**
 * EJECUCIÓN MAESTRA: ACTIVAR MODO EXTREMO 100% (o Perfiles Equilibrado / Gaming)
 */
async function activateExtremeMode(options = {}, onProgress = null) {
  const {
    profile = 'EXTREMO_100', // 'EQUILIBRADO' | 'GAMING' | 'EXTREMO_100'
    submodeTotal = false,
    closeBrowsers = false,
    allowCloseDiscord = false,
    disableHighMedStartups = true,
    optimizeGamingServices = true,
    disableSearchIndexing = false,
    cleanShaders = false, // Desactivado por defecto para no provocar recompilación de shaders y stuttering
    skipFileCleanup = false,
    selectedGame = null,
  } = options;

  const emit = (percent, stage) => {
    if (onProgress) onProgress({ percent, stage });
  };

  const isExtreme = profile === 'EXTREMO_100';
  const isGaming = profile === 'GAMING' || isExtreme;
  const isAdmin = await isRunningAsAdmin();

  emit(4, 'Guardando respaldo atómico backup_pre_extremo.json antes de aplicar cambios...');
  const backup = await ensureOriginalBackupSnapshot();
  const beforeTelemetry = await telemetryService.getLiveTelemetry();

  let optimizationsCount = 0;
  let closedProcessesTotal = 0;

  // =========================================================================
  // 1. ENERGÍA Y DESBLOQUEO DE PLAN OCULTO "ULTIMATE PERFORMANCE"
  // =========================================================================
  emit(14, 'Configurando energía de Windows y frecuencia máxima de CPU...');
  const batCtx = await detectPowerAndBatteryContext();

  if (isGaming) {
    const targetPlan = await resolveTargetGamingPowerPlan(isExtreme, batCtx.acConnected);
    const setScheme = await runCommand('powercfg', ['/setactive', targetPlan.guid]);
    if (setScheme.ok) {
      optimizationsCount += 1;
      appendLedgerEntry({
        category: 'ENERGÍA',
        label: 'Plan de energía activo de Windows',
        previousValue: `${backup.originalPowerName || 'Plan Original'} (${backup.originalPowerGuid})`,
        newValue: `${targetPlan.name} (${targetPlan.guid})`,
        commandOrApi: `powercfg /setactive ${targetPlan.guid}`,
        reversionState: 'ACTIVO',
        changeKey: 'power:scheme',
      });
    }

    if (isExtreme) {
      await runPowerShell(`
        powercfg /setacvalueindex SCHEME_CURRENT SUB_PROCESSOR PROCTHROTTLEMIN 100 2>$null
        powercfg /setacvalueindex SCHEME_CURRENT SUB_PROCESSOR PROCTHROTTLEMAX 100 2>$null
        powercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 2>$null
        powercfg /setacvalueindex SCHEME_CURRENT SUB_PCIEXPRESS ASPM 0 2>$null
        powercfg /setacvalueindex SCHEME_CURRENT SUB_DISK DISKIDLE 0 2>$null
        powercfg /setactive SCHEME_CURRENT 2>$null
      `, 12000);
      optimizationsCount += 4;
      appendLedgerEntry({
        category: 'ENERGÍA',
        label: 'Ahorro de CPU, USB Selectivo, PCIe ASPM y Apagado de Disco',
        previousValue: 'Ahorro estándar del plan de energía',
        newValue: 'CPU 100% constante + Ahorro USB/PCIe/Disco desactivado en CA',
        commandOrApi: 'powercfg /setacvalueindex SCHEME_CURRENT (PROCTHROTTLEMIN/MAX=100, USB=0, ASPM=0, DISKIDLE=0)',
        reversionState: 'ACTIVO',
        changeKey: 'power:subsettings',
      });
    }
  }

  // =========================================================================
  // 2. EFECTOS VISUALES AL MÍNIMO (REGISTRO + SystemParametersInfo EN VIVO)
  // =========================================================================
  if (isGaming) {
    emit(28, 'Reduciendo efectos visuales, transparencias y animaciones de Windows...');
    const disableWidgetsLine = (isExtreme && submodeTotal)
      ? `try { Set-ItemProperty -Path $adv -Name 'TaskbarDa' -Value 0 -Type DWord -Force -ErrorAction SilentlyContinue } catch {}`
      : '';

    const dragFullInt = isExtreme ? 0 : 1;
    const vfxPs = `
      $vfx = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects'
      if (-not (Test-Path $vfx)) { New-Item -Path $vfx -Force | Out-Null }
      Set-ItemProperty -Path $vfx -Name 'VisualFXSetting' -Value 3 -Type DWord -Force

      $pers = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
      if (-not (Test-Path $pers)) { New-Item -Path $pers -Force | Out-Null }
      Set-ItemProperty -Path $pers -Name 'EnableTransparency' -Value 0 -Type DWord -Force

      Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -Name 'MinAnimate' -Value '0' -Force
      Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'FontSmoothing' -Value '2' -Force
      Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'DragFullWindows' -Value '${dragFullInt}' -Force

      $adv = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced'
      if (-not (Test-Path $adv)) { New-Item -Path $adv -Force | Out-Null }
      Set-ItemProperty -Path $adv -Name 'TaskbarAnimations' -Value 0 -Type DWord -Force
      Set-ItemProperty -Path $adv -Name 'ListviewShadow' -Value 0 -Type DWord -Force
      Set-ItemProperty -Path $adv -Name 'IconsOnly' -Value 0 -Type DWord -Force
      ${disableWidgetsLine}

      Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32Vfx {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref bool pvParam, uint fWinIni);
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, uint pvParam, uint fWinIni);
}
"@ -ErrorAction SilentlyContinue
      try {
        $anim = $false
        [Win32Vfx]::SystemParametersInfo(0x1043, 0, [ref]$anim, 3) | Out-Null # SPI_SETCLIENTAREAANIMATION
        [Win32Vfx]::SystemParametersInfo(0x1003, 0, [ref]$anim, 3) | Out-Null # SPI_SETMENUANIMATION
        [Win32Vfx]::SystemParametersInfo(0x1005, 0, [ref]$anim, 3) | Out-Null # SPI_SETCOMBOBOXANIMATION
        [Win32Vfx]::SystemParametersInfo(0x1007, 0, [ref]$anim, 3) | Out-Null # SPI_SETLISTBOXSMOOTHSCROLLING
        [Win32Vfx]::SystemParametersInfo(0x0025, ${dragFullInt}, 0, 3) | Out-Null # SPI_SETDRAGFULLWINDOWS
      } catch {}
    `;
    await runPowerShell(vfxPs, 12000);
    optimizationsCount += submodeTotal ? 5 : 3;

    appendLedgerEntry({
      category: 'EFECTOS VISUALES',
      label: submodeTotal
        ? 'Efectos Visuales Mínimos + Submodo EXTREMO TOTAL (Sin transparencias ni animaciones)'
        : 'Efectos Visuales Gaming (Sin transparencias ni animaciones; fuentes y miniaturas nítidas)',
      previousValue: `VisualFX=${backup.registry?.visualFXSetting ?? 0}, Transparencia=${backup.registry?.enableTransparency ?? 1}, MinAnimate=${backup.registry?.minAnimate ?? '1'}`,
      newValue: `VisualFX=3, Transparencia=0, MinAnimate=0, DragFullWindows=${isExtreme ? '0' : '1'}`,
      commandOrApi: 'HKCU\\...\\VisualEffects + Themes\\Personalize + user32.dll!SystemParametersInfo(SPIF_SENDCHANGE)',
      reversionState: 'ACTIVO',
      changeKey: 'visual:effects',
    });
  }

  // =========================================================================
  // 3. PROCESOS, PRIORIDAD DE JUEGO Y MEMORIA RAM
  // =========================================================================
  emit(42, 'Cerrando procesos innecesarios, recortando Working Set RAM y priorizando juego...');
  const unnecRes = await startupProcessService.getUnnecessaryProcessGroups();
  const exeToClose = unnecRes.groups.map((g) => g.exeName);

  if (isExtreme && submodeTotal) {
    exeToClose.push('wallpaper64.exe', 'wallpaper32.exe', 'Widgets.exe', 'WidgetService.exe');
  }
  if (isGaming && closeBrowsers) {
    exeToClose.push(...GAME_MODE_BACKGROUND_TARGETS.browsers);
  }
  if (isGaming && allowCloseDiscord) {
    exeToClose.push('Discord.exe');
  }

  if (exeToClose.length > 0) {
    for (const exe of new Set(exeToClose)) {
      if (isCriticalProcess(exe) || isProtectedGameOrLauncher(exe)) continue;
      if (exe.toLowerCase() === 'discord.exe' && !allowCloseDiscord) continue;
      const r = await runCommand('taskkill', ['/IM', exe, '/T', '/F'], 4000);
      if (r.ok) closedProcessesTotal += 1;
    }
  }

  // Reducir prioridad de apps secundarias abiertas y subir prioridad al juego elegido
  const procSnapshot = await si.processes();
  const bgTargets = new Set([
    ...GAME_MODE_BACKGROUND_TARGETS.browsers,
    ...GAME_MODE_BACKGROUND_TARGETS.cloudSync,
    ...GAME_MODE_BACKGROUND_TARGETS.media,
  ].map((x) => x.toLowerCase()));

  const activeGameExe = String(selectedGame?.exeName || '').toLowerCase();
  const activeLauncherExe = String(selectedGame?.launcherExe || '').toLowerCase();
  const pidsToLower = [];
  const gamePids = [];

  for (const p of procSnapshot.list || []) {
    const nm = String(p.name || '').toLowerCase();
    if (!nm || p.pid <= 4) continue;
    if (activeGameExe && nm === activeGameExe) {
      gamePids.push(p.pid);
      continue;
    }
    if (nm === activeLauncherExe || isCriticalProcess(nm)) continue;
    if (bgTargets.has(nm)) pidsToLower.push(p.pid);
  }

  if (pidsToLower.length > 0) {
    await runPowerShell(`
      foreach ($id in @(${pidsToLower.join(',')})) {
        try { $pr = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($pr) { $pr.PriorityClass = 'BelowNormal' } } catch {}
      }
    `, 8000);
    optimizationsCount += 1;
  }

  if (gamePids.length > 0) {
    await runPowerShell(`
      foreach ($id in @(${gamePids.join(',')})) {
        try { $pr = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($pr) { $pr.PriorityClass = 'High' } } catch {}
      }
    `, 8000);
    optimizationsCount += 1;
  }

  // Trim real de Working Set RAM en procesos de segundo plano
  await runPowerShell(`
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class ExtremeMem { [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr h); }' -ErrorAction SilentlyContinue
    Get-Process | Where-Object { $_.Id -gt 4 -and $_.MainWindowHandle -eq 0 } | ForEach-Object { try { [ExtremeMem]::EmptyWorkingSet($_.Handle) | Out-Null } catch {} }
  `, 10000);
  optimizationsCount += 1;

  // =========================================================================
  // 4. PROGRAMAS DE INICIO (IMPACTO ALTO Y MEDIO NO ESENCIALES)
  // =========================================================================
  if (isGaming && disableHighMedStartups) {
    emit(56, 'Optimizando arranque: desactivando programas de impacto Alto y Medio no esenciales...');
    const allStartups = await startupProcessService.getStartupItems();
    const newlyDisabled = [...(backup.disabledStartups || [])];

    for (const item of allStartups) {
      if (!item.enabled) continue;
      const shouldTarget = isExtreme
        ? (item.impact === 'Alto' || item.impact === 'Medio')
        : item.impact === 'Alto';

      if (!shouldTarget) continue;

      const textCheck = `${item.name} ${item.command}`.toLowerCase();
      if (PROTECTED_STARTUP_KEYWORDS.some((kw) => textCheck.includes(kw))) continue;
      if (item.requiresAdmin && !isAdmin) continue;

      const resToggle = await startupProcessService.setStartupItemState(item, false, true);
      if (resToggle.ok) {
        optimizationsCount += 1;
        if (!newlyDisabled.some((d) => d.id === item.id)) {
          newlyDisabled.push(item);
        }
        appendLedgerEntry({
          category: 'ARRANQUE',
          label: `Inicio automático: ${item.name} (${item.impact})`,
          previousValue: 'Activado (0x02)',
          newValue: 'Desactivado (0x03)',
          commandOrApi: `${item.location} (StartupApproved Run)`,
          reversionState: 'ACTIVO',
          changeKey: `startup:${item.id}`,
        });
      }
    }

    backup.disabledStartups = newlyDisabled;
    saveBackupPreExtremo(backup);
  }

  // =========================================================================
  // 5. SERVICIOS GAMING EXTREMO (REQUIERE ADMIN — SOLO SERVICIOS SEGUROS)
  // =========================================================================
  if (isExtreme && optimizeGamingServices) {
    if (!isAdmin) {
      appendLedgerEntry({
        category: 'SERVICIOS',
        label: 'Perfil Servicios Gaming Extremo omitido (sin permisos de Administrador)',
        previousValue: 'Sin cambios',
        newValue: 'Ejecutá la app como Administrador si querés pausar servicios secundarios',
        commandOrApi: 'Set-Service / Stop-Service (Requiere UAC Admin)',
        reversionState: 'OMITIDO_SIN_ADMIN',
        changeKey: 'services:skipped_no_admin',
      });
    } else {
      emit(68, 'Aplicando perfil Servicios Gaming Extremo...');
      for (const svc of SAFE_GAMING_SERVICES) {
        if (svc.optionalKey === 'disableSearchIndexing' && !disableSearchIndexing) continue;
        const orig = backup.services?.[svc.name];
        if (!orig) continue;

        // CORRECCIÓN CRÍTICA: Si el servicio ya estaba Disabled por el usuario o sistema, NO cambiarlo a Manual
        if (String(orig.startMode).toLowerCase() === 'disabled') {
          continue;
        }

        const psSvc = `
          Set-Service -Name '${svc.name}' -StartupType Manual -ErrorAction Stop
          Stop-Service -Name '${svc.name}' -Force -ErrorAction SilentlyContinue
          Write-Output 'DONE'
        `;
        const rSvc = await runPowerShell(psSvc, 8000);
        if (rSvc.ok && rSvc.stdout.includes('DONE')) {
          optimizationsCount += 1;
          appendLedgerEntry({
            category: 'SERVICIOS',
            label: `${svc.simpleName} (${svc.name})`,
            previousValue: `${orig.startMode} (${orig.running ? 'En ejecución' : 'Detenido'})`,
            newValue: 'Manual (Detenido)',
            commandOrApi: `Set-Service -Name '${svc.name}' -StartupType Manual; Stop-Service -Name '${svc.name}'`,
            reversionState: 'ACTIVO',
            changeKey: `service:${svc.name}`,
          });
        }
      }
    }
  }

  // =========================================================================
  // 6. GPU Y JUEGOS (GAME MODE, JUEGOS EN VENTANA, NOTIFICACIONES, PREFERENCIA GPU)
  // =========================================================================
  if (isGaming) {
    emit(78, 'Configurando Game Mode, Optimizaciones de Juegos en Ventana y GPU...');
    const gameExeRule =
      selectedGame?.installPath && selectedGame.installPath.toLowerCase().endsWith('.exe') && fs.existsSync(selectedGame.installPath)
        ? `Set-ItemProperty -Path $dx -Name '${selectedGame.installPath.replace(/'/g, "''")}' -Value 'GpuPreference=2;' -Force`
        : '';

    await runPowerShell(`
      $gb = 'HKCU:\\Software\\Microsoft\\GameBar'
      if (-not (Test-Path $gb)) { New-Item -Path $gb -Force | Out-Null }
      Set-ItemProperty -Path $gb -Name 'AutoGameModeEnabled' -Value 1 -Type DWord -Force
      Set-ItemProperty -Path $gb -Name 'AllowAutoGameMode' -Value 1 -Type DWord -Force

      $dvr = 'HKCU:\\System\\GameConfigStore'
      if (-not (Test-Path $dvr)) { New-Item -Path $dvr -Force | Out-Null }
      Set-ItemProperty -Path $dvr -Name 'GameDVR_Enabled' -Value 0 -Type DWord -Force

      $dx = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
      if (-not (Test-Path $dx)) { New-Item -Path $dx -Force | Out-Null }
      Set-ItemProperty -Path $dx -Name 'DirectXUserGlobalSettings' -Value 'SwapEffectUpgradeEnable=1;VRROptimizeEnable=1;' -Force
      ${gameExeRule}

      $pn = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications'
      if (-not (Test-Path $pn)) { New-Item -Path $pn -Force | Out-Null }
      Set-ItemProperty -Path $pn -Name 'ToastEnabled' -Value 0 -Type DWord -Force
    `, 10000);

    optimizationsCount += 4;
    appendLedgerEntry({
      category: 'GPU Y JUEGOS',
      label: 'Game Mode + Optimizaciones para Juegos en Ventana + Supresión de GameDVR/Notificaciones',
      previousValue: `GameMode=${backup.registry?.autoGameMode ?? 1}, GameDVR=${backup.registry?.gameDvrEnabled ?? 0}, Toast=${backup.registry?.toastEnabled ?? 1}`,
      newValue: 'AutoGameMode=1, GameDVR=0, SwapEffectUpgradeEnable=1, ToastEnabled=0',
      commandOrApi: 'HKCU\\Software\\Microsoft\\GameBar + DirectX\\UserGpuPreferences + PushNotifications',
      reversionState: 'ACTIVO',
      changeKey: 'gpu:gaming_prefs',
    });
  }

  // =========================================================================
  // 7. RED Y BAJA LATENCIA (DESACTIVAR AHORRO DE ADAPTADOR Y NETWORK THROTTLING)
  // =========================================================================
  if (isGaming && isAdmin) {
    emit(86, 'Optimizando latencia de red y desactivando ahorro energético del adaptador...');
    await runPowerShell(`
      Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
        Disable-NetAdapterPowerManagement -Name $_.Name -NoRestart -ErrorAction SilentlyContinue
      }
      $mm = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile'
      if (Test-Path $mm) {
        Set-ItemProperty -Path $mm -Name 'NetworkThrottlingIndex' -Value 0xffffffff -Type DWord -Force -ErrorAction SilentlyContinue
        Set-ItemProperty -Path $mm -Name 'SystemResponsiveness' -Value 10 -Type DWord -Force -ErrorAction SilentlyContinue
      }
    `, 10000);
    optimizationsCount += 2;
    appendLedgerEntry({
      category: 'RED Y PING',
      label: 'Ahorro energético de placa de red y Multimedia Network Throttling',
      previousValue: `Throttling=${backup.registry?.networkThrottlingIndex ?? 10}, Responsiveness=${backup.registry?.systemResponsiveness ?? 20}`,
      newValue: 'NetworkThrottlingIndex=0xFFFFFFFF + SystemResponsiveness=10%',
      commandOrApi: 'Disable-NetAdapterPowerManagement + HKLM\\...\\Multimedia\\SystemProfile',
      reversionState: 'ACTIVO',
      changeKey: 'network:throttling',
    });
  }

  // =========================================================================
  // 8. LIMPIEZA AUTOMÁTICA SEGURA DE TEMPORALES (SIN BORRAR SHADERS POR DEFECTO)
  // =========================================================================
  let cleanRes = { totalFreedBytes: 0, totalDeletedFiles: 0 };
  if (!skipFileCleanup) {
    emit(92, 'Limpiando archivos temporales y cachés seguras...');
    cleanRes = await turboService.cleanTemporaryFiles({
      cleanBrowsers: true,
      cleanShaders: Boolean(cleanShaders),
      cleanWindowsUpdate: isAdmin,
      emptyRecycleBin: false,
      skipHistoryLog: true, // Evita duplicar bytesFreed en lifetime-stats.json
    });
    if ((cleanRes.totalDeletedFiles || 0) > 0) {
      optimizationsCount += 1;
      appendLedgerEntry({
        category: 'ALMACENAMIENTO',
        label: `Limpieza de archivos temporales (${cleanRes.totalDeletedFiles} archivos)`,
        previousValue: `${(cleanRes.totalFreedBytes / 1048576).toFixed(1)} MB ocupados en carpetas Temp`,
        newValue: 'Espacio liberado en disco',
        commandOrApi: 'fs.promises.unlink sobre rutas temporales seguras',
        reversionState: 'NO_REVERSIBLE',
        changeKey: 'storage:temp_clean',
      });
    }
  }

  emit(98, 'Verificando métricas reales finales...');
  await new Promise((r) => setTimeout(r, 350));
  const afterTelemetry = await telemetryService.getLiveTelemetry();

  // Diferencia real medida en memoria física disponible (sin cifras inventadas)
  const ramFreedBytes = Math.max(0, afterTelemetry.ram.freeBytes - beforeTelemetry.ram.freeBytes);

  const finalScore = profile === 'EXTREMO_100' ? (isAdmin ? 100 : 95) : profile === 'GAMING' ? 84 : 70;
  const nowIso = new Date().toISOString();

  const summary = {
    profile,
    submodeTotal,
    optimizationsApplied: optimizationsCount,
    diskFreedBytes: cleanRes.totalFreedBytes || 0,
    ramFreedBytes,
    closedProcessesCount: closedProcessesTotal,
    beforeRamPercent: beforeTelemetry.ram.percent,
    afterRamPercent: afterTelemetry.ram.percent,
    beforeCpuPercent: beforeTelemetry.cpu.percent,
    afterCpuPercent: afterTelemetry.cpu.percent,
    isAdminUsed: isAdmin,
    completedAt: nowIso,
  };

  saveEstadoActual({
    active: true,
    activeProfile: profile,
    submodeTotal,
    optimizationScore: finalScore,
    activatedAt: nowIso,
    lastOptimizationAt: nowIso,
    isAdminUsed: isAdmin,
    lastSummary: summary,
  });

  historyService.logAction({
    module: 'MODO EXTREMO 100%',
    title: `Activado perfil ${profile}${submodeTotal ? ' (EXTREMO TOTAL)' : ''}`,
    details: `Se aplicaron ${optimizationsCount} optimizaciones • Espacio liberado: ${(summary.diskFreedBytes / 1048576).toFixed(1)} MB • Procesos cerrados: ${closedProcessesTotal}`,
    bytesFreed: summary.diskFreedBytes,
    processesClosed: closedProcessesTotal,
    reversible: true,
  });

  try {
    const systemStatusService = require('./systemStatusService');
    await systemStatusService.recordOptimizationSuccess({
      type: `MODO EXTREMO 100% (${profile})`,
      result: 'éxito',
      spaceFreedBytes: summary.diskFreedBytes,
      processesClosedCount: closedProcessesTotal,
      startupAppsDisabledCount: Array.isArray(backup?.disabledStartups) ? backup.disabledStartups.length : 0,
      servicesModifiedCount: Object.keys(backup?.services || {}).length,
      appliedChangesCount: optimizationsCount,
    });
  } catch (statusErr) {
    console.warn('[ExtremeMode] Error actualizando estado_actual.json tras Modo Extremo:', statusErr.message);
  }

  invalidateExtremeCaches();
  emit(100, '¡MODO EXTREMO 100% — PC VOLADA ACTIVADO!');

  return {
    ok: true,
    summary,
  };
}

/**
 * BOTÓN MAESTRO: “RESTAURAR PC ORIGINAL”
 * Revierte energía, efectos visuales (Registro + SystemParametersInfo), servicios de Windows,
 * programas de inicio, prioridades de procesos, red/DNS y ajustes de GPU a su estado exacto previo.
 */
async function restoreOriginalPc(onProgress = null) {
  const emit = (percent, stage) => {
    if (onProgress) onProgress({ percent, stage });
  };

  const backup = getBackupPreExtremo();
  const isAdmin = await isRunningAsAdmin();
  const restoredSteps = [];
  const adminPendingWarnings = [];

  emit(15, 'Restaurando plan de energía original de Windows...');
  if (backup?.originalPowerGuid) {
    const pwrRes = await runCommand('powercfg', ['/setactive', backup.originalPowerGuid]);
    if (pwrRes.ok) {
      restoredSteps.push(`Plan de energía original restaurado (${backup.originalPowerName || backup.originalPowerGuid})`);
      historyService.markChangesReverted((e) => e.category === 'ENERGÍA');
    }
  }

  emit(35, 'Restaurando efectos visuales, transparencias, sombras y notificaciones...');
  if (backup?.registry) {
    const r = backup.registry;
    const minAnimBool = String(r.minAnimate ?? '1') !== '0' ? '$true' : '$false';
    const dragFullInt = String(r.dragFullWindows ?? '1') !== '0' ? 1 : 0;

    await runPowerShell(`
      $vfx = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects'
      if (-not (Test-Path $vfx)) { New-Item -Path $vfx -Force | Out-Null }
      Set-ItemProperty -Path $vfx -Name 'VisualFXSetting' -Value ${Number(r.visualFXSetting) || 0} -Type DWord -Force

      $pers = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
      if (-not (Test-Path $pers)) { New-Item -Path $pers -Force | Out-Null }
      Set-ItemProperty -Path $pers -Name 'EnableTransparency' -Value ${r.enableTransparency ?? 1} -Type DWord -Force

      Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -Name 'MinAnimate' -Value '${r.minAnimate ?? '1'}' -Force
      Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'DragFullWindows' -Value '${r.dragFullWindows ?? '1'}' -Force

      $adv = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced'
      if (-not (Test-Path $adv)) { New-Item -Path $adv -Force | Out-Null }
      Set-ItemProperty -Path $adv -Name 'TaskbarAnimations' -Value ${r.taskbarAnimations ?? 1} -Type DWord -Force
      Set-ItemProperty -Path $adv -Name 'ListviewShadow' -Value ${r.listviewShadow ?? 1} -Type DWord -Force
      try { Set-ItemProperty -Path $adv -Name 'TaskbarDa' -Value ${r.taskbarWidgets ?? 1} -Type DWord -Force -ErrorAction SilentlyContinue } catch {}

      $pn = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications'
      if (-not (Test-Path $pn)) { New-Item -Path $pn -Force | Out-Null }
      Set-ItemProperty -Path $pn -Name 'ToastEnabled' -Value ${r.toastEnabled ?? 1} -Type DWord -Force

      $gb = 'HKCU:\\Software\\Microsoft\\GameBar'
      if (-not (Test-Path $gb)) { New-Item -Path $gb -Force | Out-Null }
      Set-ItemProperty -Path $gb -Name 'AutoGameModeEnabled' -Value ${r.autoGameMode ?? 1} -Type DWord -Force

      $dvr = 'HKCU:\\System\\GameConfigStore'
      if (-not (Test-Path $dvr)) { New-Item -Path $dvr -Force | Out-Null }
      Set-ItemProperty -Path $dvr -Name 'GameDVR_Enabled' -Value ${r.gameDvrEnabled ?? 0} -Type DWord -Force

      $dx = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
      if (Test-Path $dx) {
        Set-ItemProperty -Path $dx -Name 'DirectXUserGlobalSettings' -Value '${String(r.dxGlobalSettings || '').replace(/'/g, "''")}' -Force
      }

      Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32VfxRestore {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref bool pvParam, uint fWinIni);
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, uint pvParam, uint fWinIni);
}
"@ -ErrorAction SilentlyContinue
      try {
        $anim = ${minAnimBool}
        [Win32VfxRestore]::SystemParametersInfo(0x1043, 0, [ref]$anim, 3) | Out-Null
        [Win32VfxRestore]::SystemParametersInfo(0x1003, 0, [ref]$anim, 3) | Out-Null
        [Win32VfxRestore]::SystemParametersInfo(0x1005, 0, [ref]$anim, 3) | Out-Null
        [Win32VfxRestore]::SystemParametersInfo(0x1007, 0, [ref]$anim, 3) | Out-Null
        [Win32VfxRestore]::SystemParametersInfo(0x0025, ${dragFullInt}, 0, 3) | Out-Null
      } catch {}
    `, 12000);
    restoredSteps.push('Efectos visuales, notificaciones y preferencias DirectX restaurados');
    historyService.markChangesReverted((e) => e.category === 'EFECTOS VISUALES' || e.category === 'GPU Y JUEGOS');
  }

  emit(55, 'Reactivando programas de inicio modificados por Modo Extremo...');
  if (Array.isArray(backup?.disabledStartups) && backup.disabledStartups.length > 0) {
    let reenabled = 0;
    for (const item of backup.disabledStartups) {
      if (item.requiresAdmin && !isAdmin) {
        adminPendingWarnings.push(`Inicio HKLM pendiente de Admin: ${item.name}`);
        continue;
      }
      const res = await startupProcessService.setStartupItemState(item, true, true);
      if (res.ok) {
        reenabled += 1;
        historyService.markChangesReverted((e) => e.changeKey === `startup:${item.id}`);
      }
    }
    if (reenabled > 0) {
      restoredSteps.push(`${reenabled} programa(s) de inicio reactivados`);
    }
  }

  emit(75, 'Restaurando servicios de Windows, adaptador de red y GPU...');
  if (backup?.services && Object.keys(backup.services).length > 0) {
    if (isAdmin) {
      for (const [svcName, meta] of Object.entries(backup.services)) {
        if (!SAFE_GAMING_SERVICES.some((s) => s.name === svcName)) continue;
        const startType = meta.startMode === 'Auto' ? 'Automatic' : meta.startMode === 'Disabled' ? 'Disabled' : 'Manual';
        await runPowerShell(`
          Set-Service -Name '${svcName}' -StartupType ${startType} -ErrorAction SilentlyContinue
          if (${meta.running ? '$true' : '$false'}) { Start-Service -Name '${svcName}' -ErrorAction SilentlyContinue }
        `, 6000);
      }
      restoredSteps.push('Servicios de Windows restaurados');
      historyService.markChangesReverted((e) => e.category === 'SERVICIOS');
    } else {
      const hasActiveSvcChanges = getChangeLedger().some(
        (e) => e.category === 'SERVICIOS' && e.reversionState === 'ACTIVO'
      );
      if (hasActiveSvcChanges) {
        adminPendingWarnings.push('Servicios de Windows requieren ejecutar como Administrador para revertirse');
      }
    }
  }

  if (backup?.registry) {
    if (isAdmin) {
      await runPowerShell(`
        Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
          Enable-NetAdapterPowerManagement -Name $_.Name -NoRestart -ErrorAction SilentlyContinue
        }
        $mm = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile'
        if (Test-Path $mm) {
          Set-ItemProperty -Path $mm -Name 'NetworkThrottlingIndex' -Value ${Number(backup.registry.networkThrottlingIndex) || 10} -Type DWord -Force -ErrorAction SilentlyContinue
          Set-ItemProperty -Path $mm -Name 'SystemResponsiveness' -Value ${Number(backup.registry.systemResponsiveness) || 20} -Type DWord -Force -ErrorAction SilentlyContinue
        }
      `, 8000);
      restoredSteps.push('Ajustes de red restaurados');
      historyService.markChangesReverted((e) => e.category === 'RED Y PING');
    }
  }

  if (isAdmin && backup?.dnsBackup?.adapterName) {
    const alias = backup.dnsBackup.adapterName.replace(/'/g, "''");
    const svrs = backup.dnsBackup.servers || [];
    if (svrs.length > 0) {
      const listStr = svrs.map((s) => `'${s}'`).join(',');
      await runPowerShell(`Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ServerAddresses (${listStr}) -ErrorAction SilentlyContinue`, 8000);
    } else {
      await runPowerShell(`Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ResetServerAddresses -ErrorAction SilentlyContinue`, 8000);
    }
    restoredSteps.push('Servidores DNS originales restaurados');
    historyService.markChangesReverted((e) => e.category === 'RED Y DNS');
  }

  if (isAdmin && backup?.hagsValue !== undefined) {
    await runPowerShell(`
      Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers' -Name 'HwSchMode' -Value ${Number(backup.hagsValue) || 1} -Type DWord -Force -ErrorAction SilentlyContinue
    `, 6000);
    restoredSteps.push('Configuración HAGS restaurada');
    historyService.markChangesReverted((e) => e.changeKey === 'gpu:hags');
  }

  // Revertir también privacidad y perfiles de juegos si fueron respaldados
  if (backup?.privacyBackup) {
    const p = backup.privacyBackup;
    await runPowerShell(`
      $ErrorActionPreference = 'SilentlyContinue'
      $adv = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo'
      if (Test-Path $adv) { Set-ItemProperty -Path $adv -Name 'Enabled' -Value ${Number(p.advertisingEnabled ?? 1)} -Type DWord -Force }
      $cdp = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager'
      if (Test-Path $cdp) { Set-ItemProperty -Path $cdp -Name 'SystemPaneSuggestionsEnabled' -Value ${Number(p.suggestionsEnabled ?? 1)} -Type DWord -Force }
      $bg = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications'
      if (Test-Path $bg) { Set-ItemProperty -Path $bg -Name 'GlobalUserDisabled' -Value ${Number(p.bgGlobalDisabled ?? 0)} -Type DWord -Force }
    `, 6000);
    restoredSteps.push('Privacidad y segundo plano original restaurados');
    historyService.markChangesReverted((e) => e.category === 'PRIVACIDAD');
  }

  try {
    const gameProfilesService = require('./gameProfilesService');
    const gRest = await gameProfilesService.restoreAllGamesOriginalConfig();
    if (gRest.restoredCount > 0) {
      restoredSteps.push(`${gRest.restoredCount} perfil(es) de juego restaurados`);
    }
  } catch {}

  // Revertir también cualquier ajuste pendiente del historial general (Modo TURBO / Game Mode Ultra)
  const generalRestore = await historyService.restoreAllSystemChanges({ skipStatusUpdate: true });
  if (generalRestore.restoredCount > 0) {
    restoredSteps.push(...generalRestore.restoredItems);
  }

  const nowIso = new Date().toISOString();

  // Conservar backup_pre_extremo.json en disco con estado REVERTIDO para auditoría completa
  if (backup && adminPendingWarnings.length === 0) {
    const updatedBackup = {
      ...backup,
      restoredAt: nowIso,
      reversionState: 'REVERTIDO',
      items: Array.isArray(backup.items)
        ? backup.items.map((it) => ({ ...it, reversionState: 'REVERTIDO', restoredAt: nowIso }))
        : [],
    };
    saveBackupPreExtremo(updatedBackup);
  }

  appendLedgerEntry({
    category: 'RESTAURACIÓN TOTAL',
    label: 'RESTAURAR PC ORIGINAL ejecutado',
    previousValue: 'Modo Extremo Activo',
    newValue: adminPendingWarnings.length > 0
      ? `Restaurado (Advertencia: ${adminPendingWarnings.join('; ')})`
      : 'Configuración original de Windows restaurada íntegramente',
    commandOrApi: 'powercfg /setactive + Registry + SystemParametersInfo + StartupApproved',
    reversionState: 'REVERTIDO',
    changeKey: 'restore:master',
  });

  saveEstadoActual({
    active: false,
    submodeTotal: false,
    optimizationScore: 45,
    restoredAt: nowIso,
  });

  try {
    const systemStatusService = require('./systemStatusService');
    await systemStatusService.recordRestoration();
  } catch (statusErr) {
    console.warn('[ExtremeMode] Error actualizando estado_actual.json tras restaurar:', statusErr.message);
  }

  historyService.logAction({
    module: 'RESTAURAR PC ORIGINAL',
    title: 'PC devuelta a su configuración original',
    details: restoredSteps.join(' • ') || 'Todos los valores originales fueron restablecidos.',
  });

  invalidateExtremeCaches();
  emit(100, '¡Tu PC volvió a su configuración original!');

  return {
    ok: true,
    restoredSteps,
    adminPendingWarnings,
    message: restoredSteps.length > 0
      ? `Restauración completa: ${restoredSteps.join(' • ')}`
      : 'Tu PC ya se encuentra en su configuración original.',
  };
}

async function getQuickStabilitySummary() {
  return healthService.generateHealthReport();
}

module.exports = {
  SAFE_GAMING_SERVICES,
  detectPowerAndBatteryContext,
  getBackupPreExtremo,
  getEstadoActual,
  getChangeLedger,
  getGamingServicesStatus,
  ensureOriginalBackupSnapshot,
  getExtremeDashboardStatus,
  activateExtremeMode,
  restoreOriginalPc,
  revertSingleService,
  setHagsEnabled,
  openOfficialGpuDriverPage,
  testNetworkAndPing,
  applyOptionalFastDns,
  getQuickStabilitySummary,
};
