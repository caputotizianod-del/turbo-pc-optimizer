/**
 * MÓDULO 3 y 7 — PAPELERA SEGURA (7 DÍAS DE RETENCIÓN)
 * Ningún archivo personal o pesado del usuario se destruye inmediatamente sin
 * pasar por la Papelera Segura local (salvo cachés/temporales regenerables).
 * Permite restaurar elementos individuales o usar "Restaurar todo" durante 7 días.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { getSafeTrashDir, readJson, writeJson } = require('../utils/storage');
const { isProtectedSystemPath } = require('../utils/safetyLists');
const historyService = require('./historyService');

const MANIFEST_FILE = 'safe-trash-manifest.json';
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 días exactos

function getManifest() {
  return readJson(MANIFEST_FILE, []);
}

function saveManifest(items) {
  writeJson(MANIFEST_FILE, items);
}

/**
 * Mueve un archivo o carpeta entre distintos discos si fs.rename lanza EXDEV.
 */
async function movePathSafely(src, dest) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV') {
      await fsp.cp(src, dest, { recursive: true, force: true });
      await fsp.rm(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

/**
 * Calcula el tamaño total de un archivo o carpeta.
 */
async function calculateSize(targetPath) {
  try {
    const stat = await fsp.stat(targetPath);
    if (!stat.isDirectory()) return stat.size;
    let total = 0;
    const entries = await fsp.readdir(targetPath, { withFileTypes: true });
    for (const entry of entries) {
      total += await calculateSize(path.join(targetPath, entry.name));
    }
    return total;
  } catch {
    return 0;
  }
}

/**
 * Purga automáticamente los elementos que superaron los 7 días en la Papelera Segura.
 */
async function purgeExpiredItems() {
  const manifest = getManifest();
  const now = Date.now();
  const remaining = [];
  let purgedCount = 0;
  let purgedBytes = 0;

  for (const item of manifest) {
    const expiresAtMs = new Date(item.expiresAt).getTime();
    if (now >= expiresAtMs) {
      try {
        if (fs.existsSync(item.vaultPath)) {
          await fsp.rm(item.vaultPath, { recursive: true, force: true });
        }
        purgedCount += 1;
        purgedBytes += item.size || 0;
      } catch {
        remaining.push(item);
      }
    } else {
      remaining.push(item);
    }
  }

  if (purgedCount > 0) {
    saveManifest(remaining);
    historyService.logAction({
      module: 'PAPELERA SEGURA',
      title: `Limpieza automática de elementos vencidos (+7 días)`,
      details: `Se eliminaron definitivamente ${purgedCount} elemento(s) tras cumplir 7 días de resguardo.`,
      bytesFreed: purgedBytes,
    });
  }

  return { purgedCount, purgedBytes, activeCount: remaining.length };
}

/**
 * Envía uno o múltiples elementos a la Papelera Segura por 7 días.
 */
async function moveToSafeTrash(items = []) {
  const vaultRoot = getSafeTrashDir();
  const manifest = getManifest();
  const moved = [];
  const errors = [];
  let totalBytesMoved = 0;

  for (const rawItem of items) {
    const originalPath = typeof rawItem === 'string' ? rawItem : rawItem.path;
    if (!originalPath) continue;

    if (isProtectedSystemPath(originalPath)) {
      errors.push({ path: originalPath, reason: 'Ruta crítica del sistema protegida por seguridad.' });
      continue;
    }

    try {
      const stat = await fsp.stat(originalPath);
      const size = rawItem.size || (await calculateSize(originalPath));
      const id = `trash_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const baseName = path.basename(originalPath);
      const vaultPath = path.join(vaultRoot, `${id}__${baseName}`);

      await movePathSafely(originalPath, vaultPath);

      const now = new Date();
      const expiresAt = new Date(now.getTime() + RETENTION_MS);

      const record = {
        id,
        name: baseName,
        originalPath,
        vaultPath,
        size,
        isDirectory: stat.isDirectory(),
        category: rawItem.category || 'Archivo de usuario',
        risk: rawItem.risk || 'Precaución',
        deletedAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
      };

      manifest.unshift(record);
      moved.push(record);
      totalBytesMoved += size;
    } catch (err) {
      errors.push({ path: originalPath, reason: err.message || 'No se pudo mover (archivo en uso o sin permisos).' });
    }
  }

  saveManifest(manifest);

  if (moved.length > 0) {
    historyService.logAction({
      module: 'PAPELERA SEGURA',
      title: `${moved.length} elemento(s) movidos a Papelera Segura`,
      details: `Resguardados por 7 días antes del borrado definitivo: ${moved.slice(0, 4).map((m) => m.name).join(', ')}${moved.length > 4 ? '...' : ''}`,
      bytesFreed: totalBytesMoved,
      reversible: true,
    });
  }

  return {
    ok: moved.length > 0,
    movedCount: moved.length,
    totalBytesMoved,
    moved,
    errors,
  };
}

/**
 * Restaura un elemento específico a su ubicación original.
 */
async function restoreTrashItem(itemId) {
  const manifest = getManifest();
  const idx = manifest.findIndex((i) => i.id === itemId);
  if (idx === -1) {
    return { ok: false, message: 'Elemento no encontrado en la Papelera Segura.' };
  }

  const item = manifest[idx];
  try {
    if (!fs.existsSync(item.vaultPath)) {
      manifest.splice(idx, 1);
      saveManifest(manifest);
      return { ok: false, message: 'El archivo de respaldo ya no existe en el depósito local.' };
    }

    let destination = item.originalPath;
    if (fs.existsSync(destination)) {
      const parsed = path.parse(destination);
      destination = path.join(parsed.dir, `${parsed.name}_restaurado_${Date.now()}${parsed.ext}`);
    }

    await movePathSafely(item.vaultPath, destination);
    manifest.splice(idx, 1);
    saveManifest(manifest);

    historyService.logAction({
      module: 'PAPELERA SEGURA',
      title: `Elemento restaurado: ${item.name}`,
      details: `Restaurado exitosamente en ${destination}`,
    });

    return { ok: true, restoredPath: destination, item };
  } catch (err) {
    return { ok: false, message: `Error al restaurar: ${err.message}` };
  }
}

/**
 * Restaura TODOS los elementos activos de la Papelera Segura ("Restaurar todo").
 */
async function restoreAllTrashItems() {
  const manifest = getManifest();
  if (manifest.length === 0) {
    return { ok: true, restoredCount: 0, message: 'La Papelera Segura está vacía.' };
  }

  let restoredCount = 0;
  const failed = [];
  const ids = manifest.map((i) => i.id);

  for (const id of ids) {
    const res = await restoreTrashItem(id);
    if (res.ok) {
      restoredCount += 1;
    } else {
      failed.push(res.message);
    }
  }

  return {
    ok: restoredCount > 0,
    restoredCount,
    failedCount: failed.length,
    message: `Se restauraron ${restoredCount} elemento(s) a sus carpetas originales.`,
  };
}

/**
 * Elimina definitivamente un elemento que ya está dentro de la Papelera Segura
 * cuando el usuario lo solicita explícitamente.
 */
async function deletePermanentlyFromTrash(itemId) {
  const manifest = getManifest();
  const idx = manifest.findIndex((i) => i.id === itemId);
  if (idx === -1) return { ok: false, message: 'Elemento no encontrado.' };

  const item = manifest[idx];
  try {
    if (fs.existsSync(item.vaultPath)) {
      await fsp.rm(item.vaultPath, { recursive: true, force: true });
    }
    manifest.splice(idx, 1);
    saveManifest(manifest);

    historyService.logAction({
      module: 'PAPELERA SEGURA',
      title: `Eliminación definitiva: ${item.name}`,
      details: `Eliminado permanentemente desde la Papelera Segura (${item.originalPath}).`,
    });

    return { ok: true, freedBytes: item.size || 0 };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

function listSafeTrash() {
  const items = getManifest();
  const now = Date.now();
  return items.map((item) => {
    const msLeft = Math.max(0, new Date(item.expiresAt).getTime() - now);
    const daysLeft = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    return {
      ...item,
      daysLeft,
    };
  });
}

module.exports = {
  purgeExpiredItems,
  moveToSafeTrash,
  restoreTrashItem,
  restoreAllTrashItems,
  deletePermanentlyFromTrash,
  listSafeTrash,
};
