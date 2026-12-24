import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ClipboardPaste,
  Download,
  ExternalLink,
  Lock,
  QrCode,
  Redo2,
  ShieldCheck,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { downloadFile, extractFilesFromClipboardEvent, readClipboardText } from '../core/browser';
import { isSafeHttpUrl } from '../core/bytes';
import { formatBytes, sha256Hex, verifyAndRestore } from '../core/codec';
import {
  candidateFromJsonField,
  detectImportCandidates,
  type ImportCandidate,
  type JsonFieldOption,
} from '../core/importer';
import { checkBinaryIntegrity, type IntegrityResult } from '../core/integrity';
import {
  EXTENSION_CATALOG,
  formatExtensionLabel,
  getExtensionEntry,
  getFormatTypeLabel,
} from '../core/mime';
import { readUploadAsText } from '../core/readUpload';
import { rebuildFromLayerB, type RebuildTarget } from '../core/rebuild';
import { exportFilesAsZip, importTextFilesFromZip } from '../core/zipBatch';
import type { OutputFormat, VaultPackage, VerificationReport } from '../types/vault';
import { CopyButton } from './CopyButton';
import { FilePreview } from './FilePreview';
import { ScanPartsPanel } from './ScanPartsPanel';
import { SplitPane } from './SplitPane';

const DRAFT_KEY = 'tv-restore-draft-v2';
const MAX_DRAFT_CHARS = 150_000;
const MAX_UNDO_CHARS = 150_000;
const MAX_UNDO_ENTRIES = 10;
const MAX_TEXTAREA_CHARS = 500_000; // Above this, switch to the unlimited paste buffer so the DOM stays fast

interface TextToFileTabProps {
  seedId?: number;
  initialText: string;
  initialPackage?: VaultPackage;
  initialPackageFormat?: OutputFormat;
  initialOriginalBytes?: Uint8Array;
  initialOriginalFilename?: string;
  aiAvailable: boolean;
  sandboxNoticeDismissed: boolean;
  onDismissSandboxNotice: () => void;
  onNotify: (text: string, opts?: { tone?: 'neutral' | 'success' | 'warning' }) => void;
  onStatusChange?: (status: { label: string; bytes: number; encoding: string }) => void;
}

export function TextToFileTab({
  seedId = 0,
  initialText,
  initialPackage,
  initialPackageFormat,
  initialOriginalBytes,
  initialOriginalFilename,
  aiAvailable,
  sandboxNoticeDismissed,
  onDismissSandboxNotice,
  onNotify,
  onStatusChange,
}: TextToFileTabProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const reqIdRef = useRef(0);
  const largeTextRef = useRef<string>('');

  const [rawText, setRawText] = useState(initialText.length <= MAX_TEXTAREA_CHARS ? initialText : '');
  const [largeMeta, setLargeMeta] = useState<{ length: number; label: string; head: string; tail: string } | null>(null);
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [draftBanner, setDraftBanner] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [overrideExt, setOverrideExt] = useState('');
  const [jsonFields, setJsonFields] = useState<JsonFieldOption[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const [report, setReport] = useState<VerificationReport | null>(null);
  const [restoredBytes, setRestoredBytes] = useState<Uint8Array | null>(null);
  const [restoredSha, setRestoredSha] = useState('');
  const [byteEqual, setByteEqual] = useState<boolean | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const [rebuildTarget, setRebuildTarget] = useState<RebuildTarget>('pdf');
  const [batchFiles, setBatchFiles] = useState<Array<{ filename: string; bytes: Uint8Array; sha: string }>>([]);
  const [dragActive, setDragActive] = useState(false);
  const [restoredIntegrity, setRestoredIntegrity] = useState<IntegrityResult | undefined>(undefined);
  const [appendDraft, setAppendDraft] = useState('');

  const activeCandidate = candidates.find((c) => c.id === selectedId) || candidates[0] || null;

  // Check for saved draft on first mount when no seed was passed
  useEffect(() => {
    if (initialText || initialPackage) return;
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      if (saved && saved.trim().length > 0) setDraftBanner(saved);
    } catch {
      // ignore
    }
  }, [initialText, initialPackage]);

  // Autosave draft ONLY if small enough to save completely — NEVER silently truncate!
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        if (largeMeta) {
          localStorage.removeItem(DRAFT_KEY);
        } else if (rawText.trim() && rawText.length <= MAX_DRAFT_CHARS) {
          localStorage.setItem(DRAFT_KEY, rawText);
        } else {
          localStorage.removeItem(DRAFT_KEY);
        }
      } catch {
        // ignore quota errors
      }
    }, 500);
    return () => window.clearTimeout(t);
  }, [rawText, largeMeta]);

  const totalInputChars = largeMeta ? largeMeta.length : rawText.length;

  // Report status bar metadata without encoding huge multi-MB strings every render
  useEffect(() => {
    onStatusChange?.({
      label: activeCandidate ? `${activeCandidate.filename} (${activeCandidate.confidence})` : 'Restore ready',
      bytes: restoredBytes ? restoredBytes.byteLength : totalInputChars,
      encoding: activeCandidate ? activeCandidate.mimeType : 'UTF-8',
    });
  }, [totalInputChars, activeCandidate, restoredBytes, onStatusChange]);

  const applyInputText = useCallback((next: string, pushUndo = true) => {
    if (next.length > MAX_TEXTAREA_CHARS) {
      largeTextRef.current = next;
      setLargeMeta({
        length: next.length,
        label: `Unlimited paste buffer (${next.length.toLocaleString()} chars · ${formatBytes(next.length)})`,
        head: next.slice(0, 800),
        tail: next.slice(-400),
      });
      setRawText('');
      setUndoStack([]);
      setRedoStack([]);
      return;
    }
    largeTextRef.current = '';
    setLargeMeta(null);
    setRawText((prev) => {
      if (prev === next) return prev;
      if (pushUndo && prev.length <= MAX_UNDO_CHARS && next.length <= MAX_UNDO_CHARS) {
        setUndoStack((s) => [...s.slice(-(MAX_UNDO_ENTRIES - 1)), prev]);
        setRedoStack([]);
      } else if (prev.length > MAX_UNDO_CHARS || next.length > MAX_UNDO_CHARS) {
        setUndoStack([]);
        setRedoStack([]);
      }
      return next;
    });
  }, []);

  const setTextWithHistory = useCallback(
    (next: string) => {
      applyInputText(next, true);
    },
    [applyInputText],
  );

  const appendToBuffer = useCallback(
    (chunk: string) => {
      if (!chunk) return;
      const combined = (largeTextRef.current || rawText) + chunk;
      applyInputText(combined, false);
      setAppendDraft('');
      return combined;
    },
    [applyInputText, rawText],
  );

  const verifyCandidate = useCallback(
    async (cand: ImportCandidate | null, pass: string, reqId: number) => {
      setReport(null);
      setRestoredBytes(null);
      setRestoredSha('');
      setRestoredIntegrity(undefined);
      setByteEqual(null);
      setFetchError(null);
      if (!cand) return;

      if (cand.pkg && (cand.kind === 'textvault-package' || cand.kind === 'layerb-only')) {
        setVerifying(true);
        try {
          const res = await verifyAndRestore(cand.pkg, cand.packageFormat || 'json', pass || undefined);
          if (reqId !== reqIdRef.current) return;
          setReport(res.report);
          if (res.bytes) {
            setRestoredBytes(res.bytes);
            const integrityCheck = checkBinaryIntegrity(res.bytes, cand.mimeType);
            setRestoredIntegrity(integrityCheck.truncated ? integrityCheck : undefined);
            const sha = res.report.actualSha256 || (await sha256Hex(res.bytes));
            if (reqId !== reqIdRef.current) return;
            setRestoredSha(sha);
            if (initialOriginalBytes && initialOriginalFilename === cand.filename) {
              const origSha = await sha256Hex(initialOriginalBytes);
              if (reqId === reqIdRef.current) setByteEqual(origSha === sha);
            }
          }
        } catch (err) {
          if (reqId === reqIdRef.current) {
            setNotice(err instanceof Error ? `${err.message} Next step: check package formatting or password.` : 'Verification failed.');
          }
        } finally {
          if (reqId === reqIdRef.current) setVerifying(false);
        }
        return;
      }

      if (cand.bytes) {
        setRestoredBytes(cand.bytes);
        setRestoredIntegrity(cand.integrity);
        const sha = await sha256Hex(cand.bytes);
        if (reqId === reqIdRef.current) setRestoredSha(sha);
      }
    },
    [initialOriginalBytes, initialOriginalFilename],
  );

  const runDetect = useCallback(
    (input: string, pass = password, sourceFilename?: string) => {
      const reqId = ++reqIdRef.current;
      setNotice(null);
      setBatchFiles([]);
      const res = detectImportCandidates(input, sourceFilename);
      if (res.status === 'empty') {
        setCandidates([]);
        setSelectedId('');
        setJsonFields([]);
        setReport(null);
        setRestoredBytes(null);
        setRestoredSha('');
        return;
      }
      setCandidates(res.candidates);
      setJsonFields(res.jsonFields);
      const first = res.candidates[0] || null;
      setSelectedId(first?.id || '');
      setOverrideExt(first?.extension || '');
      if (res.errorMessage) setNotice(res.errorMessage);
      void verifyCandidate(first, pass, reqId);
    },
    [password, verifyCandidate],
  );

  const runDetectPackage = useCallback(
    (pkg: VaultPackage, fmt: OutputFormat = 'json', pass = password) => {
      const reqId = ++reqIdRef.current;
      setNotice(null);
      setBatchFiles([]);
      setJsonFields([]);
      const hasLayerA = Boolean(pkg.layerA);
      const ext = pkg.header.extension || (pkg.header.filename.includes('.') ? pkg.header.filename.split('.').pop()!.toLowerCase() : 'bin');
      const cand: ImportCandidate = {
        id: 'textvault-direct-handoff',
        kind: hasLayerA ? 'textvault-package' : 'layerb-only',
        label: hasLayerA ? `TextVault Archive (${fmt.toUpperCase()})` : 'Layer B-Only Package (Approximation)',
        sourceDetail: hasLayerA
          ? `${pkg.header.chunkCount} chunk(s) · SHA-256 verifiable (loaded directly)`
          : 'No Layer A binary stream — approximate rebuild available',
        confidence: 'high',
        filename: pkg.header.filename,
        extension: ext,
        mimeType: pkg.header.mimeType,
        category: pkg.header.category,
        sizeBytes: pkg.header.sizeBytes,
        bytes: null,
        pkg,
        packageFormat: fmt,
      };
      largeTextRef.current = '';
      setRawText('');
      setUndoStack([]);
      setRedoStack([]);
      setLargeMeta({
        length: pkg.header.compressedSizeBytes || pkg.header.sizeBytes,
        label: `Direct archive loaded: ${pkg.header.filename} (${formatBytes(pkg.header.sizeBytes)})`,
        head: `Format: ${fmt.toUpperCase()}\nChunks: ${pkg.header.chunkCount}\nSHA-256: ${pkg.header.sha256}\nMIME: ${pkg.header.mimeType}`,
        tail: 'Loaded directly in memory without copying multi-MB text into a text box.',
      });
      setCandidates([cand]);
      setSelectedId(cand.id);
      setOverrideExt(ext);
      void verifyCandidate(cand, pass, reqId);
    },
    [password, verifyCandidate],
  );

  useEffect(() => {
    if (initialPackage) {
      runDetectPackage(initialPackage, initialPackageFormat || 'json', '');
    } else if (initialText) {
      applyInputText(initialText, false);
      runDetect(initialText, '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedId, initialPackage, initialText]);

  const handleClearAll = useCallback(() => {
    reqIdRef.current += 1;
    largeTextRef.current = '';
    setLargeMeta(null);
    setRawText('');
    setUndoStack([]);
    setRedoStack([]);
    setPassword('');
    setCandidates([]);
    setSelectedId('');
    setOverrideExt('');
    setJsonFields([]);
    setNotice(null);
    setReport(null);
    setRestoredBytes(null);
    setRestoredSha('');
    setByteEqual(null);
    setFetchError(null);
    setBatchFiles([]);
    setDraftBanner(null);
    setAppendDraft('');
    if (fileRef.current) fileRef.current.value = '';
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      // ignore
    }
    onNotify('Cleared', { tone: 'neutral' });
  }, [onNotify]);

  // Ctrl/Cmd+Shift+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleClearAll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleClearAll]);

  // Clipboard file/image paste detection
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = extractFilesFromClipboardEvent(e);
      if (files.length === 0) return;
      const f = files[0];
      void f.arrayBuffer().then(async (buf) => {
        const bytes = new Uint8Array(buf);
        const ext = f.name.includes('.') ? f.name.split('.').pop()!.toLowerCase() : 'png';
        const cand: ImportCandidate = {
          id: `clip-${Date.now()}`,
          kind: 'data-url',
          label: `Pasted file (${f.name || ext})`,
          sourceDetail: `Clipboard file (${formatBytes(bytes.length)})`,
          confidence: 'high',
          filename: f.name || `pasted.${ext}`,
          extension: ext,
          mimeType: f.type || 'application/octet-stream',
          category: f.type.startsWith('image/') ? 'image' : 'unknown',
          sizeBytes: bytes.length,
          bytes,
        };
        setCandidates([cand]);
        setSelectedId(cand.id);
        setOverrideExt(ext);
        setRestoredBytes(bytes);
        setRestoredSha(await sha256Hex(bytes));
        onNotify(`Loaded pasted file: ${cand.filename}`, { tone: 'success' });
      });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onNotify]);

  const handleUpload = async (file: File) => {
    if (file.name.toLowerCase().endsWith('.zip')) {
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        const entries = await importTextFilesFromZip(buf);
        const restored: Array<{ filename: string; bytes: Uint8Array; sha: string }> = [];
        for (const entry of entries) {
          const det = detectImportCandidates(entry.text);
          const first = det.candidates[0];
          if (!first) continue;
          if (first.pkg && first.kind === 'textvault-package') {
            const vr = await verifyAndRestore(first.pkg, first.packageFormat || 'json', password || undefined);
            if (vr.bytes) restored.push({ filename: first.filename, bytes: vr.bytes, sha: await sha256Hex(vr.bytes) });
          } else if (first.bytes) {
            restored.push({ filename: first.filename, bytes: first.bytes, sha: await sha256Hex(first.bytes) });
          }
        }
        if (restored.length > 0) {
          setBatchFiles(restored);
          setNotice(`Restored ${restored.length} file(s) from ${file.name}.`);
          onNotify(`Batch ZIP restored (${restored.length} files)`, { tone: 'success' });
          return;
        }
      } catch (err) {
        setNotice(err instanceof Error ? `ZIP import failed: ${err.message}. Next step: verify this ZIP contains valid TextVault packages.` : 'ZIP import failed.');
        return;
      }
    }
    try {
      const text = await readUploadAsText(file);
      applyInputText(text, false);
      runDetect(text, password, file.name);
    } catch (err) {
      setNotice(
        err instanceof Error
          ? `Could not read ${file.name}: ${err.message}`
          : `Could not read ${file.name}.`,
      );
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleDownload = () => {
    if (!activeCandidate || !restoredBytes) return;
    const ext = overrideExt || activeCandidate.extension || 'bin';
    const entry = getExtensionEntry(ext);
    const stem = activeCandidate.filename.includes('.')
      ? activeCandidate.filename.slice(0, activeCandidate.filename.lastIndexOf('.'))
      : activeCandidate.filename;
    downloadFile(restoredBytes, `${stem}.${ext}`, entry?.mime || activeCandidate.mimeType || 'application/octet-stream');
    onNotify(`Downloaded ${stem}.${ext}`, { tone: 'success' });
  };

  const handleFetchRemote = async () => {
    if (!activeCandidate?.remoteUrl || !isSafeHttpUrl(activeCandidate.remoteUrl)) return;
    setFetchingUrl(true);
    setFetchError(null);
    try {
      const res = await fetch(activeCandidate.remoteUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      setRestoredBytes(bytes);
      setRestoredSha(await sha256Hex(bytes));
      onNotify('Fetched remote file', { tone: 'success' });
    } catch {
      setFetchError('Remote fetch blocked (usually CORS). Next step: download the file directly in your browser and drop it here.');
    } finally {
      setFetchingUrl(false);
    }
  };

  const resolvedExt = overrideExt || activeCandidate?.extension || 'bin';
  const resolvedEntry = getExtensionEntry(resolvedExt);
  const resolvedMime = resolvedEntry?.mime || activeCandidate?.mimeType || 'application/octet-stream';
  const resolvedFilename = activeCandidate
    ? `${activeCandidate.filename.replace(/\.[^.]+$/, '')}.${resolvedExt}`
    : 'restored.bin';

  const leftPane = (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const f = e.dataTransfer.files?.[0];
        if (f) void handleUpload(f);
      }}
      className={`tv-surface p-3.5 space-y-3 h-full flex flex-col transition-colors ${
        dragActive ? 'border-[var(--accent)] bg-[var(--accent-soft)]/40' : ''
      }`}
    >
      {draftBanner && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border border-[var(--border)] bg-[var(--accent-soft)] text-xs text-[var(--accent-text)]">
          <span>Unsaved draft recovered from last session.</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setRawText(draftBanner);
                setDraftBanner(null);
                runDetect(draftBanner);
              }}
              className="font-semibold underline underline-offset-2"
            >
              Restore
            </button>
            <button type="button" onClick={() => setDraftBanner(null)} className="opacity-70 hover:opacity-100">
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUpload(f);
            }}
          />
          <button type="button" onClick={() => fileRef.current?.click()} className="tv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium">
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            Upload / ZIP
          </button>
          <button
            type="button"
            onClick={async () => {
              const txt = await readClipboardText();
              if (txt) {
                setTextWithHistory(txt);
                runDetect(txt);
              } else {
                onNotify('Clipboard read blocked — press Ctrl/Cmd+V inside the box.');
              }
            }}
            className="tv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium"
          >
            <ClipboardPaste className="w-3.5 h-3.5" aria-hidden="true" />
            Paste
          </button>
          <CopyButton
            value={() => largeTextRef.current || rawText}
            label="Copy all"
            onCopied={onNotify}
            disabled={!rawText && !largeTextRef.current}
          />
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const prev = undoStack[undoStack.length - 1];
              if (prev === undefined) return;
              setUndoStack((s) => s.slice(0, -1));
              setRedoStack((s) => [...s, rawText]);
              setRawText(prev);
            }}
            disabled={undoStack.length === 0}
            aria-label="Undo input"
            className="tv-btn-secondary p-1 disabled:opacity-35"
          >
            <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = redoStack[redoStack.length - 1];
              if (next === undefined) return;
              setRedoStack((s) => s.slice(0, -1));
              setUndoStack((s) => [...s, rawText]);
              setRawText(next);
            }}
            disabled={redoStack.length === 0}
            aria-label="Redo input"
            className="tv-btn-secondary p-1 disabled:opacity-35"
          >
            <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleClearAll}
            aria-label="Clear all"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] border border-[var(--border)] text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] transition-colors duration-150"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Clear
          </button>
        </div>
      </div>

      {largeMeta ? (
        <div className="flex-1 min-h-[260px] rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5 flex flex-col gap-3">
          <div className="text-xs font-semibold text-[var(--text)]">{largeMeta.label}</div>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            No length limit — your full pasted payload is stored intact in memory (bounded only by device RAM) while the inline editor stays lightweight so the browser does not freeze.
          </p>
          <pre className="overflow-auto vault-scroll rounded-[4px] border border-[var(--border)] bg-[var(--surface)] p-2.5 font-mono-data text-[11px] leading-5 text-[var(--text-muted)] whitespace-pre-wrap break-all max-h-[160px]">
            {largeMeta.head}
            {largeTextRef.current ? `\n… [${(largeMeta.length - largeMeta.head.length - largeMeta.tail.length).toLocaleString()} middle chars kept intact] …\n${largeMeta.tail}` : ''}
          </pre>
          {largeTextRef.current && (
            <div className="space-y-2">
              <textarea
                value={appendDraft}
                onChange={(e) => setAppendDraft(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData?.getData('text/plain');
                  if (!pasted) return;
                  e.preventDefault();
                  const combined = appendToBuffer(pasted);
                  if (combined) {
                    runDetect(combined);
                    onNotify(`Appended ${pasted.length.toLocaleString()} chars (total ${combined.length.toLocaleString()})`, { tone: 'success' });
                  }
                }}
                placeholder="Paste more text here to append (unlimited length)…"
                aria-label="Paste or append more text"
                rows={2}
                className="tv-input w-full p-2 font-mono-data text-[11px] leading-4 resize-y vault-scroll"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (appendDraft) {
                      const combined = appendToBuffer(appendDraft);
                      if (combined) {
                        runDetect(combined);
                        onNotify(`Appended ${appendDraft.length.toLocaleString()} chars (total ${combined.length.toLocaleString()})`, { tone: 'success' });
                      }
                    } else {
                      runDetect(largeTextRef.current);
                    }
                  }}
                  className="tv-btn-primary px-3 py-1.5 text-xs font-medium"
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  {appendDraft ? 'Append & detect' : 'Re-detect'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const txt = await readClipboardText();
                    if (!txt) {
                      onNotify('Clipboard read blocked — press Ctrl/Cmd+V inside the append box.');
                      return;
                    }
                    const combined = appendToBuffer(txt);
                    if (combined) {
                      runDetect(combined);
                      onNotify(`Appended ${txt.length.toLocaleString()} chars (total ${combined.length.toLocaleString()})`, { tone: 'success' });
                    }
                  }}
                  className="tv-btn-secondary px-2.5 py-1.5 text-xs font-medium"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" aria-hidden="true" />
                  Paste &amp; append
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const fullBytes = new TextEncoder().encode(largeTextRef.current);
                    downloadFile(fullBytes, 'restored-raw-text.txt', 'text/plain');
                    onNotify('Downloaded full raw text buffer', { tone: 'success' });
                  }}
                  className="tv-btn-secondary px-2.5 py-1.5 text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Raw .txt
                </button>
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="tv-btn-secondary px-2.5 py-1.5 text-xs font-medium"
                >
                  Replace all
                </button>
              </div>
            </div>
          )}
          {!largeTextRef.current && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleClearAll}
                className="tv-btn-secondary px-3 py-1.5 text-xs font-medium"
              >
                Paste different text
              </button>
            </div>
          )}
        </div>
      ) : (
        <textarea
          value={rawText}
          onChange={(e) => setTextWithHistory(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData?.getData('text/plain');
            if (!pasted) return;
            const target = e.currentTarget;
            const selStart = target.selectionStart ?? 0;
            const selEnd = target.selectionEnd ?? rawText.length;
            const nextText =
              selStart === 0 && selEnd === rawText.length
                ? pasted
                : `${rawText.slice(0, selStart)}${pasted}${rawText.slice(selEnd)}`;
            e.preventDefault();
            applyInputText(nextText, nextText.length <= MAX_TEXTAREA_CHARS);
            runDetect(nextText);
            if ([32_000, 32_768, 64_000, 65_535, 65_536, 100_000, 128_000, 131_072, 200_000, 250_000, 256_000, 262_144, 500_000, 512_000, 1_000_000].includes(pasted.length)) {
              onNotify(
                `Pasted text is exactly ${pasted.length.toLocaleString()} chars (common clipboard/chat cutoff). Use Upload / ZIP for the complete file.`,
                { tone: 'warning' },
              );
            }
          }}
          placeholder="Paste anything of any length: a TextVault archive, HTML app, SVG, AI video-brief JSON, Data URL, Base64, Markdown, CSV, or code…"
          aria-label="Text input to restore"
          rows={14}
          className="tv-input w-full flex-1 min-h-[260px] p-3 font-mono-data text-xs leading-5 resize-y vault-scroll"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (largeTextRef.current) runDetect(largeTextRef.current);
              else if (initialPackage && largeMeta && candidates.length > 0) void verifyCandidate(candidates[0], password, ++reqIdRef.current);
              else runDetect(rawText);
            }}
            disabled={!rawText.trim() && !largeTextRef.current && !(initialPackage && largeMeta)}
            className="tv-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-45"
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            Detect &amp; restore
          </button>
          <button
            type="button"
            onClick={() => setShowScanner((s) => !s)}
            className="tv-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium"
          >
            <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
            Scan parts
          </button>
        </div>
        <span className="font-mono-data text-[11px] text-[var(--text-subtle)]">
          {totalInputChars.toLocaleString()} {largeMeta && !largeTextRef.current ? 'bytes' : 'chars'}
        </span>
      </div>

      {showScanner && (
        <ScanPartsPanel
          onAssembled={(text) => {
            applyInputText(text, false);
            setShowScanner(false);
            runDetect(text);
          }}
        />
      )}
    </div>
  );

  const rightPane = (
    <div className="space-y-3">
      {notice && (
        <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--warning-soft)] text-xs text-[var(--warning)] flex items-start justify-between gap-2">
          <span>{notice}</span>
          <CopyButton value={notice} label="Copy" variant="subtle" onCopied={onNotify} />
        </div>
      )}

      {batchFiles.length > 0 && (
        <div className="tv-surface p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
              <Archive className="w-4 h-4" aria-hidden="true" />
              Batch restored ({batchFiles.length} files)
            </span>
            <button
              type="button"
              onClick={async () => {
                const zipBytes = await exportFilesAsZip(batchFiles);
                downloadFile(zipBytes, 'textvault-restored-batch.zip', 'application/zip');
              }}
              className="tv-btn-primary px-2.5 py-1 text-xs font-medium"
            >
              Download all as ZIP
            </button>
          </div>
          <ul className="divide-y divide-[var(--border)] text-xs">
            {batchFiles.map((f, i) => (
              <li key={i} className="py-1.5 flex items-center justify-between gap-2">
                <span className="font-mono-data truncate">{f.filename}</span>
                <span className="text-[var(--text-subtle)] font-mono-data">{formatBytes(f.bytes.length)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* What did you paste? Detection & override panel */}
      {candidates.length > 0 && activeCandidate && (
        <div className="tv-surface p-3.5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">
                What did you paste?
              </div>
              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                <span className="text-sm font-semibold text-[var(--text)]">{activeCandidate.label}</span>
                <span className="px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--accent-soft)] text-[10px] font-mono-data font-medium text-[var(--accent-text)]">
                  .{resolvedExt} · {getFormatTypeLabel(resolvedExt, resolvedEntry?.category || activeCandidate.category)}
                </span>
                <span className="px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] text-[10px] font-mono-data text-[var(--text-muted)]">
                  {activeCandidate.confidence} confidence
                </span>
                {byteEqual === true && (
                  <span className="px-1.5 py-0.5 rounded-[4px] border border-[var(--success)]/40 bg-[var(--success-soft)] text-[10px] font-medium text-[var(--success)]">
                    100% identical
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">{activeCandidate.sourceDetail}</p>
              {activeCandidate.kind === 'video-script' && (
                <p className="text-[11px] text-[var(--warn)] mt-1">
                  Renaming the extension to <span className="font-mono-data">.mp4</span> only renames text — use <strong>Colab Notebook (.ipynb)</strong> to run the AI model or <strong>Render motion preview (.webm)</strong> below.
                </p>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <select
                value={resolvedExt}
                aria-label="Override file extension"
                onChange={(e) => setOverrideExt(e.target.value)}
                className="tv-input px-2 py-1 text-xs font-mono-data"
              >
                {EXTENSION_CATALOG.map((opt) => (
                  <option key={opt.ext} value={opt.ext}>
                    {formatExtensionLabel(opt)}
                  </option>
                ))}
              </select>
              {restoredBytes && (
                <button type="button" onClick={handleDownload} className="tv-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium whitespace-nowrap">
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  .{resolvedExt}
                </button>
              )}
            </div>
          </div>

          {/* Copyable metadata row */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-[var(--border)] text-[11px] font-mono-data text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              {resolvedFilename}
              <CopyButton value={resolvedFilename} label="Copy filename" variant="icon" onCopied={onNotify} />
            </span>
            <span className="inline-flex items-center gap-1">
              {resolvedMime}
              <CopyButton value={resolvedMime} label="Copy MIME" variant="icon" onCopied={onNotify} />
            </span>
            {restoredSha && (
              <span className="inline-flex items-center gap-1">
                SHA-256: {restoredSha.slice(0, 14)}…
                <CopyButton value={restoredSha} label="Copy full SHA-256" variant="icon" onCopied={onNotify} />
              </span>
            )}
          </div>

          {candidates.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(c.id);
                    setOverrideExt(c.extension);
                    void verifyCandidate(c, password, ++reqIdRef.current);
                  }}
                  className={`px-2 py-1 rounded-[5px] border text-[11px] transition-colors duration-150 ${
                    activeCandidate.id === c.id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}

          {report?.mode === 'encrypted' && (
            <div className="flex items-center gap-2 pt-2 border-t border-[var(--border)]">
              <Lock className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter package password"
                className="tv-input px-2.5 py-1 text-xs flex-1"
              />
              <button type="button" onClick={() => void verifyCandidate(activeCandidate, password, ++reqIdRef.current)} className="tv-btn-primary px-2.5 py-1 text-xs font-medium">
                Unlock
              </button>
            </div>
          )}

          {report?.mode === 'damaged' && (
            <div className="p-2.5 rounded-[6px] border border-[var(--danger)]/40 bg-[var(--danger-soft)] text-xs text-[var(--danger)] space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                Checksum mismatch ({report.chunkIssues.length} issue(s))
              </div>
              {report.guidance.map((g, i) => (
                <p key={i}>{g}</p>
              ))}
            </div>
          )}

          {(restoredIntegrity || activeCandidate.integrity)?.truncated && (
            <div
              role="alert"
              className="p-3 rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] text-xs text-[var(--warn)] space-y-1.5"
            >
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Incomplete or truncated {(restoredIntegrity || activeCandidate.integrity)?.formatLabel || 'payload'} detected
              </div>
              {((restoredIntegrity || activeCandidate.integrity)?.warnings || []).map((w, i) => (
                <p key={i} className="text-[var(--text)] leading-relaxed">{w}</p>
              ))}
              {(restoredIntegrity || activeCandidate.integrity)?.cutoffHint && (
                <p className="text-[var(--text-muted)] leading-relaxed">{(restoredIntegrity || activeCandidate.integrity)?.cutoffHint}</p>
              )}
              <p className="text-[var(--text-muted)] leading-relaxed">
                Missing bytes cannot be reconstructed from truncated text. Next step: upload the original file or a complete <span className="font-mono-data">.tvault.json</span> archive file via <strong>Upload / ZIP</strong>.
              </p>
            </div>
          )}

          {activeCandidate.kind === 'layerb-only' && activeCandidate.pkg && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border)] text-xs">
              <span className="text-[var(--warning)] font-medium">Approximate rebuild (Layer B only):</span>
              <select value={rebuildTarget} onChange={(e) => setRebuildTarget(e.target.value as RebuildTarget)} className="tv-input px-2 py-1 text-xs">
                <option value="pdf">PDF</option>
                <option value="docx">DOCX</option>
                <option value="srt">SRT</option>
                <option value="csv">CSV</option>
                <option value="markdown">Markdown</option>
                <option value="txt">TXT</option>
              </select>
              <button
                type="button"
                onClick={async () => {
                  const res = await rebuildFromLayerB(activeCandidate.pkg!, rebuildTarget);
                  downloadFile(res.bytes, res.filename, res.mimeType);
                  onNotify(`Rebuilt approximate ${res.filename}`);
                }}
                className="tv-btn-secondary px-2.5 py-1 text-xs font-medium"
              >
                Rebuild file
              </button>
            </div>
          )}

          {activeCandidate.kind === 'remote-url' && activeCandidate.remoteUrl && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border)] text-xs">
              <button type="button" onClick={() => void handleFetchRemote()} disabled={fetchingUrl} className="tv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1">
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                {fetchingUrl ? 'Fetching…' : 'Fetch file'}
              </button>
              {fetchError && <span className="text-[var(--danger)]">{fetchError}</span>}
            </div>
          )}
        </div>
      )}

      {/* JSON field picker fallback ONLY when no non-JSON payload or generation brief was detected */}
      {jsonFields.length > 0 && (!activeCandidate || activeCandidate.extension === 'json') && !activeCandidate?.brief && (
        <div className="tv-surface p-3.5 space-y-2">
          <div className="text-xs font-semibold text-[var(--text)]">Select a JSON field to extract as a file</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto vault-scroll">
            {jsonFields.map((field) => (
              <button
                key={field.path}
                type="button"
                onClick={() => {
                  const picked = candidateFromJsonField(field);
                  setCandidates((prev) => [picked, ...prev.filter((c) => c.id !== picked.id)]);
                  setSelectedId(picked.id);
                  setOverrideExt(picked.extension);
                  void verifyCandidate(picked, password, ++reqIdRef.current);
                }}
                className="text-left p-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--accent)] text-[11px]"
              >
                <div className="font-mono-data font-medium text-[var(--accent-text)] truncate">{field.path}</div>
                <div className="text-[var(--text-subtle)] truncate">{field.preview}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {verifying && (
        <div className="tv-surface p-6 text-center text-xs text-[var(--text-muted)]">Verifying SHA-256 checksums…</div>
      )}

      {!verifying && restoredBytes && activeCandidate && (
        <FilePreview
          bytes={restoredBytes}
          filename={resolvedFilename}
          mimeType={resolvedMime}
          category={resolvedEntry?.category || activeCandidate.category}
          compareOriginalBytes={initialOriginalBytes}
          brief={activeCandidate.brief}
          videoScript={activeCandidate.videoScript}
          integrity={restoredIntegrity || activeCandidate.integrity}
          aiAvailable={aiAvailable}
          sandboxNoticeDismissed={sandboxNoticeDismissed}
          onDismissSandboxNotice={onDismissSandboxNotice}
          onNotify={onNotify}
          onBytesChange={async (nextBytes) => {
            setRestoredBytes(nextBytes);
            setRestoredSha(await sha256Hex(nextBytes));
            setByteEqual(null);
            setRestoredIntegrity(undefined);
            if (activeCandidate.kind === 'text-file') {
              const updatedText = new TextDecoder().decode(nextBytes);
              applyInputText(updatedText, false);
            }
          }}
        />
      )}

      {!verifying && !restoredBytes && candidates.length === 0 && batchFiles.length === 0 && (
        <div className="tv-surface p-8 text-center space-y-1.5">
          <p className="text-sm font-medium text-[var(--text)]">No payload loaded yet</p>
          <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
            Paste any TextVault archive, HTML animation, SVG, AI video-brief JSON, Data URL, Base64 string, or drop a file/ZIP to inspect and restore it.
          </p>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--text)]">Restore any file from text</h1>
        <p className="text-sm text-[var(--text-muted)] mt-1">
          Accepts packages, HTML animations, SVGs, AI generation briefs, Data URLs, Base64, Markdown, CSV, or ZIP bundles.
        </p>
      </div>
      <SplitPane left={leftPane} right={rightPane} initialPercent={40} />
    </div>
  );
}
