import { AnimatePresence, motion } from 'framer-motion';
import { Undo2, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'neutral' | 'success' | 'warning';
  undoLabel?: string;
  onUndo?: () => void;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  return (
    <div className="fixed bottom-5 right-5 z-50 pointer-events-none" aria-live="polite" aria-atomic="true">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            className={`pointer-events-auto flex items-center gap-3 rounded-xl border px-4 py-3 shadow-lg text-sm ${
              toast.tone === 'success'
                ? 'bg-emerald-950 text-emerald-50 border-emerald-800'
                : toast.tone === 'warning'
                  ? 'bg-amber-950 text-amber-50 border-amber-800'
                  : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-800 dark:border-slate-300'
            }`}
          >
            <span className="font-medium">{toast.text}</span>
            {toast.onUndo && (
              <button
                type="button"
                onClick={() => {
                  toast.onUndo?.();
                  onDismiss();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 dark:bg-slate-900/10 hover:bg-white/25 text-xs font-semibold whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                {toast.undoLabel || 'Undo'}
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss notification"
              className="p-0.5 rounded opacity-70 hover:opacity-100"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
