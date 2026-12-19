import { useMemo, useState } from 'react';
import { RotateCcw, Search, Star, Tag, Trash2, Eye } from 'lucide-react';
import { formatBytes } from '../core/codec';
import type { FileCategory, HistoryEntry } from '../types/vault';
import { FileBadgeIcon } from './FileIcon';

interface HistoryViewProps {
  entries: HistoryEntry[];
  onToggleFavorite: (id: string) => void;
  onAddTag: (id: string, tag: string) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onOpenEntry: (entry: HistoryEntry) => void;
  onRestoreEntry: (entry: HistoryEntry) => void;
}

export function HistoryView({
  entries,
  onToggleFavorite,
  onAddTag,
  onDelete,
  onClearAll,
  onOpenEntry,
  onRestoreEntry,
}: HistoryViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'favorites' | FileCategory>('all');
  const [tagDrafts, setTagDrafts] = useState<Record<string, string>>({});

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (categoryFilter === 'favorites' && !entry.favorite) return false;
      if (categoryFilter !== 'all' && categoryFilter !== 'favorites' && entry.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        entry.filename.toLowerCase().includes(q) ||
        entry.sha256.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [entries, search, categoryFilter]);

  const handleTagSubmit = (id: string) => {
    const val = (tagDrafts[id] || '').trim();
    if (!val) return;
    onAddTag(id, val);
    setTagDrafts((prev) => ({ ...prev, [id]: '' }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-[28px] font-semibold text-slate-900 dark:text-slate-100">
            Local Archive History
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Stored privately in your browser’s IndexedDB. Search by filename, SHA-256 hash, summary, or tag.
          </p>
        </div>
        {entries.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            Clear All History
          </button>
        )}
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search archives, SHA-256 prefix, or tags…"
            aria-label="Search archive history"
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl overflow-x-auto">
          {([
            ['all', 'All'],
            ['favorites', 'Favorites'],
            ['image', 'Images'],
            ['pdf', 'PDF'],
            ['xlsx', 'Sheets'],
            ['audio', 'Audio'],
          ] as const).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setCategoryFilter(val)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                categoryFilter === val
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">No archives saved yet</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-md mx-auto">
            Convert any file in the File → Text tab and it will appear here automatically for instant viewing, tagging, and exact restoration.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          No archives match your current search or filter.
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
          {filtered.map((entry) => (
            <div key={entry.id} className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
              <div className="flex items-start gap-3.5 min-w-0">
                <FileBadgeIcon category={entry.category} size="md" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm text-slate-900 dark:text-slate-100 truncate">
                      {entry.filename}
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(entry.id)}
                      aria-label={entry.favorite ? `Remove ${entry.filename} from favorites` : `Favorite ${entry.filename}`}
                      className="text-slate-400 hover:text-amber-500 transition-colors"
                    >
                      <Star
                        className={`w-4 h-4 ${entry.favorite ? 'fill-amber-400 text-amber-500' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">{entry.summary}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono-data text-slate-500 dark:text-slate-400">
                    <span>{formatBytes(entry.sizeBytes)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.chunkCount} chunk{entry.chunkCount === 1 ? '' : 's'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.encrypted ? 'AES-256' : 'Plain'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.sha256.slice(0, 10)}…</span>
                    {entry.tags.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-indigo-600 dark:text-indigo-400 font-sans">
                          {entry.tags.join(', ')}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1">
                  <Tag className="w-3 h-3 text-slate-400 mr-1.5" aria-hidden="true" />
                  <input
                    type="text"
                    value={tagDrafts[entry.id] || ''}
                    onChange={(e) => setTagDrafts((prev) => ({ ...prev, [entry.id]: e.target.value }))}
                    onKeyDown={(e) => e.key === 'Enter' && handleTagSubmit(entry.id)}
                    placeholder="Add tag…"
                    aria-label={`Add tag to ${entry.filename}`}
                    className="w-20 bg-transparent text-[11px] text-slate-700 dark:text-slate-200 outline-none placeholder:text-slate-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => onOpenEntry(entry)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  View
                </button>
                <button
                  type="button"
                  onClick={() => onRestoreEntry(entry)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Restore
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(entry.id)}
                  aria-label={`Delete ${entry.filename} from history`}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
