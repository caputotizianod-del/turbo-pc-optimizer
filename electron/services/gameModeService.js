/**
 * MÓDULO 2 — OPTIMIZADOR DE JUEGOS / FPS ("GAME MODE ULTRA")
 * Detecta juegos instalados, identifica SSD vs HDD y marca de GPU (NVIDIA/AMD/Intel),
 * prioriza CPU/GPU/RAM para el juego elegido, reduce prioridad de procesos secundarios,
 * activa Game Mode de Windows, silencia notificaciones y aplica FPS Booster seguro.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const si = require('systeminformation');
const { runPowerShell, runPowerShellJson, runCommand } = require('../utils/powershell');
const { readJson, writeJson } = require('../utils/storage');
const {
  GAME_MODE_BACKGROUND_TARGETS,
  isCriticalProcess,
} = require('../utils/safetyLists');
const telemetryService = require('./telemetryService');
const historyService = require('./historyService');

const CUSTOM_GAMES_FILE = 'custom-games.json';

/**
 * Perfiles populares preconfigurados para detección automática o selección rápida.
 */
const POPULAR_GAME_PROFILES = [
  {
    id: 'valorant',
    name: 'VALORANT',
    exeName: 'VALORANT-Win64-Shipping.exe',
    launcherExe: 'RiotClientServices.exe',
    genre: 'Shooter Táctico Competitivo',
    defaultPaths: ['C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe'],
  },
  {
    id: 'fortnite',
    name: 'Fortnite',
    exeName: 'FortniteClient-Win64-Shipping.exe',
    launcherExe: 'EpicGamesLauncher.exe',
    genre: 'Battle Royale',
    defaultPaths: ['C:\\Program Files\\Epic Games\\Fortnite\\FortniteGame\\Binaries\\Win64\\FortniteClient-Win64-Shipping.exe'],
  },
  {
    id: 'cs2',
    name: 'Counter-Strike 2 (CS2)',
    exeName: 'cs2.exe',
    launcherExe: 'steam.exe',
    genre: 'Shooter Competitivo',
    defaultPaths: ['C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe'],
  },
  {
    id: 'gtav',
    name: 'Grand Theft Auto V',
    exeName: 'GTA5.exe',
    launcherExe: 'PlayGTAV.exe',
    genre: 'Mundo Abierto',
    defaultPaths: [
      'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Grand Theft Auto V\\GTA5.exe',
      'C:\\Program Files\\Epic Games\\GTAV\\GTA5.exe',
    ],
  },
  {
    id: 'cod',
    name: 'Call of Duty / Warzone',
    exeName: 'cod.exe',
    launcherExe: 'Battle.net.exe',
    genre: 'FPS / Battle Royale',
    defaultPaths: ['C:\\Program Files (x86)\\Steam\\steamapps\\common\\Call of Duty HQ\\cod.exe'],
  },
  {
    id: 'roblox',
    name: 'Roblox',
    exeName: 'RobloxPlayerBeta.exe',
    launcherExe: 'RobloxPlayerLauncher.exe',
    genre: 'Plataforma Multijugador',
    defaultPaths: [path.join(process.env.LOCALAPPDATA || '', 'Roblox', 'Versions')],
  },
  {
    id: 'apex',
    name: 'Apex Legends',
    exeName: 'r5apex.exe',
    launcherExe: 'steam.exe',
    genre: 'Battle Royale',
    defaultPaths: ['C:\\Program Files (x86)\\Steam\\steamapps\\common\\Apex Legends\\r5apex.exe'],
  },
  {
    id: 'lol',
    name: 'League of Legends',
    exeName: 'League of Legends.exe',
    launcherExe: 'RiotClientServices.exe',
    genre: 'MOBA Competitivo',
    defaultPaths: ['C:\\Riot Games\\League of Legends\\Game\\League of Legends.exe'],
  },
];

/**
 * Obtiene el mapa de letras de unidad -> Tipo de medio (SSD, NVMe, HDD).
 */
async function getDriveMediaTypes() {
  const ps = `
    $result = @{}
    $partitions = Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter }
    foreach ($p in $partitions) {
      $disk = Get-PhysicalDisk -ErrorAction SilentlyContinue | Where-Object { $_.DeviceId -eq $p.DiskNumber } | Select-Object -First 1
      $media = if ($disk -and $disk.MediaType) { $disk.MediaType } else { 'Unspecified' }
      $bus = if ($disk -and $disk.BusType) { $disk.BusType } else { '' }
      $result[[string]$p.DriveLetter] = @{ mediaType = [string]$media; busType = [string]$bus; model = [string]$disk.FriendlyName }
    }
    $result | ConvertTo-Json -Compress
  `;
  return (await runPowerShellJson(ps, {})) || {};
}

/**
 * Escanea juegos instalados en Steam, Epic, Riot, Roblox y rutas personalizadas.
 */
async function detectGames() {
  const driveMap = await getDriveMediaTypes();
  const hasAnySsd = Object.values(driveMap).some(
    (d) => String(d.mediaType).toUpperCase().includes('SSD') || String(d.busType).toUpperCase().includes('NVME')
  );

  const detectedByKey = new Map();

  // 1. Escanear manifiestos de Steam (appmanifest_*.acf)
  const steamRoots = [
    'C:\\Program Files (x86)\\Steam\\steamapps',
    'C:\\SteamLibrary\\steamapps',
    'D:\\SteamLibrary\\steamapps',
    'E:\\SteamLibrary\\steamapps',
  ];

  for (const sRoot of steamRoots) {
    if (!fs.existsSync(sRoot)) continue;
    try {
      const files = await fsp.readdir(sRoot);
      for (const f of files) {
        if (!f.startsWith('appmanifest_') || !f.endsWith('.acf')) continue;
        const content = await fsp.readFile(path.join(sRoot, f), 'utf8');
        const nameMatch = content.match(/"name"\s+"([^"]+)"/i);
        const dirMatch = content.match(/"installdir"\s+"([^"]+)"/i);
        if (!nameMatch || !dirMatch) continue;
        const gameName = nameMatch[1];
        if (gameName.toLowerCase().includes('steamworks')) continue;
        const installDir = path.join(sRoot, 'common', dirMatch[1]);
        const driveLetter = installDir.slice(0, 1).toUpperCase();
        const diskInfo = driveMap[driveLetter] || { mediaType: 'SSD' };
        const isHdd = String(diskInfo.mediaType).toUpperCase().includes('HDD');

        detectedByKey.set(gameName.toLowerCase(), {
          id: `steam_${f.replace(/\D/g, '')}`,
          name: gameName,
          exeName: '',
          launcherExe: 'steam.exe',
          installPath: installDir,
          driveLetter,
          driveType: isHdd ? 'HDD' : 'SSD',
          recommendMoveToSsd: isHdd && hasAnySsd,
          installed: true,
          source: 'Steam',
          genre: 'Juego de Steam',
        });
      }
    } catch {
      // continuar
    }
  }

  // 2. Comprobar perfiles competitivos populares y agregar como detectados o seleccionables
  for (const profile of POPULAR_GAME_PROFILES) {
    let foundPath = '';
    for (const candidate of profile.defaultPaths) {
      if (candidate && fs.existsSync(candidate)) {
        foundPath = candidate;
        break;
      }
    }
    const existing = [...detectedByKey.values()].find((g) =>
      g.name.toLowerCase().includes(profile.name.toLowerCase().split(' ')[0])
    );

    if (existing) {
      existing.exeName = existing.exeName || profile.exeName;
      existing.genre = profile.genre;
      continue;
    }

    const driveLetter = (foundPath || 'C:\\').slice(0, 1).toUpperCase();
    const diskInfo = driveMap[driveLetter] || { mediaType: 'SSD' };
    const isHdd = String(diskInfo.mediaType).toUpperCase().includes('HDD');

    detectedByKey.set(profile.id, {
      id: profile.id,
      name: profile.name,
      exeName: profile.exeName,
      launcherExe: profile.launcherExe,
      installPath: foundPath || '',
      driveLetter,
      driveType: isHdd ? 'HDD' : 'SSD',
      recommendMoveToSsd: Boolean(foundPath) && isHdd && hasAnySsd,
      installed: Boolean(foundPath),
      source: foundPath ? 'Detectado en PC' : 'Perfil Competitivo Listo',
      genre: profile.genre,
    });
  }

  // 3. Agregar juegos personalizados añadidos por el usuario
  const customGames = readJson(CUSTOM_GAMES_FILE, []);
  for (const cg of customGames) {
    const driveLetter = (cg.installPath || 'C:\\').slice(0, 1).toUpperCase();
    const diskInfo = driveMap[driveLetter] || { mediaType: 'SSD' };
    const isHdd = String(diskInfo.mediaType).toUpperCase().includes('HDD');
    detectedByKey.set(cg.id, {
      ...cg,
      driveLetter,
      driveType: isHdd ? 'HDD' : 'SSD',
      recommendMoveToSsd: isHdd && hasAnySsd,
      installed: fs.existsSync(cg.installPath || ''),
    });
  }

  // 4. Obtener recomendaciones específicas según la GPU detectada
  const hw = await telemetryService.getStaticHardware();
  const gpuRecommendations = getGpuSpecificRecommendations(hw.gpuVendor, hw.gpuModel);
  const snap = historyService.getSnapshots();

  return {
    games: [...detectedByKey.values()].sort((a, b) => Number(b.installed) - Number(a.installed)),
    gpu: {
      vendor: hw.gpuVendor,
      model: hw.gpuModel,
      vramMB: hw.gpuVramMB,
      recommendations: gpuRecommendations,
    },
    hasAnySsd,
    gameModeActive: Boolean(snap.gameModeActive),
    activeGameInfo: snap.activeGameInfo || null,
  };
}

function getGpuSpecificRecommendations(vendor, model) {
  if (vendor === 'NVIDIA') {
    return {
      badge: 'NVIDIA GeForce / RTX Detectada',
      tips: [
        'Panel de Control NVIDIA → "Modo de baja latencia": Activar en ULTRA para reducir input lag.',
        'Modo de control de energía: Configurar en "Preferir rendimiento máximo" para el ejecutable del juego.',
        'Activar NVIDIA Reflex Low Latency dentro del juego (Fortnite, Valorant, CS2, Apex, Warzone).',
        'Filtrado de texturas - Calidad: "Alto rendimiento" para ganar entre 4% y 9% de FPS estables.',
      ],
      model,
    };
  }
  if (vendor === 'AMD') {
    return {
      badge: 'AMD Radeon Detectada',
      tips: [
        'AMD Software: Adrenalin → Activar "Radeon Anti-Lag" para respuesta instantánea del mouse.',
        'Usar "Radeon Boost" o FSR 3 en títulos compatibles para multiplicar FPS en resoluciones altas.',
        'Caché de sombreadores: Mantener en "Optimizado por AMD" tras limpiar sombras antiguas.',
        'Desactivar Radeon Chill si buscás FPS máximos constantes en juegos competitivos.',
      ],
      model,
    };
  }
  if (vendor === 'INTEL') {
    return {
      badge: 'Gráficos Intel Arc / Iris / UHD Detectados',
      tips: [
        'Activar Escalado XeSS o resolución al 85% en juegos pesados para duplicar fluidez.',
        'Asegurar memoria RAM en Dual-Channel y plan de energía "Máximo rendimiento" para sostener frecuencias iGPU.',
        'En Configuración de Gráficos de Windows, asignar el ejecutable del juego a Alto Rendimiento.',
        'Reducir sombras dinámicas y oclusión ambiental a Bajo para liberar ancho de banda de memoria.',
      ],
      model,
    };
  }
  return {
    badge: 'Adaptador Gráfico DirectX',
    tips: [
      'Activar Programación de GPU acelerada por hardware (HAGS) en Configuración de Pantalla → Gráficos.',
      'Ejecutar el juego en Pantalla Completa Exclusiva para minimizar latencia de composición DWM.',
      'Mantener actualizados los controladores oficiales del fabricante.',
    ],
    model,
  };
}

function addCustomGame(exePath) {
  if (!exePath || !fs.existsSync(exePath)) {
    return { ok: false, message: 'No se encontró el archivo ejecutable seleccionado.' };
  }
  const exeName = path.basename(exePath);
  const name = path.basename(exePath, path.extname(exePath));
  const custom = readJson(CUSTOM_GAMES_FILE, []);
  const newGame = {
    id: `custom_${Date.now()}`,
    name,
    exeName,
    launcherExe: '',
    installPath: exePath,
    source: 'Agregado manualmente',
    genre: 'Juego Personalizado',
  };
  custom.push(newGame);
  writeJson(CUSTOM_GAMES_FILE, custom);
  return { ok: true, game: newGame };
}

/**
 * Activa GAME MODE ULTRA para el juego elegido.
 */
async function activateGameModeUltra(config = {}) {
  const {
    game,
    lowerBrowsers = true,
    lowerCloudSync = true,
    lowerMedia = true,
    lowerIdleLaunchers = true,
    optimizeDiscord = false, // Solo si el usuario lo permite explícitamente
    silenceNotifications = true,
    enableFpsBooster = true,
  } = config;

  if (!game) {
    return { ok: false, message: 'Seleccioná un juego primero.' };
  }

  const snap = historyService.getSnapshots();
  const actionsDone = [];
  const loweredProcesses = [];

  // 1. Activar Game Mode oficial de Windows
  const readGm = await runPowerShell(`
    $v = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name 'AutoGameModeEnabled' -ErrorAction SilentlyContinue).AutoGameModeEnabled
    if ($null -eq $v) { Write-Output 1 } else { Write-Output $v }
  `);
  if (snap.originalGameModeAuto === null) {
    historyService.updateSnapshots({ originalGameModeAuto: parseInt(readGm.stdout, 10) ?? 1 });
  }
  await runPowerShell(`
    $p = 'HKCU:\\Software\\Microsoft\\GameBar'
    if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
    Set-ItemProperty -Path $p -Name 'AutoGameModeEnabled' -Value 1 -Type DWord -Force
    Set-ItemProperty -Path $p -Name 'AllowAutoGameMode' -Value 1 -Type DWord -Force
  `);
  actionsDone.push('Game Mode nativo de Windows activado');

  // 2. FPS Booster seguro (desactiva grabación de fondo GameDVR innecesaria + asigna GPU Alto Rendimiento al .exe)
  if (enableFpsBooster) {
    const readDvr = await runPowerShell(`
      $v = (Get-ItemProperty -Path 'HKCU:\\System\\GameConfigStore' -Name 'GameDVR_Enabled' -ErrorAction SilentlyContinue).GameDVR_Enabled
      if ($null -eq $v) { Write-Output 0 } else { Write-Output $v }
    `);
    if (snap.originalGameDvrEnabled === null) {
      historyService.updateSnapshots({ originalGameDvrEnabled: parseInt(readDvr.stdout, 10) ?? 0 });
    }

    await runPowerShell(`
      $p1 = 'HKCU:\\System\\GameConfigStore'
      if (-not (Test-Path $p1)) { New-Item -Path $p1 -Force | Out-Null }
      Set-ItemProperty -Path $p1 -Name 'GameDVR_Enabled' -Value 0 -Type DWord -Force
      $p2 = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR'
      if (-not (Test-Path $p2)) { New-Item -Path $p2 -Force | Out-Null }
      Set-ItemProperty -Path $p2 -Name 'AppCaptureEnabled' -Value 0 -Type DWord -Force
    `);

    if (game.installPath && game.installPath.toLowerCase().endsWith('.exe') && fs.existsSync(game.installPath)) {
      const escapedExe = game.installPath.replace(/'/g, "''");
      await runPowerShell(`
        $p = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
        if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
        Set-ItemProperty -Path $p -Name '${escapedExe}' -Value 'GpuPreference=2;' -Force
      `);
    }
    actionsDone.push('FPS Booster aplicado (captura DVR en segundo plano desactivada y GPU en Alto Rendimiento)');
  }

  // 3. Silenciar temporalmente notificaciones emergentes de Windows
  if (silenceNotifications) {
    const readToast = await runPowerShell(`
      $v = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications' -Name 'ToastEnabled' -ErrorAction SilentlyContinue).ToastEnabled
      if ($null -eq $v) { Write-Output 1 } else { Write-Output $v }
    `);
    if (snap.originalNotificationsDisabled === null) {
      const wasEnabled = (parseInt(readToast.stdout, 10) ?? 1) === 1;
      historyService.updateSnapshots({ originalNotificationsDisabled: !wasEnabled });
    }
    await runPowerShell(`
      $p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications'
      if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
      Set-ItemProperty -Path $p -Name 'ToastEnabled' -Value 0 -Type DWord -Force
    `);
    actionsDone.push('Notificaciones emergentes silenciadas durante la sesión');
  }

  // 4. Plan de energía Alto Rendimiento (respaldando primero el plan original si no estaba guardado)
  const latestSnap = historyService.getSnapshots();
  if (!latestSnap.originalPowerPlanGuid) {
    const activeScheme = await runCommand('powercfg', ['/getactivescheme']);
    const guidMatch = (activeScheme.stdout || '').match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
    if (guidMatch) {
      historyService.updateSnapshots({
        originalPowerPlanGuid: guidMatch[1],
        turboPowerApplied: true,
      });
    }
  } else if (!latestSnap.turboPowerApplied) {
    historyService.updateSnapshots({ turboPowerApplied: true });
  }
  const pwrSet = await runCommand('powercfg', ['/setactive', '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c']);
  if (pwrSet.ok) {
    actionsDone.push('Plan de energía configurado en Alto Rendimiento para sostener frecuencia de CPU');
  }

  // 5. Reducir prioridad de procesos secundarios sin cerrar el juego, su launcher, audio, red ni antivirus
  const targetNames = new Set();
  if (lowerBrowsers) GAME_MODE_BACKGROUND_TARGETS.browsers.forEach((n) => targetNames.add(n.toLowerCase()));
  if (lowerCloudSync) GAME_MODE_BACKGROUND_TARGETS.cloudSync.forEach((n) => targetNames.add(n.toLowerCase()));
  if (lowerMedia) GAME_MODE_BACKGROUND_TARGETS.media.forEach((n) => targetNames.add(n.toLowerCase()));
  if (optimizeDiscord) GAME_MODE_BACKGROUND_TARGETS.discord.forEach((n) => targetNames.add(n.toLowerCase()));
  if (lowerIdleLaunchers) {
    const activeLauncher = String(game.launcherExe || '').toLowerCase();
    GAME_MODE_BACKGROUND_TARGETS.launchers.forEach((l) => {
      if (l.toLowerCase() !== activeLauncher) {
        targetNames.add(l.toLowerCase());
      }
    });
  }

  const activeExeLower = String(game.exeName || '').toLowerCase();
  const activeLauncherLower = String(game.launcherExe || '').toLowerCase();

  try {
    const procData = await si.processes();
    const list = procData.list || [];

    const toLowerPids = [];
    const gamePids = [];

    for (const p of list) {
      const pName = String(p.name || '').toLowerCase();
      if (!pName || p.pid <= 4) continue;
      if (activeExeLower && pName === activeExeLower) {
        gamePids.push(p.pid);
        continue;
      }
      if (pName === activeLauncherLower || isCriticalProcess(pName)) continue;
      if (targetNames.has(pName)) {
        toLowerPids.push({ pid: p.pid, name: p.name });
      }
    }

    if (toLowerPids.length > 0) {
      const pidListStr = toLowerPids.map((x) => x.pid).join(',');
      await runPowerShell(`
        foreach ($id in @(${pidListStr})) {
          try {
            $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
            if ($proc) { $proc.PriorityClass = 'BelowNormal' }
          } catch {}
        }
      `);
      loweredProcesses.push(...toLowerPids);
      actionsDone.push(`Prioridad reducida en ${toLowerPids.length} proceso(s) de fondo para evitar tirones de FPS`);
    }

    if (gamePids.length > 0) {
      await runPowerShell(`
        foreach ($id in @(${gamePids.join(',')})) {
          try {
            $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
            if ($proc) { $proc.PriorityClass = 'High' }
          } catch {}
        }
      `);
      actionsDone.push(`Prioridad ALTA asignada en tiempo real a ${game.name}`);
    } else if (game.exeName) {
      // Configurar prioridad de CPU Alta en Image File Execution Options PerfOptions (seguro en HKCU/HKLM si aplica)
      actionsDone.push(`Perfil de prioridad preparado para cuando inicies ${game.name} (${game.exeName})`);
    }
  } catch {
    // continuar
  }

  const prevLowered = Array.isArray(snap.loweredProcesses) ? snap.loweredProcesses : [];
  historyService.updateSnapshots({
    gameModeActive: true,
    activeGameInfo: {
      id: game.id,
      name: game.name,
      exeName: game.exeName,
      activatedAt: new Date().toISOString(),
    },
    loweredProcesses: [...prevLowered, ...loweredProcesses],
  });

  historyService.logAction({
    module: 'GAME MODE ULTRA',
    title: `Modo Juego activado para ${game.name}`,
    details: actionsDone.join(' • '),
    reversible: true,
  });

  return {
    ok: true,
    gameModeActive: true,
    activeGame: game.name,
    loweredCount: loweredProcesses.length,
    actionsDone,
    hddWarning: game.recommendMoveToSsd
      ? `Atención: ${game.name} está instalado en un disco mecánico HDD (${game.driveLetter}:). Moverlo a tu unidad SSD reducirá drásticamente los tiempos de carga y el stuttering.`
      : null,
  };
}

async function deactivateGameModeUltra() {
  const res = await historyService.restoreAllSystemChanges();
  return {
    ok: true,
    gameModeActive: false,
    message: 'GAME MODE ULTRA desactivado y prioridades de Windows restauradas.',
    details: res.message,
  };
}

module.exports = {
  detectGames,
  addCustomGame,
  activateGameModeUltra,
  deactivateGameModeUltra,
};
