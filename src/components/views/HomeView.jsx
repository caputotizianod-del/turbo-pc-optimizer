import React, { useState } from 'react';
import {
  Zap,
  RefreshCw,
  RotateCcw,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  Wifi,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  BrainCircuit,
  ChevronDown,
  Gamepad2,
  ShieldCheck,
  Info,
} from 'lucide-react';
import { useApp, useTelemetry } from '../../context/AppContext';
import ConfirmModal from '../ConfirmModal';
import GpuTunerModal from '../GpuTunerModal';
import { formatBytes, formatDateTime } from '../../utils/formatters';

export default function HomeView() {
  const { telemetry } = useTelemetry();
  const {
    systemStatus,
    universalAnalysis,
    isAnalyzingUniversal,
    runUniversalAnalysis,
    isOptimizingAll,
    optimizeProgress,
    lastUniversalReport,
    runOptimizeAll,
    runRestoreAllChanges,
    setActiveTab,
    addToast,
  } = useApp();

  const [showXmpGuide, setShowXmpGuide] = useState(false);
  const [gpuModalOpen, setGpuModalOpen] = useState(false);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [confirmDnsOpen, setConfirmDnsOpen] = useState(false);
  const [verifyingRam, setVerifyingRam] = useState(false);

  const statusCode = systemStatus?.systemStatus || 'NECESITA_OPTIMIZAR';
  const score = systemStatus?.optimizationScore ?? 50;
  const ai = universalAnalysis?.aiDiagnosis || systemStatus?.aiDiagnosis || null;
  const xmp = universalAnalysis?.ram?.xmp || null;
  const gpuVendor = universalAnalysis?.gpu?.vendor || telemetry?.gpu?.vendor || 'GENERIC';

  const bottleneckText =
    ai?.bottleneckLabel ||
    systemStatus?.bottleneckLabel ||
    'Sin cuellos de botella críticos';

  const statusVisual =
    statusCode === 'OPTIMIZADO'
      ? {
          badge: '✅ SISTEMA OPTIMIZADO',
          border: 'border-emerald-500/45',
          bg: 'from-emerald-500/15 via-obsidian-900 to-obsidian-900',
          scoreColor: 'text-emerald-400',
          barColor: 'bg-emerald-500',
          icon: CheckCircle2,
        }
      : statusCode === 'CRITICO'
        ? {
            badge: '❌ OPTIMIZACIÓN CRÍTICA RECOMENDADA',
            border: 'border-rose-500/50',
            bg: 'from-rose-500/15 via-obsidian-900 to-obsidian-900',
            scoreColor: 'text-rose-400',
            barColor: 'bg-rose-500',
            icon: XCircle,
          }
        : {
            badge: '⚠️ NECESITA OPTIMIZAR',
            border: 'border-amber-500/45',
            bg: 'from-amber-500/15 via-obsidian-900 to-obsidian-900',
            scoreColor: 'text-amber-300',
            barColor: 'bg-amber-400',
            icon: AlertTriangle,
          };

  const handleVerifyRamSpeed = async (markForReboot = false) => {
    if (!window.turboApi?.verifyRamSpeedNow) return;
    setVerifyingRam(true);
    try {
      const res = await window.turboApi.verifyRamSpeedNow(markForReboot);
      await runUniversalAnalysis(true);
      if (res?.ok) {
        addToast({
          type: 'info',
          title: markForReboot ? 'Velocidad registrada para reinicio' : 'Velocidad real de RAM verificada',
          message: markForReboot
            ? `Guardamos ${res.currentSpeedMHz} MHz. Al volver de BIOS verificaremos automáticamente el cambio.`
            : `Tu RAM está funcionando actualmente a ${res.currentSpeedMHz} MHz reales.`,
        });
      }
    } finally {
      setVerifyingRam(false);
    }
  };

  const handleApplyAuthorizedDns = async () => {
    setConfirmDnsOpen(false);
    if (!window.turboApi?.applyExtremeDns) return;
    const res = await window.turboApi.applyExtremeDns('cloudflare');
    addToast({
      type: res?.ok ? 'success' : 'warning',
      title: res?.ok ? 'DNS rápidos aplicados' : 'No se pudo cambiar DNS',
      message: res?.message || '',
    });
    if (res?.ok) await runUniversalAnalysis(true);
  };

  const handleConfirmRestore = async () => {
    setConfirmRestoreOpen(false);
    await runRestoreAllChanges();
  };

  return (
    <section className="space-y-6">
      {/* =====================================================================
          1. HERO PRINCIPAL: ESTADO DEL SISTEMA + BOTÓN GIGANTE “OPTIMIZAR TODO”
         ===================================================================== */}
      <div
        className={`rounded-3xl bg-gradient-to-br ${statusVisual.bg} border ${statusVisual.border} p-6 lg:p-8 shadow-2xl space-y-6`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <span className="px-4 py-1.5 rounded-full bg-obsidian-950/90 border border-slate-700 text-sm font-extrabold tracking-wide text-white">
                {statusVisual.badge}
              </span>
              <span className="text-xs font-semibold text-slate-300 bg-obsidian-950/75 px-3 py-1.5 rounded-full border border-slate-800">
                Última optimización:{' '}
                <strong className="text-white">
                  {systemStatus?.lastOptimizationAt
                    ? formatDateTime(systemStatus.lastOptimizationAt)
                    : 'Todavía no ejecutada'}
                </strong>
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              TURBO PC — Optimizador Universal de Windows y Juegos
            </h1>

            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-200">
              <span className="font-bold text-electric-400">Cuello de botella detectado:</span>
              <span className="font-semibold text-white">{bottleneckText}</span>
            </div>

            {/* Lista de motivos reales */}
            <ul className="space-y-1.5 pt-1">
              {(systemStatus?.statusReasons || []).slice(0, 5).map((reason, idx) => (
                <li key={idx} className="text-sm text-slate-300 flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-electric-400 mt-2 shrink-0" />
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Medidor real 0 a 100 */}
          <div className="w-full lg:w-60 shrink-0 rounded-2xl bg-obsidian-950/90 border border-slate-800 p-5 text-center space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Puntaje de Salud Real
            </div>
            <div className={`text-5xl font-black ${statusVisual.scoreColor}`}>
              {score}
              <span className="text-lg text-slate-500 font-bold">/100</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-obsidian-800 overflow-hidden">
              <div
                className={`h-full ${statusVisual.barColor} transition-all duration-500`}
                style={{ width: `${Math.max(4, Math.min(100, score))}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400">
              Datos 100% reales • Sin FPS inventados
            </div>
          </div>
        </div>

        {/* Barra de progreso en vivo cuando corre OPTIMIZAR TODO */}
        {isOptimizingAll && (
          <div className="rounded-2xl bg-obsidian-950/95 border border-electric-500/40 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-sm font-bold">
              <span className="text-electric-400 flex items-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin" />
                {optimizeProgress.stage || 'Optimizando tu PC...'}
              </span>
              <span className="text-white">{optimizeProgress.percent || 0}%</span>
            </div>
            <div className="w-full h-3 rounded-full bg-obsidian-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-electric-500 to-neon-500 transition-all duration-300"
                style={{ width: `${Math.max(5, optimizeProgress.percent || 0)}%` }}
              />
            </div>
          </div>
        )}

        {/* BOTÓN GIGANTE PRINCIPAL “OPTIMIZAR TODO” + ACCIONES DE CONTROL */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
          <button
            type="button"
            disabled={isOptimizingAll}
            onClick={() => runOptimizeAll({ confirmFastDns: false })}
            className="flex-1 py-5 px-8 rounded-2xl text-lg sm:text-xl font-black tracking-wide text-white bg-gradient-to-r from-electric-600 via-electric-500 to-neon-600 hover:from-electric-500 hover:to-neon-500 disabled:opacity-60 shadow-turbo transition-all duration-200 flex items-center justify-center gap-3"
          >
            <Zap className="w-6 h-6 fill-current" aria-hidden="true" />
            {isOptimizingAll ? 'EJECUTANDO OPTIMIZACIÓN UNIVERSAL...' : 'OPTIMIZAR TODO'}
          </button>

          <button
            type="button"
            disabled={isAnalyzingUniversal || isOptimizingAll}
            onClick={() => runUniversalAnalysis(false)}
            className="py-5 px-5 rounded-2xl text-sm font-extrabold text-slate-100 bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 disabled:opacity-60 transition flex items-center justify-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 text-electric-400 ${isAnalyzingUniversal ? 'animate-spin' : ''}`} />
            VERIFICAR DE NUEVO
          </button>

          <button
            type="button"
            disabled={isOptimizingAll}
            onClick={() => setConfirmRestoreOpen(true)}
            className="py-5 px-5 rounded-2xl text-sm font-extrabold text-rose-200 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 disabled:opacity-60 transition flex items-center justify-center gap-2"
          >
            <RotateCcw className="w-4 h-4 text-rose-400" />
            RESTAURAR PC ORIGINAL
          </button>
        </div>
      </div>

      {/* =====================================================================
          2. ALERTA Y ASISTENTE XMP / EXPO (SOLO ASISTENTE, NUNCA TOCA BIOS)
         ===================================================================== */}
      {xmp && (xmp.isSuboptimal || xmp.postRebootVerification || showXmpGuide) && (
        <div
          className={`rounded-2xl border p-5 space-y-4 ${
            xmp.isSuboptimal
              ? 'bg-amber-500/10 border-amber-500/45'
              : 'bg-obsidian-900/95 border-electric-500/35'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <MemoryStick
                className={`w-6 h-6 shrink-0 mt-0.5 ${
                  xmp.isSuboptimal ? 'text-amber-400' : 'text-emerald-400'
                }`}
              />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-extrabold text-white">
                    {xmp.isSuboptimal ? `⚠️ ALERTA XMP / EXPO: ${xmp.alertTitle}` : xmp.alertTitle}
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-obsidian-950 border border-slate-700 text-slate-200">
                    Placa madre: {xmp.brand} {xmp.motherboardModel}
                  </span>
                </div>
                <p className="text-sm text-slate-200 mt-1">{xmp.alertMessage}</p>
                {xmp.postRebootVerification && (
                  <p className="text-xs font-bold text-emerald-300 mt-1.5">
                    {xmp.postRebootVerification.message}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowXmpGuide((v) => !v)}
                className="px-4 py-2 rounded-xl text-xs font-extrabold text-white bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 transition flex items-center gap-1.5"
              >
                {showXmpGuide ? 'Ocultar guía BIOS' : `Ver guía BIOS ${xmp.brand}`}
                <ChevronDown className={`w-4 h-4 transition-transform ${showXmpGuide ? 'rotate-180' : ''}`} />
              </button>
              <button
                type="button"
                disabled={verifyingRam}
                onClick={() => handleVerifyRamSpeed(true)}
                className="px-4 py-2 rounded-xl text-xs font-extrabold text-obsidian-950 bg-amber-400 hover:bg-amber-300 transition"
              >
                {verifyingRam ? 'Verificando...' : 'Guardar y verificar tras reinicio'}
              </button>
            </div>
          </div>

          {showXmpGuide && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80">
              <div className="p-4 rounded-xl bg-obsidian-950/90 border border-slate-800 space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-electric-400">
                  Cómo activar {xmp.profileTechName} Perfil 1 (Tecla BIOS: {xmp.biosKey})
                </h3>
                <ol className="space-y-1.5 text-xs text-slate-200 list-decimal list-inside">
                  {(xmp.guideSteps || []).map((st, i) => (
                    <li key={i} className="leading-relaxed">{st}</li>
                  ))}
                </ol>
              </div>
              <div className="p-4 rounded-xl bg-obsidian-950/90 border border-slate-800 space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                  ¿Qué hacer si la PC no arranca después de activar XMP/EXPO?
                </h3>
                <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
                  {(xmp.recoveryStepsIfNoBoot || []).map((st, i) => (
                    <li key={i} className="leading-relaxed">{st}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          3. RESUMEN EN VIVO DE HARDWARE UNIVERSAL (CPU, RAM, GPU, DISCO, RED)
         ===================================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="p-4 rounded-2xl bg-obsidian-900/90 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
            <span>CPU</span>
            <Cpu className="w-4 h-4 text-electric-400" />
          </div>
          <div className="text-xl font-extrabold text-white">
            {telemetry?.cpu?.percent ?? universalAnalysis?.cpu?.usagePercent ?? 0}%
          </div>
          <div className="text-xs text-slate-400 truncate" title={universalAnalysis?.cpu?.model}>
            {universalAnalysis?.cpu?.model || telemetry?.cpu?.brand || 'Procesador'}
          </div>
          <div className="text-[11px] text-electric-400 font-semibold truncate">
            Plan: {universalAnalysis?.cpu?.powerPlan?.name || 'Activo'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-obsidian-900/90 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
            <span>Memoria RAM</span>
            <MemoryStick className="w-4 h-4 text-neon-400" />
          </div>
          <div className="text-xl font-extrabold text-white">
            {telemetry?.ram?.percent ?? universalAnalysis?.ram?.usagePercent ?? 0}%
          </div>
          <div className="text-xs text-slate-400">
            Libre: {formatBytes(telemetry?.ram?.freeBytes ?? universalAnalysis?.ram?.freeBytes ?? 0)}
          </div>
          <button
            type="button"
            onClick={() => setShowXmpGuide((v) => !v)}
            className="text-[11px] text-neon-400 hover:underline font-semibold text-left"
          >
            {xmp?.currentSpeedMHz ? `${xmp.currentSpeedMHz} MHz reales (Asistente XMP)` : 'Ver Asistente XMP/EXPO'}
          </button>
        </div>

        <div
          className={`p-4 rounded-2xl bg-obsidian-900/90 border space-y-1 ${
            gpuVendor === 'NVIDIA'
              ? 'border-emerald-500/35'
              : gpuVendor === 'AMD'
                ? 'border-rose-500/35'
                : 'border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
            <span>GPU ({gpuVendor})</span>
            <Monitor
              className={`w-4 h-4 ${
                gpuVendor === 'NVIDIA'
                  ? 'text-emerald-400'
                  : gpuVendor === 'AMD'
                    ? 'text-rose-400'
                    : 'text-electric-400'
              }`}
            />
          </div>
          <div className="text-xl font-extrabold text-white">
            {telemetry?.gpu?.percent ?? universalAnalysis?.gpu?.usagePercent ?? 0}%
            {telemetry?.gpu?.tempC !== null && telemetry?.gpu?.tempC !== undefined && (
              <span className="text-xs font-bold text-slate-400 ml-2">{telemetry.gpu.tempC} °C</span>
            )}
          </div>
          <div className="text-xs text-slate-400 truncate" title={universalAnalysis?.gpu?.model}>
            {universalAnalysis?.gpu?.model || telemetry?.gpu?.model || 'Placa Gráfica'}
          </div>
          <button
            type="button"
            onClick={() => setGpuModalOpen(true)}
            className={`text-[11px] font-extrabold hover:underline text-left ${
              gpuVendor === 'NVIDIA'
                ? 'text-emerald-400'
                : gpuVendor === 'AMD'
                  ? 'text-rose-400'
                  : 'text-electric-400'
            }`}
          >
            Abrir GPU Tuner →
          </button>
        </div>

        <div className="p-4 rounded-2xl bg-obsidian-900/90 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
            <span>Almacenamiento</span>
            <HardDrive className="w-4 h-4 text-electric-400" />
          </div>
          <div className="text-xl font-extrabold text-white">
            {universalAnalysis?.disks?.drives?.[0]
              ? `${100 - universalAnalysis.disks.drives[0].usePercent}% libre`
              : `${100 - (telemetry?.disk?.percent || 0)}% libre`}
          </div>
          <div className="text-xs text-slate-400 truncate">
            {universalAnalysis?.disks?.drives?.[0]?.mediaType || 'Unidad Principal'} • TRIM{' '}
            {universalAnalysis?.disks?.trimEnabled !== false ? 'Activo' : 'Inactivo'}
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('trash')}
            className="text-[11px] text-electric-400 hover:underline font-semibold text-left"
          >
            Temporales: {formatBytes(universalAnalysis?.disks?.tempRecoverableBytes || 0)}
          </button>
        </div>

        <div className="p-4 rounded-2xl bg-obsidian-900/90 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
            <span>Red Activa</span>
            <Wifi className="w-4 h-4 text-electric-400" />
          </div>
          <div className="text-xl font-extrabold text-white">
            {universalAnalysis?.network?.pingMs !== null && universalAnalysis?.network?.pingMs !== undefined
              ? `${universalAnalysis.network.pingMs} ms`
              : 'Activa'}
          </div>
          <div className="text-xs text-slate-400 truncate">
            {universalAnalysis?.network?.connectionType || 'Ethernet / Wi-Fi'}
          </div>
          <button
            type="button"
            onClick={() => setConfirmDnsOpen(true)}
            className="text-[11px] text-electric-400 hover:underline font-semibold text-left"
          >
            Configurar DNS rápidos (con permiso)
          </button>
        </div>
      </div>

      {/* =====================================================================
          4. IA DIAGNÓSTICO Y EXPLICACIONES HONESTAS (INTEGRADA EN DASHBOARD)
         ===================================================================== */}
      {ai && (
        <div className="rounded-2xl bg-obsidian-900/95 border border-slate-800 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <BrainCircuit className="w-6 h-6 text-neon-400" />
              <div>
                <h2 className="text-base font-extrabold text-white">
                  IA de Diagnóstico Real y Explicación Honesta
                </h2>
                <p className="text-xs text-slate-400">{ai.honestNote}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('games')}
              className="px-3.5 py-2 rounded-xl text-xs font-extrabold text-white bg-obsidian-800 hover:bg-obsidian-700 border border-slate-700 transition flex items-center gap-1.5"
            >
              <Gamepad2 className="w-4 h-4 text-electric-400" />
              Ver Mis Juegos ({(universalAnalysis?.games || []).filter((g) => g.installed).length})
            </button>
          </div>

          <div className="p-4 rounded-xl bg-obsidian-950/90 border border-neon-500/30 text-sm text-slate-100 leading-relaxed">
            <strong className="text-neon-400">Resumen del sistema: </strong>
            {ai.summary}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(ai.insights || []).map((ins, i) => (
              <div
                key={i}
                className="p-4 rounded-xl bg-obsidian-950/80 border border-slate-800 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1">
                  <span className="inline-block px-2 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider bg-electric-500/15 text-electric-400 border border-electric-500/30">
                    {ins.domain}
                  </span>
                  <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">{ins.text}</p>
                </div>
                <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5 pt-1 border-t border-slate-800/70">
                  <Info className="w-3.5 h-3.5 text-electric-400 shrink-0" />
                  <span>{ins.fpsImpact}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* =====================================================================
          5. INFORME FINAL DE “OPTIMIZAR TODO” (QUÉ HIZO, QUÉ OMITIÓ Y POR QUÉ)
         ===================================================================== */}
      {lastUniversalReport && (
        <div className="rounded-2xl bg-obsidian-900/95 border border-electric-500/40 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-extrabold text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              Informe Final de Optimización ({formatDateTime(lastUniversalReport.completedAt)})
            </h2>
            <span className="text-xs font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/35 px-3 py-1 rounded-full">
              100% Reversible desde “RESTAURAR PC ORIGINAL”
            </span>
          </div>

          {/* Métricas reales medidas */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800">
              <div className="text-xs text-slate-400">Espacio liberado real</div>
              <div className="text-lg font-extrabold text-emerald-400 mt-0.5">
                {formatBytes(lastUniversalReport.spaceFreedBytes || 0)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800">
              <div className="text-xs text-slate-400">RAM liberada real</div>
              <div className="text-lg font-extrabold text-electric-400 mt-0.5">
                {formatBytes(lastUniversalReport.ramFreedBytes || 0)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800">
              <div className="text-xs text-slate-400">Procesos optimizados</div>
              <div className="text-lg font-extrabold text-white mt-0.5">
                {lastUniversalReport.processesOptimized || 0}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800">
              <div className="text-xs text-slate-400">Inicios desactivados</div>
              <div className="text-lg font-extrabold text-white mt-0.5">
                {lastUniversalReport.startupsDisabled || 0}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800">
              <div className="text-xs text-slate-400">Juegos optimizados</div>
              <div className="text-lg font-extrabold text-neon-400 mt-0.5">
                {lastUniversalReport.gamesOptimizedCount || 0}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Lo que se aplicó */}
            <div className="p-4 rounded-xl bg-obsidian-950/90 border border-slate-800 space-y-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-emerald-400">
                Lo que se optimizó ({(lastUniversalReport.appliedActions || []).length})
              </h3>
              <ul className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {(lastUniversalReport.appliedActions || []).map((act, idx) => (
                  <li key={idx} className="text-xs text-slate-200 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-white">{act.stage}:</strong> {act.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Lo que se omitió y por qué */}
            <div className="p-4 rounded-xl bg-obsidian-950/90 border border-slate-800 space-y-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                Lo que se omitió por seguridad y por qué ({(lastUniversalReport.omittedActions || []).length})
              </h3>
              {(lastUniversalReport.omittedActions || []).length === 0 ? (
                <p className="text-xs text-slate-400">No fue necesario omitir ninguna etapa.</p>
              ) : (
                <ul className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {(lastUniversalReport.omittedActions || []).map((om, idx) => (
                    <li key={idx} className="text-xs text-slate-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        <strong className="text-white">{om.stage}:</strong> {om.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modales de confirmación y GPU Tuner */}
      <GpuTunerModal open={gpuModalOpen} onClose={() => setGpuModalOpen(false)} />

      <ConfirmModal
        open={confirmRestoreOpen}
        title="¿Restaurar PC Original?"
        highlightBanner="Se revertirán todos los ajustes de energía, efectos visuales, programas de inicio, servicios, privacidad, red y perfiles de juegos a su estado original."
        description="Tus archivos personales y partidas guardadas jamás se tocan."
        confirmLabel="Sí, restaurar PC original"
        onConfirm={handleConfirmRestore}
        onCancel={() => setConfirmRestoreOpen(false)}
      />

      <ConfirmModal
        open={confirmDnsOpen}
        title="¿Aplicar DNS rápidos Cloudflare (1.1.1.1)?"
        highlightBanner="TURBO PC nunca cambia tu red sin permiso. Tus DNS actuales se respaldarán en backup_pre_extremo.json para poder restaurarlos cuando quieras."
        description="Los DNS rápidos aceleran la resolución de servidores de juegos y descargas. Requiere permisos de Administrador."
        confirmLabel="Autorizar y aplicar DNS 1.1.1.1"
        onConfirm={handleApplyAuthorizedDns}
        onCancel={() => setConfirmDnsOpen(false)}
      />
    </section>
  );
}
