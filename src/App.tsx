import { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { Moon, Sun } from 'lucide-react';
import { BrandModal } from './components/BrandModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FileToTextTab } from './components/FileToTextTab';
import { FormatMatrixView } from './components/FormatMatrixView';
import { HistoryView } from './components/HistoryView';
import { ShortcutsModal } from './components/ShortcutsModal';
import { TextToFileTab } from './components/TextToFileTab';
import { TextVaultLogo } from './components/TextVaultLogo';
import { Toast, type ToastMessage } from './components/Toast';
import { VerifySuiteView } from './components/VerifySuiteView';
import { decodeSharePayload } from './core/bytes';
import { serializePackage } from './core/codec';
import { clearAllHistory, deleteHistoryEntry, listHistoryEntries, saveHistoryEntry } from './core/historyDb';
import type { HistoryEntry, OutputFormat, VaultPackage } from './types/vault';

type TabKey = 'encode' | 'restore' | 'history' | 'verify' | 'formats';

const NAV_ITEMS: Array<{ key: TabKey; label: string }> = [
  { key: 'encode', label: 'File → Text' },
  { key: 'restore', label: 'Text → File' },
  { key: 'history', label: 'History' },
  { key: 'verify', label: 'Verify' },
  { key: 'formats', label: 'Formats' },
];

export default function App() {
  const [tab, setTab] = useState<TabKey>('encode');
  const [dark, setDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('tv-theme');
      if (saved) return saved === 'dark';
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  const [aiAvailable, setAiAvailable] = useState(false);
  const [activeFormat, setActiveFormat] = useState<OutputFormat>('json');
  const [packageStack, setPackageStack] = useState<VaultPackage[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [brandOpen, setBrandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const [restoreSeed, setRestoreSeed] = useState<{
    text: string;
    originalBytes?: Uint8Array;
    originalFilename?: string;
  }>({ text: '' });

  const activePackage = packageStack.length > 0 ? packageStack[packageStack.length - 1] : null;

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const notify = useCallback(
    (
      text: string,
      opts?: { tone?: 'neutral' | 'success' | 'warning'; undoLabel?: string; onUndo?: () => void },
    ) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      const id = ++toastIdRef.current;
      setToast({
        id,
        text,
        tone: opts?.tone,
        undoLabel: opts?.undoLabel,
        onUndo: opts?.onUndo,
      });
      toastTimerRef.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
        toastTimerRef.current = null;
      }, 5000);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Apply Tailwind v4 .dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('tv-theme', dark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [dark]);

  // Load IndexedDB history + server AI capability check
  useEffect(() => {
    listHistoryEntries().then(setHistory).catch(() => {});
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { aiAvailable?: boolean }) => setAiAvailable(Boolean(d.aiAvailable)))
      .catch(() => {});
  }, []);

  // Load package from URL hash (#vault=...) using safe UTF-8 / gzip Base64URL decoder
  useEffect(() => {
    if (!window.location.hash.startsWith('#vault=')) return;
    try {
      const raw = window.location.hash.slice(7);
      const decoded = decodeSharePayload(raw);
      setRestoreSeed({ text: decoded });
      setTab('restore');
    } catch {
      // Ignore malformed hash links
    }
  }, []);

  // Keyboard shortcuts (Alt+1..5, ?, Esc)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setBrandOpen(false);
        setShortcutsOpen(false);
        return;
      }
      if (e.altKey) {
        if (e.key === '1') setTab('encode');
        else if (e.key === '2') setTab('restore');
        else if (e.key === '3') setTab('history');
        else if (e.key === '4') setTab('verify');
        else if (e.key === '5') setTab('formats');
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!isTyping && e.key === '?' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setShortcutsOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handlePackageCreated = async (pkg: VaultPackage, serialized: string, format: OutputFormat) => {
    setPackageStack((prev) => [...prev.slice(-9), pkg]);
    const entry: HistoryEntry = {
      id: `${pkg.header.sha256.slice(0, 12)}-${Date.now()}`,
      createdAt: pkg.header.createdAt,
      filename: pkg.header.filename,
      extension: pkg.header.extension,
      mimeType: pkg.header.mimeType,
      category: pkg.header.category,
      sizeBytes: pkg.header.sizeBytes,
      compressedSizeBytes: pkg.header.compressedSizeBytes,
      sha256: pkg.header.sha256,
      chunkCount: pkg.header.chunkCount,
      encrypted: pkg.header.encrypted,
      aiEnhanced: pkg.layerB.aiEnhanced,
      tags: [],
      favorite: false,
      summary: pkg.layerB.summary,
      format,
      packageData: pkg,
      serializedPreview: serialized.slice(0, 2000),
    };
    try {
      await saveHistoryEntry(entry);
      setHistory((prev) => [entry, ...prev]);
    } catch {
      // IndexedDB unavailable in private sandbox; continue smoothly
    }
  };

  const handleClearActivePackage = useCallback(() => {
    setPackageStack([]);
  }, []);

  const handleSendToRestore = (serialized: string, originalBytes?: Uint8Array, originalFilename?: string) => {
    setRestoreSeed({ text: serialized, originalBytes, originalFilename });
    setTab('restore');
  };

  const handleToggleFavorite = async (id: string) => {
    const target = history.find((e) => e.id === id);
    if (!target) return;
    const updated = { ...target, favorite: !target.favorite };
    await saveHistoryEntry(updated).catch(() => {});
    setHistory((prev) => prev.map((e) => (e.id === id ? updated : e)));
  };

  const handleAddTag = async (id: string, tag: string) => {
    const target = history.find((e) => e.id === id);
    if (!target || target.tags.includes(tag)) return;
    const updated = { ...target, tags: [...target.tags, tag] };
    await saveHistoryEntry(updated).catch(() => {});
    setHistory((prev) => prev.map((e) => (e.id === id ? updated : e)));
  };

  const handleDeleteHistory = async (id: string) => {
    await deleteHistoryEntry(id).catch(() => {});
    setHistory((prev) => prev.filter((e) => e.id !== id));
  };

  const handleClearAllHistory = async () => {
    await clearAllHistory().catch(() => {});
    setHistory([]);
    notify('History cleared', { tone: 'neutral' });
  };

  const handleOpenHistoryEntry = (entry: HistoryEntry) => {
    setPackageStack((prev) => [...prev.slice(-9), entry.packageData]);
    setActiveFormat(entry.format);
    setTab('encode');
  };

  const handleRestoreHistoryEntry = (entry: HistoryEntry) => {
    const text = serializePackage(entry.packageData, entry.format);
    setRestoreSeed({ text });
    setTab('restore');
  };

  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <div className="min-h-screen flex flex-col bg-[#f6f7f9] dark:bg-[#0b0e14] text-slate-900 dark:text-slate-100">
          {/* Top Bar: strict 3-zone contract */}
          <header className="sticky top-0 z-40 glass-panel border-b border-slate-200/80 dark:border-slate-800/80">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
              <a
                href="#top"
                onClick={(e) => {
                  e.preventDefault();
                  setTab('encode');
                }}
                aria-label="TextVault Home"
                className="text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-lg"
              >
                <TextVaultLogo variant="horizontal" />
              </a>

              <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6">
                {NAV_ITEMS.map((item) => {
                  const active = tab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setTab(item.key)}
                      className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 ${
                        active
                          ? 'text-slate-900 dark:text-white border-indigo-600 dark:border-indigo-400'
                          : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              <button
                type="button"
                onClick={() => setDark((d) => !d)}
                aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
              >
                {dark ? <Sun className="w-4 h-4" aria-hidden="true" /> : <Moon className="w-4 h-4" aria-hidden="true" />}
              </button>
            </div>

            {/* Mobile navigation row */}
            <nav aria-label="Mobile navigation" className="md:hidden flex items-center gap-1 px-3 pb-2 overflow-x-auto">
              {NAV_ITEMS.map((item) => {
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTab(item.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </header>

          {/* Main Workspace */}
          <main id="top" className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
            {tab === 'encode' && (
              <div className="space-y-8">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div>
                    <h1 className="font-display text-3xl sm:text-[42px] leading-[1.1] font-semibold tracking-tight text-slate-900 dark:text-white">
                      Every file, preserved as <span className="accent-gradient-text">verifiable text</span>.
                    </h1>
                    <p className="mt-2.5 text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
                      Convert any file into a lossless TextVault package, native source text, Data URL, Raw Base64, or SVG wrapper — processed locally in your browser.
                    </p>
                  </div>
                </div>

                <FileToTextTab
                  onPackageCreated={handlePackageCreated}
                  onSendToRestore={handleSendToRestore}
                  onNotify={notify}
                  activePackage={activePackage}
                  activeFormat={activeFormat}
                  onFormatChange={setActiveFormat}
                  onUndoPackage={() => setPackageStack((prev) => prev.slice(0, -1))}
                  onClearActivePackage={handleClearActivePackage}
                  canUndo={packageStack.length > 1}
                  aiAvailable={aiAvailable}
                />
              </div>
            )}

            {tab === 'restore' && (
              <TextToFileTab
                initialText={restoreSeed.text}
                initialOriginalBytes={restoreSeed.originalBytes}
                initialOriginalFilename={restoreSeed.originalFilename}
                onNotify={notify}
              />
            )}

            {tab === 'history' && (
              <HistoryView
                entries={history}
                onToggleFavorite={handleToggleFavorite}
                onAddTag={handleAddTag}
                onDelete={handleDeleteHistory}
                onClearAll={handleClearAllHistory}
                onOpenEntry={handleOpenHistoryEntry}
                onRestoreEntry={handleRestoreHistoryEntry}
              />
            )}

            {tab === 'verify' && <VerifySuiteView />}

            {tab === 'formats' && <FormatMatrixView />}
          </main>

          <footer className="border-t border-slate-200/80 dark:border-slate-800/80 py-6">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
              <span>TextVault · Local-first file archival with SHA-256 verification</span>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setBrandOpen(true)}
                  className="hover:text-slate-900 dark:hover:text-slate-100 underline-offset-4 hover:underline transition-colors"
                >
                  Brand &amp; Logos
                </button>
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(true)}
                  className="hover:text-slate-900 dark:hover:text-slate-100 underline-offset-4 hover:underline transition-colors"
                >
                  Shortcuts (?)
                </button>
                <span className="hidden sm:inline text-slate-300 dark:text-slate-700">|</span>
                <span className="hidden sm:inline">Private by default</span>
              </div>
            </div>
          </footer>

          <BrandModal open={brandOpen} onClose={() => setBrandOpen(false)} />
          <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
          <Toast toast={toast} onDismiss={dismissToast} />
        </div>
      </ErrorBoundary>
    </MotionConfig>
  );
}
