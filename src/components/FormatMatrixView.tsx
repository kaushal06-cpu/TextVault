const MATRIX = [
  {
    type: 'Images (PNG, JPG, WebP, GIF, BMP, TIFF, ICO, AVIF, SVG)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Dimensions, aspect ratio, EXIF/ICC tags (exifr), dominant colors, SVG source',
    layerBAi: 'OCR text, scene description, object & face counts',
    fallback: 'PDF / DOCX / Markdown',
  },
  {
    type: 'Video (MP4, MOV, WebM, MKV, AVI)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Container signature, codec hint, duration, resolution, estimated bitrate',
    layerBAi: 'Timestamped transcript & keyframe descriptions',
    fallback: 'SRT subtitle / PDF / TXT',
  },
  {
    type: 'Audio (WAV, MP3, FLAC, OGG, M4A, AAC, OPUS)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Duration, sample rate, channels, bitrate, ID3 header tags',
    layerBAi: 'Timestamped speech transcript & summary',
    fallback: 'SRT subtitle / Markdown',
  },
  {
    type: 'PDF Documents',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Page count, page size, properties, font list, hyperlinks, raw text tokens',
    layerBAi: 'Summary, heading outline, scanned-page OCR',
    fallback: 'PDF / DOCX / Markdown',
  },
  {
    type: 'Word (DOC, DOCX, RTF, ODT)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Reading-order paragraphs, headings, tables, comments, hyperlinks, embedded images, core properties',
    layerBAi: 'Summary & semantic outline',
    fallback: 'DOCX / PDF / Markdown',
  },
  {
    type: 'Spreadsheets (XLSX, XLS, CSV, TSV, ODS)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Sheet names, structured table headers & rows via SheetJS, document properties',
    layerBAi: 'Summary of spreadsheet findings',
    fallback: 'CSV / PDF / Markdown',
  },
  {
    type: 'Presentations (PPT, PPTX, ODP)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Slide count, slide headings & reading-order text, embedded media inventory',
    layerBAi: 'Summary & key takeaways',
    fallback: 'PDF / DOCX / Markdown',
  },
  {
    type: 'Archives (ZIP, GZIP, TAR, RAR, 7Z)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'ZIP directory listing with entry sizes & magic-byte container detection',
    layerBAi: 'Optional summary when extracted',
    fallback: 'Markdown / TXT manifest',
  },
  {
    type: 'Text, Markup & Code (SVG, HTML, XML, CSS, JS/TS, PY, JSON, YAML, MD, SRT, VTT, ICS, VCF, LaTeX, SQL, SH, TXT)',
    layerA: 'Exact byte-for-byte gzip + Base64 (or Native Text mode)',
    layerBLocal: 'Full source text, line/word/character counts, headings, hyperlinks',
    layerBAi: 'Optional document summary',
    fallback: 'TXT / Markdown / PDF',
  },
  {
    type: 'Unknown / Any Custom Extension',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Magic-byte detection (20+ signatures), hex+ASCII dump, extractable strings, entropy',
    layerBAi: 'Not sent automatically',
    fallback: 'TXT / Markdown diagnostic report',
  },
];

const OUTPUT_MODES = [
  { name: 'TextVault Package', desc: 'Dual-layer archive (JSON, YAML, Markdown, Plain TXT) with per-chunk & whole-file SHA-256 checksums and optional AES-256-GCM encryption.' },
  { name: 'Native Text', desc: 'Unchanged source text for SVG, HTML, CSS, JS/TS, XML, CSV, Markdown, JSON, and code — paste it straight back to restore the identical file.' },
  { name: 'Data URL', desc: 'RFC 2397 data:<mime>;base64,... string ready for CSS, HTML, or universal restore.' },
  { name: 'Raw Base64', desc: 'Portable Base64 stream; TextVault automatically sniffs magic bytes to restore the original extension.' },
  { name: 'SVG Wrapper', desc: 'Wraps any raster image in an SVG <image> tag with an embedded data URL. For SVG inputs, minify or pretty-print directly.' },
];

const IMPORT_STAGES = [
  'Lenient TextVault Packages (JSON, YAML, Markdown, TXT — tolerates code fences, BOM, smart quotes, trailing commas & prose)',
  'Data URLs (data:image/png;base64,...)',
  'Raw Base64 & URL-safe Base64 with magic-byte type sniffing',
  'Raw text & code formats (SVG, HTML, XML, CSS, JS/TS, JSON, CSV/TSV, MD, YAML, SRT/VTT, ICS, VCF, LaTeX, etc.)',
  'Foreign AI JSON wrappers (OpenAI b64_json / image_url, Gemini inline_data, Claude base64 source, nested arrays & URLs)',
  'Mixed prose + fenced code blocks with multi-candidate picker',
  'Layer B-only JSON (clearly labeled approximate rebuild) & interactive JSON field picker fallback',
];

export function FormatMatrixView() {
  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-2xl sm:text-[28px] font-semibold text-slate-900 dark:text-slate-100">
          File-Type Support Matrix
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
          Layer A archives <strong>every file type losslessly</strong> regardless of extension. Layer B runs locally in your browser by default; optional Cloud AI enrichment runs only when toggled on.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <th className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-300">File Category</th>
                <th className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-300">Layer A (Exact Restore)</th>
                <th className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-300">Layer B (Local Browser)</th>
                <th className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-300">Layer B (Opt-in Cloud AI)</th>
                <th className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-300">Fallback Rebuild</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {MATRIX.map((row) => (
                <tr key={row.type}>
                  <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">{row.type}</td>
                  <td className="px-4 py-3 text-emerald-700 dark:text-emerald-400">{row.layerA}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{row.layerBLocal}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{row.layerBAi}</td>
                  <td className="px-4 py-3 font-mono-data text-slate-500 dark:text-slate-400 whitespace-nowrap">{row.fallback}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Output Modes (File → Text)</h3>
          <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
            {OUTPUT_MODES.map((m) => (
              <li key={m.name}>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{m.name}:</span> {m.desc}
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Universal Import Order (Text → File)</h3>
          <ol className="list-decimal list-inside space-y-2 text-xs text-slate-600 dark:text-slate-300">
            {IMPORT_STAGES.map((stage) => (
              <li key={stage}>{stage}</li>
            ))}
          </ol>
        </section>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        Shortcuts: <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono-data">Alt+1..5</kbd> switch tabs,{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono-data">Ctrl/Cmd+Shift+K</kbd> Clear All in active tab,{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono-data">?</kbd> open full shortcuts sheet,{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono-data">Esc</kbd> close dialogs.
      </p>
    </div>
  );
}
