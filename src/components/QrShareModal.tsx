import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Pause,
  Play,
  X,
} from 'lucide-react';
import { downloadBlob, encodeSharePayload } from '../core/bytes';
import { formatBytes } from '../core/codec';
import { SINGLE_QR_MAX_CHARS, splitIntoQrParts } from '../core/qrParts';
import type { VaultPackage } from '../types/vault';

interface QrShareModalProps {
  open: boolean;
  onClose: () => void;
  filename: string;
  serializedText: string;
  pkg?: VaultPackage | null;
}

const MAX_SAFE_SHARE_URL_LEN = 32_000;

export function QrShareModal({ open, onClose, filename, serializedText, pkg }: QrShareModalProps) {
  const needsMultiQr = serializedText.length > SINGLE_QR_MAX_CHARS;
  const split = useMemo(() => splitIntoQrParts(serializedText), [serializedText]);

  const [mode, setMode] = useState<'full' | 'summary'>('full');
  const [partIdx, setPartIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [dataUrl, setDataUrl] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  // Always re-sync mode & slide index whenever serializedText changes
  useEffect(() => {
    setMode('full');
    setPartIdx(0);
    setPlaying(false);
  }, [serializedText]);

  // Auto-play slideshow for multi-part QR sequences
  useEffect(() => {
    if (!open || !playing || mode !== 'full' || !needsMultiQr || split.tooLarge || split.parts.length <= 1) {
      return;
    }
    const timer = window.setInterval(() => {
      setPartIdx((prev) => (prev + 1) % split.parts.length);
    }, 1100);
    return () => window.clearInterval(timer);
  }, [open, playing, mode, needsMultiQr, split.tooLarge, split.parts.length]);

  const summaryPayload = useMemo(
    () =>
      JSON.stringify({
        filename: pkg?.header.filename || filename,
        mimeType: pkg?.header.mimeType || 'text/plain',
        sizeBytes: pkg?.header.sizeBytes || serializedText.length,
        sha256: pkg?.header.sha256 || '',
        summary: pkg?.layerB.summary.slice(0, 260) || `${filename} (${formatBytes(serializedText.length)})`,
      }),
    [pkg, filename, serializedText.length],
  );

  const activeQrPayload = useMemo(() => {
    if (mode === 'summary') return summaryPayload;
    if (!needsMultiQr) return serializedText;
    if (split.tooLarge || split.parts.length === 0) return '';
    return split.parts[Math.min(partIdx, split.parts.length - 1)] || '';
  }, [mode, summaryPayload, needsMultiQr, serializedText, split, partIdx]);

  useEffect(() => {
    if (!open || !activeQrPayload) {
      setDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(activeQrPayload, {
      width: 260,
      margin: 2,
      errorCorrectionLevel: 'L',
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
  }, [open, activeQrPayload]);

  const shareMeta = useMemo(() => {
    if (!open || !serializedText) return null;
    try {
      const { encoded, compressedBytes, originalBytes } = encodeSharePayload(serializedText);
      const url = `${window.location.origin}${window.location.pathname}#vault=${encoded}`;
      return {
        url,
        length: url.length,
        compressedBytes,
        originalBytes,
        tooLong: url.length > MAX_SAFE_SHARE_URL_LEN,
        warnLong: url.length > 8_000,
      };
    } catch {
      return null;
    }
  }, [open, serializedText]);

  if (!open) return null;

  const handleCopyLink = async () => {
    if (!shareMeta) return;
    await navigator.clipboard.writeText(shareMeta.url);
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleCopyText = async () => {
    await navigator.clipboard.writeText(serializedText);
    setCopiedText(true);
    window.setTimeout(() => setCopiedText(false), 1800);
  };

  const handleDownloadTxt = () => {
    downloadBlob(serializedText, `${filename}.tvault.txt`, 'text/plain;charset=utf-8');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="QR Code and Shareable Link"
    >
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">Share Package</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Single QR, animated multi-part QR sequence, or gzip-compressed hash link.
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

        {/* Mode Switcher — Full Archive is ALWAYS clickable */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setMode('full')}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'full'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Full Archive {needsMultiQr && !split.tooLarge ? `(${split.partCount} parts)` : ''}
          </button>
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              setMode('summary');
            }}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'summary'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Checksum & Summary
          </button>
        </div>

        {/* QR Viewport */}
        {mode === 'full' && split.tooLarge ? (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 p-5 text-center space-y-3">
            <p className="text-sm font-medium text-amber-950 dark:text-amber-200">
              Exceeds practical QR limit ({split.partCount} parts needed)
            </p>
            <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
              This package is {formatBytes(serializedText.length)} ({serializedText.length.toLocaleString()} chars), which requires more than 200 QR frames. Download the .txt file or copy the text instead.
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleDownloadTxt}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download .txt
              </button>
              <button
                type="button"
                onClick={handleCopyText}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-300 dark:border-amber-800 text-xs font-medium text-amber-900 dark:text-amber-200"
              >
                {copiedText ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedText ? 'Copied' : 'Copy Text'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {dataUrl ? (
              <img
                src={dataUrl}
                alt={`QR code for ${filename}${mode === 'full' && needsMultiQr ? ` part ${partIdx + 1} of ${split.partCount}` : ''}`}
                className="w-56 h-56 rounded-lg bg-white p-2"
              />
            ) : (
              <div className="w-56 h-56 flex items-center justify-center text-xs text-slate-500">
                Generating QR code…
              </div>
            )}

            {mode === 'full' && needsMultiQr && split.parts.length > 1 && (
              <div className="w-full mt-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-mono-data text-slate-600 dark:text-slate-300">
                  <span>Part {partIdx + 1} / {split.partCount}</span>
                  <span>TV{partIdx + 1}/{split.partCount}:</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full accent-gradient-bg transition-all duration-150"
                    style={{ width: `${((partIdx + 1) / split.partCount) * 100}%` }}
                  />
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setPartIdx((i) => (i - 1 + split.parts.length) % split.parts.length);
                    }}
                    aria-label="Previous QR part"
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlaying((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium"
                  >
                    {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {playing ? 'Pause' : 'Auto-play'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setPartIdx((i) => (i + 1) % split.parts.length);
                    }}
                    aria-label="Next QR part"
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                  Scan all {split.partCount} parts in any order, then paste them into <strong>Scan Parts</strong> on the Text → File tab.
                </p>
              </div>
            )}

            {mode === 'full' && !needsMultiQr && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-3 text-center">
                Fits in a single QR code for instant offline restoration.
              </p>
            )}

            {mode === 'summary' && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-3 text-center">
                Contains filename, MIME type, size, SHA-256 hash, and Layer B summary.
              </p>
            )}
          </div>
        )}

        {/* Compressed UTF-8 Share Link */}
        {shareMeta && (
          <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-[11px] font-mono-data text-slate-500 dark:text-slate-400">
              <span>Compressed: {formatBytes(shareMeta.originalBytes)} → {formatBytes(shareMeta.compressedBytes)}</span>
              <span>Link: {shareMeta.length.toLocaleString()} chars</span>
            </div>
            {shareMeta.tooLong ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Link exceeds 32 KB — most browsers/apps truncate URLs this long. Use Download or Copy Text instead.
              </p>
            ) : (
              <>
                {shareMeta.warnLong && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Warning: this link is over 8 KB; some chat apps may truncate long URLs.
                  </p>
                )}
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl accent-gradient-bg text-white text-sm font-medium hover:opacity-95 transition-opacity"
                >
                  {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copiedLink ? 'Share Link Copied' : 'Copy Compressed Share Link'}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
