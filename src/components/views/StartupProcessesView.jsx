import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Cpu,
  Rocket,
  Activity,
  Sparkles,
  RefreshCw,
  ShieldAlert,
  XOctagon,
  Search,
  Filter,
  CheckSquare,
  Square,
  Zap,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import ConfirmModal from '../ConfirmModal';
import { formatBytes, getImpactBadgeStyle } from '../../utils/formatters';

export default function StartupProcessesView() {
  const { addToast, refreshGlobalMeta, refreshTelemetry } = useApp();

  // 3 secciones: 'startup' | 'unnecessary' | 'processes'
  const [subTab, setSubTab] = useState('startup');

  // Datos
  const [startupList, setStartupList] = useState([]);
  const [processList, setProcessList] = useState([]);
  const [unnecessaryData, setUnnecessaryData] = useState({
    groups: [],
    totalGroups: 0,
    totalInstances: 0,
    totalRecoverableBytes: 0,
  });
  const [selectedUnnecessaryIds, setSelectedUnnecessaryIds] = useState(new Set());

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [cleaningUnnecessary, setCleaningUnnecessary] = useState(false);

  // Filtros generales y específicos
  const [search, setSearch] = useState('');
  const [startupStateFilter, setStartupStateFilter] = useState('all'); // 'all' | 'enabled' | 'disabled'
  const [startupImpactFilter, setStartupImpactFilter] = useState('all'); // 'all' | 'Alto' | 'Medio' | 'Bajo'
  const [unnecessaryFilter, setUnnecessaryFilter] = useState('all'); // 'all' | 'selected' | 'unselected' | 'heavy'
  const [processTypeFilter, setProcessTypeFilter] = useState('all'); // 'all' | 'closable' | 'unnecessary' | 'critical'
  const [processSort, setProcessSort] = useState('ram'); // 'ram' | 'cpu' | 'name'

  const [confirmKill, setConfirmKill] = useState({ open: false, proc: null });

  const loadData = useCallback(async (preserveSelection = false) => {
    if (!window.turboApi) return;
    setLoading(true);
    const [sList, pList, uData] = await Promise.all([
      window.turboApi.getStartupItems(),
      window.turboApi.getRunningProcesses(),
      window.turboApi.getUnnecessaryProcesses(),
    ]);
    if (Array.isArray(sList)) setStartupList(sList);
    if (Array.isArray(pList)) setProcessList(pList);
    if (uData && Array.isArray(uData.groups)) {
      setUnnecessaryData(uData);
      if (!preserveSelection) {
        setSelectedUnnecessaryIds(new Set(uData.groups.map((g) => g.id)));
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  // Cambiar estado de un programa de arranque y re-verificar contra el Registro real
  const handleToggleStartup = async (item) => {
    if (busyId) return;
    setBusyId(item.id);
    const nextState = !item.enabled;

    const res = await window.turboApi.toggleStartupItem(item, nextState);
    if (res && res.ok) {
      // Recargar desde el Registro de Windows para reflejar el estado real verificado
      const freshStartup = await window.turboApi.getStartupItems();
      if (Array.isArray(freshStartup)) {
        setStartupList(freshStartup);
      }
      await refreshGlobalMeta();
      addToast({
        type: 'success',
        title: nextState ? 'Activado en el arranque' : 'Desactivado del arranque',
        message: res.message,
      });
    } else {
      addToast({
        type: 'warning',
        title: 'No se pudo cambiar el inicio',
        message: res?.message || 'Requiere permisos de Administrador.',
      });
    }
    setBusyId(null);
  };

  // Desactivar en bloque los inicios activos de Impacto Alto (solo ámbito Usuario sin Admin o todos si es Admin)
  const handleDisableHighImpactStartups = async () => {
    const targets = startupList.filter((s) => s.enabled && s.impact === 'Alto');
    if (targets.length === 0) {
      addToast({
        type: 'info',
        title: 'Arranque ya optimizado',
        message: 'No quedan programas de impacto Alto activados en el inicio.',
      });
      return;
    }

    setBusyId('batch_high');
    let count = 0;
    for (const item of targets) {
      const r = await window.turboApi.toggleStartupItem(item, false);
      if (r && r.ok) count += 1;
    }
    const freshStartup = await window.turboApi.getStartupItems();
    if (Array.isArray(freshStartup)) setStartupList(freshStartup);
    await refreshGlobalMeta();
    setBusyId(null);

    addToast({
      type: 'success',
      title: `Se desactivaron ${count} inicios pesados`,
      message: 'Tu próximo encendido de Windows será notablemente más rápido.',
    });
  };

  // Limpiar procesos innecesarios seleccionados
  const toggleUnnecessaryId = (id) => {
    setSelectedUnnecessaryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCleanSelectedUnnecessary = async () => {
    const exeNames = unnecessaryData.groups
      .filter((g) => selectedUnnecessaryIds.has(g.id))
      .map((g) => g.exeName);

    if (exeNames.length === 0) {
      addToast({
        type: 'info',
        title: 'Ningún proceso seleccionado',
        message: 'Marcá al menos una aplicación innecesaria para cerrar.',
      });
      return;
    }

    setCleaningUnnecessary(true);
    const res = await window.turboApi.cleanUnnecessaryProcesses(exeNames);
    await Promise.all([loadData(false), refreshGlobalMeta(), refreshTelemetry()]);
    setCleaningUnnecessary(false);

    if (res && res.ok) {
      addToast({
        type: 'success',
        title: `¡Liberaste ${formatBytes(res.freedBytes)} de RAM!`,
        message: res.message,
      });
    } else {
      addToast({
        type: 'info',
        title: 'Revisión completada',
        message: res?.message || 'Los procesos ya habían finalizado.',
      });
    }
  };

  // Finalizar proceso individual
  const executeKillProcess = async () => {
    const proc = confirmKill.proc;
    setConfirmKill({ open: false, proc: null });
    if (!proc) return;

    if (proc.isCritical) {
      addToast({
        type: 'warning',
        title: 'Proceso crítico protegido',
        message: `"${proc.name}" es esencial para Windows y no debe cerrarse.`,
      });
      return;
    }

    const res = await window.turboApi.terminateProcess(proc.pid, proc.name, false);
    if (res && res.ok) {
      await Promise.all([loadData(true), refreshGlobalMeta(), refreshTelemetry()]);
      addToast({
        type: 'success',
        title: 'Proceso finalizado por completo',
        message: res.message,
      });
    } else {
      addToast({
        type: 'error',
        title: 'No se pudo cerrar el proceso',
        message: res?.message || 'Acceso denegado por Windows.',
      });
    }
  };

  // Contadores de estado en Arranque
  const enabledStartupCount = useMemo(
    () => startupList.filter((s) => s.enabled).length,
    [startupList]
  );
  const disabledStartupCount = useMemo(
    () => startupList.filter((s) => !s.enabled).length,
    [startupList]
  );

  const q = search.trim().toLowerCase();

  const filteredStartup = useMemo(() => {
    return startupList.filter((s) => {
      if (startupStateFilter === 'enabled' && !s.enabled) return false;
      if (startupStateFilter === 'disabled' && s.enabled) return false;
      if (startupImpactFilter !== 'all' && s.impact !== startupImpactFilter) return false;
      if (q && !`${s.name} ${s.command} ${s.scope}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [startupList, startupStateFilter, startupImpactFilter, q]);

  const filteredUnnecessaryGroups = useMemo(() => {
    return unnecessaryData.groups.filter((g) => {
      const isSel = selectedUnnecessaryIds.has(g.id);
      if (unnecessaryFilter === 'selected' && !isSel) return false;
      if (unnecessaryFilter === 'unselected' && isSel) return false;
      if (unnecessaryFilter === 'heavy' && g.totalMemMB < 50) return false;
      if (q && !`${g.exeName} ${g.reason}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [unnecessaryData.groups, selectedUnnecessaryIds, unnecessaryFilter, q]);

  const selectedUnnecessaryBytes = useMemo(() => {
    return unnecessaryData.groups
      .filter((g) => selectedUnnecessaryIds.has(g.id))
      .reduce((acc, g) => acc + g.totalMemBytes, 0);
  }, [unnecessaryData.groups, selectedUnnecessaryIds]);

  const filteredProcesses = useMemo(() => {
    const list = processList.filter((p) => {
      if (processTypeFilter === 'closable' && p.isCritical) return false;
      if (processTypeFilter === 'unnecessary' && !p.isUnnecessary) return false;
      if (processTypeFilter === 'critical' && !p.isCritical) return false;
      if (q && !`${p.name} ${p.pid} ${p.path}`.toLowerCase().includes(q)) return false;
      return true;
    });

    list.sort((a, b) => {
      if (processSort === 'cpu') return b.cpu - a.cpu || b.memMB - a.memMB;
      if (processSort === 'name') return a.name.localeCompare(b.name);
      return b.memMB - a.memMB;
    });
    return list;
  }, [processList, processTypeFilter, processSort, q]);

  return (
    <section className="space-y-5">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Cpu className="w-6 h-6 text-electric-400" />
            MÓDULO 4 — Gestor de Arranque, Limpiador y Procesos
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Controlá qué arranca con Windows (verificado directo en el Registro), limpiá procesos
            innecesarios en 1 clic y monitoreá el consumo en vivo.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadData(true)}
          className="px-4 py-2.5 rounded-xl text-sm font-bold bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 border border-slate-700 transition flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 text-electric-400 ${loading ? 'animate-spin' : ''}`} />
          Actualizar Estado
        </button>
      </div>

      {/* Selector de las 3 Sub-Secciones + Buscador */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap p-1 rounded-2xl bg-obsidian-900 border border-slate-800 gap-1">
          <button
            type="button"
            onClick={() => setSubTab('startup')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 ${
              subTab === 'startup'
                ? 'bg-gradient-to-r from-electric-600 to-neon-600 text-white shadow-electric'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Rocket className="w-4 h-4" />
            Programas de Inicio ({startupList.length})
          </button>

          <button
            type="button"
            onClick={() => setSubTab('unnecessary')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 ${
              subTab === 'unnecessary'
                ? 'bg-gradient-to-r from-neon-600 to-electric-600 text-white shadow-neon'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sparkles className="w-4 h-4 text-neon-300" />
            Limpiar Procesos Innecesarios ({unnecessaryData.totalGroups})
          </button>

          <button
            type="button"
            onClick={() => setSubTab('processes')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 ${
              subTab === 'processes'
                ? 'bg-gradient-to-r from-electric-600 to-neon-600 text-white shadow-electric'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Activity className="w-4 h-4" />
            Todos los Procesos ({processList.length})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
          <label htmlFor="mod4_search" className="sr-only">
            Buscar programa o proceso
          </label>
          <input
            id="mod4_search"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre o ruta..."
            className="w-full pl-10 pr-3 py-2 rounded-xl bg-obsidian-900 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-electric-500"
          />
        </div>
      </div>

      {/* ===================================================================== */}
      {/* SUB-VISTA 1: PROGRAMAS DE INICIO CON FILTROS ACTIVADOS / DESACTIVADOS */}
      {/* ===================================================================== */}
      {subTab === 'startup' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
            {/* Píldoras de Estado: Todos / Activados / Desactivados */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-400 inline-flex items-center gap-1 mr-1">
                <Filter className="w-3.5 h-3.5 text-electric-400" />
                Estado:
              </span>
              {[
                { id: 'all', label: `Todos (${startupList.length})` },
                { id: 'enabled', label: `Activados (${enabledStartupCount})` },
                { id: 'disabled', label: `Desactivados (${disabledStartupCount})` },
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStartupStateFilter(pill.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                    startupStateFilter === pill.id
                      ? 'bg-electric-500/20 text-electric-400 border-electric-500/50'
                      : 'bg-obsidian-950 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {pill.label}
                </button>
              ))}

              <div className="h-5 w-px bg-slate-800 mx-1 hidden sm:block" />

              {/* Filtro por Impacto */}
              <label htmlFor="startup_impact_select" className="sr-only">
                Filtrar por impacto
              </label>
              <select
                id="startup_impact_select"
                value={startupImpactFilter}
                onChange={(e) => setStartupImpactFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-obsidian-950 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-neon-500"
              >
                <option value="all">Todos los impactos</option>
                <option value="Alto">Impacto Alto</option>
                <option value="Medio">Impacto Medio</option>
                <option value="Bajo">Impacto Bajo</option>
              </select>
            </div>

            <button
              type="button"
              disabled={busyId !== null}
              onClick={handleDisableHighImpactStartups}
              className="px-4 py-2 rounded-xl text-xs font-extrabold text-white bg-gradient-to-r from-neon-600 to-electric-600 hover:from-neon-500 hover:to-electric-500 transition flex items-center gap-1.5 disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5" />
              Desactivar inicios de Impacto Alto
            </button>
          </div>

          <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 overflow-hidden">
            <div className="divide-y divide-slate-800/75 max-h-[470px] overflow-y-auto">
              {filteredStartup.map((item) => {
                const isBusy = busyId === item.id;
                return (
                  <div
                    key={item.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-obsidian-800/40 transition"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-bold text-white">{item.name}</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            item.enabled
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                          }`}
                        >
                          {item.enabled ? 'ACTIVADO' : 'DESACTIVADO'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${getImpactBadgeStyle(
                            item.impact
                          )}`}
                        >
                          Impacto: {item.impact}
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-obsidian-800 text-slate-400 border border-slate-700">
                          {item.scope}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 truncate mt-1" title={item.command}>
                        {item.command}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleToggleStartup(item)}
                        className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition min-w-[120px] ${
                          item.enabled
                            ? 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border-rose-500/35'
                            : 'bg-electric-500/20 hover:bg-electric-500/30 text-electric-400 border-electric-500/40'
                        }`}
                      >
                        {isBusy
                          ? 'Guardando...'
                          : item.enabled
                            ? 'Desactivar'
                            : 'Activar'}
                      </button>
                    </div>
                  </div>
                );
              })}

              {!loading && filteredStartup.length === 0 && (
                <div className="py-12 text-center text-sm text-slate-400">
                  No hay programas de inicio en el filtro seleccionado.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-VISTA 2: APARTADO DEDICADO "LIMPIAR PROCESOS INNECESARIOS"        */}
      {/* ===================================================================== */}
      {subTab === 'unnecessary' && (
        <div className="space-y-4">
          {/* Banner superior con RAM recuperable y botón de limpieza */}
          <div className="rounded-2xl bg-gradient-to-r from-obsidian-900 via-neon-600/15 to-electric-600/15 border border-neon-500/40 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-extrabold uppercase tracking-wider text-neon-300">
                Detector de Procesos Prescindibles en Segundo Plano
              </div>
              <h2 className="text-lg font-extrabold text-white">
                {unnecessaryData.totalGroups > 0
                  ? `${unnecessaryData.totalGroups} aplicaciones innecesarias abiertas (${unnecessaryData.totalInstances} subprocesos)`
                  : '¡Excelente! No hay procesos innecesarios consumiendo recursos ahora'}
              </h2>
              <p className="text-xs text-slate-300">
                RAM recuperable estimada en seleccionados:{' '}
                <strong className="text-electric-400">
                  {formatBytes(selectedUnnecessaryBytes)}
                </strong>{' '}
                • Nunca toca procesos de Windows, drivers, audio, antivirus ni tus juegos.
              </p>
            </div>

            <button
              type="button"
              disabled={cleaningUnnecessary || selectedUnnecessaryIds.size === 0}
              onClick={handleCleanSelectedUnnecessary}
              className="px-6 py-3 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-neon-600 to-electric-600 hover:from-neon-500 hover:to-electric-500 shadow-neon transition flex items-center gap-2 disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {cleaningUnnecessary
                ? 'Cerrando procesos...'
                : `Limpiar Procesos Innecesarios (${selectedUnnecessaryIds.size})`}
            </button>
          </div>

          {/* Barra de filtros del limpiador de procesos */}
          <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'all', label: `Todos (${unnecessaryData.groups.length})` },
                { id: 'selected', label: `Seleccionados (${selectedUnnecessaryIds.size})` },
                {
                  id: 'unselected',
                  label: `Desmarcados (${Math.max(0, unnecessaryData.groups.length - selectedUnnecessaryIds.size)})`,
                },
                { id: 'heavy', label: 'Alto Consumo (> 50 MB)' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setUnnecessaryFilter(f.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                    unnecessaryFilter === f.id
                      ? 'bg-neon-500/20 text-neon-300 border-neon-500/50'
                      : 'bg-obsidian-950 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {unnecessaryData.groups.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (selectedUnnecessaryIds.size === unnecessaryData.groups.length) {
                    setSelectedUnnecessaryIds(new Set());
                  } else {
                    setSelectedUnnecessaryIds(new Set(unnecessaryData.groups.map((g) => g.id)));
                  }
                }}
                className="text-xs font-bold text-electric-400 hover:text-electric-300 inline-flex items-center gap-1.5"
              >
                {selectedUnnecessaryIds.size === unnecessaryData.groups.length ? (
                  <>
                    <CheckSquare className="w-4 h-4" /> Desmarcar todos
                  </>
                ) : (
                  <>
                    <Square className="w-4 h-4" /> Seleccionar todos
                  </>
                )}
              </button>
            )}
          </div>

          <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 divide-y divide-slate-800/75 max-h-[430px] overflow-y-auto">
            {filteredUnnecessaryGroups.map((grp) => {
              const checked = selectedUnnecessaryIds.has(grp.id);
              return (
                <label
                  key={grp.id}
                  htmlFor={`unnec_${grp.id}`}
                  className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer hover:bg-obsidian-800/45 transition ${
                    checked ? 'bg-neon-500/5' : ''
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <input
                      id={`unnec_${grp.id}`}
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleUnnecessaryId(grp.id)}
                      className="mt-1 w-4 h-4 rounded accent-purple-500 shrink-0"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-white">{grp.exeName}</span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-obsidian-800 text-electric-400 border border-slate-700">
                          {grp.instances} {grp.instances === 1 ? 'proceso' : 'subprocesos'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">{grp.reason}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0 pl-7 sm:pl-0">
                    <div className="text-right">
                      <div className="text-sm font-extrabold text-neon-300">{grp.totalMemMB} MB</div>
                      <div className="text-[11px] text-slate-400">CPU: {grp.totalCpu}%</div>
                    </div>
                  </div>
                </label>
              );
            })}

            {filteredUnnecessaryGroups.length === 0 && (
              <div className="py-12 text-center text-sm text-slate-400">
                No hay procesos innecesarios que mostrar con este filtro.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-VISTA 3: MONITOR COMPLETO DE PROCESOS CON FILTROS Y ORDENAMIENTO  */}
      {/* ===================================================================== */}
      {subTab === 'processes' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-400 inline-flex items-center gap-1 mr-1">
                <Filter className="w-3.5 h-3.5 text-electric-400" />
                Mostrar:
              </span>
              {[
                { id: 'all', label: `Todos (${processList.length})` },
                {
                  id: 'closable',
                  label: `Cerrables de Usuario (${processList.filter((p) => !p.isCritical).length})`,
                },
                {
                  id: 'unnecessary',
                  label: `Innecesarios (${processList.filter((p) => p.isUnnecessary).length})`,
                },
                {
                  id: 'critical',
                  label: `Sistema Protegido (${processList.filter((p) => p.isCritical).length})`,
                },
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setProcessTypeFilter(pill.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                    processTypeFilter === pill.id
                      ? 'bg-electric-500/20 text-electric-400 border-electric-500/50'
                      : 'bg-obsidian-950 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="proc_sort" className="text-xs font-bold text-slate-400">
                Ordenar:
              </label>
              <select
                id="proc_sort"
                value={processSort}
                onChange={(e) => setProcessSort(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-obsidian-950 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-electric-500"
              >
                <option value="ram">Mayor uso de RAM</option>
                <option value="cpu">Mayor uso de CPU</option>
                <option value="name">Nombre (A-Z)</option>
              </select>
            </div>
          </div>

          <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 overflow-hidden">
            <div className="overflow-x-auto max-h-[470px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-obsidian-950 border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-3 px-4 font-bold">Proceso</th>
                    <th className="py-3 px-3 font-bold">PID</th>
                    <th className="py-3 px-3 font-bold">CPU</th>
                    <th className="py-3 px-3 font-bold">Memoria RAM</th>
                    <th className="py-3 px-3 font-bold">Clasificación</th>
                    <th className="py-3 px-4 font-bold text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredProcesses.map((proc) => (
                    <tr key={proc.pid} className="hover:bg-obsidian-800/45">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-100">{proc.name}</div>
                        {proc.unnecessaryReason ? (
                          <div className="text-[11px] text-neon-300">{proc.unnecessaryReason}</div>
                        ) : proc.path ? (
                          <div
                            className="text-[11px] text-slate-500 truncate max-w-xs"
                            title={proc.path}
                          >
                            {proc.path}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-3 px-3 text-slate-400">{proc.pid}</td>
                      <td className="py-3 px-3 font-bold text-electric-400">{proc.cpu}%</td>
                      <td className="py-3 px-3 font-extrabold text-neon-300">
                        {proc.memMB} MB ({proc.memPercent}%)
                      </td>
                      <td className="py-3 px-3">
                        {proc.isCritical ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35">
                            <ShieldAlert className="w-3 h-3" />
                            Sistema Protegido
                          </span>
                        ) : proc.isUnnecessary ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-neon-500/20 text-neon-300 border border-neon-500/35">
                            Innecesario
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-800 text-slate-300 border border-slate-700">
                            Aplicación Usuario
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setConfirmKill({ open: true, proc })}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition inline-flex items-center gap-1 ${
                            proc.isCritical
                              ? 'bg-obsidian-800 text-slate-500 border-slate-800 hover:border-amber-500/40 hover:text-amber-300'
                              : 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border-rose-500/35'
                          }`}
                        >
                          <XOctagon className="w-3.5 h-3.5" />
                          Finalizar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Diálogo de confirmación o advertencia crítica del sistema */}
      <ConfirmModal
        open={confirmKill.open}
        title={
          confirmKill.proc?.isCritical
            ? '¡Advertencia de Proceso del Sistema!'
            : `¿Finalizar por completo ${confirmKill.proc?.name}?`
        }
        highlightBanner={
          confirmKill.proc?.isCritical
            ? `"${confirmKill.proc?.name}" es un proceso crítico de Windows, seguridad, audio o drivers. TURBO PC bloquea su cierre para evitar pantallazos o fallos del sistema.`
            : `Se cerrará el árbol completo de ${confirmKill.proc?.name} liberando su memoria RAM y evitando que sus subprocesos se vuelvan a abrir solos.`
        }
        description={
          confirmKill.proc?.isCritical
            ? 'Por tu seguridad, elegí únicamente aplicaciones secundarias o usá la pestaña «Limpiar Procesos Innecesarios».'
            : 'Asegurate de haber guardado cualquier trabajo abierto en esa aplicación antes de finalizarla.'
        }
        confirmLabel={confirmKill.proc?.isCritical ? 'Entendido' : 'Finalizar Aplicación'}
        variant={confirmKill.proc?.isCritical ? 'safe' : 'danger'}
        onConfirm={executeKillProcess}
        onCancel={() => setConfirmKill({ open: false, proc: null })}
      />
    </section>
  );
}
