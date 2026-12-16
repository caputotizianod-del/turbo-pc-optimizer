/**
 * MÓDULO 6 — SALUD Y MANTENIMIENTO
 * - Comprueba estado de Windows Update y actualizaciones pendientes.
 * - Verifica espacio libre y salud S.M.A.R.T. / volumen con comandos seguros no destructivos.
 * - Recomienda desfragmentar ÚNICAMENTE si el disco es HDD (jamás desfragmenta un SSD).
 * - Lee temperaturas de CPU y GPU cuando los sensores están disponibles.
 * - Genera un "Informe de Salud" integral con puntaje de 0 a 100.
 */

const { runPowerShellJson, runPowerShell } = require('../utils/powershell');
const { isRunningAsAdmin } = require('../utils/permissions');
const telemetryService = require('./telemetryService');
const diskAnalyzerService = require('./diskAnalyzerService');

/**
 * Consulta de forma segura si hay actualizaciones pendientes en Windows Update.
 */
async function checkWindowsUpdateStatus() {
  const ps = `
    $wuService = Get-Service -Name 'wuauserv' -ErrorAction SilentlyContinue
    $svcStatus = if ($wuService) { [string]$wuService.Status } else { 'Unknown' }

    # Comprobar clave rápida de reinicio pendiente o actualizaciones detectadas por Windows
    $rebootPending = Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired'

    $pendingCount = 0
    $pendingTitles = @()
    try {
      $session = New-Object -ComObject Microsoft.Update.Session
      $searcher = $session.CreateUpdateSearcher()
      $searcher.Online = $false # Búsqueda en caché local de WU para respuesta rápida sin congelar
      $res = $searcher.Search("IsInstalled=0 and Type='Software' and IsHidden=0")
      $pendingCount = $res.Updates.Count
      for ($i = 0; $i -lt [Math]::Min(4, $pendingCount); $i++) {
        $pendingTitles += [string]$res.Updates.Item($i).Title
      }
    } catch {}

    [PSCustomObject]@{
      serviceStatus = $svcStatus
      rebootPending = [bool]$rebootPending
      pendingCount = [int]$pendingCount
      pendingTitles = $pendingTitles
    } | ConvertTo-Json -Compress
  `;

  return await runPowerShellJson(
    ps,
    { serviceStatus: 'Running', rebootPending: false, pendingCount: 0, pendingTitles: [] },
    15000
  );
}

/**
 * Ejecuta verificación segura (solo lectura) de errores de disco S.M.A.R.T. y estado NTFS.
 */
async function checkDiskIntegritySafe() {
  const isAdmin = await isRunningAsAdmin();

  const smartPs = `
    $disks = Get-CimInstance -ClassName Win32_DiskDrive -ErrorAction SilentlyContinue |
      Select-Object Model, Status, MediaType, Size
    $disks | ConvertTo-Json -Compress
  `;
  const rawDisks = await runPowerShellJson(smartPs, [], 10000);
  const disks = Array.isArray(rawDisks) ? rawDisks : rawDisks ? [rawDisks] : [];

  let volumeScanState = 'Verificación S.M.A.R.T. correcta (Sin errores físicos reportados)';
  let hasDiskErrors = false;

  for (const d of disks) {
    if (d.Status && String(d.Status).toLowerCase() !== 'ok') {
      hasDiskErrors = true;
      volumeScanState = `Alerta S.M.A.R.T. en ${d.Model}: estado reportado "${d.Status}"`;
    }
  }

  // Si tiene permisos de Administrador, ejecutar Repair-Volume -Scan (100% online y solo lectura)
  if (isAdmin && !hasDiskErrors) {
    const scanRes = await runPowerShell(
      `Repair-Volume -DriveLetter C -Scan -ErrorAction SilentlyContinue`,
      15000
    );
    if (scanRes.stdout && scanRes.stdout.toLowerCase().includes('noErrorsFound'.toLowerCase())) {
      volumeScanState = 'Escaneo NTFS en línea (C:): Sin errores en el sistema de archivos.';
    } else if (scanRes.ok) {
      volumeScanState = `Diagnóstico de volumen C: completado (${scanRes.stdout || 'Saludable'}).`;
    }
  }

  return {
    isAdmin,
    hasDiskErrors,
    summary: volumeScanState,
    disks: disks.map((d) => ({
      model: d.Model || 'Unidad de Disco',
      status: d.Status || 'OK',
      sizeBytes: Number(d.Size) || 0,
    })),
  };
}

/**
 * Genera el Informe de Salud completo con puntaje de 0 a 100.
 */
async function generateHealthReport() {
  const [telemetry, diskAnalysis, wuStatus, diskIntegrity] = await Promise.all([
    telemetryService.getLiveTelemetry(),
    diskAnalyzerService.analyzeDisks(),
    checkWindowsUpdateStatus(),
    checkDiskIntegritySafe(),
  ]);

  let score = 100;
  const checks = [];
  const defragRecommendations = [];

  // 1. Evaluación de espacio libre en discos
  const criticalDrive = diskAnalysis.drives.find((d) => d.usePercent >= 90);
  const warningDrive = diskAnalysis.drives.find((d) => d.usePercent >= 80 && d.usePercent < 90);
  if (criticalDrive) {
    score -= 22;
    checks.push({
      id: 'disk_space',
      title: `Espacio crítico en unidad ${criticalDrive.mount}`,
      status: 'warning',
      detail: `Ocupado al ${criticalDrive.usePercent}%. Liberá al menos 15-20 GB para evitar caídas de FPS y lentitud.`,
    });
  } else if (warningDrive) {
    score -= 10;
    checks.push({
      id: 'disk_space',
      title: `Espacio ajustado en unidad ${warningDrive.mount}`,
      status: 'caution',
      detail: `Ocupado al ${warningDrive.usePercent}%. Recomendamos limpiar cachés y archivos antiguos.`,
    });
  } else {
    checks.push({
      id: 'disk_space',
      title: 'Espacio libre en unidades de disco',
      status: 'ok',
      detail: 'Todas las unidades mantienen margen libre óptimo (< 80% ocupado).',
    });
  }

  // 2. Evaluación de tipo de disco y regla estricta HDD vs SSD para desfragmentación
  for (const d of diskAnalysis.drives) {
    if (d.isHdd) {
      defragRecommendations.push({
        mount: d.mount,
        mediaType: d.mediaType,
        canDefrag: true,
        advice: `Unidad mecánica HDD detectada (${d.mount}): Se recomienda desfragmentar periódicamente para acelerar la lectura secuencial.`,
      });
    } else {
      defragRecommendations.push({
        mount: d.mount,
        mediaType: d.mediaType,
        canDefrag: false,
        advice: `Unidad ${d.mediaType} (${d.mount}): NUNCA desfragmentar un SSD (desgasta celdas NAND innecesariamente). Windows gestiona TRIM automáticamente.`,
      });
    }
  }
  if (diskAnalysis.windowsOnHdd) {
    score -= 12;
  }

  // 3. Salud S.M.A.R.T. y errores de disco
  if (diskIntegrity.hasDiskErrors) {
    score -= 30;
    checks.push({
      id: 'disk_smart',
      title: 'Salud física del disco (S.M.A.R.T.)',
      status: 'warning',
      detail: diskIntegrity.summary,
    });
  } else {
    checks.push({
      id: 'disk_smart',
      title: 'Integridad física del disco (S.M.A.R.T.)',
      status: 'ok',
      detail: diskIntegrity.summary,
    });
  }

  // 4. Estado de Windows Update
  if (wuStatus.rebootPending) {
    score -= 8;
    checks.push({
      id: 'windows_update',
      title: 'Windows Update — Reinicio pendiente',
      status: 'caution',
      detail: 'Hay actualizaciones instaladas esperando reinicio, lo que puede consumir CPU en segundo plano.',
    });
  } else if (wuStatus.pendingCount > 0) {
    score -= 6;
    checks.push({
      id: 'windows_update',
      title: `Windows Update (${wuStatus.pendingCount} actualización(es) disponible(s))`,
      status: 'caution',
      detail: wuStatus.pendingTitles[0] || 'Actualizaciones de seguridad y estabilidad listas para instalar fuera de tus partidas.',
    });
  } else {
    checks.push({
      id: 'windows_update',
      title: 'Estado de Windows Update',
      status: 'ok',
      detail: 'Sistema al día sin descargas pesadas bloqueando la red.',
    });
  }

  // 5. Presión de Memoria RAM y CPU en reposo
  if (telemetry.ram.percent >= 88) {
    score -= 12;
    checks.push({
      id: 'ram_health',
      title: 'Uso elevado de Memoria RAM',
      status: 'caution',
      detail: `RAM al ${telemetry.ram.percent}%. Ejecutá MODO TURBO para liberar procesos en segundo plano.`,
    });
  } else {
    checks.push({
      id: 'ram_health',
      title: 'Disponibilidad de Memoria RAM',
      status: 'ok',
      detail: `RAM saludable (${telemetry.ram.percent}% en uso).`,
    });
  }

  // 6. Temperaturas de CPU y GPU
  const cpuTemp = telemetry.cpu.tempC;
  const gpuTemp = telemetry.gpu.tempC;
  if ((cpuTemp && cpuTemp >= 85) || (gpuTemp && gpuTemp >= 85)) {
    score -= 15;
    checks.push({
      id: 'thermals',
      title: 'Temperatura elevada detectada',
      status: 'warning',
      detail: `CPU: ${cpuTemp ? `${cpuTemp} °C` : 'N/D'} • GPU: ${gpuTemp ? `${gpuTemp} °C` : 'N/D'}. Revisá ventilación o pasta térmica para evitar thermal throttling.`,
    });
  } else {
    checks.push({
      id: 'thermals',
      title: 'Sensores Térmicos (CPU / GPU)',
      status: 'ok',
      detail: (cpuTemp || gpuTemp)
        ? `Temperaturas bajo control — CPU: ${cpuTemp ? `${cpuTemp} °C` : 'Sensor protegido'} • GPU: ${gpuTemp ? `${gpuTemp} °C` : 'N/D'}.`
        : 'Sensores térmicos gestionados por BIOS/placa madre (ejecutar como Administrador habilita lecturas adicionales en chipsets compatibles).',
    });
  }

  // 7. Basura temporal acumulada
  if (diskAnalysis.tempRecoverableBytes > 1.5 * 1024 ** 3) {
    score -= 7;
    checks.push({
      id: 'temp_bloat',
      title: 'Acumulación de cachés y archivos temporales',
      status: 'caution',
      detail: `Podés recuperar ${(diskAnalysis.tempRecoverableBytes / 1024 ** 3).toFixed(2)} GB de inmediato con el botón TURBO.`,
    });
  }

  score = Math.max(15, Math.min(100, Math.round(score)));

  let gradeLabel = 'Excelente — Lista para Competir';
  if (score < 60) gradeLabel = 'Requiere Mantenimiento Urgente';
  else if (score < 82) gradeLabel = 'Buen Estado — Optimizable';

  return {
    checkedAt: new Date().toISOString(),
    score,
    gradeLabel,
    temperatures: {
      cpuTempC: cpuTemp,
      gpuTempC: gpuTemp,
      gpuModel: telemetry.gpu.model,
      cpuBrand: telemetry.cpu.brand,
    },
    windowsUpdate: wuStatus,
    diskIntegrity,
    defragRecommendations,
    checks,
  };
}

module.exports = {
  generateHealthReport,
};
