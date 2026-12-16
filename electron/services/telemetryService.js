/**
 * SERVICIO DE TELEMETRÍA EN TIEMPO REAL UNIVERSAL
 * Obtiene métricas reales de CPU (total + por núcleo), GPU (NVIDIA / AMD / Intel),
 * RAM, Discos, Temperaturas y Procesos Pesados sin inventar cifras ni bloquear la interfaz.
 * Incluye muestreo nativo ultrarrápido (os.cpus / os.freemem) y cachés con TTL para fluidez total.
 */

const os = require('os');
const si = require('systeminformation');
const { runCommand, runPowerShellJson } = require('../utils/powershell');
const { isCriticalProcess } = require('../utils/safetyLists');

let staticHardwareCache = null;
let staticHardwareInFlight = null;

function readRawCpuTimes() {
  const cpus = os.cpus() || [];
  return cpus.map((c) => {
    const t = c.times || {};
    const busy = (t.user || 0) + (t.nice || 0) + (t.sys || 0) + (t.irq || 0);
    const idle = t.idle || 0;
    return { busy, total: busy + idle, speedMHz: c.speed || 0 };
  });
}

let prevCpuSnapshot = readRawCpuTimes();

function sampleNativeCpuLoad() {
  const current = readRawCpuTimes();
  if (!prevCpuSnapshot || prevCpuSnapshot.length !== current.length) {
    prevCpuSnapshot = current;
    return null;
  }

  let totalBusyDelta = 0;
  let totalTickDelta = 0;
  let speedSumMHz = 0;
  const perCore = [];

  for (let i = 0; i < current.length; i += 1) {
    const busyDelta = Math.max(0, current[i].busy - prevCpuSnapshot[i].busy);
    const tickDelta = Math.max(0, current[i].total - prevCpuSnapshot[i].total);
    totalBusyDelta += busyDelta;
    totalTickDelta += tickDelta;
    speedSumMHz += current[i].speedMHz || 0;
    perCore.push({
      core: i,
      load: tickDelta > 0 ? Math.min(100, Math.round((busyDelta / tickDelta) * 100)) : 0,
    });
  }

  if (totalTickDelta < 10) {
    return null;
  }

  prevCpuSnapshot = current;
  const avgSpeedGHz = current.length > 0 && speedSumMHz > 0
    ? Number((speedSumMHz / current.length / 1000).toFixed(2))
    : null;

  return {
    cpuPercent: Math.min(100, Math.round((totalBusyDelta / totalTickDelta) * 100)),
    perCore,
    avgSpeedGHz,
  };
}

// Cachés con TTL para evitar tormentas de WMI / subprocesos en refrescos frecuentes
let fsSizeCache = { ts: 0, drives: null, inFlight: null };
let gpuLiveCache = { ts: 0, data: null, inFlight: null };
let cpuTempCache = { ts: 0, tempC: null, backoffMs: 30000, inFlight: null };
let processesCache = { ts: 0, data: null, inFlight: null };

let inFlightFullTelemetry = null;
let inFlightLightTelemetry = null;

function invalidateTelemetryCache() {
  fsSizeCache.ts = 0;
  processesCache.ts = 0;
  gpuLiveCache.ts = 0;
}

async function getStaticHardware() {
  if (staticHardwareCache) return staticHardwareCache;
  if (staticHardwareInFlight) return staticHardwareInFlight;

  staticHardwareInFlight = (async () => {
    try {
      const [cpu, graphics, osInfo] = await Promise.all([
        si.cpu(),
        si.graphics(),
        si.osInfo(),
      ]);

      const controllers = (graphics && graphics.controllers) || [];
      // Priorizar GPU dedicada NVIDIA, AMD o Intel Arc frente a integrada
      const sortedGpus = [...controllers].sort((a, b) => {
        const score = (g) => {
          const v = `${g.vendor || ''} ${g.model || ''}`.toLowerCase();
          if (v.includes('nvidia') || v.includes('geforce') || v.includes('rtx') || v.includes('gtx')) return 4;
          if (v.includes('amd') && (v.includes('rx ') || v.includes('radeon vii') || (g.vram || 0) >= 4096)) return 3.5;
          if (v.includes('intel') && v.includes('arc')) return 3.2;
          if (v.includes('amd') || v.includes('radeon')) return 2;
          if (v.includes('intel') || v.includes('iris') || v.includes('uhd')) return 1;
          return 0;
        };
        return score(b) - score(a);
      });

      const primaryGpu = sortedGpus[0] || { vendor: 'GPU Integrada', model: 'Adaptador gráfico de Windows', vram: 0 };
      const vendorRaw = `${primaryGpu.vendor || ''} ${primaryGpu.model || ''}`.toLowerCase();
      let gpuVendor = 'GENERIC';
      if (vendorRaw.includes('nvidia') || vendorRaw.includes('geforce')) gpuVendor = 'NVIDIA';
      else if (vendorRaw.includes('amd') || vendorRaw.includes('radeon')) gpuVendor = 'AMD';
      else if (vendorRaw.includes('intel')) gpuVendor = 'INTEL';

      const isIntegrated =
        (gpuVendor === 'INTEL' && !vendorRaw.includes('arc')) ||
        (gpuVendor === 'AMD' && (vendorRaw.includes('radeon(tm) graphics') || (primaryGpu.vram || 0) <= 2048));

      const buildNum = parseInt(osInfo.build || '0', 10) || 0;
      const isWin11 = buildNum >= 22000 || String(osInfo.distro || '').includes('11');

      staticHardwareCache = {
        cpuBrand: `${cpu.manufacturer || ''} ${cpu.brand || os.cpus()[0]?.model || 'CPU'}`.trim(),
        cpuBaseSpeedGHz: cpu.speed || Number(((os.cpus()[0]?.speed || 0) / 1000).toFixed(2)) || null,
        cpuCores: cpu.physicalCores || os.cpus().length,
        cpuThreads: cpu.cores || os.cpus().length,
        gpuModel: primaryGpu.model || 'GPU Estándar',
        gpuVendor,
        gpuIsIntegrated: isIntegrated,
        gpuDriverVersion: primaryGpu.driverVersion || null,
        gpuVramMB: primaryGpu.vram || 0,
        allGpus: sortedGpus,
        osDistro: `${osInfo.distro || 'Windows'} ${osInfo.release || ''}`.trim(),
        osRelease: osInfo.release || '',
        osBuild: osInfo.build || '',
        isWin11,
        hostname: os.hostname(),
      };
      return staticHardwareCache;
    } catch {
      staticHardwareCache = {
        cpuBrand: os.cpus()[0]?.model || 'Procesador x64',
        cpuBaseSpeedGHz: Number(((os.cpus()[0]?.speed || 0) / 1000).toFixed(2)) || null,
        cpuCores: os.cpus().length,
        cpuThreads: os.cpus().length,
        gpuModel: 'Adaptador Gráfico DirectX',
        gpuVendor: 'GENERIC',
        gpuIsIntegrated: false,
        gpuDriverVersion: null,
        gpuVramMB: 0,
        allGpus: [],
        osDistro: 'Windows 10/11',
        osRelease: '',
        osBuild: '',
        isWin11: false,
        hostname: os.hostname(),
      };
      return staticHardwareCache;
    } finally {
      staticHardwareInFlight = null;
    }
  })();

  return staticHardwareInFlight;
}

/**
 * Consulta rápida a nvidia-smi si hay GPU NVIDIA para uso %, temperatura, VRAM, relojes y driver.
 */
async function queryNvidiaSmi() {
  const res = await runCommand(
    'nvidia-smi',
    [
      '--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total,clocks.current.graphics,clocks.current.memory,power.draw,driver_version',
      '--format=csv,noheader,nounits',
    ],
    2800
  );
  if (!res.ok || !res.stdout) return null;
  const firstLine = res.stdout.split(/\r?\n/)[0];
  const rawParts = firstLine.split(',').map((s) => s.trim());
  const num = (v) => {
    const f = parseFloat(v);
    return Number.isNaN(f) ? null : f;
  };
  if (rawParts.length >= 2 && num(rawParts[0]) !== null) {
    return {
      usagePercent: Math.round(num(rawParts[0])),
      tempC: num(rawParts[1]) !== null ? Math.round(num(rawParts[1])) : null,
      vramUsedMB: num(rawParts[2]) !== null ? Math.round(num(rawParts[2])) : null,
      vramTotalMB: num(rawParts[3]) !== null ? Math.round(num(rawParts[3])) : null,
      graphicsClockMHz: num(rawParts[4]) !== null ? Math.round(num(rawParts[4])) : null,
      memoryClockMHz: num(rawParts[5]) !== null ? Math.round(num(rawParts[5])) : null,
      powerDrawW: num(rawParts[6]) !== null ? Number(num(rawParts[6]).toFixed(1)) : null,
      driverVersion: rawParts[7] || null,
    };
  }
  return null;
}

/**
 * Fallback nativo WDDM de Windows 10/11 para obtener uso 3D y VRAM en AMD Radeon e Intel Arc/UHD.
 */
async function queryWddmGpuCounters() {
  const ps = `
    $eng = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match 'engtype_3D|engtype_Compute' } |
      Measure-Object -Property UtilizationPercentage -Sum
    $mem = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction SilentlyContinue |
      Measure-Object -Property DedicatedUsage -Maximum
    [PSCustomObject]@{
      gpuLoad = if ($eng -and $null -ne $eng.Sum) { [math]::Min(100, [math]::Round($eng.Sum)) } else { $null }
      dedicatedBytes = if ($mem -and $null -ne $mem.Maximum) { [int64]$mem.Maximum } else { $null }
    } | ConvertTo-Json -Compress
  `;
  const data = await runPowerShellJson(ps, null, 3000);
  if (!data) return null;
  return {
    usagePercent: typeof data.gpuLoad === 'number' ? data.gpuLoad : null,
    vramUsedMB: typeof data.dedicatedBytes === 'number' && data.dedicatedBytes > 0
      ? Math.round(data.dedicatedBytes / (1024 * 1024))
      : null,
  };
}

async function getCachedDrives(ttlMs = 20000) {
  const now = Date.now();
  if (fsSizeCache.drives && now - fsSizeCache.ts < ttlMs) {
    return fsSizeCache.drives;
  }
  if (fsSizeCache.inFlight) return fsSizeCache.inFlight;

  fsSizeCache.inFlight = si.fsSize()
    .then((drives) => {
      const arr = Array.isArray(drives) ? drives : [];
      fsSizeCache.drives = arr;
      fsSizeCache.ts = Date.now();
      return arr;
    })
    .catch(() => fsSizeCache.drives || [])
    .finally(() => {
      fsSizeCache.inFlight = null;
    });

  return fsSizeCache.inFlight;
}

async function getCachedCpuTemp() {
  const now = Date.now();
  if (cpuTempCache.ts > 0 && now - cpuTempCache.ts < cpuTempCache.backoffMs) {
    return cpuTempCache.tempC;
  }
  if (cpuTempCache.inFlight) return cpuTempCache.inFlight;

  cpuTempCache.inFlight = si.cpuTemperature()
    .then((res) => {
      const val = res && res.main && res.main > 0 ? Math.round(res.main) : null;
      cpuTempCache.tempC = val;
      cpuTempCache.ts = Date.now();
      // Si el motherboard no expone sensor térmico por WMI sin driver ring-0, espaciar 2 min
      cpuTempCache.backoffMs = val !== null ? 25000 : 120000;
      return val;
    })
    .catch(() => {
      cpuTempCache.ts = Date.now();
      cpuTempCache.backoffMs = 120000;
      return cpuTempCache.tempC;
    })
    .finally(() => {
      cpuTempCache.inFlight = null;
    });

  return cpuTempCache.inFlight;
}

async function getCachedGpuLive(hw, ttlMs = 3500) {
  const now = Date.now();
  if (gpuLiveCache.data && now - gpuLiveCache.ts < ttlMs) {
    return gpuLiveCache.data;
  }
  if (gpuLiveCache.inFlight) return gpuLiveCache.inFlight;

  gpuLiveCache.inFlight = (async () => {
    let gpuPercent = null;
    let gpuTempC = null;
    let gpuVramUsedMB = null;
    let gpuVramTotalMB = hw.gpuVramMB || 0;
    let gpuClockMHz = null;
    let gpuMemClockMHz = null;
    let gpuPowerW = null;
    let gpuDriverVersion = hw.gpuDriverVersion || null;

    if (hw.gpuVendor === 'NVIDIA') {
      const nvMetrics = await queryNvidiaSmi();
      if (nvMetrics) {
        gpuPercent = nvMetrics.usagePercent;
        gpuTempC = nvMetrics.tempC;
        gpuVramUsedMB = nvMetrics.vramUsedMB;
        gpuVramTotalMB = nvMetrics.vramTotalMB || gpuVramTotalMB;
        gpuClockMHz = nvMetrics.graphicsClockMHz;
        gpuMemClockMHz = nvMetrics.memoryClockMHz;
        gpuPowerW = nvMetrics.powerDrawW;
        gpuDriverVersion = nvMetrics.driverVersion || gpuDriverVersion;
      }
    }

    // Para AMD / Intel (o si nvidia-smi no respondió), usar contadores WDDM directos sin re-enumerar monitores EDID
    if (gpuPercent === null) {
      try {
        const wddm = await queryWddmGpuCounters();
        if (wddm) {
          if (wddm.usagePercent !== null) gpuPercent = wddm.usagePercent;
          if (wddm.vramUsedMB !== null) gpuVramUsedMB = wddm.vramUsedMB;
        }
      } catch {
        // Sensor no expuesto en modo usuario
      }
    }

    const result = {
      percent: gpuPercent,
      tempC: gpuTempC,
      model: hw.gpuModel,
      vendor: hw.gpuVendor,
      isIntegrated: hw.gpuIsIntegrated,
      driverVersion: gpuDriverVersion,
      vramMB: gpuVramTotalMB,
      vramUsedMB: gpuVramUsedMB,
      graphicsClockMHz: gpuClockMHz,
      memoryClockMHz: gpuMemClockMHz,
      powerDrawW: gpuPowerW,
    };
    gpuLiveCache.data = result;
    gpuLiveCache.ts = Date.now();
    return result;
  })().finally(() => {
    gpuLiveCache.inFlight = null;
  });

  return gpuLiveCache.inFlight;
}

async function getCachedProcesses(totalMem, ttlMs = 4000) {
  const now = Date.now();
  if (processesCache.data && now - processesCache.ts < ttlMs) {
    return processesCache.data;
  }
  if (processesCache.inFlight) return processesCache.inFlight;

  processesCache.inFlight = si.processes()
    .then((procVal) => {
      if (!procVal || !Array.isArray(procVal.list)) {
        return processesCache.data || { total: 0, topHeavy: [], topCpu: [], topRam: [] };
      }
      const rawList = procVal.list;
      const total = rawList.length;
      const mapped = rawList
        .filter((p) => p.pid > 4 && p.name && p.name.toLowerCase() !== 'system idle process' && p.name.toLowerCase() !== 'idle')
        .map((p) => {
          const memBytes = p.memRss ? p.memRss * 1024 : Math.round(((p.mem || 0) / 100) * totalMem);
          return {
            pid: p.pid,
            name: p.name,
            cpu: Number((p.cpu || 0).toFixed(1)),
            memMB: Math.round(memBytes / (1024 * 1024)),
            memBytes,
            path: p.path || '',
            isCritical: isCriticalProcess(p.name),
          };
        });

      const topHeavy = [...mapped]
        .sort((a, b) => (b.memMB + b.cpu * 25) - (a.memMB + a.cpu * 25))
        .slice(0, 12);

      const topCpu = [...mapped]
        .sort((a, b) => b.cpu - a.cpu || b.memMB - a.memMB)
        .slice(0, 8);

      const topRam = [...mapped]
        .sort((a, b) => b.memBytes - a.memBytes)
        .slice(0, 8);

      const summary = { total, topHeavy, topCpu, topRam };
      processesCache.data = summary;
      processesCache.ts = Date.now();
      return summary;
    })
    .catch(() => processesCache.data || { total: 0, topHeavy: [], topCpu: [], topRam: [] })
    .finally(() => {
      processesCache.inFlight = null;
    });

  return processesCache.inFlight;
}

async function computeTelemetrySnapshot(light = false) {
  const hw = await getStaticHardware();

  // CPU y RAM nativos del kernel (0 subprocesos, <0.2ms)
  let nativeCpu = sampleNativeCpuLoad();
  let cpuPercent = nativeCpu ? nativeCpu.cpuPercent : 0;
  let perCore = nativeCpu ? nativeCpu.perCore : [];
  let cpuSpeedGHz = (nativeCpu && nativeCpu.avgSpeedGHz) || hw.cpuBaseSpeedGHz;

  if (!nativeCpu) {
    try {
      const loadVal = await si.currentLoad();
      cpuPercent = Math.round(loadVal.currentLoad || 0);
      perCore = Array.isArray(loadVal.cpus)
        ? loadVal.cpus.map((c, idx) => ({ core: idx, load: Math.round(c.load || 0) }))
        : [];
    } catch {}
  }

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const ramPercent = totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0;

  const [drives, cpuTempC, gpuMetrics, procSummary] = await Promise.all([
    getCachedDrives(light ? 30000 : 15000),
    getCachedCpuTemp(),
    getCachedGpuLive(hw, light ? 4500 : 2500),
    light
      ? Promise.resolve(processesCache.data || { total: 0, topHeavy: [], topCpu: [], topRam: [] })
      : getCachedProcesses(totalMem, 4000),
  ]);

  const systemDrive = drives.find((d) => String(d.mount || '').toUpperCase().startsWith('C')) || drives[0] || null;
  const diskPercent = systemDrive ? Math.round(systemDrive.use || 0) : 0;
  const diskFreeBytes = systemDrive ? Math.max(0, (systemDrive.size || 0) - (systemDrive.used || 0)) : 0;
  const diskTotalBytes = systemDrive ? (systemDrive.size || 0) : 0;

  return {
    timestamp: Date.now(),
    hardware: hw,
    cpu: {
      percent: cpuPercent,
      perCore,
      speedGHz: cpuSpeedGHz,
      tempC: cpuTempC,
      brand: hw.cpuBrand,
      cores: hw.cpuCores,
      threads: hw.cpuThreads,
      topProcesses: procSummary.topCpu,
    },
    gpu: gpuMetrics,
    ram: {
      percent: ramPercent,
      usedBytes: usedMem,
      freeBytes: freeMem,
      totalBytes: totalMem,
      topProcesses: procSummary.topRam,
    },
    disk: {
      mount: systemDrive?.mount || 'C:',
      percent: diskPercent,
      freeBytes: diskFreeBytes,
      totalBytes: diskTotalBytes,
      allDrives: drives.map((d) => ({
        mount: d.mount,
        fs: d.fs,
        size: d.size,
        used: d.used,
        available: Math.max(0, (d.size || 0) - (d.used || 0)),
        usePercent: Math.round(d.use || 0),
      })),
    },
    processes: procSummary,
  };
}

/**
 * Obtiene instantánea completa o liviana en tiempo real para el Dashboard, TopBar y Diagnóstico Universal.
 */
async function getLiveTelemetry(options = {}) {
  const light = Boolean(options && options.light);
  if (light) {
    if (inFlightLightTelemetry) return inFlightLightTelemetry;
    if (inFlightFullTelemetry) return inFlightFullTelemetry;
    inFlightLightTelemetry = computeTelemetrySnapshot(true).finally(() => {
      inFlightLightTelemetry = null;
    });
    return inFlightLightTelemetry;
  }

  if (inFlightFullTelemetry) return inFlightFullTelemetry;
  inFlightFullTelemetry = computeTelemetrySnapshot(false).finally(() => {
    inFlightFullTelemetry = null;
  });
  return inFlightFullTelemetry;
}

module.exports = {
  getStaticHardware,
  queryNvidiaSmi,
  getLiveTelemetry,
  invalidateTelemetryCache,
};
