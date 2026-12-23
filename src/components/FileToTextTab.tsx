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
import {
  CODE_GENERATORS,
  CODE_GROUP_LABELS,
  getCodeGenerator,
  runCodeGenerator,
  type CodeFormatGroup,
} from '../core/codeGenerators';
import { buildDataUrl } from '../core/importer';
import { inspectMediaBytes } from '../core/mediaForensics';
import { getFormatTypeLabel, isTextBasedFile } from '../core/mime';
import { convertFileToPackage } from '../core/pipeline';
import { createSampleFile, SAMPLE_SPECS } from '../core/samples';
import { minifySvg, prettyPrintSvg, wrapImageInSvg } from '../core/svgTools';
import type { BatchJob, OutputFormat, VaultPackage } from '../types/vault';
import { FileBadgeIcon } from './FileIcon';
import { FilePreview } from './FilePreview';
import { LayerBInspector } from './LayerBInspector';
import { QrShareModal } from './QrShareModal';
import { VirtualizedTextViewer } from './VirtualizedTextViewer';

export type OutputMode = 'package' | 'code' | 'native-text' | 'data-url' | 'raw-base64' | 'svg-wrapper';

interface FileToTextTabProps {
  onPackageCreated: (pkg: VaultPackage, serializedPreview: string, format: OutputFormat, originalBytes?: Uint8Array) => void;
  onSendToRestore: (
    payload: { text: string; pkg?: VaultPackage; packageFormat?: OutputFormat },
    originalBytes?: Uint8Array,
    originalFilename?: string,
  ) => void;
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

  const [inspectorView, setInspectorView] = useState<'preview' | 'text' | 'layerB' | 'chunks'>('preview');
  const [outputMode, setOutputMode] = useState<OutputMode>('package');
  const [codeFormatId, setCodeFormatId] = useState<string>('html-page');
  const [codeGroup, setCodeGroup] = useState<'all' | CodeFormatGroup>('all');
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

  const generatedCodeResult = useMemo(() => {
    if (outputMode !== 'code' || !activePackage || !lastOriginalBytes) return null;
    return runCodeGenerator(codeFormatId, {
      name: activePackage.header.filename,
      mime: activePackage.header.mimeType,
      bytes: lastOriginalBytes,
    });
  }, [outputMode, activePackage, lastOriginalBytes, codeFormatId]);

  const videoSourceWarning = useMemo(() => {
    if (!activePackage || !lastOriginalBytes || activePackage.header.category !== 'video') return null;
    const forensics = inspectMediaBytes(lastOriginalBytes, activePackage.header.mimeType);
    return forensics.diagnosis || null;
  }, [activePackage, lastOriginalBytes]);

  const displayedText = useMemo(() => {
    if (!activePackage) return '';
    if (outputMode === 'package') return serializePackage(activePackage, activeFormat);
    if (outputMode === 'code') return generatedCodeResult?.code || '';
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
  }, [activePackage, activeFormat, outputMode, generatedCodeResult, lastOriginalBytes, isSvgFile, svgStyle]);

  const viewerFormat: OutputFormat = useMemo(() => {
    if (outputMode === 'package') return activeFormat;
    if (outputMode === 'code') {
      const spec = getCodeGenerator(codeFormatId);
      if (spec?.ext === 'json') return 'json';
      if (spec?.ext === 'yaml') return 'yaml';
      if (spec?.ext === 'md') return 'markdown';
      return 'txt';
    }
    if (outputMode === 'svg-wrapper') return 'markdown';
    if (outputMode === 'native-text' && activePackage) {
      const ext = activePackage.header.extension.toLowerCase();
      if (ext === 'json') return 'json';
      if (ext === 'yaml' || ext === 'yml') return 'yaml';
      if (ext === 'md') return 'markdown';
    }
    return 'txt';
  }, [outputMode, activeFormat, activePackage, codeFormatId]);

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
        const preview = JSON.stringify(result.pkg.header);
        setLastOriginalBytes(result.originalBytes);
        setOutputMode('package');
        setSvgStyle('original');
        if (result.aiWarning) setAiWarning(result.aiWarning);
        onPackageCreated(result.pkg, preview, activeFormat, result.originalBytes);
        setInspectorView('preview');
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
        onPackageCreated(result.pkg, JSON.stringify(result.pkg.header), activeFormat, result.originalBytes);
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

  const isHugeOutput = displayedText.length > 2_000_000;

  const handleCopy = async () => {
    if (!displayedText) return;
    if (displayedText.length > 5_000_000) {
      onNotify(
        `Output is ${formatBytes(displayedText.length)} — too large for most clipboards (may freeze or cut off). Use Download and Upload / ZIP in Restore instead.`,
        { tone: 'warning' },
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(displayedText);
      setCopied(true);
      if (isHugeOutput) {
        onNotify(
          `Copied ${formatBytes(displayedText.length)}. Note: some apps/clipboards cut off text over 128 KB — Download is safer for large files.`,
          { tone: 'warning' },
        );
      } else {
        onNotify('Copied output to clipboard', { tone: 'success' });
      }
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Clipboard copy failed on this device for such a large text. Use Download instead.', { tone: 'warning' });
    }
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
    if (outputMode === 'code') {
      const spec = getCodeGenerator(codeFormatId);
      const ext = spec?.ext || 'txt';
      downloadBlob(displayedText, `${activePackage.header.filename}.${ext}`, spec?.mime || 'text/plain;charset=utf-8');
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
          className={`relative rounded-[8px] border-2 border-dashed transition-all p-8 sm:p-10 text-center ${
            dragActive
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] scale-[1.005]'
              : 'border-[var(--border-strong)] bg-[var(--surface)] hover:border-[var(--accent)] dark:hover:border-[var(--accent)]/70'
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

          <div className="mx-auto mb-4 w-14 h-14 rounded-[8px] bg-[var(--surface-2)] flex items-center justify-center">
            {stagedFiles.length > 0 ? (
              <FileBadgeIcon category={detectCategory(stagedFiles[0].name, stagedFiles[0].type)} size="lg" />
            ) : (
              <Upload className="w-6 h-6 text-[var(--accent-text)]" aria-hidden="true" />
            )}
          </div>

          {stagedFiles.length === 0 ? (
            <>
              <h2 className="font-display text-2xl sm:text-[28px] font-semibold text-[var(--text)]">
                Drop any file to archive as text
              </h2>
              <p className="mt-2 text-sm text-[var(--text-muted)] max-w-xl mx-auto leading-relaxed">
                Every extension accepted — images, SVG, video, audio, PDFs, Office files, code, ZIP archives, or custom binaries.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="tv-btn-primary text-sm px-5 py-2.5 whitespace-nowrap"
                >
                  Select Any File
                </button>
                {activePackage && (
                  <button
                    type="button"
                    onClick={handleClearAll}
                    aria-label="Clear all files and output"
                    className="tv-btn-secondary text-sm px-4 py-2.5 whitespace-nowrap"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                    Clear All
                  </button>
                )}
              </div>
              <div className="mt-6 pt-5 border-t border-[var(--border)]">
                <p className="text-xs text-[var(--text-subtle)] mb-2.5">Or load a built-in specimen</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {SAMPLE_SPECS.map((spec) => (
                    <button
                      key={spec.id}
                      type="button"
                      onClick={() => handleLoadSample(spec.id)}
                      className="tv-btn-secondary text-xs whitespace-nowrap"
                    >
                      {spec.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="max-w-2xl mx-auto">
              <h2 className="font-display text-2xl font-semibold text-[var(--text)]">
                {stagedFiles.length === 1 ? stagedFiles[0].name : `${stagedFiles.length} files staged`}
              </h2>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--text-subtle)] font-mono-data">
                {stagedFiles.length === 1 && (
                  <>
                    <span className="px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]">
                      .{stagedFiles[0].name.includes('.') ? stagedFiles[0].name.split('.').pop()!.toLowerCase() : 'bin'} · {getFormatTypeLabel(stagedFiles[0].name, detectCategory(stagedFiles[0].name, stagedFiles[0].type))}
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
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
                  className="tv-btn-primary text-sm px-5 py-2.5 disabled:opacity-60 whitespace-nowrap"
                >
                  {isProcessing ? 'Converting…' : stagedFiles.length > 1 ? `Convert ${stagedFiles.length} Files` : 'Convert to Text'}
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => fileInputRef.current?.click()}
                  className="tv-btn-secondary text-sm px-4 py-2.5 whitespace-nowrap"
                >
                  Change File
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={handleClearAll}
                  aria-label="Clear all staged files and output"
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-[6px] text-sm font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)] whitespace-nowrap"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                  Clear All
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Aligned Options Row */}
        <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 grid grid-cols-1 md:grid-cols-4 gap-5 items-start">
          <div>
            <label htmlFor="tv-compression" className="block text-xs font-medium text-[var(--text-subtle)] mb-1.5">
              Compression
            </label>
            <select
              id="tv-compression"
              value={compression}
              onChange={(e) => setCompression(e.target.value as 'gzip' | 'none')}
              className="w-full h-9 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3 text-xs font-medium text-[var(--text)]"
            >
              <option value="gzip">gzip (smaller output)</option>
              <option value="none">None (raw Base64)</option>
            </select>
          </div>
          <div>
            <label htmlFor="tv-chunk-size" className="block text-xs font-medium text-[var(--text-subtle)] mb-1.5">
              Chunk Size
            </label>
            <select
              id="tv-chunk-size"
              value={chunkSize}
              onChange={(e) => setChunkSize(Number(e.target.value))}
              className="w-full h-9 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3 text-xs font-medium text-[var(--text)]"
            >
              <option value={32768}>32 KB (chat/email safe)</option>
              <option value={65536}>64 KB (balanced default)</option>
              <option value={131072}>128 KB (fewer chunks)</option>
            </select>
          </div>
          <div>
            <span className="block text-xs font-medium text-[var(--text-subtle)] mb-1.5">Security</span>
            <label className="h-9 inline-flex items-center gap-2 text-xs font-medium text-[var(--text)] cursor-pointer">
              <input
                type="checkbox"
                checked={encryptEnabled}
                onChange={(e) => setEncryptEnabled(e.target.checked)}
                className="rounded border-[var(--border-strong)] accent-[var(--accent)]"
              />
              <Lock className="w-3.5 h-3.5 text-[var(--text-subtle)]" aria-hidden="true" />
              AES-256 Encryption
            </label>
            {encryptEnabled && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 4 chars)"
                aria-label="Archive encryption password"
                className="mt-1.5 tv-input text-xs"
              />
            )}
          </div>
          <div>
            <span className="block text-xs font-medium text-[var(--text-subtle)] mb-1.5">Privacy</span>
            <label className="h-9 inline-flex items-center gap-2 text-xs font-medium text-[var(--text)] cursor-pointer">
              <input
                type="checkbox"
                checked={aiEnabled}
                onChange={(e) => setAiEnabled(e.target.checked)}
                className="rounded border-[var(--border-strong)] accent-[var(--accent)]"
              />
              <Cloud className="w-3.5 h-3.5 text-[var(--text-subtle)]" aria-hidden="true" />
              Opt-in Cloud AI Layer B
            </label>
            <p className="text-[11px] text-[var(--text-subtle)] leading-snug">
              {aiAvailable ? 'Off by default. Sends file for OCR/scene/transcript.' : 'Local only (enable opt-in AI in Settings).'}
            </p>
          </div>
        </div>

        <AnimatePresence>
          {isProcessing && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="rounded-[8px] border border-[var(--border)] bg-[var(--accent-soft)] p-4"
            >
              <div className="flex items-center justify-between gap-4 text-xs mb-2">
                <span className="font-medium text-[var(--text)]">{stage}</span>
                <div className="flex items-center gap-3">
                  <span className="font-mono-data text-[var(--accent-text)]">{progress}%</span>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex items-center gap-1 text-[var(--danger)] hover:underline font-medium"
                  >
                    <StopCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Cancel
                  </button>
                </div>
              </div>
              <div className="h-2 rounded-full bg-[var(--surface-3)] overflow-hidden">
                <div className="h-full bg-[var(--accent)] transition-all duration-150" style={{ width: `${Math.max(3, progress)}%` }} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {batchJobs.length > 0 && (
          <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
              <h3 className="text-sm font-semibold text-[var(--text)]">Batch Queue</h3>
              <button
                type="button"
                disabled={!batchJobs.some((j) => j.status === 'done')}
                onClick={handleDownloadBatchBundle}
                className="text-xs font-medium text-[var(--accent-text)] hover:underline disabled:opacity-40"
              >
                Download All as Bundle
              </button>
            </div>
            <div className="divide-y divide-[var(--border)]">
              {batchJobs.map((job) => (
                <div key={job.id} className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileBadgeIcon category={job.category} size="sm" />
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text)] truncate">{job.filename}</div>
                      <div className="text-[var(--text-subtle)] font-mono-data">{formatBytes(job.sizeBytes)} · {job.stage}</div>
                    </div>
                  </div>
                  <span className="font-mono-data shrink-0 text-[var(--text-muted)]">
                    {job.status === 'done' ? 'Verified' : job.status === 'processing' ? `${job.progress}%` : job.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger)]">
            {error}
          </div>
        )}
        {aiWarning && (
          <div className="rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-4 py-3 text-xs text-[var(--warn)]">
            {aiWarning}
          </div>
        )}
      </section>

      {activePackage && (
        <motion.section
          ref={outputRef}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="scroll-mt-20 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[var(--border)]">
            <div className="flex items-start gap-3.5 min-w-0">
              <FileBadgeIcon category={activePackage.header.category} size="md" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="font-display text-xl font-semibold text-[var(--text)] truncate">
                    {activePackage.header.filename}
                  </h3>
                  <span className="px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--accent-soft)] text-[10px] font-mono-data font-medium text-[var(--accent-text)]">
                    .{activePackage.header.extension || 'bin'} · {getFormatTypeLabel(activePackage.header.extension || activePackage.header.filename, activePackage.header.category)}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--success)]">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    SHA-256 Sealed
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[var(--text-subtle)] font-mono-data break-all">
                  {formatBytes(activePackage.header.sizeBytes)} → {formatBytes(displayedText.length)} output
                  {' · '}{activePackage.header.chunkCount} chunk{activePackage.header.chunkCount === 1 ? '' : 's'}
                  {' · '}{activePackage.header.sha256.slice(0, 12)}…
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canUndo && (
                <button type="button" onClick={onUndoPackage} className="tv-btn-secondary text-xs">
                  <Undo2 className="w-3.5 h-3.5" aria-hidden="true" /> Undo
                </button>
              )}
              <button type="button" onClick={handleCopy} className="tv-btn-secondary text-xs">
                {copied ? <Check className="w-3.5 h-3.5 text-[var(--success)]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button type="button" onClick={() => setQrOpen(true)} className="tv-btn-secondary text-xs">
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" /> QR / Share
              </button>
              <button type="button" onClick={handleDownload} className="tv-btn-secondary text-xs">
                <Download className="w-3.5 h-3.5" aria-hidden="true" /> Download
              </button>
              <button
                type="button"
                onClick={() => {
                  const useDirectPkg = outputMode === 'package' && (activePackage.header.sizeBytes > 500_000 || displayedText.length > 500_000);
                  onSendToRestore(
                    useDirectPkg
                      ? { text: '', pkg: activePackage, packageFormat: activeFormat }
                      : { text: displayedText },
                    lastOriginalBytes,
                    activePackage.header.filename,
                  );
                }}
                className="tv-btn-primary text-xs"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Verify & Restore
              </button>
            </div>
          </div>

          {videoSourceWarning && (
            <div className="rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3.5 py-2.5 text-xs text-[var(--warn)]">
              <strong>Video playback note:</strong> {videoSourceWarning}
            </div>
          )}

          {isHugeOutput && (
            <div className="rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3.5 py-2.5 text-xs text-[var(--warn)]">
              Large output ({formatBytes(displayedText.length)}). Use <strong>Verify &amp; Restore</strong> directly or <strong>Download</strong> the archive file and open it via <strong>Upload / ZIP</strong> in Restore — copying multi-MB text through a mobile clipboard can crash the browser or cut off the file.
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-[var(--surface-2)] border border-[var(--border)] rounded-[6px]">
              {([
                ['preview', 'Preview'],
                ['text', 'Text Output'],
                ['layerB', 'Layer B: Content'],
                ['chunks', 'Layer A: Chunks'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setInspectorView(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-[4px] whitespace-nowrap ${
                    inspectorView === key
                      ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {inspectorView === 'text' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-[var(--surface-2)] border border-[var(--border)] rounded-[6px] overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setOutputMode('package')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-[4px] whitespace-nowrap ${outputMode === 'package' ? 'bg-[var(--surface)] text-[var(--accent-text)] border border-[var(--border)]' : 'text-[var(--text-muted)]'}`}
                  >
                    Package
                  </button>
                  {lastOriginalBytes && (
                    <button
                      type="button"
                      onClick={() => setOutputMode('code')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-[4px] whitespace-nowrap ${outputMode === 'code' ? 'bg-[var(--surface)] text-[var(--accent-text)] border border-[var(--border)]' : 'text-[var(--text-muted)]'}`}
                    >
                      Code ({CODE_GENERATORS.length} formats)
                    </button>
                  )}
                  {isTextFile && lastOriginalBytes && (
                    <button
                      type="button"
                      onClick={() => setOutputMode('native-text')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-[4px] whitespace-nowrap ${outputMode === 'native-text' ? 'bg-[var(--surface)] text-[var(--accent-text)] border border-[var(--border)]' : 'text-[var(--text-muted)]'}`}
                    >
                      Native Text
                    </button>
                  )}
                  {lastOriginalBytes && (
                    <>
                      <button
                        type="button"
                        onClick={() => setOutputMode('data-url')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-[4px] whitespace-nowrap ${outputMode === 'data-url' ? 'bg-[var(--surface)] text-[var(--accent-text)] border border-[var(--border)]' : 'text-[var(--text-muted)]'}`}
                      >
                        Data URL
                      </button>
                      <button
                        type="button"
                        onClick={() => setOutputMode('raw-base64')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-[4px] whitespace-nowrap ${outputMode === 'raw-base64' ? 'bg-[var(--surface)] text-[var(--accent-text)] border border-[var(--border)]' : 'text-[var(--text-muted)]'}`}
                      >
                        Raw Base64
                      </button>
                    </>
                  )}
                  {isImageFile && !isSvgFile && (
                    <button
                      type="button"
                      onClick={() => setOutputMode('svg-wrapper')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-[4px] whitespace-nowrap ${outputMode === 'svg-wrapper' ? 'bg-[var(--surface)] text-[var(--accent-text)] border border-[var(--border)]' : 'text-[var(--text-muted)]'}`}
                    >
                      SVG Wrapper
                    </button>
                  )}
                </div>

                {outputMode === 'package' && (
                  <div className="flex items-center gap-1 p-1 bg-[var(--surface-2)] border border-[var(--border)] rounded-[6px]">
                    {(['json', 'yaml', 'markdown', 'txt'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => onFormatChange(fmt)}
                        className={`px-2 py-1 text-xs font-mono-data uppercase font-medium rounded-[4px] ${
                          activeFormat === fmt
                            ? 'bg-[var(--surface)] text-[var(--accent-text)] border border-[var(--border)]'
                            : 'text-[var(--text-muted)]'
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
                    className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--text)]"
                  >
                    <option value="original">Original SVG</option>
                    <option value="pretty">Pretty-printed</option>
                    <option value="minified">Minified</option>
                  </select>
                )}
              </div>
            )}
          </div>

          {inspectorView === 'text' && outputMode === 'code' && (
            <div className="tv-surface-subtle p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(['all', 'web', 'language', 'data', 'shell', 'raw'] as const).map((grp) => (
                    <button
                      key={grp}
                      type="button"
                      onClick={() => {
                        setCodeGroup(grp);
                        if (grp !== 'all' && getCodeGenerator(codeFormatId)?.group !== grp) {
                          const first = CODE_GENERATORS.find((g) => g.group === grp);
                          if (first) setCodeFormatId(first.id);
                        }
                      }}
                      className={`px-2 py-1 rounded-[5px] border text-[11px] font-medium transition-colors ${
                        codeGroup === grp
                          ? 'border-[var(--accent)] bg-[var(--surface)] text-[var(--accent-text)]'
                          : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {grp === 'all' ? 'All' : CODE_GROUP_LABELS[grp]}
                    </button>
                  ))}
                </div>
                <select
                  aria-label="Select code export format"
                  value={codeFormatId}
                  onChange={(e) => setCodeFormatId(e.target.value)}
                  className="rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text)]"
                >
                  {CODE_GENERATORS.filter((g) => codeGroup === 'all' || g.group === codeGroup).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label} (.{g.ext} · {getFormatTypeLabel(g.ext)})
                    </option>
                  ))}
                </select>
              </div>
              {generatedCodeResult?.spec && (
                <p className="text-[11px] text-[var(--text-muted)]">
                  <strong className="text-[var(--text)]">{generatedCodeResult.spec.label}:</strong>{' '}
                  {generatedCodeResult.spec.description}{' '}
                  <span className="font-mono-data text-[var(--text-subtle)]">
                    (.{generatedCodeResult.spec.ext} · {getFormatTypeLabel(generatedCodeResult.spec.ext)})
                  </span>
                </p>
              )}
              {generatedCodeResult?.error && (
                <p className="text-xs text-[var(--warn)]">{generatedCodeResult.error}</p>
              )}
            </div>
          )}

          {inspectorView === 'preview' && (
            lastOriginalBytes ? (
              <FilePreview
                bytes={lastOriginalBytes}
                filename={activePackage.header.filename}
                mimeType={activePackage.header.mimeType}
                category={activePackage.header.category}
                onNotify={(text) => onNotify(text, { tone: 'neutral' })}
              />
            ) : (
              <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-6 text-center text-xs text-[var(--text-muted)]">
                Re-upload the file or click <strong>Verify &amp; Restore</strong> to load a live preview of this archived package.
              </div>
            )
          )}

          {inspectorView === 'text' && <VirtualizedTextViewer text={displayedText} format={viewerFormat} height={420} />}
          {inspectorView === 'layerB' && <LayerBInspector layerB={activePackage.layerB} />}
          {inspectorView === 'chunks' && (
            <div className="overflow-x-auto border border-[var(--border)] rounded-[6px]">
              {activePackage.layerA?.encryption ? (
                <div className="p-5 text-sm text-[var(--text)] bg-[var(--accent-soft)]">
                  <strong>Chunks Encrypted with AES-256-GCM</strong> — derived via PBKDF2-SHA256 (
                  {activePackage.layerA.encryption.iterations.toLocaleString()} iterations).
                </div>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]">
                      <th className="px-3 py-2 font-semibold">Chunk</th>
                      <th className="px-3 py-2 font-semibold text-right">Length</th>
                      <th className="px-3 py-2 font-semibold">SHA-256 Checksum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activePackage.layerA?.chunks || []).map((chunk) => (
                      <tr key={chunk.index} className="border-b last:border-b-0 border-[var(--border)]">
                        <td className="px-3 py-2 font-mono-data">#{chunk.index}</td>
                        <td className="px-3 py-2 font-mono-data text-right">{chunk.length.toLocaleString()} chars</td>
                        <td className="px-3 py-2 font-mono-data text-[var(--text-subtle)] break-all">{chunk.sha256}</td>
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
            serializedText={qrOpen ? displayedText : ''}
            pkg={qrOpen && outputMode === 'package' ? activePackage : null}
          />
        </motion.section>
      )}
    </div>
  );
}
