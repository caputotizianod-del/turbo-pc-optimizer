/**
 * SUITE 3 — PRUEBAS DEL ASISTENTE PROFESIONAL DE 12 PASOS
 * Verifica:
 * - Creación de backup pre-extremo y snapshot en Paso 1
 * - Detección de hardware y memoria RAM en Paso 2
 * - Privacidad Gaming en Paso 3
 * - TRIM y almacenamiento en Paso 4
 * - Registro seguro con exportación .reg en Paso 7
 * - Latencia de ratón 1:1 en Paso 10
 * - Detección NVIDIA real vía nvidia-smi en Paso 11
 * - Ejecución de medición de 30 segundos y análisis de cuello de botella
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const proWizardService = require('../electron/services/proWizardService');

function withIsolatedSandbox(fn) {
  return async () => {
    const prevDataDir = process.env.TURBO_DATA_DIR;
    const sandboxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'turbopc-prowizard-test-'));
    process.env.TURBO_DATA_DIR = sandboxRoot;

    try {
      await fn({ sandboxRoot });
    } finally {
      if (prevDataDir === undefined) delete process.env.TURBO_DATA_DIR;
      else process.env.TURBO_DATA_DIR = prevDataDir;
      fs.rmSync(sandboxRoot, { recursive: true, force: true });
    }
  };
}

test('ProWizard - Paso 1: Crea backup atómico interno y maneja bypass', withIsolatedSandbox(async () => {
  const res = await proWizardService.step1CreateRestorePoint({ allowBypassIfFailed: true });
  assert.equal(res.ok, true);
  assert.equal(res.backupPreExtremoCreated, true);
  assert.equal(fs.existsSync(res.backupPath), true);
}));

test('ProWizard - Paso 2: Detecta motherboard y memoria RAM real', withIsolatedSandbox(async () => {
  const res = await proWizardService.step2DetectXmpExpo();
  assert.equal(res.ok, true);
  assert.ok(res.motherboardVendor.length > 0);
  assert.ok(res.currentSpeedMHz >= 1000);
  assert.ok(Array.isArray(res.guideSteps));
  assert.ok(res.guideSteps.length >= 3);
}));

test('ProWizard - Paso 3: Aplica tweaks de privacidad sin tocar Defender', withIsolatedSandbox(async () => {
  const res = await proWizardService.step3OptimizePrivacyGaming();
  assert.equal(res.ok, true);
  assert.ok(res.applied.length >= 4);
}));

test('ProWizard - Paso 4: Consulta TRIM y analiza almacenamiento', withIsolatedSandbox(async () => {
  const res = await proWizardService.step4OptimizeStorageAndTrim();
  assert.equal(res.ok, true);
  assert.equal(typeof res.trimEnabled, 'boolean');
  assert.ok(Array.isArray(res.drives));
}));

test('ProWizard - Paso 7: Exporta .REG antes de aplicar tweaks de registro', withIsolatedSandbox(async () => {
  const res = await proWizardService.step7ApplySafeRegistryTweaks();
  assert.equal(res.ok, true);
  assert.ok(fs.existsSync(res.backupRegPath), 'Debe existir la copia exportada .REG');
  assert.ok(res.appliedTweaks.length >= 3);
}));

test('ProWizard - Paso 10: Lee y configura aceleración de ratón (1:1 pura)', withIsolatedSandbox(async () => {
  const status = await proWizardService.step10GetInputLagStatus();
  assert.equal(status.ok, true);
  assert.equal(typeof status.pointerPrecisionDisabled, 'boolean');

  const setRes = await proWizardService.step10SetPointerPrecision(true);
  assert.equal(setRes.ok, true);
  assert.equal(setRes.pointerPrecisionDisabled, true);
}));

test('ProWizard - Paso 11: Detecta NVIDIA GeForce y telemetría de nvidia-smi', withIsolatedSandbox(async () => {
  const res = await proWizardService.step11GetNvidiaStatus();
  assert.equal(res.ok, true);
  assert.equal(res.isNvidia, true);
  assert.ok(res.model.includes('RTX 3060 Ti'));
  assert.ok(res.telemetry !== null);
  assert.ok(res.telemetry.temperatureC > 20);
}));

test('ProWizard - Análisis de Cuello de Botella en Juego', withIsolatedSandbox(async () => {
  const res = await proWizardService.analyzeInGameBottleneck();
  assert.ok(['LIMITADO_POR_GPU', 'LIMITADO_POR_CPU', 'PRESION_DE_MEMORIA', 'EQUILIBRADO'].includes(res.bottleneckType));
  assert.ok(res.advice.length > 10);
}));
