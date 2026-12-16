/**
 * MÓDULO 4 — GESTOR DE ARRANQUE, LIMPIADOR DE PROCESOS INNECESARIOS Y MONITOR DE PROCESOS
 * - Usa la API .NET [Microsoft.Win32.Registry] directamente (sin New-Item -Force que borraba
 *   las demás entradas de StartupApproved) y escribe el formato binario exacto de 12 bytes
 *   con timestamp FILETIME de Windows 10/11 (compatible 100% con el Administrador de Tareas).
 * - Incluye detector y limpiador dedicado de Procesos Innecesarios en segundo plano.
 * - Cierra árboles completos de procesos (/T /F) para evitar que subprocesos revivan solos.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const si = require('systeminformation');
const { runPowerShell, runPowerShellJson, runCommand } = require('../utils/powershell');
const { getDataDir } = require('../utils/storage');
const {
  isCriticalProcess,
  isProtectedGameOrLauncher,
  isSafeTurboCandidate,
} = require('../utils/safetyLists');
const historyService = require('./historyService');
const telemetryService = require('./telemetryService');

let startupItemsCache = { ts: 0, data: null, dataDir: null, inFlight: null };
let unnecessaryGroupsCache = { ts: 0, data: null, inFlight: null };

function invalidateStartupCache() {
  startupItemsCache.ts = 0;
  startupItemsCache.data = null;
}

function invalidateProcessesCache() {
  unnecessaryGroupsCache.ts = 0;
  unnecessaryGroupsCache.data = null;
  telemetryService.invalidateTelemetryCache();
}

const HIGH_IMPACT_KEYWORDS = [
  'steam', 'epicgames', 'riot', 'discord', 'teams', 'onedrive', 'adobe',
  'creative cloud', 'spotify', 'cortana', 'overwolf', 'skype', 'dropbox',
  'docker', 'wallpaper', 'comet', 'perplexity'
];
const MEDIUM_IMPACT_KEYWORDS = [
  'brave', 'chrome', 'edge', 'itunes', 'razersynapse', 'lghub', 'icue',
  'flow.launcher', 'vibrance', 'crosshair', 'gemini', 'updater'
];

/**
 * Diccionario descriptivo en español para explicar por qué un proceso es innecesario
 * o prescindible en segundo plano.
 */
const UNNECESSARY_PROCESS_DESCRIPTIONS = {
  'onedrive.exe': 'Sincronización en la nube en segundo plano (consume red y RAM)',
  'onedrive.sync.service.exe': 'Servicio auxiliar de sincronización de OneDrive',
  'teams.exe': 'Microsoft Teams corriendo en segundo plano',
  'ms-teams.exe': 'Cliente Microsoft Teams en segundo plano',
  'msteamsupdate.exe': 'Actualizador automático de Microsoft Teams',
  'overwolflauncher.exe': 'Overlay secundario Overwolf (alto consumo en juegos)',
  'overwolf.exe': 'Cliente Overwolf en segundo plano',
  'overwolfhelper.exe': 'Proceso auxiliar de Overwolf',
  'overwolfhelper64.exe': 'Proceso auxiliar x64 de Overwolf',
  'cortana.exe': 'Asistente Cortana inactivo',
  'widgetservice.exe': 'Panel de Widgets y noticias de Windows 11',
  'widgets.exe': 'Proceso web de Widgets de Windows 11',
  'yourphone.exe': 'Enlace Móvil (Phone Link) en segundo plano',
  'phoneexperiencehost.exe': 'Sincronización de Enlace Móvil en segundo plano',
  'gamebarpresencewriter.exe': 'Escritor de presencia Xbox Game Bar innecesario',
  'googleupdater.exe': 'Actualizador secundario de Google en espera',
  'updater.exe': 'Actualizador automático de aplicaciones en segundo plano',
  'googlecrashhandler.exe': 'Monitor de reportes de fallos de Google',
  'googlecrashhandler64.exe': 'Monitor x64 de reportes de fallos de Google',
  'microsoftedgeupdate.exe': 'Servicio de actualización silenciosa de Edge',
  'braveupdate.exe': 'Actualizador silencioso de Brave en segundo plano',
  'adobeipcbroker.exe': 'Proceso residente de Adobe Creative Cloud',
  'adobenotificationclient.exe': 'Notificaciones en segundo plano de Adobe',
  'ccxprocess.exe': 'Servicio de experiencia de Adobe Creative Cloud',
  'coresync.exe': 'Sincronizador de archivos de Adobe Cloud',
  'acrotray.exe': 'Asistente de bandeja de Adobe Acrobat',
  'officeclicktorun.exe': 'Telemetría y actualización de Microsoft Office',
  'spotifywebhelper.exe': 'Web helper residente de Spotify',
  'skypebackgroundhost.exe': 'Host en segundo plano de Skype',
  'comet.exe': 'Navegador/asistente Comet iniciado automáticamente en fondo',
  'perplexity.exe': 'Aplicación residente Perplexity en segundo plano',
  'geminiapplauncher.exe': 'Lanzador residente de Gemini en segundo plano',
};

function estimateStartupImpact(name = '', command = '') {
  const combined = `${name} ${command}`.toLowerCase();
  if (HIGH_IMPACT_KEYWORDS.some((k) => combined.includes(k))) return 'Alto';
  if (MEDIUM_IMPACT_KEYWORDS.some((k) => combined.includes(k))) return 'Medio';
  return 'Bajo';
}

/**
 * Lee todos los programas del arranque de Windows usando .NET RegistryKey directo
 * para manejar nombres con puntos, espacios o barras invertidas sin errores.
 */
async function getStartupItems(force = false) {
  const now = Date.now();
  const currentDataDir = getDataDir();
  if (
    !force &&
    startupItemsCache.data &&
    startupItemsCache.dataDir === currentDataDir &&
    now - startupItemsCache.ts < 250
  ) {
    return startupItemsCache.data;
  }
  if (!force && startupItemsCache.inFlight && startupItemsCache.dataDir === currentDataDir) {
    return startupItemsCache.inFlight;
  }

  startupItemsCache.dataDir = currentDataDir;
  startupItemsCache.inFlight = getStartupItemsInternal()
    .then((res) => {
      startupItemsCache.data = res;
      startupItemsCache.dataDir = currentDataDir;
      startupItemsCache.ts = Date.now();
      return res;
    })
    .finally(() => {
      startupItemsCache.inFlight = null;
    });
  return startupItemsCache.inFlight;
}

async function getStartupItemsInternal() {
  const psScript = `
    $items = New-Object System.Collections.Generic.List[Object]

    function Read-RegistryScope($hiveName, $runSubKey, $approvedSubKey, $scopeLabel) {
      $hive = if ($hiveName -eq 'HKCU') { [Microsoft.Win32.Registry]::CurrentUser } else { [Microsoft.Win32.Registry]::LocalMachine }
      $runKey = $hive.OpenSubKey($runSubKey, $false)
      if (-not $runKey) { return }
      $appKey = $hive.OpenSubKey($approvedSubKey, $false)

      foreach ($valName in $runKey.GetValueNames()) {
        if ([string]::IsNullOrWhiteSpace($valName)) { continue }
        $cmd = [string]$runKey.GetValue($valName, '')
        $enabled = $true

        if ($appKey) {
          $bytes = $appKey.GetValue($valName, $null)
          if ($bytes -is [byte[]] -and $bytes.Length -gt 0) {
            # En Windows 10/11: 0x02 o 0x06 (par) = Habilitado; 0x03, 0x01, 0x07 (impar) = Deshabilitado
            $enabled = (($bytes[0] -band 1) -eq 0)
          }
        }

        $items.Add([PSCustomObject]@{
          name = [string]$valName
          command = $cmd
          scope = $scopeLabel
          hive = $hiveName
          runSubKey = $runSubKey
          approvedSubKey = $approvedSubKey
          enabled = [bool]$enabled
          type = 'registry'
        })
      }

      if ($appKey) { $appKey.Close() }
      $runKey.Close()
    }

    Read-RegistryScope 'HKCU' 'Software\\Microsoft\\Windows\\CurrentVersion\\Run' 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run' 'Usuario (HKCU)'
    Read-RegistryScope 'HKLM' 'Software\\Microsoft\\Windows\\CurrentVersion\\Run' 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run' 'Sistema (HKLM)'
    Read-RegistryScope 'HKLM' 'Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run' 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32' 'Sistema x86 (HKLM)'

    # Leer estado de StartupApproved\StartupFolder para accesos directos de la carpeta Inicio
    $folderApproved = @{}
    $faKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder', $false)
    if ($faKey) {
      foreach ($vn in $faKey.GetValueNames()) {
        $b = $faKey.GetValue($vn, $null)
        if ($b -is [byte[]] -and $b.Length -gt 0) {
          $folderApproved[$vn] = (($b[0] -band 1) -eq 0)
        }
      }
      $faKey.Close()
    }

    [PSCustomObject]@{
      regItems = $items
      folderApproved = $folderApproved
    } | ConvertTo-Json -Compress -Depth 5
  `;

  const parsed = await runPowerShellJson(psScript, { regItems: [], folderApproved: {} }, 15000);
  const regList = Array.isArray(parsed?.regItems)
    ? parsed.regItems
    : parsed?.regItems
      ? [parsed.regItems]
      : [];
  const folderApprovedMap = parsed?.folderApproved || {};

  // Revisar carpeta Inicio del usuario + respaldos previos de _DisabledByTurboPC
  const startupFolder = path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'
  );
  const disabledStartupFolder = `${startupFolder}_DisabledByTurboPC`;

  const folderItems = [];
  if (fs.existsSync(startupFolder)) {
    for (const file of fs.readdirSync(startupFolder)) {
      if (file.toLowerCase() === 'desktop.ini') continue;
      const isApproved = folderApprovedMap[file] !== undefined ? Boolean(folderApprovedMap[file]) : true;
      folderItems.push({
        name: path.parse(file).name,
        command: path.join(startupFolder, file),
        fileName: file,
        scope: 'Carpeta Inicio',
        hive: 'HKCU',
        approvedSubKey: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder',
        enabled: isApproved,
        inLegacyDisabledFolder: false,
        type: 'folder',
      });
    }
  }

  if (fs.existsSync(disabledStartupFolder)) {
    for (const file of fs.readdirSync(disabledStartupFolder)) {
      if (file.toLowerCase() === 'desktop.ini') continue;
      // Si no está duplicado en la carpeta principal
      if (!folderItems.some((f) => f.fileName === file)) {
        folderItems.push({
          name: path.parse(file).name,
          command: path.join(disabledStartupFolder, file),
          fileName: file,
          scope: 'Carpeta Inicio',
          hive: 'HKCU',
          approvedSubKey: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder',
          enabled: false,
          inLegacyDisabledFolder: true,
          type: 'folder',
        });
      }
    }
  }

  const all = [...regList, ...folderItems].map((item) => {
    const impact = estimateStartupImpact(item.name, item.command);
    return {
      id: `${item.scope}_${item.name}`,
      ...item,
      impact,
      requiresAdmin: String(item.hive) === 'HKLM',
    };
  });

  const rank = { Alto: 3, Medio: 2, Bajo: 1 };
  all.sort((a, b) => (rank[b.impact] || 0) - (rank[a.impact] || 0));

  return all;
}

/**
 * Habilita o deshabilita un elemento de inicio usando [Microsoft.Win32.Registry]::CreateSubKey
 * para NO sobrescribir jamás los demás elementos ya desactivados, y guardando el timestamp
 * FILETIME de 64 bits exacto que utiliza el Administrador de Tareas de Windows 10/11.
 */
async function setStartupItemState(item, targetEnabled, skipHistorySnapshot = false) {
  if (!item || !item.name) {
    return { ok: false, message: 'Elemento de arranque inválido.' };
  }

  // Si un acceso directo estaba en la antigua carpeta _DisabledByTurboPC y se vuelve a activar, devolverlo a Startup
  if (item.type === 'folder' && item.inLegacyDisabledFolder && targetEnabled) {
    const startupFolder = path.join(
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
      'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'
    );
    const disabledFolder = `${startupFolder}_DisabledByTurboPC`;
    const src = path.join(disabledFolder, item.fileName);
    const dest = path.join(startupFolder, item.fileName);
    try {
      if (fs.existsSync(src)) fs.renameSync(src, dest);
    } catch (err) {
      return { ok: false, message: `No se pudo restaurar el acceso directo: ${err.message}` };
    }
  }

  // Determinar clave y nombre de valor en StartupApproved
  const hive = item.hive || (String(item.scope).includes('HKLM') ? 'HKLM' : 'HKCU');
  const approvedSubKey =
    item.approvedSubKey ||
    (item.type === 'folder'
      ? 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder'
      : String(item.scope).includes('x86')
        ? 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32'
        : 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run');

  const valueName = item.type === 'folder' ? item.fileName : item.name;

  // Codificar en Base64 para evitar cualquier problema de escape con barras invertidas, comillas o puntos
  const subKeyB64 = Buffer.from(String(approvedSubKey), 'utf8').toString('base64');
  const valNameB64 = Buffer.from(String(valueName), 'utf8').toString('base64');

  const ps = `
    $ErrorActionPreference = 'Stop'
    $subKey = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${subKeyB64}'))
    $valName = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${valNameB64}'))
    $root = if ('${hive}' -eq 'HKLM') { [Microsoft.Win32.Registry]::LocalMachine } else { [Microsoft.Win32.Registry]::CurrentUser }

    $key = $root.CreateSubKey($subKey, $true)
    if (-not $key) { throw 'No se pudo abrir la clave de registro con permisos de escritura.' }

    if (${targetEnabled ? '$true' : '$false'}) {
      [byte[]]$data = 0x02,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00
    } else {
      $ftBytes = [BitConverter]::GetBytes([DateTime]::UtcNow.ToFileTimeUtc())
      [byte[]]$data = @(0x03,0x00,0x00,0x00) + $ftBytes
    }

    $key.SetValue($valName, [byte[]]$data, [Microsoft.Win32.RegistryValueKind]::Binary)

    # Verificar lectura inmediata del byte escrito
    $verify = $key.GetValue($valName, $null)
    $key.Close()

    if ($verify -is [byte[]] -and $verify.Length -ge 12) {
      $isNowEnabled = (($verify[0] -band 1) -eq 0)
      Write-Output "VERIFIED:$isNowEnabled"
    } else {
      throw 'No se pudo verificar el valor escrito en el Registro.'
    }
  `;

  const res = await runPowerShell(ps, 10000);
  const expectedToken = `VERIFIED:${targetEnabled ? 'True' : 'False'}`;

  if (!res.ok || !res.stdout.includes(expectedToken)) {
    return {
      ok: false,
      requiresAdmin: hive === 'HKLM',
      message:
        hive === 'HKLM'
          ? 'Este elemento pertenece al Sistema (HKLM). Usá el botón «Elevar a Admin» arriba a la derecha para modificarlo.'
          : `Windows impidió cambiar este inicio (${res.stderr || 'acceso protegido por antivirus'}).`,
    };
  }

  if (!skipHistorySnapshot) {
    const snap = historyService.getSnapshots();
    const list = Array.isArray(snap.toggledStartupItems) ? [...snap.toggledStartupItems] : [];
    const existingIdx = list.findIndex((x) => x.id === item.id);
    if (existingIdx === -1) {
      list.push({ ...item, previousEnabled: !targetEnabled });
    } else if (list[existingIdx].previousEnabled === targetEnabled) {
      // Si el usuario lo devolvió manualmente a su estado original, quitar del snapshot pendiente
      list.splice(existingIdx, 1);
    }
    historyService.updateSnapshots({ toggledStartupItems: list });

    historyService.logAction({
      module: 'ARRANQUE',
      title: `${targetEnabled ? 'Habilitado' : 'Desactivado'} en el inicio: ${item.name}`,
      details: `Ámbito: ${item.scope} • Impacto: ${item.impact}`,
      reversible: true,
    });
  }

  invalidateStartupCache();

  return {
    ok: true,
      enabled: targetEnabled,
    message: `${item.name} quedó ${targetEnabled ? 'ACTIVADO' : 'DESACTIVADO'} correctamente en el arranque de Windows.`,
  };
}

/**
 * Obtiene la lista completa de procesos en ejecución ordenados por consumo,
 * agrupando subprocesos o mostrando instancias claras.
 */
async function getRunningProcesses() {
  const procData = await si.processes();
  const totalMem = os.totalmem();
  const ownPid = process.pid;

  const list = (procData.list || [])
    .filter(
      (p) =>
        p.pid > 4 &&
        p.name &&
        p.name.toLowerCase() !== 'system idle process' &&
        p.name.toLowerCase() !== 'idle'
    )
    .map((p) => {
      const memBytes = p.memRss ? p.memRss * 1024 : Math.round(((p.mem || 0) / 100) * totalMem);
      const nameLower = p.name.toLowerCase();
      const critical = isCriticalProcess(p.name) || p.pid === ownPid;
      const unnecessaryReason =
        UNNECESSARY_PROCESS_DESCRIPTIONS[nameLower] ||
        (isSafeTurboCandidate(p.name)
          ? 'Proceso secundario en segundo plano prescindible'
          : null);

      return {
        pid: p.pid,
        name: p.name,
        cpu: Number((p.cpu || 0).toFixed(1)),
        memMB: Math.round(memBytes / (1024 * 1024)),
        memBytes,
        memPercent: Number(((memBytes / totalMem) * 100).toFixed(1)),
        path: p.path || '',
        user: p.user || '',
        isCritical: critical,
        isUnnecessary: !critical && !isProtectedGameOrLauncher(p.name) && Boolean(unnecessaryReason),
        unnecessaryReason,
      };
    })
    .sort((a, b) => b.memMB - a.memMB)
    .slice(0, 140);

  return list;
}

/**
 * Detecta y agrupa todos los procesos innecesarios/prescindibles abiertos ahora mismo
 * para el nuevo apartado "Limpiar Procesos Innecesarios" del Módulo 4.
 */
async function getUnnecessaryProcessGroups(force = false) {
  const now = Date.now();
  if (!force && unnecessaryGroupsCache.data && now - unnecessaryGroupsCache.ts < 2500) {
    return unnecessaryGroupsCache.data;
  }
  if (!force && unnecessaryGroupsCache.inFlight) {
    return unnecessaryGroupsCache.inFlight;
  }

  unnecessaryGroupsCache.inFlight = getUnnecessaryProcessGroupsInternal()
    .then((res) => {
      unnecessaryGroupsCache.data = res;
      unnecessaryGroupsCache.ts = Date.now();
      return res;
    })
    .finally(() => {
      unnecessaryGroupsCache.inFlight = null;
    });
  return unnecessaryGroupsCache.inFlight;
}

async function getUnnecessaryProcessGroupsInternal() {
  const procData = await si.processes();
  const totalMem = os.totalmem();
  const ownPid = process.pid;

  const groupsMap = new Map();

  for (const p of procData.list || []) {
    if (!p.name || p.pid <= 4 || p.pid === ownPid) continue;
    const nameLower = p.name.toLowerCase();
    if (isCriticalProcess(nameLower) || isProtectedGameOrLauncher(nameLower)) continue;

    const reason =
      UNNECESSARY_PROCESS_DESCRIPTIONS[nameLower] ||
      (isSafeTurboCandidate(nameLower)
        ? 'Aplicación o servicio auxiliar corriendo en segundo plano sin necesidad'
        : null);

    if (!reason) continue;

    const memBytes = p.memRss ? p.memRss * 1024 : Math.round(((p.mem || 0) / 100) * totalMem);
    let grp = groupsMap.get(nameLower);
    if (!grp) {
      grp = {
        id: nameLower,
        exeName: p.name,
        reason,
        pids: [],
        instances: 0,
        totalMemBytes: 0,
        totalMemMB: 0,
        totalCpu: 0,
        recommended: true,
      };
      groupsMap.set(nameLower, grp);
    }

    grp.pids.push(p.pid);
    grp.instances += 1;
    grp.totalMemBytes += memBytes;
    grp.totalCpu = Number((grp.totalCpu + (p.cpu || 0)).toFixed(1));
  }

  const groups = [...groupsMap.values()]
    .map((g) => ({
      ...g,
      totalMemMB: Math.max(1, Math.round(g.totalMemBytes / (1024 * 1024))),
    }))
    .sort((a, b) => b.totalMemBytes - a.totalMemBytes);

  const totalRecoverableBytes = groups.reduce((acc, g) => acc + g.totalMemBytes, 0);
  const totalInstances = groups.reduce((acc, g) => acc + g.instances, 0);

  return {
    groups,
    totalGroups: groups.length,
    totalInstances,
    totalRecoverableBytes,
  };
}

/**
 * Limpia en bloque los grupos de procesos innecesarios seleccionados por el usuario
 * cerrando todo el árbol (/IM <exe> /T /F) para que no se vuelvan a abrir solos.
 */
async function cleanUnnecessaryProcesses(exeNames = []) {
  const closedApps = [];
  let closedInstances = 0;
  let freedBytes = 0;

  const currentScan = await getUnnecessaryProcessGroups();
  const targetSet = new Set(exeNames.map((n) => String(n).toLowerCase()));

  for (const grp of currentScan.groups) {
    if (!targetSet.has(grp.id) && !targetSet.has(grp.exeName.toLowerCase())) continue;
    if (isCriticalProcess(grp.exeName) || isProtectedGameOrLauncher(grp.exeName)) continue;

    // Cerrar todas las instancias y su árbol de subprocesos
    const res = await runCommand('taskkill', ['/IM', grp.exeName, '/T', '/F'], 6000);
    if (res.ok) {
      closedApps.push(grp.exeName);
      closedInstances += grp.instances;
      freedBytes += grp.totalMemBytes;
    } else {
      // Fallback PID por PID con /T /F
      let anyOk = false;
      for (const pid of grp.pids) {
        const rPid = await runCommand('taskkill', ['/PID', String(pid), '/T', '/F'], 4000);
        if (rPid.ok) anyOk = true;
      }
      if (anyOk) {
        closedApps.push(grp.exeName);
        closedInstances += grp.instances;
        freedBytes += grp.totalMemBytes;
      }
    }
  }

  if (closedApps.length > 0) {
    invalidateProcessesCache();
    historyService.logAction({
      module: 'PROCESOS',
      title: `Limpieza de ${closedApps.length} aplicación(es) innecesarias en segundo plano`,
      details: `Cerrados (${closedInstances} subprocesos): ${closedApps.join(', ')}`,
      processesClosed: closedInstances,
    });
  }

  return {
    ok: closedApps.length > 0,
    closedApps,
    closedInstances,
    freedBytes,
    message:
      closedApps.length > 0
        ? `Se cerraron ${closedInstances} procesos innecesarios (${closedApps.length} apps) liberando memoria RAM.`
        : 'No había procesos innecesarios activos o ya estaban cerrados.',
  };
}

/**
 * Finaliza un proceso individual o toda su aplicación (/T /F) verificando primero
 * las reglas de protección crítica del sistema.
 */
async function terminateProcess(pid, processName = '', forceSystemOverride = false, killAllSameName = true) {
  void forceSystemOverride; // Seguridad estricta: jamás se permite anular el bloqueo de procesos críticos
  if (!pid || pid <= 4 || pid === process.pid) {
    return {
      ok: false,
      blocked: true,
      message: 'Por seguridad, no se permite cerrar el núcleo de Windows ni la propia aplicación TURBO PC.',
    };
  }

  if (isCriticalProcess(processName)) {
    return {
      ok: false,
      blocked: true,
      isSystemWarning: true,
      message: `¡ADVERTENCIA CRÍTICA! "${processName}" es un proceso esencial de Windows, seguridad, audio o drivers. Cerrarlo causaría inestabilidad.`,
    };
  }

  // Usar /T /F (árbol completo) y opcionalmente /IM para evitar que el proceso padre reviva al hijo
  let res;
  if (killAllSameName && processName && processName.toLowerCase().endsWith('.exe')) {
    res = await runCommand('taskkill', ['/IM', processName, '/T', '/F'], 6000);
    if (!res.ok) {
      res = await runCommand('taskkill', ['/PID', String(pid), '/T', '/F'], 6000);
    }
  } else {
    res = await runCommand('taskkill', ['/PID', String(pid), '/T', '/F'], 6000);
  }

  if (res.ok) {
    invalidateProcessesCache();
    historyService.logAction({
      module: 'PROCESOS',
      title: `Proceso finalizado: ${processName || pid}`,
      details: `Cerrado árbol completo de ${processName || `PID ${pid}`}.`,
      processesClosed: 1,
    });
    return { ok: true, message: `${processName || pid} fue finalizado por completo.` };
  }

  return {
    ok: false,
    message: `No se pudo cerrar ${processName}: proceso protegido o requiere permisos de Administrador.`,
  };
}

module.exports = {
  getStartupItems,
  setStartupItemState,
  getRunningProcesses,
  getUnnecessaryProcessGroups,
  cleanUnnecessaryProcesses,
  terminateProcess,
};
