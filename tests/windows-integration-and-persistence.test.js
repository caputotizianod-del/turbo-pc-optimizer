/**
 * SUITE 2 — PRUEBAS DE INTEGRACIÓN CON WINDOWS REAL Y PERSISTENCIA ATÓMICA
 * Ejecuta pruebas reales contra Windows 10/11 asegurando restauración estricta (try/finally)
 * del estado exacto inicial del equipo del usuario:
 * 5. Que el plan de energía cambia realmente en Windows y se restaura al GUID original.
 * 6. Que los programas de inicio se desactivan (0x03) y reactivan (0x02) en el Registro real.
 * 7. Que backup_pre_extremo.json se crea antes de cualquier cambio con escritura atómica.
 * 8. Que la restauración revierte los cambios y actualiza backup_pre_extremo.json,
 *    historial_cambios.json y estado_actual.json, y que DIAGNÓSTICO REAL lee APIs reales.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { runCommand, runPowerShell, runPowerShellJson } = require('../electron/utils/powershell');
const {
  BACKUP_PRE_EXTREMO_FILE,
  HISTORIAL_CAMBIOS_FILE,
  ESTADO_ACTUAL_FILE,
  getFilePath,
} = require('../electron/utils/storage');
const turboService = require('../electron/services/turboService');
const startupProcessService = require('../electron/services/startupProcessService');
const historyService = require('../electron/services/historyService');
const extremeModeService = require('../electron/services/extremeModeService');
const diagnosticsService = require('../electron/services/diagnosticsService');

const BALANCED_GUID = '381b4222-f694-41f0-9685-ff5bb260df2e';

async function getActiveWindowsPowerGuid() {
  const res = await runCommand('powercfg', ['/getactivescheme']);
  const m = (res.stdout || '').match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
  assert.ok(m, `No se pudo leer el plan de energía activo desde powercfg: ${res.stdout}`);
  return m[1].toLowerCase();
}

function withIsolatedDataDir(fn) {
  return async () => {
    const prevDataDir = process.env.TURBO_DATA_DIR;
    const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'turbopc-win-int-'));
    process.env.TURBO_DATA_DIR = tempDataDir;

    try {
      await fn(tempDataDir);
    } finally {
      if (prevDataDir === undefined) {
        delete process.env.TURBO_DATA_DIR;
      } else {
        process.env.TURBO_DATA_DIR = prevDataDir;
      }
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  };
}

test('5. El plan de energía cambia realmente en Windows y se restaura al plan anterior', withIsolatedDataDir(async () => {
  const userInitialGuid = await getActiveWindowsPowerGuid();

  try {
    // Partir desde el plan Equilibrado estándar para comprobar cambio real hacia Alto/Máximo rendimiento
    const setBalanced = await runCommand('powercfg', ['/setactive', BALANCED_GUID]);
    assert.equal(setBalanced.ok, true, 'Windows debe permitir seleccionar el plan Equilibrado de prueba');
    assert.equal(await getActiveWindowsPowerGuid(), BALANCED_GUID);

    // Ejecutar cambio de energía de la app
    const enableRes = await turboService.enableMaxPerformancePowerPlan();
    assert.equal(enableRes.ok, true, 'enableMaxPerformancePowerPlan debe aplicarse con éxito');

    const guidAfterEnable = await getActiveWindowsPowerGuid();
    assert.notEqual(
      guidAfterEnable,
      BALANCED_GUID,
      'El GUID activo en powercfg debe haber cambiado fuera de Equilibrado'
    );

    // Ejecutar restauración y comprobar que Windows volvió a Equilibrado
    const restoreRes = await historyService.restoreAllSystemChanges();
    assert.equal(restoreRes.ok, true);
    const guidAfterRestore = await getActiveWindowsPowerGuid();
    assert.equal(
      guidAfterRestore,
      BALANCED_GUID,
      'Tras restaurar, powercfg /getactivescheme debe mostrar nuevamente el plan previo exacto'
    );
  } finally {
    // Devolver siempre el plan exacto que tenía el usuario antes de ejecutar los tests
    await runCommand('powercfg', ['/setactive', userInitialGuid]);
    assert.equal(await getActiveWindowsPowerGuid(), userInitialGuid);
  }
}));

test('6. Los programas de inicio se leen, desactivan (0x03) y reactivan (0x02) en el Registro real', withIsolatedDataDir(async () => {
  const testEntryName = `__TurboPcAuditTest_${Date.now()}`;
  const testCommand = '"C:\\Windows\\System32\\cmd.exe" /c rem TurboPcAuditTest';

  try {
    // Crear entrada temporal inocua en HKCU\...\Run
    const createRes = await runPowerShell(`
      $rk = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\\Microsoft\\Windows\\CurrentVersion\\Run', $true)
      $rk.SetValue('${testEntryName}', '${testCommand}', [Microsoft.Win32.RegistryValueKind]::String)
      $rk.Close()
      Write-Output 'CREATED'
    `);
    assert.ok(createRes.stdout.includes('CREATED'));

    // 1. Verificar que getStartupItems() la lee como activa
    const listInitial = await startupProcessService.getStartupItems();
    const found = listInitial.find((i) => i.name === testEntryName);
    assert.ok(found, 'getStartupItems() debe detectar la entrada creada en HKCU\\...\\Run');
    assert.equal(found.enabled, true, 'La entrada nueva debe figurar inicialmente habilitada');

    // 2. Desactivar programa de inicio y verificar byte real en StartupApproved\Run
    const disableRes = await startupProcessService.setStartupItemState(found, false);
    assert.equal(disableRes.ok, true);

    const listAfterDisable = await startupProcessService.getStartupItems();
    const foundDisabled = listAfterDisable.find((i) => i.name === testEntryName);
    assert.ok(foundDisabled);
    assert.equal(foundDisabled.enabled, false, 'La entrada debe leerse como desactivada');

    const rawDisabledByte = await runPowerShellJson(`
      $ak = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run', $false)
      $b = $ak.GetValue('${testEntryName}', $null)
      $ak.Close()
      [PSCustomObject]@{ firstByte = [int]$b[0]; len = $b.Length } | ConvertTo-Json -Compress
    `, null);
    assert.equal(rawDisabledByte.firstByte, 3, 'El primer byte en StartupApproved\\Run debe ser 0x03 (Deshabilitado)');
    assert.equal(rawDisabledByte.len, 12, 'El formato binario de Windows 10/11 debe tener exactamente 12 bytes');

    // 3. Reactivar programa de inicio y verificar byte real 0x02
    const enableRes = await startupProcessService.setStartupItemState(foundDisabled, true);
    assert.equal(enableRes.ok, true);

    const listAfterEnable = await startupProcessService.getStartupItems();
    const foundReenabled = listAfterEnable.find((i) => i.name === testEntryName);
    assert.ok(foundReenabled);
    assert.equal(foundReenabled.enabled, true, 'La entrada debe volver a estar activa');

    const rawEnabledByte = await runPowerShellJson(`
      $ak = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run', $false)
      $b = $ak.GetValue('${testEntryName}', $null)
      $ak.Close()
      [PSCustomObject]@{ firstByte = [int]$b[0]; len = $b.Length } | ConvertTo-Json -Compress
    `, null);
    assert.equal(rawEnabledByte.firstByte, 2, 'El primer byte al reactivar debe ser 0x02 (Habilitado)');
  } finally {
    // Limpiar por completo la entrada temporal de prueba en Run y StartupApproved\Run
    await runPowerShell(`
      $rk = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\\Microsoft\\Windows\\CurrentVersion\\Run', $true)
      if ($rk) { $rk.DeleteValue('${testEntryName}', $false); $rk.Close() }
      $ak = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run', $true)
      if ($ak) { $ak.DeleteValue('${testEntryName}', $false); $ak.Close() }
    `);
  }
}));

test('7 y 8. Backup pre-extremo se crea antes de cualquier cambio, persiste en JSON y RESTAURAR PC ORIGINAL revierte todo', withIsolatedDataDir(async () => {
  const userInitialGuid = await getActiveWindowsPowerGuid();
  const initialReg = await runPowerShellJson(`
    $vfx = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects' -Name 'VisualFXSetting' -ErrorAction SilentlyContinue).VisualFXSetting
    $trans = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' -Name 'EnableTransparency' -ErrorAction SilentlyContinue).EnableTransparency
    $minAnim = (Get-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -Name 'MinAnimate' -ErrorAction SilentlyContinue).MinAnimate
    $dragFull = (Get-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'DragFullWindows' -ErrorAction SilentlyContinue).DragFullWindows
    $dx = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name 'DirectXUserGlobalSettings' -ErrorAction SilentlyContinue).DirectXUserGlobalSettings
    $toast = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications' -Name 'ToastEnabled' -ErrorAction SilentlyContinue).ToastEnabled
    [PSCustomObject]@{
      vfx = $vfx; trans = $trans; minAnim = $minAnim; dragFull = $dragFull; dx = $dx; toast = $toast
    } | ConvertTo-Json -Compress
  `, {});

  try {
    // Fijar plan Equilibrado antes de probar el ciclo completo de Modo Extremo -> Restauración
    await runCommand('powercfg', ['/setactive', BALANCED_GUID]);

    // Verificar que al inicio no existen los 3 archivos en el directorio aislado
    assert.equal(fs.existsSync(getFilePath(BACKUP_PRE_EXTREMO_FILE)), false);
    assert.equal(fs.existsSync(getFilePath(HISTORIAL_CAMBIOS_FILE)), false);
    assert.equal(fs.existsSync(getFilePath(ESTADO_ACTUAL_FILE)), false);

    // Activar MODO EXTREMO 100% (sin tocar inicios reales ni borrar temporales del usuario)
    const actRes = await extremeModeService.activateExtremeMode({
      profile: 'EXTREMO_100',
      submodeTotal: false,
      closeBrowsers: false,
      allowCloseDiscord: false,
      disableHighMedStartups: false,
      optimizeGamingServices: false,
      skipFileCleanup: true,
    });
    assert.equal(actRes.ok, true);

    // Verificar existencia física e integridad de los 3 archivos JSON requeridos
    const backupPath = getFilePath(BACKUP_PRE_EXTREMO_FILE);
    const historialPath = getFilePath(HISTORIAL_CAMBIOS_FILE);
    const estadoPath = getFilePath(ESTADO_ACTUAL_FILE);

    assert.equal(fs.existsSync(backupPath), true, 'backup_pre_extremo.json debe haberse creado');
    assert.equal(fs.existsSync(historialPath), true, 'historial_cambios.json debe haberse creado');
    assert.equal(fs.existsSync(estadoPath), true, 'estado_actual.json debe haberse creado');

    const backupJson = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    const historialJson = JSON.parse(fs.readFileSync(historialPath, 'utf8'));
    const estadoJson = JSON.parse(fs.readFileSync(estadoPath, 'utf8'));

    // Validar que el backup se capturó ANTES del cambio de energía (debe guardar BALANCED_GUID, no Ultimate)
    assert.equal(
      backupJson.originalPowerGuid,
      BALANCED_GUID,
      'backup_pre_extremo.json debe conservar el GUID previo al cambio'
    );
    assert.ok(
      new Date(backupJson.capturedAt).getTime() <= new Date(estadoJson.activatedAt).getTime(),
      'El timestamp del backup debe ser anterior o igual a la finalización de la activación'
    );

    // Validar que una segunda ejecución NO sobrescribe el backup original con el plan gaming ya activo
    const secondBackupCheck = await extremeModeService.ensureOriginalBackupSnapshot();
    assert.equal(
      secondBackupCheck.originalPowerGuid,
      BALANCED_GUID,
      'Re-ejecutar Modo Extremo no debe contaminar backup_pre_extremo.json'
    );

    // Validar campos obligatorios en historial_cambios.json
    assert.ok(historialJson.length >= 3, 'historial_cambios.json debe registrar cada cambio aplicado');
    for (const entry of historialJson) {
      assert.ok(entry.previousValue !== undefined && entry.previousValue !== '');
      assert.ok(entry.newValue !== undefined && entry.newValue !== '');
      assert.ok(entry.timestamp);
      assert.ok(entry.category);
      assert.ok(entry.commandOrApi);
      assert.equal(entry.reversionState, 'ACTIVO');
    }

    // Validar estado_actual.json y DIAGNÓSTICO REAL mientras MODO EXTREMO está activo
    assert.equal(estadoJson.active, true);
    assert.equal(estadoJson.modeStatus, 'ACTIVO');

    const diagWhileActive = await diagnosticsService.getRealDiagnostics();
    assert.equal(diagWhileActive.extremeMode.active, true);
    assert.equal(diagWhileActive.extremeMode.statusLabel, 'ACTIVO');
    assert.notEqual(diagWhileActive.powerPlan.guid, BALANCED_GUID);
    assert.ok(diagWhileActive.ram.totalBytes > 1024 * 1024 * 1024);
    assert.ok(diagWhileActive.processes.backgroundCount > 10);
    assert.ok(diagWhileActive.changeCounters.appliedCount >= 3);
    assert.equal(diagWhileActive.changeCounters.revertedCount, 0);

    // Ejecutar RESTAURAR PC ORIGINAL
    const restoreRes = await extremeModeService.restoreOriginalPc();
    assert.equal(restoreRes.ok, true);

    // Verificar que Windows volvió a BALANCED_GUID y que los 3 JSON reflejan la reversión
    assert.equal(await getActiveWindowsPowerGuid(), BALANCED_GUID);

    const estadoAfterRestore = JSON.parse(fs.readFileSync(estadoPath, 'utf8'));
    const historialAfterRestore = JSON.parse(fs.readFileSync(historialPath, 'utf8'));
    const backupAfterRestore = JSON.parse(fs.readFileSync(backupPath, 'utf8'));

    assert.equal(estadoAfterRestore.active, false);
    assert.equal(estadoAfterRestore.modeStatus, 'INACTIVO');
    assert.equal(backupAfterRestore.reversionState, 'REVERTIDO');

    const nonMasterEntries = historialAfterRestore.filter((e) => e.category !== 'RESTAURACIÓN TOTAL');
    assert.ok(nonMasterEntries.every((e) => e.reversionState === 'REVERTIDO'), 'Todos los cambios deben quedar en estado REVERTIDO');
    assert.ok(estadoAfterRestore.revertedChangesCount >= nonMasterEntries.length);
  } finally {
    // Garantizar que el Registro y el Plan de Energía reales del usuario queden exactamente como estaban antes del test
    await runCommand('powercfg', ['/setactive', userInitialGuid]);
    await runPowerShell(`
      if ($null -ne ${initialReg.vfx !== null && initialReg.vfx !== undefined ? initialReg.vfx : '$null'}) {
        Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects' -Name 'VisualFXSetting' -Value ${Number(initialReg.vfx) || 0} -Type DWord -Force -ErrorAction SilentlyContinue
      }
      if ($null -ne ${initialReg.trans !== null && initialReg.trans !== undefined ? initialReg.trans : '$null'}) {
        Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' -Name 'EnableTransparency' -Value ${Number(initialReg.trans) ?? 1} -Type DWord -Force -ErrorAction SilentlyContinue
      }
      if ('${initialReg.minAnim ?? ''}' -ne '') {
        Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -Name 'MinAnimate' -Value '${initialReg.minAnim}' -Force -ErrorAction SilentlyContinue
      }
      if ('${initialReg.dragFull ?? ''}' -ne '') {
        Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'DragFullWindows' -Value '${initialReg.dragFull}' -Force -ErrorAction SilentlyContinue
      }
      if ('${String(initialReg.dx ?? '').replace(/'/g, "''")}' -ne '') {
        Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name 'DirectXUserGlobalSettings' -Value '${String(initialReg.dx ?? '').replace(/'/g, "''")}' -Force -ErrorAction SilentlyContinue
      }
      if ($null -ne ${initialReg.toast !== null && initialReg.toast !== undefined ? initialReg.toast : '$null'}) {
        Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications' -Name 'ToastEnabled' -Value ${Number(initialReg.toast) ?? 1} -Type DWord -Force -ErrorAction SilentlyContinue
      }
    `);
  }
}));
