import React from 'react';
import { X, CheckCircle2, AlertCircle, Info, AlertTriangle } from 'lucide-react';
import { useApp } from '../../context/AppContext';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;

  return (
    <div className="fixed right-4 bottom-4 z-[60] flex max-w-sm flex-col gap-2 no-print">
      {toasts.map((t) => {
        const icon =
          t.type === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          ) : t.type === 'warning' ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          ) : t.type === 'info' ? (
            <Info className="h-4 w-4 shrink-0 text-slate-600" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-700" />
          );

        return (
          <div
            key={t.id}
            role="status"
            className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-800 shadow-lg"
          >
            <div className="mt-0.5">{icon}</div>
            <span className="flex-1 leading-snug">{t.text}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
