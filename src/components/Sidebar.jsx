import React from 'react';
import {
  LayoutDashboard,
  Gamepad2,
  Activity,
  History,
  ArchiveRestore,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatBytes } from '../utils/formatters';

/**
 * BARRA LATERAL UNIVERSAL — SIN PESTAÑAS NUEVAS NI SATURACIÓN VISUAL
 * Exactamente las 5 secciones esenciales:
 * 1. Dashboard
 * 2. Mis Juegos
 * 3. Diagnóstico Real
 * 4. Historial
 * 5. Papelera Segura
 */
const NAV_ITEMS = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    subtitle: 'Estado y OPTIMIZAR TODO',
    icon: LayoutDashboard,
  },
  {
    id: 'games',
    label: 'Mis Juegos',
    subtitle: 'Todos tus juegos y GPU',
    icon: Gamepad2,
    badgeKey: 'games',
  },
  {
    id: 'diagnostics',
    label: 'Diagnóstico Real',
    subtitle: 'Datos en vivo y XMP',
    icon: Activity,
  },
  {
    id: 'history',
    label: 'Historial',
    subtitle: 'Cambios y restauración',
    icon: History,
  },
  {
    id: 'trash',
    label: 'Papelera Segura',
    subtitle: 'Resguardo de 7 días',
    icon: ArchiveRestore,
    badgeKey: 'trash',
  },
];

function Sidebar() {
  const {
    activeTab,
    setActiveTab,
    lifetimeStats,
    safeTrashItems,
    detectedGames = [],
    universalAnalysis,
    isAdmin,
    requestAdminElevation,
  } = useApp();

  const gpuVendor = universalAnalysis?.gpu?.vendor || 'GENERIC';
  const gpuBadgeClass =
    gpuVendor === 'NVIDIA'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
      : gpuVendor === 'AMD'
        ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
        : 'bg-electric-500/15 text-electric-400 border-electric-500/40';

  return (
    <aside className="w-64 shrink-0 bg-obsidian-900/95 border-r border-slate-800/80 flex flex-col justify-between p-4 overflow-y-auto">
      <div className="space-y-4">
        <nav aria-label="Navegación principal" className="space-y-1.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const badgeCount =
              item.badgeKey === 'games'
                ? detectedGames.filter((g) => g.installed).length
                : item.badgeKey === 'trash'
                  ? safeTrashItems.length
                  : 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-left transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-electric-400 ${
                  isActive
                    ? 'bg-gradient-to-r from-electric-500/20 to-neon-500/20 text-white border border-electric-500/45 shadow-electric'
                    : 'text-slate-300 hover:text-white hover:bg-obsidian-800/85 border border-transparent'
                }`}
              >
                <Icon
                  className={`w-5 h-5 shrink-0 ${
                    isActive ? 'text-electric-400' : 'text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-extrabold tracking-wide truncate">
                    {item.label}
                  </span>
                  <span className="block text-xs text-slate-400 truncate">
                    {item.subtitle}
                  </span>
                </span>
                {badgeCount > 0 && (
                  <span
                    className={`px-2 py-0.5 text-xs font-extrabold rounded-full border ${
                      item.badgeKey === 'trash'
                        ? 'bg-neon-500/20 text-neon-400 border-neon-500/40'
                        : 'bg-electric-500/20 text-electric-400 border-electric-500/40'
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Tarjeta compacta de GPU detectada (Verde NVIDIA / Rojo AMD / Azul Intel) */}
        {universalAnalysis?.gpu?.model && (
          <div className={`rounded-xl border p-3 ${gpuBadgeClass}`}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-85">
              GPU Detectada ({gpuVendor})
            </div>
            <div className="text-xs font-extrabold text-white truncate mt-0.5">
              {universalAnalysis.gpu.model}
            </div>
            {universalAnalysis.gpu.driverVersion && (
              <div className="text-[11px] opacity-80 mt-0.5">
                Driver {universalAnalysis.gpu.driverVersion}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="space-y-3 mt-4">
        {/* Indicador de Administrador */}
        {isAdmin ? (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 font-semibold">
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            Modo Administrador Activo
          </div>
        ) : (
          <button
            type="button"
            onClick={requestAdminElevation}
            className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/35 text-xs text-amber-200 font-bold transition text-left"
          >
            <span className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              Abrir como Admin
            </span>
            <span className="text-[11px] underline">Activar</span>
          </button>
        )}

        {/* Espacio real liberado acumulado */}
        <div className="rounded-2xl bg-obsidian-850 border border-slate-800 p-3.5 space-y-1">
          <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-electric-400" aria-hidden="true" />
            Espacio real recuperado
          </span>
          <div className="text-xl font-extrabold text-electric-400">
            {formatBytes(lifetimeStats.totalBytesFreed || 0)}
          </div>
          <p className="text-xs text-slate-400">
            100% reversible • Cero humo
          </p>
        </div>
      </div>
    </aside>
  );
}

export default React.memo(Sidebar);
