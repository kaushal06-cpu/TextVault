import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { downloadBlob } from '../core/bytes';
import { getBrandSvgSource, TextVaultLogo, TextVaultMark } from './TextVaultLogo';

interface BrandModalProps {
  open: boolean;
  onClose: () => void;
}

export function BrandModal({ open, onClose }: BrandModalProps) {
  const [surface, setSurface] = useState<'transparent' | 'light' | 'dark'>('light');
  if (!open) return null;

  const surfaceCls =
    surface === 'dark'
      ? 'bg-[#0B0E14] text-slate-50 border-slate-800'
      : surface === 'light'
        ? 'bg-white text-slate-900 border-slate-200'
        : 'bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#334155_1px,transparent_1px)] [background-size:12px_12px] text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-800';

  const downloadSvg = (kind: 'horizontal' | 'stacked' | 'icon' | 'mono') => {
    const svg = getBrandSvgSource(kind, surface);
    downloadBlob(svg, `textvault-${kind}-${surface}.svg`, 'image/svg+xml');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="TextVault Brand Logos and SVG Downloads"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
              TextVault Brand Assets
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Clean geometric vector marks (Indigo #4F46E5 → Violet #7C3AED → Cyan #22D3EE). Export any SVG below.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close brand assets dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
          {(['transparent', 'light', 'dark'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSurface(s)}
              className={`px-3 py-1.5 text-xs font-medium capitalize rounded-md transition-colors ${
                surface === s
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className={`h-32 rounded-xl border flex items-center justify-center p-4 ${surfaceCls}`}>
              <TextVaultLogo variant="horizontal" />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Primary Horizontal</span>
              <button
                type="button"
                onClick={() => downloadSvg('horizontal')}
                className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                SVG
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className={`h-32 rounded-xl border flex items-center justify-center p-4 ${surfaceCls}`}>
              <TextVaultLogo variant="stacked" />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Stacked Lockup</span>
              <button
                type="button"
                onClick={() => downloadSvg('stacked')}
                className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                SVG
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className={`h-32 rounded-xl border flex items-center justify-center gap-5 p-4 ${surfaceCls}`}>
              <span className={`inline-flex rounded-[13px] ${surface === 'dark' ? 'border border-white/25' : ''}`}>
                <TextVaultMark size={52} appIcon />
              </span>
              <span className={`inline-flex rounded-[7px] ${surface === 'dark' ? 'border border-white/25' : ''}`}>
                <TextVaultMark size={28} appIcon />
              </span>
              <span className={`inline-flex rounded-[4px] ${surface === 'dark' ? 'border border-white/25' : ''}`}>
                <TextVaultMark size={16} appIcon />
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">App Icon (52 / 28 / 16px)</span>
              <button
                type="button"
                onClick={() => downloadSvg('icon')}
                className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                SVG
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className={`h-32 rounded-xl border flex items-center justify-center p-4 ${surfaceCls}`}>
              <TextVaultLogo variant="horizontal" monochrome />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Monochrome</span>
              <button
                type="button"
                onClick={() => downloadSvg('mono')}
                className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                SVG
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
