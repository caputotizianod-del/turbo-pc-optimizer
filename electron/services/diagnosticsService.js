/**
 * MÓDULO DE AUDITORÍA EN VIVO — “DIAGNÓSTICO REAL”
 * Consulta directamente APIs y comandos nativos de Windows (CIM/WMI, powercfg, Get-Process,
 * nvidia-smi, contadores de disco físico, Registro de Windows y archivos atómicos JSON)
 * sin inventar ni estimar ninguna métrica.
 */

const si = require('systeminformation');
const { runPowerShellJson, runCommand } = require('../utils/powershell');
const { isRunningAsAdmin } = require('../utils/permissions');
const { getPersistenceFilesStatus, readJson } = require('../utils/storage');
const telemetryService = require('./telemetryService');
const startupProcessService = require('./startupProcessService');
const historyService = require('./historyService');
const extremeModeService = require('./extremeModeService');
const universalOptimizerService = require('./universalOptimizerService');

/**
 * Obtiene el diagnóstico real completo del sistema en tiempo real.
 */
async function getRealDiagnostics(options = {}) {
  const includeUniversal = Boolean(options.includeUniversal);
  const forceUniversal = Boolean(options.force);

  const [
    isAdmin,
    liveTelemetry,
    winSnapshot,
    powercfgCli,
    universalAnalysis,
  ] = await Promise.all([
    isRunningAsAdmin(),
    telemetryService.getLiveTelemetry(),
    runPowerShellJson(`
      # 1. Plan de energía activo real vía WMI/CIM
      $activePlan = Get-CimInstance -Namespace root\\cimv2\\power -ClassName Win32_PowerPlan -ErrorAction SilentlyContinue |
        Where-Object { $_.IsActive -eq $true } | Select-Object -First 1 ElementName, InstanceID
      $planGuid = $null
      $planName = $null
      if ($activePlan) {
        $planName = [string]$activePlan.ElementName
        if ($activePlan.InstanceID -match '([a-fA-F0-9-]{36})') {
          $planGuid = $Matches[1].ToLower()
        }
      }

      # 2. Conteo real de procesos totales, con ventana visible y en segundo plano (MainWindowHandle -eq 0)
      $allProcs = @(Get-Process -ErrorAction SilentlyContinue)
      $bgProcs = @($allProcs | Where-Object { $_.Id -gt 4 -and $_.MainWindowHandle -eq 0 })
      $fgProcs = @($allProcs | Where-Object { $_.Id -gt 4 -and $_.MainWindowHandle -ne 0 })

      # 3. Actividad real de E/S de disco físico (% Disk Time / Queue)
      $diskPerf = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfDisk_PhysicalDisk -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -eq '_Total' } | Select-Object -First 1 PercentDiskTime, DiskBytesPerSec, CurrentDiskQueueLength

      # 4. Estado real en el Registro de Windows de las llaves modificadas por la app
      $vfx = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects' -Name 'VisualFXSetting' -ErrorAction SilentlyContinue).VisualFXSetting
      $trans = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' -Name 'EnableTransparency' -ErrorAction SilentlyContinue).EnableTransparency
      $minAnim = (Get-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -Name 'MinAnimate' -ErrorAction SilentlyContinue).MinAnimate
      $dragFull = (Get-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'DragFullWindows' -ErrorAction SilentlyContinue).DragFullWindows
      $gm = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name 'AutoGameModeEnabled' -ErrorAction SilentlyContinue).AutoGameModeEnabled
      $dvr = (Get-ItemProperty -Path 'HKCU:\\System\\GameConfigStore' -Name 'GameDVR_Enabled' -ErrorAction SilentlyContinue).GameDVR_Enabled
      $dxGlobal = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name 'DirectXUserGlobalSettings' -ErrorAction SilentlyContinue).DirectXUserGlobalSettings
      $hags = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers' -Name 'HwSchMode' -ErrorAction SilentlyContinue).HwSchMode

      [PSCustomObject]@{
        powerGuid = $planGuid
        powerName = $planName
        totalProcesses = $allProcs.Count
        backgroundProcesses = $bgProcs.Count
        foregroundProcesses = $fgProcs.Count
        diskActivePercent = if ($diskPerf -and $null -ne $diskPerf.PercentDiskTime) { [math]::Min(100, [int]$diskPerf.PercentDiskTime) } else { 0 }
        diskBytesPerSec = if ($diskPerf -and $null -ne $diskPerf.DiskBytesPerSec) { [int64]$diskPerf.DiskBytesPerSec } else { 0 }
        diskQueueLength = if ($diskPerf -and $null -ne $diskPerf.CurrentDiskQueueLength) { [int]$diskPerf.CurrentDiskQueueLength } else { 0 }
        liveRegistry = [PSCustomObject]@{
          visualFXSetting = $vfx
          enableTransparency = $trans
          minAnimate = $minAnim
          dragFullWindows = $dragFull
          autoGameModeEnabled = $gm
          gameDvrEnabled = $dvr
          dxGlobalSettings = $dxGlobal
          hwSchMode = $hags
        }
      } | ConvertTo-Json -Compress -Depth 4
    `, null, 15000),
    runCommand('powercfg', ['/getactivescheme'], 6000),
    includeUniversal
      ? universalOptimizerService.analyzeUniversalSystem({ force: forceUniversal }).catch(() => null)
      : Promise.resolve(null),
  ]);

  // Reutilizar startupItems y gamingServices del análisis universal para no duplicar consultas WMI/Registro
  const [startupItems, gamingServices] = await Promise.all([
    Array.isArray(universalAnalysis?.windows?.startupItems)
      ? Promise.resolve(universalAnalysis.windows.startupItems)
      : startupProcessService.getStartupItems(),
    Array.isArray(universalAnalysis?.windows?.modifiableServices)
      ? Promise.resolve(universalAnalysis.windows.modifiableServices)
      : extremeModeService.getGamingServicesStatus(),
  ]);

  // Respaldo con powercfg /getactivescheme si WMI no devolvió GUID
  let activePowerGuid = winSnapshot?.powerGuid || null;
  let activePowerName = winSnapshot?.powerName || null;
  const rawPowercfgLine = (powercfgCli.stdout || '').trim();
  if (!activePowerGuid) {
    const m = rawPowercfgLine.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
    if (m) activePowerGuid = m[1].toLowerCase();
  }
  if (!activePowerName) {
    const nm = rawPowercfgLine.match(/\(([^)]+)\)/);
    activePowerName = nm ? nm[1] : 'Plan activo de Windows';
  }

  // Archivos de persistencia atómica y contadores reales
  const estadoActual = extremeModeService.getEstadoActual();
  const backupPreExtremo = extremeModeService.getBackupPreExtremo();
  const historialCambios = historyService.getHistorialCambios();
  const changeCounts = historyService.getChangeCounts(historialCambios);
  const lifetimeStats = historyService.getStats();
  const actionHistory = historyService.getHistory();
  const persistenceFiles = getPersistenceFilesStatus();

  // Programas de inicio activos e inactivos reales
  const activeStartupItems = startupItems.filter((item) => item.enabled);
  const disabledStartupItems = startupItems.filter((item) => !item.enabled);

  // Servicios modificados por la app: comparar estado actual vs backup_pre_extremo.json + bitácora activa
  const activeServiceLedgerKeys = new Set(
    historialCambios
      .filter((e) => e.category === 'SERVICIOS' && e.reversionState === 'ACTIVO' && e.changeKey)
      .map((e) => e.changeKey)
  );

  const modifiedServices = gamingServices
    .filter((svc) => svc.modifiedByApp || activeServiceLedgerKeys.has(`service:${svc.name}`))
    .map((svc) => ({
      name: svc.name,
      simpleName: svc.simpleName,
      currentStartMode: svc.startMode,
      currentState: svc.stateLabel,
      originalStartMode: svc.originalStartMode || 'N/D',
      originalRunning: svc.originalRunning,
    }));

  // Última fecha de optimización real (estado_actual, historial_cambios o lifetimeStats)
  const latestChangeEntry = historialCambios.find((e) => e.category !== 'RESTAURACIÓN TOTAL');
  const latestActionEntry = actionHistory.find(
    (a) => a.module === 'MODO EXTREMO 100%' || a.module === 'TURBO' || a.module === 'GAME MODE ULTRA'
  );
  const lastOptimizationAt =
    estadoActual.lastOptimizationAt ||
    estadoActual.activatedAt ||
    latestChangeEntry?.timestamp ||
    lifetimeStats.lastTurboAt ||
    latestActionEntry?.timestamp ||
    null;

  // Verificación cruzada en vivo de si los ajustes del Modo Extremo siguen aplicados en Windows tras reiniciar
  const reg = winSnapshot?.liveRegistry || {};
  const powerMatchesExtreme = Boolean(
    activePowerGuid &&
    (activePowerGuid === estadoActual.ultimatePowerGuid ||
      activePowerGuid === '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c' ||
      String(activePowerName || '').toLowerCase().includes('rendimiento') ||
      String(activePowerName || '').toLowerCase().includes('performance'))
  );
  const visualMatchesExtreme = Number(reg.visualFXSetting) === 3 && Number(reg.enableTransparency) === 0;
  const dxFlipMatchesExtreme = String(reg.dxGlobalSettings || '').includes('SwapEffectUpgradeEnable=1');

  // Discos físicos/lógicos reales reutilizados de la telemetría en vivo
  const validDrives = (liveTelemetry.disk?.allDrives || [])
    .filter((d) => d.size > 0)
    .map((d) => ({
      mount: d.mount,
      fsType: d.fs || 'NTFS',
      totalBytes: d.size,
      usedBytes: d.used,
      availableBytes: d.available,
      usePercent: d.usePercent ?? Math.round((d.used / d.size) * 100),
    }));

  return {
    capturedAt: new Date().toISOString(),
    isAdmin,

    // 1. Plan de energía activo real
    powerPlan: {
      guid: activePowerGuid,
      name: activePowerName,
      rawPowercfgOutput: rawPowercfgLine,
      originalBackedUpGuid: backupPreExtremo?.originalPowerGuid || null,
      originalBackedUpName: backupPreExtremo?.originalPowerName || null,
      sourceApi: 'Win32_PowerPlan (WMI) + powercfg /getactivescheme',
    },

    // 2. Cantidad de procesos en segundo plano
    processes: {
      backgroundCount: winSnapshot?.backgroundProcesses ?? 0,
      foregroundWindowCount: winSnapshot?.foregroundProcesses ?? 0,
      totalCount: winSnapshot?.totalProcesses ?? 0,
      sourceApi: 'Get-Process (MainWindowHandle == 0 vs != 0)',
    },

    // 3. RAM total, usada y disponible
    ram: {
      totalBytes: liveTelemetry.ram.totalBytes,
      usedBytes: liveTelemetry.ram.usedBytes,
      availableBytes: liveTelemetry.ram.freeBytes,
      usagePercent: liveTelemetry.ram.percent,
      sourceApi: 'systeminformation.mem() / Win32 GlobalMemoryStatusEx',
    },

    // 4. Uso actual de CPU, GPU, RAM y Disco
    liveUsage: {
      cpu: {
        percent: liveTelemetry.cpu.percent,
        speedGHz: liveTelemetry.cpu.speedGHz,
        cores: liveTelemetry.cpu.cores,
        brand: liveTelemetry.cpu.brand,
        tempC: liveTelemetry.cpu.tempC,
        sourceApi: 'systeminformation.currentLoad()',
      },
      gpu: {
        percent: liveTelemetry.gpu.percent,
        model: liveTelemetry.gpu.model,
        vendor: liveTelemetry.gpu.vendor,
        tempC: liveTelemetry.gpu.tempC,
        vramTotalMB: liveTelemetry.gpu.vramMB,
        vramUsedMB: liveTelemetry.gpu.vramUsedMB,
        sourceApi: liveTelemetry.gpu.vendor === 'NVIDIA'
          ? 'nvidia-smi --query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total'
          : 'systeminformation.graphics() (WDDM)',
      },
      ramPercent: liveTelemetry.ram.percent,
      disk: {
        ioActivePercent: winSnapshot?.diskActivePercent ?? 0,
        bytesPerSec: winSnapshot?.diskBytesPerSec ?? 0,
        queueLength: winSnapshot?.diskQueueLength ?? 0,
        primaryMount: liveTelemetry.disk.mount,
        primaryStorageUsedPercent: liveTelemetry.disk.percent,
        drives: validDrives,
        sourceApi: 'Win32_PerfFormattedData_PerfDisk_PhysicalDisk + systeminformation.fsSize()',
      },
    },

    // 5. Programas de inicio activos
    startup: {
      activeCount: activeStartupItems.length,
      disabledCount: disabledStartupItems.length,
      totalCount: startupItems.length,
      activeItems: activeStartupItems.map((s) => ({
        id: s.id,
        name: s.name,
        location: s.location,
        impact: s.impact,
        command: s.command,
      })),
      disabledByAppCount: Array.isArray(backupPreExtremo?.disabledStartups)
        ? backupPreExtremo.disabledStartups.length
        : 0,
      sourceApi: 'HKCU/HKLM Run + StartupApproved\\Run + Carpeta Startup',
    },

    // 6. Servicios modificados por la app
    services: {
      modifiedCount: modifiedServices.length,
      modifiedList: modifiedServices,
      catalogStatus: gamingServices.map((s) => ({
        name: s.name,
        simpleName: s.simpleName,
        state: s.stateLabel,
        startMode: s.startMode,
        originalStartMode: s.originalStartMode,
        modifiedByApp: s.modifiedByApp,
      })),
      sourceApi: 'Win32_Service comparado contra backup_pre_extremo.json',
    },

    // 7. Espacio liberado acumulado
    cumulativeSpaceFreed: {
      totalBytesFreed: lifetimeStats.totalBytesFreed || 0,
      totalProcessesClosed: lifetimeStats.totalProcessesClosed || 0,
      optimizationSessions: lifetimeStats.turboRuns || 0,
      sourceApi: 'lifetime-stats.json (suma real de fs.unlink / SafeTrash)',
    },

    // 8. Estado del MODO EXTREMO: activo o inactivo (+ verificación en vivo contra Windows)
    extremeMode: {
      active: Boolean(estadoActual.active),
      statusLabel: estadoActual.active ? 'ACTIVO' : 'INACTIVO',
      activeProfile: estadoActual.activeProfile,
      submodeTotal: Boolean(estadoActual.submodeTotal),
      activatedAt: estadoActual.activatedAt,
      restoredAt: estadoActual.restoredAt,
      isAdminUsed: Boolean(estadoActual.isAdminUsed),
      liveWindowsVerification: {
        powerMatchesExtreme,
        visualMatchesExtreme,
        dxFlipMatchesExtreme,
        visualFXSetting: reg.visualFXSetting ?? null,
        enableTransparency: reg.enableTransparency ?? null,
        minAnimate: reg.minAnimate ?? null,
        autoGameModeEnabled: reg.autoGameModeEnabled ?? null,
        gameDvrEnabled: reg.gameDvrEnabled ?? null,
        hwSchMode: reg.hwSchMode ?? null,
      },
      sourceApi: 'estado_actual.json + Verificación cruzada en Registro y PowerCfg',
    },

    // 9. Última fecha de optimización
    lastOptimizationAt,

    // 10. Cantidad de cambios aplicados y revertidos + archivos de persistencia
    changeCounters: {
      appliedCount: changeCounts.appliedCount,
      activeCount: changeCounts.activeCount,
      revertedCount: changeCounts.revertedCount,
      totalRecords: changeCounts.totalRecords,
      sourceApi: 'historial_cambios.json',
    },

    persistenceFiles,
    gameProfiles: {
      appliedCount: Object.keys(readJson('game-profiles-state.json', {})).length,
      games: readJson('game-profiles-state.json', {}),
      sourceApi: 'game-profiles-state.json + GameUserSettings/cfg backups',
    },
    recentChanges: historialCambios.slice(0, 25),
    universal: universalAnalysis,
  };
}

module.exports = {
  getRealDiagnostics,
};
