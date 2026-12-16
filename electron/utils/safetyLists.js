/**
 * Listas de seguridad estrictas para TURBO PC — Ultimate Game Optimizer.
 * Garantiza que NUNCA se cierren procesos críticos de Windows, antivirus,
 * audio, red, drivers de GPU, anti-cheats, juegos activos ni launchers activos,
 * y que jamás se modifiquen binarios ni archivos protegidos por anti-cheat.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const ANTI_CHEAT_PROCESSES = new Set([
  'vgtray.exe',
  'vgc.exe',
  'vgk.sys',
  'easyanticheat.exe',
  'easyanticheat_eos.exe',
  'easyanticheat_setup.exe',
  'start_protected_game.exe',
  'beservice.exe',
  'beservice_x64.exe',
  'bedaisy.sys',
  'battleye.exe',
  'faceitclient.exe',
  'faceitservice.exe',
  'faceit.exe',
  'ricochet.exe',
  'randgrid.sys',
  'pbsvc.exe',
  'pnkbstra.exe',
  'pnkbstrb.exe',
  'gameguard.des',
  'gamemon.des',
  'gamemon64.des',
  'xhunter1.sys',
  'xigncode.exe',
  'eaanticheat.gameservice.exe',
  'eaanticheat.gameservicelauncher.exe',
  'ace-base.sys',
  'sguard64.exe',
]);

const CRITICAL_SYSTEM_PROCESSES = new Set([
  // Núcleo de Windows y sesión
  'system', 'idle', 'registry', 'smss.exe', 'csrss.exe', 'wininit.exe',
  'services.exe', 'lsass.exe', 'lsm.exe', 'svchost.exe', 'winlogon.exe',
  'dwm.exe', 'explorer.exe', 'fontdrvhost.exe', 'sihost.exe', 'taskhostw.exe',
  'ctfmon.exe', 'conhost.exe', 'dllhost.exe', 'rundll32.exe', 'spoolsv.exe',
  'wlanext.exe', 'audiodg.exe', 'dasHost.exe', 'dashost.exe', 'WmiPrvSE.exe',
  'wmiprvse.exe', 'RuntimeBroker.exe', 'runtimebroker.exe', 'StartMenuExperienceHost.exe',
  'startmenuexperiencehost.exe', 'ShellExperienceHost.exe', 'shellexperiencehost.exe',
  'SearchHost.exe', 'searchhost.exe', 'TextInputHost.exe', 'textinputhost.exe',
  'ApplicationFrameHost.exe', 'applicationframehost.exe', 'SystemSettings.exe',
  'systemsettings.exe', 'UserOOBEBroker.exe', 'SecurityHealthSystray.exe',
  'securityhealthsystray.exe', 'SecurityHealthService.exe', 'securityhealthservice.exe',
  'smartscreen.exe', 'lsaiso.exe', 'MemCompression', 'memcompression', 'vmmem',
  'powershell.exe', 'pwsh.exe', 'cmd.exe', 'taskmgr.exe', 'dllhost.exe',
  'wuauclt.exe', 'usoclient.exe', 'tiworker.exe', 'trustedinstaller.exe',

  // Antivirus y Seguridad
  'msmpeng.exe', 'mpcmdrun.exe', 'nissrv.exe', 'avp.exe', 'avastsvc.exe',
  'avastui.exe', 'avgsvc.exe', 'avgui.exe', 'bdagent.exe', 'vsserv.exe',
  'mbam.exe', 'mbamservice.exe', 'eset.exe', 'ekrn.exe', 'egui.exe',
  'sophosfs.exe', 'mcshield.exe', 'NortonSecurity.exe', 'nortonsecurity.exe',
  'kaspersky.exe', 'WRSA.exe', 'wrsa.exe', 'cylancesvc.exe',

  // Drivers GPU, Audio, Red y Periféricos esenciales
  'nvcontainer.exe', 'nvdisplay.container.exe', 'nvidia share.exe', 'nvidia overlay.exe',
  'nvidia web helper.exe', 'nvcplui.exe',
  'amdrsserv.exe', 'amdow.exe', 'radeonsoftware.exe', 'atiesrxx.exe', 'atieclxx.exe',
  'igfxem.exe', 'igfxhk.exe', 'igfxcuiservice.exe', 'intelcphdcpsvc.exe', 'arccontrol.exe',
  'rtkauduservice64.exe', 'ravbg64.exe', 'nahimicservice.exe', 'dolbydax2api.exe',
  'steelseriesgg.exe', 'steelseriessonar.exe',
  'lghub_agent.exe', 'rzsynapse.exe', 'corsair.service.exe',

  // Anti-Cheats (cerrarlos expulsaría al jugador de la partida)
  ...ANTI_CHEAT_PROCESSES,

  // Propia app y entorno de desarrollo
  'electron.exe', 'turbo pc - ultimate game optimizer.exe', 'turbo pc — ultimate game optimizer.exe',
  'turbo-pc-optimizer.exe', 'turbo pc optimizer.exe', 'turbo-pc.exe', 'node.exe',
  path.basename(process.execPath || '').toLowerCase(),
].filter(Boolean).map((p) => p.trim().toLowerCase()));

/**
 * Procesos conocidos de juegos y launchers que NUNCA se deben cerrar en Modo TURBO
 * ni durante "OPTIMIZAR TODO" mientras estén abiertos.
 */
const PROTECTED_GAME_AND_LAUNCHER_PROCESSES = new Set([
  // Juegos populares
  'fortniteclient-win64-shipping.exe', 'valorant.exe', 'valorant-win64-shipping.exe',
  'cs2.exe', 'csgo.exe', 'gta5.exe', 'playgtav.exe', 'cod.exe', 'modernwarfare.exe',
  'robloxplayerbeta.exe', 'r5apex.exe', 'leagueclient.exe', 'league of legends.exe',
  'dota2.exe', 'overwatch.exe', 'minecraft.windows.exe', 'javaw.exe', 'eldenring.exe',
  'cyberpunk2077.exe', 'rocketleague.exe', 'rainbowsix.exe', 'pubg.exe', 'tslgame.exe',
  'genshinimpact.exe', 'fc24.exe', 'fc25.exe', 'baldursgate3.exe', 'rustclient.exe',
  'marvelrivals-win64-shipping.exe', 'deadlock.exe', 'helldivers2.exe', 'palworld-win64-shipping.exe',
  'rdr2.exe', 'forzahorizon5.exe', 'hogwartslegacy.exe', 'starfield.exe', 'b1-win64-shipping.exe',
  // Emuladores
  'retroarch.exe', 'dolphin.exe', 'pcsx2-qt.exe', 'pcsx2.exe', 'rpcs3.exe', 'cemu.exe', 'ppssppwindows64.exe', 'ryujinx.exe',
  // Launchers
  'steam.exe', 'steamwebhelper.exe', 'epicgameslauncher.exe', 'riotclientservices.exe',
  'riotclientux.exe', 'battle.net.exe', 'upc.exe', 'ubisoftconnect.exe',
  'eadesktop.exe', 'eabackgroundservice.exe', 'galaxyclient.exe', 'xboxpcapp.exe', 'gamingservices.exe',
].map((p) => p.toLowerCase()));

/**
 * Procesos de fondo no esenciales seguros de cerrar cuando consumen recursos
 * (actualizadores secundarios, widgets, asistentes de Office/Adobe, telemetría de terceros).
 */
const SAFE_TURBO_CLOSABLE_CANDIDATES = new Set([
  'onedrive.exe', 'cortana.exe', 'yourphone.exe', 'phoneexperiencehost.exe',
  'widgetservice.exe', 'widgets.exe', 'gamebarpresencewriter.exe',
  'skypeapp.exe', 'skypebackgroundhost.exe', 'teams.exe', 'ms-teams.exe',
  'msteamsupdate.exe', 'officeclicktorun.exe', 'acrotray.exe', 'armsvc.exe',
  'adobeipcbroker.exe', 'adobenotificationclient.exe', 'ccxprocess.exe',
  'coresync.exe', 'creative cloud.exe', 'ituneshelper.exe', 'spotifywebhelper.exe',
  'dropboxupdate.exe', 'googlecrashhandler.exe', 'googlecrashhandler64.exe',
  'braveupdate.exe', 'microsoftedgeupdate.exe', 'steamerrorreporter.exe',
  'epicwebhelper.exe', 'overwolfhelper.exe', 'winrar.exe', 'calculatorapp.exe',
]);

/**
 * Procesos adicionales que pueden bajar de prioridad según las preferencias del usuario.
 */
const GAME_MODE_BACKGROUND_TARGETS = {
  browsers: ['chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'opera.exe', 'vivaldi.exe'],
  cloudSync: ['onedrive.exe', 'dropbox.exe', 'googledrivesync.exe', 'GoogleDriveFS.exe', 'megasync.exe'],
  media: ['spotify.exe', 'itunes.exe', 'wmplayer.exe', 'vlc.exe'],
  discord: ['discord.exe'],
  launchers: [
    'steam.exe', 'epicgameslauncher.exe', 'battle.net.exe',
    'upc.exe', 'eadesktop.exe', 'galaxyclient.exe',
  ],
};

/**
 * Carpetas del sistema operativo que JAMÁS deben tocarse para borrado de archivos de usuario.
 */
const PROTECTED_SYSTEM_PATHS = [
  'c:\\windows\\system32',
  'c:\\windows\\syswow64',
  'c:\\windows\\winsxs',
  'c:\\windows\\boot',
  'c:\\windows\\fonts',
  'c:\\windows\\inf',
  'c:\\windows\\drivers',
  'c:\\program files\\windows defender',
  'c:\\program files\\riot vanguard',
  'c:\\program files (x86)\\easyanticheat',
  'c:\\program files (x86)\\easyanticheat_eos',
  'c:\\program files (x86)\\common files\\battleye',
  'c:\\recovery',
  'c:\\$recycle.bin',
  'c:\\system volume information',
];

/**
 * Extensiones binarias o protegidas por anti-cheat que JAMÁS pueden ser editadas como config de juegos.
 */
const FORBIDDEN_GAME_CONFIG_EXTENSIONS = new Set([
  '.exe', '.dll', '.sys', '.pak', '.sig', '.ucas', '.utoc', '.asi', '.bin', '.dat', '.cat', '.drv', '.ocx', '.vpk',
]);

function isAntiCheatProcess(processName = '') {
  const lower = String(processName).trim().toLowerCase();
  if (!lower) return false;
  if (ANTI_CHEAT_PROCESSES.has(lower)) return true;
  const withExe = lower.endsWith('.exe') || lower.endsWith('.sys') || lower.endsWith('.des')
    ? lower
    : `${lower}.exe`;
  return ANTI_CHEAT_PROCESSES.has(withExe);
}

function isCriticalProcess(processName = '') {
  const lower = String(processName).trim().toLowerCase();
  if (!lower) return true;
  if (CRITICAL_SYSTEM_PROCESSES.has(lower) || isAntiCheatProcess(lower)) return true;
  const withExe = lower.endsWith('.exe') ? lower : `${lower}.exe`;
  return CRITICAL_SYSTEM_PROCESSES.has(withExe);
}

function isProtectedGameOrLauncher(processName = '') {
  const lower = String(processName).trim().toLowerCase();
  const withExe = lower.endsWith('.exe') ? lower : `${lower}.exe`;
  return PROTECTED_GAME_AND_LAUNCHER_PROCESSES.has(lower) || PROTECTED_GAME_AND_LAUNCHER_PROCESSES.has(withExe);
}

function isSafeTurboCandidate(processName = '') {
  const lower = String(processName).trim().toLowerCase();
  const withExe = lower.endsWith('.exe') ? lower : `${lower}.exe`;
  return SAFE_TURBO_CLOSABLE_CANDIDATES.has(lower) || SAFE_TURBO_CLOSABLE_CANDIDATES.has(withExe);
}

/**
 * Detecta si un juego usa un sistema Anti-Cheat conocido inspeccionando su carpeta de instalación e ID.
 */
function detectGameAntiCheat(installDir = '', gameId = '', gameName = '') {
  const idLow = String(gameId || '').toLowerCase();
  const nameLow = String(gameName || '').toLowerCase();

  if (idLow === 'valorant' || nameLow.includes('valorant') || nameLow.includes('league of legends')) {
    return { protected: true, name: 'Riot Vanguard' };
  }
  if (idLow === 'cs2' || nameLow.includes('counter-strike')) {
    return { protected: true, name: 'Valve Anti-Cheat (VAC)' };
  }
  if (idLow === 'cod' || nameLow.includes('call of duty') || nameLow.includes('warzone')) {
    return { protected: true, name: 'RICOCHET Anti-Cheat' };
  }
  if (idLow === 'fortnite' || nameLow.includes('fortnite') || idLow === 'apex' || nameLow.includes('apex legends')) {
    return { protected: true, name: 'Easy Anti-Cheat (EAC)' };
  }

  if (installDir && fs.existsSync(installDir)) {
    try {
      const entries = fs.readdirSync(installDir).map((e) => e.toLowerCase());
      if (entries.some((e) => e.includes('easyanticheat') || e === 'start_protected_game.exe')) {
        return { protected: true, name: 'Easy Anti-Cheat (EAC)' };
      }
      if (entries.some((e) => e.includes('battleye') || e.includes('beservice'))) {
        return { protected: true, name: 'BattlEye' };
      }
      if (entries.some((e) => e.includes('eaanticheat'))) {
        return { protected: true, name: 'EA AntiCheat' };
      }
      if (entries.some((e) => e.includes('gameguard') || e.includes('xigncode'))) {
        return { protected: true, name: 'Anti-Cheat Kernel' };
      }
    } catch {
      // continuar
    }
  }

  return { protected: false, name: null };
}

/**
 * Verifica que una ruta de configuración de juego sea 100% segura de editar:
 * - Solo archivos de texto de preferencias de usuario (.ini, .txt, .xml, .cfg, .json)
 * - Jamás ejecutables, DLLs, paquetes (.pak) ni carpetas de Anti-Cheat.
 */
function isSafeUserGameConfigPath(configPath = '') {
  if (!configPath) return false;
  const norm = String(configPath).trim().replace(/\//g, '\\').toLowerCase();
  const ext = path.extname(norm);

  if (FORBIDDEN_GAME_CONFIG_EXTENSIONS.has(ext)) return false;
  if (!['.ini', '.txt', '.xml', '.cfg', '.json'].includes(ext)) return false;

  const forbiddenTokens = [
    '\\easyanticheat\\',
    '\\battleye\\',
    '\\riot vanguard\\',
    '\\eaanticheat\\',
    '\\gameguard\\',
    '\\windows\\system32\\',
    '\\binaries\\win64\\',
  ];
  if (forbiddenTokens.some((tok) => norm.includes(tok))) return false;

  // No tocar jamás archivos de guardados, cuentas o controles
  const base = path.basename(norm);
  const saveOrAccountKeywords = ['save', 'slot', 'account', 'login', 'token', 'auth', 'keybind', 'input.ini'];
  if (saveOrAccountKeywords.some((kw) => base.includes(kw))) return false;

  return true;
}

function isProtectedSystemPath(targetPath = '') {
  const normalized = String(targetPath).trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  if (!normalized) return true;
  if (/^[a-z]:$/.test(normalized)) return true;
  if (
    normalized === 'c:\\windows' ||
    normalized === 'c:\\program files' ||
    normalized === 'c:\\program files (x86)' ||
    normalized === 'c:\\programdata' ||
    normalized === 'c:\\users'
  ) {
    return true;
  }

  // Proteger la raíz del perfil del usuario y las carpetas raíz de Documentos, Fotos, Videos, Escritorio
  const homeLower = os.homedir().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  const protectedUserRoots = [
    homeLower,
    `${homeLower}\\documents`,
    `${homeLower}\\pictures`,
    `${homeLower}\\videos`,
    `${homeLower}\\desktop`,
    `${homeLower}\\music`,
    `${homeLower}\\saved games`,
  ];
  if (protectedUserRoots.includes(normalized)) {
    return true;
  }

  return PROTECTED_SYSTEM_PATHS.some((protectedDir) =>
    normalized === protectedDir || normalized.startsWith(`${protectedDir}\\`)
  );
}

module.exports = {
  ANTI_CHEAT_PROCESSES,
  CRITICAL_SYSTEM_PROCESSES,
  PROTECTED_GAME_AND_LAUNCHER_PROCESSES,
  SAFE_TURBO_CLOSABLE_CANDIDATES,
  GAME_MODE_BACKGROUND_TARGETS,
  PROTECTED_SYSTEM_PATHS,
  FORBIDDEN_GAME_CONFIG_EXTENSIONS,
  isAntiCheatProcess,
  isCriticalProcess,
  isProtectedGameOrLauncher,
  isSafeTurboCandidate,
  detectGameAntiCheat,
  isSafeUserGameConfigPath,
  isProtectedSystemPath,
};
