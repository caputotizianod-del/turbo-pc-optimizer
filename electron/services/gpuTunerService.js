/**
 * GPU TUNER UNIVERSAL — NVIDIA / AMD / INTEL
 * - Detecta automáticamente marca, modelo, VRAM, temperatura, uso, relojes y antigüedad del driver.
 * - NVIDIA: usa nvidia-smi, detecta driver desactualizado, ofrece descarga oficial, verifica y abre
 *   instaladores oficiales firmados para instalación limpia (con confirmación) y guía el Panel NVIDIA.
 * - AMD: detecta AMD Software: Adrenalin Edition y guía Anti-Lag, Shader Cache, FreeSync y perfiles.
 * - Intel: distingue GPU Integrada (UHD / Iris Xe) de Intel Arc dedicada y adapta recomendaciones.
 * - Seguridad estricta: CERO overclock automático, CERO cambio de voltajes, ventiladores o BIOS.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { runPowerShell, runPowerShellJson, runCommand } = require('../utils/powershell');
const { isRunningAsAdmin } = require('../utils/permissions');
const telemetryService = require('./telemetryService');
const historyService = require('./historyService');

let electronShell = null;
try {
  const electronMod = require('electron');
  if (electronMod && electronMod.shell) electronShell = electronMod.shell;
} catch {
  electronShell = null;
}

const OFFICIAL_DRIVER_URLS = {
  NVIDIA: 'https://www.nvidia.com/es-la/geforce/drivers/',
  AMD: 'https://www.amd.com/es/support/download/drivers.html',
  INTEL: 'https://www.intel.la/content/www/xl/es/download-center/home.html',
  GENERIC: 'ms-settings:windowsupdate',
};

/**
 * Busca en la carpeta Descargas si el usuario ya bajó un instalador oficial de NVIDIA / AMD / Intel.
 */
function findDownloadedDriverInstallers(vendor = 'NVIDIA') {
  const downloadsDir = path.join(os.homedir(), 'Downloads');
  if (!fs.existsSync(downloadsDir)) return [];

  try {
    const entries = fs.readdirSync(downloadsDir, { withFileTypes: true });
    const matches = [];

    for (const e of entries) {
      if (!e.isFile() || !e.name.toLowerCase().endsWith('.exe')) continue;
      const lower = e.name.toLowerCase();
      const matchesVendor =
        (vendor === 'NVIDIA' && (lower.includes('nvidia') || lower.includes('geforce') || /^\d{3}\.\d{2}.*whql.*\.exe$/i.test(e.name))) ||
        (vendor === 'AMD' && (lower.includes('amd-software') || lower.includes('adrenalin') || lower.includes('radeon'))) ||
        (vendor === 'INTEL' && (lower.includes('gfx_win') || lower.includes('igfx') || lower.includes('intel-arc')));

      if (matchesVendor) {
        const fullPath = path.join(downloadsDir, e.name);
        const st = fs.statSync(fullPath);
        matches.push({
          name: e.name,
          path: fullPath,
          sizeBytes: st.size,
          modifiedAt: st.mtime.toISOString(),
        });
      }
    }

    return matches.sort((a, b) => new Date(b.modifiedAt) - new Date(a.modifiedAt)).slice(0, 3);
  } catch {
    return [];
  }
}

let wmiGpuStaticCache = { ts: 0, data: null, inFlight: null };

async function getCachedWmiGpuSnapshot() {
  const now = Date.now();
  if (wmiGpuStaticCache.data && now - wmiGpuStaticCache.ts < 15000) {
    return wmiGpuStaticCache.data;
  }
  if (wmiGpuStaticCache.inFlight) return wmiGpuStaticCache.inFlight;

  wmiGpuStaticCache.inFlight = runPowerShellJson(`
    $vc = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -notmatch 'Basic|Remote|Virtual|Parsec|Luminon' } |
      Select-Object Name, DriverVersion, DriverDate, AdapterCompatibility, AdapterRAM
    $vList = @($vc)

    # Elegir GPU dedicada si hay más de una
    $primary = $vList | Where-Object { $_.Name -match 'NVIDIA|GeForce|RTX|GTX|Radeon RX|Intel.*Arc' } | Select-Object -First 1
    if (-not $primary) { $primary = $vList | Select-Object -First 1 }

    $hags = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers' -Name 'HwSchMode' -ErrorAction SilentlyContinue).HwSchMode
    $gm = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name 'AutoGameModeEnabled' -ErrorAction SilentlyContinue).AutoGameModeEnabled
    $dxGlobal = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name 'DirectXUserGlobalSettings' -ErrorAction SilentlyContinue).DirectXUserGlobalSettings

    $adrenalinExe = 'C:\\Program Files\\AMD\\CNext\\CNext\\RadeonSoftware.exe'
    $adrenalinReg = Test-Path 'HKLM:\\SOFTWARE\\AMD\\CN'
    $nvAppExe = 'C:\\Program Files\\NVIDIA Corporation\\NVIDIA app\\CEF\\NVIDIA app.exe'

    [PSCustomObject]@{
      name = if ($primary) { [string]$primary.Name } else { '' }
      wmiDriverVersion = if ($primary) { [string]$primary.DriverVersion } else { '' }
      driverDate = if ($primary -and $primary.DriverDate) { $primary.DriverDate.ToString('o') } else { $null }
      hagsValue = if ($null -eq $hags) { 0 } else { [int]$hags }
      gameModeEnabled = if ($null -eq $gm) { $true } else { ([int]$gm -eq 1) }
      windowedOptEnabled = if ($dxGlobal -and $dxGlobal -match 'SwapEffectUpgradeEnable=1') { $true } else { $false }
      adrenalinInstalled = ([bool](Test-Path $adrenalinExe) -or [bool]$adrenalinReg)
      adrenalinPath = if (Test-Path $adrenalinExe) { $adrenalinExe } else { $null }
      nvidiaAppInstalled = [bool](Test-Path $nvAppExe)
      nvidiaAppPath = if (Test-Path $nvAppExe) { $nvAppExe } else { $null }
    } | ConvertTo-Json -Compress
  `, {}, 10000)
    .then((res) => {
      const val = res || {};
      wmiGpuStaticCache.data = val;
      wmiGpuStaticCache.ts = Date.now();
      return val;
    })
    .finally(() => {
      wmiGpuStaticCache.inFlight = null;
    });

  return wmiGpuStaticCache.inFlight;
}

/**
 * Analiza en profundidad la GPU instalada, telemetría en vivo, estado del driver y panel del fabricante.
 */
async function getUniversalGpuStatus() {
  const [hw, liveTel, isAdmin, wmiGpu] = await Promise.all([
    telemetryService.getStaticHardware(),
    telemetryService.getLiveTelemetry({ light: true }),
    isRunningAsAdmin(),
    getCachedWmiGpuSnapshot(),
  ]);

  const vendor = hw.gpuVendor; // 'NVIDIA' | 'AMD' | 'INTEL' | 'GENERIC'
  const model = liveTel.gpu.model || wmiGpu?.name || hw.gpuModel;
  const modelLower = String(model || '').toLowerCase();

  const isIntelArc = vendor === 'INTEL' && modelLower.includes('arc');
  const isIntegrated = hw.gpuIsIntegrated && !isIntelArc;

  // Driver version: en NVIDIA priorizar formato legible de nvidia-smi (ej. 566.14)
  const driverVersion = liveTel.gpu.driverVersion || wmiGpu?.wmiDriverVersion || 'Detectado por Windows';

  let driverAgeDays = null;
  let driverOutdated = false;
  if (wmiGpu?.driverDate) {
    const dt = new Date(wmiGpu.driverDate);
    if (!Number.isNaN(dt.getTime())) {
      driverAgeDays = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 86400000));
      if (driverAgeDays > 180) driverOutdated = true;
    }
  }
  if (vendor === 'NVIDIA' && driverVersion) {
    const nvVer = parseFloat(driverVersion);
    if (!Number.isNaN(nvVer) && nvVer > 100 && nvVer < 535) {
      driverOutdated = true;
    }
  }

  // Guías y recomendaciones honestas según fabricante y gama
  let assistantTitle = 'Asistente de Configuración de GPU';
  let assistantSteps = [];
  let cleanInstallSteps = [];
  let panelInstalled = false;
  let panelName = 'Configuración Gráfica de Windows';

  if (vendor === 'NVIDIA') {
    panelName = wmiGpu?.nvidiaAppInstalled ? 'NVIDIA App / Panel de Control NVIDIA' : 'Panel de Control de NVIDIA';
    panelInstalled = true;
    assistantTitle = 'Asistente Paso a Paso — Panel de Control NVIDIA';
    assistantSteps = [
      {
        setting: 'Modo de administración de energía',
        value: 'Preferir rendimiento máximo',
        where: 'Controlar la configuración 3D → Configuración global o de programa',
        reason: 'Evita caídas bruscas de reloj (MHz) de la GPU en escenas tranquilas.',
      },
      {
        setting: 'Modo de baja latencia',
        value: 'Ultra',
        where: 'Controlar la configuración 3D',
        reason: 'Elimina la cola de cuadros pre-renderizados para respuesta inmediata del ratón.',
      },
      {
        setting: 'Filtrado de texturas - Calidad',
        value: 'Alto rendimiento',
        where: 'Controlar la configuración 3D',
        reason: 'Reduce carga de sombreado innecesaria manteniendo nitidez competitiva.',
      },
      {
        setting: 'Sincronización vertical (V-Sync)',
        value: 'Desactivado',
        where: 'Controlar la configuración 3D',
        reason: 'Evita input lag de sincronización (en monitores G-Sync usá límite de FPS -3 Hz en el juego).',
      },
      {
        setting: 'NVIDIA Reflex Low Latency',
        value: 'Activado + Boost (dentro del juego)',
        where: 'Menú de Video de cada juego compatible (CS2, Valorant, Fortnite, Apex, Warzone)',
        reason: 'Sincroniza CPU y GPU justo a tiempo, reduciendo la latencia del sistema.',
      },
    ];
    cleanInstallSteps = [
      'Descargá el controlador Game Ready oficial desde la página de NVIDIA.',
      'Al abrir el instalador oficial, elegí "NVIDIA Graphics Driver" y hacé clic en Aceptar.',
      'Seleccioná "Opciones: Personalizada (Avanzada)" en lugar de Rápida.',
      'Marcá la casilla "Realizar una instalación correcta (limpia)" para limpiar restos de versiones viejas sin borrar tus juegos.',
      'Reiniciá Windows al finalizar.',
    ];
  } else if (vendor === 'AMD') {
    panelInstalled = Boolean(wmiGpu?.adrenalinInstalled);
    panelName = panelInstalled ? 'AMD Software: Adrenalin Edition (Detectado)' : 'AMD Software: Adrenalin Edition';
    assistantTitle = 'Asistente Paso a Paso — AMD Software: Adrenalin Edition';
    assistantSteps = [
      {
        setting: 'Radeon Anti-Lag / Anti-Lag 2',
        value: 'Activado',
        where: 'Pestaña Juegos → Gráficos',
        reason: 'Reduce el tiempo entre el clic del mouse y el cuadro en pantalla cuando la GPU está exigida.',
      },
      {
        setting: 'Perfil de Rendimiento',
        value: 'eSports o Personalizado (sin Radeon Chill)',
        where: 'Pestaña Juegos → Gráficos globales',
        reason: 'Desactiva Radeon Chill para no limitar FPS dinámicamente en plena partida.',
      },
      {
        setting: 'AMD FreeSync',
        value: 'Activado (Optimizado por AMD)',
        where: 'Pestaña Juegos → Pantalla',
        reason: 'Elimina cortes horizontales de imagen (tearing) sin el retraso del V-Sync clásico.',
      },
      {
        setting: 'Shader Cache (Caché de sombreado)',
        value: 'AMD Optimizado / Activado',
        where: 'Juegos → Gráficos → Avanzado',
        reason: 'Previene micro-tirones (stuttering) al cargar efectos y mapas por primera vez.',
      },
    ];
    cleanInstallSteps = [
      'Descargá el instalador oficial AMD Software: Adrenalin Edition desde amd.com.',
      'En "Opciones adicionales" del instalador oficial, podés marcar "Restablecimiento de fábrica" para una instalación limpia.',
      'Reiniciá el equipo cuando lo indique el asistente.',
    ];
  } else if (vendor === 'INTEL') {
    panelInstalled = true;
    panelName = isIntelArc ? 'Intel Arc Control / Graphics Software' : 'Centro de Comando de Gráficos Intel';
    assistantTitle = isIntelArc
      ? 'Asistente Paso a Paso — GPU Dedicada Intel Arc'
      : 'Recomendaciones Honestas — Gráficos Integrados Intel (UHD / Iris Xe)';

    if (isIntelArc) {
      assistantSteps = [
        {
          setting: 'Resizable BAR (ReBAR)',
          value: 'Verificar Activado en BIOS',
          where: 'BIOS de placa madre / Intel Arc Control',
          reason: 'Crítico en gráficas Intel Arc: sin ReBAR pierden entre 15% y 30% de rendimiento real.',
        },
        {
          setting: 'Intel XeSS / Escalado',
          value: 'Calidad o Equilibrado',
          where: 'Menú gráfico de juegos modernos (DX12)',
          reason: 'Aumenta drásticamente los FPS usando hardware XMX dedicado.',
        },
        {
          setting: 'Sincronización vertical / Baja latencia',
          value: 'Desactivar V-Sync en juegos competitivos',
          where: 'Ajustes del juego / Intel Graphics Software',
          reason: 'Evita retraso en la entrada de teclado y ratón.',
        },
      ];
    } else {
      assistantSteps = [
        {
          setting: 'Memoria RAM en Dual Channel / XMP',
          value: 'Revisar RAM del sistema',
          where: 'Sección RAM / XMP de TURBO PC',
          reason: 'Las gráficas integradas Intel usan tu memoria RAM como VRAM. Liberar RAM mejora su estabilidad.',
        },
        {
          setting: 'Resolución y Escala de Renderizado',
          value: '720p o 1080p con FSR / Escala 75-85%',
          where: 'Ajustes de Video del juego',
          reason: 'Nota honesta: al ser gráfica integrada, bajar sombras y escala 3D es lo que realmente suma FPS.',
        },
        {
          setting: 'Plan de energía en Windows',
          value: 'Alto Rendimiento (con cargador conectado)',
          where: 'Aplicado automáticamente con OPTIMIZAR TODO',
          reason: 'Permite que el procesador comparta más presupuesto eléctrico (TDP) con el núcleo gráfico.',
        },
      ];
    }
    cleanInstallSteps = [
      'Descargá el controlador DCH oficial desde el Centro de Descargas de Intel.',
      'Durante la instalación, marcá "Ejecutar una instalación limpia" antes de iniciar.',
    ];
  } else {
    assistantSteps = [
      {
        setting: 'Preferencias DirectX de Windows',
        value: 'Alto Rendimiento',
        where: 'Configuración de Windows → Pantalla → Gráficos',
        reason: 'Asigna siempre el adaptador principal a tus juegos.',
      },
    ];
  }

  const downloadedInstallers = findDownloadedDriverInstallers(vendor);

  const panelGuide = assistantSteps.map((s) => ({
    ...s,
    recommendedValue: s.value,
  }));

  return {
    ok: true,
    isAdmin,
    vendor,
    model,
    isIntelArc,
    isIntegrated,
    driverVersion,
    driverDate: wmiGpu?.driverDate || null,
    driverAgeDays,
    driverOutdated,
    usagePercent: liveTel.gpu.percent,
    tempC: liveTel.gpu.tempC,
    vramUsedMB: liveTel.gpu.vramUsedMB,
    vramTotalMB: liveTel.gpu.vramMB,
    graphicsClockMHz: liveTel.gpu.graphicsClockMHz,
    memoryClockMHz: liveTel.gpu.memoryClockMHz,
    powerDrawW: liveTel.gpu.powerDrawW,
    driverStatusMessage: driverOutdated
      ? `Tu driver tiene ${driverAgeDays ? `${driverAgeDays} días` : 'varios meses'} de antigüedad (${driverVersion}). Actualizarlo desde el sitio oficial mejora estabilidad en juegos recientes.`
      : `Driver actualizado (${driverVersion}${driverAgeDays !== null ? ` • hace ${driverAgeDays} días` : ''}).`,
    telemetry: {
      usagePercent: liveTel.gpu.percent,
      temperatureC: liveTel.gpu.tempC,
      vramUsedMB: liveTel.gpu.vramUsedMB,
      vramTotalMB: liveTel.gpu.vramMB,
      graphicsClockMHz: liveTel.gpu.graphicsClockMHz,
      memoryClockMHz: liveTel.gpu.memoryClockMHz,
      powerDrawW: liveTel.gpu.powerDrawW,
      source: vendor === 'NVIDIA' ? 'nvidia-smi' : 'Windows WDDM / CIM',
    },
    windowsGraphics: {
      gameModeEnabled: Boolean(wmiGpu?.gameModeEnabled),
      windowedOptEnabled: Boolean(wmiGpu?.windowedOptEnabled),
      hagsEnabled: Number(wmiGpu?.hagsValue) === 2,
    },
    panel: {
      name: panelName,
      installed: panelInstalled,
      adrenalinPath: wmiGpu?.adrenalinPath || null,
      nvidiaAppPath: wmiGpu?.nvidiaAppPath || null,
    },
    officialDownloadUrl: OFFICIAL_DRIVER_URLS[vendor] || OFFICIAL_DRIVER_URLS.GENERIC,
    downloadedInstallers,
    assistantTitle,
    assistantSteps,
    panelGuide,
    cleanInstallSteps,
    safetyNotice: 'Seguridad activa: TURBO PC jamás aplica overclock automático ni modifica voltajes, BIOS o curvas de ventiladores.',
  };
}

/**
 * Aplica optimizaciones gráficas seguras de Windows (DirectX Flip Model, VRR, Game Mode, GameDVR=0
 * y preferencia de GPU Alto Rendimiento para juegos detectados). 100% reversible en RESTAURAR PC ORIGINAL.
 */
async function applySafeGpuOptimizations(gameExePaths = []) {
  const validExes = (gameExePaths || [])
    .filter((p) => p && typeof p === 'string' && p.toLowerCase().endsWith('.exe') && fs.existsSync(p))
    .slice(0, 30);

  const exeRules = validExes
    .map((p) => `Set-ItemProperty -Path $dx -Name '${p.replace(/'/g, "''")}' -Value 'GpuPreference=2;' -Force`)
    .join('\n      ');

  const ps = `
    $ErrorActionPreference = 'SilentlyContinue'
    $gb = 'HKCU:\\Software\\Microsoft\\GameBar'
    if (-not (Test-Path $gb)) { New-Item -Path $gb -Force | Out-Null }
    Set-ItemProperty -Path $gb -Name 'AutoGameModeEnabled' -Value 1 -Type DWord -Force
    Set-ItemProperty -Path $gb -Name 'AllowAutoGameMode' -Value 1 -Type DWord -Force

    $dvr = 'HKCU:\\System\\GameConfigStore'
    if (-not (Test-Path $dvr)) { New-Item -Path $dvr -Force | Out-Null }
    Set-ItemProperty -Path $dvr -Name 'GameDVR_Enabled' -Value 0 -Type DWord -Force

    $dx = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
    if (-not (Test-Path $dx)) { New-Item -Path $dx -Force | Out-Null }
    Set-ItemProperty -Path $dx -Name 'DirectXUserGlobalSettings' -Value 'SwapEffectUpgradeEnable=1;VRROptimizeEnable=1;' -Force
    ${exeRules}
    Write-Output 'GPU_WIN_OK'
  `;

  const res = await runPowerShell(ps, 10000);
  const ok = res.ok && res.stdout.includes('GPU_WIN_OK');

  if (ok) {
    historyService.recordSystemChange({
      category: 'GPU Y JUEGOS',
      label: `GPU Tuner: Game Mode + Flip Model DXGI + Alto Rendimiento en ${validExes.length} juego(s)`,
      previousValue: 'Preferencias DirectX estándar',
      newValue: `AutoGameMode=1, SwapEffectUpgradeEnable=1, VRROptimizeEnable=1, GameDVR=0`,
      commandOrApi: 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences + GameBar',
      reversionState: 'ACTIVO',
      changeKey: 'gpu:universal_tuner',
    });
  }

  return {
    ok,
    boundExecutablesCount: validExes.length,
    applied: [
      'Windows Game Mode activado.',
      'DirectX Flip Model y VRR para juegos en ventana activados.',
      'Grabación en segundo plano GameDVR desactivada.',
      validExes.length > 0
        ? `GPU asignada en "Alto Rendimiento" para ${validExes.length} ejecutable(s) de juegos.`
        : 'Preferencias globales DirectX optimizadas.',
    ],
  };
}

/**
 * Abre el Panel de Control del fabricante (NVIDIA / AMD Adrenalin / Configuración Gráfica de Windows).
 */
async function openVendorControlPanel() {
  const status = await getUniversalGpuStatus();

  if (status.vendor === 'NVIDIA') {
    if (status.panel.nvidiaAppPath && fs.existsSync(status.panel.nvidiaAppPath) && electronShell) {
      await electronShell.openPath(status.panel.nvidiaAppPath);
      return { ok: true, opened: 'NVIDIA App' };
    }
    const nvRes = await runCommand('cmd.exe', ['/c', 'start', '', 'nvcplui.exe'], 4000);
    if (nvRes.ok) return { ok: true, opened: 'Panel de Control de NVIDIA' };
  }

  if (status.vendor === 'AMD' && status.panel.adrenalinPath && fs.existsSync(status.panel.adrenalinPath) && electronShell) {
    await electronShell.openPath(status.panel.adrenalinPath);
    return { ok: true, opened: 'AMD Software: Adrenalin Edition' };
  }

  if (electronShell) {
    await electronShell.openExternal('ms-settings:display-advancedgraphics');
  }
  return { ok: true, opened: 'Configuración de Gráficos de Windows' };
}

/**
 * Lanza un instalador oficial de driver descargado por el usuario SOLO tras verificar su firma digital Authenticode
 * de NVIDIA, AMD o Intel (nunca ejecuta archivos no firmados o de terceros desconocidos).
 */
async function launchVerifiedOfficialInstaller(installerPath) {
  if (!installerPath || !fs.existsSync(installerPath) || !installerPath.toLowerCase().endsWith('.exe')) {
    return { ok: false, message: 'El archivo instalador seleccionado no existe o no es un ejecutable (.exe) válido.' };
  }

  const escaped = installerPath.replace(/'/g, "''");
  const sigInfo = await runPowerShellJson(`
    $sig = Get-AuthenticodeSignature -FilePath '${escaped}' -ErrorAction SilentlyContinue
    [PSCustomObject]@{
      status = if ($sig) { [string]$sig.Status } else { 'Unknown' }
      signer = if ($sig -and $sig.SignerCertificate) { [string]$sig.SignerCertificate.Subject } else { '' }
    } | ConvertTo-Json -Compress
  `, { status: 'Unknown', signer: '' }, 8000);

  const signerLower = String(sigInfo?.signer || '').toLowerCase();
  const isOfficialSigned =
    sigInfo?.status === 'Valid' &&
    (signerLower.includes('nvidia') || signerLower.includes('advanced micro devices') || signerLower.includes('amd') || signerLower.includes('intel'));

  if (!isOfficialSigned) {
    return {
      ok: false,
      blocked: true,
      message: 'Bloqueado por seguridad: solo se permite ejecutar instaladores con firma digital oficial verificada de NVIDIA, AMD o Intel.',
    };
  }

  if (electronShell) {
    await electronShell.openPath(installerPath);
  } else {
    await runCommand('explorer.exe', [installerPath], 4000);
  }

  historyService.logAction({
    module: 'GPU TUNER',
    title: `Instalador oficial de driver abierto: ${path.basename(installerPath)}`,
    details: 'Firma digital verificada. Recordá marcar "Instalación limpia" en el asistente oficial.',
  });

  return {
    ok: true,
    signer: sigInfo.signer,
    message: 'Instalador oficial verificado y abierto. Elegí "Personalizada → Realizar instalación limpia" en la ventana del fabricante.',
  };
}

module.exports = {
  OFFICIAL_DRIVER_URLS,
  findDownloadedDriverInstallers,
  getUniversalGpuStatus,
  applySafeGpuOptimizations,
  openVendorControlPanel,
  launchVerifiedOfficialInstaller,
};
