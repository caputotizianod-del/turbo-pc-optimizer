/**
 * Manejo de permisos de Administrador (UAC) en Windows 10 / 11.
 * La aplicación funciona perfectamente en modo usuario estándar, y solo ofrece
 * elevar permisos cuando el usuario desea limpiar carpetas protegidas del sistema
 * (ej. caché global de Windows Update o Prefetch) o reparar volúmenes.
 */

const { runCommand, runPowerShell } = require('./powershell');

let electronApp = null;
try {
  const electronMod = require('electron');
  if (electronMod && typeof electronMod === 'object' && electronMod.app) {
    electronApp = electronMod.app;
  }
} catch {
  electronApp = null;
}

let cachedAdminStatus = null;

/**
 * Comprueba si el proceso actual tiene privilegios de Administrador.
 */
async function isRunningAsAdmin(forceRefresh = false) {
  if (cachedAdminStatus !== null && !forceRefresh) {
    return cachedAdminStatus;
  }
  const res = await runCommand('net', ['session'], 5000);
  cachedAdminStatus = res.ok;
  return cachedAdminStatus;
}

/**
 * Relanza la aplicación solicitando elevación UAC de Windows (RunAs)
 * únicamente cuando el usuario lo confirma explícitamente.
 */
async function relaunchAsAdmin() {
  const execPath = process.execPath.replace(/'/g, "''");
  const args = process.argv.slice(1).map((a) => `"${a.replace(/"/g, '\\"')}"`).join(' ');
  const cwd = process.cwd().replace(/'/g, "''");

  const psCommand = args
    ? `Start-Process -FilePath '${execPath}' -ArgumentList '${args}' -WorkingDirectory '${cwd}' -Verb RunAs`
    : `Start-Process -FilePath '${execPath}' -WorkingDirectory '${cwd}' -Verb RunAs`;

  const result = await runPowerShell(psCommand, 15000);
  if (result.ok) {
    if (electronApp) electronApp.quit();
    return { ok: true, message: 'Reiniciando con permisos de Administrador...' };
  }
  return {
    ok: false,
    message: 'El usuario canceló la solicitud de permisos de Administrador o Windows bloqueó la elevación.',
  };
}

module.exports = {
  isRunningAsAdmin,
  relaunchAsAdmin,
};
