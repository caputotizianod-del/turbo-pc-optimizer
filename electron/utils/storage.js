/**
 * Almacenamiento local seguro en JSON dentro del directorio de datos del usuario.
 * Implementa escritura atómica real con archivo temporal único + rename atómico
 * y caché en memoria validada por mtime/tamaño para no bloquear el hilo principal.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

let electronApp = null;
try {
  const electronMod = require('electron');
  if (electronMod && typeof electronMod === 'object' && electronMod.app) {
    electronApp = electronMod.app;
  }
} catch {
  electronApp = null;
}

const BACKUP_PRE_EXTREMO_FILE = 'backup_pre_extremo.json';
const HISTORIAL_CAMBIOS_FILE = 'historial_cambios.json';
const ESTADO_ACTUAL_FILE = 'estado_actual.json';

const CANONICAL_APP_DIR_NAME = 'TURBO PC — Ultimate Game Optimizer';

const dataDirCache = new Map();
const jsonCache = new Map();

function getDataDir() {
  // Permite aislar completamente las pruebas automáticas sin tocar datos reales del usuario
  if (process.env.TURBO_DATA_DIR) {
    const customKey = `ENV:${process.env.TURBO_DATA_DIR}`;
    let customDir = dataDirCache.get(customKey);
    if (!customDir) {
      customDir = path.resolve(process.env.TURBO_DATA_DIR);
      dataDirCache.set(customKey, customDir);
    }
    if (!fs.existsSync(customDir)) {
      fs.mkdirSync(customDir, { recursive: true });
    }
    return customDir;
  }

  const readyKey = electronApp && electronApp.isReady() ? 'DEFAULT_READY' : 'DEFAULT_INIT';
  const cachedDefault = dataDirCache.get(readyKey);
  if (cachedDefault && fs.existsSync(cachedDefault)) {
    return cachedDefault;
  }

  const appDataRoot = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const canonicalBase = path.join(appDataRoot, CANONICAL_APP_DIR_NAME);

  let base = canonicalBase;
  if (!fs.existsSync(path.join(canonicalBase, 'turbo-data')) && electronApp && electronApp.isReady()) {
    const electronUserData = electronApp.getPath('userData');
    if (fs.existsSync(path.join(electronUserData, 'turbo-data'))) {
      base = electronUserData;
    }
  }

  const dir = path.join(base, 'turbo-data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  dataDirCache.set(readyKey, dir);
  return dir;
}

function getSafeTrashDir() {
  const dir = path.join(getDataDir(), 'SafeTrashVault');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getFilePath(fileName) {
  return path.join(getDataDir(), fileName);
}

function readJson(fileName, defaultValue) {
  try {
    const filePath = getFilePath(fileName);
    let st;
    try {
      st = fs.statSync(filePath);
    } catch {
      jsonCache.delete(filePath);
      return structuredClone(defaultValue);
    }

    if (st.size === 0) {
      return structuredClone(defaultValue);
    }

    const cached = jsonCache.get(filePath);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return JSON.parse(cached.raw);
    }

    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) {
      return structuredClone(defaultValue);
    }
    const parsed = JSON.parse(raw);
    jsonCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, raw });
    return parsed;
  } catch (err) {
    console.warn(`[Storage] Aviso leyendo ${fileName}, usando valor por defecto:`, err.message);
    return structuredClone(defaultValue);
  }
}

/**
 * Escritura atómica en disco:
 * 1. Serializa y escribe en un archivo temporal único en el mismo volumen.
 * 2. Reemplaza atómicamente el destino con renameSync (fsync opcional vía TURBO_STRICT_FSYNC=1
 *    para no congelar el bucle de eventos de la UI en Windows).
 */
function writeJson(fileName, data) {
  const dir = getDataDir();
  const filePath = path.join(dir, fileName);
  const uniqueSuffix = `${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const tempPath = `${filePath}.${uniqueSuffix}.tmp`;

  let fd = null;
  try {
    const payload = JSON.stringify(data, null, 2);
    if (process.env.TURBO_STRICT_FSYNC === '1') {
      fd = fs.openSync(tempPath, 'w');
      fs.writeFileSync(fd, payload, 'utf8');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
    } else {
      fs.writeFileSync(tempPath, payload, 'utf8');
    }

    try {
      fs.renameSync(tempPath, filePath);
    } catch (renameErr) {
      // En Windows, si un antivirus inspecciona brevemente el archivo destino, reintentar reemplazo
      if (renameErr.code === 'EPERM' || renameErr.code === 'EACCES') {
        fs.copyFileSync(tempPath, filePath);
        fs.unlinkSync(tempPath);
      } else {
        throw renameErr;
      }
    }

    try {
      const st = fs.statSync(filePath);
      jsonCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, raw: payload });
    } catch {
      jsonCache.delete(filePath);
    }

    return true;
  } catch (err) {
    console.error(`[Storage] Error guardando ${fileName}:`, err.message);
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    if (fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch {}
    }
    return false;
  }
}

function getPersistenceFilesStatus() {
  const dir = getDataDir();
  const check = (name) => {
    const fullPath = path.join(dir, name);
    let exists = false;
    let sizeBytes = 0;
    let updatedAt = null;
    try {
      const st = fs.statSync(fullPath);
      exists = true;
      sizeBytes = st.size;
      updatedAt = st.mtime.toISOString();
    } catch {}
    return { fileName: name, fullPath, exists, sizeBytes, updatedAt };
  };

  return {
    dataDir: dir,
    backupPreExtremo: check(BACKUP_PRE_EXTREMO_FILE),
    historialCambios: check(HISTORIAL_CAMBIOS_FILE),
    estadoActual: check(ESTADO_ACTUAL_FILE),
  };
}

module.exports = {
  BACKUP_PRE_EXTREMO_FILE,
  HISTORIAL_CAMBIOS_FILE,
  ESTADO_ACTUAL_FILE,
  getDataDir,
  getSafeTrashDir,
  getFilePath,
  readJson,
  writeJson,
  getPersistenceFilesStatus,
};
