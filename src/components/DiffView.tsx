import { useMemo, useState } from 'react';
import { sha256Hex } from '../core/codec';
import { CopyButton } from './CopyButton';

interface DiffLine {
  kind: 'same' | 'removed' | 'added';
  leftNo?: number;
  rightNo?: number;
  text: string;
}

function computeLineDiff(left: string, right: string): DiffLine[] {
  const a = left.split(/\r?\n/);
  const b = right.split(/\r?\n/);
  const out: DiffLine[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < Math.min(max, 600); i += 1) {
    const la = i < a.length ? a[i] : undefined;
    const rb = i < b.length ? b[i] : undefined;
    if (la === rb && la !== undefined) {
      out.push({ kind: 'same', leftNo: i + 1, rightNo: i + 1, text: la });
    } else {
      if (la !== undefined) out.push({ kind: 'removed', leftNo: i + 1, text: la });
      if (rb !== undefined) out.push({ kind: 'added', rightNo: i + 1, text: rb });
    }
  }
  return out;
}

export function DiffView({ onNotify }: { onNotify?: (msg: string) => void }) {
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [hashes, setHashes] = useState<{ left: string; right: string } | null>(null);

  const lines = useMemo(() => computeLineDiff(left, right), [left, right]);
  const added = lines.filter((l) => l.kind === 'added').length;
  const removed = lines.filter((l) => l.kind === 'removed').length;
  const identical = left.length > 0 && left === right;

  const verifyHashes = async () => {
    const enc = new TextEncoder();
    const [lh, rh] = await Promise.all([sha256Hex(enc.encode(left)), sha256Hex(enc.encode(right))]);
    setHashes({ left: lh, right: rh });
  };

  const unifiedDiff = useMemo(
    () =>
      lines
        .map((l) => `${l.kind === 'added' ? '+' : l.kind === 'removed' ? '-' : ' '} ${l.text}`)
        .join('\n'),
    [lines],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--text)]">Compare &amp; diff</h1>
          <p className="text-sm text-[var(--text-muted)] mt-1">
            Compare two TextVault packages, text outputs, or original vs. restored sources side by side.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void verifyHashes()} className="tv-btn-secondary px-3 py-1.5 text-xs font-medium">
            Compare SHA-256
          </button>
          <CopyButton value={unifiedDiff} label="Copy diff" onCopied={onNotify} disabled={!left && !right} />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className="space-y-1 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-[var(--text)]">Left (original)</span>
            <CopyButton value={left} label="Copy" variant="subtle" onCopied={onNotify} disabled={!left} />
          </div>
          <textarea
            value={left}
            onChange={(e) => {
              setLeft(e.target.value);
              setHashes(null);
            }}
            rows={8}
            placeholder="Paste original text or package…"
            className="tv-input w-full p-3 font-mono-data text-xs resize-y vault-scroll"
          />
        </label>

        <label className="space-y-1 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-[var(--text)]">Right (restored / candidate)</span>
            <CopyButton value={right} label="Copy" variant="subtle" onCopied={onNotify} disabled={!right} />
          </div>
          <textarea
            value={right}
            onChange={(e) => {
              setRight(e.target.value);
              setHashes(null);
            }}
            rows={8}
            placeholder="Paste restored text or second package…"
            className="tv-input w-full p-3 font-mono-data text-xs resize-y vault-scroll"
          />
        </label>
      </div>

      {hashes && (
        <div className={`p-3 rounded-[6px] border text-xs flex flex-wrap items-center justify-between gap-2 ${
          hashes.left === hashes.right
            ? 'border-[var(--success)]/40 bg-[var(--success-soft)] text-[var(--success)]'
            : 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]'
        }`}>
          <span className="font-medium">
            {hashes.left === hashes.right ? 'SHA-256 identical — exact byte match.' : 'SHA-256 mismatch — contents differ.'}
          </span>
          <span className="font-mono-data text-[11px] opacity-85">
            {hashes.left.slice(0, 12)}… vs {hashes.right.slice(0, 12)}…
          </span>
        </div>
      )}

      {(left || right) && (
        <div className="tv-surface overflow-hidden">
          <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--surface-2)] text-[11px] flex items-center justify-between">
            <span className="font-medium text-[var(--text)]">
              {identical ? 'No differences' : 'Line diff'}
            </span>
            <span className="font-mono-data text-[var(--text-muted)]">
              +{added} / -{removed}
            </span>
          </div>
          <div className="max-h-96 overflow-auto vault-scroll font-mono-data text-xs leading-5">
            {lines.map((l, idx) => (
              <div
                key={idx}
                className={`flex gap-2 px-3 whitespace-pre ${
                  l.kind === 'added'
                    ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                    : l.kind === 'removed'
                      ? 'bg-red-500/10 text-red-800 dark:text-red-300'
                      : 'text-[var(--text-muted)]'
                }`}
              >
                <span className="w-8 text-right select-none opacity-55 shrink-0">{l.leftNo ?? ''}</span>
                <span className="w-8 text-right select-none opacity-55 shrink-0">{l.rightNo ?? ''}</span>
                <span className="w-3 select-none shrink-0">{l.kind === 'added' ? '+' : l.kind === 'removed' ? '-' : ' '}</span>
                <span>{l.text || ' '}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
