import React, { useEffect, useState, useCallback } from 'react';
import {
  History,
  RotateCcw,
  CheckCircle2,
  Clock,
  FolderOpen,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import ConfirmModal from '../ConfirmModal';
import { formatBytes, formatDateTime } from '../../utils/formatters';

export default function HistoryRestoreView() {
  const {
    systemStatus,
    runRestoreAllChanges,
    isOptimizingAll,
  } = useApp();

  const [historyList, setHistoryList] = useState([]);
  const [ledgerList, setLedgerList] = useState([]);
  const [stateFilter, setStateFilter] = useState('ALL');
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);

  const loadAllHistory = useCallback(async () => {
    if (!window.turboApi) return;
    const [h, ledger] = await Promise.all([
      window.turboApi.getHistory(),
      window.turboApi.getChangeLedger
        ? window.turboApi.getChangeLedger()
        : window.turboApi.getRealDiagnostics().then((d) => d?.recentChanges || []),
    ]);
    if (Array.isArray(h)) setHistoryList(h);
    if (Array.isArray(ledger)) setLedgerList(ledger);
  }, []);

  useEffect(() => {
    loadAllHistory();
  }, [loadAllHistory]);

  const handleConfirmRestore = async () => {
    setConfirmRestoreOpen(false);
    await runRestoreAllChanges();
    await loadAllHistory();
  };

  const filteredLedger = ledgerList.filter((item) => {
    if (stateFilter === 'ALL') return true;
    return item.reversionState === stateFilter;
  });

  return (
    <section className="space-y-6">
      {/* Cabecera y Botón RESTAURAR PC ORIGINAL */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <History className="w-7 h-7 text-electric-400" />
            Historial de Cambios y Restauración Original
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Bitácora persistente tras cerrar la app y reiniciar Windows (`backup_pre_extremo.json`, `historial_cambios.json` y `estado_actual.json`).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => window.turboApi?.openDataDir && window.turboApi.openDataDir()}
            className="px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-200 bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 transition flex items-center gap-1.5"
          >
            <FolderOpen className="w-4 h-4 text-electric-400" />
            Ver Archivos JSON
          </button>

          <button
            type="button"
            disabled={isOptimizingAll}
            onClick={() => setConfirmRestoreOpen(true)}
            className="px-5 py-2.5 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-electric-600 to-neon-600 hover:from-electric-500 hover:to-neon-500 shadow-electric disabled:opacity-60 transition flex items-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            RESTAURAR PC ORIGINAL
          </button>
        </div>
      </div>

      {/* Resumen persistente en estado_actual.json */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="p-4 rounded-2xl bg-obsidian-900/90 border border-slate-800">
          <div className="text-xs text-slate-400">Última optimización</div>
          <div className="text-sm font-extrabold text-white mt-1">
            {systemStatus?.lastOptimizationAt
              ? formatDateTime(systemStatus.lastOptimizationAt)
              : 'Sin optimización previa'}
          </div>
          {systemStatus?.lastOptimizationType && (
            <div className="text-[11px] text-electric-400 mt-0.5">{systemStatus.lastOptimizationType}</div>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-obsidian-900/90 border border-slate-800">
          <div className="text-xs text-slate-400">Puntaje y Estado</div>
          <div className="text-sm font-extrabold text-emerald-400 mt-1">
            {systemStatus?.optimizationScore ?? 50}/100 • {systemStatus?.systemStatusLabel}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-obsidian-900/90 border border-slate-800">
          <div className="text-xs text-slate-400">Cuello de botella guardado</div>
          <div className="text-sm font-extrabold text-white mt-1 truncate">
            {systemStatus?.bottleneckLabel || 'Ninguno'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-obsidian-900/90 border border-slate-800">
          <div className="text-xs text-slate-400">Espacio real y Juegos</div>
          <div className="text-sm font-extrabold text-neon-400 mt-1">
            {formatBytes(systemStatus?.spaceFreedBytes || 0)} • {systemStatus?.optimizedGamesCount || 0} juego(s)
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Bitácora técnica auditable (historial_cambios.json: valor anterior -> valor nuevo) */}
        <div className="lg:col-span-7 rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              Cambios del Sistema (Valor Anterior y Nuevo)
            </h2>

            <label htmlFor="ledger_state_filter" className="sr-only">
              Filtrar estado de reversión
            </label>
            <select
              id="ledger_state_filter"
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-obsidian-950 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-electric-500"
            >
              <option value="ALL">Todos los registros</option>
              <option value="ACTIVO">Activos (Reversibles)</option>
              <option value="REVERTIDO">Revertidos</option>
            </select>
          </div>

          {filteredLedger.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              No hay registros en este filtro todavía.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
              {filteredLedger.map((entry, idx) => (
                <div
                  key={entry.id || idx}
                  className="p-3.5 rounded-xl bg-obsidian-950/90 border border-slate-800 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-white">
                      [{entry.category}] {entry.label}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                        entry.reversionState === 'ACTIVO'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                          : entry.reversionState === 'REVERTIDO'
                            ? 'bg-slate-800 text-slate-300'
                            : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {entry.reversionState}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="p-2 rounded-lg bg-obsidian-900 border border-slate-800/80">
                      <span className="text-slate-500 block text-[10px] font-bold">ANTES:</span>
                      <span className="text-slate-300 break-words">{entry.previousValue}</span>
                    </div>
                    <div className="p-2 rounded-lg bg-obsidian-900 border border-slate-800/80">
                      <span className="text-electric-400 block text-[10px] font-bold">DESPUÉS:</span>
                      <span className="text-white break-words">{entry.newValue}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="truncate">{entry.commandOrApi}</span>
                    <span className="shrink-0">{formatDateTime(entry.timestamp)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Historial cronológico de ejecuciones */}
        <div className="lg:col-span-5 rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-4">
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <Clock className="w-5 h-5 text-electric-400" />
            Sesiones Ejecutadas ({historyList.length})
          </h2>

          {historyList.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Todavía no se registraron sesiones.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
              {historyList.map((entry) => (
                <div
                  key={entry.id}
                  className="p-3.5 rounded-xl bg-obsidian-950/90 border border-slate-800 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-electric-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      [{entry.module}] {entry.title}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{entry.details}</p>
                  <div className="text-[11px] text-slate-500">{formatDateTime(entry.timestamp)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={confirmRestoreOpen}
        title="¿Restaurar PC Original?"
        highlightBanner="Se revertirán el plan de energía, efectos visuales, programas de inicio, servicios seguros, ajustes de privacidad, red/DNS y todos los perfiles de juegos a sus valores originales."
        description="El archivo backup_pre_extremo.json se conservará auditado con estado REVERTIDO."
        confirmLabel="Sí, restaurar PC original"
        onConfirm={handleConfirmRestore}
        onCancel={() => setConfirmRestoreOpen(false)}
      />
    </section>
  );
}
