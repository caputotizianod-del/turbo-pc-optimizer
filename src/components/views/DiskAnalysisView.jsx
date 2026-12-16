import React, { useEffect, useState, useCallback } from 'react';
import {
  HardDrive,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  Crosshair,
  RefreshCw,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { formatBytes } from '../../utils/formatters';

export default function DiskAnalysisView() {
  const { setActiveTab, runQuickCleanNow } = useApp();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [driveFilter, setDriveFilter] = useState('all'); // 'all' | 'ssd' | 'hdd' | 'alert'

  const loadAnalysis = useCallback(async () => {
    if (!window.turboApi) return;
    setLoading(true);
    const res = await window.turboApi.analyzeDisks();
    if (res && !res.error) setData(res);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadAnalysis();
  }, [loadAnalysis]);

  const totalBreakdownBytes = (data?.breakdown || []).reduce((a, b) => a + b.bytes, 0) || 1;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <HardDrive className="w-6 h-6 text-electric-400" />
            MÓDULO 5 — Análisis Inteligente de Disco
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Ocupación por unidad, detección de tecnología SSD/NVMe vs HDD y estimación de espacio
            recuperable antes de limpiar.
          </p>
        </div>

        <button
          type="button"
          onClick={loadAnalysis}
          className="px-4 py-2.5 rounded-xl text-sm font-bold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 border border-slate-700 transition flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 text-electric-400 ${loading ? 'animate-spin' : ''}`} />
          Reanalizar Unidades
        </button>
      </div>

      {/* Diagnóstico SSD vs HDD del Sistema Operativo */}
      {data && (
        <div
          className={`rounded-2xl p-4 border flex items-start gap-3 ${
            data.windowsOnHdd
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-100'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
          }`}
        >
          {data.windowsOnHdd ? (
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          )}
          <div className="text-sm">{data.windowsHddAdvice}</div>
        </div>
      )}

      {/* Filtros de Unidades */}
      {data?.drives?.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `Todas las unidades (${data.drives.length})` },
            { id: 'ssd', label: 'Solo SSD / NVMe' },
            { id: 'hdd', label: 'Solo HDD Mecánicos' },
            { id: 'alert', label: 'Con Alerta (+80%)' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setDriveFilter(f.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                driveFilter === f.id
                  ? 'bg-electric-500/20 text-electric-400 border-electric-500/50'
                  : 'bg-obsidian-900 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {/* Tarjetas de Unidades Lógicas (C:, D:, etc.) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {(data?.drives || [])
          .filter((d) => {
            if (driveFilter === 'ssd') return !d.isHdd;
            if (driveFilter === 'hdd') return d.isHdd;
            if (driveFilter === 'alert') return d.usePercent >= 80;
            return true;
          })
          .map((drive) => {
          const isCrit = drive.usePercent >= 90;
          const isWarn = drive.usePercent >= 80 && drive.usePercent < 90;

          return (
            <article
              key={drive.mount}
              className={`rounded-2xl bg-obsidian-900/90 border p-5 space-y-4 ${
                isCrit
                  ? 'border-rose-500/50'
                  : isWarn
                    ? 'border-amber-500/45'
                    : 'border-slate-800'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-extrabold text-white">
                      Unidad {drive.mount} {drive.isSystemDrive ? '(Windows)' : ''}
                    </h2>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-electric-500/15 text-electric-400 border border-electric-500/35">
                      {drive.mediaType}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {drive.model} • Sistema de archivos {drive.fsType}
                  </div>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-lg text-xs font-extrabold border ${
                    isCrit
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                      : isWarn
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {drive.capacityStatus}
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-slate-300">
                    Usado: {formatBytes(drive.usedBytes)} de {formatBytes(drive.totalBytes)}
                  </span>
                  <span className="text-electric-400">
                    Libre: {formatBytes(drive.freeBytes)} ({100 - drive.usePercent}%)
                  </span>
                </div>
                <div className="h-3 rounded-full bg-obsidian-950 overflow-hidden border border-slate-800">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      isCrit
                        ? 'bg-gradient-to-r from-rose-600 to-amber-500'
                        : isWarn
                          ? 'bg-gradient-to-r from-amber-500 to-yellow-400'
                          : 'bg-gradient-to-r from-electric-500 to-neon-500'
                    }`}
                    style={{ width: `${drive.usePercent}%` }}
                  />
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">{drive.recommendation}</p>
            </article>
          );
        })}
      </div>

      {/* Gráfico de distribución del disco + Espacio Recuperable Estimado */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-6 space-y-4">
            <h2 className="text-base font-bold text-white">
              Distribución de Espacio en Disco Principal
            </h2>

            {/* Barra apilada multicolor interactiva */}
            <div className="h-6 w-full rounded-xl overflow-hidden flex bg-obsidian-950 border border-slate-800">
              {data.breakdown.map((seg) => {
                const pct = Math.max(2, (seg.bytes / totalBreakdownBytes) * 100);
                return (
                  <div
                    key={seg.id}
                    title={`${seg.label}: ${formatBytes(seg.bytes)}`}
                    style={{ width: `${pct}%`, backgroundColor: seg.color }}
                    className="h-full transition-all hover:opacity-85"
                  />
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              {data.breakdown.map((seg) => {
                const pct = ((seg.bytes / totalBreakdownBytes) * 100).toFixed(1).replace('.', ',');
                return (
                  <div
                    key={seg.id}
                    className="p-3 rounded-xl bg-obsidian-950/75 border border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: seg.color }}
                      />
                      <span className="text-xs font-semibold text-slate-200 truncate">
                        {seg.label}
                      </span>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-extrabold text-white">
                        {formatBytes(seg.bytes)}
                      </div>
                      <div className="text-[10px] text-slate-400">{pct}%</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-2xl bg-gradient-to-br from-obsidian-900 to-electric-600/15 border border-electric-500/35 p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-3">
              <span className="text-xs font-extrabold uppercase tracking-wider text-electric-400">
                Espacio Recuperable Estimado Ahora
              </span>
              <div className="text-4xl font-black text-white">
                {formatBytes(data.estimatedRecoverableBytes)}
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Calculado a partir de cachés regenerables, temporales de Windows y shaders listos
                para limpiar sin riesgo.
              </p>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="p-3 rounded-xl bg-obsidian-950/80 border border-slate-800">
                  <div className="text-[11px] text-slate-400">Archivos Enormes (&gt;1 GB)</div>
                  <div className="text-base font-extrabold text-neon-400 mt-0.5">
                    {data.hasDeepScanData ? data.hugeFilesCount : 'Usá Cazador'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-obsidian-950/80 border border-slate-800">
                  <div className="text-[11px] text-slate-400">Duplicados Detectados</div>
                  <div className="text-base font-extrabold text-electric-400 mt-0.5">
                    {data.hasDeepScanData ? data.duplicateCount : 'Usá Cazador'}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={async () => {
                  await runQuickCleanNow({});
                  await loadAnalysis();
                }}
                className="w-full py-2.5 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-electric-600 to-neon-600 hover:from-electric-500 hover:to-neon-500 shadow-electric transition flex items-center justify-center gap-2"
              >
                <Sparkles className="w-4 h-4" />
                Limpiar Temporales Ahora
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('heavy')}
                className="w-full py-2.5 rounded-xl text-sm font-bold text-slate-200 bg-obsidian-800 hover:bg-obsidian-700 border border-slate-700 transition flex items-center justify-center gap-2"
              >
                <Crosshair className="w-4 h-4 text-neon-400" />
                Buscar Duplicados y Archivos Enormes
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
