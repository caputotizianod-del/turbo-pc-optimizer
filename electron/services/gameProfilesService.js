/**
 * MÓDULO UNIVERSAL DE JUEGOS — DETECCIÓN MULTIPLATAFORMA Y PERFILES UNIVERSALES
 * Detecta cualquier juego instalado desde:
 * - Steam, Epic Games, Riot Client, Battle.net, Ubisoft Connect, GOG Galaxy, EA App,
 *   Xbox / Microsoft Store, carpetas manuales y ejecutables (.exe) agregados por el usuario.
 * Clasifica automáticamente (Competitivo / esports, AAA / pesado, Liviano / indie, Emulador / viejo),
 * permite cambiar clasificación manualmente, aplica los 4 perfiles universales de forma 100% segura
 * y reversible (sin tocar anti-cheats, binarios ni partidas guardadas).
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const si = require('systeminformation');
const { runCommand, runPowerShell, runPowerShellJson } = require('../utils/powershell');
const { readJson, writeJson, getDataDir } = require('../utils/storage');
const {
  detectGameAntiCheat,
  isSafeUserGameConfigPath,
} = require('../utils/safetyLists');
const telemetryService = require('./telemetryService');
const historyService = require('./historyService');

let electronShell = null;
try {
  const electronMod = require('electron');
  if (electronMod && typeof electronMod === 'object' && electronMod.shell) {
    electronShell = electronMod.shell;
  }
} catch {
  electronShell = null;
}

const PROFILES_STATE_FILE = 'game-profiles-state.json';
const CUSTOM_GAMES_FILE = 'custom-games.json';
const CUSTOM_FOLDERS_FILE = 'custom-game-folders.json';

// Caché en memoria de la última detección y metadatos costosos para evitar bloqueos del hilo principal
let lastDetectedGamesMap = new Map();
let monitorContextCache = { ts: 0, data: null, inFlight: null };
let driveMediaCache = { ts: 0, data: null, inFlight: null };
let launcherRegistryCache = { ts: 0, data: null, inFlight: null };
let detectGamesCache = { ts: 0, dataDir: '', games: null, inFlight: null };
const exeDiscoveryCache = new Map();
const dirSizeCache = new Map();
let localAppDataIndexCache = { ts: 0, dirPath: '', map: null };

function invalidateGamesCache() {
  detectGamesCache.ts = 0;
  detectGamesCache.games = null;
}

async function getRunningExeNameSetFast() {
  try {
    const res = await runCommand('tasklist', ['/FO', 'CSV', '/NH'], 3500);
    if (res.ok && res.stdout) {
      const set = new Set();
      const lines = res.stdout.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line || line[0] !== '"') continue;
        const endQuote = line.indexOf('"', 1);
        if (endQuote > 1) {
          set.add(line.slice(1, endQuote).toLowerCase());
        }
      }
      if (set.size > 0) return set;
    }
  } catch {}
  try {
    const procData = await si.processes();
    return new Set((procData.list || []).map((p) => String(p.name || '').toLowerCase()));
  } catch {
    return new Set();
  }
}

async function isSingleExeRunningFast(exeName) {
  if (!exeName) return false;
  const cleanExe = path.basename(exeName).trim();
  if (!cleanExe) return false;
  try {
    const res = await runCommand('tasklist', ['/FI', `IMAGENAME eq ${cleanExe}`, '/FO', 'CSV', '/NH'], 2500);
    if (res.ok && res.stdout) {
      return res.stdout.toLowerCase().includes(`"${cleanExe.toLowerCase()}"`);
    }
  } catch {}
  const all = await getRunningExeNameSetFast();
  return all.has(cleanExe.toLowerCase());
}

const GAME_CATEGORIES = {
  COMPETITIVO: {
    id: 'COMPETITIVO',
    label: 'Competitivo / esports',
    recommendedProfile: 'COMPETITIVO',
  },
  AAA: {
    id: 'AAA',
    label: 'AAA / juego pesado',
    recommendedProfile: 'EQUILIBRADO',
  },
  LIVIANO: {
    id: 'LIVIANO',
    label: 'Liviano / indie',
    recommendedProfile: 'EQUILIBRADO',
  },
  EMULADOR: {
    id: 'EMULADOR',
    label: 'Emulador o juego viejo',
    recommendedProfile: 'COMPETITIVO',
  },
};

const UNIVERSAL_PROFILES = {
  COMPETITIVO: {
    id: 'COMPETITIVO',
    label: 'Competitivo',
    description: 'Máximo FPS, mínima latencia, V-Sync apagado, Reflex si está disponible, prioridad alta, gráficos bajos/competitivos y resolución nativa.',
  },
  EQUILIBRADO: {
    id: 'EQUILIBRADO',
    label: 'Equilibrado',
    description: 'Buena imagen y buen rendimiento, texturas según tu VRAM real, sombras/efectos moderados y DLSS/FSR recomendado.',
  },
  VISUAL: {
    id: 'VISUAL',
    label: 'Visual',
    description: 'Prioridad a gráficos altos: conserva la calidad visual del juego y solo optimiza Windows, energía y prioridad de GPU.',
  },
  MAX_RENDIMIENTO: {
    id: 'MAX_RENDIMIENTO',
    label: 'Máximo Rendimiento',
    description: 'Para PCs ajustadas o juegos muy pesados: gráficos mínimos seguros y máxima fluidez posible.',
  },
};

const IGNORED_EXE_SUBSTRINGS = [
  'unins', 'uninstall', 'crash', 'report', 'redist', 'vcredist', 'dxsetup',
  'directx', 'dotnet', 'easyanticheat', 'battleye', 'beservice', 'beclient',
  'vanguard', 'vgk', 'launcher', 'updater', 'update', 'patcher', 'helper',
  'cefprocess', 'unitycrashhandler', 'ue4prereq', 'ueprereq', 'prereq',
  'benchmark', 'config', 'setup', 'install', 'activation', 'cleanup',
];

const NON_GAME_NAME_SUBSTRINGS = [
  'steamworks common redistributables',
  'proton ',
  'steam linux runtime',
  'steamvr',
  'wallpaper engine',
  'soundtrack',
  'dedicated server',
  'sdk',
  'mod tools',
  'authoring tools',
  'directx',
  'visual c++',
  'microsoft edge',
  'nvidia ',
  'amd software',
  'intel(r)',
  'realtek',
  'discord',
  'spotify',
  'obs studio',
  'overwolf',
];

const COMPETITIVE_KEYWORDS = [
  'counter-strike', 'cs2', 'csgo', 'valorant', 'fortnite', 'apex legends',
  'rainbow six', 'overwatch', 'rocket league', 'league of legends', 'dota 2',
  'pubg', 'call of duty', 'warzone', 'marvel rivals', 'the finals', 'deadlock',
  'brawlhalla', 'osu!', 'street fighter', 'tekken', 'mortal kombat', 'ea sports fc',
  'fifa', 'efootball', 'halo infinite', 'paladins', 'smite', 'team fortress 2',
  'rust', 'escape from tarkov', 'delta force', 'fragpunk', 'strinova', 'xdefiant',
];

const EMULATOR_OR_RETRO_KEYWORDS = [
  'retroarch', 'dolphin', 'pcsx2', 'rpcs3', 'ryujinx', 'yuzu', 'cemu', 'citra',
  'ppsspp', 'duckstation', 'desmume', 'melonDS', 'mame', 'dosbox', 'scummvm',
  'bluestacks', 'ldplayer', 'nox', 'gameloop', 'half-life', 'counter-strike 1.6',
  'age of empires ii', 'warcraft iii', 'starcraft', 'diablo ii', 'doom 64', 'quake',
];

const AAA_HEAVY_KEYWORDS = [
  'cyberpunk', 'red dead redemption', 'grand theft auto', 'gta v', 'hogwarts legacy',
  'alan wake', 'starfield', 'elden ring', 'black myth', 'wukong', 'god of war',
  'spider-man', 'the last of us', 'horizon', 'assassin\'s creed', 'far cry',
  'resident evil', 'monster hunter', 'baldur\'s gate 3', 'forza horizon',
  'flight simulator', 'stalker 2', 'silent hill 2', 'helldivers 2', 'battlefield',
  'ark:', 'witcher 3', 'metro exodus', 'death stranding', 'ghost of tsushima',
  'diablo iv', 'final fantasy', 'star wars jedi', 'avatar:', 'indiana jones',
];

function getBackupsDir() {
  const dir = path.join(getDataDir(), 'GameProfilesBackups');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getProfilesState() {
  return readJson(PROFILES_STATE_FILE, {});
}

function saveProfilesState(state) {
  writeJson(PROFILES_STATE_FILE, state);
  invalidateGamesCache();
  return state;
}

function normalizeProfileType(profileType = 'COMPETITIVO') {
  const upper = String(profileType || '').toUpperCase().trim();
  if (upper === 'COMPETITIVO_RANKED' || upper === 'COMPETITIVO') return 'COMPETITIVO';
  if (upper === 'EQUILIBRADO' || upper === 'BALANCED') return 'EQUILIBRADO';
  if (upper === 'VISUAL' || upper === 'CALIDAD') return 'VISUAL';
  if (upper === 'MAX_RENDIMIENTO' || upper === 'MAXIMO_RENDIMIENTO' || upper === 'RENDIMIENTO') {
    return 'MAX_RENDIMIENTO';
  }
  return 'COMPETITIVO';
}

/**
 * Clasificación automática inteligente de cualquier juego detectado.
 */
function classifyGameAutomatically(game = {}) {
  const text = `${game.name || ''} ${game.mainExe || ''} ${game.installDir || ''}`.toLowerCase();
  const sizeGB = (Number(game.sizeBytes) || 0) / (1024 * 1024 * 1024);

  if (EMULATOR_OR_RETRO_KEYWORDS.some((kw) => text.includes(kw.toLowerCase()))) {
    return 'EMULADOR';
  }
  if (COMPETITIVE_KEYWORDS.some((kw) => text.includes(kw.toLowerCase()))) {
    return 'COMPETITIVO';
  }
  if (AAA_HEAVY_KEYWORDS.some((kw) => text.includes(kw.toLowerCase())) || sizeGB >= 35) {
    return 'AAA';
  }
  if (sizeGB > 0 && sizeGB <= 6) {
    return 'LIVIANO';
  }
  // Si pesa entre 6 GB y 35 GB sin palabras clave específicas:
  return sizeGB >= 20 ? 'AAA' : 'LIVIANO';
}

/**
 * Permite al usuario cambiar manualmente la clasificación de un juego.
 */
function setGameCategory(gameId, category) {
  const cleanCat = String(category || '').toUpperCase().trim();
  if (!GAME_CATEGORIES[cleanCat] && cleanCat !== 'AUTO') {
    return { ok: false, message: `Categoría inválida: ${category}` };
  }
  const state = getProfilesState();
  const current = state[gameId] || {};
  if (cleanCat === 'AUTO') {
    delete current.manualCategory;
  } else {
    current.manualCategory = cleanCat;
  }
  state[gameId] = current;
  saveProfilesState(state);
  return {
    ok: true,
    gameId,
    category: cleanCat,
    categoryLabel: cleanCat === 'AUTO' ? 'Automática' : GAME_CATEGORIES[cleanCat].label,
  };
}

/**
 * 1. DETECCIÓN DE HARDWARE, MONITOR Y TASA DE REFRESCO (Hz)
 * Con caché de 5 minutos y deduplicación en vuelo para evitar re-enumerar EDID/monitores (3s+).
 */
async function getMonitorAndHardwareContext(force = false) {
  const now = Date.now();
  if (!force && monitorContextCache.data && now - monitorContextCache.ts < 300000) {
    return monitorContextCache.data;
  }
  if (!force && monitorContextCache.inFlight) {
    return monitorContextCache.inFlight;
  }

  monitorContextCache.inFlight = (async () => {
    let primaryResX = 1920;
    let primaryResY = 1080;
    let refreshRate = 144;
    let monitorModel = 'Monitor Principal';
    let isDisplayPort = false;
    let allMonitors = [];

    try {
      const gfx = await si.graphics();
      if (Array.isArray(gfx.displays) && gfx.displays.length > 0) {
        allMonitors = gfx.displays.map((d, idx) => {
          const rawRate = Math.round(d.currentRefreshRate || 60);
          const rate = rawRate === 143 ? 144 : rawRate === 164 ? 165 : rawRate === 239 ? 240 : rawRate;
          const resX = d.currentResX || d.resolutionX || 1920;
          const resY = d.currentResY || d.resolutionY || 1080;
          const isMain = Boolean(d.main || idx === 0);
          if (isMain) {
            primaryResX = resX;
            primaryResY = resY;
            refreshRate = rate;
            monitorModel = `${d.vendor || ''} ${d.model || 'Display'}`.trim();
            isDisplayPort =
              String(d.connection || '').toUpperCase().includes('DP') ||
              String(d.connection || '').toUpperCase().includes('DISPLAYPORT');
          }
          return {
            id: d.displayId || `mon_${idx}`,
            name: `${d.vendor || ''} ${d.model || 'Monitor'}`.trim(),
            resX,
            resY,
            refreshRate: rate,
            isMain,
            connection: d.connection || 'HDMI/DP',
          };
        });
      }
    } catch {}

    if (!refreshRate || refreshRate === 60) {
      try {
        const wmiRes = await runPowerShellJson(`
          Get-CimInstance -ClassName Win32_VideoController -ErrorAction SilentlyContinue |
            Select-Object CurrentHorizontalResolution, CurrentVerticalResolution, CurrentRefreshRate |
            ConvertTo-Json -Compress
        `, null, 3000);
        if (wmiRes) {
          const item = Array.isArray(wmiRes) ? wmiRes[0] : wmiRes;
          if (item.CurrentRefreshRate) {
            const rawRate = Number(item.CurrentRefreshRate);
            refreshRate = rawRate === 143 ? 144 : rawRate === 164 ? 165 : rawRate === 239 ? 240 : rawRate;
          }
          if (item.CurrentHorizontalResolution) primaryResX = Number(item.CurrentHorizontalResolution);
          if (item.CurrentVerticalResolution) primaryResY = Number(item.CurrentVerticalResolution);
        }
      } catch {}
    }

    // Estándar competitivo VRR / G-Sync / Reflex: Hz - 3 (mínimo 60 FPS)
    const recommendedFpsCap = Math.max(60, refreshRate - 3);
    const hw = await telemetryService.getStaticHardware();

    const result = {
      primaryMonitor: {
        model: monitorModel,
        resolutionX: primaryResX,
        resolutionY: primaryResY,
        refreshRate,
        isDisplayPort,
        recommendedFpsCap,
      },
      monitors: allMonitors,
      hasGsyncOrFreeSync: refreshRate >= 120,
      primaryResX,
      primaryResY,
      refreshRate,
      recommendedFpsCap,
      monitorModel,
      gpuName: hw.gpuModel || 'Placa Gráfica',
      hasNvidia: hw.gpuVendor === 'NVIDIA',
      gpu: {
        vendor: hw.gpuVendor,
        model: hw.gpuModel,
        vramMB: hw.gpuVramMB,
        isNvidia: hw.gpuVendor === 'NVIDIA',
        isAmd: hw.gpuVendor === 'AMD',
        isIntel: hw.gpuVendor === 'INTEL',
      },
    };
    monitorContextCache.data = result;
    monitorContextCache.ts = Date.now();
    return result;
  })().finally(() => {
    monitorContextCache.inFlight = null;
  });

  return monitorContextCache.inFlight;
}

/**
 * Busca el ejecutable principal (.exe) dentro de una carpeta de juego (profundidad acotada <= 3),
 * eligiendo el ejecutable de juego real más probable (descartando crash handlers, EAC, desinstaladores).
 */
function findMainExecutable(installDir, preferredHint = '') {
  if (!installDir || !fs.existsSync(installDir)) return { mainExe: '', mainExePath: '' };

  if (preferredHint) {
    const directCandidate = path.isAbsolute(preferredHint)
      ? preferredHint
      : path.join(installDir, preferredHint);
    if (fs.existsSync(directCandidate) && directCandidate.toLowerCase().endsWith('.exe')) {
      return {
        mainExe: path.basename(directCandidate),
        mainExePath: directCandidate,
      };
    }
  }

  const cacheKey = `${path.resolve(installDir).toLowerCase()}::${preferredHint}`;
  const cached = exeDiscoveryCache.get(cacheKey);
  if (cached && cached.mainExePath && fs.existsSync(cached.mainExePath)) {
    return cached;
  }

  const candidates = [];
  function scanDir(dir, depth) {
    if (depth > 3 || candidates.length > 40) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isFile() && e.name.toLowerCase().endsWith('.exe')) {
        const lower = e.name.toLowerCase();
        if (IGNORED_EXE_SUBSTRINGS.some((sub) => lower.includes(sub))) continue;
        let size = 0;
        let mtimeMs = 0;
        try {
          const st = fs.statSync(full);
          size = st.size;
          mtimeMs = Math.max(st.mtimeMs || 0, st.atimeMs || 0);
        } catch {}
        // Preferir binarios Win64 / Shipping o el ejecutable más pesado
        const shippingBonus = lower.includes('shipping') || lower.includes('win64') ? 50 * 1024 * 1024 : 0;
        candidates.push({
          name: e.name,
          fullPath: full,
          score: size + shippingBonus - depth * (5 * 1024 * 1024),
          mtimeMs,
        });
      } else if (e.isDirectory() && depth < 3) {
        const dLow = e.name.toLowerCase();
        if (
          dLow === 'redist' ||
          dLow === '_commonredist' ||
          dLow === 'directx' ||
          dLow === 'easyanticheat' ||
          dLow === 'battleye' ||
          dLow === 'crashreporter' ||
          dLow.startsWith('.')
        ) {
          continue;
        }
        scanDir(full, depth + 1);
      }
    }
  }

  scanDir(installDir, 0);
  if (candidates.length === 0) return { mainExe: '', mainExePath: '' };
  candidates.sort((a, b) => b.score - a.score);
  const found = {
    mainExe: candidates[0].name,
    mainExePath: candidates[0].fullPath,
    lastTouchedMs: candidates[0].mtimeMs || 0,
  };
  exeDiscoveryCache.set(cacheKey, found);
  return found;
}

function estimateDirSizeFast(dirPath, maxDepth = 2) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  const cacheKey = `${path.resolve(dirPath).toLowerCase()}:${maxDepth}`;
  const cached = dirSizeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 600000) {
    return cached.size;
  }

  let total = 0;
  let visited = 0;
  function walk(curr, depth) {
    if (depth > maxDepth || visited > 200) return;
    let entries;
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      visited += 1;
      if (visited > 200) break;
      const full = path.join(curr, e.name);
      try {
        if (e.isFile()) {
          total += fs.statSync(full).size;
        } else if (e.isDirectory() && depth < maxDepth) {
          walk(full, depth + 1);
        }
      } catch {}
    }
  }
  walk(dirPath, 0);
  dirSizeCache.set(cacheKey, { ts: Date.now(), size: total });
  return total;
}

function getLastPlayedIso(installDir, mainExePath, fallbackUnixSec = 0) {
  if (fallbackUnixSec > 0) {
    return new Date(fallbackUnixSec * 1000).toISOString();
  }
  const target = mainExePath && fs.existsSync(mainExePath) ? mainExePath : installDir;
  if (target && fs.existsSync(target)) {
    try {
      const st = fs.statSync(target);
      const latest = Math.max(st.atimeMs || 0, st.mtimeMs || 0);
      if (latest > 0) return new Date(latest).toISOString();
    } catch {}
  }
  return null;
}

async function getDriveMediaMap() {
  const now = Date.now();
  if (driveMediaCache.data && now - driveMediaCache.ts < 300000) {
    return driveMediaCache.data;
  }
  if (driveMediaCache.inFlight) return driveMediaCache.inFlight;

  driveMediaCache.inFlight = (async () => {
    try {
      const ps = `
        $disks = @{}
        Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
          $disks[[string]$_.DeviceId] = $_
        }
        $res = @{}
        Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object {
          $disk = $disks[[string]$_.DiskNumber]
          $media = if ($disk -and $disk.MediaType) { [string]$disk.MediaType } else { 'SSD' }
          $bus = if ($disk -and $disk.BusType) { [string]$disk.BusType } else { '' }
          if ($bus -match 'NVMe') {
            $res[[string]$_.DriveLetter] = 'NVMe'
          } elseif ($media -match 'HDD') {
            $res[[string]$_.DriveLetter] = 'HDD'
          } else {
            $res[[string]$_.DriveLetter] = 'SSD'
          }
        }
        $res | ConvertTo-Json -Compress
      `;
      const map = (await runPowerShellJson(ps, {}, 8000)) || {};
      driveMediaCache.data = map;
      driveMediaCache.ts = Date.now();
      return map;
    } catch {
      return driveMediaCache.data || { C: 'SSD' };
    } finally {
      driveMediaCache.inFlight = null;
    }
  })();

  return driveMediaCache.inFlight;
}

function resolveDriveType(targetPath, partitions = {}) {
  const driveLetter = String(targetPath || 'C').slice(0, 1).toUpperCase();
  const raw = String(partitions[driveLetter] || 'SSD').toUpperCase();
  let driveType = 'SSD';
  if (raw.includes('NVME')) driveType = 'NVMe';
  else if (raw.includes('HDD')) driveType = 'HDD';
  return { driveLetter, driveType };
}

function getMountedDriveRoots() {
  const roots = [];
  for (let code = 67; code <= 90; code += 1) {
    const letter = String.fromCharCode(code);
    const root = `${letter}:\\`;
    try {
      if (fs.existsSync(root)) roots.push(root);
    } catch {}
  }
  return roots.length > 0 ? roots : ['C:\\'];
}

function isNonGameEntry(name = '') {
  const lower = String(name || '').toLowerCase().trim();
  if (!lower) return true;
  return NON_GAME_NAME_SUBSTRINGS.some((sub) => lower.includes(sub));
}

/**
 * Consulta en una sola pasada de PowerShell los registros de launchers:
 * Steam, Ubisoft Connect, GOG Galaxy, EA App, Battle.net y paquetes Xbox/Store.
 */
async function queryLauncherRegistriesAndStore() {
  const now = Date.now();
  if (launcherRegistryCache.data && now - launcherRegistryCache.ts < 30000) {
    return launcherRegistryCache.data;
  }
  if (launcherRegistryCache.inFlight) return launcherRegistryCache.inFlight;

  launcherRegistryCache.inFlight = (async () => {
    const ps = `
      $ErrorActionPreference = 'SilentlyContinue'
      $steamReg = (Get-ItemProperty -Path 'HKCU:\\Software\\Valve\\Steam' -ErrorAction SilentlyContinue).SteamPath

      $ubisoft = @()
      Get-ChildItem 'HKLM:\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs' -ErrorAction SilentlyContinue | ForEach-Object {
        $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
        if ($p -and $p.InstallDir) {
          $ubisoft += [PSCustomObject]@{ id = $_.PSChildName; installDir = [string]$p.InstallDir }
        }
      }

      $gog = @()
      Get-ChildItem 'HKLM:\\SOFTWARE\\WOW6432Node\\GOG.com\\Games' -ErrorAction SilentlyContinue | ForEach-Object {
        $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
        if ($p -and $p.path) {
          $gog += [PSCustomObject]@{
            id = [string]($p.gameID | Select-Object -First 1)
            name = [string]$p.gameName
            installDir = [string]$p.path
            exe = [string]$p.exe
          }
        }
      }

      $ea = @()
      Get-ChildItem 'HKLM:\\SOFTWARE\\WOW6432Node\\EA Games' -ErrorAction SilentlyContinue | ForEach-Object {
        $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
        if ($p -and $p.'Install Dir') {
          $ea += [PSCustomObject]@{ name = [string]$p.DisplayName; installDir = [string]$p.'Install Dir' }
        }
      }

      $uninstPaths = @(
        'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
        'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
        'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
      )
      $launcherGames = @()
      Get-ItemProperty $uninstPaths -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and $_.InstallLocation } | ForEach-Object {
        $pub = [string]$_.Publisher
        $loc = [string]$_.InstallLocation
        $uninst = [string]$_.UninstallString
        $launcherTag = $null
        if ($pub -match 'Blizzard|Activision' -or $uninst -match 'Battle\\.net') { $launcherTag = 'Battle.net' }
        elseif ($pub -match 'Ubisoft' -or $loc -match 'Ubisoft') { $launcherTag = 'Ubisoft Connect' }
        elseif ($pub -match 'Electronic Arts|EA ' -or $loc -match 'EA Games|Origin Games') { $launcherTag = 'EA App' }
        elseif ($pub -match 'GOG\\.com' -or $loc -match 'GOG Galaxy') { $launcherTag = 'GOG Galaxy' }
        elseif ($pub -match 'Riot Games' -or $loc -match 'Riot Games') { $launcherTag = 'Riot Client' }
        elseif ($pub -match 'Rockstar Games') { $launcherTag = 'Rockstar Games' }
        elseif ($pub -match 'HoYoverse|COGNOSPHERE|miHoYo') { $launcherTag = 'HoYoPlay' }

        if ($launcherTag) {
          $launcherGames += [PSCustomObject]@{
            name = [string]$_.DisplayName
            installDir = $loc.Trim('"')
            sizeKB = if ($_.EstimatedSize) { [int64]$_.EstimatedSize } else { 0 }
            launcher = $launcherTag
          }
        }
      }

      [PSCustomObject]@{
        steamPath = if ($steamReg) { [string]$steamReg } else { '' }
        ubisoft = $ubisoft
        gog = $gog
        ea = $ea
        launcherGames = $launcherGames
      } | ConvertTo-Json -Compress -Depth 4
    `;
    const data = (await runPowerShellJson(ps, { steamPath: '', ubisoft: [], gog: [], ea: [], launcherGames: [] }, 10000)) || {};
    launcherRegistryCache.data = data;
    launcherRegistryCache.ts = Date.now();
    return data;
  })().finally(() => {
    launcherRegistryCache.inFlight = null;
  });

  return launcherRegistryCache.inFlight;
}

/**
 * 2. DETECCIÓN UNIVERSAL DE JUEGOS EN TODOS LOS LAUNCHERS Y CARPETAS
 */
async function detectAllGames(options = {}) {
  const force = Boolean(options && options.force);
  const currentDataDir = getDataDir();
  const now = Date.now();

  if (
    !force &&
    detectGamesCache.games &&
    detectGamesCache.dataDir === currentDataDir &&
    now - detectGamesCache.ts < 12000
  ) {
    return detectGamesCache.games;
  }
  if (!force && detectGamesCache.inFlight) {
    return detectGamesCache.inFlight;
  }

  detectGamesCache.inFlight = detectAllGamesInternal(currentDataDir).finally(() => {
    detectGamesCache.inFlight = null;
  });
  return detectGamesCache.inFlight;
}

async function detectAllGamesInternal(currentDataDir) {
  const gamesMap = new Map();
  const seenDirs = new Set();
  const state = getProfilesState();
  const driveRoots = getMountedDriveRoots();

  const [partitions, regData, runningExeSet] = await Promise.all([
    getDriveMediaMap(),
    queryLauncherRegistriesAndStore(),
    getRunningExeNameSetFast(),
  ]);

  const registerGame = (rawGame) => {
    if (!rawGame || !rawGame.name || isNonGameEntry(rawGame.name)) return;
    const normDir = rawGame.installDir ? path.resolve(rawGame.installDir).toLowerCase() : '';
    if (normDir && seenDirs.has(normDir) && !gamesMap.has(rawGame.id)) return;

    const { driveLetter, driveType } = resolveDriveType(rawGame.installDir || rawGame.mainExePath || 'C:\\', partitions);
    let mainExe = rawGame.mainExe ? path.basename(rawGame.mainExe) : '';
    let mainExePath = rawGame.mainExePath || '';

    if (rawGame.installDir && fs.existsSync(rawGame.installDir)) {
      if (mainExe && !mainExePath) {
        const direct = path.join(rawGame.installDir, rawGame.mainExe);
        if (fs.existsSync(direct)) mainExePath = direct;
      }
      if (!mainExe || !mainExePath) {
        const found = findMainExecutable(rawGame.installDir, rawGame.mainExe);
        if (found.mainExe) mainExe = found.mainExe;
        if (found.mainExePath) mainExePath = found.mainExePath;
      }
    }

    const sizeBytes = Number(rawGame.sizeBytes) > 0
      ? Number(rawGame.sizeBytes)
      : estimateDirSizeFast(rawGame.installDir, 2);

    const lastPlayed = rawGame.lastPlayed || getLastPlayedIso(rawGame.installDir, mainExePath, 0);

    if (normDir) seenDirs.add(normDir);
    gamesMap.set(rawGame.id, {
      ...rawGame,
      mainExe,
      mainExePath,
      driveLetter,
      driveType,
      isOnHdd: driveType === 'HDD',
      sizeBytes,
      lastPlayed,
      installed: Boolean(
        (rawGame.installDir && fs.existsSync(rawGame.installDir)) ||
        (mainExePath && fs.existsSync(mainExePath))
      ),
    });
  };

  // =========================================================================
  // A. STEAM (Registro + todos los discos + libraryfolders.vdf)
  // =========================================================================
  const steamRoots = new Set([
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
  ]);
  if (regData.steamPath) {
    steamRoots.add(path.normalize(regData.steamPath));
  }
  for (const root of driveRoots) {
    steamRoots.add(path.join(root, 'Steam'));
    steamRoots.add(path.join(root, 'SteamLibrary'));
    steamRoots.add(path.join(root, 'Games', 'SteamLibrary'));
  }

  const steamLibraries = new Set();
  for (const sPath of steamRoots) {
    const appsDir = sPath.toLowerCase().endsWith('steamapps') ? sPath : path.join(sPath, 'steamapps');
    if (fs.existsSync(appsDir)) steamLibraries.add(path.normalize(appsDir));
    const libVdf = path.join(appsDir, 'libraryfolders.vdf');
    if (fs.existsSync(libVdf)) {
      try {
        const vdfContent = fs.readFileSync(libVdf, 'utf8');
        const matches = [...vdfContent.matchAll(/"path"\s+"([^"]+)"/g)];
        for (const m of matches) {
          const extraLib = path.join(m[1].replace(/\\\\/g, '\\'), 'steamapps');
          if (fs.existsSync(extraLib)) steamLibraries.add(path.normalize(extraLib));
        }
      } catch {}
    }
  }

  for (const lib of steamLibraries) {
    try {
      const entries = fs.readdirSync(lib);
      for (const file of entries) {
        if (!file.startsWith('appmanifest_') || !file.endsWith('.acf')) continue;
        const acfPath = path.join(lib, file);
        const raw = fs.readFileSync(acfPath, 'utf8');

        const nameMatch = raw.match(/"name"\s+"([^"]+)"/i);
        const dirMatch = raw.match(/"installdir"\s+"([^"]+)"/i);
        const sizeMatch = raw.match(/"SizeOnDisk"\s+"([^"]+)"/i);
        const playedMatch = raw.match(/"LastPlayed"\s+"([^"]+)"/i);
        const appIdMatch = file.match(/\d+/);

        if (!nameMatch || !dirMatch) continue;
        const gameName = nameMatch[1];
        if (isNonGameEntry(gameName)) continue;

        const appId = appIdMatch ? appIdMatch[0] : '';
        if (appId === '228980') continue; // Steamworks Common Redistributables
        const installDir = path.join(lib, 'common', dirMatch[1]);
        if (!fs.existsSync(installDir)) continue;

        const lastPlayedUnix = parseInt(playedMatch?.[1] || '0', 10);
        let hintExe = '';
        if (appId === '730') hintExe = 'game\\bin\\win64\\cs2.exe';
        else if (appId === '1172470') hintExe = 'r5apex.exe';
        else if (appId === '271590') hintExe = 'GTA5.exe';
        else if (appId === '1091500') hintExe = 'bin\\x64\\Cyberpunk2077.exe';

        const canonicalId =
          appId === '730' ? 'cs2'
            : appId === '1172470' ? 'apex'
              : appId === '271590' ? 'gtav'
                : `steam_${appId}`;

        registerGame({
          id: canonicalId,
          appId,
          name: gameName,
          mainExe: hintExe,
          launcher: 'Steam',
          launcherExe: 'steam.exe',
          installDir,
          sizeBytes: parseInt(sizeMatch?.[1] || '0', 10),
          lastPlayed: lastPlayedUnix > 0 ? new Date(lastPlayedUnix * 1000).toISOString() : null,
        });
      }
    } catch {}
  }

  // =========================================================================
  // B. EPIC GAMES (Manifests *.item + carpetas Epic Games)
  // =========================================================================
  const epicManifestDir = path.join(
    process.env.PROGRAMDATA || 'C:\\ProgramData',
    'Epic',
    'EpicGamesLauncher',
    'Data',
    'Manifests'
  );
  if (fs.existsSync(epicManifestDir)) {
    try {
      const items = fs.readdirSync(epicManifestDir);
      for (const it of items) {
        if (!it.endsWith('.item')) continue;
        try {
          const itemJson = JSON.parse(fs.readFileSync(path.join(epicManifestDir, it), 'utf8'));
          if (itemJson.InstallLocation && fs.existsSync(itemJson.InstallLocation)) {
            if (itemJson.bIsIncompleteInstall) continue;
            const gameName = itemJson.DisplayName || path.basename(itemJson.InstallLocation);
            const isFortnite = gameName.toLowerCase().includes('fortnite');
            const isGta = gameName.toLowerCase().includes('grand theft auto v') || gameName.toLowerCase() === 'gtav';
            const gameId = isFortnite ? 'fortnite' : isGta ? 'gtav' : `epic_${itemJson.AppName || it.replace('.item', '')}`;

            registerGame({
              id: gameId,
              appId: itemJson.AppName || null,
              name: gameName,
              mainExe: itemJson.LaunchExecutable || (isFortnite ? 'FortniteClient-Win64-Shipping.exe' : ''),
              launcher: 'Epic Games',
              launcherExe: 'EpicGamesLauncher.exe',
              installDir: itemJson.InstallLocation,
              sizeBytes: itemJson.InstallSize || 0,
            });
          }
        } catch {}
      }
    } catch {}
  }

  // Fallback Fortnite
  for (const root of driveRoots) {
    const fnDir = path.join(root, 'Program Files', 'Epic Games', 'Fortnite');
    const fnExe = path.join(fnDir, 'FortniteGame', 'Binaries', 'Win64', 'FortniteClient-Win64-Shipping.exe');
    if (fs.existsSync(fnExe) && !gamesMap.has('fortnite')) {
      registerGame({
        id: 'fortnite',
        name: 'Fortnite',
        mainExe: 'FortniteClient-Win64-Shipping.exe',
        mainExePath: fnExe,
        launcher: 'Epic Games',
        launcherExe: 'EpicGamesLauncher.exe',
        installDir: fnDir,
      });
    }
  }

  // =========================================================================
  // C. RIOT CLIENT (RiotClientInstalls.json + carpetas Riot Games en discos)
  // =========================================================================
  const riotDirsToCheck = new Set();
  for (const root of driveRoots) {
    const rg = path.join(root, 'Riot Games');
    if (fs.existsSync(rg)) riotDirsToCheck.add(rg);
  }
  const riotInstallsJson = path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Riot Games', 'RiotClientInstalls.json');
  if (fs.existsSync(riotInstallsJson)) {
    try {
      const rj = JSON.parse(fs.readFileSync(riotInstallsJson, 'utf8'));
      const assoc = rj.associated_client || {};
      for (const clientPath of Object.keys(assoc)) {
        const cleanDir = path.normalize(clientPath);
        if (fs.existsSync(cleanDir)) {
          riotDirsToCheck.add(path.dirname(cleanDir));
        }
      }
    } catch {}
  }

  for (const rgRoot of riotDirsToCheck) {
    try {
      const subdirs = fs.readdirSync(rgRoot, { withFileTypes: true });
      for (const sd of subdirs) {
        if (!sd.isDirectory() || sd.name.toLowerCase().includes('riot client')) continue;
        const fullDir = path.join(rgRoot, sd.name);
        const low = sd.name.toLowerCase();
        if (low.includes('valorant')) {
          const valExe = path.join(fullDir, 'live', 'ShooterGame', 'Binaries', 'Win64', 'VALORANT-Win64-Shipping.exe');
          registerGame({
            id: 'valorant',
            name: 'VALORANT',
            mainExe: 'VALORANT-Win64-Shipping.exe',
            mainExePath: fs.existsSync(valExe) ? valExe : '',
            launcher: 'Riot Client',
            launcherExe: 'RiotClientServices.exe',
            installDir: fs.existsSync(path.join(fullDir, 'live')) ? path.join(fullDir, 'live') : fullDir,
          });
        } else if (low.includes('league of legends')) {
          registerGame({
            id: 'lol',
            name: 'League of Legends',
            mainExe: 'League of Legends.exe',
            launcher: 'Riot Client',
            launcherExe: 'RiotClientServices.exe',
            installDir: fullDir,
          });
        } else {
          registerGame({
            id: `riot_${low.replace(/[^a-z0-9]+/g, '_')}`,
            name: sd.name,
            launcher: 'Riot Client',
            launcherExe: 'RiotClientServices.exe',
            installDir: fullDir,
          });
        }
      }
    } catch {}
  }

  // =========================================================================
  // D. UBISOFT CONNECT, GOG GALAXY, EA APP Y BATTLE.NET (Desde Registro)
  // =========================================================================
  const ubisoftList = Array.isArray(regData.ubisoft) ? regData.ubisoft : regData.ubisoft ? [regData.ubisoft] : [];
  for (const u of ubisoftList) {
    if (!u.installDir || !fs.existsSync(u.installDir)) continue;
    const folderName = path.basename(path.normalize(u.installDir));
    registerGame({
      id: `ubisoft_${u.id || folderName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      name: folderName,
      launcher: 'Ubisoft Connect',
      launcherExe: 'upc.exe',
      installDir: path.normalize(u.installDir),
    });
  }

  const gogList = Array.isArray(regData.gog) ? regData.gog : regData.gog ? [regData.gog] : [];
  for (const g of gogList) {
    if (!g.installDir || !fs.existsSync(g.installDir)) continue;
    registerGame({
      id: `gog_${g.id || path.basename(g.installDir).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      name: g.name || path.basename(g.installDir),
      mainExe: g.exe ? path.basename(g.exe) : '',
      mainExePath: g.exe && fs.existsSync(g.exe) ? g.exe : '',
      launcher: 'GOG Galaxy',
      launcherExe: 'GalaxyClient.exe',
      installDir: path.normalize(g.installDir),
    });
  }

  const eaList = Array.isArray(regData.ea) ? regData.ea : regData.ea ? [regData.ea] : [];
  for (const e of eaList) {
    if (!e.installDir || !fs.existsSync(e.installDir)) continue;
    registerGame({
      id: `ea_${(e.name || path.basename(e.installDir)).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      name: e.name || path.basename(e.installDir),
      launcher: 'EA App',
      launcherExe: 'EADesktop.exe',
      installDir: path.normalize(e.installDir),
    });
  }

  const uninstGames = Array.isArray(regData.launcherGames) ? regData.launcherGames : regData.launcherGames ? [regData.launcherGames] : [];
  for (const lg of uninstGames) {
    if (!lg.installDir || !fs.existsSync(lg.installDir)) continue;
    const launcherExeMap = {
      'Battle.net': 'Battle.net.exe',
      'Ubisoft Connect': 'upc.exe',
      'EA App': 'EADesktop.exe',
      'GOG Galaxy': 'GalaxyClient.exe',
      'Riot Client': 'RiotClientServices.exe',
      'Rockstar Games': 'Launcher.exe',
      HoYoPlay: 'launcher.exe',
    };
    const slug = lg.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    registerGame({
      id: `${lg.launcher.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${slug}`,
      name: lg.name,
      launcher: lg.launcher,
      launcherExe: launcherExeMap[lg.launcher] || '',
      installDir: path.normalize(lg.installDir),
      sizeBytes: (Number(lg.sizeKB) || 0) * 1024,
    });
  }

  // Escaneo adicional de carpetas Battle.net típicas
  for (const root of driveRoots) {
    for (const bFolder of ['Battle.net', 'Blizzard', path.join('Program Files (x86)', 'Battle.net')]) {
      const candidateRoot = path.join(root, bFolder);
      if (!fs.existsSync(candidateRoot)) continue;
      // Juegos típicos junto al launcher de Battle.net
      for (const bGame of ['Overwatch', 'Call of Duty', 'Diablo IV', 'World of Warcraft', 'StarCraft II', 'Hearthstone']) {
        const gDir = path.join(root, bGame);
        if (fs.existsSync(gDir)) {
          registerGame({
            id: `bnet_${bGame.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
            name: bGame,
            launcher: 'Battle.net',
            launcherExe: 'Battle.net.exe',
            installDir: gDir,
          });
        }
      }
    }
  }

  // =========================================================================
  // E. XBOX / MICROSOFT STORE (Carpetas XboxGames en todas las unidades)
  // =========================================================================
  for (const root of driveRoots) {
    const xboxRoot = path.join(root, 'XboxGames');
    if (!fs.existsSync(xboxRoot)) continue;
    try {
      const dirs = fs.readdirSync(xboxRoot, { withFileTypes: true });
      for (const d of dirs) {
        if (!d.isDirectory()) continue;
        const gameDir = path.join(xboxRoot, d.name);
        const contentDir = fs.existsSync(path.join(gameDir, 'Content'))
          ? path.join(gameDir, 'Content')
          : gameDir;

        let exeHint = '';
        let displayName = d.name;
        const mgConfig = path.join(contentDir, 'MicrosoftGame.config');
        if (fs.existsSync(mgConfig)) {
          try {
            const xml = fs.readFileSync(mgConfig, 'utf8');
            const exeMatch = xml.match(/<Executable[^>]*Name="([^"]+\.exe)"/i);
            const titleMatch = xml.match(/<DisplayName>([^<]+)<\/DisplayName>/i);
            if (exeMatch) exeHint = exeMatch[1];
            if (titleMatch && !titleMatch[1].startsWith('ms-resource')) displayName = titleMatch[1];
          } catch {}
        }

        registerGame({
          id: `xbox_${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
          name: displayName,
          mainExe: exeHint,
          launcher: 'Xbox / Microsoft Store',
          launcherExe: 'XboxPcApp.exe',
          installDir: contentDir,
        });
      }
    } catch {}
  }

  // =========================================================================
  // F. ROBLOX & MINECRAFT (Launchers standalone muy comunes)
  // =========================================================================
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const appDataRoaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

  const robloxDir = path.join(localAppData, 'Roblox', 'Versions');
  if (fs.existsSync(robloxDir)) {
    registerGame({
      id: 'roblox',
      name: 'Roblox',
      mainExe: 'RobloxPlayerBeta.exe',
      launcher: 'Roblox Launcher',
      launcherExe: 'RobloxPlayerLauncher.exe',
      installDir: robloxDir,
    });
  }

  const mcDir = path.join(appDataRoaming, '.minecraft');
  if (fs.existsSync(mcDir)) {
    registerGame({
      id: 'minecraft',
      name: 'Minecraft: Java Edition',
      mainExe: 'javaw.exe',
      launcher: 'Minecraft Launcher',
      launcherExe: 'Minecraft.exe',
      installDir: mcDir,
    });
  }

  // =========================================================================
  // G. CARPETAS MANUALES AGREGADAS POR EL USUARIO + EJECUTABLES MANUALES
  // =========================================================================
  const customFolders = readJson(CUSTOM_FOLDERS_FILE, []);
  for (const folderPath of customFolders) {
    if (!folderPath || !fs.existsSync(folderPath)) continue;
    try {
      const rootEntries = fs.readdirSync(folderPath, { withFileTypes: true });
      const rootExes = rootEntries.filter(
        (e) =>
          e.isFile() &&
          e.name.toLowerCase().endsWith('.exe') &&
          !IGNORED_EXE_SUBSTRINGS.some((sub) => e.name.toLowerCase().includes(sub))
      );
      const subEntries = rootEntries.filter((e) => e.isDirectory());

      if (rootExes.length > 0) {
        const directFound = findMainExecutable(folderPath);
        const name = path.basename(folderPath);
        registerGame({
          id: `folder_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
          name,
          mainExe: directFound.mainExe,
          mainExePath: directFound.mainExePath,
          launcher: 'Carpeta Manual',
          launcherExe: '',
          installDir: folderPath,
          isManualFolder: true,
        });
      } else {
        for (const sub of subEntries) {
          const subDir = path.join(folderPath, sub.name);
          const subExe = findMainExecutable(subDir);
          if (!subExe.mainExe) continue;
          registerGame({
            id: `folder_${sub.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
            name: sub.name,
            mainExe: subExe.mainExe,
            mainExePath: subExe.mainExePath,
            launcher: 'Carpeta Manual',
            launcherExe: '',
            installDir: subDir,
            isManualFolder: true,
          });
        }
      }
    } catch {}
  }

  const customList = readJson(CUSTOM_GAMES_FILE, []);
  for (const cg of customList) {
    if (!gamesMap.has(cg.id)) {
      const targetDir = cg.installDir || cg.installPath || (cg.mainExePath ? path.dirname(cg.mainExePath) : '');
      const { driveLetter, driveType } = resolveDriveType(targetDir || 'C:\\', partitions);
      gamesMap.set(cg.id, {
        ...cg,
        installDir: targetDir,
        driveLetter,
        driveType,
        isOnHdd: driveType === 'HDD',
        installed: Boolean(
          (targetDir && fs.existsSync(targetDir)) ||
          (cg.mainExePath && fs.existsSync(cg.mainExePath))
        ),
        isManualExe: true,
      });
    }
  }

  // =========================================================================
  // H. ESTADO EN TIEMPO REAL (PROCESOS ABIERTOS, ANTI-CHEAT, CLASIFICACIÓN)
  // =========================================================================
  lastDetectedGamesMap = gamesMap;

  const enrichedGames = [];
  for (const [id, game] of gamesMap.entries()) {
    const savedState = state[id] || {};
    const configPath = resolveGameConfigPath(id, game);
    const isRunning = game.mainExe ? runningExeSet.has(game.mainExe.toLowerCase()) : false;
    const antiCheat = detectGameAntiCheat(game.installDir, id, game.name);

    const autoCategory = classifyGameAutomatically(game);
    const effectiveCategory = savedState.manualCategory || autoCategory;
    const categoryMeta = GAME_CATEGORIES[effectiveCategory] || GAME_CATEGORIES.LIVIANO;
    const launchOptions = getLaunchOptionsSuggestion(id, savedState.profile || categoryMeta.recommendedProfile, game);

    enrichedGames.push({
      ...game,
      autoCategory,
      category: effectiveCategory,
      categoryLabel: categoryMeta.label,
      isManualCategory: Boolean(savedState.manualCategory),
      recommendedProfile: categoryMeta.recommendedProfile,
      activeProfile: savedState.profile || 'ORIGINAL',
      appliedAt: savedState.appliedAt || null,
      hasBackup: Boolean(savedState.backupPath && fs.existsSync(savedState.backupPath)),
      configFilePath: configPath,
      canAutoTweakConfig: Boolean(configPath && fs.existsSync(configPath)),
      isRunning,
      antiCheatProtected: antiCheat.protected,
      antiCheatProviders: antiCheat.providers,
      launchOptions,
      launchOptionsConfirmed: Boolean(savedState.launchOptionsConfirmed),
    });
  }

  const sorted = enrichedGames.sort((a, b) => {
    if (Number(b.installed) !== Number(a.installed)) return Number(b.installed) - Number(a.installed);
    if (Number(b.isRunning) !== Number(a.isRunning)) return Number(b.isRunning) - Number(a.isRunning);
    return String(a.name).localeCompare(String(b.name));
  });

  detectGamesCache.games = sorted;
  detectGamesCache.dataDir = currentDataDir;
  detectGamesCache.ts = Date.now();
  return sorted;
}

/**
 * 3. RESOLUCIÓN SEGURA DE ARCHIVOS DE CONFIGURACIÓN DE USUARIO
 * Jamás devuelve archivos .exe, .dll, .pak, .sys ni archivos protegidos por anti-cheat.
 */
function resolveGameConfigPath(gameId, gameMeta = null) {
  const game = gameMeta || lastDetectedGamesMap.get(gameId) || null;
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const appDataRoaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const userDocs = path.join(os.homedir(), 'Documents');

  const verifySafe = (candidatePath) => {
    if (!candidatePath || !fs.existsSync(candidatePath)) return null;
    if (!isSafeUserGameConfigPath(candidatePath)) return null;
    return candidatePath;
  };

  if (gameId === 'fortnite') {
    return verifySafe(path.join(localAppData, 'FortniteGame', 'Saved', 'Config', 'WindowsClient', 'GameUserSettings.ini'));
  }

  if (gameId === 'cs2') {
    const steamRoots = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam', 'C:\\Steam', 'D:\\Steam'];
    for (const sr of steamRoots) {
      const uDir = path.join(sr, 'userdata');
      if (fs.existsSync(uDir)) {
        try {
          const uIds = fs.readdirSync(uDir);
          for (const uid of uIds) {
            const cs2Cfg = path.join(uDir, uid, '730', 'local', 'cfg', 'cs2_video.txt');
            const verified = verifySafe(cs2Cfg);
            if (verified) return verified;
          }
        } catch {}
      }
    }
  }

  if (gameId === 'valorant') {
    const vDir = path.join(localAppData, 'VALORANT', 'Saved', 'Config');
    if (fs.existsSync(vDir)) {
      try {
        const subdirs = fs.readdirSync(vDir);
        for (const s of subdirs) {
          const vIni = path.join(vDir, s, 'WindowsClient', 'GameUserSettings.ini');
          const verified = verifySafe(vIni);
          if (verified) return verified;
        }
      } catch {}
      const defIni = verifySafe(path.join(vDir, 'WindowsClient', 'GameUserSettings.ini'));
      if (defIni) return defIni;
    }
  }

  if (gameId === 'gtav') {
    return verifySafe(path.join(userDocs, 'Rockstar Games', 'GTA V', 'settings.xml'));
  }

  if (gameId === 'apex') {
    return verifySafe(path.join(os.homedir(), 'Saved Games', 'Respawn', 'Apex', 'local', 'videoconfig.txt'));
  }

  if (gameId === 'minecraft') {
    return verifySafe(path.join(appDataRoaming, '.minecraft', 'options.txt'));
  }

  // Cyberpunk 2077
  if (game && String(game.name || '').toLowerCase().includes('cyberpunk')) {
    const cpCfg = verifySafe(path.join(localAppData, 'CD Projekt Red', 'Cyberpunk 2077', 'UserSettings.json'));
    if (cpCfg) return cpCfg;
  }

  // Detección genérica segura de motores Unreal Engine 4 / 5 en %LOCALAPPDATA%\<Folder>\Saved\Config\Windows*\GameUserSettings.ini
  if (game && game.name) {
    const cleanAlpha = game.name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    const folderBase = game.installDir ? path.basename(game.installDir).replace(/[^a-zA-Z0-9]/g, '').toLowerCase() : '';
    if (cleanAlpha.length >= 4 && fs.existsSync(localAppData)) {
      try {
        const now = Date.now();
        if (
          !localAppDataIndexCache.map ||
          localAppDataIndexCache.dirPath !== localAppData ||
          now - localAppDataIndexCache.ts > 60000
        ) {
          const idxMap = new Map();
          const localDirs = fs.readdirSync(localAppData, { withFileTypes: true });
          for (const ld of localDirs) {
            if (!ld.isDirectory()) continue;
            const ldClean = ld.name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
            if (ldClean) idxMap.set(ldClean, ld.name);
          }
          localAppDataIndexCache = { ts: now, dirPath: localAppData, map: idxMap };
        }

        const candidateKeys = [cleanAlpha, `${cleanAlpha}game`];
        if (folderBase) candidateKeys.push(folderBase);
        for (const ck of candidateKeys) {
          const matchedDirName = localAppDataIndexCache.map.get(ck);
          if (!matchedDirName) continue;
          for (const subPlat of ['WindowsClient', 'WindowsNoEditor', 'Windows']) {
            const ueIni = path.join(localAppData, matchedDirName, 'Saved', 'Config', subPlat, 'GameUserSettings.ini');
            const verified = verifySafe(ueIni);
            if (verified) return verified;
          }
        }
      } catch {}
    }
  }

  return null;
}

/**
 * Sugerencias oficiales de Launch Options (solo se ofrecen con confirmación del usuario).
 */
function getLaunchOptionsSuggestion(gameId, profileType = 'COMPETITIVO', game = null) {
  const normProfile = normalizeProfileType(profileType);
  const nameLow = String(game?.name || gameId || '').toLowerCase();
  const launcher = String(game?.launcher || '');

  if (gameId === 'cs2' || nameLow.includes('counter-strike')) {
    return {
      available: true,
      launcher: 'Steam',
      appId: game?.appId || '730',
      options: '-novid -nojoy',
      explanation: 'Omite el video de introducción y desactiva el sondeo innecesario de joysticks para liberar hilos de entrada.',
    };
  }
  if (gameId === 'apex' || nameLow.includes('apex legends')) {
    return {
      available: true,
      launcher: launcher || 'Steam',
      appId: game?.appId || '1172470',
      options: normProfile === 'VISUAL' ? '-novid' : '-novid -high +fps_max 0',
      explanation: 'Salta la cinemática de inicio y desbloquea el techo de fotogramas del motor Source.',
    };
  }
  if (gameId === 'fortnite' || nameLow.includes('fortnite')) {
    return {
      available: normProfile === 'COMPETITIVO' || normProfile === 'MAX_RENDIMIENTO',
      launcher: 'Epic Games',
      options: '-USEALLAVAILABLECORES -nosplash',
      explanation: 'Indica a Unreal Engine usar todos los hilos disponibles y omitir el splash inicial.',
    };
  }
  if (launcher === 'Steam' && game?.appId && (normProfile === 'COMPETITIVO' || normProfile === 'MAX_RENDIMIENTO')) {
    return {
      available: true,
      launcher: 'Steam',
      appId: game.appId,
      options: '-novid',
      explanation: 'Parámetro estándar seguro de Steam para omitir videos de arranque cuando el motor lo soporta.',
    };
  }
  return { available: false, launcher, options: '', explanation: '' };
}

/**
 * Registra la confirmación del usuario para usar Launch Options oficiales (sin alterar archivos protegidos).
 */
function confirmGameLaunchOptions(gameId, profileType = 'COMPETITIVO') {
  const state = getProfilesState();
  const game = lastDetectedGamesMap.get(gameId) || null;
  const suggestion = getLaunchOptionsSuggestion(gameId, profileType, game);
  if (!suggestion.available) {
    return { ok: false, message: 'Este juego no requiere parámetros de lanzamiento adicionales.' };
  }

  state[gameId] = {
    ...(state[gameId] || {}),
    launchOptionsConfirmed: true,
    launchOptionsValue: suggestion.options,
  };
  saveProfilesState(state);

  historyService.recordSystemChange({
    category: 'PERFIL DE JUEGO',
    label: `Launch Options confirmadas para ${game?.name || gameId}`,
    previousValue: 'Sin parámetros extra',
    newValue: suggestion.options,
    commandOrApi: `${suggestion.launcher} Launch Options (Confirmado por usuario)`,
    reversionState: 'ACTIVO',
    changeKey: `launchopts:${gameId}`,
  });

  return {
    ok: true,
    options: suggestion.options,
    launcher: suggestion.launcher,
    steamLaunchUri: suggestion.appId ? `steam://rungameid/${suggestion.appId}//${encodeURIComponent(suggestion.options)}` : null,
    message: `Parámetros "${suggestion.options}" listos. Podés pegarlos en Propiedades del launcher o iniciar desde aquí.`,
  };
}

/**
 * 4. APLICACIÓN DE PERFILES UNIVERSALES (COMPETITIVO, EQUILIBRADO, VISUAL, MAX_RENDIMIENTO)
 */
async function applyGameProfile(gameId, profileType = 'COMPETITIVO', customSettings = {}) {
  let game = lastDetectedGamesMap.get(gameId) || null;
  let isRunning = false;

  if (game) {
    isRunning = customSettings._skipRunningCheck
      ? Boolean(game.isRunning)
      : await isSingleExeRunningFast(game.mainExe);
  } else {
    const allGames = await detectAllGames();
    game = allGames.find((g) => g.id === gameId) || null;
    isRunning = Boolean(game?.isRunning);
  }

  if (!game) {
    return { ok: false, message: `No se encontró el juego especificado (${gameId}).` };
  }

  if (isRunning) {
    return {
      ok: false,
      isRunning: true,
      message: `${game.name} está abierto en este momento. Cerralo antes de aplicar cambios para evitar conflictos o que el juego sobreescriba los ajustes.`,
    };
  }

  const normalizedProfile = normalizeProfileType(profileType);
  const hwContext = await getMonitorAndHardwareContext();
  const fpsLimit = customSettings.fpsLimit ?? hwContext.primaryMonitor.recommendedFpsCap;
  const resolutionX = customSettings.resolutionX ?? hwContext.primaryMonitor.resolutionX;
  const resolutionY = customSettings.resolutionY ?? hwContext.primaryMonitor.resolutionY;
  const vramMB = Number(hwContext.gpu?.vramMB) || 4096;

  const configPath = resolveGameConfigPath(gameId, game);
  const state = getProfilesState();
  const existingBackup = state[gameId]?.backupPath || null;

  // 1. Crear respaldo atómico siempre que exista archivo seguro de usuario
  let backupCreatedPath = existingBackup;
  if (configPath && fs.existsSync(configPath) && isSafeUserGameConfigPath(configPath)) {
    if (!existingBackup || !fs.existsSync(existingBackup)) {
      const ext = path.extname(configPath);
      const safeSlug = String(gameId).replace(/[^a-zA-Z0-9_-]/g, '_');
      const bkName = `${safeSlug}_original_${Date.now()}${ext}`;
      backupCreatedPath = path.join(getBackupsDir(), bkName);
      fs.copyFileSync(configPath, backupCreatedPath);
    }
  }

  const changesApplied = [];
  let autoConfigModified = false;

  // 2. Si el perfil es VISUAL, respetamos la calidad gráfica alta del usuario (solo optimizamos Windows + backup preventivo)
  if (normalizedProfile === 'VISUAL') {
    changesApplied.push('Calidad visual alta preservada (no se redujeron texturas ni sombras del juego)');
  } else if (configPath && fs.existsSync(configPath) && isSafeUserGameConfigPath(configPath)) {
    if (gameId === 'fortnite') {
      await applyUnrealGameUserSettings(configPath, normalizedProfile, {
        fpsLimit,
        resolutionX,
        resolutionY,
        vramMB,
        isFortnite: true,
      });
      autoConfigModified = true;
      changesApplied.push(`Configuración automática aplicada en Fortnite (Perfil ${UNIVERSAL_PROFILES[normalizedProfile].label})`);
      changesApplied.push(`Límite de FPS configurado en ${fpsLimit} FPS y V-Sync apagado`);
    } else if (gameId === 'cs2') {
      await applyCs2Profile(configPath, normalizedProfile, { vramMB });
      autoConfigModified = true;
      changesApplied.push(`Configuración de video Source 2 optimizada (${UNIVERSAL_PROFILES[normalizedProfile].label})`);
      changesApplied.push('V-Sync apagado y NVIDIA Reflex configurado');
    } else if (gameId === 'valorant') {
      await applyUnrealGameUserSettings(configPath, normalizedProfile, {
        fpsLimit,
        resolutionX,
        resolutionY,
        vramMB,
        isFortnite: false,
      });
      autoConfigModified = true;
      changesApplied.push(`GameUserSettings.ini de VALORANT ajustado (${UNIVERSAL_PROFILES[normalizedProfile].label})`);
    } else if (gameId === 'gtav') {
      await applyGtaVProfile(configPath, normalizedProfile, { resolutionX, resolutionY });
      autoConfigModified = true;
      changesApplied.push(`GTA V settings.xml ajustado (${UNIVERSAL_PROFILES[normalizedProfile].label}, V-Sync Off)`);
    } else if (gameId === 'apex') {
      await applyApexProfile(configPath, normalizedProfile);
      autoConfigModified = true;
      changesApplied.push(`Apex videoconfig.txt optimizado (${UNIVERSAL_PROFILES[normalizedProfile].label})`);
    } else if (gameId === 'minecraft') {
      await applyMinecraftProfile(configPath, normalizedProfile, { fpsLimit });
      autoConfigModified = true;
      changesApplied.push(`Minecraft options.txt optimizado (${UNIVERSAL_PROFILES[normalizedProfile].label})`);
    } else if (configPath.toLowerCase().endsWith('gameusersettings.ini')) {
      await applyUnrealGameUserSettings(configPath, normalizedProfile, {
        fpsLimit,
        resolutionX,
        resolutionY,
        vramMB,
        isFortnite: false,
      });
      autoConfigModified = true;
      changesApplied.push(`Archivo Unreal Engine GameUserSettings.ini optimizado (${UNIVERSAL_PROFILES[normalizedProfile].label})`);
    }
  }

  // 3. Preferencia DirectX GPU Alto Rendimiento + Registro de Prioridad de CPU segura (IFEO PerfOptions)
  const targetExePath =
    game.mainExePath && fs.existsSync(game.mainExePath)
      ? game.mainExePath
      : game.mainExe && game.installDir && fs.existsSync(path.join(game.installDir, game.mainExe))
        ? path.join(game.installDir, game.mainExe)
        : null;

  let prevGpuPrefValue = null;
  if (targetExePath) {
    const escapedPath = targetExePath.replace(/'/g, "''");
    const regRes = await runPowerShellJson(`
      $p = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
      if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
      $prev = (Get-ItemProperty -Path $p -Name '${escapedPath}' -ErrorAction SilentlyContinue).'${escapedPath}'
      Set-ItemProperty -Path $p -Name '${escapedPath}' -Value 'GpuPreference=2;' -Force
      [PSCustomObject]@{ previous = if ($prev) { [string]$prev } else { $null } } | ConvertTo-Json -Compress
    `, { previous: null }, 6000);
    prevGpuPrefValue = regRes?.previous ?? null;
    changesApplied.push('DirectX configurado para asignar la GPU principal en Alto Rendimiento');
  }

  if (!autoConfigModified && normalizedProfile !== 'VISUAL') {
    changesApplied.push('Guía paso a paso generada (este juego protege o administra sus gráficos internamente)');
  }

  if (game.isOnHdd) {
    changesApplied.push(`Recomendación: ${game.name} está en un disco mecánico HDD (${game.driveLetter}:). Moverlo a un SSD/NVMe reducirá tiempos de carga y tirones de texturas.`);
  }

  // 4. Guardar estado del perfil aplicado
  const nowIso = new Date().toISOString();
  state[gameId] = {
    ...(state[gameId] || {}),
    gameName: game.name,
    profile: profileType, // Preservar nombre solicitado (ej. COMPETITIVO_RANKED o COMPETITIVO)
    normalizedProfile,
    appliedAt: nowIso,
    backupPath: backupCreatedPath,
    configPath,
    targetExePath,
    prevGpuPrefValue,
    autoConfigModified,
    customSettings: { fpsLimit, resolutionX, resolutionY },
    changesCount: changesApplied.length,
  };
  saveProfilesState(state);

  // 5. Registrar en historial_cambios.json
  historyService.recordSystemChange({
    category: 'PERFIL DE JUEGO',
    label: `Perfil ${UNIVERSAL_PROFILES[normalizedProfile].label} aplicado a ${game.name}`,
    previousValue: 'Configuración Original',
    newValue: `${UNIVERSAL_PROFILES[normalizedProfile].label}${autoConfigModified ? ' (Config + DirectX GPU)' : ' (DirectX GPU + Guía)'}`,
    commandOrApi: configPath ? `${path.basename(configPath)} + DirectX UserGpuPreferences` : 'DirectX UserGpuPreferences',
    reversionState: 'ACTIVO',
    changeKey: `gameprofile:${gameId}`,
  });

  return {
    ok: true,
    gameId,
    gameName: game.name,
    profileType,
    normalizedProfile,
    autoConfigModified,
    changesApplied,
    backupPath: backupCreatedPath,
    launchOptions: getLaunchOptionsSuggestion(gameId, normalizedProfile, game),
    inGameGuide: getInGameGuide(gameId, normalizedProfile, hwContext, game),
    nvidiaGuide: getNvidiaPanelGuide(hwContext),
    recommendedFpsCap: fpsLimit,
  };
}

/**
 * 5. RESTAURAR CONFIGURACIÓN ORIGINAL DE UN JUEGO (O TODOS)
 */
async function restoreGameOriginalConfig(gameId, internalOptions = {}) {
  let game = lastDetectedGamesMap.get(gameId) || null;
  let isRunning = false;

  if (game) {
    isRunning = internalOptions._runningSet
      ? Boolean(game.mainExe && internalOptions._runningSet.has(game.mainExe.toLowerCase()))
      : await isSingleExeRunningFast(game.mainExe);
  } else {
    const allGames = await detectAllGames();
    game = allGames.find((g) => g.id === gameId) || null;
    isRunning = Boolean(game?.isRunning);
  }

  const state = getProfilesState();
  const gameState = state[gameId];

  if (isRunning && game) {
    return {
      ok: false,
      isRunning: true,
      message: `${game.name} está abierto. Cerralo antes de restaurar para que no sobreescriba los cambios.`,
    };
  }

  if (gameState?.configPath && gameState?.backupPath && fs.existsSync(gameState.backupPath)) {
    try {
      await fsp.chmod(gameState.configPath, 0o666);
    } catch {}
    fs.copyFileSync(gameState.backupPath, gameState.configPath);
  }

  // Revertir entrada en UserGpuPreferences si nosotros la agregamos
  if (gameState?.targetExePath) {
    const escapedPath = gameState.targetExePath.replace(/'/g, "''");
    if (gameState.prevGpuPrefValue) {
      await runPowerShell(`
        $p = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
        if (Test-Path $p) { Set-ItemProperty -Path $p -Name '${escapedPath}' -Value '${String(gameState.prevGpuPrefValue).replace(/'/g, "''")}' -Force -ErrorAction SilentlyContinue }
      `, 5000);
    } else {
      await runPowerShell(`
        $p = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
        if (Test-Path $p) { Remove-ItemProperty -Path $p -Name '${escapedPath}' -ErrorAction SilentlyContinue }
      `, 5000);
    }
  }

  const preservedManualCategory = gameState?.manualCategory;
  if (preservedManualCategory) {
    state[gameId] = { manualCategory: preservedManualCategory };
  } else {
    delete state[gameId];
  }
  saveProfilesState(state);

  historyService.markChangesReverted(
    (e) => e.changeKey === `gameprofile:${gameId}` || e.changeKey === `launchopts:${gameId}`
  );

  historyService.recordSystemChange({
    category: 'PERFIL DE JUEGO',
    label: `Restaurada configuración original de ${game?.name || gameState?.gameName || gameId}`,
    previousValue: gameState?.profile || 'Perfil Optimizado',
    newValue: 'Configuración Original Restaurada',
    commandOrApi: 'Restauración desde backup atómico + DirectX UserGpuPreferences',
    reversionState: 'REVERTIDO',
    changeKey: `gameprofile:${gameId}`,
  });

  return {
    ok: true,
    message: `Configuración original de ${game?.name || gameState?.gameName || gameId} restaurada con éxito.`,
  };
}

async function restoreAllGamesOriginalConfig() {
  const state = getProfilesState();
  const ids = Object.keys(state).filter((id) => state[id]?.profile && state[id].profile !== 'ORIGINAL');
  let restoredCount = 0;
  const skippedRunning = [];
  const runningSet = ids.length > 0 ? await getRunningExeNameSetFast() : new Set();

  for (const id of ids) {
    const res = await restoreGameOriginalConfig(id, { _runningSet: runningSet });
    if (res.ok) restoredCount += 1;
    else if (res.isRunning) skippedRunning.push(id);
  }

  return {
    ok: true,
    restoredCount,
    skippedRunning,
  };
}

/**
 * 6. OPTIMIZAR TODOS LOS JUEGOS DETECTADOS SEGÚN SU CLASIFICACIÓN (O UN PERFIL ELEGIDO)
 */
async function optimizeAllDetectedGames(forcedProfileType = null) {
  const games = await detectAllGames();
  const results = [];
  const omitted = [];

  for (const g of games) {
    if (!g.installed) continue;
    if (g.isRunning) {
      omitted.push({
        gameId: g.id,
        name: g.name,
        reason: `${g.name} estaba abierto durante la optimización. Cerralo para aplicar cambios de forma segura.`,
      });
      continue;
    }

    const targetProfile = forcedProfileType || g.recommendedProfile || 'EQUILIBRADO';
    try {
      const res = await applyGameProfile(g.id, targetProfile, { _skipRunningCheck: true });
      results.push({
        gameId: g.id,
        name: g.name,
        category: g.categoryLabel,
        profileApplied: UNIVERSAL_PROFILES[normalizeProfileType(targetProfile)]?.label || targetProfile,
        autoConfigModified: Boolean(res.autoConfigModified),
        ok: res.ok,
        changesCount: res.changesApplied?.length || 0,
      });
    } catch (err) {
      omitted.push({
        gameId: g.id,
        name: g.name,
        reason: err.message || 'No se pudo modificar el perfil.',
      });
    }
  }

  return {
    ok: true,
    totalOptimized: results.filter((r) => r.ok).length,
    totalAttempted: results.length,
    omittedCount: omitted.length,
    results,
    omitted,
  };
}

// =========================================================================
// MODIFICADORES SEGUROS DE ARCHIVOS DE CONFIGURACIÓN POR MOTOR / JUEGO
// =========================================================================

async function applyUnrealGameUserSettings(iniPath, profile, { fpsLimit, resolutionX, resolutionY, vramMB, isFortnite }) {
  let content = fs.readFileSync(iniPath, 'utf8');
  try {
    await fsp.chmod(iniPath, 0o666);
  } catch {}

  const isComp = profile === 'COMPETITIVO';
  const isMaxPerf = profile === 'MAX_RENDIMIENTO';
  // Texturas según VRAM real en perfil EQUILIBRADO: >=8GB -> 2 (Alto), >=6GB -> 1 (Medio), <=4GB -> 0 (Bajo)
  const balancedTex = vramMB >= 8000 ? '2' : vramMB >= 5800 ? '1' : '0';

  const shadowVal = isComp || isMaxPerf ? '0' : '1';
  const texVal = isMaxPerf ? '0' : isComp ? '0' : balancedTex;
  const effectsVal = isComp || isMaxPerf ? '0' : '1';
  const viewDist = isMaxPerf ? '0' : isComp ? '1' : '2';
  const resQuality = isMaxPerf ? '85' : '100';

  const updates = {
    bMotionBlur: 'False',
    bUseVSync: 'False',
    FrameRateLimit: `${Number(fpsLimit).toFixed(6)}`,
    ResolutionSizeX: `${resolutionX}`,
    ResolutionSizeY: `${resolutionY}`,
    LastUserConfirmedResolutionSizeX: `${resolutionX}`,
    LastUserConfirmedResolutionSizeY: `${resolutionY}`,
    'sg.ResolutionQuality': resQuality,
    'sg.ViewDistanceQuality': viewDist,
    'sg.AntiAliasingQuality': isComp || isMaxPerf ? '0' : '1',
    'sg.ShadowQuality': shadowVal,
    'sg.GlobalIlluminationQuality': isComp || isMaxPerf ? '0' : '1',
    'sg.ReflectionQuality': isComp || isMaxPerf ? '0' : '1',
    'sg.PostProcessQuality': effectsVal,
    'sg.TextureQuality': texVal,
    'sg.EffectsQuality': effectsVal,
    'sg.FoliageQuality': isComp || isMaxPerf ? '0' : '1',
    'sg.ShadingQuality': effectsVal,
  };

  if (isFortnite) {
    updates.bShowFPS = 'True';
    updates.bUseNanite = 'False';
    updates.DesiredScreenWidth = `${resolutionX}`;
    updates.DesiredScreenHeight = `${resolutionY}`;
    updates.PreferredRenderingMode = isComp || isMaxPerf ? '2' : '1';
    updates['sg.MeshQuality'] = isComp || isMaxPerf ? '0' : '1';
  }

  for (const [key, val] of Object.entries(updates)) {
    const escapedKey = key.replace(/\./g, '\\.');
    const reg = new RegExp(`^${escapedKey}\\s*=.*$`, 'm');
    if (reg.test(content)) {
      content = content.replace(reg, `${key}=${val}`);
    } else {
      content += `\n${key}=${val}`;
    }
  }

  fs.writeFileSync(iniPath, content, 'utf8');
}

async function applyCs2Profile(cfgPath, profile, { vramMB }) {
  let content = fs.readFileSync(cfgPath, 'utf8');
  const isComp = profile === 'COMPETITIVO';
  const isMaxPerf = profile === 'MAX_RENDIMIENTO';
  const texDetail = isMaxPerf ? '"0"' : isComp ? '"0"' : vramMB >= 8000 ? '"2"' : '"1"';

  const updates = {
    '"setting.mat_vsync"': '"0"',
    '"setting.reflex_low_latency"': '"2"',
    '"setting.videocfg_shadow_quality"': isComp || isMaxPerf ? '"0"' : '"1"',
    '"setting.videocfg_model_detail"': isComp || isMaxPerf ? '"0"' : '"1"',
    '"setting.videocfg_texture_detail"': texDetail,
    '"setting.videocfg_particle_detail"': isComp || isMaxPerf ? '"0"' : '"1"',
    '"setting.videocfg_shader_detail"': isComp || isMaxPerf ? '"0"' : '"1"',
    '"setting.videocfg_ao_detail"': isComp || isMaxPerf ? '"0"' : '"1"',
    '"setting.videocfg_hdr_detail"': '"3"',
    '"setting.videocfg_fsr_detail"': isMaxPerf ? '"2"' : '"0"',
    '"setting.msaa_samples"': isMaxPerf ? '"0"' : isComp ? '"2"' : '"4"',
  };

  for (const [key, val] of Object.entries(updates)) {
    const escapedKey = key.replace(/\./g, '\\.');
    const reg = new RegExp(`^\\s*${escapedKey}\\s+".*"`, 'm');
    if (reg.test(content)) {
      content = content.replace(reg, `\t${key}\t\t${val}`);
    } else {
      content = content.replace(/"video\.cfg"\s*\{/i, `"video.cfg"\n{\n\t${key}\t\t${val}`);
    }
  }

  fs.writeFileSync(cfgPath, content, 'utf8');
}

async function applyGtaVProfile(xmlPath, profile, { resolutionX, resolutionY }) {
  let content = fs.readFileSync(xmlPath, 'utf8');
  const shadow = profile === 'MAX_RENDIMIENTO' || profile === 'COMPETITIVO' ? '1' : '2';
  content = content.replace(/<ScreenWidth value="\d+"\/>/i, `<ScreenWidth value="${resolutionX}"/>`);
  content = content.replace(/<ScreenHeight value="\d+"\/>/i, `<ScreenHeight value="${resolutionY}"/>`);
  content = content.replace(/<VSync value="\d+"\/>/i, '<VSync value="0"/>');
  content = content.replace(/<MSAA value="\d+"\/>/i, '<MSAA value="0"/>');
  content = content.replace(/<ShadowQuality value="\d+"\/>/i, `<ShadowQuality value="${shadow}"/>`);
  fs.writeFileSync(xmlPath, content, 'utf8');
}

async function applyApexProfile(cfgPath, profile) {
  let content = fs.readFileSync(cfgPath, 'utf8');
  const csm = profile === 'EQUILIBRADO' ? '1' : '0';
  content = content.replace(/"setting\.mat_vsync_mode"\s+"[^"]+"/i, '"setting.mat_vsync_mode" "0"');
  content = content.replace(/"setting\.nvn_low_latency"\s+"[^"]+"/i, '"setting.nvn_low_latency" "2"');
  content = content.replace(/"setting\.csm_enabled"\s+"[^"]+"/i, `"setting.csm_enabled" "${csm}"`);
  fs.writeFileSync(cfgPath, content, 'utf8');
}

async function applyMinecraftProfile(optionsPath, profile, { fpsLimit }) {
  let content = fs.readFileSync(optionsPath, 'utf8');
  const isLow = profile === 'COMPETITIVO' || profile === 'MAX_RENDIMIENTO';
  const updates = {
    enableVsync: 'false',
    maxFps: `${Math.min(260, Math.max(60, fpsLimit))}`,
    graphicsMode: isLow ? '0' : '1',
    renderDistance: profile === 'MAX_RENDIMIENTO' ? '8' : isLow ? '10' : '12',
    simulationDistance: isLow ? '6' : '8',
    entityShadows: isLow ? 'false' : 'true',
    particles: isLow ? '1' : '0',
  };

  for (const [key, val] of Object.entries(updates)) {
    const reg = new RegExp(`^${key}:.*$`, 'm');
    if (reg.test(content)) {
      content = content.replace(reg, `${key}:${val}`);
    } else {
      content += `\n${key}:${val}`;
    }
  }
  fs.writeFileSync(optionsPath, content, 'utf8');
}

/**
 * 7. GUÍAS PASO A PASO DINÁMICAS (Específicas + Universales según hardware y perfil)
 */
function getInGameGuide(gameId, profileType = 'COMPETITIVO', hw = null, gameMeta = null) {
  const normProfile = normalizeProfileType(profileType);
  const fpsCap = hw?.recommendedFpsCap || hw?.primaryMonitor?.recommendedFpsCap || 141;
  const vramMB = Number(hw?.gpu?.vramMB) || 6144;
  const texAdvice = vramMB >= 8000 ? 'Alto (tenés 8 GB+ de VRAM)' : vramMB >= 5800 ? 'Medio (ideal para 6 GB de VRAM)' : 'Bajo (evita saturar VRAM)';

  if (gameId === 'fortnite') {
    return [
      { step: 1, section: 'Ajustes de Video', setting: 'Modo de renderizado', value: normProfile === 'EQUILIBRADO' || normProfile === 'VISUAL' ? 'DirectX 12' : 'Rendimiento (Fidelidad gráfica baja)', note: 'Reduce drásticamente la carga de shaders en peleas finales.' },
      { step: 2, section: 'Pantalla', setting: 'Límite de frecuencia de imágenes', value: `${fpsCap} FPS`, note: 'Mantiene la latencia estable según los Hz de tu monitor.' },
      { step: 3, section: 'Gráficos avanzados', setting: 'NVIDIA Reflex Low Latency', value: 'Activado + Aumento (Boost)', note: 'Reduce la cola de renderizado para respuesta inmediata.' },
      { step: 4, section: 'Gráficos', setting: 'Sincronización vertical (V-Sync)', value: 'Desactivado', note: 'Elimina el input lag adicional.' },
    ];
  }

  if (gameId === 'valorant') {
    return [
      { step: 1, section: 'Video > General', setting: 'Modo de pantalla', value: 'Pantalla completa', note: 'Evita latencia extra del escritorio.' },
      { step: 2, section: 'Video > General', setting: 'NVIDIA Reflex Low Latency', value: 'Activado + Boost', note: 'Minimiza el retraso de clic a disparo.' },
      { step: 3, section: 'Video > Calidad', setting: 'Renderizado multihilo', value: 'Activado', note: 'Aprovecha todos los núcleos de tu procesador.' },
      { step: 4, section: 'Video > Calidad', setting: 'Calidad de materiales, detalles y UI', value: normProfile === 'VISUAL' ? 'Alto' : 'Bajo', note: 'Claridad limpia de agentes y utilidades.' },
    ];
  }

  if (gameId === 'cs2') {
    return [
      { step: 1, section: 'Video > Avanzado', setting: 'NVIDIA Reflex Low Latency', value: 'Activado + Boost', note: 'Reduce la latencia del motor Source 2.' },
      { step: 2, section: 'Video > Avanzado', setting: 'Sincronización vertical (V-Sync)', value: 'Desactivado', note: 'Sin límite ni retraso de buffer.' },
      { step: 3, section: 'Video > Avanzado', setting: 'Detalle de sombras globales', value: normProfile === 'VISUAL' ? 'Alto' : 'Bajo', note: 'Mejora la estabilidad de los 1% lows en humos y molotovs.' },
      { step: 4, section: 'Video > Avanzado', setting: 'FidelityFX Super Resolution (FSR)', value: normProfile === 'MAX_RENDIMIENTO' ? 'Calidad' : 'Desactivado (Nativo)', note: 'Nitidez máxima en miras a larga distancia.' },
    ];
  }

  if (normProfile === 'VISUAL') {
    return [
      { step: 1, section: 'Pantalla', setting: 'Resolución y Modo', value: 'Nativa en Pantalla Completa', note: 'Conservá tus gráficos en Alto/Ultra; Windows ya prioriza la GPU.' },
      { step: 2, section: 'Gráficos', setting: 'DLSS / FSR / XeSS', value: 'Calidad (si necesitás margen extra)', note: 'Mantiene nitidez casi nativa con menos carga térmica.' },
      { step: 3, section: 'Pantalla', setting: 'Límite de FPS', value: `${fpsCap} FPS`, note: 'Evita consumo y calor innecesario por encima de tu monitor.' },
    ];
  }

  if (normProfile === 'EQUILIBRADO') {
    return [
      { step: 1, section: 'Pantalla', setting: 'V-Sync', value: 'Desactivado', note: 'Menor latencia de control.' },
      { step: 2, section: 'Calidad Gráfica', setting: 'Calidad de Texturas', value: texAdvice, note: 'Ajustado a la memoria real de tu placa de video.' },
      { step: 3, section: 'Calidad Gráfica', setting: 'Sombras, Volumétricos y Reflejos', value: 'Medio', note: 'Son los 3 ajustes que más FPS consumen con menor pérdida visual.' },
      { step: 4, section: 'Escalado', setting: 'NVIDIA DLSS / AMD FSR / Intel XeSS', value: 'Calidad', note: 'Ganá fluidez manteniendo buena calidad de imagen.' },
    ];
  }

  if (normProfile === 'MAX_RENDIMIENTO') {
    return [
      { step: 1, section: 'Pantalla', setting: 'Modo de pantalla y V-Sync', value: 'Pantalla completa + V-Sync Apagado', note: 'Libera recursos del compositor de ventanas.' },
      { step: 2, section: 'Calidad Gráfica', setting: 'Sombras, Postprocesado, Oclusión Ambiental y Follaje', value: 'Bajo / Desactivado', note: 'Maximiza FPS en PCs ajustadas o juegos muy pesados.' },
      { step: 3, section: 'Escalado', setting: 'DLSS / FSR / Escala de resolución', value: 'Equilibrado o Rendimiento (85%)', note: 'Alivia de inmediato el cuello de botella de GPU.' },
    ];
  }

  // Perfil COMPETITIVO universal para cualquier juego
  return [
    { step: 1, section: 'Pantalla', setting: 'Resolución y Pantalla completa', value: 'Resolución nativa + Pantalla completa exclusiva', note: 'Máxima nitidez y menor input lag.' },
    { step: 2, section: 'Sincronización', setting: 'V-Sync y Motion Blur', value: 'Desactivados', note: 'Respuesta inmediata del mouse sin desenfoque.' },
    { step: 3, section: 'Latencia', setting: 'NVIDIA Reflex / AMD Anti-Lag', value: 'Activado + Boost (si el juego lo incluye)', note: 'Vacía la cola de renderizado de la GPU.' },
    { step: 4, section: 'Calidad Gráfica', setting: 'Sombras, Efectos y Postprocesado', value: 'Bajo', note: `Texturas recomendadas: ${texAdvice}.` },
  ];
}

function getNvidiaPanelGuide() {
  return [
    { name: 'Modo de control de energía', value: 'Preferir rendimiento máximo', reason: 'Evita caídas de reloj de la GPU en escenas livianas.' },
    { name: 'Modo de baja latencia', value: 'Ultra', reason: 'Minimiza la cola de cuadros pre-renderizados.' },
    { name: 'Filtrado de texturas - Calidad', value: 'Alto rendimiento', reason: 'Prioriza velocidad de muestreo de texturas sin pérdida notable.' },
    { name: 'Sincronización vertical', value: 'Desactivado', reason: 'Elimina el retraso de sincronización en el driver.' },
    { name: 'NVIDIA Reflex (en juegos compatibles)', value: 'Activado + Boost', reason: 'Sincroniza CPU y GPU justo a tiempo.' },
  ];
}

/**
 * Abre la carpeta del juego, su archivo de configuración seguro o inicia el ejecutable.
 */
async function openGameOrConfig(gameId, action = 'folder') {
  const games = await detectAllGames();
  const game = games.find((g) => g.id === gameId);
  if (!game) return { ok: false, message: 'Juego no encontrado.' };

  if (!electronShell) {
    return { ok: true, simulated: true, target: game.installDir };
  }

  if (action === 'config' && game.configFilePath && fs.existsSync(game.configFilePath)) {
    await electronShell.openPath(game.configFilePath);
    return { ok: true, opened: game.configFilePath };
  }
  if (action === 'launch') {
    if (game.launcher === 'Steam' && game.appId) {
      await electronShell.openExternal(`steam://rungameid/${game.appId}`);
      return { ok: true, opened: `steam://rungameid/${game.appId}` };
    }
    if (game.mainExePath && fs.existsSync(game.mainExePath)) {
      await electronShell.openPath(game.mainExePath);
      return { ok: true, opened: game.mainExePath };
    }
  }
  if (game.installDir && fs.existsSync(game.installDir)) {
    await electronShell.openPath(game.installDir);
    return { ok: true, opened: game.installDir };
  }
  return { ok: false, message: 'No se encontró una ruta accesible para abrir.' };
}

/**
 * Agregar o quitar ejecutables (.exe) y carpetas manuales de juegos.
 */
function addCustomGameManual(targetExePath) {
  if (!targetExePath || !fs.existsSync(targetExePath)) {
    return { ok: false, message: 'El archivo ejecutable no existe o la ruta es inválida.' };
  }
  const ext = path.extname(targetExePath).toLowerCase();
  if (ext !== '.exe') {
    return { ok: false, message: 'El archivo seleccionado debe ser un ejecutable (.exe).' };
  }

  const baseName = path.basename(targetExePath, ext);
  const cleanId = `custom_${baseName.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`;
  const customList = readJson(CUSTOM_GAMES_FILE, []);

  const exists = customList.find((g) => g.id === cleanId || g.mainExePath === targetExePath);
  if (exists) {
    return { ok: true, message: 'El juego ya se encuentra registrado.', game: exists };
  }

  let sizeBytes = 0;
  try {
    sizeBytes = estimateDirSizeFast(path.dirname(targetExePath), 1) || fs.statSync(targetExePath).size;
  } catch {}

  const driveLetter = (path.parse(targetExePath).root || 'C:').replace(/[^a-zA-Z]/g, '').toUpperCase();

  const newGame = {
    id: cleanId,
    name: baseName.charAt(0).toUpperCase() + baseName.slice(1),
    launcher: 'Ejecutable Manual',
    installDir: path.dirname(targetExePath),
    mainExe: path.basename(targetExePath),
    mainExePath: targetExePath,
    driveLetter,
    driveType: 'SSD',
    sizeBytes,
    lastPlayed: getLastPlayedIso(path.dirname(targetExePath), targetExePath),
    installed: true,
  };

  customList.push(newGame);
  writeJson(CUSTOM_GAMES_FILE, customList);
  invalidateGamesCache();
  return { ok: true, message: `Juego "${newGame.name}" añadido correctamente.`, game: newGame };
}

function removeCustomGameManual(gameId) {
  const customList = readJson(CUSTOM_GAMES_FILE, []);
  const filtered = customList.filter((g) => g.id !== gameId);
  writeJson(CUSTOM_GAMES_FILE, filtered);
  lastDetectedGamesMap.delete(gameId);
  invalidateGamesCache();
  return { ok: true, message: 'Juego personalizado eliminado.' };
}

function getCustomGameFolders() {
  return readJson(CUSTOM_FOLDERS_FILE, []);
}

function addCustomGameFolder(folderPath) {
  if (!folderPath || !fs.existsSync(folderPath)) {
    return { ok: false, message: 'La carpeta seleccionada no existe.' };
  }
  const st = fs.statSync(folderPath);
  if (!st.isDirectory()) {
    return { ok: false, message: 'La ruta debe ser una carpeta.' };
  }
  const normalized = path.normalize(folderPath);
  const folders = getCustomGameFolders();
  if (!folders.some((f) => f.toLowerCase() === normalized.toLowerCase())) {
    folders.push(normalized);
    writeJson(CUSTOM_FOLDERS_FILE, folders);
    invalidateGamesCache();
  }
  return { ok: true, folders, message: `Carpeta "${normalized}" agregada al buscador universal.` };
}

function removeCustomGameFolder(folderPath) {
  const normalized = path.normalize(String(folderPath || '')).toLowerCase();
  const folders = getCustomGameFolders().filter((f) => path.normalize(f).toLowerCase() !== normalized);
  writeJson(CUSTOM_FOLDERS_FILE, folders);
  invalidateGamesCache();
  return { ok: true, folders, message: 'Carpeta manual quitada de la lista.' };
}

module.exports = {
  GAME_CATEGORIES,
  UNIVERSAL_PROFILES,
  normalizeProfileType,
  classifyGameAutomatically,
  setGameCategory,
  getMonitorAndHardwareContext,
  detectAllGames,
  resolveGameConfigPath,
  getLaunchOptionsSuggestion,
  confirmGameLaunchOptions,
  applyGameProfile,
  restoreGameOriginalConfig,
  restoreAllGamesOriginalConfig,
  optimizeAllDetectedGames,
  getInGameGuide,
  getNvidiaPanelGuide,
  openGameOrConfig,
  addCustomGameManual,
  removeCustomGameManual,
  getCustomGameFolders,
  addCustomGameFolder,
  removeCustomGameFolder,
};
