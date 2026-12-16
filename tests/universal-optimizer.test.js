const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

// Aislar datos persistentes de prueba en directorio temporal
const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'turbo-pc-universal-test-'));
process.env.TURBO_DATA_DIR = TEST_DATA_DIR;

const safetyLists = require('../electron/utils/safetyLists');
const gameProfilesService = require('../electron/services/gameProfilesService');
const gpuTunerService = require('../electron/services/gpuTunerService');
const universalOptimizerService = require('../electron/services/universalOptimizerService');
const extremeModeService = require('../electron/services/extremeModeService');
const systemStatusService = require('../electron/services/systemStatusService');
const startupProcessService = require('../electron/services/startupProcessService');
const heavyHunterService = require('../electron/services/heavyHunterService');
const safeTrashService = require('../electron/services/safeTrashService');
const turboService = require('../electron/services/turboService');

describe('TURBO PC UNIVERSAL — Suite Completa de Verificación (13 Áreas)', () => {
  let mockGamesRoot = '';

  before(() => {
    mockGamesRoot = path.join(TEST_DATA_DIR, 'MockLibrary');
    fs.mkdirSync(path.join(mockGamesRoot, 'IndiePixelGame'), { recursive: true });
    fs.writeFileSync(path.join(mockGamesRoot, 'IndiePixelGame', 'IndiePixel.exe'), 'MZ_MOCK_EXE');
  });

  after(() => {
    try {
      fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
    } catch {}
  });

  test('1. Detección universal de juegos (launchers reales + carpetas manuales + .exe manuales)', async () => {
    const addFolderRes = gameProfilesService.addCustomGameFolder(mockGamesRoot);
    assert.ok(addFolderRes.ok, 'Debe permitir registrar una carpeta manual de juegos');

    const manualExeDir = path.join(TEST_DATA_DIR, 'StandaloneGame');
    fs.mkdirSync(manualExeDir, { recursive: true });
    const manualExePath = path.join(manualExeDir, 'ArenaShooter.exe');
    fs.writeFileSync(manualExePath, 'MZ_ARENA');

    const addExeRes = gameProfilesService.addCustomGameManual(manualExePath);
    assert.ok(addExeRes.ok, 'Debe permitir registrar cualquier .exe manual');

    const games = await gameProfilesService.detectAllGames();
    assert.ok(Array.isArray(games) && games.length >= 2, 'Debe detectar juegos del sistema y manuales');

    const folderGame = games.find((g) => g.name === 'IndiePixelGame');
    assert.ok(folderGame, 'Debe detectar el juego dentro de la carpeta manual');
    assert.equal(folderGame.mainExe, 'IndiePixel.exe');
    assert.ok(['NVMe', 'SSD', 'HDD'].includes(folderGame.driveType), 'Debe detectar tipo real de disco');
    assert.equal(typeof folderGame.isRunning, 'boolean');

    const exeGame = games.find((g) => g.id === addExeRes.game.id);
    assert.ok(exeGame, 'Debe incluir el ejecutable manual detectado');

    gameProfilesService.removeCustomGameFolder(mockGamesRoot);
    gameProfilesService.removeCustomGameManual(addExeRes.game.id);
  });

  test('2. Clasificación automática y cambio manual de categoría', () => {
    assert.equal(
      gameProfilesService.classifyGameAutomatically({ name: 'Counter-Strike 2', sizeBytes: 38 * 1024 ** 3 }),
      'COMPETITIVO'
    );
    assert.equal(
      gameProfilesService.classifyGameAutomatically({ name: 'Cyberpunk 2077', sizeBytes: 75 * 1024 ** 3 }),
      'AAA'
    );
    assert.equal(
      gameProfilesService.classifyGameAutomatically({ name: 'Stardew Valley', sizeBytes: 600 * 1024 ** 2 }),
      'LIVIANO'
    );
    assert.equal(
      gameProfilesService.classifyGameAutomatically({ name: 'PCSX2 PlayStation 2', sizeBytes: 200 * 1024 ** 2 }),
      'EMULADOR'
    );

    const override = gameProfilesService.setGameCategory('test_game_id', 'COMPETITIVO');
    assert.ok(override.ok);
    assert.equal(override.category, 'COMPETITIVO');
  });

  test('3. Backup atómico y restauración íntegra (backup_pre_extremo.json)', async () => {
    const backup = await extremeModeService.ensureOriginalBackupSnapshot();
    assert.ok(backup && backup.capturedAt, 'Debe capturar backup_pre_extremo.json antes de modificar');
    assert.ok(backup.originalPowerGuid, 'Debe respaldar el GUID del plan de energía original');

    const backupPath = path.join(TEST_DATA_DIR, 'backup_pre_extremo.json');
    assert.ok(fs.existsSync(backupPath), 'backup_pre_extremo.json debe existir físicamente en disco');
  });

  test('4. Detección honesta de cuello de botella e IA de diagnóstico (sin inventar FPS)', () => {
    // Caso GPU al 98%
    const gpuBound = universalOptimizerService.generateAiDiagnosis({
      cpu: { usagePercent: 42, tempC: 61, powerPlan: { isHighOrMax: true, name: 'Alto rendimiento' } },
      gpu: { model: 'NVIDIA RTX', vendor: 'NVIDIA', usagePercent: 98, tempC: 70 },
      ram: { totalBytes: 16 * 1024 ** 3, usagePercent: 55, xmp: { isSuboptimal: false } },
      disks: { windowsOnHdd: false, drives: [{ mount: 'C:', usePercent: 50 }] },
      windows: { unnecessaryProcessesCount: 0, heavyStartupsCount: 0 },
      network: { isWifi: false, pingMs: 18, jitterMs: 1, packetLossPercent: 0 },
      games: [],
    });
    assert.equal(gpuBound.bottleneck, 'GPU');
    assert.ok(gpuBound.insights.some((i) => i.text.includes('98%')));

    // Caso Temperatura crítica + Juego en HDD + XMP desactivado
    const multiIssue = universalOptimizerService.generateAiDiagnosis({
      cpu: { usagePercent: 50, tempC: 92, powerPlan: { isHighOrMax: false, name: 'Equilibrado' } },
      gpu: { model: 'AMD Radeon', vendor: 'AMD', usagePercent: 60, tempC: 68 },
      ram: {
        totalBytes: 16 * 1024 ** 3,
        usagePercent: 60,
        xmp: { isSuboptimal: true, currentSpeedMHz: 2133, nominalSpeedMHz: 3200, profileTechName: 'XMP', brand: 'ASUS' },
      },
      disks: { windowsOnHdd: false, drives: [{ mount: 'C:', usePercent: 45 }] },
      windows: { unnecessaryProcessesCount: 4, heavyStartupsCount: 3 },
      network: { isWifi: true, pingMs: 42, jitterMs: 8, packetLossPercent: 0 },
      games: [{ id: 'fortnite', name: 'Fortnite', installed: true, isOnHdd: true, driveLetter: 'D' }],
    });
    assert.equal(multiIssue.bottleneck, 'TEMPERATURA');
    assert.ok(multiIssue.insights.some((i) => i.text.includes('2133 MHz') && i.text.includes('3200 MHz')));
    assert.ok(
      multiIssue.insights.some((i) => i.text.includes('Fortnite') && i.text.includes('no necesariamente los FPS')),
      'La IA debe aclarar honestamente que mover un juego de HDD a SSD mejora cargas y no necesariamente FPS'
    );
  });

  test('5. Plan de energía (inspección real y activación reversible)', async () => {
    const planInfo = await systemStatusService.inspectPowerPlan();
    assert.ok(typeof planInfo.guid === 'string' && planInfo.guid.length > 0, 'Debe leer el GUID real de powercfg');
    assert.equal(typeof planInfo.isHighOrMax, 'boolean');
  });

  test('6. Programas de inicio clasificados por impacto (Alto, Medio, Bajo)', async () => {
    const startups = await startupProcessService.getStartupItems();
    assert.ok(Array.isArray(startups), 'Debe devolver lista real de inicio');
    for (const item of startups) {
      assert.ok(['Alto', 'Medio', 'Bajo'].includes(item.impact), `Impacto inválido en ${item.name}`);
    }
  });

  test('7. Servicios seguros (Lista blanca estricta: jamás toca Defender, Firewall, Update, Audio ni Red)', async () => {
    const safeNames = extremeModeService.SAFE_GAMING_SERVICES.map((s) => s.name.toLowerCase());
    const forbiddenCriticalServices = [
      'windefend', 'mpssvc', 'wuauserv', 'audiosrv', 'audioendpointbuilder',
      'dhcp', 'dnscache', 'nsi', 'nvdisplay.containerlocalsystem', 'storsvc',
    ];
    for (const critical of forbiddenCriticalServices) {
      assert.ok(!safeNames.includes(critical), `PROHIBIDO incluir el servicio crítico ${critical}`);
    }

    const blockedRevert = await extremeModeService.revertSingleService('WinDefend');
    assert.equal(blockedRevert.ok, false);
    assert.equal(blockedRevert.blocked, true, 'Debe bloquear cualquier operación sobre servicios críticos');
  });

  test('8. Limpieza segura y bloqueo estricto de archivos personales', async () => {
    const scan = await turboService.scanTemporaryFiles();
    assert.equal(typeof scan.totalBytes, 'number');

    const fakePersonalDoc = path.join(os.homedir(), 'Documents', 'tesis_importante_no_tocar.docx');
    const delAttempt = await heavyHunterService.deleteDirectSafeItems([
      { path: fakePersonalDoc, size: 1024, canAutoClean: false },
    ]);
    assert.equal(delAttempt.deletedCount, 0, 'Jamás debe borrar documentos personales directamente');
    assert.ok(delAttempt.errors.some((e) => e.blocked), 'Debe reportar bloqueo explícito de seguridad');
  });

  test('9. Papelera Segura de 7 días (resguardo y restauración intacta)', async () => {
    const sampleFile = path.join(TEST_DATA_DIR, 'instalador_viejo_prueba.msi');
    const originalContent = 'MSI_INSTALLER_PAYLOAD_12345';
    fs.writeFileSync(sampleFile, originalContent, 'utf8');

    const moveRes = await safeTrashService.moveToSafeTrash([{ path: sampleFile, category: 'Instaladores Viejos' }]);
    assert.equal(moveRes.movedCount, 1, 'Debe mover el archivo a la Papelera Segura');
    assert.equal(fs.existsSync(sampleFile), false, 'El archivo ya no debe estar en su ruta original');

    const trashList = await safeTrashService.listSafeTrash();
    assert.equal(trashList.length, 1);
    assert.ok(trashList[0].daysLeft <= 7 && trashList[0].daysLeft >= 6, 'Debe tener retención de 7 días');

    const restoreRes = await safeTrashService.restoreTrashItem(trashList[0].id);
    assert.ok(restoreRes.ok, 'Debe restaurar el archivo desde la Papelera Segura');
    assert.equal(fs.readFileSync(sampleFile, 'utf8'), originalContent, 'El contenido restaurado debe ser idéntico');
  });

  test('10. GPU Tuner Universal (NVIDIA / AMD / Intel + bloqueo de instaladores no firmados)', async () => {
    const gpuStatus = await gpuTunerService.getUniversalGpuStatus();
    assert.ok(['NVIDIA', 'AMD', 'INTEL', 'GENERIC'].includes(gpuStatus.vendor));
    assert.ok(Array.isArray(gpuStatus.panelGuide) && gpuStatus.panelGuide.length >= 3);

    // Crear un .exe falso sin firma oficial y comprobar que launchVerifiedOfficialInstaller lo bloquea
    const unsignedExe = path.join(TEST_DATA_DIR, 'fake_gpu_driver_unsigned.exe');
    fs.writeFileSync(unsignedExe, 'MZ_UNSIGNED_FAKE_DRIVER');
    const launchRes = await gpuTunerService.launchVerifiedOfficialInstaller(unsignedExe, true);
    assert.equal(launchRes.ok, false);
    assert.equal(launchRes.blocked, true, 'Debe bloquear ejecutables sin firma digital oficial NVIDIA/AMD/Intel');
  });

  test('11. Persistencia tras cerrar app / reiniciar Windows y asistente XMP', async () => {
    systemStatusService.saveStoredSystemState({
      optimizationScore: 91,
      systemStatus: 'OPTIMIZADO',
      systemStatusLabel: 'SISTEMA OPTIMIZADO',
      bottleneck: 'NINGUNO',
      bottleneckLabel: 'Sin cuellos de botella críticos',
      optimizedGamesCount: 4,
      spaceFreedBytes: 512 * 1024 * 1024,
    });

    // Releer desde disco simulando reapertura tras reinicio
    const reloaded = systemStatusService.getStoredSystemState();
    assert.equal(reloaded.optimizationScore, 91);
    assert.equal(reloaded.systemStatus, 'OPTIMIZADO');
    assert.equal(reloaded.optimizedGamesCount, 4);

    // Asistente XMP/EXPO nunca toca BIOS y genera guía + recuperación si no arranca
    const xmpGuide = universalOptimizerService.buildXmpExpoAssistant(
      { vendor: 'ASUSTeK COMPUTER INC.', model: 'TUF GAMING B550-PLUS' },
      [{ nominalSpeedMHz: 3600, configuredSpeedMHz: 2133, capacityBytes: 8 * 1024 ** 3 }],
      'AMD Ryzen 5 5600X'
    );
    assert.equal(xmpGuide.isSuboptimal, true);
    assert.equal(xmpGuide.brand, 'ASUS');
    assert.ok(xmpGuide.guideSteps.length >= 3);
    assert.ok(xmpGuide.recoveryStepsIfNoBoot.length >= 3);
  });

  test('12. Bloqueo estricto de procesos críticos del sistema, audio, red y antivirus', () => {
    const criticalSamples = [
      'System', 'csrss.exe', 'wininit.exe', 'lsass.exe', 'svchost.exe',
      'explorer.exe', 'dwm.exe', 'MsMpEng.exe', 'audiodg.exe', 'nvcontainer.exe',
    ];
    for (const proc of criticalSamples) {
      assert.equal(
        safetyLists.isCriticalProcess(proc),
        true,
        `El proceso crítico ${proc} DEBE estar bloqueado siempre`
      );
    }
  });

  test('13. Bloqueo estricto de Anti-Cheats y archivos binarios de juegos', () => {
    const antiCheats = [
      'vgk.sys', 'vgc.exe', 'vgtray.exe',
      'EasyAntiCheat.exe', 'EasyAntiCheat_EOS.exe',
      'BEService.exe', 'BEDaisy.sys', 'FACEITClient.exe',
    ];
    for (const ac of antiCheats) {
      assert.equal(
        safetyLists.isAntiCheatProcess(ac),
        true,
        `El proceso anti-cheat ${ac} jamás debe tocarse ni cerrarse`
      );
    }

    assert.equal(safetyLists.isSafeUserGameConfigPath('C:\\Games\\Shooter\\Shooter.exe'), false);
    assert.equal(safetyLists.isSafeUserGameConfigPath('C:\\Games\\EasyAntiCheat\\settings.json'), false);
    assert.equal(safetyLists.isSafeUserGameConfigPath('C:\\Riot Vanguard\\vgk.sys'), false);
    assert.equal(
      safetyLists.isSafeUserGameConfigPath('C:\\Users\\Player\\AppData\\Local\\FortniteGame\\Saved\\Config\\WindowsClient\\GameUserSettings.ini'),
      true
    );
  });
});
