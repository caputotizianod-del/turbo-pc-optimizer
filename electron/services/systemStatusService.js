/**
 * SERVICIO CENTRAL DE ESTADO DEL SISTEMA Y OPTIMIZATION SCORE (0-100)
 * Evalúa en tiempo real y persiste en estado_actual.json:
 * 1. Plan de energía activo (20 pts)
 * 2. Programas de inicio de impacto alto/medio (15 pts)
 * 3. Procesos pesados innecesarios en segundo plano (15 pts)
 * 4. Espacio libre en disco C: (15 pts)
 * 5. Archivos temporales y cachés recuperables (15 pts)
 * 6. Game Mode y optimizaciones para juegos (10 pts)
 * 7. Servicios gaming seguros de Windows (5 pts)
 * 8. Driver de GPU NVIDIA / AMD (5 pts)
 */

const fs = require('fs');
const si = require('systeminformation');
const { runCommand, runPowerShell, runPowerShellJson } = require('../utils/powershell');
const {
  ESTADO_ACTUAL_FILE,
  HISTORIAL_CAMBIOS_FILE,
  readJson,
  writeJson,
} = require('../utils/storage');
const historyService = require('./historyService');
const startupProcessService = require('./startupProcessService');
const turboService = require('./turboService');
const extremeModeService = require('./extremeModeService');
const telemetryService = require('./telemetryService');

const DEFAULT_SYSTEM_STATE = {
  active: false,
  modeStatus: 'INACTIVO',
  activeProfile: 'EXTREMO_100',
  submodeTotal: false,
  optimizationScore: 50,
  systemStatus: 'NECESITA_OPTIMIZAR', // 'OPTIMIZADO' | 'NECESITA_OPTIMIZAR' | 'CRITICO'
  systemStatusLabel: 'NECESITA OPTIMIZAR',
  lastOptimizationAt: null,
  lastOptimizationType: null,
  lastOptimizationResult: null,
  appliedChangesCount: 0,
  spaceFreedBytes: 0,
  ramFreedBytes: 0,
  processesClosedCount: 0,
  startupAppsDisabledCount: 0,
  servicesModifiedCount: 0,
  optimizedGamesCount: 0,
  optimizedGames: [],
  bottleneck: 'NINGUNO',
  bottleneckLabel: 'Pendiente de análisis',
  aiSummary: null,
  aiDiagnosis: null,
  xmpSuboptimal: false,
  lastUniversalReport: null,
  statusReasons: ['Análisis inicial pendiente.'],
  scoreBreakdown: {
    powerPlan: 0,
    startupApps: 0,
    backgroundProcesses: 0,
    diskFree: 0,
    tempFiles: 0,
    gameMode: 0,
    gamingServices: 0,
    gpuDriver: 0,
  },
  analyzedAt: null,
  updatedAt: null,
};

/**
 * Lee estado_actual.json de forma segura. Si no existe o está corrupto,
 * lo reconstruye preservando la bitácora histórica y contadores.
 */
function getStoredSystemState() {
  const data = readJson(ESTADO_ACTUAL_FILE, null);
  if (!data || typeof data !== 'object') {
    const historial = historyService.getHistorialCambios();
    const stats = historyService.getStats();
    const counts = historyService.getChangeCounts(historial);
    const latestChange = historial.find((e) => e.category !== 'RESTAURACIÓN TOTAL');
    const lastAt = latestChange?.timestamp || stats?.lastTurboAt || null;

    const initial = {
      ...DEFAULT_SYSTEM_STATE,
      lastOptimizationAt: lastAt,
      lastOptimizationType: lastAt ? 'MODO TURBO' : null,
      lastOptimizationResult: lastAt ? 'éxito' : null,
      appliedChangesCount: counts.appliedCount,
      spaceFreedBytes: stats?.totalBytesFreed || 0,
      processesClosedCount: stats?.totalProcessesClosed || 0,
      updatedAt: new Date().toISOString(),
    };
    writeJson(ESTADO_ACTUAL_FILE, initial);
    return initial;
  }

  return {
    ...DEFAULT_SYSTEM_STATE,
    ...data,
  };
}

/**
 * Guarda de forma atómica el estado actual del sistema.
 */
function saveStoredSystemState(partial) {
  const current = getStoredSystemState();
  const next = {
    ...current,
    ...partial,
    updatedAt: new Date().toISOString(),
  };
  writeJson(ESTADO_ACTUAL_FILE, next);
  return next;
}

function scorePowerPlanData(guid = '', name = '') {
  const normGuid = String(guid || '').toLowerCase();
  const lowerName = (name || '').toLowerCase();
  const isHighOrMax =
    normGuid === 'e9a42b02-d5df-448d-aa00-03f14749eb61' || // Ultimate Performance
    normGuid === '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c' || // High Performance
    lowerName.includes('rendimiento') ||
    lowerName.includes('performance') ||
    lowerName.includes('máximo') ||
    lowerName.includes('extremo') ||
    lowerName.includes('turbo');

  const isBalancedOrSaver =
    normGuid === '381b4222-f694-41f0-9685-ff5bb260df2e' || // Balanced
    normGuid === 'a1841308-3541-4fab-bc81-f71556f20b4a' || // Power Saver
    lowerName.includes('equilibrado') ||
    lowerName.includes('balanced') ||
    lowerName.includes('ahorro') ||
    lowerName.includes('saver');

  let score = 0;
  let reason = null;
  let needsOptimize = false;

  if (isHighOrMax) {
    score = 20;
  } else {
    score = 0;
    needsOptimize = true;
    reason = 'Tu PC está en modo "ahorro" y no usa toda su potencia.';
  }

  return {
    score,
    guid: normGuid,
    name: name || 'Plan de energía',
    isHighOrMax,
    isBalancedOrSaver,
    needsOptimize,
    reason,
  };
}

/**
 * Analiza el plan de energía activo de Windows (20 puntos).
 */
async function inspectPowerPlan() {
  let guid = '';
  let name = '';
  try {
    const res = await runCommand('powercfg', ['/getactivescheme'], 4000);
    const line = (res.stdout || '').trim();
    const mGuid = line.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
    if (mGuid) guid = mGuid[1].toLowerCase();
    const mName = line.match(/\(([^)]+)\)/);
    if (mName) name = mName[1];
  } catch {}

  return scorePowerPlanData(guid, name);
}

function scoreStartupItemsList(items = []) {
  const active = items.filter((it) => it.enabled);
  const heavyKeywords = [
    'discord', 'epic', 'spotify', 'steam', 'chrome', 'edge',
    'torrent', 'utorrent', 'bittorrent', 'battle.net', 'origin',
    'ea desktop', 'riot', 'viber', 'telegram', 'skype',
  ];

  const heavyItems = active.filter((it) => {
    const nameLow = (it.name || '').toLowerCase();
    const matchesKeyword = heavyKeywords.some((kw) => nameLow.includes(kw));
    return it.impact === 'Alto' || (it.impact === 'Medio' && matchesKeyword) || matchesKeyword;
  });

  const heavyCount = heavyItems.length;
  let score = 15;
  let needsOptimize = false;
  let reason = null;

  if (heavyCount === 0) {
    score = 15;
  } else if (heavyCount === 1) {
    score = 10;
  } else if (heavyCount === 2) {
    score = 5;
    needsOptimize = true;
  } else {
    score = 0;
    needsOptimize = true;
  }

  if (heavyCount > 0) {
    const names = heavyItems.slice(0, 2).map((it) => it.name);
    if (heavyCount === 1) {
      reason = `${names[0]} se abre solo al prender la PC y la hace arrancar más lento.`;
    } else if (heavyCount === 2) {
      reason = `${names[0]} y ${names[1]} se abren solos al prender la PC y la hacen arrancar más lento.`;
    } else {
      reason = `${names[0]}, ${names[1]} y otros ${heavyCount - 2} programas se abren solos al prender la PC.`;
    }
  }

  return {
    score,
    heavyCount,
    totalActive: active.length,
    needsOptimize,
    reason,
  };
}

/**
 * Analiza programas de inicio pesados activos (15 puntos).
 */
async function inspectStartupApps() {
  let items = [];
  try {
    items = await startupProcessService.getStartupItems();
  } catch {
    items = [];
  }
  return scoreStartupItemsList(items);
}

function scoreBackgroundGroups(groups = []) {
  let totalUnnecessary = 0;
  for (const g of groups) {
    totalUnnecessary += (g.processes || []).length || g.instances || 1;
  }

  let score = 15;
  let needsOptimize = false;
  let reason = null;

  if (totalUnnecessary === 0) {
    score = 15;
  } else if (totalUnnecessary <= 2) {
    score = 8;
  } else {
    score = 0;
    needsOptimize = true;
    reason = `Hay ${totalUnnecessary} programas abiertos "escondidos" que no necesitás y gastan memoria.`;
  }

  return {
    score,
    totalUnnecessary,
    needsOptimize,
    reason,
  };
}

/**
 * Analiza procesos pesados innecesarios en segundo plano (15 puntos).
 */
async function inspectBackgroundProcesses() {
  let groups = [];
  try {
    const res = await startupProcessService.getUnnecessaryProcessGroups();
    groups = Array.isArray(res) ? res : (res?.groups || []);
  } catch {
    groups = [];
  }
  return scoreBackgroundGroups(groups);
}

function scoreDiskSpaceData({ totalBytes = 0, freeBytes = 0, mount = 'C:' } = {}) {
  const freePercent = totalBytes > 0 ? Math.round((freeBytes / totalBytes) * 100) : 30;
  let score = 15;
  let isCritical = false;
  let needsOptimize = false;
  let reason = null;

  if (freePercent < 15) {
    score = 0;
    isCritical = true;
    reason = `Tu disco está casi lleno: solo queda ${freePercent}% libre (crítico, menos del 15%).`;
  } else if (freePercent <= 25) {
    score = 7;
    needsOptimize = true;
    reason = `Tu disco se está llenando: queda ${freePercent}% libre.`;
  } else {
    score = 15;
  }

  return {
    score,
    freePercent,
    freeBytes,
    totalBytes,
    mount,
    isCritical,
    needsOptimize,
    reason,
  };
}

/**
 * Analiza el espacio libre en C: (15 puntos).
 */
async function inspectDiskSpace() {
  let totalBytes = 0;
  let freeBytes = 0;
  let mount = 'C:';

  try {
    const fsDisks = await si.fsSize();
    const cDrive = (fsDisks || []).find((d) => d.mount && d.mount.toUpperCase().startsWith('C:')) || fsDisks?.[0];
    if (cDrive && cDrive.size > 0) {
      totalBytes = cDrive.size;
      freeBytes = cDrive.available;
      mount = cDrive.mount;
    }
  } catch {}

  return scoreDiskSpaceData({ totalBytes, freeBytes, mount });
}

function scoreTempBytes(totalBytes = 0) {
  const oneGB = 1024 * 1024 * 1024;
  const fiveGB = 5 * oneGB;
  const threeHundredMB = 300 * 1024 * 1024;

  let score = 15;
  let isCritical = false;
  let needsOptimize = false;
  let reason = null;

  const gbFormatted = (totalBytes / oneGB).toFixed(1).replace('.', ',');

  if (totalBytes > fiveGB) {
    score = 0;
    isCritical = true;
    reason = `Hay ${gbFormatted} GB de archivos basura ocupando lugar (crítico, más de 5 GB).`;
  } else if (totalBytes > oneGB) {
    score = 5;
    needsOptimize = true;
    reason = `Hay ${gbFormatted} GB de archivos basura que se pueden borrar sin riesgo.`;
  } else if (totalBytes > threeHundredMB) {
    score = 10;
  } else {
    score = 15;
  }

  return {
    score,
    totalBytes,
    isCritical,
    needsOptimize,
    reason,
  };
}

/**
 * Analiza archivos temporales y cachés recuperables (15 puntos).
 */
async function inspectTempFiles() {
  let totalBytes = 0;
  try {
    const scan = await turboService.scanTemporaryFiles();
    totalBytes = scan?.totalBytes || 0;
  } catch {}

  return scoreTempBytes(totalBytes);
}

function scoreGamingServicesList(services = []) {
  const unoptimized = services.filter((s) => s.startMode === 'Auto' && s.stateLabel === 'En ejecución');

  let score = 5;
  let needsOptimize = false;
  let reason = null;

  if (unoptimized.length >= 2) {
    score = 0;
    reason = 'Hay funciones de Windows que casi nadie usa (como el fax) funcionando sin parar.';
  } else {
    score = 5;
  }

  return {
    score,
    unoptimizedCount: unoptimized.length,
    needsOptimize,
    reason,
  };
}

/**
 * Analiza si los servicios gaming seguros siguen optimizados (5 puntos).
 */
async function inspectGamingServices() {
  let services = [];
  try {
    services = await extremeModeService.getGamingServicesStatus();
  } catch {
    services = [];
  }
  return scoreGamingServicesList(services);
}

function scoreGameModeTweaks({ gameModeActive = true, windowTweaksActive = false, hagsActive = false } = {}) {
  let score = 0;
  let reason = null;
  let needsOptimize = false;

  if (gameModeActive) {
    score += 5;
  } else {
    reason = 'El "modo juego" de Windows está apagado.';
    needsOptimize = true;
  }

  if (windowTweaksActive || hagsActive) {
    score += 5;
  } else {
    score += 2;
  }

  return {
    score,
    gameModeActive,
    windowTweaksActive: Boolean(windowTweaksActive || hagsActive),
    hagsActive,
    needsOptimize,
    reason,
  };
}

/**
 * Analiza Game Mode y optimizaciones para juegos en ventana / HAGS (10 puntos).
 */
async function inspectGameModeAndTweaks() {
  let gameMode = 1;
  let dxSwap = '';
  let hags = 0;

  try {
    const res = await runPowerShellJson(`
      $gm = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name 'AutoGameModeEnabled' -ErrorAction SilentlyContinue).AutoGameModeEnabled
      $dx = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name 'DirectXUserGlobalSettings' -ErrorAction SilentlyContinue).DirectXUserGlobalSettings
      $h = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers' -Name 'HwSchMode' -ErrorAction SilentlyContinue).HwSchMode
      [PSCustomObject]@{
        gameMode = if ($null -ne $gm) { [int]$gm } else { 1 }
        dxSwap = if ($dx) { [string]$dx } else { '' }
        hags = if ($null -ne $h) { [int]$h } else { 0 }
      } | ConvertTo-Json -Compress
    `, null, 4000);

    if (res) {
      if (res.gameMode !== undefined) gameMode = Number(res.gameMode);
      if (res.dxSwap) dxSwap = String(res.dxSwap);
      if (res.hags !== undefined) hags = Number(res.hags);
    }
  } catch {}

  return scoreGameModeTweaks({
    gameModeActive: gameMode === 1,
    windowTweaksActive: dxSwap.includes('SwapEffectUpgradeEnable=1'),
    hagsActive: hags === 2,
  });
}

function scoreGpuDriverInfo({ isNvidia = false, driverVersion = null } = {}) {
  let score = 5;
  let reason = null;
  if (isNvidia && driverVersion) {
    const vNum = parseFloat(driverVersion);
    if (!isNaN(vNum) && vNum < 500) {
      score = 0;
      reason = 'El programa de tu placa de video es muy viejo. Conviene actualizarlo desde la página de NVIDIA.';
    }
  }
  return {
    score,
    isNvidia,
    driverVersion,
    reason,
  };
}

/**
 * Analiza el estado del driver gráfico NVIDIA / AMD (5 puntos).
 */
async function inspectGpuDriver() {
  let isNvidia = false;
  let driverVersion = null;

  try {
    const hw = await telemetryService.getStaticHardware();
    isNvidia = hw.gpuVendor === 'NVIDIA';

    if (isNvidia) {
      const smiRes = await runCommand('nvidia-smi', ['--query-gpu=driver_version', '--format=csv,noheader'], 3000);
      if (smiRes.ok && smiRes.stdout) {
        driverVersion = smiRes.stdout.trim();
      }
    }
  } catch {}

  return scoreGpuDriverInfo({ isNvidia, driverVersion });
}

/**
 * Calcula el puntaje total, estado del sistema y lista de motivos según las reglas:
 * - 85 a 100: SISTEMA OPTIMIZADO
 * - 60 a 84: NECESITA OPTIMIZAR
 * - 0 a 59: OPTIMIZACIÓN CRÍTICA RECOMENDADA
 * Reglas mandatorias:
 * - Si C: < 15% libre o temporales > 5 GB -> CRÍTICO.
 * - Si plan es equilibrado/ahorro o inicio pesado o temporales > 1 GB -> mínimo NECESITA OPTIMIZAR.
 */
function evaluateScoreAndStatus({
  power,
  startups,
  processes,
  disk,
  temp,
  services,
  gaming,
  gpu,
}) {
  const totalScore = Math.max(
    0,
    Math.min(
      100,
      power.score +
        startups.score +
        processes.score +
        disk.score +
        temp.score +
        services.score +
        gaming.score +
        gpu.score
    )
  );

  const isCritical = Boolean(disk.isCritical || temp.isCritical || totalScore < 60);
  const needsOptimize = Boolean(
    power.needsOptimize ||
      startups.needsOptimize ||
      processes.needsOptimize ||
      disk.needsOptimize ||
      temp.needsOptimize ||
      services.needsOptimize ||
      gaming.needsOptimize ||
      totalScore < 85
  );

  let systemStatus = 'OPTIMIZADO';
  let systemStatusLabel = 'SISTEMA OPTIMIZADO';

  if (isCritical) {
    systemStatus = 'CRITICO';
    systemStatusLabel = 'OPTIMIZACIÓN CRÍTICA RECOMENDADA';
  } else if (needsOptimize) {
    systemStatus = 'NECESITA_OPTIMIZAR';
    systemStatusLabel = 'NECESITA OPTIMIZAR';
  } else {
    systemStatus = 'OPTIMIZADO';
    systemStatusLabel = 'SISTEMA OPTIMIZADO';
  }

  // Recopilar motivos
  let reasons = [];
  if (systemStatus === 'OPTIMIZADO') {
    reasons = [
      'Tu PC está usando toda su potencia.',
      'Tenés lugar de sobra en el disco.',
      'No hay archivos basura acumulados.',
      'El modo juego de Windows está prendido.',
      'No hay programas escondidos gastando memoria.',
    ];
  } else {
    if (disk.reason) reasons.push(disk.reason);
    if (temp.reason) reasons.push(temp.reason);
    if (power.reason) reasons.push(power.reason);
    if (startups.reason) reasons.push(startups.reason);
    if (processes.reason) reasons.push(processes.reason);
    if (gaming.reason) reasons.push(gaming.reason);
    if (services.reason) reasons.push(services.reason);
    if (gpu.reason) reasons.push(gpu.reason);

    if (reasons.length === 0) {
      reasons.push('Se detectaron oportunidades para reducir latencia y liberar recursos.');
    }
  }

  return {
    totalScore,
    systemStatus,
    systemStatusLabel,
    reasons,
    breakdown: {
      powerPlan: power.score,
      startupApps: startups.score,
      backgroundProcesses: processes.score,
      diskFree: disk.score,
      tempFiles: temp.score,
      gameMode: gaming.score,
      gamingServices: services.score,
      gpuDriver: gpu.score,
    },
  };
}

let analyzeStatusInFlight = null;

/**
 * Ejecuta el análisis rápido completo del sistema y guarda el nuevo estado en estado_actual.json.
 * Si recibe `prefetched` (desde analyzeUniversalSystem), reutiliza las mediciones ya capturadas
 * para evitar duplicar subprocesos y escaneos de disco.
 */
async function analyzeSystemStatus(prefetched = null, extraStateFields = null) {
  if (prefetched) {
    const cDrive = (prefetched.drives || []).find(
      (d) => d.isSystemDrive || String(d.mount || '').toUpperCase().startsWith('C:')
    ) || prefetched.drives?.[0] || {};

    const power = scorePowerPlanData(prefetched.powerGuid, prefetched.powerName);
    const startups = scoreStartupItemsList(prefetched.startupItems || []);
    const processes = scoreBackgroundGroups(prefetched.unnecGroups || []);
    const disk = scoreDiskSpaceData({
      totalBytes: cDrive.totalBytes || 0,
      freeBytes: cDrive.freeBytes || 0,
      mount: cDrive.mount || 'C:',
    });
    const temp = scoreTempBytes(prefetched.tempRecoverableBytes || 0);
    const services = scoreGamingServicesList(prefetched.gamingServices || []);
    const gaming = scoreGameModeTweaks({
      gameModeActive: Boolean(prefetched.gameModeEnabled),
      windowTweaksActive: Boolean(prefetched.windowedOptEnabled),
      hagsActive: Boolean(prefetched.hagsEnabled),
    });
    const gpu = scoreGpuDriverInfo({
      isNvidia: prefetched.gpuVendor === 'NVIDIA',
      driverVersion: prefetched.gpuDriverVersion || null,
    });

    return finalizeSystemStatusEvaluation(
      { power, startups, processes, disk, temp, services, gaming, gpu },
      extraStateFields
    );
  }

  if (analyzeStatusInFlight) return analyzeStatusInFlight;

  analyzeStatusInFlight = (async () => {
    const [
      power,
      startups,
      processes,
      disk,
      temp,
      services,
      gaming,
      gpu,
    ] = await Promise.all([
      inspectPowerPlan(),
      inspectStartupApps(),
      inspectBackgroundProcesses(),
      inspectDiskSpace(),
      inspectTempFiles(),
      inspectGamingServices(),
      inspectGameModeAndTweaks(),
      inspectGpuDriver(),
    ]);

    return finalizeSystemStatusEvaluation(
      { power, startups, processes, disk, temp, services, gaming, gpu },
      extraStateFields
    );
  })().finally(() => {
    analyzeStatusInFlight = null;
  });

  return analyzeStatusInFlight;
}

function finalizeSystemStatusEvaluation(
  { power, startups, processes, disk, temp, services, gaming, gpu },
  extraStateFields = null
) {
  const evaluation = evaluateScoreAndStatus({
    power,
    startups,
    processes,
    disk,
    temp,
    services,
    gaming,
    gpu,
  });

  const nowIso = new Date().toISOString();
  const checklist = buildPlainChecklist({ power, startups, processes, disk, temp, services, gaming, gpu });

  const updatedState = saveStoredSystemState({
    optimizationScore: evaluation.totalScore,
    systemStatus: evaluation.systemStatus,
    systemStatusLabel: evaluation.systemStatusLabel,
    statusReasons: evaluation.reasons,
    scoreBreakdown: evaluation.breakdown,
    checklist,
    analyzedAt: nowIso,
    ...(extraStateFields && typeof extraStateFields === 'object' ? extraStateFields : {}),
  });

  return {
    ...toPublicStatus(updatedState),
    details: {
      power,
      startups,
      processes,
      disk,
      temp,
      services,
      gaming,
      gpu,
    },
  };
}

/**
 * Lista "a prueba de novatos" de cada ajuste revisado, en lenguaje cotidiano,
 * indicando si ya está aplicado (applied: true) o si todavía falta.
 */
function buildPlainChecklist({ power, startups, processes, disk, temp, services, gaming, gpu }) {
  const gb = (bytes) => (bytes / (1024 * 1024 * 1024)).toFixed(1).replace('.', ',');
  return [
    {
      id: 'power',
      label: 'Potencia al máximo',
      applied: Boolean(power.isHighOrMax),
      appliedText: 'La PC usa toda su fuerza.',
      pendingText: 'La PC está en modo ahorro.',
    },
    {
      id: 'junk',
      label: 'Borrar archivos basura',
      applied: !temp.needsOptimize && !temp.isCritical,
      appliedText: 'No hay basura acumulada.',
      pendingText: `Hay ${gb(temp.totalBytes || 0)} GB para borrar.`,
    },
    {
      id: 'hidden',
      label: 'Cerrar programas escondidos',
      applied: !processes.needsOptimize,
      appliedText: 'No hay programas de más abiertos.',
      pendingText: `Hay ${processes.totalUnnecessary} programas de más abiertos.`,
    },
    {
      id: 'startup',
      label: 'Prendido más rápido',
      applied: !startups.needsOptimize,
      appliedText: 'Pocos programas se abren solos al prender.',
      pendingText: `${startups.heavyCount} programas se abren solos al prender la PC.`,
    },
    {
      id: 'game',
      label: 'Modo juego de Windows',
      applied: Boolean(gaming.gameModeActive),
      appliedText: 'Está prendido.',
      pendingText: 'Está apagado.',
    },
    {
      id: 'disk',
      label: 'Lugar libre en el disco',
      applied: !disk.needsOptimize && !disk.isCritical,
      appliedText: `Queda ${disk.freePercent}% libre.`,
      pendingText: `Solo queda ${disk.freePercent}% libre. Borrá fotos, videos o juegos que no uses.`,
      manual: true,
    },
    {
      id: 'services',
      label: 'Apagar funciones que no usás',
      applied: !services.reason,
      appliedText: 'Están apagadas.',
      pendingText: 'Algunas siguen funcionando.',
    },
    {
      id: 'gpu',
      label: 'Placa de video al día',
      applied: !gpu.reason,
      appliedText: gpu.isNvidia ? 'Está actualizada.' : 'No hace falta revisar nada.',
      pendingText: 'Hay que actualizarla desde la página de NVIDIA.',
      manual: true,
    },
  ];
}

/**
 * Forma pública y uniforme del estado que recibe la interfaz.
 */
function toPublicStatus(stored) {
  return {
    ok: true,
    optimizationScore: stored.optimizationScore ?? 50,
    systemStatus: stored.systemStatus || 'NECESITA_OPTIMIZAR',
    systemStatusLabel: stored.systemStatusLabel || 'NECESITA OPTIMIZAR',
    statusReasons: stored.statusReasons || ['Análisis inicial pendiente.'],
    scoreBreakdown: stored.scoreBreakdown || {},
    checklist: Array.isArray(stored.checklist) ? stored.checklist : [],
    lastOptimizationAt: stored.lastOptimizationAt || null,
    lastOptimizationType: stored.lastOptimizationType || null,
    lastOptimizationResult: stored.lastOptimizationResult || null,
    appliedChangesCount: stored.appliedChangesCount || 0,
    spaceFreedBytes: stored.spaceFreedBytes || 0,
    ramFreedBytes: stored.ramFreedBytes || 0,
    processesClosedCount: stored.processesClosedCount || 0,
    startupAppsDisabledCount: stored.startupAppsDisabledCount || 0,
    servicesModifiedCount: stored.servicesModifiedCount || 0,
    optimizedGamesCount: stored.optimizedGamesCount || 0,
    optimizedGames: Array.isArray(stored.optimizedGames) ? stored.optimizedGames : [],
    bottleneck: stored.bottleneck || 'NINGUNO',
    bottleneckLabel: stored.bottleneckLabel || 'Sin cuellos de botella críticos',
    aiSummary: stored.aiSummary || null,
    aiDiagnosis: stored.aiDiagnosis || null,
    xmpSuboptimal: Boolean(stored.xmpSuboptimal),
    lastUniversalReport: stored.lastUniversalReport || null,
    restoredAt: stored.restoredAt || null,
    analyzedAt: stored.analyzedAt || null,
  };
}

/**
 * Devuelve el estado actual del sistema. Si nunca se analizó, ejecuta el análisis.
 */
async function getSystemStatus() {
  const stored = getStoredSystemState();
  if (!stored.analyzedAt) {
    return analyzeSystemStatus();
  }
  return toPublicStatus(stored);
}

/**
 * Registra el éxito de una optimización y re-analiza inmediatamente el sistema.
 */
async function recordOptimizationSuccess({
  type = 'MODO TURBO',
  result = 'éxito',
  appliedChangesCount = null,
  spaceFreedBytes = 0,
  processesClosedCount = 0,
  startupAppsDisabledCount = 0,
  servicesModifiedCount = 0,
} = {}) {
  const nowIso = new Date().toISOString();
  const counts = historyService.getChangeCounts();
  const current = getStoredSystemState();

  const nextAppliedCount = appliedChangesCount !== null
    ? appliedChangesCount
    : (counts.appliedCount || current.appliedChangesCount || 0);

  saveStoredSystemState({
    lastOptimizationAt: nowIso,
    lastOptimizationType: type,
    lastOptimizationResult: result,
    appliedChangesCount: nextAppliedCount,
    spaceFreedBytes: (current.spaceFreedBytes || 0) + Number(spaceFreedBytes || 0),
    processesClosedCount: (current.processesClosedCount || 0) + Number(processesClosedCount || 0),
    startupAppsDisabledCount: (current.startupAppsDisabledCount || 0) + Number(startupAppsDisabledCount || 0),
    servicesModifiedCount: servicesModifiedCount || current.servicesModifiedCount || 0,
  });

  return analyzeSystemStatus();
}

/**
 * Registra la restauración a configuración original.
 * Garantiza que el estado pase a 'NECESITA_OPTIMIZAR'.
 */
async function recordRestoration() {
  const nowIso = new Date().toISOString();
  saveStoredSystemState({
    active: false,
    modeStatus: 'INACTIVO',
    restoredAt: nowIso,
  });

  const analysis = await analyzeSystemStatus();

  // Regla: Si el usuario restaura la configuración original, el estado debe pasar automáticamente a "NECESITA OPTIMIZAR"
  const reasons = [
    'Tu PC fue restaurada a como estaba antes.',
    ...(analysis.statusReasons || []).filter((r) => !r.includes('óptimo') && !r.includes('saludable')),
  ];

  let nextStatus = analysis.systemStatus;
  let nextLabel = analysis.systemStatusLabel;
  let nextScore = analysis.optimizationScore;

  if (nextStatus === 'OPTIMIZADO') {
    nextStatus = 'NECESITA_OPTIMIZAR';
    nextLabel = 'NECESITA OPTIMIZAR';
    nextScore = Math.min(nextScore, 74);
  }

  saveStoredSystemState({
    systemStatus: nextStatus,
    systemStatusLabel: nextLabel,
    optimizationScore: nextScore,
    statusReasons: reasons,
  });

  analysis.systemStatus = nextStatus;
  analysis.systemStatusLabel = nextLabel;
  analysis.optimizationScore = nextScore;
  analysis.statusReasons = reasons;

  return analysis;
}

module.exports = {
  DEFAULT_SYSTEM_STATE,
  getStoredSystemState,
  saveStoredSystemState,
  inspectPowerPlan,
  inspectStartupApps,
  inspectBackgroundProcesses,
  inspectDiskSpace,
  inspectTempFiles,
  inspectGamingServices,
  inspectGameModeAndTweaks,
  inspectGpuDriver,
  evaluateScoreAndStatus,
  buildPlainChecklist,
  toPublicStatus,
  analyzeSystemStatus,
  getSystemStatus,
  recordOptimizationSuccess,
  recordRestoration,
};
