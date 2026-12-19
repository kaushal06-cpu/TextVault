import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import {
  FileCode2,
  GitCompare,
  History,
  Keyboard,
  Menu,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Table2,
  Upload,
  X,
} from 'lucide-react';
import { BrandModal } from './components/BrandModal';
import { CommandPalette, type CommandItem } from './components/CommandPalette';
import { DiffView } from './components/DiffView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FileToTextTab } from './components/FileToTextTab';
import { FormatMatrixView } from './components/FormatMatrixView';
import { HistoryView } from './components/HistoryView';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import { SettingsView } from './components/SettingsView';
import { ShortcutsModal } from './components/ShortcutsModal';
import { TextToFileTab } from './components/TextToFileTab';
import { TextVaultLogo } from './components/TextVaultLogo';
import { Toast, type ToastMessage } from './components/Toast';
import { VerifySuiteView } from './components/VerifySuiteView';
import { decodeSharePayload } from './core/bytes';
import { serializePackage } from './core/codec';
import {
  clearAllHistory,
  deleteHistoryEntry,
  listHistoryMeta,
  loadHistoryEntry,
  saveHistoryEntry,
  updateHistoryMeta,
} from './core/historyDb';
import { getMessages } from './core/i18n';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  resolveEffectiveDark,
  saveSettings,
  type AppSettings,
} from './core/settings';
import type { HistoryEntry, HistoryMeta, OutputFormat, VaultPackage } from './types/vault';

type TabKey = 'encode' | 'restore' | 'history' | 'diff' | 'verify' | 'formats' | 'settings';

const SESSION_TAB_KEY = 'tv-active-tab-v2';
const VALID_TABS: Set<string> = new Set([
  'encode',
  'restore',
  'history',
  'diff',
  'verify',
  'formats',
  'settings',
]);

function loadInitialTab(): TabKey {
  try {
    const saved = localStorage.getItem(SESSION_TAB_KEY);
    if (saved && VALID_TABS.has(saved)) return saved as TabKey;
  } catch {
    // ignore storage errors
  }
  return 'encode';
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [tab, setTab] = useState<TabKey>(() => loadInitialTab());
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [aiAvailable, setAiAvailable] = useState(false);
  const [activeFormat, setActiveFormat] = useState<OutputFormat>(
    () => loadSettings().defaultOutputFormat,
  );
  const [activePackage, setActivePackage] = useState<VaultPackage | null>(null);
  const [undoPackage, setUndoPackage] = useState<VaultPackage | null>(null);
  const [historyMeta, setHistoryMeta] = useState<HistoryMeta[]>([]);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);
  const restoreSeedIdRef = useRef(0);

  const [restoreSeed, setRestoreSeed] = useState<{
    seedId: number;
    text: string;
    pkg?: VaultPackage;
    packageFormat?: OutputFormat;
    originalBytes?: Uint8Array;
    originalFilename?: string;
  }>({ seedId: 0, text: '' });

  const msg = useMemo(() => getMessages(settings.locale), [settings.locale]);
  const isDark = resolveEffectiveDark(settings.theme);

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [sidebarOpen]);

  useEffect(() => {
    const apply = () => {
      document.documentElement.classList.toggle('dark', resolveEffectiveDark(settings.theme));
    };
    apply();
    if (settings.theme === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
    return undefined;
  }, [settings.theme]);

  useEffect(() => {
    try {
      localStorage.setItem(SESSION_TAB_KEY, tab);
    } catch {
      // ignore storage errors
    }
  }, [tab]);

  useEffect(() => {
    listHistoryMeta()
      .then((items) => setHistoryMeta(items))
      .catch(() => {});

    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { aiAvailable?: boolean }) => setAiAvailable(Boolean(d.aiAvailable)))
      .catch(() => {});
  }, []);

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
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      const id = ++toastIdRef.current;
      setToast({ id, text, tone: opts?.tone, undoLabel: opts?.undoLabel, onUndo: opts?.onUndo });
      toastTimerRef.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
        toastTimerRef.current = null;
      }, 4200);
    },
    [],
  );

  // Decode #vault= share links
  useEffect(() => {
    if (!window.location.hash.startsWith('#vault=')) return;
    try {
      const decoded = decodeSharePayload(window.location.hash.slice(7));
      setRestoreSeed({ seedId: ++restoreSeedIdRef.current, text: decoded });
      setTab('restore');
    } catch {
      notify('Shared link could not be decoded — it may be truncated.', { tone: 'warning' });
    }
  }, [notify]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !e.shiftKey) {
        e.preventDefault();
        setPaletteOpen((p) => !p);
        return;
      }
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setBrandOpen(false);
        setShortcutsOpen(false);
        setSidebarOpen(false);
        return;
      }
      if (
        e.key === '?' &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        setShortcutsOpen((s) => !s);
        return;
      }
      if (e.altKey) {
        const map: Record<string, TabKey> = {
          '1': 'encode',
          '2': 'restore',
          '3': 'history',
          '4': 'diff',
          '5': 'verify',
          '6': 'formats',
          '7': 'settings',
        };
        if (map[e.key]) setTab(map[e.key]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handlePackageCreated = useCallback(
    (pkg: VaultPackage, serializedPreview: string, format: OutputFormat) => {
      setActivePackage((prev) => {
        // Only retain a single small package for undo so large videos never double RAM.
        if (prev && prev.header.sizeBytes <= 512_000) setUndoPackage(prev);
        else setUndoPackage(null);
        return pkg;
      });
      const id = `tv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const entry: HistoryEntry = {
        id,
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
        serializedPreview: serializedPreview.slice(0, 600),
      };
      const { packageData: _omit, ...meta } = entry;
      void _omit;
      setHistoryMeta((prev) => [meta, ...prev]);
      saveHistoryEntry(entry).catch(() => {});
      notify(`Archived ${pkg.header.filename}`, { tone: 'success' });
    },
    [notify],
  );

  const handleUndoPackage = useCallback(() => {
    setUndoPackage((prev) => {
      if (prev) setActivePackage(prev);
      return null;
    });
  }, []);

  const handleSendToRestore = useCallback(
    (
      payload: { text: string; pkg?: VaultPackage; packageFormat?: OutputFormat },
      originalBytes?: Uint8Array,
      originalFilename?: string,
    ) => {
      setRestoreSeed({
        seedId: ++restoreSeedIdRef.current,
        text: payload.pkg ? '' : payload.text,
        pkg: payload.pkg,
        packageFormat: payload.packageFormat,
        originalBytes,
        originalFilename,
      });
      setTab('restore');
    },
    [],
  );

  const handleClearActivePackage = useCallback(() => {
    setActivePackage(null);
    setUndoPackage(null);
  }, []);

  const handleDismissSandboxNotice = useCallback(() => {
    setSettings((prev) => {
      const next = { ...prev, sandboxNoticeDismissed: true };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleToggleTheme = useCallback(() => {
    setSettings((prev) => {
      const next: AppSettings = {
        ...prev,
        theme: resolveEffectiveDark(prev.theme) ? 'light' : 'dark',
      };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleOpenHistory = useCallback(
    async (meta: HistoryMeta) => {
      const full = await loadHistoryEntry(meta.id).catch(() => null);
      if (!full) {
        notify('Could not load saved archive from local storage.', { tone: 'warning' });
        return;
      }
      setActivePackage(full.packageData);
      setActiveFormat(full.format);
      setTab('encode');
    },
    [notify],
  );

  const handleRestoreHistory = useCallback(
    async (meta: HistoryMeta) => {
      const full = await loadHistoryEntry(meta.id).catch(() => null);
      if (!full) {
        notify('Could not load saved archive from local storage.', { tone: 'warning' });
        return;
      }
      const isLarge = full.packageData.header.sizeBytes > 500_000;
      setRestoreSeed({
        seedId: ++restoreSeedIdRef.current,
        text: isLarge ? '' : serializePackage(full.packageData, full.format),
        pkg: isLarge ? full.packageData : undefined,
        packageFormat: full.format,
        originalFilename: full.filename,
      });
      setTab('restore');
    },
    [notify],
  );

  const navItems = useMemo(
    () => [
      { key: 'encode' as TabKey, label: msg.navEncode, icon: Upload, shortcut: 'Alt+1' },
      { key: 'restore' as TabKey, label: msg.navRestore, icon: FileCode2, shortcut: 'Alt+2' },
      {
        key: 'history' as TabKey,
        label: msg.navHistory,
        icon: History,
        shortcut: 'Alt+3',
        badge: historyMeta.length > 0 ? historyMeta.length : undefined,
      },
      { key: 'diff' as TabKey, label: msg.navDiff, icon: GitCompare, shortcut: 'Alt+4' },
      { key: 'verify' as TabKey, label: msg.navVerify, icon: ShieldCheck, shortcut: 'Alt+5' },
      { key: 'formats' as TabKey, label: msg.navFormats, icon: Table2, shortcut: 'Alt+6' },
      { key: 'settings' as TabKey, label: msg.navSettings, icon: Settings, shortcut: 'Alt+7' },
    ],
    [msg, historyMeta.length],
  );

  const commands = useMemo<CommandItem[]>(
    () => [
      {
        id: 'go-encode',
        label: 'Go to Encode (File → Text)',
        section: 'Navigate',
        shortcut: 'Alt+1',
        action: () => setTab('encode'),
      },
      {
        id: 'go-restore',
        label: 'Go to Restore (Text → File)',
        section: 'Navigate',
        shortcut: 'Alt+2',
        action: () => setTab('restore'),
      },
      {
        id: 'go-history',
        label: 'Go to History',
        section: 'Navigate',
        shortcut: 'Alt+3',
        action: () => setTab('history'),
      },
      {
        id: 'go-diff',
        label: 'Go to Diff',
        section: 'Navigate',
        shortcut: 'Alt+4',
        action: () => setTab('diff'),
      },
      {
        id: 'go-verify',
        label: 'Go to Verify Suite',
        section: 'Navigate',
        shortcut: 'Alt+5',
        action: () => setTab('verify'),
      },
      {
        id: 'go-formats',
        label: 'Go to Format Matrix',
        section: 'Navigate',
        shortcut: 'Alt+6',
        action: () => setTab('formats'),
      },
      {
        id: 'go-settings',
        label: 'Go to Settings',
        section: 'Navigate',
        shortcut: 'Alt+7',
        action: () => setTab('settings'),
      },
      {
        id: 'toggle-theme',
        label: 'Toggle Light / Dark theme',
        section: 'View',
        action: handleToggleTheme,
      },
      { id: 'brand', label: 'Open Brand Kit', section: 'App', action: () => setBrandOpen(true) },
      {
        id: 'shortcuts',
        label: 'Keyboard Shortcuts',
        section: 'Help',
        shortcut: '?',
        action: () => setShortcutsOpen(true),
      },
    ],
    [handleToggleTheme],
  );

  const handleClearAllLocalData = useCallback(async () => {
    await clearAllHistory().catch(() => {});
    try {
      localStorage.removeItem(SESSION_TAB_KEY);
    } catch {
      // ignore
    }
    setHistoryMeta([]);
    setActivePackage(null);
    setUndoPackage(null);
    updateSettings(DEFAULT_SETTINGS);
    notify('All local data cleared', { tone: 'neutral' });
  }, [updateSettings, notify]);

  const selectTab = (next: TabKey) => {
    setTab(next);
    setSidebarOpen(false);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex bg-[var(--bg)] text-[var(--text)]">
        {/* Mobile sidebar backdrop */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/45 lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-50 w-60 flex flex-col border-r border-[var(--border)] bg-[var(--surface)] transition-transform duration-150 lg:static lg:translate-x-0 shrink-0 ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
          aria-label="Primary navigation"
        >
          <div className="h-14 flex items-center justify-between px-4 border-b border-[var(--border)]">
            <button
              type="button"
              onClick={() => setBrandOpen(true)}
              className="text-[var(--text)] hover:opacity-80 transition-opacity cursor-pointer"
              aria-label="Open TextVault brand kit"
            >
              <TextVaultLogo />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="p-1 rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] lg:hidden"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex-1 p-2.5 space-y-0.5 overflow-y-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => selectTab(item.key)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[6px] text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-[var(--accent)]' : 'text-[var(--text-subtle)]'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined ? (
                    <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--surface-3)] font-mono-data text-[10px] text-[var(--text-muted)]">
                      {item.badge}
                    </span>
                  ) : (
                    <kbd className="hidden xl:inline text-[10px] font-mono-data text-[var(--text-subtle)]">
                      {item.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-3 border-t border-[var(--border)] space-y-2">
            <PWAInstallButton label={msg.installApp} />
            <div className="flex items-center justify-between text-[11px] text-[var(--text-subtle)] px-1">
              <span>{msg.localOnlyBadge}</span>
              <button
                type="button"
                onClick={() => setShortcutsOpen(true)}
                className="inline-flex items-center gap-1 hover:text-[var(--text)] cursor-pointer"
                aria-label="Keyboard shortcuts"
              >
                <Keyboard className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </aside>

        {/* Main workspace */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="h-14 sticky top-0 z-30 flex items-center justify-between gap-3 px-4 border-b border-[var(--border)] bg-[var(--surface)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="p-1.5 rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-xs text-[var(--text-muted)] hover:border-[var(--border-strong)] transition-colors cursor-pointer min-w-0 w-44 sm:w-64"
              >
                <Search className="w-3.5 h-3.5 shrink-0 text-[var(--text-subtle)]" aria-hidden="true" />
                <span className="truncate flex-1 text-left">{msg.searchPlaceholder}</span>
                <kbd className="hidden sm:inline px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] font-mono-data text-[10px] text-[var(--text-subtle)]">
                  ⌘K
                </kbd>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleTheme}
                className="tv-btn-secondary p-1.5"
                aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
                title={isDark ? 'Light theme' : 'Dark theme'}
              >
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </header>

          <OfflineBanner text={msg.offlineBanner} />

          <main
            className="flex-1 p-3.5 sm:p-5 max-w-6xl w-full mx-auto"
            style={{
              paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))',
            }}
          >
            {tab === 'encode' && (
              <ErrorBoundary>
                <div className="space-y-4">
                  <div>
                    <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--text)]">
                      {msg.encodeTitle}
                    </h1>
                    <p className="text-sm text-[var(--text-muted)] mt-1 max-w-2xl">
                      {msg.encodeSubtitle}
                    </p>
                  </div>
                  <FileToTextTab
                    onPackageCreated={handlePackageCreated}
                    onSendToRestore={handleSendToRestore}
                    onNotify={notify}
                    activePackage={activePackage}
                    activeFormat={activeFormat}
                    onFormatChange={setActiveFormat}
                    onUndoPackage={handleUndoPackage}
                    onClearActivePackage={handleClearActivePackage}
                    canUndo={Boolean(undoPackage)}
                    aiAvailable={settings.privacyMode === 'allow-ai-opt-in' && aiAvailable}
                  />
                </div>
              </ErrorBoundary>
            )}

            {tab === 'restore' && (
              <ErrorBoundary>
                <TextToFileTab
                  seedId={restoreSeed.seedId}
                  initialText={restoreSeed.text}
                  initialPackage={restoreSeed.pkg}
                  initialPackageFormat={restoreSeed.packageFormat}
                  initialOriginalBytes={restoreSeed.originalBytes}
                  initialOriginalFilename={restoreSeed.originalFilename}
                  aiAvailable={settings.privacyMode === 'allow-ai-opt-in' && aiAvailable}
                  sandboxNoticeDismissed={settings.sandboxNoticeDismissed}
                  onDismissSandboxNotice={handleDismissSandboxNotice}
                  onNotify={notify}
                />
              </ErrorBoundary>
            )}

            {tab === 'history' && (
              <ErrorBoundary>
                <HistoryView
                  entries={historyMeta}
                  onToggleFavorite={async (id) => {
                    const target = historyMeta.find((e) => e.id === id);
                    if (!target) return;
                    const favorite = !target.favorite;
                    await updateHistoryMeta(id, { favorite }).catch(() => {});
                    setHistoryMeta((prev) => prev.map((e) => (e.id === id ? { ...e, favorite } : e)));
                  }}
                  onRename={async (id, filename) => {
                    await updateHistoryMeta(id, { filename }).catch(() => {});
                    setHistoryMeta((prev) => prev.map((e) => (e.id === id ? { ...e, filename } : e)));
                  }}
                  onAddTag={async (id, tag) => {
                    const target = historyMeta.find((e) => e.id === id);
                    if (!target || target.tags.includes(tag)) return;
                    const tags = [...target.tags, tag];
                    await updateHistoryMeta(id, { tags }).catch(() => {});
                    setHistoryMeta((prev) => prev.map((e) => (e.id === id ? { ...e, tags } : e)));
                  }}
                  onDelete={async (id) => {
                    await deleteHistoryEntry(id).catch(() => {});
                    setHistoryMeta((prev) => prev.filter((e) => e.id !== id));
                  }}
                  onClearAll={async () => {
                    await clearAllHistory().catch(() => {});
                    setHistoryMeta([]);
                    notify('History cleared');
                  }}
                  onOpenEntry={(meta) => void handleOpenHistory(meta)}
                  onRestoreEntry={(meta) => void handleRestoreHistory(meta)}
                  onLoadFullEntry={loadHistoryEntry}
                  onNotify={(m) => notify(m, { tone: 'success' })}
                />
              </ErrorBoundary>
            )}

            {tab === 'diff' && (
              <ErrorBoundary>
                <DiffView onNotify={(m) => notify(m)} />
              </ErrorBoundary>
            )}

            {tab === 'verify' && (
              <ErrorBoundary>
                <VerifySuiteView />
              </ErrorBoundary>
            )}

            {tab === 'formats' && (
              <ErrorBoundary>
                <FormatMatrixView />
              </ErrorBoundary>
            )}

            {tab === 'settings' && (
              <ErrorBoundary>
                <SettingsView
                  settings={settings}
                  onChange={updateSettings}
                  aiAvailable={aiAvailable}
                  onClearAllLocalData={handleClearAllLocalData}
                  onOpenBrand={() => setBrandOpen(true)}
                  onOpenShortcuts={() => setShortcutsOpen(true)}
                />
              </ErrorBoundary>
            )}
          </main>
        </div>

        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
        <BrandModal open={brandOpen} onClose={() => setBrandOpen(false)} />
        <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        <Toast toast={toast} onDismiss={dismissToast} />
      </div>
    </MotionConfig>
  );
}
