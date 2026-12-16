import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Activity,
  RefreshCw,
  Cpu,
  MemoryStick,
  Monitor,
  HardDrive,
  Wifi,
  Power,
  Server,
  FolderOpen,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import ConfirmModal from '../ConfirmModal';
import GpuTunerModal from '../GpuTunerModal';
import { formatBytes, formatDateTime } from '../../utils/formatters';

function asArray(val) {
  if (Array.isArray(val)) return val;
  if (val === null || val === undefined || val === '') return [];
  return [val];
}

export default function DiagnosticsView() {
  const { addToast, runUniversalAnalysis, universalAnalysis } = useApp();
  const [diag, setDiag] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [gpuModalOpen, setGpuModalOpen] = useState(false);
  const [confirmDns, setConfirmDns] = useState({ open: false, preset: 'cloudflare' });
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);

  const loadDiagnostics = useCallback(async (force = false) => {
    if (!window.turboApi?.getRealDiagnostics || inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    setLoadError('');
    try {
      const res = await window.turboApi.getRealDiagnostics({ force });
      if (!mountedRef.current) return;
      if (res && !res.error) {
        setDiag(res);
      } else {
        setLoadError(res?.message || 'No se pudo obtener la lectura del sistema.');
      }
    } catch (err) {
      if (mountedRef.current) {
        setLoadError(err?.message || 'Error inesperado al consultar Windows.');
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    loadDiagnostics(false);
    return () => {
      mountedRef.current = false;
    };
  }, [loadDiagnostics]);

  const uni = diag?.universal || universalAnalysis || null;
  const xmp = uni?.ram?.xmp || null;
  const gpuVendor = uni?.gpu?.vendor || diag?.liveUsage?.gpu?.vendor || 'GENERIC';
  const perCoreList = asArray(uni?.cpu?.perCore);
  const cpuTopProcs = asArray(uni?.cpu?.topProcesses);
  const ramTopProcs = asArray(uni?.ram?.topProcesses);
  const diskDrives = asArray(uni?.disks?.drives);
  const dnsServersList = asArray(uni?.network?.dnsServers);
  const startupItemsList = asArray(uni?.windows?.startupItems);
  const catalogServices = asArray(diag?.services?.catalogStatus);
  const scheduledTasksList = asArray(uni?.windows?.scheduledTaskRecommendations);

  const handleToggleStartup = async (item, nextEnabled) => {
    if (!window.turboApi?.toggleStartupItem) return;
    const res = await window.turboApi.toggleStartupItem(item, nextEnabled);
    addToast({
      type: res?.ok ? 'success' : 'warning',
      title: res?.ok
        ? `${item.name} ${nextEnabled ? 'reactivado' : 'desactivado'}`
        : 'No se pudo cambiar el programa de inicio',
      message: res?.message || '',
    });
    if (res?.ok) {
      await loadDiagnostics(true);
      await runUniversalAnalysis(true);
    }
  };

  const handleRevertService = async (serviceName) => {
    if (!window.turboApi?.revertExtremeService) return;
    const res = await window.turboApi.revertExtremeService(serviceName);
    addToast({
      type: res?.ok ? 'success' : 'warning',
      title: res?.ok ? 'Servicio revertido' : 'Aviso en servicio',
      message: res?.message || '',
    });
    if (res?.ok) await loadDiagnostics(true);
  };

  const handleConfirmDns = async () => {
    const preset = confirmDns.preset;
    setConfirmDns({ open: false, preset: 'cloudflare' });
    if (!window.turboApi?.applyExtremeDns) return;
    const res = await window.turboApi.applyExtremeDns(preset);
    addToast({
      type: res?.ok ? 'success' : 'warning',
      title: res?.ok ? 'Red actualizada' : 'Permiso de Administrador requerido',
      message: res?.message || '',
    });
    if (res?.ok) await loadDiagnostics(true);
  };

  return (
    <section className="space-y-6">
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Activity className="w-7 h-7 text-electric-400" />
            Diagnóstico Real y Verificación del Sistema
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Lectura directa de WMI/CIM, powercfg, nvidia-smi, SMART, Registro de Windows y archivos persistentes JSON. Cero estimaciones falsas.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => window.turboApi?.openDataDir && window.turboApi.openDataDir()}
            className="px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-200 bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 transition flex items-center gap-1.5"
          >
            <FolderOpen className="w-4 h-4 text-neon-400" />
            Carpeta JSON de Backups
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => loadDiagnostics(true)}
            className="px-4 py-2.5 rounded-xl text-xs font-extrabold text-white bg-gradient-to-r from-electric-600 to-neon-600 hover:from-electric-500 hover:to-neon-500 shadow-electric transition flex items-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Consultando Windows...' : 'Actualizar Lectura Real'}
          </button>
        </div>
      </div>

      {loadError && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/35 flex items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => loadDiagnostics(true)}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 font-bold text-white shrink-0"
          >
            Reintentar
          </button>
        </div>
      )}

      {!diag && !uni && loading ? (
        <div className="p-12 rounded-2xl bg-obsidian-900 border border-slate-800 text-center text-sm text-slate-400">
          Leyendo métricas reales del hardware y de Windows...
        </div>
      ) : (
        <>
          {/* A. CPU & PLAN DE ENERGÍA + B. RAM & XMP */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* CPU */}
            <div className="rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Cpu className="w-5 h-5 text-electric-400" />
                  CPU y Plan de Energía Activo
                </h2>
                <span className="text-xs font-bold text-electric-400">
                  {uni?.cpu?.usagePercent ?? diag?.liveUsage?.cpu?.percent ?? 0}% •{' '}
                  {uni?.cpu?.speedGHz ?? diag?.liveUsage?.cpu?.speedGHz ?? 0} GHz
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800">
                  <div className="text-slate-400">Modelo y Núcleos</div>
                  <div className="font-bold text-white mt-0.5 truncate" title={uni?.cpu?.model}>
                    {uni?.cpu?.model || diag?.liveUsage?.cpu?.brand}
                  </div>
                  <div className="text-slate-400 mt-0.5">
                    {uni?.cpu?.physicalCores || '-'} núcleos / {uni?.cpu?.threads || diag?.liveUsage?.cpu?.cores} hilos
                    {uni?.cpu?.tempC ? ` • ${uni.cpu.tempC} °C` : ''}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800">
                  <div className="text-slate-400">Plan de Energía Real</div>
                  <div className="font-bold text-emerald-400 mt-0.5 truncate">
                    {diag?.powerPlan?.name || uni?.cpu?.powerPlan?.name}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    GUID: {diag?.powerPlan?.guid || 'N/D'}
                  </div>
                </div>
              </div>

              {/* Uso actual por núcleo */}
              {perCoreList.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-400">Carga en vivo por hilo lógico:</div>
                  <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                    {perCoreList.slice(0, 24).map((val, idx) => (
                      <div key={idx} className="p-1.5 rounded-lg bg-obsidian-950 border border-slate-800 text-center">
                        <div className="text-[10px] text-slate-500">#{idx + 1}</div>
                        <div className="text-xs font-extrabold text-white">{typeof val === 'object' ? (val?.load ?? 0) : val}%</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Procesos que más consumen CPU */}
              {cpuTopProcs.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-400">Procesos con mayor uso de CPU:</div>
                  <div className="space-y-1">
                    {cpuTopProcs.slice(0, 4).map((p, idx) => (
                      <div key={p?.pid ?? idx} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-obsidian-950">
                        <span className="text-slate-200 font-semibold truncate">{p?.name || 'Proceso'} (PID {p?.pid ?? '-'})</span>
                        <span className="text-electric-400 font-bold">{p?.cpuPercent ?? 0}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* RAM + XMP / EXPO */}
            <div className="rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <MemoryStick className="w-5 h-5 text-neon-400" />
                  Memoria RAM y Estado XMP / EXPO
                </h2>
                <span className="text-xs font-bold text-neon-400">
                  {diag?.ram?.usagePercent ?? 0}% usado
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800">
                  <div className="text-slate-400">Total / Libre</div>
                  <div className="font-bold text-white mt-0.5">
                    {formatBytes(diag?.ram?.totalBytes || 0)}
                  </div>
                  <div className="text-emerald-400">{formatBytes(diag?.ram?.availableBytes || 0)} libres</div>
                </div>
                <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800">
                  <div className="text-slate-400">Velocidad Real</div>
                  <div className="font-bold text-white mt-0.5">
                    {xmp?.currentSpeedMHz ? `${xmp.currentSpeedMHz} MHz` : 'N/D'}
                  </div>
                  <div className="text-slate-400">Nominal: {xmp?.nominalSpeedMHz || '-'} MHz</div>
                </div>
                <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800">
                  <div className="text-slate-400">Estado XMP/EXPO</div>
                  <div className={`font-extrabold mt-0.5 ${xmp?.isSuboptimal ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {xmp?.isSuboptimal ? 'Debajo de XMP' : xmp?.xmpLikelyActive ? 'Activo / Óptimo' : 'Estándar'}
                  </div>
                  <div className="text-slate-400 truncate">{xmp?.brand || ''}</div>
                </div>
              </div>

              {/* Procesos con mayor RAM */}
              {ramTopProcs.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-400">Procesos con mayor consumo de RAM:</div>
                  <div className="space-y-1">
                    {ramTopProcs.slice(0, 4).map((p, idx) => (
                      <div key={p?.pid ?? idx} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-obsidian-950">
                        <span className="text-slate-200 font-semibold truncate">{p?.name || 'Proceso'}</span>
                        <span className="text-neon-400 font-bold">{p?.ramMB ?? 0} MB</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* C. GPU UNIVERSAL + D. DISCOS SMART/TRIM + F. RED */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* GPU */}
            <div
              className={`rounded-2xl bg-obsidian-900/95 border p-5 space-y-3 ${
                gpuVendor === 'NVIDIA'
                  ? 'border-emerald-500/40'
                  : gpuVendor === 'AMD'
                    ? 'border-rose-500/40'
                    : 'border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Monitor className="w-5 h-5 text-emerald-400" />
                  GPU ({gpuVendor})
                </h2>
                <button
                  type="button"
                  onClick={() => setGpuModalOpen(true)}
                  className="px-3 py-1 rounded-lg text-xs font-extrabold bg-obsidian-800 hover:bg-obsidian-700 text-white border border-slate-700 transition"
                >
                  Abrir GPU Tuner
                </button>
              </div>
              <div className="text-sm font-bold text-white">{uni?.gpu?.model || diag?.liveUsage?.gpu?.model}</div>
              <div className="space-y-1 text-xs text-slate-300">
                <div>Driver: <strong className="text-white">{uni?.gpu?.driverVersion || 'Detectado'}</strong></div>
                <div>VRAM: <strong className="text-white">{uni?.gpu?.vramUsedMB || 0} / {uni?.gpu?.vramTotalMB || 0} MB</strong></div>
                <div>Uso / Temp: <strong className="text-white">{uni?.gpu?.usagePercent ?? 0}% • {uni?.gpu?.tempC ?? 'N/D'} °C</strong></div>
                <div>Game Mode: <strong className="text-emerald-400">{uni?.windows?.gameModeEnabled ? 'Activo' : 'Inactivo'}</strong> • HAGS: <strong className="text-white">{uni?.windows?.hagsEnabled ? 'Activo' : 'Desactivado'}</strong></div>
                <div>Juegos en ventana (Flip): <strong className="text-emerald-400">{uni?.windows?.windowedOptEnabled ? 'Optimizado' : 'Estándar'}</strong></div>
              </div>
            </div>

            {/* DISCOS Y SMART */}
            <div className="rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <HardDrive className="w-5 h-5 text-electric-400" />
                  Discos, SMART y TRIM
                </h2>
                <span className="text-xs font-bold text-emerald-400">
                  TRIM {uni?.disks?.trimEnabled !== false ? 'Activo' : 'Inactivo'}
                </span>
              </div>

              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {diskDrives.map((d, idx) => (
                  <div key={d?.mount || idx} className="p-2.5 rounded-xl bg-obsidian-950 border border-slate-800 text-xs space-y-1">
                    <div className="flex items-center justify-between font-bold text-white">
                      <span>{d?.mount || 'Disco'} ({d?.mediaType || 'Unidad'})</span>
                      <span className={(d?.usePercent ?? 0) >= 85 ? 'text-rose-400' : 'text-emerald-400'}>
                        {formatBytes(d?.freeBytes || 0)} libres ({100 - (d?.usePercent ?? 0)}%)
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center justify-between">
                      <span className="truncate">{d?.model || 'Unidad local'}</span>
                      <span>SMART: {d?.healthStatus || 'OK'}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* RED Y DNS */}
            <div className="rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Wifi className="w-5 h-5 text-electric-400" />
                  Red, Latencia y DNS
                </h2>
                <span className="text-xs font-bold text-electric-400">
                  {uni?.network?.isWifi ? 'Wi-Fi' : 'Ethernet'}
                </span>
              </div>
              <div className="space-y-1 text-xs text-slate-300">
                <div>Adaptador: <strong className="text-white">{uni?.network?.adapterName}</strong> ({uni?.network?.linkSpeed})</div>
                <div>Ping / Jitter: <strong className="text-white">{uni?.network?.pingMs ?? 'N/D'} ms</strong> / <strong className="text-white">{uni?.network?.jitterMs ?? 0} ms</strong></div>
                <div>Pérdida de paquetes: <strong className="text-white">{uni?.network?.packetLossPercent ?? 0}%</strong></div>
                <div>DNS actual: <strong className="text-white">{dnsServersList.join(', ') || 'DHCP Automático'}</strong></div>
                <div>Ahorro de energía red: <strong className="text-white">{uni?.network?.adapterPowerSavingEnabled === false ? 'Desactivado (Óptimo)' : 'Estándar'}</strong></div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmDns({ open: true, preset: 'cloudflare' })}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-electric-500/15 hover:bg-electric-500/25 text-electric-400 border border-electric-500/35 transition"
                >
                  DNS Cloudflare (1.1.1.1)
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDns({ open: true, preset: 'dhcp' })}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 border border-slate-700 transition"
                >
                  Restaurar DHCP
                </button>
              </div>
            </div>
          </div>

          {/* E. WINDOWS: PROGRAMAS DE INICIO REVERSIBLES + SERVICIOS SEGUROS */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Programas de inicio (Activar / Desactivar) */}
            <div className="rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Power className="w-5 h-5 text-electric-400" />
                  Programas de Inicio ({startupItemsList.length})
                </h2>
                <span className="text-xs text-slate-400">Reactivá o desactivá cuando quieras</span>
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {startupItemsList.map((item, idx) => (
                  <div
                    key={item?.id || idx}
                    className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white truncate">{item.name}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                            item.impact === 'Alto'
                              ? 'bg-rose-500/20 text-rose-300'
                              : item.impact === 'Medio'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          Impacto {item.impact}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">{item.location}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleStartup(item, !item.enabled)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border transition shrink-0 ${
                        item.enabled
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/30'
                          : 'bg-obsidian-800 text-slate-300 border-slate-700 hover:bg-obsidian-700'
                      }`}
                    >
                      {item.enabled ? 'Activo' : 'Desactivado (Reactivar)'}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Servicios seguros y Windows Build / Tareas recomendadas */}
            <div className="rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Server className="w-5 h-5 text-neon-400" />
                  Windows ({uni?.windows?.caption} Build {uni?.windows?.buildNumber})
                </h2>
                <span className="text-xs text-slate-400">
                  Update pendiente: {uni?.windows?.pendingWindowsUpdate ? 'Sí' : 'No'}
                </span>
              </div>

              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {catalogServices.map((svc, idx) => (
                  <div
                    key={svc?.name || idx}
                    className="p-2.5 rounded-xl bg-obsidian-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{svc.simpleName}</div>
                      <div className="text-[11px] text-slate-400">
                        Modo: {svc.startMode} ({svc.state})
                      </div>
                    </div>
                    {svc.modifiedByApp && (
                      <button
                        type="button"
                        onClick={() => handleRevertService(svc.name)}
                        className="px-2.5 py-1 rounded-lg font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35 hover:bg-amber-500/25 transition flex items-center gap-1 shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restaurar
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Tareas programadas (solo recomendación) */}
              {scheduledTasksList.length > 0 && (
                <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 space-y-1">
                  <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Tareas programadas de terceros (solo recomendación, no se tocan solas):
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {scheduledTasksList.map((t) => (typeof t === 'string' ? t : t?.taskName || '')).filter(Boolean).join(', ')}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* G. VERIFICACIÓN DE LOS 3 ARCHIVOS DE PERSISTENCIA JSON */}
          {diag?.persistenceFiles && (
            <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-3">
              <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                Archivos de Persistencia y Restauración tras Reinicio
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                {Object.entries(diag.persistenceFiles)
                  .filter(([, meta]) => meta && typeof meta === 'object' && meta.path)
                  .map(([key, meta]) => (
                    <div key={key} className="p-3 rounded-xl bg-obsidian-950 border border-slate-800">
                      <div className="font-extrabold text-electric-400">{meta.fileName || key}</div>
                      <div className="text-slate-300 mt-0.5">
                        Estado: {meta.exists ? `En disco (${formatBytes(meta.sizeBytes || 0)})` : 'Listo para crearse'}
                      </div>
                      {meta.modifiedAt && (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Actualizado: {formatDateTime(meta.modifiedAt)}
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          )}
        </>
      )}

      <GpuTunerModal open={gpuModalOpen} onClose={() => setGpuModalOpen(false)} />

      <ConfirmModal
        open={confirmDns.open}
        title="Confirmar ajuste de servidores DNS"
        highlightBanner={
          confirmDns.preset === 'dhcp'
            ? 'Se restaurarán los DNS automáticos de tu proveedor de Internet (DHCP).'
            : 'Se configurarán los DNS rápidos Cloudflare (1.1.1.1 / 1.0.0.1) guardando respaldo previo.'
        }
        description="Requiere permisos de Administrador. Podés revertirlo en cualquier momento."
        confirmLabel="Confirmar cambio de DNS"
        onConfirm={handleConfirmDns}
        onCancel={() => setConfirmDns({ open: false, preset: 'cloudflare' })}
      />
    </section>
  );
}
