/**
 * PRELOAD SEGURO (Context Isolation activado)
 * Expone únicamente métodos controlados bajo window.turboApi sin exponer Node.js crudo al frontend.
 */

const { contextBridge, ipcRenderer } = require('electron');

function createEventSubscriber(channel) {
  return (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  };
}

contextBridge.exposeInMainWorld('turboApi', {
  // Controles de ventana personalizada
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),

  // Permisos de Administrador y Carpeta de Persistencia
  getAdminStatus: () => ipcRenderer.invoke('system:is-admin'),
  relaunchAsAdmin: () => ipcRenderer.invoke('system:relaunch-admin'),
  revealInFolder: (targetPath) => ipcRenderer.invoke('system:reveal-in-folder', targetPath),
  openDataDir: () => ipcRenderer.invoke('system:open-data-dir'),

  // Estado del Sistema & Optimization Score
  getSystemStatus: () => ipcRenderer.invoke('system:get-status'),
  analyzeSystemStatus: () => ipcRenderer.invoke('system:analyze-status'),

  // Modo Diagnóstico Real
  getRealDiagnostics: (options) => ipcRenderer.invoke('diagnostics:get-real', options),

  // ASISTENTE PROFESIONAL DE 12 PASOS & ANÁLISIS EN JUEGO
  getWizardState: () => ipcRenderer.invoke('wizard:get-state'),
  wizardStep1: (options) => ipcRenderer.invoke('wizard:step1-restore-point', options),
  wizardStep2Xmp: () => ipcRenderer.invoke('wizard:step2-xmp'),
  wizardStep3Privacy: () => ipcRenderer.invoke('wizard:step3-privacy'),
  wizardStep4Storage: () => ipcRenderer.invoke('wizard:step4-storage'),
  wizardStep5Gaming: (gamePath) => ipcRenderer.invoke('wizard:step5-gaming', gamePath),
  wizardStep6Power: () => ipcRenderer.invoke('wizard:step6-power'),
  wizardStep7Registry: () => ipcRenderer.invoke('wizard:step7-registry'),
  wizardStep8Services: (answers) => ipcRenderer.invoke('wizard:step8-services', answers),
  wizardStep9BloatwareScan: () => ipcRenderer.invoke('wizard:step9-bloatware-scan'),
  wizardStep9Uninstall: (pkg) => ipcRenderer.invoke('wizard:step9-uninstall', pkg),
  wizardStep10MouseStatus: () => ipcRenderer.invoke('wizard:step10-mouse-status'),
  wizardStep10MouseSet: (disableAcc) => ipcRenderer.invoke('wizard:step10-mouse-set', disableAcc),
  wizardStep11Nvidia: () => ipcRenderer.invoke('wizard:step11-nvidia'),
  wizardStep12Amd: () => ipcRenderer.invoke('wizard:step12-amd'),
  wizardBenchmark30s: (label) => ipcRenderer.invoke('wizard:benchmark-30s', label),
  wizardBottleneck: () => ipcRenderer.invoke('wizard:bottleneck'),
  wizardOptimizeAll: () => ipcRenderer.invoke('wizard:optimize-all'),
  onWizardBenchProgress: createEventSubscriber('wizard:bench-progress'),
  onWizardFullProgress: createEventSubscriber('wizard:full-progress'),

  // Telemetría y estadísticas globales
  getTelemetry: () => ipcRenderer.invoke('telemetry:get-live'),
  getTelemetryLight: () => ipcRenderer.invoke('telemetry:get-live-light'),
  getLifetimeStats: () => ipcRenderer.invoke('history:get-stats'),

  // Módulo 1: Botón TURBO y Limpieza de Temporales
  scanTempFiles: () => ipcRenderer.invoke('turbo:scan-temp'),
  cleanTempFiles: (options) => ipcRenderer.invoke('turbo:clean-temp', options),
  executeTurbo: (options) => ipcRenderer.invoke('turbo:execute', options),
  onTurboProgress: createEventSubscriber('turbo:progress'),

  // Módulo 2: Game Mode Ultra
  detectGames: () => ipcRenderer.invoke('gamemode:detect'),
  pickCustomGameExe: () => ipcRenderer.invoke('gamemode:pick-exe'),
  activateGameMode: (config) => ipcRenderer.invoke('gamemode:activate', config),
  deactivateGameMode: () => ipcRenderer.invoke('gamemode:deactivate'),

  // MÓDULO GAME PROFILES: PERFILES COMPETITIVOS AUTOMÁTICOS
  getGameHardwareContext: () => ipcRenderer.invoke('games:get-hardware-context'),
  detectAllGames: () => ipcRenderer.invoke('games:detect'),
  applyGameProfile: (gameId, profileType, customOverrides) =>
    ipcRenderer.invoke('games:apply-profile', { gameId, profileType, customOverrides }),
  restoreGameProfile: (gameId) => ipcRenderer.invoke('games:restore-profile', gameId),
  optimizeAllGames: (profileType) => ipcRenderer.invoke('games:optimize-all', profileType),
  getInGameGuide: (gameId) => ipcRenderer.invoke('games:get-in-game-guide', gameId),
  getNvidiaGuide: (hw) => ipcRenderer.invoke('games:get-nvidia-guide', hw),
  pickManualGameExe: () => ipcRenderer.invoke('games:pick-exe'),
  removeManualGame: (gameId) => ipcRenderer.invoke('games:remove-manual', gameId),
  setGameCategory: (gameId, category) =>
    ipcRenderer.invoke('games:set-category', { gameId, category }),
  confirmGameLaunchOptions: (gameId, profileType) =>
    ipcRenderer.invoke('games:confirm-launch-options', { gameId, profileType }),
  openGameAction: (gameId, action) =>
    ipcRenderer.invoke('games:open-action', { gameId, action }),
  getCustomGameFolders: () => ipcRenderer.invoke('games:get-folders'),
  pickCustomGameFolder: () => ipcRenderer.invoke('games:pick-folder'),
  removeCustomGameFolder: (folderPath) => ipcRenderer.invoke('games:remove-folder', folderPath),
  restoreAllGameProfiles: () => ipcRenderer.invoke('games:restore-all'),

  // MOTOR UNIVERSAL — OPTIMIZAR TODO, XMP Y GPU TUNER
  analyzeUniversalSystem: () => ipcRenderer.invoke('universal:analyze'),
  executeOptimizeAll: (options) => ipcRenderer.invoke('universal:optimize-all', options),
  restoreUniversalOriginal: () => ipcRenderer.invoke('universal:restore-all'),
  verifyRamSpeedNow: (markForReboot) => ipcRenderer.invoke('universal:verify-ram', markForReboot),
  onUniversalProgress: createEventSubscriber('universal:progress'),

  getUniversalGpuStatus: () => ipcRenderer.invoke('gpu:get-status'),
  applySafeGpuOptimizations: () => ipcRenderer.invoke('gpu:apply-safe'),
  openVendorGpuPanel: (vendor) => ipcRenderer.invoke('gpu:open-panel', vendor),
  findDownloadedDriverInstallers: (vendor) => ipcRenderer.invoke('gpu:find-installers', vendor),
  pickDriverInstaller: () => ipcRenderer.invoke('gpu:pick-installer'),
  launchVerifiedDriverInstaller: (installerPath, cleanInstall) =>
    ipcRenderer.invoke('gpu:launch-installer', { installerPath, cleanInstall }),

  // Módulo 3: Cazador de Pesados + Papelera Segura
  scanHeavyItems: (options) => ipcRenderer.invoke('heavy:scan', options),
  getLastHeavyScan: () => ipcRenderer.invoke('heavy:get-last'),
  ignoreHeavyItem: (targetPath) => ipcRenderer.invoke('heavy:ignore', targetPath),
  clearIgnoredHeavyItems: () => ipcRenderer.invoke('heavy:clear-ignored'),
  deleteDirectSafeItems: (items) => ipcRenderer.invoke('heavy:delete-direct', items),
  onHeavyProgress: createEventSubscriber('heavy:progress'),

  // Papelera Segura (7 días)
  listSafeTrash: () => ipcRenderer.invoke('trash:list'),
  moveToSafeTrash: (items) => ipcRenderer.invoke('trash:move', items),
  restoreTrashItem: (id) => ipcRenderer.invoke('trash:restore-one', id),
  restoreAllTrash: () => ipcRenderer.invoke('trash:restore-all'),
  deleteFromTrashPermanent: (id) => ipcRenderer.invoke('trash:delete-permanent', id),

  // Módulo 4: Gestor de Arranque y Procesos
  getStartupItems: () => ipcRenderer.invoke('startup:list'),
  toggleStartupItem: (item, enabled) => ipcRenderer.invoke('startup:toggle', { item, enabled }),
  getRunningProcesses: () => ipcRenderer.invoke('processes:list'),
  getUnnecessaryProcesses: () => ipcRenderer.invoke('processes:unnecessary-list'),
  cleanUnnecessaryProcesses: (exeNames) => ipcRenderer.invoke('processes:clean-unnecessary', exeNames),
  terminateProcess: (pid, name, forceOverride) =>
    ipcRenderer.invoke('processes:terminate', { pid, name, forceOverride }),

  // Módulo 5: Análisis de Disco
  analyzeDisks: () => ipcRenderer.invoke('disk:analyze'),

  // Módulo 6: Salud y Mantenimiento
  getHealthReport: () => ipcRenderer.invoke('health:report'),

  // Módulo 7: Historial y Restauración
  getHistory: () => ipcRenderer.invoke('history:list'),
  getChangeLedger: () => ipcRenderer.invoke('history:ledger'),
  getSnapshots: () => ipcRenderer.invoke('history:snapshots'),
  restoreAllChanges: () => ipcRenderer.invoke('history:restore-all'),

  // MÓDULO EXTREMO 100% — PC VOLADA
  getExtremeStatus: () => ipcRenderer.invoke('extreme:status'),
  activateExtremeMode: (options) => ipcRenderer.invoke('extreme:activate', options),
  restoreOriginalPc: () => ipcRenderer.invoke('extreme:restore-original'),
  revertExtremeService: (serviceName) => ipcRenderer.invoke('extreme:revert-service', serviceName),
  setExtremeHags: (enable) => ipcRenderer.invoke('extreme:set-hags', enable),
  openGpuDriverPage: (url) => ipcRenderer.invoke('extreme:open-gpu-page', url),
  testExtremeNetwork: () => ipcRenderer.invoke('extreme:test-network'),
  applyExtremeDns: (preset) => ipcRenderer.invoke('extreme:apply-dns', preset),
  onExtremeProgress: createEventSubscriber('extreme:progress'),
});
