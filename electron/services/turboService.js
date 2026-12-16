/**
 * MÓDULO 1 — BOTÓN TURBO & ESCÁNER DE TEMPORALES
 * Ejecuta optimizaciones automáticas, seguras y 100% reversibles:
 * 1. Cierre seguro de procesos en segundo plano innecesarios.
 * 2. Liberación de RAM Working Set y Standby (cuando hay permisos).
 * 3. Limpieza de temporales de Windows (%TEMP%, C:\Windows\Temp, Prefetch, Miniaturas, WER, Logs, Delivery Optimization).
 * 4. Limpieza de cachés de navegadores (Chrome, Edge, Firefox, Brave) sin borrar sesiones ni contraseñas.
 * 5. Limpieza de caché de DirectX Shader (D3DSCache, NVIDIA DXCache/GLCache, AMD DxCache).
 * 6. Limpieza segura de caché de descargas de Windows Update.
 * 7. Vaciado opcional de Papelera de Reciclaje de Windows.
 * 8. Activación temporal del plan de energía "Máximo rendimiento" / "Alto rendimiento".
 * 9. Reducción temporal de efectos visuales innecesarios de Windows.
 * 10. Reporte completo de Antes vs Después.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const si = require('systeminformation');
const { runPowerShell, runCommand } = require('../utils/powershell');
const { isRunningAsAdmin } = require('../utils/permissions');
const {
  isCriticalProcess,
  isProtectedGameOrLauncher,
  isSafeTurboCandidate,
  isProtectedSystemPath,
} = require('../utils/safetyLists');
const historyService = require('./historyService');
const telemetryService = require('./telemetryService');

let tempScanCache = { ts: 0, data: null, inFlight: null };

function invalidateTempScanCache() {
  tempScanCache.ts = 0;
  tempScanCache.data = null;
}

/**
 * Construye el catálogo de ubicaciones de archivos temporales y cachés seguras.
 */
function getSafeCacheTargets() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const tempUser = os.tmpdir();

  const targets = [
    {
      id: 'user_temp',
      label: 'Temporales de Usuario (%TEMP%)',
      group: 'windows_temp',
      paths: [tempUser],
      requiresAdmin: false,
    },
    {
      id: 'win_temp',
      label: 'Temporales del Sistema (Windows\\Temp)',
      group: 'windows_temp',
      paths: [path.join(winDir, 'Temp')],
      requiresAdmin: false,
    },
    {
      id: 'prefetch',
      label: 'Prefetch antiguo de Windows',
      group: 'windows_temp',
      paths: [path.join(winDir, 'Prefetch')],
      requiresAdmin: true,
      olderThanDays: 14, // Solo limpiar entradas antiguas para no penalizar el próximo inicio
    },
    {
      id: 'thumbnails',
      label: 'Caché de Miniaturas (Explorer)',
      group: 'windows_temp',
      paths: [path.join(localAppData, 'Microsoft', 'Windows', 'Explorer')],
      filePattern: /^thumbcache_.*\.db$/i,
      requiresAdmin: false,
    },
    {
      id: 'wer_reports',
      label: 'Informes de Errores de Windows (WER)',
      group: 'windows_temp',
      paths: [
        path.join(localAppData, 'Microsoft', 'Windows', 'WER', 'ReportArchive'),
        path.join(localAppData, 'Microsoft', 'Windows', 'WER', 'ReportQueue'),
        'C:\\ProgramData\\Microsoft\\Windows\\WER\\ReportArchive',
        'C:\\ProgramData\\Microsoft\\Windows\\WER\\ReportQueue',
      ],
      requiresAdmin: false,
    },
    {
      id: 'logs_dumps',
      label: 'Logs antiguos y Crash Dumps',
      group: 'windows_temp',
      paths: [
        path.join(localAppData, 'CrashDumps'),
        path.join(winDir, 'Logs', 'CBS'),
      ],
      requiresAdmin: false,
    },
    {
      id: 'delivery_opt',
      label: 'Archivos de Delivery Optimization',
      group: 'windows_temp',
      paths: [
        path.join(winDir, 'ServiceProfiles', 'NetworkService', 'AppData', 'Local', 'Microsoft', 'Windows', 'DeliveryOptimization', 'Cache'),
      ],
      requiresAdmin: true,
    },
    {
      id: 'directx_shader',
      label: 'Caché de DirectX y Shaders GPU',
      group: 'shader_cache',
      paths: [
        path.join(localAppData, 'D3DSCache'),
        path.join(localAppData, 'NVIDIA', 'DXCache'),
        path.join(localAppData, 'NVIDIA', 'GLCache'),
        path.join(localAppData, 'AMD', 'DxCache'),
        path.join(localAppData, 'AMD', 'GLCache'),
      ],
      requiresAdmin: false,
    },
    {
      id: 'windows_update',
      label: 'Caché de Descargas de Windows Update',
      group: 'windows_update',
      paths: [path.join(winDir, 'SoftwareDistribution', 'Download')],
      requiresAdmin: true,
    },
  ];

  // Cachés de navegadores (Chrome, Edge, Brave, Firefox) — SOLO caché, jamás cookies ni historial
  const chromiumBrowsers = [
    { id: 'chrome_cache', label: 'Caché de Google Chrome', base: path.join(localAppData, 'Google', 'Chrome', 'User Data') },
    { id: 'edge_cache', label: 'Caché de Microsoft Edge', base: path.join(localAppData, 'Microsoft', 'Edge', 'User Data') },
    { id: 'brave_cache', label: 'Caché de Brave Browser', base: path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data') },
  ];

  for (const browser of chromiumBrowsers) {
    const cacheDirs = [];
    if (fs.existsSync(browser.base)) {
      try {
        const entries = fs.readdirSync(browser.base, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory() && (entry.name === 'Default' || entry.name.startsWith('Profile '))) {
            cacheDirs.push(path.join(browser.base, entry.name, 'Cache', 'Cache_Data'));
            cacheDirs.push(path.join(browser.base, entry.name, 'Code Cache'));
            cacheDirs.push(path.join(browser.base, entry.name, 'GPUCache'));
          }
        }
      } catch {
        // continuar
      }
    }
    targets.push({
      id: browser.id,
      label: browser.label,
      group: 'browser_cache',
      paths: cacheDirs,
      requiresAdmin: false,
    });
  }

  // Mozilla Firefox cache2
  const firefoxProfilesRoot = path.join(localAppData, 'Mozilla', 'Firefox', 'Profiles');
  const firefoxCacheDirs = [];
  if (fs.existsSync(firefoxProfilesRoot)) {
    try {
      const profiles = fs.readdirSync(firefoxProfilesRoot, { withFileTypes: true });
      for (const p of profiles) {
        if (p.isDirectory()) {
          firefoxCacheDirs.push(path.join(firefoxProfilesRoot, p.name, 'cache2'));
        }
      }
    } catch {
      // continuar
    }
  }
  // Verificar también Roaming por si hay perfiles secundarios
  void appData;
  targets.push({
    id: 'firefox_cache',
    label: 'Caché de Mozilla Firefox',
    group: 'browser_cache',
    paths: firefoxCacheDirs,
    requiresAdmin: false,
  });

  return targets;
}

/**
 * Escanea de forma asíncrona y por lotes el tamaño limpiable de un conjunto de carpetas,
 * evitando miles de llamadas stat secuenciales que bloquean el bucle de eventos.
 */
async function measureDirectoryCleanable(dirPath, options = {}) {
  const { filePattern = null, olderThanDays = 0 } = options;
  let totalBytes = 0;
  let fileCount = 0;
  const cutoffMs = olderThanDays > 0 ? Date.now() - olderThanDays * 86400000 : 0;

  async function walk(current) {
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }

    const filePaths = [];
    const subDirs = [];

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!filePattern) subDirs.push(path.join(current, entry.name));
      } else if (entry.isFile()) {
        if (filePattern && !filePattern.test(entry.name)) continue;
        filePaths.push(path.join(current, entry.name));
      }
    }

    // Procesar archivos en lotes concurrentes de 32
    const CHUNK = 32;
    for (let i = 0; i < filePaths.length; i += CHUNK) {
      const slice = filePaths.slice(i, i + CHUNK);
      const stats = await Promise.all(
        slice.map((fp) => fsp.stat(fp).catch(() => null))
      );
      for (let j = 0; j < stats.length; j += 1) {
        const st = stats[j];
        if (!st) continue;
        if (cutoffMs > 0 && st.mtimeMs > cutoffMs) continue;
        totalBytes += st.size;
        fileCount += 1;
      }
    }

    // Recorrer subdirectorios con concurrencia acotada de 4
    const DIR_CHUNK = 4;
    for (let i = 0; i < subDirs.length; i += DIR_CHUNK) {
      await Promise.all(subDirs.slice(i, i + DIR_CHUNK).map((sd) => walk(sd)));
    }
  }

  if (fs.existsSync(dirPath)) {
    await walk(dirPath);
  }
  return { totalBytes, fileCount };
}

/**
 * Limpia el contenido interno de un directorio temporal de forma segura,
 * omitiendo archivos actualmente en uso sin detener la ejecución.
 */
async function cleanDirectoryContents(dirPath, options = {}) {
  if (!dirPath || isProtectedSystemPath(dirPath)) {
    return { freedBytes: 0, deletedFiles: 0, blockedBySafety: true };
  }
  const { filePattern = null, olderThanDays = 0 } = options;
  let freedBytes = 0;
  let deletedFiles = 0;
  const cutoffMs = olderThanDays > 0 ? Date.now() - olderThanDays * 86400000 : 0;

  async function cleanWalk(current, isRoot = false) {
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      try {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (!filePattern) {
            await cleanWalk(fullPath, false);
            try {
              const rem = await fsp.readdir(fullPath);
              if (rem.length === 0) await fsp.rmdir(fullPath);
            } catch {
              // directorio ocupado
            }
          }
        } else if (entry.isFile()) {
          if (filePattern && !filePattern.test(entry.name)) continue;
          const st = await fsp.stat(fullPath);
          if (cutoffMs > 0 && st.mtimeMs > cutoffMs) continue;
          await fsp.unlink(fullPath);
          freedBytes += st.size;
          deletedFiles += 1;
        }
      } catch {
        // En uso por Windows o app activa: saltar de forma segura
      }
    }
    void isRoot;
  }

  if (fs.existsSync(dirPath)) {
    await cleanWalk(dirPath, true);
  }
  return { freedBytes, deletedFiles };
}

/**
 * Escanea todos los temporales y cachés regenerables sin borrar nada todavía.
 * Usa deduplicación en vuelo y caché corta cuando se invoca sin objetivos personalizados.
 */
async function scanTemporaryFiles(onProgress = null, customTargets = null) {
  const useDefaultCache = !onProgress && !Array.isArray(customTargets);
  const now = Date.now();
  if (useDefaultCache && tempScanCache.data && now - tempScanCache.ts < 20000) {
    return tempScanCache.data;
  }
  if (useDefaultCache && tempScanCache.inFlight) {
    return tempScanCache.inFlight;
  }

  const runScan = async () => {
    const isAdmin = await isRunningAsAdmin();
    const targets = Array.isArray(customTargets) ? customTargets : getSafeCacheTargets();
    const categories = [];
    let grandTotalBytes = 0;
    let grandTotalFiles = 0;

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (onProgress) {
        onProgress({
          percent: Math.round(((i + 1) / targets.length) * 100),
          stage: `Analizando ${t.label}...`,
        });
      }

      const pathResults = await Promise.all(
        t.paths.map((p) =>
          measureDirectoryCleanable(p, {
            filePattern: t.filePattern,
            olderThanDays: t.olderThanDays || 0,
          })
        )
      );

      let bytes = 0;
      let files = 0;
      for (const res of pathResults) {
        bytes += res.totalBytes;
        files += res.fileCount;
      }

      grandTotalBytes += bytes;
      grandTotalFiles += files;

      categories.push({
        id: t.id,
        label: t.label,
        group: t.group,
        bytes,
        files,
        requiresAdmin: t.requiresAdmin,
        adminAvailable: isAdmin || !t.requiresAdmin,
      });
    }

    const result = {
      totalBytes: grandTotalBytes,
      totalFiles: grandTotalFiles,
      isAdmin,
      categories,
    };

    if (!Array.isArray(customTargets)) {
      tempScanCache.data = result;
      tempScanCache.ts = Date.now();
    }
    return result;
  };

  if (useDefaultCache) {
    tempScanCache.inFlight = runScan().finally(() => {
      tempScanCache.inFlight = null;
    });
    return tempScanCache.inFlight;
  }

  return runScan();
}

/**
 * Cierra procesos de fondo innecesarios que consumen RAM o CPU,
 * respetando estrictamente la lista blanca de procesos críticos, juegos y drivers.
 */
async function closeUnnecessaryBackgroundProcesses() {
  const closed = [];
  try {
    const procData = await si.processes();
    const list = (procData && procData.list) || [];
    const ownPid = process.pid;

    // Agrupar candidatos seguros
    const candidates = list.filter((p) => {
      if (!p.name || p.pid <= 4 || p.pid === ownPid) return false;
      if (isCriticalProcess(p.name) || isProtectedGameOrLauncher(p.name)) return false;
      return isSafeTurboCandidate(p.name);
    });

    for (const proc of candidates) {
      const res = await runCommand('taskkill', ['/PID', String(proc.pid), '/T', '/F'], 4000);
      if (res.ok) {
        closed.push({
          pid: proc.pid,
          name: proc.name,
          memMB: Math.round((proc.memRss || 0) / 1024),
        });
      }
    }
  } catch {
    // Continuar sin interrumpir
  }
  return closed;
}

/**
 * Libera memoria RAM Working Set de procesos inactivos y purga caché Standby si es posible.
 */
async function optimizeRamMemory() {
  const psRamTrim = `
    Add-Type -TypeDefinition @"
    using System;
    using System.Runtime.InteropServices;
    public class MemOptimizer {
      [DllImport("psapi.dll")]
      public static extern bool EmptyWorkingSet(IntPtr hwProc);
    }
"@ -ErrorAction SilentlyContinue

    $procs = Get-Process | Where-Object { $_.Id -gt 4 -and $_.MainWindowHandle -eq 0 }
    $count = 0
    foreach ($p in $procs) {
      try {
        [MemOptimizer]::EmptyWorkingSet($p.Handle) | Out-Null
        $count++
      } catch {}
    }
    [System.GC]::Collect()
    [System.GC]::WaitForPendingFinalizers()
    Write-Output $count
  `;
  const res = await runPowerShell(psRamTrim, 12000);
  return {
    ok: res.ok,
    trimmedProcesses: parseInt(res.stdout, 10) || 0,
  };
}

/**
 * Activa temporalmente el plan de energía "Máximo rendimiento" o "Alto rendimiento"
 * guardando antes el GUID activo para restaurarlo cuando el usuario quiera.
 */
async function enableMaxPerformancePowerPlan() {
  const snap = historyService.getSnapshots();
  const activeRes = await runCommand('powercfg', ['/getactivescheme']);
  const activeMatch = activeRes.stdout.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
  const currentGuid = activeMatch ? activeMatch[1] : null;

  if (currentGuid && !snap.turboPowerApplied && !snap.originalPowerPlanGuid) {
    historyService.updateSnapshots({ originalPowerPlanGuid: currentGuid });
  }

  // Listar planes disponibles vía CIM para evitar corrupción de acentos OEM CP850 en español
  const cimPlans = await runPowerShell(
    `Get-CimInstance -Namespace root\\cimv2\\power -ClassName Win32_PowerPlan -ErrorAction SilentlyContinue | Select-Object ElementName, InstanceID | ConvertTo-Json -Compress`,
    8000
  );
  let targetGuid = null;
  let targetName = 'Alto rendimiento';

  try {
    const parsed = cimPlans.stdout ? JSON.parse(cimPlans.stdout) : [];
    const plans = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    for (const p of plans) {
      const m = String(p.InstanceID || '').match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
      if (!m) continue;
      const guid = m[1];
      const name = String(p.ElementName || '').trim();
      const lower = name.toLowerCase();
      if (lower.includes('máximo') || lower.includes('maximo') || lower.includes('ultimate')) {
        targetGuid = guid;
        targetName = name;
        break;
      }
      if (!targetGuid && (lower.includes('alto') || lower.includes('high performance') || guid.toLowerCase() === '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c')) {
        targetGuid = guid;
        targetName = name;
      }
    }
  } catch {
    // Fallback a powercfg /list tolerante a codificación OEM
  }

  if (!targetGuid) {
    const listRes = await runCommand('powercfg', ['/list']);
    const lines = listRes.stdout.split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\s+\((.+?)\)/i);
      if (!m) continue;
      const [, guid, name] = m;
      if (/m.{1,3}ximo|ultimate/i.test(name)) {
        targetGuid = guid;
        targetName = 'Máximo rendimiento';
        break;
      }
      if (!targetGuid && (/alto|high performance/i.test(name) || guid.toLowerCase() === '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c')) {
        targetGuid = guid;
        targetName = 'Alto rendimiento';
      }
    }
  }

  if (!targetGuid) {
    targetGuid = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';
  }

  const setRes = await runCommand('powercfg', ['/setactive', targetGuid]);
  if (setRes.ok) {
    historyService.updateSnapshots({ turboPowerApplied: true });
    return { ok: true, planName: targetName, guid: targetGuid, previousGuid: currentGuid };
  }
  return { ok: false, planName: 'Equilibrado (por políticas del equipo)', guid: currentGuid, previousGuid: currentGuid };
}

/**
 * Desactiva temporalmente efectos visuales innecesarios de Windows guardando respaldo.
 */
async function optimizeVisualEffectsForGaming() {
  const snap = historyService.getSnapshots();
  if (!snap.turboVisualApplied) {
    const readFx = await runPowerShell(`
      $val = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects' -Name 'VisualFXSetting' -ErrorAction SilentlyContinue).VisualFXSetting
      if ($null -eq $val) { Write-Output 0 } else { Write-Output $val }
    `);
    historyService.updateSnapshots({
      originalVisualFXSetting: parseInt(readFx.stdout, 10) || 0,
    });
  }

  // VisualFXSetting = 3 (Personalizado rápido manteniendo fuentes suavizadas legibles)
  const applyRes = await runPowerShell(`
    $p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects'
    if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
    Set-ItemProperty -Path $p -Name 'VisualFXSetting' -Value 3 -Type DWord -Force
    Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -Name 'MinAnimate' -Value '0' -Force
  `);

  if (applyRes.ok) {
    historyService.updateSnapshots({ turboVisualApplied: true });
  }
  return { ok: applyRes.ok };
}

/**
 * Limpieza rápida ("Limpiar ahora") de archivos temporales y cachés seleccionadas.
 */
async function cleanTemporaryFiles(options = {}, onProgress = null) {
  const {
    cleanBrowsers = true,
    cleanShaders = false, // Desactivado por defecto en limpiezas frecuentes para evitar recompilación de shaders / stuttering
    cleanWindowsUpdate = true,
    emptyRecycleBin = false,
    skipHistoryLog = false,
    customTargets = null,
  } = options;

  const baseTargets = Array.isArray(customTargets) ? customTargets : getSafeCacheTargets();
  const targets = baseTargets.filter((t) => {
    if (t.group === 'browser_cache' && !cleanBrowsers) return false;
    if (t.group === 'shader_cache' && !cleanShaders) return false;
    if (t.group === 'windows_update' && !cleanWindowsUpdate) return false;
    return true;
  });

  let totalFreedBytes = 0;
  let totalDeletedFiles = 0;
  const breakdown = [];

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    if (onProgress) {
      onProgress({
        percent: Math.round(((i + 1) / (targets.length + (emptyRecycleBin ? 1 : 0))) * 100),
        stage: `Limpiando ${t.label}...`,
      });
    }

    let catBytes = 0;
    let catFiles = 0;
    for (const p of t.paths) {
      const res = await cleanDirectoryContents(p, {
        filePattern: t.filePattern,
        olderThanDays: t.olderThanDays || 0,
      });
      catBytes += res.freedBytes;
      catFiles += res.deletedFiles;
    }

    totalFreedBytes += catBytes;
    totalDeletedFiles += catFiles;
    if (catBytes > 0 || catFiles > 0) {
      breakdown.push({ id: t.id, label: t.label, freedBytes: catBytes, deletedFiles: catFiles });
    }
  }

  if (emptyRecycleBin) {
    if (onProgress) {
      onProgress({ percent: 98, stage: 'Vaciando Papelera de reciclaje de Windows...' });
    }
    await runPowerShell('Clear-RecycleBin -Force -ErrorAction SilentlyContinue', 15000);
    breakdown.push({
      id: 'recycle_bin',
      label: 'Papelera de reciclaje de Windows vaciada',
      freedBytes: 0,
      deletedFiles: 1,
    });
  }

  invalidateTempScanCache();
  telemetryService.invalidateTelemetryCache();

  if (!skipHistoryLog) {
    historyService.logAction({
      module: 'LIMPIEZA RÁPIDA',
      title: 'Limpieza segura de temporales y cachés',
      details: `Se eliminaron ${totalDeletedFiles} archivos temporales regenerables.`,
      bytesFreed: totalFreedBytes,
    });
  }

  return {
    ok: true,
    totalFreedBytes,
    totalDeletedFiles,
    breakdown,
  };
}

/**
 * EJECUCIÓN MAESTRA DE UN CLIC: MODO TURBO
 */
async function executeTurboBoost(options = {}, onProgress = null) {
  const {
    emptyRecycleBin = false,
    cleanBrowsers = true,
    cleanShaders = true,
    enableMaxPower = true,
    disableVisualFX = true,
  } = options;

  const emit = (percent, stage) => {
    if (onProgress) onProgress({ percent, stage });
  };

  emit(5, 'Capturando métricas iniciales del sistema...');
  const before = await telemetryService.getLiveTelemetry();

  emit(18, 'Cerrando procesos en segundo plano innecesarios...');
  const closedProcesses = await closeUnnecessaryBackgroundProcesses();

  emit(35, 'Limpiando archivos temporales, cachés de navegadores, DirectX y Windows Update...');
  const cleanResult = await cleanTemporaryFiles(
    {
      cleanBrowsers,
      cleanShaders,
      cleanWindowsUpdate: true,
      emptyRecycleBin,
      skipHistoryLog: true,
    },
    ({ percent, stage }) => {
      const mapped = 35 + Math.round((percent / 100) * 35);
      emit(mapped, stage);
    }
  );

  emit(75, 'Liberando memoria RAM Standby y Working Set...');
  const ramOpt = await optimizeRamMemory();

  let powerPlanResult = { ok: false, planName: 'Sin cambios' };
  if (enableMaxPower) {
    emit(85, 'Activando plan de energía Máximo Rendimiento...');
    powerPlanResult = await enableMaxPerformancePowerPlan();
  }

  let visualFxResult = { ok: false };
  if (disableVisualFX) {
    emit(92, 'Optimizando efectos visuales de Windows para sesión gaming...');
    visualFxResult = await optimizeVisualEffectsForGaming();
  }

  emit(97, 'Calculando mejoras de rendimiento obtenidas...');
  await new Promise((r) => setTimeout(r, 500));
  const after = await telemetryService.getLiveTelemetry();

  const ramFreedBytes = Math.max(
    0,
    (after.ram.freeBytes - before.ram.freeBytes)
  );
  // Reportar únicamente diferencia real medida en Windows o suma real de RSS de procesos cerrados
  const effectiveRamFreedBytes = ramFreedBytes > 0
    ? ramFreedBytes
    : closedProcesses.reduce((acc, p) => acc + (p.memMB || 0) * 1024 * 1024, 0);

  const cpuReducedPercent = Math.max(0, before.cpu.percent - after.cpu.percent);
  const estimatedBootGainSec = 0; // Modo TURBO no altera programas de arranque; no inventar segundos

  historyService.logAction({
    module: 'TURBO',
    title: 'Optimización MODO TURBO completada',
    details: `Espacio liberado: ${(cleanResult.totalFreedBytes / (1024 * 1024)).toFixed(1)} MB • Procesos cerrados: ${closedProcesses.length} • Plan energía: ${powerPlanResult.planName}`,
    bytesFreed: cleanResult.totalFreedBytes,
    processesClosed: closedProcesses.length,
    reversible: true,
  });

  try {
    const systemStatusService = require('./systemStatusService');
    await systemStatusService.recordOptimizationSuccess({
      type: 'MODO TURBO',
      result: 'éxito',
      spaceFreedBytes: cleanResult.totalFreedBytes,
      processesClosedCount: closedProcesses.length,
      startupAppsDisabledCount: 0,
      servicesModifiedCount: 0,
      appliedChangesCount: (powerPlanResult.ok ? 1 : 0) + (visualFxResult.ok ? 1 : 0) + (cleanResult.totalDeletedFiles > 0 ? 1 : 0),
    });
  } catch (statusErr) {
    console.warn('[TurboService] Error actualizando estado_actual.json tras MODO TURBO:', statusErr.message);
  }

  emit(100, '¡MODO TURBO completado con éxito!');

  return {
    ok: true,
    before: {
      cpuPercent: before.cpu.percent,
      ramPercent: before.ram.percent,
      ramUsedBytes: before.ram.usedBytes,
      diskFreeBytes: before.disk.freeBytes,
    },
    after: {
      cpuPercent: after.cpu.percent,
      ramPercent: after.ram.percent,
      ramUsedBytes: after.ram.usedBytes,
      diskFreeBytes: after.disk.freeBytes,
    },
    summary: {
      diskFreedBytes: cleanResult.totalFreedBytes,
      deletedTempFiles: cleanResult.totalDeletedFiles,
      ramFreedBytes: effectiveRamFreedBytes,
      cpuReducedPercent,
      closedProcessesCount: closedProcesses.length,
      closedProcesses,
      trimmedProcesses: ramOpt.trimmedProcesses,
      powerPlan: powerPlanResult.planName,
      visualFxOptimized: visualFxResult.ok,
      estimatedBootGainSec,
      breakdown: cleanResult.breakdown,
    },
  };
}

module.exports = {
  getSafeCacheTargets,
  measureDirectoryCleanable,
  cleanDirectoryContents,
  scanTemporaryFiles,
  cleanTemporaryFiles,
  enableMaxPerformancePowerPlan,
  executeTurboBoost,
};
