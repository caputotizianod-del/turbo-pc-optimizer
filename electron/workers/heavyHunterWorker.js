/**
 * WORKER EN SEGUNDO PLANO — CAZADOR DE PESADOS
 * Escanea el sistema de archivos en un hilo separado (worker_threads) para que
 * la interfaz de Electron + React se mantenga a 60 FPS sin congelarse jamás.
 */

const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const INSTALLER_EXTS = new Set(['.exe', '.msi', '.zip', '.rar', '.7z', '.iso', '.img', '.cab', '.msix']);
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.ts']);
const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.raw', '.cr2', '.psd', '.tiff', '.bmp']);
const DOC_EXTS = new Set(['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt']);
const LOG_DUMP_EXTS = new Set(['.log', '.dmp', '.mdmp', '.hdmp', '.etl', '.old', '.bak', '.tmp']);

const SKIP_DIRS = new Set([
  'windows', '$recycle.bin', 'system volume information', 'recovery',
  'node_modules', '.git', 'winsxs', 'driverstore', 'safetrashvault'
]);

/**
 * Calcula un hash SHA-256 rápido y confiable:
 * - Para archivos <= 32 MB: SHA-256 completo.
 * - Para archivos gigantes (> 32 MB): SHA-256 de cabecera (128 KB) + centro (128 KB) + cola (128 KB) + tamaño.
 */
async function computeSmartHash(filePath, fileSize) {
  const hash = crypto.createHash('sha256');
  hash.update(String(fileSize));
  const SAMPLE_BYTES = 128 * 1024;

  let fh;
  try {
    fh = await fsp.open(filePath, 'r');
    if (fileSize <= 32 * 1024 * 1024) {
      const buf = Buffer.allocUnsafe(Math.min(fileSize, 4 * 1024 * 1024));
      let offset = 0;
      while (offset < fileSize) {
        const toRead = Math.min(buf.length, fileSize - offset);
        const { bytesRead } = await fh.read(buf, 0, toRead, offset);
        if (bytesRead <= 0) break;
        hash.update(buf.subarray(0, bytesRead));
        offset += bytesRead;
      }
    } else {
      const buf = Buffer.allocUnsafe(SAMPLE_BYTES);
      const offsets = [
        0,
        Math.floor(fileSize / 2) - Math.floor(SAMPLE_BYTES / 2),
        Math.max(0, fileSize - SAMPLE_BYTES),
      ];
      for (const pos of offsets) {
        const { bytesRead } = await fh.read(buf, 0, SAMPLE_BYTES, pos);
        if (bytesRead > 0) hash.update(buf.subarray(0, bytesRead));
      }
    }
    return hash.digest('hex');
  } catch {
    return null;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

/**
 * Mide el tamaño total y fecha más reciente de un directorio (con límite de profundidad para rapidez).
 */
async function measureFolderQuick(dirPath, maxDepth = 4) {
  let size = 0;
  let lastUsedMs = 0;
  let filesCount = 0;

  async function walk(curr, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fsp.readdir(curr, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(curr, e.name);
      try {
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) {
          await walk(full, depth + 1);
        } else if (e.isFile()) {
          const st = await fsp.stat(full);
          size += st.size;
          filesCount += 1;
          const latest = Math.max(st.atimeMs || 0, st.mtimeMs || 0);
          if (latest > lastUsedMs) lastUsedMs = latest;
        }
      } catch {
        // continuar
      }
    }
  }

  await walk(dirPath, 0);
  return { size, lastUsedMs: lastUsedMs || Date.now(), filesCount };
}

async function runHeavyScan() {
  const {
    roots = [],
    ignoredPaths = [],
    installedAppNames = [],
    minDuplicateBytes = 2 * 1024 * 1024, // >= 2 MB para duplicados relevantes
  } = workerData || {};

  const ignoredSet = new Set(ignoredPaths.map((p) => String(p).toLowerCase()));
  const items = [];
  const sizeBuckets = new Map(); // fileSize -> Array<fileMeta>
  let scannedFiles = 0;
  let lastProgressAt = 0;

  const homeDir = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
  const roamingAppData = process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
  const downloadsDir = path.join(homeDir, 'Downloads').toLowerCase();
  const now = Date.now();
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  const reportProgress = (percent, stage, force = false) => {
    const t = Date.now();
    if (force || t - lastProgressAt > 220) {
      lastProgressAt = t;
      parentPort.postMessage({
        type: 'progress',
        percent: Math.min(99, Math.max(1, Math.round(percent))),
        stage,
        scannedFiles,
      });
    }
  };

  // 1. Escanear cachés específicas de Apps (Discord, Spotify, Steam, Epic, Riot, Battle.net, Ubisoft, Adobe, Navegadores)
  reportProgress(5, 'Detectando cachés de Discord, Spotify, Steam, Epic, Riot, Adobe y navegadores...', true);

  const appCacheTargets = [
    { name: 'Discord — Caché Multimedia y GPU', dir: path.join(roamingAppData, 'discord', 'Cache') },
    { name: 'Discord — Code Cache', dir: path.join(roamingAppData, 'discord', 'Code Cache') },
    { name: 'Spotify — Caché de Streaming de Audio', dir: path.join(localAppData, 'Spotify', 'Storage') },
    { name: 'Spotify — Caché de Datos', dir: path.join(localAppData, 'Spotify', 'Data') },
    { name: 'Steam — Caché HTTP y Web', dir: 'C:\\Program Files (x86)\\Steam\\appcache\\httpcache' },
    { name: 'Steam — DepotCache Temporal', dir: 'C:\\Program Files (x86)\\Steam\\depotcache' },
    { name: 'Steam — Caché HTML Overlay', dir: path.join(localAppData, 'Steam', 'htmlcache') },
    { name: 'Epic Games Launcher — WebCache y Logs', dir: path.join(localAppData, 'EpicGamesLauncher', 'Saved', 'webcache_4430') },
    { name: 'Epic Games Launcher — Registros Saved\\Logs', dir: path.join(localAppData, 'EpicGamesLauncher', 'Saved', 'Logs') },
    { name: 'Riot Client — Logs y Caché', dir: path.join(localAppData, 'Riot Games', 'Riot Client', 'Logs') },
    { name: 'Battle.net — Caché del Cliente', dir: 'C:\\ProgramData\\Blizzard Entertainment\\Battle.net\\Cache' },
    { name: 'Ubisoft Connect — Caché', dir: path.join(localAppData, 'Ubisoft Game Launcher', 'cache') },
    { name: 'Adobe — Media Cache Files', dir: path.join(roamingAppData, 'Adobe', 'Common', 'Media Cache Files') },
    { name: 'Adobe — Media Cache', dir: path.join(roamingAppData, 'Adobe', 'Common', 'Media Cache') },
    { name: 'Google Chrome — Caché de Navegación', dir: path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache') },
    { name: 'Microsoft Edge — Caché de Navegación', dir: path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache') },
    { name: 'Brave Browser — Caché de Navegación', dir: path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Cache') },
    { name: 'NVIDIA — DXCache de Shaders', dir: path.join(localAppData, 'NVIDIA', 'DXCache') },
    { name: 'AMD — DxCache de Shaders', dir: path.join(localAppData, 'AMD', 'DxCache') },
    { name: 'Temporales de Usuario (%TEMP%)', dir: os.tmpdir() },
  ];

  for (const target of appCacheTargets) {
    if (!fs.existsSync(target.dir)) continue;
    if (ignoredSet.has(target.dir.toLowerCase())) continue;
    const stats = await measureFolderQuick(target.dir, 4);
    if (stats.size >= 5 * 1024 * 1024) { // Mostrar cachés >= 5 MB
      items.push({
        id: `cache_${Buffer.from(target.dir).toString('base64').slice(0, 22)}`,
        name: target.name,
        path: target.dir,
        size: stats.size,
        category: target.name.includes('Temporal') ? 'Temporales Profundos' : 'Cachés de Apps',
        lastUsed: new Date(stats.lastUsedMs).toISOString(),
        risk: 'Seguro',
        isDirectory: true,
        canAutoClean: true,
        description: `${stats.filesCount} archivos regenerables automáticamente`,
      });
    }
  }

  // 2. Detectar restos huérfanos de programas desinstalados en AppData\Roaming y AppData\Local
  reportProgress(15, 'Buscando restos de programas desinstalados...', true);
  const installedTokens = installedAppNames
    .map((n) => String(n).toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter((n) => n.length >= 4);

  const commonSystemVendors = new Set([
    'microsoft', 'windows', 'google', 'mozilla', 'brave', 'bravesoftware',
    'nvidia', 'nvidia corporation', 'amd', 'intel', 'packages', 'temp',
    'connecteddevicesplatform', 'd3dscache', 'comms', 'publishers', 'programs',
    'pip', 'npm', 'npm-cache', 'yarn', 'pnpm', 'electron', 'discord', 'spotify',
    'steam', 'valve', 'epicgameslauncher', 'riot games', 'ubisoft game launcher',
    'adobe', 'turbo-pc-ultimate-game-optimizer', 'caputomizer'
  ]);

  for (const appDataRoot of [roamingAppData, localAppData]) {
    try {
      const subdirs = await fsp.readdir(appDataRoot, { withFileTypes: true });
      for (const d of subdirs) {
        if (!d.isDirectory()) continue;
        const folderLower = d.name.toLowerCase();
        if (commonSystemVendors.has(folderLower) || folderLower.startsWith('.')) continue;

        const cleanFolderToken = folderLower.replace(/[^a-z0-9]/g, '');
        if (cleanFolderToken.length < 4) continue;

        const matchesInstalled = installedTokens.some(
          (tok) => tok.includes(cleanFolderToken) || cleanFolderToken.includes(tok)
        );
        if (matchesInstalled) continue;

        const fullDir = path.join(appDataRoot, d.name);
        if (ignoredSet.has(fullDir.toLowerCase())) continue;

        const info = await measureFolderQuick(fullDir, 3);
        const ageDays = (now - info.lastUsedMs) / 86400000;
        // Solo marcar como posible resto si tiene >= 25 MB y no se toca hace más de 45 días
        if (info.size >= 25 * 1024 * 1024 && ageDays >= 45) {
          items.push({
            id: `leftover_${Buffer.from(fullDir).toString('base64').slice(0, 22)}`,
            name: `Restos de ${d.name}`,
            path: fullDir,
            size: info.size,
            category: 'Restos Desinstalados',
            lastUsed: new Date(info.lastUsedMs).toISOString(),
            risk: 'Precaución',
            isDirectory: true,
            canAutoClean: false,
            description: `Carpeta en AppData sin uso hace ${Math.round(ageDays)} días`,
          });
        }
      }
    } catch {
      // continuar
    }
  }

  // 3. Recorrido profundo de carpetas de usuario y unidades adicionales
  const validRoots = roots.filter((r) => fs.existsSync(r));
  for (let rIdx = 0; rIdx < validRoots.length; rIdx++) {
    const rootPath = validRoots[rIdx];
    const baseProgress = 22 + (rIdx / Math.max(1, validRoots.length)) * 55;

    async function walkFileSystem(currentDir, depth = 0) {
      if (depth > 9) return;
      const dirLower = currentDir.toLowerCase();
      if (ignoredSet.has(dirLower)) return;

      const baseNameLower = path.basename(currentDir).toLowerCase();
      if (depth > 0 && SKIP_DIRS.has(baseNameLower)) return;
      // Evitar re-escanear AppData dentro del recorrido de homeDir para no duplicar cachés
      if (dirLower.includes('\\appdata\\')) return;

      let entries;
      try {
        entries = await fsp.readdir(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        const fullPath = path.join(currentDir, entry.name);
        const fullLower = fullPath.toLowerCase();
        if (ignoredSet.has(fullLower)) continue;

        try {
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) {
            await walkFileSystem(fullPath, depth + 1);
            continue;
          }
          if (!entry.isFile()) continue;

          scannedFiles += 1;
          if (scannedFiles % 250 === 0) {
            reportProgress(baseProgress, `Escaneando ${currentDir} (${scannedFiles.toLocaleString('es-AR')} archivos)...`);
          }

          const st = await fsp.stat(fullPath);
          const size = st.size;
          if (size < 1024 * 1024) continue; // Ignorar archivos menores a 1 MB en el cazador pesado

          const ext = path.extname(entry.name).toLowerCase();
          const lastUsedMs = Math.max(st.mtimeMs || 0, st.atimeMs || 0);
          const lastUsedIso = new Date(lastUsedMs || Date.now()).toISOString();
          const ageMs = now - lastUsedMs;
          const inDownloads = fullLower.startsWith(downloadsDir);

          // Registrar en buckets de tamaño para detección de duplicados (>= 2 MB)
          if (size >= minDuplicateBytes) {
            let bucket = sizeBuckets.get(size);
            if (!bucket) {
              bucket = [];
              sizeBuckets.set(size, bucket);
            }
            if (bucket.length < 25) {
              bucket.push({
                name: entry.name,
                path: fullPath,
                size,
                ext,
                lastUsedIso,
                lastUsedMs,
              });
            }
          }

          // Clasificación por categoría
          // A) Logs, registros y crash dumps (>= 5 MB)
          if (LOG_DUMP_EXTS.has(ext) && size >= 5 * 1024 * 1024) {
            items.push({
              id: `log_${scannedFiles}`,
              name: entry.name,
              path: fullPath,
              size,
              category: 'Logs y Crash Dumps',
              lastUsed: lastUsedIso,
              risk: 'Seguro',
              isDirectory: false,
              canAutoClean: true,
              description: 'Archivo de volcado de memoria, respaldo temporal o registro antiguo',
            });
            continue;
          }

          // B) Instaladores viejos (.exe, .msi, .zip, .rar, .iso, .img >= 15 MB con > 30 días o en Descargas)
          if (INSTALLER_EXTS.has(ext) && size >= 15 * 1024 * 1024 && (ageMs >= THIRTY_DAYS_MS || inDownloads)) {
            items.push({
              id: `inst_${scannedFiles}`,
              name: entry.name,
              path: fullPath,
              size,
              category: 'Instaladores y Comprimidos',
              lastUsed: lastUsedIso,
              risk: ageMs >= THIRTY_DAYS_MS ? 'Seguro' : 'Precaución',
              isDirectory: false,
              canAutoClean: false,
              description: ageMs >= THIRTY_DAYS_MS
                ? `Instalador/imagen sin uso hace ${Math.round(ageMs / 86400000)} días`
                : 'Instalador o archivo comprimido pesado en Descargas',
            });
            continue;
          }

          // C) Descargas antiguas (>= 25 MB y > 30 días dentro de Downloads)
          if (inDownloads && size >= 25 * 1024 * 1024 && ageMs >= THIRTY_DAYS_MS) {
            items.push({
              id: `dl_${scannedFiles}`,
              name: entry.name,
              path: fullPath,
              size,
              category: 'Descargas Antiguas',
              lastUsed: lastUsedIso,
              risk: 'Precaución',
              isDirectory: false,
              canAutoClean: false,
              description: `En carpeta Descargas sin abrirse hace ${Math.round(ageMs / 86400000)} días`,
            });
            continue;
          }

          // D) Videos, películas y grabaciones pesadas (>= 100 MB)
          if (VIDEO_EXTS.has(ext) && size >= 100 * 1024 * 1024) {
            items.push({
              id: `vid_${scannedFiles}`,
              name: entry.name,
              path: fullPath,
              size,
              category: 'Videos y Grabaciones',
              lastUsed: lastUsedIso,
              risk: 'Precaución',
              isDirectory: false,
              canAutoClean: false,
              description: 'Video, película o clip de grabación de pantalla de gran tamaño',
            });
            continue;
          }

          // E) Archivos grandes generales (>= 100 MB: 100MB, 500MB, 1GB, 5GB, 10GB+)
          if (size >= 100 * 1024 * 1024) {
            const isSystemExt = ['.sys', '.dll', '.vhdx', '.vhd'].includes(ext);
            items.push({
              id: `big_${scannedFiles}`,
              name: entry.name,
              path: fullPath,
              size,
              category: 'Archivos Grandes',
              lastUsed: lastUsedIso,
              risk: isSystemExt ? 'Peligroso' : 'Precaución',
              isDirectory: false,
              canAutoClean: false,
              description: size >= 5 * 1024 ** 3
                ? 'Archivo gigante (> 5 GB)'
                : size >= 1024 ** 3
                  ? 'Archivo muy pesado (> 1 GB)'
                  : 'Archivo pesado (> 100 MB)',
            });
          }
        } catch {
          // archivo inaccesible, continuar
        }
      }
    }

    await walkFileSystem(rootPath, 0);
  }

  // 4. Verificación de Archivos Duplicados por Tamaño + Hash SHA-256
  reportProgress(82, 'Verificando archivos duplicados exactos por tamaño y hash SHA-256...', true);

  const potentialDupGroups = [...sizeBuckets.values()].filter((group) => group.length >= 2);
  let checkedGroups = 0;

  for (const group of potentialDupGroups) {
    checkedGroups += 1;
    if (checkedGroups % 25 === 0) {
      reportProgress(
        82 + (checkedGroups / Math.max(1, potentialDupGroups.length)) * 16,
        `Comprobando hashes SHA-256 de posibles duplicados (${checkedGroups}/${potentialDupGroups.length})...`
      );
    }

    const byHash = new Map();
    for (const file of group) {
      const digest = await computeSmartHash(file.path, file.size);
      if (!digest) continue;
      let list = byHash.get(digest);
      if (!list) {
        list = [];
        byHash.set(digest, list);
      }
      list.push(file);
    }

    for (const [digest, matches] of byHash.entries()) {
      if (matches.length < 2) continue;
      // Ordenar para conservar el archivo más antiguo/original fuera de la sugerencia y listar las copias extra
      matches.sort((a, b) => a.path.length - b.path.length);
      const original = matches[0];
      const copies = matches.slice(1);

      for (const copy of copies) {
        const isPersonalMediaOrDoc = PHOTO_EXTS.has(copy.ext) || VIDEO_EXTS.has(copy.ext) || DOC_EXTS.has(copy.ext);
        items.push({
          id: `dup_${digest.slice(0, 14)}_${Buffer.from(copy.path).toString('base64').slice(0, 10)}`,
          name: copy.name,
          path: copy.path,
          size: copy.size,
          category: isPersonalMediaOrDoc ? 'Duplicados Multimedia y Docs' : 'Archivos Duplicados',
          lastUsed: copy.lastUsedIso,
          risk: isPersonalMediaOrDoc ? 'Precaución' : 'Seguro',
          isDirectory: false,
          canAutoClean: false,
          duplicateOf: original.path,
          hash: digest.slice(0, 16),
          description: `Copia idéntica (SHA-256 ${digest.slice(0, 8)}…) de: ${original.path}`,
        });
      }
    }
  }

  reportProgress(99, 'Ordenando resultados del Cazador de Pesados...', true);
  parentPort.postMessage({
    type: 'done',
    scannedFiles,
    items,
  });
}

runHeavyScan().catch((err) => {
  parentPort.postMessage({
    type: 'error',
    message: err.message || 'Error inesperado en el worker de escaneo',
  });
});
