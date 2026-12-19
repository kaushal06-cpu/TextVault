import { X } from 'lucide-react';

const SHORTCUTS = [
  { keys: 'Ctrl / Cmd + K', desc: 'Open command palette' },
  { keys: 'Alt + 1', desc: 'Encode (File → Text)' },
  { keys: 'Alt + 2', desc: 'Restore (Text → File)' },
  { keys: 'Alt + 3', desc: 'History' },
  { keys: 'Alt + 4', desc: 'Compare & Diff' },
  { keys: 'Alt + 5', desc: 'Verify suite' },
  { keys: 'Alt + 6', desc: 'Format matrix' },
  { keys: 'Alt + 7', desc: 'Settings' },
  { keys: 'Ctrl / Cmd + Shift + K', desc: 'Clear all in active converter' },
  { keys: '?', desc: 'Toggle this dialog' },
  { keys: 'Esc', desc: 'Close open dialogs' },
];

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
    >
      <div className="w-full max-w-md tv-surface p-5 space-y-3 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
          <h3 className="text-sm font-semibold text-[var(--text)]">Keyboard shortcuts</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts dialog"
            className="p-1 rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ul className="divide-y divide-[var(--border)]">
          {SHORTCUTS.map((s) => (
            <li key={s.keys} className="flex items-center justify-between gap-4 py-2 text-xs">
              <span className="text-[var(--text-muted)]">{s.desc}</span>
              <kbd className="px-1.5 py-0.5 rounded-[4px] bg-[var(--surface-2)] border border-[var(--border)] font-mono-data text-[11px] text-[var(--text)] whitespace-nowrap shrink-0">
                {s.keys}
              </kbd>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
