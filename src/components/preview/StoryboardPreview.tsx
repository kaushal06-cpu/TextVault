import { useState } from 'react';
import { AlertTriangle, Download, Film, Sparkles } from 'lucide-react';
import { downloadFile } from '../../core/browser';
import {
  briefToJson,
  briefToMarkdown,
  briefToPdfBytes,
  briefToSceneText,
  briefToSrt,
  type GenerationBrief,
} from '../../core/videoBrief';
import { CopyButton } from '../CopyButton';

interface StoryboardPreviewProps {
  brief: GenerationBrief;
  aiAvailable: boolean;
  onNotify?: (text: string) => void;
}

export function StoryboardPreview({ brief, aiAvailable, onNotify }: StoryboardPreviewProps) {
  const [exportingPdf, setExportingPdf] = useState(false);

  const safeSlug = brief.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'storyboard';

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const pdfBytes = await briefToPdfBytes(brief);
      downloadFile(pdfBytes, `${safeSlug}-storyboard.pdf`, 'application/pdf');
      onNotify?.('Exported storyboard PDF');
    } catch (err) {
      onNotify?.(err instanceof Error ? `PDF export failed: ${err.message}` : 'PDF export failed');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Plain upfront disclosure */}
      <div className="flex items-start gap-2.5 p-3 rounded-[6px] border border-[var(--border)] bg-[var(--warning-soft)] text-[var(--warning)] text-xs">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="font-semibold">This is a generation brief, not a video file.</p>
          <p className="opacity-90">
            No video binary was attached — TextVault parsed this JSON into a structured storyboard so you can copy prompts or export production files.
          </p>
        </div>
      </div>

      {/* Header & Exports */}
      <div className="tv-surface p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
              <h3 className="text-base font-semibold text-[var(--text)]">{brief.title}</h3>
            </div>
            {(brief.aspectRatio || brief.duration || brief.style) && (
              <p className="mt-1 text-xs text-[var(--text-muted)] tabular-nums">
                {[brief.aspectRatio && `Aspect ${brief.aspectRatio}`, brief.duration && `Duration ${brief.duration}`, brief.style]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {brief.mainPrompt && (
              <CopyButton value={brief.mainPrompt} label="Copy prompt" onCopied={onNotify} />
            )}
            <button
              type="button"
              onClick={() => {
                downloadFile(briefToMarkdown(brief), `${safeSlug}.md`, 'text/markdown');
                onNotify?.('Exported .md storyboard');
              }}
              className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              .md
            </button>
            <button
              type="button"
              onClick={() => {
                downloadFile(briefToSrt(brief), `${safeSlug}.srt`, 'application/x-subrip');
                onNotify?.('Exported .srt captions');
              }}
              className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              .srt
            </button>
            <button
              type="button"
              onClick={() => void handleExportPdf()}
              disabled={exportingPdf}
              className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium disabled:opacity-50"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              {exportingPdf ? 'Building…' : '.pdf'}
            </button>
            <button
              type="button"
              onClick={() => {
                downloadFile(briefToJson(brief), `${safeSlug}.json`, 'application/json');
                onNotify?.('Exported .json brief');
              }}
              className="tv-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              .json
            </button>
            <button
              type="button"
              disabled={!aiAvailable}
              title={
                aiAvailable
                  ? 'Generate storyboard variations using server-configured AI provider'
                  : 'Disabled until server-side GEMINI_API_KEY is configured'
              }
              onClick={() => onNotify?.('AI video rendering requires an external video provider configured server-side.')}
              className="tv-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              Generate with AI
            </button>
          </div>
        </div>

        {brief.summary && <p className="text-xs text-[var(--text-muted)] leading-relaxed">{brief.summary}</p>}

        {brief.mainPrompt && (
          <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">Master prompt</div>
            <p className="font-mono-data text-xs text-[var(--text)] whitespace-pre-wrap leading-relaxed">{brief.mainPrompt}</p>
          </div>
        )}

        {brief.negativePrompt && (
          <div className="p-2.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">Negative prompt</span>
              <CopyButton value={brief.negativePrompt} label="Copy" variant="subtle" onCopied={onNotify} />
            </div>
            <p className="font-mono-data text-[11px] text-[var(--text-muted)]">{brief.negativePrompt}</p>
          </div>
        )}
      </div>

      {/* Scene Cards */}
      {brief.scenes.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {brief.scenes.map((scene) => (
            <article key={scene.index} className="tv-surface p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] pb-2">
                <div>
                  <div className="text-[10px] font-mono-data uppercase text-[var(--text-subtle)]">
                    Scene {String(scene.index).padStart(2, '0')} · {scene.timing}
                  </div>
                  <h4 className="text-sm font-semibold text-[var(--text)] mt-0.5">{scene.title}</h4>
                </div>
                <CopyButton
                  value={briefToSceneText(scene)}
                  label="Copy scene"
                  onCopied={onNotify}
                />
              </div>

              {scene.visual && (
                <p className="text-xs text-[var(--text)] leading-relaxed">{scene.visual}</p>
              )}

              <dl className="grid grid-cols-1 gap-1.5 text-[11px]">
                {scene.camera && (
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 font-medium text-[var(--text-subtle)]">Camera</dt>
                    <dd className="text-[var(--text-muted)]">{scene.camera}</dd>
                  </div>
                )}
                {scene.hook && (
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 font-medium text-[var(--text-subtle)]">Hook</dt>
                    <dd className="text-[var(--text-muted)]">{scene.hook}</dd>
                  </div>
                )}
                {scene.lighting && (
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 font-medium text-[var(--text-subtle)]">Lighting</dt>
                    <dd className="text-[var(--text-muted)]">{scene.lighting}</dd>
                  </div>
                )}
                {scene.sound && (
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 font-medium text-[var(--text-subtle)]">Sound</dt>
                    <dd className="text-[var(--text-muted)]">{scene.sound}</dd>
                  </div>
                )}
                {scene.narration && (
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 font-medium text-[var(--text-subtle)]">Narration</dt>
                    <dd className="text-[var(--text)] italic">“{scene.narration}”</dd>
                  </div>
                )}
              </dl>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
