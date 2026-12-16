import React, { useState, useEffect, useMemo } from 'react';
import {
  Gamepad2,
  Plus,
  FolderPlus,
  RefreshCw,
  RotateCcw,
  Monitor,
  HardDrive,
  Shield,
  Sliders,
  Search,
  ExternalLink,
  Terminal,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import ConfirmModal from '../ConfirmModal';
import GpuTunerModal from '../GpuTunerModal';
import { formatBytes, formatDateTime } from '../../utils/formatters';

const PROFILE_BUTTONS = [
  {
    id: 'COMPETITIVO',
    label: 'Competitivo',
    short: 'Máximo FPS y mínima latencia',
    activeClass: 'bg-electric-600 text-white border-electric-400',
  },
  {
    id: 'EQUILIBRADO',
    label: 'Equilibrado',
    short: 'Texturas según VRAM + fluidez',
    activeClass: 'bg-emerald-600 text-white border-emerald-400',
  },
  {
    id: 'VISUAL',
    label: 'Visual',
    short: 'Calidad alta + Windows optimizado',
    activeClass: 'bg-neon-600 text-white border-neon-400',
  },
  {
    id: 'MAX_RENDIMIENTO',
    label: 'Máx. Rendimiento',
    short: 'Gráficos bajos para PCs ajustadas',
    activeClass: 'bg-amber-500 text-obsidian-950 border-amber-300',
  },
];

const CATEGORY_OPTIONS = [
  { id: 'COMPETITIVO', label: 'Competitivo / esports' },
  { id: 'AAA', label: 'AAA / juego pesado' },
  { id: 'LIVIANO', label: 'Liviano / indie' },
  { id: 'EMULADOR', label: 'Emulador o juego viejo' },
];

export default function GameProfilesView() {
  const {
    detectedGames,
    monitorContext,
    isLoadingGames,
    refreshGames,
    handleApplyGameProfile,
    handleRestoreGameProfile,
    handleOptimizeAllGames,
    addToast,
  } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [launcherFilter, setLauncherFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [customFolders, setCustomFolders] = useState([]);
  const [busyGameId, setBusyGameId] = useState(null);
  const [gpuModalOpen, setGpuModalOpen] = useState(false);
  const [guideModal, setGuideModal] = useState({ open: false, game: null, steps: [] });
  const [launchModal, setLaunchModal] = useState({ open: false, game: null });

  const loadCustomFolders = async () => {
    if (!window.turboApi?.getCustomGameFolders) return;
    const list = await window.turboApi.getCustomGameFolders();
    if (Array.isArray(list)) setCustomFolders(list);
  };

  useEffect(() => {
    loadCustomFolders();
  }, []);

  const launchers = useMemo(() => {
    const set = new Set((detectedGames || []).map((g) => g.launcher).filter(Boolean));
    return ['ALL', ...Array.from(set)];
  }, [detectedGames]);

  const filteredGames = useMemo(() => {
    return (detectedGames || []).filter((g) => {
      if (launcherFilter !== 'ALL' && g.launcher !== launcherFilter) return false;
      if (categoryFilter !== 'ALL' && g.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match =
          String(g.name || '').toLowerCase().includes(q) ||
          String(g.mainExe || '').toLowerCase().includes(q) ||
          String(g.launcher || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [detectedGames, launcherFilter, categoryFilter, searchQuery]);

  const handleAddExe = async () => {
    if (!window.turboApi?.pickManualGameExe) return;
    const res = await window.turboApi.pickManualGameExe();
    if (res?.ok) {
      addToast({ type: 'success', title: 'Ejecutable agregado', message: res.message });
      await refreshGames();
    }
  };

  const handleAddFolder = async () => {
    if (!window.turboApi?.pickCustomGameFolder) return;
    const res = await window.turboApi.pickCustomGameFolder();
    if (res?.ok) {
      if (Array.isArray(res.folders)) setCustomFolders(res.folders);
      addToast({ type: 'success', title: 'Carpeta agregada', message: res.message });
      await refreshGames();
    }
  };

  const handleRemoveFolder = async (folder) => {
    if (!window.turboApi?.removeCustomGameFolder) return;
    const res = await window.turboApi.removeCustomGameFolder(folder);
    if (res?.ok) {
      setCustomFolders(res.folders || []);
      await refreshGames();
    }
  };

  const handleRemoveManualExe = async (gameId) => {
    if (!window.turboApi?.removeManualGame) return;
    await window.turboApi.removeManualGame(gameId);
    await refreshGames();
    addToast({ type: 'info', title: 'Juego quitado', message: 'Se quitó el ejecutable manual de la lista.' });
  };

  const handleChangeCategory = async (gameId, newCategory) => {
    if (!window.turboApi?.setGameCategory) return;
    const res = await window.turboApi.setGameCategory(gameId, newCategory);
    if (res?.ok) {
      await refreshGames();
      addToast({
        type: 'info',
        title: 'Clasificación actualizada',
        message: `Clasificado como "${res.categoryLabel}".`,
      });
    }
  };

  const onApplyProfileClick = async (game, profileId) => {
    setBusyGameId(game.id);
    try {
      const res = await handleApplyGameProfile(game.id, profileId);
      if (res?.ok && !res.autoConfigModified && Array.isArray(res.inGameGuide)) {
        setGuideModal({ open: true, game, steps: res.inGameGuide, profileLabel: profileId });
      }
    } finally {
      setBusyGameId(null);
    }
  };

  const handleShowGuide = async (game) => {
    if (!window.turboApi?.getInGameGuide) return;
    const steps = await window.turboApi.getInGameGuide(game.id);
    setGuideModal({
      open: true,
      game,
      steps: Array.isArray(steps) ? steps : [],
      profileLabel: game.activeProfile !== 'ORIGINAL' ? game.activeProfile : game.recommendedProfile,
    });
  };

  const handleConfirmLaunchOpts = async () => {
    const game = launchModal.game;
    setLaunchModal({ open: false, game: null });
    if (!game || !window.turboApi?.confirmGameLaunchOptions) return;

    const res = await window.turboApi.confirmGameLaunchOptions(
      game.id,
      game.activeProfile !== 'ORIGINAL' ? game.activeProfile : game.recommendedProfile
    );
    if (res?.ok) {
      try {
        await navigator.clipboard.writeText(res.options);
      } catch {}
      addToast({
        type: 'success',
        title: 'Launch Options copiadas y registradas',
        message: `"${res.options}" copiado al portapapeles. Pegalo en Propiedades de ${res.launcher}.`,
      });
      await refreshGames();
    }
  };

  const gpuVendor = monitorContext?.gpu?.vendor || 'GENERIC';

  return (
    <section className="space-y-6">
      {/* Cabecera */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Gamepad2 className="w-7 h-7 text-electric-400" />
            Mis Juegos — Optimizador Universal
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Detectamos cualquier juego en Steam, Epic, Riot, Battle.net, Ubisoft, GOG, EA App, Xbox/Store y carpetas manuales. Sin tocar anti-cheats ni guardados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setGpuModalOpen(true)}
            className={`px-4 py-2.5 rounded-xl text-xs font-extrabold text-white border transition flex items-center gap-1.5 ${
              gpuVendor === 'NVIDIA'
                ? 'bg-emerald-600/25 hover:bg-emerald-600/35 border-emerald-500/45 text-emerald-200'
                : gpuVendor === 'AMD'
                  ? 'bg-rose-600/25 hover:bg-rose-600/35 border-rose-500/45 text-rose-200'
                  : 'bg-electric-600/25 hover:bg-electric-600/35 border-electric-500/45 text-electric-200'
            }`}
          >
            <Monitor className="w-4 h-4" />
            GPU Tuner ({gpuVendor})
          </button>

          <button
            type="button"
            onClick={handleAddExe}
            className="px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-200 bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 transition flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4 text-electric-400" />
            Agregar .exe
          </button>

          <button
            type="button"
            onClick={handleAddFolder}
            className="px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-200 bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 transition flex items-center gap-1.5"
          >
            <FolderPlus className="w-4 h-4 text-neon-400" />
            Agregar Carpeta
          </button>

          <button
            type="button"
            disabled={isLoadingGames}
            onClick={() => refreshGames()}
            className="px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-200 bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 transition flex items-center gap-1.5"
          >
            <RefreshCw className={`w-4 h-4 text-electric-400 ${isLoadingGames ? 'animate-spin' : ''}`} />
            Reescanear
          </button>

          <button
            type="button"
            onClick={() => handleOptimizeAllGames(null)}
            className="px-4 py-2.5 rounded-xl text-xs font-extrabold text-white bg-gradient-to-r from-electric-600 to-neon-600 hover:from-electric-500 hover:to-neon-500 shadow-electric transition"
          >
            Optimizar Todos ({detectedGames.filter((g) => g.installed).length})
          </button>
        </div>
      </div>

      {/* Contexto de Monitor y Hardware */}
      {monitorContext && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-2xl bg-obsidian-900/90 border border-slate-800">
            <div className="text-xs text-slate-400">Monitor y Resolución Nativa</div>
            <div className="text-sm font-extrabold text-white mt-0.5">
              {monitorContext.primaryResX}×{monitorContext.primaryResY} @ {monitorContext.refreshRate} Hz
            </div>
          </div>
          <div className="p-3.5 rounded-2xl bg-obsidian-900/90 border border-slate-800">
            <div className="text-xs text-slate-400">Límite Competitivo Recomendado</div>
            <div className="text-sm font-extrabold text-electric-400 mt-0.5">
              {monitorContext.recommendedFpsCap} FPS (Baja latencia VRR/Reflex)
            </div>
          </div>
          <div className="p-3.5 rounded-2xl bg-obsidian-900/90 border border-slate-800">
            <div className="text-xs text-slate-400">Placa Gráfica y VRAM</div>
            <div className="text-sm font-extrabold text-white mt-0.5 truncate">
              {monitorContext.gpu?.model} ({Math.round((monitorContext.gpu?.vramMB || 0) / 1024)} GB VRAM)
            </div>
          </div>
        </div>
      )}

      {/* Carpetas manuales registradas */}
      {customFolders.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-obsidian-900/80 border border-slate-800 flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-slate-400">Carpetas manuales:</span>
          {customFolders.map((dir) => (
            <span
              key={dir}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-slate-200"
            >
              {dir}
              <button
                type="button"
                aria-label={`Quitar carpeta ${dir}`}
                onClick={() => handleRemoveFolder(dir)}
                className="text-slate-400 hover:text-rose-400"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Barra de búsqueda y filtros */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <label htmlFor="game_search_input" className="sr-only">
            Buscar juego por nombre o ejecutable
          </label>
          <input
            id="game_search_input"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar juego, launcher o archivo .exe..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-obsidian-900 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-electric-500"
          />
        </div>

        <label htmlFor="launcher_filter" className="sr-only">
          Filtrar por plataforma
        </label>
        <select
          id="launcher_filter"
          value={launcherFilter}
          onChange={(e) => setLauncherFilter(e.target.value)}
          className="px-3.5 py-2.5 rounded-xl bg-obsidian-900 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-electric-500"
        >
          {launchers.map((l) => (
            <option key={l} value={l}>
              {l === 'ALL' ? 'Todas las plataformas' : l}
            </option>
          ))}
        </select>

        <label htmlFor="category_filter" className="sr-only">
          Filtrar por clasificación
        </label>
        <select
          id="category_filter"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3.5 py-2.5 rounded-xl bg-obsidian-900 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-neon-500"
        >
          <option value="ALL">Todas las categorías</option>
          {CATEGORY_OPTIONS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      {/* Lista Universal de Juegos */}
      {filteredGames.length === 0 ? (
        <div className="p-12 rounded-2xl bg-obsidian-900/80 border border-slate-800 text-center space-y-3">
          <Gamepad2 className="w-10 h-10 text-slate-500 mx-auto" />
          <div className="text-base font-bold text-white">No encontramos juegos con ese filtro</div>
          <p className="text-sm text-slate-400">
            Podés agregar cualquier carpeta de juegos o cualquier archivo .exe manualmente arriba a la derecha.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filteredGames.map((game) => {
            const isOptimized = game.activeProfile && game.activeProfile !== 'ORIGINAL';
            const normActive =
              game.activeProfile === 'COMPETITIVO_RANKED' ? 'COMPETITIVO' : game.activeProfile;
            const isBusy = busyGameId === game.id;

            return (
              <article
                key={game.id}
                className={`rounded-2xl bg-obsidian-900/95 border p-5 space-y-4 transition ${
                  isOptimized ? 'border-electric-500/45 shadow-electric' : 'border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-extrabold text-white truncate">{game.name}</h2>
                      <span className="px-2 py-0.5 rounded-md bg-obsidian-950 border border-slate-700 text-[11px] font-bold text-slate-300">
                        {game.launcher}
                      </span>
                      {game.isRunning && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-[11px] font-extrabold text-emerald-300">
                          ● ABIERTO
                        </span>
                      )}
                      {game.antiCheatProtected && (
                        <span
                          className="px-2 py-0.5 rounded-full bg-electric-500/15 border border-electric-500/35 text-[11px] font-bold text-electric-400 flex items-center gap-1"
                          title="Protección Anti-Cheat activa: jamás se tocan binarios ni memoria"
                        >
                          <Shield className="w-3 h-3" />
                          Anti-Cheat Seguro
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                      {game.mainExe && <span>Exe: {game.mainExe}</span>}
                      <span>
                        Disco {game.driveLetter}: ({game.driveType || 'SSD'})
                      </span>
                      {game.sizeBytes > 0 && <span>{formatBytes(game.sizeBytes)}</span>}
                      {game.lastPlayed && <span>Jugado: {formatDateTime(game.lastPlayed)}</span>}
                    </div>
                  </div>

                  {/* Selector manual de categoría */}
                  <div className="shrink-0 flex items-center gap-1.5">
                    <label htmlFor={`cat_${game.id}`} className="sr-only">
                      Clasificación de {game.name}
                    </label>
                    <select
                      id={`cat_${game.id}`}
                      value={game.category}
                      onChange={(e) => handleChangeCategory(game.id, e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-slate-700 text-xs font-bold text-neon-400 focus:outline-none focus:border-neon-500"
                    >
                      {CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    {game.isManualExe && (
                      <button
                        type="button"
                        title="Quitar juego manual"
                        onClick={() => handleRemoveManualExe(game.id)}
                        className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Alerta honesta si el juego está en HDD */}
                {game.isOnHdd && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      Instalado en disco mecánico HDD ({game.driveLetter}:). Moverlo a un SSD/NVMe acelerará las cargas y evitará tirones de mapa.
                    </span>
                  </div>
                )}

                {/* Los 4 Perfiles Universales */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400 font-semibold">
                      Elegí un perfil universal (Recomendado:{' '}
                      <strong className="text-electric-400">{game.recommendedProfile}</strong>):
                    </span>
                    {isOptimized && (
                      <span className="text-emerald-400 font-bold">
                        Activo: {normActive}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {PROFILE_BUTTONS.map((prof) => {
                      const active = normActive === prof.id;
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          disabled={isBusy}
                          onClick={() => onApplyProfileClick(game, prof.id)}
                          title={prof.short}
                          className={`px-2.5 py-2 rounded-xl text-xs font-extrabold border transition text-center ${
                            active
                              ? prof.activeClass
                              : 'bg-obsidian-950/90 hover:bg-obsidian-800 text-slate-200 border-slate-800'
                          }`}
                        >
                          {prof.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Acciones secundarias del juego: Guía, Launch Options, Carpeta y Restaurar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleShowGuide(game)}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-200 bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 transition flex items-center gap-1.5"
                    >
                      <Sliders className="w-3.5 h-3.5 text-electric-400" />
                      Guía paso a paso
                    </button>

                    {game.launchOptions?.available && (
                      <button
                        type="button"
                        onClick={() => setLaunchModal({ open: true, game })}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-neon-300 bg-neon-500/10 hover:bg-neon-500/20 border border-neon-500/35 transition flex items-center gap-1.5"
                      >
                        <Terminal className="w-3.5 h-3.5" />
                        Launch Options
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        window.turboApi?.openGameAction &&
                        window.turboApi.openGameAction(game.id, game.canAutoTweakConfig ? 'config' : 'folder')
                      }
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white bg-obsidian-950 border border-slate-800 transition flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {game.canAutoTweakConfig ? 'Ver Config' : 'Abrir Carpeta'}
                    </button>
                  </div>

                  {isOptimized && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleRestoreGameProfile(game.id)}
                      className="px-3 py-1.5 rounded-lg text-xs font-extrabold text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 transition flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restaurar Original
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal Guía Paso a Paso */}
      {guideModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl rounded-2xl bg-obsidian-900 border border-slate-700 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
              <div>
                <h3 className="text-base font-extrabold text-white">
                  Asistente Paso a Paso — {guideModal.game?.name}
                </h3>
                <p className="text-xs text-slate-400">
                  Aplicá estos ajustes dentro del menú gráfico del juego (100% seguro ante anti-cheat).
                </p>
              </div>
              <button
                type="button"
                aria-label="Cerrar guía"
                onClick={() => setGuideModal({ open: false, game: null, steps: [] })}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-obsidian-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-3 max-h-[65vh] overflow-y-auto">
              {(guideModal.steps || []).map((st, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 flex items-start justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <div className="text-xs font-bold text-electric-400">{st.section}</div>
                    <div className="text-sm font-extrabold text-white">{st.setting}</div>
                    <p className="text-xs text-slate-400">{st.note}</p>
                  </div>
                  <span className="px-3 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-xs font-extrabold text-emerald-300 shrink-0">
                    {st.value}
                  </span>
                </div>
              ))}
            </div>

            <div className="px-6 py-4 bg-obsidian-950/70 border-t border-slate-800 flex items-center justify-between">
              <button
                type="button"
                onClick={() =>
                  guideModal.game &&
                  window.turboApi?.openGameAction &&
                  window.turboApi.openGameAction(guideModal.game.id, 'launch')
                }
                className="px-4 py-2 rounded-xl text-xs font-extrabold text-electric-400 bg-electric-500/15 hover:bg-electric-500/25 border border-electric-500/35 transition"
              >
                Abrir {guideModal.game?.name} ahora
              </button>
              <button
                type="button"
                onClick={() => setGuideModal({ open: false, game: null, steps: [] })}
                className="px-5 py-2 rounded-xl text-xs font-extrabold text-white bg-obsidian-800 hover:bg-obsidian-700 border border-slate-700 transition"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmación de Launch Options */}
      <ConfirmModal
        open={launchModal.open}
        title={`¿Usar Launch Options oficiales en ${launchModal.game?.name || ''}?`}
        highlightBanner={`Parámetros sugeridos (${launchModal.game?.launchOptions?.launcher || 'Launcher'}): ${launchModal.game?.launchOptions?.options || ''}`}
        description={launchModal.game?.launchOptions?.explanation || ''}
        confirmLabel="Confirmar y copiar parámetros"
        onConfirm={handleConfirmLaunchOpts}
        onCancel={() => setLaunchModal({ open: false, game: null })}
      />

      <GpuTunerModal open={gpuModalOpen} onClose={() => setGpuModalOpen(false)} />
    </section>
  );
}
