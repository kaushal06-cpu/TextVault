import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, ExternalLink, Film, Image as ImageIcon, Play, Upload } from 'lucide-react';
import { downloadFile } from '../../core/browser';
import { formatBytes } from '../../core/codec';
import {
  buildCleanPythonScript,
  buildColabNotebook,
  type VideoScriptInfo,
} from '../../core/videoScript';
import { CopyButton } from '../CopyButton';

interface VideoScriptPreviewProps {
  script: VideoScriptInfo;
  onNotify?: (text: string, opts?: { tone?: 'neutral' | 'success' | 'warning' }) => void;
}

function pickSupportedRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function loadCorsImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image could not be loaded for canvas rendering (CORS blocked or unreachable).'));
    img.src = src;
  });
}

export function VideoScriptPreview({ script, onNotify }: VideoScriptPreviewProps) {
  const localImgInputRef = useRef<HTMLInputElement>(null);
  const [selectedUrl, setSelectedUrl] = useState(script.imageUrls[0] || '');
  const [localImgUrl, setLocalImgUrl] = useState('');
  const [rendering, setRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [previewVideoUrl, setPreviewVideoUrl] = useState('');
  const [previewVideoBlob, setPreviewVideoBlob] = useState<Blob | null>(null);

  useEffect(() => {
    setSelectedUrl(script.imageUrls[0] || '');
    setPreviewVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    setPreviewVideoBlob(null);
    setRenderError(null);
  }, [script]);

  useEffect(() => {
    return () => {
      if (localImgUrl) URL.revokeObjectURL(localImgUrl);
    };
  }, [localImgUrl]);

  useEffect(() => {
    return () => {
      if (previewVideoUrl) URL.revokeObjectURL(previewVideoUrl);
    };
  }, [previewVideoUrl]);

  const activeImageSrc = localImgUrl || selectedUrl;
  const stem = script.outputFilename.replace(/\.[^.]+$/, '') || 'generated_video';
  const cleanPy = buildCleanPythonScript(script.rawScript);
  const pipBlock = script.pipCommands.join('\n');

  const handleDownloadNotebook = () => {
    const ipynb = buildColabNotebook(script);
    downloadFile(ipynb, `${stem}.ipynb`, 'application/x-ipynb+json');
    onNotify?.(`Downloaded ${stem}.ipynb — open it in Google Colab with a GPU runtime.`, { tone: 'success' });
  };

  const handleDownloadPy = () => {
    downloadFile(cleanPy, `${stem}.py`, 'text/x-python');
    onNotify?.(`Downloaded ${stem}.py`, { tone: 'success' });
  };

  const handleLocalImage = (file: File) => {
    const nextUrl = URL.createObjectURL(file);
    setLocalImgUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    setRenderError(null);
  };

  const handleRenderPreview = async () => {
    if (!activeImageSrc) {
      setRenderError('Upload a starting image or pick an image URL first.');
      return;
    }
    const recorderMime = pickSupportedRecorderMime();
    if (!recorderMime) {
      setRenderError('Your browser does not support client-side WebM video recording (MediaRecorder). Download the Colab notebook instead.');
      return;
    }

    setRendering(true);
    setRenderProgress(0);
    setRenderError(null);

    try {
      const img = await loadCorsImage(activeImageSrc);
      const rawW = script.resolution?.width || img.naturalWidth || 1024;
      const rawH = script.resolution?.height || img.naturalHeight || 576;
      const scale = Math.min(1, 960 / Math.max(rawW, 1));
      const width = Math.max(2, Math.round((rawW * scale) / 2) * 2);
      const height = Math.max(2, Math.round((rawH * scale) / 2) * 2);
      const fps = Math.max(7, Math.min(30, Math.round(script.fps || 24)));
      const durationSec = Math.max(2, Math.min(6, script.durationSec || 3.5));
      const totalMs = durationSec * 1000;

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not initialize 2D canvas.');

      const stream = canvas.captureStream(fps);
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream, {
        mimeType: recorderMime,
        videoBitsPerSecond: 2_500_000,
      });

      const done = new Promise<Blob>((resolve, reject) => {
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onerror = () => reject(new Error('Video recording failed.'));
        recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      });

      const drawFrame = (progress: number) => {
        // Gentle ease-in-out zoom & drift ("Ken Burns" motion preview)
        const eased = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, progress)));
        const zoom = 1.0 + 0.12 * eased;
        const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
        const canvasAspect = width / Math.max(1, height);
        let baseW = width;
        let baseH = height;
        if (imgAspect > canvasAspect) {
          baseH = height;
          baseW = height * imgAspect;
        } else {
          baseW = width;
          baseH = width / imgAspect;
        }
        const drawW = baseW * zoom;
        const drawH = baseH * zoom;
        const maxPanX = (drawW - width) * 0.5;
        const panX = (eased - 0.5) * maxPanX * 0.6;
        const dx = (width - drawW) / 2 + panX;
        const dy = (height - drawH) / 2;

        ctx.fillStyle = '#080808';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, dx, dy, drawW, drawH);
      };

      drawFrame(0);
      recorder.start(120);

      const startedAt = performance.now();
      await new Promise<void>((resolve) => {
        const tick = (now: number) => {
          const elapsed = now - startedAt;
          const p = Math.min(1, elapsed / totalMs);
          drawFrame(p);
          setRenderProgress(Math.round(p * 100));
          if (elapsed < totalMs) {
            requestAnimationFrame(tick);
          } else {
            resolve();
          }
        };
        requestAnimationFrame(tick);
      });

      recorder.stop();
      const blob = await done;
      stream.getTracks().forEach((t) => t.stop());

      const url = URL.createObjectURL(blob);
      setPreviewVideoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      setPreviewVideoBlob(blob);
      onNotify?.(`Rendered motion preview clip (${formatBytes(blob.size)})`, { tone: 'success' });
    } catch (err) {
      setRenderError(
        err instanceof Error
          ? `${err.message} Try uploading the starting image directly below.`
          : 'Could not render motion preview clip.',
      );
    } finally {
      setRendering(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Honest disclosure banner */}
      <div
        role="alert"
        className="flex items-start gap-2.5 p-3.5 rounded-[6px] border border-[var(--warn-border)] bg-[var(--warn-bg)] text-xs text-[var(--warn)]"
      >
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-semibold">
            This is a Python video-generation script, not a video file.
          </p>
          <p className="text-[var(--text)] leading-relaxed">
            TextVault converts existing files to/from text — it cannot execute Python, <span className="font-mono-data">torch</span>, or GPU diffusion models (<span className="font-mono-data">StableVideoDiffusionPipeline</span>) inside a browser. To generate the real AI video <strong>{script.outputFilename}</strong>, download the ready-to-run Google Colab notebook below and run it on a GPU. Once generated, upload that <span className="font-mono-data">.mp4</span> to TextVault&apos;s <strong>Encode</strong> tab if you want to archive it as text.
          </p>
        </div>
      </div>

      {/* Extracted spec summary & exports */}
      <div className="tv-surface p-4 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
              <h3 className="text-base font-semibold text-[var(--text)]">{script.outputFilename}</h3>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-muted)] font-mono-data">{script.summary}</p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleDownloadNotebook}
              className="tv-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Colab Notebook (.ipynb)
            </button>
            <button
              type="button"
              onClick={handleDownloadPy}
              className="tv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Script (.py)
            </button>
            {pipBlock && <CopyButton value={pipBlock} label="Copy pip install" onCopied={onNotify} />}
            <CopyButton value={cleanPy} label="Copy Python" onCopied={onNotify} />
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2 border-t border-[var(--border)] text-xs">
          {script.modelId && (
            <div className="p-2.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)]">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">Model</dt>
              <dd className="mt-0.5 font-mono-data text-[11px] text-[var(--text)] break-all">{script.modelId}</dd>
            </div>
          )}
          {script.resolution && (
            <div className="p-2.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)]">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">Resolution</dt>
              <dd className="mt-0.5 font-mono-data text-[11px] text-[var(--text)]">
                {script.resolution.width} × {script.resolution.height} px
              </dd>
            </div>
          )}
          {(script.numFrames || script.fps) && (
            <div className="p-2.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)]">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">Timing</dt>
              <dd className="mt-0.5 font-mono-data text-[11px] text-[var(--text)]">
                {[
                  script.numFrames ? `${script.numFrames} frames` : '',
                  script.fps ? `${script.fps} fps` : '',
                  script.durationSec ? `~${script.durationSec}s` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </dd>
            </div>
          )}
          {script.libraries.length > 0 && (
            <div className="p-2.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] sm:col-span-2 lg:col-span-3">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">Detected libraries</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {script.libraries.map((lib) => (
                  <span
                    key={lib}
                    className="px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] font-mono-data text-[10px] text-[var(--text-muted)]"
                  >
                    {lib}
                  </span>
                ))}
              </dd>
            </div>
          )}
        </dl>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)] text-[11px] text-[var(--text-muted)]">
          <span>
            To run the real AI diffusion script: open Google Colab → <strong>File → Upload notebook</strong> → select <strong>{stem}.ipynb</strong> → <strong>Runtime → Change runtime type → T4 GPU</strong> → Run all cells.
          </span>
          <a
            href="https://colab.research.google.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-[var(--accent-text)] hover:underline whitespace-nowrap"
          >
            Open Google Colab
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Starting image & optional quick motion preview clip (.webm) */}
      <div className="tv-surface p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-[var(--text)] flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
              Starting image &amp; quick motion preview
            </h4>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Creates a real playable <span className="font-mono-data">.webm</span> clip using gentle pan/zoom on the starting image (not AI diffusion).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={localImgInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleLocalImage(f);
              }}
            />
            <button
              type="button"
              onClick={() => localImgInputRef.current?.click()}
              className="tv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              {localImgUrl ? 'Change image' : 'Use local image'}
            </button>
            <button
              type="button"
              disabled={rendering || !activeImageSrc}
              onClick={() => void handleRenderPreview()}
              className="tv-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-45"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {rendering ? `Rendering ${renderProgress}%…` : 'Render motion preview (.webm)'}
            </button>
          </div>
        </div>

        {script.imageUrls.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-[var(--text-subtle)]">Extracted URL:</span>
            {script.imageUrls.map((url) => (
              <span key={url} className="inline-flex items-center gap-1 font-mono-data text-[var(--text-muted)] break-all">
                <button
                  type="button"
                  onClick={() => {
                    setLocalImgUrl((prev) => {
                      if (prev) URL.revokeObjectURL(prev);
                      return '';
                    });
                    setSelectedUrl(url);
                  }}
                  className="hover:text-[var(--text)] underline underline-offset-2 text-left"
                >
                  {url.length > 64 ? `${url.slice(0, 64)}…` : url}
                </button>
                <CopyButton value={url} label="Copy URL" variant="icon" onCopied={onNotify} />
              </span>
            ))}
          </div>
        )}

        {renderError && (
          <div className="p-2.5 rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] text-xs text-[var(--danger)]">
            {renderError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {activeImageSrc && (
            <figure className="space-y-1">
              <figcaption className="text-[11px] text-[var(--text-subtle)]">Starting image</figcaption>
              <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-2 flex items-center justify-center min-h-[160px]">
                <img
                  src={activeImageSrc}
                  alt="Starting frame referenced by script"
                  crossOrigin="anonymous"
                  className="max-h-56 w-auto object-contain rounded-[4px]"
                />
              </div>
            </figure>
          )}

          {previewVideoUrl && previewVideoBlob && (
            <figure className="space-y-1.5">
              <div className="flex items-center justify-between">
                <figcaption className="text-[11px] text-[var(--success)] font-medium">
                  Motion preview ready ({formatBytes(previewVideoBlob.size)})
                </figcaption>
                <button
                  type="button"
                  onClick={() => downloadFile(previewVideoBlob, `${stem}-preview.webm`, 'video/webm')}
                  className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium"
                >
                  <Download className="w-3 h-3" aria-hidden="true" />
                  Download .webm
                </button>
              </div>
              <video
                controls
                playsInline
                preload="metadata"
                src={previewVideoUrl}
                className="w-full max-h-56 rounded-[6px] border border-[var(--border)] bg-[#080808]"
              />
            </figure>
          )}
        </div>
      </div>
    </div>
  );
}
