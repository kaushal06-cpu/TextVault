import { useMemo, useState } from 'react';
import { CheckCircle2, QrCode } from 'lucide-react';
import { reassembleQrParts } from '../core/qrParts';

interface ScanPartsPanelProps {
  onAssembled: (text: string) => void;
}

export function ScanPartsPanel({ onAssembled }: ScanPartsPanelProps) {
  const [open, setOpen] = useState(false);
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
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
      >
        <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
        Scan Parts
      </button>
    );
  }

  return (
    <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-indigo-950 dark:text-indigo-200">
          <QrCode className="w-4 h-4" aria-hidden="true" />
          Multi-Part QR Reassembly (one TVi/N:... string per line)
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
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
        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 font-mono-data text-xs text-slate-800 dark:text-slate-200"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="font-mono-data text-slate-600 dark:text-slate-300">
          {result.expectedTotal > 0 ? (
            <>
              Received {result.receivedIndices.length}/{result.expectedTotal}
              {result.missingIndices.length > 0 && (
                <span className="text-amber-700 dark:text-amber-400">
                  {' · '}Missing: {result.missingIndices.slice(0, 10).map((n) => `#${n}`).join(', ')}
                </span>
              )}
              {result.invalidEntries.length > 0 && (
                <span className="text-rose-700 dark:text-rose-400">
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
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg accent-gradient-bg text-white font-medium disabled:opacity-45"
        >
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          Reassemble & Load
        </button>
      </div>
    </div>
  );
}
