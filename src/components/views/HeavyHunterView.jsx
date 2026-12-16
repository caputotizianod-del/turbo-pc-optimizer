import React, { useState, useMemo } from 'react';
import {
  Crosshair,
  Search,
  Trash2,
  ShieldAlert,
  FolderOpen,
  EyeOff,
  RotateCcw,
  ArchiveRestore,
  Filter,
  ArrowUpDown,
  CheckSquare,
  Square,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import ConfirmModal from '../ConfirmModal';
import {
  formatBytes,
  formatDateTime,
  formatRelativeAge,
  getOldestMonthsAmong,
  getRiskBadgeStyle,
} from '../../utils/formatters';

const CATEGORIES = [
  'Todas',
  'Archivos Grandes',
  'Instaladores y Comprimidos',
  'Archivos Duplicados',
  'Duplicados Multimedia y Docs',
  'Videos y Grabaciones',
  'Juegos Instalados',
  'Programas Pesados',
  'Cachés de Apps',
  'Temporales Profundos',
  'Restos Desinstalados',
  'Descargas Antiguas',
  'Logs y Crash Dumps',
];

const AGE_FILTERS = [
  { id: 'all', label: 'Cualquier fecha', days: 0 },
  { id: '30d', label: 'No usado en 30 días', days: 30 },
  { id: '90d', label: 'No usado en 90 días', days: 90 },
  { id: '180d', label: 'No usado en 6 meses', days: 180 },
];

const SIZE_FILTERS = [
  { id: 'all', label: 'Todos los tamaños', minBytes: 0 },
  { id: '100mb', label: 'Mayor a 100 MB', minBytes: 100 * 1024 * 1024 },
  { id: '500mb', label: 'Mayor a 500 MB', minBytes: 500 * 1024 * 1024 },
  { id: '1gb', label: 'Mayor a 1 GB', minBytes: 1024 ** 3 },
  { id: '5gb', label: 'Mayor a 5 GB', minBytes: 5 * 1024 ** 3 },
  { id: '10gb', label: 'Mayor a 10 GB', minBytes: 10 * 1024 ** 3 },
];

export default function HeavyHunterView() {
  const {
    heavyScanData,
    setHeavyScanData,
    isScanningHeavy,
    heavyProgress,
    runHeavyHunterScan,
    safeTrashItems,
    refreshGlobalMeta,
    addToast,
  } = useApp();

  const [subView, setSubView] = useState('scanner'); // 'scanner' | 'safetrash'
  const [selectedCategory, setSelectedCategory] = useState('Todas');
  const [ageFilter, setAgeFilter] = useState('all');
  const [sizeFilter, setSizeFilter] = useState('all');
  const [riskFilter, setRiskFilter] = useState('all'); // 'all' | 'Seguro' | 'Precaución' | 'Peligroso'
  const [selectionFilter, setSelectionFilter] = useState('all'); // 'all' | 'selected' | 'unselected'
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('size_desc'); // 'size_desc' | 'date_asc' | 'risk_asc'
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [modalState, setModalState] = useState({ open: false, mode: 'trash', targetItems: [] });

  const allItems = heavyScanData?.items || [];

  const filteredItems = useMemo(() => {
    const now = Date.now();
    const minAgeDays = AGE_FILTERS.find((f) => f.id === ageFilter)?.days || 0;
    const minSizeBytes = SIZE_FILTERS.find((f) => f.id === sizeFilter)?.minBytes || 0;
    const q = searchQuery.trim().toLowerCase();

    const list = allItems.filter((item) => {
      if (selectedCategory !== 'Todas' && item.category !== selectedCategory) return false;
      if (riskFilter !== 'all' && item.risk !== riskFilter) return false;
      if (selectionFilter === 'selected' && !selectedIds.has(item.id)) return false;
      if (selectionFilter === 'unselected' && selectedIds.has(item.id)) return false;
      if (minSizeBytes > 0 && (item.size || 0) < minSizeBytes) return false;
      if (minAgeDays > 0 && item.lastUsed) {
        const ageDays = (now - new Date(item.lastUsed).getTime()) / 86400000;
        if (ageDays < minAgeDays) return false;
      }
      if (q) {
        const hay = `${item.name} ${item.path} ${item.category} ${item.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const riskRank = { Seguro: 1, Precaución: 2, Peligroso: 3 };
    list.sort((a, b) => {
      if (sortBy === 'date_asc') {
        return new Date(a.lastUsed || 0).getTime() - new Date(b.lastUsed || 0).getTime();
      }
      if (sortBy === 'risk_asc') {
        return (riskRank[a.risk] || 2) - (riskRank[b.risk] || 2) || b.size - a.size;
      }
      return (b.size || 0) - (a.size || 0);
    });

    return list;
  }, [allItems, selectedCategory, riskFilter, selectionFilter, selectedIds, ageFilter, sizeFilter, searchQuery, sortBy]);

  const selectedItemsList = useMemo(
    () => allItems.filter((i) => selectedIds.has(i.id)),
    [allItems, selectedIds]
  );

  const selectedTotalBytes = useMemo(
    () => selectedItemsList.reduce((acc, i) => acc + (i.size || 0), 0),
    [selectedItemsList]
  );

  const toggleSelectOne = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = filteredItems.filter((i) => !i.isInstalledProgram).map((i) => i.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleIds));
    }
  };

  const removeItemsFromLocalState = (removedPaths) => {
    const lowerSet = new Set(removedPaths.map((p) => p.toLowerCase()));
    setHeavyScanData((prev) => {
      if (!prev) return prev;
      const nextItems = prev.items.filter((i) => !lowerSet.has(i.path.toLowerCase()));
      return {
        ...prev,
        totalItems: nextItems.length,
        totalBytes: nextItems.reduce((a, b) => a + (b.size || 0), 0),
        items: nextItems,
      };
    });
    setSelectedIds(new Set());
  };

  const handleIgnoreItem = async (item) => {
    await window.turboApi.ignoreHeavyItem(item.path);
    removeItemsFromLocalState([item.path]);
    addToast({
      type: 'info',
      title: 'Elemento ignorado',
      message: `${item.name} no volverá a sugerirse en próximos escaneos.`,
    });
  };

  const openConfirmAction = (mode, items) => {
    if (!items.length) return;
    // Si es un programa instalado del Registro, guiar a Desinstalador de Windows
    if (items.length === 1 && items[0].isInstalledProgram) {
      window.turboApi.deleteDirectSafeItems(items);
      addToast({
        type: 'info',
        title: 'Abriendo Aplicaciones de Windows',
        message: `Usá el desinstalador oficial para quitar "${items[0].name}" limpiamente.`,
      });
      return;
    }
    setModalState({ open: true, mode, targetItems: items });
  };

  const executeConfirmedAction = async () => {
    const { mode, targetItems } = modalState;
    setModalState({ open: false, mode: 'trash', targetItems: [] });

    const actionable = targetItems.filter((i) => !i.isInstalledProgram);
    if (!actionable.length) return;

    if (mode === 'direct_cache') {
      // Solo permitido para cachés / logs regenerables; el resto va a Papelera Segura por regla obligatoria
      const autoSafe = actionable.filter((i) => i.canAutoClean);
      const mustUseTrash = actionable.filter((i) => !i.canAutoClean);

      let freed = 0;
      const donePaths = [];

      if (autoSafe.length > 0) {
        const r1 = await window.turboApi.deleteDirectSafeItems(autoSafe);
        freed += r1.freedBytes || 0;
        autoSafe.forEach((x) => donePaths.push(x.path));
      }
      if (mustUseTrash.length > 0) {
        const r2 = await window.turboApi.moveToSafeTrash(mustUseTrash);
        freed += r2.totalBytesMoved || 0;
        (r2.moved || []).forEach((x) => donePaths.push(x.originalPath));
      }

      removeItemsFromLocalState(donePaths);
      await refreshGlobalMeta();
      addToast({
        type: 'success',
        title: `¡Liberaste ${formatBytes(freed)}!`,
        message:
          mustUseTrash.length > 0
            ? 'Los archivos personales quedaron resguardados 7 días en la Papelera Segura.'
            : 'Cachés regenerables eliminadas correctamente.',
      });
      return;
    }

    // Mover a Papelera Segura (7 días)
    const res = await window.turboApi.moveToSafeTrash(actionable);
    if (res && res.ok) {
      removeItemsFromLocalState((res.moved || []).map((m) => m.originalPath));
      await refreshGlobalMeta();
      addToast({
        type: 'success',
        title: `Movidos a Papelera Segura (${formatBytes(res.totalBytesMoved)})`,
        message: 'Tenés 7 días para restaurarlos con un clic si los necesitás.',
      });
    } else {
      addToast({
        type: 'error',
        title: 'No se pudieron mover algunos archivos',
        message: res?.errors?.[0]?.reason || 'Verificá que el archivo no esté abierto.',
      });
    }
  };

  const handleRestoreAllSafeTrash = async () => {
    const res = await window.turboApi.restoreAllTrash();
    await refreshGlobalMeta();
    addToast({
      type: 'success',
      title: 'Restauración completada',
      message: res?.message || 'Archivos devueltos a su ruta original.',
    });
  };

  const handleRestoreOne = async (id) => {
    const res = await window.turboApi.restoreTrashItem(id);
    await refreshGlobalMeta();
    if (res?.ok) {
      addToast({
        type: 'success',
        title: 'Archivo restaurado',
        message: `Devuelto a ${res.restoredPath}`,
      });
    }
  };

  const modalBytes = modalState.targetItems.reduce((a, b) => a + (b.size || 0), 0);
  const oldestMonths = getOldestMonthsAmong(modalState.targetItems);

  return (
    <section className="space-y-5">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Crosshair className="w-6 h-6 text-neon-400" />
            MÓDULO 3 — Cazador de Pesados & Duplicados
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Escaneo profundo en segundo plano: archivos gigantes, instaladores olvidados, cachés de
            apps, juegos poco usados y duplicados SHA-256.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setSubView(subView === 'scanner' ? 'safetrash' : 'scanner')}
            className={`px-4 py-2.5 rounded-xl text-sm font-bold border transition flex items-center gap-2 ${
              subView === 'safetrash'
                ? 'bg-neon-500/20 text-neon-300 border-neon-500/50'
                : 'bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 border-slate-700'
            }`}
          >
            <ArchiveRestore className="w-4 h-4 text-neon-400" />
            Papelera Segura ({safeTrashItems.length})
          </button>

          <button
            type="button"
            disabled={isScanningHeavy}
            onClick={() => {
              setSubView('scanner');
              runHeavyHunterScan();
            }}
            className="px-6 py-2.5 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-neon-600 to-electric-600 hover:from-neon-500 hover:to-electric-500 shadow-neon transition flex items-center gap-2 disabled:opacity-60"
          >
            <Crosshair className={`w-4 h-4 ${isScanningHeavy ? 'animate-spin' : ''}`} />
            {isScanningHeavy ? 'Escaneando PC...' : 'Iniciar Escaneo Profundo'}
          </button>
        </div>
      </div>

      {/* Barra de progreso en segundo plano */}
      {isScanningHeavy && (
        <div className="rounded-2xl bg-obsidian-900 border border-neon-500/40 p-5 space-y-2">
          <div className="flex justify-between text-xs sm:text-sm font-bold gap-4">
            <span className="text-neon-300 truncate">{heavyProgress.stage}</span>
            <span className="text-white shrink-0">{heavyProgress.percent}%</span>
          </div>
          <div className="h-3 rounded-full bg-obsidian-950 overflow-hidden border border-slate-800">
            <div
              className="h-full bg-gradient-to-r from-neon-500 via-electric-500 to-neon-400 transition-all duration-300"
              style={{ width: `${heavyProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {subView === 'safetrash' ? (
        /* Subvista: Papelera Segura Local de 7 días */
        <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-extrabold text-white">
                Papelera Segura Local (Retención Automática de 7 Días)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Los archivos movidos aquí liberan tus carpetas de trabajo y se eliminan
                definitivamente recién a los 7 días. Podés restaurarlos con un clic en cualquier
                momento.
              </p>
            </div>
            {safeTrashItems.length > 0 && (
              <button
                type="button"
                onClick={handleRestoreAllSafeTrash}
                className="px-5 py-2.5 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-emerald-600 to-electric-600 hover:from-emerald-500 hover:to-electric-500 transition flex items-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                Restaurar todo ({safeTrashItems.length})
              </button>
            )}
          </div>

          {safeTrashItems.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              La Papelera Segura está vacía en este momento.
            </div>
          ) : (
            <div className="space-y-2 max-h-[460px] overflow-y-auto">
              {safeTrashItems.map((t) => (
                <div
                  key={t.id}
                  className="p-3.5 rounded-xl bg-obsidian-950/80 border border-slate-800 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-white truncate">{t.name}</div>
                    <div className="text-xs text-slate-400 truncate" title={t.originalPath}>
                      Ruta original: {t.originalPath}
                    </div>
                    <div className="text-[11px] text-neon-300 mt-0.5">
                      Se eliminará definitivamente en {t.daysLeft} día(s) • Eliminado el{' '}
                      {formatDateTime(t.deletedAt)}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-extrabold text-electric-400">
                      {formatBytes(t.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRestoreOne(t.id)}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/35 transition"
                    >
                      Restaurar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : !heavyScanData ? (
        /* Pantalla inicial antes de correr el escaneo profundo */
        <div className="rounded-3xl bg-obsidian-900/90 border border-slate-800 p-10 text-center space-y-4">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-neon-500/15 border border-neon-500/40 flex items-center justify-center">
            <Crosshair className="w-8 h-8 text-neon-400" />
          </div>
          <h2 className="text-xl font-extrabold text-white">
            Descubrí exactamente qué consume tus GB y recursos
          </h2>
          <p className="text-sm text-slate-300 max-w-2xl mx-auto leading-relaxed">
            El Cazador de Pesados revisa en un hilo paralelo tus carpetas de descargas, videos,
            instaladores viejos (.iso, .exe, .rar, .zip), cachés ocultas (Discord, Spotify, Steam,
            Epic, Riot, Battle.net, Ubisoft, Adobe), juegos instalados, restos de software
            desinstalado y copias duplicadas por hash SHA-256.
          </p>
          <button
            type="button"
            disabled={isScanningHeavy}
            onClick={runHeavyHunterScan}
            className="px-7 py-3 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-neon-600 to-electric-600 hover:from-neon-500 hover:to-electric-500 shadow-neon transition"
          >
            Escanear toda la PC ahora
          </button>
        </div>
      ) : (
        /* Resultados interactivos del Cazador de Pesados */
        <div className="space-y-4">
          {/* Resumen superior + Barra de acciones por lote */}
          <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-5">
              <div>
                <div className="text-xs text-slate-400">Total Detectado</div>
                <div className="text-xl font-extrabold text-white">
                  {formatBytes(heavyScanData.totalBytes)}
                </div>
              </div>
              <div className="h-8 w-px bg-slate-800" />
              <div>
                <div className="text-xs text-slate-400">Elementos Encontrados</div>
                <div className="text-lg font-bold text-electric-400">
                  {filteredItems.length} de {heavyScanData.totalItems}
                </div>
              </div>
              {selectedIds.size > 0 && (
                <>
                  <div className="h-8 w-px bg-slate-800" />
                  <div>
                    <div className="text-xs text-neon-300 font-semibold">
                      Seleccionados ({selectedIds.size})
                    </div>
                    <div className="text-lg font-extrabold text-neon-400">
                      {formatBytes(selectedTotalBytes)}
                    </div>
                  </div>
                </>
              )}
            </div>

            {selectedIds.size > 0 && (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openConfirmAction('trash', selectedItemsList)}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold text-white bg-gradient-to-r from-electric-600 to-neon-600 hover:from-electric-500 hover:to-neon-500 shadow-electric transition flex items-center gap-1.5"
                >
                  <ArchiveRestore className="w-4 h-4" />
                  Mover seleccionados a Papelera Segura
                </button>
                <button
                  type="button"
                  onClick={() => openConfirmAction('direct_cache', selectedItemsList)}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 transition flex items-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  Eliminar ({selectedIds.size})
                </button>
              </div>
            )}
          </div>

          {/* Píldoras de Categorías */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {CATEGORIES.map((cat) => {
              const count =
                cat === 'Todas'
                  ? allItems.length
                  : heavyScanData.categorySummary?.[cat]?.count || 0;
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-electric-500/20 text-electric-400 border-electric-500/50'
                      : 'bg-obsidian-900 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>

          {/* Buscador, Filtros Obligatorios (30d, 90d, 6m, >1GB, >5GB, etc.) y Ordenamiento */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-4 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <label htmlFor="heavy_search" className="sr-only">
                Buscar archivo, ruta o programa
              </label>
              <input
                id="heavy_search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nombre, extensión o carpeta..."
                className="w-full pl-10 pr-3 py-2 rounded-xl bg-obsidian-900 border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-electric-500"
              />
            </div>

            <div className="md:col-span-3 flex items-center gap-2">
              <Filter className="w-4 h-4 text-electric-400 shrink-0" />
              <label htmlFor="heavy_age_filter" className="sr-only">
                Filtrar por antigüedad sin uso
              </label>
              <select
                id="heavy_age_filter"
                value={ageFilter}
                onChange={(e) => setAgeFilter(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-slate-800 text-xs font-semibold text-slate-200 focus:outline-none focus:border-electric-500"
              >
                {AGE_FILTERS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label htmlFor="heavy_size_filter" className="sr-only">
                Filtrar por tamaño mínimo
              </label>
              <select
                id="heavy_size_filter"
                value={sizeFilter}
                onChange={(e) => setSizeFilter(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-slate-800 text-xs font-semibold text-slate-200 focus:outline-none focus:border-electric-500"
              >
                {SIZE_FILTERS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2 flex items-center gap-1.5">
              <ArrowUpDown className="w-4 h-4 text-neon-400 shrink-0" />
              <label htmlFor="heavy_sort" className="sr-only">
                Ordenar resultados
              </label>
              <select
                id="heavy_sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl bg-obsidian-900 border border-slate-800 text-xs font-semibold text-slate-200 focus:outline-none focus:border-neon-500"
              >
                <option value="size_desc">Mayor tamaño</option>
                <option value="date_asc">Más antiguos</option>
                <option value="risk_asc">Menor riesgo</option>
              </select>
            </div>
          </div>

          {/* Píldoras de Riesgo y Estado de Selección */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: 'Todos los riesgos' },
                { id: 'Seguro', label: 'Riesgo: Seguro' },
                { id: 'Precaución', label: 'Riesgo: Precaución' },
                { id: 'Peligroso', label: 'Riesgo: Peligroso' },
              ].map((rf) => (
                <button
                  key={rf.id}
                  type="button"
                  onClick={() => setRiskFilter(rf.id)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold border transition ${
                    riskFilter === rf.id
                      ? 'bg-neon-500/20 text-neon-300 border-neon-500/50'
                      : 'bg-obsidian-900 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {rf.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {[
                { id: 'all', label: 'Todos' },
                { id: 'selected', label: `Marcados (${selectedIds.size})` },
                { id: 'unselected', label: 'Sin marcar' },
              ].map((sf) => (
                <button
                  key={sf.id}
                  type="button"
                  onClick={() => setSelectionFilter(sf.id)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold border transition ${
                    selectionFilter === sf.id
                      ? 'bg-electric-500/20 text-electric-400 border-electric-500/50'
                      : 'bg-obsidian-900 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {sf.label}
                </button>
              ))}
            </div>
          </div>

          {/* Tabla detallada de elementos detectados */}
          <div className="rounded-2xl bg-obsidian-900/90 border border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 bg-obsidian-950/60 flex items-center justify-between text-xs font-bold text-slate-400">
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                className="inline-flex items-center gap-2 text-slate-300 hover:text-white"
              >
                {selectedIds.size > 0 ? (
                  <CheckSquare className="w-4 h-4 text-electric-400" />
                ) : (
                  <Square className="w-4 h-4 text-slate-500" />
                )}
                Seleccionar visibles
              </button>
              <span>
                Mostrando {Math.min(filteredItems.length, 150)} de {filteredItems.length} resultados
              </span>
            </div>

            <div className="divide-y divide-slate-800/70 max-h-[460px] overflow-y-auto">
              {filteredItems.slice(0, 150).map((item) => {
                const isChecked = selectedIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    className={`p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-obsidian-800/40 transition ${
                      isChecked ? 'bg-electric-500/5' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      {!item.isInstalledProgram ? (
                        <input
                          type="checkbox"
                          aria-label={`Seleccionar ${item.name}`}
                          checked={isChecked}
                          onChange={() => toggleSelectOne(item.id)}
                          className="mt-1 w-4 h-4 rounded accent-cyan-400 shrink-0 cursor-pointer"
                        />
                      ) : (
                        <div className="w-4 shrink-0" />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-white truncate max-w-md">
                            {item.name}
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-obsidian-800 text-electric-400 border border-slate-700">
                            {item.category}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${getRiskBadgeStyle(
                              item.risk
                            )}`}
                          >
                            Riesgo: {item.risk}
                          </span>
                        </div>

                        <div
                          className="text-xs text-slate-400 truncate mt-0.5"
                          title={item.path}
                        >
                          {item.path}
                        </div>

                        <div className="text-[11px] text-slate-400 mt-1 flex flex-wrap items-center gap-3">
                          <span>
                            Último uso: <strong className="text-slate-300">{formatRelativeAge(item.lastUsed)}</strong> ({formatDateTime(item.lastUsed)})
                          </span>
                          {item.description && (
                            <span className="text-neon-300">• {item.description}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Tamaño exacto y Botones de acción individuales */}
                    <div className="flex items-center justify-between lg:justify-end gap-2.5 shrink-0 pl-7 lg:pl-0">
                      <span className="text-base font-extrabold text-white mr-2">
                        {formatBytes(item.size)}
                      </span>

                      {!item.isInstalledProgram && (
                        <button
                          type="button"
                          title="Mostrar en el Explorador de Windows"
                          onClick={() => window.turboApi.revealInFolder(item.path)}
                          className="p-2 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 text-slate-300 border border-slate-700 transition"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {item.isInstalledProgram ? (
                        <button
                          type="button"
                          onClick={() => openConfirmAction('trash', [item])}
                          className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/35 transition"
                        >
                          Desinstalar en Windows
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openConfirmAction('trash', [item])}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-electric-500/15 hover:bg-electric-500/25 text-electric-400 border border-electric-500/35 transition"
                          >
                            Mover a papelera segura
                          </button>

                          <button
                            type="button"
                            onClick={() => openConfirmAction('direct_cache', [item])}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/35 transition"
                          >
                            Eliminar
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        title="Ignorar este elemento"
                        onClick={() => handleIgnoreItem(item)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-obsidian-800 hover:bg-obsidian-700 text-slate-400 hover:text-white border border-slate-700 transition inline-flex items-center gap-1"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        Ignorar
                      </button>
                    </div>
                  </div>
                );
              })}

              {filteredItems.length === 0 && (
                <div className="py-12 text-center text-sm text-slate-400">
                  Ningún elemento coincide con los filtros actuales. Probá cambiar la categoría o el
                  tamaño mínimo.
                </div>
              )}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-obsidian-900/80 border border-slate-800 flex items-center gap-2.5 text-xs text-slate-400">
            <ShieldAlert className="w-4 h-4 text-electric-400 shrink-0" />
            <span>
              <strong>Regla de Seguridad Activa:</strong> Ningún archivo grande, video, foto,
              documento, descarga o proyecto se destruye directamente: siempre pasa por la{' '}
              <strong className="text-slate-200">Papelera Segura de 7 días</strong> para que puedas
              restaurar todo si cambiás de opinión.
            </span>
          </div>
        </div>
      )}

      {/* Modal obligatorio de resumen previo antes de limpiar elementos importantes */}
      <ConfirmModal
        open={modalState.open}
        title={
          modalState.mode === 'trash'
            ? 'Confirmar envío a Papelera Segura (7 días)'
            : 'Confirmar limpieza de elementos seleccionados'
        }
        highlightBanner={`Vas a liberar ${formatBytes(modalBytes)}. Estos elementos no se usan desde hace ${oldestMonths} ${oldestMonths === 1 ? 'mes' : 'meses'} (o menos según selección).`}
        description="Por tu seguridad, cualquier archivo personal o pesado quedará resguardado durante 7 días en la Papelera Segura local antes de borrarse definitivamente. Las cachés regenerables de apps se limpian en el acto."
        itemsPreview={modalState.targetItems.map((it) => ({
          name: it.name,
          meta: `${formatBytes(it.size)} • ${formatRelativeAge(it.lastUsed)}`,
        }))}
        confirmLabel={
          modalState.mode === 'trash' ? 'Mover a Papelera Segura' : 'Confirmar y Liberar Espacio'
        }
        variant={modalState.mode === 'trash' ? 'safe' : 'danger'}
        onConfirm={executeConfirmedAction}
        onCancel={() => setModalState({ open: false, mode: 'trash', targetItems: [] })}
      />
    </section>
  );
}
