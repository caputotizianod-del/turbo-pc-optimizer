import React from 'react';
import { AlertTriangle, ShieldCheck, X } from 'lucide-react';

export default function ConfirmModal({
  open,
  title,
  highlightBanner,
  description,
  itemsPreview = [],
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  variant = 'safe', // 'safe' | 'danger'
  onConfirm,
  onCancel,
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl bg-obsidian-900 border border-slate-700/80 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            {variant === 'danger' ? (
              <AlertTriangle className="w-5 h-5 text-rose-400" />
            ) : (
              <ShieldCheck className="w-5 h-5 text-electric-400" />
            )}
            <h3 className="text-base font-bold text-white">{title}</h3>
          </div>
          <button
            type="button"
            aria-label="Cerrar diálogo"
            onClick={onCancel}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {highlightBanner && (
            <div
              className={`p-3.5 rounded-xl border text-sm font-semibold ${
                variant === 'danger'
                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-200'
                  : 'bg-electric-500/15 border-electric-500/35 text-electric-400'
              }`}
            >
              {highlightBanner}
            </div>
          )}

          {description && (
            <p className="text-sm text-slate-300 leading-relaxed">{description}</p>
          )}

          {itemsPreview.length > 0 && (
            <div className="max-h-40 overflow-y-auto rounded-xl bg-obsidian-950/90 border border-slate-800 p-3 space-y-1.5">
              {itemsPreview.slice(0, 10).map((it, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs gap-2">
                  <span className="text-slate-200 truncate">{it.name}</span>
                  <span className="text-slate-400 shrink-0">{it.meta}</span>
                </div>
              ))}
              {itemsPreview.length > 10 && (
                <p className="text-xs text-slate-500 pt-1">
                  ...y {itemsPreview.length - 10} elemento(s) adicional(es).
                </p>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 bg-obsidian-950/70 border-t border-slate-800 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-300 bg-obsidian-800 hover:bg-obsidian-700 border border-slate-700 transition"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-5 py-2 rounded-xl text-sm font-bold text-white transition ${
              variant === 'danger'
                ? 'bg-rose-600 hover:bg-rose-500 shadow-lg'
                : 'bg-gradient-to-r from-electric-600 to-neon-600 hover:from-electric-500 hover:to-neon-500 shadow-electric'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
