import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, Wrench, ZoomIn, ZoomOut } from 'lucide-react';
import { createTrackedObjectUrl, downloadFile, revokeTrackedObjectUrl } from '../core/browser';
import { bytesToBase64 } from '../core/bytes';
import { formatBytes } from '../core/codec';
import type { IntegrityResult } from '../core/integrity';
import { inspectMediaBytes } from '../core/mediaForensics';
import { extractAnnexBFromMdat, rebuildMp4WithReference } from '../core/mp4Repair';
import type { GenerationBrief } from '../core/videoBrief';
import type { VideoScriptInfo } from '../core/videoScript';
import type { FileCategory } from '../types/vault';
import { CopyButton } from './CopyButton';
import { ErrorBoundary } from './ErrorBoundary';
import { CodePreview } from './preview/CodePreview';
import { DataTreePreview } from './preview/DataTreePreview';
import { MarkdownPreview } from './preview/MarkdownPreview';
import { SandboxPreview } from './preview/SandboxPreview';
import { SortableTablePreview } from './preview/SortableTablePreview';
import { StoryboardPreview } from './preview/StoryboardPreview';
import { VideoScriptPreview } from './preview/VideoScriptPreview';

export type PreviewMode = 'preview' | 'code' | 'split';

type PreviewKind =
  | 'storyboard'
  | 'video-script'
  | 'sandbox-html'
  | 'sandbox-svg'
  | 'markdown'
  | 'table'
  | 'tree-json'
  | 'tree-yaml'
  | 'tree-xml'
  | 'code'
  | 'image'
  | 'audio'
  | 'video'
  | 'pdf'
  | 'binary';

/** Central preview registry keyed by MIME type and file extension. */
export function resolvePreviewKind(
  mimeType: string,
  filename: string,
  category: FileCategory,
  brief?: GenerationBrief,
  videoScript?: VideoScriptInfo,
): PreviewKind {
  if (brief) return 'storyboard';
  if (videoScript) return 'video-script';
  const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
  const mime = (mimeType || '').toLowerCase();

  if (mime === 'text/html' || ext === 'html' || ext === 'htm') return 'sandbox-html';
  if (mime === 'image/svg+xml' || ext === 'svg') return 'sandbox-svg';
  if (mime === 'text/markdown' || ext === 'md' || ext === 'markdown') return 'markdown';
  if (category === 'xlsx' || ['csv', 'tsv', 'xlsx', 'xls', 'ods'].includes(ext) || mime === 'text/csv') return 'table';
  if (mime === 'application/json' || ext === 'json') return 'tree-json';
  if (['application/yaml', 'text/yaml', 'application/x-yaml'].includes(mime) || ['yaml', 'yml'].includes(ext)) return 'tree-yaml';
  if (['application/xml', 'text/xml'].includes(mime) || ext === 'xml') return 'tree-xml';
  if (mime.startsWith('image/') || category === 'image') return 'image';
  if (mime.startsWith('audio/') || category === 'audio') return 'audio';
  if (mime.startsWith('video/') || category === 'video') return 'video';
  if (mime === 'application/pdf' || ext === 'pdf' || category === 'pdf') return 'pdf';
  if (mime.startsWith('text/') || category === 'text') return 'code';
  return 'binary';
}

const TEXT_KINDS: Set<PreviewKind> = new Set([
  'storyboard',
  'video-script',
  'sandbox-html',
  'sandbox-svg',
  'markdown',
  'table',
  'tree-json',
  'tree-yaml',
  'tree-xml',
  'code',
]);

export interface FilePreviewProps {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  category: FileCategory;
  compareOriginalBytes?: Uint8Array;
  brief?: GenerationBrief;
  videoScript?: VideoScriptInfo;
  integrity?: IntegrityResult;
  aiAvailable?: boolean;
  sandboxNoticeDismissed?: boolean;
  onDismissSandboxNotice?: () => void;
  onNotify?: (text: string) => void;
  onBytesChange?: (nextBytes: Uint8Array) => void;
}

function PreviewBody({
  bytes,
  filename,
  mimeType,
  category,
  compareOriginalBytes,
  brief,
  videoScript,
  integrity,
  aiAvailable = false,
  sandboxNoticeDismissed = false,
  onDismissSandboxNotice = () => {},
  onNotify,
  onBytesChange,
}: FilePreviewProps) {
  const kind = useMemo(
    () => resolvePreviewKind(mimeType, filename, category, brief, videoScript),
    [mimeType, filename, category, brief, videoScript],
  );
  const isTextLike = TEXT_KINDS.has(kind);

  const [mode, setMode] = useState<PreviewMode>('preview');
  const [objectUrl, setObjectUrl] = useState('');
  const [origUrl, setOrigUrl] = useState('');
  const [zoom, setZoom] = useState(1);
  const [videoError, setVideoError] = useState(false);
  const refVideoInputRef = useRef<HTMLInputElement>(null);
  const [repairFps, setRepairFps] = useState<string>('auto');
  const [repairMessage, setRepairMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [repairing, setRepairing] = useState(false);

  useEffect(() => {
    setMode('preview');
    setZoom(1);
    setVideoError(false);
    setRepairMessage(null);
  }, [filename, kind, bytes]);

  useEffect(() => {
    if (isTextLike && kind !== 'table') {
      setObjectUrl('');
      return;
    }
    const url = createTrackedObjectUrl(bytes, mimeType);
    setObjectUrl(url);
    return () => revokeTrackedObjectUrl(url, 400);
  }, [bytes, mimeType, isTextLike, kind]);

  useEffect(() => {
    if (!compareOriginalBytes) {
      setOrigUrl('');
      return;
    }
    const url = createTrackedObjectUrl(compareOriginalBytes, mimeType);
    setOrigUrl(url);
    return () => revokeTrackedObjectUrl(url, 400);
  }, [compareOriginalBytes, mimeType]);

  const textSource = useMemo(() => {
    if (!isTextLike && bytes.length > 64_000) return '';
    if (!isTextLike) return '';
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }, [bytes, isTextLike]);

  const videoForensics = useMemo(() => {
    if (kind !== 'video') return null;
    return inspectMediaBytes(bytes, mimeType);
  }, [kind, bytes, mimeType]);

  const renderPrimaryPreview = () => {
    switch (kind) {
      case 'storyboard':
        return brief ? (
          <ErrorBoundary>
            <StoryboardPreview brief={brief} aiAvailable={aiAvailable} onNotify={onNotify} />
          </ErrorBoundary>
        ) : null;
      case 'video-script':
        return videoScript ? (
          <ErrorBoundary>
            <VideoScriptPreview script={videoScript} onNotify={onNotify} />
          </ErrorBoundary>
        ) : null;
      case 'sandbox-html':
        return (
          <ErrorBoundary>
            <SandboxPreview
              code={textSource}
              isSvg={false}
              filename={filename}
              noticeDismissed={sandboxNoticeDismissed}
              onDismissNotice={onDismissSandboxNotice}
              onNotify={onNotify}
              onCodeChange={onBytesChange ? (next) => onBytesChange(new TextEncoder().encode(next)) : undefined}
            />
          </ErrorBoundary>
        );
      case 'sandbox-svg':
        return (
          <ErrorBoundary>
            <SandboxPreview
              code={textSource}
              isSvg
              filename={filename}
              noticeDismissed={sandboxNoticeDismissed}
              onDismissNotice={onDismissSandboxNotice}
              onNotify={onNotify}
              onCodeChange={onBytesChange ? (next) => onBytesChange(new TextEncoder().encode(next)) : undefined}
            />
          </ErrorBoundary>
        );
      case 'markdown':
        return (
          <ErrorBoundary>
            <MarkdownPreview text={textSource} />
          </ErrorBoundary>
        );
      case 'table':
        return (
          <ErrorBoundary>
            <SortableTablePreview bytes={bytes} />
          </ErrorBoundary>
        );
      case 'tree-json':
        return (
          <ErrorBoundary>
            <DataTreePreview text={textSource} format="json" onNotify={onNotify} />
          </ErrorBoundary>
        );
      case 'tree-yaml':
        return (
          <ErrorBoundary>
            <DataTreePreview text={textSource} format="yaml" onNotify={onNotify} />
          </ErrorBoundary>
        );
      case 'tree-xml':
        return (
          <ErrorBoundary>
            <DataTreePreview text={textSource} format="xml" onNotify={onNotify} />
          </ErrorBoundary>
        );
      case 'code':
        return (
          <ErrorBoundary>
            <CodePreview code={textSource} onNotify={onNotify} />
          </ErrorBoundary>
        );
      case 'image':
        return objectUrl ? (
          <div className="space-y-3">
            <div className="flex items-center justify-end gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out"
                className="tv-btn-secondary p-1"
              >
                <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="tv-btn-secondary px-2 py-0.5 text-[11px] font-mono-data"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in"
                className="tv-btn-secondary p-1"
              >
                <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className={`grid gap-3 ${origUrl ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
              {origUrl && (
                <figure className="space-y-1">
                  <figcaption className="text-[11px] text-[var(--text-muted)]">Original</figcaption>
                  <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3 flex items-center justify-center min-h-[180px] overflow-auto">
                    <img src={origUrl} alt="Original file" className="max-h-72 object-contain" />
                  </div>
                </figure>
              )}
              <figure className="space-y-1">
                {origUrl && (
                  <figcaption className="text-[11px] text-[var(--success)] font-medium">Restored (identical bytes)</figcaption>
                )}
                <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3 flex items-center justify-center min-h-[200px] overflow-auto">
                  <img
                    src={objectUrl}
                    alt={`Preview of ${filename}`}
                    style={{ transform: `scale(${zoom})`, transformOrigin: 'center' }}
                    className="max-h-80 object-contain transition-transform duration-150"
                  />
                </div>
              </figure>
            </div>
          </div>
        ) : null;
      case 'audio':
        return objectUrl ? (
          <div className="p-4 rounded-[6px] border border-[var(--border)] bg-[var(--surface)]">
            <audio controls src={objectUrl} className="w-full" />
          </div>
        ) : null;
      case 'video':
        return objectUrl ? (
          <div className="space-y-2.5">
            <video
              controls
              playsInline
              preload="metadata"
              src={objectUrl}
              onError={() => setVideoError(true)}
              onLoadedData={() => setVideoError(false)}
              className="w-full max-h-96 rounded-[6px] border border-[var(--border)] bg-[#0e0f11]"
            />
            {(videoError || (videoForensics && (videoForensics.truncated || !videoForensics.hasMoov && videoForensics.container === 'mp4'))) && (
              <div className="p-3 rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] text-xs text-[var(--warn)] space-y-1.5">
                <div className="font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {videoForensics?.diagnosis
                      ? 'Video playback issue detected'
                      : 'Your browser could not decode this video inline'}
                  </span>
                </div>
                <p className="text-[var(--text)] leading-relaxed">
                  {videoForensics?.diagnosis ||
                    'It may be truncated or use a codec not supported by this browser. Download the restored file and play it locally (e.g. VLC).'}
                </p>
                {videoForensics && videoForensics.warnings.length > 0 && (
                  <ul className="list-disc list-inside text-[11px] text-[var(--text-muted)] space-y-0.5">
                    {videoForensics.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {videoForensics && videoForensics.container !== 'unknown' && (
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="p-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)]">
                  <dt className="text-[10px] uppercase tracking-wide text-[var(--text-subtle)]">Container</dt>
                  <dd className="font-mono-data text-[var(--text)] mt-0.5">{videoForensics.brandLabel || videoForensics.container.toUpperCase()}</dd>
                </div>
                <div className="p-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)]">
                  <dt className="text-[10px] uppercase tracking-wide text-[var(--text-subtle)]">Video codec</dt>
                  <dd className="font-mono-data text-[var(--text)] mt-0.5">{videoForensics.videoCodec || '—'}</dd>
                </div>
                <div className="p-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)]">
                  <dt className="text-[10px] uppercase tracking-wide text-[var(--text-subtle)]">Audio codec</dt>
                  <dd className="font-mono-data text-[var(--text)] mt-0.5">{videoForensics.audioCodec || '—'}</dd>
                </div>
                <div className="p-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)]">
                  <dt className="text-[10px] uppercase tracking-wide text-[var(--text-subtle)]">Index (moov)</dt>
                  <dd className={`font-mono-data mt-0.5 ${videoForensics.hasMoov ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                    {videoForensics.container === 'mp4'
                      ? videoForensics.hasMoov
                        ? videoForensics.fastStart ? 'Present (fast-start)' : 'Present'
                        : 'Missing'
                      : 'N/A'}
                  </dd>
                </div>
                {(videoForensics.resolution || videoForensics.durationSeconds || videoForensics.rawStream) && (
                  <div className="p-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] col-span-2 sm:col-span-4 flex flex-wrap gap-x-4 gap-y-1 font-mono-data text-[var(--text-muted)]">
                    {videoForensics.resolution && (
                      <span>Resolution: {videoForensics.resolution.width}×{videoForensics.resolution.height}</span>
                    )}
                    {videoForensics.durationSeconds !== undefined && (
                      <span>Duration: {videoForensics.durationSeconds}s</span>
                    )}
                    {videoForensics.rawStream?.isLengthPrefixed && (
                      <span>
                        Raw stream: {videoForensics.rawStream.percentValid}% intact · {videoForensics.rawStream.estimatedFrames.toLocaleString()} frames · {videoForensics.rawStream.keyframeCount} keyframes
                        {videoForensics.rawStream.gopEstimate ? ` · GOP ${videoForensics.rawStream.gopEstimate}` : ''}
                      </span>
                    )}
                    {videoForensics.atoms.length > 0 && (
                      <span>Atoms: {videoForensics.atoms.slice(0, 8).map((a) => `${a.type}${a.truncated ? '!' : ''}`).join(' → ')}</span>
                    )}
                  </div>
                )}
              </dl>
            )}
            {videoForensics && videoForensics.container === 'mp4' && !videoForensics.hasMoov && videoForensics.hasMdat && (
              <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text)]">
                    <Wrench className="w-3.5 h-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                    Recover missing “moov” index (client-side)
                  </span>
                  <span className="font-mono-data text-[10px] text-[var(--text-subtle)]">
                    {videoForensics.rawStream?.isLengthPrefixed
                      ? `${videoForensics.rawStream.codec.toUpperCase()} · ${videoForensics.rawStream.totalNals.toLocaleString()} NALs`
                      : 'mdat present'}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                  To rebuild a playable MP4 without re-encoding, pick a short healthy MP4 recorded by the <strong>same phone/camera app</strong> (it supplies the missing VPS/SPS/PPS headers). Nothing leaves your browser.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={refVideoInputRef}
                    type="file"
                    accept="video/mp4,video/quicktime,.mp4,.mov,.m4v"
                    className="sr-only"
                    onChange={(e) => {
                      const refFile = e.target.files?.[0];
                      e.target.value = '';
                      if (!refFile) return;
                      setRepairing(true);
                      setRepairMessage(null);
                      void refFile.arrayBuffer().then((buf) => {
                        const refBytes = new Uint8Array(buf);
                        const fpsVal = repairFps === 'auto' ? undefined : Number(repairFps);
                        const res = rebuildMp4WithReference(bytes, refBytes, fpsVal);
                        if ('error' in res) {
                          setRepairMessage({ tone: 'err', text: res.error });
                        } else {
                          const stem = filename.replace(/\.[^.]+$/, '');
                          const outName = `${stem}.repaired.mp4`;
                          downloadFile(res.bytes, outName, 'video/mp4');
                          onBytesChange?.(res.bytes);
                          setRepairMessage({
                            tone: 'ok',
                            text: `Rebuilt ${outName} (${formatBytes(res.bytes.length)} · ${res.frames} ${res.codec.toUpperCase()} frames, ${res.keyframes} keyframes, ~${res.durationSeconds}s). Downloaded and loaded into preview.`,
                          });
                          onNotify?.(`Rebuilt ${outName}`);
                        }
                      }).catch(() => {
                        setRepairMessage({ tone: 'err', text: 'Could not read the reference video file.' });
                      }).finally(() => {
                        setRepairing(false);
                      });
                    }}
                  />
                  <button
                    type="button"
                    disabled={repairing}
                    onClick={() => refVideoInputRef.current?.click()}
                    className="tv-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-50"
                  >
                    <Wrench className="w-3 h-3" aria-hidden="true" />
                    {repairing ? 'Rebuilding…' : 'Rebuild MP4 with reference video'}
                  </button>
                  <select
                    aria-label="Target frame rate for rebuilt MP4"
                    value={repairFps}
                    onChange={(e) => setRepairFps(e.target.value)}
                    className="tv-input px-2 py-1 text-[11px]"
                  >
                    <option value="auto">FPS: from reference</option>
                    <option value="24">24 fps</option>
                    <option value="30">30 fps</option>
                    <option value="60">60 fps</option>
                  </select>
                  {videoForensics.rawStream?.isLengthPrefixed && (
                    <button
                      type="button"
                      onClick={() => {
                        const extRes = extractAnnexBFromMdat(bytes, {
                          codec: videoForensics.rawStream!.codec === 'h264' ? 'h264' : 'hevc',
                        });
                        if (!extRes) {
                          setRepairMessage({ tone: 'err', text: 'Could not extract raw Annex-B stream from mdat.' });
                          return;
                        }
                        const stem = filename.replace(/\.[^.]+$/, '');
                        const outName = `${stem}.${extRes.extension}`;
                        downloadFile(extRes.bytes, outName, 'application/octet-stream');
                        onNotify?.(`Exported raw ${outName} (${extRes.nalCount.toLocaleString()} NAL units)`);
                      }}
                      className="tv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      Export raw .{videoForensics.rawStream.codec === 'hevc' ? 'h265' : 'h264'}
                    </button>
                  )}
                </div>
                {repairMessage && (
                  <p className={`text-[11px] ${repairMessage.tone === 'ok' ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                    {repairMessage.text}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border)]">
                  <code className="font-mono-data text-[10px] text-[var(--text-muted)] break-all">
                    untrunc reference.mp4 &quot;{filename}&quot;
                  </code>
                  <CopyButton
                    value={`untrunc reference.mp4 "${filename}"`}
                    label="Copy CLI"
                    variant="subtle"
                    onCopied={onNotify}
                  />
                </div>
              </div>
            )}
          </div>
        ) : null;
      case 'pdf':
        return objectUrl ? (
          <iframe
            title={`PDF preview of ${filename}`}
            src={objectUrl}
            className="w-full h-[460px] rounded-[6px] border border-[var(--border)] bg-white"
          />
        ) : null;
      default:
        return (
          <div className="p-4 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--text-muted)]">
            No inline viewer for <span className="font-mono-data text-[var(--text)]">{filename}</span> ({formatBytes(bytes.length)}). Download to open locally.
          </div>
        );
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Unified Preview Toolbar: Mode switch + Copy actions + Download */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {isTextLike ? (
          <div className="inline-flex rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="tablist" aria-label="Preview view mode">
            {(['preview', 'code', 'split'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`px-2.5 py-1 text-[11px] font-medium capitalize rounded-[4px] transition-colors duration-150 ${
                  mode === m
                    ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)]'
                    : 'text-[var(--text-muted)] border border-transparent hover:text-[var(--text)]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-[11px] font-mono-data text-[var(--text-subtle)]">
            {mimeType} · {formatBytes(bytes.length)}
          </span>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {isTextLike && textSource && (
            <CopyButton value={textSource} label="Copy source" onCopied={onNotify} />
          )}
          <CopyButton
            value={() => `data:${mimeType || 'application/octet-stream'};base64,${bytesToBase64(bytes)}`}
            label="Copy data URL"
            onCopied={onNotify}
          />
          <CopyButton
            value={() => bytesToBase64(bytes)}
            label="Copy Base64"
            onCopied={onNotify}
          />
          <button
            type="button"
            onClick={() => downloadFile(bytes, filename, mimeType)}
            className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium"
          >
            <Download className="w-3 h-3" aria-hidden="true" />
            Download
          </button>
        </div>
      </div>

      {/* Truncated / incomplete media notice */}
      {integrity && integrity.truncated && (
        <div
          role="alert"
          className="p-3 rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] text-xs text-[var(--warn)] flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <div className="font-semibold">
              Incomplete {integrity.formatLabel || 'file'} preview
              {integrity.dimensions ? ` (${integrity.dimensions.width}×${integrity.dimensions.height} px)` : ''}
            </div>
            <p className="text-[var(--text-muted)]">
              Only the portion present in the pasted data can be displayed. The missing bytes were cut off before reaching TextVault.
            </p>
          </div>
        </div>
      )}

      {/* Rendered Content */}
      {isTextLike && mode === 'code' ? (
        <ErrorBoundary>
          <CodePreview code={textSource} onNotify={onNotify} />
        </ErrorBoundary>
      ) : isTextLike && mode === 'split' ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {renderPrimaryPreview()}
          <ErrorBoundary>
            <CodePreview code={textSource} onNotify={onNotify} />
          </ErrorBoundary>
        </div>
      ) : (
        renderPrimaryPreview()
      )}
    </div>
  );
}

export function FilePreview(props: FilePreviewProps) {
  return (
    <ErrorBoundary>
      <PreviewBody {...props} />
    </ErrorBoundary>
  );
}
