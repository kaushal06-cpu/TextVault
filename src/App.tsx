import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import {
  CheckCircle2,
  FileCode2,
  GitCompareArrows,
  History,
  Menu,
  Moon,
  Search,
  Settings as SettingsIcon,
  Sun,
  Table2,
  UploadCloud,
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
import { formatBytes, serializePackage } from './core/codec';
import { clearAllHistory, deleteHistoryEntry, listHistoryEntries, saveHistoryEntry } from './core/historyDb';
import { getMessages } from './core/i18n';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  resolveEffectiveDark,
  saveSettings,
  type AppSettings,
} from './core/settings';
import type { HistoryEntry, OutputFormat, VaultPackage } from './types/vault';

type TabKey = 'encode' | 'restore' | 'history' | 'diff' | 'verify' | 'formats' | 'settings';

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [tab, setTab] = useState<TabKey>('encode');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [draggingGlobal, setDraggingGlobal] = useState(false);

  const [aiAvailable, setAiAvailable] = useState(false);
  const [activeFormat, setActiveFormat] = useState<OutputFormat>(() => loadSettings().defaultOutputFormat);
  const [packageStack, setPackageStack] = useState<VaultPackage[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [statusBar, setStatusBar] = useState({ label: 'Ready', bytes: 0, encoding: 'UTF-8' });

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const [restoreSeed, setRestoreSeed] = useState<{
    text: string;
    originalBytes?: Uint8Array;
    originalFilename?: string;
  }>({ text: '' });

  const msg = useMemo(() => getMessages(settings.locale), [settings.locale]);
  const activePackage = packageStack.length > 0 ? packageStack[packageStack.length - 1] : null;

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  // Apply light/dark/system theme class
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
      }, 4500);
    },
    [],
  );

  // Load IndexedDB history + server AI capability check
  useEffect(() => {
    listHistoryEntries().then(setHistory).catch(() => {});
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { aiAvailable?: boolean }) => setAiAvailable(Boolean(d.aiAvailable)))
      .catch(() => {});
  }, []);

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

  // Global keyboard shortcuts (Ctrl/Cmd+K, Alt+1..7, ?, Esc)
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
        if (e.key === '1') setTab('encode');
        else if (e.key === '2') setTab('restore');
        else if (e.key === '3') setTab('history');
        else if (e.key === '4') setTab('diff');
        else if (e.key === '5') setTab('verify');
        else if (e.key === '6') setTab('formats');
        else if (e.key === '7') setTab('settings');
        return;
      }
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      if (!typing && e.key === '?' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Global drag-and-drop indicator
  useEffect(() => {
    let depth = 0;
    const onEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        depth += 1;
        setDraggingGlobal(true);
      }
    };
    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDraggingGlobal(false);
    };
    const onDrop = () => {
      depth = 0;
      setDraggingGlobal(false);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  const navItems: Array<{ key: TabKey; label: string; Icon: typeof FileCode2; shortcut: string }> = useMemo(
    () => [
      { key: 'encode', label: msg.navEncode, Icon: UploadCloud, shortcut: 'Alt+1' },
      { key: 'restore', label: msg.navRestore, Icon: FileCode2, shortcut: 'Alt+2' },
      { key: 'history', label: msg.navHistory, Icon: History, shortcut: 'Alt+3' },
      { key: 'diff', label: msg.navDiff, Icon: GitCompareArrows, shortcut: 'Alt+4' },
      { key: 'verify', label: msg.navVerify, Icon: CheckCircle2, shortcut: 'Alt+5' },
      { key: 'formats', label: msg.navFormats, Icon: Table2, shortcut: 'Alt+6' },
      { key: 'settings', label: msg.navSettings, Icon: SettingsIcon, shortcut: 'Alt+7' },
    ],
    [msg],
  );

  const commands: CommandItem[] = useMemo(
    () => [
      ...navItems.map((n) => ({
        id: `nav-${n.key}`,
        label: `Go to ${n.label}`,
        section: 'Navigation',
        shortcut: n.shortcut,
        action: () => setTab(n.key),
      })),
      { id: 'theme-system', label: 'Theme: System default', section: 'Appearance', action: () => updateSettings({ ...settings, theme: 'system' }) },
      { id: 'theme-light', label: 'Theme: Light', section: 'Appearance', action: () => updateSettings({ ...settings, theme: 'light' }) },
      { id: 'theme-dark', label: 'Theme: Dark (warm charcoal)', section: 'Appearance', action: () => updateSettings({ ...settings, theme: 'dark' }) },
      { id: 'brand', label: 'Open Brand & SVG logos', section: 'App', action: () => setBrandOpen(true) },
      { id: 'shortcuts', label: 'Open Keyboard shortcuts', section: 'App', shortcut: '?', action: () => setShortcutsOpen(true) },
    ],
    [navItems, settings, updateSettings],
  );

  const handlePackageCreated = async (pkg: VaultPackage, serialized: string, format: OutputFormat) => {
    setPackageStack((prev) => [...prev.slice(-9), pkg]);
    setStatusBar({ label: pkg.header.filename, bytes: pkg.header.sizeBytes, encoding: pkg.header.mimeType });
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
    await saveHistoryEntry(entry).catch(() => {});
    setHistory((prev) => [entry, ...prev]);
  };

  const handleRenameHistory = async (id: string, filename: string) => {
    const target = history.find((e) => e.id === id);
    if (!target) return;
    const updated = { ...target, filename };
    await saveHistoryEntry(updated).catch(() => {});
    setHistory((prev) => prev.map((e) => (e.id === id ? updated : e)));
    notify(`Renamed to ${filename}`);
  };

  const handleClearAllLocalData = async () => {
    await clearAllHistory().catch(() => {});
    setHistory([]);
    setPackageStack([]);
    setRestoreSeed({ text: '' });
    try {
      localStorage.removeItem('tv-restore-draft-v2');
      localStorage.removeItem('tv-settings-v2');
    } catch {
      // ignore
    }
    setSettings(DEFAULT_SETTINGS);
    notify('All local data cleared', { tone: 'neutral' });
  };

  const activeNav = navItems.find((n) => n.key === tab) || navItems[0];
  const isDark = resolveEffectiveDark(settings.theme);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--surface)] border-r border-[var(--border)]">
      <div className="h-12 px-3.5 flex items-center justify-between border-b border-[var(--border)] shrink-0">
        <button
          type="button"
          onClick={() => {
            setTab('encode');
            setSidebarOpen(false);
          }}
          className="text-[var(--text)] focus:outline-none"
          aria-label="TextVault Home"
        >
          <TextVaultLogo variant="horizontal" monochrome />
        </button>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="md:hidden p-1 rounded text-[var(--text-muted)]"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-2.5">
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-xs text-[var(--text-muted)] hover:border-[var(--border-strong)] transition-colors duration-150"
        >
          <span className="inline-flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5" aria-hidden="true" />
            {msg.searchPlaceholder}
          </span>
          <kbd className="font-mono-data text-[10px] px-1 rounded border border-[var(--border)] bg-[var(--surface)]">⌘K</kbd>
        </button>
      </div>

      <nav aria-label="Workspace navigation" className="flex-1 px-2 py-1 space-y-0.5 overflow-y-auto">
        {navItems.map(({ key, label, Icon }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setSidebarOpen(false);
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[6px] text-xs font-medium transition-colors duration-150 ${
                active
                  ? 'bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)]'
                  : 'text-[var(--text-muted)] border border-transparent hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
              {key === 'history' && history.length > 0 && (
                <span className="ml-auto font-mono-data text-[10px] text-[var(--text-subtle)]">{history.length}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-2.5 border-t border-[var(--border)] space-y-2 shrink-0">
        <PWAInstallButton label={msg.installApp} />
        <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-subtle)] px-1">
          <span>{msg.localOnlyBadge}</span>
          <button
            type="button"
            onClick={() => updateSettings({ ...settings, theme: isDark ? 'light' : 'dark' })}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="p-1 rounded hover:bg-[var(--surface-2)] text-[var(--text-muted)]"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" aria-hidden="true" /> : <Moon className="w-3.5 h-3.5" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <div className="min-h-screen flex bg-[var(--bg)] text-[var(--text)]">
          {/* Desktop Sidebar */}
          <aside className="hidden md:block w-56 shrink-0 sticky top-0 h-screen">{sidebarContent}</aside>

          {/* Mobile Drawer */}
          {sidebarOpen && (
            <div className="fixed inset-0 z-50 md:hidden flex">
              <div className="w-60 h-full">{sidebarContent}</div>
              <div className="flex-1 bg-black/40" onClick={() => setSidebarOpen(false)} />
            </div>
          )}

          {/* Main Column */}
          <div className="flex-1 min-w-0 flex flex-col">
            <OfflineBanner text={msg.offlineBanner} />

            {/* Compact Breadcrumb Header */}
            <header className="h-12 px-4 flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] sticky top-0 z-30">
              <div className="flex items-center gap-2 min-w-0 text-xs">
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  aria-label="Open navigation menu"
                  className="md:hidden p-1 rounded hover:bg-[var(--surface-2)] text-[var(--text-muted)]"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <span className="text-[var(--text-subtle)] hidden sm:inline">TextVault</span>
                <span className="text-[var(--text-subtle)] hidden sm:inline">/</span>
                <span className="font-medium text-[var(--text)] truncate">{activeNav.label}</span>
              </div>

              <div className="flex items-center gap-2 shrink-0 text-[11px]">
                <button type="button" onClick={() => setShortcutsOpen(true)} className="text-[var(--text-subtle)] hover:text-[var(--text)] hidden sm:inline">
                  Shortcuts (?)
                </button>
                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  className="tv-btn-secondary px-2 py-1 inline-flex items-center gap-1 md:hidden"
                  aria-label="Open command palette"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
              </div>
            </header>

            {/* Workspace Content */}
            <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto">
              {tab === 'encode' && (
                <div className="space-y-5">
                  <div>
                    <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--text)]">{msg.encodeTitle}</h1>
                    <p className="text-sm text-[var(--text-muted)] mt-1 max-w-2xl">{msg.encodeSubtitle}</p>
                  </div>
                  <FileToTextTab
                    onPackageCreated={handlePackageCreated}
                    onSendToRestore={(serialized, origBytes, origName) => {
                      setRestoreSeed({ text: serialized, originalBytes: origBytes, originalFilename: origName });
                      setTab('restore');
                    }}
                    onNotify={notify}
                    activePackage={activePackage}
                    activeFormat={activeFormat}
                    onFormatChange={setActiveFormat}
                    onUndoPackage={() => setPackageStack((prev) => prev.slice(0, -1))}
                    onClearActivePackage={() => setPackageStack([])}
                    canUndo={packageStack.length > 1}
                    aiAvailable={settings.privacyMode === 'allow-ai-opt-in' && aiAvailable}
                  />
                </div>
              )}

              {tab === 'restore' && (
                <TextToFileTab
                  initialText={restoreSeed.text}
                  initialOriginalBytes={restoreSeed.originalBytes}
                  initialOriginalFilename={restoreSeed.originalFilename}
                  aiAvailable={settings.privacyMode === 'allow-ai-opt-in' && aiAvailable}
                  sandboxNoticeDismissed={settings.sandboxNoticeDismissed}
                  onDismissSandboxNotice={() => updateSettings({ ...settings, sandboxNoticeDismissed: true })}
                  onNotify={notify}
                  onStatusChange={setStatusBar}
                />
              )}

              {tab === 'history' && (
                <HistoryView
                  entries={history}
                  onToggleFavorite={async (id) => {
                    const t = history.find((e) => e.id === id);
                    if (!t) return;
                    const u = { ...t, favorite: !t.favorite };
                    await saveHistoryEntry(u).catch(() => {});
                    setHistory((prev) => prev.map((e) => (e.id === id ? u : e)));
                  }}
                  onRename={handleRenameHistory}
                  onAddTag={async (id, tag) => {
                    const t = history.find((e) => e.id === id);
                    if (!t || t.tags.includes(tag)) return;
                    const u = { ...t, tags: [...t.tags, tag] };
                    await saveHistoryEntry(u).catch(() => {});
                    setHistory((prev) => prev.map((e) => (e.id === id ? u : e)));
                  }}
                  onDelete={async (id) => {
                    await deleteHistoryEntry(id).catch(() => {});
                    setHistory((prev) => prev.filter((e) => e.id !== id));
                  }}
                  onClearAll={async () => {
                    await clearAllHistory().catch(() => {});
                    setHistory([]);
                    notify('History cleared');
                  }}
                  onOpenEntry={(entry) => {
                    setPackageStack((prev) => [...prev.slice(-9), entry.packageData]);
                    setActiveFormat(entry.format);
                    setTab('encode');
                  }}
                  onRestoreEntry={(entry) => {
                    setRestoreSeed({ text: serializePackage(entry.packageData, entry.format) });
                    setTab('restore');
                  }}
                  onNotify={(m) => notify(m)}
                />
              )}

              {tab === 'diff' && <DiffView onNotify={(m) => notify(m)} />}

              {tab === 'verify' && <VerifySuiteView />}

              {tab === 'formats' && <FormatMatrixView />}

              {tab === 'settings' && (
                <SettingsView
                  settings={settings}
                  onChange={updateSettings}
                  aiAvailable={aiAvailable}
                  onClearAllLocalData={handleClearAllLocalData}
                  onOpenBrand={() => setBrandOpen(true)}
                  onOpenShortcuts={() => setShortcutsOpen(true)}
                />
              )}
            </main>

            {/* Dense Tool Status Bar */}
            <footer className="h-7 px-4 border-t border-[var(--border)] bg-[var(--surface)] flex items-center justify-between gap-4 text-[11px] font-mono-data text-[var(--text-subtle)] shrink-0">
              <span className="truncate">{statusBar.label}</span>
              <div className="flex items-center gap-3 shrink-0">
                <span>{formatBytes(statusBar.bytes)}</span>
                <span className="hidden sm:inline">{statusBar.encoding}</span>
                <span className="uppercase">{settings.locale}</span>
              </div>
            </footer>
          </div>

          {/* Global drag overlay */}
          {draggingGlobal && (
            <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-black/35">
              <div className="tv-surface px-6 py-4 text-sm font-medium text-[var(--text)]">
                Drop file to load into TextVault
              </div>
            </div>
          )}

          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
          <BrandModal open={brandOpen} onClose={() => setBrandOpen(false)} />
          <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
          <Toast toast={toast} onDismiss={dismissToast} />
        </div>
      </ErrorBoundary>
    </MotionConfig>
  );
}
