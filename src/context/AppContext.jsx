import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';

const AppContext = createContext(null);
const TelemetryContext = createContext(null);

export function AppProvider({ children }) {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [telemetry, setTelemetry] = useState(null);
  const [lifetimeStats, setLifetimeStats] = useState({
    totalBytesFreed: 0,
    totalProcessesClosed: 0,
    turboRuns: 0,
    lastTurboAt: null,
  });
  const [isAdmin, setIsAdmin] = useState(false);
  const [safeTrashItems, setSafeTrashItems] = useState([]);
  const [snapshots, setSnapshots] = useState({});
  const [extremeState, setExtremeState] = useState({ active: false, activeProfile: 'EXTREMO_100' });
  const [toasts, setToasts] = useState([]);

  // Estado Universal: Análisis completo, botón “OPTIMIZAR TODO” y reporte final
  const [universalAnalysis, setUniversalAnalysis] = useState(null);
  const [isAnalyzingUniversal, setIsAnalyzingUniversal] = useState(false);
  const [isOptimizingAll, setIsOptimizingAll] = useState(false);
  const [optimizeProgress, setOptimizeProgress] = useState({
    stepNumber: 0,
    totalSteps: 8,
    percent: 0,
    stage: '',
  });
  const [lastUniversalReport, setLastUniversalReport] = useState(null);

  // Estado compartido de Cazador de Pesados (usado en Papelera Segura)
  const [heavyScanData, setHeavyScanData] = useState(null);
  const [isScanningHeavy, setIsScanningHeavy] = useState(false);
  const [heavyProgress, setHeavyProgress] = useState({ percent: 0, stage: '', scannedFiles: 0 });

  // Estado del Sistema & Salud 0-100
  const [systemStatus, setSystemStatus] = useState({
    optimizationScore: 50,
    systemStatus: 'NECESITA_OPTIMIZAR',
    systemStatusLabel: 'NECESITA OPTIMIZAR',
    lastOptimizationAt: null,
    lastOptimizationType: null,
    lastOptimizationResult: null,
    bottleneck: 'NINGUNO',
    bottleneckLabel: 'Analizando tu PC...',
    aiSummary: null,
    aiDiagnosis: null,
    statusReasons: ['Analizando componentes reales de Windows...'],
    scoreBreakdown: {},
    analyzedAt: null,
  });
  const [isAnalyzingStatus, setIsAnalyzingStatus] = useState(false);

  // Juegos Universales y Monitor/GPU
  const [detectedGames, setDetectedGames] = useState([]);
  const [monitorContext, setMonitorContext] = useState(null);
  const [isLoadingGames, setIsLoadingGames] = useState(false);

  const telemetryInFlightRef = useRef(false);
  const lastHeavyProgressTsRef = useRef(0);

  const addToast = useCallback((toast) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const entry = {
      id,
      type: toast.type || 'success',
      title: toast.title,
      message: toast.message || '',
    };
    setToasts((prev) => [entry, ...prev].slice(0, 5));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, toast.duration || 5500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshGlobalMeta = useCallback(async () => {
    if (!window.turboApi) return;
    const [stats, admin, trash, snaps, statusStored] = await Promise.all([
      window.turboApi.getLifetimeStats(),
      window.turboApi.getAdminStatus(),
      window.turboApi.listSafeTrash(),
      window.turboApi.getSnapshots(),
      window.turboApi.getSystemStatus ? window.turboApi.getSystemStatus() : Promise.resolve(null),
    ]);
    if (stats && !stats.error) setLifetimeStats(stats);
    setIsAdmin(Boolean(admin));
    if (Array.isArray(trash)) setSafeTrashItems(trash);
    if (snaps && !snaps.error) setSnapshots(snaps);
    if (statusStored && !statusStored.error) {
      setSystemStatus(statusStored);
      if (statusStored.lastUniversalReport) {
        setLastUniversalReport(statusStored.lastUniversalReport);
      }
    }
  }, []);

  const refreshTelemetry = useCallback(async (light = true) => {
    if (!window.turboApi || telemetryInFlightRef.current) return;
    telemetryInFlightRef.current = true;
    try {
      const fn = light && window.turboApi.getTelemetryLight
        ? window.turboApi.getTelemetryLight
        : window.turboApi.getTelemetry;
      const data = await fn();
      if (data && !data.error) {
        setTelemetry(data);
      }
    } catch {
      // ignorar fallos transitorios de muestreo
    } finally {
      telemetryInFlightRef.current = false;
    }
  }, []);

  const refreshSystemStatus = useCallback(async () => {
    if (!window.turboApi?.getSystemStatus) return null;
    try {
      const res = await window.turboApi.getSystemStatus();
      if (res && !res.error) {
        setSystemStatus(res);
        if (res.lastUniversalReport) {
          setLastUniversalReport(res.lastUniversalReport);
        }
      }
      return res;
    } catch {
      return null;
    }
  }, []);

  // Análisis Universal Completo (recalcula puntaje 0-100, cuello de botella, IA, XMP y juegos)
  const runUniversalAnalysis = useCallback(async (silent = false) => {
    if (!window.turboApi?.analyzeUniversalSystem) return null;
    setIsAnalyzingUniversal(true);
    setIsAnalyzingStatus(true);
    try {
      const [res, hwCtx] = await Promise.all([
        window.turboApi.analyzeUniversalSystem(),
        window.turboApi.getGameHardwareContext
          ? window.turboApi.getGameHardwareContext()
          : Promise.resolve(null),
      ]);
      if (hwCtx && !hwCtx.error) {
        setMonitorContext(hwCtx);
      }
      if (res && !res.error) {
        setUniversalAnalysis(res);
        if (Array.isArray(res.games)) {
          setDetectedGames(res.games);
        }
        if (res.systemStatus) {
          setSystemStatus((prev) => ({ ...prev, ...res.systemStatus }));
        } else {
          await refreshSystemStatus();
        }
        if (!silent) {
          const score = res.systemStatus?.optimizationScore ?? 50;
          addToast({
            type: res.systemStatus?.systemStatus === 'OPTIMIZADO' ? 'success' : 'info',
            title: 'Análisis universal actualizado',
            message: `Puntaje de salud: ${score}/100 • Cuello de botella: ${res.aiDiagnosis?.bottleneckLabel || 'Ninguno'}.`,
          });
        }
      }
      return res;
    } catch (err) {
      if (!silent) {
        addToast({
          type: 'error',
          title: 'Error al analizar la PC',
          message: err?.message || 'Intentá nuevamente en unos segundos.',
        });
      }
      return null;
    } finally {
      setIsAnalyzingUniversal(false);
      setIsAnalyzingStatus(false);
    }
  }, [addToast, refreshSystemStatus]);

  // Botón Principal Único: “OPTIMIZAR TODO”
  const runOptimizeAll = useCallback(async (options = {}) => {
    if (!window.turboApi?.executeOptimizeAll || isOptimizingAll) return null;
    setIsOptimizingAll(true);
    setOptimizeProgress({
      stepNumber: 1,
      totalSteps: 8,
      percent: 5,
      stage: '1/8 Iniciando análisis universal de la PC...',
    });
    try {
      const res = await window.turboApi.executeOptimizeAll(options);
      if (res && res.ok) {
        setLastUniversalReport(res.report);
        if (res.analysis) {
          setUniversalAnalysis(res.analysis);
          if (Array.isArray(res.analysis.games)) {
            setDetectedGames(res.analysis.games);
          }
        }
        await Promise.all([refreshTelemetry(true), refreshGlobalMeta(), refreshSystemStatus()]);
        addToast({
          type: 'success',
          title: '¡OPTIMIZAR TODO completado!',
          message: `Estado: ${res.report.systemStatusLabel} (${res.report.optimizationScore}/100). Juegos configurados: ${res.report.gamesOptimizedCount}.`,
        });
      } else {
        addToast({
          type: 'error',
          title: 'No se pudo completar la optimización',
          message: res?.message || 'Revisá el informe para más detalles.',
        });
      }
      return res;
    } finally {
      setIsOptimizingAll(false);
    }
  }, [isOptimizingAll, refreshTelemetry, refreshGlobalMeta, refreshSystemStatus, addToast]);

  // Restauración Universal: “RESTAURAR PC ORIGINAL”
  const runRestoreAllChanges = useCallback(async () => {
    if (!window.turboApi || isOptimizingAll) return null;
    setIsOptimizingAll(true);
    setOptimizeProgress({
      stepNumber: 1,
      totalSteps: 3,
      percent: 15,
      stage: 'Restaurando configuración original de Windows y juegos...',
    });
    try {
      const res = window.turboApi.restoreUniversalOriginal
        ? await window.turboApi.restoreUniversalOriginal()
        : await window.turboApi.restoreOriginalPc();

      setLastUniversalReport(null);
      if (res?.analysis) {
        setUniversalAnalysis(res.analysis);
        if (Array.isArray(res.analysis.games)) setDetectedGames(res.analysis.games);
      }
      await Promise.all([refreshGlobalMeta(), refreshSystemStatus(), refreshTelemetry(true)]);
      addToast({
        type: res?.ok === false ? 'error' : 'success',
        title: res?.ok === false ? 'No se pudo restaurar por completo' : 'PC original restaurada',
        message: res?.message || 'Todos los cambios reversibles volvieron a su estado original.',
      });
      return res;
    } finally {
      setIsOptimizingAll(false);
    }
  }, [isOptimizingAll, refreshGlobalMeta, refreshSystemStatus, refreshTelemetry, addToast]);

  // Escaneo profundo de archivos pesados, instaladores viejos, duplicados y apps sin uso
  const runHeavyHunterScan = useCallback(async () => {
    if (!window.turboApi || isScanningHeavy) return null;
    setIsScanningHeavy(true);
    setHeavyProgress({ percent: 2, stage: 'Escaneando archivos grandes, instaladores y duplicados...', scannedFiles: 0 });
    try {
      const res = await window.turboApi.scanHeavyItems({});
      if (res && !res.error) {
        setHeavyScanData(res);
        addToast({
          type: 'success',
          title: 'Escaneo de almacenamiento completado',
          message: `Se detectaron ${res.totalItems} elementos recuperables.`,
        });
      }
      return res;
    } finally {
      setIsScanningHeavy(false);
    }
  }, [isScanningHeavy, addToast]);

  const requestAdminElevation = useCallback(async () => {
    if (!window.turboApi) return;
    const res = await window.turboApi.relaunchAsAdmin();
    if (res && !res.ok) {
      addToast({
        type: 'warning',
        title: 'Permisos de Administrador no concedidos',
        message: res.message,
      });
    }
  }, [addToast]);

  // Gestión de Juegos Universales
  const refreshGames = useCallback(async () => {
    if (!window.turboApi?.detectAllGames) return [];
    setIsLoadingGames(true);
    try {
      const [games, hw] = await Promise.all([
        window.turboApi.detectAllGames(),
        window.turboApi.getGameHardwareContext ? window.turboApi.getGameHardwareContext() : Promise.resolve(null),
      ]);
      if (Array.isArray(games)) setDetectedGames(games);
      if (hw) setMonitorContext(hw);
      return games;
    } catch {
      return [];
    } finally {
      setIsLoadingGames(false);
    }
  }, []);

  const handleApplyGameProfile = useCallback(async (gameId, profileType = 'COMPETITIVO', customOverrides = {}) => {
    if (!window.turboApi?.applyGameProfile) return null;
    const res = await window.turboApi.applyGameProfile(gameId, profileType, customOverrides);
    if (res && res.ok) {
      addToast({
        type: 'success',
        title: `Perfil aplicado a ${res.gameName}`,
        message: res.changesApplied?.[0] || 'Configuración aplicada con respaldo previo.',
      });
      await refreshGames();
    } else {
      addToast({
        type: 'warning',
        title: 'No se aplicó el perfil',
        message: res?.message || 'Cerrá el juego antes de modificar su configuración.',
      });
    }
    return res;
  }, [addToast, refreshGames]);

  const handleRestoreGameProfile = useCallback(async (gameId) => {
    if (!window.turboApi?.restoreGameProfile) return null;
    const res = await window.turboApi.restoreGameProfile(gameId);
    if (res && res.ok) {
      addToast({
        type: 'success',
        title: 'Juego restaurado',
        message: res.message,
      });
      await refreshGames();
    } else {
      addToast({
        type: 'warning',
        title: 'Aviso al restaurar',
        message: res?.message || 'Cerrá el juego antes de restaurar.',
      });
    }
    return res;
  }, [addToast, refreshGames]);

  const handleOptimizeAllGames = useCallback(async (profileType = null) => {
    if (!window.turboApi?.optimizeAllGames) return null;
    const res = await window.turboApi.optimizeAllGames(profileType);
    if (res && res.ok) {
      addToast({
        type: 'success',
        title: 'Juegos optimizados',
        message: `Se configuraron ${res.totalOptimized} juego(s) instalados.${res.omittedCount > 0 ? ` (${res.omittedCount} omitidos por estar abiertos)` : ''}`,
      });
      await refreshGames();
    }
    return res;
  }, [addToast, refreshGames]);

  // Carga inicial escalonada: pinta la interfaz al instante y corre el análisis pesado en segundo plano
  useEffect(() => {
    refreshGlobalMeta();
    refreshTelemetry(true);

    const startupTimer = setTimeout(() => {
      runUniversalAnalysis(true);
    }, 220);

    return () => clearTimeout(startupTimer);
  }, [refreshGlobalMeta, refreshTelemetry, runUniversalAnalysis]);

  // Sondeo inteligente no solapado de telemetría (solo activo en Dashboard y cuando la ventana es visible)
  useEffect(() => {
    if (activeTab !== 'dashboard' || isOptimizingAll) return undefined;

    let cancelled = false;
    let timerId = null;

    const loop = async () => {
      if (cancelled) return;
      if (!document.hidden) {
        await refreshTelemetry(true);
      }
      if (!cancelled) {
        timerId = setTimeout(loop, 4500);
      }
    };

    const handleVisibility = () => {
      if (!document.hidden && !cancelled) {
        refreshTelemetry(true);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    timerId = setTimeout(loop, 4500);

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeTab, isOptimizingAll, refreshTelemetry]);

  useEffect(() => {
    if (!window.turboApi) return undefined;
    const unsubs = [];
    if (window.turboApi.onUniversalProgress) {
      unsubs.push(
        window.turboApi.onUniversalProgress((p) => {
          setOptimizeProgress((prev) => ({ ...prev, ...p }));
        })
      );
    }
    if (window.turboApi.onHeavyProgress) {
      unsubs.push(
        window.turboApi.onHeavyProgress((p) => {
          const now = performance.now();
          if (p.percent >= 100 || now - lastHeavyProgressTsRef.current >= 120) {
            lastHeavyProgressTsRef.current = now;
            setHeavyProgress(p);
          }
        })
      );
    }
    return () => unsubs.forEach((fn) => fn && fn());
  }, []);

  const appContextValue = useMemo(
    () => ({
      activeTab,
      setActiveTab,
      lifetimeStats,
      isAdmin,
      safeTrashItems,
      snapshots,
      extremeState,
      setExtremeState,
      toasts,
      addToast,
      dismissToast,
      refreshGlobalMeta,
      refreshTelemetry,
      universalAnalysis,
      isAnalyzingUniversal,
      runUniversalAnalysis,
      isOptimizingAll,
      optimizeProgress,
      lastUniversalReport,
      setLastUniversalReport,
      runOptimizeAll,
      systemStatus,
      isAnalyzingStatus,
      runSystemAnalysis: runUniversalAnalysis,
      refreshSystemStatus,
      heavyScanData,
      setHeavyScanData,
      isScanningHeavy,
      heavyProgress,
      runHeavyHunterScan,
      runRestoreAllChanges,
      requestAdminElevation,
      detectedGames,
      monitorContext,
      isLoadingGames,
      refreshGames,
      handleApplyGameProfile,
      handleRestoreGameProfile,
      handleOptimizeAllGames,
    }),
    [
      activeTab,
      lifetimeStats,
      isAdmin,
      safeTrashItems,
      snapshots,
      extremeState,
      toasts,
      addToast,
      dismissToast,
      refreshGlobalMeta,
      refreshTelemetry,
      universalAnalysis,
      isAnalyzingUniversal,
      runUniversalAnalysis,
      isOptimizingAll,
      optimizeProgress,
      lastUniversalReport,
      runOptimizeAll,
      systemStatus,
      isAnalyzingStatus,
      refreshSystemStatus,
      heavyScanData,
      isScanningHeavy,
      heavyProgress,
      runHeavyHunterScan,
      runRestoreAllChanges,
      requestAdminElevation,
      detectedGames,
      monitorContext,
      isLoadingGames,
      refreshGames,
      handleApplyGameProfile,
      handleRestoreGameProfile,
      handleOptimizeAllGames,
    ]
  );

  const telemetryContextValue = useMemo(
    () => ({ telemetry, refreshTelemetry }),
    [telemetry, refreshTelemetry]
  );

  return (
    <AppContext.Provider value={appContextValue}>
      <TelemetryContext.Provider value={telemetryContextValue}>
        {children}
      </TelemetryContext.Provider>
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp debe usarse dentro de AppProvider');
  return ctx;
}

export function useTelemetry() {
  const ctx = useContext(TelemetryContext);
  if (!ctx) throw new Error('useTelemetry debe usarse dentro de AppProvider');
  return ctx;
}
