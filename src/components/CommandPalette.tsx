import { useEffect, useMemo, useRef, useState } from 'react';
import { Command, Search } from 'lucide-react';

export interface CommandItem {
  id: string;
  label: string;
  section: string;
  shortcut?: string;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: CommandItem[];
}

export function CommandPalette({ open, onClose, commands }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) => c.label.toLowerCase().includes(q) || c.section.toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    if (activeIdx >= filtered.length) setActiveIdx(0);
  }, [filtered.length, activeIdx]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-3 py-2.5 border-b border-[var(--border)]">
          <Search className="w-4 h-4 text-[var(--text-subtle)] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && filtered[activeIdx]) {
                e.preventDefault();
                filtered[activeIdx].action();
                onClose();
              } else if (e.key === 'Escape') {
                onClose();
              }
            }}
            placeholder="Type a command or destination…"
            className="w-full bg-transparent text-sm text-[var(--text)] placeholder:text-[var(--text-subtle)] focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] font-mono-data text-[10px] text-[var(--text-subtle)]">
            Esc
          </kbd>
        </div>

        <ul className="max-h-72 overflow-y-auto vault-scroll py-1" role="listbox">
          {filtered.length === 0 ? (
            <li className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">No matching commands.</li>
          ) : (
            filtered.map((cmd, idx) => (
              <li key={cmd.id} role="option" aria-selected={idx === activeIdx}>
                <button
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    cmd.action();
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors duration-100 ${
                    idx === activeIdx
                      ? 'bg-[var(--surface-2)] text-[var(--text)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Command className="w-3.5 h-3.5 text-[var(--text-subtle)] shrink-0" aria-hidden="true" />
                    <span className="truncate font-medium">{cmd.label}</span>
                    <span className="text-[10px] text-[var(--text-subtle)]">{cmd.section}</span>
                  </span>
                  {cmd.shortcut && (
                    <kbd className="px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] font-mono-data text-[10px] text-[var(--text-subtle)] shrink-0">
                      {cmd.shortcut}
                    </kbd>
                  )}
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
