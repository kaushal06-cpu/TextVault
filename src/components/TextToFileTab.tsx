import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileWarning,
  Lock,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { formatBytes, parsePackageText, sha256Hex, verifyAndRestore } from '../core/codec';
import { rebuildFromLayerB, type RebuildTarget } from '../core/rebuild';
import type { VaultPackage, VerificationReport } from '../types/vault';
import { FileBadgeIcon } from './FileIcon';

interface TextToFileTabProps {
  initialText: string;
  initialOriginalBytes?: Uint8Array;
  initialOriginalFilename?: string;
}

export function TextToFileTab({
  initialText,
  initialOriginalBytes,
  initialOriginalFilename,
}: TextToFileTabProps) {
  const uploadRef = useRef<HTMLInputElement>(null);
  const [rawText, setRawText] = useState(initialText);
  const [password, setPassword] = useState('');
  const [parsedPkg, setParsedPkg] = useState<VaultPackage | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [restoredBytes, setRestoredBytes] = useState<Uint8Array | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [clipboardHint, setClipboardHint] = useState<string | null>(null);

  const [rebuildTarget, setRebuildTarget] = useState<RebuildTarget>('pdf');
  const [rebuildResult, setRebuildResult] = useState<{
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    note: string;
  } | null>(null);

  // Sync incoming text sent from File -> Text or History
  useEffect(() => {
    if (initialText) {
      setRawText(initialText);
      runVerify(initialText, '');
    }
  }, [initialText]);

  // Subtle clipboard paste detection on mount/focus
  useEffect(() => {
    const checkClipboard = async () => {
      if (!navigator.clipboard?.readText) return;
      try {
        const clip = await navigator.clipboard.readText();
        if (
          clip &&
          clip !== rawText &&
          (clip.includes('"textvault-package"') ||
            clip.includes('===== TEXTVAULT PACKAGE BEGIN =====') ||
            clip.includes('format: textvault-package'))
        ) {
          setClipboardHint(clip);
        }
      } catch {
        // Permission denied silently ignored
      }
    };
    window.addEventListener('focus', checkClipboard);
    return () => window.removeEventListener('focus', checkClipboard);
  }, [rawText]);

  const runVerify = async (textToCheck: string, pass: string) => {
    setParseError(null);
    setReport(null);
    setRestoredBytes(null);
    setRebuildResult(null);

    if (!textToCheck.trim()) {
      setParsedPkg(null);
      return;
    }

    const parsed = parsePackageText(textToCheck);
    if (!parsed.pkg) {
      setParsedPkg(null);
      setParseError(parsed.error || 'Unable to recognize package.');
      return;
    }

    setParsedPkg(parsed.pkg);
    setVerifying(true);
    try {
      const outcome = await verifyAndRestore(parsed.pkg, parsed.format, pass || undefined);
      setReport(outcome.report);
      setRestoredBytes(outcome.bytes);
      if (parsed.pkg.layerB.category === 'audio' || parsed.pkg.layerB.category === 'video') {
        setRebuildTarget('srt');
      } else if (parsed.pkg.layerB.category === 'xlsx') {
        setRebuildTarget('csv');
      } else {
        setRebuildTarget('pdf');
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    const text = await file.text();
    setRawText(text);
    await runVerify(text, password);
  };

  const handleDownloadRestored = () => {
    if (!restoredBytes || !parsedPkg) return;
    const blob = new Blob(
      [restoredBytes.buffer.slice(restoredBytes.byteOffset, restoredBytes.byteOffset + restoredBytes.byteLength) as ArrayBuffer],
      { type: parsedPkg.header.mimeType || 'application/octet-stream' },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = parsedPkg.header.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRebuild = async () => {
    if (!parsedPkg) return;
    const built = await rebuildFromLayerB(parsedPkg, rebuildTarget);
    setRebuildResult(built);
  };

  const handleDownloadRebuilt = () => {
    if (!rebuildResult) return;
    const blob = new Blob(
      [rebuildResult.bytes.buffer.slice(rebuildResult.bytes.byteOffset, rebuildResult.bytes.byteLength + rebuildResult.bytes.byteOffset) as ArrayBuffer],
      { type: rebuildResult.mimeType },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = rebuildResult.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Preview URLs
  const restoredPreviewUrl = useMemo(() => {
    if (!restoredBytes || !parsedPkg) return '';
    const blob = new Blob(
      [restoredBytes.buffer.slice(restoredBytes.byteOffset, restoredBytes.byteOffset + restoredBytes.byteLength) as ArrayBuffer],
      { type: parsedPkg.header.mimeType || 'application/octet-stream' },
    );
    return URL.createObjectURL(blob);
  }, [restoredBytes, parsedPkg]);

  const originalPreviewUrl = useMemo(() => {
    if (!initialOriginalBytes || !parsedPkg || parsedPkg.header.filename !== initialOriginalFilename) return '';
    const blob = new Blob(
      [initialOriginalBytes.buffer.slice(initialOriginalBytes.byteOffset, initialOriginalBytes.byteOffset + initialOriginalBytes.byteLength) as ArrayBuffer],
      { type: parsedPkg.header.mimeType || 'application/octet-stream' },
    );
    return URL.createObjectURL(blob);
  }, [initialOriginalBytes, initialOriginalFilename, parsedPkg]);

  useEffect(() => {
    return () => {
      if (restoredPreviewUrl) URL.revokeObjectURL(restoredPreviewUrl);
    };
  }, [restoredPreviewUrl]);

  useEffect(() => {
    return () => {
      if (originalPreviewUrl) URL.revokeObjectURL(originalPreviewUrl);
    };
  }, [originalPreviewUrl]);

  const restoredTextSnippet = useMemo(() => {
    if (!restoredBytes || !parsedPkg) return '';
    if (parsedPkg.header.category === 'text' || parsedPkg.header.mimeType.startsWith('text/')) {
      return new TextDecoder().decode(restoredBytes.subarray(0, Math.min(restoredBytes.length, 4000)));
    }
    return '';
  }, [restoredBytes, parsedPkg]);

  const handleTamperDemo = () => {
    if (!parsedPkg || !parsedPkg.layerA || parsedPkg.layerA.chunks.length === 0) return;
    const clone = structuredClone(parsedPkg);
    const ch = clone.layerA!.chunks[0];
    ch.data = ch.data.slice(0, -1) + (ch.data.endsWith('A') ? 'B' : 'A');
    const tampered = JSON.stringify(clone, null, 2);
    setRawText(tampered);
    runVerify(tampered, password);
  };

  const handleSimulateLayerBOnly = () => {
    if (!parsedPkg) return;
    const stripped = {
      header: { ...parsedPkg.header, chunkCount: 0 },
      layerB: parsedPkg.layerB,
    };
    const json = JSON.stringify(stripped, null, 2);
    setRawText(json);
    runVerify(json, '');
  };

  // Optional async sanity check when originalBytes exist
  const [byteEqualCheck, setByteEqualCheck] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    if (!restoredBytes || !initialOriginalBytes || !parsedPkg || parsedPkg.header.filename !== initialOriginalFilename) {
      setByteEqualCheck(null);
      return;
    }
    Promise.all([sha256Hex(initialOriginalBytes), sha256Hex(restoredBytes)]).then(([a, b]) => {
      if (active) setByteEqualCheck(a === b);
    });
    return () => {
      active = false;
    };
  }, [restoredBytes, initialOriginalBytes, initialOriginalFilename, parsedPkg]);

  return (
    <div className="space-y-6">
      {clipboardHint && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/70 dark:bg-indigo-950/35 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-indigo-950 dark:text-indigo-200">
            <ClipboardPaste className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>TextVault package detected on your clipboard.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setRawText(clipboardHint);
                runVerify(clipboardHint, password);
                setClipboardHint(null);
              }}
              className="font-semibold text-indigo-700 dark:text-indigo-300 hover:underline whitespace-nowrap"
            >
              Load & Verify
            </button>
            <button
              type="button"
              onClick={() => setClipboardHint(null)}
              className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Input Zone */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
              Restore original file from text
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Paste a JSON, YAML, Markdown, or plain TXT package — or drop/upload the file. Every chunk checksum is validated before rebuilding.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={uploadRef}
              type="file"
              accept=".json,.txt,.md,.yaml,.yml"
              className="sr-only"
              aria-label="Upload TextVault package file"
              onChange={(e) => e.target.files?.[0] && handleFileUpload(e.target.files[0])}
            />
            <button
              type="button"
              onClick={() => uploadRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Upload Package
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files?.[0]) handleFileUpload(e.dataTransfer.files[0]);
          }}
        >
          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder='Paste your TextVault package here (e.g. { "header": { "format": "textvault-package", ... } })'
            aria-label="TextVault package input"
            rows={7}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 font-mono-data text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:border-indigo-500 outline-none resize-y vault-scroll"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={verifying || !rawText.trim()}
              onClick={() => runVerify(rawText, password)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl accent-gradient-bg text-white text-xs font-medium shadow-sm hover:opacity-95 disabled:opacity-50 whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              {verifying ? 'Verifying…' : 'Verify & Restore'}
            </button>
            {parsedPkg && parsedPkg.layerA && !parsedPkg.layerA.encryption && (
              <>
                <button
                  type="button"
                  onClick={handleTamperDemo}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Simulate Corrupted Chunk
                </button>
                <button
                  type="button"
                  onClick={handleSimulateLayerBOnly}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Test Layer B-Only Mode
                </button>
              </>
            )}
          </div>
          {rawText && (
            <button
              type="button"
              onClick={() => {
                setRawText('');
                setParsedPkg(null);
                setReport(null);
                setRestoredBytes(null);
                setParseError(null);
                setRebuildResult(null);
              }}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 whitespace-nowrap"
            >
              Clear Input
            </button>
          )}
        </div>

        {parseError && (
          <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
            {parseError}
          </div>
        )}
      </section>

      {/* Password unlock prompt for encrypted packages */}
      {report?.mode === 'encrypted' && (
        <section className="rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/70 dark:bg-indigo-950/30 p-5 space-y-3">
          <div className="flex items-center gap-2 text-indigo-950 dark:text-indigo-200 font-semibold text-sm">
            <Lock className="w-4 h-4" aria-hidden="true" />
            This archive is encrypted with AES-256-GCM
          </div>
          <p className="text-xs text-indigo-900/80 dark:text-indigo-200/80">{report.guidance[0]}</p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && runVerify(rawText, password)}
              placeholder="Enter archive password"
              aria-label="Password to decrypt archive"
              className="flex-1 min-w-[200px] max-w-xs rounded-lg border border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => runVerify(rawText, password)}
              className="px-4 py-2 rounded-lg accent-gradient-bg text-white text-xs font-medium whitespace-nowrap"
            >
              Unlock & Verify
            </button>
          </div>
        </section>
      )}

      {/* Verification Report & Restored Result */}
      {parsedPkg && report && report.mode !== 'encrypted' && (
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          {/* Status Banner */}
          <div
            className={`rounded-2xl border p-5 sm:p-6 ${
              report.valid
                ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                : report.mode === 'content-only'
                  ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30'
                  : 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30'
            }`}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <FileBadgeIcon category={parsedPkg.header.category} size="md" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                      {parsedPkg.header.filename}
                    </h3>
                    {report.valid ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                        100% Identical
                      </span>
                    ) : report.mode === 'content-only' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                        <FileWarning className="w-4 h-4" aria-hidden="true" />
                        Layer B Only (Approximation Available)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-800 dark:text-rose-300">
                        <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                        Integrity Check Failed
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs font-mono-data text-slate-600 dark:text-slate-300 break-all">
                    Format: {report.detectedFormat.toUpperCase()} · {formatBytes(parsedPkg.header.sizeBytes)} ·{' '}
                    {report.validChunkIndices.length}/{report.chunkCountExpected} chunks intact
                    {byteEqualCheck !== null && ` · Source comparison: ${byteEqualCheck ? 'byte-equal' : 'differs'}`}
                  </p>
                </div>
              </div>

              {report.valid && restoredBytes && (
                <button
                  type="button"
                  onClick={handleDownloadRestored}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium hover:opacity-90 whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  Download {parsedPkg.header.extension ? `.${parsedPkg.header.extension}` : 'File'}
                </button>
              )}
            </div>

            {/* SHA-256 comparison */}
            {report.expectedSha256 && (
              <div className="mt-4 pt-4 border-t border-black/10 dark:border-white/10 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono-data">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Header SHA-256</div>
                  <div className="text-slate-900 dark:text-slate-100 break-all">{report.expectedSha256}</div>
                </div>
                {report.actualSha256 && (
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Restored SHA-256</div>
                    <div
                      className={`break-all ${
                        report.wholeFileMatch ? 'text-emerald-800 dark:text-emerald-300' : 'text-rose-800 dark:text-rose-300'
                      }`}
                    >
                      {report.actualSha256}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Per-Chunk Integrity Map */}
            {report.chunkCountExpected > 0 && report.chunkCountExpected <= 64 && (
              <div className="mt-4 pt-4 border-t border-black/10 dark:border-white/10">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Chunk Integrity Map ({report.validChunkIndices.length}/{report.chunkCountExpected} verified)
                </div>
                <div className="flex flex-wrap gap-1.5" aria-label="Per-chunk verification status">
                  {Array.from({ length: report.chunkCountExpected }, (_, idx) => {
                    const issue = report.chunkIssues.find((c) => c.index === idx);
                    const ok = report.validChunkIndices.includes(idx);
                    return (
                      <span
                        key={idx}
                        title={issue ? issue.message : `Chunk #${idx} SHA-256 verified`}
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
              </div>
            )}

            {/* Chunk Diagnostics */}
            {report.chunkIssues.length > 0 && (
              <div className="mt-4 pt-4 border-t border-rose-200 dark:border-rose-900/60 space-y-2">
                <h4 className="text-xs font-semibold text-rose-900 dark:text-rose-200">Detected Chunk Issues</h4>
                <ul className="space-y-1 text-xs text-rose-800 dark:text-rose-300">
                  {report.chunkIssues.map((issue, idx) => (
                    <li key={idx} className="font-mono-data">
                      [{issue.kind.toUpperCase()}] {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Guidance */}
            <ul className="mt-4 space-y-1 text-xs text-slate-700 dark:text-slate-300">
              {report.guidance.map((g, i) => (
                <li key={i}>• {g}</li>
              ))}
            </ul>
          </div>

          {/* Live Preview & Side-by-Side Comparison */}
          {report.valid && restoredBytes && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {originalPreviewUrl ? 'Side-by-Side Comparison: Original vs. Restored' : 'Restored File Preview'}
              </h4>

              {parsedPkg.header.category === 'image' && restoredPreviewUrl && (
                <div className={`grid gap-4 ${originalPreviewUrl ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
                  {originalPreviewUrl && (
                    <figure className="space-y-2">
                      <figcaption className="text-xs text-slate-500 dark:text-slate-400">Original Source</figcaption>
                      <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-2">
                        <img src={originalPreviewUrl} alt="Original file preview" className="max-h-72 object-contain rounded-lg" />
                      </div>
                    </figure>
                  )}
                  <figure className="space-y-2">
                    <figcaption className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                      Restored Output (100% Identical)
                    </figcaption>
                    <div className="rounded-xl overflow-hidden border border-emerald-200 dark:border-emerald-900/70 bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-2">
                      <img src={restoredPreviewUrl} alt="Restored file preview" className="max-h-72 object-contain rounded-lg" />
                    </div>
                  </figure>
                </div>
              )}

              {parsedPkg.header.category === 'audio' && restoredPreviewUrl && (
                <audio controls src={restoredPreviewUrl} className="w-full" />
              )}

              {parsedPkg.header.category === 'video' && restoredPreviewUrl && (
                <video controls src={restoredPreviewUrl} className="w-full max-h-96 rounded-xl bg-black" />
              )}

              {parsedPkg.header.category === 'pdf' && restoredPreviewUrl && (
                <iframe
                  title={`Preview of ${parsedPkg.header.filename}`}
                  src={restoredPreviewUrl}
                  className="w-full h-96 rounded-xl border border-slate-200 dark:border-slate-800"
                />
              )}

              {restoredTextSnippet && (
                <pre className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono-data text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap max-h-72 overflow-auto vault-scroll">
                  {restoredTextSnippet}
                </pre>
              )}

              {!['image', 'audio', 'video', 'pdf'].includes(parsedPkg.header.category) && !restoredTextSnippet && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Binary file restored ({formatBytes(restoredBytes.length)}). Use the Download button above to save{' '}
                  <span className="font-mono-data text-slate-900 dark:text-slate-100">{parsedPkg.header.filename}</span>.
                </p>
              )}
            </div>
          )}

          {/* Layer B Rebuild Fallback Panel */}
          {!report.valid && (
            <div className="rounded-2xl border border-amber-200 dark:border-amber-900/70 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
              <div className="flex items-start gap-3">
                <Sparkles className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Rebuild from Content (Approximation Mode)
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    When Layer A is unavailable or damaged, TextVault can synthesize an approximate file using only the readable Layer B metadata, text, tables, or transcript. This is <strong>not</strong> an exact byte copy.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Fallback rebuild format"
                  value={rebuildTarget}
                  onChange={(e) => setRebuildTarget(e.target.value as RebuildTarget)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100"
                >
                  <option value="pdf">PDF Document (.approx.pdf)</option>
                  <option value="docx">Word Document (.approx.docx)</option>
                  <option value="srt">Subtitle File (.approx.srt)</option>
                  <option value="csv">Spreadsheet (.approx.csv)</option>
                  <option value="markdown">Markdown (.approx.md)</option>
                  <option value="txt">Plain Text (.approx.txt)</option>
                </select>

                <button
                  type="button"
                  onClick={handleRebuild}
                  className="px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 transition-colors whitespace-nowrap"
                >
                  Generate Approximation
                </button>

                {rebuildResult && (
                  <button
                    type="button"
                    onClick={handleDownloadRebuilt}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Download {rebuildResult.filename}
                  </button>
                )}
              </div>

              {rebuildResult && (
                <p className="text-xs text-amber-800 dark:text-amber-300 font-medium">
                  {rebuildResult.note}
                </p>
              )}
            </div>
          )}
        </motion.section>
      )}
    </div>
  );
}
