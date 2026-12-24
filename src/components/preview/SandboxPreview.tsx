import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  ImageDown,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Tablet,
  Upload,
  X,
} from 'lucide-react';
import { downloadFile, openBlobInNewTab } from '../../core/browser';
import { formatBytes } from '../../core/codec';
import {
  embedAssetIntoHtml,
  normalizeInlineDataUrls,
  scanHtmlAssets,
} from '../../core/htmlAssets';
import { prepareSvgForRender, rasterizeSvgToPngBlob } from '../../core/svgTools';

type DeviceWidth = 'desktop' | 'tablet' | 'mobile';

const MAX_SANDBOX_BYTES = 25 * 1024 * 1024; // Soft guard before auto-rendering inline HTML/SVG
const CSP_META =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none';">`;

interface SandboxPreviewProps {
  code: string;
  isSvg: boolean;
  filename: string;
  noticeDismissed: boolean;
  onDismissNotice: () => void;
  onNotify?: (text: string) => void;
  onCodeChange?: (nextCode: string) => void;
}

function injectCspIntoHtml(rawCode: string): string {
  if (/<head[^>]*>/i.test(rawCode)) {
    return rawCode.replace(/<head[^>]*>/i, (m) => `${m}\n${CSP_META}`);
  }
  if (/<html[^>]*>/i.test(rawCode)) {
    return rawCode.replace(/<html[^>]*>/i, (m) => `${m}\n<head><meta charset="utf-8">${CSP_META}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${CSP_META}<style>html,body{margin:0;padding:12px;font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;}</style></head><body>${rawCode}</body></html>`;
}

function buildSrcDoc(rawCode: string, isSvg: boolean, paused: boolean): string {
  const safeBase = isSvg
    ? (() => {
        const prepared = prepareSvgForRender(rawCode);
        return `<!doctype html><html><head><meta charset="utf-8">${CSP_META}<style>html,body{margin:0;padding:8px;width:100%;height:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:transparent;overflow:hidden;}body>svg{display:block;width:100%;height:100%;max-width:100%;max-height:100%;}</style></head><body>${prepared.markup}</body></html>`;
      })()
    : injectCspIntoHtml(normalizeInlineDataUrls(rawCode));

  if (!paused) return safeBase;
  const noScripts = safeBase.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  const pauseStyle = `<style>*,*::before,*::after{animation-play-state:paused !important;transition:none !important;}</style>`;
  return noScripts.replace(/<\/head>/i, `${pauseStyle}</head>`);
}

export function SandboxPreview({
  code,
  isSvg,
  filename,
  noticeDismissed,
  onDismissNotice,
  onNotify,
  onCodeChange,
}: SandboxPreviewProps) {
  const [reloadKey, setReloadKey] = useState(0);
  const [paused, setPaused] = useState(false);
  const [device, setDevice] = useState<DeviceWidth>('desktop');
  const [fullscreen, setFullscreen] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [forceRender, setForceRender] = useState(false);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const [pendingAttachUrl, setPendingAttachUrl] = useState<string | null>(null);

  useEffect(() => {
    setForceRender(false);
  }, [filename]);

  const byteLen = useMemo(() => new TextEncoder().encode(code).byteLength, [code]);
  const tooLarge = byteLen > MAX_SANDBOX_BYTES && !forceRender;

  const assetScan = useMemo(() => scanHtmlAssets(code), [code]);

  const srcDoc = useMemo(() => {
    if (tooLarge) return '';
    return buildSrcDoc(code, isSvg, paused);
  }, [code, isSvg, paused, tooLarge]);

  const handleAttachFile = async (file: File) => {
    if (!pendingAttachUrl || !onCodeChange) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mime = file.type || (file.name.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream');
      const updated = embedAssetIntoHtml(code, pendingAttachUrl, bytes, mime);
      onCodeChange(updated);
      setReloadKey((k) => k + 1);
      onNotify?.(`Embedded ${file.name} inline as Base64`);
    } catch {
      onNotify?.('Could not read the selected image file.');
    } finally {
      setPendingAttachUrl(null);
      if (attachInputRef.current) attachInputRef.current.value = '';
    }
  };

  const handleDownloadPng = async () => {
    if (exportingPng) return;
    setExportingPng(true);
    setExportError(null);
    try {
      const { blob, width, height } = await rasterizeSvgToPngBlob(code);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const stem = filename.includes('.') ? filename.slice(0, filename.lastIndexOf('.')) : filename;
      const outName = `${stem || 'artwork'}.png`;
      downloadFile(bytes, outName, 'image/png');
      onNotify?.(`Exported ${outName} (${width}×${height})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not export PNG.';
      setExportError(msg);
      onNotify?.(msg);
    } finally {
      setExportingPng(false);
    }
  };

  const widthStyle =
    device === 'mobile' ? 'max-w-[390px]' : device === 'tablet' ? 'max-w-[768px]' : 'max-w-full';

  const containerCls = fullscreen
    ? 'fixed inset-4 z-50 flex flex-col rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] shadow-xl'
    : 'flex flex-col rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] overflow-hidden';

  if (tooLarge) {
    return (
      <div className="p-4 rounded-[8px] border border-[var(--border)] bg-[var(--warning-soft)] text-xs text-[var(--warning)] flex flex-wrap items-center justify-between gap-3">
        <span>
          Large HTML/SVG ({(byteLen / (1024 * 1024)).toFixed(2)} MB). Auto-preview is paused to keep the tab responsive — you can still download it or preview it anyway.
        </span>
        <button
          type="button"
          onClick={() => setForceRender(true)}
          className="tv-btn-secondary px-2.5 py-1 text-xs font-medium shrink-0"
        >
          Preview anyway
        </button>
      </div>
    );
  }

  return (
    <div className={containerCls}>
      <input
        ref={attachInputRef}
        type="file"
        accept="image/*,audio/*,video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleAttachFile(f);
        }}
      />

      {!noticeDismissed && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border)] bg-[var(--warning-soft)] text-[11px] text-[var(--warning)]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Running untrusted code in a restricted sandbox (no same-origin access, network blocked).
          </span>
          <button
            type="button"
            onClick={onDismissNotice}
            aria-label="Dismiss sandbox notice"
            className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {assetScan.missingRelative.length > 0 && (
        <div className="px-3 py-2.5 border-b border-[var(--warn-border)] bg-[var(--warn-bg)] text-xs space-y-2">
          <div className="flex items-start gap-2 text-[var(--warn)]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                {assetScan.missingRelative.length} missing local asset{assetScan.missingRelative.length === 1 ? '' : 's'} referenced by this {isSvg ? 'SVG' : 'HTML'}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                This snippet only points to a file path — it does not contain the image bytes. Attach the original file to embed it inline as Base64 so the logo/media appears immediately.
              </p>
            </div>
          </div>
          <ul className="space-y-1.5 pl-6">
            {assetScan.missingRelative.map((ref) => (
              <li key={ref.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="min-w-0">
                  <code className="font-mono-data text-[var(--text)] break-all">{ref.rawUrl}</code>
                  {ref.label && ref.label !== ref.filename && (
                    <span className="ml-1.5 text-[var(--text-muted)]">({ref.label})</span>
                  )}
                </div>
                {onCodeChange && (
                  <button
                    type="button"
                    onClick={() => {
                      setPendingAttachUrl(ref.rawUrl);
                      attachInputRef.current?.click();
                    }}
                    className="tv-btn-secondary px-2 py-1 text-[11px] shrink-0"
                  >
                    <Upload className="w-3 h-3" aria-hidden="true" />
                    Attach &amp; embed
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {assetScan.remoteHttp.length > 0 && (
        <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--surface-2)] text-[11px] text-[var(--text-muted)]">
          External URL{assetScan.remoteHttp.length === 1 ? '' : 's'} blocked inside the offline sandbox:{' '}
          <span className="font-mono-data">{assetScan.remoteHttp.map((r) => r.rawUrl).join(', ')}</span>
        </div>
      )}

      {assetScan.embeddedData.length > 0 && (
        <div className="px-3 py-2 border-b border-[var(--border)] bg-[var(--accent-soft)]/50 text-[11px] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[var(--text)] font-medium">
            {assetScan.embeddedData.length} embedded Base64 asset{assetScan.embeddedData.length === 1 ? '' : 's'} found in this markup:
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {assetScan.embeddedData.slice(0, 6).map((asset) =>
              asset.bytes && !asset.corrupt ? (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => {
                    downloadFile(asset.bytes!, asset.filename, asset.mimeType || 'application/octet-stream');
                    onNotify?.(`Downloaded ${asset.filename}`);
                  }}
                  className="tv-btn-secondary px-2 py-0.5 text-[11px]"
                >
                  <Download className="w-3 h-3" aria-hidden="true" />
                  {asset.filename} ({formatBytes(asset.bytes.length)})
                </button>
              ) : (
                <span key={asset.id} className="text-[var(--warn)] font-mono-data">
                  {asset.filename} (corrupt/truncated)
                </span>
              ),
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 border-b border-[var(--border)] bg-[var(--surface)] text-[11px]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1"
            title="Reload preview"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            Reload
          </button>
          <button
            type="button"
            onClick={() => {
              setPaused((p) => !p);
              setReloadKey((k) => k + 1);
            }}
            className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1"
            title={paused ? 'Resume scripts & animations' : 'Pause scripts & animations'}
          >
            {paused ? <Play className="w-3 h-3" aria-hidden="true" /> : <Pause className="w-3 h-3" aria-hidden="true" />}
            {paused ? 'Resume' : 'Pause scripts'}
          </button>
          {isSvg && (
            <button
              type="button"
              onClick={() => void handleDownloadPng()}
              disabled={exportingPng}
              className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1 disabled:opacity-50"
              title="Export this SVG as a PNG image"
            >
              {exportingPng ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : (
                <ImageDown className="w-3 h-3" aria-hidden="true" />
              )}
              {exportingPng ? 'Exporting…' : 'Download PNG'}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Device width">
          {(
            [
              { key: 'mobile', label: 'Mobile width', Icon: Smartphone },
              { key: 'tablet', label: 'Tablet width', Icon: Tablet },
              { key: 'desktop', label: 'Desktop width', Icon: Monitor },
            ] as const
          ).map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setDevice(key)}
              aria-label={label}
              aria-pressed={device === key}
              className={`p-1 rounded-[5px] border transition-colors duration-150 ${
                device === key
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openBlobInNewTab(srcDoc, 'text/html')}
            className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1"
            title="Open sandboxed preview in new tab"
          >
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
            Open
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1"
            aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen preview'}
          >
            {fullscreen ? <Minimize2 className="w-3 h-3" aria-hidden="true" /> : <Maximize2 className="w-3 h-3" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {exportError && (
        <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--warning-soft)] text-[11px] text-[var(--warning)]">
          {exportError}
        </div>
      )}

      <div className={`flex-1 flex justify-center bg-[var(--surface-2)] p-2 ${fullscreen ? 'min-h-0' : ''}`}>
        <iframe
          key={reloadKey}
          title={`Sandboxed preview of ${filename}`}
          sandbox={paused ? '' : 'allow-scripts'}
          srcDoc={srcDoc}
          className={`w-full ${widthStyle} ${fullscreen ? 'h-full' : isSvg ? 'h-[340px] sm:h-[420px]' : 'h-[420px]'} rounded-[6px] border border-[var(--border)] bg-white transition-all duration-150`}
        />
      </div>
    </div>
  );
}
