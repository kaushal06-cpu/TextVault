import type { OutputFormat } from '../types/vault';

export type ThemeMode = 'system' | 'light' | 'dark';
export type Locale = 'en' | 'hi' | 'gu';

export interface AppSettings {
  theme: ThemeMode;
  locale: Locale;
  defaultOutputFormat: OutputFormat;
  chunkSize: number;
  compression: 'gzip' | 'none';
  compressionLevel: 1 | 6 | 9;
  privacyMode: 'local-only' | 'allow-ai-opt-in';
  sandboxNoticeDismissed: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  locale: 'en',
  defaultOutputFormat: 'json',
  chunkSize: 65_536,
  compression: 'gzip',
  compressionLevel: 6,
  privacyMode: 'local-only',
  sandboxNoticeDismissed: false,
};

const STORAGE_KEY = 'tv-settings-v3';
const LEGACY_KEY = 'tv-settings-v2';

export function loadSettings(): AppSettings {
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    const raw = current ?? localStorage.getItem(LEGACY_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    // 'system' was the old default, so move those users to light once.
    if (!current && parsed.theme === 'system') parsed.theme = 'light';
    return {
      theme: parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system' ? parsed.theme : DEFAULT_SETTINGS.theme,
      locale: parsed.locale === 'en' || parsed.locale === 'hi' || parsed.locale === 'gu' ? parsed.locale : DEFAULT_SETTINGS.locale,
      defaultOutputFormat:
        parsed.defaultOutputFormat === 'json' ||
        parsed.defaultOutputFormat === 'yaml' ||
        parsed.defaultOutputFormat === 'markdown' ||
        parsed.defaultOutputFormat === 'txt'
          ? parsed.defaultOutputFormat
          : DEFAULT_SETTINGS.defaultOutputFormat,
      chunkSize: typeof parsed.chunkSize === 'number' && parsed.chunkSize >= 8192 ? parsed.chunkSize : DEFAULT_SETTINGS.chunkSize,
      compression: parsed.compression === 'none' ? 'none' : 'gzip',
      compressionLevel: parsed.compressionLevel === 1 || parsed.compressionLevel === 9 ? parsed.compressionLevel : 6,
      privacyMode: parsed.privacyMode === 'allow-ai-opt-in' ? 'allow-ai-opt-in' : 'local-only',
      sandboxNoticeDismissed: Boolean(parsed.sandboxNoticeDismissed),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function resolveEffectiveDark(theme: ThemeMode): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}
