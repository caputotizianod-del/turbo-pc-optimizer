import React from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';
import { useApp } from '../context/AppContext';

function ToastContainer() {
  const { toasts, dismissToast } = useApp();

  if (!toasts.length) return null;

  const iconMap = {
    success: <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />,
    warning: <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />,
    error: <XCircle className="w-5 h-5 text-rose-400 shrink-0" />,
    info: <Info className="w-5 h-5 text-electric-400 shrink-0" />,
  };

  const borderMap = {
    success: 'border-emerald-500/40',
    warning: 'border-amber-500/40',
    error: 'border-rose-500/40',
    info: 'border-electric-500/40',
  };

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-3 p-4 rounded-xl bg-obsidian-900/95 backdrop-blur-md border ${
            borderMap[t.type] || borderMap.info
          } shadow-2xl transition-all`}
        >
          {iconMap[t.type] || iconMap.info}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-white">{t.title}</p>
            {t.message && (
              <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">{t.message}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Cerrar notificación"
            onClick={() => dismissToast(t.id)}
            className="text-slate-400 hover:text-white p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export default React.memo(ToastContainer);
