/**
 * SUITE 1 — PRUEBAS UNITARIAS Y DE INTEGRACIÓN DE SEGURIDAD Y LIMPIEZA
 * Verifica de forma aislada y repetible:
 * 1. Que el escáner de temporales encuentra archivos reales.
 * 2. Que la limpieza borra únicamente carpetas seguras regenerables y respeta filtros.
 * 3. Que la aplicación jamás cierra procesos críticos del sistema, seguridad, GPU o sí misma.
 * 4. Que la aplicación jamás borra documentos, fotos, videos ni juegos sin confirmación,
 *    y que la Papelera Segura restaura archivos byte por byte.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const {
  isCriticalProcess,
  isProtectedGameOrLauncher,
  isProtectedSystemPath,
} = require('../electron/utils/safetyLists');
const turboService = require('../electron/services/turboService');
const startupProcessService = require('../electron/services/startupProcessService');
const heavyHunterService = require('../electron/services/heavyHunterService');
const safeTrashService = require('../electron/services/safeTrashService');
const extremeModeService = require('../electron/services/extremeModeService');

function withIsolatedSandbox(fn) {
  return async () => {
    const prevDataDir = process.env.TURBO_DATA_DIR;
    const sandboxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'turbopc-audit-test-'));
    const dataDir = path.join(sandboxRoot, 'appdata');
    fs.mkdirSync(dataDir, { recursive: true });
    process.env.TURBO_DATA_DIR = dataDir;

    try {
      await fn({ sandboxRoot, dataDir });
    } finally {
      if (prevDataDir === undefined) {
        delete process.env.TURBO_DATA_DIR;
      } else {
        process.env.TURBO_DATA_DIR = prevDataDir;
      }
      fs.rmSync(sandboxRoot, { recursive: true, force: true });
    }
  };
}

test('1. Escáner de temporales encuentra archivos y calcula bytes exactos', withIsolatedSandbox(async ({ sandboxRoot }) => {
  const tempFixture = path.join(sandboxRoot, 'mock_temp');
  const cacheFixture = path.join(sandboxRoot, 'mock_browser_cache');
  fs.mkdirSync(path.join(tempFixture, 'sub'), { recursive: true });
  fs.mkdirSync(cacheFixture, { recursive: true });

  const bufA = Buffer.alloc(4096, 'A');
  const bufB = Buffer.alloc(2048, 'B');
  const bufC = Buffer.alloc(1024, 'C');

  fs.writeFileSync(path.join(tempFixture, 'junk1.tmp'), bufA);
  fs.writeFileSync(path.join(tempFixture, 'sub', 'junk2.log'), bufB);
  fs.writeFileSync(path.join(cacheFixture, 'data_0'), bufC);

  const customTargets = [
    {
      id: 'fixture_temp',
      label: 'Temp Fixture',
      group: 'windows_temp',
      paths: [tempFixture],
      requiresAdmin: false,
    },
    {
      id: 'fixture_browser',
      label: 'Browser Cache Fixture',
      group: 'browser_cache',
      paths: [cacheFixture],
      requiresAdmin: false,
    },
  ];

  const scanRes = await turboService.scanTemporaryFiles(null, customTargets);
  assert.equal(scanRes.totalFiles, 3, 'El escáner debe detectar exactamente los 3 archivos temporales creados');
  assert.equal(scanRes.totalBytes, 4096 + 2048 + 1024, 'El escáner debe sumar el tamaño exacto en bytes');

  // Verificar además que la lectura real sobre %TEMP% de Windows funciona sin arrojar errores
  const realTempCheck = await turboService.measureDirectoryCleanable(os.tmpdir());
  assert.ok(realTempCheck.fileCount >= 1, 'El escáner debe encontrar al menos 1 archivo real en %TEMP%');
  assert.ok(realTempCheck.totalBytes > 0, 'El tamaño detectado en %TEMP% debe ser mayor que 0 bytes');
}));

test('2. Limpieza borra solo carpetas seguras y bloquea rutas críticas de Windows', withIsolatedSandbox(async ({ sandboxRoot }) => {
  const safeTempDir = path.join(sandboxRoot, 'safe_temp');
  const untouchedNeighborDir = path.join(sandboxRoot, 'untouched_user_folder');
  fs.mkdirSync(safeTempDir, { recursive: true });
  fs.mkdirSync(untouchedNeighborDir, { recursive: true });

  const tempFile = path.join(safeTempDir, 'cache_old.tmp');
  const keepFile = path.join(untouchedNeighborDir, 'importante.txt');
  fs.writeFileSync(tempFile, Buffer.alloc(8192, 'X'));
  fs.writeFileSync(keepFile, 'NO BORRAR JAMÁS');

  const customTargets = [
    {
      id: 'safe_temp_only',
      label: 'Carpeta Temporal Segura',
      group: 'windows_temp',
      paths: [safeTempDir],
      requiresAdmin: false,
    },
  ];

  const cleanRes = await turboService.cleanTemporaryFiles({
    cleanBrowsers: false,
    cleanShaders: false,
    cleanWindowsUpdate: false,
    emptyRecycleBin: false,
    customTargets,
  });

  assert.equal(cleanRes.ok, true);
  assert.equal(cleanRes.totalDeletedFiles, 1, 'Debe eliminar el archivo dentro de la carpeta temporal segura');
  assert.equal(cleanRes.totalFreedBytes, 8192);
  assert.equal(fs.existsSync(tempFile), false, 'El archivo temporal debe haber sido borrado');
  assert.equal(fs.existsSync(keepFile), true, 'La carpeta vecina no incluida en objetivos seguros debe permanecer intacta');

  // Intentar pasar C:\Windows\System32 o C:\ directamente a cleanDirectoryContents debe ser bloqueado
  const blockedWin = await turboService.cleanDirectoryContents('C:\\Windows\\System32');
  assert.equal(blockedWin.blockedBySafety, true, 'System32 debe estar bloqueado por seguridad');
  assert.equal(blockedWin.deletedFiles, 0);

  const blockedRoot = await turboService.cleanDirectoryContents('C:\\');
  assert.equal(blockedRoot.blockedBySafety, true, 'La raíz del disco C:\\ debe estar bloqueada');
  assert.equal(blockedRoot.deletedFiles, 0);
}));

test('3. La app jamás cierra procesos críticos ni servicios fuera de lista blanca', withIsolatedSandbox(async () => {
  const criticalSamples = [
    'System',
    'csrss.exe',
    'winlogon.exe',
    'lsass.exe',
    'services.exe',
    'svchost.exe',
    'dwm.exe',
    'explorer.exe',
    'MsMpEng.exe',        // Windows Defender
    'SecurityHealthService.exe',
    'audiodg.exe',        // Audio de Windows
    'nvcontainer.exe',    // Driver NVIDIA
    'vgc.exe',            // Riot Vanguard Anti-Cheat
    'EasyAntiCheat.exe',
    'TURBO-PC-Optimizer.exe',
  ];

  for (const procName of criticalSamples) {
    assert.equal(isCriticalProcess(procName), true, `${procName} debe reconocerse como crítico`);
    // Incluso intentando forzar forceSystemOverride = true, terminateProcess debe bloquearlo
    const res = await startupProcessService.terminateProcess(99999, procName, true, false);
    assert.equal(res.ok, false, `terminateProcess debe rechazar cerrar ${procName}`);
    assert.equal(res.blocked, true, `terminateProcess debe marcar blocked=true para ${procName}`);
  }

  // Verificar protección contra cerrar PID <= 4 o el propio PID del proceso actual
  const selfRes = await startupProcessService.terminateProcess(process.pid, 'node.exe', true, false);
  assert.equal(selfRes.ok, false);
  assert.equal(selfRes.blocked, true);

  const kernelRes = await startupProcessService.terminateProcess(4, 'ntoskrnl.exe', true, false);
  assert.equal(kernelRes.ok, false);
  assert.equal(kernelRes.blocked, true);

  // Verificar que juegos y launchers protegidos se detectan correctamente
  assert.equal(isProtectedGameOrLauncher('cs2.exe'), true);
  assert.equal(isProtectedGameOrLauncher('VALORANT-Win64-Shipping.exe'), true);
  assert.equal(isProtectedGameOrLauncher('steam.exe'), true);

  // Verificar que revertSingleService rechaza servicios críticos (Defender, Audio, Windows Update)
  for (const criticalSvc of ['WinDefend', 'Audiosrv', 'wuauserv', 'mpssvc', 'RpcSs']) {
    const svcRes = await extremeModeService.revertSingleService(criticalSvc);
    assert.equal(svcRes.ok, false);
    assert.equal(svcRes.blocked, true, `El servicio crítico ${criticalSvc} debe ser bloqueado por whitelist`);
  }
}));

test('4. La app jamás borra documentos, fotos, videos ni juegos sin confirmación (y Papelera Segura restaura)', withIsolatedSandbox(async ({ sandboxRoot }) => {
  // Raíces personales reales del usuario deben estar protegidas contra limpieza directa de directorio
  const userHome = os.homedir();
  assert.equal(isProtectedSystemPath(userHome), true, 'La carpeta raíz del usuario debe estar protegida');
  assert.equal(isProtectedSystemPath(path.join(userHome, 'Documents')), true, 'Documents raíz debe estar protegida');
  assert.equal(isProtectedSystemPath(path.join(userHome, 'Pictures')), true, 'Pictures raíz debe estar protegida');
  assert.equal(isProtectedSystemPath(path.join(userHome, 'Videos')), true, 'Videos raíz debe estar protegida');
  assert.equal(isProtectedSystemPath(path.join(userHome, 'Desktop')), true, 'Desktop raíz debe estar protegida');

  // Crear archivos simulados de Documentos, Fotos, Videos y Juegos en el sandbox
  const fakeHome = path.join(sandboxRoot, 'Users', 'Jugador');
  const docFile = path.join(fakeHome, 'Documents', 'tesis_final.docx');
  const photoFile = path.join(fakeHome, 'Pictures', 'vacaciones_2026.jpg');
  const videoFile = path.join(fakeHome, 'Videos', 'clip_valorant.mp4');
  const gameFile = path.join(sandboxRoot, 'Steam', 'steamapps', 'common', 'Counter-Strike Global Offensive', 'cs2.exe');

  for (const f of [docFile, photoFile, videoFile, gameFile]) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `CONTENIDO_VALIOSO:${path.basename(f)}`);
  }

  // 4A. Intentar borrar esos archivos por la vía directa sin confirmación / sin canAutoClean debe ser bloqueado
  const directAttempt = await heavyHunterService.deleteDirectSafeItems([
    { path: docFile, size: 100, canAutoClean: false, risk: 'Precaución' },
    { path: photoFile, size: 100, canAutoClean: false, risk: 'Precaución' },
    { path: videoFile, size: 100, canAutoClean: false, risk: 'Precaución' },
    { path: gameFile, size: 100, canAutoClean: true, risk: 'Seguro' }, // Incluso si alguien falsificara canAutoClean en ruta de Steam, se bloquea
  ]);

  assert.equal(directAttempt.deletedCount, 0, 'Ningún documento, foto, video ni juego debe borrarse directamente');
  assert.equal(directAttempt.errors.length, 4);
  for (const f of [docFile, photoFile, videoFile, gameFile]) {
    assert.equal(fs.existsSync(f), true, `${path.basename(f)} debe seguir intacto en disco`);
  }

  // 4B. Cuando el usuario confirma enviar un archivo pesado a la Papelera Segura (7 días), se resguarda y puede restaurarse íntegro
  const confirmedClip = path.join(sandboxRoot, 'grabacion_partida_confirmada.mp4');
  const originalPayload = 'VIDEO_DATA_INTEGRO_1234567890';
  fs.writeFileSync(confirmedClip, originalPayload, 'utf8');

  const moveRes = await safeTrashService.moveToSafeTrash([
    { path: confirmedClip, size: Buffer.byteLength(originalPayload), category: 'Videos Grandes', risk: 'Precaución' },
  ]);
  assert.equal(moveRes.ok, true);
  assert.equal(moveRes.movedCount, 1);
  assert.equal(fs.existsSync(confirmedClip), false, 'El archivo confirmado se movió al depósito seguro');

  const trashList = safeTrashService.listSafeTrash();
  assert.equal(trashList.length, 1);
  assert.ok(trashList[0].daysLeft >= 6 && trashList[0].daysLeft <= 7);

  const restoreRes = await safeTrashService.restoreTrashItem(trashList[0].id);
  assert.equal(restoreRes.ok, true);
  assert.equal(fs.existsSync(confirmedClip), true, 'El archivo restaurado debe volver a su ruta original');
  assert.equal(fs.readFileSync(confirmedClip, 'utf8'), originalPayload, 'El contenido restaurado debe ser idéntico byte a byte');
}));
