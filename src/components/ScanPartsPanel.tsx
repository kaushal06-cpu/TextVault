import { useMemo, useState } from 'react';
import { CheckCircle2, QrCode } from 'lucide-react';
import { reassembleQrParts } from '../core/qrParts';

interface ScanPartsPanelProps {
  onAssembled: (text: string) => void;
  defaultOpen?: boolean;
  onClose?: () => void;
}

export function ScanPartsPanel({ onAssembled, defaultOpen = false, onClose }: ScanPartsPanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [partsText, setPartsText] = useState('');

  const result = useMemo(() => {
    const lines = partsText
      .split(/\r?\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    return reassembleQrParts(lines);
  }, [partsText]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="tv-btn-secondary text-xs whitespace-nowrap"
      >
        <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
        Scan Parts
      </button>
    );
  }

  return (
    <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text)]">
          <QrCode className="w-4 h-4" aria-hidden="true" />
          Multi-Part QR Reassembly (one TVi/N:... string per line)
        </div>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onClose?.();
          }}
          className="text-xs text-[var(--text-subtle)] hover:text-[var(--text)]"
        >
          Hide
        </button>
      </div>
      <textarea
        value={partsText}
        onChange={(e) => setPartsText(e.target.value)}
        rows={4}
        placeholder={'TV1/3:...\nTV2/3:...\nTV3/3:...'}
        aria-label="Paste scanned multi-part QR strings"
        className="tv-input font-mono-data text-xs"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="font-mono-data text-[var(--text-muted)]">
          {result.expectedTotal > 0 ? (
            <>
              Received {result.receivedIndices.length}/{result.expectedTotal}
              {result.missingIndices.length > 0 && (
                <span className="text-[var(--warn)]">
                  {' · '}Missing: {result.missingIndices.slice(0, 10).map((n) => `#${n}`).join(', ')}
                </span>
              )}
              {result.invalidEntries.length > 0 && (
                <span className="text-[var(--danger)]">
                  {' · '}{result.invalidEntries.length} invalid line(s)
                </span>
              )}
            </>
          ) : (
            'Paste scanned QR parts in any order.'
          )}
        </div>
        <button
          type="button"
          disabled={!result.complete}
          onClick={() => {
            onAssembled(result.assembledText);
            setPartsText('');
            setOpen(false);
          }}
          className="tv-btn-primary text-xs disabled:opacity-45"
        >
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          Reassemble & Load
        </button>
      </div>
    </div>
  );
}
