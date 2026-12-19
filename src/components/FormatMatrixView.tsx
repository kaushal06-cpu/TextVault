const MATRIX = [
  { type: 'HTML & CSS/JS Animations', preview: 'Sandboxed iframe (allow-scripts, CSP, reload, pause, device width)', mode: 'Preview / Code / Split' },
  { type: 'SVG Vector Graphics', preview: 'Sandboxed iframe with CSP, live scaling & source', mode: 'Preview / Code / Split' },
  { type: 'AI Video / Image Brief JSON', preview: 'Storyboard scene cards (timings, camera, hook, lighting, sound) + .md/.srt/.pdf/.json export', mode: 'Preview / Code / Split' },
  { type: 'Markdown (.md)', preview: 'Sanitized HTML rendering (marked + DOMPurify)', mode: 'Preview / Code / Split' },
  { type: 'CSV / TSV / XLSX / XLS', preview: 'Sortable table viewer (lazy SheetJS)', mode: 'Preview / Code / Split' },
  { type: 'JSON / YAML / XML', preview: 'Collapsible node tree with per-node copy', mode: 'Preview / Code / Split' },
  { type: 'Source Code & Plain Text', preview: 'Line-numbered code view with Copy & Copy selection', mode: 'Preview / Code / Split' },
  { type: 'Raster Images (PNG, JPG, WebP, GIF, AVIF)', preview: 'Native viewer with zoom (25–400%) & side-by-side compare', mode: 'Native + Copy' },
  { type: 'Audio (MP3, WAV, FLAC, OGG, M4A)', preview: 'Native audio player & local header extraction', mode: 'Native + Copy' },
  { type: 'Video (MP4, MOV, WebM, MKV)', preview: 'Native video player & container inspection', mode: 'Native + Copy' },
  { type: 'PDF Documents', preview: 'Native browser PDF viewer & text extraction', mode: 'Native + Copy' },
  { type: 'Archives (ZIP) & Unknown Binaries', preview: 'Batch ZIP restore/export, magic-byte & hex dump inspection', mode: 'Download / ZIP' },
];

export function FormatMatrixView() {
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

      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="tv-surface p-4 space-y-2 text-xs">
          <h2 className="font-semibold text-[var(--text)]">Output modes (Encode)</h2>
          <ul className="space-y-1.5 text-[var(--text-muted)] list-disc list-inside">
            <li>TextVault Package (JSON, YAML, Markdown, Plain TXT + optional AES-256-GCM)</li>
            <li>Native Text (unchanged source for SVG, HTML, code, CSV, JSON)</li>
            <li>Data URL &amp; Raw Base64 (portable across tools)</li>
            <li>SVG Wrapper for raster images; Minify &amp; Pretty-print for SVGs</li>
            <li>Multi-part QR sequences (TVi/N:…) &amp; gzip URL-hash links</li>
          </ul>
        </div>
        <div className="tv-surface p-4 space-y-2 text-xs">
          <h2 className="font-semibold text-[var(--text)]">Hardened import pipeline (Restore)</h2>
          <ol className="space-y-1.5 text-[var(--text-muted)] list-decimal list-inside">
            <li>Lenient TextVault packages (tolerates fences, BOM, smart quotes, trailing commas)</li>
            <li>Data URLs &amp; raw/URL-safe Base64 with magic-byte sniffing</li>
            <li>AI generation briefs → Storyboard view (never treated as video files)</li>
            <li>Foreign AI JSON wrappers (OpenAI, Gemini, Claude, nested arrays)</li>
            <li>HTML animations, SVG, Markdown, CSV/TSV, SRT/VTT, ICS, VCF, LaTeX &amp; code</li>
          </ol>
        </div>
      </section>
    </div>
  );
}
