import { useMemo, useState } from 'react';
import { Archive, FolderOpen, Pencil, Pin, Search, Trash2 } from 'lucide-react';
import { downloadFile } from '../core/browser';
import { formatBytes, serializePackage } from '../core/codec';
import { getFormatTypeLabel } from '../core/mime';
import { exportEntriesAsZip, historyEntryToZipItem } from '../core/zipBatch';
import type { FileCategory, HistoryEntry, HistoryMeta } from '../types/vault';
import { CopyButton } from './CopyButton';

interface HistoryViewProps {
  entries: HistoryMeta[];
  onToggleFavorite: (id: string) => void;
  onRename: (id: string, filename: string) => void;
  onAddTag: (id: string, tag: string) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onOpenEntry: (entry: HistoryMeta) => void;
  onRestoreEntry: (entry: HistoryMeta) => void;
  onLoadFullEntry: (id: string) => Promise<HistoryEntry | null>;
  onNotify?: (msg: string) => void;
}

export function HistoryView({
  entries,
  onToggleFavorite,
  onRename,
  onAddTag,
  onDelete,
  onClearAll,
  onOpenEntry,
  onRestoreEntry,
  onLoadFullEntry,
  onNotify,
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | FileCategory>('all');
  const [sizeFilter, setSizeFilter] = useState<'all' | 'small' | 'medium' | 'large'>('all');
  const [onlyPinned, setOnlyPinned] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [tagDraftId, setTagDraftId] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries
      .filter((e) => {
        if (onlyPinned && !e.favorite) return false;
        if (catFilter !== 'all' && e.category !== catFilter) return false;
        if (sizeFilter === 'small' && e.sizeBytes > 50_000) return false;
        if (sizeFilter === 'medium' && (e.sizeBytes <= 50_000 || e.sizeBytes > 500_000)) return false;
        if (sizeFilter === 'large' && e.sizeBytes <= 500_000) return false;
        if (!q) return true;
        return (
          e.filename.toLowerCase().includes(q) ||
          e.sha256.toLowerCase().includes(q) ||
          e.tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.createdAt.localeCompare(a.createdAt));
  }, [entries, query, catFilter, sizeFilter, onlyPinned]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkExportZip = async () => {
    const chosen = entries.filter((e) => (selectedIds.size > 0 ? selectedIds.has(e.id) : filtered.includes(e)));
    if (chosen.length === 0) return;
    const loaded: HistoryEntry[] = [];
    for (const meta of chosen) {
      const full = await onLoadFullEntry(meta.id);
      if (full) loaded.push(full);
    }
    if (loaded.length === 0) return;
    const zipBytes = await exportEntriesAsZip(loaded.map((e) => historyEntryToZipItem(e, serializePackage)));
    downloadFile(zipBytes, `textvault-history-${loaded.length}.zip`, 'application/zip');
    onNotify?.(`Exported ${loaded.length} package(s) as ZIP`);
  };

  const handleBulkDelete = () => {
    selectedIds.forEach((id) => onDelete(id));
    setSelectedIds(new Set());
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--text)]">Archive history</h1>
          <p className="text-sm text-[var(--text-muted)] mt-1">
            Stored locally in IndexedDB. Search, filter, pin, rename, tag, or bulk export as ZIP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {selectedIds.size > 0 && (
            <button type="button" onClick={handleBulkDelete} className="tv-btn-secondary px-2.5 py-1.5 text-xs text-[var(--danger)]">
              Delete ({selectedIds.size})
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleBulkExportZip()}
            disabled={filtered.length === 0}
            className="tv-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium disabled:opacity-40"
          >
            <Archive className="w-3.5 h-3.5" aria-hidden="true" />
            Export ZIP{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
          </button>
          {entries.length > 0 && (
            <button type="button" onClick={onClearAll} className="tv-btn-secondary px-2.5 py-1.5 text-xs text-[var(--danger)]">
              Clear all
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[var(--text-subtle)] absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by filename, SHA-256, or tag…"
            className="tv-input w-full pl-8 pr-3 py-1.5 text-xs"
          />
        </div>
        <select value={catFilter} onChange={(e) => setCatFilter(e.target.value as 'all' | FileCategory)} className="tv-input px-2.5 py-1.5 text-xs" aria-label="Filter by type">
          <option value="all">All types</option>
          <option value="image">Image</option>
          <option value="video">Video</option>
          <option value="audio">Audio</option>
          <option value="pdf">PDF</option>
          <option value="docx">DOCX</option>
          <option value="xlsx">Spreadsheet</option>
          <option value="text">Text / Code</option>
          <option value="archive">Archive</option>
        </select>
        <select value={sizeFilter} onChange={(e) => setSizeFilter(e.target.value as 'all' | 'small' | 'medium' | 'large')} className="tv-input px-2.5 py-1.5 text-xs" aria-label="Filter by size">
          <option value="all">Any size</option>
          <option value="small">&le; 50 KB</option>
          <option value="medium">50–500 KB</option>
          <option value="large">&gt; 500 KB</option>
        </select>
        <button
          type="button"
          onClick={() => setOnlyPinned((p) => !p)}
          aria-pressed={onlyPinned}
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border text-xs font-medium transition-colors duration-150 ${
            onlyPinned
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          <Pin className="w-3 h-3" aria-hidden="true" />
          Pinned
        </button>
      </div>

      {/* Table */}
      <div className="tv-surface overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-1">
            <p className="text-sm font-medium text-[var(--text)]">No matching archives</p>
            <p className="text-xs text-[var(--text-muted)]">
              {entries.length === 0 ? 'Convert a file in Encode to save it here automatically.' : 'Adjust your search or filters.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-[var(--surface-2)] border-b border-[var(--border)] text-[var(--text-subtle)]">
                <tr>
                  <th className="w-8 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all visible"
                      checked={selectedIds.size === filtered.length && filtered.length > 0}
                      onChange={(e) => setSelectedIds(e.target.checked ? new Set(filtered.map((x) => x.id)) : new Set())}
                    />
                  </th>
                  <th className="px-3 py-2 font-medium">File</th>
                  <th className="px-3 py-2 font-medium">Size</th>
                  <th className="px-3 py-2 font-medium">SHA-256</th>
                  <th className="px-3 py-2 font-medium">Tags</th>
                  <th className="px-3 py-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[var(--surface-2)]/60">
                    <td className="px-3 py-2.5">
                      <input type="checkbox" aria-label={`Select ${entry.filename}`} checked={selectedIds.has(entry.id)} onChange={() => toggleSelect(entry.id)} />
                    </td>
                    <td className="px-3 py-2.5">
                      {editingId === entry.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (draftName.trim()) onRename(entry.id, draftName.trim());
                            setEditingId(null);
                          }}
                          className="flex items-center gap-1"
                        >
                          <input value={draftName} onChange={(e) => setDraftName(e.target.value)} className="tv-input px-1.5 py-0.5 text-xs" autoFocus />
                          <button type="submit" className="text-[var(--accent-text)] font-medium">Save</button>
                        </form>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-[var(--text)]">{entry.filename}</span>
                          {entry.favorite && <Pin className="w-3 h-3 text-[var(--accent-text)]" aria-label="Pinned" />}
                          <span className="text-[10px] font-mono-data px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]">
                            {(() => {
                              const dot = entry.filename.lastIndexOf('.');
                              const ext = dot >= 0 ? entry.filename.slice(dot + 1).toLowerCase() : '';
                              const fType = getFormatTypeLabel(ext || entry.filename, entry.category);
                              return ext ? `.${ext} · ${fType}` : fType;
                            })()}
                          </span>
                          <span className="text-[10px] font-mono-data text-[var(--text-subtle)] uppercase">{entry.format}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono-data text-[var(--text-muted)] whitespace-nowrap">{formatBytes(entry.sizeBytes)}</td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-1 font-mono-data text-[var(--text-muted)]">
                        {entry.sha256.slice(0, 10)}…
                        <CopyButton value={entry.sha256} label="Copy SHA-256" variant="icon" onCopied={onNotify} />
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {entry.tags.map((t) => (
                          <span key={t} className="px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] text-[10px]">
                            {t}
                          </span>
                        ))}
                        {tagDraftId === entry.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (tagInput.trim()) onAddTag(entry.id, tagInput.trim());
                              setTagInput('');
                              setTagDraftId(null);
                            }}
                          >
                            <input value={tagInput} onChange={(e) => setTagInput(e.target.value)} placeholder="tag" className="tv-input w-16 px-1 py-0.5 text-[10px]" autoFocus />
                          </form>
                        ) : (
                          <button type="button" onClick={() => setTagDraftId(entry.id)} className="text-[10px] text-[var(--text-subtle)] hover:text-[var(--text)]">
                            + tag
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        <CopyButton value={entry.filename} label="Copy name" variant="icon" onCopied={onNotify} />
                        <button type="button" onClick={() => onToggleFavorite(entry.id)} aria-label="Pin archive" className="p-1 rounded hover:bg-[var(--surface-3)] text-[var(--text-muted)]">
                          <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(entry.id);
                            setDraftName(entry.filename);
                          }}
                          aria-label="Rename archive"
                          className="p-1 rounded hover:bg-[var(--surface-3)] text-[var(--text-muted)]"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => onOpenEntry(entry)} aria-label="Open in Encode" className="p-1 rounded hover:bg-[var(--surface-3)] text-[var(--text-muted)]">
                          <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => onRestoreEntry(entry)} className="tv-btn-secondary px-2 py-0.5 text-[11px]">
                          Restore
                        </button>
                        <button type="button" onClick={() => onDelete(entry.id)} aria-label="Delete archive" className="p-1 rounded hover:bg-[var(--danger-soft)] text-[var(--danger)]">
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
