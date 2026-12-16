/**
 * MÓDULO 5 — ANÁLISIS DE DISCO
 * - Analiza todas las unidades lógicas (C:, D:, etc.) y detecta si son SSD, NVMe o HDD.
 * - Alerta cuando el disco alcanza el 80% o el 90%+ de ocupación.
 * - Detecta si Windows está instalado en un HDD y sugiere mejoras clave.
 * - Desglosa visualmente qué ocupa el espacio y estima el espacio recuperable antes de limpiar.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const si = require('systeminformation');
const { runPowerShellJson } = require('../utils/powershell');
const turboService = require('./turboService');
const heavyHunterService = require('./heavyHunterService');

let diskLayoutCache = { ts: 0, data: null, inFlight: null };
let userMediaCache = { ts: 0, data: null, inFlight: null };
let analyzeDisksCache = { ts: 0, data: null, inFlight: null };

function invalidateDiskAnalysisCache() {
  analyzeDisksCache.ts = 0;
  analyzeDisksCache.data = null;
}

async function getCachedDiskLayout() {
  const now = Date.now();
  if (diskLayoutCache.data && now - diskLayoutCache.ts < 300000) {
    return diskLayoutCache.data;
  }
  if (diskLayoutCache.inFlight) return diskLayoutCache.inFlight;

  diskLayoutCache.inFlight = runPowerShellJson(`
    $disks = @{}
    Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
      $disks[[string]$_.DeviceId] = $_
    }
    $map = @{}
    $parts = Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter }
    foreach ($p in $parts) {
      $d = $disks[[string]$p.DiskNumber]
      $map[[string]$p.DriveLetter] = @{
        mediaType = if ($d -and $d.MediaType) { [string]$d.MediaType } else { 'SSD' }
        busType = if ($d -and $d.BusType) { [string]$d.BusType } else { '' }
        friendlyName = if ($d -and $d.FriendlyName) { [string]$d.FriendlyName } else { 'Unidad de Almacenamiento' }
        healthStatus = if ($d -and $d.HealthStatus) { [string]$d.HealthStatus } else { 'Healthy' }
      }
    }
    $map | ConvertTo-Json -Compress
  `, {})
    .then((res) => {
      const map = res || {};
      diskLayoutCache.data = map;
      diskLayoutCache.ts = Date.now();
      return map;
    })
    .finally(() => {
      diskLayoutCache.inFlight = null;
    });

  return diskLayoutCache.inFlight;
}

async function measureDirBounded(dirPath, maxDepth = 2, maxEntries = 500) {
  let total = 0;
  let visited = 0;

  async function walk(curr, depth) {
    if (depth > maxDepth || visited >= maxEntries) return;
    let entries;
    try {
      entries = await fsp.readdir(curr, { withFileTypes: true });
    } catch {
      return;
    }

    const files = [];
    const dirs = [];

    for (let i = 0; i < entries.length; i += 1) {
      if (visited >= maxEntries) break;
      const e = entries[i];
      if (e.isSymbolicLink()) continue;
      visited += 1;
      if (e.isDirectory()) {
        const low = e.name.toLowerCase();
        if (low === 'node_modules' || low === '.git' || low === '.venv') continue;
        if (depth < maxDepth) dirs.push(path.join(curr, e.name));
      } else if (e.isFile()) {
        files.push(path.join(curr, e.name));
      }
    }

    const CHUNK = 32;
    for (let i = 0; i < files.length; i += CHUNK) {
      const stats = await Promise.all(
        files.slice(i, i + CHUNK).map((fp) => fsp.stat(fp).catch(() => null))
      );
      for (let j = 0; j < stats.length; j += 1) {
        if (stats[j]) total += stats[j].size;
      }
    }

    for (let i = 0; i < dirs.length; i += 4) {
      if (visited >= maxEntries) break;
      await Promise.all(dirs.slice(i, i + 4).map((sd) => walk(sd, depth + 1)));
    }
  }

  if (fs.existsSync(dirPath)) await walk(dirPath, 0);
  return total;
}

async function getCachedUserMediaBreakdown() {
  const now = Date.now();
  if (userMediaCache.data && now - userMediaCache.ts < 60000) {
    return userMediaCache.data;
  }
  if (userMediaCache.inFlight) return userMediaCache.inFlight;

  userMediaCache.inFlight = (async () => {
    const home = os.homedir();
    const [downloadsBytes, videosBytes, picturesBytes, docsBytes] = await Promise.all([
      measureDirBounded(path.join(home, 'Downloads'), 2, 500),
      measureDirBounded(path.join(home, 'Videos'), 2, 500),
      measureDirBounded(path.join(home, 'Pictures'), 2, 400),
      measureDirBounded(path.join(home, 'Documents'), 2, 400),
    ]);
    const res = {
      downloadsBytes,
      videosBytes,
      picturesDocsBytes: picturesBytes + docsBytes,
    };
    userMediaCache.data = res;
    userMediaCache.ts = Date.now();
    return res;
  })().finally(() => {
    userMediaCache.inFlight = null;
  });

  return userMediaCache.inFlight;
}

async function analyzeDisks(options = {}) {
  const force = Boolean(options && options.force);
  const now = Date.now();
  if (!force && analyzeDisksCache.data && now - analyzeDisksCache.ts < 12000) {
    return analyzeDisksCache.data;
  }
  if (!force && analyzeDisksCache.inFlight) {
    return analyzeDisksCache.inFlight;
  }

  analyzeDisksCache.inFlight = (async () => {
    const [fsSizes, diskLayoutPs, tempScan, mediaSizes] = await Promise.all([
      si.fsSize(),
      getCachedDiskLayout(),
      options.prefetchedTempScan ? Promise.resolve(options.prefetchedTempScan) : turboService.scanTemporaryFiles(),
      getCachedUserMediaBreakdown(),
    ]);

    const systemDriveLetter = (process.env.SystemDrive || 'C:').slice(0, 1).toUpperCase();
    const drives = [];
    let windowsOnHdd = false;

    for (const d of fsSizes) {
      const mount = String(d.mount || '');
      const letter = mount.slice(0, 1).toUpperCase();
      const hwInfo = (diskLayoutPs && diskLayoutPs[letter]) || {};
      const rawMedia = String(hwInfo.mediaType || '').toUpperCase();
      const rawBus = String(hwInfo.busType || '').toUpperCase();

      let mediaLabel = 'SSD';
      if (rawBus.includes('NVME')) mediaLabel = 'NVMe SSD';
      else if (rawMedia.includes('HDD')) mediaLabel = 'HDD Mecánico';
      else if (rawMedia.includes('SSD')) mediaLabel = 'SATA SSD';

      const usePercent = Math.round(d.use || 0);
      const isSystemDrive = letter === systemDriveLetter;
      if (isSystemDrive && mediaLabel.includes('HDD')) {
        windowsOnHdd = true;
      }

      let capacityStatus = 'Óptimo';
      let recommendation = 'Espacio libre saludable para mantener máxima velocidad de lectura/escritura.';
      if (usePercent >= 90) {
        capacityStatus = 'Crítico (+90%)';
        recommendation = '¡Alerta crítica! Menos del 10% libre degrada severamente el rendimiento de Windows, el archivo de paginación y los SSD. Ejecutá "Limpiar ahora" o el Cazador de Pesados.';
      } else if (usePercent >= 80) {
        capacityStatus = 'Advertencia (+80%)';
        recommendation = 'La unidad superó el 80% de ocupación. Se recomienda limpiar cachés o trasladar juegos/videos pesados a otra unidad.';
      }

      drives.push({
        mount,
        letter,
        fsType: d.type || 'NTFS',
        model: hwInfo.friendlyName || 'Disco Local',
        mediaType: mediaLabel,
        isHdd: mediaLabel.includes('HDD'),
        isSystemDrive,
        totalBytes: d.size || 0,
        usedBytes: d.used || 0,
        freeBytes: Math.max(0, (d.size || 0) - (d.used || 0)),
        usePercent,
        capacityStatus,
        recommendation,
        healthStatus: hwInfo.healthStatus || 'Healthy',
      });
    }

    const { downloadsBytes, videosBytes, picturesDocsBytes } = mediaSizes;

    const sysDrive = drives.find((x) => x.isSystemDrive) || drives[0] || { usedBytes: 0 };
    const tempRecoverableBytes = tempScan.totalBytes || 0;

    // Integrar datos del último escaneo del Cazador de Pesados si ya se corrió
    const lastHeavy = heavyHunterService.getLastScanResults();
    const heavySafeBytes = lastHeavy ? lastHeavy.safeBytes : 0;
    const duplicateCount = lastHeavy
      ? lastHeavy.items.filter((i) => i.category.includes('Duplicados')).length
      : 0;
    const hugeFilesCount = lastHeavy
      ? lastHeavy.items.filter((i) => i.size >= 1024 ** 3 && !i.isInstalledProgram).length
      : 0;

    const estimatedRecoverableBytes = Math.max(tempRecoverableBytes, heavySafeBytes);

    // Estimación proporcional coherente para el gráfico del disco principal
    const knownUserBytes = downloadsBytes + videosBytes + picturesDocsBytes + tempRecoverableBytes;
    const remainingUsed = Math.max(0, sysDrive.usedBytes - knownUserBytes);
    const windowsSystemBytes = Math.min(remainingUsed, 32 * 1024 ** 3);
    const appsAndGamesBytes = Math.max(0, remainingUsed - windowsSystemBytes);

    const breakdown = [
      { id: 'apps_games', label: 'Juegos y Programas Instalados', bytes: appsAndGamesBytes, color: '#a855f7' },
      { id: 'windows_sys', label: 'Windows y Archivos del Sistema', bytes: windowsSystemBytes, color: '#00d4ff' },
      { id: 'downloads', label: 'Descargas e Instaladores', bytes: downloadsBytes, color: '#f59e0b' },
      { id: 'videos', label: 'Videos y Grabaciones', bytes: videosBytes, color: '#ec4899' },
      { id: 'docs_pics', label: 'Documentos y Fotos', bytes: picturesDocsBytes, color: '#10b981' },
      { id: 'recoverable', label: 'Temporales y Cachés Recuperables', bytes: tempRecoverableBytes, color: '#ef4444' },
    ].filter((b) => b.bytes > 0);

    const result = {
      drives,
      windowsOnHdd,
      windowsHddAdvice: windowsOnHdd
        ? 'Windows está instalado en un disco duro mecánico (HDD). Migrar el sistema operativo a un SSD NVMe o SATA multiplicará hasta x5 la velocidad de encendido, apertura de apps y carga de mapas.'
        : 'Excelente: Windows se ejecuta sobre almacenamiento de estado sólido (SSD), garantizando baja latencia de acceso.',
      estimatedRecoverableBytes,
      tempRecoverableBytes,
      duplicateCount,
      hugeFilesCount,
      hasDeepScanData: Boolean(lastHeavy),
      breakdown,
    };

    analyzeDisksCache.data = result;
    analyzeDisksCache.ts = Date.now();
    return result;
  })().finally(() => {
    analyzeDisksCache.inFlight = null;
  });

  return analyzeDisksCache.inFlight;
}

module.exports = {
  analyzeDisks,
  invalidateDiskAnalysisCache,
};
