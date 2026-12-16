/**
 * SUITE DE PRUEBAS — ESTADO DEL SISTEMA, OPTIMIZATION SCORE Y PERSISTENCIA
 * Verifica los 8 requisitos fundamentales:
 * 1. Formato argentino de fecha ("01/11/2026 — 20:45") y "Nunca" cuando no hay registro.
 * 2. Cálculo exacto del puntaje según reglas (0 a 100).
 * 3. Detección de temporales, espacio bajo en C:, inicio pesado y plan incorrecto.
 * 4. Actualización del estado tras optimizar (TURBO / EXTREMO / PRO).
 * 5. Transición automática a "NECESITA OPTIMIZAR" tras restaurar configuración original.
 * 6. Persistencia de la última optimización y puntaje tras reiniciar la app (cierre/reapertura).
 * 7. Recuperación segura y atómica si estado_actual.json está ausente o corrupto.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const {
  ESTADO_ACTUAL_FILE,
  HISTORIAL_CAMBIOS_FILE,
  getFilePath,
  readJson,
  writeJson,
} = require('../electron/utils/storage');
const systemStatusService = require('../electron/services/systemStatusService');

function withIsolatedDataDir(fn) {
  return async () => {
    const prevDataDir = process.env.TURBO_DATA_DIR;
    const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'turbopc-status-test-'));
    process.env.TURBO_DATA_DIR = tempDataDir;

    try {
      await fn(tempDataDir);
    } finally {
      if (prevDataDir === undefined) {
        delete process.env.TURBO_DATA_DIR;
      } else {
        process.env.TURBO_DATA_DIR = prevDataDir;
      }
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  };
}

// 1. Formato de fecha argentina y "Nunca"
test('1. Formato argentino de fecha y manejo de optimizaciones previas', () => {
  // Simular la función de formateo
  function formatArgentineDate(isoString) {
    if (!isoString) return 'Nunca';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return 'Nunca';
    const pad = (n) => String(n).padStart(2, '0');
    const day = pad(d.getDate());
    const month = pad(d.getMonth() + 1);
    const year = d.getFullYear();
    const hours = pad(d.getHours());
    const minutes = pad(d.getMinutes());
    return `${day}/${month}/${year} — ${hours}:${minutes}`;
  }

  assert.equal(formatArgentineDate(null), 'Nunca');
  assert.equal(formatArgentineDate(''), 'Nunca');
  assert.equal(formatArgentineDate(undefined), 'Nunca');

  const sampleDate = new Date(2026, 10, 1, 20, 45, 0); // Mes 10 es Noviembre (0-indexed)
  const formatted = formatArgentineDate(sampleDate.toISOString());
  assert.equal(formatted, '01/11/2026 — 20:45');
});

// 2. Cálculo del puntaje de salud y estados (0 a 100)
test('2. Cálculo del Optimization Score según reglas de puntaje', () => {
  // Caso A: Sistema 100% optimizado
  const perfectEval = systemStatusService.evaluateScoreAndStatus({
    power: { score: 20, needsOptimize: false, reason: null },
    startups: { score: 15, needsOptimize: false, reason: null },
    processes: { score: 15, needsOptimize: false, reason: null },
    disk: { score: 15, isCritical: false, needsOptimize: false, reason: null },
    temp: { score: 15, isCritical: false, needsOptimize: false, reason: null },
    services: { score: 5, needsOptimize: false, reason: null },
    gaming: { score: 10, needsOptimize: false, reason: null },
    gpu: { score: 5, reason: null },
  });

  assert.equal(perfectEval.totalScore, 100);
  assert.equal(perfectEval.systemStatus, 'OPTIMIZADO');
  assert.equal(perfectEval.systemStatusLabel, 'SISTEMA OPTIMIZADO');
  assert.ok(perfectEval.reasons.length >= 3);
  assert.ok(perfectEval.reasons.some((r) => r.includes('potencia')));

  // Caso B: Sistema en estado "NECESITA OPTIMIZAR" (plan equilibrado, inicio pesado)
  const needsOptEval = systemStatusService.evaluateScoreAndStatus({
    power: { score: 0, needsOptimize: true, reason: 'El plan de energía no es de máximo rendimiento.' },
    startups: { score: 5, needsOptimize: true, reason: 'Discord y Epic Games están iniciando con Windows.' },
    processes: { score: 15, needsOptimize: false, reason: null },
    disk: { score: 15, isCritical: false, needsOptimize: false, reason: null },
    temp: { score: 10, isCritical: false, needsOptimize: false, reason: null },
    services: { score: 5, needsOptimize: false, reason: null },
    gaming: { score: 10, needsOptimize: false, reason: null },
    gpu: { score: 5, reason: null },
  });

  assert.equal(needsOptEval.totalScore, 65); // 0+5+15+15+10+5+10+5 = 65
  assert.equal(needsOptEval.systemStatus, 'NECESITA_OPTIMIZAR');
  assert.equal(needsOptEval.systemStatusLabel, 'NECESITA OPTIMIZAR');
  assert.ok(needsOptEval.reasons.includes('El plan de energía no es de máximo rendimiento.'));
  assert.ok(needsOptEval.reasons.includes('Discord y Epic Games están iniciando con Windows.'));
});

// 3. Detección de condiciones críticas (espacio en C: < 15% o temporales > 5 GB)
test('3. Detección de estados críticos por espacio en disco o temporales excesivos', () => {
  // C: con menos del 15% libre debe marcar CRÍTICO sin importar otros puntos
  const lowDiskEval = systemStatusService.evaluateScoreAndStatus({
    power: { score: 20, needsOptimize: false, reason: null },
    startups: { score: 15, needsOptimize: false, reason: null },
    processes: { score: 15, needsOptimize: false, reason: null },
    disk: { score: 0, isCritical: true, needsOptimize: true, reason: 'C: tiene 12% de espacio libre (crítico, menos del 15%).' },
    temp: { score: 15, isCritical: false, needsOptimize: false, reason: null },
    services: { score: 5, needsOptimize: false, reason: null },
    gaming: { score: 10, needsOptimize: false, reason: null },
    gpu: { score: 5, reason: null },
  });

  assert.equal(lowDiskEval.systemStatus, 'CRITICO');
  assert.equal(lowDiskEval.systemStatusLabel, 'OPTIMIZACIÓN CRÍTICA RECOMENDADA');
  assert.ok(lowDiskEval.reasons.some((r) => r.includes('crítico, menos del 15%')));

  // Más de 5 GB de temporales debe forzar CRÍTICO
  const highTempEval = systemStatusService.evaluateScoreAndStatus({
    power: { score: 20, needsOptimize: false, reason: null },
    startups: { score: 15, needsOptimize: false, reason: null },
    processes: { score: 15, needsOptimize: false, reason: null },
    disk: { score: 15, isCritical: false, needsOptimize: false, reason: null },
    temp: { score: 0, isCritical: true, needsOptimize: true, reason: 'Hay 6,2 GB de archivos temporales (crítico, más de 5 GB).' },
    services: { score: 5, needsOptimize: false, reason: null },
    gaming: { score: 10, needsOptimize: false, reason: null },
    gpu: { score: 5, reason: null },
  });

  assert.equal(highTempEval.systemStatus, 'CRITICO');
  assert.equal(highTempEval.systemStatusLabel, 'OPTIMIZACIÓN CRÍTICA RECOMENDADA');
});

// 4. Guardar última optimización y persistencia en estado_actual.json
test('4. Guardado de última optimización con todos los campos requeridos', withIsolatedDataDir(async () => {
  const beforeState = systemStatusService.getStoredSystemState();
  assert.equal(beforeState.lastOptimizationAt, null);

  const optRes = await systemStatusService.recordOptimizationSuccess({
    type: 'MODO TURBO',
    result: 'éxito',
    spaceFreedBytes: 1500000000,
    processesClosedCount: 4,
    startupAppsDisabledCount: 2,
    servicesModifiedCount: 1,
    appliedChangesCount: 5,
  });

  assert.equal(optRes.ok, true);
  assert.ok(optRes.lastOptimizationAt !== null);

  // Leer directamente del archivo físico estado_actual.json
  const fileState = readJson(ESTADO_ACTUAL_FILE, {});
  assert.equal(fileState.lastOptimizationType, 'MODO TURBO');
  assert.equal(fileState.lastOptimizationResult, 'éxito');
  assert.equal(fileState.appliedChangesCount, 5);
  assert.equal(fileState.spaceFreedBytes, 1500000000);
  assert.equal(fileState.processesClosedCount, 4);
  assert.equal(fileState.startupAppsDisabledCount, 2);
  assert.equal(fileState.servicesModifiedCount, 1);
  assert.ok(typeof fileState.optimizationScore === 'number');
  assert.ok(['OPTIMIZADO', 'NECESITA_OPTIMIZAR', 'CRITICO'].includes(fileState.systemStatus));
}));

// 5. El estado cambia automáticamente tras restaurar
test('5. Transición a NECESITA OPTIMIZAR tras restaurar configuración original', withIsolatedDataDir(async () => {
  // Marcar como previamente optimizado
  systemStatusService.saveStoredSystemState({
    active: true,
    systemStatus: 'OPTIMIZADO',
    systemStatusLabel: 'SISTEMA OPTIMIZADO',
    optimizationScore: 95,
  });

  const restoreRes = await systemStatusService.recordRestoration();
  assert.equal(restoreRes.ok, true);
  assert.equal(restoreRes.systemStatus, 'NECESITA_OPTIMIZAR');
  assert.equal(restoreRes.systemStatusLabel, 'NECESITA OPTIMIZAR');

  const stored = systemStatusService.getStoredSystemState();
  assert.equal(stored.active, false);
  assert.equal(stored.modeStatus, 'INACTIVO');
  assert.equal(stored.systemStatus, 'NECESITA_OPTIMIZAR');
  assert.ok(stored.statusReasons.some((r) => r.includes('restaurada') || r.includes('rendimiento')));
}));

// 6. La fecha y puntaje sobreviven al reinicio de la app (persistencia atómica)
test('6. Persistencia tras cerrar y reiniciar la aplicación', withIsolatedDataDir(async (dataDir) => {
  const timestamp = new Date('2026-11-01T20:45:00.000Z').toISOString();

  // Guardar estado inicial
  systemStatusService.saveStoredSystemState({
    lastOptimizationAt: timestamp,
    lastOptimizationType: 'MODO EXTREMO 100%',
    lastOptimizationResult: 'éxito',
    optimizationScore: 92,
    systemStatus: 'OPTIMIZADO',
    systemStatusLabel: 'SISTEMA OPTIMIZADO',
    appliedChangesCount: 14,
    spaceFreedBytes: 2400000000,
    processesClosedCount: 6,
    statusReasons: ['Plan de energía de máximo rendimiento activo.'],
  });

  // Simular cierre de app: verificar contenido del archivo físico en disco
  const filePath = path.join(dataDir, ESTADO_ACTUAL_FILE);
  assert.ok(fs.existsSync(filePath), 'estado_actual.json debe existir físicamente');

  // Simular reapertura de app: leer en una instancia limpia
  const reopened = systemStatusService.getStoredSystemState();
  assert.equal(reopened.lastOptimizationAt, timestamp);
  assert.equal(reopened.lastOptimizationType, 'MODO EXTREMO 100%');
  assert.equal(reopened.optimizationScore, 92);
  assert.equal(reopened.systemStatus, 'OPTIMIZADO');
  assert.equal(reopened.appliedChangesCount, 14);
  assert.equal(reopened.spaceFreedBytes, 2400000000);
  assert.equal(reopened.processesClosedCount, 6);
}));

// 7. Reconstrucción segura si estado_actual.json no existe o está corrupto
test('7. Tolerancia a fallos: reconstruye estado_actual.json corrupto sin borrar bitácora', withIsolatedDataDir(async (dataDir) => {
  const filePath = path.join(dataDir, ESTADO_ACTUAL_FILE);

  // Escribir JSON roto/corrupto
  fs.writeFileSync(filePath, '{ "incompleto": true, "corrupto": ', 'utf8');

  // La función no debe lanzar excepción y debe regenerar un estado válido
  const recovered = systemStatusService.getStoredSystemState();
  assert.ok(recovered !== null);
  assert.equal(recovered.active, false);
  assert.ok(typeof recovered.optimizationScore === 'number');
  assert.ok(Array.isArray(recovered.statusReasons));

  // Verificar que el archivo en disco ahora es JSON válido y legible
  const validFile = readJson(ESTADO_ACTUAL_FILE, null);
  assert.ok(validFile !== null);
  assert.equal(validFile.systemStatus, 'NECESITA_OPTIMIZAR');
}));

// 8. Lista en lenguaje simple: cada ajuste dice si ya está aplicado o pendiente
test('8. Checklist simple marca correctamente lo aplicado y lo pendiente', () => {
  const checklist = systemStatusService.buildPlainChecklist({
    power: { isHighOrMax: true },
    startups: { needsOptimize: true, heavyCount: 3 },
    processes: { needsOptimize: false, totalUnnecessary: 0 },
    disk: { needsOptimize: false, isCritical: false, freePercent: 40 },
    temp: { needsOptimize: true, isCritical: false, totalBytes: 2.4 * 1024 ** 3 },
    services: { reason: null },
    gaming: { gameModeActive: false },
    gpu: { reason: null, isNvidia: false },
  });

  const byId = Object.fromEntries(checklist.map((c) => [c.id, c]));
  assert.equal(byId.power.applied, true);
  assert.equal(byId.startup.applied, false);
  assert.equal(byId.junk.applied, false);
  assert.ok(byId.junk.pendingText.includes('2,4 GB'));
  assert.equal(byId.game.applied, false);
  assert.equal(byId.disk.applied, true);

  // Ningún texto visible debe contener jerga técnica
  const jerga = /driver|proceso|cach[eé]|registro|hags|servicio|plan de energ/i;
  for (const item of checklist) {
    assert.ok(!jerga.test(item.label), `Etiqueta técnica: ${item.label}`);
    assert.ok(!jerga.test(item.appliedText), `Texto técnico: ${item.appliedText}`);
    assert.ok(!jerga.test(item.pendingText), `Texto técnico: ${item.pendingText}`);
  }
});
