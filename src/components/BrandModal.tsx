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
      ? 'bg-[#0E0F11] text-[#F0F1F3] border-[#2A2E34]'
      : surface === 'light'
        ? 'bg-white text-[#141517] border-[#E4E4E0]'
        : 'bg-[radial-gradient(var(--border-strong)_1px,transparent_1px)] [background-size:12px_12px] text-[var(--text)] border-[var(--border)]';

  const downloadSvg = (kind: 'horizontal' | 'stacked' | 'icon' | 'mono') => {
    const svg = getBrandSvgSource(kind, surface);
    downloadBlob(svg, `textvault-${kind}-${surface}.svg`, 'image/svg+xml');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="TextVault Brand Logos and SVG Downloads"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-[8px] bg-[var(--surface)] border border-[var(--border)] shadow-lg p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-2xl font-semibold text-[var(--text)]">
              TextVault Brand Assets
            </h3>
            <p className="text-xs text-[var(--text-subtle)] mt-1">
              Restrained geometric vector marks for light, dark, and monochrome surfaces. Export any SVG below.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close brand assets dialog"
            className="p-1.5 rounded-[6px] text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[var(--surface-2)] border border-[var(--border)] rounded-[6px] w-fit">
          {(['transparent', 'light', 'dark'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSurface(s)}
              className={`px-3 py-1.5 text-xs font-medium capitalize rounded-[4px] transition-colors ${
                surface === s
                  ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className={`h-32 rounded-[6px] border flex items-center justify-center p-4 ${surfaceCls}`}>
              <TextVaultLogo variant="horizontal" />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--text-muted)]">Primary Horizontal</span>
              <button
                type="button"
                onClick={() => downloadSvg('horizontal')}
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline font-medium"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                SVG
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className={`h-32 rounded-[6px] border flex items-center justify-center p-4 ${surfaceCls}`}>
              <TextVaultLogo variant="stacked" />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--text-muted)]">Stacked Lockup</span>
              <button
                type="button"
                onClick={() => downloadSvg('stacked')}
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline font-medium"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                SVG
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className={`h-32 rounded-[6px] border flex items-center justify-center gap-5 p-4 ${surfaceCls}`}>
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
              <span className="font-medium text-[var(--text-muted)]">App Icon (52 / 28 / 16px)</span>
              <button
                type="button"
                onClick={() => downloadSvg('icon')}
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline font-medium"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                SVG
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className={`h-32 rounded-[6px] border flex items-center justify-center p-4 ${surfaceCls}`}>
              <TextVaultLogo variant="horizontal" monochrome />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--text-muted)]">Monochrome</span>
              <button
                type="button"
                onClick={() => downloadSvg('mono')}
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline font-medium"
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
