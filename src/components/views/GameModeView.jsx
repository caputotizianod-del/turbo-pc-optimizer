import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Gamepad2,
  Zap,
  Plus,
  HardDrive,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Monitor,
  Power,
  ShieldCheck,
  Search,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';

const GAME_MODE_SWITCHES = [
  {
    key: 'enableFpsBooster',
    label: 'Activar FPS Booster Seguro',
    desc: 'Desactiva captura GameDVR en segundo plano y asigna GPU de Alto Rendimiento al juego.',
  },
  {
    key: 'lowerBrowsers',
    label: 'Reducir prioridad de navegadores abiertos (Chrome, Edge, Brave, Firefox)',
    desc: 'Evita que pestañas en segundo plano roben ciclos de CPU durante la partida.',
  },
  {
    key: 'lowerCloudSync',
    label: 'Pausar prioridad de sincronización en nube (OneDrive, Dropbox, Drive)',
    desc: 'Protege el ancho de banda y evita picos de ping / lag.',
  },
  {
    key: 'lowerMedia',
    label: 'Atenuar reproductores y launchers inactivos (Spotify, tiendas secundarias)',
    desc: 'Conserva intacto el launcher requerido por tu juego activo.',
  },
  {
    key: 'optimizeDiscord',
    label: 'Reducir prioridad de Discord en segundo plano (Opcional)',
    desc: 'Activá solo si notás consumo alto del overlay de Discord; mantiene tu chat de voz.',
  },
  {
    key: 'silenceNotifications',
    label: 'Silenciar temporalmente notificaciones de Windows',
    desc: 'Evita interrupciones o pérdida de foco en pantalla completa.',
  },
];

export default function GameModeView() {
  const { addToast, refreshGlobalMeta } = useApp();
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [gameData, setGameData] = useState({
    games: [],
    gpu: null,
    hasAnySsd: true,
    gameModeActive: false,
    activeGameInfo: null,
  });
  const [selectedGameId, setSelectedGameId] = useState('');

  // Filtros de juegos y switches (Activados / Desactivados / Instalados)
  const [gameFilter, setGameFilter] = useState('all'); // 'all' | 'installed' | 'profiles' | 'ssd' | 'hdd'
  const [gameSearch, setGameSearch] = useState('');
  const [switchFilter, setSwitchFilter] = useState('all'); // 'all' | 'enabled' | 'disabled'

  const [config, setConfig] = useState({
    lowerBrowsers: true,
    lowerCloudSync: true,
    lowerMedia: true,
    lowerIdleLaunchers: true,
    optimizeDiscord: false,
    silenceNotifications: true,
    enableFpsBooster: true,
  });

  const loadGames = useCallback(async () => {
    if (!window.turboApi) return;
    setLoading(true);
    const res = await window.turboApi.detectGames();
    if (res && !res.error) {
      setGameData(res);
      if (res.activeGameInfo?.id) {
        setSelectedGameId(res.activeGameInfo.id);
      } else if (res.games?.length > 0 && !selectedGameId) {
        setSelectedGameId(res.games[0].id);
      }
    }
    setLoading(false);
  }, [selectedGameId]);

  useEffect(() => {
    loadGames();
  }, [loadGames]);

  const selectedGame =
    gameData.games.find((g) => g.id === selectedGameId) || gameData.games[0] || null;

  const filteredGames = useMemo(() => {
    const q = gameSearch.trim().toLowerCase();
    return gameData.games.filter((g) => {
      if (gameFilter === 'installed' && !g.installed) return false;
      if (gameFilter === 'profiles' && g.installed) return false;
      if (gameFilter === 'ssd' && g.driveType !== 'SSD') return false;
      if (gameFilter === 'hdd' && g.driveType !== 'HDD') return false;
      if (q && !`${g.name} ${g.genre} ${g.exeName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [gameData.games, gameFilter, gameSearch]);

  const filteredSwitches = useMemo(() => {
    return GAME_MODE_SWITCHES.filter((sw) => {
      if (switchFilter === 'enabled') return Boolean(config[sw.key]);
      if (switchFilter === 'disabled') return !config[sw.key];
      return true;
    });
  }, [config, switchFilter]);

  const handleAddCustomExe = async () => {
    const res = await window.turboApi.pickCustomGameExe();
    if (res && res.ok && res.game) {
      await loadGames();
      setSelectedGameId(res.game.id);
      addToast({
        type: 'success',
        title: 'Juego agregado',
        message: `${res.game.name} listo para optimizar en Game Mode Ultra.`,
      });
    }
  };

  const handleActivate = async () => {
    if (!selectedGame) return;
    setApplying(true);
    const res = await window.turboApi.activateGameMode({
      game: selectedGame,
      ...config,
    });
    setApplying(false);
    if (res && res.ok) {
      await Promise.all([loadGames(), refreshGlobalMeta()]);
      addToast({
        type: 'success',
        title: `¡GAME MODE ULTRA activo para ${selectedGame.name}!`,
        message: `Prioridad de CPU/GPU aplicada y ${res.loweredCount} procesos secundarios atenuados.`,
      });
    } else {
      addToast({
        type: 'error',
        title: 'No se pudo activar Game Mode',
        message: res?.message || 'Intentá nuevamente.',
      });
    }
  };

  const handleDeactivate = async () => {
    setApplying(true);
    const res = await window.turboApi.deactivateGameMode();
    setApplying(false);
    await Promise.all([loadGames(), refreshGlobalMeta()]);
    addToast({
      type: 'info',
      title: 'Game Mode Ultra desactivado',
      message: res?.message || 'Prioridades de Windows restauradas.',
    });
  };

  return (
    <section className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Gamepad2 className="w-6 h-6 text-neon-400" />
            MÓDULO 2 — GAME MODE ULTRA & FPS Booster
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Prioriza CPU, GPU, RAM y disco para tu partida sin cerrar jamás el juego, su launcher,
            anti-cheat, audio, red ni antivirus.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleAddCustomExe}
            className="px-4 py-2.5 rounded-xl text-sm font-bold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 border border-slate-700 transition flex items-center gap-2"
          >
            <Plus className="w-4 h-4 text-electric-400" />
            Agregar Juego (.exe)
          </button>

          {gameData.gameModeActive ? (
            <button
              type="button"
              disabled={applying}
              onClick={handleDeactivate}
              className="px-6 py-2.5 rounded-xl text-sm font-extrabold text-white bg-rose-600 hover:bg-rose-500 shadow-lg transition flex items-center gap-2"
            >
              <Power className="w-4 h-4" />
              Desactivar Modo Juego
            </button>
          ) : (
            <button
              type="button"
              disabled={applying || !selectedGame}
              onClick={handleActivate}
              className="px-6 py-2.5 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-neon-600 to-electric-600 hover:from-neon-500 hover:to-electric-500 shadow-neon transition flex items-center gap-2"
            >
              <Zap className="w-4 h-4" />
              {applying ? 'Aplicando...' : 'ACTIVAR GAME MODE ULTRA'}
            </button>
          )}
        </div>
      </div>

      {/* Alerta si el juego seleccionado está en HDD mecánico habiendo SSD */}
      {selectedGame?.recommendMoveToSsd && (
        <div className="rounded-2xl bg-amber-500/15 border border-amber-500/40 p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-100">
            <strong>Recomendación de Almacenamiento:</strong> Detectamos que{' '}
            <span className="underline">{selectedGame.name}</span> está instalado en un disco duro
            mecánico <strong>HDD ({selectedGame.driveLetter}:)</strong> y tu PC cuenta con SSD.
            Mover este juego a tu unidad SSD eliminará tirones de carga de texturas.
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Selector de juegos instalados / perfiles con filtros */}
        <div className="lg:col-span-7 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-white">Seleccioná tu Juego Activo</h2>
            <span className="text-xs text-slate-400">
              {loading ? 'Escaneando bibliotecas...' : `${filteredGames.length} visibles`}
            </span>
          </div>

          {/* Buscador + Filtros de juegos */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
              <label htmlFor="gm_search_game" className="sr-only">
                Buscar juego
              </label>
              <input
                id="gm_search_game"
                type="text"
                value={gameSearch}
                onChange={(e) => setGameSearch(e.target.value)}
                placeholder="Buscar juego instalado o perfil..."
                className="w-full pl-10 pr-3 py-2 rounded-xl bg-obsidian-950 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-neon-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: `Todos (${gameData.games.length})` },
                {
                  id: 'installed',
                  label: `Instalados (${gameData.games.filter((g) => g.installed).length})`,
                },
                {
                  id: 'profiles',
                  label: `Perfiles (${gameData.games.filter((g) => !g.installed).length})`,
                },
                { id: 'ssd', label: 'En SSD' },
                { id: 'hdd', label: 'En HDD' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setGameFilter(f.id)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold border transition ${
                    gameFilter === f.id
                      ? 'bg-neon-500/20 text-neon-300 border-neon-500/50'
                      : 'bg-obsidian-950 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[390px] overflow-y-auto pr-1">
            {filteredGames.map((g) => {
              const isSelected = selectedGame?.id === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSelectedGameId(g.id)}
                  className={`p-4 rounded-2xl text-left border transition-all ${
                    isSelected
                      ? 'bg-gradient-to-br from-neon-500/20 to-electric-500/15 border-neon-500 shadow-neon'
                      : 'bg-obsidian-950/75 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-extrabold text-white">{g.name}</div>
                      <div className="text-xs text-slate-400 mt-0.5">{g.genre}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        g.installed
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : 'bg-slate-800 text-slate-300 border-slate-700'
                      }`}
                    >
                      {g.installed ? 'Instalado' : 'Perfil'}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <HardDrive className="w-3.5 h-3.5 text-electric-400" />
                      Unidad {g.driveLetter}: ({g.driveType})
                    </span>
                    <span className="truncate max-w-[130px]">{g.exeName || g.source}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Ajustes de FPS Booster con filtro Activados / Desactivados + GPU */}
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Cpu className="w-4 h-4 text-electric-400" />
                Ajustes FPS Booster
              </h2>

              <div className="flex items-center gap-1">
                {[
                  { id: 'all', label: 'Todos' },
                  { id: 'enabled', label: 'Activados' },
                  { id: 'disabled', label: 'Desactivados' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSwitchFilter(f.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      switchFilter === f.id
                        ? 'bg-electric-500/20 text-electric-400 border-electric-500/40'
                        : 'bg-obsidian-950 text-slate-400 border-slate-800 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredSwitches.map((opt) => (
              <label
                key={opt.key}
                htmlFor={`gm_${opt.key}`}
                className="flex items-start gap-3 p-2.5 rounded-xl bg-obsidian-950/75 border border-slate-800/80 cursor-pointer hover:border-slate-700"
              >
                <input
                  id={`gm_${opt.key}`}
                  type="checkbox"
                  checked={config[opt.key]}
                  onChange={() => setConfig((prev) => ({ ...prev, [opt.key]: !prev[opt.key] }))}
                  className="mt-1 w-4 h-4 rounded accent-purple-500"
                />
                <div className="flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-100">{opt.label}</span>
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        config[opt.key]
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {config[opt.key] ? 'Activo' : 'Inactivo'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{opt.desc}</div>
                </div>
              </label>
            ))}
          </div>

          {gameData.gpu && (
            <div className="rounded-2xl bg-gradient-to-br from-obsidian-900 to-electric-600/15 border border-electric-500/35 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-electric-400">
                  <Monitor className="w-4 h-4" />
                  {gameData.gpu.recommendations?.badge}
                </span>
              </div>
              <div className="text-sm font-bold text-white">{gameData.gpu.model}</div>
              <ul className="space-y-2 text-xs text-slate-300">
                {(gameData.gpu.recommendations?.tips || []).map((tip, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
              <div className="pt-1 flex items-center gap-1.5 text-[11px] text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-neon-400" />
                Sin modificar drivers ni claves peligrosas del registro.
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
