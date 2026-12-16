import React, { useEffect, useState, useCallback } from 'react';
import {
  HeartPulse,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Thermometer,
  HardDrive,
  ShieldCheck,
} from 'lucide-react';

export default function HealthView() {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [checkFilter, setCheckFilter] = useState('all'); // 'all' | 'attention' | 'ok'

  const loadHealth = useCallback(async () => {
    if (!window.turboApi) return;
    setLoading(true);
    const res = await window.turboApi.getHealthReport();
    if (res && !res.error) setReport(res);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadHealth();
  }, [loadHealth]);

  const score = report?.score ?? 0;
  const circumference = 2 * Math.PI * 52;
  const strokeDashoffset = circumference - (score / 100) * circumference;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <HeartPulse className="w-6 h-6 text-neon-400" />
            MÓDULO 6 — Salud del Sistema y Mantenimiento Seguro
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Diagnóstico integral de Windows Update, integridad S.M.A.R.T., sensores térmicos y
            optimización según tipo de unidad (HDD vs SSD).
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={loadHealth}
          className="px-4 py-2.5 rounded-xl text-sm font-bold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 border border-slate-700 transition flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 text-electric-400 ${loading ? 'animate-spin' : ''}`} />
          Generar Nuevo Informe
        </button>
      </div>

      {loading && !report ? (
        <div className="rounded-3xl bg-obsidian-900/90 border border-slate-800 p-12 text-center text-sm text-slate-300">
          Ejecutando diagnósticos seguros de Windows Update, S.M.A.R.T. y sensores térmicos...
        </div>
      ) : report ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Anillo de Puntaje de Salud 0 a 100 */}
          <div className="lg:col-span-4 rounded-3xl bg-gradient-to-b from-obsidian-900 to-neon-600/15 border border-electric-500/30 p-6 flex flex-col items-center justify-center text-center space-y-4">
            <div className="relative w-36 h-36 flex items-center justify-center">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120">
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  stroke="#131b2e"
                  strokeWidth="10"
                  fill="transparent"
                />
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  stroke="url(#healthGrad)"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeDashoffset}
                  fill="transparent"
                  className="transition-all duration-700"
                />
                <defs>
                  <linearGradient id="healthGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#00d4ff" />
                    <stop offset="100%" stopColor="#a855f7" />
                  </linearGradient>
                </defs>
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-4xl font-black text-white">{score}</span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  de 100
                </span>
              </div>
            </div>

            <div>
              <h2 className="text-lg font-extrabold text-white">{report.gradeLabel}</h2>
              <p className="text-xs text-slate-400 mt-1">
                Informe generado sin modificar archivos críticos del sistema.
              </p>
            </div>

            {/* Tarjeta de Sensores Térmicos */}
            <div className="w-full p-4 rounded-2xl bg-obsidian-950/80 border border-slate-800 text-left space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-electric-400">
                <Thermometer className="w-4 h-4" />
                Sensores de Temperatura
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">CPU:</span>
                <span className="font-bold text-white">
                  {report.temperatures.cpuTempC
                    ? `${report.temperatures.cpuTempC} °C`
                    : 'Gestionado por BIOS'}
                </span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">GPU:</span>
                <span className="font-bold text-white">
                  {report.temperatures.gpuTempC
                    ? `${report.temperatures.gpuTempC} °C`
                    : 'En rango normal'}
                </span>
              </div>
            </div>
          </div>

          {/* Lista detallada de Verificaciones + Regla de Desfragmentación HDD vs SSD */}
          <div className="lg:col-span-8 space-y-5">
            <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-electric-400" />
                  Verificaciones de Salud del Sistema
                </h2>

                <div className="flex items-center gap-1.5">
                  {[
                    { id: 'all', label: `Todas (${report.checks.length})` },
                    {
                      id: 'attention',
                      label: `Con Aviso (${report.checks.filter((c) => c.status !== 'ok').length})`,
                    },
                    {
                      id: 'ok',
                      label: `Correctas (${report.checks.filter((c) => c.status === 'ok').length})`,
                    },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setCheckFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                        checkFilter === f.id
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
                {report.checks
                  .filter((chk) => {
                    if (checkFilter === 'attention') return chk.status !== 'ok';
                    if (checkFilter === 'ok') return chk.status === 'ok';
                    return true;
                  })
                  .map((chk) => (
                  <div
                    key={chk.id}
                    className="p-3.5 rounded-xl bg-obsidian-950/75 border border-slate-800 flex items-start gap-3"
                  >
                    {chk.status === 'ok' ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle
                        className={`w-5 h-5 shrink-0 mt-0.5 ${
                          chk.status === 'warning' ? 'text-rose-400' : 'text-amber-400'
                        }`}
                      />
                    )}
                    <div>
                      <div className="text-sm font-bold text-white">{chk.title}</div>
                      <div className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                        {chk.detail}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Protección inteligente SSD vs HDD (Desfragmentación) */}
            <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-3">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-neon-400" />
                Política Segura de Desfragmentación y TRIM
              </h2>
              <div className="space-y-2">
                {report.defragRecommendations.map((rec) => (
                  <div
                    key={rec.mount}
                    className="p-3.5 rounded-xl bg-obsidian-950/75 border border-slate-800 flex items-center justify-between gap-4"
                  >
                    <div className="text-xs text-slate-300 leading-relaxed">{rec.advice}</div>
                    <span
                      className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-extrabold border ${
                        rec.canDefrag
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                          : 'bg-electric-500/15 text-electric-400 border-electric-500/35'
                      }`}
                    >
                      {rec.canDefrag ? 'HDD: Desfragmentable' : 'SSD: Protección TRIM'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
