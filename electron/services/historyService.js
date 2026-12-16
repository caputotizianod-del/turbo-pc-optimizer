/**
 * MÓDULO 7 — HISTORIAL, BITÁCORA PERSISTENTE Y RESTAURACIÓN
 * Registra cada acción y cambio real en Windows con escritura atómica JSON:
 * - historial_cambios.json (valor anterior, valor nuevo, fecha/hora, categoría, comando/API, estado de reversión)
 * - estado_actual.json (sincronización de contadores de cambios aplicados y revertidos)
 * - action-history.json, reversible-snapshots.json, lifetime-stats.json
 */

const fs = require('fs');
const {
  HISTORIAL_CAMBIOS_FILE,
  ESTADO_ACTUAL_FILE,
  getFilePath,
  readJson,
  writeJson,
} = require('../utils/storage');
const { runCommand, runPowerShell } = require('../utils/powershell');

const HISTORY_FILE = 'action-history.json';
const SNAPSHOTS_FILE = 'reversible-snapshots.json';
const STATS_FILE = 'lifetime-stats.json';
const LEGACY_LEDGER_FILE = 'extreme-change-ledger.json';

const DEFAULT_SNAPSHOTS = {
  originalPowerPlanGuid: null,
  originalVisualFXSetting: null,
  originalGameModeAuto: null,
  originalGameDvrEnabled: null,
  originalNotificationsDisabled: null,
  turboVisualApplied: false,
  turboPowerApplied: false,
  gameModeActive: false,
  activeGameInfo: null,
  loweredProcesses: [], // [{ pid, name }]
  toggledStartupItems: [], // [{ id, name, location, command, previousEnabled }]
};

const DEFAULT_STATS = {
  totalBytesFreed: 0,
  totalProcessesClosed: 0,
  turboRuns: 0,
  lastTurboAt: null,
};

function getHistory() {
  return readJson(HISTORY_FILE, []);
}

/**
 * Obtiene el historial auditable de cambios reales sobre Windows (historial_cambios.json).
 * Si existe un archivo heredado extreme-change-ledger.json y aún no existe historial_cambios.json,
 * migra las entradas preservando su trazabilidad.
 */
function getHistorialCambios() {
  const targetPath = getFilePath(HISTORIAL_CAMBIOS_FILE);
  if (!fs.existsSync(targetPath)) {
    const legacyPath = getFilePath(LEGACY_LEDGER_FILE);
    if (fs.existsSync(legacyPath)) {
      const legacy = readJson(LEGACY_LEDGER_FILE, []);
      if (Array.isArray(legacy) && legacy.length > 0) {
        const migrated = legacy.map((item) => ({
          id: item.id || `chg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          timestamp: item.timestamp || new Date().toISOString(),
          category: item.category || 'SISTEMA',
          label: item.label || 'Cambio registrado',
          previousValue: String(item.previousValue ?? 'Predeterminado'),
          newValue: String(item.newValue ?? 'Optimizado'),
          commandOrApi: item.commandOrApi || 'Windows Registry / PowerCfg CLI',
          reversionState: item.reversionState || (item.category === 'RESTAURACIÓN TOTAL' ? 'REVERTIDO' : 'ACTIVO'),
          revertedAt: item.revertedAt || null,
          changeKey: item.changeKey || null,
        }));
        writeJson(HISTORIAL_CAMBIOS_FILE, migrated);
        return migrated;
      }
    }
    return [];
  }
  const data = readJson(HISTORIAL_CAMBIOS_FILE, []);
  return Array.isArray(data) ? data : [];
}

/**
 * Calcula contadores reales de cambios aplicados, activos y revertidos.
 */
function getChangeCounts(customList = null) {
  const list = Array.isArray(customList) ? customList : getHistorialCambios();
  let appliedCount = 0;
  let activeCount = 0;
  let revertedCount = 0;

  for (const entry of list) {
    if (entry.category === 'RESTAURACIÓN TOTAL') continue;
    if (entry.reversionState === 'OMITIDO_SIN_ADMIN') continue;
    appliedCount += 1;
    if (entry.reversionState === 'REVERTIDO') {
      revertedCount += 1;
    } else if (entry.reversionState === 'ACTIVO') {
      activeCount += 1;
    }
  }

  return {
    appliedCount,
    activeCount,
    revertedCount,
    totalRecords: list.length,
  };
}

/**
 * Sincroniza los contadores en estado_actual.json si ya existe o se actualiza.
 */
function syncCountsInEstadoActual(list) {
  const estadoPath = getFilePath(ESTADO_ACTUAL_FILE);
  if (!fs.existsSync(estadoPath)) return;
  const current = readJson(ESTADO_ACTUAL_FILE, {});
  const counts = getChangeCounts(list);
  writeJson(ESTADO_ACTUAL_FILE, {
    ...current,
    appliedChangesCount: counts.appliedCount,
    activeChangesCount: counts.activeCount,
    revertedChangesCount: counts.revertedCount,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Registra atómicamente un cambio concreto en historial_cambios.json.
 */
function recordSystemChange({
  category,
  label,
  previousValue,
  newValue,
  commandOrApi,
  reversionState = 'ACTIVO',
  changeKey = null,
}) {
  const list = getHistorialCambios();
  const entry = {
    id: `chg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    category: String(category || 'SISTEMA'),
    label: String(label || 'Ajuste del sistema'),
    previousValue: String(previousValue ?? 'Predeterminado'),
    newValue: String(newValue ?? 'Optimizado'),
    commandOrApi: String(commandOrApi || 'Windows API / PowerShell'),
    reversionState, // 'ACTIVO' | 'REVERTIDO' | 'NO_REVERSIBLE' | 'OMITIDO_SIN_ADMIN'
    revertedAt: reversionState === 'REVERTIDO' ? new Date().toISOString() : null,
    changeKey,
  };
  list.unshift(entry);
  const trimmed = list.slice(0, 500);
  writeJson(HISTORIAL_CAMBIOS_FILE, trimmed);
  syncCountsInEstadoActual(trimmed);
  return entry;
}

/**
 * Marca como REVERTIDO todos los cambios activos que cumplan el predicado indicado
 * (o todos los cambios activos si no se pasa predicado).
 */
function markChangesReverted(predicate = null) {
  const list = getHistorialCambios();
  const nowIso = new Date().toISOString();
  let newlyReverted = 0;

  const updated = list.map((entry) => {
    if (entry.reversionState !== 'ACTIVO') return entry;
    const matches = typeof predicate === 'function' ? predicate(entry) : true;
    if (!matches) return entry;
    newlyReverted += 1;
    return {
      ...entry,
      reversionState: 'REVERTIDO',
      revertedAt: nowIso,
    };
  });

  if (newlyReverted > 0) {
    writeJson(HISTORIAL_CAMBIOS_FILE, updated);
    syncCountsInEstadoActual(updated);
  }
  return { newlyReverted, counts: getChangeCounts(updated) };
}

function logAction({ module, title, details, bytesFreed = 0, processesClosed = 0, reversible = false, meta = {} }) {
  const history = getHistory();
  const entry = {
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    module,
    title,
    details,
    bytesFreed,
    processesClosed,
    reversible,
    meta,
  };
  history.unshift(entry);
  writeJson(HISTORY_FILE, history.slice(0, 300));

  if (bytesFreed > 0 || processesClosed > 0 || module === 'TURBO' || module === 'MODO EXTREMO 100%') {
    const stats = getStats();
    stats.totalBytesFreed += Math.max(0, Number(bytesFreed) || 0);
    stats.totalProcessesClosed += Math.max(0, Number(processesClosed) || 0);
    if (module === 'TURBO' || module === 'MODO EXTREMO 100%') {
      stats.turboRuns += 1;
      stats.lastTurboAt = entry.timestamp;
    }
    writeJson(STATS_FILE, stats);
  }

  return entry;
}

function getStats() {
  return readJson(STATS_FILE, DEFAULT_STATS);
}

function getSnapshots() {
  return { ...DEFAULT_SNAPSHOTS, ...readJson(SNAPSHOTS_FILE, DEFAULT_SNAPSHOTS) };
}

function updateSnapshots(partial) {
  const current = getSnapshots();
  const updated = { ...current, ...partial };
  writeJson(SNAPSHOTS_FILE, updated);
  return updated;
}

/**
 * Revierte todos los cambios de configuración aplicados por Modo TURBO,
 * Game Mode Ultra, FPS Booster y Gestor de Arranque.
 */
async function restoreAllSystemChanges({ skipStatusUpdate = false } = {}) {
  const snap = getSnapshots();
  const restoredItems = [];

  // 1. Restaurar plan de energía original
  if (snap.originalPowerPlanGuid && snap.turboPowerApplied) {
    const res = await runCommand('powercfg', ['/setactive', snap.originalPowerPlanGuid]);
    if (res.ok) {
      restoredItems.push('Plan de energía original de Windows restaurado');
      markChangesReverted((e) => e.category === 'ENERGÍA');
    }
    snap.originalPowerPlanGuid = null;
    snap.turboPowerApplied = false;
  }

  // 2. Restaurar efectos visuales de Windows
  if (snap.turboVisualApplied) {
    const fxVal = snap.originalVisualFXSetting !== null ? snap.originalVisualFXSetting : 0;
    await runPowerShell(`
      Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects' -Name 'VisualFXSetting' -Value ${fxVal} -Type DWord -Force
      Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -Name 'MinAnimate' -Value '1' -Force
    `);
    restoredItems.push('Efectos visuales y animaciones de Windows restaurados');
    snap.originalVisualFXSetting = null;
    snap.turboVisualApplied = false;
  }

  // 3. Restaurar prioridad normal a procesos en segundo plano reducidos en Game Mode
  if (Array.isArray(snap.loweredProcesses) && snap.loweredProcesses.length > 0) {
    const pids = snap.loweredProcesses.map((p) => Number(p.pid)).filter(Boolean);
    if (pids.length > 0) {
      await runPowerShell(`
        $pids = @(${pids.join(',')})
        foreach ($id in $pids) {
          try {
            $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
            if ($proc) { $proc.PriorityClass = 'Normal' }
          } catch {}
        }
      `);
      restoredItems.push(`Prioridad normal devuelta a ${pids.length} procesos en segundo plano`);
    }
    snap.loweredProcesses = [];
  }

  // 4. Restaurar notificaciones de Windows si fueron silenciadas por Game Mode
  if (snap.originalNotificationsDisabled !== null) {
    const toastEnabled = snap.originalNotificationsDisabled ? 0 : 1;
    await runPowerShell(`
      $p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications'
      if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
      Set-ItemProperty -Path $p -Name 'ToastEnabled' -Value ${toastEnabled} -Type DWord -Force
    `);
    restoredItems.push('Configuración de notificaciones de Windows restaurada');
    snap.originalNotificationsDisabled = null;
  }

  // 5. Restaurar GameDVR / Game Mode si fueron modificados
  if (snap.originalGameModeAuto !== null) {
    await runPowerShell(`
      $p = 'HKCU:\\Software\\Microsoft\\GameBar'
      if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
      Set-ItemProperty -Path $p -Name 'AutoGameModeEnabled' -Value ${snap.originalGameModeAuto} -Type DWord -Force
    `);
    snap.originalGameModeAuto = null;
  }
  if (snap.originalGameDvrEnabled !== null) {
    await runPowerShell(`
      $p = 'HKCU:\\System\\GameConfigStore'
      if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
      Set-ItemProperty -Path $p -Name 'GameDVR_Enabled' -Value ${snap.originalGameDvrEnabled} -Type DWord -Force
    `);
    snap.originalGameDvrEnabled = null;
  }

  // 6. Restaurar elementos de inicio de Windows modificados desde la app
  if (Array.isArray(snap.toggledStartupItems) && snap.toggledStartupItems.length > 0) {
    const startupService = require('./startupProcessService');
    for (const item of snap.toggledStartupItems) {
      try {
        await startupService.setStartupItemState(item, item.previousEnabled, true);
      } catch {
        // continuar con el resto
      }
    }
    restoredItems.push(`${snap.toggledStartupItems.length} programa(s) de inicio devueltos a su estado original`);
    snap.toggledStartupItems = [];
  }

  snap.gameModeActive = false;
  snap.activeGameInfo = null;
  writeJson(SNAPSHOTS_FILE, snap);

  const summary = restoredItems.length > 0
    ? restoredItems.join(' • ')
    : 'No había cambios pendientes por revertir; la configuración ya está en su estado original.';

  logAction({
    module: 'RESTAURACIÓN',
    title: 'Restauración completa de configuraciones',
    details: summary,
    reversible: false,
  });

  if (!skipStatusUpdate) {
    try {
      const systemStatusService = require('./systemStatusService');
      await systemStatusService.recordRestoration();
    } catch (statusErr) {
      // Si se corre en test aislado sin Electron activo o similar, no interrumpir
    }
  }

  return {
    ok: true,
    restoredCount: restoredItems.length,
    restoredItems,
    message: summary,
  };
}

module.exports = {
  getHistory,
  getHistorialCambios,
  getChangeCounts,
  recordSystemChange,
  markChangesReverted,
  logAction,
  getStats,
  getSnapshots,
  updateSnapshots,
  restoreAllSystemChanges,
};
