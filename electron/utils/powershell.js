/**
 * Ejecutor asíncrono de alto rendimiento y seguro para comandos PowerShell / Windows CLI.
 * - Mantiene un pool ligero de sesiones persistentes de PowerShell (2 workers calientes)
 *   para evitar el costo de arranque en frío (.NET CLR ~400-900ms por llamada) y evitar
 *   tormentas de procesos que tildan Windows y la interfaz de Electron.
 * - Incluye semáforo de concurrencia para binarios nativos y limpieza automática (unref)
 *   para no bloquear el cierre de la app ni suites de tests.
 */

const { execFile, spawn } = require('child_process');

const PS_POOL_SIZE = 3;
const MAX_CONCURRENT_NATIVE = 4;

let reqSeq = 0;
const psWorkers = [];
const psQueue = [];
let shuttingDown = false;

function setProcessReferenced(proc, referenced) {
  if (!proc) return;
  try {
    if (referenced) {
      proc.ref?.();
      proc.stdin?.ref?.();
      proc.stdout?.ref?.();
      proc.stderr?.ref?.();
    } else {
      proc.unref?.();
      proc.stdin?.unref?.();
      proc.stdout?.unref?.();
      proc.stderr?.unref?.();
    }
  } catch {
    // Ignorar si algún stream ya se cerró
  }
}

function createPsWorker() {
  const proc = spawn(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
    {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );

  proc.stdout.setEncoding('utf8');
  proc.stderr.setEncoding('utf8');

  const worker = {
    proc,
    busy: false,
    dead: false,
    current: null,
    stdoutBuf: '',
    stderrBuf: '',
  };

  // Inicializar codificación UTF-8 una sola vez por sesión
  try {
    proc.stdin.write(
      "[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.Encoding]::UTF8; $ProgressPreference = 'SilentlyContinue'\n"
    );
  } catch {
    worker.dead = true;
  }

  setProcessReferenced(proc, false);

  const checkCompletion = () => {
    const task = worker.current;
    if (!task) return;

    const outMarkerIdx = worker.stdoutBuf.indexOf(task.outMarkerPrefix);
    const errMarkerIdx = worker.stderrBuf.indexOf(task.errMarker);
    if (outMarkerIdx === -1 || errMarkerIdx === -1) return;

    // Extraer estado True/False tras outMarkerPrefix hasta fin de línea
    const afterOut = worker.stdoutBuf.slice(outMarkerIdx + task.outMarkerPrefix.length);
    const nlIdx = afterOut.indexOf('\n');
    if (nlIdx === -1) return;

    const statusToken = afterOut.slice(0, nlIdx).trim();
    const rawStdout = worker.stdoutBuf.slice(0, outMarkerIdx).trim();
    const rawStderr = worker.stderrBuf.slice(0, errMarkerIdx).trim();

    // Limpiar buffers consumidos por esta tarea
    worker.stdoutBuf = afterOut.slice(nlIdx + 1);
    const afterErr = worker.stderrBuf.slice(errMarkerIdx + task.errMarker.length);
    const errNl = afterErr.indexOf('\n');
    worker.stderrBuf = errNl >= 0 ? afterErr.slice(errNl + 1) : '';

    clearTimeout(task.timer);
    worker.current = null;
    worker.busy = false;

    const ok = statusToken.toLowerCase() === 'true';
    task.resolve({
      ok,
      stdout: rawStdout,
      stderr: rawStderr,
      code: ok ? 0 : 1,
    });

    dispatchNextPsTask();
  };

  proc.stdout.on('data', (chunk) => {
    if (!worker.current) return;
    worker.stdoutBuf += chunk;
    // Protección de memoria ante salidas gigantes (> 15 MB)
    if (worker.stdoutBuf.length > 15 * 1024 * 1024) {
      worker.stdoutBuf = worker.stdoutBuf.slice(-15 * 1024 * 1024);
    }
    checkCompletion();
  });

  proc.stderr.on('data', (chunk) => {
    if (!worker.current) return;
    worker.stderrBuf += chunk;
    if (worker.stderrBuf.length > 2 * 1024 * 1024) {
      worker.stderrBuf = worker.stderrBuf.slice(-2 * 1024 * 1024);
    }
    checkCompletion();
  });

  const handleExit = () => {
    worker.dead = true;
    const idx = psWorkers.indexOf(worker);
    if (idx !== -1) psWorkers.splice(idx, 1);

    if (worker.current) {
      const task = worker.current;
      clearTimeout(task.timer);
      worker.current = null;
      worker.busy = false;
      // Fallback transparente por única vez si la sesión persistente se cerró a mitad de comando
      if (!shuttingDown && !task.retriedFallback) {
        task.retriedFallback = true;
        runPowerShellFallback(task.script, task.timeoutMs).then(task.resolve);
      } else {
        task.resolve({
          ok: false,
          stdout: worker.stdoutBuf.trim(),
          stderr: (worker.stderrBuf || 'Sesión PowerShell finalizada').trim(),
          code: 1,
        });
      }
    }
    dispatchNextPsTask();
  };

  proc.on('error', handleExit);
  proc.on('close', handleExit);

  return worker;
}

function getAvailablePsWorker() {
  for (const w of psWorkers) {
    if (!w.dead && !w.busy) return w;
  }
  if (psWorkers.length < PS_POOL_SIZE && !shuttingDown) {
    const nw = createPsWorker();
    if (!nw.dead) {
      psWorkers.push(nw);
      return nw;
    }
  }
  return null;
}

function dispatchNextPsTask() {
  while (psQueue.length > 0) {
    const worker = getAvailablePsWorker();
    if (!worker) break;

    const task = psQueue.shift();
    worker.busy = true;
    worker.stdoutBuf = '';
    worker.stderrBuf = '';
    worker.current = task;
    setProcessReferenced(worker.proc, true);

    const b64 = Buffer.from(task.script, 'utf8').toString('base64');
    const commandLine =
      `$__ok = $true; $__err = ''; ` +
      `try { ` +
      `$OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ` +
      `$ErrorActionPreference = 'SilentlyContinue'; ` +
      `$ProgressPreference = 'SilentlyContinue'; ` +
      `$__sb = [ScriptBlock]::Create([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))); ` +
      `& $__sb ` +
      `} catch { $__ok = $false; $__err = $_.Exception.Message }; ` +
      `if ($__err) { [Console]::Error.WriteLine($__err) }; ` +
      `[Console]::Out.WriteLine('${task.outMarkerPrefix}' + $__ok); ` +
      `[Console]::Error.WriteLine('${task.errMarker}')\n`;

    task.timer = setTimeout(() => {
      if (worker.current === task) {
        worker.current = null;
        worker.busy = false;
        worker.dead = true;
        const idx = psWorkers.indexOf(worker);
        if (idx !== -1) psWorkers.splice(idx, 1);
        try {
          worker.proc.kill();
        } catch {}
        task.resolve({
          ok: false,
          stdout: worker.stdoutBuf.trim(),
          stderr: (worker.stderrBuf || `Timeout excedido (${task.timeoutMs}ms)`).trim(),
          code: 1,
        });
        dispatchNextPsTask();
      }
    }, task.timeoutMs);

    try {
      worker.proc.stdin.write(commandLine);
    } catch {
      clearTimeout(task.timer);
      worker.current = null;
      worker.busy = false;
      worker.dead = true;
      const idx = psWorkers.indexOf(worker);
      if (idx !== -1) psWorkers.splice(idx, 1);
      runPowerShellFallback(task.script, task.timeoutMs).then(task.resolve);
    }
  }

  // Desreferenciar workers ociosos para que no retengan el event loop de Node al terminar
  for (const w of psWorkers) {
    if (!w.busy) {
      setProcessReferenced(w.proc, false);
    }
  }
}

/**
 * Fallback clásico con execFile en caso de indisponibilidad puntual del pool.
 */
function runPowerShellFallback(script, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const wrappedScript = `
      $OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8;
      $ErrorActionPreference = 'SilentlyContinue';
      $ProgressPreference = 'SilentlyContinue';
      ${script}
    `;

    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrappedScript],
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024 * 15,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error) {
          resolve({
            ok: false,
            stdout: (stdout || '').trim(),
            stderr: (stderr || error.message || '').trim(),
            code: typeof error.code === 'number' ? error.code : 1,
          });
          return;
        }
        resolve({
          ok: true,
          stdout: (stdout || '').trim(),
          stderr: (stderr || '').trim(),
          code: 0,
        });
      }
    );
  });
}

/**
 * Ejecuta un script de PowerShell de forma asíncrona reutilizando el pool caliente.
 * @param {string} script Comando PowerShell a ejecutar.
 * @param {number} timeoutMs Tiempo máximo en milisegundos (por defecto 20s).
 * @returns {Promise<{ ok: boolean, stdout: string, stderr: string, code: number }>}
 */
function runPowerShell(script, timeoutMs = 20000) {
  if (shuttingDown) {
    return runPowerShellFallback(script, timeoutMs);
  }
  return new Promise((resolve) => {
    reqSeq += 1;
    const id = `${reqSeq}_${Math.random().toString(36).slice(2, 7)}`;
    psQueue.push({
      id,
      script: String(script || ''),
      timeoutMs,
      outMarkerPrefix: `__TURBO_PS_END_${id}__:`,
      errMarker: `__TURBO_PS_ERR_${id}__`,
      resolve,
      timer: null,
      retriedFallback: false,
    });
    dispatchNextPsTask();
  });
}

/**
 * Ejecuta PowerShell esperando salida JSON válida.
 */
async function runPowerShellJson(script, fallback = null, timeoutMs = 25000) {
  const res = await runPowerShell(script, timeoutMs);
  if (!res.stdout) return fallback;
  try {
    return JSON.parse(res.stdout);
  } catch {
    const firstBracket = res.stdout.search(/[\[{]/);
    if (firstBracket >= 0) {
      try {
        return JSON.parse(res.stdout.slice(firstBracket));
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

// Semáforo ligero para binarios nativos (powercfg, nvidia-smi, ping, taskkill, etc.)
let activeNativeCount = 0;
const nativeWaiters = [];

function acquireNativeSlot() {
  if (activeNativeCount < MAX_CONCURRENT_NATIVE) {
    activeNativeCount += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => nativeWaiters.push(resolve));
}

function releaseNativeSlot() {
  if (nativeWaiters.length > 0) {
    const next = nativeWaiters.shift();
    next();
  } else {
    activeNativeCount = Math.max(0, activeNativeCount - 1);
  }
}

/**
 * Ejecuta un binario nativo de Windows (ej. powercfg.exe, taskkill.exe, nvidia-smi.exe).
 */
async function runCommand(command, args = [], timeoutMs = 15000) {
  await acquireNativeSlot();
  try {
    return await new Promise((resolve) => {
      execFile(
        command,
        args,
        {
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer: 1024 * 1024 * 8,
          encoding: 'utf8',
        },
        (error, stdout, stderr) => {
          resolve({
            ok: !error,
            stdout: (stdout || '').trim(),
            stderr: (stderr || (error ? error.message : '') || '').trim(),
            code: error && typeof error.code === 'number' ? error.code : 0,
          });
        }
      );
    });
  } finally {
    releaseNativeSlot();
  }
}

function shutdownPowerShellPool() {
  shuttingDown = true;
  while (psWorkers.length > 0) {
    const w = psWorkers.pop();
    w.dead = true;
    try {
      w.proc.stdin?.end?.();
      w.proc.kill();
    } catch {}
  }
}

process.on('exit', shutdownPowerShellPool);

module.exports = {
  runPowerShell,
  runPowerShellJson,
  runCommand,
  shutdownPowerShellPool,
};
