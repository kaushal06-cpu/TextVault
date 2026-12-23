import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { EXTENSION_CATALOG, type FormatTypeLabel } from '../core/mime';

const MATRIX = [
  { type: 'HTML & CSS/JS Animations', preview: 'Sandboxed iframe (allow-scripts, CSP, reload, pause, device width, missing-asset embed)', mode: 'Preview / Code / Split' },
  { type: 'SVG Vector Graphics', preview: 'Sandboxed iframe with CSP, live scaling & source', mode: 'Preview / Code / Split' },
  { type: 'AI Video / Image Brief JSON', preview: 'Storyboard scene cards (timings, camera, hook, lighting, sound) + .md/.srt/.pdf/.json export', mode: 'Preview / Code / Split' },
  { type: 'Markdown (.md)', preview: 'Sanitized HTML rendering (marked + DOMPurify)', mode: 'Preview / Code / Split' },
  { type: 'CSV / TSV / XLSX / XLS', preview: 'Sortable table viewer (lazy SheetJS)', mode: 'Preview / Code / Split' },
  { type: 'JSON / YAML / XML', preview: 'Collapsible node tree with per-node copy', mode: 'Preview / Code / Split' },
  { type: 'Source Code & Plain Text', preview: 'Line-numbered code view with Copy & Copy selection', mode: 'Preview / Code / Split' },
  { type: 'Raster Images (PNG, JPG, WebP, GIF, AVIF)', preview: 'Native viewer with zoom (25–400%) & side-by-side compare', mode: 'Native + Copy' },
  { type: 'Audio (MP3, WAV, FLAC, OGG, M4A)', preview: 'Native audio player & local header extraction', mode: 'Native + Copy' },
  { type: 'Video (MP4, MOV, WebM, MKV)', preview: 'Native video player & MP4/WebM/Ogg/AVI container forensics', mode: 'Native + Copy' },
  { type: 'PDF Documents', preview: 'Native browser PDF viewer & text extraction', mode: 'Native + Copy' },
  { type: 'Archives (ZIP) & Unknown Binaries', preview: 'Batch ZIP restore/export, magic-byte & hex dump inspection', mode: 'Download / ZIP' },
];

const FORMAT_TYPES: Array<'all' | FormatTypeLabel> = [
  'all',
  'image',
  'vector',
  'video',
  'audio',
  'document',
  'spreadsheet',
  'presentation',
  'markup',
  'code',
  'data',
  'subtitles',
  'text',
  'archive',
  'binary',
];

export function FormatMatrixView() {
  const [extQuery, setExtQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | FormatTypeLabel>('all');

  const filteredExtensions = useMemo(() => {
    const q = extQuery.trim().toLowerCase().replace(/^\./, '');
    return EXTENSION_CATALOG.filter((entry) => {
      if (typeFilter !== 'all' && entry.formatType !== typeFilter) return false;
      if (!q) return true;
      return (
        entry.ext.toLowerCase().includes(q) ||
        entry.formatType.toLowerCase().includes(q) ||
        entry.label.toLowerCase().includes(q) ||
        entry.mime.toLowerCase().includes(q)
      );
    });
  }, [extQuery, typeFilter]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--text)]">Format &amp; preview matrix</h1>
        <p className="text-sm text-[var(--text-muted)] mt-1 max-w-2xl">
          Every binary file is archived losslessly with SHA-256 checksums. Every text-based format supports live preview, raw code, or split inspection.
        </p>
      </div>

      <div className="tv-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-[var(--surface-2)] border-b border-[var(--border)] text-[var(--text-subtle)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Format / Type</th>
                <th className="px-4 py-2.5 font-medium">Live Preview Renderer</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">View Modes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {MATRIX.map((row) => (
                <tr key={row.type} className="hover:bg-[var(--surface-2)]/60">
                  <td className="px-4 py-2.5 font-medium text-[var(--text)] whitespace-nowrap">{row.type}</td>
                  <td className="px-4 py-2.5 text-[var(--text-muted)]">{row.preview}</td>
                  <td className="px-4 py-2.5 font-mono-data text-[var(--text-subtle)] whitespace-nowrap">{row.mode}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold tracking-tight text-[var(--text)]">
              Extension directory ({filteredExtensions.length} / {EXTENSION_CATALOG.length})
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Every supported file extension paired with its format type, MIME type, and encoding mode.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[var(--text-subtle)] absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={extQuery}
                onChange={(e) => setExtQuery(e.target.value)}
                placeholder="Search .ext, type, or MIME…"
                className="tv-input w-full pl-8 pr-3 py-1.5 text-xs"
                aria-label="Search file extensions"
              />
            </div>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | FormatTypeLabel)}
              className="tv-input px-2.5 py-1.5 text-xs"
              aria-label="Filter extensions by format type"
            >
              {FORMAT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t === 'all' ? 'All format types' : t}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="tv-surface overflow-hidden">
          {filteredExtensions.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--text-muted)]">
              No extensions match your filter.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[420px] vault-scroll">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-[var(--surface-2)] border-b border-[var(--border)] text-[var(--text-subtle)] sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-2 font-medium whitespace-nowrap">Extension &amp; type</th>
                    <th className="px-4 py-2 font-medium">Label</th>
                    <th className="px-4 py-2 font-medium">MIME type</th>
                    <th className="px-4 py-2 font-medium whitespace-nowrap">Kind</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredExtensions.map((entry) => (
                    <tr key={entry.ext} className="hover:bg-[var(--surface-2)]/60">
                      <td className="px-4 py-2 whitespace-nowrap">
                        <span className="font-mono-data font-medium text-[var(--text)]">.{entry.ext}</span>
                        <span className="ml-2 text-[10px] font-mono-data uppercase tracking-wide px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]">
                          {entry.formatType}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-[var(--text)]">{entry.label}</td>
                      <td className="px-4 py-2 font-mono-data text-[var(--text-subtle)]">{entry.mime}</td>
                      <td className="px-4 py-2 text-[var(--text-muted)] whitespace-nowrap">{entry.isText ? 'Text' : 'Binary'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="tv-surface p-4 space-y-2 text-xs">
          <h2 className="font-semibold text-[var(--text)]">Output modes (Encode)</h2>
          <ul className="space-y-1.5 text-[var(--text-muted)] list-disc list-inside">
            <li>TextVault Package (JSON, YAML, Markdown, Plain TXT + optional AES-256-GCM)</li>
            <li>Code Export (32 formats across Web, Languages, Data, Shell &amp; Raw)</li>
            <li>Native Text (unchanged source for SVG, HTML, code, CSV, JSON)</li>
            <li>Data URL &amp; Raw Base64 (portable across tools)</li>
            <li>Multi-part QR sequences (TVi/N:…) &amp; gzip URL-hash links</li>
          </ul>
        </div>
        <div className="tv-surface p-4 space-y-2 text-xs">
          <h2 className="font-semibold text-[var(--text)]">Hardened import pipeline (Restore)</h2>
          <ol className="space-y-1.5 text-[var(--text-muted)] list-decimal list-inside">
            <li>Lenient TextVault packages (tolerates fences, BOM, smart quotes, trailing commas)</li>
            <li>Data URLs &amp; raw/URL-safe Base64 with magic-byte sniffing &amp; truncation diagnostics</li>
            <li>HTML pages with embedded Base64 assets or missing local image embed helper</li>
            <li>AI generation briefs → Storyboard view (never treated as video files)</li>
            <li>SVG, Markdown, CSV/TSV, SRT/VTT, ICS, VCF, LaTeX &amp; source code</li>
          </ol>
        </div>
      </section>
    </div>
  );
}
