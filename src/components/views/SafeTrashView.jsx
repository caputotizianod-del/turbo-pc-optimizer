import React, { useState } from 'react';
import {
  ArchiveRestore,
  RotateCcw,
  Trash2,
  Search,
  FolderOpen,
  ShieldCheck,
  HardDrive,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import ConfirmModal from '../ConfirmModal';
import { formatBytes } from '../../utils/formatters';

export default function SafeTrashView() {
  const {
    safeTrashItems,
    refreshGlobalMeta,
    heavyScanData,
    setHeavyScanData,
    isScanningHeavy,
    heavyProgress,
    runHeavyHunterScan,
    addToast,
  } = useApp();

  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [confirmMoveModal, setConfirmMoveModal] = useState({ open: false, item: null });
  const [confirmPermDelete, setConfirmPermDelete] = useState({ open: false, item: null });

  const handleRestoreOne = async (id) => {
    if (!window.turboApi?.restoreTrashItem) return;
    const res = await window.turboApi.restoreTrashItem(id);
    await refreshGlobalMeta();
    if (res?.ok) {
      addToast({
        type: 'success',
        title: 'Archivo restaurado a su ubicación original',
        message: res.restoredPath,
      });
    }
  };

  const handleRestoreAll = async () => {
    if (!window.turboApi?.restoreAllTrash) return;
    const res = await window.turboApi.restoreAllTrash();
    await refreshGlobalMeta();
    addToast({
      type: 'success',
      title: 'Papelera Segura restaurada',
      message: res?.message || 'Todos los elementos volvieron a su carpeta original.',
    });
  };

  const handlePermanentDelete = async () => {
    const item = confirmPermDelete.item;
    setConfirmPermDelete({ open: false, item: null });
    if (!item || !window.turboApi?.deleteFromTrashPermanent) return;

    const res = await window.turboApi.deleteFromTrashPermanent(item.id);
    await refreshGlobalMeta();
    if (res?.ok) {
      addToast({
        type: 'info',
        title: 'Eliminado definitivamente',
        message: `${item.name} fue borrado de forma permanente.`,
      });
    }
  };

  const handleMoveCandidateToTrash = async () => {
    const item = confirmMoveModal.item;
    setConfirmMoveModal({ open: false, item: null });
    if (!item) return;

    // Si es un programa instalado del registro, abrir Desinstalador oficial de Windows
    if (item.isInstalledProgram) {
      if (window.turboApi?.deleteDirectSafeItems) {
        await window.turboApi.deleteDirectSafeItems([item]);
        addToast({
          type: 'info',
          title: 'Abriendo Aplicaciones de Windows',
          message: 'Por seguridad, los programas y juegos instalados se desinstalan desde el panel oficial de Windows.',
        });
      }
      return;
    }

    if (!window.turboApi?.moveToSafeTrash) return;
    const res = await window.turboApi.moveToSafeTrash([item]);
    await refreshGlobalMeta();
    if (res?.movedCount > 0) {
      if (heavyScanData?.items) {
        setHeavyScanData({
          ...heavyScanData,
          items: heavyScanData.items.filter((i) => i.path !== item.path),
        });
      }
      addToast({
        type: 'success',
        title: 'Enviado a la Papelera Segura (7 días)',
        message: `"${item.name}" quedará resguardado 7 días por si necesitás recuperarlo.`,
      });
    } else {
      addToast({
        type: 'warning',
        title: 'No se pudo mover el archivo',
        message: res?.errors?.[0]?.reason || 'El archivo está en uso o protegido.',
      });
    }
  };

  const scannedItems = (heavyScanData?.items || []).filter((it) => {
    if (categoryFilter === 'ALL') return true;
    return it.category === categoryFilter;
  });

  const categories = ['ALL', ...Object.keys(heavyScanData?.categorySummary || {})];

  return (
    <section className="space-y-6">
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <ArchiveRestore className="w-7 h-7 text-neon-400" />
            Papelera Segura (7 Días) y Archivos Pesados
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Ningún archivo personal, instalador viejo o duplicado se destruye al instante: todo pasa primero 7 días por la Papelera Segura con confirmación.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {safeTrashItems.length > 0 && (
            <button
              type="button"
              onClick={handleRestoreAll}
              className="px-4 py-2.5 rounded-xl text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-500 transition flex items-center gap-1.5"
            >
              <RotateCcw className="w-4 h-4" />
              Restaurar Todo ({safeTrashItems.length})
            </button>
          )}

          <button
            type="button"
            disabled={isScanningHeavy}
            onClick={runHeavyHunterScan}
            className="px-5 py-2.5 rounded-xl text-xs font-extrabold text-white bg-gradient-to-r from-electric-600 to-neon-600 hover:from-electric-500 hover:to-neon-500 shadow-electric disabled:opacity-60 transition flex items-center gap-2"
          >
            <Search className="w-4 h-4" />
            {isScanningHeavy ? 'Escaneando discos...' : 'Buscar Archivos Grandes, Instaladores y Duplicados'}
          </button>
        </div>
      </div>

      {isScanningHeavy && (
        <div className="p-4 rounded-2xl bg-obsidian-900 border border-electric-500/40 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-electric-400">
            <span>{heavyProgress.stage || 'Analizando unidades...'}</span>
            <span>{heavyProgress.percent || 0}%</span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-obsidian-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-electric-500 to-neon-500 transition-all duration-300"
              style={{ width: `${Math.max(5, heavyProgress.percent || 0)}%` }}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Bóveda de Papelera Segura de 7 días */}
        <div className="lg:col-span-5 rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              En Resguardo por 7 Días ({safeTrashItems.length})
            </h2>
          </div>

          {safeTrashItems.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              La Papelera Segura está vacía en este momento.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[500px] overflow-y-auto pr-1">
              {safeTrashItems.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-white truncate">{item.name}</div>
                    <div className="text-[11px] text-slate-400 truncate" title={item.originalPath}>
                      {item.originalPath}
                    </div>
                    <div className="text-[11px] text-neon-400 font-semibold mt-0.5">
                      {formatBytes(item.size)} • Quedan {item.daysLeft} día(s)
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleRestoreOne(item.id)}
                      className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/35 transition"
                    >
                      Restaurar
                    </button>
                    <button
                      type="button"
                      title="Eliminar definitivamente"
                      onClick={() => setConfirmPermDelete({ open: true, item })}
                      className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/35 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Resultados del escáner de archivos grandes, instaladores viejos, duplicados y juegos/programas poco usados */}
        <div className="lg:col-span-7 rounded-2xl bg-obsidian-900/95 border border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-electric-400" />
              Elementos Pesados Detectados ({scannedItems.length})
            </h2>

            {categories.length > 1 && (
              <select
                aria-label="Filtrar categoría de archivos pesados"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-obsidian-950 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-electric-500"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === 'ALL' ? 'Todas las categorías' : cat}
                  </option>
                ))}
              </select>
            )}
          </div>

          {!heavyScanData ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-300">
                Presioná “Buscar Archivos Grandes, Instaladores y Duplicados” arriba a la derecha.
              </p>
              <p className="text-xs text-slate-400">
                TURBO PC jamás borra archivos personales, juegos ni programas sin tu confirmación.
              </p>
            </div>
          ) : scannedItems.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              No se encontraron elementos en esta categoría.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[500px] overflow-y-auto pr-1">
              {scannedItems.slice(0, 80).map((it, idx) => (
                <div
                  key={`${it.path}_${idx}`}
                  className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-extrabold text-white truncate">{it.name}</span>
                      <span className="px-2 py-0.5 rounded bg-obsidian-800 text-[10px] font-bold text-electric-400 shrink-0">
                        {it.category}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate" title={it.path}>
                      {it.path}
                    </div>
                    <div className="text-xs font-bold text-neon-400 mt-0.5">
                      {formatBytes(it.size || 0)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!it.isInstalledProgram && (
                      <button
                        type="button"
                        title="Mostrar en carpeta"
                        onClick={() => window.turboApi?.revealInFolder && window.turboApi.revealInFolder(it.path)}
                        className="p-2 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 text-slate-300 border border-slate-700 transition"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setConfirmMoveModal({ open: true, item: it })}
                      className="px-3 py-1.5 rounded-lg text-xs font-extrabold text-white bg-neon-600/80 hover:bg-neon-500 transition"
                    >
                      {it.isInstalledProgram ? 'Abrir Desinstalador' : 'Enviar a Papelera (7d)'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Confirmación antes de enviar a Papelera Segura */}
      <ConfirmModal
        open={confirmMoveModal.open}
        title={
          confirmMoveModal.item?.isInstalledProgram
            ? '¿Abrir configuración de Aplicaciones de Windows?'
            : '¿Enviar archivo a la Papelera Segura de 7 días?'
        }
        highlightBanner={
          confirmMoveModal.item?.isInstalledProgram
            ? `"${confirmMoveModal.item?.name}" es un programa/juego instalado. Se abrirá el panel oficial de Windows para que decidas si desinstalarlo.`
            : `"${confirmMoveModal.item?.name}" (${formatBytes(
                confirmMoveModal.item?.size || 0
              )}) se moverá a la Papelera Segura y podrás recuperarlo con un clic durante 7 días.`
        }
        description="Nunca borramos archivos personales ni instaladores directamente sin resguardo."
        confirmLabel={
          confirmMoveModal.item?.isInstalledProgram
            ? 'Abrir Aplicaciones de Windows'
            : 'Sí, mover a Papelera Segura'
        }
        onConfirm={handleMoveCandidateToTrash}
        onCancel={() => setConfirmMoveModal({ open: false, item: null })}
      />

      {/* Confirmación antes de eliminar definitivamente de la Papelera Segura */}
      <ConfirmModal
        open={confirmPermDelete.open}
        title="¿Eliminar definitivamente antes de los 7 días?"
        highlightBanner={`"${confirmPermDelete.item?.name}" (${formatBytes(
          confirmPermDelete.item?.size || 0
        )}) se destruirá permanentemente.`}
        description="Si no tenés apuro, podés dejarlo resguardado y se purgará solo al vencer los 7 días."
        confirmLabel="Sí, borrar definitivamente"
        variant="danger"
        onConfirm={handlePermanentDelete}
        onCancel={() => setConfirmPermDelete({ open: false, item: null })}
      />
    </section>
  );
}
