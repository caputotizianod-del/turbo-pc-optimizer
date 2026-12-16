/**
 * MÓDULO 3 — SERVICIO CAZADOR DE PESADOS
 * Coordina el Worker Thread asíncrono, añade detección de Juegos poco usados y
 * Programas pesados instalados desde el Registro de Windows + bibliotecas de Steam/Epic,
 * y gestiona la lista de elementos ignorados.
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const fsp = require('fs/promises');
const { Worker } = require('worker_threads');
const si = require('systeminformation');
const { runPowerShellJson } = require('../utils/powershell');
const { readJson, writeJson } = require('../utils/storage');
const { isProtectedSystemPath } = require('../utils/safetyLists');

const IGNORED_FILE = 'heavy-hunter-ignored.json';

let lastScanResults = null;
let activeScanPromise = null;

function getIgnoredPaths() {
  return readJson(IGNORED_FILE, []);
}

function ignoreItemPath(targetPath) {
  if (!targetPath) return getIgnoredPaths();
  const list = getIgnoredPaths();
  if (!list.some((p) => p.toLowerCase() === targetPath.toLowerCase())) {
    list.push(targetPath);
    writeJson(IGNORED_FILE, list);
  }
  if (lastScanResults && Array.isArray(lastScanResults.items)) {
    lastScanResults.items = lastScanResults.items.filter(
      (i) => i.path.toLowerCase() !== targetPath.toLowerCase()
    );
  }
  return list;
}

function clearIgnoredPaths() {
  writeJson(IGNORED_FILE, []);
  return [];
}

/**
 * Obtiene programas y juegos instalados desde el Registro de Windows con su tamaño estimado
 * y última fecha de modificación/ejecución de su carpeta de instalación.
 */
async function getInstalledProgramsAndGames() {
  const psScript = `
    $paths = @(
      'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
    )
    $apps = Get-ItemProperty $paths -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -and $_.SystemComponent -ne 1 } |
      Select-Object DisplayName, DisplayVersion, Publisher, InstallLocation, InstallDate, EstimatedSize, UninstallString
    $apps | ConvertTo-Json -Compress
  `;

  const rawApps = await runPowerShellJson(psScript, [], 20000);
  const list = Array.isArray(rawApps) ? rawApps : rawApps ? [rawApps] : [];

  // Procesos activos para saber consumo actual en segundo plano
  let runningProcs = [];
  try {
    const pData = await si.processes();
    runningProcs = pData.list || [];
  } catch {
    runningProcs = [];
  }

  const seenNames = new Set();
  const catalog = [];

  for (const app of list) {
    const name = String(app.DisplayName || '').trim();
    if (!name || seenNames.has(name.toLowerCase())) continue;
    seenNames.add(name.toLowerCase());

    const sizeBytes = (Number(app.EstimatedSize) || 0) * 1024; // EstimatedSize en Registro viene en KB
    if (sizeBytes < 80 * 1024 * 1024) continue; // Mostrar solo programas/juegos >= 80 MB

    const installLocation = String(app.InstallLocation || '').trim().replace(/^"|"$/g, '');
    let lastUsedIso = null;

    if (installLocation && fs.existsSync(installLocation)) {
      try {
        const st = await fsp.stat(installLocation);
        lastUsedIso = new Date(Math.max(st.atimeMs || 0, st.mtimeMs || 0)).toISOString();
      } catch {
        // continuar
      }
    }

    if (!lastUsedIso && app.InstallDate && /^\d{8}$/.test(String(app.InstallDate))) {
      const s = String(app.InstallDate);
      lastUsedIso = new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T12:00:00Z`).toISOString();
    }
    if (!lastUsedIso) {
      lastUsedIso = new Date(Date.now() - 45 * 86400000).toISOString();
    }

    // Estimar consumo en segundo plano buscando ejecutables en su ruta o nombre
    let bgMemMB = 0;
    const locLower = installLocation.toLowerCase();
    for (const proc of runningProcs) {
      if (locLower && proc.path && proc.path.toLowerCase().startsWith(locLower)) {
        bgMemMB += Math.round((proc.memRss || 0) / 1024);
      }
    }

    const publisherLower = String(app.Publisher || '').toLowerCase();
    const isGame =
      locLower.includes('steamapps') ||
      locLower.includes('epic games') ||
      locLower.includes('riot games') ||
      locLower.includes('ubisoft') ||
      locLower.includes('xboxgames') ||
      publisherLower.includes('riot') ||
      publisherLower.includes('valve') ||
      publisherLower.includes('rockstar') ||
      publisherLower.includes('electronic arts') ||
      publisherLower.includes('activision') ||
      publisherLower.includes('blizzard') ||
      publisherLower.includes('epic games') ||
      publisherLower.includes('roblox');

    catalog.push({
      id: `prog_${Buffer.from(name).toString('base64').slice(0, 20)}`,
      name,
      publisher: app.Publisher || 'Editor desconocido',
      path: installLocation || `Programa instalado (${name})`,
      size: sizeBytes,
      category: isGame ? 'Juegos Instalados' : 'Programas Pesados',
      lastUsed: lastUsedIso,
      risk: 'Precaución',
      isDirectory: Boolean(installLocation),
      isInstalledProgram: true,
      uninstallString: app.UninstallString || '',
      bgMemMB,
      canAutoClean: false,
      description: isGame
        ? `Juego instalado (${app.Publisher || 'PC'}) • Liberaría ${(sizeBytes / 1024 ** 3).toFixed(2)} GB al desinstalar`
        : `Programa instalado${bgMemMB > 0 ? ` • Consumiendo ${bgMemMB} MB RAM en segundo plano` : ' • Sin consumo activo ahora'}`,
    });
  }

  return {
    catalog,
    allNames: [...seenNames],
  };
}

/**
 * Ejecuta el escaneo profundo del Cazador de Pesados en segundo plano.
 */
async function scanHeavyItems(options = {}, onProgress = null) {
  if (activeScanPromise) {
    return activeScanPromise;
  }

  activeScanPromise = (async () => {
    try {
      if (onProgress) {
        onProgress({ percent: 2, stage: 'Consultando programas y juegos instalados en Windows...', scannedFiles: 0 });
      }

      const { catalog: appAndGameItems, allNames } = await getInstalledProgramsAndGames();
      const ignoredPaths = getIgnoredPaths();

      // Determinar raíces a escanear: carpeta del usuario + carpetas raíz de juegos/datos en C:, D:, E:
      const homeDir = os.homedir();
      const roots = [homeDir];

      try {
        const fsList = await si.fsSize();
        for (const drive of fsList) {
          const mount = String(drive.mount || '');
          if (!mount) continue;
          if (!mount.toUpperCase().startsWith('C')) {
            roots.push(`${mount}\\`);
          } else {
            for (const extra of ['C:\\Games', 'C:\\XboxGames', 'C:\\Riot Games', 'C:\\Temp']) {
              if (fs.existsSync(extra)) roots.push(extra);
            }
          }
        }
      } catch {
        // continuar con homeDir
      }

      const rawWorkerPath = path.join(__dirname, '..', 'workers', 'heavyHunterWorker.js');
      const workerPath = rawWorkerPath.replace('app.asar', 'app.asar.unpacked');
      const workerResult = await new Promise((resolve, reject) => {
        const worker = new Worker(workerPath, {
          workerData: {
            roots,
            ignoredPaths,
            installedAppNames: allNames,
          },
        });

        worker.on('message', (msg) => {
          if (msg.type === 'progress' && onProgress) {
            onProgress(msg);
          } else if (msg.type === 'done') {
            resolve(msg);
          } else if (msg.type === 'error') {
            reject(new Error(msg.message));
          }
        });

        worker.on('error', reject);
        worker.on('exit', (code) => {
          if (code !== 0) {
            reject(new Error(`El worker finalizó con código ${code}`));
          }
        });
      });

      const ignoredLower = new Set(ignoredPaths.map((p) => p.toLowerCase()));
      const combinedItems = [
        ...workerResult.items,
        ...appAndGameItems.filter((item) => !ignoredLower.has(item.path.toLowerCase())),
      ].sort((a, b) => b.size - a.size);

      // Resumen por categoría
      const categorySummary = {};
      let totalDetectableBytes = 0;
      let safeAutoBytes = 0;

      for (const item of combinedItems) {
        totalDetectableBytes += item.size || 0;
        if (item.risk === 'Seguro') safeAutoBytes += item.size || 0;
        if (!categorySummary[item.category]) {
          categorySummary[item.category] = { count: 0, bytes: 0 };
        }
        categorySummary[item.category].count += 1;
        categorySummary[item.category].bytes += item.size || 0;
      }

      lastScanResults = {
        scannedAt: new Date().toISOString(),
        scannedFiles: workerResult.scannedFiles,
        totalItems: combinedItems.length,
        totalBytes: totalDetectableBytes,
        safeBytes: safeAutoBytes,
        categorySummary,
        items: combinedItems,
      };

      if (onProgress) {
        onProgress({ percent: 100, stage: '¡Escaneo profundo completado!', scannedFiles: workerResult.scannedFiles });
      }

      return lastScanResults;
    } finally {
      activeScanPromise = null;
    }
  })();

  return activeScanPromise;
}

function isUserPersonalOrGameAssetPath(targetPath = '') {
  const norm = path.resolve(String(targetPath)).toLowerCase();
  const home = os.homedir().toLowerCase();
  const sensitiveRoots = [
    path.join(home, 'documents'),
    path.join(home, 'documentos'),
    path.join(home, 'pictures'),
    path.join(home, 'imágenes'),
    path.join(home, 'imagenes'),
    path.join(home, 'videos'),
    path.join(home, 'vídeos'),
    path.join(home, 'music'),
    path.join(home, 'música'),
    path.join(home, 'desktop'),
    path.join(home, 'escritorio'),
    path.join(home, 'saved games'),
    '\\steamapps\\common\\',
    '\\epic games\\',
    '\\riot games\\',
    '\\xboxgames\\',
  ];
  return sensitiveRoots.some((root) => norm.includes(root));
}

/**
 * Elimina directamente ÚNICAMENTE cachés/logs regenerables verificados (canAutoClean === true)
 * o abre el desinstalador oficial si se trata de un programa/juego instalado.
 * Rechaza en backend cualquier documento, foto, video, juego o elemento sin canAutoClean,
 * exigiendo que los archivos de usuario pasen por la Papelera Segura con confirmación.
 */
async function deleteDirectSafeItems(items = []) {
  let deletedCount = 0;
  let freedBytes = 0;
  const errors = [];

  for (const item of items) {
    if (!item || !item.path) continue;
    if (isProtectedSystemPath(item.path)) {
      errors.push({ path: item.path, blocked: true, reason: 'Ruta del sistema protegida.' });
      continue;
    }

    // Si es un programa/juego del registro, abrir Configuración de Aplicaciones de Windows de forma segura
    if (item.isInstalledProgram) {
      try {
        const electronMod = require('electron');
        if (electronMod && electronMod.shell) {
          await electronMod.shell.openExternal('ms-settings:appsfeatures');
        }
      } catch {}
      continue;
    }

    // Bloqueo estricto en backend: jamás borrar directamente documentos, fotos, videos, juegos ni archivos sin canAutoClean
    if (!item.canAutoClean || isUserPersonalOrGameAssetPath(item.path)) {
      errors.push({
        path: item.path,
        blocked: true,
        reason: 'Protección activa: documentos, fotos, videos, juegos y archivos de usuario requieren confirmación y Papelera Segura (7 días).',
      });
      continue;
    }

    try {
      if (item.isDirectory) {
        // Vaciar el interior de la carpeta de caché sin romper la carpeta raíz de la app
        const entries = await fsp.readdir(item.path);
        for (const name of entries) {
          await fsp.rm(path.join(item.path, name), { recursive: true, force: true }).catch(() => {});
        }
      } else {
        await fsp.rm(item.path, { force: true });
      }
      deletedCount += 1;
      freedBytes += item.size || 0;
    } catch (err) {
      errors.push({ path: item.path, reason: err.message });
    }
  }

  return { ok: deletedCount > 0, deletedCount, freedBytes, errors };
}

function getLastScanResults() {
  return lastScanResults;
}

module.exports = {
  scanHeavyItems,
  getLastScanResults,
  ignoreItemPath,
  getIgnoredPaths,
  clearIgnoredPaths,
  deleteDirectSafeItems,
};
