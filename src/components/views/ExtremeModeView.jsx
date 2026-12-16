import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Flame,
  Zap,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Monitor,
  Wifi,
  HardDrive,
  Server,
  Rocket,
  ExternalLink,
  RefreshCw,
  Crosshair,
  Sliders,
  BatteryCharging,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import ConfirmModal from '../ConfirmModal';
import { formatBytes, formatDateTime, getRiskBadgeStyle } from '../../utils/formatters';

const PROFILES = [
  {
    id: 'EQUILIBRADO',
    name: 'Equilibrado',
    badge: 'SUAVE',
    desc: 'Limpia temporales, cachés y libera RAM inactiva sin alterar efectos visuales ni servicios de Windows.',
    targetScore: '70%',
  },
  {
    id: 'GAMING',
    name: 'Gaming',
    badge: 'COMPETITIVO',
    desc: 'Activa Alto Rendimiento, Game Mode, Juegos en Ventana, cierra procesos pesados y desactiva inicios de impacto Alto.',
    targetScore: '85%',
  },
  {
    id: 'EXTREMO_100',
    name: 'EXTREMO 100%',
    badge: 'PC VOLADA',
    desc: 'Desbloquea Ultimate Performance (CPU 100%, sin ahorro USB/PCIe/Red), efectos visuales mínimos, Servicios Gaming Extremo y prioridad total.',
    targetScore: '100%',
  },
];

export default function ExtremeModeView() {
  const {
    telemetry,
    isAdmin,
    requestAdminElevation,
    setActiveTab,
    addToast,
    refreshGlobalMeta,
    refreshTelemetry,
  } = useApp();

  const [subTab, setSubTab] = useState('overview'); // 'overview' | 'services' | 'gpu' | 'network' | 'ledger'
  const [loading, setLoading] = useState(true);
  const [runningAction, setRunningAction] = useState(false);
  const [progress, setProgress] = useState({ percent: 0, stage: '' });
  const [testingPing, setTestingPing] = useState(false);

  const [statusData, setStatusData] = useState(null);
  const [selectedProfile, setSelectedProfile] = useState('EXTREMO_100');
  const [selectedGameId, setSelectedGameId] = useState('');

  // Opciones configurables y transparentes
  const [opts, setOpts] = useState({
    submodeTotal: false,
    closeBrowsers: false,
    allowCloseDiscord: false,
    disableHighMedStartups: true,
    optimizeGamingServices: true,
    disableSearchIndexing: false,
  });

  // Filtros en pestañas internas
  const [optStateFilter, setOptStateFilter] = useState('all'); // 'all' | 'enabled' | 'disabled'
  const [serviceFilter, setServiceFilter] = useState('all'); // 'all' | 'running' | 'stopped'
  const [ledgerCatFilter, setLedgerCatFilter] = useState('ALL');

  const [confirmRestoreModal, setConfirmRestoreModal] = useState(false);
  const [confirmDnsModal, setConfirmDnsModal] = useState({ open: false, preset: null, label: '' });

  const loadExtremeStatus = useCallback(async () => {
    if (!window.turboApi) return;
    setLoading(true);
    const res = await window.turboApi.getExtremeStatus();
    if (res && !res.error) {
      setStatusData(res);
      if (res.state?.activeProfile) {
        setSelectedProfile(res.state.activeProfile);
      }
      if (res.games?.length > 0 && !selectedGameId) {
        setSelectedGameId(res.games[0].id);
      }
    }
    setLoading(false);
  }, [selectedGameId]);

  useEffect(() => {
    loadExtremeStatus();
  }, [loadExtremeStatus]);

  useEffect(() => {
    if (!window.turboApi?.onExtremeProgress) return undefined;
    const unsub = window.turboApi.onExtremeProgress((p) => setProgress(p));
    return () => unsub();
  }, []);

  const selectedGame = useMemo(() => {
    const list = statusData?.games || [];
    return list.find((g) => g.id === selectedGameId) || list[0] || null;
  }, [statusData, selectedGameId]);

  const handleActivateExtreme = async () => {
    if (runningAction) return;
    setRunningAction(true);
    setProgress({ percent: 2, stage: 'Preparando configuración experta de Windows...' });

    const res = await window.turboApi.activateExtremeMode({
      profile: selectedProfile,
      ...opts,
      selectedGame,
    });

    await Promise.all([loadExtremeStatus(), refreshGlobalMeta(), refreshTelemetry()]);
    setRunningAction(false);

    if (res && res.ok) {
      addToast({
        type: 'success',
        title: `¡${selectedProfile === 'EXTREMO_100' ? 'MODO EXTREMO 100% — PC VOLADA' : `Perfil ${selectedProfile}`} Activado!`,
        message: `Se aplicaron ${res.summary.optimizationsApplied} optimizaciones, liberaste ${formatBytes(
          res.summary.diskFreedBytes
        )} y cerraste ${res.summary.closedProcessesCount} procesos.`,
        duration: 7000,
      });
    } else {
      addToast({
        type: 'error',
        title: 'No se pudo completar la operación',
        message: res?.message || 'Revisá los permisos e intentá nuevamente.',
      });
    }
  };

  const handleRestoreOriginalPc = async () => {
    setConfirmRestoreModal(false);
    if (runningAction) return;
    setRunningAction(true);
    setProgress({ percent: 5, stage: 'Restaurando todos los valores originales de tu PC...' });

    const res = await window.turboApi.restoreOriginalPc();
    await Promise.all([loadExtremeStatus(), refreshGlobalMeta(), refreshTelemetry()]);
    setRunningAction(false);

    addToast({
      type: 'success',
      title: '¡PC Original Restaurada!',
      message: res?.message || 'Se revirtieron energía, efectos, servicios, inicio, red y GPU.',
      duration: 6500,
    });
  };

  const handleRevertService = async (serviceName) => {
    const res = await window.turboApi.revertExtremeService(serviceName);
    if (res?.ok) {
      await loadExtremeStatus();
      addToast({ type: 'success', title: 'Servicio revertido', message: res.message });
    } else {
      addToast({
        type: 'warning',
        title: 'Permiso requerido',
        message: res?.message || 'Elevá a Administrador para gestionar servicios.',
      });
    }
  };

  const handleToggleHags = async (enable) => {
    const res = await window.turboApi.setExtremeHags(enable);
    if (res?.ok) {
      await loadExtremeStatus();
      addToast({ type: 'success', title: 'Configuración GPU actualizada', message: res.message });
    } else {
      addToast({
        type: 'warning',
        title: 'Aviso HAGS',
        message: res?.message || 'Requiere permisos de Administrador.',
      });
    }
  };

  const handleRetestPing = async () => {
    setTestingPing(true);
    const net = await window.turboApi.testExtremeNetwork();
    if (net && !net.error) {
      setStatusData((prev) => (prev ? { ...prev, network: net } : prev));
    }
    setTestingPing(false);
  };

  const executeDnsChange = async () => {
    const { preset } = confirmDnsModal;
    setConfirmDnsModal({ open: false, preset: null, label: '' });
    if (!preset) return;

    const res = await window.turboApi.applyExtremeDns(preset);
    if (res?.ok) {
      await loadExtremeStatus();
      addToast({ type: 'success', title: 'DNS actualizados', message: res.message });
    } else {
      addToast({
        type: 'warning',
        title: 'No se cambiaron los DNS',
        message: res?.message || 'Activá el modo Administrador arriba a la derecha.',
      });
    }
  };

  const optScore = statusData?.state?.optimizationScore ?? 45;
  const isExtremeActive = Boolean(statusData?.state?.active);
  const lastSummary = statusData?.state?.lastSummary;

  const circumference = 2 * Math.PI * 54;
  const dashOffset = circumference - (optScore / 100) * circumference;

  const optionItems = [
    {
      key: 'submodeTotal',
      label: 'Submodo «EXTREMO TOTAL» (Desactivar también Widgets Win11 y fondos animados)',
      desc: 'Lleva el consumo de escritorio al mínimo absoluto manteniendo fuentes nítidas y miniaturas.',
    },
    {
      key: 'disableHighMedStartups',
      label: 'Desactivar automáticamente inicios de Impacto Alto y Medio no esenciales',
      desc: 'Respeta siempre Windows Security, antivirus, audio, red y software de mouse/teclado.',
    },
    {
      key: 'optimizeGamingServices',
      label: 'Activar perfil «Servicios Gaming Extremo» (Impresión, Fax, Mapas, WER, Telemetría, SysMain)',
      desc: 'Pone en Manual servicios innecesarios para jugar (requiere Modo Admin; reversible 1 clic).',
    },
    {
      key: 'disableSearchIndexing',
      label: 'Pausar también Indexación de Búsqueda (WSearch) durante el modo extremo (Opcional)',
      desc: 'Elimina lecturas de disco en segundo plano mientras jugás.',
    },
    {
      key: 'closeBrowsers',
      label: 'Cerrar navegadores abiertos (Chrome, Edge, Brave, Firefox) al activar',
      desc: 'Si lo dejás desactivado, solo se reduce su prioridad de CPU sin cerrar tus pestañas.',
    },
    {
      key: 'allowCloseDiscord',
      label: 'Autorizar cierre de Discord al activar Modo Extremo (Opcional)',
      desc: 'Desactivado por defecto para no cortar tu llamada de voz.',
    },
  ];

  const filteredOptionItems = optionItems.filter((item) => {
    if (optStateFilter === 'enabled') return Boolean(opts[item.key]);
    if (optStateFilter === 'disabled') return !opts[item.key];
    return true;
  });

  const filteredServices = (statusData?.services || []).filter((s) => {
    if (serviceFilter === 'running') return s.running;
    if (serviceFilter === 'stopped') return !s.running;
    return true;
  });

  const filteredLedger = (statusData?.ledger || []).filter(
    (entry) => ledgerCatFilter === 'ALL' || entry.category === ledgerCatFilter
  );

  return (
    <section className="space-y-6">
      {/* ================================================================= */}
      {/* CABECERA HERO: INTERRUPTOR GIGANTE + MEDIDOR 0-100% + RESTAURAR   */}
      {/* ================================================================= */}
      <div className="rounded-3xl bg-gradient-to-br from-obsidian-900 via-obsidian-850 to-neon-600/25 border border-neon-500/45 p-6 shadow-neon relative overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Columna izquierda: Título, descripción y selector de los 3 perfiles */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wider bg-neon-500/20 text-neon-300 border border-neon-500/40">
                <Flame className="w-3.5 h-3.5 text-electric-400" />
                Configuración Técnica Experta Win 10 / 11
              </span>
              {isExtremeActive && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  ACTIVO: {statusData.state.activeProfile}
                </span>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              MODO EXTREMO 100% —{' '}
              <span className="bg-gradient-to-r from-electric-400 via-neon-400 to-fuchsia-400 bg-clip-text text-transparent">
                PC VOLADA
              </span>
            </h1>

            <p className="text-sm text-slate-300 leading-relaxed">
              Optimiza energía oculta <em>Ultimate Performance</em>, CPU al 100%, efectos visuales
              mínimos, procesos, inicio, servicios gaming, GPU y latencia de red con respaldo previo
              completo para restaurar tu PC original cuando quieras.
            </p>

            {/* Los 3 Perfiles de Optimización */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              {PROFILES.map((p) => {
                const active = selectedProfile === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedProfile(p.id)}
                    className={`p-3 rounded-2xl text-left border transition-all ${
                      active
                        ? 'bg-gradient-to-br from-electric-500/20 to-neon-500/25 border-electric-400 shadow-electric'
                        : 'bg-obsidian-950/80 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-extrabold text-white">{p.name}</span>
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-neon-500/25 text-neon-300">
                        {p.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{p.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Columna derecha: Medidor 0-100% + Interruptor Gigante + Botón RESTAURAR PC ORIGINAL */}
          <div className="lg:col-span-5 flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center justify-around gap-5 bg-obsidian-950/75 border border-slate-800/90 rounded-2xl p-5">
            {/* Medidor Circular Nivel de Optimización 0 a 100% */}
            <div className="flex flex-col items-center">
              <div className="relative w-32 h-32 flex items-center justify-center">
                <svg className="w-full h-full -rotate-90" viewBox="0 0 124 124">
                  <circle
                    cx="62"
                    cy="62"
                    r="54"
                    stroke="#131b2e"
                    strokeWidth="10"
                    fill="transparent"
                  />
                  <circle
                    cx="62"
                    cy="62"
                    r="54"
                    stroke="url(#extremeGrad)"
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                    fill="transparent"
                    className="transition-all duration-700"
                  />
                  <defs>
                    <linearGradient id="extremeGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#00d4ff" />
                      <stop offset="100%" stopColor="#a855f7" />
                    </linearGradient>
                  </defs>
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-3xl font-black text-white">{optScore}%</span>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-electric-400">
                    Optimización
                  </span>
                </div>
              </div>
              <span className="text-xs font-bold text-slate-400 mt-1">
                Nivel Actual del Sistema
              </span>
            </div>

            {/* Interruptor Maestro Gigante + Botón Restaurar PC Original */}
            <div className="flex flex-col gap-3 w-full sm:w-auto flex-1">
              <button
                type="button"
                disabled={runningAction}
                onClick={handleActivateExtreme}
                className="w-full py-4 px-5 rounded-2xl font-black text-sm tracking-wide text-white bg-gradient-to-r from-electric-500 via-blue-600 to-neon-600 hover:from-electric-400 hover:to-neon-500 shadow-turbo hover:scale-[1.02] active:scale-[0.99] transition-all flex items-center justify-center gap-2.5 disabled:opacity-60"
              >
                <Zap className={`w-5 h-5 ${runningAction ? 'animate-bounce' : ''}`} />
                {runningAction
                  ? 'APLICANDO...'
                  : selectedProfile === 'EXTREMO_100'
                    ? 'ACTIVAR MODO EXTREMO 100%'
                    : `ACTIVAR PERFIL ${selectedProfile}`}
              </button>

              <button
                type="button"
                disabled={runningAction}
                onClick={() => setConfirmRestoreModal(true)}
                className="w-full py-3 px-4 rounded-2xl font-extrabold text-xs text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 transition flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RotateCcw className="w-4 h-4" />
                RESTAURAR PC ORIGINAL
              </button>
            </div>
          </div>
        </div>

        {/* Barra de progreso en vivo */}
        {runningAction && (
          <div className="mt-5 pt-4 border-t border-slate-800 space-y-1.5">
            <div className="flex justify-between text-xs font-bold">
              <span className="text-electric-400">{progress.stage}</span>
              <span className="text-white">{progress.percent}%</span>
            </div>
            <div className="h-3 rounded-full bg-obsidian-950 overflow-hidden border border-slate-700">
              <div
                className="h-full bg-gradient-to-r from-electric-500 via-neon-500 to-electric-400 transition-all duration-300"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* RESUMEN FINAL CELEBRATORIO TRAS ACTIVAR MODO EXTREMO              */}
      {/* ================================================================= */}
      {lastSummary && isExtremeActive && (
        <div className="rounded-2xl bg-gradient-to-r from-emerald-500/15 via-electric-500/15 to-neon-500/20 border border-emerald-500/40 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-7 h-7 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-extrabold text-white">
                Se aplicaron {lastSummary.optimizationsApplied} optimizaciones. Liberaste{' '}
                {formatBytes(lastSummary.diskFreedBytes)}. Cerraste{' '}
                {lastSummary.closedProcessesCount} procesos. Activaste rendimiento extremo.
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                RAM liberada: <strong className="text-electric-400">+{formatBytes(lastSummary.ramFreedBytes)}</strong> •
                Uso de RAM: {lastSummary.beforeRamPercent}% → <strong className="text-emerald-400">{lastSummary.afterRamPercent}%</strong> •
                Respaldo original guardado para revertir con «RESTAURAR PC ORIGINAL».
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* ALERTAS INTELIGENTES (ADMIN, NOTEBOOK BATERÍA, DISCO <15%, WI-FI) */}
      {/* ================================================================= */}
      <div className="space-y-2.5">
        {!isAdmin && (
          <div className="rounded-2xl bg-electric-500/10 border border-electric-500/35 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-slate-200">
              <ShieldAlert className="w-5 h-5 text-electric-400 shrink-0" />
              <span>
                <strong>Sugerencia Técnica:</strong> Estás en modo usuario estándar. Para desbloquear
                también <em>Servicios Gaming Extremo</em>, <em>Red sin Network Throttling</em> y{' '}
                <em>HAGS</em>, elevá permisos con un clic.
              </span>
            </div>
            <button
              type="button"
              onClick={requestAdminElevation}
              className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold bg-electric-500/25 hover:bg-electric-500/35 text-electric-300 border border-electric-500/40 transition"
            >
              Elevar a Administrador
            </button>
          </div>
        )}

        {statusData?.battery?.onBatteryWarning && (
          <div className="rounded-2xl bg-amber-500/15 border border-amber-500/40 p-3.5 flex items-center gap-2.5 text-xs text-amber-100">
            <BatteryCharging className="w-5 h-5 text-amber-400 shrink-0" />
            <span>{statusData.battery.onBatteryWarning}</span>
          </div>
        )}

        {(statusData?.disks?.lowSpaceDrives || []).map((d) => (
          <div
            key={d.mount}
            className="rounded-2xl bg-rose-500/15 border border-rose-500/40 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-100"
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
              <span>
                <strong>Alerta de Disco ({d.mount}):</strong> Queda menos del 15% libre (
                {formatBytes(d.freeBytes)} disponibles). Esto reduce el rendimiento del SSD y los FPS.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('heavy')}
              className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold bg-rose-500/25 hover:bg-rose-500/35 text-rose-200 border border-rose-500/40 transition flex items-center gap-1.5"
            >
              <Crosshair className="w-3.5 h-3.5" />
              Abrir Cazador de Pesados
            </button>
          </div>
        ))}
      </div>

      {/* ================================================================= */}
      {/* BARRA DE MÉTRICAS EN VIVO DEL MODO EXTREMO                        */}
      {/* ================================================================= */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {[
          { label: 'CPU', val: `${telemetry?.cpu?.percent ?? 0}%` },
          {
            label: 'GPU',
            val:
              telemetry?.gpu?.percent !== null && telemetry?.gpu?.percent !== undefined
                ? `${telemetry.gpu.percent}%`
                : telemetry?.gpu?.vendor || 'Activa',
          },
          { label: 'RAM Usada', val: `${telemetry?.ram?.percent ?? 0}%` },
          { label: `Disco ${telemetry?.disk?.mount || 'C:'}`, val: `${telemetry?.disk?.percent ?? 0}%` },
          {
            label: 'Temperatura',
            val:
              telemetry?.gpu?.tempC || telemetry?.cpu?.tempC
                ? `${telemetry?.gpu?.tempC || telemetry?.cpu?.tempC} °C`
                : 'Normal',
          },
          {
            label: 'Ping Actual',
            val: statusData?.network?.pingMs ? `${statusData.network.pingMs} ms` : 'Midiendo',
          },
          {
            label: 'Arranque Est.',
            val: statusData?.boot?.estimatedBootSeconds
              ? `${String(statusData.boot.estimatedBootSeconds).replace('.', ',')} s`
              : '--',
          },
          {
            label: 'Liberado Sesión',
            val: formatBytes(lastSummary?.diskFreedBytes || 0),
          },
        ].map((m, idx) => (
          <div
            key={idx}
            className="p-3 rounded-2xl bg-obsidian-900/90 border border-slate-800 text-center"
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {m.label}
            </div>
            <div className="text-base font-extrabold text-white mt-0.5 truncate">{m.val}</div>
          </div>
        ))}
      </div>

      {/* ================================================================= */}
      {/* NAVEGACIÓN DE LOS 5 SUBSISTEMAS TÉCNICOS                          */}
      {/* ================================================================= */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
        {[
          { id: 'overview', label: '1. Qué va a cambiar y Opciones', icon: Sliders },
          { id: 'services', label: '2. Servicios Gaming Extremo', icon: Server },
          { id: 'gpu', label: '3. GPU, HAGS y Drivers', icon: Monitor },
          { id: 'network', label: '4. Red, Ping y DNS', icon: Wifi },
          {
            id: 'ledger',
            label: `5. Historial de Cambios (${statusData?.ledger?.length || 0})`,
            icon: RotateCcw,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition flex items-center gap-2 ${
                active
                  ? 'bg-gradient-to-r from-electric-600/30 to-neon-600/30 text-white border-electric-500/50 shadow-electric'
                  : 'bg-obsidian-900 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 text-electric-400" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* PESTAÑA 1: QUÉ VA A CAMBIAR, OPCIONES Y JUEGO OBJETIVO            */}
      {/* ================================================================= */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-white">
                Configuraciones y Submodo EXTREMO TOTAL
              </h2>
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'all', label: 'Todas' },
                  { id: 'enabled', label: 'Activadas' },
                  { id: 'disabled', label: 'Desactivadas' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOptStateFilter(f.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      optStateFilter === f.id
                        ? 'bg-electric-500/20 text-electric-400 border-electric-500/40'
                        : 'bg-obsidian-950 text-slate-400 border-slate-800 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              {filteredOptionItems.map((item) => (
                <label
                  key={item.key}
                  htmlFor={`ext_opt_${item.key}`}
                  className="flex items-start gap-3 p-3 rounded-xl bg-obsidian-950/75 border border-slate-800 hover:border-slate-700 cursor-pointer transition"
                >
                  <input
                    id={`ext_opt_${item.key}`}
                    type="checkbox"
                    checked={opts[item.key]}
                    onChange={() => setOpts((p) => ({ ...p, [item.key]: !p[item.key] }))}
                    className="mt-1 w-4 h-4 rounded accent-purple-500"
                  />
                  <div className="flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{item.label}</span>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-bold ${
                          opts[item.key]
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {opts[item.key] ? 'Activada' : 'Desactivada'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">{item.desc}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Resumen transparente de qué va a cambiar + Selector de Juego */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-3">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Rocket className="w-4 h-4 text-neon-400" />
                Juego Prioritario y Arranque
              </h2>

              <div>
                <label htmlFor="extreme_game_select" className="text-xs font-semibold text-slate-300 block mb-1.5">
                  Priorizar CPU, GPU y RAM para el juego:
                </label>
                <select
                  id="extreme_game_select"
                  value={selectedGameId}
                  onChange={(e) => setSelectedGameId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-obsidian-950 border border-slate-800 text-xs font-bold text-white focus:outline-none focus:border-neon-500"
                >
                  {(statusData?.games || []).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.installed ? `Instalado en ${g.driveLetter}: ${g.driveType}` : 'Perfil'})
                    </option>
                  ))}
                </select>
              </div>

              {selectedGame?.recommendMoveToSsd && (
                <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200">
                  <strong>Aviso HDD:</strong> {selectedGame.name} está en un disco mecánico HDD.
                  Moverlo a tu SSD mejorará drásticamente la carga de texturas.
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-obsidian-950/80 border border-slate-800 space-y-1.5 text-xs">
                <div className="font-bold text-electric-400">
                  Diagnóstico de Arranque ({statusData?.boot?.estimatedBootSeconds ?? '--'} s aprox.)
                </div>
                <p className="text-slate-300">
                  Detectamos{' '}
                  <strong>{statusData?.boot?.delayingStartupsCount ?? 0} programas pesados</strong>{' '}
                  que demoran el inicio de Windows. Al activar Modo Extremo se desactivan de forma
                  reversible sin tocar seguridad ni drivers.
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-2.5">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                Garantía de Seguridad Experta
              </h3>
              <ul className="text-xs text-slate-300 space-y-1.5">
                <li>• Jamás modifica BIOS, voltajes, overclocking ni drivers.</li>
                <li>• Jamás apaga Windows Defender, Firewall, Audio, Red ni Windows Update.</li>
                <li>• Jamás borra documentos, fotos, juegos ni descargas sin tu selección.</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* PESTAÑA 2: PERFIL "SERVICIOS GAMING EXTREMO"                      */}
      {/* ================================================================= */}
      {subTab === 'services' && (
        <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-white">
                Perfil «Servicios Gaming Extremo» (100% Seguros y Reversibles)
              </h2>
              <p className="text-xs text-slate-400">
                Nunca toca Windows Defender, Firewall, Windows Update, Audio, Red, GPU ni Bluetooth.
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              {[
                { id: 'all', label: 'Todos' },
                { id: 'running', label: 'En ejecución' },
                { id: 'stopped', label: 'Detenidos / Pausados' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setServiceFilter(f.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                    serviceFilter === f.id
                      ? 'bg-electric-500/20 text-electric-400 border-electric-500/40'
                      : 'bg-obsidian-950 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-800/80">
            {filteredServices.map((svc) => (
              <div
                key={svc.name}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-white">{svc.simpleName}</span>
                    <code className="px-2 py-0.5 rounded bg-obsidian-950 text-[11px] text-slate-400 border border-slate-800">
                      {svc.name}
                    </code>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getRiskBadgeStyle(
                        svc.risk === 'Bajo' ? 'Seguro' : svc.risk
                      )}`}
                    >
                      Riesgo: {svc.risk}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        svc.running
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {svc.running ? `Activo (${svc.startMode})` : `Pausado (${svc.startMode})`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">{svc.explanation}</p>
                </div>

                <button
                  type="button"
                  onClick={() => handleRevertService(svc.name)}
                  className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 border border-slate-700 transition flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-electric-400" />
                  Revertir Servicio
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* PESTAÑA 3: GPU, HAGS, OPTIMIZACIÓN EN VENTANA Y DRIVERS           */}
      {/* ================================================================= */}
      {subTab === 'gpu' && statusData?.gpu && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-electric-400">
                Placa Gráfica Detectada ({statusData.gpu.vendor})
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                  statusData.gpu.driverOutdated
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                }`}
              >
                {statusData.gpu.driverOutdated
                  ? `Driver antiguo (${statusData.gpu.driverAgeDays} días)`
                  : 'Driver al día'}
              </span>
            </div>

            <div className="text-xl font-black text-white">{statusData.gpu.model}</div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800">
                <div className="text-slate-400">Versión de Controlador</div>
                <div className="font-bold text-white mt-0.5">{statusData.gpu.driverVersion}</div>
              </div>
              <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800">
                <div className="text-slate-400">Fecha del Driver</div>
                <div className="font-bold text-white mt-0.5">
                  {statusData.gpu.driverDate
                    ? formatDateTime(statusData.gpu.driverDate)
                    : 'Estándar WDDM'}
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Por seguridad extrema, TURBO PC jamás instala ni modifica controladores a escondidas.
              Usá los botones oficiales para abrir la página de {statusData.gpu.vendor} o la
              Configuración avanzada de gráficos de Windows:
            </p>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => window.turboApi.openGpuDriverPage(statusData.gpu.vendorDownloadUrl)}
                className="px-4 py-2.5 rounded-xl text-xs font-extrabold text-white bg-gradient-to-r from-electric-600 to-neon-600 hover:from-electric-500 hover:to-neon-500 transition flex items-center gap-2"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {statusData.gpu.vendorActionLabel}
              </button>

              <button
                type="button"
                onClick={() => window.turboApi.openGpuDriverPage('ms-settings:display-advancedgraphics')}
                className="px-4 py-2.5 rounded-xl text-xs font-bold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 border border-slate-700 transition"
              >
                Abrir Gráficos de Windows
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-neon-400" />
              Tecnologías de Baja Latencia Gráfica
            </h2>

            <div className="p-4 rounded-xl bg-obsidian-950/80 border border-slate-800 flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-bold text-white">
                  Programación de GPU Acelerada por Hardware (HAGS)
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Permite que tu placa de video gestione su propia memoria VRAM reduciendo la
                  latencia de CPU y habilitando DLSS 3 Frame Generation. Requiere reiniciar Windows.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleToggleHags(!statusData.gpu.hagsEnabled)}
                className={`shrink-0 px-4 py-2 rounded-xl text-xs font-extrabold border transition ${
                  statusData.gpu.hagsEnabled
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-electric-500/20 text-electric-400 border-electric-500/40'
                }`}
              >
                {statusData.gpu.hagsEnabled ? 'HAGS Activado (Revertir)' : 'Activar HAGS'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-obsidian-950/80 border border-slate-800">
                <div className="text-xs font-bold text-white">Game Mode de Windows</div>
                <div className="text-xs text-emerald-400 font-semibold mt-1">
                  {statusData.gpu.gameModeEnabled ? 'Activado' : 'Se activa con Modo Extremo'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-obsidian-950/80 border border-slate-800">
                <div className="text-xs font-bold text-white">Optimizaciones Juegos en Ventana</div>
                <div className="text-xs text-electric-400 font-semibold mt-1">
                  {statusData.gpu.windowedOptEnabled
                    ? 'DirectX Flip-Model Activo'
                    : 'Se activa con Modo Extremo'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* PESTAÑA 4: RED, PING, PÉRDIDA DE PAQUETES Y DNS OPCIONALES        */}
      {/* ================================================================= */}
      {subTab === 'network' && statusData?.network && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-extrabold uppercase tracking-wider text-electric-400">
                  Diagnóstico de Conexión y Latencia
                </span>
                <h2 className="text-lg font-extrabold text-white mt-0.5">
                  {statusData.network.connectionType} — {statusData.network.linkSpeed}
                </h2>
                <div className="text-xs text-slate-400">{statusData.network.description}</div>
              </div>

              <button
                type="button"
                disabled={testingPing}
                onClick={handleRetestPing}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 border border-slate-700 transition flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-electric-400 ${testingPing ? 'animate-spin' : ''}`} />
                Medir Ping
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 text-center">
                <div className="text-[11px] text-slate-400">Ping Promedio</div>
                <div className="text-xl font-black text-electric-400 mt-0.5">
                  {statusData.network.pingMs !== null ? `${statusData.network.pingMs} ms` : 'N/D'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 text-center">
                <div className="text-[11px] text-slate-400">Jitter (Variación)</div>
                <div className="text-xl font-black text-neon-300 mt-0.5">
                  {statusData.network.jitterMs !== null ? `${statusData.network.jitterMs} ms` : '0 ms'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 text-center">
                <div className="text-[11px] text-slate-400">Pérdida Paquetes</div>
                <div className="text-xl font-black text-emerald-400 mt-0.5">
                  {statusData.network.packetLossPercent}%
                </div>
              </div>
            </div>

            <div
              className={`p-3.5 rounded-xl border text-xs ${
                statusData.network.isWifi
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-100'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
              }`}
            >
              {statusData.network.wifiAdvice}
            </div>
          </div>

          {/* Selector de DNS Rápidos Opcional (solo con confirmación explícita) */}
          <div className="lg:col-span-6 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-white">
                DNS Rápidos para Gaming (100% Opcional)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                DNS actuales:{' '}
                <strong className="text-electric-400">
                  {(statusData.network.dnsServers || []).join(' • ') || 'Automático (DHCP)'}
                </strong>
                . Jamás se modifican sin tu confirmación.
              </p>
            </div>

            <div className="space-y-2.5">
              {[
                {
                  preset: 'cloudflare',
                  title: 'Cloudflare Gaming DNS (1.1.1.1 / 1.0.0.1)',
                  desc: 'Resolución ultrarrápida ideal para reducir tiempos de conexión a servidores de juego.',
                },
                {
                  preset: 'google',
                  title: 'Google Public DNS (8.8.8.8 / 8.8.4.4)',
                  desc: 'Alta estabilidad global y rutas consistentes en Sudamérica.',
                },
                {
                  preset: 'dhcp',
                  title: 'Restaurar DNS Automático de tu Proveedor (DHCP)',
                  desc: 'Vuelve a la configuración predeterminada del router.',
                },
              ].map((d) => (
                <div
                  key={d.preset}
                  className="p-3.5 rounded-xl bg-obsidian-950/80 border border-slate-800 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-extrabold text-white">{d.title}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{d.desc}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmDnsModal({ open: true, preset: d.preset, label: d.title })
                    }
                    className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold bg-electric-500/20 hover:bg-electric-500/30 text-electric-300 border border-electric-500/40 transition"
                  >
                    Aplicar
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* PESTAÑA 5: BITÁCORA AUDITABLE DE CAMBIOS (ANTERIOR -> NUEVO)      */}
      {/* ================================================================= */}
      {subTab === 'ledger' && (
        <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-white">
                Registro Auditable de Cambios (Valor Anterior → Valor Nuevo)
              </h2>
              <p className="text-xs text-slate-400">
                Cada ajuste realizado queda documentado con fecha y hora para transparencia total.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                aria-label="Filtrar categoría de registro"
                value={ledgerCatFilter}
                onChange={(e) => setLedgerCatFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-obsidian-950 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-electric-500"
              >
                <option value="ALL">Todas las categorías</option>
                <option value="ENERGÍA">ENERGÍA</option>
                <option value="EFECTOS VISUALES">EFECTOS VISUALES</option>
                <option value="ARRANQUE">ARRANQUE</option>
                <option value="SERVICIOS">SERVICIOS</option>
                <option value="GPU Y JUEGOS">GPU Y JUEGOS</option>
                <option value="RED Y PING">RED Y PING</option>
                <option value="RED Y DNS">RED Y DNS</option>
                <option value="RESTAURACIÓN TOTAL">RESTAURACIÓN TOTAL</option>
              </select>

              <button
                type="button"
                onClick={() => setConfirmRestoreModal(true)}
                className="px-4 py-1.5 rounded-xl text-xs font-extrabold bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 transition flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                RESTAURAR PC ORIGINAL
              </button>
            </div>
          </div>

          {filteredLedger.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              {loading
                ? 'Cargando bitácora...'
                : 'Todavía no se aplicaron cambios en Modo Extremo.'}
            </div>
          ) : (
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-obsidian-950 border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2.5 px-3 font-bold">Fecha</th>
                    <th className="py-2.5 px-3 font-bold">Categoría</th>
                    <th className="py-2.5 px-3 font-bold">Ajuste</th>
                    <th className="py-2.5 px-3 font-bold">Valor Anterior</th>
                    <th className="py-2.5 px-3 font-bold">Valor Nuevo</th>
                    <th className="py-2.5 px-3 font-bold">Comando / API</th>
                    <th className="py-2.5 px-3 font-bold">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredLedger.map((row) => (
                    <tr key={row.id} className="hover:bg-obsidian-800/40">
                      <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                        {formatDateTime(row.timestamp)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded bg-obsidian-800 text-electric-400 font-bold text-[10px] border border-slate-700">
                          {row.category}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-white">{row.label}</td>
                      <td className="py-2.5 px-3 text-slate-400">{row.previousValue}</td>
                      <td className="py-2.5 px-3 text-emerald-400 font-semibold">{row.newValue}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400">
                        {row.commandOrApi || 'Windows API'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            row.reversionState === 'REVERTIDO'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : row.reversionState === 'OMITIDO_SIN_ADMIN'
                                ? 'bg-amber-500/20 text-amber-300'
                                : row.reversionState === 'NO_REVERSIBLE'
                                  ? 'bg-slate-800 text-slate-300'
                                  : 'bg-electric-500/20 text-electric-300'
                          }`}
                        >
                          {row.reversionState || 'ACTIVO'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modal de Confirmación para RESTAURAR PC ORIGINAL */}
      <ConfirmModal
        open={confirmRestoreModal}
        title="¿Ejecutar RESTAURAR PC ORIGINAL?"
        highlightBanner="Se revertirán el plan de energía, efectos visuales, transparencias, widgets, servicios de Windows, programas de inicio, prioridades, red/DNS y ajustes de GPU a sus valores originales respaldados."
        description="Tus archivos personales y los GB que ya limpiaste de basura temporal se mantienen intactos."
        confirmLabel="Sí, Restaurar PC Original"
        variant="safe"
        onConfirm={handleRestoreOriginalPc}
        onCancel={() => setConfirmRestoreModal(false)}
      />

      {/* Modal de Permiso Explícito para cambio opcional de DNS */}
      <ConfirmModal
        open={confirmDnsModal.open}
        title="Confirmar cambio opcional de servidores DNS"
        highlightBanner={`Se aplicará "${confirmDnsModal.label}" en tu adaptador activo (${statusData?.network?.adapterName}).`}
        description="Tus servidores DNS actuales quedarán guardados automáticamente para revertirlos cuando quieras con «RESTAURAR PC ORIGINAL» o eligiendo DHCP."
        confirmLabel="Autorizar y Aplicar DNS"
        variant="safe"
        onConfirm={executeDnsChange}
        onCancel={() => setConfirmDnsModal({ open: false, preset: null, label: '' })}
      />
    </section>
  );
}
