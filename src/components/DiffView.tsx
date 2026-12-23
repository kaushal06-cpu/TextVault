import { useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Upload } from 'lucide-react';
import { sha256Hex } from '../core/codec';
import { readUploadAsText } from '../core/readUpload';
import { CopyButton } from './CopyButton';

interface DiffLine {
  kind: 'same' | 'removed' | 'added';
  leftNo?: number;
  rightNo?: number;
  text: string;
}

const MAX_LCS_CELLS = 250_000;
const MAX_DIFF_LINES = 800;

function computeLineDiff(left: string, right: string, ignoreWhitespace: boolean): { lines: DiffLine[]; truncated: boolean } {
  if (!left && !right) return { lines: [], truncated: false };
  const aRaw = left.split(/\r?\n/);
  const bRaw = right.split(/\r?\n/);
  const norm = (s: string) => (ignoreWhitespace ? s.trim().replace(/\s+/g, ' ') : s);

  let truncated = false;
  const a = aRaw.length > MAX_DIFF_LINES ? (truncated = true, aRaw.slice(0, MAX_DIFF_LINES)) : aRaw;
  const b = bRaw.length > MAX_DIFF_LINES ? (truncated = true, bRaw.slice(0, MAX_DIFF_LINES)) : bRaw;

  const aNorm = a.map(norm);
  const bNorm = b.map(norm);

  // Trim matching prefix and suffix so LCS only runs on the changed middle window.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && aNorm[prefix] === bNorm[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    aNorm[a.length - 1 - suffix] === bNorm[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const out: DiffLine[] = [];
  for (let i = 0; i < prefix; i += 1) {
    out.push({ kind: 'same', leftNo: i + 1, rightNo: i + 1, text: a[i] });
  }

  const m = a.length - prefix - suffix;
  const n = b.length - prefix - suffix;

  if (m * n <= MAX_LCS_CELLS && m > 0 && n > 0) {
    const dp = new Int32Array((m + 1) * (n + 1));
    const width = n + 1;
    for (let i = m - 1; i >= 0; i -= 1) {
      const ai = aNorm[prefix + i];
      const rowOff = i * width;
      const nextRowOff = (i + 1) * width;
      for (let j = n - 1; j >= 0; j -= 1) {
        if (ai === bNorm[prefix + j]) {
          dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
        } else {
          const down = dp[nextRowOff + j];
          const rightVal = dp[rowOff + j + 1];
          dp[rowOff + j] = down >= rightVal ? down : rightVal;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aNorm[prefix + i] === bNorm[prefix + j]) {
        out.push({ kind: 'same', leftNo: prefix + i + 1, rightNo: prefix + j + 1, text: a[prefix + i] });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
        out.push({ kind: 'removed', leftNo: prefix + i + 1, text: a[prefix + i] });
        i += 1;
      } else {
        out.push({ kind: 'added', rightNo: prefix + j + 1, text: b[prefix + j] });
        j += 1;
      }
    }
    while (i < m) {
      out.push({ kind: 'removed', leftNo: prefix + i + 1, text: a[prefix + i] });
      i += 1;
    }
    while (j < n) {
      out.push({ kind: 'added', rightNo: prefix + j + 1, text: b[prefix + j] });
      j += 1;
    }
  } else if (m > 0 || n > 0) {
    // Fallback for very large changed windows to keep UI responsive.
    if (m * n > MAX_LCS_CELLS) truncated = true;
    const mid = Math.max(m, n);
    for (let k = 0; k < mid; k += 1) {
      if (k < m) out.push({ kind: 'removed', leftNo: prefix + k + 1, text: a[prefix + k] });
      if (k < n) out.push({ kind: 'added', rightNo: prefix + k + 1, text: b[prefix + k] });
    }
  }

  for (let s = 0; s < suffix; s += 1) {
    const ai = a.length - suffix + s;
    const bi = b.length - suffix + s;
    out.push({ kind: 'same', leftNo: ai + 1, rightNo: bi + 1, text: a[ai] });
  }

  return { lines: out, truncated };
}

export function DiffView({ onNotify }: { onNotify?: (msg: string) => void }) {
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [leftLabel, setLeftLabel] = useState('');
  const [rightLabel, setRightLabel] = useState('');
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [hashes, setHashes] = useState<{ left: string; right: string } | null>(null);
  const leftFileRef = useRef<HTMLInputElement | null>(null);
  const rightFileRef = useRef<HTMLInputElement | null>(null);

  const { lines, truncated } = useMemo(
    () => computeLineDiff(left, right, ignoreWhitespace),
    [left, right, ignoreWhitespace],
  );
  const added = lines.filter((l) => l.kind === 'added').length;
  const removed = lines.filter((l) => l.kind === 'removed').length;
  const identical = (left.length > 0 || right.length > 0) && added === 0 && removed === 0;

  const verifyHashes = async () => {
    const enc = new TextEncoder();
    const [lh, rh] = await Promise.all([sha256Hex(enc.encode(left)), sha256Hex(enc.encode(right))]);
    setHashes({ left: lh, right: rh });
  };

  const handleUpload = async (side: 'left' | 'right', file: File) => {
    try {
      const content = await readUploadAsText(file);
      if (side === 'left') {
        setLeft(content);
        setLeftLabel(file.name);
      } else {
        setRight(content);
        setRightLabel(file.name);
      }
      setHashes(null);
      onNotify?.(`Loaded ${file.name} into ${side} pane`);
    } catch {
      onNotify?.(`Could not read ${file.name}`);
    }
  };

  const handleSwap = () => {
    setLeft(right);
    setRight(left);
    setLeftLabel(rightLabel);
    setRightLabel(leftLabel);
    setHashes(null);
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
            Compare two TextVault packages, text outputs, or uploaded files with true line-aligned (LCS) diffing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] px-2 py-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={ignoreWhitespace}
              onChange={(e) => setIgnoreWhitespace(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            Ignore whitespace
          </label>
          <button
            type="button"
            onClick={handleSwap}
            disabled={!left && !right}
            className="tv-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium disabled:opacity-40"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
            Swap
          </button>
          <button type="button" onClick={() => void verifyHashes()} className="tv-btn-secondary px-3 py-1.5 text-xs font-medium">
            Compare SHA-256
          </button>
          <CopyButton value={unifiedDiff} label="Copy diff" onCopied={onNotify} disabled={!left && !right} />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-1 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--text)] truncate">
              Left (original){leftLabel ? ` · ${leftLabel}` : ''}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                ref={leftFileRef}
                type="file"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUpload('left', f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => leftFileRef.current?.click()}
                className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px]"
              >
                <Upload className="w-3 h-3" aria-hidden="true" />
                Upload
              </button>
              <CopyButton value={left} label="Copy" variant="subtle" onCopied={onNotify} disabled={!left} />
            </div>
          </div>
          <textarea
            aria-label="Left original text"
            value={left}
            onChange={(e) => {
              setLeft(e.target.value);
              setLeftLabel('');
              setHashes(null);
            }}
            rows={8}
            placeholder="Paste original text or package, or upload a file…"
            className="tv-input w-full p-3 font-mono-data text-xs resize-y vault-scroll"
          />
        </div>

        <div className="space-y-1 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--text)] truncate">
              Right (restored / candidate){rightLabel ? ` · ${rightLabel}` : ''}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                ref={rightFileRef}
                type="file"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUpload('right', f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => rightFileRef.current?.click()}
                className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px]"
              >
                <Upload className="w-3 h-3" aria-hidden="true" />
                Upload
              </button>
              <CopyButton value={right} label="Copy" variant="subtle" onCopied={onNotify} disabled={!right} />
            </div>
          </div>
          <textarea
            aria-label="Right restored or candidate text"
            value={right}
            onChange={(e) => {
              setRight(e.target.value);
              setRightLabel('');
              setHashes(null);
            }}
            rows={8}
            placeholder="Paste restored text or second package, or upload a file…"
            className="tv-input w-full p-3 font-mono-data text-xs resize-y vault-scroll"
          />
        </div>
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
          <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--surface-2)] text-[11px] flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[var(--text)]">
              {identical
                ? ignoreWhitespace && left !== right
                  ? 'No differences (ignoring whitespace)'
                  : 'No differences'
                : 'Line diff (LCS)'}
              {truncated ? ' · truncated for display' : ''}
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
