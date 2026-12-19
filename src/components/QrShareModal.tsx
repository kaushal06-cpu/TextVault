import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Pause,
  Play,
  X,
} from 'lucide-react';
import { downloadBlob, encodeSharePayload } from '../core/bytes';
import { formatBytes } from '../core/codec';
import { SINGLE_QR_MAX_CHARS, splitIntoQrParts } from '../core/qrParts';
import type { VaultPackage } from '../types/vault';
import { CopyButton } from './CopyButton';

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
  const split = useMemo(
    () => (open && serializedText ? splitIntoQrParts(serializedText) : { parts: [], partCount: 0, tooLarge: false }),
    [open, serializedText],
  );

  const [mode, setMode] = useState<'full' | 'summary'>('full');
  const [partIdx, setPartIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    setMode('full');
    setPartIdx(0);
    setPlaying(false);
  }, [serializedText]);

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
      open
        ? JSON.stringify({
            filename: pkg?.header.filename || filename,
            mimeType: pkg?.header.mimeType || 'text/plain',
            sizeBytes: pkg?.header.sizeBytes || serializedText.length,
            sha256: pkg?.header.sha256 || '',
            summary: pkg?.layerB.summary.slice(0, 260) || `${filename} (${formatBytes(serializedText.length)})`,
          })
        : '',
    [open, pkg, filename, serializedText.length],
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
      color: { dark: '#15171A', light: '#FFFFFF' },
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

  const handleDownloadTxt = () => {
    downloadBlob(serializedText, `${filename}.tvault.txt`, 'text/plain;charset=utf-8');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="QR Code and Shareable Link"
    >
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-[8px] bg-[var(--surface)] border border-[var(--border)] shadow-lg p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-xl font-semibold text-[var(--text)]">Share Package</h3>
            <p className="text-xs text-[var(--text-subtle)] mt-1">
              Single QR, animated multi-part QR sequence, or gzip-compressed hash link.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-1.5 rounded-[6px] text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[var(--surface-2)] border border-[var(--border)] rounded-[6px]">
          <button
            type="button"
            onClick={() => setMode('full')}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-[4px] transition-colors whitespace-nowrap ${
              mode === 'full'
                ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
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
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-[4px] transition-colors whitespace-nowrap ${
              mode === 'summary'
                ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Checksum & Summary
          </button>
        </div>

        {mode === 'full' && split.tooLarge ? (
          <div className="rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] p-5 text-center space-y-3">
            <p className="text-sm font-medium text-[var(--warn)]">
              Exceeds practical QR limit ({split.partCount} parts needed)
            </p>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              This package is {formatBytes(serializedText.length)} ({serializedText.length.toLocaleString()} chars), which requires more than 200 QR frames. Download the .txt file or copy the text instead.
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleDownloadTxt}
                className="tv-btn-primary text-xs"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download .txt
              </button>
              <CopyButton value={serializedText} label="Copy Text" copiedLabel="Copied" />
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center p-5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)]">
            {dataUrl ? (
              <img
                src={dataUrl}
                alt={`QR code for ${filename}${mode === 'full' && needsMultiQr ? ` part ${partIdx + 1} of ${split.partCount}` : ''}`}
                className="w-56 h-56 rounded-[6px] bg-white p-2 border border-[var(--border)]"
              />
            ) : (
              <div className="w-56 h-56 flex items-center justify-center text-xs text-[var(--text-subtle)]">
                Generating QR code…
              </div>
            )}

            {mode === 'full' && needsMultiQr && split.parts.length > 1 && (
              <div className="w-full mt-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-mono-data text-[var(--text-muted)]">
                  <span>Part {partIdx + 1} / {split.partCount}</span>
                  <div className="flex items-center gap-1">
                    <span>TV{partIdx + 1}/{split.partCount}:</span>
                    <CopyButton value={activeQrPayload} label={`Copy QR part ${partIdx + 1}`} variant="icon" />
                  </div>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--accent)] transition-all duration-150"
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
                    className="tv-btn-secondary px-2 py-2"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlaying((p) => !p)}
                    className="tv-btn-primary text-xs"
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
                    className="tv-btn-secondary px-2 py-2"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
                <p className="text-[11px] text-[var(--text-subtle)] text-center">
                  Scan all {split.partCount} parts in any order, then paste them into <strong>Scan Parts</strong> on the Restore view.
                </p>
              </div>
            )}

            {mode === 'full' && !needsMultiQr && (
              <div className="mt-3 flex flex-col items-center gap-2">
                <p className="text-[11px] text-[var(--text-subtle)] text-center">
                  Fits in a single QR code for instant offline restoration.
                </p>
                <CopyButton value={activeQrPayload} label="Copy QR payload" copiedLabel="Copied" variant="subtle" />
              </div>
            )}

            {mode === 'summary' && (
              <div className="mt-3 flex flex-col items-center gap-2">
                <p className="text-[11px] text-[var(--text-subtle)] text-center">
                  Contains filename, MIME type, size, SHA-256 hash, and Layer B summary.
                </p>
                <CopyButton value={summaryPayload} label="Copy summary JSON" copiedLabel="Copied" variant="subtle" />
              </div>
            )}
          </div>
        )}

        {shareMeta && (
          <div className="space-y-2 pt-3 border-t border-[var(--border)]">
            <div className="flex items-center justify-between text-[11px] font-mono-data text-[var(--text-subtle)]">
              <span>Compressed: {formatBytes(shareMeta.originalBytes)} → {formatBytes(shareMeta.compressedBytes)}</span>
              <span>Link: {shareMeta.length.toLocaleString()} chars</span>
            </div>
            {shareMeta.tooLong ? (
              <p className="text-xs text-[var(--warn)]">
                Link exceeds 32 KB — most browsers/apps truncate URLs this long. Use Download or Copy Text instead.
              </p>
            ) : (
              <>
                {shareMeta.warnLong && (
                  <p className="text-[11px] text-[var(--warn)]">
                    Warning: this link is over 8 KB; some chat apps may truncate long URLs.
                  </p>
                )}
                <CopyButton
                  value={shareMeta.url}
                  label="Copy Compressed Share Link"
                  copiedLabel="Share Link Copied"
                  variant="primary"
                  className="w-full justify-center py-2.5"
                />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
