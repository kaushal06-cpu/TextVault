import { useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowRight,
  Check,
  Cloud,
  Copy,
  Download,
  Lock,
  QrCode,
  RotateCcw,
  ShieldCheck,
  StopCircle,
  Undo2,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_CHUNK_SIZE,
  detectCategory,
  estimateConversion,
  formatBytes,
  serializePackage,
} from '../core/codec';
import { convertFileToPackage } from '../core/pipeline';
import { createSampleFile, SAMPLE_SPECS } from '../core/samples';
import type { BatchJob, OutputFormat, VaultPackage } from '../types/vault';
import { FileBadgeIcon } from './FileIcon';
import { LayerBInspector } from './LayerBInspector';
import { QrShareModal } from './QrShareModal';
import { VirtualizedTextViewer } from './VirtualizedTextViewer';

interface FileToTextTabProps {
  onPackageCreated: (pkg: VaultPackage, serialized: string, format: OutputFormat, originalBytes?: Uint8Array) => void;
  onSendToRestore: (serialized: string, originalBytes?: Uint8Array, originalFilename?: string) => void;
  activePackage: VaultPackage | null;
  activeFormat: OutputFormat;
  onFormatChange: (fmt: OutputFormat) => void;
  onUndoPackage: () => void;
  canUndo: boolean;
  aiAvailable: boolean;
}

export function FileToTextTab({
  onPackageCreated,
  onSendToRestore,
  activePackage,
  activeFormat,
  onFormatChange,
  onUndoPackage,
  canUndo,
  aiAvailable,
}: FileToTextTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const outputRef = useRef<HTMLElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<File[]>([]);
  const [compression, setCompression] = useState<'gzip' | 'none'>('gzip');
  const [chunkSize, setChunkSize] = useState<number>(DEFAULT_CHUNK_SIZE);
  const [encryptEnabled, setEncryptEnabled] = useState(false);
  const [password, setPassword] = useState('');
  const [aiEnabled, setAiEnabled] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [aiWarning, setAiWarning] = useState<string | null>(null);
  const [batchJobs, setBatchJobs] = useState<BatchJob[]>([]);

  const [inspectorView, setInspectorView] = useState<'text' | 'layerB' | 'chunks'>('text');
  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [lastOriginalBytes, setLastOriginalBytes] = useState<Uint8Array | undefined>(undefined);

  const serializedText = useMemo(() => {
    if (!activePackage) return '';
    return serializePackage(activePackage, activeFormat);
  }, [activePackage, activeFormat]);

  const estimate = useMemo(() => {
    if (stagedFiles.length === 0) return null;
    const total = stagedFiles.reduce((acc, f) => acc + f.size, 0);
    return estimateConversion(total, compression, chunkSize);
  }, [stagedFiles, compression, chunkSize]);

  const handleFilesSelected = (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setError(null);
    setAiWarning(null);
    setStagedFiles(arr);
  };

  const handleLoadSample = async (sampleId: string) => {
    setError(null);
    setAiWarning(null);
    try {
      const sample = await createSampleFile(sampleId);
      setStagedFiles([sample]);
    } catch (err) {
      setError(`Could not generate sample file: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
  };

  const handleConvert = async () => {
    if (stagedFiles.length === 0) {
      setError('Select or drop at least one file before converting.');
      return;
    }
    if (encryptEnabled && password.trim().length < 4) {
      setError('Enter an encryption password of at least 4 characters (or disable AES-256 encryption).');
      return;
    }

    setError(null);
    setAiWarning(null);
    setIsProcessing(true);
    setProgress(0);
    setStage('Initializing');

    const controller = new AbortController();
    abortRef.current = controller;

    if (stagedFiles.length === 1) {
      const file = stagedFiles[0];
      try {
        const result = await convertFileToPackage(file, {
          compression,
          chunkSize,
          password: encryptEnabled ? password : undefined,
          enableAi: aiEnabled,
          signal: controller.signal,
          onProgress: (pct, s) => {
            setProgress(pct);
            setStage(s);
          },
        });
        const text = serializePackage(result.pkg, activeFormat);
        setLastOriginalBytes(result.originalBytes);
        if (result.aiWarning) setAiWarning(result.aiWarning);
        onPackageCreated(result.pkg, text, activeFormat, result.originalBytes);
        setInspectorView('text');
        window.setTimeout(() => {
          outputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      } catch (err) {
        if (err instanceof Error && err.message === 'CANCELLED') {
          setError('Conversion cancelled. Your file remains untouched and can be converted again anytime.');
        } else {
          setError(err instanceof Error ? err.message : 'Failed to convert file.');
        }
      } finally {
        setIsProcessing(false);
        abortRef.current = null;
      }
      return;
    }

    // Batch conversion queue
    const jobs: BatchJob[] = stagedFiles.map((file, i) => ({
      id: `batch-${Date.now()}-${i}`,
      file,
      filename: file.name,
      sizeBytes: file.size,
      category: detectCategory(file.name, file.type),
      status: 'queued',
      progress: 0,
      stage: 'Queued',
    }));
    setBatchJobs(jobs);

    let lastPkg: VaultPackage | null = null;
    let lastBytes: Uint8Array | undefined;

    for (let i = 0; i < jobs.length; i += 1) {
      if (controller.signal.aborted) {
        setBatchJobs((prev) =>
          prev.map((j, idx) => (idx >= i ? { ...j, status: 'cancelled', stage: 'Cancelled' } : j)),
        );
        break;
      }
      const job = jobs[i];
      setBatchJobs((prev) =>
        prev.map((j) => (j.id === job.id ? { ...j, status: 'processing', stage: 'Starting' } : j)),
      );
      try {
        const result = await convertFileToPackage(job.file, {
          compression,
          chunkSize,
          password: encryptEnabled ? password : undefined,
          enableAi: aiEnabled,
          signal: controller.signal,
          onProgress: (pct, s) => {
            setProgress(Math.round(((i + pct / 100) / jobs.length) * 100));
            setStage(`File ${i + 1}/${jobs.length}: ${s}`);
            setBatchJobs((prev) =>
              prev.map((j) => (j.id === job.id ? { ...j, progress: pct, stage: s } : j)),
            );
          },
        });
        const text = serializePackage(result.pkg, activeFormat);
        lastPkg = result.pkg;
        lastBytes = result.originalBytes;
        onPackageCreated(result.pkg, text, activeFormat, result.originalBytes);
        setBatchJobs((prev) =>
          prev.map((j) => (j.id === job.id ? { ...j, status: 'done', progress: 100, stage: 'Verified', result: result.pkg } : j)),
        );
      } catch (err) {
        const cancelled = err instanceof Error && err.message === 'CANCELLED';
        setBatchJobs((prev) =>
          prev.map((j) =>
            j.id === job.id
              ? { ...j, status: cancelled ? 'cancelled' : 'error', stage: cancelled ? 'Cancelled' : 'Error', error: err instanceof Error ? err.message : 'Failed' }
              : j,
          ),
        );
        if (cancelled) break;
      }
    }

    if (lastPkg) setLastOriginalBytes(lastBytes);
    setIsProcessing(false);
    abortRef.current = null;
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleCopy = async () => {
    if (!serializedText) return;
    await navigator.clipboard.writeText(serializedText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    if (!activePackage || !serializedText) return;
    const extMap: Record<OutputFormat, string> = {
      json: 'tvault.json',
      yaml: 'tvault.yaml',
      markdown: 'tvault.md',
      txt: 'tvault.txt',
    };
    const blob = new Blob([serializedText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activePackage.header.filename}.${extMap[activeFormat]}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadBatchBundle = () => {
    const done = batchJobs.filter((j) => j.status === 'done' && j.result).map((j) => j.result);
    if (done.length === 0) return;
    const blob = new Blob([JSON.stringify({ bundle: 'textvault-batch', count: done.length, packages: done }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `textvault-batch-${done.length}-files.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      {/* Dropzone & Sample Picker */}
      <section className="space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            handleFilesSelected(e.dataTransfer.files);
          }}
          className={`relative rounded-2xl border-2 border-dashed transition-all p-8 sm:p-10 text-center ${
            dragActive
              ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/30 scale-[1.005]'
              : 'border-slate-300 dark:border-slate-700/90 bg-white dark:bg-slate-900 hover:border-indigo-400 dark:hover:border-indigo-500/70'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={(e) => e.target.files && handleFilesSelected(e.target.files)}
            className="sr-only"
            aria-label="Choose one or more files to convert"
          />

          <div className="mx-auto mb-4 w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center">
            {stagedFiles.length > 0 ? (
              <FileBadgeIcon category={detectCategory(stagedFiles[0].name, stagedFiles[0].type)} size="lg" />
            ) : (
              <Upload className="w-6 h-6 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            )}
          </div>

          {stagedFiles.length === 0 ? (
            <>
              <h2 className="font-display text-2xl sm:text-[28px] font-semibold text-slate-900 dark:text-slate-100">
                Drop any file to archive as text
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto leading-relaxed">
                Images, videos, audio, PDFs, Office documents, ZIP archives, or unknown binaries. Processed locally in your browser with SHA-256 verification.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-5 py-2.5 rounded-xl accent-gradient-bg text-white text-sm font-medium shadow-sm hover:opacity-95 transition-opacity whitespace-nowrap"
                >
                  Select Files
                </button>
              </div>
              <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800/80">
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-2.5">Or load a built-in specimen</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {SAMPLE_SPECS.map((spec) => (
                    <button
                      key={spec.id}
                      type="button"
                      onClick={() => handleLoadSample(spec.id)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors whitespace-nowrap"
                    >
                      {spec.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="max-w-2xl mx-auto">
              <div className="flex flex-wrap items-center justify-center gap-3">
                <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
                  {stagedFiles.length === 1 ? stagedFiles[0].name : `${stagedFiles.length} files staged for batch conversion`}
                </h2>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono-data">
                <span>
                  {formatBytes(stagedFiles.reduce((sum, f) => sum + f.size, 0))}
                </span>
                {estimate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>~{formatBytes(estimate.estimatedTextBytes)} text output</span>
                    <span aria-hidden="true">·</span>
                    <span>~{estimate.estimatedChunks} chunk{estimate.estimatedChunks === 1 ? '' : 's'}</span>
                    <span aria-hidden="true">·</span>
                    <span>~{estimate.estimatedSeconds}s</span>
                  </>
                )}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={handleConvert}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl accent-gradient-bg text-white text-sm font-medium shadow-sm hover:opacity-95 disabled:opacity-60 transition-opacity whitespace-nowrap"
                >
                  {isProcessing ? 'Converting…' : stagedFiles.length > 1 ? `Convert ${stagedFiles.length} Files` : 'Convert to Text'}
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  Change File
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => {
                    setStagedFiles([]);
                    setBatchJobs([]);
                  }}
                  className="px-3 py-2.5 rounded-xl text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 whitespace-nowrap"
                >
                  Clear
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Options Row */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 grid grid-cols-1 md:grid-cols-4 gap-5 items-start">
          <div>
            <label htmlFor="tv-compression" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Compression
            </label>
            <select
              id="tv-compression"
              value={compression}
              onChange={(e) => setCompression(e.target.value as 'gzip' | 'none')}
              className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              <option value="gzip">gzip (smaller output)</option>
              <option value="none">None (raw Base64)</option>
            </select>
          </div>

          <div>
            <label htmlFor="tv-chunk-size" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Chunk Size
            </label>
            <select
              id="tv-chunk-size"
              value={chunkSize}
              onChange={(e) => setChunkSize(Number(e.target.value))}
              className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              <option value={32768}>32 KB (chat/email safe)</option>
              <option value={65536}>64 KB (balanced default)</option>
              <option value={131072}>128 KB (fewer chunks)</option>
            </select>
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Security</span>
            <label className="h-9 inline-flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={encryptEnabled}
                onChange={(e) => setEncryptEnabled(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <Lock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              AES-256 Encryption
            </label>
            {encryptEnabled && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 4 chars)"
                aria-label="Archive encryption password"
                className="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              />
            )}
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Privacy</span>
            <label className="h-9 inline-flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={aiEnabled}
                onChange={(e) => setAiEnabled(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <Cloud className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              Opt-in Cloud AI Layer B
            </label>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
              {aiAvailable
                ? 'Off by default. Sends file for OCR/scene/transcript.'
                : 'Local only (server AI key not configured).'}
            </p>
          </div>
        </div>

        {/* Progress Bar */}
        <AnimatePresence>
          {isProcessing && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="rounded-2xl border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/70 dark:bg-indigo-950/30 p-4"
            >
              <div className="flex items-center justify-between gap-4 text-xs mb-2">
                <span className="font-medium text-indigo-950 dark:text-indigo-200">{stage}</span>
                <div className="flex items-center gap-3">
                  <span className="font-mono-data text-indigo-700 dark:text-indigo-300">{progress}%</span>
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 hover:underline font-medium whitespace-nowrap"
                  >
                    <StopCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Cancel
                  </button>
                </div>
              </div>
              <div className="h-2 rounded-full bg-indigo-100 dark:bg-indigo-950 overflow-hidden">
                <div
                  className="h-full accent-gradient-bg transition-all duration-150"
                  style={{ width: `${Math.max(3, progress)}%` }}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Batch Results */}
        {batchJobs.length > 0 && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Batch Queue</h3>
              <button
                type="button"
                disabled={!batchJobs.some((j) => j.status === 'done')}
                onClick={handleDownloadBatchBundle}
                className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-40 whitespace-nowrap"
              >
                Download All as Bundle
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {batchJobs.map((job) => (
                <div key={job.id} className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileBadgeIcon category={job.category} size="sm" />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{job.filename}</div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono-data">{formatBytes(job.sizeBytes)} · {job.stage}</div>
                    </div>
                  </div>
                  <span
                    className={`font-mono-data shrink-0 ${
                      job.status === 'done'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : job.status === 'error'
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {job.status === 'done' ? 'Verified' : job.status === 'processing' ? `${job.progress}%` : job.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Errors / AI warnings */}
        {error && (
          <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
            {error}
          </div>
        )}
        {aiWarning && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
            {aiWarning}
          </div>
        )}
      </section>

      {/* Conversion Output Viewer */}
      {activePackage && (
        <motion.section
          ref={outputRef}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="scroll-mt-20 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-start gap-3.5 min-w-0">
              <FileBadgeIcon category={activePackage.header.category} size="md" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activePackage.header.filename}
                  </h3>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    SHA-256 Sealed
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-data break-all">
                  {formatBytes(activePackage.header.sizeBytes)} → {formatBytes(activePackage.header.compressedSizeBytes)} ({activePackage.header.compression})
                  {' · '}
                  {activePackage.header.chunkCount} chunk{activePackage.header.chunkCount === 1 ? '' : 's'}
                  {' · '}
                  {activePackage.header.encrypted ? 'AES-256-GCM locked' : 'Unencrypted'}
                  {' · '}
                  {activePackage.header.sha256.slice(0, 12)}…
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canUndo && (
                <button
                  type="button"
                  onClick={onUndoPackage}
                  aria-label="Undo last conversion"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Undo
                </button>
              )}
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() => setQrOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                QR / Share
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download
              </button>
              <button
                type="button"
                onClick={() => onSendToRestore(serializedText, lastOriginalBytes, activePackage.header.filename)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg accent-gradient-bg text-white text-xs font-medium hover:opacity-95 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Verify & Restore
              </button>
            </div>
          </div>

          {/* Sub-view switcher & Format selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {([
                ['text', 'Text Package'],
                ['layerB', 'Layer B: Content'],
                ['chunks', 'Layer A: Chunks'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setInspectorView(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    inspectorView === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {inspectorView === 'text' && (
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['json', 'yaml', 'markdown', 'txt'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => onFormatChange(fmt)}
                    className={`px-2.5 py-1 text-xs font-mono-data uppercase font-medium rounded-md transition-colors whitespace-nowrap ${
                      activeFormat === fmt
                        ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {fmt === 'markdown' ? 'MD' : fmt}
                  </button>
                ))}
              </div>
            )}
          </div>

          {inspectorView === 'text' && (
            <VirtualizedTextViewer text={serializedText} format={activeFormat} height={420} />
          )}

          {inspectorView === 'layerB' && <LayerBInspector layerB={activePackage.layerB} />}

          {inspectorView === 'chunks' && (
            <div className="space-y-3">
              {activePackage.layerA?.encryption ? (
                <div className="rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/30 p-5 text-sm text-indigo-950 dark:text-indigo-200">
                  <div className="flex items-center gap-2 font-semibold mb-1">
                    <Lock className="w-4 h-4" aria-hidden="true" />
                    Chunks Encrypted with AES-256-GCM
                  </div>
                  <p className="text-xs opacity-90">
                    Derived via PBKDF2-SHA256 ({activePackage.layerA.encryption.iterations.toLocaleString()} iterations). Chunks can only be inspected and restored after entering the archive password in the Text → File tab.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                        <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">Chunk</th>
                        <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300 text-right">Length</th>
                        <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">SHA-256 Checksum</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(activePackage.layerA?.chunks || []).map((chunk) => (
                        <tr key={chunk.index} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800/70">
                          <td className="px-3 py-2 font-mono-data text-slate-900 dark:text-slate-100">#{chunk.index}</td>
                          <td className="px-3 py-2 font-mono-data text-slate-600 dark:text-slate-300 text-right">
                            {chunk.length.toLocaleString()} chars
                          </td>
                          <td className="px-3 py-2 font-mono-data text-slate-500 dark:text-slate-400 break-all">
                            {chunk.sha256}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <QrShareModal
            open={qrOpen}
            onClose={() => setQrOpen(false)}
            pkg={activePackage}
            serializedText={serializedText}
          />
        </motion.section>
      )}
    </div>
  );
}
