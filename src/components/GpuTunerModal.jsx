import React, { useState, useEffect, useCallback } from 'react';
import {
  Monitor,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Download,
  Sliders,
  X,
  CheckCircle2,
  FolderSearch,
} from 'lucide-react';
import ConfirmModal from './ConfirmModal';
import { useApp } from '../context/AppContext';

export default function GpuTunerModal({ open, onClose }) {
  const { addToast } = useApp();
  const [gpu, setGpu] = useState(null);
  const [installers, setInstallers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [confirmCleanInstall, setConfirmCleanInstall] = useState({
    open: false,
    installerPath: null,
  });

  const loadGpuStatus = useCallback(async () => {
    if (!window.turboApi?.getUniversalGpuStatus) return;
    setLoading(true);
    try {
      const data = await window.turboApi.getUniversalGpuStatus();
      if (data && !data.error) {
        setGpu(data);
        if (window.turboApi.findDownloadedDriverInstallers) {
          const found = await window.turboApi.findDownloadedDriverInstallers(data.vendor);
          if (Array.isArray(found)) setInstallers(found);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) loadGpuStatus();
  }, [open, loadGpuStatus]);

  if (!open) return null;

  const vendor = gpu?.vendor || 'GENERIC';
  const accentBorder =
    vendor === 'NVIDIA'
      ? 'border-emerald-500/45'
      : vendor === 'AMD'
        ? 'border-rose-500/45'
        : 'border-electric-500/45';
  const accentBadge =
    vendor === 'NVIDIA'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
      : vendor === 'AMD'
        ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
        : 'bg-electric-500/20 text-electric-400 border-electric-500/40';
  const accentBtn =
    vendor === 'NVIDIA'
      ? 'bg-emerald-600 hover:bg-emerald-500'
      : vendor === 'AMD'
        ? 'bg-rose-600 hover:bg-rose-500'
        : 'bg-electric-600 hover:bg-electric-500';

  const handleOpenPanel = async () => {
    if (!window.turboApi?.openVendorGpuPanel) return;
    const res = await window.turboApi.openVendorGpuPanel(vendor);
    addToast({
      type: 'info',
      title: 'Abriendo panel gráfico',
      message: res?.message || 'Aplicá los pasos recomendados del asistente.',
    });
  };

  const handleOpenOfficialDownload = async () => {
    if (!gpu?.officialDownloadUrl || !window.turboApi?.openGpuDriverPage) return;
    await window.turboApi.openGpuDriverPage(gpu.officialDownloadUrl);
    addToast({
      type: 'info',
      title: `Sitio oficial ${vendor} abierto`,
      message: 'Descargá el último paquete oficial WHQL y luego podés iniciar la instalación limpia verificada aquí.',
    });
  };

  const handlePickInstaller = async () => {
    if (!window.turboApi?.pickDriverInstaller) return;
    const res = await window.turboApi.pickDriverInstaller();
    if (res?.ok && res.installerPath) {
      setConfirmCleanInstall({ open: true, installerPath: res.installerPath });
    }
  };

  const handleConfirmLaunchInstaller = async () => {
    const targetPath = confirmCleanInstall.installerPath;
    setConfirmCleanInstall({ open: false, installerPath: null });
    if (!targetPath || !window.turboApi?.launchVerifiedDriverInstaller) return;

    const res = await window.turboApi.launchVerifiedDriverInstaller(targetPath, true);
    addToast({
      type: res?.ok ? 'success' : 'error',
      title: res?.ok ? 'Instalador oficial verificado iniciado' : 'Instalador bloqueado por seguridad',
      message: res?.message || '',
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div
        className={`w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-obsidian-900 border ${accentBorder} shadow-2xl overflow-hidden`}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-obsidian-950/70">
          <div className="flex items-center gap-3">
            <Monitor className="w-6 h-6 text-white" aria-hidden="true" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-extrabold text-white">GPU Tuner Universal</h2>
                <span className={`px-2.5 py-0.5 text-xs font-extrabold rounded-full border ${accentBadge}`}>
                  {vendor}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Sin overclock automático, sin tocar voltajes, curvas de fan ni BIOS. Solo ajustes seguros y oficiales.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar GPU Tuner"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-obsidian-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {loading && !gpu ? (
            <div className="py-12 text-center text-sm text-slate-400">
              Consultando sensores reales de la placa de video...
            </div>
          ) : (
            <>
              {/* Métricas reales de GPU */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-obsidian-950/90 border border-slate-800">
                  <div className="text-xs text-slate-400">Placa detectada</div>
                  <div className="text-sm font-extrabold text-white mt-0.5 truncate" title={gpu?.model}>
                    {gpu?.model || 'GPU Principal'}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-obsidian-950/90 border border-slate-800">
                  <div className="text-xs text-slate-400">Driver actual</div>
                  <div className="text-sm font-extrabold text-white mt-0.5">
                    {gpu?.driverVersion || 'WDDM'}
                  </div>
                  {gpu?.driverAgeDays !== null && gpu?.driverAgeDays !== undefined && (
                    <div className="text-[11px] text-slate-400">Hace {gpu.driverAgeDays} días</div>
                  )}
                </div>
                <div className="p-3.5 rounded-xl bg-obsidian-950/90 border border-slate-800">
                  <div className="text-xs text-slate-400">VRAM Usada / Total</div>
                  <div className="text-sm font-extrabold text-white mt-0.5">
                    {gpu?.vramUsedMB || 0} / {gpu?.vramTotalMB || 0} MB
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-obsidian-950/90 border border-slate-800">
                  <div className="text-xs text-slate-400">Uso y Temperatura</div>
                  <div className="text-sm font-extrabold text-white mt-0.5">
                    {gpu?.usagePercent ?? 0}% • {gpu?.tempC !== null && gpu?.tempC !== undefined ? `${gpu.tempC} °C` : 'N/D'}
                  </div>
                  {gpu?.graphicsClockMHz && (
                    <div className="text-[11px] text-slate-400">{gpu.graphicsClockMHz} MHz Core</div>
                  )}
                </div>
              </div>

              {/* Estado del driver + Descarga oficial e instalación limpia verificada */}
              <div
                className={`p-4 rounded-xl border ${
                  gpu?.driverOutdated
                    ? 'bg-amber-500/10 border-amber-500/40'
                    : 'bg-obsidian-950/80 border-slate-800'
                } space-y-3`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    {gpu?.driverOutdated ? (
                      <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className="text-sm font-bold text-white">
                        {gpu?.driverOutdated
                          ? `Driver desactualizado (${gpu.driverAgeDays} días de antigüedad)`
                          : 'Driver gráfico verificado'}
                      </div>
                      <p className="text-xs text-slate-300 mt-0.5">
                        Podés abrir la descarga oficial del fabricante o ejecutar un instalador descargado con firma digital oficial verificada e instalación limpia.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenOfficialDownload}
                      className={`px-3.5 py-2 rounded-xl text-xs font-extrabold text-white ${accentBtn} transition flex items-center gap-1.5`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      Descargar Driver Oficial
                    </button>
                    <button
                      type="button"
                      onClick={handlePickInstaller}
                      className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-200 bg-obsidian-800 hover:bg-obsidian-700 border border-slate-700 transition flex items-center gap-1.5"
                    >
                      <FolderSearch className="w-3.5 h-3.5" />
                      Abrir Instalador Limpio (.exe)
                    </button>
                  </div>
                </div>

                {installers.length > 0 && (
                  <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                    <div className="text-xs font-bold text-slate-300">
                      Instaladores detectados en tu carpeta Descargas:
                    </div>
                    {installers.map((inst) => (
                      <div
                        key={inst.path}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-obsidian-900 border border-slate-800 text-xs"
                      >
                        <span className="text-slate-200 font-semibold truncate">{inst.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmCleanInstall({ open: true, installerPath: inst.path })
                          }
                          className="px-3 py-1 rounded-lg font-bold bg-electric-500/20 hover:bg-electric-500/30 text-electric-400 border border-electric-500/35 transition shrink-0"
                        >
                          Instalación Limpia
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Asistente paso a paso del Panel NVIDIA / AMD Adrenalin / Intel */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-electric-400" />
                    Ajustes recomendados para tu panel {vendor}
                  </h3>
                  <button
                    type="button"
                    onClick={handleOpenPanel}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-obsidian-800 hover:bg-obsidian-700 border border-slate-700 transition flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-electric-400" />
                    Abrir Panel {vendor}
                  </button>
                </div>

                <div className="space-y-2">
                  {(gpu?.panelGuide || []).map((item, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl bg-obsidian-950/90 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <div className="text-sm font-bold text-white flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          {item.setting}
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5 pl-6">{item.reason}</p>
                      </div>
                      <span className={`self-start sm:self-center px-3 py-1 rounded-lg text-xs font-extrabold border shrink-0 ${accentBadge}`}>
                        {item.recommendedValue}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <ConfirmModal
          open={confirmCleanInstall.open}
          title="¿Iniciar instalador oficial con instalación limpia?"
          highlightBanner="TURBO PC verificará la firma digital oficial (NVIDIA, AMD o Intel) antes de abrir el instalador."
          description={`Archivo seleccionado: ${confirmCleanInstall.installerPath || ''}. Recordá marcar la casilla "Instalación correcta / limpia" en el asistente oficial para renovar perfiles sin residuos.`}
          confirmLabel="Verificar firma y abrir instalador"
          onConfirm={handleConfirmLaunchInstaller}
          onCancel={() => setConfirmCleanInstall({ open: false, installerPath: null })}
        />
      </div>
    </div>
  );
}
