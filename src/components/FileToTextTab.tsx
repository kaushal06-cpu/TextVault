import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { bytesToBase64, downloadBlob } from '../core/bytes';
import {
  DEFAULT_CHUNK_SIZE,
  detectCategory,
  estimateConversion,
  formatBytes,
  serializePackage,
} from '../core/codec';
import { buildDataUrl } from '../core/importer';
import { isTextBasedFile } from '../core/mime';
import { convertFileToPackage } from '../core/pipeline';
import { createSampleFile, SAMPLE_SPECS } from '../core/samples';
import { minifySvg, prettyPrintSvg, wrapImageInSvg } from '../core/svgTools';
import type { BatchJob, OutputFormat, VaultPackage } from '../types/vault';
import { FileBadgeIcon } from './FileIcon';
import { LayerBInspector } from './LayerBInspector';
import { QrShareModal } from './QrShareModal';
import { VirtualizedTextViewer } from './VirtualizedTextViewer';

export type OutputMode = 'package' | 'native-text' | 'data-url' | 'raw-base64' | 'svg-wrapper';

interface FileToTextTabProps {
  onPackageCreated: (pkg: VaultPackage, serialized: string, format: OutputFormat, originalBytes?: Uint8Array) => void;
  onSendToRestore: (serialized: string, originalBytes?: Uint8Array, originalFilename?: string) => void;
  onNotify: (text: string, opts?: { tone?: 'neutral' | 'success' | 'warning'; undoLabel?: string; onUndo?: () => void }) => void;
  activePackage: VaultPackage | null;
  activeFormat: OutputFormat;
  onFormatChange: (fmt: OutputFormat) => void;
  onUndoPackage: () => void;
  onClearActivePackage: () => void;
  canUndo: boolean;
  aiAvailable: boolean;
}

export function FileToTextTab({
  onPackageCreated,
  onSendToRestore,
  onNotify,
  activePackage,
  activeFormat,
  onFormatChange,
  onUndoPackage,
  onClearActivePackage,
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
  const [outputMode, setOutputMode] = useState<OutputMode>('package');
  const [svgStyle, setSvgStyle] = useState<'original' | 'pretty' | 'minified'>('original');
  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [lastOriginalBytes, setLastOriginalBytes] = useState<Uint8Array | undefined>(undefined);

  const isSvgFile = Boolean(
    activePackage &&
      (activePackage.header.mimeType === 'image/svg+xml' ||
        activePackage.header.filename.toLowerCase().endsWith('.svg')),
  );
  const isImageFile = Boolean(activePackage && activePackage.header.category === 'image' && lastOriginalBytes);
  const isTextFile = Boolean(
    activePackage && isTextBasedFile(activePackage.header.filename, activePackage.header.mimeType),
  );

  const displayedText = useMemo(() => {
    if (!activePackage) return '';
    if (outputMode === 'package') return serializePackage(activePackage, activeFormat);
    if (outputMode === 'native-text' && lastOriginalBytes) {
      const raw = new TextDecoder('utf-8', { fatal: false }).decode(lastOriginalBytes);
      if (isSvgFile && svgStyle === 'pretty') return prettyPrintSvg(raw);
      if (isSvgFile && svgStyle === 'minified') return minifySvg(raw);
      return raw;
    }
    if (outputMode === 'data-url' && lastOriginalBytes) {
      return buildDataUrl(lastOriginalBytes, activePackage.header.mimeType);
    }
    if (outputMode === 'raw-base64' && lastOriginalBytes) {
      return bytesToBase64(lastOriginalBytes);
    }
    if (outputMode === 'svg-wrapper' && lastOriginalBytes) {
      const details = activePackage.layerB.details as { dimensions?: { width: number; height: number } };
      return wrapImageInSvg(
        lastOriginalBytes,
        activePackage.header.mimeType,
        details.dimensions?.width || 800,
        details.dimensions?.height || 600,
        activePackage.header.filename,
      );
    }
    return serializePackage(activePackage, activeFormat);
  }, [activePackage, activeFormat, outputMode, lastOriginalBytes, isSvgFile, svgStyle]);

  const viewerFormat: OutputFormat = useMemo(() => {
    if (outputMode === 'package') return activeFormat;
    if (outputMode === 'svg-wrapper') return 'markdown';
    if (outputMode === 'native-text' && activePackage) {
      const ext = activePackage.header.extension.toLowerCase();
      if (ext === 'json') return 'json';
      if (ext === 'yaml' || ext === 'yml') return 'yaml';
      if (ext === 'md') return 'markdown';
    }
    return 'txt';
  }, [outputMode, activeFormat, activePackage]);

  const estimate = useMemo(() => {
    if (stagedFiles.length === 0) return null;
    const total = stagedFiles.reduce((acc, f) => acc + f.size, 0);
    return estimateConversion(total, compression, chunkSize);
  }, [stagedFiles, compression, chunkSize]);

  const handleClearAll = useCallback(() => {
    const prevFiles = stagedFiles;
    const prevBytes = lastOriginalBytes;
    const prevBatch = batchJobs;
    setStagedFiles([]);
    setBatchJobs([]);
    setError(null);
    setAiWarning(null);
    setProgress(0);
    setStage('');
    setOutputMode('package');
    setSvgStyle('original');
    setLastOriginalBytes(undefined);
    if (fileInputRef.current) fileInputRef.current.value = '';
    onClearActivePackage();
    onNotify('Cleared', {
      tone: 'neutral',
      undoLabel: prevFiles.length > 0 ? 'Undo' : undefined,
      onUndo:
        prevFiles.length > 0
          ? () => {
              setStagedFiles(prevFiles);
              setLastOriginalBytes(prevBytes);
              setBatchJobs(prevBatch);
            }
          : undefined,
    });
  }, [stagedFiles, lastOriginalBytes, batchJobs, onClearActivePackage, onNotify]);

  // Ctrl/Cmd + Shift + K clears the active tab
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
    } catch {
      setError('Could not generate the specimen file. Please try selecting a local file instead.');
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
      try {
        const result = await convertFileToPackage(stagedFiles[0], {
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
        setOutputMode('package');
        setSvgStyle('original');
        if (result.aiWarning) setAiWarning(result.aiWarning);
        onPackageCreated(result.pkg, text, activeFormat, result.originalBytes);
        setInspectorView('text');
        window.setTimeout(() => {
          outputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      } catch (err) {
        if (err instanceof Error && err.message === 'CANCELLED') {
          setError('Conversion cancelled. Your file remains untouched and can be converted again.');
        } else {
          setError('Could not convert this file. Try disabling compression or choosing a smaller chunk size.');
        }
      } finally {
        setIsProcessing(false);
        abortRef.current = null;
      }
      return;
    }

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
        setLastOriginalBytes(result.originalBytes);
        onPackageCreated(result.pkg, serializePackage(result.pkg, activeFormat), activeFormat, result.originalBytes);
        setBatchJobs((prev) =>
          prev.map((j) =>
            j.id === job.id ? { ...j, status: 'done', progress: 100, stage: 'Verified', result: result.pkg } : j,
          ),
        );
      } catch (err) {
        const cancelled = err instanceof Error && err.message === 'CANCELLED';
        setBatchJobs((prev) =>
          prev.map((j) =>
            j.id === job.id
              ? { ...j, status: cancelled ? 'cancelled' : 'error', stage: cancelled ? 'Cancelled' : 'Error' }
              : j,
          ),
        );
        if (cancelled) break;
      }
    }
    setIsProcessing(false);
    abortRef.current = null;
  };

  const handleCopy = async () => {
    if (!displayedText) return;
    await navigator.clipboard.writeText(displayedText);
    setCopied(true);
    onNotify('Copied output to clipboard', { tone: 'success' });
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    if (!activePackage || !displayedText) return;
    if (outputMode === 'native-text') {
      downloadBlob(displayedText, activePackage.header.filename, activePackage.header.mimeType || 'text/plain');
      return;
    }
    if (outputMode === 'svg-wrapper') {
      downloadBlob(displayedText, `${activePackage.header.filename}.wrapped.svg`, 'image/svg+xml');
      return;
    }
    if (outputMode === 'data-url') {
      downloadBlob(displayedText, `${activePackage.header.filename}.dataurl.txt`, 'text/plain;charset=utf-8');
      return;
    }
    if (outputMode === 'raw-base64') {
      downloadBlob(displayedText, `${activePackage.header.filename}.base64.txt`, 'text/plain;charset=utf-8');
      return;
    }
    const extMap: Record<OutputFormat, string> = {
      json: 'tvault.json',
      yaml: 'tvault.yaml',
      markdown: 'tvault.md',
      txt: 'tvault.txt',
    };
    downloadBlob(displayedText, `${activePackage.header.filename}.${extMap[activeFormat]}`, 'text/plain;charset=utf-8');
  };

  const handleDownloadBatchBundle = () => {
    const done = batchJobs.filter((j) => j.status === 'done' && j.result).map((j) => j.result);
    if (done.length === 0) return;
    downloadBlob(
      JSON.stringify({ bundle: 'textvault-batch', count: done.length, packages: done }, null, 2),
      `textvault-batch-${done.length}-files.json`,
      'application/json',
    );
  };

  return (
    <div className="space-y-8">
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
            aria-label="Choose any files to convert"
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
                Every extension accepted — images, SVG, video, audio, PDFs, Office files, code, ZIP archives, or custom binaries.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-5 py-2.5 rounded-xl accent-gradient-bg text-white text-sm font-medium shadow-sm hover:opacity-95 whitespace-nowrap"
                >
                  Select Any File
                </button>
                {activePackage && (
                  <button
                    type="button"
                    onClick={handleClearAll}
                    aria-label="Clear all files and output"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                    Clear All
                  </button>
                )}
              </div>
              <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800/80">
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-2.5">Or load a built-in specimen</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {SAMPLE_SPECS.map((spec) => (
                    <button
                      key={spec.id}
                      type="button"
                      onClick={() => handleLoadSample(spec.id)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-400 dark:hover:border-indigo-500 whitespace-nowrap"
                    >
                      {spec.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="max-w-2xl mx-auto">
              <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {stagedFiles.length === 1 ? stagedFiles[0].name : `${stagedFiles.length} files staged`}
              </h2>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono-data">
                <span>{formatBytes(stagedFiles.reduce((sum, f) => sum + f.size, 0))}</span>
                {estimate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>~{formatBytes(estimate.estimatedTextBytes)} output</span>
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
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl accent-gradient-bg text-white text-sm font-medium shadow-sm hover:opacity-95 disabled:opacity-60 whitespace-nowrap"
                >
                  {isProcessing ? 'Converting…' : stagedFiles.length > 1 ? `Convert ${stagedFiles.length} Files` : 'Convert to Text'}
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Change File
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={handleClearAll}
                  aria-label="Clear all staged files and output"
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                  Clear All
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Aligned Options Row */}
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
              {aiAvailable ? 'Off by default. Sends file for OCR/scene/transcript.' : 'Local only (server AI key not set).'}
            </p>
          </div>
        </div>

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
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 hover:underline font-medium"
                  >
                    <StopCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Cancel
                  </button>
                </div>
              </div>
              <div className="h-2 rounded-full bg-indigo-100 dark:bg-indigo-950 overflow-hidden">
                <div className="h-full accent-gradient-bg transition-all duration-150" style={{ width: `${Math.max(3, progress)}%` }} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {batchJobs.length > 0 && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Batch Queue</h3>
              <button
                type="button"
                disabled={!batchJobs.some((j) => j.status === 'done')}
                onClick={handleDownloadBatchBundle}
                className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-40"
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
                  <span className="font-mono-data shrink-0 text-slate-600 dark:text-slate-300">
                    {job.status === 'done' ? 'Verified' : job.status === 'processing' ? `${job.progress}%` : job.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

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
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    SHA-256 Sealed
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-data break-all">
                  {formatBytes(activePackage.header.sizeBytes)} → {formatBytes(displayedText.length)} output
                  {' · '}{activePackage.header.chunkCount} chunk{activePackage.header.chunkCount === 1 ? '' : 's'}
                  {' · '}{activePackage.header.sha256.slice(0, 12)}…
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canUndo && (
                <button type="button" onClick={onUndoPackage} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">
                  <Undo2 className="w-3.5 h-3.5" aria-hidden="true" /> Undo
                </button>
              )}
              <button type="button" onClick={handleCopy} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button type="button" onClick={() => setQrOpen(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" /> QR / Share
              </button>
              <button type="button" onClick={handleDownload} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90">
                <Download className="w-3.5 h-3.5" aria-hidden="true" /> Download
              </button>
              <button
                type="button"
                onClick={() => onSendToRestore(displayedText, lastOriginalBytes, activePackage.header.filename)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg accent-gradient-bg text-white text-xs font-medium hover:opacity-95"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Verify & Restore
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {([
                ['text', 'Text Output'],
                ['layerB', 'Layer B: Content'],
                ['chunks', 'Layer A: Chunks'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setInspectorView(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                    inspectorView === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {inspectorView === 'text' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setOutputMode('package')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${outputMode === 'package' ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm' : 'text-slate-500'}`}
                  >
                    Package
                  </button>
                  {isTextFile && lastOriginalBytes && (
                    <button
                      type="button"
                      onClick={() => setOutputMode('native-text')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${outputMode === 'native-text' ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm' : 'text-slate-500'}`}
                    >
                      Native Text
                    </button>
                  )}
                  {lastOriginalBytes && (
                    <>
                      <button
                        type="button"
                        onClick={() => setOutputMode('data-url')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${outputMode === 'data-url' ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm' : 'text-slate-500'}`}
                      >
                        Data URL
                      </button>
                      <button
                        type="button"
                        onClick={() => setOutputMode('raw-base64')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${outputMode === 'raw-base64' ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm' : 'text-slate-500'}`}
                      >
                        Raw Base64
                      </button>
                    </>
                  )}
                  {isImageFile && !isSvgFile && (
                    <button
                      type="button"
                      onClick={() => setOutputMode('svg-wrapper')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${outputMode === 'svg-wrapper' ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm' : 'text-slate-500'}`}
                    >
                      SVG Wrapper
                    </button>
                  )}
                </div>

                {outputMode === 'package' && (
                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                    {(['json', 'yaml', 'markdown', 'txt'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => onFormatChange(fmt)}
                        className={`px-2 py-1 text-xs font-mono-data uppercase font-medium rounded-md ${
                          activeFormat === fmt
                            ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                            : 'text-slate-500'
                        }`}
                      >
                        {fmt === 'markdown' ? 'MD' : fmt}
                      </button>
                    ))}
                  </div>
                )}

                {outputMode === 'native-text' && isSvgFile && (
                  <select
                    aria-label="SVG formatting"
                    value={svgStyle}
                    onChange={(e) => setSvgStyle(e.target.value as 'original' | 'pretty' | 'minified')}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <option value="original">Original SVG</option>
                    <option value="pretty">Pretty-printed</option>
                    <option value="minified">Minified</option>
                  </select>
                )}
              </div>
            )}
          </div>

          {inspectorView === 'text' && <VirtualizedTextViewer text={displayedText} format={viewerFormat} height={420} />}
          {inspectorView === 'layerB' && <LayerBInspector layerB={activePackage.layerB} />}
          {inspectorView === 'chunks' && (
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              {activePackage.layerA?.encryption ? (
                <div className="p-5 text-sm text-indigo-950 dark:text-indigo-200 bg-indigo-50/60 dark:bg-indigo-950/30">
                  <strong>Chunks Encrypted with AES-256-GCM</strong> — derived via PBKDF2-SHA256 (
                  {activePackage.layerA.encryption.iterations.toLocaleString()} iterations).
                </div>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                      <th className="px-3 py-2 font-semibold">Chunk</th>
                      <th className="px-3 py-2 font-semibold text-right">Length</th>
                      <th className="px-3 py-2 font-semibold">SHA-256 Checksum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activePackage.layerA?.chunks || []).map((chunk) => (
                      <tr key={chunk.index} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800/70">
                        <td className="px-3 py-2 font-mono-data">#{chunk.index}</td>
                        <td className="px-3 py-2 font-mono-data text-right">{chunk.length.toLocaleString()} chars</td>
                        <td className="px-3 py-2 font-mono-data text-slate-500 dark:text-slate-400 break-all">{chunk.sha256}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          <QrShareModal
            open={qrOpen}
            onClose={() => setQrOpen(false)}
            filename={activePackage.header.filename}
            serializedText={displayedText}
            pkg={outputMode === 'package' ? activePackage : null}
          />
        </motion.section>
      )}
    </div>
  );
}
