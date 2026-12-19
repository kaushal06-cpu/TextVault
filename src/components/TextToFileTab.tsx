import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  ExternalLink,
  FileWarning,
  Lock,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { downloadBlob, isSafeHttpUrl } from '../core/bytes';
import { formatBytes, sha256Hex, verifyAndRestore } from '../core/codec';
import {
  candidateFromJsonField,
  detectImportCandidates,
  type ImportCandidate,
  type JsonFieldOption,
} from '../core/importer';
import { EXTENSION_CATALOG, getExtensionEntry } from '../core/mime';
import { rebuildFromLayerB, type RebuildTarget } from '../core/rebuild';
import type { VerificationReport } from '../types/vault';
import { FileBadgeIcon } from './FileIcon';
import { FilePreview } from './FilePreview';
import { ScanPartsPanel } from './ScanPartsPanel';

interface TextToFileTabProps {
  initialText: string;
  initialOriginalBytes?: Uint8Array;
  initialOriginalFilename?: string;
  onNotify: (text: string, opts?: { tone?: 'neutral' | 'success' | 'warning' }) => void;
}

export function TextToFileTab({
  initialText,
  initialOriginalBytes,
  initialOriginalFilename,
  onNotify,
}: TextToFileTabProps) {
  const uploadRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);

  const [rawText, setRawText] = useState(initialText);
  const [password, setPassword] = useState('');
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [overrideExt, setOverrideExt] = useState<string>('');
  const [jsonFields, setJsonFields] = useState<JsonFieldOption[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const [report, setReport] = useState<VerificationReport | null>(null);
  const [restoredBytes, setRestoredBytes] = useState<Uint8Array | null>(null);
  const [restoredSha, setRestoredSha] = useState<string>('');
  const [byteEqualCheck, setByteEqualCheck] = useState<boolean | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [clipboardHint, setClipboardHint] = useState<string | null>(null);

  const [rebuildTarget, setRebuildTarget] = useState<RebuildTarget>('pdf');
  const [rebuildResult, setRebuildResult] = useState<{
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    note: string;
  } | null>(null);

  const activeCandidate = candidates.find((c) => c.id === selectedId) || candidates[0] || null;

  const verifyCandidate = useCallback(
    async (cand: ImportCandidate | null, pass: string, reqId: number) => {
      setReport(null);
      setRestoredBytes(null);
      setRestoredSha('');
      setByteEqualCheck(null);
      setRebuildResult(null);
      setFetchError(null);
      if (!cand) return;

      // Case A: TextVault package or Layer B-only package
      if (cand.pkg && (cand.kind === 'textvault-package' || cand.kind === 'layerb-only')) {
        setVerifying(true);
        try {
          const outcome = await verifyAndRestore(cand.pkg, cand.packageFormat || 'unknown', pass || undefined);
          if (reqId !== requestIdRef.current) return;
          setReport(outcome.report);
          if (outcome.bytes) {
            setRestoredBytes(outcome.bytes);
            const actualHash = await sha256Hex(outcome.bytes);
            if (reqId !== requestIdRef.current) return;
            setRestoredSha(actualHash);
            if (initialOriginalBytes && cand.filename === initialOriginalFilename) {
              const origHash = await sha256Hex(initialOriginalBytes);
              if (reqId === requestIdRef.current) setByteEqualCheck(actualHash === origHash);
            }
          }
          if (cand.pkg.layerB.category === 'audio' || cand.pkg.layerB.category === 'video') {
            setRebuildTarget('srt');
          } else if (cand.pkg.layerB.category === 'xlsx') {
            setRebuildTarget('csv');
          } else {
            setRebuildTarget('pdf');
          }
        } finally {
          if (reqId === requestIdRef.current) setVerifying(false);
        }
        return;
      }

      // Case B: Direct decoded bytes (Data URL, Base64, SVG, HTML, AI JSON payload, code block, text file)
      if (cand.bytes) {
        setRestoredBytes(cand.bytes);
        const hash = await sha256Hex(cand.bytes);
        if (reqId !== requestIdRef.current) return;
        setRestoredSha(hash);
        if (initialOriginalBytes && cand.filename === initialOriginalFilename) {
          const origHash = await sha256Hex(initialOriginalBytes);
          if (reqId === requestIdRef.current) setByteEqualCheck(hash === origHash);
        }
      }
    },
    [initialOriginalBytes, initialOriginalFilename],
  );

  const runDetectAndVerify = useCallback(
    async (textToCheck: string, pass: string) => {
      const reqId = ++requestIdRef.current;
      setNotice(null);
      setCandidates([]);
      setSelectedId('');
      setOverrideExt('');
      setJsonFields([]);
      setReport(null);
      setRestoredBytes(null);
      setRestoredSha('');
      setByteEqualCheck(null);
      setRebuildResult(null);
      setFetchError(null);

      if (!textToCheck.trim()) return;

      const detected = detectImportCandidates(textToCheck);
      if (reqId !== requestIdRef.current) return;
      setCandidates(detected.candidates);
      setJsonFields(detected.jsonFields);
      if (detected.errorMessage) setNotice(detected.errorMessage);
      if (detected.candidates.length > 0) {
        const first = detected.candidates[0];
        setSelectedId(first.id);
        setOverrideExt(first.extension);
        await verifyCandidate(first, pass, reqId);
      }
    },
    [verifyCandidate],
  );

  // Sync incoming seed text when sent from File -> Text or History
  useEffect(() => {
    if (initialText) {
      setRawText(initialText);
      void runDetectAndVerify(initialText, '');
    }
  }, [initialText, runDetectAndVerify]);

  // Subtle clipboard detection on window focus
  useEffect(() => {
    const checkClipboard = async () => {
      if (!navigator.clipboard?.readText) return;
      try {
        const clip = await navigator.clipboard.readText();
        if (clip && clip.trim().length > 16 && clip !== rawText) {
          const probe = detectImportCandidates(clip);
          if (probe.candidates.some((c) => c.confidence === 'high')) {
            setClipboardHint(clip);
          }
        }
      } catch {
        // Permission denied silently ignored
      }
    };
    window.addEventListener('focus', checkClipboard);
    return () => window.removeEventListener('focus', checkClipboard);
  }, [rawText]);

  const handleClearAll = useCallback(() => {
    requestIdRef.current += 1;
    setRawText('');
    setPassword('');
    setCandidates([]);
    setSelectedId('');
    setOverrideExt('');
    setJsonFields([]);
    setNotice(null);
    setReport(null);
    setRestoredBytes(null);
    setRestoredSha('');
    setByteEqualCheck(null);
    setRebuildResult(null);
    setClipboardHint(null);
    setFetchError(null);
    setVerifying(false);
    setFetchingUrl(false);
    if (uploadRef.current) uploadRef.current.value = '';
    onNotify('Cleared', { tone: 'neutral' });
  }, [onNotify]);

  // Ctrl/Cmd + Shift + K clears Text -> File tab
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleClearAll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleClearAll]);

  const handlePasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        onNotify('Clipboard is empty', { tone: 'warning' });
        return;
      }
      setRawText(clip);
      setClipboardHint(null);
      await runDetectAndVerify(clip, password);
    } catch {
      onNotify('Clipboard access blocked — press Ctrl/Cmd+V inside the box instead.', { tone: 'warning' });
    }
  };

  const handleFileUpload = async (file: File) => {
    const text = await file.text();
    setRawText(text);
    await runDetectAndVerify(text, password);
    if (uploadRef.current) uploadRef.current.value = '';
  };

  const handleFetchRemote = async (cand: ImportCandidate) => {
    if (!cand.remoteUrl || !isSafeHttpUrl(cand.remoteUrl)) return;
    setFetchingUrl(true);
    setFetchError(null);
    try {
      const resp = await fetch(cand.remoteUrl);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const mime = resp.headers.get('content-type')?.split(';')[0] || cand.mimeType;
      const reqId = ++requestIdRef.current;
      const updated: ImportCandidate = { ...cand, bytes, mimeType: mime, sizeBytes: bytes.length };
      setCandidates((prev) => prev.map((c) => (c.id === cand.id ? updated : c)));
      setRestoredBytes(bytes);
      setRestoredSha(await sha256Hex(bytes));
      if (reqId === requestIdRef.current) onNotify('Fetched file from URL', { tone: 'success' });
    } catch {
      setFetchError(
        'Could not fetch this URL directly from your browser — the remote server likely blocks cross-origin (CORS) requests. Open the URL in a new tab, download the file, or copy/paste its content here.',
      );
    } finally {
      setFetchingUrl(false);
    }
  };

  const effectiveExt = overrideExt || activeCandidate?.extension || 'txt';
  const effectiveEntry = getExtensionEntry(effectiveExt);
  const effectiveMime = effectiveEntry?.mime || activeCandidate?.mimeType || 'application/octet-stream';
  const effectiveCategory = effectiveEntry?.category || activeCandidate?.category || 'unknown';
  const effectiveFilename = (() => {
    const base = activeCandidate?.filename || 'restored-file';
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    return `${stem}.${effectiveExt}`;
  })();

  const handleDownloadOutput = () => {
    if (!restoredBytes) return;
    downloadBlob(restoredBytes, effectiveFilename, effectiveMime);
  };

  const handleRebuild = async () => {
    if (!activeCandidate?.pkg) return;
    const built = await rebuildFromLayerB(activeCandidate.pkg, rebuildTarget);
    setRebuildResult(built);
  };

  const handleTamperDemo = () => {
    const pkg = activeCandidate?.pkg;
    if (!pkg?.layerA || pkg.layerA.chunks.length === 0) return;
    const clone = structuredClone(pkg);
    const ch = clone.layerA!.chunks[0];
    ch.data = ch.data.slice(0, -1) + (ch.data.endsWith('A') ? 'B' : 'A');
    const tampered = JSON.stringify(clone, null, 2);
    setRawText(tampered);
    void runDetectAndVerify(tampered, password);
  };

  return (
    <div className="space-y-6">
      {clipboardHint && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/70 dark:bg-indigo-950/35 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-indigo-950 dark:text-indigo-200">
            <ClipboardPaste className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Detected convertible text/file payload on your clipboard.</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setRawText(clipboardHint);
                void runDetectAndVerify(clipboardHint, password);
                setClipboardHint(null);
              }}
              className="font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
            >
              Load & Detect
            </button>
            <button type="button" onClick={() => setClipboardHint(null)} className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Universal Input Card */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
              Restore any file from text
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Paste a TextVault archive, Data URL, Base64, AI-generated JSON/SVG, code block, CSV, SRT, or upload any file.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={uploadRef}
              type="file"
              accept="*/*"
              className="sr-only"
              aria-label="Upload any text or package file"
              onChange={(e) => e.target.files?.[0] && void handleFileUpload(e.target.files[0])}
            />
            <button
              type="button"
              onClick={() => uploadRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Upload File
            </button>
            <button
              type="button"
              onClick={() => void handlePasteFromClipboard()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <ClipboardPaste className="w-3.5 h-3.5" aria-hidden="true" />
              Paste
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              aria-label="Clear all input and results"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-900/70 text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Clear All
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files?.[0]) void handleFileUpload(e.dataTransfer.files[0]);
          }}
        >
          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="Paste anything: a TextVault package, SVG markup, data:image/png;base64,..., raw Base64, an AI JSON response, Markdown code block, CSV, SRT, HTML, or plain text…"
            aria-label="Universal text input to restore into a file"
            rows={7}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 font-mono-data text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:border-indigo-500 outline-none resize-y vault-scroll"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={verifying || !rawText.trim()}
            onClick={() => void runDetectAndVerify(rawText, password)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl accent-gradient-bg text-white text-xs font-medium shadow-sm hover:opacity-95 disabled:opacity-50 whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            {verifying ? 'Detecting…' : 'Detect & Restore'}
          </button>

          <ScanPartsPanel
            onAssembled={(text) => {
              setRawText(text);
              void runDetectAndVerify(text, password);
              onNotify('Reassembled QR parts', { tone: 'success' });
            }}
          />

          {activeCandidate?.pkg?.layerA && !activeCandidate.pkg.layerA.encryption && (
            <button
              type="button"
              onClick={handleTamperDemo}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Simulate Corrupted Chunk
            </button>
          )}
        </div>

        {notice && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
            {notice}
          </div>
        )}

        {/* JSON Field Picker when JSON has no auto-recognized non-JSON file payload */}
        {jsonFields.length > 0 && (!activeCandidate || activeCandidate.extension === 'json') && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2.5">
            <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Select a JSON field to extract as a file
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-auto vault-scroll">
              {jsonFields.map((field) => (
                <button
                  key={field.path}
                  type="button"
                  onClick={() => {
                    const picked = candidateFromJsonField(field);
                    setCandidates((prev) => [picked, ...prev.filter((c) => c.id !== picked.id)]);
                    setSelectedId(picked.id);
                    setOverrideExt(picked.extension);
                    void verifyCandidate(picked, password, ++requestIdRef.current);
                  }}
                  className="text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-indigo-400 transition-colors"
                >
                  <div className="font-mono-data text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 truncate">
                    {field.path} ({field.length.toLocaleString()} chars)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">{field.preview}</div>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Detection Card (shown before & with restore preview) */}
      {activeCandidate && (
        <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <FileBadgeIcon category={effectiveCategory} size="md" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {effectiveFilename}
                    </h3>
                    <span className="text-xs font-mono-data text-slate-500 dark:text-slate-400">
                      {activeCandidate.confidence} confidence
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-data">
                    {activeCandidate.label} · {effectiveMime}
                    {restoredBytes ? ` · ${formatBytes(restoredBytes.length)}` : activeCandidate.sizeBytes ? ` · ${formatBytes(activeCandidate.sizeBytes)}` : ''}
                    {byteEqualCheck !== null && ` · Source comparison: ${byteEqualCheck ? 'byte-equal' : 'differs'}`}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label className="sr-only" htmlFor="tv-ext-override">Override output extension</label>
                <select
                  id="tv-ext-override"
                  value={effectiveExt}
                  onChange={(e) => setOverrideExt(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs font-mono-data text-slate-800 dark:text-slate-200"
                >
                  {EXTENSION_CATALOG.map((item) => (
                    <option key={item.ext} value={item.ext}>
                      .{item.ext} — {item.label}
                    </option>
                  ))}
                </select>

                {restoredBytes && (!report || report.valid) && (
                  <button
                    type="button"
                    onClick={handleDownloadOutput}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Download .{effectiveExt}
                  </button>
                )}
              </div>
            </div>

            {/* Multiple-candidate disambiguation bar */}
            {candidates.length > 1 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">Detected {candidates.length} candidates:</span>
                {candidates.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(cand.id);
                      setOverrideExt(cand.extension);
                      void verifyCandidate(cand, password, ++requestIdRef.current);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border whitespace-nowrap ${
                      cand.id === activeCandidate.id
                        ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-indigo-300'
                    }`}
                  >
                    {cand.label}
                  </button>
                ))}
              </div>
            )}

            {/* Remote URL fetch button */}
            {activeCandidate.kind === 'remote-url' && activeCandidate.remoteUrl && !restoredBytes && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={fetchingUrl}
                    onClick={() => void handleFetchRemote(activeCandidate)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg accent-gradient-bg text-white text-xs font-medium"
                  >
                    {fetchingUrl ? 'Fetching…' : 'Fetch file'}
                  </button>
                  <a
                    href={activeCandidate.remoteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Open URL in new tab <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>
                {fetchError && <p className="text-xs text-rose-700 dark:text-rose-300">{fetchError}</p>}
              </div>
            )}
          </div>

          {/* Password Prompt for encrypted TextVault package */}
          {report?.mode === 'encrypted' && (
            <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/70 dark:bg-indigo-950/30 p-5 space-y-3">
              <div className="flex items-center gap-2 text-indigo-950 dark:text-indigo-200 font-semibold text-sm">
                <Lock className="w-4 h-4" aria-hidden="true" />
                Encrypted with AES-256-GCM
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void verifyCandidate(activeCandidate, password, ++requestIdRef.current)}
                  placeholder="Enter archive password"
                  aria-label="Password to decrypt archive"
                  className="flex-1 min-w-[200px] max-w-xs rounded-lg border border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => void verifyCandidate(activeCandidate, password, ++requestIdRef.current)}
                  className="px-4 py-2 rounded-lg accent-gradient-bg text-white text-xs font-medium"
                >
                  Unlock & Verify
                </button>
              </div>
            </div>
          )}

          {/* Verification Status Banner for TextVault packages */}
          {report && report.mode !== 'encrypted' && (
            <div
              className={`rounded-2xl border p-5 space-y-3 ${
                report.valid
                  ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : report.mode === 'content-only'
                    ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30'
                    : 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                {report.valid ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    100% Identical — SHA-256 Verified ({report.validChunkIndices.length}/{report.chunkCountExpected} chunks)
                  </span>
                ) : report.mode === 'content-only' ? (
                  <span className="inline-flex items-center gap-1.5 text-amber-800 dark:text-amber-300">
                    <FileWarning className="w-4 h-4" aria-hidden="true" />
                    Layer B Only — Approximation Available
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-rose-800 dark:text-rose-300">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                    Integrity Check Failed ({report.validChunkIndices.length}/{report.chunkCountExpected} chunks intact)
                  </span>
                )}
              </div>

              {report.chunkCountExpected > 0 && report.chunkCountExpected <= 64 && (
                <div className="flex flex-wrap gap-1.5">
                  {Array.from({ length: report.chunkCountExpected }, (_, idx) => {
                    const issue = report.chunkIssues.find((c) => c.index === idx);
                    const ok = report.validChunkIndices.includes(idx);
                    return (
                      <span
                        key={idx}
                        className={`px-2 py-0.5 rounded font-mono-data text-[11px] font-medium border ${
                          ok
                            ? 'bg-emerald-100/80 dark:bg-emerald-950/70 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                            : 'bg-rose-100/90 dark:bg-rose-950/80 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300'
                        }`}
                      >
                        #{idx} {ok ? 'OK' : issue?.kind === 'missing' ? 'MISSING' : 'ERR'}
                      </span>
                    );
                  })}
                </div>
              )}

              {report.chunkIssues.length > 0 && (
                <ul className="space-y-1 text-xs font-mono-data text-rose-800 dark:text-rose-300">
                  {report.chunkIssues.map((issue, idx) => (
                    <li key={idx}>[{issue.kind.toUpperCase()}] {issue.message}</li>
                  ))}
                </ul>
              )}

              <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                {report.guidance.map((g, i) => (
                  <li key={i}>• {g}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Inline Preview Card */}
          {restoredBytes && (!report || report.valid) && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {initialOriginalBytes && activeCandidate.filename === initialOriginalFilename
                    ? 'Side-by-Side Comparison: Original vs. Restored'
                    : 'Live File Preview'}
                </h4>
                {restoredSha && (
                  <span className="font-mono-data text-[11px] text-slate-500 dark:text-slate-400">
                    SHA-256: {restoredSha.slice(0, 16)}…
                  </span>
                )}
              </div>
              <FilePreview
                bytes={restoredBytes}
                filename={effectiveFilename}
                mimeType={effectiveMime}
                category={effectiveCategory}
                compareOriginalBytes={
                  initialOriginalBytes && activeCandidate.filename === initialOriginalFilename
                    ? initialOriginalBytes
                    : undefined
                }
              />
            </div>
          )}

          {/* Layer B Rebuild Approximation Fallback */}
          {report && !report.valid && report.mode !== 'encrypted' && activeCandidate.pkg && (
            <div className="rounded-2xl border border-amber-200 dark:border-amber-900/70 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex items-start gap-2.5">
                <Sparkles className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Rebuild from Content (Approximation Mode)
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Synthesizes an approximate file from readable Layer B data only (not an exact byte copy).
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Fallback rebuild format"
                  value={rebuildTarget}
                  onChange={(e) => setRebuildTarget(e.target.value as RebuildTarget)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium"
                >
                  <option value="pdf">PDF (.approx.pdf)</option>
                  <option value="docx">Word (.approx.docx)</option>
                  <option value="srt">Subtitles (.approx.srt)</option>
                  <option value="csv">Spreadsheet (.approx.csv)</option>
                  <option value="markdown">Markdown (.approx.md)</option>
                  <option value="txt">Plain Text (.approx.txt)</option>
                </select>
                <button type="button" onClick={() => void handleRebuild()} className="px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700">
                  Generate Approximation
                </button>
                {rebuildResult && (
                  <button
                    type="button"
                    onClick={() => downloadBlob(rebuildResult.bytes, rebuildResult.filename, rebuildResult.mimeType)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" /> Download {rebuildResult.filename}
                  </button>
                )}
              </div>
            </div>
          )}
        </motion.section>
      )}
    </div>
  );
}
