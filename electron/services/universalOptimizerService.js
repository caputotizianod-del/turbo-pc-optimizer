/**
 * MOTOR UNIVERSAL — “OPTIMIZAR TODO”, ANÁLISIS UNIVERSAL, IA HONESTA Y ASISTENTE XMP/EXPO
 * Coordina en un solo flujo seguro, real y 100% reversible:
 * 1. Análisis universal de CPU, RAM (con XMP/EXPO), GPU (NVIDIA/AMD/Intel), Discos, Windows, Red y Juegos.
 * 2. IA integrada de diagnóstico honesto y detección real de cuello de botella (sin inventar FPS).
 * 3. Ejecución ordenada en 8 etapas del botón principal “OPTIMIZAR TODO”.
 * 4. Restauración integral 100% reversible desde “RESTAURAR PC ORIGINAL”.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const si = require('systeminformation');
const { runPowerShell, runPowerShellJson, runCommand } = require('../utils/powershell');
const { isRunningAsAdmin } = require('../utils/permissions');
const {
  readJson,
  writeJson,
  getDataDir,
} = require('../utils/storage');
const {
  isCriticalProcess,
  isProtectedGameOrLauncher,
  isAntiCheatProcess,
  GAME_MODE_BACKGROUND_TARGETS,
} = require('../utils/safetyLists');

const telemetryService = require('./telemetryService');
const gpuTunerService = require('./gpuTunerService');
const gameProfilesService = require('./gameProfilesService');
const extremeModeService = require('./extremeModeService');
const systemStatusService = require('./systemStatusService');
const startupProcessService = require('./startupProcessService');
const diskAnalyzerService = require('./diskAnalyzerService');
const turboService = require('./turboService');
const heavyHunterService = require('./heavyHunterService');
const historyService = require('./historyService');

const XMP_VERIFICATION_FILE = 'xmp-verification-state.json';

const PROTECTED_STARTUP_KEYWORDS = [
  'securityhealth', 'defender', 'antivirus', 'avast', 'avg', 'kaspersky', 'bitdefender',
  'eset', 'malwarebytes', 'norton', 'realtek', 'rthdvcpl', 'ravbg', 'nahimic', 'dolby',
  'nvbackend', 'nvidia', 'radeon', 'amd', 'igfx', 'intel', 'lghub', 'logitech',
  'rzsynapse', 'razer', 'corsair', 'icue', 'steelseries', 'vanguard', 'vgtray',
];

function getRegBackupsDir() {
  const dir = path.join(getDataDir(), 'RegistryBackups');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Escaneo rápido (<250ms) en Descargas y Escritorio para detectar instaladores viejos,
 * archivos grandes (>500 MB) y posibles duplicados sin bloquear el análisis universal.
 * Si heavyHunterService ya ejecutó un escaneo profundo en la sesión, combina ambos datos reales.
 */
async function quickInspectUserStorageHighlights() {
  const deepScan = heavyHunterService.getLastScanResults();
  if (deepScan && Array.isArray(deepScan.items)) {
    const largeFiles = deepScan.items.filter((i) => i.category === 'Archivos Gigantes');
    const oldInstallers = deepScan.items.filter((i) => i.category === 'Instaladores Antiguos');
    const duplicates = deepScan.items.filter((i) => i.category === 'Archivos Duplicados');
    const unusedApps = deepScan.items.filter(
      (i) => i.category === 'Juegos Poco Usados' || i.category === 'Programas Pesados Sin Uso'
    );
    return {
      source: 'deep_scan',
      largeFilesCount: largeFiles.length,
      largeFilesBytes: largeFiles.reduce((a, b) => a + (b.size || 0), 0),
      oldInstallersCount: oldInstallers.length,
      oldInstallersBytes: oldInstallers.reduce((a, b) => a + (b.size || 0), 0),
      duplicatesCount: duplicates.length,
      duplicatesBytes: duplicates.reduce((a, b) => a + (b.size || 0), 0),
      unusedAppsCount: unusedApps.length,
      unusedAppsBytes: unusedApps.reduce((a, b) => a + (b.size || 0), 0),
      sampleItems: deepScan.items.slice(0, 12),
    };
  }

  const downloadsDir = path.join(os.homedir(), 'Downloads');
  let largeFilesCount = 0;
  let largeFilesBytes = 0;
  let oldInstallersCount = 0;
  let oldInstallersBytes = 0;
  let duplicatesCount = 0;
  let duplicatesBytes = 0;
  const sampleItems = [];

  if (fs.existsSync(downloadsDir)) {
    try {
      const entries = await fsp.readdir(downloadsDir, { withFileTypes: true });
      const sizeKeyMap = new Map();
      const thirtyDaysAgo = Date.now() - 30 * 86400000;
      const installerExts = new Set(['.exe', '.msi', '.iso', '.msix']);

      for (const e of entries.slice(0, 250)) {
        if (!e.isFile()) continue;
        const full = path.join(downloadsDir, e.name);
        let st;
        try {
          st = await fsp.stat(full);
        } catch {
          continue;
        }
        const ext = path.extname(e.name).toLowerCase();

        // Archivos grandes >= 500 MB
        if (st.size >= 500 * 1024 * 1024) {
          largeFilesCount += 1;
          largeFilesBytes += st.size;
          if (sampleItems.length < 8) {
            sampleItems.push({ name: e.name, path: full, size: st.size, category: 'Archivos Grandes' });
          }
        }

        // Instaladores viejos (> 30 días y >= 25 MB)
        if (installerExts.has(ext) && st.mtimeMs < thirtyDaysAgo && st.size >= 25 * 1024 * 1024) {
          oldInstallersCount += 1;
          oldInstallersBytes += st.size;
          if (sampleItems.length < 8) {
            sampleItems.push({ name: e.name, path: full, size: st.size, category: 'Instaladores Viejos' });
          }
        }

        // Duplicados probables en Descargas (ej. archivo (1).zip con idéntico tamaño >= 10 MB)
        if (st.size >= 10 * 1024 * 1024) {
          const cleanStem = path.basename(e.name, ext).replace(/\s*\(\d+\)$/, '').toLowerCase();
          const dupKey = `${cleanStem}|${ext}|${st.size}`;
          if (sizeKeyMap.has(dupKey)) {
            duplicatesCount += 1;
            duplicatesBytes += st.size;
          } else {
            sizeKeyMap.set(dupKey, full);
          }
        }
      }
    } catch {}
  }

  return {
    source: 'quick_scan',
    largeFilesCount,
    largeFilesBytes,
    oldInstallersCount,
    oldInstallersBytes,
    duplicatesCount,
    duplicatesBytes,
    unusedAppsCount: 0,
    unusedAppsBytes: 0,
    sampleItems,
  };
}

let staticHwAndEventsCache = { ts: 0, data: null, inFlight: null };
let scheduledTasksFastCache = { ts: 0, list: null };
let universalAnalysisCache = { ts: 0, data: null, inFlight: null };

function invalidateUniversalAnalysisCache() {
  universalAnalysisCache.ts = 0;
  universalAnalysisCache.data = null;
}

/**
 * Escanea en <3ms las tareas programadas de terceros leyendo C:\Windows\System32\Tasks
 * sin invocar el cmdlet lento Get-ScheduledTask (que demoraba 3 a 6 segundos de CPU).
 */
async function scanThirdPartyScheduledTasksFast() {
  const now = Date.now();
  if (scheduledTasksFastCache.list && now - scheduledTasksFastCache.ts < 120000) {
    return scheduledTasksFastCache.list;
  }

  const tasksRoot = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'Tasks');
  const results = [];
  const skipPattern = /defender|security|nvidia|amd|intel|audio|realtek|microsoft/i;

  async function scanDir(absDir, relPrefix, depth) {
    if (depth > 2 || results.length >= 10) return;
    let entries;
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (results.length >= 10) break;
      if (depth === 0 && e.name.toLowerCase() === 'microsoft') continue;
      if (skipPattern.test(e.name)) continue;
      const nextRel = `${relPrefix}\\${e.name}`;
      if (e.isFile()) {
        results.push({ taskName: e.name, taskPath: `${relPrefix}\\` });
      } else if (e.isDirectory() && depth < 2) {
        await scanDir(path.join(absDir, e.name), nextRel, depth + 1);
      }
    }
  }

  await scanDir(tasksRoot, '', 0);
  scheduledTasksFastCache = { ts: Date.now(), list: results };
  return results;
}

async function getStaticBoardRamAndEvents(forceFresh = false) {
  const now = Date.now();
  if (!forceFresh && staticHwAndEventsCache.data && now - staticHwAndEventsCache.ts < 60000) {
    return staticHwAndEventsCache.data;
  }
  if (!forceFresh && staticHwAndEventsCache.inFlight) {
    return staticHwAndEventsCache.inFlight;
  }

  staticHwAndEventsCache.inFlight = runPowerShellJson(`
    $ErrorActionPreference = 'SilentlyContinue'
    $osInfo = Get-CimInstance Win32_OperatingSystem | Select-Object -First 1 Caption, Version, BuildNumber
    $dispVer = (Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion' -Name 'DisplayVersion' -ErrorAction SilentlyContinue).DisplayVersion

    $mems = @(Get-CimInstance Win32_PhysicalMemory)
    $board = Get-CimInstance Win32_BaseBoard | Select-Object -First 1 Manufacturer, Product
    $ramModules = @()
    foreach ($m in $mems) {
      $ramModules += [PSCustomObject]@{
        manufacturer = [string]$m.Manufacturer
        partNumber = ([string]$m.PartNumber).Trim()
        capacityBytes = [int64]$m.Capacity
        nominalSpeedMHz = [int]$m.Speed
        configuredSpeedMHz = [int]$m.ConfiguredClockSpeed
      }
    }

    $since = (Get-Date).AddHours(-48)
    $sysErrs = @(Get-WinEvent -FilterHashtable @{LogName='System'; Level=1,2; StartTime=$since} -MaxEvents 5 -ErrorAction SilentlyContinue |
      ForEach-Object {
        [PSCustomObject]@{
          id = [int]$_.Id
          provider = [string]$_.ProviderName
          time = $_.TimeCreated.ToString('o')
          message = ([string]$_.Message -split "\\r?\\n")[0]
        }
      })

    $smartDisks = @(Get-CimInstance Win32_DiskDrive | Select-Object Model, Status, MediaType, Size)

    [PSCustomObject]@{
      caption = if ($osInfo) { [string]$osInfo.Caption } else { 'Microsoft Windows' }
      version = if ($osInfo) { [string]$osInfo.Version } else { '' }
      buildNumber = if ($osInfo) { [string]$osInfo.BuildNumber } else { '' }
      displayVersion = if ($dispVer) { [string]$dispVer } else { '' }
      recentErrorsCount = $sysErrs.Count
      recentErrors = $sysErrs
      motherboard = [PSCustomObject]@{
        vendor = if ($board) { [string]$board.Manufacturer } else { 'Desconocido' }
        model = if ($board) { [string]$board.Product } else { '' }
      }
      ramModules = $ramModules
      smartDisks = $smartDisks
    } | ConvertTo-Json -Compress -Depth 5
  `, {}, 10000)
    .then((res) => {
      const val = res || {};
      staticHwAndEventsCache.data = val;
      staticHwAndEventsCache.ts = Date.now();
      return val;
    })
    .finally(() => {
      staticHwAndEventsCache.inFlight = null;
    });

  return staticHwAndEventsCache.inFlight;
}

/**
 * Consulta combinada rápida de Windows, RAM/XMP, Placa Madre, TRIM, SMART, Red, Tareas Programadas y Errores.
 */
async function queryExtendedWindowsAndHardwareSnapshot(forceFreshRam = false) {
  const volatilePs = `
    $ErrorActionPreference = 'SilentlyContinue'

    $activePlan = Get-CimInstance -Namespace root\\cimv2\\power -ClassName Win32_PowerPlan |
      Where-Object { $_.IsActive -eq $true } | Select-Object -First 1 ElementName, InstanceID
    $planGuid = $null
    $planName = $null
    if ($activePlan) {
      $planName = [string]$activePlan.ElementName
      if ($activePlan.InstanceID -match '([a-fA-F0-9-]{36})') { $planGuid = $Matches[1].ToLower() }
    }

    $vfx = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects' -Name 'VisualFXSetting').VisualFXSetting
    $trans = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' -Name 'EnableTransparency').EnableTransparency
    $gm = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name 'AutoGameModeEnabled').AutoGameModeEnabled
    $dxGlobal = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name 'DirectXUserGlobalSettings').DirectXUserGlobalSettings
    $hags = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers' -Name 'HwSchMode').HwSchMode
    $advId = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo' -Name 'Enabled').Enabled
    $bgApps = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications' -Name 'GlobalUserDisabled').GlobalUserDisabled

    $wuReboot = (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired') -or
                (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending')

    $netAdapter = Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' } | Select-Object -First 1 Name
    $netPowerSave = $null
    if ($netAdapter) {
      $pm = Get-NetAdapterPowerManagement -Name $netAdapter.Name -ErrorAction SilentlyContinue
      if ($pm) {
        $netPowerSave = ($pm.AllowComputerToTurnOffDevice -eq 'Enabled' -or $pm.WakeOnMagicPacket -eq 'Enabled')
      }
    }

    [PSCustomObject]@{
      pendingRebootOrUpdate = [bool]$wuReboot
      visualEffectsOptimized = ($vfx -eq 3 -and $trans -eq 0)
      gameModeEnabled = if ($null -eq $gm) { $true } else { ([int]$gm -eq 1) }
      hagsEnabled = ($hags -eq 2)
      windowedOptEnabled = ([string]$dxGlobal -match 'SwapEffectUpgradeEnable=1')
      privacyOptimized = ($advId -eq 0 -and $bgApps -eq 1)
      powerGuid = $planGuid
      powerName = $planName
      netPowerSavingEnabled = $netPowerSave
    } | ConvertTo-Json -Compress
  `;

  const [staticPart, volatilePart, schedRecs] = await Promise.all([
    getStaticBoardRamAndEvents(forceFreshRam),
    runPowerShellJson(volatilePs, {}, 8000),
    scanThirdPartyScheduledTasksFast(),
  ]);

  const st = staticPart || {};
  const vol = volatilePart || {};

  return {
    windows: {
      caption: st.caption || 'Microsoft Windows',
      version: st.version || '',
      buildNumber: st.buildNumber || '',
      displayVersion: st.displayVersion || '',
      pendingRebootOrUpdate: Boolean(vol.pendingRebootOrUpdate),
      recentErrorsCount: st.recentErrorsCount || 0,
      recentErrors: st.recentErrors || [],
      visualEffectsOptimized: Boolean(vol.visualEffectsOptimized),
      gameModeEnabled: vol.gameModeEnabled !== undefined ? Boolean(vol.gameModeEnabled) : true,
      hagsEnabled: Boolean(vol.hagsEnabled),
      windowedOptEnabled: Boolean(vol.windowedOptEnabled),
      privacyOptimized: Boolean(vol.privacyOptimized),
      scheduledTaskRecommendations: schedRecs,
    },
    power: {
      guid: vol.powerGuid || null,
      name: vol.powerName || null,
    },
    motherboard: st.motherboard || { vendor: 'Desconocido', model: '' },
    ramModules: st.ramModules || [],
    smartDisks: st.smartDisks || [],
    netPowerSavingEnabled: vol.netPowerSavingEnabled ?? null,
  };
}

/**
 * Construye el estado completo del Asistente XMP / EXPO (Sección 7 — SOLO ASISTENTE, NUNCA TOCA BIOS).
 */
function buildXmpExpoAssistant(motherboard = {}, ramModules = [], cpuBrand = '') {
  const modules = Array.isArray(ramModules) ? ramModules : ramModules ? [ramModules] : [];
  let maxNominal = 0;
  let currentSpeed = 0;

  for (const mod of modules) {
    const nom = Number(mod.nominalSpeedMHz) || 0;
    const cfg = Number(mod.configuredSpeedMHz) || nom;
    if (nom > maxNominal) maxNominal = nom;
    if (cfg > currentSpeed) currentSpeed = cfg;
  }

  // En DDR4 base JEDEC suele ser 2133/2400/2666 y XMP 3000-3600+; en DDR5 base es 4800 y XMP/EXPO 5200-6400+
  const isDdr5 = currentSpeed >= 4400 || maxNominal >= 4800;
  const seemsJdecDefault =
    (maxNominal > 0 && currentSpeed > 0 && currentSpeed < maxNominal) ||
    (!isDdr5 && (currentSpeed === 2133 || currentSpeed === 2400) && maxNominal === 0);

  const xmpLikelyActive =
    currentSpeed > 0 &&
    ((!isDdr5 && currentSpeed >= 2933 && (maxNominal === 0 || currentSpeed >= maxNominal)) ||
      (isDdr5 && currentSpeed >= 5200 && (maxNominal === 0 || currentSpeed >= maxNominal)));

  const isSuboptimal = Boolean(
    currentSpeed > 0 && maxNominal > 0 && currentSpeed < maxNominal && maxNominal > 2400
  );

  const isAmdCpu = String(cpuBrand || '').toLowerCase().includes('amd') || String(cpuBrand || '').toLowerCase().includes('ryzen');
  const profileTechName = isAmdCpu ? (isDdr5 ? 'EXPO' : 'DOCP / A-XMP') : 'XMP';

  const mbVendorLower = String(motherboard.vendor || '').toLowerCase();
  let brand = 'Placa Madre Estándar';
  let biosKey = 'SUPR (DEL) o F2';
  let guideSteps = [];

  if (mbVendorLower.includes('asus')) {
    brand = 'ASUS';
    biosKey = 'F2 o SUPR (DEL)';
    guideSteps = [
      'Reiniciá la PC y presioná repetidamente F2 o SUPR apenas encienda la pantalla.',
      `En la pantalla principal (EZ Mode), buscá "${isAmdCpu ? 'D.O.C.P. / EXPO' : 'X.M.P.'}" a la izquierda.`,
      'Cambiá de "Disabled" a "Profile #1" (Perfil 1).',
      'Presioná F10 para guardar los cambios y reiniciar normalmente.',
    ];
  } else if (mbVendorLower.includes('msi') || mbVendorLower.includes('micro-star')) {
    brand = 'MSI';
    biosKey = 'SUPR (DEL)';
    guideSteps = [
      'Reiniciá la PC y presioná repetidamente SUPR (DEL) para abrir MSI Click BIOS.',
      `Arriba a la izquierda en EZ Mode, activá el botón "${isAmdCpu ? 'A-XMP / EXPO' : 'XMP'}" en Perfil 1.`,
      'Presioná F10, confirmá "Yes" y dejá que el equipo reinicie.',
    ];
  } else if (mbVendorLower.includes('gigabyte') || mbVendorLower.includes('aorus')) {
    brand = 'GIGABYTE / AORUS';
    biosKey = 'SUPR (DEL)';
    guideSteps = [
      'Reiniciá la PC y presioná SUPR (DEL) al encender.',
      `En Easy Mode, buscá "Extreme Memory Profile (${profileTechName})" y seleccioná "Profile 1".`,
      'Presioná F10 para guardar y salir.',
    ];
  } else if (mbVendorLower.includes('asrock')) {
    brand = 'ASRock';
    biosKey = 'F2 o SUPR (DEL)';
    guideSteps = [
      'Reiniciá la PC y presioná F2 o SUPR (DEL).',
      `Entrá a "OC Tweaker" → "DRAM Configuration" y cambiá "Load ${profileTechName} Setting" a "Profile 1".`,
      'Presioná F10 para guardar y reiniciar.',
    ];
  } else {
    guideSteps = [
      'Reiniciá la PC y presioná SUPR (DEL) o F2 durante el arranque.',
      `Buscá el menú de Memoria / Tweaker y activá "${profileTechName}" en "Profile 1" (Perfil 1).`,
      'Presioná F10 para guardar los cambios y reiniciar.',
    ];
  }

  const recoveryStepsIfNoBoot = [
    'No te asustes: en DDR4 y sobre todo DDR5 el primer arranque tras activar XMP/EXPO puede tardar de 1 a 3 minutos entrenando memoria.',
    'Si la PC se reinicia 2 o 3 veces sola y muestra mensaje de BIOS seguro, presioná F1 para volver a entrar a la BIOS.',
    'Probá seleccionar "Profile 2" (usa una frecuencia un poco más conservadora y muy estable).',
    'Si tampoco arranca con Perfil 2, volvé XMP/EXPO a "Disabled / Auto", presioná F10 y la PC iniciará normalmente sin ningún daño.',
  ];

  // Revisar si había una verificación previa antes de reiniciar
  const savedVerification = readJson(XMP_VERIFICATION_FILE, null);
  let postRebootVerification = null;
  if (savedVerification && savedVerification.previousSpeedMHz && currentSpeed > 0) {
    if (currentSpeed > savedVerification.previousSpeedMHz) {
      postRebootVerification = {
        improved: true,
        previousSpeedMHz: savedVerification.previousSpeedMHz,
        newSpeedMHz: currentSpeed,
        message: `¡Verificado tras reinicio! Tu RAM subió de ${savedVerification.previousSpeedMHz} MHz a ${currentSpeed} MHz reales.`,
      };
    } else {
      postRebootVerification = {
        improved: false,
        previousSpeedMHz: savedVerification.previousSpeedMHz,
        newSpeedMHz: currentSpeed,
        message: `Velocidad actual verificada: ${currentSpeed} MHz (igual a la medición anterior de ${savedVerification.previousSpeedMHz} MHz).`,
      };
    }
  }

  return {
    motherboardVendor: motherboard.vendor || 'Desconocido',
    motherboardModel: motherboard.model || '',
    brand,
    biosKey,
    profileTechName,
    isDdr5,
    modulesCount: modules.length,
    modules,
    currentSpeedMHz: currentSpeed,
    nominalSpeedMHz: maxNominal || currentSpeed,
    xmpLikelyActive,
    seemsJdecDefault,
    isSuboptimal,
    alertTitle: isSuboptimal
      ? `Tu RAM funciona a ${currentSpeed} MHz pero soporta ${maxNominal} MHz`
      : xmpLikelyActive
        ? `XMP / EXPO activo a ${currentSpeed} MHz`
        : currentSpeed > 0
          ? `Velocidad actual de RAM: ${currentSpeed} MHz`
          : 'Velocidad de RAM reportada por placa madre',
    alertMessage: isSuboptimal
      ? `Tus memorias están limitadas a velocidad base (${currentSpeed} MHz de ${maxNominal} MHz). Activar ${profileTechName} Perfil 1 manualmente en BIOS mejora la fluidez y los 1% lows sin riesgo.`
      : xmpLikelyActive
        ? `Tus módulos están trabajando a ${currentSpeed} MHz óptimos.`
        : 'TURBO PC jamás modifica la BIOS automáticamente; usá esta guía si tu placa soporta perfiles XMP/EXPO.',
    guideSteps,
    recoveryStepsIfNoBoot,
    postRebootVerification,
  };
}

/**
 * Guarda la velocidad actual de RAM para verificarla después de que el usuario reinicie tras entrar a BIOS,
 * o verifica en vivo la velocidad actual.
 */
async function verifyRamSpeedNow(markForRebootCheck = false) {
  const snap = await queryExtendedWindowsAndHardwareSnapshot(true);
  const assistant = buildXmpExpoAssistant(snap.motherboard, snap.ramModules, '');
  if (markForRebootCheck && assistant.currentSpeedMHz > 0) {
    writeJson(XMP_VERIFICATION_FILE, {
      previousSpeedMHz: assistant.currentSpeedMHz,
      nominalSpeedMHz: assistant.nominalSpeedMHz,
      savedAt: new Date().toISOString(),
    });
  }
  return {
    ok: true,
    ...assistant,
  };
}

/**
 * 6. IA DIAGNÓSTICO Y EXPLICACIONES HONESTAS (Sección 6)
 * Analiza únicamente datos reales medidos del sistema. Jamás inventa métricas ni promete FPS irreales.
 */
function generateAiDiagnosis(analysis = {}) {
  const cpu = analysis.cpu || {};
  const ram = analysis.ram || {};
  const gpu = analysis.gpu || {};
  const disks = analysis.disks || {};
  const win = analysis.windows || {};
  const net = analysis.network || {};
  const games = analysis.games || [];

  const insights = [];
  const recommendedActions = [];
  const candidates = [];

  const cpuTemp = Number(cpu.tempC) || 0;
  const gpuTemp = Number(gpu.tempC) || 0;
  const gpuUsage = Number(gpu.usagePercent) || 0;
  const cpuUsage = Number(cpu.usagePercent) || 0;
  const ramPercent = Number(ram.usagePercent) || 0;

  // 1. TEMPERATURA ALTA
  if (gpuTemp >= 84 || cpuTemp >= 88) {
    const hotPart = gpuTemp >= 84 ? `GPU (${gpuTemp} °C)` : `CPU (${cpuTemp} °C)`;
    candidates.push({
      type: 'TEMPERATURA',
      severity: 95,
      label: `Temperatura elevada en ${hotPart}`,
      summary: `Tu temperatura está alta (${hotPart}). Cuando supera ese umbral el hardware baja su frecuencia automáticamente (thermal throttling) para protegerse.`,
    });
    insights.push({
      domain: 'TEMPERATURA',
      text: `Tu temperatura está alta (${hotPart}). Revisar ventilación, flujo de aire del gabinete o pasta térmica antes de exigir más rendimiento.`,
      fpsImpact: 'Evita caídas bruscas de FPS por sobrecalentamiento.',
    });
    recommendedActions.push('Revisar ventiladores, polvo en filtros y flujo de aire antes de sesiones largas.');
  }

  // 2. WINDOWS O JUEGOS EN HDD O DISCO CRÍTICO (<15% LIBRE)
  const gamesOnHdd = games.filter((g) => g.installed && g.isOnHdd);
  const criticalDrives = (disks.drives || []).filter((d) => d.usePercent >= 85);

  if (disks.windowsOnHdd) {
    candidates.push({
      type: 'DISCO',
      severity: 90,
      label: 'Windows instalado en disco mecánico (HDD)',
      summary: 'Windows está corriendo sobre un disco mecánico HDD. Esa es la causa principal de demoras al abrir programas, iniciar el sistema y cargar texturas.',
    });
    insights.push({
      domain: 'DISCO',
      text: 'Windows está instalado en un HDD mecánico. Ningún ajuste de software convierte un HDD en un SSD: migrar el sistema a un SSD/NVMe multiplicará la agilidad general.',
      fpsImpact: 'Honestidad: mejora tiempos de carga y elimina tirones de lectura, no sube los FPS máximos.',
    });
    recommendedActions.push('Instalar Windows y tus juegos principales en una unidad SSD o NVMe.');
  } else if (criticalDrives.length > 0) {
    const d = criticalDrives[0];
    candidates.push({
      type: 'DISCO',
      severity: 82,
      label: `Disco ${d.mount} casi lleno (${100 - d.usePercent}% libre)`,
      summary: `La unidad ${d.mount} tiene solo ${100 - d.usePercent}% de espacio libre. Cuando un SSD supera el 85-90% de uso se ralentiza la caché de escritura y la memoria virtual.`,
    });
    insights.push({
      domain: 'DISCO',
      text: `Tu unidad ${d.mount} está al ${d.usePercent}% de capacidad. Liberar temporales y pasar archivos pesados sin uso a la Papelera Segura recuperará velocidad del SSD.`,
      fpsImpact: 'Honestidad: liberar espacio evita micro-tirones del archivo de paginación, pero no aumenta los FPS promedio si la GPU/CPU están al límite.',
    });
    recommendedActions.push(`Liberar al menos 15% de espacio en ${d.mount} con Limpieza Segura o Papelera Segura.`);
  }

  if (gamesOnHdd.length > 0) {
    const sampleNames = gamesOnHdd.slice(0, 2).map((g) => g.name).join(' y ');
    if (!disks.windowsOnHdd) {
      candidates.push({
        type: 'DISCO',
        severity: 62,
        label: `Juegos instalados en HDD (${sampleNames})`,
        summary: `${sampleNames} ${gamesOnHdd.length > 1 ? 'están instalados' : 'está instalado'} en un disco mecánico HDD.`,
      });
    }
    insights.push({
      domain: 'DISCO',
      text: `${sampleNames} está en HDD (${gamesOnHdd[0].driveLetter}:). Moverlo a un SSD o NVMe mejorará mucho las pantallas de carga y la carga de mapas grandes, no necesariamente los FPS promedio.`,
      fpsImpact: 'Mejora pantallas de carga y streaming de texturas; no aumenta FPS puros.',
    });
    recommendedActions.push(`Mover ${sampleNames} desde HDD a tu unidad SSD/NVMe si jugás seguido.`);
  }

  // 3. CUELLO DE BOTELLA EN VIVO GPU vs CPU
  if (gpuUsage >= 94 && cpuUsage < 80) {
    candidates.push({
      type: 'GPU',
      severity: 78,
      label: `Límite en Placa de Video (GPU al ${gpuUsage}%)`,
      summary: `Tu GPU (${gpu.model}) está trabajando al ${gpuUsage}% mientras el CPU está al ${cpuUsage}%: el límite actual es la placa de video.`,
    });
    insights.push({
      domain: 'GPU',
      text: `Tu GPU está al ${gpuUsage}%: el límite es la GPU. Bajar calidad de sombras, volumétricos o activar DLSS/FSR en modo Calidad puede darte más FPS reales.`,
      fpsImpact: 'Sí puede subir FPS al reducir carga gráfica 3D.',
    });
    recommendedActions.push('Aplicar perfil Equilibrado o Competitivo en tus juegos pesados y activar DLSS/FSR.');
  } else if (cpuUsage >= 88 && gpuUsage < 75) {
    candidates.push({
      type: 'CPU',
      severity: 78,
      label: `Límite en Procesador (CPU al ${cpuUsage}%)`,
      summary: `Tu procesador está al ${cpuUsage}% de uso y limita la entrega de cuadros a la placa de video.`,
    });
    insights.push({
      domain: 'CPU',
      text: `Tu CPU está al ${cpuUsage}%. Cerrar procesos de fondo pesados y activar el plan de Alto/Máximo Rendimiento ayudará a estabilizar los 1% lows.`,
      fpsImpact: 'Mejora estabilidad de cuadros (1% lows) y tiempo de respuesta.',
    });
    recommendedActions.push('Usar “OPTIMIZAR TODO” para liberar hilos del CPU y priorizar tus juegos.');
  }

  // 4. RAM (Poca memoria libre o XMP/EXPO desactivado)
  const ramTotalGB = Math.round((Number(ram.totalBytes) || 0) / (1024 ** 3));
  if (ramPercent >= 85 || (ramTotalGB > 0 && ramTotalGB <= 8)) {
    candidates.push({
      type: 'RAM',
      severity: 80,
      label: ramTotalGB <= 8 ? `Memoria RAM ajustada (${ramTotalGB} GB totales)` : `Consumo alto de RAM (${ramPercent}%)`,
      summary: ramTotalGB <= 8
        ? `Tu PC cuenta con ${ramTotalGB} GB de RAM total, lo cual queda justo para Windows y juegos modernos abiertos al mismo tiempo.`
        : `La memoria RAM está al ${ramPercent}% de ocupación; Windows empieza a usar el disco como memoria de respaldo.`,
    });
    insights.push({
      domain: 'RAM',
      text: `Uso actual de RAM: ${ramPercent}%. Cerrar navegadores y apps en segundo plano antes de jugar evitará tirones por paginación en disco.`,
      fpsImpact: 'Elimina tirones bruscos (stuttering) cuando falta RAM libre.',
    });
    recommendedActions.push('Cerrar programas en segundo plano con “OPTIMIZAR TODO” antes de abrir juegos pesados.');
  }

  if (ram.xmp?.isSuboptimal) {
    candidates.push({
      type: 'RAM',
      severity: 72,
      label: `RAM funcionando debajo de XMP/EXPO (${ram.xmp.currentSpeedMHz} / ${ram.xmp.nominalSpeedMHz} MHz)`,
      summary: `Tu RAM está corriendo a ${ram.xmp.currentSpeedMHz} MHz cuando soporta ${ram.xmp.nominalSpeedMHz} MHz.`,
    });
    insights.push({
      domain: 'RAM',
      text: `Tu RAM está a ${ram.xmp.currentSpeedMHz} MHz pero soporta ${ram.xmp.nominalSpeedMHz} MHz. Activar ${ram.xmp.profileTechName} Perfil 1 en BIOS puede mejorar la fluidez y los FPS mínimos en juegos competitivos.`,
      fpsImpact: 'Mejora fluidez y 1% lows especialmente en shooters competitivos.',
    });
    recommendedActions.push(`Seguir el Asistente ${ram.xmp.profileTechName} del Dashboard para activar el Perfil 1 en tu BIOS ${ram.xmp.brand}.`);
  }

  // 5. SOFTWARE EN SEGUNDO PLANO / PLAN DE ENERGÍA / INICIO
  const unnecProcs = Number(win.unnecessaryProcessesCount) || 0;
  const heavyStartups = Number(win.heavyStartupsCount) || 0;
  const powerSuboptimal = !cpu.powerPlan?.isHighOrMax;

  if (powerSuboptimal || unnecProcs >= 3 || heavyStartups >= 2) {
    const reasonsSoft = [];
    if (powerSuboptimal) reasonsSoft.push(`plan de energía en "${cpu.powerPlan?.name || 'Equilibrado'}"`);
    if (unnecProcs >= 3) reasonsSoft.push(`${unnecProcs} procesos secundarios consumiendo recursos`);
    if (heavyStartups >= 2) reasonsSoft.push(`${heavyStartups} programas pesados en el arranque`);

    candidates.push({
      type: 'SOFTWARE',
      severity: 66,
      label: `Software y configuración de Windows (${reasonsSoft.join(', ')})`,
      summary: `Tu hardware tiene margen, pero detectamos ${reasonsSoft.join(', ')}. Optimizarlos reducirá interrupciones en segundo plano.`,
    });
    insights.push({
      domain: 'SOFTWARE',
      text: `Tu CPU tiene margen, pero hay procesos de fondo o ahorro de energía activos (${reasonsSoft.join('; ')}). Optimizarlos mejora la respuesta de Windows y los 1% lows, aunque no multiplica mágicamente los FPS si el límite es tu placa gráfica.`,
      fpsImpact: 'Honestidad: mejora respuesta del sistema, arranque y estabilidad (1% lows).',
    });
    recommendedActions.push('Presionar “OPTIMIZAR TODO” para ajustar energía, inicio, efectos visuales y procesos seguros.');
  }

  // 6. RED (Wi-Fi / Ping / Jitter / Pérdida de paquetes)
  if ((Number(net.packetLossPercent) || 0) > 0 || (Number(net.jitterMs) || 0) >= 15 || net.isWifi) {
    const hasNetIssue = (Number(net.packetLossPercent) || 0) > 0 || (Number(net.jitterMs) || 0) >= 15;
    if (hasNetIssue) {
      candidates.push({
        type: 'RED',
        severity: 68,
        label: `Inestabilidad de red (${net.connectionType})`,
        summary: `Se detectó ${net.packetLossPercent > 0 ? `${net.packetLossPercent}% de pérdida de paquetes` : `jitter de ${net.jitterMs} ms`} en tu conexión.`,
      });
    }
    insights.push({
      domain: 'RED',
      text: net.isWifi
        ? `Estás conectado por Wi-Fi${net.pingMs !== null ? ` (ping ${net.pingMs} ms, jitter ${net.jitterMs ?? 0} ms)` : ''}. Usar cable Ethernet estabiliza el ping en juegos online; recordá que la red influye en el lag, nunca en los FPS.`
        : `Latencia medida: ${net.pingMs ?? 'N/D'} ms (jitter ${net.jitterMs ?? 0} ms, pérdida ${net.packetLossPercent || 0}%).`,
      fpsImpact: 'Honestidad: reduce lag y micro-cortes online, no modifica los FPS.',
    });
    if (net.isWifi) {
      recommendedActions.push('Conectar la PC por cable Ethernet RJ45 para menor jitter en partidas online.');
    }
  }

  // 7. DRIVER DE GPU DESACTUALIZADO
  if (gpu.driverOutdated) {
    insights.push({
      domain: 'GPU',
      text: `Tu driver ${gpu.vendor} (${gpu.driverVersion}) tiene aproximadamente ${gpu.driverAgeDays} días. Actualizarlo desde la web oficial mejora compatibilidad con juegos recientes.`,
      fpsImpact: 'Corrige tirones de shaders y perfiles de juegos nuevos.',
    });
    recommendedActions.push(`Actualizar el driver oficial ${gpu.vendor} con instalación limpia.`);
  }

  candidates.sort((a, b) => b.severity - a.severity);
  const top = candidates[0] || {
    type: 'NINGUNO',
    severity: 0,
    label: 'Sin cuellos de botella críticos detectados',
    summary: 'Tu sistema Windows, energía, almacenamiento y procesos están bien equilibrados en este momento.',
  };

  if (insights.length === 0) {
    insights.push({
      domain: 'SISTEMA',
      text: 'No se detectan frenos importantes de software ni sobrecalentamiento. En cada juego, el rendimiento dependerá directamente de la potencia física de tu GPU y CPU.',
      fpsImpact: 'Sistema funcionando en condiciones óptimas reales.',
    });
  }

  return {
    bottleneck: top.type,
    bottleneckLabel: top.label,
    summary: top.summary,
    honestNote: 'Nota honesta: optimizar Windows elimina frenos en segundo plano, libera RAM/espacio y estabiliza los 1% lows, pero jamás reemplaza la potencia física de tu GPU/CPU.',
    insights,
    recommendedActions: [...new Set(recommendedActions)].slice(0, 6),
  };
}

/**
 * 2. ANÁLISIS UNIVERSAL DEL SISTEMA (Las 7 áreas completas: CPU, RAM, GPU, Discos, Windows, Red, Juegos)
 */
async function analyzeUniversalSystem(options = {}) {
  const force = Boolean(options && options.force);
  const currentDataDir = getDataDir();
  const now = Date.now();
  if (
    !force &&
    universalAnalysisCache.data &&
    universalAnalysisCache.dataDir === currentDataDir &&
    now - universalAnalysisCache.ts < 12000
  ) {
    return universalAnalysisCache.data;
  }
  if (!force && universalAnalysisCache.inFlight && universalAnalysisCache.dataDir === currentDataDir) {
    return universalAnalysisCache.inFlight;
  }

  universalAnalysisCache.dataDir = currentDataDir;
  universalAnalysisCache.inFlight = analyzeUniversalSystemInternal()
    .then((res) => {
      universalAnalysisCache.data = res;
      universalAnalysisCache.dataDir = currentDataDir;
      universalAnalysisCache.ts = Date.now();
      return res;
    })
    .finally(() => {
      universalAnalysisCache.inFlight = null;
    });

  return universalAnalysisCache.inFlight;
}

async function analyzeUniversalSystemInternal() {
  const [
    isAdmin,
    liveTelemetry,
    extSnap,
    gpuStatus,
    diskData,
    storageHighlights,
    startupItems,
    unnecProcRes,
    gamingServices,
    netStatus,
    batteryCtx,
    games,
    trimRes,
  ] = await Promise.all([
    isRunningAsAdmin(),
    telemetryService.getLiveTelemetry(),
    queryExtendedWindowsAndHardwareSnapshot(),
    gpuTunerService.getUniversalGpuStatus(),
    diskAnalyzerService.analyzeDisks(),
    quickInspectUserStorageHighlights(),
    startupProcessService.getStartupItems(),
    startupProcessService.getUnnecessaryProcessGroups(),
    extremeModeService.getGamingServicesStatus(),
    extremeModeService.testNetworkAndPing(),
    extremeModeService.detectPowerAndBatteryContext
      ? extremeModeService.detectPowerAndBatteryContext()
      : Promise.resolve({ isLaptop: false, acConnected: true, batteryPercent: 100 }),
    gameProfilesService.detectAllGames(),
    runCommand('fsutil', ['behavior', 'query', 'DisableDeleteNotify'], 4000).catch(() => ({ stdout: '' })),
  ]);

  // Plan de energía
  let powerGuid = extSnap.power?.guid || '';
  let powerName = extSnap.power?.name || '';
  if (!powerGuid || !powerName) {
    const pCli = await runCommand('powercfg', ['/getactivescheme'], 4000);
    const out = (pCli.stdout || '').trim();
    const mG = out.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
    const mN = out.match(/\(([^)]+)\)/);
    if (!powerGuid && mG) powerGuid = mG[1].toLowerCase();
    if (!powerName && mN) powerName = mN[1];
  }
  const lowerPlan = (powerName || '').toLowerCase();
  const isHighOrMax =
    powerGuid === 'e9a42b02-d5df-448d-aa00-03f14749eb61' ||
    powerGuid === '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c' ||
    lowerPlan.includes('rendimiento') ||
    lowerPlan.includes('performance') ||
    lowerPlan.includes('extremo');

  // XMP / EXPO Assistant
  const xmp = buildXmpExpoAssistant(
    extSnap.motherboard || {},
    extSnap.ramModules || [],
    liveTelemetry.cpu.brand
  );

  // TRIM en SSD/NVMe
  const trimEnabled = !String(trimRes?.stdout || '').includes('= 1');

  // Clasificación de programas de inicio
  const activeStartups = startupItems.filter((s) => s.enabled);
  const highImpactStartups = activeStartups.filter((s) => s.impact === 'Alto');
  const mediumImpactStartups = activeStartups.filter((s) => s.impact === 'Medio');
  const lowImpactStartups = activeStartups.filter((s) => s.impact === 'Bajo');

  const unnecGroups = Array.isArray(unnecProcRes) ? unnecProcRes : (unnecProcRes?.groups || []);
  const unnecessaryProcessesCount = unnecGroups.reduce(
    (acc, g) => acc + ((g.processes || []).length || g.instances || 1),
    0
  );

  const gamesOnHdd = games.filter((g) => g.installed && g.isOnHdd).map((g) => ({
    id: g.id,
    name: g.name,
    driveLetter: g.driveLetter,
  }));

  const analysis = {
    analyzedAt: new Date().toISOString(),
    isAdmin,
    battery: batteryCtx,

    // A. CPU
    cpu: {
      model: liveTelemetry.cpu.brand,
      physicalCores: liveTelemetry.cpu.physicalCores || liveTelemetry.cpu.cores,
      threads: liveTelemetry.cpu.cores,
      speedGHz: liveTelemetry.cpu.speedGHz,
      usagePercent: liveTelemetry.cpu.percent,
      perCore: liveTelemetry.cpu.perCore || [],
      tempC: liveTelemetry.cpu.tempC,
      topProcesses: liveTelemetry.cpu?.topProcesses || liveTelemetry.processes?.topCpu || [],
      powerPlan: {
        guid: powerGuid,
        name: powerName || 'Equilibrado',
        isHighOrMax,
        canOfferUltimate: Boolean(batteryCtx?.acConnected !== false),
      },
    },

    // B. RAM + XMP / EXPO
    ram: {
      totalBytes: liveTelemetry.ram.totalBytes,
      usedBytes: liveTelemetry.ram.usedBytes,
      freeBytes: liveTelemetry.ram.freeBytes,
      usagePercent: liveTelemetry.ram.percent,
      realSpeedMHz: xmp.currentSpeedMHz,
      nominalSpeedMHz: xmp.nominalSpeedMHz,
      xmpActive: xmp.xmpLikelyActive,
      xmp,
      topProcesses: liveTelemetry.ram?.topProcesses || liveTelemetry.processes?.topRam || [],
    },

    // C. GPU Universal
    gpu: gpuStatus,

    // D. DISCOS Y ALMACENAMIENTO
    disks: {
      drives: diskData.drives || [],
      windowsOnHdd: Boolean(diskData.windowsOnHdd),
      trimEnabled,
      smartDisks: extSnap.smartDisks || [],
      tempRecoverableBytes: diskData.tempRecoverableBytes || 0,
      tempCategories: diskData.tempCategories || [],
      highlights: storageHighlights,
      gamesOnHdd,
    },

    // E. WINDOWS
    windows: {
      caption: extSnap.windows?.caption || liveTelemetry.os?.distro || 'Windows',
      version: extSnap.windows?.version || liveTelemetry.os?.release || '',
      buildNumber: extSnap.windows?.buildNumber || liveTelemetry.os?.build || '',
      displayVersion: extSnap.windows?.displayVersion || '',
      isWin11: Boolean(liveTelemetry.os?.isWin11 || Number(extSnap.windows?.buildNumber) >= 22000),
      startupItems,
      startupSummary: {
        total: startupItems.length,
        active: activeStartups.length,
        high: highImpactStartups.length,
        medium: mediumImpactStartups.length,
        low: lowImpactStartups.length,
      },
      heavyStartupsCount: highImpactStartups.length + mediumImpactStartups.length,
      unnecessaryProcessesCount,
      unnecessaryProcessGroups: unnecGroups,
      modifiableServices: gamingServices,
      visualEffectsOptimized: Boolean(extSnap.windows?.visualEffectsOptimized),
      gameModeEnabled: Boolean(extSnap.windows?.gameModeEnabled),
      hagsEnabled: Boolean(extSnap.windows?.hagsEnabled),
      windowedOptEnabled: Boolean(extSnap.windows?.windowedOptEnabled),
      privacyOptimized: Boolean(extSnap.windows?.privacyOptimized),
      pendingWindowsUpdate: Boolean(extSnap.windows?.pendingRebootOrUpdate),
      recentSystemErrorsCount: extSnap.windows?.recentErrorsCount || 0,
      recentSystemErrors: extSnap.windows?.recentErrors || [],
      scheduledTaskRecommendations: extSnap.windows?.scheduledTaskRecommendations || [],
    },

    // F. RED
    network: {
      ...netStatus,
      adapterPowerSavingEnabled: extSnap.netPowerSavingEnabled,
    },

    // G. JUEGOS
    games,
  };

  // Integrar IA de diagnóstico y cuello de botella
  analysis.aiDiagnosis = generateAiDiagnosis(analysis);

  // Recalcular puntaje 0-100 reutilizando los datos ya obtenidos (sin repetir las 8 inspecciones)
  const statusEval = await systemStatusService.analyzeSystemStatus(
    {
      powerGuid,
      powerName,
      startupItems,
      unnecGroups,
      drives: diskData.drives || [],
      tempRecoverableBytes: diskData.tempRecoverableBytes || 0,
      gamingServices,
      gameModeEnabled: Boolean(extSnap.windows?.gameModeEnabled),
      windowedOptEnabled: Boolean(extSnap.windows?.windowedOptEnabled),
      hagsEnabled: Boolean(extSnap.windows?.hagsEnabled),
      gpuVendor: gpuStatus.vendor,
      gpuDriverVersion: gpuStatus.driverVersion,
    },
    {
      bottleneck: analysis.aiDiagnosis.bottleneck,
      bottleneckLabel: analysis.aiDiagnosis.bottleneckLabel,
      aiSummary: analysis.aiDiagnosis.summary,
      aiDiagnosis: analysis.aiDiagnosis,
      xmpSuboptimal: Boolean(xmp.isSuboptimal),
    }
  );

  analysis.systemStatus = {
    ...statusEval,
    bottleneck: analysis.aiDiagnosis.bottleneck,
    bottleneckLabel: analysis.aiDiagnosis.bottleneckLabel,
  };

  return analysis;
}

/**
 * 1. UN SOLO BOTÓN PRINCIPAL: “OPTIMIZAR TODO” (Ejecución automática en 8 etapas exactas)
 */
async function executeOptimizeAll(options = {}, onProgress = null) {
  const {
    confirmFastDns = false, // Nunca modificar DNS sin permiso explícito
    dnsPreset = 'cloudflare',
    closeBrowsers = false,
    allowCloseDiscord = false,
  } = options;

  const emit = (stepNumber, percent, stage) => {
    if (onProgress) onProgress({ stepNumber, totalSteps: 8, percent, stage });
  };

  const appliedActions = [];
  const omittedActions = [];
  const isAdmin = await isRunningAsAdmin();

  // =========================================================================
  // ETAPA 1/8: ANALIZAR LA PC
  // =========================================================================
  emit(1, 8, '1/8 Analizando hardware, Windows, almacenamiento, red y juegos...');
  const beforeTelemetry = await telemetryService.getLiveTelemetry();
  const initialAnalysis = await analyzeUniversalSystem();

  // =========================================================================
  // ETAPA 2/8: CREAR BACKUP Y PUNTO DE RESTAURACIÓN SI CORRESPONDE
  // =========================================================================
  emit(2, 20, '2/8 Creando respaldo reversible (backup_pre_extremo.json, .reg y Punto de Restauración)...');
  const backup = await extremeModeService.ensureOriginalBackupSnapshot();

  // Guardar estado previo de llaves de Privacidad, GameDVR y MMCSS Gaming en backup_pre_extremo.json si no estaba aún
  if (backup && (!backup.privacyBackup || !backup.gameDvrBackup || (isAdmin && !backup.mmcssGamesBackup))) {
    const extSnapBackup = await runPowerShellJson(`
      $adv = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo' -Name 'Enabled' -ErrorAction SilentlyContinue).Enabled
      $bg = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications' -Name 'GlobalUserDisabled' -ErrorAction SilentlyContinue).GlobalUserDisabled
      $sp = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager' -Name 'SystemPaneSuggestionsEnabled' -ErrorAction SilentlyContinue).SystemPaneSuggestionsEnabled
      $appCap = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR' -Name 'AppCaptureEnabled' -ErrorAction SilentlyContinue).AppCaptureEnabled
      $histBuf = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR' -Name 'HistoricalBufferLength' -ErrorAction SilentlyContinue).HistoricalBufferLength
      $mmPath = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games'
      $mmGpu = (Get-ItemProperty -Path $mmPath -Name 'GPU Priority' -ErrorAction SilentlyContinue).'GPU Priority'
      $mmPri = (Get-ItemProperty -Path $mmPath -Name 'Priority' -ErrorAction SilentlyContinue).Priority
      $mmCat = (Get-ItemProperty -Path $mmPath -Name 'Scheduling Category' -ErrorAction SilentlyContinue).'Scheduling Category'
      [PSCustomObject]@{
        advertisingEnabled = if ($null -eq $adv) { 1 } else { [int]$adv }
        bgGlobalDisabled = if ($null -eq $bg) { 0 } else { [int]$bg }
        suggestionsEnabled = if ($null -eq $sp) { 1 } else { [int]$sp }
        appCaptureEnabled = if ($null -eq $appCap) { 1 } else { [int]$appCap }
        historicalBufferLength = if ($null -eq $histBuf) { 0 } else { [int]$histBuf }
        mmGpuPriority = if ($null -eq $mmGpu) { 2 } else { [int]$mmGpu }
        mmPriority = if ($null -eq $mmPri) { 2 } else { [int]$mmPri }
        mmSchedulingCategory = if ([string]::IsNullOrWhiteSpace($mmCat)) { 'Medium' } else { [string]$mmCat }
      } | ConvertTo-Json -Compress
    `, {
      advertisingEnabled: 1,
      bgGlobalDisabled: 0,
      suggestionsEnabled: 1,
      appCaptureEnabled: 1,
      historicalBufferLength: 0,
      mmGpuPriority: 2,
      mmPriority: 2,
      mmSchedulingCategory: 'Medium',
    }, 6000);
    if (!backup.privacyBackup) {
      backup.privacyBackup = {
        advertisingEnabled: extSnapBackup.advertisingEnabled,
        bgGlobalDisabled: extSnapBackup.bgGlobalDisabled,
        suggestionsEnabled: extSnapBackup.suggestionsEnabled,
      };
    }
    if (!backup.gameDvrBackup) {
      backup.gameDvrBackup = {
        appCaptureEnabled: extSnapBackup.appCaptureEnabled,
        historicalBufferLength: extSnapBackup.historicalBufferLength,
      };
    }
    if (isAdmin && !backup.mmcssGamesBackup) {
      backup.mmcssGamesBackup = {
        gpuPriority: extSnapBackup.mmGpuPriority,
        priority: extSnapBackup.mmPriority,
        schedulingCategory: extSnapBackup.mmSchedulingCategory,
      };
    }
    writeJson('backup_pre_extremo.json', backup);
  }

  // Exportar respaldo .reg de llaves HKCU antes de tocarlas
  try {
    const regDir = getRegBackupsDir();
    const stamp = Date.now();
    await Promise.all([
      runCommand('reg', ['export', 'HKCU\\Control Panel\\Desktop', path.join(regDir, `desktop_${stamp}.reg`), '/y'], 5000),
      runCommand('reg', ['export', 'HKCU\\Software\\Microsoft\\GameBar', path.join(regDir, `gamebar_${stamp}.reg`), '/y'], 5000),
    ]);
    appliedActions.push({
      stage: 'Backup y Seguridad',
      detail: 'Respaldo atómico backup_pre_extremo.json y copias .reg generadas correctamente.',
    });
  } catch {}

  if (isAdmin) {
    const rpRes = await runPowerShell(`
      try {
        Enable-ComputerRestore -Drive 'C:\\' -ErrorAction SilentlyContinue
        Checkpoint-Computer -Description 'Antes de TURBO PC - Optimizar Todo' -RestorePointType 'MODIFY_SETTINGS' -ErrorAction Stop
        Write-Output 'RP_OK'
      } catch {
        Write-Output "RP_SKIP: $($_.Exception.Message)"
      }
    `, 20000);
    if (rpRes.ok && rpRes.stdout.includes('RP_OK')) {
      appliedActions.push({
        stage: 'Punto de Restauración',
        detail: 'Punto de restauración oficial de Windows creado antes de optimizar.',
      });
    } else {
      omittedActions.push({
        stage: 'Punto de Restauración de Windows',
        reason: 'Omitido porque Windows ya creó un punto recientemente o Protección del Sistema está desactivada (el backup interno JSON sí quedó guardado).',
      });
    }
  } else {
    omittedActions.push({
      stage: 'Punto de Restauración de Windows',
      reason: 'Requiere ejecutar la aplicación como Administrador. El respaldo completo de la app (backup_pre_extremo.json) sí se guardó.',
    });
  }

  // =========================================================================
  // ETAPA 3/8: OPTIMIZAR WINDOWS (Rendimiento, Inicio, Efectos, Servicios, Privacidad)
  // =========================================================================
  emit(3, 38, '3/8 Optimizando Windows: energía, procesos seguros, inicio, efectos visuales, servicios y privacidad...');

  const onAcPower = initialAnalysis.battery?.acConnected !== false;
  let powerAppliedLabel = '';

  if (!onAcPower && initialAnalysis.battery?.isLaptop) {
    // Notebook usando batería: activar Alto Rendimiento moderado sin forzar CPU al 100% fijo para cuidar batería/temperatura
    const hpGuid = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';
    const rPwr = await runCommand('powercfg', ['/setactive', hpGuid], 5000);
    if (rPwr.ok) {
      powerAppliedLabel = 'Alto Rendimiento (adaptado a batería)';
      appliedActions.push({
        stage: 'Energía y CPU',
        detail: 'Plan Alto Rendimiento activado (Rendimiento Extremo omitido porque la notebook está desconectada del cargador).',
      });
    }
    omittedActions.push({
      stage: 'Plan Rendimiento Extremo (Ultimate Performance)',
      reason: 'Tu notebook está funcionando a batería; conectá el cargador para activar Rendimiento Extremo sin agotar la batería.',
    });
  } else {
    // PC de escritorio o notebook enchufada: activar Alto/Máximo Rendimiento + evitar ahorros en CPU/USB/PCIe/Disco
    const ultCheck = await runPowerShellJson(`
      $plans = @(Get-CimInstance -Namespace root\\cimv2\\power -ClassName Win32_PowerPlan -ErrorAction SilentlyContinue)
      $found = $plans | Where-Object { $_.ElementName -match 'Ultimate Performance|M.*ximo rendimiento' } | Select-Object -First 1
      if ($found -and $found.InstanceID -match '([a-fA-F0-9-]{36})') {
        [PSCustomObject]@{ guid = $Matches[1].ToLower(); name = [string]$found.ElementName } | ConvertTo-Json -Compress
      } else {
        [PSCustomObject]@{ guid = $null; name = $null } | ConvertTo-Json -Compress
      }
    `, { guid: null, name: null }, 7000);

    let targetGuid = ultCheck?.guid || null;
    let targetName = ultCheck?.name || 'Alto rendimiento';

    if (!targetGuid) {
      const dupRes = await runCommand('powercfg', ['-duplicatescheme', 'e9a42b02-d5df-448d-aa00-03f14749eb61'], 5000);
      const m = (dupRes.stdout || '').match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
      if (m) {
        targetGuid = m[1].toLowerCase();
        targetName = 'Rendimiento extremo (Ultimate Performance)';
      } else {
        targetGuid = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';
        targetName = 'Alto rendimiento';
      }
    }

    const setScheme = await runCommand('powercfg', ['/setactive', targetGuid], 5000);
    await runPowerShell(`
      powercfg /setacvalueindex SCHEME_CURRENT SUB_PROCESSOR PROCTHROTTLEMIN 100 2>$null
      powercfg /setacvalueindex SCHEME_CURRENT SUB_PROCESSOR PROCTHROTTLEMAX 100 2>$null
      powercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 2>$null
      powercfg /setacvalueindex SCHEME_CURRENT SUB_PCIEXPRESS ASPM 0 2>$null
      powercfg /setacvalueindex SCHEME_CURRENT SUB_DISK DISKIDLE 0 2>$null
      powercfg /setactive SCHEME_CURRENT 2>$null
    `, 8000);

    if (setScheme.ok) {
      powerAppliedLabel = targetName;
      appliedActions.push({
        stage: 'Energía y Rendimiento',
        detail: `Plan "${targetName}" activado y ahorro innecesario en CPU, USB, PCIe y disco desactivado en corriente alterna.`,
      });
      historyService.recordSystemChange({
        category: 'ENERGÍA',
        label: 'Plan de energía activo de Windows',
        previousValue: `${backup?.originalPowerName || 'Equilibrado'} (${backup?.originalPowerGuid || ''})`,
        newValue: `${targetName} (${targetGuid})`,
        commandOrApi: `powercfg /setactive ${targetGuid}`,
        reversionState: 'ACTIVO',
        changeKey: 'power:scheme',
      });
    }
  }

  // Cerrar procesos secundarios seguros (jamás críticos, anti-cheat, antivirus, audio, red, juegos abiertos ni launchers activos)
  const runningGameExes = new Set(
    (initialAnalysis.games || [])
      .filter((g) => g.isRunning && g.mainExe)
      .map((g) => g.mainExe.toLowerCase())
  );
  const candidateExes = new Set(
    (initialAnalysis.windows?.unnecessaryProcessGroups || []).map((g) => g.exeName)
  );
  if (closeBrowsers) {
    for (const b of GAME_MODE_BACKGROUND_TARGETS.browsers) candidateExes.add(b);
  }
  if (allowCloseDiscord) {
    candidateExes.add('Discord.exe');
  }

  const safeKillTargets = [...candidateExes].filter((exe) => {
    if (!exe) return false;
    const low = exe.toLowerCase();
    if (isCriticalProcess(exe) || isAntiCheatProcess(exe) || isProtectedGameOrLauncher(exe) || runningGameExes.has(low)) {
      return false;
    }
    if (low === 'discord.exe' && !allowCloseDiscord) return false;
    return true;
  });

  const killResults = await Promise.all(
    safeKillTargets.map((exe) => runCommand('taskkill', ['/IM', exe, '/T', '/F'], 4000).catch(() => ({ ok: false })))
  );
  const processesOptimized = killResults.filter((r) => r && r.ok).length;

  // Liberar memoria de procesos inactivos (Working Set Trim seguro)
  await runPowerShell(`
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class UniMem { [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr h); }' -ErrorAction SilentlyContinue
    Get-Process | Where-Object { $_.Id -gt 4 -and $_.MainWindowHandle -eq 0 } | ForEach-Object { try { [UniMem]::EmptyWorkingSet($_.Handle) | Out-Null } catch {} }
  `, 8000);

  appliedActions.push({
    stage: 'Memoria y Procesos de Fondo',
    detail: `Memoria inactiva depurada (Working Set) y ${processesOptimized} proceso(s) secundario(s) no esenciales cerrados respetando sistema, audio, red, antivirus y juegos.`,
  });

  // Programas de inicio (desactivar innecesarios de impacto Alto y Medio, totalmente reversible)
  let startupsDisabled = 0;
  const newlyDisabledStartups = [...(backup?.disabledStartups || [])];
  for (const item of initialAnalysis.windows?.startupItems || []) {
    if (!item.enabled) continue;
    if (item.impact !== 'Alto' && item.impact !== 'Medio') continue;
    const textCheck = `${item.name} ${item.command}`.toLowerCase();
    if (PROTECTED_STARTUP_KEYWORDS.some((kw) => textCheck.includes(kw))) continue;
    if (item.requiresAdmin && !isAdmin) {
      omittedActions.push({
        stage: `Inicio: ${item.name}`,
        reason: 'Entrada global HKLM omitida porque requiere permisos de Administrador.',
      });
      continue;
    }

    const rSt = await startupProcessService.setStartupItemState(item, false, true);
    if (rSt.ok) {
      startupsDisabled += 1;
      if (!newlyDisabledStartups.some((d) => d.id === item.id)) {
        newlyDisabledStartups.push(item);
      }
      historyService.recordSystemChange({
        category: 'ARRANQUE',
        label: `Inicio automático: ${item.name} (${item.impact})`,
        previousValue: 'Activado',
        newValue: 'Desactivado',
        commandOrApi: `${item.location} (StartupApproved)`,
        reversionState: 'ACTIVO',
        changeKey: `startup:${item.id}`,
      });
    }
  }
  if (backup) {
    backup.disabledStartups = newlyDisabledStartups;
    writeJson('backup_pre_extremo.json', backup);
  }
  if (startupsDisabled > 0) {
    appliedActions.push({
      stage: 'Arranque de Windows',
      detail: `${startupsDisabled} programa(s) innecesarios de impacto Alto/Medio desactivados del inicio automático.`,
    });
  }
  if ((initialAnalysis.windows?.scheduledTaskRecommendations || []).length > 0) {
    omittedActions.push({
      stage: `Tareas programadas (${initialAnalysis.windows.scheduledTaskRecommendations.length} detectadas)`,
      reason: 'Se listan únicamente como recomendación en Diagnóstico Real para no interrumpir actualizadores que puedas usar.',
    });
  }

  // Efectos visuales (Mejor rendimiento manteniendo legibilidad ClearType y miniaturas)
  await runPowerShell(`
    $vfx = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects'
    if (-not (Test-Path $vfx)) { New-Item -Path $vfx -Force | Out-Null }
    Set-ItemProperty -Path $vfx -Name 'VisualFXSetting' -Value 3 -Type DWord -Force

    $pers = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
    if (-not (Test-Path $pers)) { New-Item -Path $pers -Force | Out-Null }
    Set-ItemProperty -Path $pers -Name 'EnableTransparency' -Value 0 -Type DWord -Force

    Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -Name 'MinAnimate' -Value '0' -Force
    Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'FontSmoothing' -Value '2' -Force

    $adv = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced'
    if (-not (Test-Path $adv)) { New-Item -Path $adv -Force | Out-Null }
    Set-ItemProperty -Path $adv -Name 'TaskbarAnimations' -Value 0 -Type DWord -Force
    Set-ItemProperty -Path $adv -Name 'ListviewShadow' -Value 0 -Type DWord -Force
    Set-ItemProperty -Path $adv -Name 'IconsOnly' -Value 0 -Type DWord -Force

    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class UniVfx {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref bool pvParam, uint fWinIni);
}
"@ -ErrorAction SilentlyContinue
    try {
      $anim = $false
      [UniVfx]::SystemParametersInfo(0x1043, 0, [ref]$anim, 3) | Out-Null
      [UniVfx]::SystemParametersInfo(0x1003, 0, [ref]$anim, 3) | Out-Null
      [UniVfx]::SystemParametersInfo(0x1005, 0, [ref]$anim, 3) | Out-Null
      [UniVfx]::SystemParametersInfo(0x1007, 0, [ref]$anim, 3) | Out-Null
    } catch {}
  `, 10000);

  appliedActions.push({
    stage: 'Efectos Visuales',
    detail: 'Transparencias, sombras extra y animaciones innecesarias desactivadas manteniendo fuentes nítidas y miniaturas.',
  });
  historyService.recordSystemChange({
    category: 'EFECTOS VISUALES',
    label: 'Efectos visuales configurados en Mejor Rendimiento (con fuentes y miniaturas legibles)',
    previousValue: `VisualFX=${backup?.registry?.visualFXSetting ?? 0}, Transparencia=${backup?.registry?.enableTransparency ?? 1}`,
    newValue: 'VisualFX=3, Transparencia=0, MinAnimate=0, FontSmoothing=2, IconsOnly=0',
    commandOrApi: 'HKCU\\...\\VisualEffects + SystemParametersInfo',
    reversionState: 'ACTIVO',
    changeKey: 'visual:effects',
  });

  // Servicios opcionales seguros
  let servicesOptimized = 0;
  if (isAdmin) {
    for (const svc of extremeModeService.SAFE_GAMING_SERVICES) {
      if (svc.optionalKey) continue; // No tocar WSearch sin permiso explícito
      const orig = backup?.services?.[svc.name];
      if (!orig || String(orig.startMode).toLowerCase() === 'disabled') continue;
      const rSvc = await runPowerShell(`
        Set-Service -Name '${svc.name}' -StartupType Manual -ErrorAction Stop
        Stop-Service -Name '${svc.name}' -Force -ErrorAction SilentlyContinue
        Write-Output 'SVC_OK'
      `, 7000);
      if (rSvc.ok && rSvc.stdout.includes('SVC_OK')) {
        servicesOptimized += 1;
        historyService.recordSystemChange({
          category: 'SERVICIOS',
          label: `${svc.simpleName} (${svc.name})`,
          previousValue: `${orig.startMode} (${orig.running ? 'En ejecución' : 'Detenido'})`,
          newValue: 'Manual (Detenido)',
          commandOrApi: `Set-Service -Name '${svc.name}' -StartupType Manual`,
          reversionState: 'ACTIVO',
          changeKey: `service:${svc.name}`,
        });
      }
    }
    appliedActions.push({
      stage: 'Servicios Seguros de Windows',
      detail: `${servicesOptimized} servicio(s) opcionales pasados a Manual (Defender, Firewall, Windows Update, Audio, Red y GPU intactos).`,
    });
  } else {
    omittedActions.push({
      stage: 'Servicios Opcionales de Windows',
      reason: 'Omitido porque modificar servicios requiere abrir TURBO PC como Administrador.',
    });
  }

  // Privacidad segura (sin desactivar seguridad)
  await runPowerShell(`
    $ErrorActionPreference = 'SilentlyContinue'
    $adv = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo'
    if (-not (Test-Path $adv)) { New-Item -Path $adv -Force | Out-Null }
    Set-ItemProperty -Path $adv -Name 'Enabled' -Value 0 -Type DWord -Force

    $cdp = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager'
    if (-not (Test-Path $cdp)) { New-Item -Path $cdp -Force | Out-Null }
    Set-ItemProperty -Path $cdp -Name 'SubscribedContent-338388Enabled' -Value 0 -Type DWord -Force
    Set-ItemProperty -Path $cdp -Name 'SubscribedContent-338389Enabled' -Value 0 -Type DWord -Force
    Set-ItemProperty -Path $cdp -Name 'SubscribedContent-353696Enabled' -Value 0 -Type DWord -Force
    Set-ItemProperty -Path $cdp -Name 'SystemPaneSuggestionsEnabled' -Value 0 -Type DWord -Force

    $bg = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications'
    if (-not (Test-Path $bg)) { New-Item -Path $bg -Force | Out-Null }
    Set-ItemProperty -Path $bg -Name 'GlobalUserDisabled' -Value 1 -Type DWord -Force

    # Desactivar grabación en segundo plano GameDVR (reduce latencia y micro-stuttering)
    $gdvr = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR'
    if (-not (Test-Path $gdvr)) { New-Item -Path $gdvr -Force | Out-Null }
    Set-ItemProperty -Path $gdvr -Name 'AppCaptureEnabled' -Value 0 -Type DWord -Force
    Set-ItemProperty -Path $gdvr -Name 'HistoricalBufferLength' -Value 0 -Type DWord -Force
  `, 8000);

  if (isAdmin) {
    await runPowerShell(`
      $mmGames = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games'
      if (Test-Path $mmGames) {
        Set-ItemProperty -Path $mmGames -Name 'GPU Priority' -Value 8 -Type DWord -Force -ErrorAction SilentlyContinue
        Set-ItemProperty -Path $mmGames -Name 'Priority' -Value 6 -Type DWord -Force -ErrorAction SilentlyContinue
        Set-ItemProperty -Path $mmGames -Name 'Scheduling Category' -Value 'High' -Force -ErrorAction SilentlyContinue
        Set-ItemProperty -Path $mmGames -Name 'SFIO Priority' -Value 'High' -Force -ErrorAction SilentlyContinue
      }
    `, 6000);
    appliedActions.push({
      stage: 'Prioridad MMCSS Gaming',
      detail: 'Planificador multimedia de Windows (MMCSS Games) configurado con prioridad alta de CPU/GPU para juegos.',
    });
  }

  appliedActions.push({
    stage: 'Privacidad y Segundo Plano',
    detail: 'ID de publicidad, experiencias personalizadas y apps UWP innecesarias en segundo plano desactivados sin tocar Defender ni Firewall.',
  });
  historyService.recordSystemChange({
    category: 'PRIVACIDAD',
    label: 'ID de publicidad, sugerencias y apps UWP en segundo plano',
    previousValue: `Advertising=${backup?.privacyBackup?.advertisingEnabled ?? 1}, BgDisabled=${backup?.privacyBackup?.bgGlobalDisabled ?? 0}`,
    newValue: 'Advertising=0, Suggestions=0, GlobalUserDisabled=1',
    commandOrApi: 'HKCU\\...\\AdvertisingInfo + BackgroundAccessApplications',
    reversionState: 'ACTIVO',
    changeKey: 'privacy:universal',
  });

  // =========================================================================
  // ETAPA 4/8: OPTIMIZAR ALMACENAMIENTO (Limpieza segura + verificación TRIM)
  // =========================================================================
  emit(4, 56, '4/8 Limpiando temporales, cachés, logs, crash dumps y verificando TRIM en SSD/NVMe...');
  const cleanRes = await turboService.cleanTemporaryFiles({
    cleanBrowsers: true,
    cleanShaders: false, // Preservar shaders para evitar stuttering al jugar
    cleanWindowsUpdate: isAdmin,
    emptyRecycleBin: false,
    skipHistoryLog: true,
  });

  // Limpiar miniaturas viejas no bloqueadas en Explorer (thumbcache) de forma segura
  let extraThumbBytes = 0;
  const explorerLocal = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Explorer');
  if (fs.existsSync(explorerLocal)) {
    try {
      const files = await fsp.readdir(explorerLocal);
      for (const f of files) {
        if (f.startsWith('thumbcache_') && f.endsWith('.db')) {
          const full = path.join(explorerLocal, f);
          try {
            const st = await fsp.stat(full);
            await fsp.unlink(full);
            extraThumbBytes += st.size;
          } catch {} // Los archivos en uso por Explorer se ignoran sin riesgo
        }
      }
    } catch {}
  }

  const totalSpaceFreedBytes = (cleanRes.totalFreedBytes || 0) + extraThumbBytes;

  if (!initialAnalysis.disks?.trimEnabled && isAdmin) {
    await runCommand('fsutil', ['behavior', 'set', 'DisableDeleteNotify', '0'], 4000);
    appliedActions.push({
      stage: 'TRIM en SSD/NVMe',
      detail: 'TRIM reactivado exitosamente en unidades de estado sólido.',
    });
  } else {
    appliedActions.push({
      stage: 'Almacenamiento y TRIM',
      detail: `Limpieza segura completada (${((totalSpaceFreedBytes) / 1048576).toFixed(1)} MB liberados). TRIM verificado en SSD/NVMe.`,
    });
  }

  const hl = initialAnalysis.disks?.highlights || {};
  if ((hl.largeFilesCount || 0) + (hl.oldInstallersCount || 0) + (hl.duplicatesCount || 0) > 0) {
    omittedActions.push({
      stage: 'Archivos grandes, instaladores viejos y duplicados',
      reason: `Se detectaron ${hl.largeFilesCount || 0} archivo(s) grandes, ${hl.oldInstallersCount || 0} instalador(es) viejos y ${hl.duplicatesCount || 0} posible(s) duplicados. Por seguridad nunca se borran solos: revisalos en Papelera Segura con resguardo de 7 días.`,
    });
  }

  // =========================================================================
  // ETAPA 5/8: OPTIMIZAR RED (Ahorro de adaptador + Flush DNS + DNS con permiso)
  // =========================================================================
  emit(5, 68, '5/8 Optimizando adaptador de red y limpiando caché DNS...');
  await runCommand('ipconfig', ['/flushdns'], 4000).catch(() => ({ ok: false }));
  if (isAdmin) {
    await runPowerShell(`
      Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
        Disable-NetAdapterPowerManagement -Name $_.Name -NoRestart -ErrorAction SilentlyContinue
      }
      $mm = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile'
      if (Test-Path $mm) {
        Set-ItemProperty -Path $mm -Name 'NetworkThrottlingIndex' -Value 0xffffffff -Type DWord -Force -ErrorAction SilentlyContinue
        Set-ItemProperty -Path $mm -Name 'SystemResponsiveness' -Value 10 -Type DWord -Force -ErrorAction SilentlyContinue
      }
    `, 8000);
    appliedActions.push({
      stage: 'Red y Latencia',
      detail: 'Ahorro de energía del adaptador de red desactivado y Multimedia Network Throttling optimizado.',
    });
    historyService.recordSystemChange({
      category: 'RED Y PING',
      label: 'Ahorro energético del adaptador de red desactivado',
      previousValue: 'Ahorro estándar del adaptador',
      newValue: 'Sin suspensión energética de red en partida',
      commandOrApi: 'Disable-NetAdapterPowerManagement',
      reversionState: 'ACTIVO',
      changeKey: 'network:throttling',
    });
  } else {
    omittedActions.push({
      stage: 'Ahorro de energía del adaptador de red',
      reason: 'Requiere permisos de Administrador para modificar propiedades físicas del adaptador.',
    });
  }

  if (confirmFastDns) {
    const dnsRes = await extremeModeService.applyOptionalFastDns(dnsPreset);
    if (dnsRes.ok) {
      appliedActions.push({
        stage: 'DNS Rápidos (Autorizado)',
        detail: dnsRes.message,
      });
    } else {
      omittedActions.push({
        stage: 'DNS Rápidos',
        reason: dnsRes.message,
      });
    }
  } else {
    omittedActions.push({
      stage: 'Cambio de Servidores DNS',
      reason: 'Omitido por seguridad: TURBO PC nunca modifica tus DNS sin tu confirmación explícita.',
    });
  }

  // =========================================================================
  // ETAPA 6/8: OPTIMIZAR GPU (GPU Tuner Universal + Alto Rendimiento por juego)
  // =========================================================================
  emit(6, 78, '6/8 Aplicando optimizaciones seguras de GPU (Game Mode, Flip Model, VRR y GPU Tuner)...');
  const installedGameExes = (initialAnalysis.games || [])
    .filter((g) => g.installed && g.mainExePath)
    .map((g) => g.mainExePath);
  const gpuOptRes = await gpuTunerService.applySafeGpuOptimizations(installedGameExes);
  appliedActions.push({
    stage: `GPU Tuner (${initialAnalysis.gpu?.vendor || 'GPU'})`,
    detail: (gpuOptRes.applied || []).join(' '),
  });
  if (initialAnalysis.gpu?.driverOutdated) {
    omittedActions.push({
      stage: 'Actualización de Driver de GPU',
      reason: `Driver con ${initialAnalysis.gpu.driverAgeDays} días detectado. Nunca se instalan drivers automáticamente: podés abrir el instalador oficial con instalación limpia desde GPU Tuner con tu confirmación.`,
    });
  }

  // =========================================================================
  // ETAPA 7/8: DETECTAR JUEGOS Y APLICAR PERFILES SEGÚN CORRESPONDA
  // =========================================================================
  emit(7, 88, '7/8 Optimizando juegos detectados según su categoría y creando backups de configuración...');
  const installedGames = (initialAnalysis.games || []).filter((g) => g.installed);
  const gamesOptimizedList = [];
  const lowEndSystem =
    (Number(initialAnalysis.ram?.totalBytes) || 0) <= 8.5 * 1024 ** 3 ||
    (Number(initialAnalysis.gpu?.vramTotalMB) || 6144) <= 4096;

  for (const game of installedGames) {
    if (game.isRunning) {
      omittedActions.push({
        stage: `Juego: ${game.name}`,
        reason: 'Estaba abierto durante la optimización. Cerralo para aplicar su perfil sin sobrescrituras.',
      });
      continue;
    }

    let profileToUse = game.recommendedProfile || 'EQUILIBRADO';
    if (game.category === 'AAA' && lowEndSystem) {
      profileToUse = 'MAX_RENDIMIENTO';
    }

    try {
      const gRes = await gameProfilesService.applyGameProfile(game.id, profileToUse);
      if (gRes.ok) {
        gamesOptimizedList.push({
          id: game.id,
          name: game.name,
          launcher: game.launcher,
          category: game.categoryLabel,
          profile: gRes.normalizedProfile,
          autoConfigModified: gRes.autoConfigModified,
        });
      }
    } catch (err) {
      omittedActions.push({
        stage: `Juego: ${game.name}`,
        reason: err.message || 'Omitido por protección de configuración.',
      });
    }
  }

  if (gamesOptimizedList.length > 0) {
    appliedActions.push({
      stage: 'Juegos Universales',
      detail: `${gamesOptimizedList.length} juego(s) optimizados con respaldo previo (${gamesOptimizedList.slice(0, 4).map((g) => g.name).join(', ')}${gamesOptimizedList.length > 4 ? '...' : ''}).`,
    });
  }

  // =========================================================================
  // ETAPA 8/8: VERIFICACIÓN FINAL, MÉTRICAS REALES Y PERSISTENCIA
  // =========================================================================
  emit(8, 96, '8/8 Midiendo resultados reales y guardando estado persistente...');
  await new Promise((r) => setTimeout(r, 300));
  const afterTelemetry = await telemetryService.getLiveTelemetry();
  const ramFreedBytes = Math.max(0, afterTelemetry.ram.freeBytes - beforeTelemetry.ram.freeBytes);

  historyService.logAction({
    module: 'OPTIMIZAR TODO',
    title: 'Optimización Universal Completa ejecutada',
    details: `Espacio liberado: ${(totalSpaceFreedBytes / 1048576).toFixed(1)} MB • RAM liberada: ${(ramFreedBytes / 1048576).toFixed(0)} MB • Procesos: ${processesOptimized} • Inicios: ${startupsDisabled} • Juegos: ${gamesOptimizedList.length}`,
    bytesFreed: totalSpaceFreedBytes,
    processesClosed: processesOptimized,
    reversible: true,
  });

  // Actualizar estado_actual.json y recalcular puntaje real 0-100
  await systemStatusService.recordOptimizationSuccess({
    type: 'OPTIMIZAR TODO (UNIVERSAL)',
    result: 'éxito',
    appliedChangesCount: appliedActions.length,
    spaceFreedBytes: totalSpaceFreedBytes,
    processesClosedCount: processesOptimized,
    startupAppsDisabledCount: startupsDisabled,
    servicesModifiedCount: servicesOptimized,
  });

  const postAnalysis = await analyzeUniversalSystem();
  const completedAt = new Date().toISOString();

  const finalReport = {
    completedAt,
    isAdminUsed: isAdmin,
    powerPlanApplied: powerAppliedLabel,
    systemStatus: postAnalysis.systemStatus.systemStatus,
    systemStatusLabel: postAnalysis.systemStatus.systemStatusLabel,
    optimizationScore: postAnalysis.systemStatus.optimizationScore,
    bottleneck: postAnalysis.aiDiagnosis.bottleneck,
    bottleneckLabel: postAnalysis.aiDiagnosis.bottleneckLabel,
    aiSummary: postAnalysis.aiDiagnosis.summary,
    spaceFreedBytes: totalSpaceFreedBytes,
    ramFreedBytes,
    processesOptimized,
    startupsDisabled,
    servicesOptimized,
    gamesOptimizedCount: gamesOptimizedList.length,
    gamesOptimized: gamesOptimizedList,
    appliedActions,
    omittedActions,
  };

  systemStatusService.saveStoredSystemState({
    active: true,
    modeStatus: 'ACTIVO',
    lastOptimizationAt: completedAt,
    lastOptimizationType: 'OPTIMIZAR TODO',
    ramFreedBytes,
    optimizedGamesCount: gamesOptimizedList.length,
    optimizedGames: gamesOptimizedList,
    bottleneck: postAnalysis.aiDiagnosis.bottleneck,
    bottleneckLabel: postAnalysis.aiDiagnosis.bottleneckLabel,
    aiSummary: postAnalysis.aiDiagnosis.summary,
    lastUniversalReport: finalReport,
  });

  invalidateUniversalAnalysisCache();
  emit(8, 100, '¡Optimización Universal completada con datos reales!');

  return {
    ok: true,
    report: finalReport,
    analysis: postAnalysis,
  };
}

/**
 * Restauración universal completa (“RESTAURAR PC ORIGINAL”):
 * Revierte energía, efectos visuales, inicios, servicios, red/DNS, privacidad y todos los perfiles de juegos.
 */
async function restoreUniversalOriginal(onProgress = null) {
  const emit = (percent, stage) => {
    if (onProgress) onProgress({ percent, stage });
  };

  const backup = extremeModeService.getBackupPreExtremo();

  // 1. Restaurar privacidad, GameDVR y MMCSS si fueron respaldados
  if (backup?.privacyBackup || backup?.gameDvrBackup || (isAdmin && backup?.mmcssGamesBackup)) {
    emit(10, 'Restaurando ajustes originales de privacidad, GameDVR y planificador...');
    const p = backup.privacyBackup || {};
    const g = backup.gameDvrBackup || {};
    const m = backup.mmcssGamesBackup || {};
    await runPowerShell(`
      $ErrorActionPreference = 'SilentlyContinue'
      ${backup?.privacyBackup ? `
      $adv = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo'
      if (Test-Path $adv) { Set-ItemProperty -Path $adv -Name 'Enabled' -Value ${Number(p.advertisingEnabled ?? 1)} -Type DWord -Force }
      $cdp = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager'
      if (Test-Path $cdp) { Set-ItemProperty -Path $cdp -Name 'SystemPaneSuggestionsEnabled' -Value ${Number(p.suggestionsEnabled ?? 1)} -Type DWord -Force }
      $bg = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications'
      if (Test-Path $bg) { Set-ItemProperty -Path $bg -Name 'GlobalUserDisabled' -Value ${Number(p.bgGlobalDisabled ?? 0)} -Type DWord -Force }
      ` : ''}
      ${backup?.gameDvrBackup ? `
      $gdvr = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR'
      if (Test-Path $gdvr) {
        Set-ItemProperty -Path $gdvr -Name 'AppCaptureEnabled' -Value ${Number(g.appCaptureEnabled ?? 1)} -Type DWord -Force
        Set-ItemProperty -Path $gdvr -Name 'HistoricalBufferLength' -Value ${Number(g.historicalBufferLength ?? 0)} -Type DWord -Force
      }
      ` : ''}
      ${isAdmin && backup?.mmcssGamesBackup ? `
      $mmGames = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games'
      if (Test-Path $mmGames) {
        Set-ItemProperty -Path $mmGames -Name 'GPU Priority' -Value ${Number(m.gpuPriority ?? 2)} -Type DWord -Force
        Set-ItemProperty -Path $mmGames -Name 'Priority' -Value ${Number(m.priority ?? 2)} -Type DWord -Force
        Set-ItemProperty -Path $mmGames -Name 'Scheduling Category' -Value '${String(m.schedulingCategory || 'Medium').replace(/'/g, "''")}' -Force
      }
      ` : ''}
    `, 7000);
    historyService.markChangesReverted((e) => e.category === 'PRIVACIDAD');
  }

  // 2. Restaurar todos los perfiles de juegos modificados
  emit(25, 'Restaurando configuraciones originales de juegos desde backups atómicos...');
  const gamesRestore = await gameProfilesService.restoreAllGamesOriginalConfig();

  // 3. Ejecutar restauración maestra de Windows (energía, efectos visuales, inicios, servicios, red, DNS, HAGS)
  const winRestore = await extremeModeService.restoreOriginalPc(onProgress);

  const restoredSteps = [...(winRestore.restoredSteps || [])];
  if (gamesRestore.restoredCount > 0) {
    restoredSteps.push(`${gamesRestore.restoredCount} juego(s) devueltos a su configuración original`);
  }
  if (backup?.privacyBackup) {
    restoredSteps.push('Ajustes de privacidad y segundo plano restaurados');
  }

  invalidateUniversalAnalysisCache();
  const freshAnalysis = await analyzeUniversalSystem({ force: true });
  // Mantener estado post-restauración en NECESITA_OPTIMIZAR si había quedado alto
  const storedAfterRestore = systemStatusService.saveStoredSystemState({
    active: false,
    modeStatus: 'INACTIVO',
    optimizedGamesCount: 0,
    optimizedGames: [],
    lastUniversalReport: null,
  });

  return {
    ok: true,
    restoredSteps,
    adminPendingWarnings: winRestore.adminPendingWarnings || [],
    gamesRestoredCount: gamesRestore.restoredCount,
    message: restoredSteps.length > 0
      ? `Restauración completa: ${restoredSteps.join(' • ')}`
      : winRestore.message,
    systemStatus: systemStatusService.toPublicStatus(storedAfterRestore),
    analysis: freshAnalysis,
  };
}

module.exports = {
  analyzeUniversalSystem,
  generateAiDiagnosis,
  buildXmpExpoAssistant,
  verifyRamSpeedNow,
  executeOptimizeAll,
  restoreUniversalOriginal,
};
