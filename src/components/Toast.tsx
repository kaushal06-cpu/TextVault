import { AnimatePresence, motion } from 'framer-motion';
import { Undo2, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'neutral' | 'success' | 'warning';
  undoLabel?: string;
  onUndo?: () => void;
}

export function Toast({ toast, onDismiss }: { toast: ToastMessage | null; onDismiss: () => void }) {
  return (
    <div className="fixed bottom-10 right-4 z-50 pointer-events-none" aria-live="polite" aria-atomic="true">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.15 }}
            className="pointer-events-auto flex items-center gap-3 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text)] px-3.5 py-2 shadow-md text-xs"
          >
            <span className="font-medium">{toast.text}</span>
            {toast.onUndo && (
              <button
                type="button"
                onClick={() => {
                  toast.onUndo?.();
                  onDismiss();
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] text-[11px] font-medium hover:border-[var(--border-strong)]"
              >
                <Undo2 className="w-3 h-3" aria-hidden="true" />
                {toast.undoLabel || 'Undo'}
              </button>
            )}
            <button type="button" onClick={onDismiss} aria-label="Dismiss notification" className="text-[var(--text-subtle)] hover:text-[var(--text)]">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
