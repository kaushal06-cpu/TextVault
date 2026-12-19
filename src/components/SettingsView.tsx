import { ShieldCheck, Trash2 } from 'lucide-react';
import type { AppSettings, Locale, ThemeMode } from '../core/settings';
import type { OutputFormat } from '../types/vault';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  aiAvailable: boolean;
  onClearAllLocalData: () => void;
  onOpenBrand: () => void;
  onOpenShortcuts: () => void;
}

export function SettingsView({
  settings,
  onChange,
  aiAvailable,
  onClearAllLocalData,
  onOpenBrand,
  onOpenShortcuts,
}: SettingsViewProps) {
  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--text)]">Settings</h1>
        <p className="text-sm text-[var(--text-muted)] mt-1">
          Configure defaults, theme, language, privacy, and local storage. Changes save automatically on this device.
        </p>
      </div>

      {/* Appearance & Language */}
      <section className="tv-surface p-5 space-y-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-subtle)]">Appearance &amp; Language</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[var(--text)]">Theme</span>
            <select
              value={settings.theme}
              onChange={(e) => update('theme', e.target.value as ThemeMode)}
              className="tv-input w-full px-2.5 py-2 text-xs"
            >
              <option value="system">System default</option>
              <option value="light">Light</option>
              <option value="dark">Dark (warm charcoal)</option>
            </select>
          </label>

          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[var(--text)]">Language</span>
            <select
              value={settings.locale}
              onChange={(e) => update('locale', e.target.value as Locale)}
              className="tv-input w-full px-2.5 py-2 text-xs"
            >
              <option value="en">English (en)</option>
              <option value="hi">हिन्दी — Hindi (hi)</option>
              <option value="gu">ગુજરાતી — Gujarati (gu)</option>
            </select>
          </label>
        </div>
      </section>

      {/* Encoding Defaults */}
      <section className="tv-surface p-5 space-y-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-subtle)]">Encoding Defaults</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[var(--text)]">Default output format</span>
            <select
              value={settings.defaultOutputFormat}
              onChange={(e) => update('defaultOutputFormat', e.target.value as OutputFormat)}
              className="tv-input w-full px-2.5 py-2 text-xs"
            >
              <option value="json">JSON</option>
              <option value="yaml">YAML</option>
              <option value="markdown">Markdown</option>
              <option value="txt">Plain TXT</option>
            </select>
          </label>

          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[var(--text)]">Chunk size</span>
            <select
              value={settings.chunkSize}
              onChange={(e) => update('chunkSize', Number(e.target.value))}
              className="tv-input w-full px-2.5 py-2 text-xs"
            >
              <option value={32768}>32 KB (chat/email)</option>
              <option value={65536}>64 KB (balanced)</option>
              <option value={131072}>128 KB (fewer chunks)</option>
            </select>
          </label>

          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[var(--text)]">Compression</span>
            <select
              value={settings.compression === 'none' ? 'none' : String(settings.compressionLevel)}
              onChange={(e) => {
                if (e.target.value === 'none') {
                  onChange({ ...settings, compression: 'none' });
                } else {
                  onChange({ ...settings, compression: 'gzip', compressionLevel: Number(e.target.value) as 1 | 6 | 9 });
                }
              }}
              className="tv-input w-full px-2.5 py-2 text-xs"
            >
              <option value="none">None (raw Base64)</option>
              <option value="1">gzip level 1 (fastest)</option>
              <option value="6">gzip level 6 (default)</option>
              <option value="9">gzip level 9 (smallest)</option>
            </select>
          </label>
        </div>
      </section>

      {/* Privacy & AI Provider */}
      <section className="tv-surface p-5 space-y-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-subtle)]">Privacy &amp; AI Provider</h2>
        <div className="space-y-3 text-xs">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="radio"
              name="privacyMode"
              checked={settings.privacyMode === 'local-only'}
              onChange={() => update('privacyMode', 'local-only')}
              className="mt-0.5"
            />
            <span>
              <strong className="text-[var(--text)]">Local only (default)</strong>
              <span className="block text-[var(--text-muted)]">Never transmit files to any server endpoint. All processing stays inside your browser.</span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="radio"
              name="privacyMode"
              checked={settings.privacyMode === 'allow-ai-opt-in'}
              onChange={() => update('privacyMode', 'allow-ai-opt-in')}
              className="mt-0.5"
            />
            <span>
              <strong className="text-[var(--text)]">Allow opt-in Cloud AI Layer B</strong>
              <span className="block text-[var(--text-muted)]">Enables the optional per-file AI checkbox when a server-side provider key is configured.</span>
            </span>
          </label>

          <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <div className="font-medium text-[var(--text)]">
                Server AI provider: {aiAvailable ? 'Configured' : 'Not configured'}
              </div>
              <p className="text-[var(--text-muted)] leading-relaxed">
                For security, API keys are never entered or stored in browser UI. Configure <code className="font-mono-data">GEMINI_API_KEY</code> in your server environment secrets to enable optional AI features via <code className="font-mono-data">/api/ai/analyze</code>.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Utilities & Local Data */}
      <section className="tv-surface p-5 space-y-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-subtle)]">App &amp; Local Data</h2>
        <div className="flex flex-wrap items-center gap-2">
          <PWAInstallButton label="Install app" />
          <button type="button" onClick={onOpenBrand} className="tv-btn-secondary px-3 py-1.5 text-xs font-medium">
            Brand &amp; SVG logos
          </button>
          <button type="button" onClick={onOpenShortcuts} className="tv-btn-secondary px-3 py-1.5 text-xs font-medium">
            Keyboard shortcuts
          </button>
        </div>
        <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[var(--text-muted)]">
            Delete all saved history entries, autosaved restore drafts, and preferences stored in this browser.
          </p>
          <button
            type="button"
            onClick={onClearAllLocalData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger-soft)] text-xs font-medium transition-colors duration-150"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Clear all local data
          </button>
        </div>
      </section>
    </div>
  );
}
