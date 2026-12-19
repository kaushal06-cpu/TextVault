import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { BrandModal } from './components/BrandModal';
import { CommandPalette, type CommandItem } from './components/CommandPalette';
import { DiffView } from './components/DiffView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FileToTextTab } from './components/FileToTextTab';
import { FormatMatrixView } from './components/FormatMatrixView';
import { HistoryView } from './components/HistoryView';
import { OfflineBanner } from './components/PWAInstallButton';
import { SettingsView } from './components/SettingsView';
import { ShortcutsModal } from './components/ShortcutsModal';
import { AppHeader } from './components/shell/AppHeader';
import { Sidebar, type TabKey } from './components/shell/Sidebar';
import { TextToFileTab } from './components/TextToFileTab';
import { Toast, type ToastMessage } from './components/Toast';
import { VerifySuiteView } from './components/VerifySuiteView';
import { decodeSharePayload } from './core/bytes';
import { serializePackage } from './core/codec';
import {
  clearAllHistory,
  deleteHistoryEntry,
  listHistoryMeta,
  loadHistoryPackage,
  saveHistoryPackage,
  updateHistoryMeta,
} from './core/historyDb';
import { getMessages } from './core/i18n';
import { clearSessionState, loadSessionState, saveSessionState } from './core/session';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  resolveEffectiveDark,
  saveSettings,
  type AppSettings,
} from './core/settings';
import type { HistoryMeta, OutputFormat, VaultPackage } from './types/vault';

const VALID_TABS: Set<string> = new Set(['encode', 'restore', 'history', 'diff', 'verify', 'formats', 'settings']);

export default function App() {
  const initialSession = useMemo(() => loadSessionState(), []);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [tab, setTab] = useState<TabKey>(() =>
    initialSession && VALID_TABS.has(initialSession.activeNav) ? (initialSession.activeNav as TabKey) : 'encode',
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [aiAvailable, setAiAvailable] = useState(false);
  const [activeFormat, setActiveFormat] = useState<OutputFormat>(
    () => initialSession?.activeFormat ?? loadSettings().defaultOutputFormat,
  );
  // Keep ONLY the current package in React state (never retain a stack of multi-MB packages).
  const [activePackage, setActivePackage] = useState<VaultPackage | null>(null);
  const [historyMeta, setHistoryMeta] = useState<HistoryMeta[]>([]);
  const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const [restoreSeed, setRestoreSeed] = useState<{
    text: string;
    compareOriginalBytes?: Uint8Array;
  }>(() => ({ text: initialSession?.restoreDraft ?? '' }));

  const msg = useMemo(() => getMessages(settings.locale), [settings.locale]);
  const isDark = resolveEffectiveDark(settings.theme);

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  // Lock background scroll while mobile navigation drawer is open
  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [sidebarOpen]);

  // Apply system / light / dark theme class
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

  // Autosave active tab & format
  useEffect(() => {
    saveSessionState({ activeNav: tab, activeFormat });
  }, [tab, activeFormat]);

  // Recover history list & latest autosaved archive on reload
  useEffect(() => {
    listHistoryMeta()
      .then(async (items) => {
        setHistoryMeta(items);
        if (initialSession?.encodeHistoryId) {
          const exists = items.some((x) => x.id === initialSession.encodeHistoryId);
          if (exists) {
            const pkg = await loadHistoryPackage(initialSession.encodeHistoryId);
            if (pkg) setActivePackage(pkg);
          }
        }
      })
      .catch(() => {});

    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { aiAvailable?: boolean }) => setAiAvailable(Boolean(d.aiAvailable)))
      .catch(() => {});
  }, [initialSession?.encodeHistoryId]);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const notify = useCallback(
    (text: string, opts?: { tone?: 'neutral' | 'success' | 'warning'; undoLabel?: string; onUndo?: () => void }) => {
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
      setRestoreSeed({ text: decoded });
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
    (pkg: VaultPackage, format: OutputFormat) => {
      setActivePackage(pkg);
      const id = `tv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const meta: HistoryMeta = {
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
        packageByteSize: 0,
      };
      saveHistoryPackage(meta, pkg)
        .then(() => listHistoryMeta().then(setHistoryMeta))
        .catch(() => {});
      saveSessionState({ encodeHistoryId: id, encodeFilename: pkg.header.filename });
      notify(`Archived ${pkg.header.filename}`, { tone: 'success' });
    },
    [notify],
  );

  const handleSendToRestore = useCallback((serialized: string, originalBytes?: Uint8Array) => {
    setRestoreSeed({ text: serialized, compareOriginalBytes: originalBytes });
    setTab('restore');
  }, []);

  const handleClearActivePackage = useCallback(() => {
    setActivePackage(null);
    saveSessionState({ encodeHistoryId: undefined, encodeFilename: undefined });
  }, []);

  const handleDraftChange = useCallback((draft: string) => {
    saveSessionState({ restoreDraft: draft });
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
      setLoadingHistoryId(meta.id);
      try {
        const pkg = await loadHistoryPackage(meta.id);
        if (pkg) {
          setActivePackage(pkg);
          setActiveFormat(meta.format);
          saveSessionState({ encodeHistoryId: meta.id, encodeFilename: meta.filename });
          setTab('encode');
        } else {
          notify('Archive Blob not found in IndexedDB.', { tone: 'warning' });
        }
      } finally {
        setLoadingHistoryId(null);
      }
    },
    [notify],
  );

  const handleRestoreHistory = useCallback(
    async (meta: HistoryMeta) => {
      setLoadingHistoryId(meta.id);
      try {
        const pkg = await loadHistoryPackage(meta.id);
        if (pkg) {
          setRestoreSeed({ text: serializePackage(pkg, meta.format) });
          setTab('restore');
        } else {
          notify('Archive Blob not found in IndexedDB.', { tone: 'warning' });
        }
      } finally {
        setLoadingHistoryId(null);
      }
    },
    [notify],
  );

  const navLabels = useMemo<Record<TabKey, string>>(
    () => ({
      encode: msg.nav.encode,
      restore: msg.nav.restore,
      history: msg.nav.history,
      diff: msg.nav.diff,
      verify: msg.nav.verify,
      formats: msg.nav.formats,
      settings: msg.nav.settings,
    }),
    [msg.nav],
  );

  const commands = useMemo<CommandItem[]>(
    () => [
      { id: 'go-encode', label: 'Go to Encode (File → Text)', shortcut: 'Alt+1', run: () => setTab('encode') },
      { id: 'go-restore', label: 'Go to Restore (Text → File)', shortcut: 'Alt+2', run: () => setTab('restore') },
      { id: 'go-history', label: 'Go to History', shortcut: 'Alt+3', run: () => setTab('history') },
      { id: 'go-diff', label: 'Go to Diff', shortcut: 'Alt+4', run: () => setTab('diff') },
      { id: 'go-verify', label: 'Go to Verify Suite', shortcut: 'Alt+5', run: () => setTab('verify') },
      { id: 'go-formats', label: 'Go to Format Matrix', shortcut: 'Alt+6', run: () => setTab('formats') },
      { id: 'go-settings', label: 'Go to Settings', shortcut: 'Alt+7', run: () => setTab('settings') },
      { id: 'toggle-theme', label: 'Toggle Light / Dark theme', run: handleToggleTheme },
      { id: 'brand', label: 'Open Brand Kit', run: () => setBrandOpen(true) },
      { id: 'shortcuts', label: 'Keyboard Shortcuts', run: () => setShortcutsOpen(true) },
    ],
    [handleToggleTheme],
  );

  const handleClearAllLocalData = useCallback(async () => {
    await clearAllHistory().catch(() => {});
    clearSessionState();
    setHistoryMeta([]);
    setActivePackage(null);
    updateSettings(DEFAULT_SETTINGS);
    notify('All local data cleared', { tone: 'neutral' });
  }, [updateSettings, notify]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex bg-[var(--bg)] text-[var(--text)]">
        <Sidebar
          open={sidebarOpen}
          activeTab={tab}
          historyCount={historyMeta.length}
          onSelectTab={setTab}
          onClose={() => setSidebarOpen(false)}
          onOpenBrand={() => setBrandOpen(true)}
          labels={navLabels}
        />

        <div className="flex-1 min-w-0 flex flex-col">
          <AppHeader
            onOpenSidebar={() => setSidebarOpen(true)}
            onOpenPalette={() => setPaletteOpen(true)}
            onToggleTheme={handleToggleTheme}
            onOpenBrand={() => setBrandOpen(true)}
            isDark={isDark}
          />
          <OfflineBanner />

          <main
            className="flex-1 p-3.5 sm:p-5 max-w-6xl w-full mx-auto"
            style={{
              paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))',
            }}
          >
            {tab === 'encode' && (
              <ErrorBoundary label="Encode" onRecover={() => setActivePackage(null)}>
                <div className="space-y-4">
                  <div>
                    <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--text)]">
                      {msg.encodeTitle}
                    </h1>
                    <p className="text-sm text-[var(--muted)] mt-1 max-w-2xl">{msg.encodeSubtitle}</p>
                  </div>
                  <FileToTextTab
                    onPackageCreated={handlePackageCreated}
                    onSendToRestore={handleSendToRestore}
                    onNotify={notify}
                    activePackage={activePackage}
                    activeFormat={activeFormat}
                    onFormatChange={setActiveFormat}
                    onClearActivePackage={handleClearActivePackage}
                    aiAvailable={settings.privacyMode === 'allow-ai-opt-in' && aiAvailable}
                  />
                </div>
              </ErrorBoundary>
            )}

            {tab === 'restore' && (
              <ErrorBoundary label="Restore">
                <TextToFileTab
                  initialText={restoreSeed.text}
                  compareOriginalBytes={restoreSeed.compareOriginalBytes}
                  aiAvailable={settings.privacyMode === 'allow-ai-opt-in' && aiAvailable}
                  sandboxNoticeDismissed={settings.sandboxNoticeDismissed}
                  onDismissSandboxNotice={handleDismissSandboxNotice}
                  onNotify={notify}
                  onDraftChange={handleDraftChange}
                />
              </ErrorBoundary>
            )}

            {tab === 'history' && (
              <ErrorBoundary label="History">
                <HistoryView
                  entries={historyMeta}
                  loadingId={loadingHistoryId}
                  onToggleFavorite={async (id) => {
                    const target = historyMeta.find((e) => e.id === id);
                    if (!target) return;
                    const updated = { ...target, favorite: !target.favorite };
                    await updateHistoryMeta(updated).catch(() => {});
                    setHistoryMeta((prev) => prev.map((e) => (e.id === id ? updated : e)));
                  }}
                  onRename={async (id, filename) => {
                    const target = historyMeta.find((e) => e.id === id);
                    if (!target) return;
                    const updated = { ...target, filename };
                    await updateHistoryMeta(updated).catch(() => {});
                    setHistoryMeta((prev) => prev.map((e) => (e.id === id ? updated : e)));
                  }}
                  onAddTag={async (id, tag) => {
                    const target = historyMeta.find((e) => e.id === id);
                    if (!target || target.tags.includes(tag)) return;
                    const updated = { ...target, tags: [...target.tags, tag] };
                    await updateHistoryMeta(updated).catch(() => {});
                    setHistoryMeta((prev) => prev.map((e) => (e.id === id ? updated : e)));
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
                  onOpenEntry={(entry) => void handleOpenHistory(entry)}
                  onRestoreEntry={(entry) => void handleRestoreHistory(entry)}
                  onNotify={(m) => notify(m, { tone: 'success' })}
                />
              </ErrorBoundary>
            )}

            {tab === 'diff' && (
              <ErrorBoundary label="Diff">
                <DiffView onNotify={(m) => notify(m)} />
              </ErrorBoundary>
            )}

            {tab === 'verify' && (
              <ErrorBoundary label="Verify Suite">
                <VerifySuiteView />
              </ErrorBoundary>
            )}

            {tab === 'formats' && (
              <ErrorBoundary label="Format Matrix">
                <FormatMatrixView />
              </ErrorBoundary>
            )}

            {tab === 'settings' && (
              <ErrorBoundary label="Settings">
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
