/**
 * PROCESO PRINCIPAL DE ELECTRON — TURBO PC: Ultimate Game Optimizer
 * Gestiona ventana nativa oscura, canales IPC asíncronos, manejo global de errores
 * y tareas de mantenimiento seguras para Windows 10 y Windows 11.
 */

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const { isRunningAsAdmin, relaunchAsAdmin } = require('./utils/permissions');
const { shutdownPowerShellPool } = require('./utils/powershell');
const { getDataDir } = require('./utils/storage');
const telemetryService = require('./services/telemetryService');
const turboService = require('./services/turboService');
const gameModeService = require('./services/gameModeService');
const heavyHunterService = require('./services/heavyHunterService');
const safeTrashService = require('./services/safeTrashService');
const startupProcessService = require('./services/startupProcessService');
const diskAnalyzerService = require('./services/diskAnalyzerService');
const healthService = require('./services/healthService');
const historyService = require('./services/historyService');
const extremeModeService = require('./services/extremeModeService');
const diagnosticsService = require('./services/diagnosticsService');
const proWizardService = require('./services/proWizardService');
const systemStatusService = require('./services/systemStatusService');
const gameProfilesService = require('./services/gameProfilesService');
const gpuTunerService = require('./services/gpuTunerService');
const universalOptimizerService = require('./services/universalOptimizerService');

let mainWindow = null;

// Evitar que cualquier error no capturado cierre la aplicación
process.on('uncaughtException', (err) => {
  console.error('[TURBO PC UncaughtException]:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[TURBO PC UnhandledRejection]:', reason);
});

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createMainWindow() {
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.ico');

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1100,
    minHeight: 700,
    frame: false,
    backgroundColor: '#05070c',
    title: 'TURBO PC — Ultimate Game Optimizer',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const isDev = process.env.NODE_ENV === 'development';
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Recuperación automática si el proceso de renderizado se cuelga o cae (evita pantalla negra)
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[TURBO PC Renderer Gone]:', details);
    if (mainWindow && !mainWindow.isDestroyed() && details.reason !== 'clean-exit') {
      mainWindow.webContents.reloadIgnoringCache();
    }
  });

  mainWindow.on('unresponsive', () => {
    console.warn('[TURBO PC]: Ventana temporalmente sin respuesta.');
  });

  // Abrir enlaces externos siempre en el navegador predeterminado de forma segura
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

/**
 * Envuelve cada manejador IPC para capturar errores de manera controlada.
 */
function safeHandle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await handler(event, ...args);
    } catch (err) {
      console.error(`[IPC Error en ${channel}]:`, err);
      return {
        ok: false,
        error: true,
        message: err?.message || 'Ocurrió un error inesperado al procesar la operación.',
      };
    }
  });
}

function registerIpcHandlers() {
  // Controles de ventana
  safeHandle('window:minimize', () => {
    if (mainWindow) mainWindow.minimize();
    return { ok: true };
  });
  safeHandle('window:toggle-maximize', () => {
    if (!mainWindow) return { ok: false };
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return { ok: true, isMaximized: mainWindow.isMaximized() };
  });
  safeHandle('window:close', () => {
    if (mainWindow) mainWindow.close();
    return { ok: true };
  });

  // Sistema y Permisos
  safeHandle('system:is-admin', () => isRunningAsAdmin());
  safeHandle('system:relaunch-admin', () => relaunchAsAdmin());
  safeHandle('system:reveal-in-folder', (_e, targetPath) => {
    if (targetPath && fs.existsSync(targetPath)) {
      shell.showItemInFolder(targetPath);
      return { ok: true };
    }
    return { ok: false, message: 'La ruta especificada ya no existe en el disco.' };
  });
  safeHandle('system:open-data-dir', async () => {
    const dir = getDataDir();
    await shell.openPath(dir);
    return { ok: true, path: dir };
  });

  // Estado del Sistema & Optimization Score (0-100)
  safeHandle('system:get-status', () => systemStatusService.getSystemStatus());
  safeHandle('system:analyze-status', () => systemStatusService.analyzeSystemStatus());

  // Diagnóstico Real Auditable
  safeHandle('diagnostics:get-real', (_e, options = {}) =>
    diagnosticsService.getRealDiagnostics({
      includeUniversal: true,
      force: Boolean(options?.force),
    })
  );

  // ASISTENTE PROFESIONAL DE 12 PASOS & ANÁLISIS EN JUEGO
  safeHandle('wizard:get-state', () => proWizardService.getWizardState());
  safeHandle('wizard:step1-restore-point', (_e, options) => proWizardService.step1CreateRestorePoint(options));
  safeHandle('wizard:step2-xmp', () => proWizardService.step2DetectXmpExpo());
  safeHandle('wizard:step3-privacy', () => proWizardService.step3OptimizePrivacyGaming());
  safeHandle('wizard:step4-storage', () => proWizardService.step4OptimizeStorageAndTrim());
  safeHandle('wizard:step5-gaming', (_e, gamePath) => proWizardService.step5OptimizeGamingFeatures(gamePath));
  safeHandle('wizard:step6-power', () => proWizardService.step6ApplyHighPerformancePower());
  safeHandle('wizard:step7-registry', () => proWizardService.step7ApplySafeRegistryTweaks());
  safeHandle('wizard:step8-services', (_e, answers) => proWizardService.step8OptimizeGamingServices(answers));
  safeHandle('wizard:step9-bloatware-scan', () => proWizardService.step9ScanBloatware());
  safeHandle('wizard:step9-uninstall', (_e, pkg) => proWizardService.step9UninstallBloatwareItem(pkg));
  safeHandle('wizard:step10-mouse-status', () => proWizardService.step10GetInputLagStatus());
  safeHandle('wizard:step10-mouse-set', (_e, disableAcc) => proWizardService.step10SetPointerPrecision(disableAcc));
  safeHandle('wizard:step11-nvidia', () => proWizardService.step11GetNvidiaStatus());
  safeHandle('wizard:step12-amd', () => proWizardService.step12GetAmdStatus());
  safeHandle('wizard:benchmark-30s', (_e, label) => proWizardService.run30SecondsMeasurement(label, (p) => sendToRenderer('wizard:bench-progress', p)));
  safeHandle('wizard:bottleneck', () => proWizardService.analyzeInGameBottleneck());
  safeHandle('wizard:optimize-all', () => proWizardService.executeFullOptimization((p) => sendToRenderer('wizard:full-progress', p)));

  // Telemetría
  safeHandle('telemetry:get-live', () => telemetryService.getLiveTelemetry());
  safeHandle('telemetry:get-live-light', () => telemetryService.getLiveTelemetry({ light: true }));
  safeHandle('history:get-stats', () => historyService.getStats());

  // Módulo 1: Botón TURBO & Limpieza
  safeHandle('turbo:scan-temp', () =>
    turboService.scanTemporaryFiles((p) => sendToRenderer('turbo:progress', p))
  );
  safeHandle('turbo:clean-temp', (_e, options) =>
    turboService.cleanTemporaryFiles(options, (p) => sendToRenderer('turbo:progress', p))
  );
  safeHandle('turbo:execute', (_e, options) =>
    turboService.executeTurboBoost(options, (p) => sendToRenderer('turbo:progress', p))
  );

  // Módulo 2: Game Mode Ultra
  safeHandle('gamemode:detect', () => gameModeService.detectGames());
  safeHandle('gamemode:pick-exe', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar ejecutable del juego (.exe)',
      filters: [{ name: 'Ejecutables de Juegos', extensions: ['exe'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    return gameModeService.addCustomGame(res.filePaths[0]);
  });
  safeHandle('gamemode:activate', (_e, config) => gameModeService.activateGameModeUltra(config));
  safeHandle('gamemode:deactivate', () => gameModeService.deactivateGameModeUltra());

  // MÓDULO GAME PROFILES: PERFILES COMPETITIVOS AUTOMÁTICOS
  safeHandle('games:get-hardware-context', () => gameProfilesService.getMonitorAndHardwareContext());
  safeHandle('games:detect', () => gameProfilesService.detectAllGames());
  safeHandle('games:apply-profile', (_e, { gameId, profileType, customOverrides }) =>
    gameProfilesService.applyGameProfile(gameId, profileType, customOverrides)
  );
  safeHandle('games:restore-profile', (_e, gameId) =>
    gameProfilesService.restoreGameOriginalConfig(gameId)
  );
  safeHandle('games:optimize-all', (_e, profileType) =>
    gameProfilesService.optimizeAllDetectedGames(profileType)
  );
  safeHandle('games:get-in-game-guide', (_e, gameId) =>
    gameProfilesService.getInGameGuide(gameId)
  );
  safeHandle('games:get-nvidia-guide', (_e, hw) =>
    gameProfilesService.getNvidiaPanelGuide(hw)
  );
  safeHandle('games:pick-exe', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar ejecutable del juego (.exe)',
      filters: [{ name: 'Ejecutables de Juegos (*.exe)', extensions: ['exe'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    return gameProfilesService.addCustomGameManual(res.filePaths[0]);
  });
  safeHandle('games:remove-manual', (_e, gameId) =>
    gameProfilesService.removeCustomGameManual(gameId)
  );
  safeHandle('games:set-category', (_e, { gameId, category }) =>
    gameProfilesService.setGameCategory(gameId, category)
  );
  safeHandle('games:confirm-launch-options', (_e, { gameId, profileType }) =>
    gameProfilesService.confirmGameLaunchOptions(gameId, profileType)
  );
  safeHandle('games:open-action', (_e, { gameId, action }) =>
    gameProfilesService.openGameOrConfig(gameId, action)
  );
  safeHandle('games:get-folders', () => gameProfilesService.getCustomGameFolders());
  safeHandle('games:pick-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar carpeta de juegos',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    return gameProfilesService.addCustomGameFolder(res.filePaths[0]);
  });
  safeHandle('games:remove-folder', (_e, folderPath) =>
    gameProfilesService.removeCustomGameFolder(folderPath)
  );
  safeHandle('games:restore-all', () => gameProfilesService.restoreAllGamesOriginalConfig());

  // MOTOR UNIVERSAL — OPTIMIZAR TODO, GPU TUNER Y XMP ASISTENTE
  safeHandle('universal:analyze', () => universalOptimizerService.analyzeUniversalSystem());
  safeHandle('universal:optimize-all', (_e, options) =>
    universalOptimizerService.executeOptimizeAll(options, (p) => sendToRenderer('universal:progress', p))
  );
  safeHandle('universal:restore-all', () =>
    universalOptimizerService.restoreUniversalOriginal((p) => sendToRenderer('universal:progress', p))
  );
  safeHandle('universal:verify-ram', (_e, markForReboot) =>
    universalOptimizerService.verifyRamSpeedNow(Boolean(markForReboot))
  );

  // GPU TUNER UNIVERSAL (NVIDIA / AMD / Intel)
  safeHandle('gpu:get-status', () => gpuTunerService.getUniversalGpuStatus());
  safeHandle('gpu:apply-safe', () => gpuTunerService.applySafeGpuOptimizations());
  safeHandle('gpu:open-panel', (_e, vendor) => gpuTunerService.openVendorControlPanel(vendor));
  safeHandle('gpu:find-installers', (_e, vendor) => gpuTunerService.findDownloadedDriverInstallers(vendor));
  safeHandle('gpu:pick-installer', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar instalador oficial de driver descargado (.exe)',
      filters: [{ name: 'Instalador Oficial (*.exe)', extensions: ['exe'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    return { ok: true, installerPath: res.filePaths[0] };
  });
  safeHandle('gpu:launch-installer', (_e, { installerPath, cleanInstall }) =>
    gpuTunerService.launchVerifiedOfficialInstaller(installerPath, Boolean(cleanInstall))
  );

  // Módulo 3: Cazador de Pesados
  safeHandle('heavy:scan', (_e, options) =>
    heavyHunterService.scanHeavyItems(options, (p) => sendToRenderer('heavy:progress', p))
  );
  safeHandle('heavy:get-last', () => heavyHunterService.getLastScanResults());
  safeHandle('heavy:ignore', (_e, targetPath) => heavyHunterService.ignoreItemPath(targetPath));
  safeHandle('heavy:clear-ignored', () => heavyHunterService.clearIgnoredPaths());
  safeHandle('heavy:delete-direct', (_e, items) => heavyHunterService.deleteDirectSafeItems(items));

  // Papelera Segura (7 días)
  safeHandle('trash:list', () => safeTrashService.listSafeTrash());
  safeHandle('trash:move', (_e, items) => safeTrashService.moveToSafeTrash(items));
  safeHandle('trash:restore-one', (_e, id) => safeTrashService.restoreTrashItem(id));
  safeHandle('trash:restore-all', () => safeTrashService.restoreAllTrashItems());
  safeHandle('trash:delete-permanent', (_e, id) => safeTrashService.deletePermanentlyFromTrash(id));

  // Módulo 4: Arranque y Procesos
  safeHandle('startup:list', () => startupProcessService.getStartupItems());
  safeHandle('startup:toggle', (_e, { item, enabled }) =>
    startupProcessService.setStartupItemState(item, enabled)
  );
  safeHandle('processes:list', () => startupProcessService.getRunningProcesses());
  safeHandle('processes:unnecessary-list', () => startupProcessService.getUnnecessaryProcessGroups());
  safeHandle('processes:clean-unnecessary', (_e, exeNames) =>
    startupProcessService.cleanUnnecessaryProcesses(exeNames)
  );
  safeHandle('processes:terminate', (_e, { pid, name }) =>
    startupProcessService.terminateProcess(pid, name, false)
  );

  // Módulo 5: Análisis de Disco
  safeHandle('disk:analyze', () => diskAnalyzerService.analyzeDisks());

  // Módulo 6: Salud y Mantenimiento
  safeHandle('health:report', () => healthService.generateHealthReport());

  // Módulo 7: Historial y Restauración
  safeHandle('history:list', () => historyService.getHistory());
  safeHandle('history:ledger', () => historyService.getHistorialCambios().slice(0, 120));
  safeHandle('history:snapshots', () => historyService.getSnapshots());
  safeHandle('history:restore-all', () => historyService.restoreAllSystemChanges());

  // MÓDULO EXTREMO 100% — PC VOLADA
  safeHandle('extreme:status', () => extremeModeService.getExtremeDashboardStatus());
  safeHandle('extreme:activate', (_e, options) =>
    extremeModeService.activateExtremeMode(options, (p) => sendToRenderer('extreme:progress', p))
  );
  safeHandle('extreme:restore-original', () =>
    extremeModeService.restoreOriginalPc((p) => sendToRenderer('extreme:progress', p))
  );
  safeHandle('extreme:revert-service', (_e, serviceName) =>
    extremeModeService.revertSingleService(serviceName)
  );
  safeHandle('extreme:set-hags', (_e, enable) => extremeModeService.setHagsEnabled(enable));
  safeHandle('extreme:open-gpu-page', (_e, url) =>
    extremeModeService.openOfficialGpuDriverPage(url)
  );
  safeHandle('extreme:test-network', () => extremeModeService.testNetworkAndPing());
  safeHandle('extreme:apply-dns', (_e, preset) => extremeModeService.applyOptionalFastDns(preset));
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  createMainWindow();

  // Purgar en segundo plano elementos vencidos (+7 días) de la Papelera Segura
  safeTrashService.purgeExpiredItems().catch((err) => {
    console.warn('[SafeTrash] Aviso en revisión inicial:', err.message);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('will-quit', () => {
  shutdownPowerShellPool();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
