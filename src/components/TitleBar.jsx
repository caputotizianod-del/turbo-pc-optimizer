import React from 'react';
import {
  Zap,
  Flame,
  ShieldCheck,
  ShieldAlert,
  Gamepad2,
  Minus,
  Square,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';

function TitleBar() {
  const { isAdmin, snapshots, extremeState, requestAdminElevation } = useApp();

  return (
    <header className="h-12 bg-obsidian-950/95 border-b border-slate-800/80 flex items-center justify-between px-4 select-none app-drag z-40">
      {/* Marca y subtítulo */}
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-electric-500 to-neon-500 flex items-center justify-center shadow-electric">
          <Zap className="w-4 h-4 text-obsidian-950 fill-obsidian-950" />
        </div>
        <div className="flex items-baseline gap-2">
          <span className="font-extrabold tracking-wider text-sm bg-gradient-to-r from-white via-electric-400 to-neon-400 bg-clip-text text-transparent">
            TURBO PC
          </span>
          <span className="text-[11px] font-medium text-slate-400 hidden sm:inline">
            Tu PC más rápida en un toque
          </span>
        </div>

        {extremeState?.active && (
          <span className="ml-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-gradient-to-r from-electric-500/25 to-neon-500/25 text-electric-300 border border-electric-400/50">
            <Flame className="w-3.5 h-3.5 text-neon-400" aria-hidden="true" />
            ✓ Máxima potencia aplicada
          </span>
        )}

        {snapshots?.gameModeActive && !extremeState?.active && (
          <span className="ml-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-neon-500/20 text-neon-300 border border-neon-500/40">
            <Gamepad2 className="w-3.5 h-3.5" aria-hidden="true" />
            ✓ PC lista para jugar: {snapshots.activeGameInfo?.name || 'tu juego'}
          </span>
        )}
      </div>

      {/* Estado de permisos y botones de ventana */}
      <div className="flex items-center gap-2 app-no-drag">
        {isAdmin ? (
          <span
            title="La app puede hacer todos los arreglos"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            ✓ Permiso completo
          </span>
        ) : (
          <button
            type="button"
            onClick={requestAdminElevation}
            title="La app funciona igual. Con permiso completo puede limpiar un poco más."
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition"
          >
            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
            Dar permiso completo (opcional)
          </button>
        )}

        <div className="h-4 w-px bg-slate-800 mx-1" />

        <button
          type="button"
          aria-label="Minimizar ventana"
          onClick={() => window.turboApi?.windowMinimize()}
          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800/80 transition"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Maximizar o restaurar ventana"
          onClick={() => window.turboApi?.windowToggleMaximize()}
          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800/80 transition"
        >
          <Square className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="Cerrar aplicación"
          onClick={() => window.turboApi?.windowClose()}
          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-rose-600 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}

export default React.memo(TitleBar);
