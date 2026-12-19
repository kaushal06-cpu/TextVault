import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, X } from 'lucide-react';
import type { VaultPackage } from '../types/vault';

interface QrShareModalProps {
  open: boolean;
  onClose: () => void;
  pkg: VaultPackage;
  serializedText: string;
}

const MAX_QR_CHARS = 2400;

export function QrShareModal({ open, onClose, pkg, serializedText }: QrShareModalProps) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [mode, setMode] = useState<'full' | 'summary'>(serializedText.length <= MAX_QR_CHARS ? 'full' : 'summary');
  const [copiedLink, setCopiedLink] = useState(false);

  const canFitFull = serializedText.length <= MAX_QR_CHARS;

  const payload =
    mode === 'full' && canFitFull
      ? serializedText
      : JSON.stringify({
          header: {
            filename: pkg.header.filename,
            mimeType: pkg.header.mimeType,
            sizeBytes: pkg.header.sizeBytes,
            sha256: pkg.header.sha256,
          },
          summary: pkg.layerB.summary.slice(0, 280),
        });

  useEffect(() => {
    if (!open) return;
    let active = true;
    QRCode.toDataURL(payload, {
      width: 260,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [open, payload]);

  if (!open) return null;

  const shareUrl = (() => {
    if (serializedText.length > 16000) return '';
    try {
      const encoded = btoa(unescape(encodeURIComponent(serializedText)));
      return `${window.location.origin}${window.location.pathname}#vault=${encoded}`;
    } catch {
      return '';
    }
  })();

  const handleCopyLink = async () => {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="QR Code and Shareable Link"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-6">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">Share Package</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Scan locally or copy a self-contained link for small archives.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg mb-5">
          <button
            type="button"
            disabled={!canFitFull}
            onClick={() => setMode('full')}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'full' && canFitFull
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 disabled:opacity-45'
            }`}
          >
            Full Archive {canFitFull ? '' : '(too large)'}
          </button>
          <button
            type="button"
            onClick={() => setMode('summary')}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'summary' || !canFitFull
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Checksum & Summary
          </button>
        </div>

        <div className="flex flex-col items-center justify-center p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          {dataUrl ? (
            <img src={dataUrl} alt={`QR code for ${pkg.header.filename}`} className="w-56 h-56 rounded-lg bg-white p-2" />
          ) : (
            <div className="w-56 h-56 flex items-center justify-center text-xs text-slate-500 text-center px-4">
              Generating QR matrix…
            </div>
          )}
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-3 text-center">
            {mode === 'full' && canFitFull
              ? 'Contains the full lossless package for instant restoration.'
              : 'Contains filename, SHA-256 checksum, and Layer B summary (package exceeds 2.4 KB QR limit).'}
          </p>
        </div>

        <div className="mt-5 space-y-2">
          {shareUrl ? (
            <button
              type="button"
              onClick={handleCopyLink}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl accent-gradient-bg text-white text-sm font-medium hover:opacity-95 transition-opacity"
            >
              {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copiedLink ? 'Link Copied' : 'Copy Shareable Hash Link'}
            </button>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
              This package is larger than 16 KB — download the text file instead of embedding it in a URL.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
